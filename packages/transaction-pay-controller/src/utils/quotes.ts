import type { Hex } from '@metamask/byte-utils';
import { TransactionStatus } from '@metamask/transaction-controller';
import type { BatchTransaction } from '@metamask/transaction-controller';
import type { TransactionMeta } from '@metamask/transaction-controller';
import type { Json } from '@metamask/type-utils';
import { createModuleLogger, parseCaipAssetType } from '@metamask/utils';

import { PaymentOverride, TransactionPayStrategy } from '../constants.js';
import { projectLogger } from '../logger.js';
import type {
  EvmPaymentToken,
  QuoteRequest,
  QuoteErrorInfo,
  TransactionData,
  GetBalanceCallback,
  TransactionPayControllerMessenger,
  TransactionPayQuote,
  TransactionPayRequiredToken,
  TransactionPaySourceAmount,
  TransactionPayTotals,
  TransactionPaymentToken,
  UpdateTransactionDataCallback,
} from '../types.js';
import {
  accountSupports7702,
  getAssetAccount,
  getCaipAccountId,
  getEvmAccountAddress,
  getEvmAccountOverride,
  withNonAtomicRequests,
} from './account.js';
import type { AssetAccount } from './account.js';
import { buildNoOpQuote } from './no-op-quote.js';
import { updateSourceAmounts } from './source-amounts.js';
import {
  checkStrategyQuoteSupport,
  checkStrategySupport,
  getStrategiesByName,
  getStrategyByName,
} from './strategy.js';
import {
  buildCaipAssetType,
  computeTokenAmounts,
  getAssetBalance,
  getAssetFiatRate,
  getEvmPaymentToken,
  getLiveTokenBalance,
  getPostQuoteDestinationToken,
  getTokenFiatRate,
  HYPERLIQUID_USDC_STAND_IN_ASSET_ID,
  isHyperliquidAsset,
  isNonEvmPaymentToken,
  isPerpsBalanceAsset,
} from './token.js';
import { calculateTotals } from './totals.js';
import { getTransaction, updateTransaction } from './transaction.js';
import { isQuoteError } from './validation.js';

const DEFAULT_REFRESH_INTERVAL = 30 * 1000; // 30 Seconds

const log = createModuleLogger(projectLogger, 'quotes');

const inFlightQuoteRequests = new Map<string, AbortController>();

/**
 * Helper class for determining quote routing behavior.
 */
export class QuoteRoutingHelper {
  /**
   * Determine whether to skip building a no-op quote.
   *
   * A no-op quote marks a genuine direct route. Skip it for post-quote flows
   * when:
   * - There are no required tokens or the batch has no nested transactions
   *   (e.g. an empty or unencoded placeholder batch whose direct route has not
   *   been validated yet).
   * - A max flow has only zero-amount tokens (pending transfer encoding).
   *
   * @param context - Context for the decision.
   * @param context.isMaxAmount - Whether this is a max amount transaction.
   * @param context.isPostQuote - Whether this is a post-quote flow.
   * @param context.nestedTransactions - Nested batch transactions, if any.
   * @param context.requests - Built quote requests.
   * @param context.tokens - Required tokens for the transaction.
   * @returns True if no-op quote should be skipped.
   */
  static shouldSkipNoOpQuote({
    isMaxAmount,
    isPostQuote,
    nestedTransactions,
    requests,
    tokens,
  }: {
    isMaxAmount: boolean;
    isPostQuote?: boolean;
    nestedTransactions?: TransactionMeta['nestedTransactions'];
    requests: QuoteRequest[];
    tokens: TransactionPayRequiredToken[];
  }): boolean {
    if (requests.length > 0) {
      return false;
    }

    if (!isPostQuote) {
      return false;
    }

    if (!tokens?.length || nestedTransactions?.length === 0) {
      return true;
    }

    if (!isMaxAmount) {
      return false;
    }

    return tokens.every((token) => token.amountRaw === '0');
  }
}

/**
 * Determine whether to skip building a no-op quote for this transaction.
 *
 * @param context - Context for the decision.
 * @returns True if no-op quote should be skipped.
 */
function shouldSkipNoOpQuote(
  context: Parameters<typeof QuoteRoutingHelper.shouldSkipNoOpQuote>[0],
): boolean {
  return QuoteRoutingHelper.shouldSkipNoOpQuote(context);
}

function isTransactionUnapproved(
  transactionId: string,
  messenger: TransactionPayControllerMessenger,
): boolean {
  return (
    getTransaction(transactionId, messenger)?.status ===
    TransactionStatus.unapproved
  );
}

