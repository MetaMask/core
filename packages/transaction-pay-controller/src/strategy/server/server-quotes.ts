import { Interface } from '@ethersproject/abi';
import type { Hex } from '@metamask/byte-utils';
import { isStrictHexString } from '@metamask/byte-utils';
import { toHex } from '@metamask/controller-utils';
import type {
  AuthorizationList,
  TransactionMeta,
} from '@metamask/transaction-controller';
import type { CaipAssetType } from '@metamask/utils';
import { createModuleLogger } from '@metamask/utils';
import { BigNumber } from 'bignumber.js';

import {
  AMOUNT_TOO_HIGH_ERROR_CODE,
  CHAIN_ID_HYPERCORE,
  TransactionPayStrategy,
} from '../../constants.js';
import { projectLogger } from '../../logger.js';
import type {
  FiatRates,
  LegacyPayStrategyQuotesRequest,
  QuoteRequest,
  TransactionPayControllerMessenger,
  TransactionPayFees,
  TransactionPayQuote,
} from '../../types.js';
import { getAssetAccount } from '../../utils/account.js';
import {
  getFiatValueFromUsd,
  getRelayerNetworkFee,
} from '../../utils/amounts.js';
import {
  getSlippage,
  isEIP7702Chain,
  isServerGaslessEnabled,
} from '../../utils/feature-flags.js';
import {
  GasPaymentMode,
  resolveGasPayment,
  resolveGasStationCost,
} from '../../utils/gas-payment.js';
import { calculateGasCost, getGasFee } from '../../utils/gas.js';
import { applyHyperliquidActivationFee } from '../../utils/hyperliquid-activation.js';
import { getMaxQuotes, isAtomicMaxSupported } from '../../utils/max-quote.js';
import type { MaxQuoteDetails } from '../../utils/max-quote.js';
import {
  getPolymarketDepositWalletOverrides,
  getPredictWithdrawFeeTokenAccount,
  getPredictWithdrawSafeAddress,
} from '../../utils/polymarket/withdraw.js';
import { processPostQuotePaymentOverride } from '../../utils/post-quote-payment-override.js';
import { reservePostQuoteGas } from '../../utils/post-quote.js';
import {
  estimateSourceGas,
  getSourceTransactions,
} from '../../utils/quote-gas.js';
import type { QuoteGasTransaction } from '../../utils/quote-gas.js';
import { resolveQuoteRecipient } from '../../utils/quote-recipient.js';
import {
  buildCaipAssetType,
  getEvmQuoteSource,
  getTokenFiatRate,
  isNonEvmAsset,
  isPerpsBalanceAsset,
} from '../../utils/token.js';
import { getQuotePricing, TradeType } from '../../utils/trade-type.js';
import { isQuoteError, QuoteError } from '../../utils/validation.js';
import {
  SERVER_HYPERLIQUID_PERPS_USDC_ASSET,
  SERVER_LIGHTER_PERPS_USDC_ASSET,
} from './constants.js';
import { hasServerDepositStep } from './deposit-step.js';
import {
  isLighterAsset,
  isLighterSourceRequest,
  LighterNormalizer,
  processLighterRequest,
  SERVER_LIGHTER_CHAIN_ID,
  SERVER_LIGHTER_PERPS_USDC_ADDRESS,
} from './lighter.js';
import { normalizeServerPerpsRequest } from './perps.js';
import { fetchServerQuote } from './server-api.js';
import { validateServerQuotes } from './server-validation.js';
import type {
  ServerQuote,
  ServerQuotePayload,
  ServerQuoteRequest,
  ServerQuoteResponse,
  ServerQuoteResult,
  ServerTransactionStep,
} from './types.js';

const log = createModuleLogger(projectLogger, 'server-quotes');
const TOKEN_TRANSFER_FOUR_BYTE = '0xa9059cbb';
const TRANSFER_INTERFACE = new Interface([
  'function transfer(address to, uint256 amount)',
]);
const ZERO_AMOUNT = { fiat: '0', human: '0', raw: '0', usd: '0' };
const ZERO_FIAT_VALUE = { fiat: '0', usd: '0' };

/** Provider error code for an amount below the provider minimum. */
const SERVER_AMOUNT_TOO_LOW_CODE = 'AMOUNT_TOO_LOW';

type FulfilledServerQuoteResult = ServerQuoteResult & {
  quote: NonNullable<ServerQuoteResult['quote']>;
};

/**
 * A quote request whose pricing is not yet decided.
 *
 * The pricing basis depends on whether calls end up bundled into the request,
 * so it is derived once the calls are known. A step that bundles calls may pin
 * `amount` itself, in which case that amount wins.
 */
type ServerQuoteRequestDraft = Omit<
  ServerQuoteRequest,
  'amount' | 'tradeType'
> &
  Partial<Pick<ServerQuoteRequest, 'amount'>>;

type SourceNetworkCost = Pick<
  TransactionPayFees['sourceNetwork'],
  'estimate' | 'max'
> & {
  gasLimits: number[];
  is7702: boolean;
  isSourceGasFeeToken?: boolean;
  maxFeePerGas: string | undefined;
  maxPriorityFeePerGas: string | undefined;
};

