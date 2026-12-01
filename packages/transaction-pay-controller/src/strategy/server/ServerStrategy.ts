import { createModuleLogger } from '@metamask/utils';

import { projectLogger } from '../../logger.js';
import type {
  PayStrategy,
  PayStrategyExecuteRequest,
  PayStrategyGetQuoteRequest,
  PayStrategyGetRefreshIntervalRequest,
  TransactionPayQuote,
} from '../../types.js';
import {
  getServerEnabledTransactionTypes,
  isServerEnabled,
} from '../../utils/feature-flags.js';
import { getMaxAmountRefreshInterval } from '../../utils/max-quote.js';
import {
  getAggregatedQuote,
  toTokenQuotesExecuteRequest,
} from '../../utils/quote-aggregation.js';
import { getQuoteRequestsContext } from '../../utils/quote-requests.js';
import { isEvmQuoteRequest } from '../../utils/token.js';
import { getServerQuotesForRequests } from './server-quotes.js';
import { submitServerQuotes } from './server-submit.js';
import { getServerUnsupportedReason } from './server-support.js';
import type { ServerQuote } from './types.js';

const log = createModuleLogger(projectLogger, 'server-strategy');

/**
 * Pay strategy that routes quote, submit, and status requests through the
 * MetaMask intents API. Supports both gasless (delegated server-execute) and
 * non-gasless (TransactionController-submitted) execution paths. Gated by the
 * `confirmations_pay_server.enabled` remote feature flag, then narrowed per flow
 * by `confirmations_pay_server.enabledTransactionTypes`.
 */
export class ServerStrategy implements PayStrategy<
  TransactionPayQuote<ServerQuote>[]
> {
  supports(request: PayStrategyGetQuoteRequest): boolean {
    if (!isServerEnabled(request.messenger)) {
      return false;
    }

    const context = getQuoteRequestsContext(request);

    if (!context.requests.every(isEvmQuoteRequest)) {
      return false;
    }

    const reason = getServerUnsupportedReason({
      enabledTransactionTypes: getServerEnabledTransactionTypes(
        request.messenger,
      ),
      requests: context.requests,
      transaction: request.transaction,
    });

    if (reason) {
      log('Unsupported request', {
        reason,
        transactionType: request.transaction?.type,
      });

      return false;
    }

    return true;
  }

  async getQuote(
    request: PayStrategyGetQuoteRequest,
  ): Promise<
    TransactionPayQuote<TransactionPayQuote<ServerQuote>[]> | undefined
  > {
    return getAggregatedQuote(() =>
      getServerQuotesForRequests(getQuoteRequestsContext(request)),
    );
  }

  async getBatchTransactions(): Promise<[]> {
    return [];
  }

  async getRefreshInterval(
    request: PayStrategyGetRefreshIntervalRequest,
  ): Promise<number | undefined> {
    return getMaxAmountRefreshInterval(request);
  }

  async execute(
    request: PayStrategyExecuteRequest<TransactionPayQuote<ServerQuote>[]>,
  ): ReturnType<PayStrategy<TransactionPayQuote<ServerQuote>[]>['execute']> {
    try {
      return await submitServerQuotes(toTokenQuotesExecuteRequest(request));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`Server submit: ${message}`);
    }
  }
}