export type UpdateQuotesRequest = {
  getStrategies: (transaction: TransactionMeta) => TransactionPayStrategy[];
  messenger: TransactionPayControllerMessenger;
  transactionData: TransactionData | undefined;
  transactionId: string;
  updateTransactionData: UpdateTransactionDataCallback;
};

/**
 * Update the quotes for a specific transaction.
 *
 * Calls for the same `transactionId` are serialised: a fresh call aborts any
 * previous in-flight call so a slower stale response cannot overwrite a newer
 * one in state.
 *
 * @param request - Request parameters.
 * @returns Boolean indicating if the quotes were updated. Returns `false` when
 * the call was aborted by a subsequent call for the same transaction.
 */
export async function updateQuotes(
  request: UpdateQuotesRequest,
): Promise<boolean> {
  const {
    getStrategies,
    messenger,
    transactionData,
    transactionId,
    updateTransactionData,
  } = request;

  const transaction = getTransaction(transactionId, messenger);

  if (!transaction || !transactionData) {
    throw new Error('Transaction not found');
  }

  if (transaction?.status !== TransactionStatus.unapproved) {
    return false;
  }

  log('Updating quotes', { transactionId });

  const {
    accountOverride,
    atomic: requestedAtomic,
    fiatPayment,
    isTrueExactOutput,
    isHyperliquidSource,
    isMaxAmount,
    isPolymarketDepositWallet,
    isPostQuote,
    isQuoteRequired,
    paymentOverride,
    paymentToken: originalPaymentToken,
    refundTo,
    sourceAmounts,
    tokens,
  } = transactionData;

  const transactionFrom = transaction.txParams.from as Hex;
  const from = getFrom(messenger, transaction, transactionData);

  const controller = abortPreviousAndCreateController(transactionId);
  const { signal } = controller;

  updateTransactionData(transactionId, (data) => {
    data.isLoading = true;
    data.quoteError = undefined;
  });

  try {
    // A perps balance is held by the EVM account that owns the perps account,
    // so it has no account of its own to resolve.
    const sourceAccount =
      originalPaymentToken &&
      isNonEvmPaymentToken(originalPaymentToken) &&
      !isPerpsBalanceAsset(originalPaymentToken.assetId)
        ? getAssetAccount(messenger, {
            accountOverride,
            assetId: originalPaymentToken.assetId,
            from: transactionFrom,
          })
        : undefined;

    const paymentToken = await refreshPaymentTokenBalance({
      // Post-quote payment tokens are received by `accountOverride`.
      from: getEvmAccountAddress(messenger, accountOverride, transactionFrom),
      messenger,
      paymentToken: originalPaymentToken,
      sourceAccount,
      signal,
      transactionId,
      updateTransactionData,
    });

    if (signal.aborted) {
      log('Quote request aborted before building requests', { transactionId });
      return false;
    }

    if (!isTransactionUnapproved(transactionId, messenger)) {
      log('Transaction is no longer unapproved before building requests', {
        transactionId,
      });
      return false;
    }

    // Refreshing the balance above re-derives max source amounts, so read the
    // latest values instead of the snapshot taken before the refresh. Using
    // the snapshot quotes a max amount against a stale balance, which requests
    // a zero source amount when the token was selected before its balance
    // loaded.
    const latestSourceAmounts =
      getSourceAmounts(messenger, transactionId) ?? sourceAmounts;

    const requests = buildQuoteRequests({
      // Post-quote output is received by the EVM account override. Other flows
      // send from the EVM account override, which is already `from`.
      accountOverride: isPostQuote
        ? getEvmAccountOverride(messenger, accountOverride)
        : undefined,
      atomic: requestedAtomic,
      from,
      isTrueExactOutput,
      isHyperliquidSource,
      isMaxAmount: isMaxAmount ?? false,
      isPolymarketDepositWallet,
      isPostQuote,
      paymentOverride,
      paymentToken,
      refundTo,
      sourceAddress: sourceAccount?.address ?? from,
      sourceAmounts: latestSourceAmounts,
      tokens,
      transactionId,
    });

    const supports7702 = accountSupports7702(messenger, from);

    const skipNoOpQuote = shouldSkipNoOpQuote({
      isMaxAmount: isMaxAmount ?? false,
      isPostQuote,
      nestedTransactions: transaction.nestedTransactions,
      requests,
      tokens,
    });

    const { batchTransactions, error, quotes } = await getQuotes(
      transaction,
      from,
      requests,
      paymentToken,
      isQuoteRequired ?? false,
      supports7702,
      getStrategies,
      messenger,
      fiatPayment?.selectedPaymentMethodId,
      signal,
      skipNoOpQuote,
    );

    if (signal.aborted) {
      log('Quote request aborted before persisting results', { transactionId });
      return false;
    }

    const latestTransaction = getTransaction(transactionId, messenger);

    if (latestTransaction?.status !== TransactionStatus.unapproved) {
      log('Transaction is no longer unapproved before persisting results', {
        transactionId,
      });
      return false;
    }

    // No-op quotes mark direct routes. They have no fees or amounts and the
    // transaction is signed and submitted locally, so totals and transaction
    // sync must treat them as "no quotes".
    const executableQuotes = quotes.filter(
      (quote) => quote.strategy !== TransactionPayStrategy.None,
    );

    const totals = calculateTotals({
      fiatPaymentAmount: fiatPayment?.amountFiat,
      messenger,
      quotes: executableQuotes,
      tokens,
      transaction: latestTransaction,
    });

    log('Calculated totals', { transactionId, totals });

    syncTransaction({
      accountOverride,
      batchTransactions,
      selectedFiatPayment: fiatPayment?.selectedPaymentMethodId,
      hasQuotes: executableQuotes.length > 0,
      isPostQuote,
      messenger,
      paymentToken,
      strategy: executableQuotes[0]?.strategy,
      totals,
      transactionId,
    });

    updateTransactionData(transactionId, (data) => {
      // oxlint-disable-next-line typescript/no-unnecessary-type-assertion
      data.quotes = quotes as never;
      data.quoteError = error;
      data.quotesLastUpdated = Date.now();
      data.totals = totals;
    });
  } catch (error) {
    if (signal.aborted) {
      log('Quote request aborted', { transactionId, reason: signal.reason });
      return false;
    }
    throw error;
  } finally {
    if (!signal.aborted && isTransactionUnapproved(transactionId, messenger)) {
      updateTransactionData(transactionId, (data) => {
        data.isLoading = false;
      });
    }
    clearControllerIfCurrent(transactionId, controller);
  }

  return true;
}

