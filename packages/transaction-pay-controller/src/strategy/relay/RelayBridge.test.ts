import type { TransactionMeta } from '@metamask/transaction-controller';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { TransactionPayControllerMessenger } from '../../index.js';
import type {
  PayStrategyGetQuotesRequest,
  QuoteRequestsContext,
  TransactionPayQuote,
} from '../../types.js';
import { getQuoteRequestsContext } from '../../utils/quote-requests.js';
import { getRelayQuotes } from './relay-quotes.js';
import { submitRelayQuotes } from './relay-submit.js';
import { RelayStrategy } from './RelayStrategy.js';
import type { RelayQuote } from './types.js';

vi.mock(import('./relay-quotes.js'));
vi.mock(import('./relay-submit.js'));
vi.mock(import('../../utils/quote-requests.js'));

const QUOTE_MOCK = {
  estimatedDuration: 5,
} as TransactionPayQuote<RelayQuote>;

describe('RelayStrategy', () => {
  const getBridgeQuotesMock = vi.mocked(getRelayQuotes);
  const submitRelayQuotesMock = vi.mocked(submitRelayQuotes);

  beforeEach(() => {
    vi.resetAllMocks();
    getBridgeQuotesMock.mockResolvedValue([QUOTE_MOCK]);
  });

  describe('getQuotes', () => {
    it('returns result from util', async () => {
      vi.mocked(getQuoteRequestsContext).mockReturnValue(
        {} as QuoteRequestsContext,
      );

      const result = new RelayStrategy().getQuotes(
        {} as PayStrategyGetQuotesRequest,
      );

      expect(await result).toStrictEqual([QUOTE_MOCK]);
    });
  });

  describe('execute', () => {
    it('calls util', async () => {
      submitRelayQuotesMock.mockResolvedValue({ transactionHash: '0x1234' });

      await new RelayStrategy().execute({
        isSmartTransaction: () => false,
        quotes: [QUOTE_MOCK],
        messenger: {} as TransactionPayControllerMessenger,
        transaction: { txParams: { from: '0x1' } } as TransactionMeta,
      });

      expect(submitRelayQuotesMock).toHaveBeenCalledTimes(1);
      expect(
        submitRelayQuotesMock.mock.calls[0][0].transaction.txParams.from,
      ).toBe('0x1');
    });
  });
});
