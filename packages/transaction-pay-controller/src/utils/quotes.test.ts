import type { Hex } from '@metamask/byte-utils';
import type { KeyringControllerGetStateAction } from '@metamask/keyring-controller';
import { TransactionStatus } from '@metamask/transaction-controller';
import type { TransactionMeta } from '@metamask/transaction-controller';
import type { BatchTransaction } from '@metamask/transaction-controller';
import type { Json } from '@metamask/type-utils';
import type { CaipAccountId, CaipAssetType } from '@metamask/utils';
import { cloneDeep } from 'lodash-es';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockedFunction } from 'vitest';

import { getMessengerMock } from '../../tests/messenger-mock.js';
import { mockModuleExcept } from '../../tests/mock-module-except.js';
import { PaymentOverride, TransactionPayStrategy } from '../constants.js';
import type {
  GetBalanceCallback,
  QuoteRequest,
  TransactionPaySourceAmount,
  TransactionData,
  TransactionPayControllerGetStateAction,
  TransactionPayControllerMessenger,
  TransactionPayQuote,
  TransactionPayTotals,
  LegacyPayStrategyQuotesRequest,
  PayStrategyGetQuotesRequest,
  TransactionPaymentToken,
  TransactionPayRequiredToken,
} from '../types.js';
import {
  getAssetAccount,
  getEvmAccountAddress,
  getEvmAccountOverride,
} from './account.js';
import type { AssetAccount } from './account.js';
import { toLegacyQuotesRequest } from './legacy-quotes-request.js';
import type { UpdateQuotesRequest } from './quotes.js';
import { refreshQuotes, updateQuotes } from './quotes.js';
import { QuoteRoutingHelper } from './quotes.js';
import { updateSourceAmounts } from './source-amounts.js';
import {
  checkStrategyQuoteSupport,
  checkStrategySupport,
  getStrategiesByName,
  getStrategyByName,
} from './strategy.js';
import {
  getAssetBalance,
  getAssetFiatRate,
  getLiveTokenBalance,
  getTokenFiatRate,
} from './token.js';
import { calculateTotals } from './totals.js';
import { getTransaction, updateTransaction } from './transaction.js';
import { QuoteError } from './validation.js';

vi.mock(import('./source-amounts.js'));
vi.mock(import('./account.js'), async (importOriginal) =>
  mockModuleExcept(await importOriginal(), [
    'accountRequiresMfa',
    'accountSupports7702',
    'getCaipAccountId',
    'withNonAtomicRequests',
  ]),
);
vi.mock(import('./strategy.js'));
vi.mock(import('./transaction.js'));
vi.mock(import('./totals.js'));
vi.mock(import('./token.js'), async (importOriginal) =>
  mockModuleExcept(await importOriginal(), [
    'buildCaipAssetType',
    'computeTokenAmounts',
    'getEvmAsset',
    'getEvmPaymentToken',
    'getNativeToken',
    'getPerpsBalanceStandInAssetId',
    'getPostQuoteDestinationToken',
    'isHyperliquidAsset',
    'isNonEvmPaymentToken',
    'isPerpsBalanceAsset',
  ]),
);

vi.useFakeTimers();

const TRANSACTION_ID_MOCK = '123-456';

const PAYMENT_TOKEN_ADDRESS_MOCK = '0x123' as Hex;
const PAYMENT_TOKEN_CHAIN_ID_MOCK = '0x123' as Hex;

const PAYMENT_TOKEN_MOCK: TransactionPaymentToken = {
  assetId: `eip155:291/erc20:${PAYMENT_TOKEN_ADDRESS_MOCK}`,
  balanceFiat: '123.45',
  balanceHuman: '1.23',
  balanceRaw: '2000000000000000000',
  balanceUsd: '234.56',
  decimals: 6,
  symbol: 'ETH',
};

const SOLANA_CHAIN_ID_MOCK = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
const SOLANA_ADDRESS_MOCK = '7Ec4QeG8wF3RnTjHDrTuYP8hVV7WYuPFyM4hZUodkG6Z';
const SOLANA_CAIP_ACCOUNT_ID_MOCK: CaipAccountId = `${SOLANA_CHAIN_ID_MOCK}:${SOLANA_ADDRESS_MOCK}`;
const SOLANA_WALLET_ACCOUNT_ID_MOCK = 'solana-account-uuid';
const SOLANA_ACCOUNT_ID_MOCK = 'selected-solana-account-uuid';
const SOLANA_ASSET_ID_MOCK: CaipAssetType =
  'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/slip44:501';

const NON_EVM_PAYMENT_TOKEN_MOCK: TransactionPaymentToken = {
  assetId: SOLANA_ASSET_ID_MOCK,
  balanceFiat: '170',
  balanceHuman: '2',
  balanceRaw: '2000000000',
  balanceUsd: '200',
  decimals: 9,
  symbol: 'SOL',
};

const TRANSACTION_DATA_MOCK: TransactionData = {
  isLoading: false,
  paymentToken: PAYMENT_TOKEN_MOCK,
  sourceAmounts: [
    {
      sourceAmountRaw: '1000000000000000000',
    } as TransactionPaySourceAmount,
  ],
  tokens: [{} as TransactionPayRequiredToken],
};

const TRANSACTION_META_MOCK = {
  id: TRANSACTION_ID_MOCK,
  status: TransactionStatus.unapproved,
  txParams: { from: '0xabc' },
} as TransactionMeta;

const QUOTE_MOCK = {
  dust: {
    usd: '1.23',
    fiat: '2.34',
  },
  strategy: TransactionPayStrategy.Across,
} as TransactionPayQuote<Json>;

const TOTALS_MOCK = {
  isInputBased: false,
  fees: {
    provider: {
      fiat: '7.89',
      usd: '8.90',
    },
    sourceNetwork: {
      estimate: {
        fiat: '9.01',
        usd: '1.12',
      },
    },
  },
  targetAmount: {
    fiat: '5.67',
    usd: '6.78',
  },
  total: {
    fiat: '1.23',
    usd: '4.56',
  },
} as TransactionPayTotals;

const BATCH_TRANSACTION_MOCK = {
  to: '0xdef' as Hex,
} as BatchTransaction;

