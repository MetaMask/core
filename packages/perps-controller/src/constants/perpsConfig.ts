/**
 * Perps feature constants - Controller layer (portable)
 *
 * This file contains only controller-portable configuration:
 * - Constants used by controller logic, providers, and services
 * - Calculation thresholds, API configs, and protocol constants
 *
 * UI-only constants (layout, display, navigation) live in:
 * app/components/UI/Perps/constants/perpsConfig.ts
 */
export const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';
export const ZERO_BALANCE = '0x0';

export const PERPS_CONSTANTS = {
  FeatureFlagKey: 'perpsEnabled',
  FeatureName: 'perps', // Constant for Sentry error filtering - enables "feature:perps" dashboard queries
  /** Token description used to identify the synthetic "Perps balance" option in pay-with token lists */
  PerpsBalanceTokenDescription: 'perps-balance',
  /** Symbol displayed for the synthetic "Perps balance" token in pay-with token lists */
  PerpsBalanceTokenSymbol: 'USD',
  WebsocketTimeout: 5000, // 5 seconds
  WebsocketCleanupDelay: 1000, // 1 second
  BackgroundDisconnectDelay: 20_000, // 20 seconds delay before disconnecting when app is backgrounded or when user exits perps UX
  ConnectionTimeoutMs: 10_000, // 10 seconds timeout for connection and position loading states
  DefaultMonitoringTimeoutMs: 10_000, // 10 seconds default timeout for data monitoring operations

  // Connection timing constants
  ConnectionGracePeriodMs: 20_000, // 20 seconds grace period before actual disconnection (same as BackgroundDisconnectDelay for semantic clarity)
  ConnectionAttemptTimeoutMs: 30_000, // 30 seconds timeout for connection attempts to prevent indefinite hanging
  WebsocketPingTimeoutMs: 5_000, // 5 seconds timeout for WebSocket health check ping
  ConnectRetryDelayMs: 200, // Delay before retrying connect() when connection isn't ready yet
  ForegroundPingRetryDelayMs: 500, // Delay before retrying ping in resumeFromForeground — JS thread may be sluggish right after foregrounding
  ReconnectionCleanupDelayMs: 500, // Platform-agnostic delay to ensure WebSocket is ready
  ReconnectionDelayAndroidMs: 300, // Android-specific reconnection delay for better reliability on slower devices
  ReconnectionDelayIosMs: 100, // iOS-specific reconnection delay for optimal performance
  ReconnectionRetryDelayMs: 5_000, // 5 seconds delay between reconnection attempts
  NetworkRestoreMaxRetries: 8, // Max retry attempts when reconnecting after WiFi/network restore
  NetworkRestoreRetryBaseMs: 1_500, // Base delay (ms) between network restore retries (multiplied by attempt number)

  // Connection manager timing constants
  BalanceUpdateThrottleMs: 15000, // Update at most every 15 seconds to reduce state updates in PerpsConnectionManager
  InitialDataDelayMs: 100, // Delay to allow initial data to load after connection establishment

  // Order submission timing
  PlaceOrderTimeoutMs: 60_000, // Hard timeout for provider round-trip in TradingService.placeOrder

  // Deposit toast timing
  DepositTakingLongerToastDelayMs: 30_000, // Delay before showing "Deposit taking longer than usual" toast

  DefaultAssetPreviewLimit: 5,
  DefaultMaxLeverage: 3 as number, // Default fallback max leverage when market data is unavailable - conservative default
  FallbackPriceDisplay: '$---', // Display when price data is unavailable
  FallbackPercentageDisplay: '--%', // Display when change data is unavailable
  FallbackDataDisplay: '--', // Display when non-price data is unavailable
  ZeroAmountDisplay: '$0', // Display for zero dollar amounts (e.g., no volume)
  ZeroAmountDetailedDisplay: '$0.00', // Display for zero dollar amounts with decimals

  RecentActivityLimit: 3,

  // Historical data fetching constants
  FillsLookbackMs: 90 * 24 * 60 * 60 * 1000, // 3 months in milliseconds - limits REST API fills fetch

  // Recently viewed markets
  RecentlyViewedMarketsTtlMs: 24 * 60 * 60 * 1000, // 24 hours TTL for recently viewed market entries
  RecentlyViewedMarketsLimit: 10, // Maximum number of recently viewed markets to track

  // Temporary order form draft
  PendingTradeConfigurationTtlMs: 30_000, // Restore a draft only during a brief navigation away from the form
} as const;

/**
 * Withdrawal-specific constants (protocol-agnostic)
 * Note: Protocol-specific values like estimated time should be defined in each protocol's config
 */
export const WITHDRAWAL_CONSTANTS = {
  DefaultMinAmount: '1.01', // Default minimum withdrawal amount in USDC
  DefaultFeeAmount: 1, // Default withdrawal fee in USDC
  DefaultFeeToken: 'USDC', // Default fee token
} as const;

/**
 * Validation thresholds for UI warnings and checks
 * These values control when warnings are shown to users
 */
export const VALIDATION_THRESHOLDS = {
  // Leverage threshold for warning users about high leverage
  HighLeverageWarning: 20, // Show warning when leverage > 20x

  // Limit price difference threshold (as decimal, 0.1 = 10%)
  LimitPriceDifferenceWarning: 0.1, // Warn if limit price differs by >10% from current price

  // Price deviation threshold (as decimal, 0.1 = 10%)
  PriceDeviation: 0.1, // Warn if perps price deviates by >10% from spot price
} as const;

