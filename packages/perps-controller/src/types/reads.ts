import type { Hex } from '@metamask/byte-utils';
import type { CaipAccountId } from '@metamask/utils';

import type { AccountState } from './account.js';
import type { Order } from './orders.js';
import type { Position } from './positions.js';
import type { PerpsProviderType } from './provider.js';

export type GetHistoricalPortfolioParams = {
  accountId?: CaipAccountId; // Optional: defaults to selected account
};

export type HistoricalPortfolioResult = {
  accountValue1dAgo: string;
  timestamp: number;
};

// Parameter interfaces - all fully optional for better UX
export type CheckEligibilityParams = {
  blockedRegions: string[]; // List of blocked region codes (e.g., ['US', 'CN'])
  geoLocation: string; // User's geolocation from GeolocationController
};

export type GetPositionsParams = {
  /**
   * Skip protection lookup for reads that only need position data.
   *
   * @internal
   */
  includeProtection?: boolean;
  /** Reject unavailable discovery instead of returning an empty position list. */
  throwOnUnavailable?: boolean;
  accountId?: CaipAccountId; // Optional: defaults to selected account
  includeHistory?: boolean; // Optional: include historical positions
  skipCache?: boolean; // Optional: bypass WebSocket cache and force API call (default: false)
  standalone?: boolean; // Optional: lightweight mode - skip full initialization, use standalone HTTP client (no wallet/WebSocket needed)
  userAddress?: string; // Optional: required when standalone is true - user address to query positions for
};

export type GetUserDataSnapshotParams = {
  userAddress: string;
  identity: {
    provider: 'hyperliquid';
    network: 'mainnet' | 'testnet';
    hip3ConfigVersion: number;
    dexes: string[];
  };
};

export type PerpsUserDataSnapshot = {
  positions: Position[];
  orders: Order[];
  accountState: AccountState;
  identity: GetUserDataSnapshotParams['identity'] & { address: string };
};

export type GetOrderFillsParams = {
  /** Reject unavailable history with a venue error code. Aggregated reads throw
   * HistoryDiscoveryError with the successfully fetched rows. */
  throwOnUnavailable?: boolean;
  accountId?: CaipAccountId; // Optional: defaults to selected account
  user?: Hex; // Optional: user address (defaults to selected account)
  startTime?: number; // Optional: start timestamp (Unix milliseconds)
  endTime?: number; // Optional: end timestamp (Unix milliseconds)
  limit?: number; // Optional: max number of results for pagination
  /** Hyperliquid grouping hint. Lighter always marks its per-execution rows as unaggregated. */
  aggregateByTime?: boolean;
};

/**
 * Parameters for getOrFetchFills - optimized cache-first fill retrieval.
 * Subset of GetOrderFillsParams for cache filtering.
 */
export type GetOrFetchFillsParams = {
  /** Reject unavailable history with a venue error code. Aggregated reads throw
   * HistoryDiscoveryError with the successfully fetched rows. */
  throwOnUnavailable?: boolean;
  startTime?: number; // Optional: start timestamp (Unix milliseconds)
  symbol?: string; // Optional: filter by symbol
};

export type GetOrdersParams = {
  /** Reject unavailable open-order discovery instead of returning an empty list.
   * Strict reads throw OrderDiscoveryError carrying any successfully fetched orders. */
  throwOnUnavailable?: boolean;
  accountId?: CaipAccountId; // Optional: defaults to selected account
  startTime?: number; // Optional: start timestamp (Unix milliseconds)
  endTime?: number; // Optional: end timestamp (Unix milliseconds)
  limit?: number; // Optional: max number of results for pagination
  offset?: number; // Optional: offset for pagination
  skipCache?: boolean; // Optional: bypass WebSocket cache and force API call (default: false)
  standalone?: boolean; // Optional: lightweight mode - skip full initialization, use standalone HTTP client (no wallet/WebSocket needed)
  userAddress?: string; // Optional: required when standalone is true - user address to query orders for
};

/**
 * Options for cache-aware provider read calls (getOrders, getOrderFills, etc.).
 * Provider-agnostic: providers without inner caches can ignore; providers that
 * cache at the service layer (e.g. HyperLiquid) must honor forceRefresh.
 */
export type PerpsReadOptions = {
  /** Bypass any provider-internal cache. Used for user-initiated refresh (pull-to-refresh). */
  forceRefresh?: boolean;
};

export type GetFundingParams = {
  /** Reject unavailable history with a venue error code. Aggregated reads throw
   * HistoryDiscoveryError with the successfully fetched rows. */
  throwOnUnavailable?: boolean;
  accountId?: CaipAccountId; // Optional: defaults to selected account
  startTime?: number; // Optional: start timestamp (Unix milliseconds)
  endTime?: number; // Optional: end timestamp (Unix milliseconds)
  /** On Lighter, maximum number of newest matching payments across pages;
   * a non-positive limit requests no rows. */
  limit?: number;
  offset?: number; // Optional: offset for pagination (not supported on Lighter)
};

export type Funding = {
  symbol: string; // Asset symbol (e.g., 'ETH', 'BTC')
  amountUsd: string; // Funding amount in USD (positive = received, negative = paid)
  rate?: string; // Funding rate applied (undefined when not available from provider)
  timestamp: number; // Funding payment timestamp
  /** More payments from this venue may remain at this timestamp or earlier. */
  historyTruncated?: true;
  transactionHash?: string; // Present only if it identifies a real transaction
  providerId?: PerpsProviderType; // Venue that served this row (injected by aggregator)
};
