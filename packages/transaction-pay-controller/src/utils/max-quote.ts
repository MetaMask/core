import { toHex } from '@metamask/controller-utils';
import type { TransactionMeta } from '@metamask/transaction-controller';
import type { CaipAssetType, Hex } from '@metamask/utils';
import { BigNumber } from 'bignumber.js';

import type {
  PayStrategyGetQuotesRequest,
  PayStrategyGetRefreshIntervalRequest,
  TransactionPayControllerMessenger,
  TransactionPayQuote,
} from '../types.js';
import { accountRequiresMfa } from './account.js';
import { prefixError } from './error-prefix.js';
import {
  getMaxBalanceRefreshInterval,
  isAtomicMaxEnabled,
} from './feature-flags.js';
import { getMaxGasStationQuote } from './max-gas-station.js';
import type { MaxGasStationQuoteDetails } from './max-gas-station.js';
import { getQuoteAtomic } from './quote-request.js';
import type { QuoteAmounts } from './quote-request.js';
import { getEvmQuoteSource, getTokenInfo } from './token.js';
import { getTransaction } from './transaction.js';
import { QuoteError } from './validation.js';

const ATOMIC_PROMOTION_FAILURE_PREFIX = 'Atomic promotion failed: ';

/**
 * Provider-agnostic view of a quote, supplied by each strategy so the max
 * flow never reads a strategy's original quote shape directly.
 */
export type MaxQuoteDetails = MaxGasStationQuoteDetails & {
  /** Whether the route is subsidized, so it exchanges 1:1 without fees. */
  isSubsidized: boolean;

  /** Raw amount of the target token the quote delivers. */
  targetAmountRaw: string;
};

/**
 * Callbacks bridging the max flow to a specific strategy.
 */
export type MaxQuotesRequest<OriginalQuote> = {
  /** Map a strategy quote to the details the flow needs. */
  getQuoteDetails: (
    quote: TransactionPayQuote<OriginalQuote>,
  ) => MaxQuoteDetails;

  /**
   * Fetch quotes from every available provider.
   *
   * The request carries the atomic flag to quote with, and the original
   * transaction or a copy whose calls are re-encoded for an atomic max amount.
   * Embedded calls must be built from it.
   */
  getQuotes: (
    request: PayStrategyGetQuotesRequest,
    amounts: QuoteAmounts,
  ) => Promise<TransactionPayQuote<OriginalQuote>[]>;

  /** Fetch a quote from the same provider as an existing quote. */
  requote: (
    quote: TransactionPayQuote<OriginalQuote>,
    request: PayStrategyGetQuotesRequest,
    amounts: QuoteAmounts,
  ) => Promise<TransactionPayQuote<OriginalQuote>>;

  /** Max-amount strategy quote request. */
  request: PayStrategyGetQuotesRequest;

  /** Raw source amount to quote, in provider units. */
  sourceAmountRaw: string;

  /** CAIP-19 asset type of the source asset. */
  sourceAssetId: CaipAssetType;

  /** Minimum amount of the target token, in provider units. */
  targetAmountMinimum: string;

  /** Chain ID of the target token. */
  targetChainId: Hex;

  /** Address of the target token. */
  targetTokenAddress: Hex;

  /**
   * Validate an atomic quote before it is returned.
   *
   * A failure is treated as a failed atomic promotion, so the next strategy is
   * tried.
   */
  validateAtomicQuote?: (
    quote: TransactionPayQuote<OriginalQuote>,
  ) => Promise<void>;
};

/** Values of a max request, excluding its strategy callbacks. */
type MaxRequestValues = Pick<
  MaxQuotesRequest<unknown>,
  | 'request'
  | 'sourceAmountRaw'
  | 'sourceAssetId'
  | 'targetAmountMinimum'
  | 'targetChainId'
  | 'targetTokenAddress'
>;

/**
 * Fetch quotes that spend the whole source balance.
 *
 * Every quote is re-quoted, when needed, so origin gas can be paid from the
 * source token. See {@link getMaxGasStationQuote}.
 *
 * When atomic max is enabled, subsidized routes are instead quoted as an
 * atomic exact-output quote that embeds the transaction's calls re-encoded for
 * the max amount. The request's `atomic` value is a subsidy hint:
 *
 * - Not `false`: quote atomically first, falling back to a non-atomic quote
 * when the route is not subsidized. If the provider deferred the calls, the
 * quote is kept and the calls run as a second leg.
 * - `false`: quote non-atomically first, promoting to an atomic quote when the
 * route turns out to be subsidized. A failed promotion is terminal.
 *
 * @param options - Max quotes request.
 * @returns One quote per provider.
 */
