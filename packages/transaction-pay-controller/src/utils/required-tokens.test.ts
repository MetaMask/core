import type { TransactionMeta } from '@metamask/transaction-controller';
import type { Hex } from '@metamask/utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { toHex } from '../../../controller-utils/src/index.js';
import type { TransactionPayControllerMessenger } from '../types.js';
import { parseRequiredTokens } from './required-tokens.js';
import {
  getAssetFiatRate,
  getAssetInfo,
  getTokenBalance,
  getTokenFiatRate,
  getTokenInfo,
} from './token.js';

vi.mock(import('./token.js'), async (importOriginal) => ({
  ...(await importOriginal()),
  getAssetFiatRate: vi.fn(),
  getAssetInfo: vi.fn(),
  getTokenBalance: vi.fn(),
  getTokenFiatRate: vi.fn(),
  getTokenInfo: vi.fn(),
}));

const TRANSACTION_META_MOCK = {
  chainId: '0x1' as Hex,
  txParams: {
    data: '0xa9059cbb0000000000000000000000005a52e96bacdabb82fd05763e25335261b270efcb000000000000000000000000000000000000000000000000000000000001E240',
    gas: toHex(100000),
    maxFeePerGas: toHex(10000000000),
    to: '0x123',
  },
} as TransactionMeta;

const MESSENGER_MOCK = {} as TransactionPayControllerMessenger;