function isTransactionStep(
  step: ServerQuote['steps'][number],
): step is ServerTransactionStep {
  return step.type === 'transaction';
}

/**
 * Fetch server intents-api quotes and normalize them into Transaction Pay quotes.
 *
 * @param request - Quote request context.
 * @returns Normalized server strategy quotes.
 */
export async function getServerQuotes(
  request: LegacyPayStrategyQuotesRequest,
): Promise<TransactionPayQuote<ServerQuote>[]> {
  const quoteRequests = request.requests.filter(shouldRequestQuote);

  log('Fetching quotes', { quoteRequests });

  const quotes = (
    await Promise.all(
      quoteRequests.map((quoteRequest) =>
        getQuotesForRequest(quoteRequest, request),
      ),
    )
  ).flat();

  if (quotes.length) {
    await validateServerQuotes({
      messenger: request.messenger,
      quotes,
      signal: request.signal,
      transaction: request.transaction,
    });
  }

  return quotes;
}

async function getQuotesForRequest(
  quoteRequest: QuoteRequest,
  fullRequest: LegacyPayStrategyQuotesRequest,
): Promise<TransactionPayQuote<ServerQuote>[]> {
  try {
    if (quoteRequest.isMaxAmount) {
      return await getMaxQuotes({
        fullRequest,
        getQuoteDetails: getServerMaxQuoteDetails,
        getQuotes: (request, transaction) =>
          fetchQuotes(request, { ...fullRequest, transaction }),
        request: quoteRequest,
        requote: (quote, request, transaction) =>
          requoteProvider(
            request,
            { ...fullRequest, transaction },
            quote.original,
          ),
      });
    }

    const quotes = await fetchQuotes(quoteRequest, fullRequest);

    if (!quoteRequest.isPostQuote) {
      return quotes;
    }

    // Post-quote flows commit the whole source balance, so any gas paid in the
    // source token has to be reserved by re-quoting the same provider for less.
    return await Promise.all(
      quotes.map((quote) =>
        reservePostQuoteGas({
          quote,
          requote: (adjustedRequest) =>
            requoteProvider(adjustedRequest, fullRequest, quote.original),
        }),
      ),
    );
  } catch (error) {
    log('Error fetching quotes', { error });

    if (isQuoteError(error)) {
      throw error;
    }

    return [];
  }
}

async function requoteProvider(
  quoteRequest: QuoteRequest,
  fullRequest: LegacyPayStrategyQuotesRequest,
  { provider }: ServerQuote,
): Promise<TransactionPayQuote<ServerQuote>> {
  const [quote] = await fetchQuotes(quoteRequest, fullRequest, provider);

  if (!quote) {
    throw new Error(`No re-quote from provider: ${provider}`);
  }

  return quote;
}

async function fetchQuotes(
  quoteRequest: QuoteRequest,
  fullRequest: LegacyPayStrategyQuotesRequest,
  provider?: string,
): Promise<TransactionPayQuote<ServerQuote>[]> {
  const { accountSupports7702, messenger, signal, transaction } = fullRequest;

  // Normalize Lighter requests up front before other normalization
  const lighterNormalized =
    LighterNormalizer.normalizeLighterRequest(quoteRequest);

  const normalizedRequest = await applyHyperliquidActivationFee(
    normalizeServerPerpsRequest(lighterNormalized, transaction),
    messenger,
    transaction,
    signal,
  );

  const { hyperliquidActivationFeeUsd } = normalizedRequest;

  const body = await buildServerQuoteRequest(
    normalizedRequest,
    transaction,
    messenger,
    accountSupports7702,
  );

  if (provider) {
    body.providers = [provider];
  }

  log('Request body', body);

  const response = await fetchServerQuote(messenger, body, signal);

  log('Raw quote response', response);

  const fulfilledResults = response.results.filter(
    (result): result is FulfilledServerQuoteResult =>
      isFulfilledResult(result) &&
      (!provider || result.provider === provider) &&
      isUsableDepositAddressQuote(body, result),
  );

  throwIfAmountTooLow(response, fulfilledResults);
  throwIfAmountTooHigh(response, fulfilledResults);

  const executionAccount = transaction.txParams.from as Hex;
  const normalized = await Promise.all(
    fulfilledResults.map((result) =>
      normalizeQuote(
        result,
        {
          ...quoteRequest,
          hyperliquidActivationFeeUsd,
          recipient: getQuoteRecipient(quoteRequest, body, executionAccount),
        },
        messenger,
        body,
        transaction,
        accountSupports7702,
        isSecondLegRequired(body, quoteRequest, transaction, result.quote),
      ),
    ),
  );

  log('Normalized quotes', normalized);

  return normalized;
}

