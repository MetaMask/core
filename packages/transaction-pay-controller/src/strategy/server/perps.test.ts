import type { TransactionMeta } from '@metamask/transaction-controller';
import { describe, expect, it } from 'vitest';

import {
  ARBITRUM_USDC_ADDRESS,
  CHAIN_ID_ARBITRUM,
  CHAIN_ID_HYPERCORE,
} from '../../constants.js';
import {
  SERVER_HYPERCORE_USDC_PERPS_ADDRESS,
  getServerPerpsSource,
  getServerPerpsTarget,
} from './perps.js';

const BRIDGE_ADDRESS_LOWER = '0x2df1c51e09aecf9cacb7bc98cb1742757f163df7';

// transfer(HL bridge, 1000000)
const BRIDGE_TRANSFER_DATA =
  '0xa9059cbb0000000000000000000000002df1c51e09aecf9cacb7bc98cb1742757f163df700000000000000000000000000000000000000000000000000000000000f4240';

const FROM_MOCK = '0x97e298b35d580c080f4a59f1f0fabd09b5add715';

const TARGET_MOCK = {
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

const innocuousTransaction = {
  txParams: {
    from: '0x97e298b35d580c080f4a59f1f0fabd09b5add715',
    to: '0x1111111111111111111111111111111111111111',
    data: '0xa9059cbb000000000000000000000000222222222222222222222222222222222222222200000000000000000000000000000000000000000000000000000000000f4240',
  },
} as unknown as TransactionMeta;

const bridgeTransferTransaction = {
  txParams: {
    from: '0x97e298b35d580c080f4a59f1f0fabd09b5add715',
    to: ARBITRUM_USDC_ADDRESS,
    data: BRIDGE_TRANSFER_DATA,
  },
} as unknown as TransactionMeta;

describe('strategy/server/perps', () => {
  describe('getServerPerpsTarget', () => {
    it('rewrites target chain, token, and amount when the bridge is referenced', () => {
      expect(
        getServerPerpsTarget({
          ...TARGET_MOCK,
          transaction: bridgeTransaction,
        }),
      ).toStrictEqual({
        targetAmountMinimum: '100000000',
        targetChainId: CHAIN_ID_HYPERCORE,
        targetTokenAddress: SERVER_HYPERCORE_USDC_PERPS_ADDRESS,
      });
    });

    it('rewrites target chain, token, and amount for a token transfer to the bridge', () => {
      expect(
        getServerPerpsTarget({
          ...TARGET_MOCK,
          transaction: bridgeTransferTransaction,
        }),
      ).toStrictEqual({
        targetAmountMinimum: '100000000',
        targetChainId: CHAIN_ID_HYPERCORE,
        targetTokenAddress: SERVER_HYPERCORE_USDC_PERPS_ADDRESS,
      });
    });

    it('returns the original target when the bridge is not referenced', () => {
      expect(
        getServerPerpsTarget({
          ...TARGET_MOCK,
          transaction: innocuousTransaction,
        }),
      ).toStrictEqual(TARGET_MOCK);
    });

    it('returns the original target when isHyperliquidSource is true', () => {
      expect(
        getServerPerpsTarget({
          ...TARGET_MOCK,
          isHyperliquidSource: true,
          transaction: bridgeTransaction,
        }),
      ).toStrictEqual(TARGET_MOCK);
    });
  });

  describe('getServerPerpsSource', () => {
    it('rewrites source chain, token, and amount when isHyperliquidSource is true', () => {
      const result = getServerPerpsSource({
        from: FROM_MOCK,
        isHyperliquidSource: true,
        sourceAccountId: `eip155:42161:${FROM_MOCK}`,
        sourceAmountRaw: '1000000',
        sourceAssetId: `eip155:42161/erc20:${ARBITRUM_USDC_ADDRESS}`,
      });

      expect(result).toStrictEqual({
        sourceAccountId: `eip155:1337:${FROM_MOCK}`,
        sourceAmountRaw: '100000000',
        sourceAssetId: `eip155:1337/erc20:${SERVER_HYPERCORE_USDC_PERPS_ADDRESS}`,
      });
    });

    it('rewrites the target to HyperCore for a post-quote Hyperliquid destination', () => {
      const postQuoteRequest: QuoteRequest = {
        ...baseRequest,
        isPostQuote: true,
        targetAmountMinimum: '0',
        targetAssetIdOverride: 'hyperliq:mainnet/perps:usdc',
      };

      const result = normalizeServerPerpsRequest(
        postQuoteRequest,
        innocuousTransaction,
      );

      expect(result).toStrictEqual({
        ...postQuoteRequest,
        targetChainId: CHAIN_ID_HYPERCORE,
        targetTokenAddress: SERVER_HYPERCORE_USDC_PERPS_ADDRESS,
      });
    });

    it('keeps the target of a post-quote request to another destination', () => {
      const postQuoteRequest: QuoteRequest = {
        ...baseRequest,
        isPostQuote: true,
        targetAmountMinimum: '0',
        targetAssetIdOverride: 'lighter:mainnet/perps:usdc',
      };

      const result = normalizeServerPerpsRequest(
        postQuoteRequest,
        innocuousTransaction,
      );

      expect(result).toBe(postQuoteRequest);
    });
  });
});
