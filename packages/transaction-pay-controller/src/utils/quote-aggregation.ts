import type {
  PayStrategyExecuteRequest,
  TokenQuotesExecuteRequest,
  TransactionPayQuote,
} from '../types.js';
import { sumAmounts, sumFiat } from './amounts.js';
import { isQuoteError, QuoteError } from './validation.js';

/**
 * Aggregate per-token quotes into a single quote covering the entire
 * operation.
 *
 * @param quotes - Per-token quotes.
 * @returns Aggregated quote, or `undefined` if there are no quotes.
 */
export function aggregateTokenQuotes<OriginalQuote>(
  quotes: TransactionPayQuote<OriginalQuote>[],
): TransactionPayQuote<TransactionPayQuote<OriginalQuote>[]> | undefined {
  if (!quotes.length) {
    return undefined;
  }

  const hasProviderFiat = quotes.some((quote) => quote.fees.providerFiat);

  return {
    // A single aggregated flag cannot represent mixed per-token values, and
    // strategies do not produce them today, so all tokens must agree.
    areFeesIncludedInSourceAmount: quotes.every(
      (quote) => quote.areFeesIncludedInSourceAmount === true,
    ),
    dust: sumFiat(quotes.map((quote) => quote.dust)),
    estimatedDuration: quotes.reduce(
      (total, quote) => total + Number(quote.estimatedDuration),
      0,
    ),
    fees: {
      isSourceGasFeeToken: quotes.some(
        (quote) => quote.fees.isSourceGasFeeToken === true,
      ),
      isTargetGasFeeToken: quotes.some(
        (quote) => quote.fees.isTargetGasFeeToken === true,
      ),
      metaMask: sumFiat(quotes.map((quote) => quote.fees.metaMask)),
      provider: sumFiat(quotes.map((quote) => quote.fees.provider)),
      ...(hasProviderFiat
        ? {
            providerFiat: sumFiat(
              quotes.map(
                (quote) => quote.fees.providerFiat ?? { fiat: '0', usd: '0' },
              ),
            ),
          }
        : {}),
      sourceNetwork: {
        estimate: sumAmounts(
          quotes.map((quote) => quote.fees.sourceNetwork.estimate),
        ),
        max: sumAmounts(quotes.map((quote) => quote.fees.sourceNetwork.max)),
      },
      targetNetwork: sumFiat(quotes.map((quote) => quote.fees.targetNetwork)),
    },
    isInputBased: quotes.every((quote) => quote.isInputBased === true),
    original: quotes,
    request: quotes[0].request,
    requiresSecondLeg: quotes.some((quote) => quote.requiresSecondLeg === true),
    sourceAmount: sumAmounts(quotes.map((quote) => quote.sourceAmount)),
    strategy: quotes[0].strategy,
    targetAmount: sumFiat(quotes.map((quote) => quote.targetAmount)),
  };
}

/**
 * Retrieve per-token quotes and aggregate them into a single quote.
 *
 * If retrieval throws a {@link QuoteError} carrying per-token quotes, a new
 * error is thrown with the aggregated quote attached and the original error as
 * its cause.
 *
 * @param getTokenQuotes - Callback to retrieve the per-token quotes.
 * @returns Aggregated quote, or `undefined` if there are no quotes.
 */
export async function getAggregatedQuote<OriginalQuote>(
  getTokenQuotes: () => Promise<TransactionPayQuote<OriginalQuote>[]>,
): Promise<
  TransactionPayQuote<TransactionPayQuote<OriginalQuote>[]> | undefined
> {
  try {
    return aggregateTokenQuotes(await getTokenQuotes());
  } catch (error) {
    if (isQuoteError(error) && error.quotes?.length) {
      throw new QuoteError(error.info, {
        cause: error,
        quote: aggregateTokenQuotes(error.quotes),
        quotes: error.quotes,
      });
    }

    throw error;
  }
}

/**
 * Convert a strategy execute request for an aggregated quote into a request
 * to submit its per-token quotes.
 *
 * @param request - Strategy execute request.
 * @returns Request to submit the per-token quotes.
 */
export function toTokenQuotesExecuteRequest<OriginalQuote>(
  request: PayStrategyExecuteRequest<TransactionPayQuote<OriginalQuote>[]>,
): TokenQuotesExecuteRequest<OriginalQuote> {
  const {
    accountSupports7702,
    isSmartTransaction,
    messenger,
    quote,
    transaction,
  } = request;

  return {
    accountSupports7702,
    isSmartTransaction,
    messenger,
    quotes: quote.original,
    transaction,
  };
}
