import type { TransactionMeta } from '@metamask/transaction-controller';
import type { Hex } from '@metamask/utils';
import { describe, expect, it } from 'vitest';

import {
  ARBITRUM_USDC_ADDRESS,
  CHAIN_ID_ARBITRUM,
  CHAIN_ID_HYPERCORE,
} from '../constants.js';
import type { QuoteRequest } from '../types.js';
import {
  isPerpsDepositRequest,
  isPerpsDepositTransaction,
  getPerpsDepositTarget,
  getPerpsWithdrawSource,
} from './perps.js';

const BRIDGE_ADDRESS_LOWER = '0x2df1c51e09aecf9cacb7bc98cb1742757f163df7';
const HYPERCORE_ADDRESS_MOCK =
  '0x2100000000000000000000000000000000000000' as Hex;

// transfer(HL bridge, 1000000)
const BRIDGE_TRANSFER_DATA =
  '0xa9059cbb0000000000000000000000002df1c51e09aecf9cacb7bc98cb1742757f163df700000000000000000000000000000000000000000000000000000000000f4240';

// approve(HL bridge, 1000000)
const BRIDGE_APPROVE_DATA =
  '0x095ea7b30000000000000000000000002df1c51e09aecf9cacb7bc98cb1742757f163df700000000000000000000000000000000000000000000000000000000000f4240';

const baseRequest: QuoteRequest = {
  from: '0x97e298b35d580c080f4a59f1f0fabd09b5add715',
  sourceAccountId: 'eip155:1:0x97e298b35d580c080f4a59f1f0fabd09b5add715',
  sourceAssetId: 'eip155:1/erc20:0x0000000000000000000000000000000000000001',
  sourceBalanceRaw: '0',
  sourceTokenAmount: '1000000',
  targetAmountMinimum: '1000000',
  targetChainId: CHAIN_ID_ARBITRUM,
  targetTokenAddress: ARBITRUM_USDC_ADDRESS,
};

const bridgeTransaction = {
  txParams: {
    from: '0x97e298b35d580c080f4a59f1f0fabd09b5add715',
    to: BRIDGE_ADDRESS_LOWER,
    data: '0x',
  },
} as unknown as TransactionMeta;

const bridgeTransferTransaction = {
  txParams: {
    from: '0x97e298b35d580c080f4a59f1f0fabd09b5add715',
    to: ARBITRUM_USDC_ADDRESS,
    data: BRIDGE_TRANSFER_DATA,
  },
} as unknown as TransactionMeta;

const innocuousTransaction = {
  txParams: {
    from: '0x97e298b35d580c080f4a59f1f0fabd09b5add715',
    to: '0x1111111111111111111111111111111111111111',
    data: '0xa9059cbb000000000000000000000000222222222222222222222222222222222222222200000000000000000000000000000000000000000000000000000000000f4240',
  },
} as unknown as TransactionMeta;