/**
 * Order slippage configuration
 * Controls default slippage tolerance for different order types
 * Conservative defaults based on HyperLiquid platform interface
 * See: docs/perps/hyperliquid/ORDER-MATCHING-ERRORS.md
 */
export const ORDER_SLIPPAGE_CONFIG = {
  // Market order slippage (basis points)
  // 300 basis points = 3% = 0.03 decimal
  // Conservative default for measured rollout, prevents most IOC failures
  DefaultMarketSlippageBps: 300,

  // TP/SL order slippage (basis points)
  // 1000 basis points = 10% = 0.10 decimal
  // Aligns with HyperLiquid platform default for triggered orders
  DefaultTpslSlippageBps: 1000,

  // Limit order slippage (basis points)
  // 100 basis points = 1% = 0.01 decimal
  // Kept conservative as limit orders rest on book (not IOC/immediate execution)
  DefaultLimitSlippageBps: 100,
} as const;

/**
 * Defaults and bounds for the emulated `chase` placement.
 *
 * No supported venue exposes a chase as an API action — HyperLiquid documents it
 * as running client-side — so the strategy is run here: a post-only order rests
 * one tick inside the spread and is cancelled and re-placed as the touch moves.
 * The poll floor limits request frequency; callers may also set explicit
 * duration or repricing caps. Protocol-agnostic — a provider that gains a
 * native chase ignores these entirely.
 */
export const CHASE_ORDER_CONFIG = {
  /**
   * How many submissions in a row may fail with a retryable refusal that is
   * not a confirmed post-only would-cross rejection — an oracle-distance
   * refusal, for example — before the placement reports failure. A confirmed
   * would-cross refusal is not counted against this: nothing rested on that
   * attempt, so the session keeps waiting and reprices on its next cycle.
   */
  InitialPlacementAttempts: 3,
  /** Maximum provider settlements buffered before their placement results arrive. */
  EarlySettlementRetention: 25,
  /** How often the touch is re-read when the caller does not say. */
  DefaultIntervalMs: 15000,
  /** Floor on the poll interval, whatever the caller asks for. */
  MinIntervalMs: 1000,
  /**
   * How many chases may run at once.
   *
   * HyperLiquid documents a cap of five simultaneously active chase orders. It
   * is a venue rule rather than controller policy, but it is spelled here
   * alongside the rest of the chase configuration because an emulated chase is
   * the only thing that can enforce it.
   */
  MaxActiveSessions: 5,
  /** Most ended chases a live chase list keeps in history, newest first. */
  HistoryLimit: 50,
  /**
   * Reads a live chase list keeps a running chase that a read omits. An
   * aggregated read drops a provider whose read failed, so one omission is not
   * proof the chase is gone.
   */
  OmissionGraceReads: 1,
} as const;

/** How a shared stream channel reopens a source that failed. */
export const STREAM_RETRY_CONFIG = {
  /** Delay before the first reopen; it doubles with each attempt. */
  BaseDelayMs: 1000,
  /** Longest delay between two attempts. */
  MaxDelayMs: 30000,
  /** Reopens before the channel waits for a reconnect or a new reader. */
  MaxAttempts: 5,
  /** How long a source must run, with data, to earn a fresh budget. */
  StableMs: 60000,
} as const;

/**
 * How long a market must look retired, or quoted again, before it counts as a
 * change. An illiquid market's book empties for shorter than that.
 */
export const MARKET_STATE_CONFIRM_MS = 60000;

/** Wait after a market change before reading the markets again. */
export const MARKET_CHANGE_SETTLE_MS = 1000;

/** Wait after a fill before reading the fee rates again. */
export const FEE_CHANGE_SETTLE_MS = 1000;

/** Largest delay supported by setTimeout. */
export const MAX_TIMEOUT_MS = 2_147_483_647;

/** Read timing of a live TWAP list. */
export const TWAP_ORDER_CONFIG = {
  /** Delay before re-reading when the stream lists a schedule no read has. */
  StreamCatchUpIntervalMs: 1000,
} as const;

/** Thresholds for the price warnings shown on a resting order draft. */
export const ORDER_PRICE_WARNING_CONFIG = {
  /** Distance from the touch, as a fraction, past which a price is far from market. */
  FarFromMarketRatio: 0.05,
} as const;

/** Public lifecycle states reported for an emulated Chase order. */
export const CHASE_ORDER_STATUS = {
  Active: 'active',
  TerminationPending: 'termination_pending',
  Backgrounded: 'backgrounded',
  MaxDistanceReached: 'max_distance_reached',
  DurationReached: 'duration_reached',
  RepricingLimitReached: 'repricing_limit_reached',
  Filled: 'filled',
  Canceled: 'canceled',
  Failed: 'failed',
} as const;

/**
 * Bounds and step for the user-configurable max slippage preference (basis points).
 * Shared by the controller (`setMaxSlippage`) and UI (`slippageConfig.ts`).
 */
export const MAX_SLIPPAGE_BOUNDS = {
  MinBps: 10,
  MaxBps: 1000,
  StepBps: 10,
} as const;

