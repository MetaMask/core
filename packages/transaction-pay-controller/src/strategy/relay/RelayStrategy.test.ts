import type { Hex } from '@metamask/utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  buildGetQuoteRequest,
  buildTransactionPayQuote,
} from '../../../tests/quote-factories.js';
import { TransactionPayStrategy } from '../../constants.js';
import type {
  PayStrategyExecuteRequest,
  QuoteRequest,
  QuoteRequestsContext,
  TransactionPayQuote,
} from '../../types.js';
import { getPayStrategiesConfig } from '../../utils/feature-flags.js';
import { getMaxAmountRefreshInterval } from '../../utils/max-quote.js';
import { getQuoteRequestsContext } from '../../utils/quote-requests.js';
import { getRelayQuotesForRequests } from './relay-quotes.js';
import { submitRelayQuotes } from './relay-submit.js';
import { RelayStrategy } from './RelayStrategy.js';
import type { RelayQuote } from './types.js';

vi.mock(import('./relay-quotes.js'));
vi.mock(import('./relay-submit.js'));
vi.mock(import('../../utils/feature-flags.js'));
vi.mock(import('../../utils/max-quote.js'));
vi.mock(import('../../utils/quote-requests.js'));

describe('RelayStrategy', () => {
  const getRelayQuotesForRequestsMock = vi.mocked(getRelayQuotesForRequests);
  const submitRelayQuotesMock = vi.mocked(submitRelayQuotes);
  const getPayStrategiesConfigMock = vi.mocked(getPayStrategiesConfig);
  const getQuoteRequestsContextMock = vi.mocked(getQuoteRequestsContext);

  const messenger = {} as never;

  const TOKEN_QUOTE = buildTransactionPayQuote<RelayQuote>();

  const nonEvmQuoteRequest = {
    from: '0xabc' as Hex,
    sourceAccountId:
      'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp:7Ec4QeG8wF3RnTjHDrTuYP8hVV7WYuPFyM4hZUodkG6Z',
    sourceAssetId: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/slip44:501',
    sourceBalanceRaw: '100',
    sourceTokenAmount: '100',
    targetAmountMinimum: '100',
    targetChainId: '0x2' as Hex,
    targetTokenAddress: '0xdef' as Hex,
  } satisfies QuoteRequest;

  const context = {
    messenger,
    requests: [
      {
        from: '0xabc' as Hex,
        sourceAccountId: 'eip155:1:0xabc',
        sourceAssetId: 'eip155:1/erc20:0xabc',
        sourceBalanceRaw: '100',
        sourceTokenAmount: '100',
        targetAmountMinimum: '100',
        targetChainId: '0x2' as Hex,
        targetTokenAddress: '0xdef' as Hex,
      },
    ],
    transaction: {
      txParams: { from: '0xabc' as Hex },
    },
  } as unknown as QuoteRequestsContext;

  const request = buildGetQuoteRequest({ messenger });

  beforeEach(() => {
    vi.resetAllMocks();

    getQuoteRequestsContextMock.mockReturnValue(context);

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

  it('returns aggregated quote from getQuote', async () => {
    const quote = buildTransactionPayQuote<RelayQuote>({
      strategy: TransactionPayStrategy.Relay,
    });

    getRelayQuotesForRequestsMock.mockResolvedValue([quote]);

    const strategy = new RelayStrategy();
    const result = await strategy.getQuote(request);

    expect(result?.original).toStrictEqual([quote]);
    expect(result?.strategy).toBe(TransactionPayStrategy.Relay);
    expect(getQuoteRequestsContextMock).toHaveBeenCalledWith(request);
    expect(getRelayQuotesForRequestsMock).toHaveBeenCalledWith(context);
  });

  it('returns undefined from getQuote when no quotes', async () => {
    getRelayQuotesForRequestsMock.mockResolvedValue([]);

    const strategy = new RelayStrategy();

    expect(await strategy.getQuote(request)).toBeUndefined();
  });

  it('returns true when a request requires a true exact output', () => {
    getQuoteRequestsContextMock.mockReturnValue({
      ...context,
      requests: [{ ...context.requests[0], isTrueExactOutput: true }],
    });

    const strategy = new RelayStrategy();

    expect(strategy.supports(request)).toBe(true);
  });

  it.each([
    ['the maximum amount', { isMaxAmount: true }],
    ['a non-atomic execution', { atomic: false }],
  ])(
    'returns false when a true exact output request uses %s',
    (_title, overrides) => {
      getQuoteRequestsContextMock.mockReturnValue({
        ...context,
        requests: [
          { ...context.requests[0], isTrueExactOutput: true, ...overrides },
        ],
      });

      const strategy = new RelayStrategy();

      expect(strategy.supports(request)).toBe(false);
    },
  );

  it('returns false when a request has a non-EVM source asset', () => {
    getQuoteRequestsContextMock.mockReturnValue({
      ...context,
      requests: [nonEvmQuoteRequest],
    });

    const strategy = new RelayStrategy();

    expect(strategy.supports(request)).toBe(false);
  });

  it('delegates getRefreshInterval', async () => {
    const getMaxAmountRefreshIntervalMock = vi.mocked(
      getMaxAmountRefreshInterval,
    );
    getMaxAmountRefreshIntervalMock.mockReturnValue(5000);

    const refreshRequest = {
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
      isSmartTransaction: vi.fn(),
      messenger,
      quote: buildTransactionPayQuote({ original: [TOKEN_QUOTE] }),
      transaction: request.transaction,
    } as PayStrategyExecuteRequest<TransactionPayQuote<RelayQuote>[]>;

    submitRelayQuotesMock.mockResolvedValue({ transactionHash: '0xhash' });

    const strategy = new RelayStrategy();
    expect(await strategy.execute(executeRequest)).toStrictEqual({
      transactionHash: '0xhash',
    });
    expect(submitRelayQuotesMock).toHaveBeenCalledWith({
      isSmartTransaction: executeRequest.isSmartTransaction,
      messenger,
      quotes: [TOKEN_QUOTE],
      transaction: request.transaction,
    });
  });

  it('propagates execute errors without replacing the Error object', async () => {
    const executeRequest = {
      isSmartTransaction: vi.fn(),
      messenger,
      quote: buildTransactionPayQuote({ original: [TOKEN_QUOTE] }),
      transaction: request.transaction,
    } as PayStrategyExecuteRequest<TransactionPayQuote<RelayQuote>[]>;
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
      isSmartTransaction: vi.fn(),
      messenger,
      quote: buildTransactionPayQuote({ original: [TOKEN_QUOTE] }),
      transaction: request.transaction,
    } as PayStrategyExecuteRequest<TransactionPayQuote<RelayQuote>[]>;

    submitRelayQuotesMock.mockRejectedValue(
      new Error('Relay: Execute: 422 - Insufficient liquidity'),
    );

    const strategy = new RelayStrategy();

    await expect(strategy.execute(executeRequest)).rejects.toThrow(
      'Relay: Execute: 422 - Insufficient liquidity',
    );
  });
});