export async function getMaxQuotes<OriginalQuote>(
  options: MaxQuotesRequest<OriginalQuote>,
): Promise<TransactionPayQuote<OriginalQuote>[]> {
  const { getQuotes, request } = options;
  const { messenger, transaction, transactionData } = request;
  const amounts = getMaxAmounts(options);
  const atomic = getQuoteAtomic(request);

  if (
    !isAtomicMaxSupported({
      isPostQuote: transactionData.isPostQuote,
      messenger,
      transaction,
    })
  ) {
    // Only the atomic flows below may produce an atomic max quote.
    const nonAtomicRequest =
      atomic === true ? withAtomic(request, undefined) : request;

    const quotes = await getQuotes(nonAtomicRequest, amounts);

    return Promise.all(
      quotes.map((quote) =>
        withGasStation(quote, nonAtomicRequest, amounts, options),
      ),
    );
  }

  if (atomic === false) {
    return getPromotedQuotes(options);
  }

  return getAtomicFirstQuotes(options);
}

/**
 * Whether a max request may be quoted atomically, embedding the transaction's
 * calls in the quote.
 *
 * Strategies use this to decide whether to embed calls for a max request, so
 * it must agree with the routing in {@link getMaxQuotes}.
 *
 * @param options - Options bag.
 * @param options.isPostQuote - Whether this is a post-quote flow.
 * @param options.messenger - Controller messenger.
 * @param options.transaction - Transaction being quoted.
 * @returns Whether atomic max quoting is supported.
 */
export function isAtomicMaxSupported({
  isPostQuote,
  messenger,
  transaction,
}: {
  isPostQuote?: boolean;
  messenger: TransactionPayControllerMessenger;
  transaction?: TransactionMeta;
}): boolean {
  return isPostQuote !== true && isAtomicMaxEnabled(messenger, transaction);
}

/**
 * Refresh interval for max amount quotes, so they track the latest source
 * balance.
 *
 * @param request - Refresh interval request.
 * @returns Configured interval for the transaction type, or `undefined` if the
 * transaction is not max amount or no interval is configured.
 */
export function getMaxAmountRefreshInterval(
  request: PayStrategyGetRefreshIntervalRequest,
): number | undefined {
  const { messenger, transactionId } = request;
  const transactionData = messenger.call('TransactionPayController:getState')
    .transactionData[transactionId];

  if (!transactionData?.isMaxAmount) {
    return undefined;
  }

  const transaction = getTransaction(transactionId, messenger);

  return getMaxBalanceRefreshInterval(messenger, transaction);
}

async function getAtomicFirstQuotes<OriginalQuote>(
  options: MaxQuotesRequest<OriginalQuote>,
): Promise<TransactionPayQuote<OriginalQuote>[]> {
  const { getQuoteDetails, getQuotes, request, requote, validateAtomicQuote } =
    options;

  const amounts = getMaxAmounts(options);

  const atomic = await buildAtomicMaxRequest({
    amount: getFixedRateTargetAmount(options),
    options,
  });

  const quotes = await getQuotes(atomic.request, atomic.amounts);

  return Promise.all(
    quotes.map(async (quote) => {
      // The provider deferred the calls, so the quote already spends the whole
      // balance and the calls run as a second leg. Any gas station adjustment
      // must be quoted non-atomically, as only the source amount is reduced.
      if (quote.requiresSecondLeg) {
        return await withGasStation(
          quote,
          withAtomic(request, false),
          amounts,
          options,
        );
      }

      if (getQuoteDetails(quote).isSubsidized) {
        return withAtomicPromotionFailure(async () => {
          await validateAtomicQuote?.(quote);
          return quote;
        });
      }

      const nonAtomicRequest = withAtomic(request, false);

      const nonAtomicQuote = await requote(quote, nonAtomicRequest, amounts);

      return withGasStation(nonAtomicQuote, nonAtomicRequest, amounts, options);
    }),
  );
}

