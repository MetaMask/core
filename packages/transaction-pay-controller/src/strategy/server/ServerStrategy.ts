import type { TransactionMeta } from '@metamask/transaction-controller';
import { createModuleLogger } from '@metamask/utils';

import { projectLogger } from '../../logger.js';
import type {
  PayStrategy,
  PayStrategyExecuteRequest,
  PayStrategyGetQuotesRequest,
  PayStrategyGetRefreshIntervalRequest,
  PayStrategyResumeRequest,
  TransactionPayQuote,
} from '../../types.js';
import {
  getServerEnabledTransactionTypes,
  isServerEnabled,
} from '../../utils/feature-flags.js';
import { getMaxAmountRefreshInterval } from '../../utils/max-quote.js';
import {
  getQuoteSourceAmount,
  getQuoteSourceAssetId,
} from '../../utils/quote-request.js';
import { isEvmSourceAsset } from '../../utils/token.js';
import { isLighterAsset } from './lighter.js';
import { getServerQuotes } from './server-quotes.js';
import { resumeServerQuote } from './server-resume.js';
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
export class ServerStrategy implements PayStrategy<ServerQuote> {
  supports(request: PayStrategyGetQuotesRequest): boolean {
    if (!isServerEnabled(request.messenger)) {
      return false;
    }

    if (!hasSupportedSource(request)) {
      return false;
    }

    const reason = getServerUnsupportedReason({
      enabledTransactionTypes: getServerEnabledTransactionTypes(
        request.messenger,
      ),
      request,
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

  async getQuotes(
    request: PayStrategyGetQuotesRequest,
  ): Promise<TransactionPayQuote<ServerQuote>[]> {
    return getServerQuotes(request);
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
    request: PayStrategyExecuteRequest<ServerQuote>,
  ): ReturnType<PayStrategy<ServerQuote>['execute']> {
    try {
      return await submitServerQuotes(request);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`Server submit: ${message}`);
    }
  }

  /**
   * Only transactions with a persisted provider request can be resumed, which
   * is set when a single quote without a deposit wallet sweep is submitted.
   *
   * @param transaction - The transaction to check.
   * @returns True if the transaction can be resumed.
   */
  canResume(transaction: TransactionMeta): boolean {
    const { provider, requestId } = transaction.metamaskPay ?? {};
    return Boolean(provider && requestId);
  }

  async resume(
    request: PayStrategyResumeRequest,
  ): ReturnType<NonNullable<PayStrategy<ServerQuote>['resume']>> {
    try {
      return await resumeServerQuote(request);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`Server resume: ${message}`);
    }
  }
}

/**
 * Whether the server strategy can quote the source asset, which is an EVM
 * asset or a Lighter balance. True if there is nothing to quote, as
 * `getQuotes` then returns no quotes.
 *
 * @param request - Strategy quote request.
 * @returns Whether the source is supported.
 */
function hasSupportedSource(request: PayStrategyGetQuotesRequest): boolean {
  if (!getQuoteSourceAmount(request)) {
    return true;
  }

  const sourceAssetId = getQuoteSourceAssetId(request);

  return isEvmSourceAsset(sourceAssetId) || isLighterAsset(sourceAssetId);
}
