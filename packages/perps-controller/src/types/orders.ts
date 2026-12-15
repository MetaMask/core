import type { PerpsMaxSlippageSource } from '../constants/eventNames.js';
import type { PerpsErrorDetails } from '../errors.js';
import type { PerpsErrorCode } from '../perpsErrorCodes.js';
import type {
  ChaseOrder,
  ExpectedScaleLadder,
  ScaleOrderChild,
} from './advancedOrders.js';
import type {
  OrderType,
  TpslLinkage,
  TriggerOrderType,
} from './perps-types.js';
import type { ClosePositionsResult, MarginMode } from './positions.js';
import type { PerpsProviderType } from './provider.js';
import type { PositionProtectionReceipt } from './recovery.js';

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
