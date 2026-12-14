import type { Hex } from '@metamask/utils';
import { hasProperty } from '@metamask/utils';

import type {
  MarketInfo,
  PerpsFeeResolverScope,
  PerpsMarketData,
  PerpsSubscriptionBenefits,
  PerpsTradingFeeGrant,
  TerminalAssetMetadata,
} from './index.js';

// ============================================================================
// Injectable Dependency Interfaces
// These interfaces enable dependency injection for platform-specific services,
// allowing PerpsController to be moved to core without mobile-specific imports.
// ============================================================================

/**
 * Severity levels accepted by platform loggers, mirroring Sentry's severity
 * scale. Consumers that do not forward the field keep their own default.
 */
export type PerpsErrorLevel =
  | 'fatal'
  | 'error'
  | 'warning'
  | 'log'
  | 'info'
  | 'debug';

/**
 * Injectable logger interface for error reporting.
 * Allows core package to be platform-agnostic (mobile: Sentry, extension: different impl)
 */
export type PerpsLogger = {
  error(
    error: Error,
    options?: {
      /**
       * Severity the consumer's logger should report the error at. Omitted
       * means the consumer's default (typically `error`); consumers that do
       * not forward the field keep their existing behaviour.
       */
      level?: PerpsErrorLevel;
      /**
       * Sentry fingerprint for consumers that forward it, letting a caller
       * group related reports away from the default stack-trace grouping.
       */
      fingerprint?: string[];
      tags?: Record<string, string | number>;
      context?: { name: string; data: Record<string, unknown> };
      extras?: Record<string, unknown>;
    },
  ): void;
};

/**
 * Analytics events specific to Perps feature.
 * These are the actual event names sent to analytics backend.
 * Values must match the corresponding MetaMetricsEvents values in mobile for compatibility.
 *
 * When migrating to core monorepo, this enum travels with PerpsController.
 */
export enum PerpsAnalyticsEvent {
  WithdrawalTransaction = 'Perp Withdrawal Transaction',
  TradeTransaction = 'Perp Trade Transaction',
  PositionCloseTransaction = 'Perp Position Close Transaction',
  OrderCancelTransaction = 'Perp Order Cancel Transaction',
  ScreenViewed = 'Perp Screen Viewed',
  UiInteraction = 'Perp UI Interaction',
  RiskManagement = 'Perp Risk Management',
  PerpsError = 'Perp Error',
  AccountSetup = 'Perp Account Setup',
  // New funnel + search events.
  // Names must match MetaMetrics/Mixpanel exactly; no other event names may be added.
  TransactionConsidered = 'Perp Transaction Considered',
  TradeQuoteReceived = 'Perp Trade Quote Received',
  SearchQuery = 'Perp Search Query',
  SearchResultTapped = 'Perp Search Result Tapped',
  SearchAbandoned = 'Perp Search Abandoned',
}

/**
 * UTM / discovery attribution context for Perps analytics.
 *
 * Held transiently in-memory by PerpsController (never persisted in state) and
 * merged into analytics event properties so client-originated UTM attribution
 * can be propagated onto core-emitted transaction events.
 */
export type PerpsAttributionContext = {
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  utmContent?: string;
  utmTerm?: string;
};

/**
 * Perps-specific trace names. These must match TraceName enum values in mobile.
 * When in core monorepo, this defines the valid trace names for Perps operations.
 */
