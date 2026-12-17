import type { Hex } from '@metamask/byte-utils';
import type { CaipAccountId } from '@metamask/utils';

import type { CandlePeriod, TimeDuration } from '../constants/chartConfig.js';
import type { AccountAggregateMetadata, AccountState } from './account.js';
import type { ChaseOrderLists, TwapOrder } from './advancedOrders.js';
import type { FeeCalculationResult } from './fees.js';
import type { PerpsMarketMeta } from './markets.js';
import type { Order, OrderFill } from './orders.js';
import type { CandleData, OrderType } from './perps-types.js';
import type { Position } from './positions.js';
import type { PerpsProviderType } from './provider.js';
import type {
  GetMarginAdjustmentLimitsParams,
  MarginAdjustmentLimits,
} from './risk.js';

/**
 * Connection states for WebSocket management.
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
