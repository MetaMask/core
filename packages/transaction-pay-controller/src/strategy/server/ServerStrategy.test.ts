import type { TransactionMeta } from '@metamask/transaction-controller';
import { TransactionType } from '@metamask/transaction-controller';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  buildGetQuoteRequest,
  buildTokenQuote,
  buildTransactionPayQuote,
} from '../../../tests/quote-factories.js';
import type { TransactionPayControllerMessenger } from '../../index.js';
import type { QuoteRequest, QuoteRequestsContext } from '../../types.js';
import {
  getServerEnabledTransactionTypes,
  isServerEnabled,
} from '../../utils/feature-flags.js';
import { getMaxAmountRefreshInterval } from '../../utils/max-quote.js';
import { getQuoteRequestsContext } from '../../utils/quote-requests.js';
import { getServerQuotesForRequests } from './server-quotes.js';
import { submitServerQuotes } from './server-submit.js';
import { ServerStrategy } from './ServerStrategy.js';
import type { ServerQuote } from './types.js';

vi.mock(import('./server-quotes.js'));
vi.mock(import('./server-submit.js'));
vi.mock(import('../../utils/feature-flags.js'));
vi.mock(import('../../utils/max-quote.js'));
vi.mock(import('../../utils/quote-requests.js'));

const QUOTE_MOCK = buildTokenQuote<ServerQuote>({ estimatedDuration: 5 });

const QUOTE_REQUEST_MOCK = {
  from: '0x1234567890123456789012345678901234567890',
  sourceAccountId: 'eip155:1:0x1234567890123456789012345678901234567890',
  sourceAssetId: 'eip155:1/erc20:0x0000000000000000000000000000000000000001',
  sourceBalanceRaw: '1000000',
  sourceTokenAmount: '1000',
  targetAmountMinimum: '900',
  targetChainId: '0xa4b1',
  targetTokenAddress: '0x0000000000000000000000000000000000000002',
} as QuoteRequest;

const SUPPORTS_REQUEST_MOCK = {
  messenger: {} as TransactionPayControllerMessenger,
  requests: [QUOTE_REQUEST_MOCK],
  transaction: { type: TransactionType.perpsDeposit } as TransactionMeta,
} as QuoteRequestsContext;

