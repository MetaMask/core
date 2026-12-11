import type { TransactionMeta } from '@metamask/transaction-controller';
import {
  createModuleLogger,
  KnownCaipNamespace,
  parseCaipAssetType,
} from '@metamask/utils';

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
  isServerSolanaEnabled,
} from '../../utils/feature-flags.js';
import { getMaxAmountRefreshInterval } from '../../utils/max-quote.js';
import { isSnapQuoteRequest } from '../../utils/snap-transaction.js';
import { isEvmQuoteRequest } from '../../utils/token.js';
import { isLighterSourceRequest } from './lighter.js';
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

    if (!isSupportedSource(request)) {
      return false;
    }

    const reason = getServerUnsupportedReason({
      enabledTransactionTypes: getServerEnabledTransactionTypes(
        request.messenger,
      ),
      requests: request.requests,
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
 * Whether every quote request is paid from a supported source. A non-EVM
 * source is signed with a single Snap request, so it is only supported alone.
 * The Snap flow is chain agnostic, but only Solana sources are enabled for
 * now, gated by the `solanaEnabled` flag.
 *
 * @param request - Quotes request.
 * @returns True if the sources are supported.
 */
function isSupportedSource(request: PayStrategyGetQuotesRequest): boolean {
  const { messenger, requests } = request;

  if (requests.some(isSnapQuoteRequest)) {
    return (
      requests.length === 1 &&
      isSolanaQuoteRequest(requests[0]) &&
      isServerSolanaEnabled(messenger)
    );
  }

  return requests.every(
    (quoteRequest) =>
      isEvmQuoteRequest(quoteRequest) || isLighterSourceRequest(quoteRequest),
  );
}

function isSolanaQuoteRequest(
  request: Pick<
    PayStrategyGetQuotesRequest['requests'][number],
    'sourceAssetId'
  >,
): boolean {
  return (
    parseCaipAssetType(request.sourceAssetId).chain.namespace ===
    KnownCaipNamespace.Solana
  );
}
