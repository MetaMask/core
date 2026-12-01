import { describe, expect, it } from 'vitest';

import { TransactionPayStrategy } from '../constants.js';
import { buildNoOpQuote } from './no-op-quote.js';

describe('No-Op Quote Utils', () => {
  describe('buildNoOpQuote', () => {
    it('builds quote with none strategy', () => {
      const quote = buildNoOpQuote();

      expect(quote.strategy).toBe(TransactionPayStrategy.None);
      expect(quote.isInputBased).toBe(false);
    });

    it('builds quote with zero fees and amounts', () => {
      const quote = buildNoOpQuote();

      expect(quote.estimatedDuration).toBe(0);
      expect(quote.dust).toStrictEqual({ fiat: '0', usd: '0' });
      expect(quote.targetAmount).toStrictEqual({ fiat: '0', usd: '0' });
      expect(quote.sourceAmount).toStrictEqual({
        fiat: '0',
        usd: '0',
        human: '0',
        raw: '0',
      });
      expect(quote.fees).toStrictEqual({
        metaMask: { fiat: '0', usd: '0' },
        provider: { fiat: '0', usd: '0' },
        sourceNetwork: {
          estimate: { fiat: '0', usd: '0', human: '0', raw: '0' },
          max: { fiat: '0', usd: '0', human: '0', raw: '0' },
        },
        targetNetwork: { fiat: '0', usd: '0' },
      });
    });
  });
});