/**
 * Max order amount buffer to reduce "Insufficient margin" rejections from the exchange.
 * When the user selects 100% (slider or Max), we cap the order at (1 - this) of the
 * theoretical max so that fees, rounding, and exchange-side margin checks are covered.
 * Value as decimal (e.g. 0.005 = 0.5%).
 */
export const MAX_ORDER_MARGIN_BUFFER = 0.005; // 0.5%

/**
 * Performance optimization constants
 * These values control debouncing and throttling for better performance
 */
export const PERFORMANCE_CONFIG = {
  // Price updates debounce delay (milliseconds)
  // Batches rapid WebSocket price updates to reduce re-renders
  PriceUpdateDebounceMs: 1000,

  // Order validation debounce delay (milliseconds)
  // Prevents excessive validation calls during rapid form input changes
  ValidationDebounceMs: 300,

  // Freshness window for provider market metadata used by strategy capability reads
  OrderCapabilitiesMetaFreshnessMs: 30_000,

  // Liquidation price debounce delay (milliseconds)
  // Prevents excessive liquidation price calls during rapid form input changes
  LiquidationPriceDebounceMs: 500,

  // Candle subscription debounce delay (milliseconds)
  // Prevents WS subscription churn during rapid market switching (#28141)
  CandleConnectDebounceMs: 500,

  // Order-form slippage estimate throttle (milliseconds)
  // Updates the estimated-slippage value derived from the live L2 order book
  // no more than once per window. Aggressive enough to keep the row reactive
  // while the user edits the amount, conservative enough to avoid re-render
  // pressure on every book tick.
  SlippageEstimateThrottleMs: 250,

  // Order-book levels sampled when estimating slippage
  // Number of price levels (per side) walked by `calculateEstimatedSlippageBps`
  // to fill the requested USD notional. Matches the L2 sample size used by the
  // order-book panel and is enough depth for the typical order sizes we
  // surface in the order form.
  SlippageEstimateBookLevels: 10,

  // Candle WS teardown delay (milliseconds)
  // When the last subscriber for a cacheKey unsubscribes, wait this long before
  // tearing down the WS. A subsequent subscribe inside the window cancels the
  // teardown so rapid back-and-forth switches do not churn the connection.
  CandleTeardownDelayMs: 150,

  // Perps REST coalesce TTL (milliseconds)
  //
  // Window in which identical GET-style REST calls (getOrderFills, getOrders,
  // getFunding, historicalOrders) share a single in-flight promise / cached
  // result. `forceRefresh` still bypasses the cache end-to-end (hooks →
  // controller → MarketDataService → provider → HyperLiquidClientService), so
  // pull-to-refresh always hits the network.
  //
  // Why 60 s: HyperLiquid's documented rate limit is 1200 weight / IP /
  // rolling 60 s window. Sizing TTL = window length caps each endpoint-per-
  // account at ≤1 REST hit per window under any UI activity pattern — rapid
  // market switching, re-mounts (usePerpsMarketFills, usePerpsTransactionHistory),
  // and multi-tab scans all share a single request. Live fills/orders/prices
  // still flow via WS subscriptions, so REST is seed/backfill only — cache
  // staleness inside the 60 s window is never user-visible.
  PerpsRestCoalesceTtlMs: 60_000,

  // Candle snapshot REST coalesce TTL (milliseconds).
  // Longer than PerpsRestCoalesceTtlMs because WS stream keeps live candles
  // fresh — the REST snapshot only seeds the chart on initial subscribe. A
  // 30 s window lets rapid market switching (pass 1 → pass 2 of a stress
  // loop) share the same snapshot per (symbol, interval), cutting
  // candleSnapshot REST weight roughly in half.
  PerpsCandleCoalesceTtlMs: 30_000,

  // Navigation params delay (milliseconds)
  // Required for React Navigation to complete state transitions before setting params
  // This ensures navigation context is available when programmatically selecting tabs
  NavigationParamsDelayMs: 200,

  // Tab control reset delay (milliseconds)
  // Delay to reset programmatic tab control after tab switching to prevent render loops
  TabControlResetDelayMs: 500,

  // Market data cache duration (milliseconds)
  // How long to cache market list data before fetching fresh data
  MarketDataCacheDurationMs: 5 * 60 * 1000, // 5 minutes

  // Asset metadata cache duration (milliseconds)
  // How long to cache asset icon validation results
  AssetMetadataCacheDurationMs: 60 * 60 * 1000, // 1 hour

  // Max leverage cache duration (milliseconds)
  // How long to cache max leverage values per asset (leverage rarely changes)
  MaxLeverageCacheDurationMs: 60 * 60 * 1000, // 1 hour

  // Rewards cache durations (milliseconds)
  // How long to cache fee discount data from rewards API
  FeeDiscountCacheDurationMs: 5 * 60 * 1000, // 5 minutes
  // How long to cache points calculation parameters from rewards API
  PointsCalculationCacheDurationMs: 5 * 60 * 1000, // 5 minutes

  /**
   * Performance logging markers for filtering logs during development and debugging
   * These markers help isolate performance-related logs from general application logs
   * Usage: Use in DevLogger calls to easily filter specific performance areas
   * Impact: Development only (uses DevLogger) - zero production performance cost
   *
   * Examples:
   * - Filter Sentry performance logs: `adb logcat | grep PERPSMARK_SENTRY`
   * - Filter MetaMetrics events: `adb logcat | grep PERPSMARK_METRICS`
   * - Filter WebSocket performance: `adb logcat | grep PERPSMARK_WS`
   * - Filter all Perps performance: `adb logcat | grep PERPSMARK_`
   */
  LoggingMarkers: {
    // Sentry performance measurement logs (screen loads, bottom sheets, API timing)
    SentryPerformance: 'PERPSMARK_SENTRY',

    // MetaMetrics event tracking logs (user interactions, business analytics)
    MetametricsEvents: 'PERPSMARK_METRICS',

    // WebSocket performance logs (connection timing, data flow, reconnections)
    WebsocketPerformance: 'PERPSMARK_SENTRY_WS',
  } as const,
} as const;