/**
 * Get the account that sends quotes for a transaction.
 *
 * @param messenger - Controller messenger.
 * @param transaction - Transaction metadata.
 * @param transactionData - Transaction pay data.
 * @returns The quote sender address.
 */
function getFrom(
  messenger: TransactionPayControllerMessenger,
  transaction: TransactionMeta,
  transactionData: TransactionData,
): Hex {
  const transactionFrom = transaction.txParams.from as Hex;

  // Post-quote output goes to `accountOverride`, so the funds holder sends.
  if (transactionData.isPostQuote) {
    return transactionFrom;
  }

  return getEvmAccountAddress(
    messenger,
    transactionData.accountOverride,
    transactionFrom,
  );
}

/**
 * Sync batch transactions to the transaction meta.
 *
 * @param request - Request object.
 * @param request.accountOverride - Optional ID of an `InternalAccount` overriding the default account.
 * @param request.batchTransactions - Batch transactions to sync.
 * @param request.hasQuotes - Whether MM Pay produced any quotes for this transaction.
 * @param request.isPostQuote - Whether this is a post-quote flow.
 * @param request.messenger - Messenger instance.
 * @param request.paymentToken - Payment token (source for standard flows, destination for post-quote).
 * @param request.selectedFiatPayment - Selected fiat payment method ID.
 * @param request.strategy - Strategy of the executable quotes.
 * @param request.totals - Calculated totals.
 * @param request.transactionId - ID of the transaction to sync.
 */