export type PerpsTraceName =
  | 'Perps Open Position'
  | 'Perps Close Position'
  | 'Perps Deposit'
  | 'Perps Withdraw'
  | 'Perps Place Order'
  | 'Perps Edit Order'
  | 'Perps Cancel Order'
  | 'Perps Update TP/SL'
  | 'Perps Update Margin'
  | 'Perps Flip Position'
  | 'Perps Market Data Update'
  | 'Perps Order View'
  | 'Perps Tab View'
  | 'Perps Market List View'
  | 'Perps Position Details View'
  | 'Perps Adjust Margin View'
  | 'Perps Order Details View'
  | 'Perps Order Book View'
  | 'Perps Flip Position Sheet'
  | 'Perps Transactions View'
  | 'Perps Order Fills Fetch'
  | 'Perps Orders Fetch'
  | 'Perps Funding Fetch'
  | 'Perps Get Positions'
  | 'Perps Get Account State'
  | 'Perps Get Historical Portfolio'
  | 'Perps Get Markets'
  | 'Perps Get Market Data With Prices'
  | 'Perps Fetch Historical Candles'
  | 'Perps WebSocket Connected'
  | 'Perps WebSocket Disconnected'
  | 'Perps WebSocket First Positions'
  | 'Perps WebSocket First Orders'
  | 'Perps WebSocket First Account'
  | 'Perps Data Lake Report'
  | 'Perps Rewards API Call'
  | 'Perps Close Position View'
  | 'Perps Withdraw View'
  | 'Perps Connection Establishment'
  | 'Perps Account Switch Reconnection'
  | 'Perps Market Data Preload'
  | 'Perps User Data Preload';

/**
 * Perps trace name constants. Values match TraceName enum in mobile.
 * When in core, these ARE the source of truth - mobile will re-export from core.
 */
export const PerpsTraceNames = {
  // Trading operations
  PlaceOrder: 'Perps Place Order',
  EditOrder: 'Perps Edit Order',
  CancelOrder: 'Perps Cancel Order',
  ClosePosition: 'Perps Close Position',
  UpdateTpsl: 'Perps Update TP/SL',
  UpdateMargin: 'Perps Update Margin',
  FlipPosition: 'Perps Flip Position',

  // Account operations
  Withdraw: 'Perps Withdraw',
  Deposit: 'Perps Deposit',

  // Market data
  GetPositions: 'Perps Get Positions',
  GetAccountState: 'Perps Get Account State',
  GetMarkets: 'Perps Get Markets',
  GetMarketDataWithPrices: 'Perps Get Market Data With Prices',
  OrderFillsFetch: 'Perps Order Fills Fetch',
  OrdersFetch: 'Perps Orders Fetch',
  FundingFetch: 'Perps Funding Fetch',
  GetHistoricalPortfolio: 'Perps Get Historical Portfolio',
  FetchHistoricalCandles: 'Perps Fetch Historical Candles',

  // Data lake
  DataLakeReport: 'Perps Data Lake Report',

  // WebSocket
  WebsocketConnected: 'Perps WebSocket Connected',
  WebsocketDisconnected: 'Perps WebSocket Disconnected',
  WebsocketFirstPositions: 'Perps WebSocket First Positions',
  WebsocketFirstOrders: 'Perps WebSocket First Orders',
  WebsocketFirstAccount: 'Perps WebSocket First Account',

  // Other
  RewardsApiCall: 'Perps Rewards API Call',
  ConnectionEstablishment: 'Perps Connection Establishment',
  AccountSwitchReconnection: 'Perps Account Switch Reconnection',
  MarketDataPreload: 'Perps Market Data Preload',
  UserDataPreload: 'Perps User Data Preload',
} as const satisfies Record<string, PerpsTraceName>;

/**
 * Perps trace operation constants. Values match TraceOperation enum in mobile.
 * These categorize traces by type of operation for Sentry/observability filtering.
 */
export const PerpsTraceOperations = {
  Operation: 'perps.operation',
  OrderSubmission: 'perps.order_submission',
  PositionManagement: 'perps.position_management',
} as const;

/**
 * Values allowed in trace data/tags. Matches Sentry's TraceValue type.
 */
export type PerpsTraceValue = string | number | boolean;

/**
 * Terminal status of a Perps trace.
 *
 * Platform adapters map this value to their tracing SDK's span status.
 */
export type PerpsTraceStatus = 'ok' | 'error';

/**
 * Properties allowed in analytics events. More constrained than unknown.
 * Named PerpsAnalyticsProperties to avoid conflict with PERPS_EVENT_PROPERTY
 * constant object from eventNames.ts (which contains property key names).
 */
export type PerpsAnalyticsProperties = Record<
  string,
  string | number | boolean | Record<string, string> | null | undefined
