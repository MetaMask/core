import type { HyperLiquidMarginTier } from '../utils/hyperLiquidPositionPreview.js';
import type { PerpsAccountTier } from '../utils/lighterAccountTier.js';
import type { StrategyOrderType, TriggerOrderType } from './perps-types.js';
import type { MarginMode } from './positions.js';
import type { PerpsProviderType } from './provider.js';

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
