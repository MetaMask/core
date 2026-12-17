import type { Hex } from '@metamask/byte-utils';
import {
  ORIGIN_METAMASK,
  successfulFetch,
  toHex,
} from '@metamask/controller-utils';
import { SignTypedDataVersion } from '@metamask/keyring-controller';
import { generateEIP7702BatchTransaction } from '@metamask/transaction-controller';
import type {
  AuthorizationList,
  BatchTransactionParams,
  MetamaskPayMetadata,
  TransactionMeta,
  TransactionParams,
  TransactionType,
} from '@metamask/transaction-controller';
import { createModuleLogger, parseCaipAssetType } from '@metamask/utils';
import { BigNumber } from 'bignumber.js';

import type { PaymentOverride } from '../../constants.js';
import { projectLogger } from '../../logger.js';
import type {
  GetDelegationTransactionCallback,
  PayStrategyExecuteRequest,
  TransactionData,
  TransactionPayControllerMessenger,
  TransactionPayQuote,
} from '../../types.js';
import { accountSupports7702 } from '../../utils/account.js';
import { getServerPollingInterval } from '../../utils/feature-flags.js';
import type { GasPayment } from '../../utils/gas-payment.js';
import {
  GasPaymentMode,
  logGasPaymentOutcome,
  resolveGasPayment,
} from '../../utils/gas-payment.js';
import {
  submitPolymarketWithdraw,
  sweepPolymarketDepositWallet,
} from '../../utils/polymarket/withdraw.js';
import { getNetworkClientId, rpcRequest } from '../../utils/provider.js';
import { submitSecondLeg } from '../../utils/second-leg.js';
import { isSnapQuoteRequest } from '../../utils/snap-transaction.js';
import {
  getEvmQuoteSource,
  getLiveTokenBalanceOrUndefined,
  normalizeTokenAddress,
  TokenAddressTarget,
} from '../../utils/token.js';
import {
  collectTransactionIds,
  getTransaction,
  updateTransaction,
  waitForTransactionConfirmed,
} from '../../utils/transaction.js';
import { RELAY_DEPOSIT_TYPES } from '../relay/constants.js';
import { getServerDepositData } from './deposit-step.js';
import { isLighterTransferStep, submitLighterSteps } from './lighter.js';
import {
  getServerStatus,
  ServerApiError,
  submitServerIntent,
} from './server-api.js';
import { submitServerSnapTransaction } from './server-snap.js';
import type {
  ServerAuthorization,
  ServerQuote,
  ServerSignatureStep,
  ServerTransactionStep,
  ServerStatusLog,
  ServerStatusResponse,
  ServerSubmitRequest,
} from './types.js';
import { ServerStatus } from './types.js';

const log = createModuleLogger(projectLogger, 'server-strategy');

/**
 * Placeholder returned when an intent confirms without reporting a
 * target-chain transaction hash, so there is no settlement to read amounts
 * from.
 */
export const MISSING_TARGET_HASH = '0x' as Hex;

const RETRYABLE_CLIENT_ERROR_STATUSES = [408, 429];

export type SecondLeg = {
  /** Chain the funds settle on and the second leg is submitted on. */
  chainId: Hex;
  /** Decimals of the settled token, needed by a post-quote second leg. */
  decimals?: number;
  /** Account that receives the settled funds and submits the second leg. */
  from: Hex;
  /** Address of the settled token. */
  tokenAddress: Hex;
};

export type ServerRequest = {
  /** ID to poll. */
  id: string;
  /** Provider the request was submitted to. */
  provider: string;
  /** Whether the intent has no on-chain source transaction hash to poll with. */
  skipSourceHash?: boolean;
};

const DOMAIN_FIELD_MAP: Record<string, { name: string; type: string }> = {
  name: { name: 'name', type: 'string' },
  version: { name: 'version', type: 'string' },
  chainId: { name: 'chainId', type: 'uint256' },
  verifyingContract: { name: 'verifyingContract', type: 'address' },
  salt: { name: 'salt', type: 'bytes32' },
};

type ReceiptLog = { address: string; data: string; topics: string[] };

/**
 * A transaction to submit for a single quote step.
 *
 * The semantic transaction type is held alongside `params` rather than within
 * it, since `TransactionParams.type` is the EVM envelope type (`0x0` - `0x4`)
 * and is rejected by the transaction controller if given anything else.
 */
type StepTransaction = {
  params: TransactionParams;
  type?: TransactionType;
};

/** Terminal outcome of a server intent. */
export type ServerCompletion = {
  lastStatus?: ServerStatus;
  status:
    | ServerStatus.Confirmed
    | ServerStatus.Failed
    | ServerStatus.Refunded
    | ServerStatus.Timeout;
  targetHash?: Hex;
};

function isSignatureStep(
  step: ServerQuote['steps'][number],
): step is ServerSignatureStep {
  return step.type === 'signature';
}

function isTransactionStep(
  step: ServerQuote['steps'][number],
): step is ServerTransactionStep {
  return step.type === 'transaction';
}

/**
 * Submits server intent quotes.
 *
 * @param request - Request object.
 * @returns An object containing the transaction hash if available.
 */
export async function submitServerQuotes(
  request: PayStrategyExecuteRequest<ServerQuote>,
): Promise<{ transactionHash?: Hex }> {
  log('Executing server quotes', request);

  const { quotes, messenger, transaction } = request;

  let transactionHash: Hex | undefined;

  // Only a single quote is resumable, as the persisted request covers one
  // quote.
  const isSingleQuote = quotes.length === 1;

  for (const quote of quotes) {
    ({ transactionHash } = await executeSingleServerQuote(
      quote,
      messenger,
      transaction,
      isSingleQuote,
    ));
  }

  return { transactionHash };
}

/**
 * Build the transactions a server quote submits on-chain, including any
 * post-quote or payment-override prepends.
 *
 * @param quote - Server quote.
 * @param messenger - Controller messenger.
 * @param transaction - Original transaction meta.
 * @returns Ordered transaction params for submission.
 */
export async function getServerSubmitParams(
  quote: TransactionPayQuote<ServerQuote>,
  messenger: TransactionPayControllerMessenger,
  transaction: TransactionMeta,
): Promise<TransactionParams[]> {
  const stepTransactions = await buildStepTransactions(
    quote,
    quote.original.steps.filter(isTransactionStep),
    transaction,
    messenger,
  );

  return stepTransactions.map(({ params }) => params);
}