>;

/**
 * Injectable metrics interface for analytics.
 * Allows core package to work with different analytics backends.
 */
export type PerpsMetrics = {
  isEnabled(): boolean;

  /**
   * Track a Perps-specific analytics event with properties.
   * This abstracts away the MetricsEventBuilder pattern used in mobile.
   *
   * @param event - The Perps analytics event type (enum with actual event name values)
   * @param properties - Type-safe key-value properties to attach to the event
   */
  trackPerpsEvent(
    event: PerpsAnalyticsEvent,
    properties: PerpsAnalyticsProperties,
  ): void;
};

/**
 * Injectable debug logger for development logging.
 * Only logs in development mode.
 * Accepts `unknown` to allow logging error objects from catch blocks.
 */
export type PerpsDebugLogger = {
  log(...args: unknown[]): void;
};

/**
 * Injectable stream manager interface for pause/resume during critical operations.
 *
 * WHY THIS IS NEEDED:
 * PerpsStreamManager is a React-based mobile-specific singleton that:
 * - Uses React Context for subscription management
 * - Uses react-native-performance for tracing
 * - Directly accesses Engine.context (mobile singleton pattern)
 * - Manages WebSocket connections with throttling/caching
 *
 * PerpsController only needs pause/resume during critical operations (withStreamPause method)
 * to prevent stale UI updates during batch operations. The minimal interface allows:
 * - Mobile: Wrap existing singleton (streamManager[channel].pause())
 * - Extension: Implement with whatever streaming solution they use
 */
/**
 * Injectable stream manager interface for pause/resume during critical operations.
 *
 * WHY THIS IS NEEDED:
 * PerpsStreamManager is a React-based mobile-specific singleton that:
 * - Uses React Context for subscription management
 * - Uses react-native-performance for tracing
 * - Directly accesses Engine.context (mobile singleton pattern)
 * - Manages WebSocket connections with throttling/caching
 *
 * PerpsController only needs pause/resume during critical operations (withStreamPause method)
 * to prevent stale UI updates during batch operations. The minimal interface allows:
 * - Mobile: Wrap existing singleton (streamManager[channel].pause())
 * - Extension: Implement with whatever streaming solution they use
 */
export type PerpsStreamManager = {
  /**
   * @deprecated Core pauses its own stream channels. Still called for one
   * release so a client-side stream manager keeps working.
   */
  pauseChannel(channel: string): void;
  /**
   * @deprecated Core resumes its own stream channels. Still called for one
   * release so a client-side stream manager keeps working.
   */
  resumeChannel(channel: string): void;
  clearAllChannels(): void;
};

/**
 * Injectable performance monitor interface.
 * Wraps react-native-performance or browser Performance API.
 */
export type PerpsPerformance = {
  now(): number;
  /**
   * Optional platform hook invoked once after constructor disk hydration.
   * Receives `performance.now()` — not a Sentry write.
   */
  onControllerConstructed?: (monotonicMs: number) => void;
};

type PerpsSetMeasurement = ((
  name: string,
  value: number,
  unit: string,
) => void) &
  ((name: string, value: number, unit: string, id: string) => void);

/**
 * Injectable tracer interface for Sentry/observability tracing.
 * Services use this to create spans and measure operation durations.
 *
 * Note: trace() returns void because services use name/id pairs to identify traces.
 * The actual span management is handled internally by the platform adapter.
 */
export type PerpsTracer = {
  trace(params: {
    name: PerpsTraceName;
    id: string;
    op: string;
    tags?: Record<string, PerpsTraceValue>;
    data?: Record<string, PerpsTraceValue>;
  }): void;

  endTrace(params: {
    name: PerpsTraceName;
    id: string;
    status?: PerpsTraceStatus;
    data?: Record<string, PerpsTraceValue>;
  }): void;

  setMeasurement: PerpsSetMeasurement;

  addBreadcrumb(breadcrumb: {
    category: string;
    message: string;
    level: 'fatal' | 'error' | 'warning' | 'log' | 'info' | 'debug';
    data?: Record<string, unknown>;
  }): void;
};

