import type { TransactionMeta } from '@metamask/transaction-controller';
import {
  TransactionStatus,
  TransactionType,
} from '@metamask/transaction-controller';
import type { Hex } from '@metamask/utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  buildGetQuoteRequest,
  buildTransactionPayQuote,
} from '../../../tests/quote-factories.js';
import { ARBITRUM_USDC_ADDRESS, CHAIN_ID_ARBITRUM } from '../../constants.js';
import type {
  PayStrategyCheckQuoteSupportRequest,
  PayStrategyExecuteRequest,
  QuoteRequestsContext,
  TransactionPayQuote,
} from '../../types.js';
import { getPayStrategiesConfig } from '../../utils/feature-flags.js';
import { getQuoteRequestsContext } from '../../utils/quote-requests.js';
import { getAcrossQuotesForRequests } from './across-quotes.js';
import { submitAcrossQuotes } from './across-submit.js';
import { AcrossStrategy } from './AcrossStrategy.js';
import type { AcrossQuote } from './types.js';

vi.mock(import('./across-quotes.js'));
vi.mock(import('./across-submit.js'));
vi.mock(import('../../utils/feature-flags.js'));
vi.mock(import('../../utils/quote-requests.js'));

describe('AcrossStrategy', () => {
  const getPayStrategiesConfigMock = vi.mocked(getPayStrategiesConfig);
  const getAcrossQuotesForRequestsMock = vi.mocked(getAcrossQuotesForRequests);
  const submitAcrossQuotesMock = vi.mocked(submitAcrossQuotes);

  const messenger = {} as never;

  const TRANSACTION_META_MOCK = {
    id: 'tx-1',
    chainId: '0x1',
    networkClientId: 'mainnet',
    status: TransactionStatus.unapproved,
    time: Date.now(),
    txParams: {
      from: '0xabc',
    },
  } as TransactionMeta;

  const PERPS_DEPOSIT_TRANSACTION_MOCK = {
    ...TRANSACTION_META_MOCK,
    txParams: {
      from: '0xabc',
      to: ARBITRUM_USDC_ADDRESS,
      // transfer(HL bridge, 1000000)
      data: '0xa9059cbb0000000000000000000000002df1c51e09aecf9cacb7bc98cb1742757f163df700000000000000000000000000000000000000000000000000000000000f4240',
    },
  } as TransactionMeta;

  const baseRequest = {
    messenger,
    transaction: TRANSACTION_META_MOCK,
    requests: [
      {
        from: '0xabc',
        sourceAccountId: 'eip155:1:0xabc',
        sourceAssetId: 'eip155:1/erc20:0xabc',
        sourceBalanceRaw: '100',
        sourceTokenAmount: '100',
        targetAmountMinimum: '100',
        targetChainId: '0x2',
        targetTokenAddress: '0xdef',
      },
    ],
  } as QuoteRequestsContext;

  const quoteWithAuthorizationList = {
    request: {
      ...baseRequest.requests[0],
    },
    original: {
      metamask: {
        gasLimits: [],
        is7702: true,
        requiresAuthorizationList: true,
      },
      quote: {},
      request: {
        actions: [],
        amount: '100',
        tradeType: 'exactInput',
      },
    },
  } as TransactionPayQuote<AcrossQuote>;

  beforeEach(() => {
    vi.resetAllMocks();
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

  it('returns false when a request has a non-EVM source asset', () => {
    const strategy = new AcrossStrategy();

    expect(
      callSupports(strategy, {
        ...baseRequest,
        requests: [
          {
            ...baseRequest.requests[0],
            sourceAccountId:
              'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp:7Ec4QeG8wF3RnTjHDrTuYP8hVV7WYuPFyM4hZUodkG6Z',
            sourceAssetId: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/slip44:501',
          },
        ],
      }),
    ).toBe(false);
  });

  it('returns false when a request requires a true exact output', () => {
    const strategy = new AcrossStrategy();

    expect(
      callSupports(strategy, {
        ...baseRequest,
        requests: [{ ...baseRequest.requests[0], isTrueExactOutput: true }],
      }),
    ).toBe(false);
  });

  it('returns false when across is disabled', () => {
    getPayStrategiesConfigMock.mockReturnValue({
      across: {
        apiBase: 'https://across.test',
        enabled: false,
        fallbackGas: {
          estimate: 900000,
          max: 1500000,
        },
      },
      relay: {
        enabled: true,
      },
    });

    const strategy = new AcrossStrategy();
    expect(callSupports(strategy, baseRequest)).toBe(false);
  });

  it('returns true for supported perps direct deposits', () => {
    const strategy = new AcrossStrategy();
    expect(
      callSupports(strategy, {
        ...baseRequest,
        transaction: PERPS_DEPOSIT_TRANSACTION_MOCK,
        requests: [
          {
            from: '0xabc',
            sourceAccountId: 'eip155:42161:0xabc',
            sourceAssetId: `eip155:42161/erc20:${ARBITRUM_USDC_ADDRESS}`,
            sourceBalanceRaw: '100',
            sourceTokenAmount: '100',
            targetAmountMinimum: '100',
            targetChainId: CHAIN_ID_ARBITRUM,
            targetTokenAddress: ARBITRUM_USDC_ADDRESS,
          },
        ],
      }),
    ).toBe(true);
  });

  it('ignores synthetic gas legs for supported perps direct deposits', () => {
    const strategy = new AcrossStrategy();
    expect(
      callSupports(strategy, {
        ...baseRequest,
        transaction: PERPS_DEPOSIT_TRANSACTION_MOCK,
        requests: [
          {
            from: '0xabc',
            sourceAccountId: 'eip155:42161:0xabc',
            sourceAssetId: `eip155:42161/erc20:${ARBITRUM_USDC_ADDRESS}`,
            sourceBalanceRaw: '100',
            sourceTokenAmount: '100',
            targetAmountMinimum: '100',
            targetChainId: CHAIN_ID_ARBITRUM,
            targetTokenAddress: ARBITRUM_USDC_ADDRESS,
          },
          {
            from: '0xabc',
            sourceAccountId: 'eip155:42161:0xabc',
            sourceAssetId: `eip155:42161/erc20:${ARBITRUM_USDC_ADDRESS}`,
            sourceBalanceRaw: '100',
            sourceTokenAmount: '100',
            targetAmountMinimum: '0',
            targetChainId: CHAIN_ID_ARBITRUM,
            targetTokenAddress: '0x0000000000000000000000000000000000000000',
          },
        ],
      }),
    ).toBe(true);
  });

  it('returns false when all requests are synthetic zero-minimum legs', () => {
    const strategy = new AcrossStrategy();
    expect(
      callSupports(strategy, {
        ...baseRequest,
        requests: [
          {
            from: '0xabc',
            sourceAccountId: 'eip155:42161:0xabc',
            sourceAssetId: `eip155:42161/erc20:${ARBITRUM_USDC_ADDRESS}`,
            sourceBalanceRaw: '100',
            sourceTokenAmount: '100',
            targetAmountMinimum: '0',
            targetChainId: CHAIN_ID_ARBITRUM,
            targetTokenAddress: '0x0000000000000000000000000000000000000000',
          },
        ],
      }),
    ).toBe(false);
  });

  it('treats max-amount requests as actionable even with zero minimums', () => {
    const strategy = new AcrossStrategy();
    expect(
      callSupports(strategy, {
        ...baseRequest,
        requests: [
          {
            from: '0xabc',
            isMaxAmount: true,
            sourceAccountId: 'eip155:1:0xabc',
            sourceAssetId: 'eip155:1/erc20:0xabc',
            sourceBalanceRaw: '100',
            sourceTokenAmount: '100',
            targetAmountMinimum: '0',
            targetChainId: '0x2',
            targetTokenAddress: '0xdef',
          },
        ],
      }),
    ).toBe(true);
  });

  it('supports post-quote predict withdraw requests with source-chain authorization lists', () => {
    const strategy = new AcrossStrategy();
    expect(
      callSupports(strategy, {
        ...baseRequest,
        transaction: {
          ...TRANSACTION_META_MOCK,
          nestedTransactions: [{ type: TransactionType.predictWithdraw }],
          txParams: {
            ...TRANSACTION_META_MOCK.txParams,
            authorizationList: [{ address: '0xabc' }],
            data: '0x12345678',
            to: '0xdef',
          },
        },
        requests: [
          {
            from: '0xabc',
            isPostQuote: true,
            sourceAccountId: 'eip155:1:0xabc',
            sourceAssetId: 'eip155:1/erc20:0xabc',
            sourceBalanceRaw: '100',
            sourceTokenAmount: '100',
            targetAmountMinimum: '0',
            targetChainId: '0x2',
            targetTokenAddress: '0xdef',
          },
        ],
      }),
    ).toBe(true);
  });

  it('does not support post-quote requests outside predict withdraw', () => {
    const strategy = new AcrossStrategy();
    expect(
      callSupports(strategy, {
        ...baseRequest,
        requests: [
          {
            from: '0xabc',
            isPostQuote: true,
            sourceAccountId: 'eip155:1:0xabc',
            sourceAssetId: 'eip155:1/erc20:0xabc',
            sourceBalanceRaw: '100',
            sourceTokenAmount: '100',
            targetAmountMinimum: '0',
            targetChainId: '0x2',
            targetTokenAddress: '0xdef',
          },
        ],
      }),
    ).toBe(false);
  });

  it('returns false for unsupported perps deposits', () => {
    const strategy = new AcrossStrategy();
    expect(
      callSupports(strategy, {
        ...baseRequest,
        transaction: PERPS_DEPOSIT_TRANSACTION_MOCK,
      }),
    ).toBe(false);
  });

  it('applies generic cross-chain handling to perps across deposits', () => {
    const strategy = new AcrossStrategy();
    expect(
      callSupports(strategy, {
        ...baseRequest,
        transaction: {
          ...TRANSACTION_META_MOCK,
          type: TransactionType.perpsAcrossDeposit,
        },
      }),
    ).toBe(true);
  });

  it('returns false for same-chain swaps', () => {
    const strategy = new AcrossStrategy();
    expect(
      callSupports(strategy, {
        ...baseRequest,
        requests: [
          {
            from: '0xabc',
            sourceAccountId: 'eip155:1:0xabc',
            sourceAssetId: 'eip155:1/erc20:0xabc',
            sourceBalanceRaw: '100',
            sourceTokenAmount: '100',
            targetAmountMinimum: '100',
            targetChainId: '0x1',
            targetTokenAddress: '0xdef',
          },
        ],
      }),
    ).toBe(false);
  });

  it('returns false when the transaction has an authorization list', () => {
    const strategy = new AcrossStrategy();
    expect(
      callSupports(strategy, {
        ...baseRequest,
        transaction: {
          ...TRANSACTION_META_MOCK,
          txParams: {
            ...TRANSACTION_META_MOCK.txParams,
            authorizationList: [{ address: '0xabc' }],
          },
        },
      }),
    ).toBe(false);
  });

  it('does not support authorization lists during request support checks', () => {
    const strategy = new AcrossStrategy();
    const result = callSupports(strategy, {
      ...baseRequest,
      transaction: {
        ...TRANSACTION_META_MOCK,
        txParams: {
          ...TRANSACTION_META_MOCK.txParams,
          authorizationList: [{ address: '0xabc' }],
        },
      },
    });

    expect(result).toBe(false);
  });

  it('does not support quotes that require first-time 7702 upgrades', () => {
    const strategy = new AcrossStrategy();
    const quote = {
      original: {
        metamask: {
          gasLimits: [],
          is7702: true,
          requiresAuthorizationList: true,
        },
      },
    } as TransactionPayQuote<AcrossQuote>;

    const result = strategy.checkQuoteSupport({
      ...buildGetQuoteRequest({
        messenger,
        transaction: TRANSACTION_META_MOCK,
      }),
      quote: buildTransactionPayQuote({ original: [quote] }),
    });

    expect(result).toBe(false);
  });

  it('supports source 7702 authorization lists for Predict withdraw post-quote quotes without Across actions', () => {
    const strategy = new AcrossStrategy();
    const request = {
      ...buildGetQuoteRequest({
        messenger,
        transaction: {
          ...TRANSACTION_META_MOCK,
          type: TransactionType.predictWithdraw,
        },
      }),
      quote: buildTransactionPayQuote({
        original: [
          {
            ...quoteWithAuthorizationList,
            request: {
              ...quoteWithAuthorizationList.request,
              isPostQuote: true,
            },
          },
        ],
      }),
    } as PayStrategyCheckQuoteSupportRequest<
      TransactionPayQuote<AcrossQuote>[]
    >;

    expect(strategy.checkQuoteSupport(request)).toBe(true);
  });

  it('does not support first-time 7702 authorization lists for non-post-quote Across quotes', () => {
    const strategy = new AcrossStrategy();
    const request = {
      ...buildGetQuoteRequest({
        messenger,
        transaction: {
          ...TRANSACTION_META_MOCK,
          type: TransactionType.predictWithdraw,
        },
      }),
      quote: buildTransactionPayQuote({
        original: [quoteWithAuthorizationList],
      }),
    } as PayStrategyCheckQuoteSupportRequest<
      TransactionPayQuote<AcrossQuote>[]
    >;

    expect(strategy.checkQuoteSupport(request)).toBe(false);
  });

  it('does not support first-time 7702 authorization lists when the Across quote has embedded destination actions', () => {
    const strategy = new AcrossStrategy();
    const request = {
      ...buildGetQuoteRequest({
        messenger,
        transaction: {
          ...TRANSACTION_META_MOCK,
          type: TransactionType.predictWithdraw,
        },
      }),
      quote: buildTransactionPayQuote({
        original: [
          {
            ...quoteWithAuthorizationList,
            request: {
              ...quoteWithAuthorizationList.request,
              isPostQuote: true,
            },
            original: {
              ...quoteWithAuthorizationList.original,
              request: {
                ...quoteWithAuthorizationList.original.request,
                actions: [
                  {
                    args: [],
                    functionSignature: 'function transfer(address,uint256)',
                    isNativeTransfer: false,
                    target: '0xdef',
                    value: '0',
                  },
                ],
              },
            },
          },
        ],
      }),
    } as PayStrategyCheckQuoteSupportRequest<
      TransactionPayQuote<AcrossQuote>[]
    >;

    expect(strategy.checkQuoteSupport(request)).toBe(false);
  });

  it('supports 7702 quotes that do not require an authorization list', () => {
    const strategy = new AcrossStrategy();
    const quote = {
      original: {
        metamask: {
          gasLimits: [],
          is7702: true,
        },
      },
    } as TransactionPayQuote<AcrossQuote>;

    expect(
      strategy.checkQuoteSupport({
        ...buildGetQuoteRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
        }),
        quote: buildTransactionPayQuote({ original: [quote] }),
      }),
    ).toBe(true);
  });

  it('returns false for unsupported destination actions', () => {
    const strategy = new AcrossStrategy();
    expect(
      callSupports(strategy, {
        ...baseRequest,
        transaction: {
          ...TRANSACTION_META_MOCK,
          txParams: {
            ...TRANSACTION_META_MOCK.txParams,
            data: '0x12345678',
            to: '0xdef',
          },
        },
      }),
    ).toBe(false);
  });

  it('returns true when all requests are cross-chain', () => {
    const strategy = new AcrossStrategy();
    expect(callSupports(strategy, baseRequest)).toBe(true);
  });

  it('returns aggregated quote from getQuote', async () => {
    const strategy = new AcrossStrategy();
    const quote = buildTransactionPayQuote<AcrossQuote>();
    const request = buildGetQuoteRequest({ messenger });

    vi.mocked(getQuoteRequestsContext).mockReturnValue(baseRequest);
    getAcrossQuotesForRequestsMock.mockResolvedValue([quote]);

    const result = await strategy.getQuote(request);

    expect(result?.original).toStrictEqual([quote]);
    expect(getQuoteRequestsContext).toHaveBeenCalledWith(request);
    expect(getAcrossQuotesForRequestsMock).toHaveBeenCalledWith(baseRequest);
  });

  it('returns undefined from getQuote when no quotes', async () => {
    const strategy = new AcrossStrategy();

    vi.mocked(getQuoteRequestsContext).mockReturnValue(baseRequest);
    getAcrossQuotesForRequestsMock.mockResolvedValue([]);

    expect(
      await strategy.getQuote(buildGetQuoteRequest({ messenger })),
    ).toBeUndefined();
  });

  it('delegates execute to across submit', async () => {
    const strategy = new AcrossStrategy();
    const tokenQuote = buildTransactionPayQuote<AcrossQuote>();
    const request = {
      ...buildGetQuoteRequest({
        messenger,
        transaction: TRANSACTION_META_MOCK,
      }),
      isSmartTransaction: vi.fn(),
      quote: buildTransactionPayQuote({ original: [tokenQuote] }),
    } as PayStrategyExecuteRequest<TransactionPayQuote<AcrossQuote>[]>;

    submitAcrossQuotesMock.mockResolvedValue({ transactionHash: '0xhash' });

    const result = await strategy.execute(request);

    expect(result).toStrictEqual({
      transactionHash: '0xhash',
    });
    expect(submitAcrossQuotesMock).toHaveBeenCalledWith({
      isSmartTransaction: request.isSmartTransaction,
      messenger,
      quotes: [tokenQuote],
      transaction: TRANSACTION_META_MOCK,
    });
  });
});

/**
 * Call `supports` on the strategy with a mocked quote requests context.
 *
 * @param strategy - Strategy to check.
 * @param context - Quote requests context returned by the mocked builder.
 * @returns Whether the strategy supports the request.
 */
function callSupports(
  strategy: AcrossStrategy,
  context: QuoteRequestsContext,
): boolean {
  vi.mocked(getQuoteRequestsContext).mockReturnValue(context);

  return strategy.supports(
    buildGetQuoteRequest({
      messenger: context.messenger,
      transaction: context.transaction,
    }),
  );
}