/**
 * Resolve how the source network gas for a server quote is paid.
 *
 * @param quote - Server quote.
 * @param messenger - Controller messenger.
 * @param transaction - Original transaction meta.
 * @returns The gas payment.
 */
export function getServerGasPayment(
  quote: TransactionPayQuote<ServerQuote>,
  messenger: TransactionPayControllerMessenger,
  transaction: TransactionMeta,
): GasPayment {
  return resolveGasPayment({
    isDelegated: quote.original.gasless,
    isSourceGasFeeToken: quote.fees.isSourceGasFeeToken,
    sourceTokenAddress: getEvmQuoteSource(quote.request).tokenAddress,
    sponsorship: {
      accountSupports7702: accountSupports7702(messenger, quote.request.from),
      request: quote.request,
      transaction,
    },
  });
}

/**
 * Build the delegation that redeems the source calls of a gasless server
 * quote.
 *
 * @param quote - Server quote.
 * @param params - Transactions to redeem.
 * @param messenger - Controller messenger.
 * @param transaction - Original transaction meta.
 * @returns The delegation transaction.
 */
export async function getServerExecuteDelegation(
  quote: TransactionPayQuote<ServerQuote>,
  params: TransactionParams[],
  messenger: TransactionPayControllerMessenger,
  transaction: TransactionMeta,
): ReturnType<GetDelegationTransactionCallback> {
  const { from } = quote.request;
  const { chainId: sourceChainId } = getEvmQuoteSource(quote.request);
  const networkClientId = getNetworkClientId(messenger, sourceChainId);

  const nestedTransactions = params.map((param) => ({
    data: (param.data ?? '0x') as Hex,
    to: param.to as Hex,
    value: (param.value ?? '0x0') as Hex,
  }));

  // Subsidized caveats are built from `txParams.data`, so it must match the
  // calls being redeemed rather than the original transaction.
  const batchParams =
    nestedTransactions.length === 1
      ? nestedTransactions[0]
      : generateEIP7702BatchTransaction(from, nestedTransactions);

  const sourceCallTransaction = {
    ...transaction,
    chainId: sourceChainId,
    networkClientId,
    nestedTransactions,
    txParams: {
      ...transaction.txParams,
      data: batchParams.data,
      from,
      to: batchParams.to,
      value: batchParams.value ?? '0x0',
    },
  } as TransactionMeta;

  const delegation = await messenger.call(
    'TransactionPayController:getDelegationTransaction',
    {
      isSubsidized: quote.original.fees.subsidized,
      transaction: sourceCallTransaction,
    },
  );

  log('Delegation result for server source calls', delegation);

  return delegation;
}

async function executeSingleServerQuote(
  quote: TransactionPayQuote<ServerQuote>,
  messenger: TransactionPayControllerMessenger,
  transaction: TransactionMeta,
  isSingleQuote: boolean,
): Promise<{ transactionHash?: Hex }> {
  log('Executing single server quote', quote);

  updateTransaction(
    {
      transactionId: transaction.id,
      messenger,
      note: 'Remove nonce from skipped transaction',
    },
    (tx) => {
      tx.txParams.nonce = undefined;
    },
  );

  const isDepositWallet = Boolean(quote.request.isPolymarketDepositWallet);
  const isResumable = isSingleQuote && !isDepositWallet;
  const secondLeg = quote.requiresSecondLeg ? getSecondLeg(quote) : undefined;

  let serverRequest: ServerRequest = {
    id: quote.original.id,
    provider: quote.original.provider,
    ...(quote.original.steps.some(isLighterTransferStep)
      ? { skipSourceHash: true }
      : {}),
  };

  // Persist the request before submitting so it can resume after a restart.
  // Deposit wallet sweeps need in-memory state, so those quotes are not
  // resumable.
  if (isResumable) {
    const { paymentOverride } = quote.request;

    persistResumeData(transaction.id, messenger, {
      ...(paymentOverride ? { paymentOverride } : {}),
      provider: serverRequest.provider,
      requestId: serverRequest.id,
      ...(quote.requiresSecondLeg ? { requiresSecondLeg: true } : {}),
    });
  }

  // Phase 1: off-chain signature steps (e.g. Relay authorize, HyperLiquid deposit).
  // Use quote.request.from (resolved accountOverride) not transaction.txParams.from.
  const signatureSteps = quote.original.steps.filter(isSignatureStep);

  for (const step of signatureSteps) {
    await submitSignatureStep(step, quote.request.from, messenger);
  }

  // A Lighter withdrawal is a transfer signed with the Lighter API key of the
  // account that owns the Lighter balance, which is the payer.
  await submitLighterSteps({
    eoa: quote.request.from,
    messenger,
    quote: quote.original,
  });

  // Phase 2: on-chain transaction steps (if any). A deposit wallet withdraw
  // replaces them with an unwrap straight to the provider deposit address.
  let preSubmitUsdceBalance: bigint | undefined;
  let statusId: string | undefined;

  if (isDepositWallet) {
    preSubmitUsdceBalance = await submitDepositWalletWithdraw(
      quote,
      messenger,
      transaction,
    );
  } else if (isSnapQuoteRequest(quote.request)) {
    await submitServerSnapTransaction(quote, messenger, transaction);
  } else {
    statusId = await submitTransactionSteps(quote, messenger, transaction);
  }

  // The server submit can return a different ID to poll with.
  if (statusId) {
    serverRequest = { ...serverRequest, id: statusId };

    if (isResumable) {
      persistResumeData(transaction.id, messenger, { requestId: statusId });
    }
  }

  // Phase 3: poll until the intent settles on the target chain.
  const completion = await waitForServerCompletion(
    serverRequest,
    messenger,
    transaction.id,
  );

  log('Server request completed', completion);

  // A deposit wallet sweeps leftover USDC.e back into pUSD whatever the
  // outcome, so a refund is restored before the failure is reported.
  if (preSubmitUsdceBalance !== undefined) {
    await sweepPolymarketDepositWallet({
      from: quote.request.from,
      isRefund: completion.status === ServerStatus.Refunded,
      messenger,
      preSubmitUsdceBalance,
    });
  }

  throwIfNotConfirmed(completion);

  // True exact output recipients reconcile the settlement by its hash.
  if (quote.request.isTrueExactOutput && !completion.targetHash) {
    throw new Error('Missing target hash for true exact output');
  }

  const targetHash = completion.targetHash ?? MISSING_TARGET_HASH;

  // Phase 4: submit the calls the quote could not execute itself, now that the
  // funds have settled on the target chain.
  const secondLegHash = secondLeg
    ? await submitServerSecondLeg({
        isPostQuote: Boolean(quote.request.isPostQuote),
        messenger,
        secondLeg,
        targetHash,
        transaction,
      })
    : undefined;

  // Only complete once every leg has landed, so a failed second leg does not
  // leave the parent transaction flagged as achieved.
  markIntentComplete(transaction.id, messenger);

  return { transactionHash: secondLegHash ?? targetHash };
}

