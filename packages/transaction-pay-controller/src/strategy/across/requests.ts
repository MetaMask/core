import type { PayStrategyGetQuotesRequest } from '../../types.js';
import { getQuoteTarget } from '../../utils/quote-request.js';

/**
 * Whether Across should quote a strategy quote request.
 *
 * Must only be called when `getQuoteSourceAmount` returns a source amount.
 *
 * @param request - Strategy quote request.
 * @returns Whether the request is a max amount, post-quote, or has a target
 * minimum to receive.
 */
export function isAcrossQuoteRequest(
  request: PayStrategyGetQuotesRequest,
): boolean {
  const { isMaxAmount, isPostQuote } = request.transactionData;

  return (
    isMaxAmount === true ||
    isPostQuote === true ||
    getQuoteTarget(request).targetAmountMinimum !== '0'
  );
}