function syncTransaction({
  accountOverride,
  batchTransactions,
  hasQuotes,
  isPostQuote,
  messenger,
  paymentToken,
  selectedFiatPayment,
  strategy,
  totals,
  transactionId,
}: {
  accountOverride?: string;
  batchTransactions: BatchTransaction[];
  selectedFiatPayment?: string;
  hasQuotes: boolean;
  isPostQuote?: boolean;
  messenger: TransactionPayControllerMessenger;
  paymentToken: TransactionPaymentToken | undefined;
  strategy?: TransactionPayStrategy;
  totals: TransactionPayTotals;
  transactionId: string;
}): void {
  if (!paymentToken && !selectedFiatPayment) {
    return;
  }

  updateTransaction(
    {
      transactionId,
      messenger,
      note: 'Update transaction pay data',
    },
    (tx: TransactionMeta) => {
      tx.batchTransactions = batchTransactions;
      tx.batchTransactionsOptions = {};

      // When MM Pay has produced quotes, it owns submission of this transaction
      // via its strategy publish hook, so the parent must be marked externally
      // signed to skip the local `KeyringController:signTransaction` call.
      // When there are no quotes (e.g. user selected the target token as the
      // payment token in a Predict flow), the transaction falls back to normal
      // local signing, so the flag is cleared to allow that.
      // If gas is sponsored, TC owns this field — it is set based on the
      // Sentinel simulation result and must not be cleared here. Same-token
      // flows (e.g. Monad mUSD withdrawal via a Money Account) produce no
      // quotes but still need external sign because the account cannot sign
      // locally.
      if (!tx.isGasFeeSponsored) {
        tx.isExternalSign = hasQuotes;
      }

      // The legacy chain ID and token address only describe EVM payment
      // tokens, so they are unset for a non-EVM payment token.
      const evmPaymentToken = getEvmPaymentToken(paymentToken);

      tx.metamaskPay = {
        ...tx.metamaskPay,
        accountOverride,
        bridgeFeeFiat: totals.fees.provider.usd,
        chainId: evmPaymentToken?.chainId,
        isPostQuote,
        networkFeeFiat: totals.fees.sourceNetwork.estimate.usd,
        strategy,
        targetFiat: totals.targetAmount.usd,
        tokenAddress: evmPaymentToken?.address,
        totalFiat: totals.total.usd,
      };
    },
  );
}

/**
 * Refresh source amounts and quotes for all transactions if expired.
 *
 * @param messenger - Messenger instance.
 * @param updateTransactionData - Callback to update transaction data.
 * @param getStrategies - Callback to get ordered strategy names for a transaction.
 * @param getBalance - Optional callback to override the source balance used for max-amount calculation.
 */
export async function refreshQuotes(
  messenger: TransactionPayControllerMessenger,
  updateTransactionData: UpdateTransactionDataCallback,
  getStrategies: (transaction: TransactionMeta) => TransactionPayStrategy[],
  getBalance?: GetBalanceCallback,
): Promise<void> {
  const state = messenger.call('TransactionPayController:getState');
  const transactionIds = Object.keys(state.transactionData);

  for (const transactionId of transactionIds) {
    const transactionData = state.transactionData[transactionId];
    const { isLoading, quotes, quotesLastUpdated } = transactionData;

    if (isLoading || !quotes?.length) {
      continue;
    }

    // No-op quotes mark direct routes and have nothing to refresh. They are
    // regenerated whenever the transaction data changes.
    if (
      quotes.every((quote) => quote.strategy === TransactionPayStrategy.None)
    ) {
      continue;
    }

    const strategyName = quotes[0].strategy;
    const strategy = getStrategyByName(strategyName);

    const refreshInterval =
      (await strategy.getRefreshInterval?.({
        chainId: parseCaipAssetType(quotes[0].request.sourceAssetId).chainId,
        messenger,
        transactionId,
      })) ?? DEFAULT_REFRESH_INTERVAL;

    const isExpired = Date.now() - (quotesLastUpdated ?? 0) > refreshInterval;

    if (!isExpired) {
      continue;
    }

    updateTransactionData(transactionId, (data) =>
      updateSourceAmounts(
        transactionId,
        /* oxlint-disable typescript/no-unnecessary-type-assertion */
        data as never,
        /* oxlint-enable typescript/no-unnecessary-type-assertion */
        messenger,
        getBalance,
      ),
    );

    const latestTransactionData = messenger.call(
      'TransactionPayController:getState',
    ).transactionData[transactionId];

    const isUpdated = await updateQuotes({
      getStrategies,
      messenger,
      transactionData: latestTransactionData,
      transactionId,
      updateTransactionData,
    });

    if (isUpdated) {
      log('Refreshed quotes', { transactionId, strategy: strategyName });
    }
  }
}

function abortPreviousAndCreateController(
  transactionId: string,
): AbortController {
  const previous = inFlightQuoteRequests.get(transactionId);

  if (previous && !previous.signal.aborted) {
    log('Aborting previous quote request', { transactionId });
    previous.abort(new Error('Superseded by newer quote request'));
  }

  const controller = new AbortController();
  inFlightQuoteRequests.set(transactionId, controller);
  return controller;
}

function clearControllerIfCurrent(
  transactionId: string,
  controller: AbortController,
): void {
  if (inFlightQuoteRequests.get(transactionId) === controller) {
    inFlightQuoteRequests.delete(transactionId);
  }
}

