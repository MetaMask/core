import type { TransactionMeta } from '@metamask/transaction-controller';
import { describe, expect, it } from 'vitest';

import {
  buildGetQuoteRequest,
  buildTransactionPayQuote,
} from '../../tests/quote-factories.js';
import { TransactionPayStrategy } from '../constants.js';
import type {
  PayStrategyExecuteRequest,
  QuoteErrorInfo,
  TransactionPayControllerMessenger,
  TransactionPayQuote,
} from '../types.js';
import {
  aggregateTokenQuotes,
  getAggregatedQuote,
  toTokenQuotesExecuteRequest,
} from './quote-aggregation.js';
import { QuoteError } from './validation.js';

const QUOTE_ERROR_INFO_MOCK: QuoteErrorInfo = {
  message: 'Insufficient balance',
  reason: 'insufficient-source-balance',
};

const QUOTE_1_MOCK = buildTransactionPayQuote<string>({
  dust: { fiat: '0.1', usd: '0.2' },
  estimatedDuration: 10,
  fees: {
    metaMask: { fiat: '1', usd: '2' },
    provider: { fiat: '3', usd: '4' },
    sourceNetwork: {
      estimate: { fiat: '5', human: '6', raw: '7', usd: '8' },
      max: { fiat: '9', human: '10', raw: '11', usd: '12' },
    },
    targetNetwork: { fiat: '13', usd: '14' },
  },
  original: 'original-1',
  sourceAmount: { fiat: '15', human: '16', raw: '17', usd: '18' },
  strategy: TransactionPayStrategy.Across,
  targetAmount: { fiat: '19', usd: '20' },
});

const QUOTE_2_MOCK = buildTransactionPayQuote<string>({
  dust: { fiat: '0.3', usd: '0.4' },
  estimatedDuration: 20,
  fees: {
    metaMask: { fiat: '1.5', usd: '2.5' },
    provider: { fiat: '3.5', usd: '4.5' },
    sourceNetwork: {
      estimate: { fiat: '5.5', human: '6.5', raw: '7', usd: '8.5' },
      max: { fiat: '9.5', human: '10.5', raw: '11', usd: '12.5' },
    },
    targetNetwork: { fiat: '13.5', usd: '14.5' },
  },
  original: 'original-2',
  request: {
    ...buildTransactionPayQuote().request,
    targetAmountMinimum: '2',
  },
  sourceAmount: { fiat: '15.5', human: '16.5', raw: '17', usd: '18.5' },
  strategy: TransactionPayStrategy.Across,
  targetAmount: { fiat: '19.5', usd: '20.5' },
});

const AGGREGATED_QUOTE_MOCK = {
  areFeesIncludedInSourceAmount: false,
  dust: { fiat: '0.4', usd: '0.6' },
  estimatedDuration: 30,
  fees: {
    isSourceGasFeeToken: false,
    isTargetGasFeeToken: false,
    metaMask: { fiat: '2.5', usd: '4.5' },
    provider: { fiat: '6.5', usd: '8.5' },
    sourceNetwork: {
      estimate: { fiat: '10.5', human: '12.5', raw: '14', usd: '16.5' },
      max: { fiat: '18.5', human: '20.5', raw: '22', usd: '24.5' },
    },
    targetNetwork: { fiat: '26.5', usd: '28.5' },
  },
  isInputBased: false,
  original: [QUOTE_1_MOCK, QUOTE_2_MOCK],
  request: QUOTE_1_MOCK.request,
  requiresSecondLeg: false,
  sourceAmount: { fiat: '30.5', human: '32.5', raw: '34', usd: '36.5' },
  strategy: TransactionPayStrategy.Across,
  targetAmount: { fiat: '38.5', usd: '40.5' },
};