async function buildServerQuoteRequest(
  normalizedRequest: QuoteRequest,
  transaction: TransactionMeta,
  messenger: TransactionPayControllerMessenger,
  accountSupports7702: boolean,
): Promise<ServerQuoteRequest> {
  const {
    atomic,
    from,
    isTrueExactOutput,
    isMaxAmount,
    isPolymarketDepositWallet,
    isPostQuote,
    refundTo,
    sourceTokenAmount,
    targetAmountMinimum,
    targetChainId,
    targetTokenAddress,
  } = normalizedRequest;
  // A Lighter balance is not an EVM token, so it has no source chain or token
  // address.
  const evmSource = isLighterSourceRequest(normalizedRequest)
    ? undefined
    : getEvmQuoteSource(normalizedRequest);

  const singleData = getSingleTransactionData(transaction);
  const isHypercore = targetChainId === CHAIN_ID_HYPERCORE;
  const isTokenTransfer =
    !isHypercore &&
    atomic !== false &&
    !isPostQuote &&
    !isPolymarketDepositWallet &&
    !normalizedRequest.skipProcessTransactions &&
    Boolean(singleData?.startsWith(TOKEN_TRANSFER_FOUR_BYTE));

  // `from` is the payer, which differs from the account the transaction's calls
  // run from when an account override (e.g. Money Account) is active.
  const executionAccount = transaction.txParams.from as Hex;

  const tokenTransferRecipient =
    isTokenTransfer && singleData
      ? decodeTransferRecipient(singleData)
      : undefined;

  const override = await processPostQuotePaymentOverride({
    messenger,
    request: normalizedRequest,
    transaction,
  });

  const lighter = await processLighterRequest(
    normalizedRequest,
    executionAccount,
  );

  // Lighter takes the account index as the recipient, not an address.
  const recipient =
    lighter?.recipient ??
    getNonEvmTargetRecipient(messenger, normalizedRequest, executionAccount) ??
    (await resolveQuoteRecipient({
      messenger,
      request: {
        ...normalizedRequest,
        recipient: override?.recipient ?? tokenTransferRecipient,
      },
      transaction,
    }));

  const isHypercoreSource = evmSource?.chainId === CHAIN_ID_HYPERCORE;

  // Deposit wallet withdraws are broadcast by the Polymarket relayer rather
  // than as a gasless EIP-7702 batch, so the provider must not quote gasless.
  const supportsGasless =
    isServerGaslessEnabled(messenger) &&
    !isHypercoreSource &&
    evmSource !== undefined &&
    !isPolymarketDepositWallet &&
    accountSupports7702 &&
    isEIP7702Chain(messenger, evmSource.chainId);

  const body: ServerQuoteRequestDraft = {
    sourceAsset: evmSource
      ? buildServerAsset(
          evmSource.chainId,
          evmSource.tokenAddress,
          normalizedRequest,
        )
      : normalizedRequest.sourceAssetId,
    targetAsset: buildServerAsset(
      targetChainId,
      targetTokenAddress,
      normalizedRequest,
      normalizedRequest.targetAssetIdOverride,
    ),
    sender: from,
    recipient,
    slippage: Math.round(
      getSlippage(
        messenger,
        evmSource?.chainId ?? targetChainId,
        evmSource?.tokenAddress ?? targetTokenAddress,
      ) * 10000,
    ),
    supportsGasless,
  };

  if (isPolymarketDepositWallet && evmSource) {
    await applyDepositWalletOverrides(
      body,
      from,
      evmSource.chainId,
      messenger,
      normalizedRequest,
    );
  }

  if (lighter?.sender) {
    body.sender = lighter.sender;
  }

  const hasNoData = singleData === undefined || singleData === '0x';
  const skipDelegation =
    hasNoData ||
    isTokenTransfer ||
    isHypercore ||
    isHypercoreSource ||
    Boolean(lighter) ||
    // EVM calls cannot run on a non-EVM target chain.
    isNonEvmTarget(normalizedRequest) ||
    // Explicitly non-atomic requests want the calls run after settlement, so
    // they must not be embedded in the quote.
    atomic === false ||
    (isPostQuote ?? false) ||
    // Max requests only embed calls when quoted atomically, as the calls must
    // be re-encoded for the amount the max quote delivers.
    (isMaxAmount === true &&
      !isAtomicMaxSupported({
        messenger,
        request: normalizedRequest,
        transaction,
      })) ||
    // The deposit wallet funds the quote with a plain token transfer, so there
    // are no calls to embed.
    (isPolymarketDepositWallet ?? false);

  if (override) {
    body.amount = override.amount;
    body.calls = override.calls;

    if (override.authorizationList?.length) {
      body.authorizationList = normalizeAuthorizationList(
        override.authorizationList,
      );
    }
  } else if (!skipDelegation) {
    const delegation = await messenger.call(
      'TransactionPayController:getDelegationTransaction',
      { transaction },
    );

    body.calls = [
      {
        data: buildTransferData(executionAccount, targetAmountMinimum),
        to: targetTokenAddress,
        value: '0x0',
      },
      {
        data: delegation.data,
        to: delegation.to,
        value: delegation.value,
      },
    ];

    // Prefer atomic execution, but let providers that cannot run the calls
    // still quote for the funds. The response determines whether execution is
    // deferred. Post-quote flows submit their own calls and must not opt in.
    // Max quotes whose calls are deferred run the calls as a second leg.
    if (
      canDeferCalls({
        accountSupports7702,
        messenger,
        targetChainId,
        transaction,
      })
    ) {
      body.supportsDeferredCalls = true;
    }

    if (delegation.authorizationList?.length) {
      body.authorizationList = normalizeAuthorizationList(
        delegation.authorizationList,
      );
    }
  } else if (isPostQuote || atomic === false) {
    // Honour the caller's refund address so a failed quote refunds the account
    // the funds came from, such as the Predict Safe, rather than the payer. A
    // deposit wallet refund address is kept, as the sweep reads refunds there.
    body.refundTo ??= refundTo;
  }

  const pricing = getQuotePricing({
    hasCalls: Boolean(body.calls?.length),
    isTrueExactOutput,
    sourceTokenAmount,
    targetAmountMinimum,
    transaction,
  });

  if (isTrueExactOutput) {
    body.useTrueExactOutput = true;
  }

  return {
    ...body,
    // A step that bundled its own calls has already pinned the amount those
    // calls consume, so it wins over the derived amount.
    amount: body.amount ?? pricing.amount,
    tradeType: pricing.tradeType,
  };
}

