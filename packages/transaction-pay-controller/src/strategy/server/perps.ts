import type { TransactionMeta } from '@metamask/transaction-controller';
import type { Hex } from '@metamask/utils';

import { CHAIN_ID_HYPERCORE } from '../../constants.js';
import {
  getPerpsDepositTarget,
  getPerpsWithdrawSource,
} from '../../utils/perps.js';
import { isHyperliquidAsset } from '../../utils/token.js';

/**
 * Placeholder token address for the Hyperliquid perps margin account on
 * HyperCore. Only used within the quote request, as the server strategy sends
 * any HyperCore asset as `SERVER_HYPERLIQUID_PERPS_USDC_ASSET`.
 */
export const SERVER_HYPERCORE_USDC_PERPS_ADDRESS =
  '0x2100000000000000000000000000000000000000' as Hex;

/**
 * Get the source of a server quote, translated to the HyperCore shape for a
 * Hyperliquid perps withdraw so it is sent as the Hyperliquid perps asset.
 *
 * @param options - Options bag.
 * @param options.from - Account sending the quote.
 * @param options.isHyperliquidSource - Whether the source is HyperCore.
 * @param options.sourceAccountId - CAIP-10 account holding the source asset.
 * @param options.sourceAmountRaw - Raw amount of the source token.
 * @param options.sourceAssetId - CAIP-19 asset type of the source asset.
 * @returns The HyperCore source, or the original source if not a perps
 * withdraw.
 */
export function getServerPerpsSource(
  options: Omit<
    Parameters<typeof getPerpsWithdrawSource>[0],
    'hypercoreUsdcAddress'
  >,
): ReturnType<typeof getPerpsWithdrawSource> {
  return getPerpsWithdrawSource({
    ...options,
    hypercoreUsdcAddress: SERVER_HYPERCORE_USDC_PERPS_ADDRESS,
  });
}

/**
 * Get the target of a server quote, translated to the HyperCore shape for a
 * Hyperliquid perps deposit so it is sent as the Hyperliquid perps asset.
 *
 * A post-quote flow whose destination is the Hyperliquid balance, such as a
 * Lighter withdrawal into Hyperliquid, sends the declared target as the
 * Hyperliquid perps asset. A Hyperliquid source is a withdraw, so its target
 * is otherwise never translated.
 *
 * @param options - Options bag.
 * @param options.isHyperliquidSource - Whether the source is HyperCore.
 * @param options.isPostQuote - Whether this is a post-quote flow.
 * @param options.targetAmountMinimum - Minimum amount of the target token.
 * @param options.targetAssetIdOverride - CAIP-19 asset type declared for the
 * target, if any.
 * @param options.targetChainId - Chain ID of the target token.
 * @param options.targetTokenAddress - Address of the target token.
 * @param options.transaction - Parent transaction whose calls are inspected.
 * @returns The HyperCore target, or the original target if not a perps
 * deposit.
 */
export function getServerPerpsTarget({
  isHyperliquidSource,
  isPostQuote,
  targetAmountMinimum,
  targetAssetIdOverride,
  targetChainId,
  targetTokenAddress,
  transaction,
}: {
  isHyperliquidSource?: boolean;
  isPostQuote?: boolean;
  targetAmountMinimum: string;
  targetAssetIdOverride?: string;
  targetChainId: Hex;
  targetTokenAddress: Hex;
  transaction: Pick<TransactionMeta, 'txParams' | 'nestedTransactions'>;
}): ReturnType<typeof getPerpsDepositTarget> {
  if (isPostQuote && isHyperliquidAsset(targetAssetIdOverride)) {
    return {
      targetAmountMinimum,
      targetChainId: CHAIN_ID_HYPERCORE,
      targetTokenAddress: SERVER_HYPERCORE_USDC_PERPS_ADDRESS,
    };
  }

  if (isHyperliquidSource) {
    return { targetAmountMinimum, targetChainId, targetTokenAddress };
  }

  return getPerpsDepositTarget({
    hypercoreUsdcAddress: SERVER_HYPERCORE_USDC_PERPS_ADDRESS,
    isPostQuote,
    targetAmountMinimum,
    targetChainId,
    targetTokenAddress,
    transaction,
  });
}