/**
 * Persist the data needed to resume a server request after a restart on the
 * parent transaction.
 *
 * @param transactionId - ID of the parent transaction.
 * @param messenger - Controller messenger.
 * @param data - Resume data to merge into `metamaskPay`.
 */
function persistResumeData(
  transactionId: string,
  messenger: TransactionPayControllerMessenger,
  data: Pick<
    MetamaskPayMetadata,
    'paymentOverride' | 'provider' | 'requestId' | 'requiresSecondLeg'
  >,
): void {
  updateTransaction(
    { transactionId, messenger, note: 'Add server request for resume' },
    (tx) => {
      tx.metamaskPay = { ...tx.metamaskPay, ...data };
    },
  );
}

/**
 * Get the second leg a server quote requires once its funds settle.
 *
 * @param quote - Server quote.
 * @returns The second leg.
 */
function getSecondLeg(quote: TransactionPayQuote<ServerQuote>): SecondLeg {
  const { from, recipient, targetChainId, targetTokenAddress } = quote.request;

  return {
    chainId: targetChainId,
    decimals: quote.original.output.decimals,
    from: recipient ?? from,
    tokenAddress: targetTokenAddress,
  };
}

/**
 * Throw if a server intent did not confirm.
 *
 * @param completion - Terminal outcome of the intent.
 */
export function throwIfNotConfirmed(completion: ServerCompletion): void {
  if (completion.status === ServerStatus.Timeout) {
    const { lastStatus } = completion;
    const statusDetail = lastStatus ? ` (last status: ${lastStatus})` : '';
    throw new Error(`Server intent timed out${statusDetail}`);
  }

  if (completion.status !== ServerStatus.Confirmed) {
    throw new Error(`Server intent ${completion.status.toLowerCase()}`);
  }
}

/**
 * Flag the parent transaction as complete once the intent has settled.
 *
 * @param transactionId - ID of the parent transaction.
 * @param messenger - Controller messenger.
 */
export function markIntentComplete(
  transactionId: string,
  messenger: TransactionPayControllerMessenger,
): void {
  updateTransaction(
    {
      transactionId,
      messenger,
      note: 'Intent complete after Server completion',
    },
    (tx) => {
      tx.isIntentComplete = true;
    },
  );
}

/**
 * Submit the calls a server quote could not execute itself, from the account
 * the funds settled on.
 *
 * @param options - Submit options.
 * @param options.isPostQuote - Whether the transaction is a post-quote flow.
 * @param options.messenger - Controller messenger.
 * @param options.secondLeg - Second leg to submit.
 * @param options.targetHash - Hash of the settlement on the target chain.
 * @param options.transaction - Original transaction meta.
 * @returns Hash of the second-leg transaction, if available.
 */
export async function submitServerSecondLeg({
  isPostQuote,
  messenger,
  secondLeg,
  targetHash,
  transaction,
}: {
  isPostQuote: boolean;
  messenger: TransactionPayControllerMessenger;
  secondLeg: SecondLeg;
  targetHash: Hex | undefined;
  transaction: TransactionMeta;
}): Promise<Hex | undefined> {
  const { chainId, from, tokenAddress } = secondLeg;

  const { transactionHash } = await submitSecondLeg({
    chainId,
    from,
    // Post-quote flows carry no calls of their own, so the payment override
    // builds the batch for the settled amount.
    getCalls: isPostQuote
      ? async (sourceAmountRaw): Promise<BatchTransactionParams[]> =>
          await buildPaymentOverrideCalls({
            // Always set for a post-quote second leg.
            decimals: secondLeg.decimals as number,
            messenger,
            sourceAmountRaw,
            transaction,
          })
      : undefined,
    messenger,
    settlementHash: targetHash === MISSING_TARGET_HASH ? undefined : targetHash,
    tokenAddress,
    transaction,
  });

  return transactionHash;
}

/**
 * Build the second-leg batch from the payment override for the settled amount.
 *
 * @param options - Build options.
 * @param options.decimals - Decimals of the settled token.
 * @param options.messenger - Controller messenger.
 * @param options.sourceAmountRaw - Settled amount in raw units.
 * @param options.transaction - Original transaction meta.
 * @returns The batch calls.
 */
async function buildPaymentOverrideCalls({
  decimals,
  messenger,
  sourceAmountRaw,
  transaction,
}: {
  decimals: number;
  messenger: TransactionPayControllerMessenger;
  sourceAmountRaw: string;
  transaction: TransactionMeta;
}): Promise<BatchTransactionParams[]> {
  const amount = new BigNumber(sourceAmountRaw).shiftedBy(-decimals).toFixed();

  const { calls } = await messenger.call(
    'TransactionPayController:getPaymentOverrideData',
    {
      amount,
      transaction,
      transactionData: getPaymentOverrideTransactionData(
        transaction,
        messenger,
      ),
    },
  );

  return calls;
}

/**
 * Get the pay controller data passed to the payment override of a post-quote
 * second leg.
 *
 * The pay controller does not persist its transaction data, so after a
 * restart it is rebuilt from the persisted payment override. The override
 * only reads `atomic`, `isPostQuote` and `paymentOverride`, and a post-quote
 * second leg is only required when the flow is not atomic.
 *
 * @param transaction - Original transaction meta.
 * @param messenger - Controller messenger.
 * @returns The transaction data.
 */
export function getPaymentOverrideTransactionData(
  transaction: TransactionMeta,
  messenger: TransactionPayControllerMessenger,
): TransactionData {
  const { transactionData } = messenger.call(
    'TransactionPayController:getState',
  );

  return (
    transactionData[transaction.id] ?? {
      atomic: false,
      isLoading: false,
      isPostQuote: true,
      paymentOverride: transaction.metamaskPay?.paymentOverride as
        | PaymentOverride
        | undefined,
      tokens: [],
    }
  );
}

/**
 * Unwrap the deposit wallet's pUSD straight to the provider deposit address.
 *
 * @param quote - Server quote.
 * @param messenger - Controller messenger.
 * @param transaction - Original transaction meta.
 * @returns The deposit wallet's USDC.e balance before submission, so the sweep
 * can detect a refund.
 */
