import type { Hex } from '@metamask/byte-utils';

import type { PerpsErrorDetails } from '../errors.js';
import type { PerpsErrorCode } from '../perpsErrorCodes.js';
import type { LighterProvider } from '../providers/LighterProvider.js';
import type { PerpsActiveProviderMode } from './access.js';
import type { LighterSignerBridge } from './lighter-types.js';
import type { OrderDirection, OrderType } from './perps-types.js';
import type {
  PerpsAgentAccount,
  PerpsAgentSigner,
  PerpsSelectedPaymentToken,
} from './platform.js';
import type { MarginMode } from './positions.js';
import type { PerpsProviderType } from './provider.js';

// Trade configuration saved per market per network
export type TradeConfiguration = {
  leverage?: number; // Last used leverage for this market
  marginMode?: MarginMode; // Last Isolated/Cross pick for this market
  // Pending trade configuration (temporary, expires after 30 seconds)
  pendingConfig?: {
    amount?: string; // Order size in USD
    leverage?: number; // Leverage
    takeProfitPrice?: string; // Take profit price
    stopLossPrice?: string; // Stop loss price
    limitPrice?: string; // Limit price (for limit orders)
    orderType?: OrderType; // Market vs limit
    reduceOnly?: boolean; // Whether the order may only reduce a position
    timestamp: number; // When the config was saved (for expiration check)
  };
};

export type ToggleTestnetResult = {
  success: boolean;
  isTestnet: boolean;
  error?: string;
  /** Stable classification when the network toggle fails. */
  errorCode?: PerpsErrorCode;
  /** Provider-tagged details. Raw venue text is excluded. */
  errorDetails?: PerpsErrorDetails;
};

export type SwitchProviderResult = {
  success: boolean;
  providerId: PerpsActiveProviderMode;
  error?: string;
};

/**
 * Result of setting the default provider used by aggregated-mode routing.
 *
 * `setDefaultProvider` never re-initializes the controller or reconnects
 * any stream, so there is no asynchronous work to await.
 */
export type SetDefaultProviderResult = {
  success: boolean;
  defaultProvider: PerpsProviderType;
  error?: string;
};

/**
 * Temporary trade configuration captured while a placement flow is
 * interrupted. Expires after `PERPS_CONSTANTS.PendingTradeConfigurationTtlMs`.
 */
export type PerpsPendingTradeConfiguration = {
  amount?: string; // Order size in USD
  leverage?: number; // Leverage
  takeProfitPrice?: string; // Take profit price
  stopLossPrice?: string; // Stop loss price
  limitPrice?: string; // Limit price (for limit orders)
  orderType?: OrderType; // Market vs limit
  reduceOnly?: boolean; // Whether the order may only reduce a position
  direction?: OrderDirection; // Long vs short
  /** When user used pay-with-token in PerpsPayRow: minimal token shape to restore selection */
  selectedPaymentToken?: PerpsSelectedPaymentToken | null;
  timestamp: number; // When the config was saved (for expiration check)
};

/**
 * Persisted per-market trade configuration: leverage, order-book grouping,
 * margin mode and the expiring pending config.
 */
export type PerpsTradeConfiguration = {
  leverage?: number; // Last used leverage for this market
  orderBookGrouping?: number; // Persisted price grouping for order book
  marginMode?: MarginMode; // Last Isolated/Cross pick for this market
  pendingConfig?: PerpsPendingTradeConfiguration;
};

/**
 * Trade configurations keyed by provider id and then market symbol, so a
 * value saved for one venue (for example HyperLiquid BTC) never applies to
 * the same symbol on another venue.
 */
export type PerpsProviderTradeConfigurations = {
  [providerId: string]: { [marketSymbol: string]: PerpsTradeConfiguration };
};

export type LiveDataConfig = {
  priceThrottleMs?: number; // ms between price updates (default: 2000)
  positionThrottleMs?: number; // ms between position updates (default: 5000)
  maxUpdatesPerSecond?: number; // hard limit to prevent UI blocking
};

export type PerpsControllerConfig = {
  /**
   * Fallback blocked regions to use when RemoteFeatureFlagController fails to fetch.
   * The fallback is set by default if defined and replaced with remote block list once available.
   */
  fallbackBlockedRegions?: string[];
  /**
   * Fallback HIP-3 equity perps master switch to use when RemoteFeatureFlagController fails to fetch.
   * Controls whether HIP-3 (builder-deployed) DEXs are enabled.
   * The fallback is set by default if defined and replaced with remote feature flag once available.
   */
  fallbackHip3Enabled?: boolean;
  /**
   * Fallback HIP-3 market allowlist to use when RemoteFeatureFlagController fails to fetch.
   * Empty array = enable all markets (discovery mode), non-empty = allowlist specific markets.
   * Supports wildcards: "xyz:*" (all xyz markets), "xyz" (shorthand for "xyz:*"), "BTC" (main DEX market).
   * Only applies when HIP-3 is enabled.
   * The fallback is set by default if defined and replaced with remote feature flag once available.
   */
  fallbackHip3AllowlistMarkets?: string[];
  /**
   * Fallback HIP-3 market blocklist to use when RemoteFeatureFlagController fails to fetch.
   * Empty array = no blocking, non-empty = block specific markets.
   * Supports wildcards: "xyz:*" (block all xyz markets), "xyz" (shorthand for "xyz:*"), "BTC" (block main DEX market).
   * Always applied regardless of HIP-3 enabled state.
   * The fallback is set by default if defined and replaced with remote feature flag once available.
   */
  fallbackHip3BlocklistMarkets?: string[];

  /**
   * Override for the maximum allowed deviation of a market's price from its oracle
   * (reference) price before it is reported as untradable (`PriceUpdate.isTradable`),
   * as a decimal fraction (e.g. `0.95` = 95%). Protocol-agnostic: each provider applies
   * its own default when omitted (HyperLiquid uses
   * `HYPERLIQUID_CONFIG.OraclePriceDeviationLimit`, `0.95`). Lets a client tune the
   * threshold without a package release.
   */
  fallbackPriceDeviationLimit?: number;

  /**
   * Per-provider credentials and configuration.
   * Nested by provider name so each provider's settings are self-contained
   * and new protocols can be added without polluting the top-level config.
   * Passed from the init file where `process.env.X` is babel-transformed at build time.
   */
  providerCredentials?: PerpsProviderCredentials;
};