// ============================================================================
// Minimal local types for cross-controller DI (no external controller imports)
// ============================================================================

/**
 * Minimal typed-message params passed to keyring for EIP-712 signing.
 * Structurally matches KeyringController's TypedMessageParams.
 */
export type PerpsTypedMessageParams = {
  from: string;
  data: unknown;
};

/**
 * EIP-712 payload produced by the HyperLiquid SDK, signed with
 * `eth_signTypedData_v4` semantics. `types` includes the `EIP712Domain`
 * entry derived from `domain`, as `eth_signTypedData_v4` expects.
 */
export type PerpsTypedDataPayload = {
  domain: {
    name: string;
    version: string;
    chainId: number;
    verifyingContract: Hex;
  };
  types: Record<string, { name: string; type: string }[]>;
  primaryType: string;
  message: Record<string, unknown>;
};

/**
 * Client-implemented signer for the user's main EVM account. When provided,
 * the wallet services sign through it and never call `KeyringController`.
 * Clients that own a KeyringController omit it. The signing address still
 * comes from the messenger's selected account.
 */
export type PerpsAccountSigner = {
  /**
   * Sign EIP-712 typed data as `address`, exactly as given. HyperLiquid's
   * `domain.chainId` is not the wallet's connected chain: L1 actions signed
   * without an agent use 1337, and user-signed actions (builder fee,
   * withdraw, ...) use 1 unless `getChainId` is set. A wallet that only signs
   * for its connected chain (many EIP-1193 wallets) must route L1 actions
   * through an agent (see `providerCredentials.hyperliquid.getAgentSigner`)
   * and set `getChainId`.
   *
   * @param address - The account that signs.
   * @param payload - The typed data to sign.
   * @returns A 65-byte 0x-prefixed signature.
   */
  signTypedData(address: Hex, payload: PerpsTypedDataPayload): Promise<Hex>;

  /**
   * EIP-191 `personal_sign` as `address`. Required so a host that sets
   * `accountSigner` never falls back to `KeyringController` (Lighter signs
   * its venue-key registration this way).
   *
   * @param address - The account that signs.
   * @param message - Plaintext message to sign.
   * @returns A 65-byte 0x-prefixed signature.
   */
  signPersonalMessage(address: Hex, message: string): Promise<Hex>;

  /**
   * False while the signer cannot sign (e.g. wallet disconnected). Signing
   * then fails with `KEYRING_LOCKED`. Defaults to true.
   */
  isReady?(): boolean;

  /**
   * True when every signature needs a user confirmation (a hardware wallet,
   * or an interactive wallet such as a browser extension). HyperLiquid then
   * defers its optional init-time signing prompts to action time. When
   * omitted, the selected account's keyring type decides.
   */
  requiresSignatureConfirmation?(): boolean;

  /**
   * The chain the signer signs for, such as a browser wallet's connected
   * chain. HyperLiquid user-signed actions are then signed for it instead of
   * chain 1, so the wallet does not switch chains to sign them. Read at
   * every user-signed action.
   *
   * @returns The chain ID.
   */
  getChainId?(): Promise<number>;
};

/**
 * The main account and network an agent is approved for.
 */
export type PerpsAgentAccount = {
  /** The main account the agent acts for. */
  mainAddress: Hex;
  /** Whether the agent is approved on testnet rather than mainnet. */
  isTestnet: boolean;
};

/**
 * Host-owned delegated signer for a venue agent (HyperLiquid API wallet).
 * The host creates the key, gets it approved by the user's main account, and
 * keeps it; Core only asks it to sign. A viem local account satisfies this
 * shape.
 */
export type PerpsAgentSigner = {
  /** The agent account address. */
  address: Hex;

  /**
   * Sign EIP-712 typed data with the agent key.
   *
   * @param payload - The typed data to sign.
   * @returns A 65-byte 0x-prefixed signature.
   */
  signTypedData(payload: PerpsTypedDataPayload): Promise<Hex>;
};