export const TP_SL_CONFIG = {
  UsePositionBoundTpsl: true,
} as const;

/**
 * Quick-pick RoE percentages for take profit (positive) and stop loss
 * (negative) in TP/SL forms, as Mobile and Extension show them.
 */
export const TP_SL_ROE_PRESETS = {
  TakeProfit: [10, 25, 50, 100],
  StopLoss: [-5, -10, -25, -50],
} as const;

/**
 * Bounds applied to a HyperLiquid TWAP placement.
 *
 * The pinned HyperLiquid SDK (0.33.1) validates the TWAP duration as a safe
 * integer in `[5, 1440]` before signing, although the venue currently documents
 * a maximum of seven days (`10080` minutes). The controller exposes the SDK's
 * narrower cap until that dependency supports the venue limit, avoiding an
 * opaque SDK error. `MinNotionalUsd` is the venue's documented minimum *total*
 * order size for a TWAP, which it enforces instead of the per-order minimum —
 * its suborders are its own business.
 *
 * Carries the venue prefix, like `HYPERLIQUID_ORDER_LIMITS`, because these are
 * venue/SDK constraints rather than controller policy.
 *
 * From: https://hyperliquid.gitbook.io/hyperliquid-docs/trading/order-types
 */
export const HYPERLIQUID_TWAP_LIMITS = {
  MinDurationMinutes: 5,
  MaxDurationMinutes: 1440,
  MinNotionalUsd: 100,
  /** The venue sends one TWAP suborder every 30 seconds. */
  SliceIntervalSeconds: 30,
} as const;

/**
 * HyperLiquid order limits based on leverage
 * From: https://hyperliquid.gitbook.io/hyperliquid-docs/trading/contract-specifications
 */
export const HYPERLIQUID_ORDER_LIMITS = {
  // Market orders
  MarketOrderLimits: {
    // $15,000,000 for max leverage >= 25
    HighLeverage: 15_000_000,
    // $5,000,000 for max leverage in [20, 25)
    MediumHighLeverage: 5_000_000,
    // $2,000,000 for max leverage in [10, 20)
    MediumLeverage: 2_000_000,
    // $500,000 for max leverage < 10
    LowLeverage: 500_000,
  },
  // Limit orders are 10x market order limits
  LimitOrderMultiplier: 10,
} as const;

/**
 * Cross-margin ratio levels (`PerpsAccountSummary.accountRatio`, maintenance
 * margin over cross collateral; liquidation at 1) where clients warn: a
 * warning from `Warning` up, danger above `Danger`.
 */
export const CROSS_MARGIN_RATIO_THRESHOLDS = {
  Warning: 0.5,
  Danger: 0.75,
} as const;

/**
 * Order-book price grouping ladder shared by Mobile, Extension and Terminal.
 * The `decade` ladder is `10^(floor(log10(mid)) - DecadeOffset)` times each
 * of `Multipliers`; the `tick` ladder is the market tick times each of
 * `TickMultipliers`.
 */
export const ORDER_BOOK_GROUPING_CONFIG = {
  DecadeOffset: 4,
  Multipliers: [1, 2, 5, 10, 100, 1000],
  /** Multipliers of the market tick for the `tick` ladder. */
  TickMultipliers: [1, 2, 5, 10, 20, 50],
  /** Index of the default option; the middle option when the ladder is shorter. */
  DefaultOptionIndex: 3,
  /** Options when the mid price is unknown. */
  FallbackOptions: [0.01, 0.1, 1],
  /** Significant-figure range a venue aggregates a book stream at. */
  MinSignificantFigures: 2,
  MaxSignificantFigures: 5,
} as const;

/**
 * Close position configuration
 * Controls behavior and constants specific to position closing
 */
export const CLOSE_POSITION_CONFIG = {
  // Decimal places for USD amount input display
  UsdDecimalPlaces: 2,

  // Default close percentage when opening the close position view
  DefaultClosePercentage: 100,

  // Precision for position size calculations to prevent rounding errors
  AmountCalculationPrecision: 6,

  // Throttle delay for real-time price updates during position closing
  PriceThrottleMs: 3000,

  // Fallback decimal places for tokens without metadata
  FallbackTokenDecimals: 18,
} as const;

/**
 * Margin adjustment configuration
 * Controls behavior for adding/removing margin from positions
 */