export type HyperLiquidCredentials = {
  /** Builder fee wallet address for testnet. Empty/omitted = uses BUILDER_FEE_CONFIG default. */
  builderAddressTestnet?: string;
  /** Builder fee wallet address for mainnet. Empty/omitted = uses BUILDER_FEE_CONFIG default. */
  builderAddressMainnet?: string;
  /** Dedicated subscription waiver builder for testnet. */
  subscriptionBuilderAddressTestnet?: string;
  /** Dedicated subscription waiver builder for mainnet. */
  subscriptionBuilderAddressMainnet?: string;
  /**
   * Resolves the agent approved for a main account on a network, or null to
   * sign with the main account (for example while the wallet is locked). Asked
   * when an L1 action (order, cancel, leverage, ...) is signed, unless the
   * account and network are bound through `PerpsController:setAgentSigner`.
   * An agent is kept until `setAgentSigner`, `clearAgentSigners` or a venue
   * rejection; null and failures are asked again at the next L1 action.
   * User-signed actions (builder fee, withdraw, ...) stay on the main account.
   * An agent whose signing throws stays in use: call
   * `PerpsController:clearAgentSigners` when its key locks.
   */
  getAgentSigner?: (
    account: PerpsAgentAccount,
  ) => Promise<PerpsAgentSigner | null>;
  /**
   * Called when the venue rejects an agent (revoked or expired, for example
   * after the user approved another agent under its name). The venue either
   * names the agent as an unknown wallet or answers the request it signed
   * with "Must deposit before performing actions"; the latter counts only
   * when `extraAgents` no longer lists the agent, or lists it past its
   * `validUntil` by this device's clock. That list holds named agents, so
   * approve the agent with a name. The provider
   * has dropped it, with a `setAgentSigner` binding to it, and the next L1
   * action asks `getAgentSigner` again, so re-check the approval before
   * answering. The rejected action failed with `KEYRING_LOCKED`. It gets the
   * agent's `address` as the `PerpsAgentSigner` supplied it. It is called
   * once per rejected write, so writes already in flight with the same agent
   * call it again: prompt the user at most once per agent.
   */
  onAgentRejected?: (account: PerpsAgentAccount, agentAddress: Hex) => void;
};

export type LighterCredentials = {
  /** Explicit bounded Chase probe on the actual testnet provider; ignored on mainnet. */
  chaseTestnetProbe?: boolean;
  /**
   * How long the Lighter socket stays open after its last listener leaves,
   * in milliseconds (defaults to `LIGHTER_SOCKET_IDLE_CLOSE_MS`, 30 s).
   */
  socketIdleCloseMs?: number;
  /** Whether Lighter provider is enabled via local env var. */
  enabled?: boolean;
  /** Lighter account index override (testnet tooling). */
  accountIndexTestnet?: number;
  accountIndexMainnet?: number;
  /**
   * MetaMask's Lighter fee collector account index — the integrator the
   * MetaMask fee accrues to — per network. Fees apply only when the
   * client configured the index for the network it runs on; the index is
   * never defaulted, so a collector account charging itself is impossible
   * unless a client explicitly passes its own.
   *
   * TODO(core): Lighter has confirmed only the MAINNET collector indexes
   * (Terminal 768703, Mobile 768706, Extension 768705). The testnet
   * indexes are not known yet: leave `integratorAccountIndexTestnet`
   * unset until Lighter confirms them. An unset index leaves the
   * integrator fee off for the network and defers the MetaMask tier
   * move, because the venue grants the private MetaMask tier only to
   * accounts that have approved the integrator (Partner Attribution).
   */
  integratorAccountIndexTestnet?: number;
  integratorAccountIndexMainnet?: number;
  /**
   * Preferred trading-key slot (defaults to LIGHTER_DEFAULT_API_KEY_INDEX).
   * Discovery-capable bridges may select another matching or unused slot.
   */
  apiKeyIndex?: number;
  /**
   * Client-owned Lighter signer. The client creates and persists the venue
   * key behind this bridge; Core receives only signing results and public
   * registration data, matching the injected-wallet boundary used by
   * HyperLiquid.
   *
   * Mobile uses an off-screen WebView bridge; headless clients may use an
   * in-process WASM bridge.
   * Optional — without it the Lighter provider is read-only. Lives on the
   * Lighter credentials bag, not PerpsPlatformDependencies, so the shared
   * platform surface stays venue-agnostic.
   */
  signerBridge?: LighterSignerBridge;
  /**
   * Loads the Lighter provider module. Clients whose bundler cannot load the
   * controller's own bundler-ignored import (for example Next.js) pass
   * `() => import('@metamask/perps-controller/providers/lighter')`, so only
   * clients that import that path bundle Lighter. Without it the controller
   * imports the module itself.
   */
  loadProvider?: () => Promise<{ LighterProvider: typeof LighterProvider }>;
};

export type PerpsProviderCredentials = {
  hyperliquid?: HyperLiquidCredentials;
  lighter?: LighterCredentials;
};