describe('Quotes Utils', () => {
  const { messenger, getControllerStateMock, getKeyringControllerStateMock } =
    getMessengerMock();
  const updateTransactionDataMock = vi.fn();
  const getStrategyByNameMock = vi.mocked(getStrategyByName);
  const updateSourceAmountsMock = vi.mocked(updateSourceAmounts);
  const getStrategiesByNameMock = vi.mocked(getStrategiesByName);
  const checkStrategyQuoteSupportMock = vi.mocked(checkStrategyQuoteSupport);
  const checkStrategySupportMock = vi.mocked(checkStrategySupport);
  const getTransactionMock = vi.mocked(getTransaction);
  const updateTransactionMock = vi.mocked(updateTransaction);
  const calculateTotalsMock = vi.mocked(calculateTotals);
  const getLiveTokenBalanceMock = vi.mocked(getLiveTokenBalance);
  const getTokenFiatRateMock = vi.mocked(getTokenFiatRate);
  const getEvmAccountAddressMock = vi.mocked(getEvmAccountAddress);
  const getEvmAccountOverrideMock = vi.mocked(getEvmAccountOverride);
  const getStrategiesMock = vi.fn();
  const getQuotesMock = vi.fn();
  const getBatchTransactionsMock = vi.fn();

  /**
   * Run the updateQuotes function.
   *
   * @param params - Partial params to override the defaults.
   * @returns Return value from updateQuotes.
   */
  async function run(params?: Partial<UpdateQuotesRequest>): Promise<boolean> {
    return await updateQuotes({
      getStrategies: getStrategiesMock,
      messenger,
      transactionData: cloneDeep(TRANSACTION_DATA_MOCK),
      transactionId: TRANSACTION_ID_MOCK,
      updateTransactionData: updateTransactionDataMock,
      ...params,
    });
  }

  beforeEach(() => {
    vi.resetAllMocks();
    vi.clearAllTimers();

    getEvmAccountAddressMock.mockImplementation(
      (_messenger, _accountOverride, from) => from,
    );

    getKeyringControllerStateMock.mockReturnValue({
      isUnlocked: true,
      keyrings: [
        {
          type: 'HD Key Tree',
          accounts: ['0xabc'],
          metadata: { id: 'hd-keyring', name: 'HD Key Tree' },
        },
      ],
    });

    getStrategiesMock.mockReturnValue([TransactionPayStrategy.Across]);

    getStrategyByNameMock.mockReturnValue({
      execute: vi.fn(),
      // Assert on the legacy request the strategy reads.
      getQuotes: (
        request: PayStrategyGetQuotesRequest,
      ): Promise<TransactionPayQuote<Json>[]> =>
        getQuotesMock(toLegacyQuotesRequest(request)) as Promise<
          TransactionPayQuote<Json>[]
        >,
      getBatchTransactions: getBatchTransactionsMock,
    });
    getStrategiesByNameMock.mockImplementation(
      (strategyNames, onUnknownStrategy) =>
        strategyNames.flatMap((strategyName) => {
          try {
            return [
              {
                name: strategyName,
                strategy: getStrategyByNameMock(strategyName),
              },
            ];
          } catch {
            onUnknownStrategy?.(strategyName);
            return [];
          }
        }),
    );
    checkStrategySupportMock.mockImplementation(async (strategy, request) => {
      return strategy.supports ? await strategy.supports(request) : true;
    });
    checkStrategyQuoteSupportMock.mockImplementation(
      async (strategy, request) => {
        if (strategy.checkQuoteSupport) {
          return await strategy.checkQuoteSupport(request);
        }

        return true;
      },
    );

    getTransactionMock.mockReturnValue(TRANSACTION_META_MOCK);
    getQuotesMock.mockResolvedValue([QUOTE_MOCK]);
    getBatchTransactionsMock.mockResolvedValue([BATCH_TRANSACTION_MOCK]);
    calculateTotalsMock.mockReturnValue(TOTALS_MOCK);

    getLiveTokenBalanceMock.mockResolvedValue('5000000');
    getTokenFiatRateMock.mockReturnValue({
      usdRate: '1.0',
      fiatRate: '0.85',
    });

    getControllerStateMock.mockReturnValue({ transactionData: {} });
  });

  describe('updateQuotes', () => {
    it('updates quotes in state', async () => {
      await run();

      const transactionDataMock = {};

      updateTransactionDataMock.mock.calls.map((call) =>
        call[1](transactionDataMock),
      );

      expect(transactionDataMock).toMatchObject({
        quotes: [QUOTE_MOCK],
      });
    });

    it('stores no quote validation error when quotes are rejected by post-quote support check', async () => {
      checkStrategyQuoteSupportMock.mockResolvedValue(false);

      await run();

      const transactionDataMock = {};

      updateTransactionDataMock.mock.calls.map((call) =>
        call[1](transactionDataMock),
      );

      expect(transactionDataMock).toMatchObject({
        quotes: [],
        quoteError: undefined,
      });
    });

    it('clears quote validation error when quote loading starts', async () => {
      const validationError = {
        message: 'Insufficient source balance for quote',
        reason: 'insufficient-source-balance' as const,
      };

      await run();

      const transactionDataMock = {
        quoteError: validationError,
      };

      updateTransactionDataMock.mock.calls[0][1](transactionDataMock);

      expect(transactionDataMock).toStrictEqual({
        isLoading: true,
        quoteError: undefined,
      });
    });

    it('stores no-op quote in state if no source amounts and payment token selected', async () => {
      await run({
        transactionData: {
          ...TRANSACTION_DATA_MOCK,
          sourceAmounts: undefined,
        },
      });

      const transactionDataMock = {
        quotes: [QUOTE_MOCK],
      };

      updateTransactionDataMock.mock.calls.map((call) =>
        call[1](transactionDataMock),
      );

      expect(transactionDataMock).toMatchObject({
        quotes: [
          expect.objectContaining({
            strategy: TransactionPayStrategy.None,
          }),
        ],
      });
    });

    it('excludes no-op quote from totals', async () => {
      await run({
        transactionData: {
          ...TRANSACTION_DATA_MOCK,
          sourceAmounts: undefined,
        },
      });

      expect(calculateTotalsMock).toHaveBeenCalledWith(
        expect.objectContaining({ quotes: [] }),
      );
    });

    it('stores no-op quote for non-post-quote non-batch transaction when tokens is empty', async () => {
      await run({
        transactionData: {
          ...TRANSACTION_DATA_MOCK,
          isPostQuote: false,
          sourceAmounts: undefined,
          tokens: [],
        },
      });

      const transactionDataMock = {
        quotes: [QUOTE_MOCK],
      };

      (
        updateTransactionDataMock.mock.calls as [
          string,
          (data: unknown) => void,
        ][]
      ).forEach((call) => {
        call[1](transactionDataMock);
      });

      expect(transactionDataMock).toMatchObject({
        quotes: [
          expect.objectContaining({
            strategy: TransactionPayStrategy.None,
          }),
        ],
      });
    });

    it('does not store no-op quote when transaction has no required tokens', async () => {
      await run({
        transactionData: {
          ...TRANSACTION_DATA_MOCK,
          isPostQuote: true,
          sourceAmounts: undefined,
          tokens: [],
        },
      });

      const transactionDataMock = {
        quotes: [QUOTE_MOCK],
      };

      (
        updateTransactionDataMock.mock.calls as [
          string,
          (data: unknown) => void,
        ][]
      ).forEach((call) => {
        call[1](transactionDataMock);
      });

      expect(transactionDataMock).toMatchObject({
        quotes: [],
      });
    });

    it('does not store no-op quote when transaction has an empty nestedTransactions batch', async () => {
      getTransactionMock.mockReturnValue({
        ...TRANSACTION_META_MOCK,
        nestedTransactions: [],
      });

      await run({
        transactionData: {
          ...TRANSACTION_DATA_MOCK,
          isPostQuote: true,
          sourceAmounts: undefined,
        },
      });

      const transactionDataMock = {
        quotes: [QUOTE_MOCK],
      };

      (
        updateTransactionDataMock.mock.calls as [
          string,
          (data: unknown) => void,
        ][]
      ).forEach((call) => {
        call[1](transactionDataMock);
      });

      expect(transactionDataMock).toMatchObject({
        quotes: [],
      });
    });

    it('does not store no-op quote if quote always required', async () => {
      await run({
        transactionData: {
          ...TRANSACTION_DATA_MOCK,
          isQuoteRequired: true,
          sourceAmounts: undefined,
        },
      });

      const transactionDataMock = {
        quotes: [QUOTE_MOCK],
      };

      (
        updateTransactionDataMock.mock.calls as [
          string,
          (data: unknown) => void,
        ][]
      ).forEach((call) => {
        call[1](transactionDataMock);
      });

      expect(transactionDataMock).toMatchObject({
        quotes: [],
      });
    });

    it('does not store no-op quote for pending max post-quote with zero amount', async () => {
      const zeroAmountToken: TransactionPayRequiredToken = {
        address: '0x789',
        allowUnderMinimum: false,
        amountFiat: '0',
        amountHuman: '0',
        amountRaw: '0',
        amountUsd: '0',
        balanceFiat: '0',
        balanceHuman: '0',
        balanceRaw: '0',
        balanceUsd: '0',
        chainId: '0x1',
        decimals: 18,
        skipIfBalance: false,
        symbol: 'TEST',
      };

      await run({
        transactionData: {
          ...TRANSACTION_DATA_MOCK,
          isPostQuote: true,
          isMaxAmount: true,
          sourceAmounts: [],
          tokens: [zeroAmountToken],
        },
      });

      const transactionDataMock = {
        quotes: [QUOTE_MOCK],
      };

      (
        updateTransactionDataMock.mock.calls as [
          string,
          (data: unknown) => void,
        ][]
      ).forEach((call) => {
        call[1](transactionDataMock);
      });

      expect(transactionDataMock).toMatchObject({
        quotes: [],
      });
    });

    it('stores no-op quote for genuine direct route in post-quote non-max flow', async () => {
      await run({
        transactionData: {
          ...TRANSACTION_DATA_MOCK,
          isPostQuote: true,
          isMaxAmount: false,
          sourceAmounts: undefined,
        },
      });

      const transactionDataMock = {
        quotes: [QUOTE_MOCK],
      };

      (
        updateTransactionDataMock.mock.calls as [
          string,
          (data: unknown) => void,
        ][]
      ).forEach((call) => {
        call[1](transactionDataMock);
      });

      expect(transactionDataMock).toMatchObject({
        quotes: [
          expect.objectContaining({
            strategy: TransactionPayStrategy.None,
          }),
        ],
      });
    });

    it('fetches real quote once amount is encoded for post-quote max flow', async () => {
      const sourceAmount: TransactionPaySourceAmount = {
        sourceAmountHuman: '1.0',
        sourceAmountRaw: '1000000',
        sourceBalanceRaw: '2000000',
        sourceChainId: '0x1',
        sourceTokenAddress: '0x789',
        targetTokenAddress: '0x123',
      };

      const encodedToken: TransactionPayRequiredToken = {
        address: '0x789',
        allowUnderMinimum: false,
        amountFiat: '1.0',
        amountHuman: '1.0',
        amountRaw: '1000000',
        amountUsd: '1.0',
        balanceFiat: '2.0',
        balanceHuman: '2.0',
        balanceRaw: '2000000',
        balanceUsd: '2.0',
        chainId: '0x1',
        decimals: 6,
        skipIfBalance: false,
        symbol: 'TEST',
      };

      await run({
        transactionData: {
          ...TRANSACTION_DATA_MOCK,
          isPostQuote: true,
          isMaxAmount: true,
          sourceAmounts: [sourceAmount],
          tokens: [encodedToken],
        },
      });

      expect(getQuotesMock).toHaveBeenCalledWith(
        expect.objectContaining({
          requests: expect.arrayContaining([
            expect.objectContaining({
              sourceTokenAmount: '1000000',
            }),
          ]),
        }),
      );

      const transactionDataMock = {
        quotes: [QUOTE_MOCK],
      };

      (
        updateTransactionDataMock.mock.calls as [
          string,
          (data: unknown) => void,
        ][]
      ).forEach((call) => {
        call[1](transactionDataMock);
      });

      expect(transactionDataMock).toMatchObject({
        quotes: [QUOTE_MOCK],
      });
    });

    it('clears quotes in state if no source amounts and fiat payment selected without quotes', async () => {
      getQuotesMock.mockResolvedValue([]);

      await run({
        transactionData: {
          ...TRANSACTION_DATA_MOCK,
          fiatPayment: { selectedPaymentMethodId: 'card-123' },
          sourceAmounts: undefined,
        },
      });

      const transactionDataMock = {
        quotes: [QUOTE_MOCK],
      };

      updateTransactionDataMock.mock.calls.map((call) =>
        call[1](transactionDataMock),
      );

      expect(transactionDataMock).toMatchObject({
        quotes: [],
      });
    });

    it('throws if no transaction', async () => {
      getTransactionMock.mockReturnValue(undefined);

      await expect(run()).rejects.toThrow('Transaction not found');
    });

    it('preserves structured QuoteError info when strategy throws one', async () => {
      const error = new QuoteError({
        message: 'Insufficient source balance for quote',
        reason: 'insufficient-source-balance',
        detail: ['Required: 1 USDC', 'Current: 0.5 USDC'],
      });
      getQuotesMock.mockRejectedValue(error);

      await run();

      const transactionDataMock = {} as Record<string, unknown>;
      updateTransactionDataMock.mock.calls.map((call) =>
        call[1](transactionDataMock),
      );

      expect(transactionDataMock).toMatchObject({
        quoteError: {
          message: 'Insufficient source balance for quote',
          reason: 'insufficient-source-balance',
          detail: ['Required: 1 USDC', 'Current: 0.5 USDC'],
        },
      });
    });

    it('sets quoteError without requesting quotes if more than one required token needs a quote', async () => {
      await run({
        transactionData: {
          ...TRANSACTION_DATA_MOCK,
          sourceAmounts: [
            {
              sourceAmountRaw: '1',
              targetTokenAddress: '0x1' as Hex,
            } as TransactionPaySourceAmount,
            {
              sourceAmountRaw: '2',
              targetTokenAddress: '0x2' as Hex,
            } as TransactionPaySourceAmount,
          ],
          tokens: [
            { address: '0x1' as Hex } as TransactionPayRequiredToken,
            { address: '0x2' as Hex } as TransactionPayRequiredToken,
          ],
        },
      });

      const transactionDataMock = {
        quotes: [QUOTE_MOCK],
      } as Record<string, unknown>;

      (
        updateTransactionDataMock.mock.calls as [
          string,
          (data: unknown) => void,
        ][]
      ).forEach((call) => {
        call[1](transactionDataMock);
      });

      expect(getQuotesMock).not.toHaveBeenCalled();
      expect(transactionDataMock).toMatchObject({
        isLoading: false,
        quoteError: {
          message: 'Multiple required tokens not supported',
          reason: 'no-quotes',
        },
        quotes: [],
      });
    });

    it('keeps quotes and sets quoteError when strategy throws QuoteError with reason insufficient-source-balance and attached quotes', async () => {
      const attachedQuote = {
        ...QUOTE_MOCK,
        strategy: TransactionPayStrategy.Relay,
      } as TransactionPayQuote<Json>;
      const error = new QuoteError(
        {
          message: 'Insufficient source balance for quote',
          reason: 'insufficient-source-balance',
          detail: ['Required: 1 USDC', 'Current: 0.5 USDC'],
        },
        [attachedQuote],
      );
      getQuotesMock.mockRejectedValue(error);

      await run();

      const transactionDataMock = {} as Record<string, unknown>;
      updateTransactionDataMock.mock.calls.map((call) =>
        call[1](transactionDataMock),
      );

      expect(transactionDataMock).toMatchObject({
        quotes: [attachedQuote],
        quoteError: {
          message: 'Insufficient source balance for quote',
          reason: 'insufficient-source-balance',
          detail: ['Required: 1 USDC', 'Current: 0.5 USDC'],
        },
      });
    });

    it('drops quotes and sets quoteError when strategy throws QuoteError with non-insufficient-source-balance reason and attached quotes', async () => {
      const attachedQuote = {
        ...QUOTE_MOCK,
        strategy: TransactionPayStrategy.Relay,
      } as TransactionPayQuote<Json>;
      const error = new QuoteError(
        {
          message: 'Quote simulation failed',
          reason: 'simulation-failed',
          detail: ['revert'],
        },
        [attachedQuote],
      );
      getQuotesMock.mockRejectedValue(error);

      await run();

      const transactionDataMock = {} as Record<string, unknown>;
      updateTransactionDataMock.mock.calls.map((call) =>
        call[1](transactionDataMock),
      );

      expect(transactionDataMock).toMatchObject({
        quotes: [],
        quoteError: {
          message: 'Quote simulation failed',
          reason: 'simulation-failed',
        },
      });
    });

    it('clears quotes in state if strategy throws', async () => {
      getQuotesMock.mockRejectedValue(new Error('Strategy error'));

      await run();

      const transactionDataMock = {
        quotes: [QUOTE_MOCK],
      };

      updateTransactionDataMock.mock.calls.map((call) =>
        call[1](transactionDataMock),
      );

      expect(transactionDataMock).toMatchObject({
        quotes: [],
      });
    });

    it('falls back to next strategy when quotes fail', async () => {
      const firstStrategy = {
        supports: vi.fn().mockReturnValue(true),
        getQuotes: vi.fn().mockRejectedValue(new Error('Strategy error')),
        execute: vi.fn(),
      };

      const secondStrategy = {
        supports: vi.fn().mockReturnValue(true),
        getQuotes: vi.fn().mockResolvedValue([QUOTE_MOCK]),
        getBatchTransactions: getBatchTransactionsMock,
        execute: vi.fn(),
      };

      getStrategiesMock.mockReturnValue([
        TransactionPayStrategy.Across,
        TransactionPayStrategy.Relay,
      ]);
      getStrategyByNameMock.mockImplementation((name) => {
        if (name === TransactionPayStrategy.Across) {
          return firstStrategy;
        }

        if (name === TransactionPayStrategy.Relay) {
          return secondStrategy;
        }

        throw new Error(`Unknown strategy: ${name}`);
      });

      await run();

      expect(firstStrategy.getQuotes).toHaveBeenCalled();
      expect(secondStrategy.getQuotes).toHaveBeenCalled();
    });

    it('tries the next strategy after a prefixed atomic promotion failure', async () => {
      const terminalError = new QuoteError({
        message: 'Atomic promotion failed: test probe',
        reason: 'no-quotes',
      });

      const firstStrategy = {
        supports: vi.fn().mockReturnValue(true),
        getQuotes: vi.fn().mockRejectedValue(terminalError),
        execute: vi.fn(),
      };

      const secondStrategy = {
        supports: vi.fn().mockReturnValue(true),
        getQuotes: vi.fn().mockResolvedValue([QUOTE_MOCK]),
        getBatchTransactions: getBatchTransactionsMock,
        execute: vi.fn(),
      };

      getStrategiesMock.mockReturnValue([
        TransactionPayStrategy.Across,
        TransactionPayStrategy.Relay,
      ]);
      getStrategyByNameMock.mockImplementation((name) => {
        if (name === TransactionPayStrategy.Across) {
          return firstStrategy;
        }

        if (name === TransactionPayStrategy.Relay) {
          return secondStrategy;
        }

        throw new Error(`Unknown strategy: ${name}`);
      });

      await run();

      expect(firstStrategy.getQuotes).toHaveBeenCalledTimes(1);
      expect(secondStrategy.getQuotes).toHaveBeenCalledTimes(1);

      const transactionDataMock = {} as Record<string, unknown>;
      updateTransactionDataMock.mock.calls.map((call) =>
        call[1](transactionDataMock),
      );

      expect(transactionDataMock).toMatchObject({
        quotes: [QUOTE_MOCK],
        isLoading: false,
      });
    });

    it('preserves fallback for ordinary no-quotes error before successful next strategy', async () => {
      const firstStrategy = {
        supports: vi.fn().mockReturnValue(true),
        getQuotes: vi.fn().mockRejectedValue(
          new QuoteError({
            message: 'No quotes returned',
            reason: 'no-quotes',
          }),
        ),
        execute: vi.fn(),
      };

      const secondStrategy = {
        supports: vi.fn().mockReturnValue(true),
        getQuotes: vi.fn().mockResolvedValue([QUOTE_MOCK]),
        getBatchTransactions: getBatchTransactionsMock,
        execute: vi.fn(),
      };

      getStrategiesMock.mockReturnValue([
        TransactionPayStrategy.Across,
        TransactionPayStrategy.Relay,
      ]);
      getStrategyByNameMock.mockImplementation((name) => {
        if (name === TransactionPayStrategy.Across) {
          return firstStrategy;
        }

        if (name === TransactionPayStrategy.Relay) {
          return secondStrategy;
        }

        throw new Error(`Unknown strategy: ${name}`);
      });

      await run();

      expect(firstStrategy.getQuotes).toHaveBeenCalledTimes(1);
      expect(secondStrategy.getQuotes).toHaveBeenCalledTimes(1);

      const transactionDataMock = {} as Record<string, unknown>;
      updateTransactionDataMock.mock.calls.map((call) =>
        call[1](transactionDataMock),
      );

      expect(transactionDataMock).toMatchObject({
        quotes: [QUOTE_MOCK],
      });
    });

    it('continues strategy fallback after ordinary and prefixed no-quotes errors', async () => {
      const firstStrategy = {
        supports: vi.fn().mockReturnValue(true),
        getQuotes: vi.fn().mockRejectedValue(
          new QuoteError({
            message: 'No quotes returned',
            reason: 'no-quotes',
          }),
        ),
        execute: vi.fn(),
      };

      const secondStrategy = {
        supports: vi.fn().mockReturnValue(true),
        getQuotes: vi.fn().mockRejectedValue(
          new QuoteError({
            message: 'Atomic promotion failed: test probe',
            reason: 'no-quotes',
          }),
        ),
        execute: vi.fn(),
      };

      const thirdStrategy = {
        supports: vi.fn().mockReturnValue(true),
        getQuotes: vi.fn().mockResolvedValue([QUOTE_MOCK]),
        getBatchTransactions: getBatchTransactionsMock,
        execute: vi.fn(),
      };

      getStrategiesMock.mockReturnValue([
        TransactionPayStrategy.Across,
        TransactionPayStrategy.Relay,
        TransactionPayStrategy.None,
      ]);
      getStrategyByNameMock.mockImplementation((name) => {
        if (name === TransactionPayStrategy.Across) {
          return firstStrategy;
        }

        if (name === TransactionPayStrategy.Relay) {
          return secondStrategy;
        }

        if (name === TransactionPayStrategy.None) {
          return thirdStrategy;
        }

        throw new Error(`Unknown strategy: ${name}`);
      });

      await run();

      expect(firstStrategy.getQuotes).toHaveBeenCalledTimes(1);
      expect(secondStrategy.getQuotes).toHaveBeenCalledTimes(1);
      expect(thirdStrategy.getQuotes).toHaveBeenCalledTimes(1);

      const transactionDataMock = {} as Record<string, unknown>;
      updateTransactionDataMock.mock.calls.map((call) =>
        call[1](transactionDataMock),
      );

      expect(transactionDataMock).toMatchObject({
        quotes: [QUOTE_MOCK],
      });
    });

    it('falls back to next strategy when batch transactions fail', async () => {
      const firstStrategy = {
        supports: vi.fn().mockReturnValue(true),
        getQuotes: vi.fn().mockResolvedValue([QUOTE_MOCK]),
        getBatchTransactions: vi
          .fn()
          .mockRejectedValue(new Error('Batch error')),
        execute: vi.fn(),
      };

      const secondStrategy = {
        supports: vi.fn().mockReturnValue(true),
        getQuotes: vi.fn().mockResolvedValue([QUOTE_MOCK]),
        getBatchTransactions: getBatchTransactionsMock,
        execute: vi.fn(),
      };

      getStrategiesMock.mockReturnValue([
        TransactionPayStrategy.Across,
        TransactionPayStrategy.Relay,
      ]);
      getStrategyByNameMock.mockImplementation((name) => {
        if (name === TransactionPayStrategy.Across) {
          return firstStrategy;
        }

        if (name === TransactionPayStrategy.Relay) {
          return secondStrategy;
        }

        throw new Error(`Unknown strategy: ${name}`);
      });

      await run();

      expect(firstStrategy.getQuotes).toHaveBeenCalled();
      expect(firstStrategy.getBatchTransactions).toHaveBeenCalled();
      expect(secondStrategy.getQuotes).toHaveBeenCalled();
    });

    it('skips strategies that do not support the request', async () => {
      const unsupportedStrategy = {
        supports: vi.fn().mockReturnValue(false),
        getQuotes: vi.fn(),
        execute: vi.fn(),
      };

      const supportedStrategy = {
        supports: vi.fn().mockReturnValue(true),
        getQuotes: vi.fn().mockResolvedValue([QUOTE_MOCK]),
        getBatchTransactions: getBatchTransactionsMock,
        execute: vi.fn(),
      };

      getStrategiesMock.mockReturnValue([
        TransactionPayStrategy.Across,
        TransactionPayStrategy.Relay,
      ]);
      getStrategyByNameMock.mockImplementation((name) => {
        if (name === TransactionPayStrategy.Across) {
          return unsupportedStrategy;
        }

        if (name === TransactionPayStrategy.Relay) {
          return supportedStrategy;
        }

        throw new Error(`Unknown strategy: ${name}`);
      });

      await run();

      expect(unsupportedStrategy.getQuotes).not.toHaveBeenCalled();
      expect(supportedStrategy.getQuotes).toHaveBeenCalled();
    });

    it('skips strategies that fail support checks', async () => {
      const unsupportedStrategy = {
        supports: vi.fn().mockResolvedValue(false),
        getQuotes: vi.fn(),
        execute: vi.fn(),
      };

      const supportedStrategy = {
        supports: vi.fn().mockReturnValue(true),
        getQuotes: vi.fn().mockResolvedValue([QUOTE_MOCK]),
        getBatchTransactions: getBatchTransactionsMock,
        execute: vi.fn(),
      };

      getStrategiesMock.mockReturnValue([
        TransactionPayStrategy.Across,
        TransactionPayStrategy.Relay,
      ]);
      getStrategyByNameMock.mockImplementation((name) => {
        if (name === TransactionPayStrategy.Across) {
          return unsupportedStrategy;
        }

        if (name === TransactionPayStrategy.Relay) {
          return supportedStrategy;
        }

        throw new Error(`Unknown strategy: ${name}`);
      });

      await run();

      expect(unsupportedStrategy.supports).toHaveBeenCalled();
      expect(unsupportedStrategy.getQuotes).not.toHaveBeenCalled();
      expect(supportedStrategy.getQuotes).toHaveBeenCalled();
    });

    it('falls back to next strategy when post-quote support checks fail', async () => {
      const unsupportedStrategy = {
        supports: vi.fn().mockReturnValue(true),
        checkQuoteSupport: vi.fn().mockResolvedValue(false),
        getQuotes: vi.fn().mockResolvedValue([QUOTE_MOCK]),
        getBatchTransactions: vi.fn(),
        execute: vi.fn(),
      };

      const supportedStrategy = {
        supports: vi.fn().mockReturnValue(true),
        getQuotes: vi.fn().mockResolvedValue([QUOTE_MOCK]),
        getBatchTransactions: getBatchTransactionsMock,
        execute: vi.fn(),
      };

      getStrategiesMock.mockReturnValue([
        TransactionPayStrategy.Across,
        TransactionPayStrategy.Relay,
      ]);
      getStrategyByNameMock.mockImplementation((name) => {
        if (name === TransactionPayStrategy.Across) {
          return unsupportedStrategy;
        }

        if (name === TransactionPayStrategy.Relay) {
          return supportedStrategy;
        }

        throw new Error(`Unknown strategy: ${name}`);
      });

      await run();

      expect(unsupportedStrategy.getQuotes).toHaveBeenCalled();
      expect(unsupportedStrategy.checkQuoteSupport).toHaveBeenCalledWith({
        messenger,
        quotes: [QUOTE_MOCK],
        signal: expect.any(AbortSignal),
        transaction: TRANSACTION_META_MOCK,
      });
      expect(unsupportedStrategy.getBatchTransactions).not.toHaveBeenCalled();
      expect(supportedStrategy.getQuotes).toHaveBeenCalled();
    });

    it('continues to next strategy if supports throws', async () => {
      const brokenStrategy = {
        supports: vi.fn().mockImplementation(() => {
          throw new Error('Supports error');
        }),
        getQuotes: vi.fn(),
        execute: vi.fn(),
      };

      const fallbackStrategy = {
        supports: vi.fn().mockReturnValue(true),
        getQuotes: vi.fn().mockResolvedValue([QUOTE_MOCK]),
        getBatchTransactions: getBatchTransactionsMock,
        execute: vi.fn(),
      };

      getStrategiesMock.mockReturnValue([
        TransactionPayStrategy.Across,
        TransactionPayStrategy.Relay,
      ]);
      getStrategyByNameMock.mockImplementation((name) => {
        if (name === TransactionPayStrategy.Across) {
          return brokenStrategy;
        }

        if (name === TransactionPayStrategy.Relay) {
          return fallbackStrategy;
        }

        throw new Error(`Unknown strategy: ${name}`);
      });

      await run();

      expect(brokenStrategy.getQuotes).not.toHaveBeenCalled();
      expect(fallbackStrategy.getQuotes).toHaveBeenCalled();
    });

    it('tries next strategy when quotes are empty', async () => {
      const emptyStrategy = {
        supports: vi.fn().mockReturnValue(true),
        getQuotes: vi.fn().mockResolvedValue([]),
        execute: vi.fn(),
      };

      const fallbackStrategy = {
        supports: vi.fn().mockReturnValue(true),
        getQuotes: vi.fn().mockResolvedValue([QUOTE_MOCK]),
        getBatchTransactions: getBatchTransactionsMock,
        execute: vi.fn(),
      };

      getStrategiesMock.mockReturnValue([
        TransactionPayStrategy.Across,
        TransactionPayStrategy.Relay,
      ]);
      getStrategyByNameMock.mockImplementation((name) => {
        if (name === TransactionPayStrategy.Across) {
          return emptyStrategy;
        }

        if (name === TransactionPayStrategy.Relay) {
          return fallbackStrategy;
        }

        throw new Error(`Unknown strategy: ${name}`);
      });

      await run();

      expect(emptyStrategy.getQuotes).toHaveBeenCalled();
      expect(fallbackStrategy.getQuotes).toHaveBeenCalled();
    });

    it('skips unknown strategies and tries the next valid strategy', async () => {
      const fallbackStrategy = {
        supports: vi.fn().mockReturnValue(true),
        getQuotes: vi.fn().mockResolvedValue([QUOTE_MOCK]),
        getBatchTransactions: getBatchTransactionsMock,
        execute: vi.fn(),
      };

      getStrategiesMock.mockReturnValue([
        'unknown-strategy' as TransactionPayStrategy,
        TransactionPayStrategy.Relay,
      ]);
      getStrategyByNameMock.mockImplementation((name) => {
        if (name === TransactionPayStrategy.Relay) {
          return fallbackStrategy;
        }

        throw new Error(`Unknown strategy: ${name}`);
      });

      await run();

      expect(getStrategyByNameMock).toHaveBeenCalledWith('unknown-strategy');
      expect(fallbackStrategy.getQuotes).toHaveBeenCalled();
    });

    it('defaults to no batch transactions when strategy does not provide them', async () => {
      const strategy = {
        supports: vi.fn().mockReturnValue(true),
        getQuotes: vi.fn().mockResolvedValue([QUOTE_MOCK]),
        execute: vi.fn(),
      };

      getStrategiesMock.mockReturnValue([TransactionPayStrategy.Across]);
      getStrategyByNameMock.mockReturnValue(strategy);

      await run();

      expect(strategy.getQuotes).toHaveBeenCalled();
    });

    it('clears state if no payment token and no fiat payment', async () => {
      await run({
        transactionData: {
          ...TRANSACTION_DATA_MOCK,
          paymentToken: undefined,
        },
      });

      const transactionDataMock = {
        quotes: [QUOTE_MOCK],
        quotesLastUpdated: undefined,
      };

      updateTransactionDataMock.mock.calls.map((call) =>
        call[1](transactionDataMock),
      );

      expect(transactionDataMock).toMatchObject({
        quotes: [],
        quotesLastUpdated: expect.any(Number),
      });
    });

    it('still invokes strategies when no payment token but fiat payment method is set', async () => {
      await run({
        transactionData: {
          ...TRANSACTION_DATA_MOCK,
          paymentToken: undefined,
          fiatPayment: { selectedPaymentMethodId: 'card-123' },
        },
      });

      expect(getQuotesMock).toHaveBeenCalled();
    });

    it('does not invoke strategies when no payment token and no fiat payment method', async () => {
      await run({
        transactionData: {
          ...TRANSACTION_DATA_MOCK,
          paymentToken: undefined,
          fiatPayment: {},
        },
      });

      const transactionDataMock = {
        quotes: [QUOTE_MOCK],
        quotesLastUpdated: undefined,
      };

      updateTransactionDataMock.mock.calls.map((call) =>
        call[1](transactionDataMock),
      );

      expect(transactionDataMock).toMatchObject({
        quotes: [],
        quotesLastUpdated: expect.any(Number),
      });
    });

    it('gets quotes from strategy', async () => {
      await run();

      expect(getQuotesMock).toHaveBeenCalledWith({
        accountSupports7702: true,
        from: TRANSACTION_META_MOCK.txParams.from,
        messenger,
        requests: [
          {
            isMaxAmount: false,
            from: TRANSACTION_META_MOCK.txParams.from,
            sourceAccountId: `eip155:291:${TRANSACTION_META_MOCK.txParams.from}`,
            sourceAssetId: PAYMENT_TOKEN_MOCK.assetId,
            sourceBalanceRaw: '5000000',
            sourceTokenAmount:
              TRANSACTION_DATA_MOCK.sourceAmounts?.[0].sourceAmountRaw,
            targetAmountMinimum: TRANSACTION_DATA_MOCK.tokens?.[0].amountRaw,
            targetChainId: TRANSACTION_DATA_MOCK.tokens?.[0].chainId,
            targetTokenAddress: TRANSACTION_DATA_MOCK.tokens?.[0].address,
          },
        ],
        signal: expect.any(AbortSignal),
        transaction: TRANSACTION_META_MOCK,
      });
    });

    it('resolves strategies via getStrategiesByName', async () => {
      await run();

      expect(getStrategiesByNameMock).toHaveBeenCalledWith(
        [TransactionPayStrategy.Across],
        expect.any(Function),
      );
    });

    it('gets quotes with no minimum if allowUnderMinimum is true', async () => {
      await run({
        transactionData: {
          ...TRANSACTION_DATA_MOCK,
          tokens: [
            {
              ...TRANSACTION_DATA_MOCK.tokens?.[0],
              allowUnderMinimum: true,
            },
          ],
        },
      });

      expect(getQuotesMock).toHaveBeenCalledWith({
        accountSupports7702: true,
        from: TRANSACTION_META_MOCK.txParams.from,
        messenger,
        requests: [
          expect.objectContaining({
            targetAmountMinimum: '0',
          }),
        ],
        signal: expect.any(AbortSignal),
        transaction: TRANSACTION_META_MOCK,
      });
    });

    it('updates totals in state', async () => {
      await run();

      const transactionDataMock = {};

      updateTransactionDataMock.mock.calls.map((call) =>
        call[1](transactionDataMock),
      );

      expect(transactionDataMock).toStrictEqual(
        expect.objectContaining({ totals: TOTALS_MOCK }),
      );
    });

    it('updates batch transactions', async () => {
      await run();

      const transactionMetaMock = {} as TransactionMeta;
      updateTransactionMock.mock.calls[0][1](transactionMetaMock);

      expect(transactionMetaMock).toMatchObject(
        expect.objectContaining({
          batchTransactions: [BATCH_TRANSACTION_MOCK],
          batchTransactionsOptions: {},
        }),
      );
    });

    it('sets batchTransactionsOptions to empty object when there are no batch transactions', async () => {
      getBatchTransactionsMock.mockResolvedValue([]);
      await run();

      const transactionMetaMock = {} as TransactionMeta;
      updateTransactionMock.mock.calls[0][1](transactionMetaMock);

      expect(transactionMetaMock).toMatchObject(
        expect.objectContaining({
          batchTransactions: [],
          batchTransactionsOptions: {},
        }),
      );
    });

    it('marks the transaction as externally signed when quotes are available so the publish hook owns submission', async () => {
      await run();

      const transactionMetaMock = {} as TransactionMeta;
      updateTransactionMock.mock.calls[0][1](transactionMetaMock);

      expect(transactionMetaMock).toMatchObject(
        expect.objectContaining({ isExternalSign: true }),
      );
    });

    it('clears the externally signed flag when no quotes are returned so the transaction falls back to local signing', async () => {
      getQuotesMock.mockResolvedValue([]);

      await run();

      const transactionMetaMock = {} as TransactionMeta;
      updateTransactionMock.mock.calls[0][1](transactionMetaMock);

      expect(transactionMetaMock).toMatchObject(
        expect.objectContaining({ isExternalSign: false }),
      );
    });

    it('preserves the externally signed flag when no quotes are returned but gas is sponsored', async () => {
      getQuotesMock.mockResolvedValue([]);

      await run();

      const transactionMetaMock = {
        isExternalSign: true,
        isGasFeeSponsored: true,
      } as TransactionMeta;

      updateTransactionMock.mock.calls[0][1](transactionMetaMock);

      expect(transactionMetaMock).toMatchObject(
        expect.objectContaining({ isExternalSign: true }),
      );
    });

    it('updates metrics in metadata', async () => {
      await run();

      const transactionMetaMock = {} as TransactionMeta;
      updateTransactionMock.mock.calls[0][1](transactionMetaMock);

      expect(transactionMetaMock.metamaskPay).toStrictEqual({
        accountOverride: undefined,
        bridgeFeeFiat: TOTALS_MOCK.fees.provider.usd,
        chainId: PAYMENT_TOKEN_CHAIN_ID_MOCK,
        isPostQuote: undefined,
        networkFeeFiat: TOTALS_MOCK.fees.sourceNetwork.estimate.usd,
        strategy: TransactionPayStrategy.Across,
        targetFiat: TOTALS_MOCK.targetAmount.usd,
        tokenAddress: PAYMENT_TOKEN_ADDRESS_MOCK,
        totalFiat: TOTALS_MOCK.total.usd,
      });
    });

    it('replaces the previous metadata when the payment token changes', async () => {
      await run();

      const previousMetamaskPay: TransactionMeta['metamaskPay'] = {
        chainId: '0x1',
        tokenAddress: '0x0000000000000000000000000000000000000001',
      };
      const transactionMetaMock = {
        metamaskPay: previousMetamaskPay,
      } as TransactionMeta;

      updateTransactionMock.mock.calls[0][1](transactionMetaMock);

      expect(transactionMetaMock.metamaskPay).toStrictEqual({
        accountOverride: undefined,
        bridgeFeeFiat: TOTALS_MOCK.fees.provider.usd,
        chainId: PAYMENT_TOKEN_CHAIN_ID_MOCK,
        isPostQuote: undefined,
        networkFeeFiat: TOTALS_MOCK.fees.sourceNetwork.estimate.usd,
        strategy: TransactionPayStrategy.Across,
        targetFiat: TOTALS_MOCK.targetAmount.usd,
        tokenAddress: PAYMENT_TOKEN_ADDRESS_MOCK,
        totalFiat: TOTALS_MOCK.total.usd,
      });
    });

    it('persists accountOverride in metadata when set', async () => {
      const accountOverride = 'override-account-id';

      await run({
        transactionData: {
          ...TRANSACTION_DATA_MOCK,
          accountOverride,
        },
      });

      const transactionMetaMock = {} as TransactionMeta;
      updateTransactionMock.mock.calls[0][1](transactionMetaMock);

      expect(transactionMetaMock.metamaskPay).toMatchObject({
        accountOverride,
      });
    });

    it('clears previous accountOverride in metadata when unset', async () => {
      await run();

      const transactionMetaMock = {
        metamaskPay: { accountOverride: 'override-account-id' },
      } as TransactionMeta;
      updateTransactionMock.mock.calls[0][1](transactionMetaMock);

      expect(transactionMetaMock.metamaskPay?.accountOverride).toBeUndefined();
    });

    it('preserves existing metamaskPay properties such as sourceHash during sync', async () => {
      const sourceHash =
        '0x2222222222222222222222222222222222222222222222222222222222222222' as Hex;

      await run();

      const transactionMetaMock = {
        metamaskPay: { sourceHash },
      } as TransactionMeta;
      updateTransactionMock.mock.calls[0][1](transactionMetaMock);

      expect(transactionMetaMock.metamaskPay?.sourceHash).toBe(sourceHash);
    });

    it('does not persist strategy in metadata when there are no executable quotes', async () => {
      getQuotesMock.mockResolvedValue([
        { ...QUOTE_MOCK, strategy: TransactionPayStrategy.None },
      ]);

      await run();

      const transactionMetaMock = {} as TransactionMeta;
      updateTransactionMock.mock.calls[0][1](transactionMetaMock);

      expect(transactionMetaMock.metamaskPay?.strategy).toBeUndefined();
    });

    it('updates metrics in metadata for fiat payment with no payment token', async () => {
      await run({
        transactionData: {
          ...TRANSACTION_DATA_MOCK,
          paymentToken: undefined,
          fiatPayment: { selectedPaymentMethodId: 'card-123' },
        },
      });

      const transactionMetaMock = {} as TransactionMeta;
      updateTransactionMock.mock.calls[0][1](transactionMetaMock);

      expect(transactionMetaMock).toMatchObject({
        metamaskPay: {
          bridgeFeeFiat: TOTALS_MOCK.fees.provider.usd,
          chainId: undefined,
          networkFeeFiat: TOTALS_MOCK.fees.sourceNetwork.estimate.usd,
          strategy: TransactionPayStrategy.Across,
          targetFiat: TOTALS_MOCK.targetAmount.usd,
          tokenAddress: undefined,
          totalFiat: TOTALS_MOCK.total.usd,
        },
      });
    });

    it('uses provider fee directly as bridgeFeeFiat even when providerFiat breakdown exists', async () => {
      calculateTotalsMock.mockReturnValue({
        ...TOTALS_MOCK,
        fees: {
          ...TOTALS_MOCK.fees,
          providerFiat: {
            fiat: '0.11',
            usd: '0.22',
          },
        },
      });

      await run();

      const transactionMetaMock = {} as TransactionMeta;
      updateTransactionMock.mock.calls[0][1](transactionMetaMock);

      expect(transactionMetaMock).toMatchObject({
        metamaskPay: {
          bridgeFeeFiat: TOTALS_MOCK.fees.provider.usd,
          chainId: PAYMENT_TOKEN_CHAIN_ID_MOCK,
          networkFeeFiat: TOTALS_MOCK.fees.sourceNetwork.estimate.usd,
          targetFiat: TOTALS_MOCK.targetAmount.usd,
          tokenAddress: PAYMENT_TOKEN_ADDRESS_MOCK,
          totalFiat: TOTALS_MOCK.total.usd,
        },
      });
    });

    it('does nothing if transaction is not unapproved', async () => {
      getTransactionMock.mockReturnValue({
        ...TRANSACTION_META_MOCK,
        status: TransactionStatus.confirmed,
      });

      const result = await run();

      expect(updateTransactionDataMock).not.toHaveBeenCalled();
      expect(result).toBe(false);
    });

    it('does not persist quotes or sync transaction if transaction becomes non-unapproved while fetching quotes', async () => {
      getQuotesMock.mockImplementation(async () => {
        getTransactionMock.mockReturnValue({
          ...TRANSACTION_META_MOCK,
          status: TransactionStatus.approved,
        });
        return [QUOTE_MOCK];
      });

      const result = await run();

      expect(result).toBe(false);
      expect(calculateTotalsMock).not.toHaveBeenCalled();
      expect(updateTransactionMock).not.toHaveBeenCalled();

      const transactionDataMock: Record<string, unknown> = {};
      updateTransactionDataMock.mock.calls.forEach((call: unknown[]) =>
        (call[1] as (data: Record<string, unknown>) => void)(
          transactionDataMock,
        ),
      );

      expect(transactionDataMock.quotes).toBeUndefined();
      expect(transactionDataMock.isLoading).toBe(true);
    });

    it('does not fetch quotes or update state if transaction becomes non-unapproved during balance refresh', async () => {
      getLiveTokenBalanceMock.mockImplementation(async () => {
        getTransactionMock.mockReturnValue({
          ...TRANSACTION_META_MOCK,
          status: TransactionStatus.submitted,
        });
        return '9000000';
      });

      const result = await run();

      expect(result).toBe(false);
      expect(getQuotesMock).not.toHaveBeenCalled();
      expect(updateTransactionMock).not.toHaveBeenCalled();

      // Only the initial isLoading=true update runs; neither balance refresh
      // nor finally mutates transaction data after status changed.
      expect(updateTransactionDataMock).toHaveBeenCalledTimes(1);
    });

    it('refreshes payment token balance with live on-chain balance after quotes update', async () => {
      getLiveTokenBalanceMock.mockResolvedValue('9000000');

      await run();

      expect(getLiveTokenBalanceMock).toHaveBeenCalledWith(
        messenger,
        TRANSACTION_META_MOCK.txParams.from,
        PAYMENT_TOKEN_CHAIN_ID_MOCK,
        PAYMENT_TOKEN_ADDRESS_MOCK,
      );

      const transactionDataMock: Record<string, unknown> = {};

      updateTransactionDataMock.mock.calls.forEach((call: unknown[]) =>
        (call[1] as (data: Record<string, unknown>) => void)(
          transactionDataMock,
        ),
      );

      expect(
        (transactionDataMock.paymentToken as TransactionPaymentToken)
          .balanceRaw,
      ).toBe('9000000');
    });

    it('requests quotes with the source amounts re-derived by the balance refresh', async () => {
      getControllerStateMock.mockReturnValue({
        transactionData: {
          [TRANSACTION_ID_MOCK]: {
            ...TRANSACTION_DATA_MOCK,
            sourceAmounts: [
              { sourceAmountRaw: '5855729' } as TransactionPaySourceAmount,
            ],
          },
        },
      });

      await run();

      expect(getQuotesMock).toHaveBeenCalledWith(
        expect.objectContaining({
          requests: [expect.objectContaining({ sourceTokenAmount: '5855729' })],
        }),
      );
    });

    it('computes correct balanceHuman, balanceUsd, and balanceFiat from live balance', async () => {
      getLiveTokenBalanceMock.mockResolvedValue('3500000');
      getTokenFiatRateMock.mockReturnValue({
        usdRate: '2.0',
        fiatRate: '1.7',
      });

      await run();

      const transactionDataMock: Record<string, unknown> = {};

      updateTransactionDataMock.mock.calls.forEach((call: unknown[]) =>
        (call[1] as (data: Record<string, unknown>) => void)(
          transactionDataMock,
        ),
      );

      const updatedToken =
        transactionDataMock.paymentToken as TransactionPaymentToken;

      // decimals = 6, so 3500000 / 10^6 = 3.5
      expect(updatedToken.balanceRaw).toBe('3500000');
      expect(updatedToken.balanceHuman).toBe('3.5');
      expect(updatedToken.balanceUsd).toBe('7');
      expect(updatedToken.balanceFiat).toBe('5.95');
    });

    it('continues with stale balance if live balance fetch fails', async () => {
      getLiveTokenBalanceMock.mockRejectedValue(new Error('RPC timeout'));

      await run();

      const transactionDataMock: Record<string, unknown> = {};

      updateTransactionDataMock.mock.calls.forEach((call: unknown[]) =>
        (call[1] as (data: Record<string, unknown>) => void)(
          transactionDataMock,
        ),
      );

      // Quotes should still be updated
      expect(transactionDataMock).toMatchObject({
        quotes: [QUOTE_MOCK],
      });

      // paymentToken should NOT be overwritten when balance fetch fails
      expect(transactionDataMock.paymentToken).toBeUndefined();
    });

    it('does not refresh balance if no payment token', async () => {
      await run({
        transactionData: {
          ...TRANSACTION_DATA_MOCK,
          paymentToken: undefined,
        },
      });

      expect(getLiveTokenBalanceMock).not.toHaveBeenCalled();
    });

    it('does not refresh balance if fiat rate unavailable', async () => {
      getTokenFiatRateMock.mockReturnValue(undefined);

      await run();

      const transactionDataMock: Record<string, unknown> = {};

      updateTransactionDataMock.mock.calls.forEach((call: unknown[]) =>
        (call[1] as (data: Record<string, unknown>) => void)(
          transactionDataMock,
        ),
      );

      // Quotes should still be updated
      expect(transactionDataMock).toMatchObject({
        quotes: [QUOTE_MOCK],
      });

      // paymentToken should NOT be overwritten when fiat rate is unavailable
      expect(transactionDataMock.paymentToken).toBeUndefined();
    });

    describe('concurrent calls for the same transaction', () => {
      type Resolver<Value> = {
        resolve: (value: Value) => void;
        reject: (error: Error) => void;
      };

      function deferred<Value>(): Promise<Value> & Resolver<Value> {
        let resolveFn!: (value: Value) => void;
        let rejectFn!: (error: Error) => void;
        const promise = new Promise<Value>((resolve, reject) => {
          resolveFn = resolve;
          rejectFn = reject;
        }) as Promise<Value> & Resolver<Value>;
        promise.resolve = resolveFn;
        promise.reject = rejectFn;
        return promise;
      }

      it('aborts the previous call so its results are not written to state', async () => {
        const firstBalance = deferred<string>();
        const secondBalance = deferred<string>();

        getLiveTokenBalanceMock.mockImplementationOnce(() => firstBalance);
        getLiveTokenBalanceMock.mockImplementationOnce(() => secondBalance);

        const firstPromise = run();
        const secondPromise = run();

        secondBalance.resolve('5000000');
        const secondResult = await secondPromise;

        firstBalance.resolve('5000000');
        const firstResult = await firstPromise;

        expect(secondResult).toBe(true);
        expect(firstResult).toBe(false);

        const quoteWrites = updateTransactionDataMock.mock.calls
          .map(([, fn]) => {
            const data: Record<string, unknown> = {};
            (fn as (d: Record<string, unknown>) => void)(data);
            return data;
          })
          .filter((data) => Array.isArray(data.quotes));

        expect(quoteWrites).toHaveLength(1);
        expect(quoteWrites[0].quotes).toStrictEqual([QUOTE_MOCK]);
      });

      it('does not flip isLoading off after the winning call has finished', async () => {
        const firstBalance = deferred<string>();
        const secondBalance = deferred<string>();

        getLiveTokenBalanceMock.mockImplementationOnce(() => firstBalance);
        getLiveTokenBalanceMock.mockImplementationOnce(() => secondBalance);

        const firstPromise = run();
        const secondPromise = run();

        secondBalance.resolve('5000000');
        await secondPromise;

        const isLoadingFalseCountAfterWinner =
          updateTransactionDataMock.mock.calls.filter(([, fn]) => {
            const data: Record<string, unknown> = { isLoading: true };
            (fn as (d: Record<string, unknown>) => void)(data);
            return data.isLoading === false;
          }).length;

        firstBalance.resolve('5000000');
        await firstPromise;

        const isLoadingFalseCountAfterLoser =
          updateTransactionDataMock.mock.calls.filter(([, fn]) => {
            const data: Record<string, unknown> = { isLoading: true };
            (fn as (d: Record<string, unknown>) => void)(data);
            return data.isLoading === false;
          }).length;

        expect(isLoadingFalseCountAfterLoser).toBe(
          isLoadingFalseCountAfterWinner,
        );
      });

      it('does not write payment token balance from an aborted refresh', async () => {
        const firstBalance = deferred<string>();
        const secondBalance = deferred<string>();

        getLiveTokenBalanceMock.mockImplementationOnce(() => firstBalance);
        getLiveTokenBalanceMock.mockImplementationOnce(() => secondBalance);

        const firstPromise = run();
        const secondPromise = run();

        secondBalance.resolve('9999999');
        await secondPromise;

        firstBalance.resolve('1111111');
        await firstPromise;

        const paymentTokenWrites = updateTransactionDataMock.mock.calls
          .map(([, fn]) => {
            const data: Record<string, { balanceRaw?: string } | undefined> = {
              paymentToken: undefined,
            };
            (fn as (d: typeof data) => void)(data);
            return data.paymentToken?.balanceRaw;
          })
          .filter(
            (balanceRaw): balanceRaw is string => balanceRaw !== undefined,
          );

        expect(paymentTokenWrites).not.toContain('1111111');
      });

      it('drops the late strategy response from an aborted call after getQuotes returns', async () => {
        const firstQuotes = deferred<TransactionPayQuote<Json>[]>();

        getQuotesMock.mockImplementationOnce(() => firstQuotes);

        const firstPromise = run();
        await Promise.resolve();
        await Promise.resolve();

        const secondPromise = run();

        firstQuotes.resolve([QUOTE_MOCK]);

        const [firstResult] = await Promise.all([firstPromise, secondPromise]);

        expect(firstResult).toBe(false);

        const quoteWrites = updateTransactionDataMock.mock.calls
          .map(([, fn]) => {
            const data: Record<string, unknown> = {};
            (fn as (d: Record<string, unknown>) => void)(data);
            return data;
          })
          .filter((data) => Array.isArray(data.quotes));

        expect(quoteWrites).toHaveLength(1);
      });

      it('re-throws non-abort errors from the quote pipeline', async () => {
        const pipelineError = new Error('calculateTotals failed');

        getQuotesMock.mockResolvedValueOnce([QUOTE_MOCK]);
        calculateTotalsMock.mockImplementationOnce(() => {
          throw pipelineError;
        });

        await expect(run()).rejects.toThrow(pipelineError);
      });

      it('catches abort errors thrown by strategy and returns false', async () => {
        const strategyError = new Error('The operation was aborted');
        const gate = deferred<TransactionPayQuote<Json>[]>();

        getQuotesMock.mockImplementationOnce(() => gate);

        const firstPromise = run();
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();

        run().catch(() => undefined);

        gate.reject(strategyError);

        const firstResult = await firstPromise;

        expect(firstResult).toBe(false);
      });

      it('forwards an aborting signal to the strategy getQuotes call', async () => {
        let capturedSignal: AbortSignal | undefined;
        getQuotesMock.mockImplementationOnce(
          (req: { signal?: AbortSignal }) => {
            capturedSignal = req.signal;
            return [QUOTE_MOCK];
          },
        );

        await run();

        expect(capturedSignal).toBeInstanceOf(AbortSignal);
        expect(capturedSignal?.aborted).toBe(false);
      });

      it('aborts the strategy signal when superseded by a newer call', async () => {
        const firstQuotes = deferred<TransactionPayQuote<Json>[]>();
        let firstSignal: AbortSignal | undefined;

        getQuotesMock.mockImplementationOnce(
          (req: { signal?: AbortSignal }) => {
            firstSignal = req.signal;
            return firstQuotes;
          },
        );

        const firstPromise = run();
        await Promise.resolve();
        await Promise.resolve();
        const secondPromise = run();

        firstQuotes.resolve([QUOTE_MOCK]);
        await Promise.all([firstPromise, secondPromise]);

        expect(firstSignal?.aborted).toBe(true);
      });

      it('keeps requests for different transactions independent', async () => {
        const OTHER_TRANSACTION_ID = '789-012';

        getTransactionMock.mockImplementation((transactionId: string) => ({
          ...TRANSACTION_META_MOCK,
          id: transactionId,
        }));

        const [resultA, resultB] = await Promise.all([
          run({ transactionId: TRANSACTION_ID_MOCK }),
          run({ transactionId: OTHER_TRANSACTION_ID }),
        ]);

        expect(resultA).toBe(true);
        expect(resultB).toBe(true);
      });

      it('clears stale quotes and preserves the prefixed error when all strategies fail on refresh', async () => {
        // Seed a prior executable quote in state so this call is a refresh, not
        // an initial fetch — proving the block cannot leave the previous quote
        // selected once all strategies fail.
        const priorQuote = {
          ...QUOTE_MOCK,
          strategy: TransactionPayStrategy.Relay,
        } as TransactionPayQuote<Json>;

        const promotionStrategy = {
          supports: vi.fn().mockReturnValue(true),
          getQuotes: vi.fn().mockRejectedValue(
            new QuoteError({
              message: 'Atomic promotion failed: test probe',
              reason: 'no-quotes',
            }),
          ),
          getBatchTransactions: vi.fn(),
          execute: vi.fn(),
        };

        const fallbackStrategy = {
          supports: vi.fn().mockReturnValue(true),
          getQuotes: vi.fn().mockRejectedValue(new Error('Fallback failed')),
          getBatchTransactions: getBatchTransactionsMock,
          execute: vi.fn(),
        };

        getStrategiesMock.mockReturnValue([
          TransactionPayStrategy.Relay,
          TransactionPayStrategy.Across,
        ]);
        getStrategyByNameMock.mockImplementation((name) => {
          if (name === TransactionPayStrategy.Relay) {
            return promotionStrategy;
          }

          if (name === TransactionPayStrategy.Across) {
            return fallbackStrategy;
          }

          throw new Error(`Unknown strategy: ${name}`);
        });

        const result = await run({
          transactionData: {
            ...cloneDeep(TRANSACTION_DATA_MOCK),
            quotes: [priorQuote],
            quotesLastUpdated: Date.now() - 60_000,
          },
        });

        expect(result).toBe(true);

        expect(promotionStrategy.getQuotes).toHaveBeenCalledTimes(1);
        expect(fallbackStrategy.getQuotes).toHaveBeenCalledTimes(1);
        expect(promotionStrategy.getBatchTransactions).not.toHaveBeenCalled();
        expect(fallbackStrategy.getBatchTransactions).not.toHaveBeenCalled();

        // Fold every state update onto a single object to observe the final
        // published state — same technique the T1 tests use for state assertions.
        const transactionDataMock = {} as Record<string, unknown>;
        updateTransactionDataMock.mock.calls.map((call) =>
          call[1](transactionDataMock),
        );

        expect(transactionDataMock).toMatchObject({
          quotes: [],
          quoteError: {
            message: 'Atomic promotion failed: test probe',
            reason: 'no-quotes',
          },
          isLoading: false,
        });

        // The transaction metadata sync must reflect an empty batch: a stale
        // batch from the prior executable quote cannot survive the block.
        expect(updateTransactionMock).toHaveBeenCalledTimes(1);
        const transactionMetaMock = {} as TransactionMeta;
        updateTransactionMock.mock.calls[0][1](transactionMetaMock);
        expect(transactionMetaMock).toMatchObject({
          batchTransactions: [],
          batchTransactionsOptions: {},
        });
      });

      it('does not let a superseded stale refresh overwrite the newer refresh state or write late transaction/config from its aborted signal', async () => {
        // Refresh A starts first and its strategy fetch is held open via a
        // deferred promise. Refresh B then starts, races to completion with a
        // fresh non-subsidized non-atomic quote, and must own final state.
        // When A's deferred fetch finally resolves, its signal is already
        // aborted so nothing from A can be published.
        const deferredA = deferred<TransactionPayQuote<Json>[]>();
        let firstSignal: AbortSignal | undefined;
        let secondSignal: AbortSignal | undefined;

        const finalBQuote = {
          ...QUOTE_MOCK,
          strategy: TransactionPayStrategy.Across,
        } as TransactionPayQuote<Json>;

        // A: capture signal and hold the fetch open.
        getQuotesMock.mockImplementationOnce(
          (req: { signal?: AbortSignal }) => {
            firstSignal = req.signal;
            return deferredA;
          },
        );

        // B: capture signal and resolve immediately with a fresh quote.
        getQuotesMock.mockImplementationOnce(
          (req: { signal?: AbortSignal }) => {
            secondSignal = req.signal;
            return Promise.resolve([finalBQuote]);
          },
        );

        const firstPromise = run();
        // Let A's controller register itself so B's start aborts it.
        await Promise.resolve();
        await Promise.resolve();

        const secondPromise = run();

        // B finishes first and owns the state.
        const secondResult = await secondPromise;
        expect(secondResult).toBe(true);

        // Now release A. Its signal is already aborted, so the pipeline must
        // return false and publish nothing from A.
        deferredA.resolve([QUOTE_MOCK]);
        const firstResult = await firstPromise;

        expect(firstResult).toBe(false);
        expect(firstSignal?.aborted).toBe(true);
        expect(secondSignal?.aborted).toBe(false);

        // Only B's quotes should ever land in state — never A's stale QUOTE_MOCK.
        const quoteWrites = updateTransactionDataMock.mock.calls
          .map(([, fn]) => {
            const data: Record<string, unknown> = {};
            (fn as (d: Record<string, unknown>) => void)(data);
            return data;
          })
          .filter((data) => Array.isArray(data.quotes));

        expect(quoteWrites).toHaveLength(1);
        expect(quoteWrites[0].quotes).toStrictEqual([finalBQuote]);

        // A must not write to the transaction meta (batchTransactions /
        // metamaskPay config): only B's sync call is allowed.
        expect(updateTransactionMock).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe('non-EVM payment token', () => {
    const TARGET_TOKEN_MOCK = {
      address: '0x456' as Hex,
      amountRaw: '1000000',
      chainId: '0x2105' as Hex,
    } as TransactionPayRequiredToken;

    const NON_EVM_TRANSACTION_DATA: TransactionData = {
      isLoading: false,
      paymentToken: NON_EVM_PAYMENT_TOKEN_MOCK,
      sourceAmounts: [
        {
          sourceAmountHuman: '0.5',
          sourceAmountRaw: '500000000',
          targetTokenAddress: TARGET_TOKEN_MOCK.address,
        },
      ],
      tokens: [TARGET_TOKEN_MOCK],
    };

    const getAssetBalanceMock = vi.mocked(getAssetBalance);
    const getAssetFiatRateMock = vi.mocked(getAssetFiatRate);
    const getAssetAccountMock = vi.mocked(getAssetAccount);

    beforeEach(() => {
      getAssetAccountMock.mockReturnValue({
        id: SOLANA_WALLET_ACCOUNT_ID_MOCK,
        address: SOLANA_ADDRESS_MOCK,
      } as AssetAccount);
      getAssetBalanceMock.mockReturnValue('3000000000');
      getAssetFiatRateMock.mockReturnValue({ fiatRate: '85', usdRate: '100' });
    });

    it('builds quote requests with the CAIP source asset and account', async () => {
      await run({ transactionData: NON_EVM_TRANSACTION_DATA });

      expect(getQuotesMock).toHaveBeenCalledWith({
        accountSupports7702: true,
        from: TRANSACTION_META_MOCK.txParams.from,
        messenger,
        requests: [
          {
            from: TRANSACTION_META_MOCK.txParams.from,
            isMaxAmount: false,
            sourceAccountId: SOLANA_CAIP_ACCOUNT_ID_MOCK,
            sourceAssetId: SOLANA_ASSET_ID_MOCK,
            sourceBalanceRaw: '3000000000',
            sourceTokenAmount: '500000000',
            targetAmountMinimum: TARGET_TOKEN_MOCK.amountRaw,
            targetChainId: TARGET_TOKEN_MOCK.chainId,
            targetTokenAddress: TARGET_TOKEN_MOCK.address,
          },
        ],
        signal: expect.any(AbortSignal),
        transaction: TRANSACTION_META_MOCK,
      });
    });

    it('resolves the source account from the transaction account', async () => {
      await run({
        transactionData: {
          ...NON_EVM_TRANSACTION_DATA,
          accountOverride: SOLANA_ACCOUNT_ID_MOCK,
        },
      });

      expect(getAssetAccountMock).toHaveBeenCalledWith(messenger, {
        accountOverride: SOLANA_ACCOUNT_ID_MOCK,
        assetId: SOLANA_ASSET_ID_MOCK,
        from: TRANSACTION_META_MOCK.txParams.from,
      });
    });

    it('refreshes balance from AssetsController instead of EVM RPC', async () => {
      await run({ transactionData: NON_EVM_TRANSACTION_DATA });

      expect(getLiveTokenBalanceMock).not.toHaveBeenCalled();
      expect(getAssetBalanceMock).toHaveBeenCalledWith(
        messenger,
        SOLANA_WALLET_ACCOUNT_ID_MOCK,
        SOLANA_ASSET_ID_MOCK,
      );

      const transactionDataMock: Partial<TransactionData> = {};

      updateTransactionDataMock.mock.calls.forEach((call) =>
        call[1](transactionDataMock),
      );

      expect(transactionDataMock.paymentToken).toStrictEqual({
        ...NON_EVM_PAYMENT_TOKEN_MOCK,
        balanceFiat: '255',
        balanceHuman: '3',
        balanceRaw: '3000000000',
        balanceUsd: '300',
      });
    });

    it('keeps the payment token if no fiat rate is available', async () => {
      getAssetFiatRateMock.mockReturnValue(undefined);

      await run({ transactionData: NON_EVM_TRANSACTION_DATA });

      expect(getAssetBalanceMock).not.toHaveBeenCalled();

      const transactionDataMock: Partial<TransactionData> = {};

      updateTransactionDataMock.mock.calls.forEach((call) =>
        call[1](transactionDataMock),
      );

      expect(transactionDataMock.paymentToken).toBeUndefined();
    });

    it('leaves the EVM payment token fields unset for a non-EVM payment token', async () => {
      await run({ transactionData: NON_EVM_TRANSACTION_DATA });

      const transactionMetaMock = {} as TransactionMeta;
      updateTransactionMock.mock.calls[0][1](transactionMetaMock);

      expect(transactionMetaMock.metamaskPay).toStrictEqual({
        accountOverride: undefined,
        bridgeFeeFiat: TOTALS_MOCK.fees.provider.usd,
        chainId: undefined,
        isPostQuote: undefined,
        networkFeeFiat: TOTALS_MOCK.fees.sourceNetwork.estimate.usd,
        strategy: TransactionPayStrategy.Across,
        targetFiat: TOTALS_MOCK.targetAmount.usd,
        tokenAddress: undefined,
        totalFiat: TOTALS_MOCK.total.usd,
      });
    });

    it('leaves quote support and batch transactions of non-EVM quotes to the strategy', async () => {
      getBatchTransactionsMock.mockResolvedValue([]);

      await run({ transactionData: NON_EVM_TRANSACTION_DATA });

      expect(checkStrategyQuoteSupportMock).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ quotes: [QUOTE_MOCK] }),
      );
      expect(getBatchTransactionsMock).toHaveBeenCalledWith(
        expect.objectContaining({ quotes: [QUOTE_MOCK] }),
      );

      const transactionDataMock: Partial<TransactionData> = {};

      updateTransactionDataMock.mock.calls.forEach((call) =>
        call[1](transactionDataMock),
      );

      expect(transactionDataMock.quotes).toStrictEqual([QUOTE_MOCK]);
    });

    it('does not build a no-op quote when no conversion is required', async () => {
      await run({
        transactionData: { ...NON_EVM_TRANSACTION_DATA, sourceAmounts: [] },
      });

      expect(getQuotesMock).not.toHaveBeenCalled();

      const transactionDataMock: Partial<TransactionData> = {};

      updateTransactionDataMock.mock.calls.forEach((call) =>
        call[1](transactionDataMock),
      );

      expect(transactionDataMock.quotes).toStrictEqual([]);
    });

    it('builds no requests if source amounts are missing', async () => {
      await run({
        transactionData: {
          ...NON_EVM_TRANSACTION_DATA,
          sourceAmounts: undefined,
        },
      });

      expect(getQuotesMock).not.toHaveBeenCalled();
    });

    it('builds no requests in post-quote flows', async () => {
      await run({
        transactionData: { ...NON_EVM_TRANSACTION_DATA, isPostQuote: true },
      });

      expect(getQuotesMock).not.toHaveBeenCalled();
    });
  });

  describe('Lighter assets', () => {
    const LIGHTER_ASSET_ID_MOCK = 'lighter:mainnet/perps:usdc' as CaipAssetType;

    const LIGHTER_PAYMENT_TOKEN_MOCK: TransactionPaymentToken = {
      assetId: LIGHTER_ASSET_ID_MOCK,
      balanceFiat: '0',
      balanceHuman: '0',
      balanceRaw: '0',
      balanceUsd: '0',
      decimals: 6,
      symbol: 'USDC',
    };

    it('requests a Lighter payment token as the source', async () => {
      await run({
        transactionData: {
          ...TRANSACTION_DATA_MOCK,
          paymentToken: LIGHTER_PAYMENT_TOKEN_MOCK,
        },
      });

      expect(getQuotesMock).toHaveBeenCalledWith(
        expect.objectContaining({
          requests: [
            expect.objectContaining({
              sourceAccountId: `lighter:mainnet:${TRANSACTION_META_MOCK.txParams.from}`,
              sourceAssetId: LIGHTER_ASSET_ID_MOCK,
            }),
          ],
        }),
      );
      expect(getQuotesMock).toHaveBeenCalledWith(
        expect.objectContaining({
          requests: [
            expect.not.objectContaining({ isHyperliquidSource: true }),
          ],
        }),
      );
    });

    it('requests the USDC that stands in for a Hyperliquid payment token as a Hyperliquid source', async () => {
      await run({
        transactionData: {
          ...TRANSACTION_DATA_MOCK,
          paymentToken: {
            ...LIGHTER_PAYMENT_TOKEN_MOCK,
            assetId: 'hyperliq:mainnet/perps:usdc',
          },
        },
      });

      expect(getQuotesMock).toHaveBeenCalledWith(
        expect.objectContaining({
          requests: [
            expect.objectContaining({
              isHyperliquidSource: true,
              sourceAccountId: `eip155:42161:${TRANSACTION_META_MOCK.txParams.from}`,
              sourceAssetId:
                'eip155:42161/erc20:0xaf88d065e77c8cC2239327C5EDb3A432268e5831',
            }),
          ],
        }),
      );
    });

    it('does not resolve an account or read an on-chain balance for a Lighter payment token', async () => {
      await run({
        transactionData: {
          ...TRANSACTION_DATA_MOCK,
          paymentToken: LIGHTER_PAYMENT_TOKEN_MOCK,
        },
      });

      expect(getAssetAccount).not.toHaveBeenCalled();
      expect(getLiveTokenBalanceMock).not.toHaveBeenCalled();
    });

    it('passes the Lighter asset declared on a required token as the target', async () => {
      await run({
        transactionData: {
          ...TRANSACTION_DATA_MOCK,
          paymentOverride: PaymentOverride.MoneyAccount,
          tokens: [
            {
              ...TRANSACTION_DATA_MOCK.tokens[0],
              assetId: LIGHTER_ASSET_ID_MOCK,
            },
          ],
        },
      });

      expect(getQuotesMock).toHaveBeenCalledWith(
        expect.objectContaining({
          requests: [
            expect.objectContaining({
              paymentOverride: PaymentOverride.MoneyAccount,
              targetAssetIdOverride: LIGHTER_ASSET_ID_MOCK,
            }),
          ],
        }),
      );
    });
  });

  describe('refreshQuotes', () => {
    it('updates quotes after refresh interval', async () => {
      getControllerStateMock.mockReturnValue({
        transactionData: {
          [TRANSACTION_ID_MOCK]: {
            isLoading: false,
            paymentToken: TRANSACTION_DATA_MOCK.paymentToken,
            quotes: [QUOTE_MOCK],
            quotesLastUpdated: 1,
            tokens: TRANSACTION_DATA_MOCK.tokens,
          } as TransactionData,
        },
      });

      await refreshQuotes(
        messenger,
        updateTransactionDataMock,
        getStrategiesMock,
      );

      expect(updateTransactionDataMock).toHaveBeenCalledTimes(5);

      const transactionDataMock = {};
      updateTransactionDataMock.mock.calls.map((call) =>
        call[1](transactionDataMock),
      );

      expect(transactionDataMock).toMatchObject({
        quotes: [
          expect.objectContaining({
            strategy: TransactionPayStrategy.None,
          }),
        ],
      });
    });

    it('updates quotes after refresh interval if no last updated', async () => {
      getControllerStateMock.mockReturnValue({
        transactionData: {
          [TRANSACTION_ID_MOCK]: {
            isLoading: false,
            paymentToken: TRANSACTION_DATA_MOCK.paymentToken,
            quotes: [QUOTE_MOCK],
            tokens: TRANSACTION_DATA_MOCK.tokens,
          } as TransactionData,
        },
      });

      await refreshQuotes(
        messenger,
        updateTransactionDataMock,
        getStrategiesMock,
      );

      expect(updateTransactionDataMock).toHaveBeenCalledTimes(5);

      const transactionDataMock = {};
      updateTransactionDataMock.mock.calls.map((call) =>
        call[1](transactionDataMock),
      );

      expect(transactionDataMock).toMatchObject({
        quotes: [
          expect.objectContaining({
            strategy: TransactionPayStrategy.None,
          }),
        ],
      });
    });

    it('does nothing if transaction only has a no-op quote', async () => {
      getControllerStateMock.mockReturnValue({
        transactionData: {
          [TRANSACTION_ID_MOCK]: {
            isLoading: false,
            paymentToken: TRANSACTION_DATA_MOCK.paymentToken,
            quotes: [{ ...QUOTE_MOCK, strategy: TransactionPayStrategy.None }],
            quotesLastUpdated: 1,
          } as TransactionData,
        },
      });

      await refreshQuotes(
        messenger,
        updateTransactionDataMock,
        getStrategiesMock,
      );

      expect(updateTransactionDataMock).toHaveBeenCalledTimes(0);
    });

    it('does nothing if transaction loading', async () => {
      getControllerStateMock.mockReturnValue({
        transactionData: {
          [TRANSACTION_ID_MOCK]: {
            isLoading: true,
            paymentToken: TRANSACTION_DATA_MOCK.paymentToken,
            quotes: [QUOTE_MOCK],
            quotesLastUpdated: 0,
          } as TransactionData,
        },
      });

      await refreshQuotes(
        messenger,
        updateTransactionDataMock,
        getStrategiesMock,
      );

      expect(updateTransactionDataMock).toHaveBeenCalledTimes(0);
    });

    it('does nothing if transaction last updated less than refresh interval', async () => {
      getControllerStateMock.mockReturnValue({
        transactionData: {
          [TRANSACTION_ID_MOCK]: {
            isLoading: false,
            paymentToken: TRANSACTION_DATA_MOCK.paymentToken,
            quotes: [QUOTE_MOCK],
            quotesLastUpdated: Date.now(),
          } as TransactionData,
        },
      });

      await refreshQuotes(
        messenger,
        updateTransactionDataMock,
        getStrategiesMock,
      );

      expect(updateTransactionDataMock).toHaveBeenCalledTimes(0);
    });

    describe('source amount refresh', () => {
      const typedMessenger = messenger as TransactionPayControllerMessenger;
      const typedGetControllerStateMock =
        getControllerStateMock as MockedFunction<
          TransactionPayControllerGetStateAction['handler']
        >;
      const typedUpdateTransactionDataMock = updateTransactionDataMock;
      const typedGetStrategiesMock = getStrategiesMock as MockedFunction<
        (transaction: TransactionMeta) => TransactionPayStrategy[]
      >;

      it('passes transaction ID to strategy refresh interval', async () => {
        const getRefreshIntervalMock =
          vi.fn<(request: unknown) => Promise<number | undefined>>();
        getRefreshIntervalMock.mockResolvedValue(undefined);

        getStrategyByNameMock.mockReturnValue({
          execute: vi.fn(),
          getQuotes: vi.fn(),
          getRefreshInterval: getRefreshIntervalMock,
        });

        const quote = {
          ...QUOTE_MOCK,
          request: {
            from: TRANSACTION_META_MOCK.txParams.from as Hex,
            sourceAssetId: 'eip155:1/erc20:0xabc',
            sourceBalanceRaw: '100',
            sourceTokenAmount: '100',
            targetAmountMinimum: '100',
            targetChainId: '0x2',
            targetTokenAddress: '0xdef',
          },
        } as unknown as TransactionPayQuote<Json>;

        typedGetControllerStateMock.mockReturnValue({
          transactionData: {
            [TRANSACTION_ID_MOCK]: {
              ...cloneDeep(TRANSACTION_DATA_MOCK),
              quotes: [quote],
              quotesLastUpdated: Date.now(),
            },
          },
        });

        await refreshQuotes(
          typedMessenger,
          typedUpdateTransactionDataMock,
          typedGetStrategiesMock,
        );

        expect(getRefreshIntervalMock).toHaveBeenCalledWith({
          chainId: 'eip155:1',
          messenger: typedMessenger,
          transactionId: TRANSACTION_ID_MOCK,
        });
      });

      it.each([
        ['max amount', true],
        ['non-max amount', false],
      ])(
        'refreshes source amounts before requoting for %s',
        async (_title, isMaxAmount) => {
          const getBalanceMock = vi.fn<GetBalanceCallback>();
          const transactionData: TransactionData = {
            ...cloneDeep(TRANSACTION_DATA_MOCK),
            isMaxAmount,
            quotes: [QUOTE_MOCK],
            quotesLastUpdated: 1,
          };

          typedGetControllerStateMock.mockReturnValue({
            transactionData: { [TRANSACTION_ID_MOCK]: transactionData },
          });

          await refreshQuotes(
            typedMessenger,
            typedUpdateTransactionDataMock,
            typedGetStrategiesMock,
            getBalanceMock,
          );

          const draft = cloneDeep(transactionData);
          typedUpdateTransactionDataMock.mock.calls[0][1](draft);

          expect(updateSourceAmountsMock).toHaveBeenCalledWith(
            TRANSACTION_ID_MOCK,
            draft,
            typedMessenger,
            getBalanceMock,
          );
          expect(
            typedUpdateTransactionDataMock.mock.invocationCallOrder[0],
          ).toBeLessThan(getQuotesMock.mock.invocationCallOrder[0]);
        },
      );

      it('does not refresh source amounts if quotes are not expired', async () => {
        typedGetControllerStateMock.mockReturnValue({
          transactionData: {
            [TRANSACTION_ID_MOCK]: {
              ...cloneDeep(TRANSACTION_DATA_MOCK),
              quotes: [QUOTE_MOCK],
              quotesLastUpdated: Date.now(),
            },
          },
        });

        await refreshQuotes(
          typedMessenger,
          typedUpdateTransactionDataMock,
          typedGetStrategiesMock,
          vi.fn<GetBalanceCallback>(),
        );

        expect(updateSourceAmountsMock).not.toHaveBeenCalled();
      });
    });
  });

  describe('atomic execution', () => {
    // The destructure above widens the mocks to `any`. Re-type the keyring
    // mock so these assertions do not add `no-unsafe-call` violations.
    const keyringStateMock = getKeyringControllerStateMock as MockedFunction<
      KeyringControllerGetStateAction['handler']
    >;

    /**
     * Make `KeyringController:getState` report the transaction's `from` as
     * held by a keyring of the given type.
     *
     * @param type - Keyring type holding the account.
     */
    function mockSigningKeyringType(type: string): void {
      keyringStateMock.mockReturnValue({
        isUnlocked: true,
        keyrings: [
          {
            type,
            accounts: [TRANSACTION_META_MOCK.txParams.from],
            metadata: { id: 'keyring-id', name: type },
          },
        ],
      });
    }

    it.each([
      ['an explicit hint', true],
      ['no hint', undefined],
    ])(
      'clears atomic when the signing keyring requires MFA given %s',
      async (_title, atomic) => {
        mockSigningKeyringType('MPC Money Keyring');

        await run({
          transactionData: { ...cloneDeep(TRANSACTION_DATA_MOCK), atomic },
        });

        expect(getQuotesMock).toHaveBeenCalledWith(
          expect.objectContaining({
            requests: [expect.objectContaining({ atomic: false })],
          }),
        );
      },
    );

    it('clears atomic for post-quote requests when the signing keyring requires MFA', async () => {
      mockSigningKeyringType('MPC Money Keyring');

      await run({
        transactionData: {
          ...cloneDeep(TRANSACTION_DATA_MOCK),
          atomic: true,
          isPostQuote: true,
          paymentToken: {
            ...(TRANSACTION_DATA_MOCK.paymentToken as TransactionPaymentToken),
            assetId: 'eip155:291/erc20:0xdef',
          },
          sourceAmounts: [
            {
              sourceAmountHuman: '1',
              sourceAmountRaw: '1000',
              sourceBalanceRaw: '2000',
              sourceChainId: '0x1',
              sourceTokenAddress: '0x456',
              targetTokenAddress: '0xdef',
            },
          ],
        },
      });

      expect(getQuotesMock).toHaveBeenCalledWith(
        expect.objectContaining({
          requests: [
            expect.objectContaining({ atomic: false, isPostQuote: true }),
          ],
        }),
      );
    });

    it('keeps the atomic hint when the signing keyring does not require MFA', async () => {
      // The SRP-derived Money Keyring signs locally, so atomic stays allowed.
      mockSigningKeyringType('Money Keyring');

      await run({
        transactionData: {
          ...cloneDeep(TRANSACTION_DATA_MOCK),
          atomic: true,
        },
      });

      expect(getQuotesMock).toHaveBeenCalledWith(
        expect.objectContaining({
          requests: [expect.objectContaining({ atomic: true })],
        }),
      );
    });

    it('reads the keyring of the transaction account, not the account override', async () => {
      // An atomic quote's delegation is signed by `txParams.from`, so an
      // `accountOverride` on a local keyring must not re-enable atomic.
      const accountOverride = 'override-account-id';
      const overrideAddress =
        '0xde1e9a7000000000000000000000000000000001' as Hex;

      getEvmAccountAddressMock.mockReturnValue(overrideAddress);

      keyringStateMock.mockReturnValue({
        isUnlocked: true,
        keyrings: [
          {
            type: 'MPC Money Keyring',
            accounts: [TRANSACTION_META_MOCK.txParams.from],
            metadata: { id: 'mpc-money-keyring', name: 'MPC Money Keyring' },
          },
          {
            type: 'HD Key Tree',
            accounts: [overrideAddress],
            metadata: { id: 'hd-keyring', name: 'HD Key Tree' },
          },
        ],
      });

      await run({
        transactionData: {
          ...cloneDeep(TRANSACTION_DATA_MOCK),
          accountOverride,
          atomic: true,
        },
      });

      expect(getQuotesMock).toHaveBeenCalledWith(
        expect.objectContaining({
          requests: [
            expect.objectContaining({ atomic: false, from: overrideAddress }),
          ],
        }),
      );
    });
  });

  describe('post-quote (withdrawal) flow', () => {
    const DESTINATION_TOKEN_ADDRESS_MOCK = '0xdef' as Hex;

    const DESTINATION_TOKEN_MOCK: TransactionPaymentToken = {
      assetId: `eip155:56/erc20:${DESTINATION_TOKEN_ADDRESS_MOCK}`,
      balanceFiat: '100.00',
      balanceHuman: '1.00',
      balanceRaw: '1000000000000000000',
      balanceUsd: '100.00',
      decimals: 18,
      symbol: 'BNB',
    };

    const SOURCE_TOKEN_MOCK: TransactionPayRequiredToken = {
      address: '0x456' as Hex,
      amountHuman: '10',
      amountRaw: '10000000',
      balanceRaw: '50000000',
      chainId: '0x89' as Hex,
      decimals: 6,
      symbol: 'USDC.e',
      skipIfBalance: false,
    } as TransactionPayRequiredToken;

    const POST_QUOTE_TRANSACTION_DATA: TransactionData = {
      isLoading: false,
      isPostQuote: true,
      paymentToken: DESTINATION_TOKEN_MOCK,
      sourceAmounts: [
        {
          sourceAmountHuman: '10',
          sourceAmountRaw: '10000000',
          sourceBalanceRaw: SOURCE_TOKEN_MOCK.balanceRaw,
          sourceChainId: SOURCE_TOKEN_MOCK.chainId,
          sourceTokenAddress: SOURCE_TOKEN_MOCK.address,
          targetTokenAddress: DESTINATION_TOKEN_ADDRESS_MOCK,
        },
      ],
      tokens: [SOURCE_TOKEN_MOCK],
    };

    it('builds post-quote request with paymentToken as target', async () => {
      await run({
        transactionData: POST_QUOTE_TRANSACTION_DATA,
      });

      expect(getQuotesMock).toHaveBeenCalledWith({
        accountSupports7702: true,
        from: TRANSACTION_META_MOCK.txParams.from,
        messenger,
        requests: [
          {
            from: TRANSACTION_META_MOCK.txParams.from,
            isMaxAmount: false,
            isPostQuote: true,
            sourceAccountId: `eip155:137:${TRANSACTION_META_MOCK.txParams.from}`,
            sourceAssetId: 'eip155:137/erc20:0x456',
            sourceBalanceRaw: SOURCE_TOKEN_MOCK.balanceRaw,
            sourceTokenAmount: '10000000',
            targetAmountMinimum: '0',
            targetChainId: '0x38',
            targetTokenAddress: DESTINATION_TOKEN_ADDRESS_MOCK,
          },
        ],
        signal: expect.any(AbortSignal),
        transaction: TRANSACTION_META_MOCK,
      });
    });

    it('includes refundTo in post-quote request when set in transaction data', async () => {
      const refundTo = '0xsafe000000000000000000000000000000000001' as Hex;

      await run({
        transactionData: {
          ...POST_QUOTE_TRANSACTION_DATA,
          refundTo,
        },
      });

      expect(getQuotesMock).toHaveBeenCalledWith(
        expect.objectContaining({
          requests: [
            expect.objectContaining({
              isPostQuote: true,
              refundTo,
            }),
          ],
        }),
      );
    });

    it('omits refundTo from post-quote request when not set', async () => {
      await run({
        transactionData: POST_QUOTE_TRANSACTION_DATA,
      });

      expect(getQuotesMock).toHaveBeenCalledWith(
        expect.objectContaining({
          requests: [
            expect.objectContaining({
              isPostQuote: true,
              refundTo: undefined,
            }),
          ],
        }),
      );
    });

    it.each([
      ['no account override', undefined, undefined],
      [
        'an account override',
        'override-account-id',
        '0xa000000000000000000000000000000000000001' as Hex,
      ],
    ])(
      'uses the transaction account as from for post-quote flow with %s',
      async (_title, accountOverride, overrideAddress) => {
        const refundTo = '0xsafe000000000000000000000000000000000001' as Hex;

        getEvmAccountOverrideMock.mockReturnValue(overrideAddress);

        await run({
          transactionData: {
            ...POST_QUOTE_TRANSACTION_DATA,
            accountOverride,
            refundTo,
          },
        });

        const [{ from, requests }] = getQuotesMock.mock.calls[0] as [
          LegacyPayStrategyQuotesRequest,
        ];

        expect(from).toBe(TRANSACTION_META_MOCK.txParams.from);
        expect(requests).toStrictEqual([
          expect.objectContaining({
            from: TRANSACTION_META_MOCK.txParams.from,
            isPostQuote: true,
            refundTo,
          }),
        ]);
        expect(getEvmAccountOverrideMock).toHaveBeenCalledWith(
          messenger,
          accountOverride,
        );
        expect(requests[0].accountOverride).toBe(overrideAddress);
      },
    );

    it('uses the EVM account override as from for non-post-quote flow', async () => {
      const accountOverride = 'override-account-id';
      const overrideAddress =
        '0xb000000000000000000000000000000000000001' as Hex;

      getEvmAccountAddressMock.mockReturnValue(overrideAddress);

      await run({
        transactionData: {
          ...TRANSACTION_DATA_MOCK,
          accountOverride,
        },
      });

      expect(getEvmAccountAddressMock).toHaveBeenCalledWith(
        messenger,
        accountOverride,
        TRANSACTION_META_MOCK.txParams.from,
      );

      expect(getQuotesMock).toHaveBeenCalledWith(
        expect.objectContaining({
          requests: [
            expect.objectContaining({
              from: overrideAddress,
            }),
          ],
        }),
      );
    });

    it('passes isTrueExactOutput through to the quote request', async () => {
      await run({
        transactionData: {
          ...TRANSACTION_DATA_MOCK,
          isTrueExactOutput: true,
        },
      });

      expect(getQuotesMock).toHaveBeenCalledWith(
        expect.objectContaining({
          requests: [expect.objectContaining({ isTrueExactOutput: true })],
        }),
      );
    });

    it('omits isTrueExactOutput from the quote request when not set', async () => {
      await run();

      const [{ requests }] = getQuotesMock.mock.calls[0] as [
        LegacyPayStrategyQuotesRequest,
      ];

      expect(requests[0]).not.toHaveProperty('isTrueExactOutput');
    });

    it('passes isHyperliquidSource through to post-quote request', async () => {
      await run({
        transactionData: {
          ...POST_QUOTE_TRANSACTION_DATA,
          isHyperliquidSource: true,
        },
      });

      expect(getQuotesMock).toHaveBeenCalledWith(
        expect.objectContaining({
          requests: [
            expect.objectContaining({
              isPostQuote: true,
              isHyperliquidSource: true,
            }),
          ],
        }),
      );
    });

    it('uses the declared source asset as the source of the post-quote request', async () => {
      await run({
        transactionData: {
          ...POST_QUOTE_TRANSACTION_DATA,
          sourceAmounts: [
            {
              ...POST_QUOTE_TRANSACTION_DATA.sourceAmounts?.[0],
              sourceAssetId: 'lighter:mainnet/perps:usdc',
            } as TransactionPaySourceAmount,
          ],
        },
      });

      expect(getQuotesMock).toHaveBeenCalledWith(
        expect.objectContaining({
          requests: [
            expect.objectContaining({
              isPostQuote: true,
              sourceAccountId: `lighter:mainnet:${TRANSACTION_META_MOCK.txParams.from}`,
              sourceAssetId: 'lighter:mainnet/perps:usdc',
            }),
          ],
        }),
      );
    });

    it.each([
      {
        assetId: 'lighter:mainnet/perps:usdc',
        targetChainId: '0x1',
        targetTokenAddress: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
      },
      {
        assetId: 'hyperliq:mainnet/perps:usdc',
        targetChainId: '0xa4b1',
        targetTokenAddress: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831',
      },
    ])(
      'declares the $assetId destination and sends its stand-in token as target',
      async ({ assetId, targetChainId, targetTokenAddress }) => {
        await run({
          transactionData: {
            ...POST_QUOTE_TRANSACTION_DATA,
            paymentToken: {
              ...DESTINATION_TOKEN_MOCK,
              assetId: assetId as CaipAssetType,
            },
            sourceAmounts: [
              {
                ...POST_QUOTE_TRANSACTION_DATA.sourceAmounts?.[0],
                targetTokenAddress: targetTokenAddress as Hex,
              } as TransactionPaySourceAmount,
            ],
          },
        });

        expect(getQuotesMock).toHaveBeenCalledWith(
          expect.objectContaining({
            requests: [
              expect.objectContaining({
                isPostQuote: true,
                targetAssetIdOverride: assetId,
                targetChainId,
                targetTokenAddress,
              }),
            ],
          }),
        );
        expect(getAssetAccount).not.toHaveBeenCalled();
      },
    );

    it('does not declare a target asset for an EVM destination', async () => {
      await run({ transactionData: POST_QUOTE_TRANSACTION_DATA });

      expect(getQuotesMock).toHaveBeenCalledWith(
        expect.objectContaining({
          requests: [
            expect.not.objectContaining({
              targetAssetIdOverride: expect.anything(),
            }),
          ],
        }),
      );
    });

    it('does not fetch quotes when sourceAmounts is empty (same-token filtered in source-amounts)', async () => {
      const sameTokenData: TransactionData = {
        ...POST_QUOTE_TRANSACTION_DATA,
        // Same-token-same-chain cases are filtered out in source-amounts.ts,
        // so sourceAmounts would be empty
        sourceAmounts: [],
      };

      await run({
        transactionData: sameTokenData,
      });

      // When requests array is empty, getQuotes is not called
      expect(getQuotesMock).not.toHaveBeenCalled();
    });

    it('does not fetch quotes if sourceAmounts missing required fields', async () => {
      const noSourceTokenData: TransactionData = {
        ...POST_QUOTE_TRANSACTION_DATA,
        sourceAmounts: [
          {
            sourceAmountHuman: '10',
            sourceAmountRaw: '10000000',
            // Missing sourceTokenAddress, sourceChainId, sourceBalanceRaw
            targetTokenAddress: DESTINATION_TOKEN_ADDRESS_MOCK,
          },
        ],
      };

      await run({
        transactionData: noSourceTokenData,
      });

      // When sourceAmounts missing required fields, requests array is empty
      expect(getQuotesMock).not.toHaveBeenCalled();
    });

    it('returns empty requests if no paymentToken', async () => {
      const noPaymentTokenData: TransactionData = {
        ...POST_QUOTE_TRANSACTION_DATA,
        paymentToken: undefined,
      };

      await run({
        transactionData: noPaymentTokenData,
      });

      expect(getQuotesMock).not.toHaveBeenCalled();
    });

    it('does not fetch quotes when no matching sourceAmount found', async () => {
      const noMatchingSourceAmountData: TransactionData = {
        ...POST_QUOTE_TRANSACTION_DATA,
        sourceAmounts: [
          {
            sourceAmountRaw: '99999',
            targetTokenAddress: '0xdifferent' as Hex,
          } as TransactionPaySourceAmount,
        ],
      };

      await run({
        transactionData: noMatchingSourceAmountData,
      });

      // When no matching sourceAmount is found, requests array is empty
      expect(getQuotesMock).not.toHaveBeenCalled();
    });
  });

  describe('QuoteRoutingHelper.shouldSkipNoOpQuote', () => {
    const mockToken: TransactionPayRequiredToken = {
      address: '0x123',
      allowUnderMinimum: false,
      amountFiat: '0',
      amountHuman: '0',
      amountRaw: '0',
      amountUsd: '0',
      balanceFiat: '0',
      balanceHuman: '0',
      balanceRaw: '0',
      balanceUsd: '0',
      chainId: '0x1',
      decimals: 18,
      skipIfBalance: false,
      symbol: 'TEST',
    };

    const mockQuoteRequest: QuoteRequest = {
      from: '0xabc',
      sourceAccountId: 'eip155:1:0xabc',
      sourceAssetId: 'eip155:1/erc20:0x123',
      sourceBalanceRaw: '1000000',
      sourceTokenAmount: '1000000',
      targetAmountMinimum: '0',
      targetChainId: '0x1',
      targetTokenAddress: '0x456',
    };

    it('returns false for non-post-quote flows', () => {
      expect(
        QuoteRoutingHelper.shouldSkipNoOpQuote({
          isPostQuote: false,
          isMaxAmount: true,
          requests: [],
          tokens: [mockToken],
        }),
      ).toBe(false);
    });

    it('returns false for non-max post-quote flows', () => {
      expect(
        QuoteRoutingHelper.shouldSkipNoOpQuote({
          isPostQuote: true,
          isMaxAmount: false,
          requests: [],
          tokens: [mockToken],
        }),
      ).toBe(false);
    });

    it('returns false when requests are present', () => {
      expect(
        QuoteRoutingHelper.shouldSkipNoOpQuote({
          isPostQuote: true,
          isMaxAmount: true,
          requests: [mockQuoteRequest],
          tokens: [mockToken],
        }),
      ).toBe(false);
    });

    it('returns true when no tokens present', () => {
      expect(
        QuoteRoutingHelper.shouldSkipNoOpQuote({
          isPostQuote: true,
          isMaxAmount: true,
          requests: [],
          tokens: [],
        }),
      ).toBe(true);
    });

    it('returns false when no tokens present for non-post-quote flows', () => {
      expect(
        QuoteRoutingHelper.shouldSkipNoOpQuote({
          isPostQuote: false,
          isMaxAmount: false,
          requests: [],
          tokens: [],
        }),
      ).toBe(false);
    });

    it('returns false when nestedTransactions is an empty batch for non-post-quote flows', () => {
      expect(
        QuoteRoutingHelper.shouldSkipNoOpQuote({
          isPostQuote: false,
          isMaxAmount: false,
          nestedTransactions: [],
          requests: [],
          tokens: [
            {
              ...mockToken,
              amountRaw: '1000000',
            },
          ],
        }),
      ).toBe(false);
    });

    it('returns true when nestedTransactions is an empty batch', () => {
      expect(
        QuoteRoutingHelper.shouldSkipNoOpQuote({
          isPostQuote: true,
          isMaxAmount: false,
          nestedTransactions: [],
          requests: [],
          tokens: [
            {
              ...mockToken,
              amountRaw: '1000000',
            },
          ],
        }),
      ).toBe(true);
    });

    it('returns true for pending max post-quote with zero-amount tokens', () => {
      expect(
        QuoteRoutingHelper.shouldSkipNoOpQuote({
          isPostQuote: true,
          isMaxAmount: true,
          requests: [],
          tokens: [mockToken],
        }),
      ).toBe(true);
    });

    it('returns false for direct route max post-quote with non-zero amount tokens', () => {
      const directRouteToken: TransactionPayRequiredToken = {
        ...mockToken,
        amountRaw: '1000000',
        amountHuman: '1.0',
        amountFiat: '1.0',
        amountUsd: '1.0',
      };

      expect(
        QuoteRoutingHelper.shouldSkipNoOpQuote({
          isPostQuote: true,
          isMaxAmount: true,
          requests: [],
          tokens: [directRouteToken],
        }),
      ).toBe(false);
    });

    it('returns false when tokens have mixed zero and non-zero amounts', () => {
      const nonZeroToken: TransactionPayRequiredToken = {
        ...mockToken,
        amountRaw: '1000000',
      };

      expect(
        QuoteRoutingHelper.shouldSkipNoOpQuote({
          isPostQuote: true,
          isMaxAmount: true,
          requests: [],
          tokens: [mockToken, nonZeroToken],
        }),
      ).toBe(false);
    });
  });
});
