import type { TransactionMeta } from '@metamask/transaction-controller';
import type { Hex } from '@metamask/utils';
import { createModuleLogger } from '@metamask/utils';

import type { PaymentOverride } from '../constants.js';
import { projectLogger } from '../logger.js';
import type {
  EvmPaymentToken,
  PayStrategyGetQuoteRequest,
  QuoteRequest,
  QuoteRequestsContext,
  TransactionData,
  TransactionPayControllerMessenger,
  TransactionPayRequiredToken,
  TransactionPaySourceAmount,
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
  getEvmPaymentToken,
  isNonEvmPaymentToken,
} from './token.js';

const log = createModuleLogger(projectLogger, 'quote-requests');

/**
 * Build the context used by strategies to retrieve per-token quotes.
 *
 * @param request - Strategy quote request.
 * @returns Quote requests context, with non-atomic requests forced for MFA
 * signing accounts.
 */
export function getQuoteRequestsContext(
  request: PayStrategyGetQuoteRequest,
): QuoteRequestsContext {
  const { messenger, signal, transaction, transactionData } = request;
  const from = getQuoteFrom(messenger, transaction, transactionData);

  return withNonAtomicRequests({
    accountSupports7702: accountSupports7702(messenger, from),
    fiatPaymentMethod: transactionData.fiatPayment?.selectedPaymentMethodId,
    from,
    messenger,
    requests: getQuoteRequests(request),
    signal,
    transaction,
  });
}

/**
 * Build per-token quote requests using the source amounts in the transaction
 * data.
 *
 * @param request - Strategy quote request.
 * @returns Array of quote requests.
 */
export function getQuoteRequests(
  request: PayStrategyGetQuoteRequest,
): QuoteRequest[] {
  const { messenger, tokens, transaction, transactionData } = request;

  return buildQuoteRequests({
    messenger,
    sourceAmounts: transactionData.sourceAmounts,
    tokens,
    transaction,
    transactionData,
  });
}

/**
 * Build per-token quote requests.
 *
 * Requests are built the same way for every payment token, identifying the
 * source by its CAIP-19 asset type and the CAIP-10 account holding it.
 * Strategies support or reject them based on the protocol of the source
 * asset. Post-quote flows with a non-EVM destination token are not supported
 * and return no requests.
 *
 * @param request - Request parameters.
 * @param request.messenger - Controller messenger.
 * @param request.sourceAmounts - Source amounts to quote.
 * @param request.tokens - Required tokens for the transaction.
 * @param request.transaction - Metadata of the target transaction.
 * @param request.transactionData - Pay data for the transaction.
 * @returns Array of quote requests.
 */
export function buildQuoteRequests({
  messenger,
  sourceAmounts,
  tokens,
  transaction,
  transactionData,
}: {
  messenger: TransactionPayControllerMessenger;
  sourceAmounts: TransactionPaySourceAmount[] | undefined;
  tokens: TransactionPayRequiredToken[];
  transaction: TransactionMeta;
  transactionData: TransactionData;
}): QuoteRequest[] {
  const {
    accountOverride,
    atomic,
    isHyperliquidSource,
    isMaxAmount,
    isPolymarketDepositWallet,
    isPostQuote,
    isTrueExactOutput,
    paymentOverride,
    paymentToken,
    refundTo,
  } = transactionData;

  const transactionId = transaction.id;

  if (!paymentToken) {
    return [];
  }

  const from = getQuoteFrom(messenger, transaction, transactionData);

  if (isPostQuote) {
    const evmPaymentToken = getEvmPaymentToken(paymentToken);

    if (!evmPaymentToken) {
      return [];
    }

    return buildPostQuoteRequests({
      // Post-quote output is received by the EVM account override.
      accountOverride: getEvmAccountOverride(messenger, accountOverride),
      atomic,
      destinationToken: evmPaymentToken,
      from,
      isHyperliquidSource,
      isMaxAmount: isMaxAmount ?? false,
      isPolymarketDepositWallet,
      paymentOverride,
      refundTo,
      sourceAmounts,
      transactionId,
    });
  }

  const sourceAccount = isNonEvmPaymentToken(paymentToken)
    ? getAssetAccount(messenger, {
        accountOverride,
        assetId: paymentToken.assetId,
        from: transaction.txParams.from as Hex,
      })
    : undefined;

  const sourceAccountId = getCaipAccountId(
    paymentToken.assetId,
    sourceAccount?.address ?? from,
  );

  // Standard flow: source = paymentToken, target = required tokens
  const requests = (sourceAmounts ?? []).map((sourceAmount) => {
    const token = tokens.find(
      (singleToken) => singleToken.address === sourceAmount.targetTokenAddress,
    ) as TransactionPayRequiredToken;

    return {
      atomic,
      from,
      ...(isTrueExactOutput ? { isTrueExactOutput } : {}),
      isMaxAmount: isMaxAmount ?? false,
      paymentOverride,
      refundTo,
      sourceAccountId,
      sourceAssetId: paymentToken.assetId,
      sourceBalanceRaw: paymentToken.balanceRaw,
      sourceTokenAmount: sourceAmount.sourceAmountRaw,
      targetAmountMinimum: token.allowUnderMinimum ? '0' : token.amountRaw,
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
 * Get the account that sends quotes for a transaction.
 *
 * @param messenger - Controller messenger.
 * @param transaction - Transaction metadata.
 * @param transactionData - Transaction pay data.
 * @returns The quote sender address.
 */
export function getQuoteFrom(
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

  const sourceAssetId = buildCaipAssetType(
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
    targetChainId: destinationToken.chainId,
    targetTokenAddress: destinationToken.address,
  };

  log('Post-quote request built', { transactionId, request });

  // Currently only single token post-quote flows are supported.
  // Multiple token support would require multiple quotes for each required token.
  return [request];
}