/**
 * Read the current source amounts for a transaction from controller state.
 *
 * @param messenger - Messenger instance.
 * @param transactionId - ID of the transaction.
 * @returns The source amounts, or `undefined` if the transaction has none.
 */
function getSourceAmounts(
  messenger: TransactionPayControllerMessenger,
  transactionId: string,
): TransactionPaySourceAmount[] | undefined {
  return messenger.call('TransactionPayController:getState').transactionData[
    transactionId
  ]?.sourceAmounts;
}

/**
 * Build quote requests required to retrieve quotes using an EVM payment token.
 *
 * Requests are built the same way for every payment token, identifying the
 * source by its CAIP-19 asset type and the CAIP-10 account holding it.
 * Strategies support or reject them based on the protocol of the source
 * asset. Post-quote flows with a destination token that is neither an EVM
 * token nor a perps balance are not supported and return no requests.
 *
 * @param request - Request parameters.
 * @param request.accountOverride - Optional account receiving post-quote output.
 * @param request.atomic - Whether the target transaction is executed atomically with the Relay quote.
 * @param request.from - Address from which the transaction is sent.
 * @param request.isTrueExactOutput - Whether the recipient must receive exactly the required amount.
 * @param request.isHyperliquidSource - Whether the source of funds is HyperLiquid.
 * @param request.isMaxAmount - Whether the transaction is a maximum amount transaction.
 * @param request.isPolymarketDepositWallet - Whether the source of funds is a Polymarket deposit wallet.
 * @param request.isPostQuote - Whether this is a post-quote flow.
 * @param request.paymentOverride - Optional payment override type for the transaction.
 * @param request.paymentToken - Payment token (source for standard flows, destination for post-quote).
 * @param request.refundTo - Optional address to receive refunds if the Relay transaction fails.
 * @param request.sourceAddress - Address of the account holding the payment token.
 * @param request.sourceAmounts - Source amounts for the transaction.
 * @param request.tokens - Required tokens for the transaction.
 * @param request.transactionId - ID of the transaction.
 * @returns Array of quote requests.
 */
function buildQuoteRequests({
  accountOverride,
  atomic,
  from,
  isTrueExactOutput,
  isHyperliquidSource,
  isMaxAmount,
  isPolymarketDepositWallet,
  isPostQuote,
  paymentOverride,
  paymentToken,
  refundTo,
  sourceAddress,
  sourceAmounts,
  tokens,
  transactionId,
}: {
  accountOverride?: Hex;
  atomic?: boolean;
  from: Hex;
  isTrueExactOutput?: boolean;
  isHyperliquidSource?: boolean;
  isMaxAmount: boolean;
  isPolymarketDepositWallet?: boolean;
  isPostQuote?: boolean;
  paymentOverride?: PaymentOverride;
  paymentToken: TransactionPaymentToken | undefined;
  refundTo?: Hex;
  sourceAddress: string;
  sourceAmounts: TransactionPaySourceAmount[] | undefined;
  tokens: TransactionPayRequiredToken[];
  transactionId: string;
}): QuoteRequest[] {
  if (!paymentToken) {
    return [];
  }

  if (isPostQuote) {
    const evmPaymentToken = getPostQuoteDestinationToken(paymentToken);

    if (!evmPaymentToken) {
      return [];
    }

    return buildPostQuoteRequests({
      accountOverride,
      atomic,
      destinationToken: evmPaymentToken,
      from,
      isHyperliquidSource,
      isMaxAmount,
      isPolymarketDepositWallet,
      paymentOverride,
      refundTo,
      sourceAmounts,
      transactionId,
    });
  }

  // A Hyperliquid balance is stood in for by the USDC it is bridged from, which
  // `isHyperliquidSource` marks. A Lighter balance is the source itself.
  const isHyperliquidBalance = isHyperliquidAsset(paymentToken.assetId);
  const sourceAssetId = isHyperliquidBalance
    ? HYPERLIQUID_USDC_STAND_IN_ASSET_ID
    : paymentToken.assetId;
  const sourceAccountId = getCaipAccountId(sourceAssetId, sourceAddress);

  // Standard flow: source = paymentToken, target = required tokens
  const requests = (sourceAmounts ?? []).map((sourceAmount) => {
    const token = tokens.find(
      (singleToken) => singleToken.address === sourceAmount.targetTokenAddress,
    ) as TransactionPayRequiredToken;

    return {
      atomic,
      from,
      ...(isHyperliquidBalance ? { isHyperliquidSource: true } : {}),
      ...(isTrueExactOutput ? { isTrueExactOutput } : {}),
      isMaxAmount,
      paymentOverride,
      refundTo,
      sourceAccountId,
      sourceAssetId,
      sourceBalanceRaw: paymentToken.balanceRaw,
      sourceTokenAmount: sourceAmount.sourceAmountRaw,
      targetAmountMinimum: token.allowUnderMinimum ? '0' : token.amountRaw,
      ...(token.assetId ? { targetAssetIdOverride: token.assetId } : {}),
      targetChainId: token.chainId,
      targetTokenAddress: token.address,
    };
  });

  if (!requests.length) {
    log('No quote requests', { transactionId });
  }

  return requests;
}

