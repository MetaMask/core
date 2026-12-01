import type {
  PayStrategy,
  PayStrategyExecuteRequest,
  PayStrategyGetQuoteRequest,
  PayStrategyGetRefreshIntervalRequest,
  TransactionPayQuote,
} from '../../types.js';
import { getPayStrategiesConfig } from '../../utils/feature-flags.js';
import { getMaxAmountRefreshInterval } from '../../utils/max-quote.js';
import {
  getAggregatedQuote,
  toTokenQuotesExecuteRequest,
} from '../../utils/quote-aggregation.js';
import { getQuoteRequestsContext } from '../../utils/quote-requests.js';
import { isEvmQuoteRequest } from '../../utils/token.js';
import { isTrueExactOutputSupported } from '../../utils/trade-type.js';
import { getRelayQuotesForRequests } from './relay-quotes.js';
import { submitRelayQuotes } from './relay-submit.js';
import type { RelayQuote } from './types.js';

/**
 * Pay strategy that quotes and submits through Relay. Only supports requests
 * with an EVM source asset.
 */
export class RelayStrategy implements PayStrategy<
  TransactionPayQuote<RelayQuote>[]
> {
  supports(request: PayStrategyGetQuoteRequest): boolean {
    if (!getPayStrategiesConfig(request.messenger).relay.enabled) {
      return false;
    }

    const { requests } = getQuoteRequestsContext(request);

    return (
      requests.every(isEvmQuoteRequest) && isTrueExactOutputSupported(requests)
    );
  }

  async getQuote(
    request: PayStrategyGetQuoteRequest,
  ): Promise<
    TransactionPayQuote<TransactionPayQuote<RelayQuote>[]> | undefined
  > {
    return getAggregatedQuote(() =>
      getRelayQuotesForRequests(getQuoteRequestsContext(request)),
    );
  }

  async getRefreshInterval(
    request: PayStrategyGetRefreshIntervalRequest,
  ): Promise<number | undefined> {
    return getMaxAmountRefreshInterval(request);
  }

  async execute(
    request: PayStrategyExecuteRequest<TransactionPayQuote<RelayQuote>[]>,
  ): ReturnType<PayStrategy<TransactionPayQuote<RelayQuote>[]>['execute']> {
    return await submitRelayQuotes(toTokenQuotesExecuteRequest(request));
  }
}
