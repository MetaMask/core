import { hasProperty } from '@metamask/utils';
import type {
  CaipAccountId,
  CaipChainId,
  CaipAssetId,
  Hex,
} from '@metamask/utils';

import type { CandlePeriod, TimeDuration } from '../constants/chartConfig.js';
import type { PerpsMaxSlippageSource } from '../constants/eventNames.js';
import type { CHASE_ORDER_STATUS } from '../constants/perpsConfig.js';
import type { PerpsErrorDetails } from '../errors.js';
import type { PerpsErrorCode } from '../perpsErrorCodes.js';
import type { LighterProvider } from '../providers/LighterProvider.js';
import type { HyperLiquidMarginTier } from '../utils/hyperLiquidPositionPreview.js';
import type { PerpsAccountTier } from '../utils/lighterAccountTier.js';
import type {
  DepositDescriptorParams,
  GetMaxDepositAmountParams,
  GetMaxDepositAmountResult,
  IsDepositAccountCreationParams,
  IsDepositAccountCreationResult,
  PerpsDepositAmountUpdateResult,
  PerpsDepositDescriptor,
  PerpsWithdrawRequiredAssetDescriptor,
  UpdateDepositAmountParams,
  WithdrawRequiredAssetParams,
} from './depositBuilders.js';
import type { ExchangeAccountStatus } from './exchangeAccountStatus.js';
import type { LighterSignerBridge } from './lighter-types.js';
import type {
  CandleData,
  OrderDirection,
  OrderType,
  StrategyOrderType,
  TpslLinkage,
  TriggerDirection,
  TriggerOrderType,
} from './perps-types.js';
import type { PerpsProviderType } from './provider.js';

export type { PerpsProviderType } from './provider.js';

/**
 * Connection states for WebSocket management.
 * Defined inline to avoid importing from Mobile-only services.
 * Must stay in sync with HyperLiquidClientService.WebSocketConnectionState.
 */
export enum WebSocketConnectionState {
  Disconnected = 'disconnected',
  Connecting = 'connecting',
  Connected = 'connected',
  Disconnecting = 'disconnecting',
}

/**
 * Why a provider reports degraded health.
 *
 * - `socket_down`: the venue socket is down or reconnecting while streams need it.
 * - `server_errors`: repeated 5xx responses from the venue's REST API.
 * - `rate_limited`: the venue answered 429/405; reads are held until `cooldownUntil`.
 */
export type PerpsProviderHealthReason =
  | 'socket_down'
  | 'server_errors'
  | 'rate_limited';

/**
 * One provider's health. `unavailable` means the provider is not registered,
 * or is disconnected with no reconnect pending (not started or disconnected).
 * It describes the provider, not its socket: Lighter closes its socket when
 * nothing listens and still reports `healthy`.
 */
export type PerpsProviderHealth = {
  providerId: PerpsProviderType;
  status: 'healthy' | 'degraded' | 'unavailable';
  /** Empty unless `status` is `degraded`. */
  reasons: PerpsProviderHealthReason[];
  connectionState: WebSocketConnectionState;
  /** Reconnect attempts since the last successful open (0 when connected or idle). */
  reconnectionAttempt: number;
  /** Epoch ms when a rate-limit cooldown ends, set only while `rate_limited`. */
  cooldownUntil?: number;
  /** Epoch ms when this snapshot was taken. */
  updatedAt: number;
};

/** Parameters for `PerpsController.subscribeToProviderHealth`. */
export type SubscribeProviderHealthParams = {
  providerId: PerpsProviderType;
  callback: (health: PerpsProviderHealth) => void;
};

/** Provider-agnostic raw ledger update. Fields match the common shape across providers. */
export type RawLedgerUpdate = {
  providerId?: PerpsProviderType; // Venue that served this row (injected by aggregator)
  hash: string;
  time: number;
  delta: {
    type: string;
    usdc?: string;
    coin?: string;
  };
};

// User history item for deposits and withdrawals
export type UserHistoryItem = {
  providerId?: PerpsProviderType; // Venue that served this row (injected by aggregator)
  id: string;
  timestamp: number;
  type: 'deposit' | 'withdrawal';
  amount: string;
  asset: string;
  txHash: string;
  status: 'completed' | 'failed' | 'pending';
  details: {
    source: string;
    bridgeContract?: string;
    recipient?: string;
    blockNumber?: string;
    chainId?: string;
    synthetic?: boolean;
  };
};

// Parameters for getting user history
export type GetUserHistoryParams = {
  startTime?: number;
  endTime?: number;
  accountId?: CaipAccountId;
};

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

// Market asset type classification (reusable across components)
export enum MarketCategory {
  CryptoCurrency = 'crypto',
  Stock = 'stock',
  PreIpo = 'pre-ipo',
  Index = 'index',
  Etf = 'etf',
  Commodity = 'commodity',
  Forex = 'forex',
  Memecoin = 'memecoin',
}

export type MarketType = `${MarketCategory}`;

/**
 * Metadata extracted from Terminal API for a single asset.
 * Used downstream to enrich PerpsMarketData with name, keywords, tags, etc.
 */
export type TerminalAssetMetadata = {
  name?: string;
  description?: string;
  keywords?: string[];
  tags?: string[];
  categories?: string[];
  marketType?: MarketType;
  /**
   * Epoch ms when this market was listed on the Terminal backend.
   * Normalized from the raw API value (number or ISO string).
   */
  listedAt?: number;
};

// Market type filter for UI category badges
export type MarketTypeFilter =
  | 'all'
  | 'crypto'
  | 'memecoin'
  | 'stock'
  | 'pre-ipo'
  | 'index'
  | 'etf'
  | 'commodity'
  | 'forex'
  | 'new';

/**
 * Ordered list of data-model market categories for UI pills.
 * Does not include the 'all' or 'new' sentinel values — those are applied
 * via dedicated UI controls, not the category pills.
 *
 * Note: 'memecoin' is a derived category (marketType === 'crypto' &&
 * tags.includes('memecoin')). It overlaps with 'crypto' by design —
 * memecoins appear under both pills.
 *
 * Kept in sync with {@link MarketTypeFilter} via `satisfies`.
 */
export const MARKET_CATEGORIES = [
  'crypto',
  'memecoin',
  'stock',
  'pre-ipo',
  'index',
  'etf',
  'commodity',
  'forex',
] as const satisfies MarketTypeFilter[];

// Input method for amount entry tracking
export type InputMethod =
  | 'default'
  | 'slider'
  | 'keypad'
  | 'percentage'
  | 'max';

// Trade action type - differentiates first trade on a market, adding to an
// existing position, and flipping a position's direction
export type TradeAction =
  | 'create_position'
  | 'increase_exposure'
  | 'flip_long_to_short'
  | 'flip_short_to_long';

/**
 * Cross margin context carried on analytics tracking data. Emitted as
 * `margin_type`, `margin_ratio`, `account_leverage`, `cross_notional_usd` and
 * `isolated_notional_usd` on trade, close, cancel and risk events when
 * present, and omitted when unset.
 *
 * `marginType` is only a fallback: the order's `marginMode` or the live
 * position's `leverage.type` take precedence where the service has them.
 */
export type CrossMarginTrackingData = {
  marginType?: MarginMode; // Collateral mode of the position or order
  marginRatio?: number; // Cross account margin ratio, 0 to 1
  accountLeverage?: number; // Cross account leverage (notional / account value)
  crossNotionalUsd?: number; // Total cross position notional in USD
  isolatedNotionalUsd?: number; // Total isolated position notional in USD
};

// Unified tracking data interface for analytics events (never persisted in state)
// Note: Numeric values are already parsed by hooks (usePerpsOrderFees, etc.) from API responses
export type TrackingData = {
  // Common to all operations
  totalFee?: number; // Total fee for the operation (parsed by hooks); omit when unknown
  marketPrice?: number; // Market price at operation time (parsed by hooks); omit when unknown
  metamaskFee?: number; // MetaMask fee amount (parsed by hooks)
  metamaskFeeRate?: number; // MetaMask fee rate (parsed by hooks)
  feeDiscountPercentage?: number; // Fee discount percentage (parsed by hooks)
  estimatedPoints?: number; // Estimated reward points (parsed by hooks)

  // Order-specific (used for trade operations)
  marginUsed?: number; // Margin required for this order (calculated by hooks)
  inputMethod?: InputMethod; // How user set the amount
  tradeAction?: TradeAction; // 'create_position' for first trade, 'increase_exposure' for adding to existing

  // Close-specific (used for position close operations)
  receivedAmount?: number; // Amount user receives after close (calculated by hooks)
  realizedPnl?: number; // Realized P&L from close (calculated by hooks)

  // Entry source for analytics (e.g., 'trending' for Trending page discovery)
  source?: string;
  // Chart library active when the trade was initiated (e.g., lightweight, advanced)
  chartLibrary?: string;

  // Entry point / discovery attribution. Propagated onto trade/close/
  // cancel/risk events as entry_point, discovery_source, perp_discovery_source.
  entryPoint?: string;
  discoverySource?: string;
  perpDiscoverySource?: string;

  // UI surface that started the action. Omitted from the event when unset.
  environmentType?: string;

  // HyperLiquid protocol fee rate. Emitted as hl_fee_rate on trade +
  // close events when present; omitted entirely when unavailable.
  hlFeeRate?: number;

  // Slippage context for trade and close transaction analytics.
  maxSlippageBps?: number;
  maxSlippageSource?: PerpsMaxSlippageSource;
  estimatedSlippageBps?: number;

  // Pay with any token: true when user paid with a custom token (not Perps balance)
  tradeWithToken?: boolean;
  mmPayTokenSelected?: string; // Token symbol when tradeWithToken is true
  mmPayNetworkSelected?: string; // chainId when tradeWithToken is true

  // VIP tier and discount for rewards tracking
  vipTier?: number; // User's VIP tier level
  vipDiscount?: number; // VIP discount percentage applied

  // A/B test context to attribute trade events to specific experiments
  abTests?: Record<string, string>;
} & CrossMarginTrackingData;

// TP/SL-specific tracking data for analytics events
export type TPSLTrackingData = {
  direction: 'long' | 'short'; // Position direction
  /**
   * @deprecated Source of the TP/SL update (e.g., 'tp_sl_view', 'position_card').
   * Prefer `entryPoint` / `discoverySource` / `perpDiscoverySource` for risk-event
   * attribution; `source` is retained for backward compatibility.
   */
  source: string;
  positionSize: number; // Unsigned position size for metrics
  takeProfitPercentage?: number; // Take profit percentage from entry
  stopLossPercentage?: number; // Stop loss percentage from entry
  isEditingExistingPosition?: boolean; // true = editing existing position, false = creating for new order
  entryPrice?: number; // Entry price for percentage calculations

  // Entry point / discovery attribution, propagated onto risk events.
  entryPoint?: string;
  discoverySource?: string;
  perpDiscoverySource?: string;

  // UI surface that started the action. Omitted from the event when unset.
  environmentType?: string;
} & CrossMarginTrackingData;

/** Collateral mode requested for a new order. */
export type MarginMode = 'isolated' | 'cross';

/** Exact approved Lighter Scale preview. Other providers reject this constraint. */
export type ExpectedScaleLadder = Readonly<{
  prices: readonly string[];
  sizes: readonly string[];
  totalSize: string;
  totalNotional: string;
  minimumBaseSize: string;
  minimumQuoteAmount: string;
  sizeDecimals: number;
}>;

// MetaMask Perps API order parameters for PerpsController
export type OrderParams = {
  symbol: string; // Asset identifier (e.g., 'ETH', 'BTC', 'xyz:TSLA')
  isBuy: boolean; // true = BUY order, false = SELL order
  size: string; // Order size as string (derived for validation, provider recalculates from usdAmount)
  orderType: OrderType; // Order type
  price?: string; // Limit price (required for limit orders)
  reduceOnly?: boolean; // Reduce-only flag
  isFullClose?: boolean; // Indicates closing 100% of position (skips $10 minimum validation)
  timeInForce?: 'GTC' | 'IOC' | 'ALO'; // Time in force for plain limit orders

  // USD as source of truth (hybrid approach)
  usdAmount?: string; // USD amount (primary source of truth, provider calculates size from this)
  priceAtCalculation?: number; // Price snapshot when size was calculated (for slippage validation)
  maxSlippageBps?: number; // Slippage tolerance in basis points (e.g., 100 = 1%, default if not provided)
  /**
   * @deprecated Use `maxSlippageBps` instead. Retained for one release so that
   * existing publisher consumers (extension, core) that still pass slippage as
   * a decimal (e.g. 0.03 for 3%) continue to work; the provider normalizes the
   * value to basis points when `maxSlippageBps` is absent.
   */
  slippage?: number;

  // Trigger placement (stop_market, stop_limit, take_profit_market, take_profit_limit).
  // Required for those order types and rejected for market/limit orders.
  triggerPrice?: string; // Price at which the resting order activates

  // Strategy placement (twap, scale, chase). Each group below is required for
  // its own order type and rejected on every other one, so a stray field can
  // never be silently dropped. Strategy orders carry no `price`, `triggerPrice`,
  // `timeInForce` or attached TP/SL — the strategy owns its own execution.
  twapDuration?: number; // TWAP window in whole minutes; each provider enforces its own venue's bounds
  twapRandomize?: boolean; // Randomize each TWAP suborder's size by up to ±20% (default false)
  scaleMinPrice?: string; // Lowest limit price in the scale ladder
  scaleMaxPrice?: string; // Highest limit price in the scale ladder; must exceed scaleMinPrice
  scaleNumOrders?: number; // How many limit orders to spread across the ladder (2..20)
  /**
   * How the ladder's size is weighted across its rungs. Rung weights ramp
   * linearly from 1 at `scaleMinPrice` to this value at `scaleMaxPrice`, in that
   * direction for both sides — a short does not flip it. Above 1 puts more size
   * at `scaleMaxPrice`, below 1 at `scaleMinPrice`. Omitted or exactly 1 spreads
   * the size evenly. Any finite value above 0 is accepted as given; see
   * `splitScaleSizes` for how the sizes are allocated.
   */
  scaleSkew?: number;
  /**
   * Bind Lighter placement to the displayed normalized ladder and minimums.
   * Omission retains legacy placement-time normalization with no displayed-preview guarantee.
   * This is intent evidence, not accepted-order or fill evidence.
   */
  expectedScaleLadder?: ExpectedScaleLadder;
  chaseIntervalMs?: number; // How often the chase re-reads the touch (default 15000, min 1000)
  chaseMaxDurationMs?: number; // Optional hard stop for the chase window (unbounded by default)
  chaseMaxRepricings?: number; // Optional cap on cancel/replace cycles (unbounded by default)
  chaseMaxDistanceBps?: number; // Optional directional distance from arrival price where chasing stops

  // Advanced order features
  takeProfitPrice?: string; // Take profit price
  stopLossPrice?: string; // Stop loss price
  // Partial TP/SL: size of the attached TP/SL order. Omit for a TP/SL covering
  // the full order size. Must be positive and no greater than `size`.
  takeProfitSize?: string; // Quantity covered by the attached take profit
  stopLossSize?: string; // Quantity covered by the attached stop loss
  clientOrderId?: string; // Optional client-provided order ID
  /**
   * How an attached TP/SL is linked: to this order (`order`), to the resulting
   * position (`position`), or absent (`none`). Defaults to `none` without TP/SL
   * and `order` with TP/SL. Takes precedence over the deprecated `grouping`.
   */
  tpslLinkage?: TpslLinkage;
  /**
   * @deprecated Use `tpslLinkage`. This field carries HyperLiquid's own grouping
   * vocabulary; it is honoured for existing callers but a provider-agnostic
   * placement should not depend on protocol wording.
   */
  grouping?: 'na' | 'normalTpsl' | 'positionTpsl'; // Override grouping (defaults: 'na' without TP/SL, 'normalTpsl' with TP/SL)
  currentPrice?: number; // Current market price (avoids extra API call if provided)
  leverage?: number; // Leverage to apply for the order (e.g., 10 for 10x leverage)
  /**
   * Explicit collateral mode. Requires leverage. Lighter native orders verify
   * mode execution and visibility before exposure and refuse changes with an
   * open position or resting/pending orders. HyperLiquid validates market
   * support and refuses mode changes with an open position or resting order.
   * Omit to let the provider choose: HyperLiquid keeps an open position's
   * mode and otherwise uses isolated.
   */
  marginMode?: MarginMode;
  existingPositionLeverage?: number; // Existing position leverage for validation (protocol constraint)

  // Optional tracking data for MetaMetrics events
  trackingData?: TrackingData;
  /**
   * When true, the provider returns a venue failure without logging it.
   * The caller reports that failure under its own operation. Not sent to the venue.
   * Flip sets this so Lighter does not consume the single Sentry event as `place_order`.
   */
  deferProviderErrorReport?: boolean;

  // Multi-provider routing (optional: defaults to active/default provider).
  providerId?: PerpsProviderType;
};

export type ScaleOrderChild =
  | {
      state: 'resting' | 'filled' | 'canceled';
      orderId: string;
    }
  | {
      state: 'waitingForFill' | 'waitingForTrigger';
      orderId?: never;
    };

/** Durable identities for one native parent plus attached protection group. */
export type AttachedOrderGroup = {
  groupId: string;
  providerId: PerpsProviderType;
  symbol: string;
  /** Acceptance never proves activation or the quantity protected after a partial fill. */
  submission: 'prepared' | 'unknown' | 'accepted' | 'canceled' | 'completed';
  parentClientOrderId: string;
  childClientOrderIds: string[];
  /** Exact venue IDs, when observed. Unknown identities remain absent. */
  parentOrderId?: string;
  childOrderIds?: string[];
  /** Automatic parent/child cancellation is not assumed. */
  cancellation: 'explicit-exact-owned-orders';
  /** Explicit review observations; terminal groups without a pending dispatch return local identities only. Absence is not an empty book. */
  orders?: {
    clientOrderId: string;
    orderId?: string;
    status:
      | 'unknown'
      | 'waiting'
      | 'resting'
      | 'partially-filled'
      | 'filled'
      | 'canceled'
      | 'rejected';
    filledSize?: string;
  }[];
  /** A bounded review leaves missing legs unknown rather than asserting absence. */
  historyStatus?: 'complete' | 'bounded';
  /** Parent/child references only; this does not prove automatic OCO cancellation. */
  linkage?: 'confirmed' | 'unknown';
};

/** Durable strategy inventory without fabricated venue IDs or unknown fills. */
export type ScaleOrderGroup = Pick<
  OrderResult,
  | 'orderId'
  | 'submittedSize'
  | 'acceptedSize'
  | 'acceptedChildren'
  | 'childOrderIds'
  | 'weightedAverageLimitPrice'
  | 'filledSize'
> & {
  groupId: string;
  symbol: string;
  providerId: PerpsProviderType;
  accountIndex: number;
  apiKeyIndex: number;
  state: 'placing' | 'stopped' | 'unknown' | 'terminal';
  walletAddress: string;
  network: 'mainnet' | 'testnet';
};

/** Same-order edit outcome; acceptance alone remains pending. */
export type OrderEditObservation = {
  status: 'pending' | 'settled' | 'failed' | 'terminal';
  requestedPrice: string;
  requestedSize: string;
  observation?: {
    price: string;
    size: string;
    remainingSize: string;
    filledSize: string;
    status: Order['status'];
  };
};

