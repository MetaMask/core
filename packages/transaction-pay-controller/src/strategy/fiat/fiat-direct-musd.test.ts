import type { Quote as RampsQuote } from '@metamask/ramps-controller';
import type { TransactionMeta } from '@metamask/transaction-controller';
import { TransactionType } from '@metamask/transaction-controller';
import type { Hex } from '@metamask/utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';

import { mockModuleExcept } from '../../../tests/mock-module-except.js';
import { TransactionPayStrategy } from '../../constants.js';
import type {
  PayStrategyGetQuotesRequest,
  TransactionFiatPayment,
  TransactionPayRequiredToken,
  TransactionPayQuote,
} from '../../types.js';
import { buildCaipAssetType, getTokenInfo } from '../../utils/token.js';
import { getTransaction } from '../../utils/transaction.js';
import { DEFAULT_FIAT_CURRENCY, MUSD_MONAD_FIAT_ASSET } from './constants.js';
import {
  getDirectMusdFiatQuote,
  isDirectMusdMoneyAccountQuote,
} from './fiat-direct-musd.js';

vi.mock(import('../../utils/token.js'), async (importOriginal) =>
  mockModuleExcept(await importOriginal(), [
    'getEvmQuoteSource',
    'getEvmRequiredToken',
  ]),
);
vi.mock(import('../../utils/transaction.js'));

const TRANSACTION_ID_MOCK = 'tx-id';
const MONEY_ACCOUNT_ADDRESS_MOCK =
  '0x1111111111111111111111111111111111111111' as Hex;
const MUSD_CAIP_ASSET_ID_MOCK =
  'eip155:143/erc20:0xaca92e438df0b2401ff60da7e4337b687a2435da';
const REQUIRED_TOKEN_ADDRESS_MOCK =
  '0x2222222222222222222222222222222222222222' as Hex;

const RAMPS_QUOTE_MOCK: RampsQuote = {
  provider: '/providers/transak-native-staging',
  quote: {
    amountIn: 10,
    amountOut: 5,
    networkFee: 0.2,
    paymentMethod: '/payments/debit-credit-card',
    providerFee: 0.5,
  },
};

const REQUIRED_TOKEN_MOCK: TransactionPayRequiredToken = {
  allowUnderMinimum: false,
  amountFiat: '10',
  amountHuman: '10',
  amountRaw: '10000000',
  amountUsd: '10',
  assetId: `eip155:143/erc20:${REQUIRED_TOKEN_ADDRESS_MOCK}`,
  balanceFiat: '0',
  balanceHuman: '0',
  balanceRaw: '0',
  balanceUsd: '0',
  decimals: 6,
  skipIfBalance: false,
  symbol: 'MUSD',
};

const TRANSACTION_MOCK = {
  id: TRANSACTION_ID_MOCK,
  nestedTransactions: [
    { data: '0xoldApprove' as Hex, to: '0xapprove' as Hex },
    { data: '0xoldDeposit' as Hex, to: '0xdeposit' as Hex },
  ],
  requiredAssets: [{ amount: '0x0' }],
  txParams: { from: MONEY_ACCOUNT_ADDRESS_MOCK },
  type: TransactionType.batch,
} as unknown as TransactionMeta;

function getQuotesMessenger({
  quote = RAMPS_QUOTE_MOCK,
  quoteError,
  returnsQuote = true,
}: {
  quote?: RampsQuote;
  quoteError?: Error;
  returnsQuote?: boolean;
} = {}): {
  callMock: Mock;
  messenger: PayStrategyGetQuotesRequest['messenger'];
} {
  const callMock = vi.fn(
    (action: string, request?: Record<string, unknown>) => {
      // `getRampsQuote` calls `RampsController:getQuoteWithFees`, which returns
      // the single best quote with fees already reconciled to the resolved
      // provider (the native lookup and split now live in `RampsController`).
      if (action === 'RampsController:getQuoteWithFees') {
        if (quoteError) {
          throw quoteError;
        }

        return returnsQuote ? quote : undefined;
      }

      if (action === 'TransactionPayController:updateFiatPayment') {
        const { callback } = request as unknown as {
          callback: (fiatPayment: TransactionFiatPayment) => void;
        };
        const fiatPayment: TransactionFiatPayment = {};

        callback(fiatPayment);

        return;
      }

      throw new Error(`Unexpected action: ${action}`);
    },
  );

  return {
    callMock,
    messenger: {
      call: callMock,
    } as unknown as PayStrategyGetQuotesRequest['messenger'],
  };
}

