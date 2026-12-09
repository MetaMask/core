import type { CaipAccountId, CaipAssetType, Hex } from '@metamask/utils';
import { createModuleLogger } from '@metamask/utils';

import { projectLogger } from '../logger.js';
import type {
  PayStrategyGetQuotesRequest,
  QuoteRequest,
  TransactionPayRequiredToken,
  TransactionPaySourceAmount,
} from '../types.js';
import {
  accountRequiresMfa,
  getAssetAccount,
  getCaipAccountId,
  getEvmAccountAddress,
  getEvmAccountOverride,
} from './account.js';
import {
  buildCaipAssetType,
  getPostQuoteDestinationToken,
  HYPERLIQUID_USDC_STAND_IN_ASSET_ID,
  isEvmSourceAsset,
  isHyperliquidAsset,
  isNonEvmPaymentToken,
  isPerpsBalanceAsset,
} from './token.js';

export const MULTIPLE_REQUIRED_TOKENS_ERROR =
  'Multiple required tokens not supported';

const NO_SOURCE_AMOUNT_ERROR = 'No source amount to quote';

const log = createModuleLogger(projectLogger, 'quote-request');

/**
 * Amounts a strategy may override after normalising a quote request, in
 * provider units.
 */
export type QuoteAmounts = {
  /** Amount of the source token to quote. */
  sourceAmountRaw: string;

  /** Minimum amount of the target token to receive. */
  targetAmountMinimum: string;
};

/**
 * Source amount of a post-quote request, with the source token and balance
 * that post-quote flows require.
 */
type PostQuoteSourceAmount = TransactionPaySourceAmount &
  Required<
    Pick<
      TransactionPaySourceAmount,
      'sourceBalanceRaw' | 'sourceChainId' | 'sourceTokenAddress'
    >
  >;

/**
 * Target of a quote request.
 */
export type QuoteTarget = Pick<
  QuoteRequest,
  | 'targetAmountMinimum'
  | 'targetAssetIdOverride'
  | 'targetChainId'
  | 'targetTokenAddress'
>;

/**
 * Build the quote request for a strategy quote request, with a non-atomic
 * request forced for MFA signing accounts.
 *
 * @param request - Strategy quote request.
 * @param overrides - Values that replace the derived quote request values.
 * @returns The quote request.
 * @throws If there is no source amount to quote.
 */
export function buildQuoteRequest(
  request: PayStrategyGetQuotesRequest,
  overrides: Partial<QuoteRequest> = {},
): QuoteRequest {
  const { messenger, transactionData } = request;
  const {
    accountOverride,
    isMaxAmount,
    isPostQuote,
    paymentOverride,
    refundTo,
  } = transactionData;

  const sourceAmount = getRequiredQuoteSourceAmount(request);
  const isHyperliquidSource = getQuoteIsHyperliquidSource(request);

  const quoteRequest: QuoteRequest = {
    atomic: getQuoteAtomic(request),
    from: getQuoteFrom(request),
    isMaxAmount: isMaxAmount ?? false,
    paymentOverride,
    refundTo,
    sourceAccountId: getQuoteSourceAccountId(request),
    sourceAssetId: getQuoteSourceAssetId(request),
    sourceBalanceRaw: getQuoteSourceBalanceRaw(request),
    sourceTokenAmount: sourceAmount.sourceAmountRaw,
    ...getQuoteTarget(request),
  };

  if (isPostQuote) {
    return {
      ...quoteRequest,
      // Post-quote output is received by the EVM account override.
      accountOverride: getEvmAccountOverride(messenger, accountOverride),
      isHyperliquidSource,
      isPolymarketDepositWallet: getQuoteIsPolymarketDepositWallet(request),
      isPostQuote: true,
      ...overrides,
    };
  }

  return {
    ...quoteRequest,
    ...(isHyperliquidSource ? { isHyperliquidSource } : {}),
    ...(getQuoteIsTrueExactOutput(request) ? { isTrueExactOutput: true } : {}),
    ...overrides,
  };
}

/**
 * Get whether the quote is executed atomically with the target transaction.
 *
 * An atomic quote embeds the target calls and signs a delegation on every
 * refresh. That signature is an MFA confirmation, so quotes for an MFA
 * signing account are always non-atomic.
 *
 * @param request - Strategy quote request.
 * @returns The atomic flag of the quote.
 */
