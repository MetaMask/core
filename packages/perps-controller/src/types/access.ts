import type { Hex } from '@metamask/utils';

import type { AccountState, PerpsProvider } from './index.js';
import type { PerpsPlatformDependencies } from './platform.js';
import type { PerpsProviderType } from './provider.js';

// ============================================================================
// Multi-Provider Aggregation Types (Phase 1)
// ============================================================================

/**
 * Active provider mode for PerpsController state.
 * - Direct providers: 'hyperliquid', 'lighter'
 * - 'aggregated': Multi-provider aggregation mode
 */
export type PerpsActiveProviderMode = PerpsProviderType | 'aggregated';

/**
 * What a wallet may do on a venue. More levels may be added later.
 */
export type PerpsVenueAccessLevel = 'trade' | 'view';

/**
 * Access to one venue: a provider and one of its market sources.
 */
export type PerpsVenueAccess = Readonly<{
  providerId: PerpsProviderType;
  /** As in `PerpsMarketData.marketSource`; null is the provider's main venue. */
  marketSource: string | null;
  /** Whether the venue's markets are shown. */
  listed: boolean;
  access: PerpsVenueAccessLevel;
}>;

/**
 * A regulated program, such as a permissioned venue behind a KYC partner.
 */
export type PerpsProgram = Readonly<{
  id: string;
  /** Whether onboarding is offered in the caller's region. */
  enrollable: boolean;
  /** Venues for wallets enrolled in this program. */
  venues: readonly PerpsVenueAccess[];
}>;

/**
 * Access policy served by the backend for the caller's region.
 */
export type PerpsAccessPolicy = Readonly<{
  venues: readonly PerpsVenueAccess[];
  programs: readonly PerpsProgram[];
  ttlSeconds: number;
}>;

/**
 * Venue access resolved for the selected wallet. A venue missing from
 * `venues` is hidden and blocked.
 */
export type PerpsAccess = Readonly<{
  address: Hex;
  // Mutable array type so the value fits controller state (`Json`).
  venues: PerpsVenueAccess[];
}>;

/**
 * A wallet's state in a program venue.
 */
export type PerpsEnrollment = 'approved' | 'reduceOnly' | 'none';

/**
 * Aggregation mode for read operations.
 * - 'all': Aggregate data from all registered providers
 * - 'active': Only aggregate from providers with active connections
 * - 'specific': Aggregate from a specific subset of providers
 */
export type AggregationMode = 'all' | 'active' | 'specific';

/**
 * Routing strategy for write operations.
 * Phase 1 only supports 'default_provider' - advanced strategies deferred to Phase 3.
 */
export type RoutingStrategy = 'default_provider';

/**
 * Configuration for AggregatedPerpsProvider
 */
export type AggregatedProviderConfig = {
  /** Map of provider ID to provider instance */
  providers: Map<PerpsProviderType, PerpsProvider>;
  /** Default provider for write operations when providerId not specified */
  defaultProvider: PerpsProviderType;
  /** Aggregation mode for read operations (default: 'all') */
  aggregationMode?: AggregationMode;
  /** Platform dependencies for logging, metrics, etc. */
  infrastructure: PerpsPlatformDependencies;
  /** Whether the providers run on testnet; tags the errors it logs. */
  isTestnet?: boolean;
};

/**
 * Provider-specific error with context for multi-provider error handling
 */
export type ProviderError = {
  /** Which provider the error originated from */
  providerId: PerpsProviderType;
  /** Human-readable error message */
  message: string;
  /** Original error object if available */
  originalError?: Error;
  /** Whether the operation can be retried */
  isRetryable?: boolean;
};

/**
 * Aggregated account state combining data from multiple providers
 */
export type AggregatedAccountState = {
  /** Combined totals across all providers */
  total: AccountState;
  /** Per-provider breakdown */
  byProvider: Map<PerpsProviderType, AccountState>;
};