/**
 * Minimal transaction params passed to TransactionController.addTransaction.
 * Only the fields PerpsController actually sets.
 */
export type PerpsTransactionParams = {
  from: string;
  to?: string;
  value?: string;
  data?: string;
  gas?: string;
};

/**
 * Options passed to TransactionController.addTransaction.
 */
export type PerpsAddTransactionOptions = {
  networkClientId: string;
  origin?: string;
  type?: string;
  skipInitialGasEstimate?: boolean;
};

/**
 * Minimal account shape read from AccountTreeController.
 * Only the fields PerpsController and its services actually use.
 */
export type PerpsInternalAccount = {
  address: string;
  type: string;
  id: string;
};

/**
 * Minimal remote feature flag state shape.
 * Only the remoteFeatureFlags record is needed by PerpsController.
 */
export type PerpsRemoteFeatureFlagState = {
  remoteFeatureFlags: Record<string, unknown>;
};

/**
 * Injectable interface for the Terminal-market service.
 *
 * `MarketDataService` programs against this contract so the concrete
 * `TerminalMarketService` class (which lives in `services/`) never leaks
 * into the types barrel — callers can supply any implementation that
 * satisfies the shape (production, stub, mock, etc.).
 */
export type PerpsTerminalMarketService = {
  fetchMarkets(): Promise<{
    markets: MarketInfo[];
    metadata: Map<string, TerminalAssetMetadata>;
  }>;
  clearCache(): void;
  logError(error: unknown, method: string): void;
  fetchGlobalSnapshot?(
    request: PerpsGlobalSnapshotRequest,
  ): Promise<PerpsGlobalSnapshotResult>;
};

/**
 * Exact identity a client expects from an atomic global Perps snapshot.
 * Lighter has a single DEX, so its `enabledDexes` is `['main']`.
 */
export type PerpsGlobalSnapshotRequest = {
  provider: 'hyperliquid' | 'lighter';
  network: 'mainnet' | 'testnet';
  enabledDexes: string[];
};

/** Validated snapshot data and its source-bounded expiry. */
export type PerpsGlobalSnapshotResult = {
  markets: PerpsMarketData[];
  /**
   * Trading-rule rows for `markets`, in the same order. `getMarkets` reads
   * this instead of mapping the snapshot a second time.
   */
  marketInfos: MarketInfo[];
  expiresAt: number;
};

/**
 * Platform dependencies for PerpsController and services.
 *
 * Architecture:
 * - Observability: logger, debugLogger, metrics, performance, tracer
 * - Platform: streamManager (mobile/extension specific)
 * - Cache: cache invalidation for standalone queries
 * - Rewards: delegated rewards interaction (DI — no RewardsController in Core yet)
 *
 * Cross-controller communication uses the messenger pattern (messenger.call).
 * Only rewards remains as DI because RewardsController is not yet in Core.
 */