describe('utils/perps', () => {
  describe('isPerpsDepositTransaction', () => {
    it('returns true when txParams.to is the Hyperliquid bridge', () => {
      expect(isPerpsDepositTransaction(bridgeTransaction)).toBe(true);
    });

    it('returns true when a nested transaction targets the bridge directly', () => {
      const nestedTransaction = {
        txParams: {
          from: '0x97e298b35d580c080f4a59f1f0fabd09b5add715',
          to: ARBITRUM_USDC_ADDRESS,
          data: '0x',
        },
        nestedTransactions: [
          {
            to: BRIDGE_ADDRESS_LOWER,
            data: '0xdeadbeef',
          },
        ],
      } as unknown as TransactionMeta;

      expect(isPerpsDepositTransaction(nestedTransaction)).toBe(true);
    });

    it('returns true when txParams.data transfers tokens to the bridge', () => {
      expect(isPerpsDepositTransaction(bridgeTransferTransaction)).toBe(true);
    });

    it('returns true when a nested transaction transfers tokens to the bridge', () => {
      const nestedTransaction = {
        txParams: {
          from: '0x97e298b35d580c080f4a59f1f0fabd09b5add715',
          to: '0x1111111111111111111111111111111111111111',
          data: '0x',
        },
        nestedTransactions: [
          {
            to: ARBITRUM_USDC_ADDRESS,
            data: BRIDGE_TRANSFER_DATA,
          },
        ],
      } as unknown as TransactionMeta;

      expect(isPerpsDepositTransaction(nestedTransaction)).toBe(true);
    });

    it('returns false when calldata references the bridge but is not a transfer', () => {
      const approveTransaction = {
        txParams: {
          to: ARBITRUM_USDC_ADDRESS,
          data: BRIDGE_APPROVE_DATA,
        },
      } as unknown as TransactionMeta;

      expect(isPerpsDepositTransaction(approveTransaction)).toBe(false);
    });

    it('returns false when transaction params are missing', () => {
      expect(isPerpsDepositTransaction({} as TransactionMeta)).toBe(false);
    });

    it('returns false when transaction is undefined', () => {
      expect(isPerpsDepositTransaction(undefined)).toBe(false);
    });

    it('matches the bridge address case-insensitively in txParams.to', () => {
      const upperTransaction = {
        txParams: {
          to: BRIDGE_ADDRESS_LOWER.toUpperCase(),
          data: '0x',
        },
      } as unknown as TransactionMeta;

      expect(isPerpsDepositTransaction(upperTransaction)).toBe(true);
    });

    it('returns false when the transaction does not reference the bridge', () => {
      expect(isPerpsDepositTransaction(innocuousTransaction)).toBe(false);
    });
  });

  describe('isPerpsDepositRequest', () => {
    it('returns true when the transaction deposits into the bridge', () => {
      expect(
        isPerpsDepositRequest(baseRequest, bridgeTransferTransaction),
      ).toBe(true);
    });

    it('returns false when the transaction does not reference the bridge', () => {
      expect(isPerpsDepositRequest(baseRequest, innocuousTransaction)).toBe(
        false,
      );
    });

    it('returns false when target chain is not Arbitrum', () => {
      expect(
        isPerpsDepositRequest(
          { ...baseRequest, targetChainId: '0x1' },
          bridgeTransaction,
        ),
      ).toBe(false);
    });

    it('returns false when target token is not Arbitrum USDC', () => {
      expect(
        isPerpsDepositRequest(
          {
            ...baseRequest,
            targetTokenAddress: '0x0000000000000000000000000000000000000002',
          },
          bridgeTransaction,
        ),
      ).toBe(false);
    });

    it('returns false on post-quote requests', () => {
      expect(
        isPerpsDepositRequest(
          { ...baseRequest, isPostQuote: true },
          bridgeTransaction,
        ),
      ).toBe(false);
    });
  });

  describe('getPerpsDepositTarget', () => {
    const TARGET_MOCK = {
      targetAmountMinimum: baseRequest.targetAmountMinimum,
      targetChainId: baseRequest.targetChainId,
      targetTokenAddress: baseRequest.targetTokenAddress,
    };

    it('rewrites target chain, token, and amount for a perps deposit', () => {
      const result = getPerpsDepositTarget({
        ...TARGET_MOCK,
        hypercoreUsdcAddress: HYPERCORE_ADDRESS_MOCK,
        transaction: bridgeTransferTransaction,
      });

      expect(result).toStrictEqual({
        targetAmountMinimum: '100000000',
        targetChainId: CHAIN_ID_HYPERCORE,
        targetTokenAddress: HYPERCORE_ADDRESS_MOCK,
      });
    });

    it('shifts the target amount to the given decimals', () => {
      const result = getPerpsDepositTarget({
        ...TARGET_MOCK,
        hypercoreUsdcAddress: HYPERCORE_ADDRESS_MOCK,
        targetDecimals: 6,
        transaction: bridgeTransferTransaction,
      });

      expect(result.targetAmountMinimum).toBe('1000000');
    });

    it('returns the original target when not a perps deposit', () => {
      const result = getPerpsDepositTarget({
        ...TARGET_MOCK,
        hypercoreUsdcAddress: HYPERCORE_ADDRESS_MOCK,
        transaction: innocuousTransaction,
      });

      expect(result).toStrictEqual(TARGET_MOCK);
    });
  });

  describe('getPerpsWithdrawSource', () => {
    const SOURCE_MOCK = {
      from: baseRequest.from,
      sourceAccountId: baseRequest.sourceAccountId,
      sourceAmountRaw: '1000000',
      sourceAssetId: `eip155:42161/erc20:${ARBITRUM_USDC_ADDRESS}`,
    } as const;

    it('rewrites source chain, token, and amount when isHyperliquidSource is true', () => {
      const result = getPerpsWithdrawSource({
        ...SOURCE_MOCK,
        hypercoreUsdcAddress: HYPERCORE_ADDRESS_MOCK,
        isHyperliquidSource: true,
      });

      expect(result).toStrictEqual({
        sourceAccountId: `eip155:1337:${baseRequest.from}`,
        sourceAmountRaw: '100000000',
        sourceAssetId: `eip155:1337/erc20:${HYPERCORE_ADDRESS_MOCK}`,
      });
    });

    it('preserves an empty source amount', () => {
      const result = getPerpsWithdrawSource({
        ...SOURCE_MOCK,
        hypercoreUsdcAddress: HYPERCORE_ADDRESS_MOCK,
        isHyperliquidSource: true,
        sourceAmountRaw: '',
      });

      expect(result.sourceAmountRaw).toBe('');
    });

    it('returns the original source when isHyperliquidSource is not set', () => {
      const result = getPerpsWithdrawSource({
        ...SOURCE_MOCK,
        hypercoreUsdcAddress: HYPERCORE_ADDRESS_MOCK,
      });

      expect(result).toStrictEqual({
        sourceAccountId: SOURCE_MOCK.sourceAccountId,
        sourceAmountRaw: SOURCE_MOCK.sourceAmountRaw,
        sourceAssetId: SOURCE_MOCK.sourceAssetId,
      });
    });
  });
});