async function getPromotedQuotes<OriginalQuote>(
  options: MaxQuotesRequest<OriginalQuote>,
): Promise<TransactionPayQuote<OriginalQuote>[]> {
  const { getQuoteDetails, getQuotes, request, requote, validateAtomicQuote } =
    options;

  const amounts = getMaxAmounts(options);
  const quotes = await getQuotes(request, amounts);

  return Promise.all(
    quotes.map(async (discoveryQuote) => {
      const quote = await withGasStation(
        discoveryQuote,
        request,
        amounts,
        options,
      );
      const details = getQuoteDetails(quote);

      if (!details.isSubsidized) {
        return quote;
      }

      // A request whose signing keyring requires MFA is quoted non-atomically,
      // as strategies read its atomic flag via `getQuoteAtomic`. Promotion
      // sets `atomic: true` regardless, which would embed the target calls
      // again and reintroduce the per-quote delegation signature.
      if (
        accountRequiresMfa(request.messenger, request.transaction.txParams.from)
      ) {
        return quote;
      }

      return withAtomicPromotionFailure(async () => {
        const atomic = await buildAtomicMaxRequest({
          amount: details.targetAmountRaw,
          options,
        });

        const promotedQuote = await requote(
          quote,
          atomic.request,
          atomic.amounts,
        );

        // The provider deferred the calls, so keep the non-atomic quote that
        // already reserves gas and runs the calls as a second leg.
        if (promotedQuote.requiresSecondLeg) {
          return quote;
        }

        if (!getQuoteDetails(promotedQuote).isSubsidized) {
          throw new Error('Promoted quote lost subsidy');
        }

        await validateAtomicQuote?.(promotedQuote);

        return promotedQuote;
      });
    }),
  );
}

/**
 * Run an atomic quote step, converting any failure into the terminal atomic
 * promotion error so the next strategy is tried.
 *
 * @param fn - Atomic quote step.
 * @returns The step result.
 */
async function withAtomicPromotionFailure<Result>(
  fn: () => Promise<Result>,
): Promise<Result> {
  try {
    return await fn();
  } catch (error) {
    const prefixed = prefixError(error, ATOMIC_PROMOTION_FAILURE_PREFIX);

    throw new QuoteError({
      detail: [prefixed.message],
      message: prefixed.message,
      reason: 'no-quotes',
    });
  }
}

/**
 * Re-quote a max quote, when needed, so origin gas can be paid from the source
 * token.
 *
 * @param quote - Max quote.
 * @param request - Strategy quote request that produced the quote.
 * @param amounts - Amounts that produced the quote.
 * @param options - Max quotes request.
 * @param options.getQuoteDetails - Map a strategy quote to its details.
 * @param options.requote - Fetch a quote from the same provider.
 * @param options.sourceAssetId - CAIP-19 asset type of the source asset.
 * @returns The adjusted quote, or the original quote on fallback.
 */
function withGasStation<OriginalQuote>(
  quote: TransactionPayQuote<OriginalQuote>,
  request: PayStrategyGetQuotesRequest,
  amounts: QuoteAmounts,
  { getQuoteDetails, requote, sourceAssetId }: MaxQuotesRequest<OriginalQuote>,
): Promise<TransactionPayQuote<OriginalQuote>> {
  return getMaxGasStationQuote({
    from: quote.request.from,
    getQuoteDetails,
    messenger: request.messenger,
    quote,
    requote: (sourceAmountRaw) =>
      requote(quote, request, { ...amounts, sourceAmountRaw }),
    sourceAmountRaw: amounts.sourceAmountRaw,
    sourceAssetId,
  });
}

/**
 * Amounts of a max request, before any atomic or gas station adjustment.
 *
 * @param options - Max quotes request.
 * @param options.sourceAmountRaw - Raw source amount to quote.
 * @param options.targetAmountMinimum - Minimum amount of the target token.
 * @returns The max amounts.
 */
function getMaxAmounts({
  sourceAmountRaw,
  targetAmountMinimum,
}: MaxRequestValues): QuoteAmounts {
  return { sourceAmountRaw, targetAmountMinimum };
}

/**
 * Copy a strategy quote request with a different atomic flag.
 *
 * @param request - Strategy quote request.
 * @param atomic - Atomic flag to set.
 * @returns The copied request.
 */
function withAtomic(
  request: PayStrategyGetQuotesRequest,
  atomic: boolean | undefined,
): PayStrategyGetQuotesRequest {
  return {
    ...request,
    transactionData: { ...request.transactionData, atomic },
  };
}

