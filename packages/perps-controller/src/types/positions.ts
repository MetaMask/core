import type { CaipAccountId } from '@metamask/utils';

import type { PerpsErrorDetails } from '../errors.js';
import type { PerpsErrorCode } from '../perpsErrorCodes.js';
import type { TPSLTrackingData, TrackingData } from './orders.js';
import type {
  OrderType,
  StrategyOrderType,
  TriggerDirection,
  TriggerOrderType,
} from './perps-types.js';
import type { PerpsProviderType } from './provider.js';

/** Collateral mode requested for a new order. */
export type MarginMode = 'isolated' | 'cross';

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