export const MARGIN_ADJUSTMENT_CONFIG = {
  // Risk thresholds for margin removal warnings
  // Threshold values represent ratio of (price distance to liquidation) / (liquidation price)
  // Values < 1.0 mean price is dangerously close to liquidation
  LiquidationRiskThreshold: 1.2, // 20% buffer before liquidation - triggers danger state
  LiquidationWarningThreshold: 1.5, // 50% buffer before liquidation - triggers warning state

  // Minimum margin adjustment amount (USD)
  // Prevents dust adjustments and ensures meaningful position changes
  MinAdjustmentAmount: 1,

  // Precision for margin calculations
  // Ensures accurate decimal handling in margin/leverage calculations
  CalculationPrecision: 6,

  // Safety buffer for margin removal to account for HyperLiquid's transfer margin requirement
  // HyperLiquid enforces: transfer_margin_required = max(initial_margin_required, 0.1 * total_position_value)
  // See: https://hyperliquid.gitbook.io/hyperliquid-docs/trading/margin-and-pnl
  MarginRemovalSafetyBuffer: 0.1,

  // Share of notional kept back from a margin removal for the mark price
  // moving before the venue processes it; the exact boundary is rejected on
  // any adverse tick
  MarginRemovalPriceMoveBuffer: 0.01,

  // Fallback max leverage when market data is unavailable
  // Conservative value to prevent over-removal of margin
  // Most HyperLiquid assets support at least 50x leverage
  FallbackMaxLeverage: 50,
} as const;

/**
 * Data Lake API configuration
 * Endpoints for reporting perps trading activity for notifications
 */
export const DATA_LAKE_API_CONFIG = {
  // Order reporting endpoint - only used for mainnet perps trading
  OrdersEndpoint: 'https://perps.api.cx.metamask.io/api/v1/orders',
} as const;

/**
 * notify-perps settings for Lighter notification enrollment and the shared
 * fire-and-forget retry policy of the notify-perps reporters
 */
export const NOTIFY_PERPS_API_CONFIG = {
  // Path appended to `notifyPerpsApi.baseUrl`
  LighterNotificationAccountsPath: '/api/v1/lighter/accounts',
  // Retries after the first attempt, with exponential backoff from RetryDelayMs
  MaxRetries: 3,
  RetryDelayMs: 1000,
} as const;

/**
 * Subscription benefits cache (stale-while-revalidate).
 *
 * The unified fee resolver never awaits the benefits read, so these bounds are
 * what decide whether the cached snapshot may grant the perps fee waiver:
 * - within `FreshMs` the snapshot is served as-is,
 * - past `FreshMs` it is still served while a background refresh runs,
 * - past `MaxStaleMs` it is no longer trusted to grant the waiver, and the
 *   resolver falls back to the next-lowest fee source.
 */
export const SUBSCRIPTION_BENEFITS_CACHE = {
  FreshMs: 60_000, // 1 minute – no refresh triggered
  MaxStaleMs: 10 * 60 * 1000, // 10 minutes – ceiling for granting the waiver
} as const;

/**
 * Client order ID marking for the ADR 0064 subscription fee waiver.
 *
 * A HyperLiquid cloid is 16 bytes. When the subscription source wins the fee
 * comparison, the order's cloid is stamped so the fill can be attributed to the
 * subscription program off the existing HL fill fan-out, with no dedicated
 * builder address and no per-user approval:
 *
 * ```
 * 0x <program marker: 4 bytes> <flags: 1 byte> <entropy: 11 bytes>
 * ```
 *
 * The flag byte follows the leading marker rather than replacing it, so the
 * marking composes with the cloid the Scale ladder already builds: a Scale rung
 * keeps its own `4d4d5343` marker and its rung index, and only the flag byte is
 * claimed, leaving group recovery and cancel-by-cloid intact.
 *
 * `ProgramId` is isolated in this one constant so every marking and decoding
 * path reads the marker from a single place; see its own documentation below
 * for the registered value and how it is encoded.
 */
export const SUBSCRIPTION_CLOID_CONFIG = {
  /**
   * Reserved program marker, 4 bytes as lowercase hex without the `0x`.
   *
   * The registry assigns perps subscriptions program_id `0x0100`, from the
   * `0x0000`–`0x00FF`-adjacent range reserved for core protocol features. It is
   * a 2-byte id, zero-extended big-endian into this 4-byte marker field so the
   * rest of the layout — flag byte at a fixed offset, 11 bytes of entropy — is
   * unchanged. No previously released client emitted a cloid starting with
   * these bytes, and it cannot collide with the Scale marker (`4d4d5343`),
   * which is what makes the decoder safe against historical fills.
   */
  ProgramId: '00000100',

  /** Hex characters in the leading program marker (4 bytes). */
  ProgramIdHexLength: 8,

  /** Hex characters of trailing entropy in a marked cloid (11 bytes). */
  EntropyHexLength: 22,
} as const;

/**
 * Flag bits carried in the flag byte of a subscription-marked cloid.
 */
export const SUBSCRIPTION_CLOID_FLAGS = {
  /** Bit 0 — a subscription fee reduction was applied to this order. */
  FeeReductionApplied: 0x01,
} as const;