/**
 * Whether we can run the calls ourselves after the quote settles without
 * involving the user, so a funds-only quote is acceptable.
 *
 * The second leg is an internal, sponsored EIP-7702 batch on the target chain,
 * so the account must be able to sign EIP-7702 authorizations, the target chain
 * must support EIP-7702, and MetaMask must sponsor gas for the transaction on
 * that chain. Otherwise the user would need native gas on the target chain.
 *
 * Temporarily, only nested transactions are supported as second-leg calls, as
 * they are what the second leg re-encodes for the settled amount. Calls that
 * exist only on the top-level transaction are not deferred, so a provider that
 * cannot execute them declines rather than returning a funds-only quote.
 *
 * @param options - Check options.
 * @param options.accountSupports7702 - Whether the account can sign EIP-7702
 * authorizations.
 * @param options.messenger - Controller messenger.
 * @param options.targetChainId - Chain the second leg would run on.
 * @param options.transaction - Transaction being paid for.
 * @returns Whether the calls can be deferred to a second leg.
 */
function canDeferCalls({
  accountSupports7702,
  messenger,
  targetChainId,
  transaction,
}: {
  accountSupports7702: boolean;
  messenger: TransactionPayControllerMessenger;
  targetChainId: Hex;
  transaction: TransactionMeta;
}): boolean {
  return (
    Boolean(transaction.nestedTransactions?.length) &&
    accountSupports7702 &&
    transaction.isGasFeeSponsored === true &&
    transaction.chainId === targetChainId &&
    isEIP7702Chain(messenger, targetChainId)
  );
}

/**
 * Quote a deposit wallet Predict withdraw from the deposit wallet itself.
 *
 * The deposit wallet funds the provider's deposit address with the USDC.e
 * unwrapped from its pUSD, and is also the refund address so the sweep can wrap
 * any refund back into pUSD.
 *
 * @param body - Quote request body to update.
 * @param from - The user EOA that owns the deposit wallet.
 * @param sourceChainId - Chain the deposit wallet funds the quote from.
 * @param messenger - Controller messenger.
 * @param request - The normalized quote request.
 */
async function applyDepositWalletOverrides(
  body: ServerQuoteRequestDraft,
  from: Hex,
  sourceChainId: Hex,
  messenger: TransactionPayControllerMessenger,
  request: QuoteRequest,
): Promise<void> {
  const { depositWallet, sourceTokenAddress } =
    await getPolymarketDepositWalletOverrides(from, messenger);

  body.sourceAsset = buildServerAsset(
    sourceChainId,
    sourceTokenAddress,
    request,
  );
  body.sender = depositWallet;
  body.refundTo = depositWallet;
  body.useDepositAddress = true;
}

/**
 * Get the declared non-EVM target asset of a quote request, such as a Solana
 * token. Perps balances are excluded, as they have their own handling.
 *
 * @param request - Quote request.
 * @returns The CAIP-19 asset type, or undefined if the target is not a declared
 * non-EVM asset.
 */
function getNonEvmTargetAssetId(
  request: QuoteRequest,
): CaipAssetType | undefined {
  const { targetAssetIdOverride } = request;

  return isNonEvmAsset(targetAssetIdOverride)
    ? targetAssetIdOverride
    : undefined;
}

/**
 * Check if a quote request targets a declared non-EVM asset, such as a Solana
 * token.
 *
 * @param request - Quote request.
 * @returns Whether the target is a declared non-EVM asset.
 */
function isNonEvmTarget(request: QuoteRequest): boolean {
  return getNonEvmTargetAssetId(request) !== undefined;
}

/**
 * Get the recipient of a declared non-EVM target asset: the account on its
 * chain in the same account group as the execution account.
 *
 * @param messenger - Controller messenger.
 * @param request - Quote request.
 * @param executionAccount - Address of the account executing the transaction.
 * @returns The recipient address, or undefined if the target is not a declared
 * non-EVM asset.
 */
function getNonEvmTargetRecipient(
  messenger: TransactionPayControllerMessenger,
  request: QuoteRequest,
  executionAccount: Hex,
): string | undefined {
  const assetId = getNonEvmTargetAssetId(request);

  if (!assetId) {
    return undefined;
  }

  return getAssetAccount(messenger, {
    accountOverride: undefined,
    assetId,
    from: executionAccount,
  }).address;
}