/** Observed protection outcome; independent legs have no sibling cancellation guarantee. */
export type PositionProtectionReceipt = {
  linkage: 'single' | 'equal-quantity-oco' | 'independent';
  legs: {
    role: 'take-profit' | 'stop-loss';
    /** Absent when the caller requested the captured full-position quantity. */
    requestedSize?: string;
    normalizedSize: string;
    clientOrderId?: string;
    orderId?: string;
    status:
      | 'unknown'
      | 'resting'
      | 'partially-filled'
      | 'filled'
      | 'canceled'
      | 'rejected';
  }[];
};

export type OrderResult = {
  /** Exact protection intent and any observed leg outcomes, including failures. */
  positionProtection?: PositionProtectionReceipt;
  /** Durable native edit outcome, including unresolved earlier intent on retry. */
  orderEdit?: OrderEditObservation;
  attachedOrderGroup?: AttachedOrderGroup;
  success?: boolean;
  /**
   * What names the placement afterwards.
   *
   * For an ordinary placement this is the exchange's order ID. For a *strategy*
   * placement it is a handle instead — a venue TWAP id, or a client-generated
   * scale-group or chase-session id — which is what `CancelOrderParams` takes
   * together with the matching `orderType` and `providerId`. Hyperliquid Scale handles
   * are encoded in venue client-order IDs and recovered from open-order reads.
   * Lighter Scale handles and unresolved rungs persist in account-scoped local
   * storage. Hyperliquid Chase handles are session-local and cannot be
   * recovered because every replacement receives a new exchange order ID.
   * Lighter retains local durable Chase handles for explicit cleanup but
   * never automatically resumes a loop after reconnect.
   * The individual exchange IDs a strategy expanded into are in
   * `childOrderIds`.
   */
  orderId?: string;
  error?: string;
  /** Stable error classification for client-side translation. */
  errorCode?: PerpsErrorCode;
  /** Optional structured data for the classified error. */
  errorDetails?: PerpsErrorDetails;
  filledSize?: string; // Amount filled
  // Full normalized size submitted to the exchange (post precision rounding,
  // USD recalculation, and any $10-minimum retry). Present only when the
  // provider reached submission.
  submittedSize?: string;
  // Normalized size of the submitted rungs that the exchange accepted. This
  // differs from `submittedSize` when a non-atomic Scale batch is partly
  // rejected.
  acceptedSize?: string;
  // Size-weighted average execution price. Present only when the result
  // includes fills.
  averagePrice?: string;
  // Size-weighted limit price of accepted Scale rungs. This is a submission
  // price, not an execution price.
  weightedAverageLimitPrice?: string;
  // Every accepted child of a Scale batch and its immediate placement state.
  // Waiting children do not carry an exchange order ID; cancel the Scale handle
  // to cancel both resting and waiting children.
  acceptedChildren?: ScaleOrderChild[];
  // Exchange IDs tied to a multi-order or recovery result. On a successful
  // strategy placement, `orderId` carries the strategy handle and these IDs
  // identify its individual children.
  //
  // For a `scale` ladder these identify only resting, cancellable rungs. Every
  // accepted rung and its state is reported in `acceptedChildren`. Scale rungs
  // are never replaced, so a resting ID stays valid after the handle is gone.
  // For a `chase` this is only the order resting at placement time — the
  // strategy cancels and re-places as the touch moves, and each replacement has
  // a new ID that is held in the session rather than reported here, so the value
  // goes stale on the first re-price. Cancel a live chase by its handle.
  //
  // When TP/SL protection cannot be fully restored, these identify the old
  // orders that survived, may still be live when reconciliation failed, or were
  // recreated; an empty array means none are known or potentially live.
  // Successful position TP/SL updates may return an exact receipt: newly
  // created venue IDs in request order (TP then SL), including children that
  // already executed or were cancelled by OCO. A successful removal returns
  // []. Absence means exact receipt identity is unavailable, not zero children.
  // These IDs establish ownership, not current resting status; re-read before
  // cancellation. They exclude the old protection cancelled by replacement.
  childOrderIds?: string[];
  /**
   * Set only when the placement's strategy was accepted while no child rests:
   * its first attempts were refused (a confirmed post-only would-cross
   * refusal, for example) and the session waits for its next eligible cycle.
   * It describes the state at the moment `placeOrder` returned — the session
   * may go on to rest or stop waiting after that. A waiting handle is neither
   * a fill nor a resting order. Absence of this field makes no claim about
   * whether a child rests.
   */
  placement?: 'waiting';
  providerId?: PerpsProviderType; // Multi-provider: which provider executed this order (injected by aggregator)
  /**
   * Structured record of venue state that was ALREADY committed before the
   * placement failed — e.g. a leverage change that landed before the order
   * was rejected. Present only on failure results where such state exists;
   * callers must not treat the failure as "nothing happened".
   */
  partialState?: {
    /** Leverage (in x) the venue already applied for this symbol. */
    leverageUpdated?: number;
  };
};

/**
 * A TP/SL protection change that could not be safely completed
 * automatically and requires an explicit new protection intent from the
 * user. Surfaced by providers with durable settlement state (Lighter).
 */
export type PerpsPendingManualRecovery = {
  /** Owning provider route; mandatory on aggregated recovery rows. */
  providerId?: PerpsProviderType;
  /** Issuing wallet/network scope when supplied by the provider. */
  walletAddress?: string;
  network?: string;
  /** Opaque selected source-operation identity, when explicit resolution is supported. */
  recoveryId?: string;
  symbol: string;
  /** Durable identity (address:accountIndex:apiKey:symbol). */
  settlementKey: string;
  recordedAt: number;
  /** Human-readable cause of the parked state. */
  reason: string;
  /** Whether the interrupted operation replaced or removed protection. */
  priorIntent: 'replace' | 'remove';
  /** Venue order ids still on the books when the state was parked. */
  survivingOrderIds: string[];
  /**
   * Original fixed coverage, for review only; never permission to replay.
   * A current-key journal may still belong to a running operation. Await its
   * result before selecting explicit recovery; listing does not reconcile it.
   */
  partialIntent?: {
    version: 1 | 2;
    positionSide: 'long' | 'short';
    linkage: 'single' | 'oco' | 'independent';
    legs: {
      type: 'take-profit' | 'stop-loss';
      size: string;
      clientOrderId: string;
    }[];
  };
  /** What the user should do to resolve the state. */
  actionNeeded: string;
};

/** Fresh, authoritative venue state for one issuing provider context. */
export type PerpsRecoveryVenueReview =
  | { status: 'unsupported'; providerId: PerpsProviderType; reason: string }
  | {
      status: 'ready';
      providerId: PerpsProviderType;
      walletAddress: string;
      network: string;
      accountIndex: number;
      positions: Position[];
      orders: Order[];
      reviewedAt: number;
    };

/** Explicit successor protection for one opaque durable source obligation. */
export type ResolveRecoveryProtectionParams = UpdatePositionTPSLParams & {
  recoveryId: string;
};

/** Unsupported capability is distinct from a supported but unresolved intent. */
export type PerpsRecoveryProtectionResult =
  | (OrderResult & {
      status: 'settled' | 'unresolved';
      providerId: PerpsProviderType;
    })
  | {
      status: 'unsupported';
      providerId: PerpsProviderType;
      success: false;
      error: string;
    };

/**
 * A local dispatch requiring reconciliation or acknowledgment. Raw unresolved
 * dispatches include current-session in-flight submissions, have
 * acknowledgeable:false and cannot be acknowledged. Listing starts no
 * background reconciliation. Explicit reconcileRecoveredDispatches checks venue
 * evidence without signing or retrying; TP/SL-owned entries remain pending. A
 * later fenced financial action still blocks unresolved dispatches. For
 * resolved outcomes, writes stay blocked until explicitly acknowledged via
 * `acknowledgeRecoveredDispatch` (after the caller refreshes venue
 * state) — except `failed`, which is retry-safe and non-blocking.
 */
export type PerpsRecoveredDispatch = {
  /** Owning provider for strict review and explicit acknowledgment routing. */
  providerId?: PerpsProviderType;
  walletAddress?: string;
  network?: string;
  /** Opaque stable id for selective acknowledgment; preserve exactly, never parse. */
  recoveryId: string;
  /** Original trading-key slot when the provider has per-key recovery ledgers. */
  apiKeyIndex?: number;
  /** False for unresolved raw dispatches: acknowledgment is forbidden until reconciled. */
  acknowledgeable?: boolean;
  /** Venue transaction type of the dispatch. */
  kind: number;
  /** Human-readable operation intent. */
  intent: string;
  txHash: string | null;
  outcome: 'succeeded' | 'failed' | 'unknown';
  /** How the outcome was determined (e.g. `tx-status:2`, `rest-advance`). */
  evidence: string;
};

export type ChaseOrderStatus =
  (typeof CHASE_ORDER_STATUS)[keyof typeof CHASE_ORDER_STATUS];

export type TwapOrderStatus =
  | 'active'
  | 'completed'
  | 'completed_underfilled'
  | 'canceled'
  | 'failed';

export type TwapOrderFill = {
  fillId: string;
  orderId: string;
  side: 'buy' | 'sell';
  price: string;
  size: string;
  fee: string;
  feeToken: string;
  builderFee?: string;
  timestamp: number;
  transactionHash: string;
};

/** Current and terminal state of one venue-native TWAP schedule. */
export type TwapOrder = {
  orderId: string;
  symbol: string;
  side: 'buy' | 'sell';
  size: string;
  executedSize: string;
  remainingSize: string;
  executedNotional: string;
  averagePrice?: string;
  fillProgressBps: number;
  timeProgressBps: number;
  elapsedTimeMilliseconds: number;
  durationMinutes: number;
  randomize: boolean;
  reduceOnly: boolean;
  status: TwapOrderStatus;
  startedAt: number;
  lastUpdated: number;
  error?: string;
  fills: TwapOrderFill[];
  providerId?: PerpsProviderType;
};

/**
 * Client-visible state of one emulated Chase placement.
 *
 * The handle remains stable while the exchange child ID and resting price can
 * change on every reprice. Terminal sessions are retained until provider
 * teardown so clients can observe why chasing stopped and then reconcile the
 * surviving child through the ordinary orders stream.
 */
export type ChaseOrder = {
  handle: string;
  symbol: string;
  side: 'buy' | 'sell';
  originalSize: string;
  remainingSize: string;
  arrivalPrice: string;
  /**
   * Price the chase's most recently rested child sat at. Absent while the
   * chase has never rested: a Chase waiting to retry a refused attempt owns
   * no child and has no resting price to show. A child that rested and has
   * since been cancelled or filled keeps its last chased price here.
   */
  restingPrice?: string;
  restingOrderId: string | null;
  /**
   * Adverse distance of the chase's most recently rested child from arrival,
   * rounded to whole bps. Absent together with `restingPrice` while the
   * chase has never rested, or independently when the distance cannot be measured.
   */
  distanceChasedBps?: number;
  /**
   * Optional adverse-touch stop, strictly between 0 and 10,000 bps.
   * The resting child may sit just inside this boundary after price-grid rounding.
   */
  maxDistanceBps?: number;
  repricings: number;
  startedAt: number;
  status: ChaseOrderStatus;
  /**
   * Why a Chase whose venue cancels its child on stop (Lighter) stopped, for
   * example `duration_reached` or `backgrounded`, while `status` stays
   * `canceled`, `failed` or `filled` because no child rests. Absent where the
   * status itself carries the reason.
   */
  stopReason?: ChaseOrderStatus;
  /**
   * Set while a stopped Chase is `termination_pending` with a child not proven
   * terminal (so `restingOrderId` may still be `null` when the child was never
   * observed), from its latest cancellation: `rejected` (venue evidence shows
   * the sent cancel failed or never executed), `not_sent` (no cancel was sent,
   * or it is recorded as refused before transport) or `unconfirmed` (a cancel
   * may have reached the venue and its outcome is not known, including a
   * failure stored before these outcomes were recorded).
   */
  cancellationFailure?: 'rejected' | 'unconfirmed' | 'not_sent';
  providerId?: PerpsProviderType;
};

/** How a TWAP is cut into suborders on the venue's cadence. */
export type TwapSlicePreview = {
  /** Suborders over the whole running time. */
  sliceCount: number;
  /** Seconds between two suborders. */
  sliceIntervalSeconds: number;
  /** Size of one suborder, floored to the venue's size grid. */
  sizePerSlice: string;
  /** Size precision `sizePerSlice` is expressed in; pass it to `formatPositionSize`. */
  sizeDecimals: number;
  /** Smallest size the grid can express. */
  minimumSize: string;
  /** True when one suborder floors below `minimumSize`. */
  isBelowMinimumSize: boolean;
  /** Value of one suborder at the reference price, when one was given. */
  notionalPerSlice?: string;
};

/** Chase snapshots split for display, newest first. */
export type ChaseOrderLists = {
  /** Chases still chasing or waiting for a cancel to settle. */
  running: ChaseOrder[];
  /** Ended chases, bounded to `CHASE_ORDER_CONFIG.HistoryLimit`. */
  history: ChaseOrder[];
};

/** Whether another chase fits under the venue's cap. */
export type ChasePlacementCheck = {
  canPlace: boolean;
  /** Chases currently chasing, the ones the cap counts. */
  activeCount: number;
  /** Venue cap; omitted when the venue has none. */
  maxActiveSessions?: number;
  /** `PERPS_ERROR_CODES` reason when `canPlace` is false. */
  error?: string;
};

/** Rung sizes of a scale ladder sized by `sizeScaleLadder`. */
export type ScaleLadderSizing = {
  sizes: string[];
  totalSize: string;
  /** Sum of rung price times rung size, in USD. */
  totalNotional: string;
};

/** A warning about where a scale ladder rests relative to the market. */
export type ScalePriceWarning =
  | { code: 'crosses_market' | 'partially_crosses_market' }
  | { code: 'far_from_market'; distancePercent: number };

/** Original durable Chase owner. Observation never grants current cleanup authority. */
export type PerpsChaseOrderOwner = {
  providerId: PerpsProviderType;
  walletAddress: string;
  network: 'testnet' | 'mainnet';
  accountIndex: number;
  apiKeyIndex: number;
};

/** Public transaction identity and durable dispatch phase, without signed payloads. */
export type PerpsChaseOrderDispatch = {
  phase: 'prepared' | 'signed' | 'attempted' | 'acknowledged' | 'failed';
  nonce?: number;
  txHash?: string;
  expiresAt?: number;
};

/** One durable child, including superseded, terminal and unresolved attempts. */
export type PerpsChaseOrderChild = {
  /** Exact opaque native client ID. Never infer it from the stable handle. */
  clientOrderId: string;
  size: string;
  price: string;
  quotedAt: number;
  placement: PerpsChaseOrderDispatch;
  cancellations: PerpsChaseOrderDispatch[];
  /**
   * Last exact persisted venue observation, not a fresh venue read. Absence
   * means no observation; an attempted or acknowledged dispatch stays unknown.
   */
  observation?: {
    orderId: string;
    terminal: boolean;
    filledSize: string;
    filledNotional: string;
    remainingSize: string;
  };
};

/** Select one opaque handle and explicit provider, optionally fencing its original owner. */
export type GetChaseOrderOwnershipParams = {
  handle: string;
  providerId: PerpsProviderType;
  owner?: PerpsChaseOrderOwner;
};

/** Reconcile only the exact already-attempted cancellation under its original owner. */
export type ReconcileChaseOrderCancellationParams = {
  handle: string;
  providerId: PerpsProviderType;
  owner: PerpsChaseOrderOwner;
  clientOrderId: string;
  cancellation: Pick<
    Required<PerpsChaseOrderDispatch>,
    'nonce' | 'txHash' | 'expiresAt'
  >;
};

/** No result authorizes a new cancellation; uncertain or lost replies stay unresolved. */
export type ReconcileChaseOrderCancellationResult =
  | {
      status: 'unsupported';
      providerId: PerpsProviderType;
      handle: string;
      reason: string;
    }
  | {
      status: 'settled' | 'unresolved';
      providerId: PerpsProviderType;
      handle: string;
      order: ChaseOrder;
    };

/**
 * Validated durable local history for one exact handle. Available means every
 * locally recorded child is included, not that venue reconciliation is complete.
 * Missing records never report an available empty inventory; corrupt storage rejects.
 */
export type PerpsChaseOrderOwnership =
  | {
      status: 'unsupported';
      providerId: PerpsProviderType;
      handle: string;
      reason: string;
    }
  | {
      status: 'unavailable';
      providerId: PerpsProviderType;
      handle: string;
      reason: 'not_found' | 'owner_mismatch';
    }
  | {
      status: 'available';
      providerId: PerpsProviderType;
      handle: string;
      owner: PerpsChaseOrderOwner;
      order: ChaseOrder;
      children: PerpsChaseOrderChild[];
      executedSize: string;
      executedNotional: string;
      lastTickAt: number;
      stopReason?: ChaseOrderStatus;
    };

/** Lifecycle signal emitted when a Chase reaches its configured distance. */
export type ChaseOrderMaxDistanceReached = {
  handle: string;
  symbol: string;
  side: 'buy' | 'sell';
  restingOrderId: string | null;
  /**
   * Price the resting child sits at. Absent when nothing rests — a Chase
   * stopped at the boundary before its first child, which never used a
   * resting price.
   */
  restingPrice?: string;
  maxDistanceBps: number;
  timestamp: number;
  providerId: PerpsProviderType;
};

/**
 * The outcome of a Chase that was accepted while no child rested, pushed
 * once by its provider when the session settles: either its first child
 * finally rested, it stopped without ever resting, or teardown ended observation
 * before a submitted child could be confirmed.
 */
export type WaitingChaseSettled = {
  handle: string;
  timestamp: number;
  providerId: PerpsProviderType;
} & (
  | {
      /** The session's first child rests: first venue acceptance. */
      outcome: 'rested';
      restingOrderId: string;
      restingPrice: string;
    }
  | {
      /** The session stopped without ever resting: no venue acceptance. */
      outcome: 'ended';
    }
  | {
      /** Teardown ended observation before the venue confirmed the submission. */
      outcome: 'unconfirmed';
    }
);

export type Position = {
  symbol: string; // Asset identifier (e.g., 'ETH', 'BTC', 'xyz:TSLA')
  size: string; // Signed position size (+ = LONG, - = SHORT)
  entryPrice: string; // Average entry price
  positionValue: string; // Total position value in USD
  unrealizedPnl: string; // Unrealized profit/loss
  marginUsed: string; // Margin currently used for this position
  /**
   * Margin the venue shows for a cross position. Hyperliquid scales cross
   * margin by `accountValue / totalMarginUsed` when cross equity is below
   * initial margin, so this is `marginUsed` times that ratio (capped at 1).
   * `marginUsed` keeps the raw venue figure. Absent for isolated positions
   * and when the provider does not report one.
   */
  displayMarginUsed?: string;
  /**
   * Collateral the venue allocated to an isolated position, unrealized PnL
   * excluded (Lighter `allocated_margin`). Absent for cross positions, when
   * the venue omits it, and for providers whose isolated `marginUsed` is
   * already the collateral (Hyperliquid).
   */
  allocatedMargin?: string;
  leverage: {
    type: 'isolated' | 'cross'; // Margin type
    value?: number; // Leverage multiplier. Undefined when the venue does not report it
    rawUsd?: string; // USD amount (for isolated margin)
  };
  liquidationPrice: string | null; // Liquidation price (null if no risk)
  maxLeverage: number; // Maximum allowed leverage for this asset
  returnOnEquity: string; // ROE percentage
  /**
   * Funding payments history. Absent when the venue does not report it.
   */
  cumulativeFunding?: {
    allTime: string; // Total funding since account opening
    sinceOpen: string; // Funding since position opened
    sinceChange: string; // Funding since last size change
  };
  /**
   * Take profit price (if set).
   *
   * Summary field, resolved for the common case a client renders: when
   * `takeProfitOrders` holds exactly one order this is that order's trigger
   * price, whether or not it covers the whole position. With two or more orders
   * no single price describes them, so this falls back to the position-bound
   * trigger — clients render `takeProfitCount` there instead.
   *
   * It may also reflect a TP/SL child of a *pending* order on this market, which
   * `takeProfitOrders` and `takeProfitCount` deliberately exclude because such a
   * child protects that order rather than the position. A position can therefore
   * report a price here with an empty array and a count of `0`. Prefer
   * `takeProfitOrders` for anything that must be exact.
   */
  takeProfitPrice?: string;
  /**
   * Stop loss price (if set). Same caveat as `takeProfitPrice`.
   */
  stopLossPrice?: string;
  takeProfitCount: number; // Take profit count, how many tps can affect the position
  stopLossCount: number; // Stop loss count, how many sls can affect the position
  // Full view of the trigger orders attached to this position, including
  // quantity-scoped (partial) ones. The scalar `takeProfitPrice`/`stopLossPrice`
  // fields above only carry one price each and cannot represent partial TP/SL.
  takeProfitOrders?: PositionTriggerOrder[];
  stopLossOrders?: PositionTriggerOrder[];
  providerId?: PerpsProviderType; // Multi-provider: which provider holds this position (injected by aggregator)
};