async function submitDepositWalletWithdraw(
  quote: TransactionPayQuote<ServerQuote>,
  messenger: TransactionPayControllerMessenger,
  transaction: TransactionMeta,
): Promise<bigint> {
  const { preSubmitUsdceBalance, sourceHash } = await submitPolymarketWithdraw({
    depositData: getServerDepositData(quote.original),
    from: quote.request.from,
    messenger,
    sourceAmountRaw: quote.sourceAmount.raw,
  });

  updateTransaction(
    {
      transactionId: transaction.id,
      messenger,
      note: 'Add source hash from deposit wallet withdraw',
    },
    (tx) => {
      tx.metamaskPay ??= {};
      tx.metamaskPay.sourceHash = sourceHash;
    },
  );

  return preSubmitUsdceBalance;
}

/**
 * Submit the on-chain transaction steps for a server quote.
 *
 * Validates the source balance, builds the complete set of transactions (including
 * any post-quote or payment-override prepends), then dispatches to the
 * gasless execute path or TransactionController depending on the quote.
 *
 * No-ops when the quote has no transaction steps (signature-only flows).
 *
 * @param quote - Server quote.
 * @param messenger - Controller messenger.
 * @param transaction - Original transaction meta.
 * @returns ID to poll status with, if returned by the server submit.
 */
async function submitTransactionSteps(
  quote: TransactionPayQuote<ServerQuote>,
  messenger: TransactionPayControllerMessenger,
  transaction: TransactionMeta,
): Promise<string | undefined> {
  const transactionSteps = quote.original.steps.filter(isTransactionStep);

  if (transactionSteps.length === 0) {
    // Signature-only quotes (all steps are signature or Lighter transfer
    // steps, no transaction steps) have nothing to submit on-chain even when
    // gasless is false.
    const hasOffChainSteps = quote.original.steps.some(
      (step) => isSignatureStep(step) || isLighterTransferStep(step),
    );
    if (!quote.original.gasless && !hasOffChainSteps) {
      throw new Error('Server quote has no steps to submit');
    }
    return undefined;
  }

  const { isHyperliquidSource, isPostQuote, paymentOverride } = quote.request;

  // Skip balance check for HyperLiquid source flows (no on-chain debit),
  // post-quote flows (funds come from the Safe after the original tx executes),
  // and payment-override flows (funds are supplied by the override account).
  if (!isHyperliquidSource && !isPostQuote && !paymentOverride) {
    await validateSourceBalance(quote, messenger);
  }

  const stepTransactions = await buildStepTransactions(
    quote,
    transactionSteps,
    transaction,
    messenger,
  );

  const gasPayment = getServerGasPayment(quote, messenger, transaction);

  if (gasPayment.mode === GasPaymentMode.Delegation) {
    return await submitViaServerExecute(
      quote,
      stepTransactions,
      messenger,
      transaction,
    );
  }

  await submitViaTransactionController(
    quote,
    stepTransactions,
    messenger,
    transaction,
    gasPayment,
  );

  return undefined;
}

/**
 * Build the complete flat array of transactions for on-chain submission.
 *
 * Converts server transaction steps to transactions, then prepends any
 * additional calls required by the payment override or post-quote flow. The
 * returned array is ready to pass directly to submitViaServerExecute or
 * submitViaTransactionController.
 *
 * @param quote - Server quote.
 * @param transactionSteps - Transaction steps from the quote (pre-filtered).
 * @param transaction - Original transaction meta.
 * @param messenger - Controller messenger.
 * @returns Complete ordered array of transactions for submission.
 */
async function buildStepTransactions(
  quote: TransactionPayQuote<ServerQuote>,
  transactionSteps: ServerTransactionStep[],
  transaction: TransactionMeta,
  messenger: TransactionPayControllerMessenger,
): Promise<StepTransaction[]> {
  const { atomic, from, isPostQuote, paymentOverride } = quote.request;
  const { gasLimits, maxFeePerGas, maxPriorityFeePerGas } =
    quote.original.client;
  const originalType = getEffectiveTransactionType(transaction);

  // Client gas limits are estimated in submission order, so any prepended
  // transactions come first and the quote steps take the trailing limits.
  const stepGasLimits = gasLimits.slice(
    Math.max(gasLimits.length - transactionSteps.length, 0),
  );

  const quoteStepTransactions = transactionSteps.map((step, i) =>
    buildStepTransaction(
      step,
      i,
      transactionSteps.length,
      from,
      stepGasLimits,
      maxFeePerGas,
      maxPriorityFeePerGas,
      originalType,
    ),
  );

  // Non-atomic flows run the override calls as a second leg once the funds
  // settle, so prepending them here would run them twice.
  if (paymentOverride && atomic !== false) {
    return prependPaymentOverrideTransactions(
      quoteStepTransactions,
      quote,
      transaction,
      messenger,
    );
  }

  if (isPostQuote && transaction.txParams.to) {
    return prependPostQuoteTransactions(
      quoteStepTransactions,
      quote,
      transaction,
      messenger,
    );
  }

  return quoteStepTransactions;
}

/**
 * Converts a single server transaction step to a transaction.
 *
 * @param step - The transaction step.
 * @param index - Zero-based position within the transaction steps array.
 * @param totalSteps - Total number of transaction steps (for type mapping).
 * @param from - Sender address.
 * @param gasLimits - Per-step gas limits from client-side estimation.
 * @param clientMaxFeePerGas - Client-side max fee per gas fallback.
 * @param clientMaxPriorityFeePerGas - Client-side max priority fee per gas fallback.
 * @param originalType - Effective type of the parent transaction.
 * @returns Normalized transaction for this step.
 */
