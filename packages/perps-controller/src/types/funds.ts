import type { Hex } from '@metamask/byte-utils';
import type { CaipAssetId, CaipChainId } from '@metamask/utils';

import type { PerpsErrorDetails } from '../errors.js';
import type { PerpsErrorCode } from '../perpsErrorCodes.js';
import type { PerpsProviderType } from './provider.js';

export type AssetRoute = {
  assetId: CaipAssetId; // CAIP asset ID (e.g., "eip155:42161/erc20:0xaf88.../default")
  chainId: CaipChainId; // CAIP-2 chain ID where the bridge contract is located
  contractAddress: Hex; // Bridge contract address for deposits/withdrawals
  /**
   * Venue this route moves funds to/from. In aggregated mode, routes from
   * every active venue are listed; identical asset/chain routes belonging
   * to different venues are distinct entries.
   */
  providerId?: PerpsProviderType;
  constraints?: {
    minAmount?: string; // Minimum deposit/withdrawal amount
    maxAmount?: string; // Maximum deposit/withdrawal amount
    estimatedTime?: string; // Estimated processing time (formatted string - deprecated, use estimatedMinutes)
    estimatedMinutes?: number; // Estimated processing time in minutes (raw value for UI formatting)
    fees?: {
      fixed?: number; // Fixed fee amount (e.g., 1 for 1 token)
      percentage?: number; // Percentage fee (e.g., 0.05 for 0.05%)
      token?: string; // Fee token symbol (e.g., 'USDC', 'ETH')
    };
  };
};

export type DepositParams = {
  amount: string; // Amount to deposit
  assetId: CaipAssetId; // Asset to deposit (required for validation)
  fromChainId?: CaipChainId; // Source chain (defaults to current network)
  toChainId?: CaipChainId; // Destination chain (defaults to HyperLiquid Arbitrum)
  recipient?: Hex; // Recipient address (defaults to selected account)
};

/** Params for depositWithConfirmation: prepares transaction for confirmation screen */
export type DepositWithConfirmationParams = {
  /** Optional deposit amount (display/tracking; actual amount comes from prepared transaction) */
  amount?: string;
  /** If true, uses addTransaction instead of submit to avoid navigation (e.g. deposit + place order flow) */
  placeOrder?: boolean;
  /**
   * Venue the deposit should settle on. In aggregated mode, omitting it uses
   * the routing default's route. A venue with no deposit route fails closed
   * instead of funding a different exchange.
   */
  providerId?: PerpsProviderType;
};

export type DepositResult = {
  success: boolean;
  txHash?: string;
  error?: string;
};

// Enhanced deposit flow state types for multi-step deposits
export type DepositStatus =
  | 'idle' // No deposit in progress
  | 'preparing' // Analyzing route & preparing transactions
  | 'swapping' // Converting token (e.g., ETH → USDC)
  | 'bridging' // Cross-chain transfer
  | 'depositing' // Final deposit to HyperLiquid
  | 'success' // Deposit completed successfully
  | 'error'; // Deposit failed at any step

export type DepositFlowType =
  | 'direct' // Same chain, same token (USDC on Arbitrum)
  | 'swap' // Same chain, different token (ETH → USDC)
  | 'bridge' // Different chain, same token (USDC on Ethereum → Arbitrum)
  | 'swap_bridge'; // Different chain, different token (ETH on Ethereum → USDC on Arbitrum)

export type DepositStepInfo = {
  totalSteps: number; // Total number of steps in this flow
  currentStep: number; // Current step (0-based index)
  stepNames: string[]; // Human-readable step names
  stepTxHashes?: string[]; // Transaction hashes for each completed step
};

export type WithdrawParams = {
  amount: string; // Amount to withdraw
  destination?: Hex; // Destination address (optional, defaults to current account)
  assetId?: CaipAssetId; // Asset to withdraw (defaults to USDC)
  providerId?: PerpsProviderType; // Multi-provider: optional provider override for routing
  environmentType?: string; // UI surface. Omitted from events when unset.
};

export type WithdrawResult = {
  success: boolean;
  txHash?: string;
  error?: string;
  /** Stable classification for a failed withdrawal. */
  errorCode?: PerpsErrorCode;
  /** Provider-tagged details. Raw venue text is excluded. */
  errorDetails?: PerpsErrorDetails;
  withdrawalId?: string; // Unique ID for tracking
  estimatedArrivalTime?: number; // Provider-specific arrival time
};

export type TransferBetweenDexsParams = {
  sourceDex: string; // Source DEX name ('' = main DEX, 'xyz' = HIP-3 DEX)
  destinationDex: string; // Destination DEX name ('' = main DEX, 'xyz' = HIP-3 DEX)
  amount: string; // USDC amount to transfer
};

export type TransferBetweenDexsResult = {
  success: boolean;
  txHash?: string;
  error?: string;
  /** Stable classification for a failed transfer. */
  errorCode?: PerpsErrorCode;
  /** Provider-tagged details. Raw venue text is excluded. */
  errorDetails?: PerpsErrorDetails;
};

export type GetSupportedPathsParams = {
  isTestnet?: boolean; // Optional: override current testnet state
  assetId?: CaipAssetId; // Optional: filter by specific asset
  symbol?: string; // Optional: filter by asset symbol (e.g., 'USDC')
  chainId?: CaipChainId; // Optional: filter by chain (CAIP-2 format)
};

/**
 * Selects the provider route whose withdrawal destination should be resolved.
 * Accepts the same optional route `withdraw` accepts.
 */
export type ResolveWithdrawalRouteParams = {
  providerId?: PerpsProviderType;
};

/**
 * The venue a withdrawal will sign on, or the same refusal `withdraw` returns
 * when several venues are registered and no route is named.
 */
export type WithdrawalRoute =
  | { status: 'resolved'; providerId: PerpsProviderType }
  | {
      status: 'route_required';
      error: Extract<PerpsErrorCode, 'PROVIDER_ROUTE_REQUIRED'>;
    };
