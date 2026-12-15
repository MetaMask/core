/**
 * Provider-neutral shared EVM asset facts (chain ids and canonical token
 * addresses) that more than one venue's confirmation surface needs. Venue
 * configs may re-export these; the ownership here is chain-level, not
 * per-provider.
 */

/** Arbitrum One CAIP-2 chain id. */
export const ARBITRUM_MAINNET_CAIP_CHAIN_ID = 'eip155:42161';

/** Canonical USDC on Arbitrum One (native, not bridged). */
export const USDC_ARBITRUM_MAINNET_ADDRESS =
  '0xaf88d065e77c8cC2239327C5EDb3A432268e5831' as const;

/** Canonical USDC on Ethereum mainnet. */
export const USDC_ETHEREUM_MAINNET_ADDRESS =
  '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48' as const;