describe('fiat-direct-musd', () => {
  const buildCaipAssetTypeMock = vi.mocked(buildCaipAssetType);
  const getTokenInfoMock = vi.mocked(getTokenInfo);
  const getTransactionMock = vi.mocked(getTransaction);

  beforeEach(() => {
    vi.resetAllMocks();

    buildCaipAssetTypeMock.mockReturnValue(MUSD_CAIP_ASSET_ID_MOCK);
    getTokenInfoMock.mockReturnValue({ decimals: 6 } as never);
    getTransactionMock.mockReturnValue(TRANSACTION_MOCK);
  });

  describe('isDirectMusdMoneyAccountQuote', () => {
    it('returns true when quote request has the direct mUSD marker', () => {
      const quote = {
        request: { isDirectMusdMoneyAccount: true },
      } as TransactionPayQuote<unknown>;

      expect(isDirectMusdMoneyAccountQuote(quote)).toBe(true);
    });

    it('returns false when quote is missing or unmarked', () => {
      expect(isDirectMusdMoneyAccountQuote(undefined)).toBe(false);
      expect(
        isDirectMusdMoneyAccountQuote({
          request: {},
        } as TransactionPayQuote<unknown>),
      ).toBe(false);
    });
  });

  describe('getDirectMusdFiatQuote', () => {
    it('returns a direct pure-fiat mUSD quote when quote succeeds', async () => {
      const { callMock, messenger } = getQuotesMessenger();

      const result = await getDirectMusdFiatQuote({
        amountFiat: '10',
        fiatPaymentMethod: '/payments/debit-credit-card',
        messenger,
        moneyAccountAddress: MONEY_ACCOUNT_ADDRESS_MOCK,
        requiredToken: REQUIRED_TOKEN_MOCK,
        transactionId: TRANSACTION_ID_MOCK,
      });

      expect(callMock).toHaveBeenNthCalledWith(
        1,
        'RampsController:getQuoteWithFees',
        {
          amount: 10,
          assetId: MUSD_CAIP_ASSET_ID_MOCK,
          autoSelectProvider: true,
          fiat: DEFAULT_FIAT_CURRENCY,
          isFeeExcludedFromFiat: true,
          paymentMethods: ['/payments/debit-credit-card'],
          restrictToKnownOrNativeProviders: true,
          walletAddress: MONEY_ACCOUNT_ADDRESS_MOCK,
        },
      );
      expect(callMock).toHaveBeenCalledWith(
        'TransactionPayController:updateFiatPayment',
        expect.objectContaining({ transactionId: TRANSACTION_ID_MOCK }),
      );
      expect(result).toStrictEqual(
        expect.objectContaining({
          areFeesIncludedInSourceAmount: false,
          fees: expect.objectContaining({
            metaMask: { fiat: '0', usd: '0' },
            provider: { fiat: '0.5', usd: '0.5' },
            providerFiat: { fiat: '0.7', usd: '0.7' },
            sourceNetwork: {
              estimate: { fiat: '0.2', human: '0', raw: '0', usd: '0.2' },
              max: { fiat: '0.2', human: '0', raw: '0', usd: '0.2' },
            },
            targetNetwork: { fiat: '0', usd: '0' },
          }),
          original: { rampsQuote: RAMPS_QUOTE_MOCK, relayQuote: undefined },
          request: expect.objectContaining({
            from: MONEY_ACCOUNT_ADDRESS_MOCK,
            isDirectMusdMoneyAccount: true,
            recipient: MONEY_ACCOUNT_ADDRESS_MOCK,
            sourceAccountId: `eip155:143:${MONEY_ACCOUNT_ADDRESS_MOCK}`,
            sourceAssetId: MUSD_CAIP_ASSET_ID_MOCK,
            sourceBalanceRaw: '5000000',
            sourceTokenAmount: '5000000',
            targetAmountMinimum: '5000000',
            targetChainId: MUSD_MONAD_FIAT_ASSET.chainId,
            targetTokenAddress: REQUIRED_TOKEN_ADDRESS_MOCK,
          }),
          sourceAmount: { fiat: '10', human: '5', raw: '5000000', usd: '10' },
          strategy: TransactionPayStrategy.Fiat,
          // No `amountOutInFiat` on the mock quote, so the fiat target falls
          // back to the entered amount (not the crypto `amountOut`).
          targetAmount: { fiat: '10', usd: '10' },
        }),
      );
    });

    it('maps the reconciled provider and network fees into the fee buckets', async () => {
      // `getQuoteWithFees` reconciles a Transak Native quote into a split that
      // keeps the network line populated (e.g. native total 0.9 split into a
      // 0.85 provider fee and a 0.05 network fee). Direct mUSD maps both buckets
      // straight through.
      const { messenger } = getQuotesMessenger({
        quote: {
          ...RAMPS_QUOTE_MOCK,
          quote: {
            ...RAMPS_QUOTE_MOCK.quote,
            networkFee: 0.05,
            providerFee: 0.85,
          },
        },
      });

      const result = await getDirectMusdFiatQuote({
        amountFiat: '10',
        fiatPaymentMethod: '/payments/debit-credit-card',
        messenger,
        moneyAccountAddress: MONEY_ACCOUNT_ADDRESS_MOCK,
        requiredToken: REQUIRED_TOKEN_MOCK,
        transactionId: TRANSACTION_ID_MOCK,
      });

      expect(result).toStrictEqual(
        expect.objectContaining({
          fees: expect.objectContaining({
            provider: { fiat: '0.85', usd: '0.85' },
            providerFiat: { fiat: '0.9', usd: '0.9' },
            sourceNetwork: {
              estimate: { fiat: '0.05', human: '0', raw: '0', usd: '0.05' },
              max: { fiat: '0.05', human: '0', raw: '0', usd: '0.05' },
            },
          }),
        }),
      );
    });

    it('treats unusable ramps fees as zero', async () => {
      const { messenger } = getQuotesMessenger({
        quote: {
          ...RAMPS_QUOTE_MOCK,
          quote: {
            ...RAMPS_QUOTE_MOCK.quote,
            networkFee: -1,
            providerFee: -1,
          },
        },
      });

      const result = await getDirectMusdFiatQuote({
        amountFiat: '10',
        fiatPaymentMethod: '/payments/debit-credit-card',
        messenger,
        moneyAccountAddress: MONEY_ACCOUNT_ADDRESS_MOCK,
        requiredToken: REQUIRED_TOKEN_MOCK,
        transactionId: TRANSACTION_ID_MOCK,
      });

      expect(result).toStrictEqual(
        expect.objectContaining({
          fees: expect.objectContaining({
            provider: { fiat: '0', usd: '0' },
            providerFiat: { fiat: '0', usd: '0' },
          }),
        }),
      );
    });

    it('keeps $15 charged while valuing received mUSD at $14.30', async () => {
      const fiatQuote: RampsQuote = {
        ...RAMPS_QUOTE_MOCK,
        quote: {
          ...RAMPS_QUOTE_MOCK.quote,
          amountIn: 15,
          amountOut: 14.25,
          amountOutInFiat: 14.3,
        },
      };
      const { messenger } = getQuotesMessenger({ quote: fiatQuote });

      const result = await getDirectMusdFiatQuote({
        amountFiat: '15',
        fiatPaymentMethod: '/payments/debit-credit-card',
        messenger,
        moneyAccountAddress: MONEY_ACCOUNT_ADDRESS_MOCK,
        requiredToken: REQUIRED_TOKEN_MOCK,
        transactionId: TRANSACTION_ID_MOCK,
      });

      expect(result?.sourceAmount.fiat).toBe('15');
      expect(result?.targetAmount).toStrictEqual({
        fiat: '14.3',
        usd: '14.3',
      });
    });

    it('uses the entered fiat amount when amountOutInFiat is unavailable', async () => {
      // `amountOut` is a crypto amount, so it must not be used as the fiat
      // target. The entered fiat amount is the correct fallback.
      const fiatQuote: RampsQuote = {
        ...RAMPS_QUOTE_MOCK,
        quote: {
          ...RAMPS_QUOTE_MOCK.quote,
          amountIn: 15,
          amountOut: 14.3,
        },
      };
      const { messenger } = getQuotesMessenger({ quote: fiatQuote });

      const result = await getDirectMusdFiatQuote({
        amountFiat: '15',
        fiatPaymentMethod: '/payments/apple-pay',
        messenger,
        moneyAccountAddress: MONEY_ACCOUNT_ADDRESS_MOCK,
        requiredToken: REQUIRED_TOKEN_MOCK,
        transactionId: TRANSACTION_ID_MOCK,
      });

      expect(result?.targetAmount).toStrictEqual({
        fiat: '15',
        usd: '15',
      });
    });

    it('requests the accepted Apple Pay payment method', async () => {
      const { callMock, messenger } = getQuotesMessenger();

      await getDirectMusdFiatQuote({
        amountFiat: '15',
        fiatPaymentMethod: '/payments/apple-pay',
        messenger,
        moneyAccountAddress: MONEY_ACCOUNT_ADDRESS_MOCK,
        requiredToken: REQUIRED_TOKEN_MOCK,
        transactionId: TRANSACTION_ID_MOCK,
      });

      expect(callMock).toHaveBeenNthCalledWith(
        1,
        'RampsController:getQuoteWithFees',
        {
          amount: 15,
          assetId: MUSD_CAIP_ASSET_ID_MOCK,
          autoSelectProvider: true,
          fiat: DEFAULT_FIAT_CURRENCY,
          isFeeExcludedFromFiat: true,
          paymentMethods: ['/payments/apple-pay'],
          restrictToKnownOrNativeProviders: true,
          walletAddress: MONEY_ACCOUNT_ADDRESS_MOCK,
        },
      );
    });

    it('returns undefined when ramps returns no mUSD provider', async () => {
      const { callMock, messenger } = getQuotesMessenger({
        returnsQuote: false,
      });

      const result = await getDirectMusdFiatQuote({
        amountFiat: '10',
        fiatPaymentMethod: '/payments/debit-credit-card',
        messenger,
        moneyAccountAddress: MONEY_ACCOUNT_ADDRESS_MOCK,
        requiredToken: REQUIRED_TOKEN_MOCK,
        transactionId: TRANSACTION_ID_MOCK,
      });

      expect(result).toBeUndefined();
      expect(callMock).toHaveBeenCalledTimes(1);
    });

    it('returns undefined when ramps quote throws', async () => {
      const { callMock, messenger } = getQuotesMessenger({
        quoteError: new Error('Network error'),
      });

      const result = await getDirectMusdFiatQuote({
        amountFiat: '10',
        fiatPaymentMethod: '/payments/debit-credit-card',
        messenger,
        moneyAccountAddress: MONEY_ACCOUNT_ADDRESS_MOCK,
        requiredToken: REQUIRED_TOKEN_MOCK,
        transactionId: TRANSACTION_ID_MOCK,
      });

      expect(result).toBeUndefined();
      expect(callMock).toHaveBeenCalledTimes(1);
    });

    it('returns undefined when mUSD token info cannot be resolved', async () => {
      const { messenger } = getQuotesMessenger();

      getTokenInfoMock.mockReturnValue(undefined);

      const result = await getDirectMusdFiatQuote({
        amountFiat: '10',
        fiatPaymentMethod: '/payments/debit-credit-card',
        messenger,
        moneyAccountAddress: MONEY_ACCOUNT_ADDRESS_MOCK,
        requiredToken: REQUIRED_TOKEN_MOCK,
        transactionId: TRANSACTION_ID_MOCK,
      });

      expect(result).toBeUndefined();
    });

    it('sets provider fees to zero when ramps provider fees are missing', async () => {
      const quoteWithoutFees: RampsQuote = {
        provider: '/providers/transak-native-staging',
        quote: {
          amountIn: 10,
          amountOut: 5,
          paymentMethod: '/payments/debit-credit-card',
        },
      };
      const { messenger } = getQuotesMessenger({ quote: quoteWithoutFees });

      const result = await getDirectMusdFiatQuote({
        amountFiat: '10',
        fiatPaymentMethod: '/payments/debit-credit-card',
        messenger,
        moneyAccountAddress: MONEY_ACCOUNT_ADDRESS_MOCK,
        requiredToken: REQUIRED_TOKEN_MOCK,
        transactionId: TRANSACTION_ID_MOCK,
      });

      expect(result?.fees.provider).toStrictEqual({ fiat: '0', usd: '0' });
      expect(result?.fees.providerFiat).toStrictEqual({
        fiat: '0',
        usd: '0',
      });
    });
  });
});
