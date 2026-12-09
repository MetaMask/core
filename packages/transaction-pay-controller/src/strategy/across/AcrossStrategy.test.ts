import type { TransactionMeta } from '@metamask/transaction-controller';
import {
  TransactionStatus,
  TransactionType,
} from '@metamask/transaction-controller';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  buildStrategyRequest,
  STRATEGY_REQUEST_PAYMENT_TOKEN_MOCK,
  STRATEGY_REQUEST_REQUIRED_TOKEN_MOCK,
  STRATEGY_REQUEST_SOURCE_AMOUNT_MOCK,
} from '../../../tests/strategy-request.js';
import { ARBITRUM_USDC_ADDRESS, CHAIN_ID_ARBITRUM } from '../../constants.js';
import type {
  PayStrategyCheckQuoteSupportRequest,
  PayStrategyExecuteRequest,
  QuoteRequest,
  TransactionData,
  TransactionPaymentToken,
  TransactionPayQuote,
  TransactionPayRequiredToken,
  TransactionPaySourceAmount,
} from '../../types.js';
import { getPayStrategiesConfig } from '../../utils/feature-flags.js';
import { getAcrossQuotes } from './across-quotes.js';
import { submitAcrossQuotes } from './across-submit.js';
import { AcrossStrategy } from './AcrossStrategy.js';
import type { AcrossQuote } from './types.js';

vi.mock(import('./across-quotes.js'));
vi.mock(import('./across-submit.js'));
vi.mock(import('../../utils/feature-flags.js'));

const PAYMENT_TOKEN_MOCK: TransactionPaymentToken = {
  ...STRATEGY_REQUEST_PAYMENT_TOKEN_MOCK,
  assetId: 'eip155:1/erc20:0xabc',
  balanceRaw: '100',
};

const REQUIRED_TOKEN_MOCK: TransactionPayRequiredToken = {
  ...STRATEGY_REQUEST_REQUIRED_TOKEN_MOCK,
  address: '0xdef',
  amountRaw: '100',
  chainId: '0x2',
};

const SOURCE_AMOUNT_MOCK: TransactionPaySourceAmount = {
  ...STRATEGY_REQUEST_SOURCE_AMOUNT_MOCK,
  sourceAmountRaw: '100',
  targetTokenAddress: REQUIRED_TOKEN_MOCK.address,
};

const TRANSACTION_DATA_MOCK: Partial<TransactionData> = {
  paymentToken: PAYMENT_TOKEN_MOCK,
  sourceAmounts: [SOURCE_AMOUNT_MOCK],
  tokens: [REQUIRED_TOKEN_MOCK],
};

const DESTINATION_TOKEN_MOCK: TransactionPaymentToken = {
  ...STRATEGY_REQUEST_PAYMENT_TOKEN_MOCK,
  assetId: 'eip155:2/erc20:0xdef',
};

const POST_QUOTE_SOURCE_AMOUNT_MOCK: TransactionPaySourceAmount = {
  ...SOURCE_AMOUNT_MOCK,
  sourceBalanceRaw: '100',
  sourceChainId: '0x1',
  sourceTokenAddress: '0xabc',
};