/**
 * Remote feature flag that gates the subscription fee-waiver source.
 *
 * ADR 0064 Milestone 8 requires the subscription source to be killable on its
 * own, without touching VIP, season, or the default builder fee. Absent or
 * malformed, the flag reads as enabled so an unreachable flag service cannot
 * silently drop a benefit the user pays for.
 */
export const SUBSCRIPTION_FEE_WAIVER_FLAG = 'perpsSubscriptionFeeWaiverEnabled';

/**
 * Terminal API configuration.
 * The full endpoint URL is injected at runtime via
 * `PerpsPlatformDependencies.terminalApi.marketDataUrl` from each client build
 * (dev/uat/prd); only cache settings live here.
 */
export const TERMINAL_API_CONFIG = {
  CacheTtlMs: 5 * 60 * 1000, // 5 minutes
  FetchTimeoutMs: 10_000, // 10 seconds – degrade to provider on slow Terminal
} as const;

/**
 * Perps access policy (`GET /v1/perps/access-policy`) client settings.
 */
export const PERPS_ACCESS_CONFIG = {
  /** Background refresh interval; the policy is fetched at most this often. */
  RefreshIntervalMs: 60 * 60 * 1000,
  FetchTimeoutMs: 10_000,
  /** Longest provider initialization waits for access before using the interim. */
  InitializationWaitMs: 2_000,
  /** Disk cache key prefix, suffixed with the network. */
  DiskCacheKeyPrefix: 'perps:access-policy:',
} as const;

/**
 * Decimal precision configuration
 * Controls maximum decimal places for price and input validation
 */
export const DECIMAL_PRECISION_CONFIG = {
  // Maximum decimal places for price input (matches Hyperliquid limit)
  // Used in TP/SL forms, limit price inputs, and price validation
  MaxPriceDecimals: 6,
  // Maximum significant figures allowed by HyperLiquid API
  // Orders with more than 5 significant figures will be rejected
  MaxSignificantFigures: 5,
  // Defensive fallback for size decimals when market data fails to load
  // Real szDecimals should always come from market data API (varies by asset)
  // Using 6 as safe maximum to prevent crashes (covers most assets)
  // NOTE: This is NOT semantically correct - just a defensive measure
  FallbackSizeDecimals: 6,
} as const;

/**
 * Decimal places kept by the shared TP/SL calculations.
 *
 * A calculated trigger price keeps the decimals of the first band whose
 * `BelowPrice` it is under, else `TriggerPriceDefaultDecimals`, without
 * trailing zeros: low-priced assets need more decimals. The provider rounds
 * the price to the asset's submission precision when the order is sent.
 */
export const TP_SL_PRECISION_CONFIG = {
  TriggerPriceBands: [
    { BelowPrice: 0.01, Decimals: 8 },
    { BelowPrice: 1, Decimals: DECIMAL_PRECISION_CONFIG.MaxPriceDecimals },
    { BelowPrice: 100, Decimals: 4 },
  ],
  TriggerPriceDefaultDecimals: 2,
  // Decimal places of a calculated or displayed RoE or price-move percentage
  PercentageDecimals: 2,
} as const;

/**
 * Market sorting configuration
 * Controls sorting behavior and presets for the trending markets view
 */
export const MARKET_SORTING_CONFIG = {
  // Default sort settings
  DefaultSortOptionId: 'volume' as const,
  DefaultDirection: 'desc' as const,

  // Available sort fields (only includes fields supported by PerpsMarketData)
  SortFields: {
    Volume: 'volume',
    PriceChange: 'priceChange',
    OpenInterest: 'openInterest',
    FundingRate: 'fundingRate',
    /** `sortMarkets` only: the current price. */
    Price: 'price',
    /** `sortMarkets` only: the market name. */
    Name: 'name',
  } as const,

  // Sort button presets for filter chips (simplified buttons without direction)
  SortButtonPresets: [
    { field: 'volume', labelKey: 'perps.sort.volume' },
    { field: 'priceChange', labelKey: 'perps.sort.price_change' },
    { field: 'fundingRate', labelKey: 'perps.sort.funding_rate' },
  ] as const,

  // Sort options for the bottom sheet
  // All options support direction toggle (high-to-low / low-to-high)
  SortOptions: [
    {
      id: 'volume',
      labelKey: 'perps.sort.volume',
      field: 'volume',
      direction: 'desc',
    },
    {
      id: 'priceChange',
      labelKey: 'perps.sort.price_change',
      field: 'priceChange',
      direction: 'desc',
    },
    {
      id: 'openInterest',
      labelKey: 'perps.sort.open_interest',
      field: 'openInterest',
      direction: 'desc',
    },
    {
      id: 'fundingRate',
      labelKey: 'perps.sort.funding_rate',
      field: 'fundingRate',
      direction: 'desc',
    },
  ] as const,
} as const;

/**
 * Type for valid sort option IDs
 * Derived from SORT_OPTIONS to ensure type safety
 * Valid values: 'volume' | 'priceChange' | 'openInterest' | 'fundingRate'
 */
export type SortOptionId =
  (typeof MARKET_SORTING_CONFIG.SortOptions)[number]['id'];

/**
 * Perps interface mode.
 *
 * `Lite` is the simplified default experience; `Pro` exposes the advanced
 * trading layout (chart, order book, inline order form).
 */
export enum PerpsMode {
  Lite = 'lite',
  Pro = 'pro',
}

