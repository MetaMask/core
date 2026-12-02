import type { TransactionMeta } from '@metamask/transaction-controller';
import type { Hex } from '@metamask/utils';
import { describe, expect, it, vi } from 'vitest';

import { toHex } from '../../../controller-utils/src/index.js';
import { NATIVE_TOKEN_ADDRESS } from '../constants.js';
import type { TransactionPayControllerMessenger } from '../types.js';
import { parseRequiredTokens } from './required-tokens.js';
import { getTokenBalance, getTokenFiatRate, getTokenInfo } from './token.js';

vi.mock(import('./token.js'), async (importOriginal) => ({
  ...(await importOriginal()),
  getTokenBalance: vi.fn(),
  getTokenFiatRate: vi.fn(),
  getTokenInfo: vi.fn(),
}));

const TRANSACTION_META_MOCK = {
  chainId: '0x1' as Hex,
  txParams: {
    data: '0xa9059cbb0000000000000000000000005a52e96bacdabb82fd05763e25335261b270efcb000000000000000000000000000000000000000000000000000000000001E240',
    from: '0x789',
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
            allowUnderMinimum: false,
            amountFiat: '3',
            amountHuman: '3',
            amountRaw: '3000000',
            amountUsd: '3',
            assetId: `eip155:1/erc20:${tokenAddress}`,
            balanceFiat: '5',
            balanceHuman: '5',
            balanceRaw: '5000000',
            balanceUsd: '5',
            decimals: 6,
            skipIfBalance: false,
            symbol: 'USDC',
          },
        ]);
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
              assetId: `eip155:1/erc20:${tokenAddress1}`,
              standard: 'erc20',
            },
            {
              address: tokenAddress2,
              amount: '0x1E8480',
              assetId: `eip155:1/erc20:${tokenAddress2}`,
              standard: 'erc20',
            },
          ],
        };

        const result = parseRequiredTokens(transactionMeta, MESSENGER_MOCK);

        expect(result).toHaveLength(2);
        expect(result[0].assetId).toBe(`eip155:1/erc20:${tokenAddress1}`);
        expect(result[1].assetId).toBe(`eip155:1/erc20:${tokenAddress2}`);
      });

      it('uses the asset ID of the required asset over the address and transaction chain', () => {
        const tokenAddress = '0xabc123' as Hex;
        const chainId = '0x89' as Hex;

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
              assetId: `eip155:137/erc20:${tokenAddress}`,
              standard: 'erc20',
            },
          ],
        };

        const result = parseRequiredTokens(transactionMeta, MESSENGER_MOCK);

        expect(result).toHaveLength(1);
        expect(result[0].assetId).toBe(`eip155:137/erc20:${tokenAddress}`);
        expect(getTokenInfoMock).toHaveBeenCalledWith(
          MESSENGER_MOCK,
          tokenAddress,
          chainId,
        );
        expect(getTokenFiatRateMock).toHaveBeenCalledWith(
          MESSENGER_MOCK,
          tokenAddress,
          chainId,
        );
        expect(getTokenBalanceMock).toHaveBeenCalledWith(
          MESSENGER_MOCK,
          TRANSACTION_META_MOCK.txParams.from as Hex,
          chainId,
          tokenAddress,
        );
      });

      it('returns native token from slip44 required asset', () => {
        getTokenInfoMock.mockReturnValue({ decimals: 18, symbol: 'ETH' });
        getTokenBalanceMock.mockReturnValue('0');
        getTokenFiatRateMock.mockReturnValue({
          usdRate: '1',
          fiatRate: '1',
        });

        const transactionMeta: TransactionMeta = {
          ...TRANSACTION_META_MOCK,
          requiredAssets: [
            {
              address: NATIVE_TOKEN_ADDRESS,
              amount: '0x1',
              assetId: 'eip155:1/slip44:60',
              standard: 'native',
            },
          ],
        };

        const result = parseRequiredTokens(transactionMeta, MESSENGER_MOCK);

        expect(result).toHaveLength(1);
        expect(result[0].assetId).toBe('eip155:1/slip44:60');
        expect(getTokenInfoMock).toHaveBeenCalledWith(
          MESSENGER_MOCK,
          NATIVE_TOKEN_ADDRESS,
          '0x1',
        );
      });

      it('skips non-EVM required assets', () => {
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
              address: '0x0',
              amount: '0x2DC6C0',
              assetId:
                'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/token:EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
              standard: 'spl',
            },
          ],
        };

        const result = parseRequiredTokens(transactionMeta, MESSENGER_MOCK);

        expect(result).toStrictEqual([]);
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
            allowUnderMinimum: false,
            amountFiat: '246.912',
            amountHuman: '123.456',
            amountRaw: '123456',
            amountUsd: '185.184',
            assetId: 'eip155:1/erc20:0x123',
            balanceFiat: '1578',
            balanceHuman: '789',
            balanceRaw: '789000',
            balanceUsd: '1183.5',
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
          allowUnderMinimum: false,
          amountFiat: '246.912',
          amountHuman: '123.456',
          amountRaw: '123456',
          amountUsd: '185.184',
          assetId: 'eip155:1/erc20:0x123',
          balanceFiat: '1578',
          balanceHuman: '789',
          balanceRaw: '789000',
          balanceUsd: '1183.5',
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
          allowUnderMinimum: false,
          amountFiat: '246.912',
          amountHuman: '123.456',
          amountRaw: '123456',
          amountUsd: '185.184',
          assetId: 'eip155:1/erc20:0x123',
          balanceFiat: '1578',
          balanceHuman: '789',
          balanceRaw: '789000',
          balanceUsd: '1183.5',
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
