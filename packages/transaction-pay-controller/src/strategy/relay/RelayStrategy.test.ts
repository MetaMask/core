import type { Hex } from '@metamask/utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { TransactionPayStrategy } from '../../constants.js';
import type {
  PayStrategyExecuteRequest,
  PayStrategyGetQuotesRequest,
  TransactionPayQuote,
} from '../../types.js';
import { getPayStrategiesConfig } from '../../utils/feature-flags.js';
import { getMaxAmountRefreshInterval } from '../../utils/max-quote.js';
import { isDirectEvmQuote } from '../../utils/quote-request.js';
import { isTrueExactOutputSupported } from '../../utils/trade-type.js';
import { getRelayQuotes } from './relay-quotes.js';
import { submitRelayQuotes } from './relay-submit.js';
import { RelayStrategy } from './RelayStrategy.js';
import type { RelayQuote } from './types.js';

vi.mock(import('./relay-quotes.js'));
vi.mock(import('./relay-submit.js'));
vi.mock(import('../../utils/feature-flags.js'));
vi.mock(import('../../utils/max-quote.js'));
vi.mock(import('../../utils/quote-request.js'));
vi.mock(import('../../utils/trade-type.js'));

describe('RelayStrategy', () => {
  const getRelayQuotesMock = vi.mocked(getRelayQuotes);
  const submitRelayQuotesMock = vi.mocked(submitRelayQuotes);
  const getPayStrategiesConfigMock = vi.mocked(getPayStrategiesConfig);
  const isDirectEvmQuoteMock = vi.mocked(isDirectEvmQuote);
  const isTrueExactOutputSupportedMock = vi.mocked(isTrueExactOutputSupported);

  const messenger = {} as never;

  const request = {
    messenger,
    transaction: {
      txParams: { from: '0xabc' as Hex },
    },
  } as unknown as PayStrategyGetQuotesRequest;

  beforeEach(() => {
    vi.resetAllMocks();

    isDirectEvmQuoteMock.mockReturnValue(true);
    isTrueExactOutputSupportedMock.mockReturnValue(true);

    getPayStrategiesConfigMock.mockReturnValue({
      across: {
        apiBase: 'https://across.test',
        enabled: true,
        fallbackGas: {
          estimate: 900000,
          max: 1500000,
        },
      },
      relay: {
        enabled: true,
      },
    });
  });

  it('returns true from supports when relay is enabled', () => {
    const strategy = new RelayStrategy();
    expect(strategy.supports(request)).toBe(true);
  });

  it('returns false from supports when relay is disabled', () => {
    getPayStrategiesConfigMock.mockReturnValue({
      across: {
        apiBase: 'https://across.test',
        enabled: true,
        fallbackGas: {
          estimate: 900000,
          max: 1500000,
        },
      },
      relay: {
        enabled: false,
      },
    });

    const strategy = new RelayStrategy();
    expect(strategy.supports(request)).toBe(false);
  });

  it('delegates getQuotes', async () => {
    const quote = {
      request: {
        sourceAssetId: 'eip155:1/erc20:0xabc',
      },
      strategy: TransactionPayStrategy.Relay,
    } as TransactionPayQuote<RelayQuote>;
    getRelayQuotesMock.mockResolvedValue([quote]);

    const strategy = new RelayStrategy();
    expect(await strategy.getQuotes(request)).toStrictEqual([quote]);
    expect(getRelayQuotesMock).toHaveBeenCalledWith(request);
  });

  it('checks true exact output support for the request', () => {
    const strategy = new RelayStrategy();

    strategy.supports(request);

    expect(isTrueExactOutputSupportedMock).toHaveBeenCalledWith(request);
  });

  it('returns false when a true exact output is not supported', () => {
    isTrueExactOutputSupportedMock.mockReturnValue(false);

    const strategy = new RelayStrategy();

    expect(strategy.supports(request)).toBe(false);
  });

  it('returns false when the request is not a direct EVM quote', () => {
    isDirectEvmQuoteMock.mockReturnValue(false);

    const strategy = new RelayStrategy();

    expect(strategy.supports(request)).toBe(false);
    expect(isDirectEvmQuoteMock).toHaveBeenCalledWith(request);
  });

  it('delegates getRefreshInterval', async () => {
    const getMaxAmountRefreshIntervalMock = vi.mocked(
      getMaxAmountRefreshInterval,
    );
    getMaxAmountRefreshIntervalMock.mockReturnValue(5000);

    const refreshRequest = {
      chainId: 'eip155:1' as const,
      messenger,
      transactionId: 'tx-1',
    };

    const strategy = new RelayStrategy();

    expect(await strategy.getRefreshInterval(refreshRequest)).toBe(5000);
    expect(getMaxAmountRefreshIntervalMock).toHaveBeenCalledWith(
      refreshRequest,
    );
  });

  it('delegates execute', async () => {
    const executeRequest = {
      messenger,
      quotes: [],
      transaction: request.transaction,
      isSmartTransaction: vi.fn(),
    } as PayStrategyExecuteRequest<RelayQuote>;

    submitRelayQuotesMock.mockResolvedValue({ transactionHash: '0xhash' });

    const strategy = new RelayStrategy();
    expect(await strategy.execute(executeRequest)).toStrictEqual({
      transactionHash: '0xhash',
    });
    expect(submitRelayQuotesMock).toHaveBeenCalledWith(executeRequest);
  });

  it('propagates execute errors without replacing the Error object', async () => {
    const executeRequest = {
      messenger,
      quotes: [],
      transaction: request.transaction,
      isSmartTransaction: vi.fn(),
    } as PayStrategyExecuteRequest<RelayQuote>;
    const error = new Error('Insufficient liquidity');

    submitRelayQuotesMock.mockRejectedValue(error);

    const strategy = new RelayStrategy();
    const thrown = await strategy
      .execute(executeRequest)
      .catch((caught) => caught);

    expect(thrown).toBe(error);
    expect(thrown.message).toBe('Insufficient liquidity');
  });

  it('propagates Relay-prefixed execute errors from submitRelayQuotes', async () => {
    const executeRequest = {
      messenger,
      quotes: [],
      transaction: request.transaction,
      isSmartTransaction: vi.fn(),
    } as PayStrategyExecuteRequest<RelayQuote>;

    submitRelayQuotesMock.mockRejectedValue(
      new Error('Relay: Execute: 422 - Insufficient liquidity'),
    );

    const strategy = new RelayStrategy();

    await expect(strategy.execute(executeRequest)).rejects.toThrow(
      'Relay: Execute: 422 - Insufficient liquidity',
    );
  });
});
