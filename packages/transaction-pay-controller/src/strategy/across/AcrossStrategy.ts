import {
  TransactionType,
  hasTransactionType,
} from '@metamask/transaction-controller';

import type {
  PayStrategy,
  PayStrategyCheckQuoteSupportRequest,
  PayStrategyExecuteRequest,
  PayStrategyGetQuotesRequest,
  TransactionPayQuote,
} from '../../types.js';
import { getPayStrategiesConfig } from '../../utils/feature-flags.js';
import {
  isPerpsDepositRequest,
  isPerpsDepositTransaction,
} from '../../utils/perps.js';
import {
  getQuoteFrom,
  getQuoteIsTrueExactOutput,
  getQuoteSourceAmount,
  getQuoteSourceAssetId,
  getQuoteTarget,
  isDirectEvmQuote,
} from '../../utils/quote-request.js';
import { getEvmQuoteSource } from '../../utils/token.js';
import { getAcrossDestination } from './across-actions.js';
import { getAcrossQuotes } from './across-quotes.js';
import { submitAcrossQuotes } from './across-submit.js';
import { hasUnsupportedTransactionAuthorizationList } from './authorization-list.js';
import { isAcrossQuoteRequest } from './requests.js';
import type { AcrossQuote } from './types.js';

export class AcrossStrategy implements PayStrategy<AcrossQuote> {
  supports(request: PayStrategyGetQuotesRequest): boolean {
    const { messenger, transaction, transactionData } = request;
    const config = getPayStrategiesConfig(messenger);

    if (!config.across.enabled) {
      return false;
    }

    if (!getQuoteSourceAmount(request) || !isDirectEvmQuote(request)) {
      return false;
    }

    if (getQuoteIsTrueExactOutput(request)) {
      return false;
    }

    if (!isAcrossQuoteRequest(request)) {
      return false;
    }

    const { isPostQuote } = transactionData;
    const sourceAssetId = getQuoteSourceAssetId(request);
    const { targetChainId, targetTokenAddress } = getQuoteTarget(request);

    if (isPerpsDepositTransaction(transaction)) {
      const supportsPerpsDeposit = isPerpsDepositRequest(
        { isPostQuote, targetChainId, targetTokenAddress },
        transaction,
      );

      if (!supportsPerpsDeposit) {
        return false;
      }
    } else if (getEvmQuoteSource({ sourceAssetId }).chainId === targetChainId) {
      // Across doesn't support same-chain swaps (e.g. mUSD conversions).
      return false;
    }

    if (hasUnsupportedTransactionAuthorizationList(transaction, isPostQuote)) {
      return false;
    }

    if (isPostQuote) {
      return hasTransactionType(transaction, [TransactionType.predictWithdraw]);
    }

    try {
      getAcrossDestination(transaction, {
        from: getQuoteFrom(request),
        isPostQuote,
        targetChainId,
        targetTokenAddress,
      });
      return true;
    } catch {
      return false;
    }
  }

  checkQuoteSupport(
    request: PayStrategyCheckQuoteSupportRequest<AcrossQuote>,
  ): boolean {
    // Gas planning can discover that TransactionController would add an
    // authorization list for a first-time 7702 upgrade. `is7702` alone is not a
    // blocker because it also covers already-upgraded accounts.
    const requiresAuthorizationList = request.quotes.some(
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
    return request.quotes.every(
      (quote) =>
        quote.request.isPostQuote === true &&
        quote.original.request.actions.length === 0,
    );
  }

  async getQuotes(
    request: PayStrategyGetQuotesRequest,
  ): Promise<TransactionPayQuote<AcrossQuote>[]> {
    return getAcrossQuotes(request);
  }

  async execute(
    request: PayStrategyExecuteRequest<AcrossQuote>,
  ): ReturnType<PayStrategy<AcrossQuote>['execute']> {
    return submitAcrossQuotes(request);
  }
}