/**
 * Build quote requests for post-quote flows.
 * In this flow, the source is the transaction's required token,
 * and the target is the user's selected destination token (paymentToken).
 *
 * @param request - Request parameters.
 * @param request.accountOverride - Optional account receiving the output.
 * @param request.atomic - Whether the target transaction is executed atomically with the Relay quote.
 * @param request.destinationToken - Destination token (paymentToken in post-quote mode).
 * @param request.from - Address from which the transaction is sent.
 * @param request.isHyperliquidSource - Whether the source of funds is HyperLiquid.
 * @param request.isMaxAmount - Whether the transaction is a maximum amount transaction.
 * @param request.isPolymarketDepositWallet - Whether the source of funds is a Polymarket deposit wallet.
 * @param request.paymentOverride - Optional payment override type for the transaction.
 * @param request.refundTo - Optional address to receive refunds if the Relay transaction fails.
 * @param request.sourceAmounts - Source amounts for the transaction (includes source token info).
 * @param request.transactionId - ID of the transaction.
 * @returns Array of quote requests for post-quote flow.
 */
function buildPostQuoteRequests({
  accountOverride,
  atomic,
  destinationToken,
  from,
  isHyperliquidSource,
  isMaxAmount,
  isPolymarketDepositWallet,
  paymentOverride,
  refundTo,
  sourceAmounts,
  transactionId,
}: {
  accountOverride?: Hex;
  atomic?: boolean;
  destinationToken: EvmPaymentToken;
  from: Hex;
  isHyperliquidSource?: boolean;
  isMaxAmount: boolean;
  isPolymarketDepositWallet?: boolean;
  paymentOverride?: PaymentOverride;
  refundTo?: Hex;
  sourceAmounts: TransactionPaySourceAmount[] | undefined;
  transactionId: string;
}): QuoteRequest[] {
  // Find the source amount where targetTokenAddress matches the destination token
  const sourceAmount = sourceAmounts?.find(
    (amount) =>
      amount.targetTokenAddress.toLowerCase() ===
      destinationToken.address.toLowerCase(),
  );

  // Same-token-same-chain cases are already filtered in source-amounts.ts
  if (
    !sourceAmount?.sourceBalanceRaw ||
    !sourceAmount.sourceChainId ||
    !sourceAmount.sourceTokenAddress
  ) {
    log('No valid source amount found for post-quote request', {
      transactionId,
    });
    return [];
  }

  // A source the client declared by asset ID, such as a Lighter perps balance,
  // is the source of the quote. The EVM token on the source amount only
  // stands in for it in balance and price lookups.
  const sourceAssetId =
    sourceAmount.sourceAssetId ??
    buildCaipAssetType(
      sourceAmount.sourceChainId,
      sourceAmount.sourceTokenAddress,
    );

  const request: QuoteRequest = {
    accountOverride,
    atomic,
    from,
    isHyperliquidSource,
    isMaxAmount,
    isPolymarketDepositWallet,
    isPostQuote: true,
    paymentOverride,
    refundTo,
    sourceAccountId: getCaipAccountId(sourceAssetId, from),
    sourceAssetId,
    sourceBalanceRaw: sourceAmount.sourceBalanceRaw,
    sourceTokenAmount: sourceAmount.sourceAmountRaw,
    targetAmountMinimum: '0',
    // A perps balance destination is stood in for by an EVM token, so the
    // declared asset tells the strategy where the output goes.
    ...(isPerpsBalanceAsset(destinationToken.assetId)
      ? { targetAssetIdOverride: destinationToken.assetId }
      : {}),
    targetChainId: destinationToken.chainId,
    targetTokenAddress: destinationToken.address,
  };

  log('Post-quote request built', { transactionId, request });

  // Currently only single token post-quote flows are supported.
  // Multiple token support would require multiple quotes for each required token.
  return [request];
}