describe('Required Tokens Utils', () => {
  const getTokenBalanceMock = vi.mocked(getTokenBalance);
  const getTokenInfoMock = vi.mocked(getTokenInfo);
  const getTokenFiatRateMock = vi.mocked(getTokenFiatRate);
  const getAssetInfoMock = vi.mocked(getAssetInfo);
  const getAssetFiatRateMock = vi.mocked(getAssetFiatRate);

  beforeEach(() => {
    vi.resetAllMocks();
  });

  describe('parseRequiredTokens', () => {
    describe('with requiredAssets', () => {
      it('returns tokens from requiredAssets instead of parsing transaction', () => {
        const tokenAddress = '0xabc123' as Hex;

        getTokenInfoMock.mockReturnValue({ decimals: 6, symbol: 'USDC' });
        getTokenBalanceMock.mockReturnValue('5000000');
        getTokenFiatRateMock.mockReturnValue({
          usdRate: '1',
          fiatRate: '1',
        });

        const transactionMeta: TransactionMeta = {
          ...TRANSACTION_META_MOCK,
          requiredAssets: [
            {
              address: tokenAddress,
              amount: '0x2DC6C0',
              standard: 'erc20',
            },
          ],
        };

        const result = parseRequiredTokens(transactionMeta, MESSENGER_MOCK);

        expect(result).toStrictEqual([
          {
            address: tokenAddress,
            allowUnderMinimum: false,
            amountFiat: '3',
            amountHuman: '3',
            amountRaw: '3000000',
            amountUsd: '3',
            balanceFiat: '5',
            balanceHuman: '5',
            balanceRaw: '5000000',
            balanceUsd: '5',
            chainId: TRANSACTION_META_MOCK.chainId,
            decimals: 6,
            skipIfBalance: false,
            symbol: 'USDC',
          },
        ]);
      });

      it('uses an EVM asset ID over the address and transaction chain', () => {
        const tokenAddress = '0xabc123' as Hex;
        const assetId = `eip155:137/erc20:${tokenAddress}` as const;

        getTokenInfoMock.mockReturnValue({ decimals: 6, symbol: 'USDC' });
        getTokenBalanceMock.mockReturnValue('5000000');
        getTokenFiatRateMock.mockReturnValue({
          usdRate: '1',
          fiatRate: '1',
        });

        const transactionMeta: TransactionMeta = {
          ...TRANSACTION_META_MOCK,
          requiredAssets: [
            {
              address: '0xdef456',
              amount: '0x2DC6C0',
              assetId,
              standard: 'erc20',
            },
          ],
        };

        const result = parseRequiredTokens(transactionMeta, MESSENGER_MOCK);

        expect(result).toHaveLength(1);
        expect(result[0]).toMatchObject({
          address: tokenAddress,
          assetId,
          chainId: '0x89',
        });
        expect(getTokenInfoMock).toHaveBeenCalledWith(
          MESSENGER_MOCK,
          tokenAddress,
          '0x89',
        );
      });

      it('looks up a non-EVM asset ID with the address on the transaction chain as a stand-in', () => {
        const tokenAddress = '0xabc123' as Hex;
        const assetId =
          'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/slip44:501' as const;

        getAssetInfoMock.mockReturnValue({ decimals: 9, symbol: 'SOL' });
        getAssetFiatRateMock.mockReturnValue({
          usdRate: '200',
          fiatRate: '150',
        });

        const transactionMeta: TransactionMeta = {
          ...TRANSACTION_META_MOCK,
          requiredAssets: [
            {
              address: tokenAddress,
              amount: '0x77359400',
              assetId,
              standard: 'erc20',
            },
          ],
        };

        const result = parseRequiredTokens(transactionMeta, MESSENGER_MOCK);

        expect(result).toStrictEqual([
          {
            address: tokenAddress,
            allowUnderMinimum: false,
            amountFiat: '300',
            amountHuman: '2',
            amountRaw: '2000000000',
            amountUsd: '400',
            assetId,
            balanceFiat: '0',
            balanceHuman: '0',
            balanceRaw: '0',
            balanceUsd: '0',
            chainId: TRANSACTION_META_MOCK.chainId,
            decimals: 9,
            skipIfBalance: false,
            symbol: 'SOL',
          },
        ]);
        expect(getAssetInfoMock).toHaveBeenCalledWith(MESSENGER_MOCK, assetId);
        expect(getAssetFiatRateMock).toHaveBeenCalledWith(
          MESSENGER_MOCK,
          assetId,
        );
        expect(getTokenInfoMock).not.toHaveBeenCalled();
        expect(getTokenBalanceMock).not.toHaveBeenCalled();
      });

      it('returns multiple tokens from requiredAssets', () => {
        const tokenAddress1 = '0xabc123' as Hex;
        const tokenAddress2 = '0xdef456' as Hex;

        getTokenInfoMock.mockReturnValue({ decimals: 6, symbol: 'USDC' });
        getTokenBalanceMock.mockReturnValue('5000000');
        getTokenFiatRateMock.mockReturnValue({
          usdRate: '1',
          fiatRate: '1',
        });

        const transactionMeta: TransactionMeta = {
          ...TRANSACTION_META_MOCK,
          requiredAssets: [
            {
              address: tokenAddress1,
              amount: '0x2DC6C0',
              standard: 'erc20',
            },
            {
              address: tokenAddress2,
              amount: '0x1E8480',
              standard: 'erc20',
            },
          ],
        };

        const result = parseRequiredTokens(transactionMeta, MESSENGER_MOCK);

        expect(result).toHaveLength(2);
        expect(result[0].address).toBe(tokenAddress1);
        expect(result[1].address).toBe(tokenAddress2);
      });

      it('filters out tokens that cannot be built', () => {
        const tokenAddress = '0xabc123' as Hex;

        getTokenInfoMock.mockReturnValue(undefined);

        const transactionMeta: TransactionMeta = {
          ...TRANSACTION_META_MOCK,
          requiredAssets: [
            {
              address: tokenAddress,
              amount: '0x2DC6C0',
              standard: 'erc20',
            },
          ],
        };

        const result = parseRequiredTokens(transactionMeta, MESSENGER_MOCK);

        expect(result).toStrictEqual([]);
      });

      it('falls back to parsing transaction when requiredAssets is empty', () => {
        getTokenInfoMock.mockReturnValue({ decimals: 3, symbol: 'TST' });
        getTokenBalanceMock.mockReturnValue('789000');
        getTokenFiatRateMock.mockReturnValue({
          usdRate: '1.5',
          fiatRate: '2',
        });

        const transactionMeta: TransactionMeta = {
          ...TRANSACTION_META_MOCK,
          requiredAssets: [],
        };

        const result = parseRequiredTokens(transactionMeta, MESSENGER_MOCK);

        expect(result).toStrictEqual([
          {
            address: TRANSACTION_META_MOCK.txParams.to,
            allowUnderMinimum: false,
            amountFiat: '246.912',
            amountHuman: '123.456',
            amountRaw: '123456',
            amountUsd: '185.184',
            balanceFiat: '1578',
            balanceHuman: '789',
            balanceRaw: '789000',
            balanceUsd: '1183.5',
            chainId: TRANSACTION_META_MOCK.chainId,
            decimals: 3,
            skipIfBalance: false,
            symbol: 'TST',
          },
        ]);
      });
    });

    it('returns token transfer required token', () => {
      getTokenInfoMock.mockReturnValue({ decimals: 3, symbol: 'TST' });
      getTokenBalanceMock.mockReturnValue('789000');

      getTokenFiatRateMock.mockReturnValue({
        usdRate: '1.5',
        fiatRate: '2',
      });

      const result = parseRequiredTokens(TRANSACTION_META_MOCK, MESSENGER_MOCK);

      expect(result).toStrictEqual([
        {
          address: TRANSACTION_META_MOCK.txParams.to,
          allowUnderMinimum: false,
          amountFiat: '246.912',
          amountHuman: '123.456',
          amountRaw: '123456',
          amountUsd: '185.184',
          balanceFiat: '1578',
          balanceHuman: '789',
          balanceRaw: '789000',
          balanceUsd: '1183.5',
          chainId: TRANSACTION_META_MOCK.chainId,
          decimals: 3,
          skipIfBalance: false,
          symbol: 'TST',
        },
      ]);
    });

    it('returns token transfer required token from nested call', () => {
      getTokenInfoMock.mockReturnValue({ decimals: 3, symbol: 'TST' });
      getTokenBalanceMock.mockReturnValue('789000');

      getTokenFiatRateMock.mockReturnValue({
        usdRate: '1.5',
        fiatRate: '2',
      });

      const transactionMeta: TransactionMeta = {
        ...TRANSACTION_META_MOCK,
        txParams: {
          ...TRANSACTION_META_MOCK.txParams,
          data: '0x1234',
          to: '0x456',
        },
        nestedTransactions: [
          {
            data: TRANSACTION_META_MOCK.txParams.data as Hex,
            to: TRANSACTION_META_MOCK.txParams.to as Hex,
          },
        ],
      };

      const result = parseRequiredTokens(transactionMeta, MESSENGER_MOCK);

      expect(result).toStrictEqual([
        {
          address: TRANSACTION_META_MOCK.txParams.to,
          allowUnderMinimum: false,
          amountFiat: '246.912',
          amountHuman: '123.456',
          amountRaw: '123456',
          amountUsd: '185.184',
          balanceFiat: '1578',
          balanceHuman: '789',
          balanceRaw: '789000',
          balanceUsd: '1183.5',
          chainId: TRANSACTION_META_MOCK.chainId,
          decimals: 3,
          skipIfBalance: false,
          symbol: 'TST',
        },
      ]);
    });

    it('ignores token transfer with bad data', () => {
      getTokenInfoMock.mockReturnValue({ decimals: 3, symbol: 'TST' });
      getTokenBalanceMock.mockReturnValue('789000');

      getTokenFiatRateMock.mockReturnValue({
        usdRate: '1.5',
        fiatRate: '2',
      });

      const transactionMeta: TransactionMeta = {
        ...TRANSACTION_META_MOCK,
        txParams: {
          ...TRANSACTION_META_MOCK.txParams,
          data: '0xa9059cbb',
        },
      };

      const result = parseRequiredTokens(transactionMeta, MESSENGER_MOCK);

      expect(result).toStrictEqual([]);
    });

    it('returns empty array if no to', () => {
      const result = parseRequiredTokens(
        {
          ...TRANSACTION_META_MOCK,
          txParams: { ...TRANSACTION_META_MOCK.txParams, to: undefined },
        },
        MESSENGER_MOCK,
      );

      expect(result).toStrictEqual([]);
    });

    it('returns empty array if no data', () => {
      const result = parseRequiredTokens(
        {
          ...TRANSACTION_META_MOCK,
          txParams: { ...TRANSACTION_META_MOCK.txParams, data: undefined },
        },
        MESSENGER_MOCK,
      );

      expect(result).toStrictEqual([]);
    });

    it('returns empty array if not transfer', () => {
      const result = parseRequiredTokens(
        {
          ...TRANSACTION_META_MOCK,
          txParams: { ...TRANSACTION_META_MOCK.txParams, data: '0x12345678' },
        },
        MESSENGER_MOCK,
      );

      expect(result).toStrictEqual([]);
    });

    it('returns undefined if token info not found', () => {
      getTokenInfoMock.mockReturnValue(undefined);

      const result = parseRequiredTokens(TRANSACTION_META_MOCK, MESSENGER_MOCK);

      expect(result).toStrictEqual([]);
    });
  });
});