/**
 * Get the recipient to store on a normalized quote request.
 *
 * Lighter account indexes and non-EVM addresses are not Hex, so those keep the
 * original recipient, falling back to the execution account.
 *
 * @param quoteRequest - Original quote request.
 * @param body - Server quote request body.
 * @param executionAccount - Address of the account executing the transaction.
 * @returns The recipient.
 */
function getQuoteRecipient(
  quoteRequest: QuoteRequest,
  body: ServerQuoteRequest,
  executionAccount: Hex,
): Hex {
  if (
    LighterNormalizer.isLighterRequest(quoteRequest) ||
    isNonEvmTarget(quoteRequest)
  ) {
    return quoteRequest.recipient ?? executionAccount;
  }

  return body.recipient as Hex;
}

/**
 * Build the CAIP-19 asset ID the server intents API expects for a token.
 *
 * HyperCore is only used for the Hyperliquid perps margin account, which has
 * no standard CAIP-19 asset ID. Lighter perps requests are normalized with
 * placeholder chain/address values that are mapped to the Lighter asset only
 * when the request is confirmed to be a Lighter request. A declared asset,
 * such as a Solana token, is used as is, as the chain and address only stand
 * in for it.
 *
 * @param chainId - Chain ID of the token.
 * @param tokenAddress - Token address, or the native token address.
 * @param request - The normalized quote request (used to verify Lighter).
 * @param assetIdOverride - CAIP-19 asset type declared for the token, if any.
 * @returns CAIP-19 asset ID.
 */
function buildServerAsset(
  chainId: Hex,
  tokenAddress: Hex,
  request: QuoteRequest,
  assetIdOverride?: CaipAssetType,
): CaipAssetType {
  if (assetIdOverride && !isPerpsBalanceAsset(assetIdOverride)) {
    return assetIdOverride;
  }

  if (chainId === CHAIN_ID_HYPERCORE) {
    return SERVER_HYPERLIQUID_PERPS_USDC_ASSET;
  }

  // Only map the Lighter placeholder to the Lighter asset if this is actually
  // a Lighter request, preventing accidental collisions.
  if (
    LighterNormalizer.isLighterRequest(request) &&
    chainId === SERVER_LIGHTER_CHAIN_ID &&
    tokenAddress.toLowerCase() ===
      SERVER_LIGHTER_PERPS_USDC_ADDRESS.toLowerCase()
  ) {
    return SERVER_LIGHTER_PERPS_USDC_ASSET;
  }

  return buildCaipAssetType(chainId, tokenAddress);
}

function normalizeAuthorizationList(
  authorizationList: AuthorizationList,
): NonNullable<ServerQuoteRequest['authorizationList']> {
  return authorizationList.map((entry) => ({
    address: entry.address,
    chainId: Number(entry.chainId),
    nonce: Number(entry.nonce),
    r: entry.r as Hex,
    s: entry.s as Hex,
    yParity: Number(entry.yParity),
  }));
}

function shouldRequestQuote(quoteRequest: QuoteRequest): boolean {
  return (
    quoteRequest.targetAmountMinimum !== '0' ||
    Boolean(quoteRequest.isPostQuote) ||
    Boolean(quoteRequest.isMaxAmount) ||
    Boolean(quoteRequest.isHyperliquidSource)
  );
}

/**
 * Determines whether the transaction's calls must be submitted as a separate
 * second leg on the target chain after the quote settles.
 *
 * `atomic` is only a hint: whether the calls can be executed by the provider
 * depends on the flow, so this checks what the built request actually carries
 * rather than what the caller asked for. Flows with nothing to run, or that
 * submit their own calls, are excluded.
 *
 * A second leg is needed either because we declined to embed the calls, or
 * because the provider that won the quote told us it will not execute them.
 * Non-atomic post-quote flows always need one: their calls come from the
 * payment override rather than the transaction, and run once funds settle.
 *
 * @param body - The built server quote request.
 * @param quoteRequest - The originating quote request.
 * @param transaction - Original transaction meta.
 * @param quote - The provider's quote payload.
 * @returns `true` when a second leg is required.
 */
function isSecondLegRequired(
  body: ServerQuoteRequest,
  quoteRequest: QuoteRequest,
  transaction: TransactionMeta,
  quote: ServerQuotePayload,
): boolean {
  // Embedded calls are executed by the provider as part of the quote, unless
  // it quoted for the funds alone and told us to run the calls ourselves.
  if (body.calls?.length && !quote.callsDeferred) {
    return false;
  }

  // HyperCore and Lighter settle off-chain, and non-EVM targets off EVM, so
  // there is no EVM transfer to read a settled amount from or calls to run.
  // Checks the built body rather than the original request, since perps
  // deposits are only rewritten there.
  if (
    body.targetAsset === SERVER_HYPERLIQUID_PERPS_USDC_ASSET ||
    body.targetAsset === SERVER_LIGHTER_PERPS_USDC_ASSET ||
    isNonEvmTarget(quoteRequest)
  ) {
    return false;
  }

  // Post-quote flows submit the original transaction alongside the quote, so
  // the second leg never re-runs it. Only non-atomic flows have override calls
  // left to run once the funds settle.
  if (quoteRequest.isPostQuote) {
    return quoteRequest.atomic === false;
  }

  if (
    body.sourceAsset === SERVER_HYPERLIQUID_PERPS_USDC_ASSET ||
    isLighterAsset(body.sourceAsset)
  ) {
    return false;
  }

  // No calls to run. Plain funding transfers and empty calldata are already
  // satisfied by the quote delivering the target token to the recipient.
  if (!transaction.nestedTransactions?.length) {
    return false;
  }

  const singleData = getSingleTransactionData(transaction);

  if (singleData === undefined || singleData === '0x') {
    return false;
  }

  if (singleData.startsWith(TOKEN_TRANSFER_FOUR_BYTE)) {
    return false;
  }

  return true;
}

