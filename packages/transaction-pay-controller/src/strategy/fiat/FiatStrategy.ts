import type { TransactionMeta } from '@metamask/transaction-controller';

import type {
  PayStrategy,
  PayStrategyExecuteRequest,
  PayStrategyGetQuoteRequest,
  PayStrategyResumeRequest,
  TransactionPayQuote,
} from '../../types.js';
import { prefixError } from '../../utils/error-prefix.js';
import {
  getAggregatedQuote,
  toTokenQuotesExecuteRequest,
} from '../../utils/quote-aggregation.js';
import { getQuoteRequestsContext } from '../../utils/quote-requests.js';
import { isEvmQuoteRequest } from '../../utils/token.js';
import { getFiatQuotesForRequests } from './fiat-quotes.js';
import { resumeFiatDirectMusd } from './fiat-resume.js';
import { submitFiatQuotes } from './fiat-submit.js';
import type { FiatQuote } from './types.js';
import { isMoneyAccountDepositTransaction } from './utils.js';

const ERROR_PREFIX = 'Fiat: ';

export class FiatStrategy implements PayStrategy<
  TransactionPayQuote<FiatQuote>[]
> {
  supports(request: PayStrategyGetQuoteRequest): boolean {
    return getQuoteRequestsContext(request).requests.every(isEvmQuoteRequest);
  }

  async getQuote(
    request: PayStrategyGetQuoteRequest,
  ): Promise<
    TransactionPayQuote<TransactionPayQuote<FiatQuote>[]> | undefined
  > {
    return getAggregatedQuote(() =>
      getFiatQuotesForRequests(getQuoteRequestsContext(request)),
    );
  }

  async execute(
    request: PayStrategyExecuteRequest<TransactionPayQuote<FiatQuote>[]>,
  ): ReturnType<PayStrategy<TransactionPayQuote<FiatQuote>[]>['execute']> {
    try {
      const result = await submitFiatQuotes(
        toTokenQuotesExecuteRequest(request),
      );

      if (result.transactionHash === undefined) {
        throw new Error('Missing transaction hash');
      }

      return result;
    } catch (error) {
      throw prefixError(error, ERROR_PREFIX);
    }
  }

  /**
   * Only the direct mUSD Money Account flow can be resumed, so the
   * transaction must be a Money Account deposit whose persisted order
   * metadata marks it as direct mUSD.
   *
   * @param transaction - The transaction to check.
   * @returns True if the transaction can be resumed.
   */
  canResume(transaction: TransactionMeta): boolean {
    const { fiat } = transaction.metamaskPay ?? {};

    return Boolean(
      fiat?.isDirectMusd &&
      fiat.orderId &&
      fiat.provider &&
      isMoneyAccountDepositTransaction(transaction),
    );
  }

  async resume(
    request: PayStrategyResumeRequest,
  ): ReturnType<
    NonNullable<PayStrategy<TransactionPayQuote<FiatQuote>[]>['resume']>
  > {
    try {
      const result = await resumeFiatDirectMusd(request);

      if (result.transactionHash === undefined) {
        throw new Error('Missing transaction hash after fiat resume');
      }

      return result;
    } catch (error) {
      throw prefixError(error, ERROR_PREFIX);
    }
  }
}