describe('ServerStrategy', () => {
  const getServerQuotesForRequestsMock = vi.mocked(getServerQuotesForRequests);
  const submitServerQuotesMock = vi.mocked(submitServerQuotes);
  const isServerEnabledMock = vi.mocked(isServerEnabled);
  const getServerEnabledTransactionTypesMock = vi.mocked(
    getServerEnabledTransactionTypes,
  );

  beforeEach(() => {
    vi.resetAllMocks();
    getServerQuotesForRequestsMock.mockResolvedValue([QUOTE_MOCK]);
    isServerEnabledMock.mockReturnValue(true);
    getServerEnabledTransactionTypesMock.mockReturnValue([
      TransactionType.perpsDeposit,
    ]);
  });

  describe('supports', () => {
    it('returns true when enabled and the flow is allowlisted', () => {
      expect(callSupports(SUPPORTS_REQUEST_MOCK)).toBe(true);
    });

    it('returns false when server strategy is disabled', () => {
      isServerEnabledMock.mockReturnValue(false);
      getServerEnabledTransactionTypesMock.mockReturnValue([
        TransactionType.perpsDeposit,
      ]);

      expect(callSupports(SUPPORTS_REQUEST_MOCK)).toBe(false);
    });

    it('returns false when the flow is not allowlisted', () => {
      isServerEnabledMock.mockReturnValue(true);
      getServerEnabledTransactionTypesMock.mockReturnValue([]);

      expect(callSupports(SUPPORTS_REQUEST_MOCK)).toBe(false);
    });

    it('returns false for a true exact output request when the flow is not allowlisted', () => {
      isServerEnabledMock.mockReturnValue(true);
      getServerEnabledTransactionTypesMock.mockReturnValue([]);

      expect(
        callSupports({
          ...SUPPORTS_REQUEST_MOCK,
          requests: [{ ...QUOTE_REQUEST_MOCK, isTrueExactOutput: true }],
        }),
      ).toBe(false);
    });

    it('returns true for a true exact output request when the flow is allowlisted', () => {
      expect(
        callSupports({
          ...SUPPORTS_REQUEST_MOCK,
          requests: [{ ...QUOTE_REQUEST_MOCK, isTrueExactOutput: true }],
        }),
      ).toBe(true);
    });

    it('returns false for a true exact output request when server strategy is disabled', () => {
      isServerEnabledMock.mockReturnValue(false);
      getServerEnabledTransactionTypesMock.mockReturnValue([]);

      expect(
        callSupports({
          ...SUPPORTS_REQUEST_MOCK,
          requests: [{ ...QUOTE_REQUEST_MOCK, isTrueExactOutput: true }],
        }),
      ).toBe(false);
    });

    it('returns false for a true exact output request with the maximum amount', () => {
      expect(
        callSupports({
          ...SUPPORTS_REQUEST_MOCK,
          requests: [
            {
              ...QUOTE_REQUEST_MOCK,
              isTrueExactOutput: true,
              isMaxAmount: true,
            },
          ],
        }),
      ).toBe(false);
    });

    it('returns false when a request has a non-EVM source asset', () => {
      expect(
        callSupports({
          ...SUPPORTS_REQUEST_MOCK,
          requests: [
            {
              ...QUOTE_REQUEST_MOCK,
              sourceAccountId:
                'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp:7Ec4QeG8wF3RnTjHDrTuYP8hVV7WYuPFyM4hZUodkG6Z',
              sourceAssetId:
                'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/slip44:501',
            },
          ],
        }),
      ).toBe(false);
    });
  });

  describe('getQuote', () => {
    it('returns aggregated quote from util', async () => {
      const request = buildGetQuoteRequest();

      vi.mocked(getQuoteRequestsContext).mockReturnValue(SUPPORTS_REQUEST_MOCK);

      const result = await new ServerStrategy().getQuote(request);

      expect(result?.original).toStrictEqual([QUOTE_MOCK]);
      expect(result?.estimatedDuration).toBe(5);
      expect(getQuoteRequestsContext).toHaveBeenCalledWith(request);
      expect(getServerQuotesForRequestsMock).toHaveBeenCalledWith(
        SUPPORTS_REQUEST_MOCK,
      );
    });

    it('returns undefined when util returns no quotes', async () => {
      getServerQuotesForRequestsMock.mockResolvedValue([]);
      vi.mocked(getQuoteRequestsContext).mockReturnValue(SUPPORTS_REQUEST_MOCK);

      expect(
        await new ServerStrategy().getQuote(buildGetQuoteRequest()),
      ).toBeUndefined();
    });
  });

  describe('getBatchTransactions', () => {
    it('returns empty batch list', async () => {
      expect(await new ServerStrategy().getBatchTransactions()).toStrictEqual(
        [],
      );
    });
  });

  describe('getRefreshInterval', () => {
    it('returns max amount refresh interval', async () => {
      const getMaxAmountRefreshIntervalMock = vi.mocked(
        getMaxAmountRefreshInterval,
      );
      getMaxAmountRefreshIntervalMock.mockReturnValue(5000);

      const refreshRequest = {
        messenger: {} as TransactionPayControllerMessenger,
        transactionId: 'tx-1',
      };

      expect(
        await new ServerStrategy().getRefreshInterval(refreshRequest),
      ).toBe(5000);
      expect(getMaxAmountRefreshIntervalMock).toHaveBeenCalledWith(
        refreshRequest,
      );
    });
  });

  describe('execute', () => {
    it('calls util', async () => {
      await new ServerStrategy().execute({
        accountSupports7702: false,
        isSmartTransaction: () => false,
        messenger: {} as TransactionPayControllerMessenger,
        quote: buildTransactionPayQuote({ original: [QUOTE_MOCK] }),
        transaction: { txParams: { from: '0x1' } } as TransactionMeta,
      });

      expect(submitServerQuotesMock).toHaveBeenCalledTimes(1);
      expect(submitServerQuotesMock.mock.calls[0][0].quotes).toStrictEqual([
        QUOTE_MOCK,
      ]);
      expect(
        submitServerQuotesMock.mock.calls[0][0].transaction.txParams.from,
      ).toBe('0x1');
    });

    it('wraps errors', async () => {
      submitServerQuotesMock.mockRejectedValue(new Error('boom'));

      await expect(
        new ServerStrategy().execute({
          accountSupports7702: false,
          isSmartTransaction: () => false,
          messenger: {} as TransactionPayControllerMessenger,
          quote: buildTransactionPayQuote({ original: [QUOTE_MOCK] }),
          transaction: { txParams: { from: '0x1' } } as TransactionMeta,
        }),
      ).rejects.toThrow('Server submit: boom');
    });

    it('wraps non-Error throws using String()', async () => {
      submitServerQuotesMock.mockRejectedValue('plain string error');

      await expect(
        new ServerStrategy().execute({
          accountSupports7702: false,
          isSmartTransaction: () => false,
          messenger: {} as TransactionPayControllerMessenger,
          quote: buildTransactionPayQuote({ original: [QUOTE_MOCK] }),
          transaction: { txParams: { from: '0x1' } } as TransactionMeta,
        }),
      ).rejects.toThrow('Server submit: plain string error');
    });
  });
});

/**
 * Call `supports` on a new strategy with a mocked quote requests context.
 *
 * @param context - Quote requests context returned by the mocked builder.
 * @returns Whether the strategy supports the request.
 */
function callSupports(context: QuoteRequestsContext): boolean {
  vi.mocked(getQuoteRequestsContext).mockReturnValue(context);

  return new ServerStrategy().supports(
    buildGetQuoteRequest({
      messenger: context.messenger,
      transaction: context.transaction,
    }),
  );
}