async function normalizeQuote(
  result: FulfilledServerQuoteResult,
  quoteRequest: QuoteRequest,
  messenger: TransactionPayControllerMessenger,
  body: ServerQuoteRequest,
  transaction: TransactionMeta,
  accountSupports7702: boolean,
  requiresSecondLeg: boolean,
): Promise<TransactionPayQuote<ServerQuote>> {
  const { quote } = result;
  const { gasless } = quote;
  const isInputBased = body.tradeType === TradeType.ExactInput;
  const transactionSteps = quote.steps.filter(isTransactionStep);
  const isSignatureOnly = transactionSteps.length === 0;
  const sourceNetwork = await calculateSourceNetworkCost({
    accountSupports7702,
    gasless: gasless || isSignatureOnly,
    messenger,
    quoteRequest,
    // A Lighter account index is not an address, and only matters for gas
    // estimation of the transaction steps, which a Lighter withdrawal has none of.
    sender: isStrictHexString(body.sender) ? body.sender : quoteRequest.from,
    steps: transactionSteps,
    transaction,
  });

  const targetFiatRate = getTokenFiatRate(
    messenger,
    quoteRequest.targetTokenAddress,
    quoteRequest.targetChainId,
  );

  const sourceFiatRate = getSourceFiatRate(
    messenger,
    quoteRequest,
    targetFiatRate,
  );

  const usdToFiatRate = sourceFiatRate
    ? new BigNumber(sourceFiatRate.fiatRate).dividedBy(sourceFiatRate.usdRate)
    : new BigNumber(1);

  const metaMask = getFiatValueFromUsd(
    new BigNumber(quote.fees.metamask),
    usdToFiatRate,
  );

  // Any reserved HyperLiquid activation fee is withheld from the source send,
  // so it is surfaced in the provider fee as it reduces what the user receives.
  const providerFeeUsd = new BigNumber(quote.fees.provider).plus(
    quoteRequest.hyperliquidActivationFeeUsd ?? '0',
  );

  // Gasless quotes have the provider pay the origin gas and recover it via the
  // provider fee, so it is reported as the network fee.
  const fees =
    gasless && quote.fees.network !== undefined
      ? getRelayerNetworkFee({
          networkFeeUsd: new BigNumber(quote.fees.network),
          providerFeeUsd,
          usdToFiatRate,
        })
      : {
          provider: getFiatValueFromUsd(providerFeeUsd, usdToFiatRate),
          sourceNetwork: {
            estimate: sourceNetwork.estimate,
            max: sourceNetwork.max,
          },
        };

  return {
    dust: ZERO_FIAT_VALUE,
    estimatedDuration: quote.duration,
    fees: {
      ...(sourceNetwork.isSourceGasFeeToken
        ? { isSourceGasFeeToken: true }
        : {}),
      metaMask,
      provider: fees.provider,
      sourceNetwork: fees.sourceNetwork,
      targetNetwork: ZERO_FIAT_VALUE,
    },
    isInputBased,
    original: {
      ...(body.authorizationList?.length && !quote.callsDeferred
        ? { authorizationList: body.authorizationList }
        : {}),
      client: {
        gasLimits: sourceNetwork.gasLimits,
        is7702: sourceNetwork.is7702,
        maxFeePerGas: sourceNetwork.maxFeePerGas,
        maxPriorityFeePerGas: sourceNetwork.maxPriorityFeePerGas,
      },
      duration: quote.duration,
      fees: quote.fees,
      gasless,
      id: quote.id,
      input: quote.input,
      output: quote.output,
      provider: result.provider,
      sender: body.sender,
      ...(quote.signature ? { signature: quote.signature } : {}),
      steps: quote.steps,
    },
    request: quoteRequest,
    requiresSecondLeg,
    sourceAmount: {
      fiat: sourceFiatRate
        ? new BigNumber(quote.input.formatted)
            .multipliedBy(sourceFiatRate.fiatRate)
            .toString(10)
        : '0',
      human: quote.input.formatted,
      raw: quote.input.raw,
      usd: sourceFiatRate
        ? new BigNumber(quote.input.formatted)
            .multipliedBy(sourceFiatRate.usdRate)
            .toString(10)
        : '0',
    },
    strategy: TransactionPayStrategy.Server,
    targetAmount: {
      fiat: targetFiatRate
        ? new BigNumber(quote.output.formatted)
            .multipliedBy(targetFiatRate.fiatRate)
            .toString(10)
        : '0',
      usd: targetFiatRate
        ? new BigNumber(quote.output.formatted)
            .multipliedBy(targetFiatRate.usdRate)
            .toString(10)
        : '0',
    },
  };
}

