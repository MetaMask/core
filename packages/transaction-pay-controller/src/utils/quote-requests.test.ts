import type { TransactionMeta } from '@metamask/transaction-controller';
import type { Hex } from '@metamask/utils';
import type { MockedFunction } from 'vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getMessengerMock } from '../../tests/messenger-mock.js';
import {
  ARBITRUM_USDC_ADDRESS,
  CHAIN_ID_ARBITRUM,
  PaymentOverride,
  TransactionPayStrategy,
} from '../constants.js';
import type {
  GetBalanceCallback,
  QuoteRequest,
  TransactionData,
  TransactionPayControllerMessenger,
  TransactionPayRequiredToken,
  TransactionPaymentToken,
} from '../types.js';
import { buildQuoteRequests } from './quote-requests.js';
import { getAssetFiatRate } from './token.js';

vi.mock(import('./token.js'), async (importOriginal) => ({
  ...(await importOriginal()),
  getAssetFiatRate: vi.fn(),
}));

const FROM_MOCK = '0xabc' as Hex;
const PAYMENT_TOKEN_ADDRESS_MOCK = '0x123' as Hex;
const PAYMENT_TOKEN_CHAIN_ID_MOCK = '0x1' as Hex;
const DESTINATION_TOKEN_ADDRESS_MOCK = '0xdef' as Hex;
const ACCOUNT_OVERRIDE_MOCK = '0xa000000000000000000000000000000000000001';
const REFUND_TO_MOCK = '0xb000000000000000000000000000000000000001';
const SOLANA_ADDRESS_MOCK = '7Ec4QeG8wF3RnTjHDrTuYP8hVV7WYuPFyM4hZUodkG6Z';

// transfer(HL bridge, 1000000)
const PERPS_DEPOSIT_DATA_MOCK =
  '0xa9059cbb0000000000000000000000002df1c51e09aecf9cacb7bc98cb1742757f163df700000000000000000000000000000000000000000000000000000000000f4240';

const PAYMENT_TOKEN_MOCK: TransactionPaymentToken = {
  assetId: `eip155:1/erc20:${PAYMENT_TOKEN_ADDRESS_MOCK}`,
  balanceFiat: '2.46',
  balanceHuman: '1.23',
  balanceRaw: '1230000',
  balanceUsd: '3.69',
  decimals: 6,
  symbol: 'TST',
};

const NON_EVM_PAYMENT_TOKEN_MOCK: TransactionPaymentToken = {
  assetId: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/slip44:501',
  balanceFiat: '170',
  balanceHuman: '2',
  balanceRaw: '2000000000',
  balanceUsd: '200',
  decimals: 9,
  symbol: 'SOL',
};

const DESTINATION_TOKEN_MOCK: TransactionPaymentToken = {
  assetId: `eip155:56/erc20:${DESTINATION_TOKEN_ADDRESS_MOCK}`,
  balanceFiat: '100.00',
  balanceHuman: '1.00',
  balanceRaw: '1000000000000000000',
  balanceUsd: '100.00',
  decimals: 18,
  symbol: 'BNB',
};

const ARBITRUM_USDC_PAYMENT_TOKEN_MOCK: TransactionPaymentToken = {
  ...PAYMENT_TOKEN_MOCK,
  assetId: `eip155:42161/erc20:${ARBITRUM_USDC_ADDRESS}`,
};

const TRANSACTION_TOKEN_MOCK: TransactionPayRequiredToken = {
  address: '0x456',
  allowUnderMinimum: false,
  amountFiat: '1.23',
  amountHuman: '0.5',
  amountRaw: '500000',
  amountUsd: '6.0',
  balanceFiat: '2.46',
  balanceHuman: '1.23',
  balanceRaw: '1230000',
  balanceUsd: '3.69',
  chainId: '0x1',
  decimals: 6,
  skipIfBalance: false,
  symbol: 'TST2',
};

const ARBITRUM_USDC_TOKEN_MOCK: TransactionPayRequiredToken = {
  ...TRANSACTION_TOKEN_MOCK,
  address: ARBITRUM_USDC_ADDRESS,
  chainId: CHAIN_ID_ARBITRUM,
};

const TRANSACTION_MOCK = {
  id: '123-456',
  txParams: { from: FROM_MOCK },
} as TransactionMeta;

const STANDARD_REQUEST_MOCK: QuoteRequest = {
  atomic: undefined,
  from: FROM_MOCK,
  isMaxAmount: false,
  paymentOverride: undefined,
  refundTo: undefined,
  sourceAccountId: `eip155:1:${FROM_MOCK}`,
  sourceAssetId: PAYMENT_TOKEN_MOCK.assetId,
  sourceBalanceRaw: PAYMENT_TOKEN_MOCK.balanceRaw,
  sourceTokenAmount: '2000000',
  targetAmountMinimum: TRANSACTION_TOKEN_MOCK.amountRaw,
  targetChainId: TRANSACTION_TOKEN_MOCK.chainId,
  targetTokenAddress: TRANSACTION_TOKEN_MOCK.address,
};

