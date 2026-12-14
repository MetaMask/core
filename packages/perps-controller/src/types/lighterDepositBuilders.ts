/**
 * Lighter L1 deposit and withdraw protocol descriptors.
 *
 * Topic module for the pure protocol data `PerpsController` returns to
 * clients building Lighter deposit and withdraw confirmations. The
 * controller owns all Lighter L1 protocol construction (ABI encoding,
 * contract addresses, asset indices); clients compose the returned
 * descriptors with MetaMask transaction lifecycle concerns (`TransactionType`,
 * EIP-7702 batching, `networkClientId`, `origin`, `ApprovalController`
 * replacement).
 */

import type { Hex } from '@metamask/utils';

import type { LIGHTER_USDC_ASSET_ID } from '../constants/lighterConfig.js';

/** A single Ethereum call the client must submit. */
export type LighterEvmCall = {
  /** Recipient contract. */
  to: Hex;
  /** Encoded calldata including the function selector. */
  data: Hex;
  /** Always `0x0`: Lighter L1 deposits and approvals move no ether. */
  value: '0x0';
};

/** An ERC-20 asset the confirmation must reserve for the calls. */
export type LighterRequiredAsset = {
  /** Token contract whose asset is spent. */
  address: Hex;
  /** Required amount in base units (USDC: 6 decimals), as `0x` hex. */
  amount: Hex;
  standard: 'erc20';
};

/**
 * Descriptor for a Lighter USDC deposit.
 *
 * - `accountCreation`: first deposit — the client must submit the
 *   `[approve, deposit]` pair on Ethereum mainnet.
 * - `existingAccount`: the Lighter account already exists — there are no
 *   calls; the required asset carries Lighter's CAIP-19 perps USDC asset
 *   identifier so Pay treats the venue balance as the source asset.
 */
export type LighterDepositDescriptor =
  | {
      kind: 'accountCreation';
      chainId: 'eip155:1';
      calls: readonly [LighterEvmCall, LighterEvmCall];
      requiredAsset: LighterRequiredAsset;
    }
  | {
      kind: 'existingAccount';
      chainId: 'eip155:1';
      calls: readonly [];
      requiredAsset: LighterRequiredAsset & {
        assetId: typeof LIGHTER_USDC_ASSET_ID;
      };
    };

/** Required-asset descriptor for a Lighter USDC withdrawal. */
export type LighterWithdrawRequiredAssetDescriptor = {
  chainId: 'eip155:1';
  requiredAsset: LighterRequiredAsset & {
    assetId: typeof LIGHTER_USDC_ASSET_ID;
  };
};

/** One indexed calldata rewrite produced by amount re-encoding. */
export type LighterCalldataUpdate = {
  /** Index of the nested call the update replaces. */
  nestedTransactionIndex: number;
  /** Replacement calldata for that call. */
  transactionData: Hex;
};

/**
 * Result of re-encoding a Lighter deposit confirmation's calldata for a new
 * amount. `matched: false` means Lighter handling does not apply (a
 * non-Lighter confirmation or a missing/invalid sender address), so the
 * generic token-transfer amount updater can run instead.
 */
export type LighterDepositAmountUpdateResult =
  | { matched: false }
  | { matched: true; updates: LighterCalldataUpdate[] };

/** Client-agnostic nested-call representation used by amount re-encoding. */
export type LighterNestedCall = {
  to: Hex;
  data: Hex;
  value: Hex;
};