/**
 * Get the fiat rate of the source of a quote request.
 *
 * A Lighter balance is USDC, priced 1:1 with USD, so its rate is the USD to
 * fiat rate, which any priced token gives, such as the target token.
 *
 * @param messenger - Controller messenger.
 * @param quoteRequest - Quote request.
 * @param targetFiatRate - Fiat rate of the target token, if priced.
 * @returns The fiat rate of the source, or undefined if it is not priced.
 */
function getSourceFiatRate(
  messenger: TransactionPayControllerMessenger,
  quoteRequest: QuoteRequest,
  targetFiatRate: FiatRates | undefined,
): FiatRates | undefined {
  if (isLighterSourceRequest(quoteRequest)) {
    return (
      targetFiatRate && {
        fiatRate: new BigNumber(targetFiatRate.fiatRate)
          .dividedBy(targetFiatRate.usdRate)
          .toString(10),
        usdRate: '1',
      }
    );
  }

  const { chainId, tokenAddress } = getEvmQuoteSource(quoteRequest);

  return getTokenFiatRate(messenger, tokenAddress, chainId);
}

async function calculateSourceNetworkCost({
  accountSupports7702,
  gasless,
  messenger,
  quoteRequest,
  sender,
  steps,
  transaction,
}: {
  accountSupports7702: boolean | undefined;
  gasless: boolean;
  messenger: TransactionPayControllerMessenger;
  quoteRequest: QuoteRequest;
  sender: Hex;
  steps: ServerTransactionStep[];
  transaction: TransactionMeta;
}): Promise<SourceNetworkCost> {
  const noFees = {
    estimate: ZERO_AMOUNT,
    gasLimits: [],
    is7702: false,
    max: ZERO_AMOUNT,
    maxFeePerGas: undefined,
    maxPriorityFeePerGas: undefined,
  };

  // A Lighter withdrawal has no source chain transaction, so no network fee.
  if (isLighterSourceRequest(quoteRequest)) {
    return noFees;
  }

  const { from, isPolymarketDepositWallet } = quoteRequest;
  const { chainId: sourceChainId, tokenAddress: sourceTokenAddress } =
    getEvmQuoteSource(quoteRequest);

  // A deposit wallet withdraw is broadcast by the Polymarket relayer, which
  // pays the gas, so the user only signs.
  const gasPayment = resolveGasPayment({
    isDelegated: gasless || Boolean(isPolymarketDepositWallet),
    sourceTokenAddress,
    sponsorship: {
      accountSupports7702,
      request: quoteRequest,
      transaction,
    },
  });

  if (gasPayment.mode === GasPaymentMode.Delegation) {
    log('Zeroing source network fees as the user does not pay origin gas', {
      gasless,
      isPolymarketDepositWallet,
    });
    return noFees;
  }

  if (gasPayment.mode === GasPaymentMode.Sponsored) {
    log('Zeroing source network fees for sponsored same-chain server route');

    // Gas limit is zero as sponsored transactions go through the EIP-7702
    // gas station hook and do not require user-paid gas.
    return { ...noFees, gasLimits: [0], is7702: true };
  }

  const firstStep = steps[0];
  const chainIdHex = toHex(firstStep.chainId);

  const needsGasFeeEstimate =
    !firstStep.maxFeePerGas && !firstStep.maxPriorityFeePerGas;

  const gasFeeEstimate = needsGasFeeEstimate
    ? getGasFee(chainIdHex, messenger)
    : { maxFeePerGas: undefined, maxPriorityFeePerGas: undefined };

  const maxFeePerGas = firstStep.maxFeePerGas ?? gasFeeEstimate.maxFeePerGas;
  const maxPriorityFeePerGas =
    firstStep.maxPriorityFeePerGas ?? gasFeeEstimate.maxPriorityFeePerGas;

  // Legacy Safe Predict withdraws hold the source token in the Safe, so deposit
  // routes are estimated from the Safe. Swap routes keep the sender, as DEX
  // aggregators reject contract callers.
  const fromOverride = getPredictWithdrawSafeAddress(
    quoteRequest,
    transaction,
    hasServerDepositStep(steps),
  );

  const quoteTransactions = steps.map((step) =>
    stepToGasTransaction(step, sender),
  );

  const { gasLimits, is7702, totalGasEstimate, totalGasLimit } =
    await estimateSourceGas({
      fromOverride,
      messenger,
      request: quoteRequest,
      transaction,
      transactions: quoteTransactions,
    });

  const estimate = calculateGasCost({
    chainId: chainIdHex,
    gas: totalGasEstimate,
    maxFeePerGas: maxFeePerGas ?? '0',
    maxPriorityFeePerGas: maxPriorityFeePerGas ?? '0',
    messenger,
  });

  const max = calculateGasCost({
    chainId: chainIdHex,
    gas: totalGasLimit,
    isMax: true,
    maxFeePerGas: maxFeePerGas ?? '0',
    maxPriorityFeePerGas: maxPriorityFeePerGas ?? '0',
    messenger,
  });

  const fees = { maxFeePerGas, maxPriorityFeePerGas };

  // Every Predict withdraw holds the source token in the Safe, so the fee token
  // lookup must use it even on swap routes.
  const feeTokenAccount = getPredictWithdrawFeeTokenAccount(
    quoteRequest,
    transaction,
  );

  const gasStationCost = await resolveGasStationCost({
    accountSupports7702,
    feeTokenAccount,
    messenger,
    nativeGasCostRaw: max.raw,
    request: {
      from,
      sourceChainId,
      sourceTokenAddress,
    },
    totalGasEstimate,
    transactions: feeTokenAccount
      ? quoteTransactions
      : getSourceTransactions({
          request: quoteRequest,
          transaction,
          transactions: quoteTransactions,
        }),
  });

  if (!gasStationCost.amount) {
    return { estimate, gasLimits, is7702, max, ...fees };
  }

  log('Using gas fee token for source network', {
    feeTokenAccount,
    gasFeeTokenCost: gasStationCost.amount,
  });

  return {
    estimate: gasStationCost.amount,
    gasLimits,
    is7702,
    isSourceGasFeeToken: true,
    max: gasStationCost.amount,
    ...fees,
  };
}