/**
 * Side filter for the Pro Positions list (long/short/all).
 *
 * Independent of `ordersSideFilter`. Shared across markets via
 * `proLayoutPreferences.positionsSideFilter`.
 */
export type ProPositionsSideFilter = 'all' | 'long' | 'short';

/**
 * Sort fields available on the Pro Positions list.
 */
export type ProPositionsSortField =
  | 'positionValue'
  | 'unrealizedPnl'
  | 'fundingRate';

/**
 * Sort direction for the Pro Positions list.
 */
export type ProPositionsSortDirection = 'asc' | 'desc';

/**
 * Side filter for the Pro Orders list (long/short/all).
 *
 * Independent of `positionsSideFilter`. Shared across markets via
 * `proLayoutPreferences.ordersSideFilter`.
 */
export type ProOrdersSideFilter = 'all' | 'long' | 'short';

/**
 * Sort fields available on the Pro Orders list.
 */
export type ProOrdersSortField = 'orderValue' | 'size' | 'price' | 'time';

/**
 * Sort direction for the Pro Orders list.
 */
export type ProOrdersSortDirection = 'asc' | 'desc';

/**
 * Currency used by the Pro order-book size/total column.
 */
export type OrderBookListCurrency = 'base' | 'usd';

/**
 * Value shown by the Pro order-book size/total column.
 */
export type OrderBookListMetric = 'size' | 'total';

/**
 * Market-agnostic Pro order-book display preferences.
 */
export type OrderBookPreferences = {
  currency: OrderBookListCurrency;
  metric: OrderBookListMetric;
};

/**
 * Default Pro order-book display preferences.
 */
export const DEFAULT_ORDER_BOOK_PREFERENCES: OrderBookPreferences = {
  currency: 'usd',
  metric: 'total',
};

/**
 * Pro-mode layout preferences (network-independent).
 *
 * Flat object that persists across markets (unlike the per-market
 * `tradeConfigurations`). `chartExpanded` and the `*Position` fields are
 * reserved for future container-position UI. Positions and Orders each have
 * their own side filter and sort so they survive market navigation and app
 * restarts independently.
 */
export type ProLayoutPreferences = {
  orderBookExpanded: boolean;
  chartExpanded: boolean;
  orderBookPosition: 'left' | 'right';
  orderFormPosition: 'left' | 'right';
  positionsSideFilter: ProPositionsSideFilter;
  positionsSortField: ProPositionsSortField;
  positionsSortDirection: ProPositionsSortDirection;
  ordersSideFilter: ProOrdersSideFilter;
  ordersSortField: ProOrdersSortField;
  ordersSortDirection: ProOrdersSortDirection;
};

/**
 * Default pro-mode layout preferences.
 *
 * Shared by `getDefaultPerpsControllerState()`, the controller getter, and the
 * selector so callers always receive a fully-populated object even when the
 * persisted state predates this field.
 */
export const DEFAULT_PRO_LAYOUT_PREFERENCES: ProLayoutPreferences = {
  orderBookExpanded: false,
  chartExpanded: true,
  orderBookPosition: 'left',
  orderFormPosition: 'right',
  positionsSideFilter: 'all',
  positionsSortField: 'positionValue',
  positionsSortDirection: 'desc',
  ordersSideFilter: 'all',
  ordersSortField: 'time',
  ordersSortDirection: 'desc',
};

/**
 * Default Perps interface mode.
 */
export const DEFAULT_PERPS_MODE: PerpsMode = PerpsMode.Lite;

/**
 * Default market-agnostic order type.
 */
export const DEFAULT_SELECTED_ORDER_TYPE = 'market' as const;

/**
 * Funding rate display configuration
 * Controls how funding rates are formatted and displayed
 */
export const FUNDING_RATE_CONFIG = {
  // Number of decimal places to display for funding rates
  Decimals: 4,
  // Default display value when funding rate is zero or unavailable
  ZeroDisplay: '0.0000%',
  // Multiplier to convert decimal funding rate to percentage
  PercentageMultiplier: 100,
} as const;

/**
 * Decimal places shown for each displayed perps value, shared by Mobile,
 * Extension and Terminal. Pass one as the `decimals` option of the display
 * formatters (`formatPercentage`, `formatCrossMarginRatio`, `formatPnl`,
 * `formatPerpsFiat`, `formatFundingRate`, `formatFeeBps`,
 * `formatLiquidationDistance`, `formatPerpsCompact`,
 * `formatPerpsUsdInput`). Prices follow `PRICE_RANGES_UNIVERSAL` instead.
 */