async function refreshPaymentTokenBalance({
  from,
  messenger,
  paymentToken,
  signal,
  sourceAccount,
  transactionId,
  updateTransactionData,
}: {
  from: Hex;
  messenger: TransactionPayControllerMessenger;
  paymentToken: TransactionPaymentToken | undefined;
  signal: AbortSignal;
  sourceAccount: AssetAccount | undefined;
  transactionId: string;
  updateTransactionData: UpdateTransactionDataCallback;
}): Promise<TransactionPaymentToken | undefined> {
  if (!paymentToken) {
    return undefined;
  }

  // A perps balance cannot be read here, so the client supplies it.
  if (isPerpsBalanceAsset(paymentToken.assetId)) {
    return paymentToken;
  }

  if (sourceAccount) {
    return refreshNonEvmPaymentTokenBalance({
      messenger,
      paymentToken,
      sourceAccount,
      transactionId,
      updateTransactionData,
    });
  }

  const evmPaymentToken = getEvmPaymentToken(paymentToken) as EvmPaymentToken;

  try {
    const fiatRates = getTokenFiatRate(
      messenger,
      evmPaymentToken.address,
      evmPaymentToken.chainId,
    );

    if (!fiatRates) {
      return paymentToken;
    }

    const liveBalance = await getLiveTokenBalance(
      messenger,
      from,
      evmPaymentToken.chainId,
      evmPaymentToken.address,
    );

    if (signal.aborted) {
      log('Payment token balance refresh aborted', { transactionId });
      return paymentToken;
    }

    if (!isTransactionUnapproved(transactionId, messenger)) {
      log('Transaction is no longer unapproved after balance refresh', {
        transactionId,
      });
      return paymentToken;
    }

    const {
      raw: balanceRaw,
      human: balanceHuman,
      usd: balanceUsd,
      fiat: balanceFiat,
    } = computeTokenAmounts(liveBalance, paymentToken.decimals, fiatRates);

    const updatedToken = {
      ...paymentToken,
      balanceFiat,
      balanceHuman,
      balanceRaw,
      balanceUsd,
    };

    updateTransactionData(transactionId, (data) => {
      data.paymentToken = updatedToken;
    });

    log('Refreshed payment token balance', { transactionId, balanceRaw });

    return updatedToken;
  } catch (error) {
    log('Failed to refresh payment token balance', { transactionId, error });
    return paymentToken;
  }
}

/**
 * Re-read a non-EVM payment token balance and fiat value from
 * `AssetsController` state.
 *
 * @param request - Request parameters.
 * @param request.messenger - Controller messenger.
 * @param request.paymentToken - Non-EVM payment token to refresh.
 * @param request.sourceAccount - Account holding the payment token.
 * @param request.transactionId - ID of the transaction.
 * @param request.updateTransactionData - Callback to update transaction data.
 * @returns The refreshed payment token, or the original token if no fiat rate is available.
 */
function refreshNonEvmPaymentTokenBalance({
  messenger,
  paymentToken,
  sourceAccount,
  transactionId,
  updateTransactionData,
}: {
  messenger: TransactionPayControllerMessenger;
  paymentToken: TransactionPaymentToken;
  sourceAccount: AssetAccount;
  transactionId: string;
  updateTransactionData: UpdateTransactionDataCallback;
}): TransactionPaymentToken {
  const fiatRates = getAssetFiatRate(messenger, paymentToken.assetId);

  if (!fiatRates) {
    return paymentToken;
  }

  const balance = getAssetBalance(
    messenger,
    sourceAccount.id,
    paymentToken.assetId,
  );

  const {
    raw: balanceRaw,
    human: balanceHuman,
    usd: balanceUsd,
    fiat: balanceFiat,
  } = computeTokenAmounts(balance, paymentToken.decimals, fiatRates);

  const updatedToken = {
    ...paymentToken,
    balanceFiat,
    balanceHuman,
    balanceRaw,
    balanceUsd,
  };

  updateTransactionData(transactionId, (data) => {
    data.paymentToken = updatedToken;
  });

  log('Refreshed non-EVM payment token balance', { transactionId, balanceRaw });

  return updatedToken;
}

/**
 * Retrieve quotes for a transaction.
 *
 * @param transaction - Transaction metadata.
 * @param from - Sending wallet address (`txParams.from` for post-quote, otherwise the EVM account override or `txParams.from`).
 * @param requests - Quote requests.
 * @param paymentToken - Selected payment token, if any.
 * @param isQuoteRequired - Whether a quote is always required for the transaction.
 * @param isAccountEIP7702Compatible - Whether the account supports EIP-7702.
 * @param getStrategies - Callback to get ordered strategy names for a transaction.
 * @param messenger - Controller messenger.
 * @param fiatPaymentMethod - Selected fiat payment method ID, if applicable.
 * @param signal - Signal that aborts when the quote request is superseded.
 * @param skipNoOpQuote - Whether to skip building a no-op quote when requests are empty.
 * @returns An object containing batch transactions and quotes.
 */