export function getQuoteAtomic(
  request: PayStrategyGetQuotesRequest,
): boolean | undefined {
  const { messenger, transaction, transactionData } = request;
  const { atomic } = transactionData;

  if (
    atomic === false ||
    !accountRequiresMfa(messenger, transaction.txParams.from)
  ) {
    return atomic;
  }

  return false;
}

/**
 * Get the account that sends quotes for a transaction.
 *
 * This is `txParams.from` for post-quote flows, otherwise the EVM account
 * override or `txParams.from`.
 *
 * @param request - Strategy quote request.
 * @param request.messenger - Controller messenger.
 * @param request.transaction - Transaction metadata.
 * @param request.transactionData - Transaction pay data.
 * @returns The quote sender address.
 */
export function getQuoteFrom({
  messenger,
  transaction,
  transactionData,
}: Pick<
  PayStrategyGetQuotesRequest,
  'messenger' | 'transaction' | 'transactionData'
>): Hex {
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
 * Get the required token targeted by the quote.
 *
 * @param request - Strategy quote request.
 * @returns The required token matching the source amount, or undefined for
 * post-quote flows or if there is nothing to quote.
 */
export function getQuoteRequiredToken(
  request: PayStrategyGetQuotesRequest,
): TransactionPayRequiredToken | undefined {
  const { transactionData } = request;

  if (transactionData.isPostQuote) {
    return undefined;
  }

  const sourceAmount = getQuoteSourceAmount(request);

  return (
    sourceAmount &&
    transactionData.tokens.find(
      (token) => token.address === sourceAmount.targetTokenAddress,
    )
  );
}

/**
 * Get the CAIP-10 account holding the source asset of the quote.
 *
 * @param request - Strategy quote request.
 * @returns The source account ID.
 */
export function getQuoteSourceAccountId(
  request: PayStrategyGetQuotesRequest,
): CaipAccountId {
  const { messenger, transaction, transactionData } = request;
  const { accountOverride, isPostQuote, paymentToken } = transactionData;
  const sourceAssetId = getQuoteSourceAssetId(request);
  const from = getQuoteFrom(request);

  if (isPostQuote) {
    return getCaipAccountId(sourceAssetId, from);
  }

  // A perps balance is held by the EVM account that owns the perps account,
  // so it has no account of its own to resolve.
  const sourceAccount =
    paymentToken &&
    isNonEvmPaymentToken(paymentToken) &&
    !isPerpsBalanceAsset(paymentToken.assetId)
      ? getAssetAccount(messenger, {
          accountOverride,
          assetId: sourceAssetId,
          from: transaction.txParams.from as Hex,
        })
      : undefined;

  return getCaipAccountId(sourceAssetId, sourceAccount?.address ?? from);
}

/**
 * Get the single source amount to quote.
 *
 * In standard flows this is the only source amount. In post-quote flows this
 * is the source amount targeting the payment token, if it has the source
 * token details.
 *
 * @param request - Strategy quote request.
 * @returns The source amount, or undefined if there is nothing to quote.
 * @throws If there is more than one source amount to quote.
 */
export function getQuoteSourceAmount(
  request: PayStrategyGetQuotesRequest,
): TransactionPaySourceAmount | undefined {
  const { transaction, transactionData } = request;
  const { isPostQuote, paymentToken, sourceAmounts } = transactionData;

  if (!paymentToken) {
    return undefined;
  }

  if (!isPostQuote) {
    return getSingleSourceAmount(sourceAmounts ?? []);
  }

  const destinationToken = getPostQuoteDestinationToken(paymentToken);

  if (!destinationToken) {
    return undefined;
  }

  const sourceAmount = getSingleSourceAmount(
    (sourceAmounts ?? []).filter(
      (amount) =>
        amount.targetTokenAddress.toLowerCase() ===
        destinationToken.address.toLowerCase(),
    ),
  );

  // Same-token-same-chain cases are already filtered in source-amounts.ts
  if (
    !sourceAmount?.sourceBalanceRaw ||
    !sourceAmount.sourceChainId ||
    !sourceAmount.sourceTokenAddress
  ) {
    log('No valid source amount found for post-quote request', {
      transactionId: transaction.id,
    });

    return undefined;
  }

  return sourceAmount;
}

/**
 * Get the CAIP-19 asset type of the source asset of the quote.
 *
 * A Hyperliquid balance payment token is stood in for by the USDC it is
 * bridged from. A post-quote source the client declared by asset ID, such as
 * a Lighter perps balance, is the source itself.
 *
 * @param request - Strategy quote request.
 * @returns The source asset ID.
 * @throws If there is no source amount to quote.
 */
export function getQuoteSourceAssetId(
  request: PayStrategyGetQuotesRequest,
): CaipAssetType {
  const { isPostQuote, paymentToken } = request.transactionData;

  if (isPostQuote) {
    const sourceAmount = getRequiredPostQuoteSourceAmount(request);

    return (
      sourceAmount.sourceAssetId ??
      buildCaipAssetType(
        sourceAmount.sourceChainId,
        sourceAmount.sourceTokenAddress,
      )
    );
  }

  getRequiredQuoteSourceAmount(request);

  const { assetId } = getRequiredPaymentToken(request);

  return isHyperliquidAsset(paymentToken?.assetId)
    ? HYPERLIQUID_USDC_STAND_IN_ASSET_ID
    : assetId;
}

/**
 * Get the raw balance of the source asset of the quote.
 *
 * @param request - Strategy quote request.
 * @returns The raw source balance.
 * @throws If there is no source amount to quote.
 */
export function getQuoteSourceBalanceRaw(
  request: PayStrategyGetQuotesRequest,
): string {
  if (request.transactionData.isPostQuote) {
    return getRequiredPostQuoteSourceAmount(request).sourceBalanceRaw;
  }

  getRequiredQuoteSourceAmount(request);

  return getRequiredPaymentToken(request).balanceRaw;
}

/**
 * Get the target of the quote.
 *
 * In standard flows this is the required token, with no minimum if the token
 * allows under minimum amounts. In post-quote flows this is the payment token,
 * with no minimum. A target declared by asset ID, such as a perps balance, is
 * included as the target asset ID override.
 *
 * @param request - Strategy quote request.
 * @returns The quote target.
 * @throws If there is no target to quote.
 */
export function getQuoteTarget(
  request: PayStrategyGetQuotesRequest,
): QuoteTarget {
  const { isPostQuote, paymentToken } = request.transactionData;

  if (isPostQuote) {
    const destinationToken = getPostQuoteDestinationToken(paymentToken);

    if (!destinationToken) {
      throw new Error('No destination token to quote');
    }

    return {
      targetAmountMinimum: '0',
      // A perps balance destination is stood in for by an EVM token, so the
      // declared asset tells the strategy where the output goes.
      ...(isPerpsBalanceAsset(destinationToken.assetId)
        ? { targetAssetIdOverride: destinationToken.assetId }
        : {}),
      targetChainId: destinationToken.chainId,
      targetTokenAddress: destinationToken.address,
    };
  }

  const token = getQuoteRequiredToken(request);

  if (!token) {
    throw new Error('No required token to quote');
  }

  return {
    targetAmountMinimum: token.allowUnderMinimum ? '0' : token.amountRaw,
    ...(token.assetId ? { targetAssetIdOverride: token.assetId } : {}),
    targetChainId: token.chainId,
    targetTokenAddress: token.address,
  };
}

/**
 * Get whether the source of the quote is the Hyperliquid balance.
 *
 * In post-quote flows this is the transaction config flag. In standard flows
 * it is set when the payment token is the Hyperliquid perps balance, and the
 * transaction config flag is ignored.
 *
 * @param request - Strategy quote request.
 * @returns Whether the source is the Hyperliquid balance.
 */
export function getQuoteIsHyperliquidSource(
  request: PayStrategyGetQuotesRequest,
): boolean | undefined {
  const { isHyperliquidSource, isPostQuote, paymentToken } =
    request.transactionData;

  if (isPostQuote) {
    return isHyperliquidSource;
  }

  return isHyperliquidAsset(paymentToken?.assetId) || undefined;
}

/**
 * Get whether the source of the quote is a Polymarket deposit wallet.
 *
 * Only applies to post-quote flows.
 *
 * @param request - Strategy quote request.
 * @returns Whether the source is a Polymarket deposit wallet.
 */
export function getQuoteIsPolymarketDepositWallet(
  request: PayStrategyGetQuotesRequest,
): boolean | undefined {
  const { isPolymarketDepositWallet, isPostQuote } = request.transactionData;

  return isPostQuote ? isPolymarketDepositWallet : undefined;
}

/**
 * Get whether the recipient must receive exactly the required amount.
 *
 * Ignored for post-quote flows.
 *
 * @param request - Strategy quote request.
 * @returns Whether the quote is true exact output.
 */
export function getQuoteIsTrueExactOutput(
  request: PayStrategyGetQuotesRequest,
): boolean {
  const { isPostQuote, isTrueExactOutput } = request.transactionData;

  return !isPostQuote && Boolean(isTrueExactOutput);
}

/**
 * Get the source amount to quote.
 *
 * @param request - Strategy quote request.
 * @returns The source amount.
 * @throws If there is no source amount to quote.
 */
export function getRequiredQuoteSourceAmount(
  request: PayStrategyGetQuotesRequest,
): TransactionPaySourceAmount {
  const sourceAmount = getQuoteSourceAmount(request);

  if (!sourceAmount) {
    throw new Error(NO_SOURCE_AMOUNT_ERROR);
  }

  return sourceAmount;
}

/**
 * Check whether the quote source is an EVM asset and the target is the EVM
 * token itself rather than a stand-in for a declared asset, such as a perps
 * balance. True if there is nothing to quote.
 *
 * @param request - Strategy quote request.
 * @returns Whether the quote is a direct EVM quote.
 */
export function isDirectEvmQuote(
  request: PayStrategyGetQuotesRequest,
): boolean {
  if (!getQuoteSourceAmount(request)) {
    return true;
  }

  return (
    isEvmSourceAsset(getQuoteSourceAssetId(request)) &&
    !getQuoteTarget(request).targetAssetIdOverride
  );
}

/**
 * Get the payment token of the quote.
 *
 * @param request - Strategy quote request.
 * @returns The payment token.
 * @throws If there is no payment token.
 */
function getRequiredPaymentToken(
  request: PayStrategyGetQuotesRequest,
): NonNullable<PayStrategyGetQuotesRequest['transactionData']['paymentToken']> {
  const { paymentToken } = request.transactionData;

  /* istanbul ignore if: callers require a source amount first, which requires a payment token; defensive guard. */
  if (!paymentToken) {
    throw new Error(NO_SOURCE_AMOUNT_ERROR);
  }

  return paymentToken;
}

/**
 * Get the source amount of a post-quote request.
 *
 * @param request - Strategy quote request.
 * @returns The source amount, with its source token and balance.
 * @throws If there is no source amount, or it has no source token or balance.
 */
function getRequiredPostQuoteSourceAmount(
  request: PayStrategyGetQuotesRequest,
): PostQuoteSourceAmount {
  const sourceAmount = getRequiredQuoteSourceAmount(request);
  const { sourceBalanceRaw, sourceChainId, sourceTokenAddress } = sourceAmount;

  /* istanbul ignore if: post-quote source amounts without these fields are already discarded; defensive guard. */
  if (!sourceBalanceRaw || !sourceChainId || !sourceTokenAddress) {
    throw new Error(NO_SOURCE_AMOUNT_ERROR);
  }

  return {
    ...sourceAmount,
    sourceBalanceRaw,
    sourceChainId,
    sourceTokenAddress,
  };
}

/**
 * Get the only source amount in a list.
 *
 * @param sourceAmounts - Source amounts to quote.
 * @returns The source amount, or undefined if the list is empty.
 * @throws If there is more than one source amount.
 */
function getSingleSourceAmount(
  sourceAmounts: TransactionPaySourceAmount[],
): TransactionPaySourceAmount | undefined {
  if (sourceAmounts.length > 1) {
    throw new Error(MULTIPLE_REQUIRED_TOKENS_ERROR);
  }

  return sourceAmounts[0];
}