/**
 * A trigger order attached to a position, as surfaced in position state.
 * Provider-agnostic: protocols map their own trigger representation onto this.
 */
export type PositionTriggerOrder = {
  orderId: string; // Exchange order ID (cancelable)
  direction: TriggerDirection; // Whether the trigger takes profit or stops loss. Always known: recovered from the trigger price against the entry when the exchange does not name the placement type
  orderType?: TriggerOrderType; // Normalized placement type. Absent when the exchange reported an unnamed trigger, whose execution mode cannot be recovered
  triggerPrice: string; // Price at which the order activates
  size: string; // Quantity this trigger closes (resolved to position size when the protocol encodes "whole position")
  isPartial: boolean; // true when `size` is smaller than the position size
  /**
   * Position coverage cannot be resolved yet. Use the trigger price and order
   * ID normally, but do not present the size as resolved or use the partial
   * flag until a fresh position arrives.
   */
  coverageUnavailable?: true;
  reduceOnly: boolean; // Whether the trigger can only reduce the position
};

/**
 * Provider-agnostic cross-margin summary, in USD decimal strings. Clients
 * derive account ratio, account leverage and cross margin usage from it.
 *
 * HL: crossMarginSummary + crossMaintenanceMarginUsed, summed across DEXs.
 * Lighter: the bound account's cross positions; accountValue is the total
 * balance less isolated positions' unrealized PnL.
 */
export type CrossMarginSummary = {
  accountValue: string;
  maintenanceMargin: string;
  marginUsed: string;
  notional: string;
};

// Using 'type' instead of 'interface' for BaseController Json compatibility
export type AccountState = {
  /** Registration of this wallet on this venue, when reported. */
  exchangeAccountStatus?: ExchangeAccountStatus;
  /**
   * Venue account mode when confirmed by the current account stream or read
   * (Hyperliquid `userAbstraction`). Pass it to `calculateAccountSummary`.
   */
  accountMode?: string;
  /**
   * Account tier the venue reports for this account, when this client read
   * and classified it (Lighter: the authenticated `accountLimits` read).
   * Absent when the provider has no tier concept or the tier read is still
   * undetermined; `'unknown'` is a determined answer — the venue reported a
   * tier this client does not map.
   */
  accountTier?: PerpsAccountTier;
  /**
   * Total USD equity on this venue — collateral + unrealized PnL. Live MTM.
   * HL Unified / Portfolio Margin: spot USDC total
   * HL Standard: marginSummary.accountValue + spot(USDC) − spot.hold
   */
  totalBalance: string;
  /**
   * Max USD that can immediately collateralize a new position on this venue,
   * with no internal transfer required.
   * HL Unified / Portfolio Margin: spot USDC total − hold
   * HL Standard: withdrawable
   */
  spendableBalance: string;
  /**
   * Max USD that can leave this venue to the user's external wallet.
   * UI reads this value without branching on provider; the provider
   * contract guarantees HL's own abstraction (Unified) or the direct
   * perps-clearinghouse (Standard) is what actually settles the
   * withdraw — no client-side spot→perps sweep is performed.
   * HL Unified / Portfolio Margin: spot USDC total − hold (HL withdraw3 draws from the unified ledger server-side)
   * HL Standard: withdrawable (perps-clearinghouse only; spot is a separate ledger)
   */
  withdrawableBalance: string;
  marginUsed: string;
  unrealizedPnl: string;
  returnOnEquity: string;
  /**
   * Cross-margin account summary. Absent when the provider does not report
   * one for this read.
   */
  crossMarginSummary?: CrossMarginSummary;
  /**
   * Sub-accounts (Hyperliquid DEX names; `''` is the main DEX) whose state is
   * unavailable: the read failed, or on the live stream it has not arrived.
   * The totals exclude them, so the state is partial while this is present.
   */
  unavailableSubAccounts?: string[];
  /**
   * Spot USDC this venue counts as cross collateral, as a decimal string.
   * Pass it to `calculateAccountSummary` as `spotCollateral`.
   *
   * Absent while the spot state or the abstraction mode is still unknown.
   * `calculateAccountSummary` then leaves `accountRatio` and
   * `crossMarginUsage` undefined.
   *
   * `'0'` when spot is not collateral: Hyperliquid Standard (`disabled` /
   * `default`), and venues with no separate spot ledger (Lighter).
   *
   * Free spot USDC (`max(0, total − hold)`, USDC only) for Hyperliquid
   * Unified and portfolio margin.
   */
  spotCollateral?: string;
  /**
   * Per-sub-account balance breakdown (protocol-specific, optional)
   * Maps sub-account identifier to its balance details.
   *
   * Protocol examples:
   * - HyperLiquid HIP-3: '' or 'main' (main DEX), 'xyz' (HIP-3 builder DEX)
   * - dYdX: Sub-account numbers (e.g., '0', '1', '2')
   * - Other protocols: Vault IDs, pool IDs, margin account IDs, etc.
   *
   * Key: Sub-account identifier (protocol-specific string)
   * Value: Balance details for that sub-account
   */
  subAccountBreakdown?: Record<
    string,
    {
      spendableBalance: string;
      withdrawableBalance: string;
      totalBalance: string;
    }
  >;
  /**
   * Per-venue account states, keyed by provider id. Present only when the
   * state was produced by the aggregated provider; direct-provider results
   * omit it. Venue-local detail (`crossMarginSummary`,
   * `subAccountBreakdown`) stays inside each entry — the top-level totals are
   * venue-neutral and never carry venue-local collateral detail.
   */
  providerStates?: Partial<
    Record<PerpsProviderType, PerpsProviderAccountStateEntry>
  >;
  /**
   * Completeness of the top-level totals across every enabled venue.
   * Present only when the state was produced by the aggregated provider.
   */
  aggregate?: AccountAggregateMetadata;
  providerId?: PerpsProviderType; // Multi-provider: which provider this account state is from (injected by aggregator)
};

/**
 * One venue's account data inside an aggregated {@link AccountState}.
 *
 * A failed read, invalid balance snapshot, or `null` after a venue has reported
 * a snapshot is `unavailable` — never a zero balance. Before its first snapshot,
 * a stream venue is `pending`, even if it emits `null`: no verdict about its
 * balances, so its persisted entry is retained. A confirmed zero or nonexistent
 * venue account is an `available` entry whose balances are zero.
 */
export type PerpsProviderAccountStateEntry =
  | {
      status: 'available';
      /** The venue's own account snapshot, attributed to its provider. */
      state: AccountState;
      providerId: PerpsProviderType;
    }
  | {
      status: 'unavailable';
      /** The venue read failed; its balances contribute nothing to totals. */
      error?: string;
      providerId: PerpsProviderType;
    }
  | {
      status: 'pending';
      /** The venue has not reported on this stream yet; no verdict.
       * Stream-only: the read path always awaits every venue. */
      providerId: PerpsProviderType;
    };

/**
 * Completeness metadata for an aggregated account read or stream update.
 *
 * `status: 'partial'` means the top-level totals are subtotals over
 * `availableProviders` only: at least one enabled venue contributed no data.
 * Consumers must not present partial totals as the user's complete portfolio
 * value. With no metadata at all (absent `aggregate`), the state came from a
 * single venue or a legacy producer and has no incompleteness claim.
 */
export type AccountAggregateMetadata = {
  status: 'complete' | 'partial';
  availableProviders: PerpsProviderType[];
  unavailableProviders: PerpsProviderType[];
  /** Stream updates only: venues that have not reported yet. They make the
   * totals partial, but unlike `unavailableProviders` there is no verdict
   * about their balances. */
  pendingProviders?: PerpsProviderType[];
};

export type ClosePositionParams = {
  /**
   * Account that supplied a batch close target. A changed account cannot close it.
   *
   * @internal
   */
  expectedAccountId?: CaipAccountId;
  symbol: string; // Asset identifier to close (e.g., 'ETH', 'BTC', 'xyz:TSLA')
  size?: string; // Size to close (omit for full close)
  /**
   * Close order type (default: market). Only `market` and `limit` are meaningful
   * here: `ClosePositionParams` carries no trigger price, so a trigger-based
   * close is not expressible and would be rejected during placement.
   *
   * Strategy placements are excluded at the type level rather than left to a
   * runtime rejection, because this type cannot carry any of the fields they
   * require and `closePosition` has no path that executes them. Derived with
   * `Exclude` on purpose: it shrinks as `StrategyOrderType` grows, so a strategy
   * added later is refused here automatically.
   */
  orderType?: Exclude<OrderType, StrategyOrderType>;
  price?: string; // Limit price (required for limit close)
  currentPrice?: number; // Current market price for validation

  // USD as source of truth (hybrid approach - same as OrderParams)
  usdAmount?: string; // USD amount (primary source of truth, provider calculates size from this)
  priceAtCalculation?: number; // Price snapshot when size was calculated (for slippage validation)
  maxSlippageBps?: number; // Slippage tolerance in basis points (e.g., 100 = 1%, default if not provided)

  // Optional tracking data for MetaMetrics events
  trackingData?: TrackingData;

  // Multi-provider routing (optional: defaults to active/default provider)
  providerId?: PerpsProviderType; // Optional: override active provider for routing

  /**
   * Optional caller snapshot for diagnostics.
   *
   * The provider always resolves the position from the current DEX WebSocket
   * slice or an HTTP read. It never uses this snapshot for order size or side.
   * If neither authoritative source answers, the close fails with
   * `PROVIDER_NOT_AVAILABLE`.
   */
  position?: Position;
};

export type ClosePositionsParams = {
  /** Limit this batch to the selected venue, including an all request. */
  providerId?: PerpsProviderType;
  symbols?: string[]; // Optional: specific symbols to close (omit or empty array to close all)
  closeAll?: boolean; // Explicitly close all positions
  /**
   * Explicit provider-tagged close targets. Each target is closed on its
   * named venue only, so identical symbols on different venues are
   * independent. Non-empty targets take precedence over `closeAll` and
   * `symbols`.
   */
  targets?: ClosePositionsTarget[];
};

/** One close target, tagged with the venue that holds the position. */
export type ClosePositionsTarget = {
  symbol: string;
  providerId: PerpsProviderType;
};

/**
 * Outcome of a batch cancel or close. `all`: every attempted item succeeded.
 * `partial`: some succeeded and some failed. `none`: nothing succeeded,
 * including when nothing matched the request. A cancel target absent from
 * discovery has no result row. An order that disappears after discovery can
 * produce an `ORDER_NO_LONGER_OPEN` failure row.
 */
export type BatchOperationStatus = 'all' | 'partial' | 'none';

/**
 * A batch result as `PerpsController` returns it, with its derived `status`.
 */
export type WithBatchOperationStatus<
  Result extends ClosePositionsResult | CancelOrdersResult,
> = Result & { status: BatchOperationStatus };

export type ClosePositionsResult = {
  /**
   * True when at least one position closed, so it is also true on partial
   * failure. Render from `status` instead.
   */
  success: boolean;
  successCount: number; // Number of positions closed successfully
  /** Failed positions, or one per failed venue when its positions are unknown. */
  failureCount: number;
  /**
   * Batch-level operation error.
   *
   * Merged multi-venue failures use BATCH_INCOMPLETE, including when another
   * venue succeeded; venue details live in `failures`. Direct-provider batches
   * preserve their snapshot/preparation or submission error. Venue text is
   * replaced with a stable code.
   */
  error?: string;
  /** Venue-level errors; `error` remains BATCH_INCOMPLETE on a merged batch. */
  failures?: { providerId: PerpsProviderType; error: string }[];
  /** Stable classification for the batch-level error. */
  errorCode?: PerpsErrorCode;
  /** Provider-tagged details for the batch-level error. Raw venue text is excluded. */
  errorDetails?: PerpsErrorDetails;
  results: {
    symbol: string;
    success: boolean;
    error?: string;
    errorCode?: PerpsErrorCode;
    errorDetails?: PerpsErrorDetails;
    /** Venue that (attempted to) execute this close. */
    providerId?: PerpsProviderType;
  }[];
};

export type UpdateMarginParams = {
  symbol: string; // Asset identifier (e.g., 'BTC', 'ETH', 'xyz:TSLA')
  amount: string; // Amount to adjust as string (positive = add, negative = remove)
  providerId?: PerpsProviderType; // Multi-provider: optional provider override for routing
};

export type MarginResult = {
  success: boolean;
  error?: string;
  /** Stable classification for a failed margin update. */
  errorCode?: PerpsErrorCode;
  /** Provider-tagged details. Raw venue text is excluded. */
  errorDetails?: PerpsErrorDetails;
};

export type FlipPositionParams = {
  symbol: string; // Asset identifier to flip (e.g., 'BTC', 'ETH', 'xyz:TSLA')
  position: Position; // Current position to flip

  // Optional tracking data for MetaMetrics events
  trackingData?: TrackingData;
};

export type InitializeResult = {
  success: boolean;
  error?: string;
  /** Stable classification when initialization fails. */
  errorCode?: PerpsErrorCode;
  /** Provider-tagged details. Raw venue text is excluded. */
  errorDetails?: PerpsErrorDetails;
  chainId?: string;
};

export type ReadyToTradeResult = {
  ready: boolean;
  error?: string;
  /** Stable classification when the readiness check fails. */
  errorCode?: PerpsErrorCode;
  /** Provider-tagged details. Raw venue text is excluded. */
  errorDetails?: PerpsErrorDetails;
  walletConnected?: boolean;
  networkSupported?: boolean;
  authenticatedAddress?: string;
};

export type DisconnectResult = {
  success: boolean;
  error?: string;
  /** Stable classification when disconnect fails. */
  errorCode?: PerpsErrorCode;
  /** Provider-tagged details. Raw venue text is excluded. */
  errorDetails?: PerpsErrorDetails;
};

export type MarketInfo = {
  name: string; // HyperLiquid: universe name (asset symbol)
  szDecimals: number; // HyperLiquid: size decimals
  /** Fixed decimal price grid, when the venue declares one. */
  priceDecimals?: number;
  maxLeverage: number; // HyperLiquid: max leverage
  marginTableId: number; // HyperLiquid: margin requirements table ID
  marginMode?: 'strictIsolated' | 'noCross'; // HyperLiquid market capability
  onlyIsolated?: true; // HyperLiquid: isolated margin only (optional, only when true)
  isDelisted?: true; // HyperLiquid: delisted status (optional, only when true)
  /**
   * HyperLiquid margin tiers for `marginTableId`, lowest notional first, as
   * `resolveHyperLiquidMarginTiers` resolves them from the venue's `meta`.
   * Omitted when the table cannot be resolved, and on lists served from the
   * Terminal market snapshot; `getOrderCapabilities` always reads them from
   * the venue.
   */
  marginTiers?: HyperLiquidMarginTier[];
  minimumOrderSize?: number; // Minimum order size in USD (protocol-specific)
  providerId?: PerpsProviderType; // Multi-provider: which provider this market comes from (injected by aggregator)
  /** Cross-venue identity from the Terminal snapshot. */
  marketKey?: string;
  /** Venue price divided by canonical market price. */
  priceScale?: number;
};

/**
 * Market data with prices for UI display
 * Protocol-agnostic interface for market information with formatted values
 */
export type PerpsMarketData = {
  /**
   * Stable backend market identifier supplied by the Terminal global snapshot
   * (e.g. 'btc-hyperliquid-mainnet'). Used as the key for perp-alerts API
   * calls. Only present when data originates from that endpoint; omit checks
   * against this field must guard with `?? undefined`.
   */
  id?: string;
  /**
   * Token symbol (e.g., 'BTC', 'ETH')
   */
  symbol: string;
  /**
   * Full token name (e.g., 'Bitcoin', 'Ethereum')
   */
  name: string;
  /**
   * Human-readable asset description from Terminal API metadata, when available
   * (e.g., 'The leading smart contract platform. Home to DeFi, NFTs...').
   * Only populated when using the Terminal API backend and the asset has one.
   */
  description?: string;
  /**
   * Maximum leverage available as formatted string (e.g., '40x', '25x')
   */
  maxLeverage: string;
  /**
   * Current price as formatted string (e.g., '$50,000.00')
   */
  price: string;
  /**
   * 24h price change as formatted string (e.g., '+$1,250.00', '-$850.50')
   */
  change24h: string;
  /**
   * 24h price change percentage as formatted string (e.g., '+2.5%', '-1.8%')
   */
  change24hPercent: string;
  /**
   * 5-minute mark-price change from the v4 Terminal snapshot, formatted like
   * `change24h`. `--` means the window is unavailable. Clients should hide
   * that period and suppress its alerts.
   */
  change5m?: string;
  /**
   * 5-minute percent change from the v4 Terminal snapshot. `--%` means the
   * window is unavailable.
   */
  changePercent5m?: string;
  /**
   * 1-hour mark-price change from the v4 Terminal snapshot, formatted like
   * `change24h`. `--` means the window is unavailable. Clients should hide
   * that period and suppress its alerts.
   */
  change1h?: string;
  /**
   * 1-hour percent change from the v4 Terminal snapshot. `--%` means the
   * window is unavailable.
   */
  changePercent1h?: string;
  /**
   * Trading volume as formatted string (e.g., '$1.2B', '$850M')
   */
  volume: string;
  /**
   * Open interest as formatted string (e.g., '$24.5M', '$1.2B')
   */
  openInterest?: string;
  /**
   * Next funding time in milliseconds since epoch (optional, market-specific)
   */
  nextFundingTime?: number;
  /**
   * Funding interval in hours (optional, market-specific)
   */
  fundingIntervalHours?: number;
  /**
   * Current funding rate as decimal (optional, from predictedFundings API)
   */
  fundingRate?: number;
  /**
   * Venue within the provider that lists this market. Null or undefined is
   * the provider's main venue. For HyperLiquid it is the HIP-3 DEX ("xyz").
   */
  marketSource?: string | null;
  /**
   * Market asset type classification (optional)
   * - crypto: Cryptocurrency (default for most markets)
   * - stock: Individual stocks (HIP-3)
   * - pre-ipo: Pre-IPO assets (HIP-3)
   * - index: Market indices (HIP-3)
   * - etf: Exchange-traded funds (HIP-3)
   * - commodity: Commodity markets (HIP-3)
   * - forex: Foreign exchange pairs (HIP-3)
   */
  marketType?: MarketType;
  /**
   * Whether this is a HIP-3 market (has DEX prefix like xyz:, flx:)
   * Used to distinguish between crypto (isHip3=false) and non-crypto markets
   */
  isHip3?: boolean;
  /**
   * Whether this is a new/uncategorized market (HIP-3 markets not yet in explicit mapping)
   * Used for the "New" filter tab
   */
  isNewMarket?: boolean;
  /**
   * Multi-provider: which provider this market data comes from (injected by aggregator)
   */
  providerId?: PerpsProviderType;
  /**
   * Indicates this market snapshot came from the last known good cache after live fetch failure.
   */
  isStale?: boolean;
  /** Identifies an atomic Terminal summary whose price/change use mark semantics. */
  dataSource?: 'terminal-global-snapshot-mark';
  /** Source-bounded expiry for an atomic Terminal summary. */
  sourceExpiresAt?: number;
  /**
   * Searchable keywords from Terminal API metadata (e.g., ['defi', 'layer-1'])
   */
  keywords?: string[];
  /**
   * Taxonomy tags from Terminal API metadata (e.g., ['top-100', 'gaming'])
   */
  tags?: string[];
  /**
   * Market categories from Terminal API metadata (e.g., ['crypto', 'meme'])
   */
  categories?: string[];
  /** Timestamped hourly price points supplied by the atomic Terminal snapshot. */
  trend?: [timestampMs: number, price: string][];
  /**
   * Epoch ms when this market was listed on the Terminal backend.
   * Sourced from the Terminal API `listedAt` field.
   * Clients can use this to surface recently added markets (e.g. markets listed within the last 30 days).
   */
  listedAt?: number;
  /** Asset icon URL from the Terminal global snapshot. */
  iconUrl?: string;
  /**
   * Cross-venue market identity from the Terminal global snapshot. Rows from
   * different providers with the same `marketKey` are the same market.
   */
  marketKey?: string;
  /** Venue price divided by canonical market price. */
  priceScale?: number;
  /**
   * Unformatted numbers behind the display strings, which `sortMarkets` sorts
   * on. A value is absent when the venue did not report it.
   */
  numericValues?: PerpsMarketNumericValues;
};

