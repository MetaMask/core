import type { TransactionMeta } from '@metamask/transaction-controller';
import type { Hex } from '@metamask/utils';
import { createModuleLogger } from '@metamask/utils';

import type { PaymentOverride } from '../constants.js';
import { projectLogger } from '../logger.js';
import type {
  EvmPaymentToken,
  LegacyPayStrategyQuotesRequest,
  PayStrategyGetQuotesRequest,
  QuoteRequest,
  TransactionData,
  TransactionPayControllerMessenger,
  TransactionPayRequiredToken,
  TransactionPaySourceAmount,
  TransactionPaymentToken,
} from '../types.js';
import {
  accountSupports7702,
  getAssetAccount,
  getCaipAccountId,
  getEvmAccountAddress,
  getEvmAccountOverride,
  withNonAtomicRequests,
} from './account.js';
import {
  buildCaipAssetType,
  getPostQuoteDestinationToken,
  HYPERLIQUID_USDC_STAND_IN_ASSET_ID,
  isHyperliquidAsset,
  isNonEvmPaymentToken,
  isPerpsBalanceAsset,
} from './token.js';

const log = createModuleLogger(projectLogger, 'legacy-quotes-request');

/**
 * Legacy requests already built per strategy quote request, so the
 * orchestrator and each strategy's `supports` and `getQuotes` share a single
 * build.
 */
const legacyRequestCache = new WeakMap<
  PayStrategyGetQuotesRequest,
  LegacyPayStrategyQuotesRequest
>();

/**
 * Convert a strategy quote request to the legacy request shape.
 *
 * The legacy request is built once per request object and cached.
 *
 * @deprecated Temporary adapter; removed as each strategy reads
 * PayStrategyGetQuotesRequest directly.
 * @param request - Strategy quote request.
 * @returns Legacy quote request, with non-atomic requests forced for MFA
 * signing accounts.
 */
export function toLegacyQuotesRequest(
  request: PayStrategyGetQuotesRequest,
): LegacyPayStrategyQuotesRequest {
  const cached = legacyRequestCache.get(request);

  if (cached) {
    return cached;
  }

  const { messenger, signal, transaction, transactionData } = request;

  const {
    accountOverride,
    atomic,
    fiatPayment,
    isTrueExactOutput,
    isHyperliquidSource,
    isMaxAmount,
    isPolymarketDepositWallet,
    isPostQuote,
    paymentOverride,
    paymentToken,
    refundTo,
    sourceAmounts,
    tokens,
  } = transactionData;

  const from = getFrom(messenger, transaction, transactionData);

  // A perps balance is held by the EVM account that owns the perps account,
  // so it has no account of its own to resolve.
  const sourceAccount =
    paymentToken &&
    isNonEvmPaymentToken(paymentToken) &&
    !isPerpsBalanceAsset(paymentToken.assetId)
      ? getAssetAccount(messenger, {
          accountOverride,
          assetId: paymentToken.assetId,
          from: transaction.txParams.from as Hex,
        })
      : undefined;

  const requests = buildQuoteRequests({
    // Post-quote output is received by the EVM account override. Other flows
    // send from the EVM account override, which is already `from`.
    accountOverride: isPostQuote
      ? getEvmAccountOverride(messenger, accountOverride)
      : undefined,
    atomic,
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
    sourceAmounts,
    tokens,
    transactionId: transaction.id,
  });

  // One place for every strategy. An MFA signing account never receives an
  // atomic request, whichever strategy runs.
  const legacyRequest = withNonAtomicRequests({
    accountSupports7702: accountSupports7702(messenger, from),
    fiatPaymentMethod: fiatPayment?.selectedPaymentMethodId,
    from,
    messenger,
    requests,
    signal,
    transaction,
  });

  legacyRequestCache.set(request, legacyRequest);

  return legacyRequest;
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