/**
 * Target amount for a subsidized route spending the whole source budget.
 *
 * Fixed-spread subsidized routes exchange stablecoins 1:1 without fees, so the
 * source budget converts directly, rather than the required amount from
 * before Max was selected.
 *
 * @param options - Max quotes request.
 * @param options.request - Max-amount strategy quote request.
 * @param options.sourceAmountRaw - Raw source amount to quote.
 * @param options.sourceAssetId - CAIP-19 asset type of the source asset.
 * @param options.targetChainId - Chain ID of the target token.
 * @param options.targetTokenAddress - Address of the target token.
 * @returns Raw target amount.
 */
function getFixedRateTargetAmount({
  request,
  sourceAmountRaw,
  sourceAssetId,
  targetChainId,
  targetTokenAddress,
}: MaxRequestValues): string {
  const { messenger } = request;
  const { chainId: sourceChainId, tokenAddress: sourceTokenAddress } =
    getEvmQuoteSource({ sourceAssetId });
  const sourceToken = getTokenInfo(
    messenger,
    sourceTokenAddress,
    sourceChainId,
  );

  const targetToken = getTokenInfo(
    messenger,
    targetTokenAddress,
    targetChainId,
  );

  if (!sourceToken || !targetToken) {
    throw new Error('Token decimals not found for atomic max quote');
  }

  return new BigNumber(sourceAmountRaw)
    .shiftedBy(targetToken.decimals - sourceToken.decimals)
    .toFixed(0, BigNumber.ROUND_DOWN);
}

/**
 * Build an atomic exact-output request, with a copy of the transaction whose
 * calls and required asset are re-encoded for the target amount.
 *
 * @param options - Options bag.
 * @param options.amount - Raw target amount.
 * @param options.options - Max quotes request.
 * @returns The atomic request, embedding the re-encoded transaction, and its
 * amounts.
 */
async function buildAtomicMaxRequest({
  amount,
  options,
}: {
  amount: string;
  options: MaxRequestValues;
}): Promise<{ amounts: QuoteAmounts; request: PayStrategyGetQuotesRequest }> {
  const { request, sourceAmountRaw } = options;
  const targetAmount = validatePositiveIntegerString(amount);

  const transaction = await applyAmountDataUpdates({
    amount: targetAmount,
    messenger: request.messenger,
    transaction: request.transaction,
  });

  return {
    amounts: { sourceAmountRaw, targetAmountMinimum: targetAmount },
    request: { ...withAtomic(request, true), transaction },
  };
}

function validatePositiveIntegerString(value: string): string {
  const amount = new BigNumber(value);

  if (!amount.isFinite() || !amount.isInteger() || !amount.isGreaterThan(0)) {
    throw new Error(`Invalid target amount: ${value}`);
  }

  return amount.toFixed(0);
}

/**
 * Copy a transaction with its calls and first required asset re-encoded for
 * an amount, leaving the original untouched.
 *
 * @param options - Options bag.
 * @param options.amount - Raw amount to encode.
 * @param options.messenger - Controller messenger.
 * @param options.transaction - Original transaction.
 * @returns The updated copy.
 */
async function applyAmountDataUpdates({
  amount,
  messenger,
  transaction,
}: {
  amount: string;
  messenger: TransactionPayControllerMessenger;
  transaction: TransactionMeta;
}): Promise<TransactionMeta> {
  // The callback gets its own copy, so the updates below never leak into it.
  const { updates } = await messenger.call(
    'TransactionPayController:getAmountData',
    { amount, transaction: cloneTransaction(transaction) },
  );

  const updatedTransaction = cloneTransaction(transaction);
  const { nestedTransactions, requiredAssets } = updatedTransaction;

  if (!updates.length) {
    throw new Error('getAmountData returned no updates for atomic promotion');
  }

  if (!nestedTransactions?.length) {
    throw new Error('Missing nested transactions for atomic promotion');
  }

  for (const { nestedTransactionIndex, data } of updates) {
    if (!nestedTransactions[nestedTransactionIndex]) {
      throw new Error(
        'getAmountData returned an unusable nested transaction update',
      );
    }

    nestedTransactions[nestedTransactionIndex].data = data;
  }

  if (!requiredAssets?.[0]) {
    throw new Error('Missing required assets for atomic promotion');
  }

  requiredAssets[0].amount = toHex(BigInt(amount));

  return updatedTransaction;
}

function cloneTransaction(transaction: TransactionMeta): TransactionMeta {
  return {
    ...transaction,
    nestedTransactions: transaction.nestedTransactions?.map(
      (nestedTransaction) => ({ ...nestedTransaction }),
    ),
    requiredAssets: transaction.requiredAssets?.map((requiredAsset) => ({
      ...requiredAsset,
    })),
  };
}
