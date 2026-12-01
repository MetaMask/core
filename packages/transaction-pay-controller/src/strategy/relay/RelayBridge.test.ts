import type { TransactionMeta } from '@metamask/transaction-controller';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  buildGetQuoteRequest,
  buildTokenQuote,
  buildTransactionPayQuote,
} from '../../../tests/quote-factories.js';
import type { TransactionPayControllerMessenger } from '../../index.js';
import type { QuoteRequestsContext } from '../../types.js';
import { getQuoteRequestsContext } from '../../utils/quote-requests.js';
import { getRelayQuotesForRequests } from './relay-quotes.js';
import { submitRelayQuotes } from './relay-submit.js';
import { RelayStrategy } from './RelayStrategy.js';
import type { RelayQuote } from './types.js';

vi.mock(import('./relay-quotes.js'));
vi.mock(import('./relay-submit.js'));
vi.mock(import('../../utils/quote-requests.js'));

const QUOTE_MOCK = buildTokenQuote<RelayQuote>({ estimatedDuration: 5 });

describe('RelayStrategy', () => {
  const getBridgeQuotesMock = vi.mocked(getRelayQuotesForRequests);
  const getQuoteRequestsContextMock = vi.mocked(getQuoteRequestsContext);
  const submitRelayQuotesMock = vi.mocked(submitRelayQuotes);

  beforeEach(() => {
    vi.resetAllMocks();
    getBridgeQuotesMock.mockResolvedValue([QUOTE_MOCK]);
  });

  describe('getQuote', () => {
    it('returns aggregated result from util', async () => {
      const context = {
        messenger: {} as TransactionPayControllerMessenger,
        requests: [],
        transaction: {} as TransactionMeta,
      } as unknown as QuoteRequestsContext;

      getQuoteRequestsContextMock.mockReturnValue(context);

      const result = await new RelayStrategy().getQuote(buildGetQuoteRequest());

      expect(result?.original).toStrictEqual([QUOTE_MOCK]);
      expect(result?.estimatedDuration).toBe(5);
      expect(getBridgeQuotesMock).toHaveBeenCalledWith(context);
    });
  });

  describe('execute', () => {
    it('calls util', async () => {
      submitRelayQuotesMock.mockResolvedValue({ transactionHash: '0x1234' });

      await new RelayStrategy().execute({
        accountSupports7702: false,
        isSmartTransaction: () => false,
        messenger: {} as TransactionPayControllerMessenger,
        quote: buildTransactionPayQuote({ original: [QUOTE_MOCK] }),
        transaction: { txParams: { from: '0x1' } } as TransactionMeta,
      });

      expect(submitRelayQuotesMock).toHaveBeenCalledTimes(1);
      expect(submitRelayQuotesMock.mock.calls[0][0].quotes).toStrictEqual([
        QUOTE_MOCK,
      ]);
      expect(
        submitRelayQuotesMock.mock.calls[0][0].transaction.txParams.from,
      ).toBe('0x1');
    });
  });
});