export type PerpsPlatformDependencies = {
  // === Observability (stateless utilities) ===
  logger: PerpsLogger;
  debugLogger: PerpsDebugLogger;
  metrics: PerpsMetrics;
  performance: PerpsPerformance;
  tracer: PerpsTracer;

  // === Platform Services (mobile/extension specific) ===
  /**
   * @deprecated Core's stream channels pause, rebind and reopen themselves
   * (`PerpsController.resubscribeStreams` replaces a client-side reconnect).
   * Still called for one release; a client without its own stream manager
   * can pass no-ops.
   */
  streamManager: PerpsStreamManager;

  // === Feature Flags (platform-specific version gating) ===
  featureFlags: {
    /**
     * Validate a version-gated feature flag against current app version.
     * Returns true if flag is enabled AND app meets minimum version,
     * false if flag is disabled, or undefined if flag is misconfigured/overridden.
     *
     * Platform-specific because it uses react-native-device-info (mobile)
     * or browser APIs (extension) to get the app version.
     */
    validateVersionGated(flag: VersionGatedFeatureFlag): boolean | undefined;
  };

  // === Market Data Formatting (platform-specific number formatting) ===
  marketDataFormatters: MarketDataFormatters;

  // === Cache Invalidation (for standalone query caches) ===
  cacheInvalidator: PerpsCacheInvalidator;

  // === Disk Cache (cold-start persistence) ===
  diskCache: {
    getItem(key: string): Promise<string | null>;
    getItemSync?(key: string): string | null;
    setItem(key: string, value: string): Promise<void>;
    removeItem(key: string): Promise<void>;
  };

  // === Terminal API (market metadata source) ===
  terminalApi?: {
    /** Full endpoint URL for the legacy perpetuals market-data endpoint. */
    marketDataUrl?: string;

    /**
     * Full endpoint URL for the schema-v4 atomic global Perps snapshot
     * (`GET /v4/perpetuals`).
     */
    globalSnapshotUrl?: string;

    /**
     * Full endpoint URL for the Perps access policy
     * (`GET /v1/perps/access-policy`). The controller appends `network`.
     */
    accessPolicyUrl?: string;
  };

  // === notify-perps API (Lighter account enrollment) ===
  notifyPerpsApi?: {
    /**
     * Base URL of the notify-perps API for the current environment (for
     * example `https://perps.api.cx.metamask.io`). Lighter accounts are
     * enrolled at `${baseUrl}/api/v1/lighter/accounts`. When omitted,
     * enrollment is skipped.
     */
    baseUrl?: string;
  };

  /** @deprecated Use `terminalApi.marketDataUrl`. */
  terminalApiUrl?: string;

  /**
   * Optional Terminal-market service instance for fetching structured market
   * metadata from the MetaMask Terminal API.
   *
   * When provided, `MarketDataService` uses this service to attempt the
   * Terminal API path before falling back to the provider.
   * Clients that do not use the Terminal API can omit this field.
   */
  terminalMarketService?: PerpsTerminalMarketService;

  // === Rewards (DI — no RewardsController in Core yet) ===
  rewards: {
    /**
     * Get the VIP and season fee discount for an account.
     *
     * Returns a numeric discount in basis points (e.g., 6500 = 65%), or `null`
     * when rewards state has not hydrated yet.
     *
     * Pass the perps MetaMask builder base fee in bips so the rewards
     * controller can convert an absolute VIP fee into a discount fraction.
     */
    getPerpsDiscountForAccount(
      caipAccountId: `${string}:${string}:${string}`,
      baseFeeBips: number,
    ): Promise<number | null>;

    /**
     * Get the independent trading fee grant for an explicit provider route.
     *
     * The client owns grant retrieval, authentication, payload validation, and
     * deciding which routes it supports. Core calls this only when the resolver
     * has an explicit scope, validates the returned fee, expiry, and exact scope
     * match after concurrent candidate work settles, and compares valid
     * candidates with the other fee sources.
     *
     * Optional so clients predating grant support retain their existing
     * behavior.
     */
    getPerpsTradingFeeGrant?(
      scope: PerpsFeeResolverScope,
    ): Promise<PerpsTradingFeeGrant | null>;

    /**
     * Call the listener when an answer of the two reads above may have changed
     * (a Rewards session started, ended or expired, or a tier changed), so fee
     * rate streams are priced again. Optional: without it they follow fills
     * and account changes only.
     */
    subscribeToPerpsFeeChanges?(listener: () => void): () => void;
  };

  // === Subscription (DI — benefits endpoint is owned by the Subscription team) ===
  /**
   * Optional subscription source for the unified fee resolver.
   *
   * The client owns the Profile JWT, so it performs
   * `GET /v1/profiles/{profileId}/benefits` and hands the perps controller the
   * parsed body. The controller caches the result stale-while-revalidate and
   * never awaits this call on the order-signing path.
   *
   * Omit it entirely on clients that do not ship the subscription waiver; the
   * resolver then falls back to the rewards and default sources.
   */
  subscription?: {
    /**
     * Read the current profile's subscription benefits.
     * Resolve `null` when there is no subscription to report (signed out, no
     * profile). Rejections are tolerated: the resolver keeps the previous
     * snapshot and never grants the waiver from a failed read.
     */
    getPerpsBenefits(): Promise<PerpsSubscriptionBenefits | null>;

    /**
     * Register the current HyperLiquid trading address (CAIP-10) against the
     * subscription profile, so a later fill can be attributed to it.
     *
     * Optional compatibility fallback for clients that do not register the
     * structural `SubscriptionController:registerAddress` action.
     */
    registerTradingAddress?(caipAccountId: string): Promise<void>;
  };

  // === Account Signer (DI — for clients without a KeyringController) ===
  /**
   * Optional signer for the user's main EVM account. When set, it takes
   * precedence over the `KeyringController:*` messenger actions.
   */
  accountSigner?: PerpsAccountSigner;
};

