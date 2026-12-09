import type { TransactionMeta } from '@metamask/transaction-controller';
import { TransactionType } from '@metamask/transaction-controller';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { TransactionPayControllerMessenger } from '../../index.js';
import type {
  PayStrategyGetQuotesRequest,
  TransactionPayQuote,
} from '../../types.js';
import {
  getServerEnabledTransactionTypes,
  isServerEnabled,
} from '../../utils/feature-flags.js';
import { getMaxAmountRefreshInterval } from '../../utils/max-quote.js';
import {
  getQuoteSourceAmount,
  getQuoteSourceAssetId,
  getQuoteTarget,
} from '../../utils/quote-request.js';
import { isTrueExactOutputSupported } from '../../utils/trade-type.js';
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
vi.mock(import('../../utils/quote-request.js'));
vi.mock(import('../../utils/trade-type.js'));

const QUOTE_MOCK = {
  estimatedDuration: 5,
} as TransactionPayQuote<ServerQuote>;

const SOURCE_AMOUNT_MOCK = {
  sourceAmountHuman: '0.001',
  sourceAmountRaw: '1000',
  targetTokenAddress: '0x0000000000000000000000000000000000000002',
} as const;

const REQUEST_MOCK = {
  messenger: {} as TransactionPayControllerMessenger,
  transaction: { type: TransactionType.perpsDeposit } as TransactionMeta,
  transactionData: { isLoading: false },
} as PayStrategyGetQuotesRequest;

describe('ServerStrategy', () => {
  const getQuoteSourceAmountMock = vi.mocked(getQuoteSourceAmount);
  const getQuoteSourceAssetIdMock = vi.mocked(getQuoteSourceAssetId);
  const getQuoteTargetMock = vi.mocked(getQuoteTarget);
  const isTrueExactOutputSupportedMock = vi.mocked(isTrueExactOutputSupported);
  const getServerQuotesMock = vi.mocked(getServerQuotes);
  const resumeServerQuoteMock = vi.mocked(resumeServerQuote);
  const submitServerQuotesMock = vi.mocked(submitServerQuotes);
  const isServerEnabledMock = vi.mocked(isServerEnabled);
  const getServerEnabledTransactionTypesMock = vi.mocked(
    getServerEnabledTransactionTypes,
  );

  beforeEach(() => {
    vi.resetAllMocks();
    getQuoteSourceAmountMock.mockReturnValue(SOURCE_AMOUNT_MOCK);
    getQuoteSourceAssetIdMock.mockReturnValue(
      'eip155:1/erc20:0x0000000000000000000000000000000000000001',
    );
    isTrueExactOutputSupportedMock.mockReturnValue(true);
    getServerQuotesMock.mockResolvedValue([QUOTE_MOCK]);
    isServerEnabledMock.mockReturnValue(true);
    getServerEnabledTransactionTypesMock.mockReturnValue([
      TransactionType.perpsDeposit,
    ]);
  });

  describe('supports', () => {
    it('returns true when enabled and the flow is allowlisted', () => {
      expect(new ServerStrategy().supports(REQUEST_MOCK)).toBe(true);
    });

    it('returns false when server strategy is disabled', () => {
      isServerEnabledMock.mockReturnValue(false);
      getServerEnabledTransactionTypesMock.mockReturnValue([
        TransactionType.perpsDeposit,
      ]);

      expect(new ServerStrategy().supports(REQUEST_MOCK)).toBe(false);
    });

    it('returns false when the flow is not allowlisted', () => {
      isServerEnabledMock.mockReturnValue(true);
      getServerEnabledTransactionTypesMock.mockReturnValue([]);

      expect(new ServerStrategy().supports(REQUEST_MOCK)).toBe(false);
    });

    it('checks true exact output support for the request', () => {
      new ServerStrategy().supports(REQUEST_MOCK);

      expect(isTrueExactOutputSupportedMock).toHaveBeenCalledWith(REQUEST_MOCK);
    });

    it('returns false when a true exact output is not supported', () => {
      isTrueExactOutputSupportedMock.mockReturnValue(false);

      expect(new ServerStrategy().supports(REQUEST_MOCK)).toBe(false);
    });

    it('returns true when a request has a Lighter source asset', () => {
      getQuoteSourceAssetIdMock.mockReturnValue('lighter:mainnet/perps:usdc');

      expect(new ServerStrategy().supports(REQUEST_MOCK)).toBe(true);
    });

    it('returns true for a Perps withdraw to a Perps balance when the flow is not allowlisted', () => {
      isServerEnabledMock.mockReturnValue(true);
      getServerEnabledTransactionTypesMock.mockReturnValue([]);
      getQuoteTargetMock.mockReturnValue({
        targetAmountMinimum: '0',
        targetAssetIdOverride: 'lighter:mainnet/perps:usdc',
        targetChainId: '0x1',
        targetTokenAddress: '0x0000000000000000000000000000000000000002',
      });

      expect(
        new ServerStrategy().supports({
          ...REQUEST_MOCK,
          transaction: {
            nestedTransactions: [{ type: TransactionType.perpsWithdraw }],
            type: TransactionType.batch,
          } as TransactionMeta,
          transactionData: {
            ...REQUEST_MOCK.transactionData,
            isPostQuote: true,
          },
        }),
      ).toBe(true);
    });

    it('returns false when a request has a non-EVM source asset', () => {
      getQuoteSourceAssetIdMock.mockReturnValue(
        'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/slip44:501',
      );

      expect(new ServerStrategy().supports(REQUEST_MOCK)).toBe(false);
    });

    it('returns true when there is nothing to quote', () => {
      getQuoteSourceAmountMock.mockReturnValue(undefined);

      expect(new ServerStrategy().supports(REQUEST_MOCK)).toBe(true);
      expect(getQuoteSourceAssetIdMock).not.toHaveBeenCalled();
    });
  });

  describe('getQuotes', () => {
    it('returns result from util', async () => {
      const result = new ServerStrategy().getQuotes(REQUEST_MOCK);

      expect(await result).toStrictEqual([QUOTE_MOCK]);
      expect(getServerQuotesMock).toHaveBeenCalledWith(REQUEST_MOCK);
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
