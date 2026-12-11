import type { TransactionMeta } from '@metamask/transaction-controller';
import { TransactionType } from '@metamask/transaction-controller';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { TransactionPayControllerMessenger } from '../../index.js';
import type {
  PayStrategyGetQuotesRequest,
  QuoteRequest,
  TransactionPayQuote,
} from '../../types.js';
import {
  getServerEnabledTransactionTypes,
  isServerEnabled,
  isServerSolanaEnabled,
} from '../../utils/feature-flags.js';
import { getMaxAmountRefreshInterval } from '../../utils/max-quote.js';
import { getServerQuotes } from './server-quotes.js';
import { resumeServerQuote } from './server-resume.js';
import { submitServerQuotes } from './server-submit.js';
import { ServerStrategy } from './ServerStrategy.js';
import type { ServerQuote } from './types.js';

vi.mock(import('./server-quotes.js'));
vi.mock(import('./server-resume.js'));
vi.mock(import('./server-submit.js'));
vi.mock(import('../../utils/feature-flags.js'));
vi.mock(import('../../utils/max-quote.js'));

const QUOTE_MOCK = {
  estimatedDuration: 5,
} as TransactionPayQuote<ServerQuote>;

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

const SOLANA_QUOTE_REQUEST_MOCK = {
  ...QUOTE_REQUEST_MOCK,
  sourceAccountId:
    'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp:7Ec4QeG8wF3RnTjHDrTuYP8hVV7WYuPFyM4hZUodkG6Z',
  sourceAssetId: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/slip44:501',
} as QuoteRequest;

const SUPPORTS_REQUEST_MOCK = {
  messenger: {} as TransactionPayControllerMessenger,
  requests: [QUOTE_REQUEST_MOCK],
  transaction: { type: TransactionType.perpsDeposit } as TransactionMeta,
} as PayStrategyGetQuotesRequest;