/**
 * Cache types that can be invalidated.
 * Used by standalone query caches (e.g., usePerpsPositionForAsset).
 */
export type PerpsCacheType = 'positions' | 'accountState' | 'markets';

/**
 * Parameters for invalidating a specific cache type.
 */
export type InvalidateCacheParams = {
  /** The type of cache to invalidate */
  cacheType: PerpsCacheType;
};

/**
 * Cache invalidation interface for standalone query caches.
 * Allows services to signal when data has changed without depending on
 * mobile-specific implementations.
 */
export type PerpsCacheInvalidator = {
  /**
   * Invalidate a specific cache type.
   * Notifies all subscribers that cached data is stale.
   */
  invalidate(params: InvalidateCacheParams): void;

  /**
   * Invalidate all cache types.
   */
  invalidateAll(): void;
};

// ============================================================================
// Market Data Formatting
// ============================================================================

/**
 * Injectable formatters for market data transformation.
 * Decouples marketDataTransform from mobile-specific intl/formatUtils imports.
 *
 * Range configs are opaque (unknown[]) because the concrete type
 * (FiatRangeConfig on mobile) is platform-specific. The formatter
 * implementation casts internally.
 */
export type MarketDataFormatters = {
  /** Format a number as a USD volume string (e.g., '$1.2B', '$850M') */
  formatVolume(value: number): string;
  /** Format a number as a USD fiat string with adaptive precision */
  formatPerpsFiat(value: number, options?: { ranges?: unknown[] }): string;
  /** Format a number as a percentage string (e.g., '2.50%', '-1.80%') */
  formatPercentage(percent: number): string;
  /** Universal price ranges for formatting (opaque to portable code) */
  priceRangesUniversal: unknown[];
};

// ============================================================================
// Payment Token (portable replacement for mobile-only AssetType)
// ============================================================================

/**
 * Minimal payment token for deposit flow.
 * Only the fields actually used by PerpsController are included.
 * Replaces the mobile-only AssetType (which extends TokenI and uses ImageSourcePropType).
 */
export type PaymentToken = {
  description?: string;
  address: string;
  chainId?: string;
  symbol?: string;
};

/**
 * Selected pay-with token shape used in PerpsController state, pending trade config,
 * selectors, and UI hooks. Use this type everywhere this shape is needed.
 */
export type PerpsSelectedPaymentToken = {
  description?: string;
  address: string;
  chainId: string;
  symbol?: string;
};

// ============================================================================
// Version-gated Feature Flag (portable)
// ============================================================================

/**
 * Structure for a version-gated feature flag from LaunchDarkly.
 * Portable: no platform-specific imports.
 */
export type VersionGatedFeatureFlag = {
  enabled: boolean;
  minimumVersion: string;
};

/**
 * Type guard for VersionGatedFeatureFlag.
 * Pure logic, no platform dependencies.
 *
 * @param value - The value to check.
 * @returns True if the value is a VersionGatedFeatureFlag.
 */
export function isVersionGatedFeatureFlag(
  value: unknown,
): value is VersionGatedFeatureFlag {
  return (
    typeof value === 'object' &&
    value !== null &&
    hasProperty(value, 'enabled') &&
    hasProperty(value, 'minimumVersion') &&
    typeof (value as { enabled: unknown }).enabled === 'boolean' &&
    typeof (value as { minimumVersion: unknown }).minimumVersion === 'string'
  );
}
