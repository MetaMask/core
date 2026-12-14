import type { AccountState } from './account.js';
import type { PerpsProvider } from './index.js';
import type { PerpsPlatformDependencies } from './platform.js';
import type { PerpsProviderType } from './provider.js';

/**
 * Aggregation mode for read operations.
 * - 'all': Aggregate data from all registered providers
 * - 'active': Only aggregate from providers with active connections
 * - 'specific': Aggregate from a specific subset of providers
 */
export type AggregationMode = 'all' | 'active' | 'specific';

/**
 * Routing strategy for write operations. Only 'default_provider' is supported.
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
