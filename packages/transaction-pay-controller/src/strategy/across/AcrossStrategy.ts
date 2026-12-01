import {
  TransactionType,
  hasTransactionType,
} from '@metamask/transaction-controller';

import type {
  PayStrategy,
  PayStrategyCheckQuoteSupportRequest,
  PayStrategyExecuteRequest,
  PayStrategyGetQuoteRequest,
  TransactionPayQuote,
} from '../../types.js';
import { getPayStrategiesConfig } from '../../utils/feature-flags.js';
import {
  isPerpsDepositRequest,
  isPerpsDepositTransaction,
} from '../../utils/perps.js';
import {
  getAggregatedQuote,
  toTokenQuotesExecuteRequest,
} from '../../utils/quote-aggregation.js';
import { getQuoteRequestsContext } from '../../utils/quote-requests.js';
import { getEvmQuoteSource, isEvmQuoteRequest } from '../../utils/token.js';
import { getAcrossDestination } from './across-actions.js';
import { getAcrossQuotesForRequests } from './across-quotes.js';
import { submitAcrossQuotes } from './across-submit.js';
import { hasUnsupportedTransactionAuthorizationList } from './authorization-list.js';
import { isAcrossQuoteRequest } from './requests.js';
import type { AcrossQuote } from './types.js';

export class AcrossStrategy implements PayStrategy<
  TransactionPayQuote<AcrossQuote>[]
> {
  supports(request: PayStrategyGetQuoteRequest): boolean {
    const config = getPayStrategiesConfig(request.messenger);

    if (!config.across.enabled) {
      return false;
    }

    const context = getQuoteRequestsContext(request);

    if (!context.requests.every(isEvmQuoteRequest)) {
      return false;
    }

    if (
      context.requests.some((singleRequest) => singleRequest.isTrueExactOutput)
    ) {
      return false;
    }

    const actionableRequests = context.requests.filter(isAcrossQuoteRequest);

    if (actionableRequests.length === 0) {
      return false;
    }

    if (isPerpsDepositTransaction(request.transaction)) {
      const supportsPerpsDeposit = actionableRequests.every((singleRequest) =>
        isPerpsDepositRequest(singleRequest, request.transaction),
      );

      if (!supportsPerpsDeposit) {
        return false;
      }
    } else {
      // Across doesn't support same-chain swaps (e.g. mUSD conversions).
      const hasSameChainRequest = actionableRequests.some(
        (singleRequest) =>
          getEvmQuoteSource(singleRequest).chainId ===
          singleRequest.targetChainId,
      );

      if (hasSameChainRequest) {
        return false;
      }
    }

    if (
      hasUnsupportedTransactionAuthorizationList(
        request.transaction,
        actionableRequests,
      )
    ) {
      return false;
    }

    return actionableRequests.every((singleRequest) => {
      if (singleRequest.isPostQuote) {
        return hasTransactionType(request.transaction, [
          TransactionType.predictWithdraw,
        ]);
      }

      try {
        getAcrossDestination(request.transaction, singleRequest);
        return true;
      } catch {
        return false;
      }
    });
  }

  checkQuoteSupport(
    request: PayStrategyCheckQuoteSupportRequest<
      TransactionPayQuote<AcrossQuote>[]
    >,
  ): boolean {
    const quotes = request.quote.original;

    // Gas planning can discover that TransactionController would add an
    // authorization list for a first-time 7702 upgrade. `is7702` alone is not a
    // blocker because it also covers already-upgraded accounts.
    const requiresAuthorizationList = quotes.some(
      (quote) => quote.original.metamask.requiresAuthorizationList,
    );

    if (!requiresAuthorizationList) {
      return true;
    }

    if (
      !hasTransactionType(request.transaction, [
        TransactionType.predictWithdraw,
      ])
    ) {
      return false;
    }

    // A first-time 7702 authorization list is acceptable here only because it is
    // attached to MetaMask's source-chain batch transaction. It must not be
    // smuggled into Across destination post-swap actions.
    return quotes.every(
      (quote) =>
        quote.request.isPostQuote === true &&
        quote.original.request.actions.length === 0,
    );
  }

  async getQuote(
    request: PayStrategyGetQuoteRequest,
  ): Promise<
    TransactionPayQuote<TransactionPayQuote<AcrossQuote>[]> | undefined
  > {
    return getAggregatedQuote(() =>
      getAcrossQuotesForRequests(getQuoteRequestsContext(request)),
    );
  }

  async execute(
    request: PayStrategyExecuteRequest<TransactionPayQuote<AcrossQuote>[]>,
  ): ReturnType<PayStrategy<TransactionPayQuote<AcrossQuote>[]>['execute']> {
    return submitAcrossQuotes(toTokenQuotesExecuteRequest(request));
  }
}