const POST_QUOTE_TRANSACTION_DATA_MOCK: Partial<TransactionData> = {
  isPostQuote: true,
  paymentToken: DESTINATION_TOKEN_MOCK,
  sourceAmounts: [POST_QUOTE_SOURCE_AMOUNT_MOCK],
  tokens: [],
};
describe('AcrossStrategy', () => {
  const getPayStrategiesConfigMock = vi.mocked(getPayStrategiesConfig);
  const getAcrossQuotesMock = vi.mocked(getAcrossQuotes);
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

  const QUOTE_REQUEST_MOCK = {
    from: '0xabc',
    sourceAccountId: 'eip155:1:0xabc',
    sourceAssetId: 'eip155:1/erc20:0xabc',
    sourceBalanceRaw: '100',
    sourceTokenAmount: '100',
    targetAmountMinimum: '100',
    targetChainId: '0x2',
    targetTokenAddress: '0xdef',
  } as QuoteRequest;

  const quoteWithAuthorizationList = {
    request: {
      ...QUOTE_REQUEST_MOCK,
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
      strategy.supports(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: {
            ...TRANSACTION_DATA_MOCK,
            paymentToken: {
              ...PAYMENT_TOKEN_MOCK,
              assetId: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/slip44:501',
            },
          },
        }),
      ),
    ).toBe(false);
  });

  it('returns false when there is no source amount', () => {
    const strategy = new AcrossStrategy();
    const request = buildStrategyRequest({
      messenger,
      transaction: TRANSACTION_META_MOCK,
      transactionData: TRANSACTION_DATA_MOCK,
    });

    expect(
      strategy.supports({
        ...request,
        transactionData: { ...request.transactionData, sourceAmounts: [] },
      }),
    ).toBe(false);
  });

  it('returns false when a request requires a true exact output', () => {
    const strategy = new AcrossStrategy();

    expect(
      strategy.supports(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: {
            ...TRANSACTION_DATA_MOCK,
            isTrueExactOutput: true,
          },
        }),
      ),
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
    expect(
      strategy.supports(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      ),
    ).toBe(false);
  });

  it('returns true for supported perps direct deposits', () => {
    const strategy = new AcrossStrategy();
    expect(
      strategy.supports(
        buildStrategyRequest({
          messenger,
          transaction: PERPS_DEPOSIT_TRANSACTION_MOCK,
          transactionData: {
            ...TRANSACTION_DATA_MOCK,
            paymentToken: {
              ...PAYMENT_TOKEN_MOCK,
              assetId: `eip155:42161/erc20:${ARBITRUM_USDC_ADDRESS}`,
            },
            sourceAmounts: [
              {
                ...SOURCE_AMOUNT_MOCK,
                targetTokenAddress: ARBITRUM_USDC_ADDRESS,
              },
            ],
            tokens: [
              {
                ...REQUIRED_TOKEN_MOCK,
                address: ARBITRUM_USDC_ADDRESS,
                chainId: CHAIN_ID_ARBITRUM,
              },
            ],
          },
        }),
      ),
    ).toBe(true);
  });

  it('returns false when all requests are synthetic zero-minimum legs', () => {
    const strategy = new AcrossStrategy();
    expect(
      strategy.supports(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: {
            ...TRANSACTION_DATA_MOCK,
            paymentToken: {
              ...PAYMENT_TOKEN_MOCK,
              assetId: `eip155:42161/erc20:${ARBITRUM_USDC_ADDRESS}`,
            },
            sourceAmounts: [
              {
                ...SOURCE_AMOUNT_MOCK,
                targetTokenAddress:
                  '0x0000000000000000000000000000000000000000',
              },
            ],
            tokens: [
              {
                ...REQUIRED_TOKEN_MOCK,
                address: '0x0000000000000000000000000000000000000000',
                amountRaw: '0',
                chainId: CHAIN_ID_ARBITRUM,
              },
            ],
          },
        }),
      ),
    ).toBe(false);
  });

  it('treats max-amount requests as actionable even with zero minimums', () => {
    const strategy = new AcrossStrategy();
    expect(
      strategy.supports(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: {
            ...TRANSACTION_DATA_MOCK,
            isMaxAmount: true,
            tokens: [{ ...REQUIRED_TOKEN_MOCK, amountRaw: '0' }],
          },
        }),
      ),
    ).toBe(true);
  });

  it('supports post-quote predict withdraw requests with source-chain authorization lists', () => {
    const strategy = new AcrossStrategy();
    expect(
      strategy.supports(
        buildStrategyRequest({
          messenger,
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
          transactionData: POST_QUOTE_TRANSACTION_DATA_MOCK,
        }),
      ),
    ).toBe(true);
  });

  it('does not support post-quote requests outside predict withdraw', () => {
    const strategy = new AcrossStrategy();
    expect(
      strategy.supports(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: POST_QUOTE_TRANSACTION_DATA_MOCK,
        }),
      ),
    ).toBe(false);
  });

  it('returns false for unsupported perps deposits', () => {
    const strategy = new AcrossStrategy();
    expect(
      strategy.supports(
        buildStrategyRequest({
          messenger,
          transaction: PERPS_DEPOSIT_TRANSACTION_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      ),
    ).toBe(false);
  });

  it('applies generic cross-chain handling to perps across deposits', () => {
    const strategy = new AcrossStrategy();
    expect(
      strategy.supports(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...TRANSACTION_META_MOCK,
            type: TransactionType.perpsAcrossDeposit,
          },
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      ),
    ).toBe(true);
  });

  it('returns false for same-chain swaps', () => {
    const strategy = new AcrossStrategy();
    expect(
      strategy.supports(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: {
            ...TRANSACTION_DATA_MOCK,
            tokens: [{ ...REQUIRED_TOKEN_MOCK, chainId: '0x1' }],
          },
        }),
      ),
    ).toBe(false);
  });

  it('returns false when the transaction has an authorization list', () => {
    const strategy = new AcrossStrategy();
    expect(
      strategy.supports(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...TRANSACTION_META_MOCK,
            txParams: {
              ...TRANSACTION_META_MOCK.txParams,
              authorizationList: [{ address: '0xabc' }],
            },
          },
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      ),
    ).toBe(false);
  });

  it('does not support authorization lists during request support checks', () => {
    const strategy = new AcrossStrategy();
    const result = strategy.supports(
      buildStrategyRequest({
        messenger,
        transaction: {
          ...TRANSACTION_META_MOCK,
          txParams: {
            ...TRANSACTION_META_MOCK.txParams,
            authorizationList: [{ address: '0xabc' }],
          },
        },
        transactionData: TRANSACTION_DATA_MOCK,
      }),
    );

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
      messenger,
      quotes: [quote],
      transaction: TRANSACTION_META_MOCK,
    });

    expect(result).toBe(false);
  });

  it('supports source 7702 authorization lists for Predict withdraw post-quote quotes without Across actions', () => {
    const strategy = new AcrossStrategy();
    const request = {
      messenger,
      quotes: [
        {
          ...quoteWithAuthorizationList,
          request: {
            ...quoteWithAuthorizationList.request,
            isPostQuote: true,
          },
        },
      ],
      transaction: {
        ...TRANSACTION_META_MOCK,
        type: TransactionType.predictWithdraw,
      } as TransactionMeta,
    } as PayStrategyCheckQuoteSupportRequest<AcrossQuote>;

    expect(strategy.checkQuoteSupport(request)).toBe(true);
  });

  it('does not support first-time 7702 authorization lists for non-post-quote Across quotes', () => {
    const strategy = new AcrossStrategy();
    const request = {
      messenger,
      quotes: [quoteWithAuthorizationList],
      transaction: {
        ...TRANSACTION_META_MOCK,
        type: TransactionType.predictWithdraw,
      } as TransactionMeta,
    } as PayStrategyCheckQuoteSupportRequest<AcrossQuote>;

    expect(strategy.checkQuoteSupport(request)).toBe(false);
  });

  it('does not support first-time 7702 authorization lists when the Across quote has embedded destination actions', () => {
    const strategy = new AcrossStrategy();
    const request = {
      messenger,
      quotes: [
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
      transaction: {
        ...TRANSACTION_META_MOCK,
        type: TransactionType.predictWithdraw,
      } as TransactionMeta,
    } as PayStrategyCheckQuoteSupportRequest<AcrossQuote>;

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
        messenger,
        quotes: [quote],
        transaction: TRANSACTION_META_MOCK,
      }),
    ).toBe(true);
  });

  it('returns false for unsupported destination actions', () => {
    const strategy = new AcrossStrategy();
    expect(
      strategy.supports(
        buildStrategyRequest({
          messenger,
          transaction: {
            ...TRANSACTION_META_MOCK,
            txParams: {
              ...TRANSACTION_META_MOCK.txParams,
              data: '0x12345678',
              to: '0xdef',
            },
          },
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      ),
    ).toBe(false);
  });

  it('returns true when all requests are cross-chain', () => {
    const strategy = new AcrossStrategy();
    expect(
      strategy.supports(
        buildStrategyRequest({
          messenger,
          transaction: TRANSACTION_META_MOCK,
          transactionData: TRANSACTION_DATA_MOCK,
        }),
      ),
    ).toBe(true);
  });

  it('delegates getQuotes to across quotes', async () => {
    const strategy = new AcrossStrategy();
    const quote = { strategy: 'across' } as TransactionPayQuote<AcrossQuote>;
    getAcrossQuotesMock.mockResolvedValue([quote]);

    const request = buildStrategyRequest({
      messenger,
      transaction: TRANSACTION_META_MOCK,
      transactionData: TRANSACTION_DATA_MOCK,
    });

    const result = await strategy.getQuotes(request);

    expect(result).toStrictEqual([quote]);
    expect(getAcrossQuotesMock).toHaveBeenCalledWith(request);
  });

  it('delegates execute to across submit', async () => {
    const strategy = new AcrossStrategy();
    const request = {
      messenger,
      quotes: [],
      transaction: TRANSACTION_META_MOCK,
      isSmartTransaction: vi.fn(),
    } as PayStrategyExecuteRequest<AcrossQuote>;

    submitAcrossQuotesMock.mockResolvedValue({ transactionHash: '0xhash' });

    const result = await strategy.execute(request);

    expect(result).toStrictEqual({
      transactionHash: '0xhash',
    });
    expect(submitAcrossQuotesMock).toHaveBeenCalledWith(request);
  });
});