describe('ServerStrategy', () => {
  const getServerQuotesMock = vi.mocked(getServerQuotes);
  const resumeServerQuoteMock = vi.mocked(resumeServerQuote);
  const submitServerQuotesMock = vi.mocked(submitServerQuotes);
  const isServerEnabledMock = vi.mocked(isServerEnabled);
  const getServerEnabledTransactionTypesMock = vi.mocked(
    getServerEnabledTransactionTypes,
  );

  beforeEach(() => {
    vi.resetAllMocks();
    getServerQuotesMock.mockResolvedValue([QUOTE_MOCK]);
    isServerEnabledMock.mockReturnValue(true);
    getServerEnabledTransactionTypesMock.mockReturnValue([
      TransactionType.perpsDeposit,
    ]);
  });

  describe('supports', () => {
    it('returns true when enabled and the flow is allowlisted', () => {
      expect(new ServerStrategy().supports(SUPPORTS_REQUEST_MOCK)).toBe(true);
    });

    it('returns false when server strategy is disabled', () => {
      isServerEnabledMock.mockReturnValue(false);
      getServerEnabledTransactionTypesMock.mockReturnValue([
        TransactionType.perpsDeposit,
      ]);

      expect(new ServerStrategy().supports(SUPPORTS_REQUEST_MOCK)).toBe(false);
    });

    it('returns false when the flow is not allowlisted', () => {
      isServerEnabledMock.mockReturnValue(true);
      getServerEnabledTransactionTypesMock.mockReturnValue([]);

      expect(new ServerStrategy().supports(SUPPORTS_REQUEST_MOCK)).toBe(false);
    });

    it('returns false for a true exact output request when the flow is not allowlisted', () => {
      isServerEnabledMock.mockReturnValue(true);
      getServerEnabledTransactionTypesMock.mockReturnValue([]);

      expect(
        new ServerStrategy().supports({
          ...SUPPORTS_REQUEST_MOCK,
          requests: [{ ...QUOTE_REQUEST_MOCK, isTrueExactOutput: true }],
        }),
      ).toBe(false);
    });

    it('returns true for a true exact output request when the flow is allowlisted', () => {
      expect(
        new ServerStrategy().supports({
          ...SUPPORTS_REQUEST_MOCK,
          requests: [{ ...QUOTE_REQUEST_MOCK, isTrueExactOutput: true }],
        }),
      ).toBe(true);
    });

    it('returns false for a true exact output request when server strategy is disabled', () => {
      isServerEnabledMock.mockReturnValue(false);
      getServerEnabledTransactionTypesMock.mockReturnValue([]);

      expect(
        new ServerStrategy().supports({
          ...SUPPORTS_REQUEST_MOCK,
          requests: [{ ...QUOTE_REQUEST_MOCK, isTrueExactOutput: true }],
        }),
      ).toBe(false);
    });

    it('returns false for a true exact output request with the maximum amount', () => {
      expect(
        new ServerStrategy().supports({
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

    it('returns true when a request has a Lighter source asset', () => {
      expect(
        new ServerStrategy().supports({
          ...SUPPORTS_REQUEST_MOCK,
          requests: [
            {
              ...QUOTE_REQUEST_MOCK,
              sourceAccountId:
                'lighter:mainnet:0x1234567890123456789012345678901234567890',
              sourceAssetId: 'lighter:mainnet/perps:usdc',
            },
          ],
        }),
      ).toBe(true);
    });

    it('returns true for a Perps withdraw to a Perps balance when the flow is not allowlisted', () => {
      isServerEnabledMock.mockReturnValue(true);
      getServerEnabledTransactionTypesMock.mockReturnValue([]);

      expect(
        new ServerStrategy().supports({
          ...SUPPORTS_REQUEST_MOCK,
          requests: [
            {
              ...QUOTE_REQUEST_MOCK,
              isPostQuote: true,
              targetAssetIdOverride: 'lighter:mainnet/perps:usdc',
            },
          ],
          transaction: {
            nestedTransactions: [{ type: TransactionType.perpsWithdraw }],
            type: TransactionType.batch,
          } as TransactionMeta,
        }),
      ).toBe(true);
    });

    it('returns true for a single Solana source request when Solana is enabled', () => {
      vi.mocked(isServerSolanaEnabled).mockReturnValue(true);

      expect(
        new ServerStrategy().supports({
          ...SUPPORTS_REQUEST_MOCK,
          requests: [SOLANA_QUOTE_REQUEST_MOCK],
        }),
      ).toBe(true);
    });

    it('returns false for a Solana source request when Solana is disabled', () => {
      vi.mocked(isServerSolanaEnabled).mockReturnValue(false);

      expect(
        new ServerStrategy().supports({
          ...SUPPORTS_REQUEST_MOCK,
          requests: [SOLANA_QUOTE_REQUEST_MOCK],
        }),
      ).toBe(false);
    });

    it('returns false for multiple requests with a Solana source', () => {
      vi.mocked(isServerSolanaEnabled).mockReturnValue(true);

      expect(
        new ServerStrategy().supports({
          ...SUPPORTS_REQUEST_MOCK,
          requests: [SOLANA_QUOTE_REQUEST_MOCK, QUOTE_REQUEST_MOCK],
        }),
      ).toBe(false);
    });

    it('returns false for a source on another non-EVM chain', () => {
      vi.mocked(isServerSolanaEnabled).mockReturnValue(true);

      expect(
        new ServerStrategy().supports({
          ...SUPPORTS_REQUEST_MOCK,
          requests: [
            {
              ...QUOTE_REQUEST_MOCK,
              sourceAccountId:
                'bip122:000000000019d6689c085ae165831e93:bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq',
              sourceAssetId: 'bip122:000000000019d6689c085ae165831e93/slip44:0',
            },
          ],
        }),
      ).toBe(false);
    });
  });

  describe('getQuotes', () => {
    it('returns result from util', async () => {
      const result = new ServerStrategy().getQuotes({
        accountSupports7702: false,
        messenger: {} as TransactionPayControllerMessenger,
        requests: [],
        transaction: {} as TransactionMeta,
      });

      expect(await result).toStrictEqual([QUOTE_MOCK]);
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
        chainId: 'eip155:1' as const,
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
        quotes: [QUOTE_MOCK],
        messenger: {} as TransactionPayControllerMessenger,
        transaction: { txParams: { from: '0x1' } } as TransactionMeta,
      });

      expect(submitServerQuotesMock).toHaveBeenCalledTimes(1);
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
          quotes: [QUOTE_MOCK],
          messenger: {} as TransactionPayControllerMessenger,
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
          quotes: [QUOTE_MOCK],
          messenger: {} as TransactionPayControllerMessenger,
          transaction: { txParams: { from: '0x1' } } as TransactionMeta,
        }),
      ).rejects.toThrow('Server submit: plain string error');
    });
  });

  describe('canResume', () => {
    it('returns true when a server request is persisted', () => {
      expect(
        new ServerStrategy().canResume({
          metamaskPay: { provider: 'relay', requestId: 'id' },
        } as TransactionMeta),
      ).toBe(true);
    });

    it.each([
      ['provider', { requestId: 'id' }],
      ['request ID', { provider: 'relay' }],
    ])('returns false when no %s is persisted', (_, metamaskPay) => {
      expect(
        new ServerStrategy().canResume({ metamaskPay } as TransactionMeta),
      ).toBe(false);
    });

    it('returns false when no server request is persisted', () => {
      expect(
        new ServerStrategy().canResume({ metamaskPay: {} } as TransactionMeta),
      ).toBe(false);
    });
  });

  describe('resume', () => {
    const RESUME_REQUEST_MOCK = {
      messenger: {} as TransactionPayControllerMessenger,
      transaction: { id: 'tx-1' } as TransactionMeta,
    };

    it('returns result from util', async () => {
      resumeServerQuoteMock.mockResolvedValue({ transactionHash: '0xabc' });

      const result = await new ServerStrategy().resume(RESUME_REQUEST_MOCK);

      expect(result).toStrictEqual({ transactionHash: '0xabc' });
      expect(resumeServerQuoteMock).toHaveBeenCalledWith(RESUME_REQUEST_MOCK);
    });

    it('wraps errors', async () => {
      resumeServerQuoteMock.mockRejectedValue(new Error('boom'));

      await expect(
        new ServerStrategy().resume(RESUME_REQUEST_MOCK),
      ).rejects.toThrow('Server resume: boom');
    });

    it('wraps non-Error throws using String()', async () => {
      resumeServerQuoteMock.mockRejectedValue('plain string error');

      await expect(
        new ServerStrategy().resume(RESUME_REQUEST_MOCK),
      ).rejects.toThrow('Server resume: plain string error');
    });
  });
});