function getServerMaxQuoteDetails({
  original,
}: TransactionPayQuote<ServerQuote>): MaxQuoteDetails {
  const transactionSteps = original.steps.filter(isTransactionStep);
  const [firstStep] = transactionSteps;

  return {
    gasLimits: original.client.gasLimits,
    gasStationTransactions: firstStep
      ? transactionSteps.map(({ data, to, value }) => ({ data, to, value }))
      : undefined,
    isGasless: original.gasless || !firstStep,
    isSubsidized: original.fees.subsidized,
    targetAmountRaw: original.output.raw,
  };
}

function stepToGasTransaction(
  step: ServerTransactionStep,
  from: Hex,
): QuoteGasTransaction {
  return {
    chainId: toHex(step.chainId),
    data: step.data,
    from,
    to: step.to,
    value: step.value,
  };
}

function getSingleTransactionData(
  transaction: TransactionMeta,
): Hex | undefined {
  for (const nested of transaction.nestedTransactions ?? []) {
    if (nested.data && nested.data !== '0x') {
      return nested.data;
    }
  }

  return transaction.txParams?.data as Hex | undefined;
}

/**
 * Throws a quote error when no provider returned a quote because the amount is
 * below a provider minimum, so clients can tell the user why there is no quote.
 *
 * @param response - Response from the server quote API.
 * @param fulfilledResults - Provider results that returned a usable quote.
 */
function throwIfAmountTooLow(
  response: ServerQuoteResponse,
  fulfilledResults: FulfilledServerQuoteResult[],
): void {
  if (fulfilledResults.length) {
    return;
  }

  const amountTooLowError = response.results.find(
    (result) => result.error?.code === SERVER_AMOUNT_TOO_LOW_CODE,
  )?.error;

  if (amountTooLowError) {
    throw new QuoteError({
      message: amountTooLowError.message,
      reason: 'amount-too-low',
    });
  }
}

/**
 * Throws a quote error when no provider returned a quote because the amount is
 * above a provider maximum, so clients can show the limit and suggest source
 * assets that support higher amounts.
 *
 * @param response - Response from the server quote API.
 * @param fulfilledResults - Provider results that returned a usable quote.
 */
function throwIfAmountTooHigh(
  response: ServerQuoteResponse,
  fulfilledResults: FulfilledServerQuoteResult[],
): void {
  if (fulfilledResults.length) {
    return;
  }

  const amountTooHighError = response.results.find(
    (result) => result.error?.code === AMOUNT_TOO_HIGH_ERROR_CODE,
  )?.error;

  if (!amountTooHighError) {
    return;
  }

  const { alternativeSourceAssets, maxAmountUsd, message } = amountTooHighError;

  throw new QuoteError({
    ...(alternativeSourceAssets?.length ? { alternativeSourceAssets } : {}),
    ...(maxAmountUsd === undefined ? {} : { maxAmountUsd }),
    message,
    reason: 'amount-too-high',
  });
}

function isFulfilledResult(
  result: ServerQuoteResult,
): result is FulfilledServerQuoteResult {
  return (
    result.quote?.id !== undefined &&
    result.quote.input !== undefined &&
    result.quote.output !== undefined
  );
}

/**
 * Whether a quote can be funded as requested. A deposit-address request is only
 * usable when the quote funds the provider with a plain token transfer, since
 * that transfer is what gets replaced by an unwrap straight to the deposit
 * address.
 *
 * @param body - The built server quote request.
 * @param result - Fulfilled provider result.
 * @returns True when the quote is usable.
 */
function isUsableDepositAddressQuote(
  body: ServerQuoteRequest,
  result: FulfilledServerQuoteResult,
): boolean {
  if (!body.useDepositAddress || hasServerDepositStep(result.quote.steps)) {
    return true;
  }

  log('Ignoring deposit address quote without a plain token transfer', {
    provider: result.provider,
  });

  return false;
}

function decodeTransferRecipient(data: Hex): Hex {
  return TRANSFER_INTERFACE.decodeFunctionData(
    'transfer',
    data,
  ).to.toLowerCase() as Hex;
}

function buildTransferData(recipient: Hex, amountRaw: string): Hex {
  return TRANSFER_INTERFACE.encodeFunctionData('transfer', [
    recipient,
    amountRaw,
  ]) as Hex;
}