function buildStepTransaction(
  step: ServerTransactionStep,
  index: number,
  totalSteps: number,
  from: Hex,
  gasLimits: number[],
  clientMaxFeePerGas: string | undefined,
  clientMaxPriorityFeePerGas: string | undefined,
  originalType: TransactionMeta['type'],
): StepTransaction {
  let gas: Hex | undefined;
  const gasLimit = gasLimits[index];

  if (gasLimit) {
    gas = toHex(gasLimit);
  } else if (step.gasLimit) {
    gas = toHex(step.gasLimit);
  }

  const resolvedMaxFeePerGas = step.maxFeePerGas ?? clientMaxFeePerGas;
  const resolvedMaxPriorityFeePerGas =
    step.maxPriorityFeePerGas ?? clientMaxPriorityFeePerGas;

  const params: TransactionParams = {
    data: step.data,
    from,
    gas,
    maxFeePerGas: resolvedMaxFeePerGas
      ? toHex(resolvedMaxFeePerGas)
      : undefined,
    maxPriorityFeePerGas: resolvedMaxPriorityFeePerGas
      ? toHex(resolvedMaxPriorityFeePerGas)
      : undefined,
    to: step.to,
    value: toHex(step.value),
  };

  const type = getTransactionType(index, totalSteps, originalType);

  log('Built transaction for step', {
    index,
    step: {
      gasLimit: step.gasLimit,
      maxFeePerGas: step.maxFeePerGas,
      maxPriorityFeePerGas: step.maxPriorityFeePerGas,
      value: step.value,
    },
    params: {
      gas: params.gas,
      maxFeePerGas: params.maxFeePerGas,
      maxPriorityFeePerGas: params.maxPriorityFeePerGas,
      type,
      value: params.value,
    },
  });

  return { params, type };
}

/**
 * Determine the relay deposit transaction type for a step at the given index.
 *
 * Single-step quotes always use the deposit type. In multi-step quotes the
 * first step is an approval and subsequent steps are deposits — matching the
 * Relay strategy's convention.
 *
 * @param index - Zero-based index of the step within the transaction step array.
 * @param totalSteps - Total number of transaction steps.
 * @param originalType - Effective type of the parent transaction.
 * @returns The mapped TransactionType for this step.
 */
function getTransactionType(
  index: number,
  totalSteps: number,
  originalType: TransactionMeta['type'],
): TransactionType {
  const depositType = getRelayDepositType(originalType);

  if (totalSteps === 1) {
    return depositType;
  }

  return index === 0 ? ('tokenMethodApprove' as TransactionType) : depositType;
}

/**
 * Get the relay deposit transaction type based on the parent transaction type.
 *
 * @param originalType - Type of the parent transaction.
 * @returns The mapped relay deposit type, or `relayDeposit` as a fallback.
 */
function getRelayDepositType(
  originalType: TransactionMeta['type'],
): TransactionType {
  return (
    (originalType && RELAY_DEPOSIT_TYPES[originalType]) ??
    ('relayDeposit' as TransactionType)
  );
}

/**
 * Get the effective transaction type, resolving through batch-type parent
 * transactions to find the nested perps/predict type.
 *
 * @param transaction - The transaction metadata.
 * @returns The resolved type from nested transactions, or the top-level type.
 */
function getEffectiveTransactionType(
  transaction: TransactionMeta,
): TransactionMeta['type'] {
  if (transaction.type !== ('batch' as TransactionType)) {
    return transaction.type;
  }

  const nestedType = transaction.nestedTransactions?.find(
    (tx) => tx.type && RELAY_DEPOSIT_TYPES[tx.type] !== undefined,
  )?.type;

  return nestedType ?? transaction.type;
}

/**
 * Prepend payment override calls before the quote transaction steps.
 *
 * For money-account payment override flows the override account supplies
 * the source funds. The override transactions must be batched ahead of the
 * deposit steps.
 *
 * @param quoteStepTransactions - Transactions already built from the quote steps.
 * @param quote - Server quote.
 * @param transaction - Original transaction meta.
 * @param messenger - Controller messenger.
 * @returns Combined transactions with override calls prepended.
 */
async function prependPaymentOverrideTransactions(
  quoteStepTransactions: StepTransaction[],
  quote: TransactionPayQuote<ServerQuote>,
  transaction: TransactionMeta,
  messenger: TransactionPayControllerMessenger,
): Promise<StepTransaction[]> {
  const { transactionData } = messenger.call(
    'TransactionPayController:getState',
  );

  const { calls: overrideCalls } = await messenger.call(
    'TransactionPayController:getPaymentOverrideData',
    {
      amount: quote.sourceAmount.human,
      transaction,
      transactionData: transactionData[transaction.id],
    },
  );

  if (!overrideCalls.length) {
    log('No payment override calls to prepend');
    return quoteStepTransactions;
  }

  log('Prepending payment override calls', { count: overrideCalls.length });

  const overrideTransactions = (overrideCalls as TransactionParams[]).map(
    (params) => ({
      params,
    }),
  );

  return [...overrideTransactions, ...quoteStepTransactions];
}

/**
 * Prepend the original transaction (or a delegation-wrapped version) before
 * the deposit steps for post-quote flows.
 *
 * In post-quote flows the source tokens are held in the Safe and only become
 * available after the original transaction executes as part of the batch.
 * When an accountOverride is active the override account cannot directly
 * execute the original call, so it is wrapped in a delegation transaction.
 *
 * @param quoteStepTransactions - Transactions already built from the quote steps.
 * @param quote - Server quote.
 * @param transaction - Original transaction meta.
 * @param messenger - Controller messenger.
 * @returns Combined transactions with the original tx prepended.
 */
async function prependPostQuoteTransactions(
  quoteStepTransactions: StepTransaction[],
  quote: TransactionPayQuote<ServerQuote>,
  transaction: TransactionMeta,
  messenger: TransactionPayControllerMessenger,
): Promise<StepTransaction[]> {
  const hasAccountOverride =
    quote.request.from.toLowerCase() !==
    (transaction.txParams.from as Hex).toLowerCase();

  const { gasLimits, maxFeePerGas, maxPriorityFeePerGas } =
    quote.original.client;

  let prependedParams: TransactionParams;

  if (hasAccountOverride) {
    prependedParams = await buildDelegatedOriginalParams(
      transaction,
      messenger,
    );
  } else {
    prependedParams = {
      data: transaction.txParams.data,
      from: transaction.txParams.from,
      to: transaction.txParams.to,
      value: transaction.txParams.value,
    };
  }

  // Ensure the prepended tx carries the same fee caps as the quote steps so
  // it isn't submitted with undefined maxFeePerGas in a non-7702 batch.
  prependedParams.maxFeePerGas = maxFeePerGas ? toHex(maxFeePerGas) : undefined;
  prependedParams.maxPriorityFeePerGas = maxPriorityFeePerGas
    ? toHex(maxPriorityFeePerGas)
    : undefined;

  // The original transaction is estimated ahead of the quote steps, so it owns
  // the leading limit when each transaction has its own.
  if (gasLimits.length > quoteStepTransactions.length) {
    prependedParams.gas = toHex(gasLimits[0]);
  }

  log('Prepending post-quote original tx', { hasAccountOverride });

  return [{ params: prependedParams }, ...quoteStepTransactions];
}

