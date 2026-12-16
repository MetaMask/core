import type {
  PayStrategy,
  PayStrategyExecuteRequest,
  PayStrategyGetRefreshIntervalRequest,
  PayStrategyGetQuotesRequest,
  TransactionPayQuote,
} from '../../types.js';
import { getPayStrategiesConfig } from '../../utils/feature-flags.js';
import { toLegacyQuotesRequest } from '../../utils/legacy-quotes-request.js';
import { getMaxAmountRefreshInterval } from '../../utils/max-quote.js';
import { isDirectEvmQuoteRequest } from '../../utils/token.js';
import { isTrueExactOutputSupported } from '../../utils/trade-type.js';
import { getRelayQuotes } from './relay-quotes.js';
import { submitRelayQuotes } from './relay-submit.js';
import type { RelayQuote } from './types.js';

/**
 * Pay strategy that quotes and submits through Relay. Only supports requests
 * with an EVM source asset.
 */
export class RelayStrategy implements PayStrategy<RelayQuote> {
  supports(request: PayStrategyGetQuotesRequest): boolean {
    const config = getPayStrategiesConfig(request.messenger);

    if (!config.relay.enabled) {
      return false;
    }

    const { requests } = toLegacyQuotesRequest(request);

    return (
      requests.every(isDirectEvmQuoteRequest) &&
      isTrueExactOutputSupported(requests)
    );
  }

  async getQuotes(
    request: PayStrategyGetQuotesRequest,
  ): Promise<TransactionPayQuote<RelayQuote>[]> {
    return getRelayQuotes(toLegacyQuotesRequest(request));
  }

  async getRefreshInterval(
    request: PayStrategyGetRefreshIntervalRequest,
  ): Promise<number | undefined> {
    return getMaxAmountRefreshInterval(request);
  }

  async execute(
    request: PayStrategyExecuteRequest<RelayQuote>,
  ): ReturnType<PayStrategy<RelayQuote>['execute']> {
    return await submitRelayQuotes(request);
  }
}