describe('Quote Aggregation Utils', () => {
  describe('aggregateTokenQuotes', () => {
    it('returns undefined if no quotes', () => {
      expect(aggregateTokenQuotes([])).toBeUndefined();
    });

    it('returns single quote values', () => {
      expect(aggregateTokenQuotes([QUOTE_1_MOCK])).toStrictEqual({
        areFeesIncludedInSourceAmount: false,
        dust: QUOTE_1_MOCK.dust,
        estimatedDuration: 10,
        fees: {
          isSourceGasFeeToken: false,
          isTargetGasFeeToken: false,
          metaMask: QUOTE_1_MOCK.fees.metaMask,
          provider: QUOTE_1_MOCK.fees.provider,
          sourceNetwork: QUOTE_1_MOCK.fees.sourceNetwork,
          targetNetwork: QUOTE_1_MOCK.fees.targetNetwork,
        },
        isInputBased: false,
        original: [QUOTE_1_MOCK],
        request: QUOTE_1_MOCK.request,
        requiresSecondLeg: false,
        sourceAmount: QUOTE_1_MOCK.sourceAmount,
        strategy: TransactionPayStrategy.Across,
        targetAmount: QUOTE_1_MOCK.targetAmount,
      });
    });

    it('sums values of multiple quotes', () => {
      expect(aggregateTokenQuotes([QUOTE_1_MOCK, QUOTE_2_MOCK])).toStrictEqual(
        AGGREGATED_QUOTE_MOCK,
      );
    });

    it.each([['areFeesIncludedInSourceAmount'], ['isInputBased']] as const)(
      'sets %s only if true for every quote',
      (property) => {
        const quoteTrue = { ...QUOTE_1_MOCK, [property]: true };

        expect(aggregateTokenQuotes([quoteTrue, quoteTrue])?.[property]).toBe(
          true,
        );

        expect(
          aggregateTokenQuotes([quoteTrue, QUOTE_2_MOCK])?.[property],
        ).toBe(false);
      },
    );

    it('does not set areFeesIncludedInSourceAmount for mixed per-token values', () => {
      expect(
        aggregateTokenQuotes([
          { ...QUOTE_1_MOCK, areFeesIncludedInSourceAmount: true },
          { ...QUOTE_2_MOCK, areFeesIncludedInSourceAmount: false },
        ])?.areFeesIncludedInSourceAmount,
      ).toBe(false);
    });

    it('sets requiresSecondLeg if true for any quote', () => {
      expect(
        aggregateTokenQuotes([
          QUOTE_1_MOCK,
          { ...QUOTE_2_MOCK, requiresSecondLeg: true },
        ])?.requiresSecondLeg,
      ).toBe(true);
    });

    it.each([['isSourceGasFeeToken'], ['isTargetGasFeeToken']] as const)(
      'sets fees.%s if true for any quote',
      (property) => {
        expect(
          aggregateTokenQuotes([
            QUOTE_1_MOCK,
            {
              ...QUOTE_2_MOCK,
              fees: { ...QUOTE_2_MOCK.fees, [property]: true },
            },
          ])?.fees[property],
        ).toBe(true);
      },
    );

    it('sums providerFiat if present on any quote', () => {
      const result = aggregateTokenQuotes([
        {
          ...QUOTE_1_MOCK,
          fees: { ...QUOTE_1_MOCK.fees, providerFiat: { fiat: '1', usd: '2' } },
        },
        QUOTE_2_MOCK,
        {
          ...QUOTE_2_MOCK,
          fees: { ...QUOTE_2_MOCK.fees, providerFiat: { fiat: '3', usd: '4' } },
        },
      ]);

      expect(result?.fees.providerFiat).toStrictEqual({ fiat: '4', usd: '6' });
    });

    it('omits providerFiat if not present on any quote', () => {
      expect(
        aggregateTokenQuotes([QUOTE_1_MOCK, QUOTE_2_MOCK])?.fees,
      ).not.toHaveProperty('providerFiat');
    });

    it('uses the strategy of the first quote', () => {
      expect(
        aggregateTokenQuotes([
          { ...QUOTE_1_MOCK, strategy: TransactionPayStrategy.Relay },
          QUOTE_2_MOCK,
        ])?.strategy,
      ).toBe(TransactionPayStrategy.Relay);
    });
  });

  describe('getAggregatedQuote', () => {
    it('returns aggregated quote', async () => {
      expect(
        await getAggregatedQuote(async () => [QUOTE_1_MOCK, QUOTE_2_MOCK]),
      ).toStrictEqual(AGGREGATED_QUOTE_MOCK);
    });

    it('returns undefined if no quotes', async () => {
      expect(await getAggregatedQuote(async () => [])).toBeUndefined();
    });

    it('rethrows errors that are not quote errors', async () => {
      const error = new Error('Test error');

      await expect(
        getAggregatedQuote(async () => {
          throw error;
        }),
      ).rejects.toBe(error);
    });

    it('rethrows quote errors with the aggregated quote', async () => {
      const quotes: TransactionPayQuote<string>[] = [
        QUOTE_1_MOCK,
        QUOTE_2_MOCK,
      ];
      const originalError = new QuoteError(QUOTE_ERROR_INFO_MOCK, { quotes });

      const result = getAggregatedQuote<string>(async () => {
        throw originalError;
      });

      await expect(result).rejects.toThrow(QuoteError);

      const error = (await result.catch(
        (caught: unknown) => caught,
      )) as QuoteError;

      expect(error.cause).toBe(originalError);
      expect(error.info).toStrictEqual(QUOTE_ERROR_INFO_MOCK);
      expect(error.quotes).toBe(quotes);
      expect(error.quote).toStrictEqual(AGGREGATED_QUOTE_MOCK);
    });

    it.each([
      ['no quotes', undefined],
      ['empty quotes', []],
    ])('rethrows quote errors with %s unchanged', async (_title, quotes) => {
      const error = new QuoteError(QUOTE_ERROR_INFO_MOCK, { quotes });

      await expect(
        getAggregatedQuote(async () => {
          throw error;
        }),
      ).rejects.toBe(error);
    });
  });

  describe('toTokenQuotesExecuteRequest', () => {
    it('replaces the aggregated quote with its per-token quotes', () => {
      const isSmartTransaction = (): boolean => false;
      const messenger = {} as TransactionPayControllerMessenger;
      const transaction = { id: 'tx-1' } as TransactionMeta;

      const request: PayStrategyExecuteRequest<TransactionPayQuote<string>[]> =
        {
          ...buildGetQuoteRequest({ messenger, transaction }),
          accountSupports7702: true,
          isSmartTransaction,
          quote: buildTransactionPayQuote({
            original: [QUOTE_1_MOCK, QUOTE_2_MOCK],
          }),
        };

      expect(toTokenQuotesExecuteRequest(request)).toStrictEqual({
        accountSupports7702: true,
        isSmartTransaction,
        messenger,
        quotes: [QUOTE_1_MOCK, QUOTE_2_MOCK],
        transaction,
      });
    });
  });
});