async function getQuotes(
  transaction: TransactionMeta,
  from: Hex,
  requests: QuoteRequest[],
  paymentToken: TransactionPaymentToken | undefined,
  isQuoteRequired: boolean,
  isAccountEIP7702Compatible: boolean,
  getStrategies: (transaction: TransactionMeta) => TransactionPayStrategy[],
  messenger: TransactionPayControllerMessenger,
  fiatPaymentMethod?: string,
  signal?: AbortSignal,
  skipNoOpQuote?: boolean,
): Promise<{
  batchTransactions: BatchTransaction[];
  error?: QuoteErrorInfo;
  quotes: TransactionPayQuote<Json>[];
}> {
  const { id: transactionId } = transaction;
  const strategies = getStrategiesByName(
    getStrategies(transaction),
    (strategyName) => {
      log('Skipping unknown strategy', {
        strategy: strategyName,
        transactionId,
      });
    },
  );

  if (!requests.length && !fiatPaymentMethod) {
    // A selected payment token with no conversion requests means the route is
    // direct. Return an explicit no-op quote so clients and the publish hook
    // can distinguish "no conversion needed" from "quote needed but missing".
    // Skipped when a quote is always required, when the batch has no required
    // tokens / nested calls, or when a pending max post-quote still has zero
    // amounts.
    const evmPaymentToken = getEvmPaymentToken(paymentToken);
    const noOpQuote =
      evmPaymentToken && !isQuoteRequired && !skipNoOpQuote
        ? buildNoOpQuote(from, evmPaymentToken)
        : undefined;

    if (noOpQuote) {
      log('Built no-op quote for direct route', { transactionId });
    } else if (skipNoOpQuote) {
      log('Skipping no-op quote', { transactionId });
    }

    return {
      batchTransactions: [],
      quotes: noOpQuote ? [noOpQuote] : [],
    };
  }

  // One place for every strategy. An MFA signing account never receives an
  // atomic request, whichever strategy runs.
  const request = withNonAtomicRequests({
    accountSupports7702: isAccountEIP7702Compatible,
    fiatPaymentMethod,
    from,
    messenger,
    requests,
    signal,
    transaction,
  });

  let error: QuoteErrorInfo | undefined;

  for (const { name, strategy } of strategies) {
    try {
      const support = await checkStrategySupport(strategy, request);

      if (!support) {
        log('Strategy does not support request', {
          strategy: name,
          transactionId,
        });
        continue;
      }

      const quotes = (await strategy.getQuotes(
        request,
      )) as TransactionPayQuote<Json>[];

      if (!quotes.length) {
        log('Strategy returned no quotes', { strategy: name, transactionId });
        continue;
      }

      const isQuoteSupported = await checkStrategyQuoteSupport(strategy, {
        messenger,
        quotes,
        signal,
        transaction,
      });

      if (!isQuoteSupported) {
        log('Strategy does not support quotes', {
          strategy: name,
          transactionId,
        });
        continue;
      }

      log('Updated', { transactionId, quotes });

      const batchTransactions = strategy.getBatchTransactions
        ? await strategy.getBatchTransactions({
            messenger,
            quotes,
            signal,
          })
        : [];

      log('Batch transactions', { transactionId, batchTransactions });

      return {
        batchTransactions,
        quotes,
      };
    } catch (caughtError) {
      if (signal?.aborted) {
        throw caughtError;
      }

      error ??= isQuoteError(caughtError)
        ? caughtError.info
        : { message: (caughtError as Error).message, reason: 'no-quotes' };

      if (
        isQuoteError(caughtError) &&
        caughtError.info.reason === 'insufficient-source-balance' &&
        caughtError.quotes?.length
      ) {
        log('Keeping quotes despite insufficient source balance', {
          strategy: name,
          transactionId,
        });
        return {
          batchTransactions: [],
          error: caughtError.info,
          quotes: caughtError.quotes as TransactionPayQuote<Json>[],
        };
      }

      log('Strategy failed, trying next', {
        error: caughtError,
        strategy: name,
        transactionId,
      });
      continue;
    }
  }

  log('No quotes available', { transactionId });

  return {
    batchTransactions: [],
    error,
    quotes: [],
  };
}