const POST_QUOTE_REQUEST_MOCK: QuoteRequest = {
  accountOverride: undefined,
  atomic: undefined,
  from: FROM_MOCK,
  isHyperliquidSource: undefined,
  isMaxAmount: false,
  isPolymarketDepositWallet: undefined,
  isPostQuote: true,
  paymentOverride: undefined,
  refundTo: undefined,
  sourceAccountId: `eip155:1:${FROM_MOCK}`,
  sourceAssetId: `eip155:1/erc20:${TRANSACTION_TOKEN_MOCK.address}`,
  sourceBalanceRaw: TRANSACTION_TOKEN_MOCK.balanceRaw,
  sourceTokenAmount: TRANSACTION_TOKEN_MOCK.amountRaw,
  targetAmountMinimum: '0',
  targetChainId: '0x38',
  targetTokenAddress: DESTINATION_TOKEN_ADDRESS_MOCK,
};

describe('Quote Requests Utils', () => {
  const getAssetFiatRateMock = vi.mocked(getAssetFiatRate);
  const { messenger: untypedMessenger, getStrategyMock: untypedGetStrategy } =
    getMessengerMock();
  const messenger = untypedMessenger as TransactionPayControllerMessenger;
  const getStrategyMock = untypedGetStrategy as MockedFunction<
    (transaction: TransactionMeta) => TransactionPayStrategy
  >;

  /**
   * Run buildQuoteRequests with defaults.
   *
   * @param params - Params to override the defaults.
   * @returns The built quote requests.
   */
  function run(
    params: Partial<Parameters<typeof buildQuoteRequests>[0]> & {
      transactionData: TransactionData;
    },
  ): QuoteRequest[] {
    return buildQuoteRequests({
      from: FROM_MOCK,
      messenger,
      paymentToken: params.transactionData.paymentToken,
      sourceAddress: FROM_MOCK,
      transaction: TRANSACTION_MOCK,
      ...params,
    });
  }

  beforeEach(() => {
    vi.resetAllMocks();

    getAssetFiatRateMock.mockReturnValue({ fiatRate: '2.0', usdRate: '3.0' });
    getStrategyMock.mockReturnValue(TransactionPayStrategy.Across);
  });

  describe('buildQuoteRequests', () => {
    it('returns empty array if no payment token', () => {
      expect(
        run({
          transactionData: {
            isLoading: false,
            tokens: [TRANSACTION_TOKEN_MOCK],
          },
        }),
      ).toStrictEqual([]);
    });

    it('returns empty array if no tokens', () => {
      expect(
        run({
          transactionData: {
            isLoading: false,
            paymentToken: PAYMENT_TOKEN_MOCK,
            tokens: [],
          },
        }),
      ).toStrictEqual([]);
    });

    it('uses the provided payment token instead of the one in transaction data', () => {
      const result = run({
        paymentToken: { ...PAYMENT_TOKEN_MOCK, balanceRaw: '9000000' },
        transactionData: {
          isLoading: false,
          paymentToken: PAYMENT_TOKEN_MOCK,
          tokens: [TRANSACTION_TOKEN_MOCK],
        },
      });

      expect(result).toStrictEqual([
        { ...STANDARD_REQUEST_MOCK, sourceBalanceRaw: '9000000' },
      ]);
    });

    describe('getBalance', () => {
      it('is called with the transaction and transaction data when isMaxAmount is true', () => {
        const getBalance = vi.fn<GetBalanceCallback>();
        const transactionData: TransactionData = {
          isLoading: false,
          isMaxAmount: true,
          paymentToken: PAYMENT_TOKEN_MOCK,
          tokens: [TRANSACTION_TOKEN_MOCK],
        };

        run({ getBalance, transactionData });

        expect(getBalance).toHaveBeenCalledTimes(1);
        expect(getBalance).toHaveBeenCalledWith({
          transaction: TRANSACTION_MOCK,
          transactionData,
        });
      });

      it.each([
        ['standard', false, PAYMENT_TOKEN_MOCK],
        ['post-quote', true, DESTINATION_TOKEN_MOCK],
      ])(
        'is not called when isMaxAmount is false in %s flow',
        (_title, isPostQuote, paymentToken) => {
          const getBalance = vi.fn<GetBalanceCallback>();

          run({
            getBalance,
            transactionData: {
              isLoading: false,
              isPostQuote,
              paymentToken,
              tokens: [TRANSACTION_TOKEN_MOCK],
            },
          });

          expect(getBalance).not.toHaveBeenCalled();
        },
      );
    });

    describe('standard flow', () => {
      it('calculates the source amount from the payment token fiat rate', () => {
        const result = run({
          transactionData: {
            isLoading: false,
            paymentToken: PAYMENT_TOKEN_MOCK,
            tokens: [TRANSACTION_TOKEN_MOCK],
          },
        });

        expect(getAssetFiatRateMock).toHaveBeenCalledWith(
          messenger,
          PAYMENT_TOKEN_MOCK.assetId,
        );
        expect(result).toStrictEqual([STANDARD_REQUEST_MOCK]);
      });

      it('builds a request for each required token', () => {
        const secondToken: TransactionPayRequiredToken = {
          ...TRANSACTION_TOKEN_MOCK,
          address: '0x789',
          amountRaw: '1000000',
          amountUsd: '3.0',
          chainId: '0x2',
        };

        const result = run({
          transactionData: {
            isLoading: false,
            paymentToken: PAYMENT_TOKEN_MOCK,
            tokens: [TRANSACTION_TOKEN_MOCK, secondToken],
          },
        });

        expect(result).toStrictEqual([
          STANDARD_REQUEST_MOCK,
          {
            ...STANDARD_REQUEST_MOCK,
            sourceTokenAmount: '1000000',
            targetAmountMinimum: '1000000',
            targetChainId: '0x2',
            targetTokenAddress: '0x789',
          },
        ]);
      });

      it('builds the source account ID from the source address', () => {
        const result = run({
          sourceAddress: '0xdead',
          transactionData: {
            isLoading: false,
            paymentToken: PAYMENT_TOKEN_MOCK,
            tokens: [TRANSACTION_TOKEN_MOCK],
          },
        });

        expect(result[0].sourceAccountId).toBe('eip155:1:0xdead');
        expect(result[0].from).toBe(FROM_MOCK);
      });

      it('propagates atomic, paymentOverride and refundTo', () => {
        const result = run({
          transactionData: {
            atomic: true,
            isLoading: false,
            paymentOverride: PaymentOverride.MoneyAccount,
            paymentToken: PAYMENT_TOKEN_MOCK,
            refundTo: REFUND_TO_MOCK,
            tokens: [TRANSACTION_TOKEN_MOCK],
          },
        });

        expect(result).toStrictEqual([
          {
            ...STANDARD_REQUEST_MOCK,
            atomic: true,
            paymentOverride: PaymentOverride.MoneyAccount,
            refundTo: REFUND_TO_MOCK,
          },
        ]);
      });

      it('includes isTrueExactOutput when set', () => {
        const result = run({
          transactionData: {
            isLoading: false,
            isTrueExactOutput: true,
            paymentToken: PAYMENT_TOKEN_MOCK,
            tokens: [TRANSACTION_TOKEN_MOCK],
          },
        });

        expect(result).toStrictEqual([
          { ...STANDARD_REQUEST_MOCK, isTrueExactOutput: true },
        ]);
      });

      it('omits isTrueExactOutput when not set', () => {
        const result = run({
          transactionData: {
            isLoading: false,
            isTrueExactOutput: false,
            paymentToken: PAYMENT_TOKEN_MOCK,
            tokens: [TRANSACTION_TOKEN_MOCK],
          },
        });

        expect(result[0]).not.toHaveProperty('isTrueExactOutput');
      });

      it('uses zero target minimum if allowUnderMinimum is true', () => {
        const result = run({
          transactionData: {
            isLoading: false,
            paymentToken: PAYMENT_TOKEN_MOCK,
            tokens: [{ ...TRANSACTION_TOKEN_MOCK, allowUnderMinimum: true }],
          },
        });

        expect(result).toStrictEqual([
          { ...STANDARD_REQUEST_MOCK, targetAmountMinimum: '0' },
        ]);
      });

      it('returns empty array if payment token matches', () => {
        const result = run({
          transactionData: {
            isLoading: false,
            paymentToken: PAYMENT_TOKEN_MOCK,
            tokens: [
              {
                ...TRANSACTION_TOKEN_MOCK,
                address: PAYMENT_TOKEN_ADDRESS_MOCK,
                chainId: PAYMENT_TOKEN_CHAIN_ID_MOCK,
              },
            ],
          },
        });

        expect(result).toStrictEqual([]);
      });

      it('returns empty array if payment token matches with a different address case', () => {
        const result = run({
          transactionData: {
            isLoading: false,
            paymentToken: {
              ...PAYMENT_TOKEN_MOCK,
              assetId:
                'eip155:1/erc20:0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
            },
            tokens: [
              {
                ...TRANSACTION_TOKEN_MOCK,
                address: '0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed',
                chainId: PAYMENT_TOKEN_CHAIN_ID_MOCK,
              },
            ],
          },
        });

        expect(result).toStrictEqual([]);
      });

      it('returns empty array if a native payment token matches the native required token', () => {
        const result = run({
          transactionData: {
            isLoading: false,
            paymentToken: {
              ...PAYMENT_TOKEN_MOCK,
              assetId: 'eip155:1/slip44:60',
            },
            tokens: [
              {
                ...TRANSACTION_TOKEN_MOCK,
                address: '0x0000000000000000000000000000000000000000',
                chainId: PAYMENT_TOKEN_CHAIN_ID_MOCK,
              },
            ],
          },
        });

        expect(result).toStrictEqual([]);
      });

      it('builds a request if payment token matches but isQuoteRequired is true', () => {
        const result = run({
          transactionData: {
            isLoading: false,
            isQuoteRequired: true,
            paymentToken: PAYMENT_TOKEN_MOCK,
            tokens: [
              {
                ...TRANSACTION_TOKEN_MOCK,
                address: PAYMENT_TOKEN_ADDRESS_MOCK,
                chainId: PAYMENT_TOKEN_CHAIN_ID_MOCK,
              },
            ],
          },
        });

        expect(result).toHaveLength(1);
        expect(getStrategyMock).not.toHaveBeenCalled();
      });

      it('builds a request if payment token matches but hyperliquid deposit and relay strategy', () => {
        getStrategyMock.mockReturnValue(TransactionPayStrategy.Relay);

        const result = run({
          transactionData: {
            isLoading: false,
            paymentToken: ARBITRUM_USDC_PAYMENT_TOKEN_MOCK,
            tokens: [ARBITRUM_USDC_TOKEN_MOCK],
          },
        });

        expect(getStrategyMock).toHaveBeenCalledWith(TRANSACTION_MOCK);
        expect(result).toHaveLength(1);
      });

      it('builds a request if payment token matches with lowercase hyperliquid deposit address and relay strategy', () => {
        getStrategyMock.mockReturnValue(TransactionPayStrategy.Relay);

        const result = run({
          transactionData: {
            isLoading: false,
            paymentToken: ARBITRUM_USDC_PAYMENT_TOKEN_MOCK,
            tokens: [
              {
                ...ARBITRUM_USDC_TOKEN_MOCK,
                address: ARBITRUM_USDC_ADDRESS.toLowerCase() as Hex,
              },
            ],
          },
        });

        expect(result).toHaveLength(1);
      });

      it('builds a request if payment token matches but perps deposit and across strategy', () => {
        const result = run({
          transaction: {
            ...TRANSACTION_MOCK,
            txParams: {
              from: FROM_MOCK,
              to: ARBITRUM_USDC_ADDRESS,
              data: PERPS_DEPOSIT_DATA_MOCK,
            },
          },
          transactionData: {
            isLoading: false,
            paymentToken: ARBITRUM_USDC_PAYMENT_TOKEN_MOCK,
            tokens: [ARBITRUM_USDC_TOKEN_MOCK],
          },
        });

        expect(result).toHaveLength(1);
      });

      it('builds a request if payment token matches but nested perps deposit and across strategy', () => {
        const result = run({
          transaction: {
            ...TRANSACTION_MOCK,
            nestedTransactions: [
              { to: ARBITRUM_USDC_ADDRESS, data: PERPS_DEPOSIT_DATA_MOCK },
            ],
          },
          transactionData: {
            isLoading: false,
            paymentToken: ARBITRUM_USDC_PAYMENT_TOKEN_MOCK,
            tokens: [ARBITRUM_USDC_TOKEN_MOCK],
          },
        });

        expect(result).toHaveLength(1);
      });

      it('returns empty array if payment token matches hyperliquid deposit but across strategy and not perps deposit', () => {
        const result = run({
          transactionData: {
            isLoading: false,
            paymentToken: ARBITRUM_USDC_PAYMENT_TOKEN_MOCK,
            tokens: [ARBITRUM_USDC_TOKEN_MOCK],
          },
        });

        expect(result).toStrictEqual([]);
      });

      it('returns empty array if payment token matches hyperliquid deposit but other strategy', () => {
        getStrategyMock.mockReturnValue(TransactionPayStrategy.Across);

        const result = run({
          transactionData: {
            isLoading: false,
            paymentToken: ARBITRUM_USDC_PAYMENT_TOKEN_MOCK,
            tokens: [ARBITRUM_USDC_TOKEN_MOCK],
          },
        });

        expect(result).toStrictEqual([]);
      });

      it('returns empty array if skipIfBalance and has balance', () => {
        const result = run({
          transactionData: {
            isLoading: false,
            paymentToken: PAYMENT_TOKEN_MOCK,
            tokens: [{ ...TRANSACTION_TOKEN_MOCK, skipIfBalance: true }],
          },
        });

        expect(result).toStrictEqual([]);
      });

      it('builds a request if skipIfBalance and insufficient balance', () => {
        const result = run({
          transactionData: {
            isLoading: false,
            paymentToken: PAYMENT_TOKEN_MOCK,
            tokens: [
              {
                ...TRANSACTION_TOKEN_MOCK,
                balanceRaw: '499999',
                skipIfBalance: true,
              },
            ],
          },
        });

        expect(result).toStrictEqual([STANDARD_REQUEST_MOCK]);
      });

      it('returns empty array if no payment token fiat rate', () => {
        getAssetFiatRateMock.mockReturnValue(undefined);

        const result = run({
          transactionData: {
            isLoading: false,
            paymentToken: PAYMENT_TOKEN_MOCK,
            tokens: [TRANSACTION_TOKEN_MOCK],
          },
        });

        expect(result).toStrictEqual([]);
      });

      it('returns empty array if zero amount', () => {
        const result = run({
          transactionData: {
            isLoading: false,
            paymentToken: PAYMENT_TOKEN_MOCK,
            tokens: [{ ...TRANSACTION_TOKEN_MOCK, amountRaw: '0' }],
          },
        });

        expect(result).toStrictEqual([]);
      });

      it('uses payment token balance if isMaxAmount is true', () => {
        const result = run({
          transactionData: {
            isLoading: false,
            isMaxAmount: true,
            paymentToken: PAYMENT_TOKEN_MOCK,
            tokens: [TRANSACTION_TOKEN_MOCK],
          },
        });

        expect(result).toStrictEqual([
          {
            ...STANDARD_REQUEST_MOCK,
            isMaxAmount: true,
            sourceTokenAmount: PAYMENT_TOKEN_MOCK.balanceRaw,
          },
        ]);
      });

      it('uses getBalance override if isMaxAmount is true', () => {
        const getBalance = vi.fn().mockReturnValue({ balanceRaw: '9900000' });

        const result = run({
          getBalance,
          transactionData: {
            isLoading: false,
            isMaxAmount: true,
            paymentToken: PAYMENT_TOKEN_MOCK,
            tokens: [TRANSACTION_TOKEN_MOCK],
          },
        });

        expect(result).toStrictEqual([
          {
            ...STANDARD_REQUEST_MOCK,
            isMaxAmount: true,
            sourceTokenAmount: '9900000',
          },
        ]);
      });

      it('falls back to payment token balance when getBalance returns undefined', () => {
        const getBalance = vi.fn().mockReturnValue(undefined);

        const result = run({
          getBalance,
          transactionData: {
            isLoading: false,
            isMaxAmount: true,
            paymentToken: PAYMENT_TOKEN_MOCK,
            tokens: [TRANSACTION_TOKEN_MOCK],
          },
        });

        expect(getBalance).toHaveBeenCalled();
        expect(result).toStrictEqual([
          {
            ...STANDARD_REQUEST_MOCK,
            isMaxAmount: true,
            sourceTokenAmount: PAYMENT_TOKEN_MOCK.balanceRaw,
          },
        ]);
      });

      it('ignores getBalance when isMaxAmount is false', () => {
        const getBalance = vi.fn().mockReturnValue({ balanceRaw: '9900000' });

        const result = run({
          getBalance,
          transactionData: {
            isLoading: false,
            paymentToken: PAYMENT_TOKEN_MOCK,
            tokens: [TRANSACTION_TOKEN_MOCK],
          },
        });

        expect(result).toStrictEqual([STANDARD_REQUEST_MOCK]);
      });

      describe('payment override', () => {
        const MONEY_ACCOUNT_PAYMENT_TOKEN_MOCK: TransactionPaymentToken = {
          ...PAYMENT_TOKEN_MOCK,
          balanceHuman: '0.62',
          balanceRaw: '620000',
          balanceUsd: '0.62',
        };

        const MONEY_ACCOUNT_TRANSACTION_DATA: TransactionData = {
          isLoading: false,
          isMaxAmount: true,
          paymentOverride: PaymentOverride.MoneyAccount,
          paymentToken: MONEY_ACCOUNT_PAYMENT_TOKEN_MOCK,
          tokens: [TRANSACTION_TOKEN_MOCK],
        };

        const MONEY_ACCOUNT_REQUEST_MOCK: QuoteRequest = {
          ...STANDARD_REQUEST_MOCK,
          isMaxAmount: true,
          paymentOverride: PaymentOverride.MoneyAccount,
          sourceBalanceRaw: '620000',
        };

        it('uses getBalance override for MoneyAccount max', () => {
          const getBalance = vi.fn().mockReturnValue({ balanceRaw: '9900000' });

          const result = run({
            getBalance,
            transactionData: MONEY_ACCOUNT_TRANSACTION_DATA,
          });

          expect(result).toStrictEqual([
            { ...MONEY_ACCOUNT_REQUEST_MOCK, sourceTokenAmount: '9900000' },
          ]);
        });

        it('uses the payment token balance on max when getBalance is not provided', () => {
          const result = run({
            transactionData: MONEY_ACCOUNT_TRANSACTION_DATA,
          });

          expect(result).toStrictEqual([
            { ...MONEY_ACCOUNT_REQUEST_MOCK, sourceTokenAmount: '620000' },
          ]);
        });

        it('falls back to the payment token balance when getBalance returns undefined for MoneyAccount max', () => {
          const getBalance = vi.fn().mockReturnValue(undefined);

          const result = run({
            getBalance,
            transactionData: MONEY_ACCOUNT_TRANSACTION_DATA,
          });

          expect(getBalance).toHaveBeenCalled();
          expect(result).toStrictEqual([
            { ...MONEY_ACCOUNT_REQUEST_MOCK, sourceTokenAmount: '620000' },
          ]);
        });
      });
    });

    describe('non-EVM payment token', () => {
      const NON_EVM_REQUEST_MOCK: QuoteRequest = {
        ...STANDARD_REQUEST_MOCK,
        sourceAccountId: `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp:${SOLANA_ADDRESS_MOCK}`,
        sourceAssetId: NON_EVM_PAYMENT_TOKEN_MOCK.assetId,
        sourceBalanceRaw: NON_EVM_PAYMENT_TOKEN_MOCK.balanceRaw,
        sourceTokenAmount: '60000000',
      };

      beforeEach(() => {
        getAssetFiatRateMock.mockReturnValue({
          fiatRate: '85',
          usdRate: '100',
        });
      });

      it('builds requests with the CAIP source asset and account', () => {
        const result = run({
          sourceAddress: SOLANA_ADDRESS_MOCK,
          transactionData: {
            isLoading: false,
            paymentToken: NON_EVM_PAYMENT_TOKEN_MOCK,
            tokens: [TRANSACTION_TOKEN_MOCK],
          },
        });

        expect(getAssetFiatRateMock).toHaveBeenCalledWith(
          messenger,
          NON_EVM_PAYMENT_TOKEN_MOCK.assetId,
        );
        expect(result).toStrictEqual([NON_EVM_REQUEST_MOCK]);
      });

      it('uses the payment token balance if isMaxAmount is true', () => {
        const result = run({
          sourceAddress: SOLANA_ADDRESS_MOCK,
          transactionData: {
            isLoading: false,
            isMaxAmount: true,
            paymentToken: NON_EVM_PAYMENT_TOKEN_MOCK,
            tokens: [TRANSACTION_TOKEN_MOCK],
          },
        });

        expect(result).toStrictEqual([
          {
            ...NON_EVM_REQUEST_MOCK,
            isMaxAmount: true,
            sourceTokenAmount: NON_EVM_PAYMENT_TOKEN_MOCK.balanceRaw,
          },
        ]);
      });

      it('returns empty array if no asset fiat rate', () => {
        getAssetFiatRateMock.mockReturnValue(undefined);

        const result = run({
          sourceAddress: SOLANA_ADDRESS_MOCK,
          transactionData: {
            isLoading: false,
            paymentToken: NON_EVM_PAYMENT_TOKEN_MOCK,
            tokens: [TRANSACTION_TOKEN_MOCK],
          },
        });

        expect(result).toStrictEqual([]);
      });

      it('returns empty array in post-quote flows', () => {
        const result = run({
          transactionData: {
            isLoading: false,
            isPostQuote: true,
            paymentToken: NON_EVM_PAYMENT_TOKEN_MOCK,
            tokens: [TRANSACTION_TOKEN_MOCK],
          },
        });

        expect(result).toStrictEqual([]);
      });
    });

    describe('post-quote (withdrawal) flow', () => {
      const POST_QUOTE_TRANSACTION_DATA: TransactionData = {
        isLoading: false,
        isPostQuote: true,
        paymentToken: DESTINATION_TOKEN_MOCK,
        tokens: [TRANSACTION_TOKEN_MOCK],
      };

      it('builds request with required token as source and payment token as target', () => {
        const result = run({ transactionData: POST_QUOTE_TRANSACTION_DATA });

        expect(result).toStrictEqual([POST_QUOTE_REQUEST_MOCK]);
        expect(getAssetFiatRateMock).not.toHaveBeenCalled();
      });

      it('builds source account ID from the from address', () => {
        const result = run({
          sourceAddress: '0xdead',
          transactionData: POST_QUOTE_TRANSACTION_DATA,
        });

        expect(result[0].sourceAccountId).toBe(`eip155:1:${FROM_MOCK}`);
      });

      it('includes the account override', () => {
        const result = run({
          accountOverride: ACCOUNT_OVERRIDE_MOCK,
          transactionData: POST_QUOTE_TRANSACTION_DATA,
        });

        expect(result).toStrictEqual([
          {
            ...POST_QUOTE_REQUEST_MOCK,
            accountOverride: ACCOUNT_OVERRIDE_MOCK,
          },
        ]);
      });

      it('propagates atomic, refundTo, paymentOverride and source flags', () => {
        const result = run({
          transactionData: {
            ...POST_QUOTE_TRANSACTION_DATA,
            atomic: true,
            isHyperliquidSource: true,
            isPolymarketDepositWallet: true,
            paymentOverride: PaymentOverride.MoneyAccount,
            refundTo: REFUND_TO_MOCK,
          },
        });

        expect(result).toStrictEqual([
          {
            ...POST_QUOTE_REQUEST_MOCK,
            atomic: true,
            isHyperliquidSource: true,
            isPolymarketDepositWallet: true,
            paymentOverride: PaymentOverride.MoneyAccount,
            refundTo: REFUND_TO_MOCK,
          },
        ]);
      });

      it('does not include isTrueExactOutput', () => {
        const result = run({
          transactionData: {
            ...POST_QUOTE_TRANSACTION_DATA,
            isTrueExactOutput: true,
          },
        });

        expect(result[0]).not.toHaveProperty('isTrueExactOutput');
      });

      it('uses the first valid required token as the source', () => {
        const result = run({
          transactionData: {
            ...POST_QUOTE_TRANSACTION_DATA,
            tokens: [
              { ...TRANSACTION_TOKEN_MOCK, skipIfBalance: true },
              TRANSACTION_TOKEN_MOCK,
              { ...TRANSACTION_TOKEN_MOCK, address: '0x789' },
            ],
          },
        });

        expect(result).toStrictEqual([POST_QUOTE_REQUEST_MOCK]);
      });

      it('returns empty array for skipIfBalance tokens', () => {
        const result = run({
          transactionData: {
            ...POST_QUOTE_TRANSACTION_DATA,
            tokens: [{ ...TRANSACTION_TOKEN_MOCK, skipIfBalance: true }],
          },
        });

        expect(result).toStrictEqual([]);
      });

      it('returns empty array if no payment token', () => {
        const result = run({
          transactionData: {
            ...POST_QUOTE_TRANSACTION_DATA,
            paymentToken: undefined,
          },
        });

        expect(result).toStrictEqual([]);
      });

      it('returns empty array for zero amount tokens', () => {
        const result = run({
          transactionData: {
            ...POST_QUOTE_TRANSACTION_DATA,
            tokens: [{ ...TRANSACTION_TOKEN_MOCK, amountRaw: '0' }],
          },
        });

        expect(result).toStrictEqual([]);
      });

      it('returns empty array for zero amount tokens with a synthetic source if not max', () => {
        const result = run({
          transactionData: {
            ...POST_QUOTE_TRANSACTION_DATA,
            isHyperliquidSource: true,
            tokens: [{ ...TRANSACTION_TOKEN_MOCK, amountRaw: '0' }],
          },
        });

        expect(result).toStrictEqual([]);
      });

      it('returns empty array for same token on same chain', () => {
        const result = run({
          transactionData: {
            ...POST_QUOTE_TRANSACTION_DATA,
            tokens: [
              {
                ...TRANSACTION_TOKEN_MOCK,
                address: DESTINATION_TOKEN_ADDRESS_MOCK,
                chainId: '0x38',
              },
            ],
          },
        });

        expect(result).toStrictEqual([]);
      });

      it('returns empty array for same token on same chain when isHyperliquidSource is false', () => {
        const result = run({
          transactionData: {
            ...POST_QUOTE_TRANSACTION_DATA,
            isHyperliquidSource: false,
            tokens: [
              {
                ...TRANSACTION_TOKEN_MOCK,
                address: DESTINATION_TOKEN_ADDRESS_MOCK,
                chainId: '0x38',
              },
            ],
          },
        });

        expect(result).toStrictEqual([]);
      });

      it('returns empty array for same token on same chain with a payment override', () => {
        const result = run({
          transactionData: {
            ...POST_QUOTE_TRANSACTION_DATA,
            paymentOverride: PaymentOverride.MoneyAccount,
            tokens: [
              {
                ...TRANSACTION_TOKEN_MOCK,
                address: DESTINATION_TOKEN_ADDRESS_MOCK,
                chainId: '0x38',
              },
            ],
          },
        });

        expect(result).toStrictEqual([]);
      });

      it.each([
        ['isHyperliquidSource', { isHyperliquidSource: true }],
        ['isPolymarketDepositWallet', { isPolymarketDepositWallet: true }],
      ] as const)(
        'builds request for same token on same chain when %s is true',
        (_label, sourceFlags) => {
          const result = run({
            transactionData: {
              ...POST_QUOTE_TRANSACTION_DATA,
              ...sourceFlags,
              paymentToken: {
                ...DESTINATION_TOKEN_MOCK,
                assetId: `eip155:42161/erc20:${ARBITRUM_USDC_ADDRESS}`,
                decimals: 6,
                symbol: 'USDC',
              },
              tokens: [ARBITRUM_USDC_TOKEN_MOCK],
            },
          });

          expect(result).toStrictEqual([
            {
              ...POST_QUOTE_REQUEST_MOCK,
              ...sourceFlags,
              sourceAccountId: `eip155:42161:${FROM_MOCK}`,
              sourceAssetId: `eip155:42161/erc20:${ARBITRUM_USDC_ADDRESS}`,
              targetChainId: CHAIN_ID_ARBITRUM,
              targetTokenAddress: ARBITRUM_USDC_ADDRESS,
            },
          ]);
        },
      );

      it('uses token balance when isMaxAmount is true', () => {
        const result = run({
          transactionData: {
            ...POST_QUOTE_TRANSACTION_DATA,
            isMaxAmount: true,
            tokens: [{ ...TRANSACTION_TOKEN_MOCK, amountRaw: '2000000' }],
          },
        });

        expect(result).toStrictEqual([
          {
            ...POST_QUOTE_REQUEST_MOCK,
            isMaxAmount: true,
            sourceBalanceRaw: TRANSACTION_TOKEN_MOCK.balanceRaw,
            sourceTokenAmount: TRANSACTION_TOKEN_MOCK.balanceRaw,
          },
        ]);
      });

      it('uses getBalance override when isMaxAmount is true', () => {
        const getBalance = vi.fn().mockReturnValue({ balanceRaw: '5500000' });

        const result = run({
          getBalance,
          transactionData: {
            ...POST_QUOTE_TRANSACTION_DATA,
            isMaxAmount: true,
            tokens: [{ ...TRANSACTION_TOKEN_MOCK, amountRaw: '6000000' }],
          },
        });

        expect(result).toStrictEqual([
          {
            ...POST_QUOTE_REQUEST_MOCK,
            isMaxAmount: true,
            sourceBalanceRaw: '5500000',
            sourceTokenAmount: '5500000',
          },
        ]);
      });

      it('caps the max source amount to the amount the transaction funds', () => {
        const getBalance = vi.fn().mockReturnValue({ balanceRaw: '21046127' });

        const result = run({
          getBalance,
          transactionData: {
            ...POST_QUOTE_TRANSACTION_DATA,
            isMaxAmount: true,
            tokens: [
              {
                ...TRANSACTION_TOKEN_MOCK,
                amountHuman: '21.040001',
                amountRaw: '21040001',
              },
            ],
          },
        });

        expect(result).toStrictEqual([
          {
            ...POST_QUOTE_REQUEST_MOCK,
            isMaxAmount: true,
            sourceBalanceRaw: '21046127',
            sourceTokenAmount: '21040001',
          },
        ]);
      });

      it('uses the balance on max when the transaction funds at least the balance', () => {
        const getBalance = vi.fn().mockReturnValue({ balanceRaw: '21040001' });

        const result = run({
          getBalance,
          transactionData: {
            ...POST_QUOTE_TRANSACTION_DATA,
            isMaxAmount: true,
            tokens: [
              {
                ...TRANSACTION_TOKEN_MOCK,
                amountHuman: '21.046127',
                amountRaw: '21046127',
              },
            ],
          },
        });

        expect(result).toStrictEqual([
          {
            ...POST_QUOTE_REQUEST_MOCK,
            isMaxAmount: true,
            sourceBalanceRaw: '21040001',
            sourceTokenAmount: '21040001',
          },
        ]);
      });

      it('returns empty array on max when the transaction has no encoded amount', () => {
        const getBalance = vi.fn().mockReturnValue({ balanceRaw: '21046127' });

        const result = run({
          getBalance,
          transactionData: {
            ...POST_QUOTE_TRANSACTION_DATA,
            isMaxAmount: true,
            tokens: [{ ...TRANSACTION_TOKEN_MOCK, amountRaw: '0' }],
          },
        });

        expect(result).toStrictEqual([]);
      });

      it.each([
        ['a HyperLiquid source', { isHyperliquidSource: true }],
        [
          'a Polymarket deposit wallet source',
          { isPolymarketDepositWallet: true },
        ],
        [
          'a payment override',
          { paymentOverride: PaymentOverride.MoneyAccount },
        ],
      ] as const)(
        'uses the balance on max when %s has no encoded amount',
        (_label, sourceFlags) => {
          const getBalance = vi
            .fn()
            .mockReturnValue({ balanceRaw: '21046127' });

          const result = run({
            getBalance,
            transactionData: {
              ...POST_QUOTE_TRANSACTION_DATA,
              ...sourceFlags,
              isMaxAmount: true,
              tokens: [{ ...TRANSACTION_TOKEN_MOCK, amountRaw: '0' }],
            },
          });

          expect(result).toStrictEqual([
            {
              ...POST_QUOTE_REQUEST_MOCK,
              ...sourceFlags,
              isMaxAmount: true,
              sourceBalanceRaw: '21046127',
              sourceTokenAmount: '21046127',
            },
          ]);
        },
      );

      it.each([
        ['a HyperLiquid source', { isHyperliquidSource: true }],
        [
          'a Polymarket deposit wallet source',
          { isPolymarketDepositWallet: true },
        ],
        [
          'a payment override',
          { paymentOverride: PaymentOverride.MoneyAccount },
        ],
      ] as const)(
        'does not cap the max source amount for %s',
        (_label, sourceFlags) => {
          const getBalance = vi
            .fn()
            .mockReturnValue({ balanceRaw: '21046127' });

          const result = run({
            getBalance,
            transactionData: {
              ...POST_QUOTE_TRANSACTION_DATA,
              ...sourceFlags,
              isMaxAmount: true,
              tokens: [{ ...TRANSACTION_TOKEN_MOCK, amountRaw: '21040001' }],
            },
          });

          expect(result).toStrictEqual([
            {
              ...POST_QUOTE_REQUEST_MOCK,
              ...sourceFlags,
              isMaxAmount: true,
              sourceBalanceRaw: '21046127',
              sourceTokenAmount: '21046127',
            },
          ]);
        },
      );
    });
  });
});
