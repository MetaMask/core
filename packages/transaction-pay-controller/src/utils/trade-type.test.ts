import type { TransactionMeta } from '@metamask/transaction-controller';
import { TransactionType } from '@metamask/transaction-controller';
import { describe, expect, it } from 'vitest';

import { buildStrategyRequest } from '../../tests/strategy-request.js';
import {
  getQuotePricing,
  isTrueExactOutputSupported,
  TradeType,
} from './trade-type.js';

const SOURCE_TOKEN_AMOUNT_MOCK = '1000000000000000000';
const TARGET_AMOUNT_MINIMUM_MOCK = '123';

/**
 * Get the pricing for a quote request, with defaults for unrelated arguments.
 *
 * @param overrides - Arguments to override.
 * @param overrides.hasCalls - Whether the request bundles calls.
 * @param overrides.isTrueExactOutput - Whether an exact output is required.
 * @param overrides.transaction - Metadata of the original target transaction.
 * @returns The amount to quote and the pricing basis to quote it on.
 */
function getPricing(
  overrides: {
    hasCalls?: boolean;
    isTrueExactOutput?: boolean;
    transaction?: TransactionMeta;
  } = {},
): { amount: string; tradeType: TradeType } {
  return getQuotePricing({
    hasCalls: false,
    sourceTokenAmount: SOURCE_TOKEN_AMOUNT_MOCK,
    targetAmountMinimum: TARGET_AMOUNT_MINIMUM_MOCK,
    ...overrides,
  });
}

describe('trade-type', () => {
  describe('getQuotePricing', () => {
    it('prices on the source amount when no calls are bundled', () => {
      expect(getPricing()).toStrictEqual({
        amount: SOURCE_TOKEN_AMOUNT_MOCK,
        tradeType: TradeType.ExactInput,
      });
    });

    it('prices on the target amount when an exact output is required', () => {
      expect(getPricing({ isTrueExactOutput: true })).toStrictEqual({
        amount: TARGET_AMOUNT_MINIMUM_MOCK,
        tradeType: TradeType.ExactOutput,
      });
    });

    it('prices on the target amount when calls are bundled', () => {
      expect(getPricing({ hasCalls: true })).toStrictEqual({
        amount: TARGET_AMOUNT_MINIMUM_MOCK,
        tradeType: TradeType.ExactOutput,
      });
    });

    it.each([
      TransactionType.perpsDepositAndOrder,
      TransactionType.perpsLighterDepositAndOrder,
      TransactionType.predictDepositAndOrder,
    ])('prices %s on the target amount without calls', (type) => {
      expect(
        getPricing({ transaction: { type } as TransactionMeta }),
      ).toStrictEqual({
        amount: TARGET_AMOUNT_MINIMUM_MOCK,
        tradeType: TradeType.ExactOutput,
      });
    });

    it('prices on the target amount when a nested transaction requires it', () => {
      const transaction = {
        nestedTransactions: [{ type: TransactionType.perpsDepositAndOrder }],
        type: TransactionType.batch,
      } as TransactionMeta;

      expect(getPricing({ transaction })).toStrictEqual({
        amount: TARGET_AMOUNT_MINIMUM_MOCK,
        tradeType: TradeType.ExactOutput,
      });
    });

    it.each([
      TransactionType.perpsDeposit,
      TransactionType.perpsLighterDeposit,
    ])('prices %s on the source amount', (type) => {
      const transaction = { type } as TransactionMeta;

      expect(getPricing({ transaction })).toStrictEqual({
        amount: SOURCE_TOKEN_AMOUNT_MOCK,
        tradeType: TradeType.ExactInput,
      });
    });
  });

  describe('isTrueExactOutputSupported', () => {
    it('returns true for an atomic true exact output request', () => {
      expect(
        isTrueExactOutputSupported(
          buildStrategyRequest({
            transactionData: { isTrueExactOutput: true },
          }),
        ),
      ).toBe(true);
    });

    it('returns true when no true exact output is required', () => {
      expect(
        isTrueExactOutputSupported(
          buildStrategyRequest({
            transactionData: { atomic: false, isMaxAmount: true },
          }),
        ),
      ).toBe(true);
    });

    it.each([
      ['a post-quote request', { isPostQuote: true }],
      ['no source amount', { sourceAmounts: [] }],
    ])('returns true with %s', (_title, overrides) => {
      expect(
        isTrueExactOutputSupported(
          buildStrategyRequest({
            transactionData: {
              atomic: false,
              isTrueExactOutput: true,
              ...overrides,
            },
          }),
        ),
      ).toBe(true);
    });

    it.each([
      ['the maximum amount', { isMaxAmount: true }],
      ['a non-atomic execution', { atomic: false }],
    ])('returns false with %s', (_title, overrides) => {
      expect(
        isTrueExactOutputSupported(
          buildStrategyRequest({
            transactionData: { isTrueExactOutput: true, ...overrides },
          }),
        ),
      ).toBe(false);
    });
  });
});