/**
 * Build TransactionParams for a delegation that redeems the original
 * post-quote transaction on behalf of the override account.
 *
 * @param transaction - Original transaction meta to be redeemed.
 * @param messenger - Controller messenger.
 * @returns Transaction params for the delegation tx.
 */
async function buildDelegatedOriginalParams(
  transaction: TransactionMeta,
  messenger: TransactionPayControllerMessenger,
): Promise<TransactionParams> {
  const delegation = await messenger.call(
    'TransactionPayController:getDelegationTransaction',
    { transaction },
  );

  log('Delegation result for post-quote original tx', delegation);

  return {
    data: delegation.data,
    from: transaction.txParams.from,
    to: delegation.to,
    value: delegation.value,
  };
}

/**
 * Validate that the user's source token balance covers the quote's required
 * source amount before submitting on-chain.
 *
 * Reads the live balance via RPC rather than the cached state so it reflects
 * any concurrent spends. Throws fast with a clear error instead of letting
 * the on-chain transaction revert.
 *
 * This is a fast-fail optimisation, not a safety net: if the balance cannot be
 * read the check is skipped and submission proceeds, since the server and the
 * chain still reject an underfunded transaction.
 *
 * @param quote - Server quote containing the required source amount.
 * @param messenger - Controller messenger.
 */
async function validateSourceBalance(
  quote: TransactionPayQuote<ServerQuote>,
  messenger: TransactionPayControllerMessenger,
): Promise<void> {
  const { from } = quote.request;
  const { chainId: sourceChainId, tokenAddress: sourceTokenAddress } =
    getEvmQuoteSource(quote.request);

  const normalizedSourceTokenAddress = normalizeTokenAddress(
    sourceTokenAddress,
    sourceChainId,
    TokenAddressTarget.MetaMask,
  );

  const currentBalance = await getLiveTokenBalanceOrUndefined(
    messenger,
    from,
    sourceChainId,
    normalizedSourceTokenAddress,
  );

  // An unreadable balance is unknown, not insufficient. Submit anyway and let
  // the server and the chain reject a genuinely underfunded transaction.
  if (currentBalance === undefined) {
    log('Skipping source balance check: live balance unavailable', {
      from,
      sourceChainId,
      sourceTokenAddress,
    });
    return;
  }

  const requiredAmount = new BigNumber(quote.sourceAmount.raw);
  const balance = new BigNumber(currentBalance);

  log('Validating source balance', {
    from,
    sourceChainId,
    sourceTokenAddress,
    currentBalance,
    requiredAmount: requiredAmount.toString(10),
  });

  if (balance.isLessThan(requiredAmount)) {
    throw new Error(
      `Insufficient source token balance for server deposit. ` +
        `Required: ${requiredAmount.toString(10)}, ` +
        `Available: ${balance.toString(10)}`,
    );
  }
}

async function submitViaServerExecute(
  quote: TransactionPayQuote<ServerQuote>,
  stepTransactions: StepTransaction[],
  messenger: TransactionPayControllerMessenger,
  transaction: TransactionMeta,
): Promise<string | undefined> {
  const { chainId: sourceChainId } = getEvmQuoteSource(quote.request);

  const delegation = await getServerExecuteDelegation(
    quote,
    stepTransactions.map(({ params }) => params),
    messenger,
    transaction,
  );

  const submitBody: ServerSubmitRequest = {
    provider: quote.original.provider,
    id: quote.original.id,
    chainId: Number(sourceChainId),
    to: delegation.to,
    data: delegation.data,
    value: new BigNumber(delegation.value).toFixed(),
    ...(quote.original.signature
      ? { signature: quote.original.signature }
      : {}),
    ...(delegation.authorizationList?.length
      ? {
          authorizationList: delegation.authorizationList.map((auth) => ({
            chainId: Number(auth.chainId),
            address: auth.address,
            nonce: Number(auth.nonce),
            yParity: Number(auth.yParity),
            r: auth.r as Hex,
            s: auth.s as Hex,
          })),
        }
      : {}),
  };

  const submitResponse = await submitServerIntent(messenger, submitBody);

  if (!submitResponse.success) {
    throw new Error(
      `Server submit failed: ${submitResponse.error ?? 'unknown'}`,
    );
  }

  return submitResponse.id;
}