export const PERPS_DISPLAY_PRECISION = {
  // Generic percentage, such as the 24h change: "+5.25%"
  Percentage: 2,
  // Cross margin account ratio and usage, from a 0..1 ratio: "17.4%", "63%"
  CrossMarginRatioPercent: 1,
  // Return on equity: "+10.3%"
  RoePercent: 1,
  // Profit and loss in USD: "+$12.34"
  Pnl: 2,
  // Fee amount in USD: "$1.50"
  Fee: 2,
  // Fee rate as a percentage: "0.045%"
  FeeRatePercent: 3,
  // Funding rate as a percentage: "0.0125%"
  FundingRatePercent: FUNDING_RATE_CONFIG.Decimals,
  // Estimated slippage of an order as a percentage: "0.0021%"
  SlippageEstimatePercent: 4,
  // Most decimals a displayed price may have (Hyperliquid limit)
  MaxPriceDecimals: DECIMAL_PRECISION_CONFIG.MaxPriceDecimals,
  // Most decimals of a fee in basis points: "4.5 bps", "1.44 bps"
  FeeBps: 2,
  // Distance from the liquidation price as a percentage: "30.00%"
  LiquidationDistancePercent: 2,
  // Most decimals of a leverage multiplier, trailing zeros dropped: "0.2x", "1.21x"
  Leverage: 2,
  // Most decimals of TWAP progress as a percentage: "25%", "33.33%"
  TwapProgressPercent: 2,
  // Most decimals of a typed USD amount: "12.34"
  UsdInput: 2,
  // Most digits of a typed USD amount, integer and fraction together
  UsdInputMaxDigits: 9,
  // Volume and open interest from $1M up, and below $1K: "$1.23M", "$999.50"
  VolumeCompact: 2,
  // Volume and open interest in thousands: "$123K"
  VolumeCompactThousands: 0,
  // Order book size and total from 1K up: "$2.1K", "604.9K"
  OrderBookCompact: 1,
  // Most decimals of an abbreviated order book price: "$61.47K"
  OrderBookAbbreviatedPriceMax: 3,
  // Distance of an order book depth level from the mid price as a
  // percentage: "+0.0125%"
  OrderBookDepthRangePercent: 4,
  // Most decimals of the depth chart zoom range as a percentage: "0.00125"
  OrderBookDepthZoomRangePercentMax: 5,
  // Most decimals of a TWAP sub-order's base-asset size: "0.00012"
  TwapSuborderSize: 5,
} as const;

/**
 * Provider configuration for multi-provider support
 */
export const PROVIDER_CONFIG = {
  /** Default perpetual DEX provider when no explicit selection exists */
  DefaultProvider: 'hyperliquid' as const,
  /**
   * Force Lighter to testnet only. Off: Lighter follows the global network
   * toggle — mainnet reads AND writes are enabled (the initial rollout
   * write gate was removed once the write path was validated end-to-end
   * on testnet). Flip on to pin Lighter to testnet regardless of the
   * global network toggle.
   */
  LIGHTER_TESTNET_ONLY: false,
} as const;

// Disk-backed cold-start cache keys and throttle interval.
// The user-data key ends in _V2 because the AccountState balance contract
// changed (TAT-3047) and has no in-payload version field. Bumping the key
// forces a one-time empty cache on upgrade — consumers fall through to
// skeleton/fallback until the first WS tick, avoiding stale legacy-shape
// reads that would surface as $0 balances.
export const PERPS_DISK_CACHE_MARKETS = 'PERPS_DISK_CACHE_MARKETS';
export const PERPS_DISK_CACHE_USER_DATA = 'PERPS_DISK_CACHE_USER_DATA_V2';
export const PERPS_DISK_CACHE_THROTTLE_MS = 30_000;

/**
 * Minimum interval between WebSocket-triggered HL `userAbstraction`
 * refreshes. Balances picking up HL-web mode flips (Unified ↔ Standard)
 * promptly against burning REST quota on every spot tick. Covers the
 * observed user pattern of flipping mode once per session at most.
 */
export const ABSTRACTION_MODE_REFRESH_THROTTLE_MS = 60_000;

/**
 * How long an ACK-reconciled resting order is listed without a confirming HL
 * `openOrders` snapshot, and how long the recorded size of an open order is
 * kept after the order was last seen before a snapshot that no longer lists it
 * releases it. Final statuses are kept for the current WebSocket connection
 * epoch or until stream teardown, whichever comes first. HL throttles those
 * snapshots by up to ~5 s.
 */
export const ORDER_RECONCILIATION_TTL_MS = 30_000;

/**
 * Build the standard provider:network cache key from controller state.
 *
 * @param state - Controller state containing provider and network info.
 * @param state.activeProvider - Active perps provider name.
 * @param state.isTestnet - Whether testnet mode is active.
 * @returns Cache key in the format "provider:mainnet" or "provider:testnet".
 */
export function getProviderNetworkKey(state: {
  activeProvider?: string;
  isTestnet?: boolean;
}): string {
  return `${state.activeProvider ?? PROVIDER_CONFIG.DefaultProvider}:${state.isTestnet ? 'testnet' : 'mainnet'}`;
}

/**
 * Build a provider:network cache key for a specific provider id.
 * Accounts for LIGHTER_TESTNET_ONLY: when set, Lighter stays on testnet
 * regardless of the global network flag.
 *
 * @param providerId - The provider identifier (e.g. "hyperliquid", "lighter").
 * @param isTestnet - Global testnet flag from controller state.
 * @returns Cache key in the format "provider:mainnet" or "provider:testnet".
 */
export function buildProviderCacheKey(
  providerId: string,
  isTestnet: boolean,
): string {
  let effectiveTestnet = isTestnet;
  if (providerId === 'lighter') {
    effectiveTestnet = PROVIDER_CONFIG.LIGHTER_TESTNET_ONLY || isTestnet;
  }
  return `${providerId}:${effectiveTestnet ? 'testnet' : 'mainnet'}`;
}