/**
 * Unformatted values of a {@link PerpsMarketData} row: `price` and USD
 * `volume` and `openInterest`, and `change24hPercent` in percent (`2.5` for
 * 2.5%).
 */
export type PerpsMarketNumericValues = {
  price?: number;
  change24hPercent?: number;
  volume?: number;
  openInterest?: number;
};

/** One display row with its original venue rows, preferred venue first. */
export type GroupedPerpsMarket = PerpsMarketData & {
  /** Stable display identity, distinct for a backend group and a venue row. */
  rowId: string;
  venues: PerpsMarketData[];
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

export type CancelOrderParams = {
  orderId: string; // Order ID to cancel, or the strategy handle when orderType is a strategy type
  symbol: string; // Asset identifier (e.g., 'BTC', 'ETH', 'xyz:TSLA')
  /**
   * Placement type of what is being cancelled. Only the strategy types
   * (`twap`, `scale`, `chase`) change anything: each is cancelled through its
   * own path — the venue's TWAP cancel endpoint, a batch cancel of the ladder's
   * children, or stopping the chase session and cancelling its live order.
   * Omit it (or pass an ordinary order type) to cancel a single resting order,
   * which is what every existing caller does.
   */
  orderType?: OrderType;
  // Optional provider override. Omission uses active/default routing.
  providerId?: PerpsProviderType;
  // Optional tracking data for MetaMetrics events (e.g. discovery attribution)
  trackingData?: TrackingData;
};

export type CancelOrderResult = {
  success: boolean;
  /**
   * What was cancelled, named the same way it was placed: an exchange order ID
   * for an ordinary cancel, and the strategy handle — TWAP id, scale group, or
   * chase session — when `CancelOrderParams.orderType` named one. Scale and
   * Hyperliquid chase handles can only be cancelled during the provider session
   * that created them. Lighter durable chase handles remain available for
   * explicit owned cleanup after reconnect; TWAP IDs are venue-owned.
   */
  orderId?: string;
  error?: string;
  /** Stable error classification for client-side translation. */
  errorCode?: PerpsErrorCode;
  providerId?: PerpsProviderType; // Multi-provider: source provider identifier
  /**
   * For a chase cancel whose ending the provider knows, the chase's final
   * snapshot (canceled, filled, or the ending it had already stopped with).
   * Absent when the ending is unknown, for example a child the venue reports
   * gone whose status could not be read.
   */
  chaseOrder?: ChaseOrder;
};

export type BatchCancelOrdersParams = {
  orderType?: OrderType;
  orderId: string;
  symbol: string;
  /**
   * Venue that holds this order. Execution identity: the aggregated provider
   * groups mixed-venue batches by it and never resolves duplicate order IDs
   * or symbols across venues by falling back to the default provider.
   */
  providerId?: PerpsProviderType;
}[];

export type CancelOrdersParams = {
  /** Limit this batch to the selected venue, including an all request. */
  providerId?: PerpsProviderType;
  symbols?: string[]; // Optional: specific symbols (omit to cancel all orders)
  /** Single-venue filter. In multi-venue mode, pass `providerId` or
   * use `orders` to identify the venue for each ID. */
  orderIds?: string[];
  /** Venue-scoped targets, matched on both fields. Takes precedence over
   * legacy filters unless `cancelAll` is true. An empty list cancels nothing. */
  orders?: { orderId: string; providerId: PerpsProviderType }[];
  cancelAll?: boolean; // Explicitly cancel all orders
};

export type BatchCancelChase = Pick<
  ChaseOrder,
  'handle' | 'symbol' | 'restingOrderId' | 'providerId'
>;

export type CancelOrdersResult = {
  /**
   * True when at least one order cancelled, so it is also true on partial
   * failure. Render from `status` instead.
   */
  success: boolean;
  successCount: number; // Number of orders cancelled successfully
  /** Failed cancellations plus unresolved discovery targets. For an unscoped
   * discovery failure, counts one failure per unavailable venue (not its unknown order count). */
  failureCount: number;
  /**
   * Batch-level operation error.
   *
   * Refused batches retain their code; incomplete discovery or merged venue
   * batch errors use BATCH_INCOMPLETE, even if other venues succeeded.
   */
  error?: string;
  /** Venue batch errors, matching ClosePositionsResult.failures. Discovery
   * errors remain separate because their targets have no discovered symbol. */
  failures?: { providerId: PerpsProviderType; error: string }[];
  /** Unavailable venues and, for scoped requests, their unresolved order IDs.
   * These targets have no discovered symbol and are not included in results. */
  discoveryFailures?: {
    providerId: PerpsProviderType;
    error: string;
    orderIds?: string[];
  }[];
  results: {
    orderId: string;
    symbol: string;
    success: boolean;
    error?: string;
    /** Venue that (attempted to) execute this cancel. */
    providerId?: PerpsProviderType;
  }[];
};

export type EditOrderParams = {
  orderId: string | number; // Order ID or client order ID to modify
  newOrder: OrderParams; // New order parameters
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

export type GetHistoricalPortfolioParams = {
  accountId?: CaipAccountId; // Optional: defaults to selected account
};

export type HistoricalPortfolioResult = {
  accountValue1dAgo: string;
  timestamp: number;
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

export type PriceUpdate = {
  symbol: string; // Asset identifier (e.g., 'BTC', 'ETH', 'xyz:TSLA')
  price: string; // Current mid price (average of best bid and ask)
  timestamp: number; // Update timestamp
  percentChange24h?: string; // 24h price change percentage
  // Order book data (only available when includeOrderBook is true)
  bestBid?: string; // Best bid price (highest price buyers are willing to pay)
  bestAsk?: string; // Best ask price (lowest price sellers are willing to accept)
  spread?: string; // Ask - Bid spread
  /**
   * The venue's mark price (HyperLiquid `markPx`, Lighter `mark_price`): the
   * price unrealized PnL, margin and liquidation use. Not the oracle price.
   */
  markPrice?: string;
  /**
   * The venue's oracle price (HyperLiquid `oraclePx`, Lighter
   * `index_price`): the reference for the limit-price deviation check
   * (`isPriceOutsideDeviationBand`) and `isTradable`.
   */
  oraclePrice?: string;
  // Market data (only available when includeMarketData is true)
  funding?: number; // Current funding rate
  openInterest?: number; // Open interest in USD
  volume24h?: number; // 24h trading volume in USD
  /**
   * Whether the market is currently tradable. Defaults to `true`.
   *
   * Some markets — most often HIP-3 builder-deployed ones — become temporarily
   * untradable when their market price drifts too far from the oracle price, in which
   * case the protocol rejects orders (HyperLiquid: "Order price cannot be more than 95%
   * away from the reference price"). Clients use this to proactively show a "trading
   * unavailable" warning instead of letting the order fail on submission.
   *
   * Computed per provider/protocol from that protocol's own rules. It is `false` only
   * when a provider determines the market is currently untradable; a provider that has no
   * such rule, or cannot assess tradability yet (e.g. before the oracle price is cached),
   * reports `true`. The value is always a concrete boolean — never `undefined`.
   */
  isTradable: boolean;
  providerId?: PerpsProviderType; // Multi-provider: price source (injected by aggregator)
};

export type OrderFill = {
  orderId: string; // Order ID that was filled
  /**
   * Opaque execution identifier, when the venue exposes one. Compare it for
   * equality only; do not parse it.
   *
   * `orderId` identifies an *order*, not an execution: one order can produce
   * many partial fills that legitimately share it, along with timestamp, size
   * and price. Only this field distinguishes two such executions, so clients
   * deduplicating fills across transports (REST history vs. live websocket)
   * must key on it when present. Each provider builds it from the venue's
   * full trade identity, and emits the same value for one execution on every
   * transport.
   *
   * Optional because not every venue exposes an execution id. When it is
   * absent, a client has no exact identity available and must fall back to
   * matching on fill content, which cannot be exact.
   *
   * Unique within a provider, not across providers: under aggregation two
   * venues can mint the same id independently, so the dedupe key is
   * `(providerId, fillId)` when fills from several providers share one list.
   *
   * Sources: HyperLiquid `coin`, `time` and `tid` (the venue documents
   * `(block_time, coin, tid)` as trade identity; `tid` alone is a 50-bit
   * hash), Lighter `tradeId`.
   */
  fillId?: string;
  /** True when the history provider explicitly returns raw executions without time grouping. */
  isUnaggregated?: true;
  symbol: string; // Asset symbol
  side: string; // Normalized order side ('buy' or 'sell')
  size: string; // Fill size
  price: string; // Fill price
  /** Realized PnL reported by the venue; absent means unknown, never zero. */
  pnl?: string;
  direction: string; // Direction of the fill
  fee: string; // Fee paid
  feeToken: string; // Fee token symbol
  timestamp: number; // Fill timestamp
  startPosition?: string; // Start position
  success?: boolean; // Whether the order was filled successfully
  liquidation?: {
    liquidatedUser?: string; // Address of the liquidated user. liquidatedUser isn't always the current user. It can also mean the fill filled another user's liquidation.
    markPx: string; // Mark price at liquidation
    method: string; // Liquidation method (e.g., 'market')
  };
  orderType?: 'take_profit' | 'stop_loss' | 'liquidation' | 'regular';
  detailedOrderType?: string; // Original order type from exchange
  providerId?: PerpsProviderType; // Multi-provider: which provider this fill occurred on (injected by aggregator)
  /**
   * The MetaMask builder/integrator fee portion of `fee`, in the fee
   * token, when the venue reports it separately from its own fee. Absent
   * means the venue charged no separate MetaMask fee on this fill.
   */
  metamaskFee?: string;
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

export type GetAccountStateParams = {
  /**
   * Defaults to the selected account. Providers that cannot query another
   * wallet reject unsupported scopes rather than returning the selected
   * wallet's balance, even when `throwOnUnavailable` is false.
   */
  accountId?: CaipAccountId;
  source?: string; // Optional: source of the call for tracing (e.g., 'health_check', 'initial_connection')
  standalone?: boolean; // Optional: lightweight mode - skip full initialization, use standalone HTTP client (no wallet/WebSocket needed)
  /** Required for standalone reads. Unsupported wallet scopes reject as above. */
  userAddress?: string;
  /**
   * Hyperliquid rejects the account read when any DEX or spot clearinghouse
   * read fails. Without this option it can return partial DEX totals.
   * Lighter rejects failed balance reads with or without this option.
   * Ordinary Lighter read failures throw `ACCOUNT_STATE_FAILED` with a cause.
   * Malformed payloads and capability errors propagate. Superseded sessions
   * throw `PROVIDER_LIFECYCLE_STALE`. A confirmed absent Lighter account reads
   * empty. An unavailable cross-margin summary does not invalidate balances.
   */
  throwOnUnavailable?: boolean;
};

/**
 * Parameters for the controller's `getAccountState` read: the venue-local
 * read options plus an optional explicit route. The route is consumed by the
 * controller and never reaches a provider.
 */
export type ControllerGetAccountStateParams = GetAccountStateParams & {
  /**
   * Read this registered venue instead of the active provider. The result is
   * the venue's ordinary account state as a plain result: the active account
   * snapshot and the home error state are left untouched. An explicit route
   * selects the venue, preserving standalone and wallet-scope options. Unsupported
   * scopes reject. Changes to the action context reject with `PROVIDER_LIFECYCLE_STALE`.
   * A routed read needs an initialized controller — a
   * cold controller rejects with `CLIENT_NOT_INITIALIZED` without reporting
   * it to home state. Rejects with `PROVIDER_NOT_FOUND` when the ID is not a
   * supported venue or is not registered on the ready registry. Omit it to
   * read the active provider as before.
   */
  providerId?: PerpsProviderType;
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

export type GetSupportedPathsParams = {
  isTestnet?: boolean; // Optional: override current testnet state
  assetId?: CaipAssetId; // Optional: filter by specific asset
  symbol?: string; // Optional: filter by asset symbol (e.g., 'USDC')
  chainId?: CaipChainId; // Optional: filter by chain (CAIP-2 format)
};

/** Placeholder for future filter/pagination params (e.g., validated, chain). Empty today so the API signature is stable. */
export type GetAvailableDexsParams = Record<string, never>;

/** Field to sort markets by. */
export type SortField =
  | 'volume'
  | 'priceChange'
  | 'fundingRate'
  | 'openInterest';

/**
 * Field `sortMarkets` sorts on: a {@link SortField}, the current price, or the
 * market name.
 */
export type MarketSortField = SortField | 'price' | 'name';

/** Direction for market sorting. */
export type SortDirection = 'asc' | 'desc';

export type GetMarketsParams = {
  symbols?: string[]; // Optional symbol filter (e.g., ['BTC', 'xyz:XYZ100'])
  dex?: string; // HyperLiquid HIP-3: DEX name (empty string '' or undefined for main DEX). Other protocols: ignored.
  skipFilters?: boolean; // Skip market filtering (both allowlist and blocklist, default: false). When true, returns all markets without filtering.
  standalone?: boolean; // Lightweight mode: skip full initialization, only fetch market metadata (no wallet/WebSocket needed). Only main DEX markets returned. Use for discovery use cases like checking if a perps market exists.
  useTerminalApi?: boolean; // When true, enrich provider data from the legacy Terminal market endpoint.
  requireComplete?: boolean; // Reject when part of the venue's list could not be read, instead of leaving it out. Providers that read the list in one request ignore it.
  skipCache?: boolean; // Read the venue's market metadata afresh and refresh the provider's session cache with it. Providers without a metadata cache ignore it.
};

/**
 * Parameters for {@link PerpsController.getMarketDataWithPrices}.
 * Extends the base market-fetch params with optional category filtering,
 * sorting, and pagination that are applied as post-processing.
 */
export type GetMarketDataWithPricesParams = {
  standalone?: boolean; // Lightweight mode: see GetMarketsParams.standalone
  categories?: MarketTypeFilter[]; // Filter to markets matching any of these categories; omit for all markets
  excludeSymbols?: string[]; // Symbols to exclude from results (e.g. the currently viewed market)
  sortBy?: MarketSortField; // Sort results by this field (see sortMarkets)
  direction?: SortDirection; // Sort direction (default: desc)
  limit?: number; // Maximum number of results to return
  useTerminalApi?: boolean; // When true, enrich provider data from the legacy Terminal market endpoint.
};

export type SubscribePricesParams = {
  symbols: string[];
  callback: (prices: PriceUpdate[]) => void;
  /**
   * Receives a failure to open the stream or to read its first value. The
   * stream retries by itself; a later delivery means that it recovered.
   */
  onError?: (error: Error) => void;
  /** Minimum time between deliveries to this subscriber; other subscribers of the same channel are unaffected. */
  throttleMs?: number;
  /** Called when the stream moves to another provider or account; the next delivery is the new context's data. */
  onReset?: () => void;
  includeOrderBook?: boolean; // Optional: include bid/ask data from L2 book
  includeMarketData?: boolean; // Optional: include funding, open interest, volume data
};

export type SubscribePositionsParams = {
  /** The completeness flag is true for deliveries from the opt-in Hyperliquid stream. */
  callback: (positions: Position[], completeSnapshot?: boolean) => void;
  /**
   * Receives a failure to open the stream or to read its first value. The
   * stream retries by itself; a later delivery means that it recovered.
   */
  onError?: (error: Error) => void;
  /** Direct Hyperliquid only. Wait for all configured DEXs to publish positions for this wallet and connection. */
  includeSnapshotStatus?: boolean;
  accountId?: CaipAccountId; // Optional: defaults to selected account
  includeHistory?: boolean; // Future: include historical data
  /** Minimum time between deliveries to this subscriber; other subscribers of the same channel are unaffected. */
  throttleMs?: number;
  /** Called when the stream moves to another provider or account; the next delivery is the new context's data. */
  onReset?: () => void;
};

export type SubscribeOrderFillsParams = {
  /**
   * Reports detectable setup failures without asserting an empty account. The
   * stream retries by itself; a later delivery means that it recovered.
   */
  onError?: (error: Error, sourceProviderId?: PerpsProviderType) => void;
  callback: (
    fills: OrderFill[],
    isSnapshot?: boolean,
    sourceProviderId?: PerpsProviderType,
  ) => void;
  accountId?: CaipAccountId; // Optional: defaults to selected account
  since?: number; // Future: only fills after timestamp
  /** Minimum time between deliveries to this subscriber; other subscribers of the same channel are unaffected. */
  throttleMs?: number;
  /** Called when the stream moves to another provider or account; the next delivery is the new context's data. */
  onReset?: () => void;
};

export type SubscribeOrdersParams = {
  /**
   * Reports an unavailable orders stream without asserting an empty account.
   * Lighter reports setup failures and loss of signer authentication. Keep the
   * subscription for the next authenticated snapshot.
   */
  onError?: (error: Error, sourceProviderId?: PerpsProviderType) => void;
  /** The completeness flag is true for deliveries from the opt-in Hyperliquid stream. */
  callback: (
    orders: Order[],
    sourceProviderId?: PerpsProviderType,
    completeSnapshot?: boolean,
  ) => void;
  /** Direct Hyperliquid only. Wait for all configured DEXs to publish orders for this wallet and connection. */
  includeSnapshotStatus?: boolean;
  accountId?: CaipAccountId; // Optional: defaults to selected account
  includeHistory?: boolean; // Optional: include filled/canceled orders
  /** Minimum time between deliveries to this subscriber; other subscribers of the same channel are unaffected. */
  throttleMs?: number;
  /** Called when the stream moves to another provider or account; the next delivery is the new context's data. */
  onReset?: () => void;
};

export type SubscribeTwapOrdersParams = {
  /**
   * Receives current and terminal TWAP schedules, newest first — the same
   * shape `getTwapOrders()` returns, so a client can swap a poll for this
   * subscription without reshaping its state.
   *
   * Retention differs from the REST read on purpose: every active schedule is
   * always delivered, while terminal ones are bounded to the most recent 100
   * so a long-lived stream cannot accumulate an account's entire history.
   * Callers needing older terminal schedules should still read
   * `getTwapOrders()`.
   *
   * `isSnapshot` marks the venue's initial full set; later invocations carry
   * the merged result of a delta.
   */
  callback: (twapOrders: TwapOrder[], isSnapshot?: boolean) => void;
  /**
   * Receives a failure to open the stream or to read its first value. The
   * stream retries by itself; a later delivery means that it recovered.
   */
  onError?: (error: Error) => void;
  accountId?: CaipAccountId; // Optional: defaults to selected account
  /** Minimum time between deliveries to this subscriber; other subscribers of the same channel are unaffected. */
  throttleMs?: number;
  /** Called when the stream moves to another provider or account; the next delivery is the new context's data. */
  onReset?: () => void;
};

/** Subscription to the merged live TWAP list. */
export type SubscribeLiveTwapOrdersParams = {
  /**
   * Receives every known schedule, newest first, whenever the list changes.
   * One read and the venue's pushes are merged here, with execution totals
   * raised from pushed slice fills; split the list with `partitionTwapOrders`.
   */
  callback: (twapOrders: TwapOrder[]) => void;
  /** Called when a read fails; the list keeps its last state. */
  onError?: (error: Error) => void;
  /** Minimum time between deliveries to this subscriber; other subscribers of the same channel are unaffected. */
  throttleMs?: number;
  /** Called when the stream moves to another provider or account; the next delivery is the new context's data. */
  onReset?: () => void;
};

/** Subscription to the live chase lists. */
export type SubscribeChaseOrderListsParams = {
  /** Receives running and history chase lists whenever they change. */
  callback: (lists: ChaseOrderLists) => void;
  /** Called when a read fails; the lists keep their last state. */
  onError?: (error: Error) => void;
  /** Minimum time between deliveries to this subscriber; other subscribers of the same channel are unaffected. */
  throttleMs?: number;
  /** Called when the stream moves to another provider or account; the next delivery is the new context's data. */
  onReset?: () => void;
};

/**
 * USD amount the venue lets the account commit to a new order on one market,
 * per side. It is the venue's own figure. Hyperliquid reports it per market
 * (`activeAssetData` `availableToTrade`), so it reflects the market's open
 * position, its unrealized PnL, resting orders and leverage, and differs from
 * the account-wide `AccountState.spendableBalance` whenever those apply.
 * Lighter has no per-market figure: both sides carry the account's cross
 * collateral (`available_balance`, its `spendableBalance`).
 */
export type PerpsAvailableToTrade = Readonly<{
  /** Provider that reported the value. */
  providerId: PerpsProviderType;
  /** Market the value applies to, as subscribed. */
  symbol: string;
  /** Available to open or increase a long (buy), as a decimal USD string. */
  long: string;
  /** Available to open or increase a short (sell), as a decimal USD string. */
  short: string;
}>;

/**
 * Subscription to one market's available to trade.
 *
 * The callback receives venue values only. Until the first one arrives the
 * value is unknown and clients should render a placeholder. When the provider
 * cannot read the value from its venue, `onError` is called and the callback
 * never is: clients fall back to the order venue's own `spendableBalance`
 * (never an aggregate across venues), and no provider computes an estimate.
 */
export type SubscribeAvailableToTradeParams = {
  /** Provider-specific market identifier, including any routing prefix. */
  symbol: string;
  /** Explicit provider route; defaults to the active/default provider. */
  providerId?: PerpsProviderType;
  /** Optional: defaults to the selected account. */
  accountId?: CaipAccountId;
  /** Receives each venue update for the market. */
  callback: (availableToTrade: PerpsAvailableToTrade) => void;
  /**
   * Receives a failure to open the stream, or one that stops it after it
   * opened (for example a rejected resubscription). Also invalidates the old
   * venue's value when a default-routed subscription changes providers.
   * The value is unknown again.
   * Not terminal: keep the subscription, since the stream reopens by itself.
   */
  onError?: (error: Error) => void;
  /** Minimum time between deliveries to this subscriber; other subscribers of the same channel are unaffected. */
  throttleMs?: number;
  /** Called when the stream moves to another provider or account; the next delivery is the new context's data. */
  onReset?: () => void;
};

export type SubscribeAccountParams = {
  /** Aggregated streams include completeness metadata even when account is null,
   * so consumers can distinguish pending venues from unavailable ones. */
  callback: (
    account: AccountState | null,
    aggregate?: AccountAggregateMetadata,
  ) => void;
  /**
   * Receives a failure to open the stream or to read its first value. The
   * stream retries by itself; a later delivery means that it recovered.
   */
  onError?: (error: Error) => void;
  accountId?: CaipAccountId; // Optional: defaults to selected account
  /**
   * Optional: emit `null` instead of a snapshot that is missing part of the
   * venue's account, such as a HyperLiquid DEX or the spot balance that has
   * not loaded. Aggregated account streams set it so an incomplete venue is
   * pending or unavailable rather than a complete balance. Callers that omit
   * it keep each venue's lenient default.
   */
  requireCompleteAccount?: boolean;
  /** Minimum time between deliveries to this subscriber; other subscribers of the same channel are unaffected. */
  throttleMs?: number;
  /** Called when the stream moves to another provider or account; the next delivery is the new context's data. */
  onReset?: () => void;
};

export type SubscribeOICapsParams = {
  callback: (caps: string[]) => void;
  /**
   * Receives a failure to open the stream or to read its first value. The
   * stream retries by itself; a later delivery means that it recovered.
   */
  onError?: (error: Error) => void;
  accountId?: CaipAccountId; // Optional: defaults to selected account
  /**
   * Optional explicit venue route. Omit for the default-routed behavior
   * (subscribes on the current default venue and rebinds when it changes);
   * supply one to pin the stream to that venue.
   */
  providerId?: PerpsProviderType;
  /** Minimum time between deliveries to this subscriber; other subscribers of the same channel are unaffected. */
  throttleMs?: number;
  /** Called when the stream moves to another provider or account; the next delivery is the new context's data. */
  onReset?: () => void;
};

export type SubscribeCandlesParams = {
  symbol: string;
  interval: CandlePeriod;
  duration?: TimeDuration;
  callback: (data: CandleData) => void;
  onError?: (error: Error) => void;
  /**
   * Optional explicit venue route. Omit for the default-routed behavior
   * (subscribes on the current default venue and rebinds when it changes);
   * supply one to pin the stream to that venue — required when two venues
   * list the same symbol and the data must come from a specific one.
   */
  providerId?: PerpsProviderType;
  /** Minimum time between deliveries to this subscriber; other subscribers of the same channel are unaffected. */
  throttleMs?: number;
  /** Called when the stream moves to another provider or account; the next delivery is the new context's data. */
  onReset?: () => void;
};

/**
 * One public trade on a market (any user's), the same shape for every
 * provider. Prices and sizes are decimal strings, as in `OrderFill`.
 */
export type PublicTrade = {
  /**
   * Venue trade id, compared for equality only. Unique within a provider and
   * market, not across providers, so dedupe on `(providerId, symbol, id)`
   * when trades from several providers share a list.
   * Sources: Hyperliquid `coin:time:tid`, its documented trade identity
   * (`tid` alone can repeat across block times), Lighter `trade_id`.
   */
  id: string;
  /** Market symbol the trade belongs to, as the caller requested it. */
  symbol: string;
  /** Execution price. */
  price: string;
  /** Size in the base asset. */
  size: string;
  /** Side of the aggressor (taker): `buy` lifted an ask, `sell` hit a bid. */
  side: 'buy' | 'sell';
  /** Execution time, Unix milliseconds. */
  timestamp: number;
  /** Transaction hash, when the venue reports one. */
  txHash?: string;
  /** Provider whose venue reported the trade. */
  providerId: PerpsProviderType;
};

export type GetPublicTradesParams = {
  /** Market symbol (e.g. 'BTC'), as for the other market-data reads. */
  symbol: string;
  /**
   * Maximum number of trades, newest first (default 50). Must be a positive
   * integer. Venues cap the count: Hyperliquid returns its last 10 trades
   * and Lighter at most 100.
   */
  limit?: number;
  /** Explicit provider route; defaults to the active/default provider. */
  providerId?: PerpsProviderType;
};

export type SubscribePublicTradesParams = {
  /** Market symbol (e.g. 'BTC'), as for the other market-data streams. */
  symbol: string;
  /** Explicit provider route; defaults to the active/default provider. */
  providerId?: PerpsProviderType;
  /**
   * Receives each batch of new trades the venue pushes, newest first. Only a
   * subscription that opens the venue channel may first receive the venue's
   * recent trades; one that joins a market another subscription already
   * streams receives only new trades. Seed the list with `getPublicTrades` and
   * dedupe batches on `id`.
   */
  callback: (trades: PublicTrade[]) => void;
  /** Receives a failure to open the stream. */
  onError?: (error: Error) => void;
  /** Minimum time between deliveries to this subscriber; other subscribers of the same channel are unaffected. */
  throttleMs?: number;
  /** Called when the stream moves to another provider or account; the next delivery is the new context's data. */
  onReset?: () => void;
};

/**
 * Single price level in the order book
 */
export type OrderBookLevel = {
  /** Price at this level */
  price: string;
  /** Size at this level (in base asset) */
  size: string;
  /** Cumulative size up to and including this level */
  total: string;
  /** Notional value in USD */
  notional: string;
  /** Cumulative notional up to and including this level */
  totalNotional: string;
};

/**
 * Full order book data with multiple price levels
 */
export type OrderBookData = {
  /** Bid levels (buy orders) - highest price first */
  bids: OrderBookLevel[];
  /** Ask levels (sell orders) - lowest price first */
  asks: OrderBookLevel[];
  /** Spread between best bid and best ask */
  spread: string;
  /** Spread as a percentage of mid price */
  spreadPercentage: string;
  /** Mid price (average of best bid and best ask) */
  midPrice: string;
  /** Timestamp of last update */
  lastUpdated: number;
  /** Maximum total size across all levels (for scaling depth bars) */
  maxTotal: string;
};

export type SubscribeOrderBookParams = {
  /** Symbol to subscribe to (e.g., 'BTC', 'ETH') */
  symbol: string;
  /**
   * Optional explicit venue route. Omit for the default-routed behavior
   * (subscribes on the current default venue and rebinds when it changes);
   * supply one to pin the stream to that venue.
   */
  providerId?: PerpsProviderType;
  /** Number of levels to return per side (default: 10) */
  levels?: number;
  /** Price aggregation significant figures (2-5, default: 5). Higher = finer granularity */
  nSigFigs?: 2 | 3 | 4 | 5;
  /** Mantissa for aggregation when nSigFigs is 5 (2 or 5). Controls finest price increments */
  mantissa?: 2 | 5;
  /**
   * Enable fast order book updates (5 levels @ ~0.5 s cadence).
   * When omitted, Hyperliquid uses the default cadence (20 levels @ ~2 s).
   * Note: with `fast: true` the widget receives at most 5 levels per side
   * regardless of the `levels` setting.
   */
  fast?: boolean;
  /** Callback function receiving order book updates */
  callback: (orderBook: OrderBookData) => void;
  /** Callback for errors */
  onError?: (error: Error) => void;
  /** Minimum time between deliveries to this subscriber; other subscribers of the same channel are unaffected. */
  throttleMs?: number;
  /** Called when the stream moves to another provider or account; the next delivery is the new context's data. */
  onReset?: () => void;
};

/** A Cross order to estimate with `estimateCrossLiquidation`. */
export type EstimateCrossLiquidationParams = {
  /** Venue market symbol. */
  symbol: string;
  /** Order direction. */
  direction: 'long' | 'short';
  /** Order size in base units, positive. */
  size: string;
  /** Expected fill or limit price, positive. */
  entryPrice: string;
  /** Cross leverage the order sets on the market. */
  leverage: number;
  /**
   * Fee the order pays in USD, taken from the Cross collateral at the fill.
   * Omit for an estimate without the fee. A negative or non-finite fee makes
   * the estimate `unavailable` (`missing_inputs`).
   */
  feeAmountUsd?: number;
  /** Provider that would place the order when calculations are aggregated. */
  providerId?: PerpsProviderType;
};

/**
 * Liquidation price of the Cross position an order would leave. Never a
 * rejection: `none` means no price liquidates it at the account's collateral;
 * `unavailable` says why there is no estimate (`missing_inputs`: an order or
 * market input is invalid or unknown, or the order closes the position;
 * `account_unknown`: the account could not be read or changed during the
 * read; `provider`: the provider or account mode has no Cross estimate).
 */
export type CrossLiquidationEstimate =
  | { status: 'price'; price: string }
  | { status: 'none'; reason: 'covered_by_account' }
  | {
      status: 'unavailable';
      reason: 'missing_inputs' | 'account_unknown' | 'provider';
    };

export type LiquidationPriceParams = {
  entryPrice: number;
  leverage: number;
  direction: 'long' | 'short';
  positionSize?: number; // Optional: for more accurate calculations
  marginType?: 'isolated' | 'cross'; // Optional: defaults to isolated
  asset?: string; // Optional: for asset-specific maintenance margins
  /** Provider that owns the position when calculations are aggregated. */
  providerId?: PerpsProviderType;
};

/**
 * Live position fields required to project a modify. Clients may pass a full
 * {@link Position}; extra fields are ignored.
 */
export type PositionModifyPreviewSource = Pick<
  Position,
  | 'symbol'
  | 'size'
  | 'marginUsed'
  | 'liquidationPrice'
  | 'entryPrice'
  | 'leverage'
  | 'positionValue'
  | 'maxLeverage'
  | 'providerId'
>;

/**
 * Proposed order plus the live position it would modify.
 *
 * Isolated-margin previews model `updateLeverage` before placement: the venue
 * keeps the existing margin and the order margins its own size at
 * `leverage`. Hyperliquid Cross previews margin the whole resulting position
 * at `leverage` and price liquidation against the account's Cross collateral
 * and the maintenance of every Cross position, starting from the position the
 * account holds when it can be read.
 */
export type PositionModifyPreviewParams = {
  position: PositionModifyPreviewSource;
  /** Proposed order direction. */
  direction: 'long' | 'short';
  /** Proposed order size in token units. */
  size: string;
  /**
   * Expected fill price for a marketable order, or the resting limit price.
   * Increases and flips require a positive price; a reduce does not.
   * Scale, TWAP, and chase orders should pass the expected fill size and price;
   * this preview models a single fill.
   */
  price: string;
  /**
   * Leverage the provider will set on the asset before placing. Isolated:
   * the order is margined at this leverage and the existing margin is kept.
   * Below the leverage the existing margin can cover, the venue rejects the
   * change and the resulting margin and liquidation price are unavailable.
   * Cross: the whole resulting position is margined at this leverage.
   */
  leverage: number;
  reduceOnly?: boolean;
  /**
   * Estimated trading fees in USD. Deducted from isolated margin, or from
   * Cross collateral, on increases and flips. Omit when unknown: the resulting margin and
   * liquidation price of an increase or flip are then unavailable. Pass 0
   * only for a known zero fee.
   */
  feeAmountUsd?: number;
  /**
   * Explicit venue route. Aggregated providers use this, then
   * `position.providerId`, then the default provider.
   */
  providerId?: PerpsProviderType;
};

/**
 * Why a projected value is unavailable. `covered_by_account`: no price
 * liquidates the position at the account's collateral. `missing_inputs`: an
 * input the estimate needs is unknown.
 */
export type PositionPreviewUnavailableReason =
  | 'covered_by_account'
  | 'missing_inputs';

/**
 * Independently available numeric projection. Margin can be known when
 * liquidation cannot (missing maintenance-tier data, or no liquidation risk).
 * Hyperliquid Cross liquidation previews set `reason`; other previews omit it.
 */
export type PositionPreviewValue =
  | { available: true; value: number }
  | { available: false; reason?: PositionPreviewUnavailableReason };

export type PositionModifyPreviewKind = 'increase' | 'decrease' | 'flip';

export type PositionModifyPreviewCurrent = {
  margin: PositionPreviewValue;
  liquidationPrice: PositionPreviewValue;
};

export type PositionModifyPreviewOpen = {
  status: 'open';
  kind: PositionModifyPreviewKind;
  current: PositionModifyPreviewCurrent;
  resulting: {
    direction: 'long' | 'short';
    /** Resulting token size; always > 0 for `open`. */
    size: number;
    entryPrice: number;
    /**
     * Effective isolated leverage, mark notional / resulting margin. Below the
     * selected leverage when margin kept from before a leverage rise exceeds
     * the new initial margin; the selected leverage when margin is
     * unavailable, and always for a Cross position.
     */
    leverage: number;
    margin: PositionPreviewValue;
    liquidationPrice: PositionPreviewValue;
  };
};

export type PositionModifyPreviewFullClose = {
  status: 'full_close';
  current: PositionModifyPreviewCurrent;
  /** Direction of the position being closed. */
  resultingDirection: 'long' | 'short';
};

export type PositionModifyPreviewUnsupported = {
  status: 'unsupported';
  /**
   * `cross_margin` comes only from `previewHyperLiquidIsolatedPositionModify`
   * given a Cross position; `previewPositionModify` projects Cross on
   * Hyperliquid.
   */
  reason: 'cross_margin' | 'provider';
};

export type PositionModifyPreviewNone = {
  status: 'none';
};

/**
 * Read-only post-trade position projection.
 *
 * Discriminated on `status` so a non-modifying result cannot carry a
 * flip/full-close kind, and a full close cannot report a remaining size.
 */
export type PositionModifyPreviewResult =
  | PositionModifyPreviewNone
  | PositionModifyPreviewUnsupported
  | PositionModifyPreviewFullClose
  | PositionModifyPreviewOpen;

export type MaintenanceMarginParams = {
  asset: string;
  positionSize?: number; // Optional: for tiered margin systems
  /** Provider that owns the position when calculations are aggregated. */
  providerId?: PerpsProviderType;
};

/**
 * Context used to resolve the provider that owns order capabilities.
 * `symbol` allows providers to narrow capabilities per market, while
 * `providerId` follows the same explicit-over-default routing as placement.
 */
export type GetOrderCapabilitiesParams = {
  /** Provider-specific market identifier, including any routing prefix. */
  symbol: string;
  providerId?: PerpsProviderType;
};

/** Market and optional route whose current margin-mode lock is requested. */
export type GetMarginModeLockParams = {
  /** Provider-specific market identifier, including any routing prefix. */
  symbol: string;
  providerId?: PerpsProviderType;
};

/** What fixes the asset's margin mode on the venue. */
export type MarginModeLockReason = 'position' | 'open_order';

/** Reasons the current margin-mode lock cannot be reported. */
export type MarginModeLockUnavailableReason =
  | 'provider_unavailable'
  | 'provider_not_found'
  | 'provider_not_routable'
  | 'not_implemented';

/**
 * Margin mode an asset is bound to on the venue. `locked` means an open
 * position or resting order/TWAP fixes the mode, so orders in the other mode
 * are rejected; `unlocked` means nothing currently fixes the mode. It does not
 * mean the market supports Cross: use `supportedMarginModes` from
 * `getOrderCapabilities` for that.
 */
export type PerpsMarginModeLock =
  | Readonly<{
      status: 'locked';
      providerId: PerpsProviderType;
      marginMode: MarginMode;
      reason: MarginModeLockReason;
    }>
  | Readonly<{ status: 'unlocked'; providerId: PerpsProviderType }>
  | Readonly<{
      status: 'unavailable';
      providerId?: PerpsProviderType;
      reason: MarginModeLockUnavailableReason;
    }>;

/** Isolated position whose margin adjustment limits are requested. */
export type GetMarginAdjustmentLimitsParams = {
  /** Provider-specific market identifier, including any routing prefix. */
  symbol: string;
  providerId?: PerpsProviderType;
};

/**
 * Why margin adjustment limits cannot be reported: no isolated position on
 * the market, an account that changed or could not be read consistently, or
 * a provider (or account mode) that cannot answer.
 */
export type MarginAdjustmentLimitsUnavailableReason =
  | 'no_isolated_position'
  | 'account_unknown'
  | 'provider';

/**
 * Margin the venue lets an isolated position take in (`maxAdd`) and release
 * (`maxRemove`), in USD as decimal strings.
 */
export type MarginAdjustmentLimits =
  | { status: 'available'; maxAdd: string; maxRemove: string }
  | { status: 'unavailable'; reason: MarginAdjustmentLimitsUnavailableReason };

/**
 * Stream an isolated position's margin adjustment limits. The callback
 * receives the current limits at once, then each change.
 */
export type SubscribeMarginAdjustmentLimitsParams =
  GetMarginAdjustmentLimitsParams & {
    /** Receives the limits, or why they are unavailable. */
    callback: (limits: MarginAdjustmentLimits) => void;
    /** Receives a failure to open the stream. */
    onError?: (error: Error) => void;
    /** Minimum time between deliveries to this subscriber; other subscribers of the same channel are unaffected. */
    throttleMs?: number;
    /** Called when the stream moves to another provider or account; the next delivery is the new context's data. */
    onReset?: () => void;
  };

/** Market (or every market, when `symbol` is omitted) whose metadata is requested. */
export type GetMarketMetaParams = {
  /** Provider-specific market identifier, including any routing prefix. */
  symbol?: string;
  providerId?: PerpsProviderType;
};

/** Venue metadata for one market, from the provider's session cache. */
export type PerpsMarketMeta = {
  /** Market identifier, including any routing prefix. */
  symbol: string;
  /** Hyperliquid margin tiers, ascending; null when the venue has none. */
  marginTiers: HyperLiquidMarginTier[] | null;
  isDelisted: boolean;
  maxLeverage: number;
  /** Whether the market rejects Cross margin. */
  onlyIsolated: boolean;
};

/**
 * Stream every market's metadata (margin tiers, delisting, max leverage,
 * Cross support). The callback receives the provider's current list at once,
 * then a new list when the venue's own stream shows a listing or a delisting,
 * and after a reconnect.
 */
export type SubscribeMarketMetaParams = {
  /** Provider whose markets are streamed; defaults to the active route. */
  providerId?: PerpsProviderType;
  /** Receives the full market list; never an empty list for a failed read. */
  callback: (markets: PerpsMarketMeta[]) => void;
  /** Receives a failed read; the last list stays current. */
  onError?: (error: Error) => void;
  /** Minimum time between deliveries to this subscriber; other subscribers of the same channel are unaffected. */
  throttleMs?: number;
  /** Called when the stream moves to another provider or account; the next delivery is the new context's data. */
  onReset?: () => void;
};

/**
 * Stream the round trip of the provider's WebSocket keepalive. The callback
 * receives the last measured value at once when there is one, then each new
 * measurement.
 */
export type SubscribeConnectionLatencyParams = {
  /** Provider whose connection is measured; defaults to the active route. */
  providerId?: PerpsProviderType;
  /** Receives each round trip in whole milliseconds. */
  callback: (latencyMs: number) => void;
  /** Receives a failure to open the stream. */
  onError?: (error: Error) => void;
  /** Minimum time between deliveries to this subscriber; other subscribers of the same channel are unaffected. */
  throttleMs?: number;
  /** Called when the stream moves to another provider or account; the next delivery is the new context's data. */
  onReset?: () => void;
};

/**
 * A market's post-discount fee rates: what `calculateFees` returns for a
 * taker fill (`isMaker: false`) and a maker fill (`isMaker: true`).
 */
export type PerpsFeeRates = {
  /** Market the rates apply to. */
  symbol: string;
  /** The `calculateFees` result for a taker fill. */
  taker: FeeCalculationResult;
  /** The `calculateFees` result for a maker fill. */
  maker: FeeCalculationResult;
};

/**
 * Stream a market's fee rates for the selected account. The callback receives
 * one read at once, then a new read after one of the account's own fills (its
 * volume tier can change), an account switch, a Rewards change, the expiry of
 * a trading fee grant or `invalidateSubscriptionBenefits`. There is no
 * repeating timer.
 */
export type SubscribeFeeRatesParams = {
  /** Market, including any routing prefix. */
  symbol: string;
  /**
   * Order type both rates are priced for. Omitted, the taker rate is priced
   * as `market` and the maker rate as `limit`.
   */
  orderType?: OrderType;
  /** Provider whose fees are read; defaults to the active route. */
  providerId?: PerpsProviderType;
  /** Order amount in USD to price, as in `calculateFees`. */
  amount?: string;
  /** Receives the rates; unchanged reads are not delivered again. */
  callback: (rates: PerpsFeeRates) => void;
  /** Receives a failed read; the last rates stay current. */
  onError?: (error: Error) => void;
  /** Minimum time between deliveries to this subscriber; other subscribers of the same channel are unaffected. */
  throttleMs?: number;
  /** Called when the stream moves to another provider or account; the next delivery is the new context's data. */
  onReset?: () => void;
};

/** Told when a venue's markets may have changed; see `PerpsProvider`. */
export type SubscribeMarketChangesParams = {
  /** Provider whose markets are watched; defaults to the active route. */
  providerId?: PerpsProviderType;
  /** Called on each change; read the markets again. */
  callback: () => void;
  /** Receives a failure to open the venue's feed. */
  onError?: (error: Error) => void;
};

/** Told when the account's chases may have changed; see `PerpsProvider`. */
export type SubscribeChaseOrderChangesParams = {
  /** Called on each change; read the chases again. */
  callback: () => void;
};

/**
 * Whether an account's trading agent is valid for the venue:
 * - `not_required`: the venue, or this host, signs trades without an agent.
 * - `valid`: the venue lists the agent; `validUntil` is its expiry in epoch
 *   milliseconds, or null when it does not expire.
 * - `invalid`: `no_agent` (none is set or resolved for the account),
 *   `not_approved` (the venue does not list it), `expired` (listed past its
 *   `validUntil` by this device's clock) or `rejected` (the venue refused a
 *   request it signed).
 * - `unknown`: the account or the venue's agent list could not be read.
 */
export type PerpsTradingAgentValidity =
  | { status: 'not_required' }
  | { status: 'valid'; agentAddress: Hex; validUntil: number | null }
  | {
      status: 'invalid';
      reason: 'no_agent' | 'not_approved' | 'expired' | 'rejected';
      agentAddress?: Hex;
    }
  | { status: 'unknown'; reason: 'account_unknown' | 'read_failed' };

/** Stream whether an account's trading agent is valid for the venue. */
export type SubscribeTradingAgentValidityParams = {
  /** Account to check; defaults to the selected account, following switches. */
  accountId?: CaipAccountId;
  /** Provider whose agent is checked; defaults to the active route. */
  providerId?: PerpsProviderType;
  /** Receives the validity; unchanged values are not delivered again. */
  callback: (validity: PerpsTradingAgentValidity) => void;
  /** Receives a failure to open the stream. */
  onError?: (error: Error) => void;
  /** Minimum time between deliveries to this subscriber; other subscribers of the same channel are unaffected. */
  throttleMs?: number;
  /** Called when the stream moves to another provider or account; the next delivery is the new context's data. */
  onReset?: () => void;
};

/** Parameters of each `PerpsController.subscribeTo*` stream, by stream name. */
export type PerpsStreamParams = {
  account: SubscribeAccountParams;
  availableToTrade: SubscribeAvailableToTradeParams;
  candles: SubscribeCandlesParams;
  chaseOrderLists: SubscribeChaseOrderListsParams;
  connectionLatency: SubscribeConnectionLatencyParams;
  feeRates: SubscribeFeeRatesParams;
  liveTwapOrders: SubscribeLiveTwapOrdersParams;
  marginAdjustmentLimits: SubscribeMarginAdjustmentLimitsParams;
  marketMeta: SubscribeMarketMetaParams;
  oiCaps: SubscribeOICapsParams;
  orderBook: SubscribeOrderBookParams;
  orderFills: SubscribeOrderFillsParams;
  orders: SubscribeOrdersParams;
  positions: SubscribePositionsParams;
  prices: SubscribePricesParams;
  publicTrades: SubscribePublicTradesParams;
  tradingAgentValidity: SubscribeTradingAgentValidityParams;
  twapOrders: SubscribeTwapOrdersParams;
};

/** Name of a `PerpsController.subscribeTo*` stream. */
export type PerpsStreamName = keyof PerpsStreamParams;

/**
 * The parameters that pick a stream's channel: the `subscribeTo*` parameters
 * without callbacks and throttle.
 */
export type PerpsStreamSnapshotParams<Stream extends PerpsStreamName> = Omit<
  PerpsStreamParams[Stream],
  'callback' | 'onError' | 'onReset' | 'throttleMs'
>;

/** The arguments a stream's callback last received. */
export type PerpsStreamSnapshot<Stream extends PerpsStreamName> = Parameters<
  PerpsStreamParams[Stream]['callback']
>;

/** Inputs for a provider-normalized Scale price ladder preview. */
export type GetScalePriceLadderParams = {
  /** Market symbol, including its provider route when applicable. */
  symbol: string;
  /** Lowest raw price in the ladder. */
  minPrice: number;
  /** Highest raw price in the ladder. */
  maxPrice: number;
  /** Number of ladder rungs. */
  count: number;
  /** Optional explicit route; omitted uses the active/default provider. */
  providerId?: PerpsProviderType;
  /**
   * Optional exact base size or maximum quote budget, with a rung-size skew.
   * Providers without sizing support leave `sizingPreview` absent.
   */
  sizing?: Readonly<
    (
      | { size: string; usdAmount?: never }
      | { usdAmount: string; size?: never }
    ) & {
      skew?: number;
    }
  >;
};

/** Reasons provider-owned order capabilities are unavailable for a market. */
export type DirectProviderOrderCapabilitiesUnavailableReason =
  | 'provider_unavailable'
  | 'invalid_symbol'
  | 'market_not_found'
  | 'order_market_unsupported'
  | 'strategy_market_unsupported';

export type RoutedOrderCapabilitiesUnavailableReason =
  | 'provider_not_found'
  | 'provider_not_routable'
  | 'not_implemented';

export type OrderCapabilitiesUnavailableReason =
  | DirectProviderOrderCapabilitiesUnavailableReason
  | RoutedOrderCapabilitiesUnavailableReason;

/**
 * Price grid a market accepts. `significant_figures` (HyperLiquid): at most
 * `maxSignificantFigures` significant figures and `maxDecimals` decimals;
 * integer prices are always valid. `fixed_decimals` (Lighter): every price is
 * a multiple of `tickSize`, which is `10^-decimals`.
 */
export type PerpsPricePrecision =
  | Readonly<{
      type: 'significant_figures';
      maxSignificantFigures: number;
      maxDecimals: number;
    }>
  | Readonly<{
      type: 'fixed_decimals';
      decimals: number;
      /** Decimal string, e.g. "0.01". */
      tickSize: string;
    }>;

/**
 * Order limits the provider enforces for a market. Each optional field is
 * omitted when the venue does not report it; clients must not fall back to
 * another venue's value.
 */
export type PerpsOrderLimits = Readonly<{
  /** Decimals a base-asset size may carry. */
  sizeDecimals: number;
  /** Minimum value of one order in USD. */
  minOrderNotionalUsd?: number;
  /** Minimum base-asset size of one order, as a decimal string. */
  minOrderSize?: string;
  /**
   * Orders the reported placement minimums apply to. Lighter reports
   * `resting_limit_orders` even when its maker minimums are unavailable.
   * Market and IOC orders there can go down to one size step.
   * A verified full close can qualify for a minimum-order exception.
   * The venue's size grid still applies.
   */
  minimumAppliesTo?: 'all_orders' | 'resting_limit_orders';
  /** Rung count bounds of a Scale placement; present when Scale is supported. */
  scaleOrderCount?: Readonly<{ min: number; max: number }>;
  /** TWAP bounds; present when TWAP is supported. */
  twap?: Readonly<{
    minDurationMinutes: number;
    maxDurationMinutes: number;
    /** Minimum total TWAP value in USD. */
    minNotionalUsd: number;
  }>;
  /**
   * Furthest a limit price may sit from the oracle price, as a fraction
   * (0.95 = 95%): a price `p` is rejected when
   * `|p - oracle| / oracle > maxOraclePriceDeviation`, the rule
   * `isMarketTradable` also applies. Check it with
   * `isPriceOutsideDeviationBand`.
   */
  maxOraclePriceDeviation?: number;
}>;

/**
 * Venue rules for the strategies a market supports, in venue-neutral units.
 * Read them with `getStrategyRules`; a strategy absent from
 * `supportedStrategies` has no rules and is unsupported on that market.
 */
export type PerpsStrategyRules = Readonly<{
  twap?: Readonly<{
    /** Shortest running time the venue accepts, in whole minutes. */
    minDurationMinutes: number;
    /** Longest running time the venue accepts, in whole minutes. */
    maxDurationMinutes: number;
    /** Smallest total TWAP value the venue accepts, in USD. */
    minNotionalUsd: number;
    /** Seconds between two suborders. */
    sliceIntervalSeconds: number;
  }>;
  chase?: Readonly<{
    /** Most chases that may run at once; omitted means no venue cap. */
    maxActiveSessions?: number;
    /** Poll interval used when the caller sets none, in milliseconds. */
    defaultIntervalMs: number;
    /** Shortest poll interval accepted, in milliseconds. */
    minIntervalMs: number;
  }>;
  scale?: Readonly<{
    /** Fewest rungs a ladder may have. */
    minOrders: number;
    /** Most rungs a ladder may have. */
    maxOrders: number;
  }>;
}>;

type ReadyPerpsOrderCapabilities = Readonly<{
  status: 'ready';
  providerId: PerpsProviderType;
  supportedStrategies: readonly StrategyOrderType[];
  /** Price grid for this market. Omitted means not reported. */
  pricePrecision?: PerpsPricePrecision;
  /** Size, value, Scale and TWAP limits. Omitted means not reported. */
  orderLimits?: PerpsOrderLimits;
  /**
   * Account tier the venue reports for the selected account, when this
   * client has read and classified it (Lighter: the authenticated
   * `accountLimits` read, served from the session's tier cache). Omitted
   * when the provider has no tier concept or the tier is still undetermined;
   * `'unknown'` is a determined answer — the venue reported a tier this
   * client does not map.
   */
  accountTier?: PerpsAccountTier;
  /** Venue rules for the supported strategies; omitted means unreported. */
  strategyRules?: PerpsStrategyRules;
  /**
   * Standalone stop/take-profit placements this market's provider executes.
   * Omitted means support is not reported; clients must not infer support
   * from the provider name. Attached or position TP/SL is a separate contract.
   */
  supportedTriggerOrderTypes?: readonly TriggerOrderType[];
  /**
   * Position protection mutation guarantees. Omitted means unsupported or
   * unreported. Accepted updates can still omit IDs when exact correlation
   * remains unresolved; clients must not infer identities from book changes.
   */
  positionTpsl?: Readonly<{
    supportsExpectedPosition: true;
    childOrderIds: 'request-correlated';
    takeProfitOrderType: 'take_profit_market' | 'take_profit_limit';
    stopLossOrderType: 'stop_market' | 'stop_limit';
    /** Coverage when the caller omits explicit TP/SL sizes. */
    defaultCoverage?: 'position-snapshot' | 'dynamic-position';
    /** Fixed positive quantities; omitted means support is unreported. */
    partialCoverage?: Readonly<{
      /** When reported, a single explicitly sized leg is supported. */
      single: true;
      /** Equal native OCO quantities, or independently sized sibling triggers. */
      pair: 'equal-quantity-oco' | 'independent';
      /** Explicit alternatives; absent permits only the declared default pair. */
      supportedPairs?: readonly ('equal-quantity-oco' | 'independent')[];
      /** Prior selected protection is canceled before replacement creation. */
      replacement: 'cancel-before-create';
      /** Explicit recovery ID/current intent, or the provider's existing recovery policy. */
      recovery: 'explicit-current-position-intent' | 'provider-default';
    }>;
  }>;

  /**
   * Margin modes the market accepts for `OrderParams.marginMode`. Omitted
   * means the provider does not report it, and clients should not offer an
   * explicit margin mode.
   */
  supportedMarginModes?: readonly MarginMode[];
  /** Why a market that reports margin modes prohibits Cross. */
  crossMarginUnavailableReason?: 'noCross' | 'strictIsolated' | 'isolatedOnly';
  /**
   * HyperLiquid margin tiers for the market, lowest notional first, read from
   * the venue's `meta` (`marginTableId` resolved against `marginTables`). Pass
   * them to the liquidation and margin estimates. Omitted when the venue does
   * not use tiers (Lighter) or the table cannot be resolved.
   */
  marginTiers?: HyperLiquidMarginTier[];
  /**
   * Most take-profit and most stop-loss legs one order can attach
   * (`OrderParams.takeProfitPrice` / `stopLossPrice`). Omitted means not
   * reported; clients must not assume another venue's limit.
   */
  attachedTpslGroupLimit?: Readonly<{
    takeProfit: number;
    stopLoss: number;
  }>;
  attachedTpsl?: Readonly<{
    submission: 'native-oto-otoco';
    childCoverage: 'venue-native-zero-size';
    partialSizes: false;
    lifecycleVerification: 'pending';
    cancellation: 'explicit-exact-owned-orders';
  }>;
}>;

export type DirectProviderOrderCapabilities =
  | ReadyPerpsOrderCapabilities
  | Readonly<{
      status: 'unavailable';
      providerId?: PerpsProviderType;
      reason: DirectProviderOrderCapabilitiesUnavailableReason;
    }>;

export type PerpsOrderCapabilities =
  | ReadyPerpsOrderCapabilities
  | Readonly<{
      status: 'unavailable';
      providerId?: PerpsProviderType;
      reason: OrderCapabilitiesUnavailableReason;
    }>;

/** Reasons a direct provider cannot produce a Scale price ladder. */
export type DirectProviderScalePriceLadderUnavailableReason = Exclude<
  DirectProviderOrderCapabilitiesUnavailableReason,
  'strategy_market_unsupported' | 'order_market_unsupported'
>;

/** Reasons a provider-routed Scale price ladder cannot be produced. */
export type ScalePriceLadderUnavailableReason =
  | DirectProviderScalePriceLadderUnavailableReason
  | RoutedOrderCapabilitiesUnavailableReason;

/** Result of provider-routed Scale price normalization. */
export type PerpsScalePriceLadder =
  | Readonly<{
      status: 'ready';
      providerId: PerpsProviderType;
      prices: readonly string[];
      /**
       * Exact venue-valid rung quantities when sizing is supported and requested.
       * This previews maker minimums and exposure, not account trading readiness.
       */
      sizingPreview?: Readonly<{
        sizes: readonly string[];
        totalSize: string;
        totalNotional: string;
        minimumBaseSize: string;
        minimumQuoteAmount: string;
        sizeDecimals: number;
      }>;
    }>
  | Readonly<{
      status: 'unavailable';
      providerId?: PerpsProviderType;
      reason: ScalePriceLadderUnavailableReason;
    }>;

export type FeeCalculationParams = {
  // Trigger placements are charged as their execution kind (a stop_limit pays
  // limit-order fees when it fills, a stop_market pays taker fees).
  orderType: OrderType;
  isMaker?: boolean;
  amount?: string;
  symbol: string; // Required: Asset identifier for HIP-3 fee calculation (e.g., 'BTC', 'xyz:TSLA')
  // Optional provider override. Omission uses active/default routing.
  providerId?: PerpsProviderType;
  // Read the account's venue rates again instead of a cached copy.
  skipCache?: boolean;
};

export type FeeCalculationResult = {
  // Total fees (protocol + MetaMask)
  feeRate?: number; // Total fee rate as decimal (e.g., 0.00145 for 0.145%), undefined when unavailable
  feeAmount?: number; // Total fee amount in USD (when amount is provided)
  // Protocol-specific base fees
  protocolFeeRate?: number; // Protocol fee rate (e.g., 0.00045 for HyperLiquid taker), undefined when unavailable
  protocolFeeAmount?: number; // Protocol fee amount in USD

  // MetaMask builder/revenue fee
  metamaskFeeRate?: number; // MetaMask fee rate (e.g., 0.001 for 0.1%), undefined when unavailable. Already discounted: do not apply `metamaskFeeDiscountBips` to it again
  metamaskFeeAmount?: number; // MetaMask fee amount in USD

  /**
   * Whether this placement can carry a MetaMask builder fee at all.
   *
   * A `metamaskFeeRate` of zero is ambiguous on its own: it is what a venue or
   * order type that has no builder field reports (`false` here), and also what
   * a fully waived discount leaves behind (`true` here). Only the provider
   * knows which, so it says so rather than leaving callers to guess from the
   * number. Absent when the provider does not report a policy.
   */
  chargesMetamaskBuilderFee?: boolean;

  /**
   * Fee source whose rate the MetaMask fee above was priced from: the winner
   * of the unified fee resolution this quote was computed with.
   *
   * Absent when the quote was not re-priced from a resolution, e.g. a
   * placement that carries no MetaMask builder fee. `subscription` always
   * implies a reduced fee. `rewards` can win a tie with the default, so it may
   * carry a 0% discount; check `metamaskFeeRate` before presenting it as a
   * reduction.
   *
   * Describes this preview only. The submit path resolves the fee again, so
   * the order is attributed to whichever source wins at submission.
   */
  feeSource?: PerpsFeeSource;

  /**
   * Discount the `feeSource` winner applied, in basis points off the default
   * MetaMask builder fee (e.g. 6500 for 65% off). `0` when no reduction
   * applied: when `default` won, or when `rewards` won with a 0% discount. A
   * `feeSource` other than `default` therefore does not imply a discount; check
   * this value instead.
   *
   * Already applied: `metamaskFeeRate` is `undiscountedMetamaskFeeRate`
   * reduced by this discount and floored to the tenth of a basis point the
   * venue charges. Do not discount `metamaskFeeRate` again. The floor can make
   * the actual reduction slightly larger than this figure, so derive savings
   * amounts from the two rates.
   *
   * Absent under the same rule as `feeSource`.
   */
  metamaskFeeDiscountBips?: number;

  /**
   * MetaMask fee rate before `metamaskFeeDiscountBips` was applied, as a
   * decimal (e.g. 0.001 for 0.1%). Equal to `metamaskFeeRate` when no discount
   * applied. Use it to show the original fee next to the discounted one;
   * `metamaskFeeRate` is the rate the order is charged.
   *
   * Absent under the same rule as `feeSource`.
   */
  undiscountedMetamaskFeeRate?: number;

  /**
   * Lowest MetaMask fee rate this placement can be charged, as a decimal.
   * Some venues guarantee a minimum total (venue fee plus the MetaMask
   * fee), so a deep discount can price below what the venue allows; the
   * signing path then charges the floor instead of the resolved rate.
   * The quote reports the same floor the signing path applies, so the
   * quoted rate is the rate the order pays. Absent when no floor applies.
   */
  metamaskFeeFloorRate?: number;

  /**
   * Highest MetaMask fee rate this placement can carry, as a decimal —
   * the venue's or the user's approved maximum, whichever is smaller.
   * A resolved rate above it is clamped on the wire, so the quote reports
   * the clamp too. Absent when no cap applies beyond the default fee.
   */
  metamaskFeeCapRate?: number;

  // Optional detailed breakdown for transparency
  breakdown?: {
    baseFeeRate: number;
    volumeTier?: string;
    volumeDiscount?: number;
    stakingDiscount?: number;
  };

  /**
   * Read-only subscription fee-waiver preview, sourced from the same cached
   * benefits snapshot the fee resolver uses. Present only when the controller
   * has a subscription source wired.
   *
   * Surfacing this never mutates the cap or the cache. The rates above *are*
   * adjusted from the unified fee resolution — including this waiver when it
   * wins — so they reflect what the order will be charged rather than the
   * undiscounted builder fee. Pass `FeeCalculationParams.amount` to get the
   * rate an order of that size actually pays.
   */
  subscription?: PerpsSubscriptionFeeWaiverStatus;
};

/**
 * Usage state of the perps fee waiver on a subscription benefits snapshot.
 */
export type PerpsSubscriptionUsage = 'available' | 'exhausted';

/**
 * Subscription benefits as returned by `GET /v1/profiles/{profileId}/benefits`.
 *
 * The perps controller never performs this request itself — the client owns the
 * Profile JWT and injects the read through
 * {@link PerpsPlatformDependencies.subscription}. Only the fields the perps fee
 * waiver depends on are modelled here.
 */
export type PerpsSubscriptionBenefits = {
  /** Subscription status; only `active` can pass the eligibility gate. */
  status: string;

  /** Perps fee waiver entitlement and its remaining allowance. */
  perpsFeeWaiver?: {
    /** Whether the plan entitles this profile to the perps fee waiver. */
    entitled: boolean;

    /** Backend usage state; only `available` can pass the eligibility gate. */
    usage?: PerpsSubscriptionUsage;

    /**
     * Set by the backend once the notional cap is crossed. Honored on the next
     * cache refresh — there is no client-held reservation to release.
     */
    exhausted?: boolean;

    /** Notional (USD) still covered by the waiver, for fee previews. */
    remainingNotionalUsd?: number;
  };
};

/**
 * Why the subscription fee waiver did or did not apply, plus the remaining
 * allowance for fee previews. Derived purely from the cached benefits snapshot.
 */
export type PerpsSubscriptionFeeWaiverStatus = {
  /** True only when every condition of the eligibility gate passed. */
  eligible: boolean;

  /**
   * Gate outcome:
   * - `eligible` — every condition passed
   * - `no-source` — no subscription dependency is wired
   * - `not-hydrated` — nothing cached yet; a refresh was kicked off
   * - `stale` — the cached snapshot is past the hard-stale ceiling
   * - `no-subscription` — the read succeeded but reported no subscription at
   *   all (signed out, or no profile)
   * - `inactive` — subscription status is not `active`
   * - `not-entitled` — the plan does not include the perps fee waiver
   * - `exhausted` — the backend reported the notional cap as spent
   */
  reason:
    | 'eligible'
    | 'no-source'
    | 'not-hydrated'
    | 'stale'
    | 'no-subscription'
    | 'inactive'
    | 'not-entitled'
    | 'exhausted';

  /** Notional (USD) still covered by the waiver, when the backend reports it. */
  remainingNotionalUsd?: number;
};

/**
 * Fee source that won the unified resolver.
 *
 * `rewards` covers the account-scoped VIP and season discount. `grant` is an
 * independent route-scoped trading-fee grant supplied by RewardsController.
 */
export type PerpsFeeSource = 'default' | 'rewards' | 'grant' | 'subscription';

/**
 * Provider route for resolving route-specific fee candidates.
 */
export type PerpsFeeResolverScope = {
  providerId: string;
  isTestnet: boolean;
};

/**
 * Independent RewardsController fee candidate for one exact provider route.
 */
export type PerpsTradingFeeGrant = PerpsFeeResolverScope & {
  /** Absolute MetaMask builder fee, in basis points. */
  feeBips: number;

  /** Expiry as a Unix timestamp in milliseconds. */
  expiresAt: number;
};

/**
 * Outcome of the unified fee resolver.
 */
export type PerpsFeeResolution = {
  /** Winning MetaMask builder fee, in basis points (lowest across sources). */
  feeBips: number;

  /**
   * Winning fee expressed as a discount off the default builder fee, in basis
   * points — the unit providers consume. `undefined` when no source resolved
   * (e.g. rewards state has not hydrated and no subscription waiver applies),
   * so callers do not treat it as a definitive "no discount" answer.
   */
  discountBips: number | undefined;

  /** Source that produced the winning fee. */
  source: PerpsFeeSource;

  /** Subscription gate outcome, always populated for observability. */
  subscription: PerpsSubscriptionFeeWaiverStatus;

  /**
   * How much of the order the subscription allowance covered, when the
   * subscription source won.
   *
   * `full` waives the whole MetaMask builder fee; `partial` charges the fee on
   * the share the allowance did not cover. Absent when another source won.
   */
  subscriptionWaiverKind?: 'full' | 'partial';

  /**
   * Order notional (USD) the subscription allowance covered, when the backend
   * bounded the allowance and the caller supplied an order notional.
   */
  subscriptionCoveredNotionalUsd?: number;
};

export type UpdatePositionTPSLParams = {
  /**
   * Optional mutation precondition, checked against authoritative position data
   * before setup and again before protection writes. Size is signed base units.
   * A mismatch rejects the update rather than protecting a different position.
   */
  expectedPosition?: { size: string; entryPrice: string };
  symbol: string; // Asset identifier (e.g., 'BTC', 'ETH', 'xyz:TSLA')
  takeProfitPrice?: string; // Optional: undefined to remove
  stopLossPrice?: string; // Optional: undefined to remove
  // Partial TP/SL: quantity covered by the TP/SL order. Omit to cover the whole
  // position. When either size is provided the TP/SL orders are placed as
  // standalone reduce-only triggers, since a position-bound TP/SL cannot carry a
  // quantity.
  takeProfitSize?: string;
  stopLossSize?: string;
  /** Pair-only opt-in for partial position coverage; omission keeps the provider default. */
  partialPairLinkage?: 'equal-quantity-oco' | 'independent';
  /**
   * HyperLiquid: max slippage in basis points for a whole-position market leg. Omit
   * to use the saved `maxSlippageBps` preference, else the 10% TP/SL default.
   */
  maxSlippageBps?: number;
  // Optional tracking data for MetaMetrics events
  trackingData?: TPSLTrackingData;
  providerId?: PerpsProviderType; // Multi-provider: optional provider override for routing
  /**
   * Optional caller snapshot for diagnostics.
   *
   * The provider always resolves the position from the current DEX WebSocket
   * slice or an HTTP read. It never uses this snapshot for trigger size or side.
   * If neither authoritative source answers, the update fails with
   * `PROVIDER_NOT_AVAILABLE`.
   */
  position?: Position;
};

/** One side of a position's protection: take profit or stop loss. */
export type PositionTPSLLeg = 'tp' | 'sl';

export type ReplacePositionTPSLLegParams = {
  /** Asset identifier (e.g., 'BTC', 'ETH', 'xyz:TSLA'). */
  symbol: string;
  /** The leg to replace. The other leg is left as it is. */
  leg: PositionTPSLLeg;
  /** New trigger price for the leg. */
  triggerPrice: string;
  /**
   * Price the leg fills at once triggered. Omit to execute at market when the
   * trigger fires.
   */
  limitPrice?: string;
  /**
   * Max slippage in basis points for a market leg (no `limitPrice`). Omit to
   * use the saved `maxSlippageBps` preference, else the 10% TP/SL default.
   */
  maxSlippageBps?: number;
  /**
   * Optional mutation precondition, checked against authoritative position data
   * before setup and again before protection writes. Size is signed base units.
   */
  expectedPosition?: { size: string; entryPrice: string };
  /** Optional tracking data for MetaMetrics events. */
  trackingData?: TPSLTrackingData;
  /** Multi-provider: optional provider override for routing. */
  providerId?: PerpsProviderType;
};

export type Order = {
  orderId: string; // Order ID
  symbol: string; // Asset symbol (e.g., 'ETH', 'BTC')
  side: 'buy' | 'sell'; // Normalized order side
  orderType: OrderType; // Order type (market/limit)
  size: string; // Order size
  originalSize: string; // Original order size
  price: string; // Order price (for limit orders)
  filledSize: string; // Amount filled
  remainingSize: string; // Amount remaining
  status: 'open' | 'filled' | 'canceled' | 'rejected' | 'triggered' | 'queued'; // Normalized status
  timestamp: number; // Order timestamp
  lastUpdated?: number; // Last status update timestamp (optional - not provided by all APIs)
  // TODO: Consider creating separate type for OpenOrders (UI Orders) potentially if optional properties muddy up the original Order type
  takeProfitPrice?: string; // Take profit price (if set)
  stopLossPrice?: string; // Stop loss price (if set)
  stopLossOrderId?: string; // Stop loss order ID
  takeProfitOrderId?: string; // Take profit order ID
  detailedOrderType?: string; // Full order type from exchange (e.g., 'Take Profit Limit', 'Stop Market')
  isTrigger?: boolean; // Whether this is a trigger order (TP/SL)
  // Normalized trigger placement type, set for trigger orders only. `orderType`
  // above stays coarse (how the order executes) so existing consumers keep
  // their meaning; this field carries the full placement type.
  triggerOrderType?: TriggerOrderType;
  reduceOnly?: boolean; // Whether this is a reduce-only order
  isPositionTpsl?: boolean; // Whether this TP/SL is associated with the full position
  parentOrderId?: string; // Parent order ID for display-only synthetic TP/SL rows
  isSynthetic?: boolean; // Whether this order is synthetic (display-only, cancelable only when linked to a real child order ID)
  triggerPrice?: string; // Trigger condition price for trigger orders (e.g., TP/SL trigger level)
  strategyGroupId?: string; // Recoverable strategy handle shared by related venue orders
  providerId?: PerpsProviderType; // Multi-provider: which provider this order is on (injected by aggregator)
};

export type Funding = {
  symbol: string; // Asset symbol (e.g., 'ETH', 'BTC')
  amountUsd: string; // Funding amount in USD (positive = received, negative = paid)
  rate?: string; // Funding rate applied (undefined when not available from provider)
  timestamp: number; // Funding payment timestamp
  /** Older payments from this venue may remain beyond the read budget. */
  historyTruncated?: true;
  transactionHash?: string; // Present only if it identifies a real transaction
  providerId?: PerpsProviderType; // Venue that served this row (injected by aggregator)
};

/**
 * A provider-owned reason that the selected account cannot submit Perps
 * actions through a route.
 */
export type PerpsAccountUnsupportedReason = 'multi_sig_account';

/**
 * Whether the selected account can submit Perps actions through a provider.
 */
export type PerpsAccountSupport =
  | { isSupported: true }
  | {
      isSupported: false;
      reason: PerpsAccountUnsupportedReason;
    };

/**
 * Selects the provider route whose account support should be checked.
 */
export type GetAccountSupportParams = {
  providerId?: PerpsProviderType;
};

/** Selects the venue and optional account address whose registration should be checked. */
export type GetExchangeAccountStatusParams = {
  /** Account address to check; defaults to the active session account. */
  address?: string;
  providerId: PerpsProviderType;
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

export type PerpsProvider = {
  /** Local durable Scale inventory; unsupported providers omit the methods. */
  getScaleOrderGroups?(): Promise<ScaleOrderGroup[]>;
  /** Explicit read-only venue reconciliation, without placement replay. */
  reviewScaleOrderGroups?(params?: {
    providerId?: PerpsProviderType;
  }): Promise<ScaleOrderGroup[]>;

  readonly protocolId: string;

  /** Whether this provider routes individual requests by `providerId`. */
  readonly routesOrdersByProviderId?: boolean;

  /**
   * Return whether the selected account can submit actions through this
   * provider. Providers that omit this hook are treated as supported.
   */
  getAccountSupport?(
    params?: GetAccountSupportParams,
  ): Promise<PerpsAccountSupport>;

  /**
   * Check a wallet’s venue registration once, without signing.
   * Defaults to the active session account when `params.address` is omitted.
   * Omit this hook for venues with no registration step.
   */
  getExchangeAccountStatus?(
    params: GetExchangeAccountStatusParams,
  ): Promise<ExchangeAccountStatus>;

  /** Build the calls and collateral descriptor for a deposit. Optional. */
  getDepositDescriptor?(
    params: DepositDescriptorParams,
  ): PerpsDepositDescriptor;

  /** Build the collateral descriptor for a withdrawal. Optional. */
  getWithdrawRequiredAsset?(
    params: WithdrawRequiredAssetParams,
  ): PerpsWithdrawRequiredAssetDescriptor;

  /** Update a deposit confirmation for a new amount. Optional. */
  updateDepositAmount?(
    params: UpdateDepositAmountParams,
  ): PerpsDepositAmountUpdateResult;

  /** Check whether a confirmation creates a venue account. Optional. */
  isDepositAccountCreation?(
    params: IsDepositAccountCreationParams,
  ): IsDepositAccountCreationResult;

  /** Calculate the maximum deposit for the available collateral. Optional. */
  getMaxDepositAmount?(
    params: GetMaxDepositAmountParams,
  ): GetMaxDepositAmountResult;

  /**
   * Return order capabilities for the provider/market route. Providers may
   * omit this hook; the controller then reports capabilities as unavailable.
   */
  getOrderCapabilities?(
    params: GetOrderCapabilitiesParams,
  ): Promise<PerpsOrderCapabilities>;

  /**
   * Return the margin mode the market is currently locked to by an open
   * position or resting order. Providers may omit this hook; the controller
   * then reports the lock as unavailable.
   *
   * @param params - Market and optional provider route.
   * @returns The current lock, or a typed unavailable result.
   */
  getMarginModeLock?(
    params: GetMarginModeLockParams,
  ): Promise<PerpsMarginModeLock>;

  /**
   * Stream an isolated position's margin adjustment limits from the
   * provider's live account and position streams, without venue reads.
   * The callback receives the current limits at once, then each change.
   * Providers without it are reported as `unavailable`/`provider`.
   *
   * @param params - Market, optional route, callback and error handler.
   * @returns A cleanup function to unsubscribe.
   */
  subscribeToMarginAdjustmentLimits?(
    params: SubscribeMarginAdjustmentLimitsParams,
  ): () => void;

  /**
   * Stream the round trip of the provider's WebSocket keepalive, in whole
   * milliseconds, measured on the keepalive the transport already sends.
   * Providers without one never call back.
   *
   * @param params - Callback and error handler.
   * @returns A cleanup function to unsubscribe.
   */
  subscribeToConnectionLatency?(
    params: SubscribeConnectionLatencyParams,
  ): () => void;

  /**
   * Report whether the account's trading agent is valid for the venue. The
   * callback receives one read at once, then a new value on events only: an
   * agent set or cleared, a venue rejection of the agent, and the agent's
   * `validUntil` expiry (one timeout at the deadline). Providers without it
   * have no agent step, and the controller reports `not_required`.
   *
   * @param params - Optional account and route, callback and error handler.
   * @returns A cleanup function to unsubscribe.
   */
  subscribeToTradingAgentValidity?(
    params: SubscribeTradingAgentValidityParams,
  ): () => void;

  /**
   * Return how much margin an isolated position can take in and release.
   * Providers may omit this hook; the controller then reports the limits as
   * unavailable.
   *
   * @param params - Market and optional provider route.
   * @returns The limits, or a typed unavailable result.
   */
  getMarginAdjustmentLimits?(
    params: GetMarginAdjustmentLimitsParams,
  ): Promise<MarginAdjustmentLimits>;

  /**
   * Normalize a Scale ladder using the selected provider's venue rules.
   *
   * @param params - Market, ladder bounds, count, optional sizing and provider route.
   * @returns Provider-normalized prices with sizingPreview when supported, or a typed unavailable result.
   * @throws When bounds or sizing violate the provider's venue rules.
   */
  getScalePriceLadder?(
    params: GetScalePriceLadderParams,
  ): Promise<PerpsScalePriceLadder>;

  /**
   * Apply the venue access resolved for the selected wallet. `null` means the
   * access feature is off.
   *
   * @param access - Resolved access, or null.
   */
  setAccess?(access: PerpsAccess | null): void;

  /**
   * Read a wallet's enrollment in a program venue served by this provider.
   *
   * @param address - Wallet address.
   * @param venue - Program venue.
   * @returns The wallet's state on that venue.
   */
  getEnrollment?(
    address: Hex,
    venue: PerpsVenueAccess,
  ): Promise<PerpsEnrollment>;

  // Unified asset and route information
  getDepositRoutes(params?: GetSupportedPathsParams): AssetRoute[]; // Assets and their deposit routes
  getWithdrawalRoutes(params?: GetSupportedPathsParams): AssetRoute[]; // Assets and their withdrawal routes

  // Trading operations → Redux (persisted, optimistic updates)
  placeOrder(params: OrderParams): Promise<OrderResult>;
  editOrder(params: EditOrderParams): Promise<OrderResult>;
  cancelOrder(params: CancelOrderParams): Promise<CancelOrderResult>;
  cancelOrders?(params: BatchCancelOrdersParams): Promise<CancelOrdersResult>; // Optional: batch cancel for protocols that support it
  getTwapOrders?(): Promise<TwapOrder[]>;
  /**
   * Resolve the venue account index the client enrolls for notifications.
   * Optional: only providers whose notification events are keyed by account
   * index (Lighter) implement it.
   */
  getNotificationAccountIndex?(): Promise<number>;
  /**
   * Stream TWAP lifecycle updates, with slice fills. Optional: providers
   * without a native TWAP push channel omit it.
   */
  subscribeToTwapOrders?(params: SubscribeTwapOrdersParams): () => void;
  getChaseOrders?(): Promise<ChaseOrder[]>;
  /** Account-scoped local handles routable by batch cancel, including sessions between children.
   * On partial discovery, OrderDiscoveryError.chases retains the known handles. */
  getChaseOrdersForBatchCancel?(
    venues?: ReadonlySet<PerpsProviderType>,
  ): Promise<BatchCancelChase[]>;
  /**
   * Call back when a chase of the selected account was placed, re-priced,
   * filled or ended, so `getChaseOrders` is read on changes instead of on a
   * timer. Providers without chases omit it.
   */
  subscribeToChaseOrderChanges?(
    params: SubscribeChaseOrderChangesParams,
  ): () => void;
  /**
   * Call back when the venue's own push shows that a market was listed or
   * delisted, so `getMarkets` is read on changes instead of on a timer.
   * Providers whose stream cannot show it omit it.
   */
  subscribeToMarketChanges?(params: SubscribeMarketChangesParams): () => void;
  /** Pure local observation; no signing, transport, continuation or durable writes. */
  getChaseOrderOwnership?(
    params: GetChaseOrderOwnershipParams,
  ): Promise<PerpsChaseOrderOwnership>;
  /** Observe an exact retained cancellation without signing or dispatching a successor. */
  reconcileChaseOrderCancellation?(
    params: ReconcileChaseOrderCancellationParams,
  ): Promise<ReconcileChaseOrderCancellationResult>;
  suspendChaseOrders?(): Promise<ChaseOrder[]>;
  closePosition(params: ClosePositionParams): Promise<OrderResult>;
  closePositions?(params: ClosePositionsParams): Promise<ClosePositionsResult>; // Optional: batch close for protocols that support it
  /**
   * Discover close targets without requiring display margin.
   *
   * @internal
   */
  getClosePositionTargets?(): Promise<
    Pick<ClosePositionParams, 'symbol' | 'expectedAccountId'>[]
  >;
  updatePositionTPSL(params: UpdatePositionTPSLParams): Promise<OrderResult>;
  /**
   * Replace one TP/SL leg of a position and leave the other leg untouched. The
   * new leg protects the whole position. A provider that cannot do this from
   * its venue rejects with `TPSL_LEG_REPLACE_UNSUPPORTED` before any write;
   * callers treat a provider without this method the same way.
   */
  replacePositionTPSLLeg?(
    params: ReplacePositionTPSLLegParams,
  ): Promise<OrderResult>;
  updateMargin(params: UpdateMarginParams): Promise<MarginResult>;
  // Durable-settlement surfacing (optional: providers with durable local
  // settlement state — Lighter). Read-only listings plus selective,
  // explicit acknowledgment; never destructive read-all.
  getPendingManualRecoveries?(): Promise<PerpsPendingManualRecovery[]>;
  reviewRecoveryVenue?(params?: {
    providerId?: PerpsProviderType;
  }): Promise<PerpsRecoveryVenueReview>;
  resolveRecoveryProtection?(
    params: ResolveRecoveryProtectionParams,
  ): Promise<PerpsRecoveryProtectionResult>;
  getRecoveredDispatches?(): Promise<PerpsRecoveredDispatch[]>;
  /** Read local native attached identities; never creates, reattaches or replays orders. */
  getAttachedOrderGroups?(): Promise<AttachedOrderGroup[]>;
  /** Explicit venue review with existing registered local read authority only. */
  reviewAttachedOrderGroups?(): Promise<AttachedOrderGroup[]>;
  /** Non-financial venue checks with local persistence; no signing, retry or acknowledgment. */
  reconcileRecoveredDispatches?(): Promise<PerpsRecoveredDispatch[]>;
  acknowledgeRecoveredDispatch?(recoveryId: string): Promise<void>;
  getPositions(params?: GetPositionsParams): Promise<Position[]>;
  getAccountState(params?: GetAccountStateParams): Promise<AccountState>;
  getUserDataSnapshot?(
    params: GetUserDataSnapshotParams,
  ): Promise<PerpsUserDataSnapshot>;
  getMarkets(params?: GetMarketsParams): Promise<MarketInfo[]>;
  getMarketDataWithPrices(): Promise<PerpsMarketData[]>;
  withdraw(params: WithdrawParams): Promise<WithdrawResult>; // API operation - stays in provider
  // Note: deposit() is handled by PerpsController routing (blockchain operation)
  validateDeposit(
    params: DepositParams,
  ): Promise<{ isValid: boolean; error?: string }>; // Protocol-specific deposit validation
  validateOrder(
    params: OrderParams,
  ): Promise<{ isValid: boolean; error?: string }>; // Protocol-specific order validation
  validateClosePosition(
    params: ClosePositionParams,
  ): Promise<{ isValid: boolean; error?: string }>; // Protocol-specific position close validation
  validateWithdrawal(
    params: WithdrawParams,
  ): Promise<{ isValid: boolean; error?: string }>; // Protocol-specific withdrawal validation

  // Historical data operations
  /**
   * Historical trade fills - actual executed trades with exact prices and fees.
   * Purpose: Track what actually happened when orders were executed.
   * Example: Market long 1 ETH @ $50,000 → OrderFill with exact execution price and fees
   */
  getOrderFills(
    params?: GetOrderFillsParams,
    options?: PerpsReadOptions,
  ): Promise<OrderFill[]>;

  /**
   * A market's most recent public trades (every user's), newest first.
   * Optional so providers without a public trade feed can omit it.
   */
  getPublicTrades?(params: GetPublicTradesParams): Promise<PublicTrade[]>;

  /**
   * Get fills using WebSocket cache first, falling back to REST API.
   * OPTIMIZATION: Uses cached fills when available (0 API weight), only calls REST on cache miss.
   * Purpose: Prevent 429 errors during rapid market switching by reusing cached fills.
   *
   * @param params - Optional filter parameters (startTime, symbol)
   */
  getOrFetchFills(params?: GetOrFetchFillsParams): Promise<OrderFill[]>;

  /**
   * Get historical portfolio data
   * Purpose: Retrieve account value from previous periods for PnL tracking
   * Example: Get account value from yesterday to calculate 24h percentage change
   *
   * @param params - Optional parameters for historical portfolio retrieval
   */
  getHistoricalPortfolio(
    params?: GetHistoricalPortfolioParams,
  ): Promise<HistoricalPortfolioResult>;

  /**
   * Historical order lifecycle - order placement, modifications, and status changes.
   * Purpose: Track the complete journey of orders from request to completion.
   * Example: Limit buy 1 ETH @ $48,000 → Order with status 'open' → 'filled' when executed
   */
  getOrders(
    params?: GetOrdersParams,
    options?: PerpsReadOptions,
  ): Promise<Order[]>;

  /**
   * Currently active open orders (real-time status).
   * Purpose: Show orders that are currently open/pending execution (not historical states).
   * Different from getOrders() which returns complete historical order lifecycle.
   * Example: Shows only orders that are actually open right now in the exchange.
   */
  getOpenOrders(params?: GetOrdersParams): Promise<Order[]>;

  /**
   * Historical funding payments - periodic costs/rewards for holding positions.
   * Purpose: Track ongoing expenses and income from position maintenance.
   * Example: Holding long ETH position → Funding payment of -$5.00 (you pay the funding)
   */
  getFunding(
    params?: GetFundingParams,
    options?: PerpsReadOptions,
  ): Promise<Funding[]>;

  /**
   * Get user non-funding ledger updates (deposits, transfers, withdrawals)
   */
  getUserNonFundingLedgerUpdates(params?: {
    /** Reject unavailable history with a venue error code. Aggregated reads throw
     * HistoryDiscoveryError with the successfully fetched rows. */
    throwOnUnavailable?: boolean;
    accountId?: string;
    startTime?: number;
    endTime?: number;
  }): Promise<RawLedgerUpdate[]>;

  /**
   * Resolve the provider's currently active account identifier.
   * Used by the REST coalesce layer so cached payloads are account-scoped
   * even when callers omit params.accountId (the common hook path) — prevents
   * one account's data from being served after an account switch within
   * the coalesce TTL window.
   */
  getCurrentAccountId(): Promise<CaipAccountId>;

  /**
   * Get user history (deposits, withdrawals, transfers)
   */
  getUserHistory(params?: {
    /** Reject unavailable history with a venue error code. Aggregated reads throw
     * HistoryDiscoveryError with the successfully fetched rows. */
    throwOnUnavailable?: boolean;
    accountId?: CaipAccountId;
    startTime?: number;
    endTime?: number;
  }): Promise<UserHistoryItem[]>;

  // Protocol-specific calculations
  calculateLiquidationPrice(params: LiquidationPriceParams): Promise<string>;
  calculateMaintenanceMargin(params: MaintenanceMarginParams): Promise<number>;
  getMaxLeverage(
    asset: string,
    providerId?: PerpsProviderType,
  ): Promise<number>;
  calculateFees(params: FeeCalculationParams): Promise<FeeCalculationResult>;
  /**
   * Read-only projection of the position that would remain after the proposed
   * order. Isolated-margin venues apply selected leverage to the whole
   * resulting position and use the maintenance tier at liquidation notional.
   * Hyperliquid projects Cross positions too; `reason: 'cross_margin'` is no
   * longer returned by it.
   */
  previewPositionModify(
    params: PositionModifyPreviewParams,
  ): Promise<PositionModifyPreviewResult>;
  /**
   * Liquidation price of the Cross position an order would leave, as a typed
   * result that never rejects. Optional: a provider without it is treated as
   * `{ status: 'unavailable', reason: 'provider' }`.
   */
  estimateCrossLiquidation?(
    params: EstimateCrossLiquidationParams,
  ): Promise<CrossLiquidationEstimate>;

  // Live data subscriptions → Direct UI (NO Redux, maximum speed)
  subscribeToPrices(params: SubscribePricesParams): () => void;
  subscribeToPositions(params: SubscribePositionsParams): () => void;
  subscribeToOrderFills(params: SubscribeOrderFillsParams): () => void;
  subscribeToOrders(params: SubscribeOrdersParams): () => void;
  subscribeToAccount(params: SubscribeAccountParams): () => void;
  subscribeToOICaps(params: SubscribeOICapsParams): () => void;
  subscribeToCandles(params: SubscribeCandlesParams): () => void;
  subscribeToOrderBook(params: SubscribeOrderBookParams): () => void;
  /**
   * Stream a market's public trades (every user's). Optional so providers
   * without a public trade feed can omit it.
   */
  subscribeToPublicTrades?(params: SubscribePublicTradesParams): () => void;
  /**
   * Stream one market's per-side available to trade as the venue reports it.
   * Optional: when a provider omits it, the controller reports `onError` to
   * subscribers. Never computed locally.
   */
  subscribeToAvailableToTrade?(
    params: SubscribeAvailableToTradeParams,
  ): () => void;

  // Live data configuration
  setLiveDataConfig(config: Partial<LiveDataConfig>): void;

  // Connection management
  toggleTestnet(): Promise<ToggleTestnetResult>;
  initialize(): Promise<InitializeResult>;
  isReadyToTrade(): Promise<ReadyToTradeResult>;
  /**
   * Run the provider's deferred trading setup (for example account migration,
   * builder fee, referral or venue-key registration) ahead of the first
   * order. The result is described on `PerpsController.prepareTradingWallet`.
   * Providers without such setup omit it.
   */
  prepareTradingWallet?(): Promise<ReadyToTradeResult>;
  /**
   * Forget every agent the provider resolved, so the next L1 action asks its
   * resolver again. Providers without agents omit it.
   */
  clearAgentSigners?(): void;
  disconnect(): Promise<DisconnectResult>;
  ping(timeoutMs?: number): Promise<void>; // Lightweight WebSocket health check with configurable timeout
  getWebSocketConnectionState?(): WebSocketConnectionState; // Optional: get current WebSocket connection state
  subscribeToConnectionState?(
    listener: (
      state: WebSocketConnectionState,
      reconnectionAttempt: number,
    ) => void,
  ): () => void; // Optional: subscribe to WebSocket connection state changes
  reconnect?(): Promise<void>; // Optional: manually trigger WebSocket reconnection
  /** Optional: this provider's own health. Others derive it from connection state. */
  getProviderHealth?(): PerpsProviderHealth;
  /** Optional: current health immediately, then every change. */
  subscribeToProviderHealth?(
    listener: (health: PerpsProviderHealth) => void,
  ): () => void;

  // Block explorer
  getBlockExplorerUrl(address?: string): string;

  // Fee discount context (optional - for MetaMask reward discounts)
  /**
   * Which provider a write with this route actually reaches.
   *
   * Implemented only by an aggregating provider, whose `protocolId` names the
   * aggregate rather than the route and whose reads span every active provider.
   * A single provider needs no answer: every write reaches itself.
   *
   * @param providerId - Explicit route, or undefined for the default.
   * @returns The provider id the write will be submitted through.
   */
  getWriteProviderId?(providerId?: PerpsProviderType): PerpsProviderType;

  /**
   * Registered execution venues for an aggregating provider. Unlike position
   * reads, this includes venues whose balances or positions are unavailable.
   *
   * @returns Registered venues available for selection.
   */
  getProviderIds?(): PerpsProviderType[];

  /**
   * Whether the execution venue consumes fee resolutions or discounts.
   * Direct providers may omit this; the presence of a fee setter is sufficient.
   *
   * @param providerId - Venue to check, or the default route when omitted.
   * @returns Whether resolving a fee for this venue has an effect.
   */
  supportsFeeResolution?(providerId?: PerpsProviderType): boolean;

  setUserFeeDiscount?(discountBips: number | undefined): void;
  /**
   * Set the full fee resolution context, including attribution source.
   *
   * @param resolution - Resolved fee, or undefined to clear it.
   * @param providerId - Venue the resolution is for. An aggregating provider
   * applies it to that venue only, so a fan-out write can price each venue on
   * its own; when omitted it applies to every venue. A single provider is its
   * only venue and may ignore it.
   */
  setUserFeeResolution?(
    resolution: PerpsFeeResolution | undefined,
    providerId?: PerpsProviderType,
  ): void;
  /**
   * Approve the dedicated subscription builder outside order submission.
   *
   * @deprecated ADR 0064 replaced the dedicated subscription builder with cloid
   * marking on the standard builder. Nothing on the order path reads this
   * approval any more; it is retained only so the previous design can be
   * restored cheaply if cloid marking does not hold up in shadow mode.
   */
  approveSubscriptionBuilderFee?(): Promise<boolean>;

  // HIP-3 (Builder-deployed DEXs) operations - optional for backward compatibility
  /**
   * Get list of available HIP-3 builder-deployed DEXs
   *
   * @param params - Optional parameters (reserved for future filters/pagination)
   * @returns Array of DEX names (empty string '' represents main DEX)
   */
  getAvailableDexs?(params?: GetAvailableDexsParams): Promise<string[]>;

  /**
   * Fetch historical OHLCV candle data for a symbol.
   * Optional: only providers that support historical candles need to implement this.
   */
  fetchHistoricalCandles?(options: {
    symbol: string;
    interval: CandlePeriod;
    limit?: number;
    endTime?: number;
    providerId?: PerpsProviderType;
  }): Promise<CandleData>;
};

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

// ============================================================================
// Sub-module type re-exports
// These types live in separate files within types/ and need to be accessible
// from the root barrel via `export * from './types.js'`.
// ============================================================================
export type * from './perps-types.js';
export * from './transactionTypes.js';
// hyperliquid-types: selective export to avoid OrderType clash with main types
export type {
  HyperLiquidAbstractionMode,
  AssetPosition,
  SpotBalance,
  PerpsUniverse,
  PerpsAssetCtx,
  PredictedFunding,
  FrontendOrder,
  SDKOrderParams,
  ClearinghouseStateResponse,
  SpotClearinghouseStateResponse,
  MetaResponse,
  FrontendOpenOrdersResponse,
  AllMidsResponse,
  MetaAndAssetCtxsResponse,
  PredictedFundingsResponse,
  SpotMetaResponse,
} from './hyperliquid-types.js';

export type {
  ExchangeAccountStatus,
  ExchangeAccountStatusState,
  RefreshVenueAccountParams,
  RefreshVenueAccountResult,
} from './exchangeAccountStatus.js';

export type {
  DepositDescriptorParams,
  GetMaxDepositAmountParams,
  GetMaxDepositAmountResult,
  IsDepositAccountCreationParams,
  IsDepositAccountCreationResult,
  PerpsDepositAmountUpdateResult,
  PerpsDepositDescriptor,
  PerpsWithdrawRequiredAssetDescriptor,
  UpdateDepositAmountParams,
  WithdrawRequiredAssetParams,
  PerpsCalldataUpdate,
  PerpsEvmCall,
  PerpsRequiredAsset,
} from './depositBuilders.js';