async function submitViaTransactionController(
  quote: TransactionPayQuote<ServerQuote>,
  stepTransactions: StepTransaction[],
  messenger: TransactionPayControllerMessenger,
  transaction: TransactionMeta,
  gasPayment: GasPayment,
): Promise<void> {
  const { from } = quote.request;
  const { chainId: sourceChainId } = getEvmQuoteSource(quote.request);
  const { gasLimits, is7702 } = quote.original.client;
  const { excludeNativeTokenForFee, gasFeeToken } = gasPayment;

  const networkClientId = getNetworkClientId(messenger, sourceChainId);

  const { authorizationsToSign, preSignedAuthorizations } =
    getUpgradeAuthorizations(quote, transaction);

  log('Submitting via TransactionController', {
    from,
    gasFeeToken,
    is7702,
    networkClientId,
    transactionCount: stepTransactions.length,
    sourceChainId,
  });

  const transactionIds: string[] = [];
  const { end } = collectTransactionIds(
    sourceChainId,
    from,
    messenger,
    (transactionId) => {
      transactionIds.push(transactionId);
      updateTransaction(
        {
          transactionId: transaction.id,
          messenger,
          note: 'Add required transaction ID from server submission',
        },
        (tx) => {
          tx.requiredTransactionIds ??= [];
          tx.requiredTransactionIds.push(transactionId);
        },
      );
    },
  );

  try {
    if (stepTransactions.length === 1) {
      const { params, type } = stepTransactions[0];

      const addTransactionOptions = {
        excludeNativeTokenForFee,
        gasFeeToken,
        isGasFeeSponsored: gasPayment.isGasFeeSponsored,
        isInternal: true,
        networkClientId,
        origin: ORIGIN_METAMASK,
        requireApproval: false,
        type,
      };

      log('Calling addTransaction', {
        params,
        options: addTransactionOptions,
      });

      await messenger.call(
        'TransactionController:addTransaction',
        {
          ...params,
          ...(authorizationsToSign
            ? { authorizationList: authorizationsToSign }
            : {}),
        },
        addTransactionOptions,
      );
    } else {
      const gasLimit7702 = is7702 ? toHex(gasLimits[0]) : undefined;

      const batchTransactions = stepTransactions.map(({ params, type }) => {
        // params.gas was already resolved correctly by buildStepTransaction
        // (indexed by quote-step position), so use it directly. Indexing
        // the step position into gasLimits would be wrong when payment-
        // override or post-quote transactions are prepended. In an EIP-7702
        // batch, the outer limit is passed as gasLimit7702 and nested gas is
        // not supported, so it is omitted.
        const gas =
          gasLimit7702 === undefined
            ? (params.gas as Hex | undefined)
            : undefined;

        return {
          params: {
            data: params.data as Hex,
            gas,
            maxFeePerGas: params.maxFeePerGas as Hex,
            maxPriorityFeePerGas: params.maxPriorityFeePerGas as Hex,
            to: params.to as Hex,
            value: params.value as Hex,
          },
          type,
        };
      });

      const addTransactionBatchOptions = {
        from,
        ...(preSignedAuthorizations
          ? { authorizationList: preSignedAuthorizations }
          : {}),
        ...(gasLimit7702 === undefined
          ? { disable7702: true }
          : {
              disable7702: false,
              disableHook: true,
              disableSequential: true,
              gasLimit7702,
            }),
        excludeNativeTokenForFee,
        gasFeeToken,
        isGasFeeSponsored: gasPayment.isGasFeeSponsored,
        isInternal: true,
        networkClientId,
        origin: ORIGIN_METAMASK,
        overwriteUpgrade: true,
        requireApproval: false,
        transactions: batchTransactions,
      };

      log('Calling addTransactionBatch', addTransactionBatchOptions);

      await messenger.call(
        'TransactionController:addTransactionBatch',
        addTransactionBatchOptions,
      );
    }
  } finally {
    end();
  }

  log('Server transactions added', transactionIds);

  await Promise.all(
    transactionIds.map((txId) => waitForTransactionConfirmed(txId, messenger)),
  );

  log('Server transactions confirmed', transactionIds);

  logGasPaymentOutcome(
    gasPayment,
    transactionIds.map((txId) => getTransaction(txId, messenger)),
  );

  const lastId = transactionIds.at(-1);
  const sourceHash = lastId
    ? getTransaction(lastId, messenger)?.hash
    : undefined;

  if (sourceHash) {
    updateTransaction(
      {
        transactionId: transaction.id,
        messenger,
        note: 'Add source hash from server transaction submission',
      },
      (tx) => {
        tx.metamaskPay ??= {};
        tx.metamaskPay.sourceHash = sourceHash;
      },
    );
  }
}

/**
 * EIP-7702 authorizations that upgrade the account when submitting a
 * same-chain quote with embedded calls through TransactionController.
 *
 * The provider runs the calls through the account's delegation, so the account
 * must have smart-account code by the time they execute, even when the quote is
 * a single transaction.
 *
 * `authorizationsToSign` only hold the address and chain ID, as
 * TransactionController signs them as `from` with the correct nonce. It is
 * needed by `addTransaction`, which does not upgrade the account itself.
 *
 * `preSignedAuthorizations` are only returned with an account override, as the
 * account that owns the calls signed them rather than the sender, so
 * TransactionController cannot sign them. Without an override,
 * `addTransactionBatch` upgrades the sender itself.
 *
 * @param quote - Server quote.
 * @param transaction - Original transaction meta.
 * @returns Authorizations for TransactionController to sign, and pre-signed
 * authorizations from the account override.
 */
function getUpgradeAuthorizations(
  quote: TransactionPayQuote<ServerQuote>,
  transaction: TransactionMeta,
): {
  authorizationsToSign?: AuthorizationList;
  preSignedAuthorizations?: AuthorizationList;
} {
  const { authorizationList, input, output } = quote.original;

  const isSameChain =
    parseCaipAssetType(input.asset).chainId ===
    parseCaipAssetType(output.asset).chainId;

  if (!authorizationList?.length || !isSameChain) {
    return {};
  }

  const hasAccountOverride =
    quote.request.from.toLowerCase() !==
    (transaction.txParams.from as Hex).toLowerCase();

  return {
    authorizationsToSign: authorizationList.map(({ address, chainId }) => ({
      address,
      chainId: toHex(chainId),
    })),
    ...(hasAccountOverride
      ? {
          preSignedAuthorizations: authorizationList.map(
            mapSignedAuthorization,
          ),
        }
      : {}),
  };
}

function mapSignedAuthorization(
  authorization: ServerAuthorization,
): AuthorizationList[number] {
  return {
    address: authorization.address,
    chainId: toHex(authorization.chainId),
    nonce: toHex(authorization.nonce),
    r: authorization.r,
    s: authorization.s,
    yParity: toHex(authorization.yParity),
  };
}

async function submitSignatureStep(
  step: ServerSignatureStep,
  from: Hex,
  messenger: TransactionPayControllerMessenger,
): Promise<void> {
  const { sign, post } = step;

  const typedData = {
    domain: sign.domain,
    types: {
      ...sign.types,
      EIP712Domain: deriveEIP712DomainType(sign.domain),
    },
    primaryType: sign.primaryType,
    message: sign.value,
  };

  log('Signing typed data for signature step', {
    primaryType: sign.primaryType,
  });

  const signature = await messenger.call(
    'KeyringController:signTypedMessage',
    { from, data: JSON.stringify(typedData) },
    SignTypedDataVersion.V4,
  );

  await postSignatureStepResult(
    post.endpoint,
    post.method,
    post.body,
    signature,
    post.signatureFormat,
  );
}

async function postSignatureStepResult(
  endpoint: string,
  method: string,
  body: Record<string, unknown>,
  signature: string,
  signatureFormat: 'queryParam' | 'rsv',
): Promise<void> {
  let url = endpoint;
  let postBody: Record<string, unknown>;

  if (signatureFormat === 'queryParam') {
    url = `${endpoint}?signature=${signature}`;
    postBody = body;
  } else {
    // eslint-disable-next-line id-length
    const r = signature.slice(0, 66);
    // eslint-disable-next-line id-length
    const s = `0x${signature.slice(66, 130)}`;
    // eslint-disable-next-line id-length
    const v = parseInt(signature.slice(130, 132), 16);
    postBody = { ...body, signature: { r, s, v } };
  }

  log('Posting signature step result', { url, signatureFormat });

  let result: unknown;

  try {
    const response = await successfulFetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(postBody),
    });

    result = await response.json();
  } catch (error) {
    throw new Error(`Signature step POST failed: ${(error as Error).message}`);
  }

  log('Signature step POST response', result);

  // For rsv-format steps (HyperLiquid exchange endpoint) the response body
  // carries an explicit status field. Validate it here so a failed deposit
  // throws immediately rather than silently proceeding to the polling phase.
  if (signatureFormat === 'rsv') {
    const status = (result as { status?: string })?.status;

    if (status !== 'ok') {
      throw new Error(
        `Signature step rejected by server: ${JSON.stringify(result)}`,
      );
    }
  }
}

function deriveEIP712DomainType(
  domain: Record<string, unknown>,
): { name: string; type: string }[] {
  return Object.keys(DOMAIN_FIELD_MAP)
    .filter((key) => Object.prototype.hasOwnProperty.call(domain, key))
    .map((key) => DOMAIN_FIELD_MAP[key]);
}

/**
 * Poll the server until the intent reaches a terminal status.
 *
 * Failures and timeouts are returned rather than thrown so callers can clean
 * up first, such as sweeping a deposit wallet refund.
 *
 * The server owns the provider-specific timeout and reports it as a `TIMEOUT`
 * status, so there is no local polling timeout.
 *
 * Elapsed time is measured from the parent transaction's `submittedTime`, set
 * when the pay publish hook starts, so it carries over a restart.
 *
 * @param serverRequest - Server request being polled.
 * @param serverRequest.id - ID to poll, either the quote ID or the ID returned by
 * the server submit.
 * @param serverRequest.provider - Provider the request was submitted to.
 * @param messenger - Controller messenger.
 * @param transactionId - ID of the parent transaction.
 * @returns The terminal status and the target-chain hash when reported.
 */
export async function waitForServerCompletion(
  serverRequest: ServerRequest,
  messenger: TransactionPayControllerMessenger,
  transactionId: string,
): Promise<ServerCompletion> {
  const pollingInterval = getServerPollingInterval(messenger);

  log('Server polling config', { pollingInterval });

  const startTime =
    getTransaction(transactionId, messenger)?.submittedTime ?? Date.now();

  let lastStatus: ServerStatus | undefined;
  let sourceHashEmitted = false;
  let sourceLogs: ServerStatusLog[] | undefined;

  while (true) {
    let statusResponse: ServerStatusResponse | undefined;

    try {
      const tx = getTransaction(transactionId, messenger);
      // A Lighter withdrawal has no on-chain source transaction. The hash the
      // status endpoint reports for it is the Lighter transfer hash, which the
      // endpoint rejects as a `hash` input, so the quote ID alone tracks it.
      const hash = serverRequest.skipSourceHash
        ? undefined
        : (tx?.metamaskPay?.sourceHash ?? tx?.hash);

      sourceLogs ??= await getSourceLogs(hash, messenger);

      statusResponse = await getServerStatus(messenger, {
        elapsedMs: Date.now() - startTime,
        hash,
        id: serverRequest.id,
        logs: sourceLogs,
        provider: serverRequest.provider,
      });
    } catch (error) {
      if (isClientError(error)) {
        throw error;
      }

      log('Polling network error', error);
    }

    if (statusResponse) {
      log('Polled status', statusResponse.status, statusResponse);

      if (!sourceHashEmitted && statusResponse.sourceHash) {
        sourceHashEmitted = true;
        const { sourceHash } = statusResponse;

        updateTransaction(
          {
            transactionId,
            messenger,
            note: 'Add source hash from server status',
          },
          (tx) => {
            tx.metamaskPay ??= {};
            tx.metamaskPay.sourceHash = sourceHash;
          },
        );
      }

      const { status, targetHash } = statusResponse;

      if (
        status === ServerStatus.Confirmed ||
        status === ServerStatus.Failed ||
        status === ServerStatus.Refunded
      ) {
        return { status, targetHash };
      }

      if (status === ServerStatus.Timeout) {
        return { lastStatus, status };
      }

      lastStatus = status;
    }

    await new Promise((resolve) => setTimeout(resolve, pollingInterval));
  }
}

/**
 * Retrieve the receipt logs of the local transaction with the given hash.
 *
 * Falls back to fetching the receipt from the network when the local
 * transaction has none, such as when a publish hook marks it as intent
 * complete without the receipt being tracked.
 *
 * @param hash - Hash of the source transaction.
 * @param messenger - Controller messenger.
 * @returns The receipt logs, or undefined if no matching receipt is found.
 */
async function getSourceLogs(
  hash: string | undefined,
  messenger: TransactionPayControllerMessenger,
): Promise<ServerStatusLog[] | undefined> {
  if (!hash) {
    return undefined;
  }

  const { transactions } = messenger.call('TransactionController:getState');

  const sourceTransaction = transactions.find(
    (tx) => tx.hash?.toLowerCase() === hash.toLowerCase(),
  );

  if (!sourceTransaction) {
    return undefined;
  }

  const localLogs = sourceTransaction.txReceipt?.logs as
    | ReceiptLog[]
    | undefined;

  const logs = localLogs?.length
    ? localLogs
    : await getNetworkReceiptLogs(hash, sourceTransaction.chainId, messenger);

  if (!logs?.length) {
    return undefined;
  }

  return logs.map(({ address, data, topics }) => ({
    address: address as Hex,
    data: data as Hex,
    topics: topics as Hex[],
  }));
}

/**
 * Fetch the receipt logs of a transaction from the network.
 *
 * @param hash - Hash of the transaction.
 * @param chainId - Chain ID of the transaction.
 * @param messenger - Controller messenger.
 * @returns The receipt logs, or undefined if the receipt is unavailable.
 */
async function getNetworkReceiptLogs(
  hash: string,
  chainId: Hex,
  messenger: TransactionPayControllerMessenger,
): Promise<ReceiptLog[] | undefined> {
  try {
    const receipt = await rpcRequest<{ logs?: ReceiptLog[] } | null>({
      messenger,
      chainId,
      method: 'eth_getTransactionReceipt',
      params: [hash],
    });

    return receipt?.logs;
  } catch (error) {
    log('Failed to fetch source receipt', { error, hash });
    return undefined;
  }
}

/**
 * Determine if an error is a client error response from the server.
 *
 * @param error - Error thrown when fetching the status.
 * @returns True if the server responded with a non-retryable 4xx status.
 */
function isClientError(error: unknown): boolean {
  return (
    error instanceof ServerApiError &&
    error.status >= 400 &&
    error.status < 500 &&
    !RETRYABLE_CLIENT_ERROR_STATUSES.includes(error.status)
  );
}
