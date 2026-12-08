import type { CaipAccountId, Hex } from '@metamask/utils';
import { hasProperty } from '@metamask/utils';
import type {
  ISubscription,
  AllMidsWsEvent,
  WebData3WsEvent,
  UserFillsWsEvent,
  UserTwapHistoryWsEvent,
  TwapHistoryResponse,
  UserTwapSliceFillsWsEvent,
  ActiveAssetCtxWsEvent,
  ActiveAssetDataWsEvent,
  ActiveSpotAssetCtxWsEvent,
  BboWsEvent,
  L2BookResponse,
  AssetCtxsWsEvent,
  FastAssetCtxsWsEvent,
  FrontendOpenOrdersResponse,
  ClearinghouseStateWsEvent,
  OpenOrdersWsEvent,
  OrderUpdatesWsEvent,
  SpotStateWsEvent,
} from '@nktkas/hyperliquid';
import { BigNumber } from 'bignumber.js';

import { HYPERLIQUID_CONFIG } from '../constants/hyperLiquidConfig.js';
import {
  TP_SL_CONFIG,
  ABSTRACTION_MODE_REFRESH_THROTTLE_MS,
  ORDER_RECONCILIATION_TTL_MS,
} from '../constants/perpsConfig.js';
import { PERPS_ERROR_CODES } from '../perpsErrorCodes.js';
import type {
  FrontendOrder,
  SpotClearinghouseStateResponse,
  HyperLiquidAbstractionMode,
} from '../types/hyperliquid-types.js';
import {
  HL_UNIFIED_ACCOUNT_MODE,
  hyperLiquidModeFoldsSpot,
  isHyperLiquidStandardMode,
} from '../types/hyperliquid-types.js';
import { WebSocketConnectionState } from '../types/index.js';
import type {
  PriceUpdate,
  Position,
  OrderFill,
  Order,
  AccountState,
  CrossMarginSummary,
  TwapOrder,
  TwapOrderFill,
  SubscribePricesParams,
  SubscribePositionsParams,
  SubscribeOrderFillsParams,
  SubscribeOrdersParams,
  SubscribeTwapOrdersParams,
  SubscribeAccountParams,
  SubscribeOICapsParams,
  SubscribeOrderBookParams,
  OrderBookData,
  OrderBookLevel,
  PerpsPlatformDependencies,
  PerpsLogger,
  PositionTriggerOrder,
} from '../types/index.js';
import {
  addSpotBalanceToAccountState,
  aggregateAccountStates,
  calculateWeightedReturnOnEquity,
  getCrossMarginSpotCollateral,
} from '../utils/accountUtils.js';
import type {
  AddSpotBalanceOptions,
  ReturnOnEquityInput,
} from '../utils/accountUtils.js';
import { mergeTwapOrders } from '../utils/advancedOrders.js';
import {
  PERPS_ERROR_ACTION,
  PERPS_ERROR_COMPONENT,
  PERPS_ERROR_OPERATION,
  createPerpsErrorContext,
} from '../utils/errorContext.js';
import type { PerpsLoggerOptions } from '../utils/errorContext.js';
import { ensureError } from '../utils/errorUtils.js';
import {
  adaptPositionFromSDK,
  adaptOrderFromSDK,
  adaptAccountStateFromSDK,
  buildHyperLiquidFillId,
  parseAssetName,
} from '../utils/hyperLiquidAdapter.js';
import { processBboData } from '../utils/hyperLiquidOrderBookProcessor.js';
import {
  calculateOpenInterestUSD,
  isMarketTradable,
} from '../utils/marketDataTransform.js';
import { calculateOrderBookSpread } from '../utils/orderBookGrouping.js';
import {
  buildPositionTriggerOrderFromOrder,
  hashTriggerOrders,
  resolvePositionTriggerSummaryPrice,
} from '../utils/orderTypes.js';
import {
  parseBoundedNonNegativeDecimal,
  parseFiniteDecimal,
} from '../utils/stringParseUtils.js';
import { mergeHybridBookLevels } from './hybridOrderBook.js';
import type { HyperLiquidClientService } from './HyperLiquidClientService.js';
import type { HyperLiquidWalletService } from './HyperLiquidWalletService.js';
import { MarketChangeDetector } from './MarketChangeDetector.js';
import { OrderBookTransportPool } from './OrderBookTransportPool.js';

/**
 * What the service needs from the wallet: the account, and the wallet
 * adapters it (re)initializes the SDK clients with.
 */
type UserDataBinding = { address: Hex; discoveringDexs: boolean };

/**
 * Snapshot of the active user-data stream binding and connection epoch
 * captured before submitting an order to the exchange. Passed back to
 * `reconcileRestingOrderAck` so a deferred ACK that settles after a reconnect,
 * stream reset, DEX toggle, or account switch is not published into the new
 * stream's caches.
 */
export type RestingOrderAckContext = {
  readonly binding?: object;
  readonly dexBinding?: object;
  readonly epoch: number;
};

// The last activeAssetData frame for a wallet and market, with its leverage
// setting and the connection it arrived on.
type ActiveAssetFrame = {
  user: string;
  coin: string;
  leverage: ActiveAssetDataWsEvent['leverage'];
  epoch: number;
  data: ActiveAssetDataWsEvent;
};

type LeverageSetting = Pick<
  ActiveAssetDataWsEvent['leverage'],
  'type' | 'value'
>;

type LeverageWriteOutcome = 'applied' | 'rejected' | 'unknown';

// This client's leverage writes for one wallet and market.
type LeverageWriteState = {
  // Writes registered and not yet answered.
  inFlight: number;
  // A write started while another was in flight, so the answer order does not
  // tell which setting the venue applied last.
  overlapped: boolean;
  // A write in the current in-flight batch confirmed on the venue.
  hadApplied: boolean;
  // A write in the current in-flight batch failed with an unknown outcome
  // (e.g. timeout or transport loss), so the venue may still apply it later.
  hadUnknown: boolean;
  // An earlier write failed with an unknown outcome and has not yet been
  // resolved by a later non-overlapping accepted write receiving a matching
  // post-settlement frame on the same connection.
  hasUnresolvedUnknown: boolean;
  // The setting the venue may hold after the last answer, and the connection
  // it was answered on. `setting` is null when overlapping writes or an
  // unknown outcome leave the setting indeterminate. `lastPostSettlementLeverage`
  // records the latest live `activeAssetData` leverage received after that
  // settlement while reads remain suppressed.
  awaiting?: {
    setting: LeverageSetting | null;
    epoch: number;
    lastPostSettlementLeverage?: LeverageSetting;
  };
};

type SubscriptionWallet = Pick<
  HyperLiquidWalletService,
  | 'createWalletAdapter'
  | 'getUserAddressWithDefault'
  | 'getAccountStreamAddress'
>;

type AccountSubscriber = (
  account: AccountState | null,
  sourceAddress: string | undefined,
) => void;

/** Maps Hyperliquid's raw TWAP payloads to the shared shapes. */
export type TwapOrderAdapter = {
  history: (history: TwapHistoryResponse) => TwapOrder[];
  sliceFills: (
    sliceFills: UserTwapSliceFillsWsEvent['twapSliceFills'],
  ) => { orderId: string; fill: TwapOrderFill }[];
};

/**
 * Cap on *terminal* TWAP schedules retained per account from the venue's
 * history stream. Without it a long-lived session accumulates every schedule
 * the account has ever run. Active schedules are never evicted: they are what
 * a subscriber is monitoring, and a long-running one has the oldest
 * `startedAt` of all.
 *
 * Deliberately not shared with the fills cache bound: fills are capped by
 * event time and have no long-lived active analogue, so the two bounds mean
 * different things and should be tunable apart.
 */
const MAX_RETAINED_TWAP_ORDERS = 100;

/**
 * Cap on deduplicated live fill identities retained per connection epoch for
 * open-order reconciliation so a long-lived session stays bounded.
 */
const MAX_RECONCILED_FILL_KEYS = 2000;

/**
 * Cap on pre-snapshot / pre-ACK pending fill accumulations retained per
 * connection epoch so IOC/market fills never grow unboundedly.
 */
const MAX_PENDING_ORDER_FILLS = 1000;

/**
 * Per-symbol view of the trigger orders attached to a position, keyed by symbol.
 */
type PositionTriggerOrderMap = Map<
  string,
  {
    takeProfitOrders: PositionTriggerOrder[];
    stopLossOrders: PositionTriggerOrder[];
  }
>;

/**
 * Whether two order original sizes represent the same numeric value.
 * Venue payloads may keep trailing fractional zeros (e.g. `'1.0'`), while
 * formatted ACK rows strip them (`'1'`).
 *
 * @param left - First original-size string.
 * @param right - Second original-size string.
 * @returns True when both represent the same order version size.
 */
function hasSameOriginalSize(left: string, right: string): boolean {
  const parsedLeft = parseBoundedNonNegativeDecimal(left);
  const parsedRight = parseBoundedNonNegativeDecimal(right);
  return (
    parsedLeft !== null && parsedRight !== null && parsedLeft === parsedRight
  );
}

/**
 * Validate a candidate `openOrders` row (and any nested `children`) before it
 * replaces the cached venue snapshot.
 *
 * @param row - Candidate order row from a wire frame.
 * @returns True when the row has finite numeric `oid`, string `coin`, and valid nested `children`.
 */
function isValidFrontendOrderRow(row: unknown): row is FrontendOrder {
  if (row === null || typeof row !== 'object' || Array.isArray(row)) {
    return false;
  }
  const candidate = row as {
    oid?: unknown;
    coin?: unknown;
    children?: unknown;
  };
  if (
    typeof candidate.oid !== 'number' ||
    !Number.isFinite(candidate.oid) ||
    typeof candidate.coin !== 'string'
  ) {
    return false;
  }
  if (
    candidate.children !== undefined &&
    (!Array.isArray(candidate.children) ||
      !candidate.children.every((child) => isValidFrontendOrderRow(child)))
  ) {
    return false;
  }
  return true;
}

/**
 * Build a stable per-epoch deduplication key for a live Hyperliquid fill so
 * duplicate WebSocket deliveries or concurrent `userFills` listeners never
 * double-decrement an open order's remaining size.
 *
 * @param oid - Normalized numeric order id.
 * @param fill - Raw Hyperliquid fill entry.
 * @returns Stable fill identity key.
 */
function buildReconciliationFillKey(
  oid: number,
  fill: UserFillsWsEvent['fills'][number],
): string {
  const fillId =
    typeof fill.tid === 'number' && Number.isFinite(fill.tid)
      ? buildHyperLiquidFillId({
          coin: fill.coin,
          time: fill.time,
          tid: fill.tid,
        })
      : undefined;
  if (fillId !== undefined) {
    return `tid:${oid}:${fillId}`;
  }
  const timePart = Number.isFinite(fill.time) ? fill.time : '';
  const pxPart = typeof fill.px === 'string' ? fill.px : '';
  const hashPart = typeof fill.hash === 'string' ? fill.hash : '';
  return `fallback:${oid}:${fill.coin}:${timePart}:${fill.sz}:${pxPart}:${hashPart}`;
}

/**
 * Service for managing HyperLiquid WebSocket subscriptions
 * Implements singleton subscription architecture with reference counting
 */
export class HyperLiquidSubscriptionService {
  // Service dependencies
  readonly #clientService: HyperLiquidClientService;

  readonly #walletService: SubscriptionWallet;

  // HIP-3 feature flag support
  #hip3Enabled: boolean;

  #enabledDexs: string[]; // DEX identification (maps webData3 indices to DEX names)

  #allowlistMarkets: string[]; // Market filtering (allowlist)

  #blocklistMarkets: string[]; // Market filtering (blocklist)

  // Max market-vs-oracle price deviation before a market is reported untradable
  readonly #priceDeviationLimit: number;

  readonly #discoverEnabledDexs?: () => Promise<string[]>;

  #discoveredDexNames: string[] = []; // DEX order for mapping webData3 perpDexStates indices

  // DEX discovery synchronization - allows subscriptions to wait for HIP-3 DEX discovery
  #dexDiscoveryComplete: boolean;

  #dexDiscoveryPromise: Promise<void> | null = null;

  #dexDiscoveryResolver: (() => void) | null = null;

  #dexDiscoveryRetryTimer?: ReturnType<typeof setTimeout>;

  #userDataBinding?: UserDataBinding;

  // Track DEXs for synchronized position notifications
  // Ensures all DEXs send initial data before notifying subscribers
  #expectedDexs: Set<string> = new Set();

  // DEXs the current configuration requires for a complete position snapshot.
  // Unlike #expectedDexs, subscription failures do not remove entries here.
  #positionSnapshotDexs: Set<string> = new Set();

  // DEXs the current configuration subscribes for account state. Subscription
  // failures do not remove entries, so a DEX that never published is reported
  // as unavailable instead of silently left out of the totals.
  #accountSnapshotDexs: Set<string> = new Set();

  // Identity of each DEX's currently configured membership. Removing and
  // re-adding a DEX must not reopen its already-retired callbacks.
  readonly #userDataDexBindings = new Map<string, object>();

  #initializedDexs: Set<string> = new Set();

  // Subscriber collections
  readonly #priceSubscribers = new Map<
    string,
    Set<(prices: PriceUpdate[]) => void>
  >();

  readonly #positionSubscribers = new Set<(positions: Position[]) => void>();

  // Order fill subscribers keyed by accountId (normalized: undefined -> 'default')
  readonly #orderFillSubscribers = new Map<
    string,
    Set<(fills: OrderFill[], isSnapshot?: boolean) => void>
  >();

  readonly #orderSubscribers = new Set<(orders: Order[]) => void>();

  // TWAP subscribers keyed by accountId (normalized: undefined -> 'default')
  readonly #twapOrderSubscribers = new Map<
    string,
    Set<(twapOrders: TwapOrder[], isSnapshot?: boolean) => void>
  >();

  readonly #accountSubscribers = new Set<AccountSubscriber>();

  // Track which subscribers want market data
  readonly #marketDataSubscribers = new Map<
    string,
    Set<(prices: PriceUpdate[]) => void>
  >();

  // Track which subscribers want top-of-book (best bid/ask) data
  readonly #orderBookSubscribers = new Map<
    string,
    Set<(prices: PriceUpdate[]) => void>
  >();

  // Global singleton subscriptions
  #globalAllMidsSubscription?: ISubscription;

  #globalAllMidsPromise?: Promise<void>; // Track in-progress subscription

  // fastAssetCtxs (TAT-3387): single global feed (no per-DEX param) that owns
  // the latency-sensitive mark/mid price path at HyperLiquid's fast (~5s)
  // cadence, now that the public assetCtxs feed has been slowed down.
  #globalFastAssetCtxsSubscription?: ISubscription;

  #globalFastAssetCtxsPromise?: Promise<void>; // Track in-progress subscription

  // Coins with a usable price (midPx/markPx) from any fastAssetCtxs event
  // (snapshot or diff). Once a coin appears here, the per-DEX assetCtxs
  // handler stops writing its price into #cachedPriceData, since
  // fastAssetCtxs is the fresher/authoritative source for that coin going
  // forward. A coin is only added once fastAssetCtxs has actually supplied a
  // usable price for it (not merely appeared in a message with a null/absent
  // price), so ownership is never claimed without a fast price backing it —
  // otherwise assetCtxs, the coin's only remaining price source, would be
  // suppressed with nothing to fall back on. Cleared on clearAll() and when
  // the fastAssetCtxs subscription is re-established after a reconnect, so
  // assetCtxs can serve prices again until a fresh snapshot arrives.
  readonly #fastAssetCtxsCoins = new Set<string>();

  readonly #globalActiveAssetSubscriptions = new Map<string, ISubscription>();

  // This client's leverage writes per `user|coin`. While one is in flight, or
  // until a frame received after the last answer reports its setting, frames
  // may predate the venue's state, so the live reader serves no leverage.
  readonly #activeAssetLeverageWrites = new Map<string, LeverageWriteState>();

  // Per-caller activeAssetData streams (available to trade). The service owns
  // them so restoreSubscriptions() can reopen them on a replacement transport
  // and clearAll() can retire pending and open ones.
  readonly #activeAssetDataStreams = new Set<{
    reopen: () => void;
    retire: () => void;
    // Last frame, for margin-mode lock reads on this connection and for
    // replaying to a stream that joins the same venue subscription.
    getLatest: () => ActiveAssetFrame | undefined;
    // True while the last frame is no longer refreshed (the open failed or the
    // SDK dropped it), so it must not be replayed.
    isDropped: () => boolean;
  }>();

  // Track in-progress activeAssetCtx subscription promises to prevent leaks
  // when cleanup fires before the async subscription resolves (#28141)
  readonly #pendingActiveAssetPromises = new Map<
    string,
    Promise<void | undefined>
  >();

  readonly #globalBboSubscriptions = new Map<string, ISubscription>();

  // Track in-progress BBO subscription promises to prevent leaks (#28141)
  readonly #pendingBboPromises = new Map<string, Promise<void | undefined>>();

  // Order fill subscriptions keyed by accountId (normalized: undefined -> 'default')
  readonly #orderFillSubscriptions = new Map<string, ISubscription>();

  // In-flight userFills subscribe calls, so concurrent subscribers / reconnect
  // share one socket open instead of racing two opens onto the same map key.
  readonly #pendingOrderFillSubscriptions = new Map<string, Promise<void>>();

  // Bumped per account by teardown and reconnect so an in-flight open for
  // that account discards its subscription instead of rehydrating a cleared
  // map (same race TWAP already guards; without it live fills can stick to a
  // dead pre-reconnect listener — MetaMask/metamask-extension#47287).
  readonly #orderFillSubscriptionGenerations = new Map<string, number>();

  #orderFillGeneration(normalizedAccountId: string): number {
    return this.#orderFillSubscriptionGenerations.get(normalizedAccountId) ?? 0;
  }

  #bumpOrderFillGeneration(normalizedAccountId: string): void {
    this.#orderFillSubscriptionGenerations.set(
      normalizedAccountId,
      this.#orderFillGeneration(normalizedAccountId) + 1,
    );
  }

  // TWAP subscriptions keyed by accountId (normalized: undefined -> 'default')
  readonly #twapOrderSubscriptions = new Map<string, ISubscription>();

  // In-flight TWAP subscribe calls, so concurrent subscribers share one socket
  readonly #pendingTwapOrderSubscriptions = new Map<string, Promise<void>>();

  // Retained per-account adapters so a reconnect can re-open TWAP sockets
  // without a live caller to supply the venue-shape mapping again.
  readonly #twapOrderAdapters = new Map<string, TwapOrderAdapter>();

  // Slice fills per account and schedule, from the venue's own push.
  readonly #twapSliceFills = new Map<
    string,
    Map<string, Map<string, TwapOrderFill>>
  >();

  // Merged TWAP state per account. The venue sends a snapshot then deltas, so
  // the full set the public callback promises is accumulated here.
  readonly #cachedTwapOrders = new Map<string, Map<string, TwapOrder>>();

  // Wallet and connection epoch of the snapshot each TWAP cache entry was
  // built from, so a read can tell whether the cache is the live set.
  readonly #cachedTwapOrderSources = new Map<
    string,
    { userAddress: string; epoch: number }
  >();

  // Bumped per account by teardown and reconnect so an in-flight open for
  // that account discards its subscription instead of rehydrating a cleared
  // map. Keyed rather than global: every other TWAP map is per-account, so a
  // single scalar would let one account's teardown discard another's open.
  readonly #twapOrderSubscriptionGenerations = new Map<string, number>();

  #twapOrderGeneration(normalizedAccountId: string): number {
    return this.#twapOrderSubscriptionGenerations.get(normalizedAccountId) ?? 0;
  }

  #bumpTwapOrderGeneration(normalizedAccountId: string): void {
    this.#twapOrderSubscriptionGenerations.set(
      normalizedAccountId,
      this.#twapOrderGeneration(normalizedAccountId) + 1,
    );
  }

  readonly #spotStateSubscriptions = new Map<string, ISubscription>();

  readonly #spotStateSubscriptionPromises = new Map<string, Promise<void>>();

  // Bumped on cleanup so in-flight #ensureSpotStateSubscription
  // continuations discard their subscription instead of rehydrating
  // #spotStateSubscriptions after clearAll/cleanupSharedWebData3.
  #spotStateSubscriptionGeneration = 0;

  readonly #symbolSubscriberCounts = new Map<string, number>();

  readonly #dexSubscriberCounts = new Map<string, number>(); // Track subscribers per DEX for assetCtxs

  // Shared webData3 subscription for account mode and open-interest caps.
  readonly #webData3Subscriptions = new Map<string, ISubscription>(); // Key: dex name ('' for main)

  #webData3SubscriptionPromise?: Promise<void>;

  #positionSubscriberCount = 0;

  #orderSubscriberCount = 0;

  #oiCapSubscriberCount = 0;

  // Multi-DEX data caches
  readonly #dexPositionsCache = new Map<string, Position[]>(); // Per-DEX positions

  // Connection epoch that produced each DEX's cached positions.
  //
  // `#dexPositionsCache` is not cleared on resubscribe, so its keys outlive a
  // reconnect and say nothing about freshness. `#initializedDexs` is reset, but
  // the openOrders handler also adds to it while only re-decorating already
  // cached positions with TP/SL — it never delivers size or side — so a DEX can
  // be "initialized" with pre-reconnect position data.
  //
  // Stamping each slice with the epoch of the `clearinghouseState` payload that
  // produced it makes staleness self-evident: the getters compare against the
  // live epoch, so a slice from a previous connection stops matching without any
  // explicit invalidation step to place at the right lifecycle point. That also
  // covers SDK-internal automatic reconnects, which fire no callback here, and
  // leaves a same-epoch webData3 retry untouched because the epoch has not moved.
  readonly #dexOrdersEpoch = new Map<string, number>();

  readonly #dexPositionsEpoch = new Map<string, number>();

  readonly #dexOrdersCache = new Map<string, Order[]>(); // Per-DEX orders

  readonly #dexRawOrdersCache = new Map<string, FrontendOpenOrdersResponse>();

  readonly #dexAccountCache = new Map<string, AccountState>(); // Per-DEX account state

  #cachedSpotState: SpotClearinghouseStateResponse | null = null;
  #crossMarginSpot: { binding: UserDataBinding; epoch: number } | null = null;

  #streamedAbstraction: {
    binding: UserDataBinding;
    epoch: number;
    mode: HyperLiquidAbstractionMode;
  } | null = null;

  // Account slices from before a mode change can belong to a different pool.
  readonly #crossMarginAccountDexs = new Set<string>();

  #abstractionModeRevision = 0;

  // HL abstraction mode (Unified / Standard / Portfolio / DEX-abstraction).
  // Gates spot→perps folding in addSpotBalanceToAccountState. Keyed by user
  // address so an in-flight refresh or late response for one wallet cannot
  // overwrite another wallet's fold semantics after an account switch.
  readonly #abstractionModeByUser = new Map<
    string,
    HyperLiquidAbstractionMode
  >();

  // Timestamp of the last successful WS-driven userAbstraction refresh per
  // user. This throttle intentionally does not count the initial bootstrap
  // fetch so the first spot tick after app launch can still detect an HL-web
  // mode flip immediately.
  readonly #abstractionModeLastWsRefreshAtByUser = new Map<string, number>();

  // In-flight promises for WS-triggered refreshes, keyed by user so concurrent
  // ticks for the same wallet share one fetch while account switches can start
  // their own refresh immediately.
  readonly #abstractionModeInflightByUser = new Map<string, Promise<void>>();

  #cachedSpotStateUserAddress: string | null = null;

  #spotStatePromise?: Promise<void>;

  #spotStatePromiseUserAddress?: string;

  // Invalidate in-flight spot reads on cleanup, mode changes, new reads,
  // and WebSocket spot updates.
  #spotStateGeneration = 0;

  #cachedPositions: Position[] | null = null; // Aggregated positions

  #cachedOrders: Order[] | null = null; // Aggregated orders

  #ordersCacheInitialized = false; // Track if orders cache has received WebSocket data

  #positionsCacheInitialized = false; // Track if positions cache has received WebSocket data

  // OI Cap tracking (from webData3.perpDexStates[].perpsAtOpenInterestCap)
  readonly #oiCapSubscribers = new Set<(caps: string[]) => void>();

  #cachedOICaps: string[] = [];

  #cachedOICapsHash = '';

  #oiCapsCacheInitialized = false;

  // Global price data cache
  #cachedPriceData: Map<string, PriceUpdate> | null = null;

  // Raw allMids WS snapshots keyed by DEX ('' for main DEX)
  readonly #allMidsSnapshots = new Map<string, Record<string, string>>();

  // Fills cache for cache-first pattern (similar to price caching)
  #cachedFills: OrderFill[] | null = null;

  #fillsCacheInitialized = false;

  // HIP-3: assetCtxs subscriptions for multi-DEX market data
  readonly #assetCtxsSubscriptions = new Map<string, ISubscription>(); // Key: dex name ('' for main)

  readonly #dexAssetCtxsCache = new Map<string, AssetCtxsWsEvent['ctxs']>(); // Per-DEX asset contexts

  readonly #assetCtxsSubscriptionPromises = new Map<string, Promise<void>>(); // Track in-progress subscriptions

  readonly #dexAllMidsSubscriptions = new Map<string, ISubscription>();

  readonly #dexAllMidsSubscriptionPromises = new Map<string, Promise<void>>();

  readonly #clearinghouseStateSubscriptions = new Map<string, ISubscription>(); // Key: dex name ('' for main)

  readonly #openOrdersSubscriptions = new Map<string, ISubscription>(); // Key: dex name ('' for main)

  // Pending subscription promises to prevent race conditions
  // When multiple calls to ensure*Subscription happen concurrently, this ensures
  // only one subscription is created per DEX (others wait for the pending promise)
  readonly #pendingClearinghouseSubscriptions = new Map<
    string,
    Promise<void>
  >();

  readonly #pendingOpenOrdersSubscriptions = new Map<string, Promise<void>>();

  // One user-wide orderUpdates subscription (all DEXs) on the shared
  // subscription client. Its frames correct the throttled per-DEX openOrders
  // snapshots, which stay the authoritative order list.
  #orderUpdatesSubscription?: ISubscription;

  #orderUpdatesSubscriptionPromise?: Promise<void>;

  // One user-wide userFills subscription (all DEXs) on the shared subscription
  // client so live partial fills immediately update open-order remaining sizes
  // and arm position-cache invalidation even when Hyperliquid does not emit an
  // intervening `orderUpdates` frame.
  #orderReconciliationFillsSubscription?: ISubscription;

  #orderReconciliationFillsSubscriptionPromise?: Promise<void>;

  // Connection epoch for which reconciliation maps (#finalOrderIds,
  // #openOrderOverlays, #reconciledRestingOrders, #dexMaterializedAckOrders,
  // #reconciledFillKeys, #pendingOrderFills)
  // have already been rotated. Reset to undefined on teardown so the next
  // connection starts fresh.
  #reconciliationEpoch?: number;

  // Order ids reported final (filled, cancelled, rejected...) by orderUpdates
  // or fully filled via live userFills,
  // mapped to the connection epoch that reported them. A final status is never
  // undone within the same connection epoch: snapshot rows, ACKs and later
  // frames for these ids are dropped until the connection epoch changes or
  // teardown runs, because no frame proves a delayed snapshot can no longer
  // arrive on the same connection.
  readonly #finalOrderIds = new Map<number, number>();

  // Per open order id: the smallest remaining size seen for its order version
  // (`origSz`) from either the stream or a snapshot (`sz`), the fill baseline
  // remaining size (`fillBaselineSz`) and cumulative deduplicated live fill
  // size (`liveFilledSz`) used to derive remaining size from live `userFills`
  // without double-decrementing when `orderUpdates` or snapshots also arrive,
  // the smallest remaining size seen from `orderUpdates` / fills independently
  // of snapshots (`streamSz`, used to detect partial-fill position sync even
  // when a smaller snapshot arrived first), the latest streamed
  // statusTimestamp, the connection epoch that recorded it, and whether a
  // snapshot in that epoch has already listed it. Fills only shrink an order,
  // so a delayed snapshot or frame on the same connection cannot raise the
  // size again. Released when the connection epoch changes, once a snapshot of
  // its DEX received ORDER_RECONCILIATION_TTL_MS or more after the order was
  // last seen no longer lists it, or when its DEX is retired.
  readonly #openOrderOverlays = new Map<
    number,
    {
      dex: string;
      sz: string;
      origSz: string;
      fillBaselineSz: string;
      liveFilledSz: string;
      streamSz?: string;
      statusTimestamp?: number;
      seenAt: number;
      epoch: number;
      seenInSnapshot: boolean;
    }
  >();

  // Deduplicated live `userFills` identities already applied to open-order
  // reconciliation in the active connection epoch (FIFO-bounded).
  readonly #reconciledFillKeys = new Map<string, number>();

  // Cumulative live `userFills` size per order id for fills that arrived
  // before the order had an `#openOrderOverlays` entry in the active
  // connection epoch (e.g. pre-ACK or pre-snapshot fills). Consumed when the
  // order first appears in a snapshot, resting ACK, or `orderUpdates` frame.
  readonly #pendingOrderFills = new Map<
    number,
    { dex: string; filledSz: string; seenAt: number; epoch: number }
  >();

  // The last openOrders snapshot per DEX as the venue sent it. Corrections are
  // always applied to this list, never to an already corrected one.
  readonly #dexVenueOrders = new Map<string, FrontendOpenOrdersResponse>();

  // Resting orders this client placed, inserted from the exchange ACK and kept
  // until a snapshot carries them, they turn final, the connection changes or
  // ORDER_RECONCILIATION_TTL_MS passes.
  readonly #reconciledRestingOrders = new Map<
    number,
    { dex: string; order: FrontendOrder; recordedAt: number; epoch: number }
  >();

  // Per-DEX ACK-only order ids currently materialized into `#dexOrdersCache` /
  // `#dexRawOrdersCache` / `#cachedOrders`, tagged with their connection epoch
  // so epoch rotation strips provisional rows before the next snapshot arrives
  // and `includeSnapshotStatus: true` complete-order subscribers exclude them
  // until a venue `openOrders` snapshot confirms them.
  readonly #dexMaterializedAckOrders = new Map<
    string,
    { epoch: number; oids: Set<number>; orderIds: Set<string> }
  >();

  // Per-DEX connection epoch and newest fill venue timestamp in which
  // `orderUpdates` reported a full or partial fill and `clearinghouseState`
  // has not yet delivered a frame at or after that fill timestamp.
  // While set for the live epoch, `getCachedPositionsForDex` and
  // `getFreshPositionsForAllDexs` return null so callers such as
  // `#readMarginModeLock` and `closePositions({ closeAll: true })` do not rely
  // on a stale pre-fill position slice.
  readonly #dexPendingFillPositionSync = new Map<
    string,
    { epoch: number; fillTimestamp: number }
  >();

  // Per-DEX monotonic venue timestamp floor for `clearinghouseState` frames in
  // the active connection epoch. Raised by accepted `clearinghouseState` frames
  // with a positive venue `time` and by fills reported on `orderUpdates`; any
  // subsequent `clearinghouseState` frame in the same epoch that is older than
  // the floor or lacks a valid venue timestamp is ignored before mutating
  // actionable position/account caches.
  readonly #dexClearinghouseTimeFloor = new Map<
    string,
    { epoch: number; time: number }
  >();

  // Per-DEX venue timestamp of the last accepted `clearinghouseState` frame in
  // the active connection epoch. Kept separate from `#dexClearinghouseTimeFloor`
  // (which fills can also advance) so a fill whose `statusTimestamp` is already
  // covered by an accepted snapshot does not needlessly arm
  // `#dexPendingFillPositionSync`.
  readonly #dexAcceptedClearinghouseTime = new Map<
    string,
    { epoch: number; time: number }
  >();

  // Meta cache per DEX - populated by metaAndAssetCtxs, used by createAssetCtxsSubscription
  // This avoids redundant meta() API calls since metaAndAssetCtxs already returns meta data
  readonly #dexMetaCache = new Map<
    string,
    {
      universe: {
        name: string;
        szDecimals: number;
        maxLeverage: number;
        isDelisted?: boolean;
      }[];
    }
  >();

  // Order book data cache
  readonly #orderBookCache = new Map<
    string,
    {
      bestBid?: string;
      bestAsk?: string;
      spread?: string;
      lastUpdated: number;
    }
  >();

  // Market data caching for multi-channel consolidation
  readonly #marketDataCache = new Map<
    string,
    {
      prevDayPx?: number;
      funding?: number;
      openInterest?: number;
      volume24h?: number;
      // Venue oracle (`oraclePx`) and mark (`markPx`) prices, kept as the
      // venue's decimal strings.
      oraclePrice?: string;
      markPrice?: string;
      lastUpdated: number;
      // Fast-stream price from activeAssetCtx (midPx preferred, markPx fallback).
      // Populated only for symbols with includeMarketData: true subscriptions.
      // #notifyAllPriceSubscribers projects this onto the allMids baseline for
      // focused (includeMarketData: true) subscribers only; list subscribers
      // always receive the raw allMids price.
      activeAssetCtxPrice?: number;
      // Timestamp of the last activeAssetCtx price update.
      // Used by #notifyAllPriceSubscribers and #projectPriceUpdate for staleness checks.
      priceLastUpdated?: number;
    }
  >();

  // Stale threshold for the fast-stream price preference. If the last
  // activeAssetCtx price update is older than this, the allMids baseline is
  // used for focused subscribers.
  static readonly #activeAssetCtxPriceTtlMs = 10_000;

  // Flag to suppress error logging during intentional disconnect
  // Set in clearAll() and never reset (service instance is discarded after disconnect)
  #isClearing = false;

  readonly #restoreRetryTimeouts = new Map<
    string,
    ReturnType<typeof setTimeout>
  >();

  // Platform dependencies for logging
  readonly #deps: PerpsPlatformDependencies;

  /** Sockets that keep one coin's books of different precision apart. */
  readonly #orderBookTransports = new OrderBookTransportPool();

  // When a `hybridDepth` book last closed, to tell a replacement from a cold
  // start.
  #hybridOrderBookClosedAt: number | undefined;

  /** Readers told when the venue's markets changed. */
  readonly #marketChangeSubscribers = new Set<() => void>();

  /** A market changed while no market change reader was there. */
  #hasUnseenMarketChange = false;

  /** DEXs whose `assetCtxs` feed the market change readers hold open. */
  readonly #marketChangeDexs = new Set<string>();

  /** The markets each DEX's `assetCtxs` frames have shown. */
  readonly #marketDetectors = new Map<string, MarketChangeDetector>();

  /** Error handlers of the open subscriptions, by the venue feed they read. */
  readonly #errorHandlers = new Map<string, Set<(error: Error) => void>>();

  #stopConnectionEpochWatch?: () => void;

  constructor(
    clientService: HyperLiquidClientService,
    walletService: SubscriptionWallet,
    platformDependencies: PerpsPlatformDependencies,
    hip3Enabled?: boolean,
    enabledDexs?: string[],
    allowlistMarkets?: string[],
    blocklistMarkets?: string[],
    priceDeviationLimit?: number,
    discoverEnabledDexs?: () => Promise<string[]>,
  ) {
    this.#clientService = clientService;
    this.#walletService = walletService;
    this.#deps = platformDependencies;
    this.#hip3Enabled = hip3Enabled ?? false;
    this.#enabledDexs = enabledDexs ?? [];
    this.#discoveredDexNames = enabledDexs ?? [];
    this.#dexDiscoveryComplete =
      !this.#hip3Enabled || this.#enabledDexs.length > 0;
    this.#allowlistMarkets = allowlistMarkets ?? [];
    this.#blocklistMarkets = blocklistMarkets ?? [];
    this.#priceDeviationLimit =
      priceDeviationLimit ?? HYPERLIQUID_CONFIG.OraclePriceDeviationLimit;
    this.#discoverEnabledDexs = discoverEnabledDexs;
  }

  #ensureConnectionEpochWatch(): void {
    if (this.#stopConnectionEpochWatch) {
      return;
    }
    this.#stopConnectionEpochWatch =
      this.#clientService.subscribeToConnectionEpoch?.((epoch) => {
        this.#handleConnectionEpochChange(epoch);
      });
  }

  #clearConnectionEpochWatch(): void {
    this.#stopConnectionEpochWatch?.();
    this.#stopConnectionEpochWatch = undefined;
  }

  /**
   * Conditionally log an error to Sentry, suppressing during intentional disconnect.
   * When `clearAll()` is called, pending subscription promises reject with
   * `WebSocketRequestError` — these are expected and must not pollute Sentry.
   *
   * @param error - The error to log
   * @param context - Sentry context from #getErrorContext()
   */
  #logErrorUnlessClearing(
    error: Error,
    context: Parameters<PerpsLogger['error']>[1],
  ): void {
    if (this.#isClearing) {
      return;
    }
    if (this.#isTransientSdkError(error)) {
      // Expected SDK lifecycle: reconnect churn, intentional terminations, or
      // request-side aborts. Forwarding these to Sentry pollutes the error
      // budget with handled events the SDK already recovers from. Keep them
      // visible locally via debugLogger for diagnosis.
      this.#deps.debugLogger.log(
        `[Perps transient SDK error] ${(context?.context?.data?.method as string) ?? 'unknown'}: ${error.message}`,
      );
      return;
    }
    this.#deps.logger.error(error, context);
  }

  /**
   * Detects transient SDK errors that are part of normal WebSocket / HTTP
   * lifecycle and should not surface to Sentry. The Hyperliquid SDK
   * (`@nktkas/hyperliquid`) and its `@nktkas/rews` v2 transport surface several
   * error classes that are caught and recovered automatically by the SDK or
   * by our own teardown paths.
   *
   * Returns true for `WebSocketRequestError` (rews queue rejection on close),
   * `ReconnectingWebSocketError` (rews v2 lifecycle: RECONNECTION_LIMIT,
   * TERMINATED_BY_USER, UNKNOWN_ERROR — v1 silently hung), `TimeoutError`
   * with "Signal timed out" message (AbortSignal.timeout shim firing inside
   * the SDK transport as designed), and reconnect-churn fallbacks (unknown
   * or undefined errors while in Connecting / Disconnected states).
   *
   * Used both to drop these from Sentry (`#logErrorUnlessClearing`) and to
   * decide whether to retry on the assetCtxs subscription path.
   *
   * @param error - The error thrown by the SDK or rews transport.
   * @returns True if the error is part of normal SDK lifecycle and should
   * be downgraded from Sentry capture to debug logging.
   */
  #isTransientSdkError(error: unknown): boolean {
    const ensuredError = ensureError(
      error,
      'HyperLiquidSubscriptionService.isTransientSdkError',
    );
    const connectionState = this.#clientService.getConnectionState?.();
    const messageParts = [
      ensuredError.message,
      error instanceof Error ? error.name : '',
      typeof error === 'string' ? error : '',
      String(error),
    ]
      .join(' ')
      .toLowerCase();
    const isReconnectChurn =
      connectionState === WebSocketConnectionState.Connecting ||
      connectionState === WebSocketConnectionState.Disconnected;

    return (
      messageParts.includes('websocketrequesterror') ||
      messageParts.includes('unknown error while making a websocket request') ||
      messageParts.includes('reconnectingwebsocketerror') ||
      (messageParts.includes('timeouterror') &&
        messageParts.includes('signal timed out')) ||
      (isReconnectChurn &&
        (messageParts.includes('unknown error (no details provided)') ||
          messageParts.includes('undefined')))
    );
  }

  /**
   * Retry one account's TWAP subscription after a failed restoration.
   *
   * Mirrors `#scheduleRestoreRetry`: a single deferred attempt, skipped while
   * clearing or when one is already pending for that account.
   *
   * @param normalizedAccountId - Account key ('default' when unset).
   */
  #scheduleTwapRestoreRetry(normalizedAccountId: string): void {
    const retryKey = `twapOrders:${normalizedAccountId}`;
    if (this.#isClearing || this.#restoreRetryTimeouts.has(retryKey)) {
      return;
    }

    const timeoutId = setTimeout(() => {
      this.#restoreRetryTimeouts.delete(retryKey);
      const adapt = this.#twapOrderAdapters.get(normalizedAccountId);
      const subscribers = this.#twapOrderSubscribers.get(normalizedAccountId);
      if (!adapt || !subscribers || subscribers.size === 0) {
        return;
      }
      const accountId =
        normalizedAccountId === 'default'
          ? undefined
          : (normalizedAccountId as CaipAccountId);

      this.#ensureTwapOrderSubscription(accountId, adapt).catch((error) => {
        this.#reportFeedError(retryKey, 'restoreSubscriptions.retry', error, {
          accountId: normalizedAccountId,
          kind: 'twapOrders',
        });
      });
    }, 1000);

    this.#restoreRetryTimeouts.set(retryKey, timeoutId);
  }

  #scheduleRestoreRetry(dex: string, kind: 'assetCtxs' | 'allMids'): void {
    const retryKey = `${kind}:${dex}`;
    if (this.#isClearing || this.#restoreRetryTimeouts.has(retryKey)) {
      return;
    }

    const timeoutId = setTimeout(() => {
      this.#restoreRetryTimeouts.delete(retryKey);
      const retryPromise =
        kind === 'assetCtxs'
          ? this.#ensureAssetCtxsSubscription(dex, {
              incrementRefCount: false,
            })
          : this.#ensureDexAllMidsSubscription(dex);

      retryPromise.catch((error) => {
        this.#reportFeedError(
          `prices:dex:${dex}`,
          'restoreSubscriptions.retry',
          error,
          { dex, kind },
        );
      });
    }, 1000);

    this.#restoreRetryTimeouts.set(retryKey, timeoutId);
  }

  /**
   * Get error context for logging with searchable tags and context.
   * Enables Sentry dashboard filtering by feature, provider, and network.
   *
   * @param method - The method name where the error occurred
   * @param extra - Optional additional context fields (merged into searchable context.data)
   * @returns Error options with tags (searchable) and context (searchable)
   * @private
   */
  #getErrorContext(
    method: string,
    extra?: Record<string, unknown>,
  ): PerpsLoggerOptions {
    return createPerpsErrorContext({
      contextName: 'HyperLiquidSubscriptionService',
      method,
      provider: 'hyperliquid',
      network: this.#clientService.isTestnetMode() ? 'testnet' : 'mainnet',
      errorTags: {
        operation: PERPS_ERROR_OPERATION.ConnectionManagement,
        component: PERPS_ERROR_COMPONENT.ConnectionManager,
        action: PERPS_ERROR_ACTION.ConnectionConnection,
      },
      data: extra,
    });
  }

  /**
   * Check if a DEX is enabled in our configuration
   * Used to filter webData3 callback data to only process DEXs we care about
   *
   * @param dex - DEX name (null for main DEX, string for HIP-3)
   * @returns true if this DEX should be processed
   */
  #isDexEnabled(dex: string | null): boolean {
    if (dex === null) {
      return true; // Main DEX always enabled
    }
    if (!this.#hip3Enabled) {
      return false; // HIP-3 disabled entirely
    }
    return this.#enabledDexs.includes(dex);
  }

  /**
   * Populate DEX meta cache with pre-fetched meta data
   * Called by Provider after buildAssetMapping to share cached meta,
   * avoiding redundant metaAndAssetCtxs/meta API calls during subscription setup
   *
   * @param dex - DEX key ('' for main DEX, 'xyz'/'flx'/etc for HIP-3)
   * @param meta - Meta response containing universe data
   * @param meta.universe - The array of asset universe entries from the meta response.
   */
  public setDexMetaCache(
    dex: string,
    meta: {
      universe: {
        name: string;
        szDecimals: number;
        maxLeverage: number;
        isDelisted?: boolean;
      }[];
    },
  ): void {
    this.#dexMetaCache.set(dex, meta);
    this.#deps.debugLogger.log(
      '[SubscriptionService] DEX meta cache populated',
      {
        dex: dex || 'main',
        universeSize: meta.universe.length,
      },
    );
  }

  /**
   * Cache asset contexts for a specific DEX from API response
   * This allows buildAssetMapping() to populate cache for getMarketDataWithPrices() to use
   *
   * @param dex - DEX name ('' for main perps)
   * @param assetCtxs - Asset contexts from metaAndAssetCtxs response
   */
  public setDexAssetCtxsCache(
    dex: string,
    assetCtxs: AssetCtxsWsEvent['ctxs'],
  ): void {
    this.#dexAssetCtxsCache.set(dex, assetCtxs);
    this.#deps.debugLogger.log(
      '[SubscriptionService] DEX assetCtxs cache populated',
      {
        dex: dex || 'main',
        ctxsCount: assetCtxs.length,
      },
    );
  }

  /**
   * Get cached assetCtxs for a DEX
   * Returns the cached asset contexts from WebSocket subscription if available
   *
   * @param dex - DEX key ('' for main DEX, 'xyz'/'flx'/etc for HIP-3)
   * @returns Array of asset contexts or undefined if not cached
   */
  public getDexAssetCtxsCache(
    dex: string,
  ): AssetCtxsWsEvent['ctxs'] | undefined {
    return this.#dexAssetCtxsCache.get(dex);
  }

  /**
   * Wait for DEX discovery to complete (with timeout)
   * Used when HIP-3 is enabled but enabledDexs hasn't been populated yet.
   * This allows subscriptions to wait for DEX discovery before creating per-DEX subscriptions.
   *
   * @returns A promise that settles when discovery finishes or times out.
   */
  async #waitForDexDiscovery(): Promise<void> {
    this.#dexDiscoveryPromise ??= new Promise<void>((resolve) => {
      this.#dexDiscoveryResolver = resolve;
    });
    const configured = this.#dexDiscoveryPromise;
    this.#discoverDexsForSubscription();

    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<void>((resolve) => {
      timeoutId = setTimeout(() => {
        this.#deps.debugLogger.log(
          'DEX discovery wait timed out, proceeding with main DEX only',
        );
        resolve();
      }, HYPERLIQUID_CONFIG.DexDiscoveryInitialWaitMs);
    });

    try {
      await Promise.race([configured, timedOut]);
    } finally {
      clearTimeout(timeoutId);
    }
  }

  /** Retry transient discovery failures for the currently subscribed wallet. */
  #discoverDexsForSubscription(): void {
    const binding = this.#userDataBinding;
    if (
      !binding?.address ||
      binding.discoveringDexs ||
      this.#dexDiscoveryComplete ||
      this.#dexDiscoveryRetryTimer !== undefined ||
      !this.#discoverEnabledDexs
    ) {
      return;
    }

    binding.discoveringDexs = true;
    this.#discoverEnabledDexs()
      .then(async (enabledDexs) => {
        if (this.#userDataBinding !== binding || this.#dexDiscoveryComplete) {
          return;
        }
        if (this.#accountSnapshotDexs.size > 0) {
          await this.updateFeatureFlags(
            true,
            enabledDexs,
            this.#allowlistMarkets,
            this.#blocklistMarkets,
          );
        } else {
          this.#enabledDexs = enabledDexs;
          this.#discoveredDexNames = enabledDexs;
          this.#dexDiscoveryComplete = true;
          this.#finishDexDiscoveryWait();
        }
      })
      .finally(() => {
        binding.discoveringDexs = false;
      })
      .catch(() => {
        if (this.#userDataBinding === binding && !this.#dexDiscoveryComplete) {
          this.#dexDiscoveryRetryTimer = setTimeout(() => {
            this.#dexDiscoveryRetryTimer = undefined;
            this.#discoverDexsForSubscription();
          }, HYPERLIQUID_CONFIG.DexDiscoveryRetryDelayMs);
        }
      });
  }

  #finishDexDiscoveryWait(): void {
    this.#dexDiscoveryResolver?.();
    this.#dexDiscoveryPromise = null;
    this.#dexDiscoveryResolver = null;
    clearTimeout(this.#dexDiscoveryRetryTimer);
    this.#dexDiscoveryRetryTimer = undefined;
  }

  /**
   * Update feature flags for HIP-3 support
   * Called when provider configuration changes at runtime
   * Note: Market filtering is NOT applied in subscription service - only in Provider
   *
   * @param hip3Enabled - Whether HIP-3 multi-DEX support is enabled.
   * @param enabledDexs - The array of enabled DEX identifiers.
   * @param allowlistMarkets - The array of allowed market patterns.
   * @param blocklistMarkets - The array of blocked market patterns.
   * @param dexDiscoveryComplete - Whether the DEX list came from a valid discovery response.
   */
  public async updateFeatureFlags(
    hip3Enabled: boolean,
    enabledDexs: string[],
    allowlistMarkets: string[],
    blocklistMarkets: string[],
    dexDiscoveryComplete: boolean = true,
  ): Promise<void> {
    const previousEnabledDexs = [...this.#enabledDexs];
    const previousAllowlistMarkets = [...this.#allowlistMarkets];
    const previousBlocklistMarkets = [...this.#blocklistMarkets];
    const previousHip3Enabled = this.#hip3Enabled;
    const userDataBinding = this.#userDataBinding;

    this.#hip3Enabled = hip3Enabled;
    this.#dexDiscoveryComplete = !hip3Enabled || dexDiscoveryComplete;
    this.#enabledDexs = enabledDexs;
    this.#allowlistMarkets = allowlistMarkets;
    this.#blocklistMarkets = blocklistMarkets;
    this.#discoveredDexNames = enabledDexs; // Store DEX order for webData3 index mapping
    this.#holdMarketChangeFeeds();
    if (
      previousHip3Enabled !== hip3Enabled ||
      previousEnabledDexs.join() !== enabledDexs.join()
    ) {
      this.#notifyMarketChange();
    }

    // A complete position snapshot must follow the current configuration, not
    // the DEX set that happened to exist when subscriptions first started. Add
    // new DEXs before creating their subscriptions so all-DEX reads fail closed
    // until each one publishes on the current connection. Removing or disabling
    // a DEX removes it from the required set immediately.
    this.#positionSnapshotDexs = this.#dexDiscoveryComplete
      ? new Set(hip3Enabled ? ['', ...enabledDexs] : [''])
      : new Set();

    // Account completeness follows the configuration too, once user-data
    // subscriptions exist: a newly enabled DEX is unavailable until it
    // publishes (or for as long as its subscription fails), and subscribers
    // learn that before the async subscription work below.
    if (this.#accountSnapshotDexs.size > 0) {
      const previousDexs = this.#accountSnapshotDexs;
      this.#setAccountSnapshotDexs(hip3Enabled ? ['', ...enabledDexs] : ['']);
      for (const dex of previousDexs) {
        if (!this.#accountSnapshotDexs.has(dex)) {
          this.#userDataDexBindings.delete(dex);
          this.#dexAccountCache.delete(dex);
          this.#dexPositionsCache.delete(dex);
          this.#dexOrdersCache.delete(dex);
          this.#dexRawOrdersCache.delete(dex);
          this.#dexVenueOrders.delete(dex);
          this.#forgetDexReconciliation(dex);
          this.#dexPositionsEpoch.delete(dex);
          this.#dexOrdersEpoch.delete(dex);
          this.#expectedDexs.delete(dex);
          this.#initializedDexs.delete(dex);
          this.#retireDexSubscription(
            dex,
            this.#clearinghouseStateSubscriptions,
            this.#pendingClearinghouseSubscriptions,
          );
          this.#retireDexSubscription(
            dex,
            this.#openOrdersSubscriptions,
            this.#pendingOpenOrdersSubscriptions,
          );
        }
      }
      this.#aggregateAndNotifySubscribers();
    }

    // A validated empty DEX list completes discovery too.
    if (this.#dexDiscoveryComplete) {
      this.#finishDexDiscoveryWait();
    } else if (this.#accountSnapshotDexs.size > 0) {
      this.#discoverDexsForSubscription();
    }

    this.#deps.debugLogger.log('Feature flags updated:', {
      previousHip3Enabled,
      hip3Enabled,
      previousEnabledDexs,
      enabledDexs,
      previousAllowlistMarkets,
      allowlistMarkets,
      previousBlocklistMarkets,
      blocklistMarkets,
    });

    // If equity was just enabled or new DEXs were added
    const newDexs = enabledDexs.filter(
      (dex) =>
        !previousEnabledDexs.includes(dex) ||
        (hip3Enabled && !previousHip3Enabled),
    );
    if (newDexs.length > 0) {
      this.#deps.debugLogger.log(
        'Establishing subscriptions for new DEXs:',
        newDexs,
      );

      // Establish assetCtxs subscriptions for new DEXs (for market data)
      const hasMarketDataSubscribers = this.#marketDataSubscribers.size > 0;
      if (hasMarketDataSubscribers) {
        await Promise.all(
          newDexs.map(async (dex) => {
            try {
              await this.#ensureAssetCtxsSubscription(dex);
            } catch (error) {
              this.#releaseAssetCtxsHold(dex);
              this.#logErrorUnlessClearing(
                ensureError(
                  error,
                  'HyperLiquidSubscriptionService.updateFeatureFlags',
                ),
                this.#getErrorContext(
                  'updateFeatureFlags.ensureAssetCtxsSubscription',
                  {
                    dex,
                  },
                ),
              );
            }
          }),
        );
      }

      // Establish clearinghouseState/openOrders subscriptions for new DEXs
      // (needed for positions, orders, and account data when using individual subscriptions)
      const userAddress = userDataBinding?.address;
      if (
        userAddress &&
        this.#userDataBinding === userDataBinding &&
        this.#accountSnapshotDexs.size > 0 &&
        hip3Enabled
      ) {
        await Promise.all(
          newDexs.map(async (dex) => {
            if (!this.#accountSnapshotDexs.has(dex)) {
              return;
            }
            try {
              await this.#ensureClearinghouseStateSubscription(
                userAddress,
                dex,
              );
              if (
                this.#userDataBinding === userDataBinding &&
                this.#accountSnapshotDexs.has(dex)
              ) {
                await this.#ensureOpenOrdersSubscription(userAddress, dex);
              }
              this.#deps.debugLogger.log(
                `Established user data subscriptions for new DEX: ${dex}`,
              );
            } catch (error) {
              this.#logErrorUnlessClearing(
                ensureError(
                  error,
                  'HyperLiquidSubscriptionService.updateFeatureFlags',
                ),
                this.#getErrorContext(
                  'updateFeatureFlags.ensureUserDataSubscription',
                  { dex },
                ),
              );
            }
          }),
        );
      }
    }
  }

  /**
   * Fast hash function for change detection
   * Uses string concatenation of key fields instead of JSON.stringify()
   * Performance: ~100x faster than JSON.stringify() for typical objects
   * Tracks structural changes (coin, size, entryPrice, leverage, TP/SL prices/counts)
   * and value changes (unrealizedPnl, returnOnEquity, liquidationPrice, marginUsed) for live updates
   *
   * @param positions - The array of positions to hash.
   * @returns A hash string representing the current position state.
   */
  #hashPositions(positions: Position[]): string {
    if (!positions || positions.length === 0) {
      return '0';
    }
    return positions
      .map(
        (pos) =>
          `${pos.symbol}:${pos.size}:${pos.entryPrice}:${pos.leverage.value}:${
            pos.takeProfitPrice ?? ''
          }:${pos.stopLossPrice ?? ''}:${pos.takeProfitCount}:${pos.stopLossCount}:${
            pos.unrealizedPnl
          }:${pos.returnOnEquity}:${pos.liquidationPrice ?? ''}:${pos.marginUsed || ''}:${
            pos.displayMarginUsed ?? ''
          }:${
            // Trigger arrays are part of the emitted shape, so a standalone or
            // partial trigger appearing/disappearing has to change the hash —
            // otherwise subscribers never receive the updated arrays.
            hashTriggerOrders(pos.takeProfitOrders)
          }:${hashTriggerOrders(pos.stopLossOrders)}`,
      )
      .join('|');
  }

  #hashOrders(orders: Order[]): string {
    if (!orders || orders.length === 0) {
      return '0';
    }
    return JSON.stringify(
      orders.map((ord) => ({
        orderId: ord.orderId,
        symbol: ord.symbol,
        side: ord.side,
        size: ord.size,
        originalSize: ord.originalSize,
        price: ord.price,
        orderType: ord.orderType,
        detailedOrderType: ord.detailedOrderType,
        status: ord.status,
        triggerPrice: ord.triggerPrice,
        isTrigger: Boolean(ord.isTrigger),
        triggerOrderType: ord.triggerOrderType,
        reduceOnly: Boolean(ord.reduceOnly),
        isPositionTpsl: Boolean(ord.isPositionTpsl),
        isSynthetic: Boolean(ord.isSynthetic),
        parentOrderId: ord.parentOrderId,
        takeProfitOrderId: ord.takeProfitOrderId,
        takeProfitPrice: ord.takeProfitPrice,
        stopLossOrderId: ord.stopLossOrderId,
        stopLossPrice: ord.stopLossPrice,
        strategyGroupId: ord.strategyGroupId,
        timestamp: ord.timestamp,
      })),
    );
  }

  #hashAccountState(account: AccountState): string {
    const summary = account.crossMarginSummary;
    const summaryHash = summary
      ? `${summary.accountValue}:${summary.maintenanceMargin}:${summary.marginUsed}:${summary.notional}`
      : 'none';
    // spotCollateral is part of the published account. Unknown and Standard
    // share the same balances, so leaving it out of the hash drops the
    // notification that turns an unset value into '0'.
    const spotCollateral = account.spotCollateral ?? '';
    // A slice arriving or failing changes completeness even when totals match.
    // JSON keeps the main DEX ('') distinct from a complete account.
    const unavailable = JSON.stringify(account.unavailableSubAccounts ?? null);
    const breakdown = JSON.stringify(account.subAccountBreakdown ?? null);
    return `${account.spendableBalance}:${account.withdrawableBalance}:${account.totalBalance}:${account.marginUsed}:${account.unrealizedPnl}:${account.returnOnEquity}:${spotCollateral}:${account.accountMode ?? ''}:${summaryHash}:${unavailable}:${breakdown}`;
  }

  // Cache hashes to avoid recomputation
  readonly #completePositionSubscribers = new Set<
    (positions: Position[]) => void
  >();
  readonly #completeOrderSubscribers = new Set<(orders: Order[]) => void>();
  #completePositionsHash = '';
  #completeOrdersHash = '';

  #cachedPositionsHash = '';

  #cachedOrdersHash = '';

  #cachedAccountHash = '';

  /**
   * Extract TP/SL from orders and optionally convert raw SDK orders to Order format.
   * DRY helper used by the clearinghouseState and openOrders callbacks.
   *
   * @param orders - Raw SDK orders from WebSocket event
   * @param positions - Current positions for TP/SL matching
   * @param cachedProcessedOrders - Optional pre-processed orders (skips conversion if provided)
   * @param positionSizesAreFresh - Whether the supplied positions can size orders.
   * @param inheritedParentIdByChildId - Optional parent-to-child linkage from
   * the venue snapshot so children of a final parent stay linked until the
   * venue confirms a topology change.
   * @returns Maps for TP/SL prices and counts, plus processed Order array
   */
  #extractTPSLFromOrders(
    orders: FrontendOpenOrdersResponse,
    positions: Position[],
    cachedProcessedOrders?: Order[],
    positionSizesAreFresh = true,
    inheritedParentIdByChildId?: ReadonlyMap<number, number>,
  ): {
    tpslMap: Map<string, { takeProfitPrice?: string; stopLossPrice?: string }>;
    tpslCountMap: Map<
      string,
      { takeProfitCount?: number; stopLossCount?: number }
    >;
    triggerOrderMap: PositionTriggerOrderMap;
    processedOrders: Order[];
  } {
    const tpslMap = new Map<
      string,
      { takeProfitPrice?: string; stopLossPrice?: string }
    >();

    const tpslCountMap = new Map<
      string,
      { takeProfitCount?: number; stopLossCount?: number }
    >();

    // Complete per-symbol trigger order view, including quantity-scoped (partial)
    // TP/SL orders that the scalar tpslMap prices cannot represent.
    const triggerOrderMap: PositionTriggerOrderMap = new Map();

    const addTriggerOrder = (
      symbol: string,
      triggerOrder: PositionTriggerOrder | undefined,
    ): void => {
      if (!triggerOrder) {
        return;
      }

      const existing = triggerOrderMap.get(symbol) ?? {
        takeProfitOrders: [],
        stopLossOrders: [],
      };

      if (triggerOrder.direction === 'take_profit') {
        existing.takeProfitOrders.push(triggerOrder);
      } else {
        existing.stopLossOrders.push(triggerOrder);
      }

      triggerOrderMap.set(symbol, existing);
    };

    // If cached processed orders provided, extract TP/SL from them directly
    if (cachedProcessedOrders) {
      // Hoisted out of the per-order loop: this runs on every order-update tick.
      const positionsBySymbol = new Map(
        positions.map((position) => [position.symbol, position]),
      );

      cachedProcessedOrders.forEach((order) => {
        // Use triggerPrice for TP/SL (trigger condition price), falling back to price
        // This ensures consistency with raw SDK order processing which uses triggerPx
        const tpslPrice = order.triggerPrice ?? order.price;

        // Collected before the position-bound filter below: partial TP/SL orders
        // are standalone (not position-bound) and still belong to this view.
        // A trigger that is another order's child does not — same rule as the
        // REST path in HyperLiquidProvider.getPositions.
        if (order.isTrigger && order.reduceOnly && !order.parentOrderId) {
          addTriggerOrder(
            order.symbol,
            buildPositionTriggerOrderFromOrder({
              order,
              positionSize: positionsBySymbol.get(order.symbol)?.size ?? '0',
              entryPrice: positionsBySymbol.get(order.symbol)?.entryPrice,
            }),
          );
        }

        if (order.isTrigger && tpslPrice) {
          // When UsePositionBoundTpsl is enabled, only position-bound TP/SL orders
          // should be shown on positions — skip normalTpsl children of limit orders
          if (
            TP_SL_CONFIG.UsePositionBoundTpsl &&
            order.isPositionTpsl !== true
          ) {
            return;
          }

          const isTakeProfit = order.detailedOrderType?.includes('Take Profit');
          const isStop = order.detailedOrderType?.includes('Stop');

          const matchingPosition = positions.find(
            (pos) => pos.symbol === order.symbol,
          );

          // Determine TP vs SL classification for count and price updates
          // Use order type first, fallback to price-based detection for ambiguous 'Trigger' types
          let classifiedAsTakeProfit = isTakeProfit;
          let classifiedAsStop = isStop;

          if (!isTakeProfit && !isStop && matchingPosition) {
            // Fallback: determine based on trigger price vs entry price
            // This handles orders with ambiguous type 'Trigger'
            const triggerPrice = parseFloat(tpslPrice);
            const entryPrice = parseFloat(matchingPosition.entryPrice || '0');
            const isLong = parseFloat(matchingPosition.size) > 0;

            if (isLong) {
              if (triggerPrice > entryPrice) {
                classifiedAsTakeProfit = true;
              } else {
                classifiedAsStop = true;
              }
            } else if (triggerPrice < entryPrice) {
              classifiedAsTakeProfit = true;
            } else {
              classifiedAsStop = true;
            }
          }

          const currentTakeProfitCount =
            tpslCountMap.get(order.symbol)?.takeProfitCount ?? 0;
          const currentStopLossCount =
            tpslCountMap.get(order.symbol)?.stopLossCount ?? 0;

          tpslCountMap.set(order.symbol, {
            takeProfitCount: classifiedAsTakeProfit
              ? currentTakeProfitCount + 1
              : currentTakeProfitCount,
            stopLossCount: classifiedAsStop
              ? currentStopLossCount + 1
              : currentStopLossCount,
          });

          if (matchingPosition) {
            const existing = tpslMap.get(order.symbol) ?? {};
            if (classifiedAsTakeProfit) {
              existing.takeProfitPrice = tpslPrice;
            } else if (classifiedAsStop) {
              existing.stopLossPrice = tpslPrice;
            }
            tpslMap.set(order.symbol, existing);
          }
        }
      });

      return {
        tpslMap,
        tpslCountMap,
        triggerOrderMap,
        processedOrders: cachedProcessedOrders,
      };
    }

    // Process raw SDK orders
    const processedOrders: Order[] = [];

    // TP/SL children of a pending parent order are listed both nested under the
    // parent and as top-level entries. Map each child back to its parent so the
    // converted order carries the link and the position trigger view can exclude
    // them: they protect that order, not a position.
    const parentIdByChildId = new Map<number, number>(
      inheritedParentIdByChildId,
    );
    orders.forEach((order) => {
      order.children?.forEach((child) => {
        parentIdByChildId.set(child.oid, order.oid);
      });
    });

    orders.forEach((order) => {
      let position: Position | undefined;
      const positionForCoin = order.triggerPx
        ? positions.find((candidate) => candidate.symbol === order.coin)
        : undefined;
      const canAttachProtection =
        positionSizesAreFresh ||
        !positionForCoin ||
        (order.side === 'A') === Number(positionForCoin.size) > 0;

      const matchPositionToTpsl = (pos: Position): boolean => {
        if (TP_SL_CONFIG.UsePositionBoundTpsl) {
          return (
            pos.symbol === order.coin &&
            order.reduceOnly &&
            order.isPositionTpsl
          );
        }

        return (
          pos.symbol === order.coin &&
          Math.abs(parseFloat(order.sz)) >= Math.abs(parseFloat(pos.size))
        );
      };

      // Process trigger orders for TP/SL extraction.
      if (order.triggerPx && canAttachProtection) {
        const isTakeProfit = order.orderType?.includes('Take Profit');
        const isStop = order.orderType?.includes('Stop');

        const { coin } = order;
        position = positions.find(matchPositionToTpsl);

        // Determine TP vs SL classification for count and price updates
        // Use order type first, fallback to price-based detection for ambiguous 'Trigger' types
        // This matches the cached order processing logic for consistency
        let classifiedAsTakeProfit = isTakeProfit;
        let classifiedAsStop = isStop;

        if (!isTakeProfit && !isStop && position) {
          // Fallback: determine based on trigger price vs entry price
          // This handles orders with ambiguous type 'Trigger'
          const triggerPrice = parseFloat(order.triggerPx);
          const entryPrice = parseFloat(position.entryPrice || '0');
          const isLong = parseFloat(position.size) > 0;

          if (isLong) {
            if (triggerPrice > entryPrice) {
              classifiedAsTakeProfit = true;
            } else {
              classifiedAsStop = true;
            }
          } else if (triggerPrice < entryPrice) {
            classifiedAsTakeProfit = true;
          } else {
            classifiedAsStop = true;
          }
        }

        const currentTakeProfitCount =
          tpslCountMap.get(coin)?.takeProfitCount ?? 0;
        const currentStopLossCount = tpslCountMap.get(coin)?.stopLossCount ?? 0;

        tpslCountMap.set(coin, {
          takeProfitCount: classifiedAsTakeProfit
            ? currentTakeProfitCount + 1
            : currentTakeProfitCount,
          stopLossCount: classifiedAsStop
            ? currentStopLossCount + 1
            : currentStopLossCount,
        });

        if (position) {
          const existing = tpslMap.get(coin) ?? {};

          // Use classified values for price assignment (consistent with count logic)
          if (classifiedAsTakeProfit) {
            existing.takeProfitPrice = order.triggerPx;
          } else if (classifiedAsStop) {
            existing.stopLossPrice = order.triggerPx;
          }

          tpslMap.set(coin, existing);
        }
      }

      // Convert ALL open orders to Order format
      const positionForSize = positionSizesAreFresh
        ? (position ?? positionForCoin)
        : undefined;
      const convertedOrder = adaptOrderFromSDK(order, positionForSize);
      const parentOrderId = parentIdByChildId.get(order.oid);
      if (parentOrderId !== undefined) {
        convertedOrder.parentOrderId = parentOrderId.toString();
      }

      processedOrders.push(convertedOrder);

      if (
        canAttachProtection &&
        convertedOrder.isTrigger &&
        convertedOrder.reduceOnly &&
        !convertedOrder.parentOrderId
      ) {
        addTriggerOrder(
          convertedOrder.symbol,
          buildPositionTriggerOrderFromOrder({
            order: convertedOrder,
            positionSize: (position ?? positionForCoin)?.size ?? '0',
            entryPrice: (position ?? positionForCoin)?.entryPrice,
            positionSizeIsFresh: positionSizesAreFresh,
          }),
        );
      }
    });

    return { tpslMap, tpslCountMap, triggerOrderMap, processedOrders };
  }

  /**
   * Merge TP/SL data into positions
   * DRY helper used by the clearinghouseState and openOrders callbacks
   *
   * @param positions - Base positions without TP/SL
   * @param tpslMap - Map of coin -> TP/SL prices
   * @param tpslCountMap - Map of coin -> TP/SL counts
   * @param triggerOrderMap - Map of coin -> attached trigger orders (including partial TP/SL)
   * @returns Positions enhanced with TP/SL data
   */
  #mergeTPSLIntoPositions(
    positions: Position[],
    tpslMap: Map<string, { takeProfitPrice?: string; stopLossPrice?: string }>,
    tpslCountMap: Map<
      string,
      { takeProfitCount?: number; stopLossCount?: number }
    >,
    triggerOrderMap?: PositionTriggerOrderMap,
  ): Position[] {
    return positions.map((position) => {
      const tpsl = tpslMap.get(position.symbol) ?? {};
      const tpslCount = tpslCountMap.get(position.symbol) ?? {};
      const triggerOrders = triggerOrderMap?.get(position.symbol);
      const takeProfitOrders = triggerOrders?.takeProfitOrders ?? [];
      const stopLossOrders = triggerOrders?.stopLossOrders ?? [];

      return {
        ...position,
        // The scanned prices only ever come from position-bound triggers, so a
        // lone quantity-scoped trigger has to be read off the array instead.
        takeProfitPrice: resolvePositionTriggerSummaryPrice({
          triggerOrders: takeProfitOrders,
          scannedPrice: tpsl.takeProfitPrice,
        }),
        stopLossPrice: resolvePositionTriggerSummaryPrice({
          triggerOrders: stopLossOrders,
          scannedPrice: tpsl.stopLossPrice,
        }),
        // Counts come from the same arrays as the REST path, so both transports
        // report one definition. Orders whose placement type the exchange did
        // not name (HyperLiquid's ambiguous 'Trigger') are absent from both,
        // where the legacy count included them.
        // Keyed on the map, not on this symbol's entry: a symbol with no
        // entry has no triggers, and falling back to the legacy count there
        // would report a count beside an empty array.
        takeProfitCount: triggerOrderMap
          ? takeProfitOrders.length
          : (tpslCount.takeProfitCount ?? 0),
        stopLossCount: triggerOrderMap
          ? stopLossOrders.length
          : (tpslCount.stopLossCount ?? 0),
        takeProfitOrders,
        stopLossOrders,
      };
    });
  }

  #cacheDexAccount(
    dex: string,
    state: ClearinghouseStateWsEvent['clearinghouseState'],
  ): void {
    try {
      const balanceValues = [
        state.marginSummary?.accountValue,
        state.marginSummary?.totalMarginUsed,
        state.withdrawable,
      ];
      const invalidSummary = balanceValues.some(
        (value) => parseFiniteDecimal(value) === null,
      );
      const invalidPosition = state.assetPositions.some(({ position }) =>
        [
          position.unrealizedPnl,
          position.marginUsed,
          position.returnOnEquity,
        ].some((value) => parseFiniteDecimal(value) === null),
      );
      if (invalidSummary || invalidPosition) {
        throw new Error('Invalid Hyperliquid account balance');
      }
      const account = adaptAccountStateFromSDK(state);
      if (
        ![account.unrealizedPnl, account.returnOnEquity].every((value) =>
          Number.isFinite(Number(value)),
        )
      ) {
        throw new Error('Invalid Hyperliquid account calculation');
      }
      this.#dexAccountCache.set(dex, account);
    } catch (error) {
      this.#dexAccountCache.delete(dex);
      this.#deps.debugLogger.log(
        'Ignoring malformed clearinghouse account state',
        { dex, error },
      );
    }
  }

  /**
   * Aggregate account states from all cached DEXs
   * Sums balances and creates per-DEX breakdown for multi-DEX portfolio view
   *
   * @returns Aggregated account state with dexBreakdown field, or undefined
   * while no DEX account state is cached (unknown, not empty).
   * @private
   */
  #aggregateAccountStates(): AccountState | undefined {
    if (!this.#dexDiscoveryComplete) {
      return undefined;
    }
    const freshAccounts = [...this.#dexAccountCache.entries()].filter(([dex]) =>
      this.#isPositionDexFresh(dex),
    );
    const firstDexAccount = freshAccounts[0]?.[1];
    if (!firstDexAccount) {
      return undefined;
    }
    const subAccountBreakdown: Record<
      string,
      {
        spendableBalance: string;
        withdrawableBalance: string;
        totalBalance: string;
      }
    > = {};

    // Collect account states for weighted ROE calculation
    const accountStatesForROE: ReturnOnEquityInput[] = [];

    // Positions and account values are stamped by the same clearinghouse frame.
    freshAccounts.forEach(([currentDex, state]) => {
      const dexKey = currentDex === '' ? 'main' : currentDex;
      subAccountBreakdown[dexKey] = {
        spendableBalance: state.spendableBalance,
        withdrawableBalance: state.withdrawableBalance,
        totalBalance: state.totalBalance,
      };

      // Collect data for weighted ROE calculation
      accountStatesForROE.push({
        unrealizedPnl: state.unrealizedPnl,
        returnOnEquity: state.returnOnEquity,
        marginUsed: state.marginUsed,
      });
    });

    // Use first DEX's account state as base and override aggregated values
    const { crossMarginSummary: _firstDexSummary, ...firstDexBase } =
      firstDexAccount;
    const aggregatedAccountState = aggregateAccountStates(
      freshAccounts.map(([, account]) => account),
    );

    // Calculate weighted returnOnEquity across all DEXs
    const returnOnEquity = calculateWeightedReturnOnEquity(accountStatesForROE);

    // Configured DEXs whose account state has not arrived (late, or the
    // subscription failed): the totals exclude them, so say which.
    const unavailableSubAccounts = Array.from(this.#accountSnapshotDexs).filter(
      (dex) =>
        !this.#dexAccountCache.has(dex) || !this.#isPositionDexFresh(dex),
    );
    const accountMode = this.#getStreamedAccountMode();

    return addSpotBalanceToAccountState(
      {
        ...firstDexBase,
        ...aggregatedAccountState,
        subAccountBreakdown,
        returnOnEquity,
        ...(accountMode !== undefined && { accountMode }),
        ...(unavailableSubAccounts.length > 0 && { unavailableSubAccounts }),
      },
      this.#hasSpotForBoundWallet() ? this.#cachedSpotState : null,
      this.#getSpotBalanceOptions(),
    );
  }

  /**
   * Return the cached HL abstraction mode for the given user address.
   *
   * Returns `null` when the address is unknown or this user has not been
   * fetched yet — callers pass this through `hyperLiquidModeFoldsSpot`,
   * which fail-closes (no fold) when the mode is unresolved.
   *
   * @param userAddress - Current user address; null/empty returns null.
   * @returns Cached abstraction mode when the user matches; otherwise null.
   */
  #getAbstractionModeForUser(
    userAddress?: string | null,
  ): HyperLiquidAbstractionMode | null {
    if (!userAddress) {
      return null;
    }
    return this.#abstractionModeByUser.get(userAddress.toLowerCase()) ?? null;
  }

  #hasSpotForBoundWallet(): boolean {
    const address = this.#userDataBinding?.address;
    return (
      address !== undefined &&
      this.#cachedSpotState !== null &&
      this.#cachedSpotStateUserAddress === address.toLowerCase()
    );
  }

  #getSpotBalanceOptions(): AddSpotBalanceOptions {
    const abstractionMode = this.#getAbstractionModeForUser(
      this.#cachedSpotStateUserAddress,
    );
    return {
      foldIntoCollateral: hyperLiquidModeFoldsSpot(abstractionMode),
      abstractionMode,
    };
  }

  /**
   * Return the cached HL abstraction mode for the given user address.
   *
   * @param userAddress - The EVM address to look up.
   * @returns Cached abstraction mode, or null when unresolved.
   */
  public getCachedAbstractionMode(
    userAddress: string,
  ): HyperLiquidAbstractionMode | null {
    return this.#getAbstractionModeForUser(userAddress);
  }

  /**
   * Record a user's resolved abstraction mode and immediately re-aggregate.
   * Call after the provider has confirmed the on-chain mode (already-enabled
   * or just-migrated) so the WS-driven aggregator picks up the correct fold
   * decision on the next tick.
   *
   * @param userAddress - The EVM address whose mode is being recorded.
   * @param mode - The current abstraction mode for this user.
   */
  public setUserAbstractionMode(
    userAddress: string,
    mode: HyperLiquidAbstractionMode,
  ): void {
    this.#abstractionModeRevision += 1;
    this.#recordAbstractionMode(userAddress.toLowerCase(), mode);

    if (this.#dexAccountCache.size > 0) {
      this.#aggregateAndNotifySubscribers();
    }
  }

  #recordAbstractionMode(
    userAddress: string,
    mode: HyperLiquidAbstractionMode,
  ): void {
    const previousMode = this.#abstractionModeByUser.get(userAddress);
    this.#abstractionModeByUser.set(userAddress, mode);
    const binding = this.#userDataBinding;
    if (
      previousMode !== undefined &&
      previousMode !== mode &&
      binding?.address.toLowerCase() === userAddress
    ) {
      this.#crossMarginAccountDexs.clear();
      this.#crossMarginSpot = null;
      this.#streamedAbstraction = null;
      this.#spotStateGeneration += 1;
      if (mode === HL_UNIFIED_ACCOUNT_MODE) {
        // The live spot channel may stay quiet across a mode change.
        this.#trackSpotStateRefresh(
          binding.address,
          this.#refreshCrossMarginSpot(binding, this.#spotStateGeneration),
        ).catch((error) => {
          this.#logErrorUnlessClearing(
            ensureError(
              error,
              'HyperLiquidSubscriptionService.refreshCrossMarginSpot',
            ),
            this.#getErrorContext('refreshCrossMarginSpot'),
          );
        });
      }
    }
  }

  async #refreshCrossMarginSpot(
    binding: UserDataBinding,
    generation: number,
  ): Promise<void> {
    const epoch = this.#clientService.getConnectionEpoch();
    const spotState = await this.#clientService
      .getInfoClient({ useHttp: true })
      .spotClearinghouseState({ user: binding.address });
    if (
      generation !== this.#spotStateGeneration ||
      binding !== this.#userDataBinding ||
      epoch !== this.#clientService.getConnectionEpoch()
    ) {
      return;
    }
    this.#cachedSpotState = spotState;
    this.#cachedSpotStateUserAddress = binding.address.toLowerCase();
    this.#crossMarginSpot = { binding, epoch };
    this.#notifyAccountSubscribers();
  }

  /**
   * Fetch userAbstraction and update the cache, throttled so the long-lived
   * spotState WebSocket can trigger a background refresh on every tick
   * without burning REST quota. Handles HL-web mode flips propagating back
   * to mobile without requiring a restart or account switch.
   *
   * Concurrent callers share the same in-flight promise so an in-flight
   * fetch (especially a slow-failing one) doesn't ratchet the throttle
   * forward on every WS tick and leave mode stale during a network hang.
   *
   * @param userAddress - Current user address to refresh the cache for.
   * @returns Promise that resolves once the refresh completes (or immediately when throttled).
   */
  async #refreshAbstractionModeThrottled(userAddress: string): Promise<void> {
    const normalizedUser = userAddress.toLowerCase();
    const existing = this.#abstractionModeInflightByUser.get(normalizedUser);
    if (existing) {
      await existing;
      return undefined;
    }
    const now = Date.now();
    const lastWsRefreshAt =
      this.#abstractionModeLastWsRefreshAtByUser.get(normalizedUser) ?? 0;
    if (now - lastWsRefreshAt < ABSTRACTION_MODE_REFRESH_THROTTLE_MS) {
      return undefined;
    }
    const binding = this.#userDataBinding;
    const revision = this.#abstractionModeRevision;
    const epoch = this.#clientService.getConnectionEpoch();
    const inflight: Promise<void> = (async (): Promise<void> => {
      try {
        const infoClient = this.#clientService.getInfoClient();
        const mode = await infoClient.userAbstraction({ user: userAddress });
        if (
          binding !== this.#userDataBinding ||
          epoch !== this.#clientService.getConnectionEpoch()
        ) {
          return;
        }
        // Set timestamp only on success; a hanging/failed fetch must not
        // ratchet the throttle window forward (which would silence every
        // subsequent spot WS tick for the full throttle duration).
        this.#abstractionModeLastWsRefreshAtByUser.set(
          normalizedUser,
          Date.now(),
        );
        if (revision !== this.#abstractionModeRevision) {
          return;
        }
        const previousMode =
          this.#abstractionModeByUser.get(normalizedUser) ?? null;
        const previousStreamedMode = this.#getStreamedAccountMode();
        this.#recordAbstractionMode(normalizedUser, mode);

        // Re-aggregate when the published account changes. The fold covers
        // spendable and withdrawable. Spot collateral also changes when an
        // unknown mode resolves to Standard: both fail closed to no-fold, so
        // a fold comparison never fires, and subscribers would keep an unset
        // spotCollateral until the next balance tick.
        const spotIsForUser =
          this.#cachedSpotState !== null &&
          this.#cachedSpotStateUserAddress === normalizedUser;
        const collateralChanged =
          spotIsForUser &&
          getCrossMarginSpotCollateral(this.#cachedSpotState, previousMode) !==
            getCrossMarginSpotCollateral(this.#cachedSpotState, mode);
        const foldChanged =
          hyperLiquidModeFoldsSpot(previousMode) !==
          hyperLiquidModeFoldsSpot(mode);
        if (
          (foldChanged ||
            collateralChanged ||
            previousStreamedMode !== this.#getStreamedAccountMode()) &&
          this.#dexAccountCache.size > 0
        ) {
          this.#aggregateAndNotifySubscribers();
        }
      } catch (error) {
        // Non-fatal — preserve the last known mode for this user. Leave
        // timestamp at its previous value so a genuine retry on the next
        // WS tick is allowed (no forward ratchet on slow failures). Route
        // through the shared Sentry helper so repeated failures become
        // visible on the perps ops dashboard (consistent with other async
        // boundary errors in this file, e.g. #refreshSpotState).
        this.#logErrorUnlessClearing(
          ensureError(
            error,
            'HyperLiquidSubscriptionService.refreshAbstractionModeThrottled',
          ),
          this.#getErrorContext('refreshAbstractionModeThrottled', {
            user: normalizedUser,
          }),
        );
      }
    })();
    this.#abstractionModeInflightByUser.set(normalizedUser, inflight);
    try {
      await inflight;
    } finally {
      if (
        this.#abstractionModeInflightByUser.get(normalizedUser) === inflight
      ) {
        this.#abstractionModeInflightByUser.delete(normalizedUser);
      }
    }
    return undefined;
  }

  async #ensureSpotState(userAddress: Hex): Promise<void> {
    const lowerUserAddress = userAddress.toLowerCase();

    // Fast-path only when we have spot for this user AND a resolved
    // abstraction mode. Without the mode, `#getSpotBalanceOptions` would
    // fall back to fail-closed (no fold), under-reporting Unified /
    // Portfolio Margin balances — force a refresh instead.
    if (
      this.#cachedSpotState &&
      this.#cachedSpotStateUserAddress === lowerUserAddress &&
      this.#abstractionModeByUser.has(lowerUserAddress)
    ) {
      return;
    }

    // Share an in-flight fetch only if it targets the same user.
    // A pending fetch for a different user is stale after an account switch —
    // start a fresh fetch; the stale one will self-discard via generation check.
    if (
      this.#spotStatePromise &&
      this.#spotStatePromiseUserAddress === lowerUserAddress
    ) {
      await this.#spotStatePromise;
      return;
    }

    this.#spotStateGeneration += 1;
    const generation = this.#spotStateGeneration;
    await this.#trackSpotStateRefresh(
      userAddress,
      this.#refreshSpotState(userAddress, generation),
    );
  }

  async #trackSpotStateRefresh(
    userAddress: Hex,
    promise: Promise<void>,
  ): Promise<void> {
    this.#spotStatePromise = promise;
    this.#spotStatePromiseUserAddress = userAddress.toLowerCase();

    try {
      await promise;
    } finally {
      // Only clear tracker if we're still the latest in-flight fetch.
      // A newer fetch may have already replaced us.
      if (this.#spotStatePromise === promise) {
        this.#spotStatePromise = undefined;
        this.#spotStatePromiseUserAddress = undefined;
      }
    }
  }

  async #refreshSpotState(
    userAddress: string,
    generation: number,
  ): Promise<void> {
    const binding = this.#userDataBinding;
    try {
      // Cold-start safety: getInfoClient() throws until the SDK has been
      // initialized via ensureSubscriptionClient. On a fresh service
      // instance subscribeToAccount can race ahead of the webData3 path,
      // so initialize here first — subsequent calls are no-ops.
      await this.#clientService.ensureSubscriptionClient(
        this.#walletService.createWalletAdapter(),
      );

      // Don't bail here even if generation has bumped (e.g. WS spot snapshot
      // arrived while we awaited the subscription client). We still need to
      // resolve `userAbstraction` for this user — the mode is user-keyed,
      // independent of the spot generation, and the post-fetch path below
      // correctly handles the generation-changed case (seal + re-aggregate
      // instead of overwriting WS spot).
      const infoClient = this.#clientService.getInfoClient({ useHttp: true });
      const lowerUserAddress = userAddress.toLowerCase();
      // Fetch spot state + abstraction mode in parallel — mode decides
      // whether the spot fold applies in addSpotBalanceToAccountState.
      // Register the userAbstraction call in `#abstractionModeInflightByUser`
      // so a concurrent WS-driven `#refreshAbstractionModeThrottled` awaits
      // this fetch instead of duplicating the REST round-trip.
      const revision = this.#abstractionModeRevision;
      const epoch = this.#clientService.getConnectionEpoch();
      const abstractionFetch = infoClient.userAbstraction({
        user: userAddress,
      });
      const trackedAbstraction = abstractionFetch.then(
        () => undefined,
        () => undefined,
      );
      this.#abstractionModeInflightByUser.set(
        lowerUserAddress,
        trackedAbstraction,
      );
      const [spotResult, abstractionResult] = await Promise.allSettled([
        infoClient.spotClearinghouseState({ user: userAddress }),
        abstractionFetch,
      ]);
      if (
        this.#abstractionModeInflightByUser.get(lowerUserAddress) ===
        trackedAbstraction
      ) {
        this.#abstractionModeInflightByUser.delete(lowerUserAddress);
      }

      // A newer account-mode confirmation supersedes this REST read even
      // if the spot balance itself did not change during the request.
      const resolvedMode =
        abstractionResult.status === 'fulfilled' &&
        revision === this.#abstractionModeRevision &&
        binding === this.#userDataBinding &&
        epoch === this.#clientService.getConnectionEpoch();
      if (resolvedMode) {
        this.#recordAbstractionMode(lowerUserAddress, abstractionResult.value);
      } else if (abstractionResult.status === 'rejected') {
        this.#deps.debugLogger.log(
          'User abstraction fetch failed during spot refresh; spot fold disabled until the mode resolves',
          {
            error: ensureError(
              abstractionResult.reason,
              'HyperLiquidSubscriptionService.refreshSpotState.abstraction',
            ).message,
          },
        );
      }

      if (generation !== this.#spotStateGeneration) {
        // A WS push superseded our spot snapshot. The earlier WS-driven
        // aggregation ran with a null mode (fail-closed), so subscribers
        // may currently be under-reported. If we just resolved the mode
        // for the user whose spot is cached (strict match — null cache
        // owner could mean cleanUp ran for a different user), re-aggregate
        // now so the active subscribers immediately see the correct fold.
        if (
          resolvedMode &&
          this.#cachedSpotState &&
          this.#cachedSpotStateUserAddress === lowerUserAddress
        ) {
          if (this.#dexAccountCache.size > 0) {
            this.#aggregateAndNotifySubscribers();
          }
        }
        return;
      }

      const boundAddress = binding?.address.toLowerCase();
      if (
        binding !== this.#userDataBinding ||
        epoch !== this.#clientService.getConnectionEpoch() ||
        (boundAddress !== undefined && boundAddress !== lowerUserAddress)
      ) {
        return;
      }
      if (spotResult.status === 'rejected') {
        throw spotResult.reason;
      }

      this.#cachedSpotState = spotResult.value;
      // Always record the spot owner so subsequent #ensureSpotState calls
      // and recovery branches can identify whose data is cached. Fast-path
      // eligibility is gated separately by #abstractionModeByUser.has(...);
      // a transient abstraction failure leaves the user out of the map and
      // the next #ensureSpotState retries both fetches.
      this.#cachedSpotStateUserAddress = lowerUserAddress;
      if (binding) {
        this.#crossMarginSpot = { binding, epoch };
      }

      if (this.#dexAccountCache.size > 0) {
        this.#aggregateAndNotifySubscribers();
      }
    } catch (error) {
      if (generation !== this.#spotStateGeneration) {
        return;
      }
      this.#logErrorUnlessClearing(
        ensureError(error, 'HyperLiquidSubscriptionService.refreshSpotState'),
        this.#getErrorContext('refreshSpotState'),
      );
    }
  }

  async #ensureSpotStateSubscription(userAddress: Hex): Promise<void> {
    if (this.#spotStateSubscriptions.has(userAddress)) {
      return;
    }

    const inFlight = this.#spotStateSubscriptionPromises.get(userAddress);
    if (inFlight) {
      await inFlight;
      return;
    }

    const startGeneration = this.#spotStateSubscriptionGeneration;

    const promise = (async (): Promise<void> => {
      await this.#clientService.ensureSubscriptionClient(
        this.#walletService.createWalletAdapter(),
      );
      const subscriptionClient = this.#clientService.getSubscriptionClient();
      if (!subscriptionClient) {
        throw new Error('SubscriptionClient not available');
      }

      const subscription = await subscriptionClient.spotState(
        { user: userAddress },
        (event: SpotStateWsEvent) => {
          try {
            const boundAddress = this.#userDataBinding?.address.toLowerCase();
            const address = userAddress.toLowerCase();
            if (
              startGeneration !== this.#spotStateSubscriptionGeneration ||
              subscriptionClient !==
                this.#clientService.getSubscriptionClient() ||
              event.user.toLowerCase() !== address ||
              (boundAddress !== undefined && boundAddress !== address)
            ) {
              return;
            }
            // Invalidate any in-flight REST refreshSpotState so it drops
            // its result instead of overwriting this fresher WS snapshot.
            this.#spotStateGeneration += 1;
            this.#cachedSpotState = event.spotState;
            if (this.#userDataBinding) {
              this.#crossMarginSpot = {
                binding: this.#userDataBinding,
                epoch: this.#clientService.getConnectionEpoch(),
              };
            }
            // Always record the spot owner so subsequent generation guards
            // and recovery branches can identify whose data is cached.
            // Fast-path eligibility is gated separately in #ensureSpotState
            // by checking #abstractionModeByUser.has(...).
            this.#cachedSpotStateUserAddress = userAddress.toLowerCase();

            // Kick a throttled userAbstraction refresh so HL-web mode
            // flips (Unified → Standard or vice versa) propagate back to
            // mobile while the app stays open. Fire-and-forget: the
            // refresh updates the per-user abstraction-mode cache and the next
            // fold picks up the new value.
            this.#refreshAbstractionModeThrottled(
              event.user.toLowerCase(),
            ).catch(() => {
              // Errors are logged inside the throttled refresh helper.
            });

            if (this.#dexAccountCache.size > 0) {
              this.#aggregateAndNotifySubscribers();
            }
          } catch (error) {
            this.#logErrorUnlessClearing(
              ensureError(
                error,
                'HyperLiquidSubscriptionService.ensureSpotStateSubscription',
              ),
              this.#getErrorContext('spotState callback error', {
                user: userAddress,
              }),
            );
          }
        },
        this.#failureOptions(
          subscriptionClient,
          ['userData'],
          'ensureSpotStateSubscription',
          () => this.#spotStateSubscriptions.delete(userAddress),
        ),
      );

      // Discard if cleanup ran while we were awaiting the subscription
      // handshake; rehydrating #spotStateSubscriptions here would leave
      // a stale entry that short-circuits future resubscribe attempts.
      if (startGeneration !== this.#spotStateSubscriptionGeneration) {
        await subscription.unsubscribe().catch(() => undefined);
        return;
      }

      this.#spotStateSubscriptions.set(userAddress, subscription);
    })();

    this.#spotStateSubscriptionPromises.set(userAddress, promise);
    try {
      await promise;
    } finally {
      this.#spotStateSubscriptionPromises.delete(userAddress);
    }
  }

  /**
   * Subscribe to live price updates with singleton subscription architecture
   * Uses allMids for fast price updates and predictedFundings for accurate funding rates
   *
   * @param params - The subscription parameters including symbols and callbacks.
   * @returns A cleanup function to unsubscribe from price updates.
   */
  public async subscribeToPrices(
    params: SubscribePricesParams,
  ): Promise<() => void> {
    const {
      symbols,
      callback,
      includeOrderBook = false,
      includeMarketData = false,
      onError,
    } = params;
    const unsubscribers: (() => void)[] = [];
    const feeds = new Set(['prices']);
    symbols.forEach((symbol) => {
      feeds.add(`prices:dex:${parseAssetName(symbol).dex ?? ''}`);
      if (includeMarketData || includeOrderBook) {
        feeds.add(`prices:symbol:${symbol}`);
      }
    });
    feeds.forEach((feed) =>
      unsubscribers.push(this.#listenForErrors(feed, onError)),
    );

    symbols.forEach((symbol) => {
      unsubscribers.push(
        this.#createSubscription(this.#priceSubscribers, callback, symbol),
      );
      // Track market data subscribers separately
      if (includeMarketData) {
        unsubscribers.push(
          this.#createSubscription(
            this.#marketDataSubscribers,
            callback,
            symbol,
          ),
        );
      }
      // Track order book subscribers separately
      if (includeOrderBook) {
        unsubscribers.push(
          this.#createSubscription(
            this.#orderBookSubscribers,
            callback,
            symbol,
          ),
        );
      }
    });

    try {
      await this.#clientService.ensureSubscriptionClient(
        this.#walletService.createWalletAdapter(),
      );
    } catch (error) {
      // The caller gets no cleanup for a subscription that did not open.
      unsubscribers.forEach((fn) => fn());
      throw error;
    }

    const subscriptionClient = this.#clientService.getSubscriptionClient();
    if (!subscriptionClient) {
      this.#deps.debugLogger.log(
        'SubscriptionClient not available for price subscription',
      );
      return () => unsubscribers.forEach((fn) => fn());
    }

    // Ensure global subscriptions are established
    this.#ensureGlobalAllMidsSubscription();
    this.#ensureGlobalFastAssetCtxsSubscription();

    // Extract unique DEXs from requested symbols
    const dexsNeeded = new Set<string | null>();
    symbols.forEach((symbol) => {
      const { dex } = parseAssetName(symbol);
      dexsNeeded.add(dex);
    });

    // Always ensure assetCtxs subscriptions (1 per DEX, lightweight).
    // Provides prevDayPx for percentChange24h even without includeMarketData
    // (e.g., prewarm after reconnection). Uses incrementRefCount: false when
    // not explicitly requested so lifecycle is managed by component subscriptions.
    dexsNeeded.forEach((dex) => {
      const dexName = dex ?? '';
      this.#ensureAssetCtxsSubscription(dexName, {
        incrementRefCount: includeMarketData,
      }).catch((error) => {
        this.#reportSubscriptionError('subscribeToPrices', error, onError);
      });
    });

    // dexAllMids and activeAssetCtx only when market data explicitly requested
    if (includeMarketData) {
      dexsNeeded.forEach((dex) => {
        const dexName = dex ?? '';
        this.#ensureDexAllMidsSubscription(dexName).catch((error) => {
          this.#reportSubscriptionError('subscribeToPrices', error, onError);
        });
      });
    }

    // Note: Funding rates are now cached via assetCtxs WebSocket subscription
    // (ensureAssetCtxsSubscription above), eliminating the need for a separate
    // metaAndAssetCtxs API call here. The WebSocket callback in createAssetCtxsSubscription
    // populates marketDataCache with funding rates as they arrive.

    symbols.forEach((symbol) => {
      // Subscribe to activeAssetCtx only when market data is requested
      if (includeMarketData) {
        this.#ensureActiveAssetSubscription(symbol);
      }
      if (includeOrderBook) {
        this.#ensureBboSubscription(symbol);
      }
    });

    // Send cached data immediately if available, projecting the fast-stream
    // price for focused subscribers and falling back to the allMids baseline
    // for list subscribers.
    symbols.forEach((symbol) => {
      const cachedPrice = this.#cachedPriceData?.get(symbol);
      if (cachedPrice) {
        const projected = includeMarketData
          ? this.#projectPriceUpdate(symbol, cachedPrice)
          : cachedPrice;
        callback([projected]);
      } else if (includeMarketData) {
        // No allMids baseline yet; if a fresh fast-stream price is cached,
        // send it immediately so focused screens are not blank on first render.
        const fastPrice = this.#getFreshActiveAssetCtxPrice(symbol);
        if (fastPrice !== undefined) {
          callback([this.#createPriceUpdate(symbol, fastPrice)]);
        }
      }
    });

    // Return cleanup function
    return () => {
      unsubscribers.forEach((fn) => fn());
      // Cleanup subscriptions with reference counting
      symbols.forEach((symbol) => {
        if (includeMarketData) {
          this.#cleanupActiveAssetSubscription(symbol);
        }
        if (includeOrderBook) {
          this.#cleanupBboSubscription(symbol);
        }
      });

      // Cleanup DEX-level assetCtxs subscriptions
      if (includeMarketData) {
        dexsNeeded.forEach((dex) => {
          const dexName = dex ?? '';
          this.#cleanupAssetCtxsSubscription(dexName);
        });
      }
    };
  }

  /**
   * Ensure shared webData3 subscription is active (singleton pattern with multi-DEX support)
   * webData3 provides data for all DEXs (main + HIP-3) in a single subscription
   *
   * @param accountId - Optional CAIP account ID to subscribe for.
   */
  async #ensureSharedWebData3Subscription(
    accountId?: CaipAccountId,
  ): Promise<void> {
    this.#ensureConnectionEpochWatch();
    // Establish webData3 subscription (if not exists)
    if (!this.#webData3Subscriptions.has('')) {
      if (this.#webData3SubscriptionPromise) {
        await this.#webData3SubscriptionPromise;
      } else {
        const pending = this.#createUserDataSubscription(accountId);
        this.#webData3SubscriptionPromise = pending;

        try {
          await pending;
        } catch (error) {
          if (this.#webData3SubscriptionPromise === pending) {
            this.#webData3SubscriptionPromise = undefined;
          }
          throw error;
        }
      }
      return;
    }
    // Open what an earlier attempt could not: webData3 may have opened while a
    // DEX's own streams or orderUpdates failed or later dropped.
    const binding = this.#userDataBinding;
    const address = binding?.address;
    if (binding !== undefined && address !== undefined) {
      const subscriptionClient = this.#clientService.getSubscriptionClient();
      if (subscriptionClient) {
        this.#ensureOrderUpdatesSubscription(binding, subscriptionClient);
        this.#ensureOrderReconciliationFillsSubscription(
          binding,
          subscriptionClient,
        );
      }
      await Promise.all(
        [...this.#accountSnapshotDexs].flatMap((dex) => [
          this.#ensureClearinghouseStateSubscription(address, dex),
          this.#ensureOpenOrdersSubscription(address, dex),
        ]),
      );
    }
  }

  #retireDexSubscription(
    dex: string,
    subscriptions: Map<string, ISubscription>,
    pending: Map<string, Promise<void>>,
  ): void {
    const subscription = subscriptions.get(dex);
    if (!subscription) {
      return;
    }
    subscriptions.delete(dex);
    const closing = subscription
      .unsubscribe()
      .catch(() => undefined)
      .finally(() => {
        if (pending.get(dex) === closing) {
          pending.delete(dex);
        }
      });
    pending.set(dex, closing);
  }

  #setAccountSnapshotDexs(dexs: string[]): void {
    this.#accountSnapshotDexs = new Set(dexs);
    for (const dex of this.#accountSnapshotDexs) {
      if (!this.#userDataDexBindings.has(dex)) {
        this.#userDataDexBindings.set(dex, {});
      }
    }
  }

  #isCurrentUserDataStream(
    binding: UserDataBinding,
    client: ReturnType<HyperLiquidClientService['getSubscriptionClient']>,
  ): boolean {
    return (
      this.#userDataBinding === binding &&
      this.#clientService.getSubscriptionClient() === client
    );
  }

  /**
   * Create WebSocket subscription for user data (positions, orders, account).
   *
   * Per-DEX `clearinghouseState` supplies positions and account data, and
   * `openOrders` supplies orders. `spotState` supplies spot balances.
   * `webData3` supplies open-interest caps and the bound wallet's account
   * mode, which Cross previews use only on the current connection.
   *
   * - HIP-3 disabled: subscribe to the main DEX only (`dexsToSubscribe = ['']`).
   * - HIP-3 enabled: subscribe to the main DEX plus each enabled HIP-3 DEX.
   *
   * webData3 provides perpDexStates[] array containing OI caps for all DEXs:
   * - Index 0: Main DEX (dexName = '')
   * - Index 1+: HIP-3 DEXs in order of enabledDexs array
   *
   * @param accountId - Optional CAIP account ID to subscribe for.
   * @returns A promise that resolves when the operation completes.
   */
  async #createUserDataSubscription(accountId?: CaipAccountId): Promise<void> {
    this.#userDataBinding ??= {
      address: this.#walletService.getAccountStreamAddress(accountId),
      discoveringDexs: false,
    };
    const binding = this.#userDataBinding;
    await this.#clientService.ensureSubscriptionClient(
      this.#walletService.createWalletAdapter(),
    );
    const subscriptionClient = this.#clientService.getSubscriptionClient();

    if (!subscriptionClient) {
      throw new Error('Subscription client not initialized');
    }

    if (this.#userDataBinding !== binding) {
      return;
    }
    const userAddress = binding.address;

    const dexName = ''; // Use empty string as key for single subscription

    // Skip if subscription already exists
    if (this.#webData3Subscriptions.has(dexName)) {
      return undefined;
    }

    // Wait for DEX discovery if HIP-3 is enabled but DEXs haven't been discovered yet
    // This ensures HIP-3 subscriptions are created together with main DEX
    if (this.#hip3Enabled && !this.#dexDiscoveryComplete) {
      this.#deps.debugLogger.log(
        'Waiting for DEX discovery before creating subscriptions...',
      );
      await this.#waitForDexDiscovery();
      this.#deps.debugLogger.log(
        'Proceeding with subscriptions after waiting for DEX discovery',
        {
          enabledDexs: this.#enabledDexs,
        },
      );
    }

    if (this.#userDataBinding !== binding) {
      return undefined;
    }

    return new Promise<void>((resolve, reject) => {
      // Use per-DEX clearinghouseState + openOrders subscriptions for
      // positions/orders/account on every path. webData3 supplies the account
      // mode and OI caps.

      // Determine which DEXs to subscribe to:
      // - HIP-3 enabled: main DEX + each enabled HIP-3 DEX.
      // - HIP-3 disabled: main DEX only.
      const dexsToSubscribe = this.#hip3Enabled
        ? [
            '',
            ...this.#enabledDexs.filter((dexId) => this.#isDexEnabled(dexId)),
          ]
        : [''];

      // Track expected DEXs for synchronized notifications
      // Clear previous tracking and set new expected DEXs
      this.#expectedDexs = new Set(dexsToSubscribe);
      this.#setAccountSnapshotDexs(dexsToSubscribe);
      this.#positionSnapshotDexs = this.#dexDiscoveryComplete
        ? new Set(dexsToSubscribe)
        : new Set();
      this.#initializedDexs = new Set();
      // Position freshness needs no reset here, or anywhere else on this path:
      // each slice carries the connection epoch that produced it, so one from a
      // previous connection stops matching on its own. That is what makes a
      // webData3-only retry safe — this method also runs as one (its early
      // return above keys on #webData3Subscriptions alone), and the per-DEX
      // clearinghouseState subscriptions stay live and do not republish on this
      // webData3-only retry, so a reset would erase freshness they still feed.

      // Set up individual subscriptions for each DEX
      const subscriptionPromises: Promise<void>[] = [];

      for (const currentDexName of dexsToSubscribe) {
        // Set up clearinghouseState subscription for positions + account
        subscriptionPromises.push(
          this.#ensureClearinghouseStateSubscription(
            userAddress,
            currentDexName,
          ),
        );

        // Set up openOrders subscription for orders
        subscriptionPromises.push(
          this.#ensureOpenOrdersSubscription(userAddress, currentDexName),
        );
      }

      // One user-wide orderUpdates subscription and one user-wide userFills
      // subscription cover every DEX. Both are optional and never reject, so
      // open them in parallel without blocking the baseline feeds or
      // restoreSubscriptions().
      this.#ensureOrderUpdatesSubscription(binding, subscriptionClient);
      this.#ensureOrderReconciliationFillsSubscription(
        binding,
        subscriptionClient,
      );

      const handleWebData3 = (data: WebData3WsEvent): void => {
        if (!this.#isCurrentUserDataStream(binding, subscriptionClient)) {
          return;
        }
        try {
          const previousMode = this.#getStreamedAccountMode();
          const { user, abstraction } = data.userState ?? {};
          const address = userAddress.toLowerCase();
          if (user?.toLowerCase() === address && abstraction) {
            this.#abstractionModeRevision += 1;
            this.#recordAbstractionMode(address, abstraction);
            this.#streamedAbstraction = {
              binding,
              epoch: this.#clientService.getConnectionEpoch(),
              mode: abstraction,
            };
          }
          if (
            this.#accountSubscribers.size > 0 &&
            previousMode !== this.#getStreamedAccountMode()
          ) {
            this.#notifyAccountSubscribers();
          }
          // Position and order data come from the individual subscriptions.
          const allOICaps: string[] = [];
          data.perpDexStates.forEach((dexState, index) => {
            // Map webData3 index to DEX name
            // Index 0 = main DEX (null), Index 1+ = HIP-3 DEXs from discoveredDexNames
            const dexIdentifier =
              index === 0 ? null : this.#discoveredDexNames[index - 1];

            // Skip unknown DEXs (not in discoveredDexNames) to prevent main DEX cache corruption
            if (index > 0 && dexIdentifier === undefined) {
              return; // Unknown DEX - skip to prevent misidentifying as main DEX
            }

            // Only process DEXs we care about (skip others silently)
            if (!this.#isDexEnabled(dexIdentifier ?? null)) {
              return; // Skip this DEX - not enabled in our configuration
            }

            const currentDexName = dexIdentifier ?? '';

            const oiCaps = dexState.perpsAtOpenInterestCap ?? [];

            // Add DEX prefix for HIP-3 symbols (e.g., "xyz:TSLA")
            if (currentDexName) {
              allOICaps.push(
                ...oiCaps.map((symbol) => `${currentDexName}:${symbol}`),
              );
            } else {
              // Main DEX - no prefix needed
              allOICaps.push(...oiCaps);
            }
          });

          // Update OI caps cache and notify if changed
          const oiCapsHash = [...allOICaps]
            .sort((a: string, b: string) => a.localeCompare(b))
            .join(',');
          if (oiCapsHash !== this.#cachedOICapsHash) {
            this.#cachedOICaps = allOICaps;
            this.#cachedOICapsHash = oiCapsHash;
            this.#oiCapsCacheInitialized = true;

            // Notify all subscribers
            this.#oiCapSubscribers.forEach((callback) => callback(allOICaps));
          }
        } catch (error) {
          this.#logErrorUnlessClearing(
            ensureError(
              error,
              'HyperLiquidSubscriptionService.createUserDataSubscription',
            ),
            this.#getErrorContext('webData3 callback error', {
              user: userAddress,
              hasPerpDexStates: data?.perpDexStates !== undefined,
              perpDexStatesLength: data?.perpDexStates?.length ?? 0,
            }),
          );
        }
      };
      const webData3Options = this.#failureOptions(
        subscriptionClient,
        ['userData'],
        'createUserDataSubscription.webData3',
        () => {
          this.#webData3Subscriptions.delete(dexName);
          this.#webData3SubscriptionPromise = undefined;
        },
      );

      // webData3 provides the account mode and OI caps.
      const webData3Promise = subscriptionClient
        .webData3({ user: userAddress }, handleWebData3, webData3Options)
        .then(async (sub) => {
          if (!this.#isCurrentUserDataStream(binding, subscriptionClient)) {
            try {
              await sub.unsubscribe();
            } catch {
              // A replaced connection may already be closed.
            }
            return;
          }
          this.#webData3Subscriptions.set(dexName, sub);
          this.#deps.debugLogger.log(
            `webData3 subscription established for OI caps (main + HIP-3)`,
          );
          return;
        })
        .catch((error) => {
          this.#logErrorUnlessClearing(
            ensureError(
              error,
              'HyperLiquidSubscriptionService.createUserDataSubscription',
            ),
            this.#getErrorContext('createUserDataSubscription (webData3)', {
              dex: dexName,
            }),
          );
          throw error;
        });

      subscriptionPromises.push(webData3Promise);

      // Wait for all subscriptions to be established
      Promise.all(subscriptionPromises)
        .then(() => {
          this.#deps.debugLogger.log(
            `User data subscriptions established for ${dexsToSubscribe.length} DEX(s)`,
          );
          resolve();
          return;
        })
        .catch((error) => {
          this.#logErrorUnlessClearing(
            ensureError(
              error,
              'HyperLiquidSubscriptionService.createUserDataSubscription',
            ),
            this.#getErrorContext('createUserDataSubscription', {
              dexs: dexsToSubscribe,
            }),
          );
          reject(
            ensureError(
              error,
              'HyperLiquidSubscriptionService.createUserDataSubscription',
            ),
          );
        });
    });
  }

  /**
   * Ensure clearinghouseState subscription exists for a DEX
   * Uses pending promise tracking to prevent race conditions where multiple
   * concurrent calls could create duplicate subscriptions
   *
   * @param userAddress - The user's wallet address.
   * @param dexName - The DEX identifier (empty string for main DEX).
   * @returns A promise that resolves when the subscription is established.
   */
  async #ensureClearinghouseStateSubscription(
    userAddress: string,
    dexName: string,
  ): Promise<void> {
    const binding = this.#userDataBinding;
    // Already subscribed
    if (this.#clearinghouseStateSubscriptions.has(dexName)) {
      return;
    }

    // Another call is already in progress - wait for it instead of creating duplicate
    const pending = this.#pendingClearinghouseSubscriptions.get(dexName);
    if (pending) {
      this.#deps.debugLogger.log(
        `[ensureClearinghouseStateSubscription] Waiting for pending subscription for DEX: ${dexName || 'main'}`,
      );
      await pending;
      if (
        binding === this.#userDataBinding &&
        this.#accountSnapshotDexs.has(dexName)
      ) {
        await this.#ensureClearinghouseStateSubscription(userAddress, dexName);
      }
      return;
    }

    // Create subscription promise and track it
    const subscriptionPromise = this.#createClearinghouseSubscription(
      userAddress,
      dexName,
    );
    this.#pendingClearinghouseSubscriptions.set(dexName, subscriptionPromise);

    try {
      await subscriptionPromise;
    } finally {
      if (
        this.#pendingClearinghouseSubscriptions.get(dexName) ===
        subscriptionPromise
      ) {
        this.#pendingClearinghouseSubscriptions.delete(dexName);
      }
    }
  }

  /**
   * Create the actual clearinghouseState subscription
   * Separated from ensureClearinghouseStateSubscription to enable promise deduplication
   *
   * @param userAddress - The user's wallet address.
   * @param dexName - The DEX identifier (empty string for main DEX).
   */
  async #createClearinghouseSubscription(
    userAddress: string,
    dexName: string,
  ): Promise<void> {
    const binding = this.#userDataBinding;
    const dexBinding = this.#userDataDexBindings.get(dexName);
    if (binding?.address !== userAddress || !dexBinding) {
      return;
    }
    await this.#clientService.ensureSubscriptionClient(
      this.#walletService.createWalletAdapter(),
    );
    const subscriptionClient = this.#clientService.getSubscriptionClient();
    if (!subscriptionClient) {
      throw new Error('Subscription client not available');
    }

    if (
      !this.#isCurrentUserDataStream(binding, subscriptionClient) ||
      this.#userDataDexBindings.get(dexName) !== dexBinding
    ) {
      return;
    }

    try {
      const subscription = await subscriptionClient.clearinghouseState(
        {
          user: userAddress,
          dex: dexName || undefined, // Empty string -> undefined for main DEX
        },
        (data: ClearinghouseStateWsEvent) => {
          // Automatic reconnect reuses this client. Replacing the transport
          // creates a new one, and a queued payload from the retired client
          // must not stamp stale size or side with the new connection epoch.
          if (!this.#isCurrentUserDataStream(binding, subscriptionClient)) {
            this.#deps.debugLogger.log(
              'Ignoring clearinghouseState update from a retired user-data stream',
              { dex: data.dex || 'main' },
            );
            return;
          }

          const cacheKey = data.dex || '';
          if (
            cacheKey !== dexName ||
            this.#userDataDexBindings.get(dexName) !== dexBinding
          ) {
            return;
          }
          if (!Array.isArray(data.clearinghouseState?.assetPositions)) {
            this.#crossMarginAccountDexs.delete(cacheKey);
            this.#dexAccountCache.delete(cacheKey);
            this.#dexPositionsEpoch.delete(cacheKey);
            this.#dexAcceptedClearinghouseTime.delete(cacheKey);
            const notifyPositions =
              this.#invalidateDexProtectionCoverage(cacheKey);
            try {
              this.#notifyAccountSubscribers();
            } finally {
              notifyPositions?.();
            }
            return;
          }

          const epoch = this.#clientService.getConnectionEpoch();
          this.#pruneStaleEpochReconciliation(epoch);
          const snapshotTime = data.clearinghouseState.time;
          const hasValidSnapshotTime =
            Number.isFinite(snapshotTime) && snapshotTime > 0;
          const timeFloor = this.#dexClearinghouseTimeFloor.get(cacheKey);
          if (
            timeFloor?.epoch === epoch &&
            timeFloor.time > 0 &&
            (!hasValidSnapshotTime || snapshotTime < timeFloor.time)
          ) {
            this.#deps.debugLogger.log(
              'Ignoring stale or unverified clearinghouseState update behind venue timestamp floor',
              {
                dex: cacheKey || 'main',
                snapshotTime,
                floorTime: timeFloor.time,
              },
            );
            this.#expireOverdueAckOrdersForDex(cacheKey, epoch);
            return;
          }

          // Keep authoritative slices current for as long as the subscription
          // exists. Order-only subscribers keep this subscription alive too.
          // Process positions from clearinghouse state
          const positions = data.clearinghouseState.assetPositions
            .filter((assetPos) => assetPos.position.szi !== '0')
            .map((assetPos) =>
              adaptPositionFromSDK(
                assetPos,
                data.clearinghouseState.crossMarginSummary,
              ),
            );

          const latestRawOrders =
            this.#dexOrdersEpoch.get(cacheKey) === epoch &&
            this.#dexVenueOrders.has(cacheKey)
              ? this.#reconcileDexOpenOrders(cacheKey, false)
              : undefined;
          const cachedOrders = this.#dexOrdersCache.get(cacheKey) ?? [];
          let positionsWithTPSL: Position[] = positions.map((position) => ({
            ...position,
            takeProfitOrders: position.takeProfitOrders ?? [],
            stopLossOrders: position.stopLossOrders ?? [],
          }));
          if (latestRawOrders || cachedOrders.length > 0) {
            const { tpslMap, tpslCountMap, triggerOrderMap, processedOrders } =
              latestRawOrders
                ? this.#extractTPSLFromOrders(
                    latestRawOrders,
                    positions,
                    undefined,
                    true,
                    this.#getVenueParentIdByChildId(cacheKey),
                  )
                : this.#extractTPSLFromOrders([], positions, cachedOrders);
            if (latestRawOrders) {
              this.#dexOrdersCache.set(cacheKey, processedOrders);
              this.#dexRawOrdersCache.set(cacheKey, latestRawOrders);
            }
            positionsWithTPSL = this.#mergeTPSLIntoPositions(
              positions,
              tpslMap,
              tpslCountMap,
              triggerOrderMap,
            );
          }

          this.#dexPositionsCache.set(cacheKey, positionsWithTPSL);
          this.#cacheDexAccount(cacheKey, data.clearinghouseState);
          this.#crossMarginAccountDexs.add(cacheKey);

          // Mark this DEX as initialized (has sent first data)
          this.#initializedDexs.add(cacheKey);

          // Stamp at delivery, not subscription creation. The SDK keeps this
          // listener across automatic reconnects, so a captured creation
          // epoch would reject every legitimate payload after the first
          // reconnect. Delivery is synchronous from the raw socket `message`
          // event through the SDK listener; the raw `close` event that retires
          // the epoch cannot interleave with this callback. Only this
          // clearinghouseState path stamps because openOrders carries no
          // authoritative size or side.
          this.#dexPositionsEpoch.set(cacheKey, epoch);
          if (hasValidSnapshotTime) {
            const nextFloorTime =
              timeFloor?.epoch === epoch
                ? Math.max(timeFloor.time, snapshotTime)
                : snapshotTime;
            this.#dexClearinghouseTimeFloor.set(cacheKey, {
              epoch,
              time: nextFloorTime,
            });
            const existingAccepted =
              this.#dexAcceptedClearinghouseTime.get(cacheKey);
            const acceptedTime =
              existingAccepted?.epoch === epoch
                ? Math.max(existingAccepted.time, snapshotTime)
                : snapshotTime;
            this.#dexAcceptedClearinghouseTime.set(cacheKey, {
              epoch,
              time: acceptedTime,
            });
          }
          const pendingFillSync =
            this.#dexPendingFillPositionSync.get(cacheKey);
          if (
            pendingFillSync !== undefined &&
            (pendingFillSync.epoch !== epoch ||
              pendingFillSync.fillTimestamp <= 0 ||
              (hasValidSnapshotTime &&
                snapshotTime >= pendingFillSync.fillTimestamp))
          ) {
            this.#dexPendingFillPositionSync.delete(cacheKey);
          }

          if (
            this.#positionSubscriberCount > 0 ||
            this.#accountSubscribers.size > 0 ||
            (latestRawOrders && this.#orderSubscriberCount > 0)
          ) {
            // Aggregate only when a consumer needs positions/account updates.
            this.#aggregateAndNotifySubscribers();
          }
        },
        this.#failureOptions(
          subscriptionClient,
          ['userData'],
          'ensureClearinghouseStateSubscription',
          () => this.#clearinghouseStateSubscriptions.delete(dexName),
        ),
      );

      if (
        !this.#isCurrentUserDataStream(binding, subscriptionClient) ||
        this.#userDataDexBindings.get(dexName) !== dexBinding
      ) {
        await subscription.unsubscribe().catch(() => undefined);
        return;
      }
      this.#clearinghouseStateSubscriptions.set(dexName, subscription);
      this.#deps.debugLogger.log(
        `clearinghouseState subscription established for DEX: ${dexName || 'main'}`,
      );
    } catch (error) {
      if (
        !this.#isCurrentUserDataStream(binding, subscriptionClient) ||
        this.#userDataDexBindings.get(dexName) !== dexBinding
      ) {
        return;
      }
      // Remove this DEX from expected set so it doesn't block notifications for other DEXs
      this.#expectedDexs.delete(dexName);

      this.#logErrorUnlessClearing(
        ensureError(
          error,
          'HyperLiquidSubscriptionService.createClearinghouseSubscription',
        ),
        this.#getErrorContext('ensureClearinghouseStateSubscription', {
          dex: dexName,
        }),
      );
      throw error;
    }
  }

  /**
   * Ensure openOrders subscription exists for a DEX
   * Uses pending promise tracking to prevent race conditions where multiple
   * concurrent calls could create duplicate subscriptions
   *
   * @param userAddress - The user's wallet address.
   * @param dexName - The DEX identifier (empty string for main DEX).
   * @returns A promise that resolves when the subscription is established.
   */
  async #ensureOpenOrdersSubscription(
    userAddress: string,
    dexName: string,
  ): Promise<void> {
    const binding = this.#userDataBinding;
    // Already subscribed
    if (this.#openOrdersSubscriptions.has(dexName)) {
      return;
    }

    // Another call is already in progress - wait for it instead of creating duplicate
    const pending = this.#pendingOpenOrdersSubscriptions.get(dexName);
    if (pending) {
      this.#deps.debugLogger.log(
        `[ensureOpenOrdersSubscription] Waiting for pending subscription for DEX: ${dexName || 'main'}`,
      );
      await pending;
      if (
        binding === this.#userDataBinding &&
        this.#accountSnapshotDexs.has(dexName)
      ) {
        await this.#ensureOpenOrdersSubscription(userAddress, dexName);
      }
      return;
    }

    // Create subscription promise and track it
    const subscriptionPromise = this.#createOpenOrdersSubscription(
      userAddress,
      dexName,
    );
    this.#pendingOpenOrdersSubscriptions.set(dexName, subscriptionPromise);

    try {
      await subscriptionPromise;
    } finally {
      if (
        this.#pendingOpenOrdersSubscriptions.get(dexName) ===
        subscriptionPromise
      ) {
        this.#pendingOpenOrdersSubscriptions.delete(dexName);
      }
    }
  }

  /**
   * Create the actual openOrders subscription
   * Separated from ensureOpenOrdersSubscription to enable promise deduplication
   *
   * @param userAddress - The user's wallet address.
   * @param dexName - The DEX identifier (empty string for main DEX).
   */
  async #createOpenOrdersSubscription(
    userAddress: string,
    dexName: string,
  ): Promise<void> {
    const binding = this.#userDataBinding;
    const dexBinding = this.#userDataDexBindings.get(dexName);
    if (binding?.address !== userAddress || !dexBinding) {
      return;
    }
    await this.#clientService.ensureSubscriptionClient(
      this.#walletService.createWalletAdapter(),
    );
    const subscriptionClient = this.#clientService.getSubscriptionClient();
    if (!subscriptionClient) {
      throw new Error('Subscription client not available');
    }

    if (
      !this.#isCurrentUserDataStream(binding, subscriptionClient) ||
      this.#userDataDexBindings.get(dexName) !== dexBinding
    ) {
      return;
    }

    try {
      const subscription = await subscriptionClient.openOrders(
        {
          user: userAddress,
          dex: dexName || undefined, // Empty string -> undefined for main DEX
        },
        (data: OpenOrdersWsEvent) => {
          if (!this.#isCurrentUserDataStream(binding, subscriptionClient)) {
            return;
          }

          const cacheKey = data?.dex || '';
          if (
            cacheKey !== dexName ||
            this.#userDataDexBindings.get(dexName) !== dexBinding
          ) {
            return;
          }

          if (
            !Array.isArray(data?.orders) ||
            !data.orders.every((row) => isValidFrontendOrderRow(row))
          ) {
            this.#deps.debugLogger.log(
              'Ignoring malformed openOrders update without valid orders array',
              { dex: cacheKey || 'main' },
            );
            return;
          }

          // Update caches and notify subscribers if we have order subscribers
          if (
            this.#orderSubscriberCount > 0 ||
            this.#positionSubscriberCount > 0
          ) {
            this.#dexVenueOrders.set(cacheKey, data.orders);
            this.#publishDexOpenOrders(
              cacheKey,
              this.#reconcileDexOpenOrders(cacheKey, true),
            );
          }
        },
        this.#failureOptions(
          subscriptionClient,
          ['userData'],
          'ensureOpenOrdersSubscription',
          () => this.#openOrdersSubscriptions.delete(dexName),
        ),
      );

      if (
        !this.#isCurrentUserDataStream(binding, subscriptionClient) ||
        this.#userDataDexBindings.get(dexName) !== dexBinding
      ) {
        await subscription.unsubscribe().catch(() => undefined);
        return;
      }
      this.#openOrdersSubscriptions.set(dexName, subscription);
      this.#deps.debugLogger.log(
        `openOrders subscription established for DEX: ${dexName || 'main'}`,
      );
    } catch (error) {
      if (
        !this.#isCurrentUserDataStream(binding, subscriptionClient) ||
        this.#userDataDexBindings.get(dexName) !== dexBinding
      ) {
        return;
      }
      // Remove this DEX from expected set so it doesn't block notifications for other DEXs
      this.#expectedDexs.delete(dexName);

      this.#logErrorUnlessClearing(
        ensureError(
          error,
          'HyperLiquidSubscriptionService.createOpenOrdersSubscription',
        ),
        this.#getErrorContext('ensureOpenOrdersSubscription', {
          dex: dexName,
        }),
      );
      throw error;
    }
  }

  /**
   * Cache one DEX's raw open orders, re-derive its orders and TP/SL, and
   * notify subscribers.
   *
   * @param cacheKey - The DEX identifier (empty string for main DEX).
   * @param rawOrders - The DEX's open orders, already reconciled.
   */
  #publishDexOpenOrders(
    cacheKey: string,
    rawOrders: FrontendOpenOrdersResponse,
  ): void {
    // Retained positions can display whether protection is still active
    // but can only size new orders after a valid clearinghouse frame.
    const cachedPositions = this.#dexPositionsCache.get(cacheKey) ?? [];

    const epoch = this.#clientService.getConnectionEpoch();

    // Extract TP/SL and process orders
    const {
      tpslMap,
      tpslCountMap,
      triggerOrderMap,
      processedOrders: orders,
    } = this.#extractTPSLFromOrders(
      rawOrders,
      cachedPositions,
      undefined,
      this.#isPositionDexFresh(cacheKey) &&
        !this.#hasPendingFillPositionSync(cacheKey, epoch),
      this.#getVenueParentIdByChildId(cacheKey),
    );

    // Update orders cache with processed orders
    this.#dexOrdersCache.set(cacheKey, orders);
    this.#dexRawOrdersCache.set(cacheKey, rawOrders);
    this.#dexOrdersEpoch.set(cacheKey, epoch);

    // Update positions with TP/SL if we have positions
    if (cachedPositions.length > 0) {
      const positionsWithTPSL = this.#mergeTPSLIntoPositions(
        cachedPositions,
        tpslMap,
        tpslCountMap,
        triggerOrderMap,
      );
      this.#dexPositionsCache.set(cacheKey, positionsWithTPSL);
    }

    // Mark this DEX as initialized (has sent first data)
    this.#initializedDexs.add(cacheKey);

    // Trigger aggregation and notify subscribers
    this.#aggregateAndNotifySubscribers();
  }

  /**
   * Map each child order id in a DEX's last venue snapshot back to its parent
   * order id. Passing this linkage into `#extractTPSLFromOrders` preserves the
   * snapshot's parent/child relationship even when the parent has already been
   * dropped as final before its children's terminal frames or the next venue
   * snapshot arrive.
   *
   * @param dex - The DEX identifier (empty string for main DEX).
   * @returns Child-to-parent order id map from the last venue snapshot.
   */
  #getVenueParentIdByChildId(dex: string): Map<number, number> {
    const parentIdByChildId = new Map<number, number>();
    const venueOrders = this.#dexVenueOrders.get(dex);
    if (!venueOrders) {
      return parentIdByChildId;
    }
    const collect = (order: FrontendOrder): void => {
      order.children?.forEach((child) => {
        parentIdByChildId.set(child.oid, order.oid);
        collect(child);
      });
    };
    venueOrders.forEach(collect);
    return parentIdByChildId;
  }

  /**
   * Whether an order id has been reported final on the given connection epoch.
   *
   * @param oid - Order id.
   * @param epoch - Active connection epoch.
   * @returns True when `oid` is final on `epoch`.
   */
  #isFinalOrder(oid: number, epoch: number): boolean {
    return this.#finalOrderIds.get(oid) === epoch;
  }

  /**
   * Discard order reconciliation records from older connection epochs while
   * keeping anything recorded on the current epoch (including updates that
   * arrived on a new connection before its first snapshot). Runs at most once
   * per connection epoch so repeated frames on the same connection stay O(1).
   *
   * @param epoch - Active connection epoch.
   * @returns True when one or more prior-epoch materialized ACK-only rows were
   * removed from cached order slices.
   */
  #pruneStaleEpochReconciliation(epoch: number): boolean {
    if (this.#reconciliationEpoch === epoch) {
      return false;
    }
    for (const [oid, entryEpoch] of this.#finalOrderIds) {
      if (entryEpoch !== epoch) {
        this.#finalOrderIds.delete(oid);
      }
    }
    for (const [oid, overlay] of this.#openOrderOverlays) {
      if (overlay.epoch !== epoch) {
        this.#openOrderOverlays.delete(oid);
      }
    }
    for (const [fillKey, entryEpoch] of this.#reconciledFillKeys) {
      if (entryEpoch !== epoch) {
        this.#reconciledFillKeys.delete(fillKey);
      }
    }
    for (const [oid, pendingFill] of this.#pendingOrderFills) {
      if (pendingFill.epoch !== epoch) {
        this.#pendingOrderFills.delete(oid);
      }
    }
    for (const [oid, entry] of this.#reconciledRestingOrders) {
      if (entry.epoch !== epoch) {
        this.#reconciledRestingOrders.delete(oid);
      }
    }
    for (const [dex, pending] of this.#dexPendingFillPositionSync) {
      if (pending.epoch !== epoch) {
        this.#dexPendingFillPositionSync.delete(dex);
      }
    }
    for (const [dex, floor] of this.#dexClearinghouseTimeFloor) {
      if (floor.epoch !== epoch) {
        this.#dexClearinghouseTimeFloor.delete(dex);
      }
    }
    for (const [dex, accepted] of this.#dexAcceptedClearinghouseTime) {
      if (accepted.epoch !== epoch) {
        this.#dexAcceptedClearinghouseTime.delete(dex);
      }
    }
    let retiredMaterializedAck = false;
    for (const [dex, materialized] of this.#dexMaterializedAckOrders) {
      if (materialized.epoch === epoch) {
        continue;
      }
      this.#dexMaterializedAckOrders.delete(dex);
      const cachedDexOrders = this.#dexOrdersCache.get(dex);
      if (cachedDexOrders) {
        const filtered = cachedDexOrders.filter(
          (order) => !materialized.orderIds.has(order.orderId),
        );
        if (filtered.length !== cachedDexOrders.length) {
          this.#dexOrdersCache.set(dex, filtered);
          retiredMaterializedAck = true;
        }
      }
      const rawDexOrders = this.#dexRawOrdersCache.get(dex);
      if (rawDexOrders) {
        const filteredRaw = rawDexOrders.filter(
          (order) => !materialized.oids.has(order.oid),
        );
        if (filteredRaw.length !== rawDexOrders.length) {
          this.#dexRawOrdersCache.set(dex, filteredRaw);
        }
      }
    }
    if (retiredMaterializedAck) {
      if (this.#cachedOrders !== null) {
        this.#cachedOrders = this.#collectAggregatedOrders();
      }
      this.#cachedOrdersHash = '';
    }
    this.#reconciliationEpoch = epoch;
    return retiredMaterializedAck;
  }

  /**
   * React to a WebSocket connection epoch change (including SDK-internal
   * automatic reconnects where only the raw socket closes). If any prior-epoch
   * ACK-only order rows were materialized into cached order slices, push the
   * pruned order list to standard order subscribers immediately so shared
   * replay layers drop the retired provisional row before another reader joins.
   * Complete-only subscribers (`includeSnapshotStatus: true`) exclude
   * unconfirmed ACK-only rows and never retain them across reconnect.
   *
   * @param epoch - The newly active connection epoch.
   */
  #handleConnectionEpochChange(epoch: number): void {
    const binding = this.#userDataBinding;
    if (!binding) {
      return;
    }
    const retiredMaterializedAck = this.#pruneStaleEpochReconciliation(epoch);
    if (!retiredMaterializedAck || binding !== this.#userDataBinding) {
      return;
    }
    if (this.#ordersCacheInitialized && this.#cachedOrders !== null) {
      const aggregatedOrders = this.#cachedOrders;
      this.#cachedOrdersHash = this.#hashOrders(aggregatedOrders);
      for (const callback of [...this.#orderSubscribers]) {
        if (binding !== this.#userDataBinding) {
          return;
        }
        if (this.#orderSubscribers.has(callback)) {
          callback(aggregatedOrders);
        }
      }
    }
  }

  /**
   * Correct a DEX's last venue snapshot with what `orderUpdates` and exchange
   * ACKs reported since: drop orders that are final (a late snapshot cannot
   * resurrect them), keep the smaller remaining size of the snapshot and the
   * stream for the same order version, add ACK-reconciled resting orders the
   * snapshot does not list yet, and list each order id once.
   *
   * @param dex - The DEX identifier (empty string for main DEX).
   * @param fromSnapshot - True when the venue snapshot just arrived; it
   * confirms the reconciled orders it lists and releases ledger entries it no
   * longer lists.
   * @returns The reconciled open orders.
   */
  #reconcileDexOpenOrders(
    dex: string,
    fromSnapshot: boolean,
  ): FrontendOpenOrdersResponse {
    const orders = this.#dexVenueOrders.get(dex) ?? [];
    const now = Date.now();
    const epoch = this.#clientService.getConnectionEpoch();
    this.#pruneStaleEpochReconciliation(epoch);
    const inSnapshot = new Set(orders.map((order) => order.oid));
    const isFinal = (oid: number): boolean => this.#isFinalOrder(oid, epoch);
    if (fromSnapshot) {
      const isFirstSnapshotForDexInEpoch =
        this.#dexOrdersEpoch.get(dex) !== epoch;
      for (const order of orders) {
        if (isFinal(order.oid)) {
          this.#pendingOrderFills.delete(order.oid);
          continue;
        }
        const parsedOrderSz = parseBoundedNonNegativeDecimal(order.sz);
        const overlay = this.#openOrderOverlays.get(order.oid);
        const pendingFill = this.#pendingOrderFills.get(order.oid);
        const pendingFilledSz =
          pendingFill?.epoch === epoch ? pendingFill.filledSz : '0';
        if (pendingFill !== undefined) {
          this.#pendingOrderFills.delete(order.oid);
        }
        if (
          overlay === undefined ||
          !hasSameOriginalSize(overlay.origSz, order.origSz)
        ) {
          if (parsedOrderSz !== null) {
            const parsedOrigSz = parseBoundedNonNegativeDecimal(order.origSz);
            const hasPendingFills =
              pendingFilledSz !== '0' && new BigNumber(pendingFilledSz).gt(0);
            // On the first snapshot of a DEX in this epoch, an order with no
            // pre-snapshot live fills may already be partially filled from
            // before we connected, so start fill tracking from `order.sz`.
            // If live fills already arrived in this epoch (or on subsequent
            // snapshots of a newly appearing order), start from `order.origSz`
            // so a fill that raced the snapshot cannot double-decrement.
            const fillBaselineSz =
              parsedOrigSz !== null &&
              (hasPendingFills || !isFirstSnapshotForDexInEpoch)
                ? order.origSz
                : order.sz;
            let effectiveSz = order.sz;
            if (hasPendingFills) {
              const fillRemainingBn = new BigNumber(fillBaselineSz).minus(
                pendingFilledSz,
              );
              if (fillRemainingBn.lte(0)) {
                this.#finalOrderIds.set(order.oid, epoch);
                this.#openOrderOverlays.delete(order.oid);
                continue;
              }
              if (fillRemainingBn.lt(order.sz)) {
                effectiveSz = fillRemainingBn.toFixed();
              }
            }
            this.#openOrderOverlays.set(order.oid, {
              dex,
              sz: effectiveSz,
              origSz: order.origSz,
              fillBaselineSz,
              liveFilledSz: pendingFilledSz,
              ...(hasPendingFills ? { streamSz: effectiveSz } : {}),
              statusTimestamp: overlay?.statusTimestamp,
              seenAt: now,
              epoch,
              seenInSnapshot: true,
            });
          } else if (overlay !== undefined) {
            this.#openOrderOverlays.delete(order.oid);
          }
        } else {
          overlay.seenAt = now;
          overlay.seenInSnapshot = true;
          const parsedOverlaySz = parseBoundedNonNegativeDecimal(overlay.sz);
          if (
            parsedOrderSz !== null &&
            (parsedOverlaySz === null || parsedOrderSz < parsedOverlaySz)
          ) {
            overlay.sz = order.sz;
          }
        }
      }
      for (const [oid, overlay] of this.#openOrderOverlays) {
        if (
          overlay.dex === dex &&
          !inSnapshot.has(oid) &&
          now - overlay.seenAt >= ORDER_RECONCILIATION_TTL_MS
        ) {
          this.#openOrderOverlays.delete(oid);
        }
      }
      for (const [oid, pendingFill] of this.#pendingOrderFills) {
        if (
          pendingFill.dex === dex &&
          now - pendingFill.seenAt >= ORDER_RECONCILIATION_TTL_MS
        ) {
          this.#pendingOrderFills.delete(oid);
        }
      }
    }
    // A different original size means the order was modified; the venue row
    // is used for that version.
    const withRetainedSize = (order: FrontendOrder): FrontendOrder => {
      const overlay = this.#openOrderOverlays.get(order.oid);
      if (
        overlay === undefined ||
        !hasSameOriginalSize(overlay.origSz, order.origSz)
      ) {
        return order;
      }
      const parsedOverlaySz = parseBoundedNonNegativeDecimal(overlay.sz);
      const parsedOrderSz = parseBoundedNonNegativeDecimal(order.sz);
      if (
        parsedOverlaySz === null ||
        (parsedOrderSz !== null && parsedOverlaySz >= parsedOrderSz)
      ) {
        return order;
      }
      return { ...order, sz: overlay.sz };
    };

    // Project a surviving order row immutably: clamp size, prune final nested
    // children, and clear any parent-level TP/SL fallback metadata that points
    // to a final child so adaptOrderFromSDK cannot publish stale child details.
    const reconcileOrderRow = (order: FrontendOrder): FrontendOrder => {
      const sized = withRetainedSize(order);
      const rawChildren = sized.children;
      let nextChildren = rawChildren;
      if (rawChildren && rawChildren.length > 0) {
        let childrenChanged = false;
        const filtered: FrontendOrder[] = [];
        for (const child of rawChildren) {
          if (isFinal(child.oid)) {
            childrenChanged = true;
            continue;
          }
          const reconciledChild = reconcileOrderRow(child);
          if (reconciledChild !== child) {
            childrenChanged = true;
          }
          filtered.push(reconciledChild);
        }
        if (childrenChanged) {
          nextChildren = filtered;
        }
      }

      const withMeta = sized as FrontendOrder & {
        takeProfitOrderId?: string | number;
        takeProfitPrice?: string;
        stopLossOrderId?: string | number;
        stopLossPrice?: string;
      };
      const tpOid =
        withMeta.takeProfitOrderId === undefined
          ? Number.NaN
          : Number(withMeta.takeProfitOrderId);
      const slOid =
        withMeta.stopLossOrderId === undefined
          ? Number.NaN
          : Number(withMeta.stopLossOrderId);
      const clearTpMeta = Number.isFinite(tpOid) && isFinal(tpOid);
      const clearSlMeta = Number.isFinite(slOid) && isFinal(slOid);

      if (nextChildren === rawChildren && !clearTpMeta && !clearSlMeta) {
        return sized;
      }
      const cloned = { ...withMeta, children: nextChildren };
      if (clearTpMeta) {
        delete cloned.takeProfitOrderId;
        delete cloned.takeProfitPrice;
      }
      if (clearSlMeta) {
        delete cloned.stopLossOrderId;
        delete cloned.stopLossPrice;
      }
      return cloned;
    };

    const listed = new Set<number>();
    const reconciled: FrontendOpenOrdersResponse = [];
    for (const order of orders) {
      if (listed.has(order.oid) || isFinal(order.oid)) {
        continue;
      }
      listed.add(order.oid);
      reconciled.push(reconcileOrderRow(order));
    }

    const materializedAckOids = new Set<number>();
    const orderUpdatesActive = this.#orderUpdatesSubscription !== undefined;
    for (const [oid, entry] of this.#reconciledRestingOrders) {
      if (entry.dex !== dex) {
        continue;
      }
      if (fromSnapshot && inSnapshot.has(oid)) {
        // Always publish venue confirmation even when all displayed fields match.
        this.#cachedOrdersHash = '';
        this.#reconciledRestingOrders.delete(oid);
        continue;
      }
      if (
        isFinal(oid) ||
        entry.epoch !== epoch ||
        now - entry.recordedAt > ORDER_RECONCILIATION_TTL_MS ||
        (fromSnapshot && !orderUpdatesActive)
      ) {
        this.#reconciledRestingOrders.delete(oid);
        continue;
      }
      if (!listed.has(oid)) {
        listed.add(oid);
        materializedAckOids.add(oid);
        reconciled.push(reconcileOrderRow(entry.order));
      }
    }
    if (materializedAckOids.size > 0) {
      const materializedOrderIds = new Set<string>();
      for (const oid of materializedAckOids) {
        materializedOrderIds.add(oid.toString());
      }
      this.#dexMaterializedAckOrders.set(dex, {
        epoch,
        oids: materializedAckOids,
        orderIds: materializedOrderIds,
      });
    } else {
      this.#dexMaterializedAckOrders.delete(dex);
    }
    return reconciled;
  }

  /**
   * Republish a DEX's open orders after a correction, provided this
   * connection has already delivered its snapshot. Before that, the
   * correction is applied when the snapshot arrives.
   *
   * @param dex - The DEX identifier (empty string for main DEX).
   */
  #republishReconciledDexOrders(dex: string): void {
    if (
      !this.#dexVenueOrders.has(dex) ||
      this.#dexOrdersEpoch.get(dex) !==
        this.#clientService.getConnectionEpoch() ||
      (this.#orderSubscriberCount === 0 && this.#positionSubscriberCount === 0)
    ) {
      return;
    }
    this.#publishDexOpenOrders(dex, this.#reconcileDexOpenOrders(dex, false));
  }

  /**
   * Expire overdue ACK-reconciled resting orders for one DEX without replacing
   * its accepted position slice. Runs even when a delayed `clearinghouseState`
   * frame is rejected by the venue timestamp floor so ACK TTL expiry still
   * fires on that frame.
   *
   * @param dex - The DEX identifier (empty string for main DEX).
   * @param epoch - Active connection epoch.
   */
  #expireOverdueAckOrdersForDex(dex: string, epoch: number): void {
    const now = Date.now();
    let hasOverdueAck = false;
    for (const [oid, entry] of this.#reconciledRestingOrders) {
      if (entry.dex !== dex) {
        continue;
      }
      if (
        this.#isFinalOrder(oid, epoch) ||
        entry.epoch !== epoch ||
        now - entry.recordedAt > ORDER_RECONCILIATION_TTL_MS
      ) {
        hasOverdueAck = true;
        break;
      }
    }
    if (!hasOverdueAck) {
      return;
    }
    if (
      this.#dexOrdersEpoch.get(dex) === epoch &&
      this.#dexVenueOrders.has(dex)
    ) {
      this.#publishDexOpenOrders(dex, this.#reconcileDexOpenOrders(dex, false));
      return;
    }
    for (const [oid, entry] of this.#reconciledRestingOrders) {
      if (
        entry.dex === dex &&
        (this.#isFinalOrder(oid, epoch) ||
          entry.epoch !== epoch ||
          now - entry.recordedAt > ORDER_RECONCILIATION_TTL_MS)
      ) {
        this.#reconciledRestingOrders.delete(oid);
      }
    }
  }

  /**
   * Arm the per-DEX pending-fill position-sync guard and advance the
   * clearinghouse venue timestamp floor after a full or partial fill.
   *
   * @param dex - The DEX identifier (empty string for main DEX).
   * @param epoch - Active connection epoch.
   * @param timestamp - Venue timestamp (ms) of the fill, or 0 if unavailable.
   */
  #recordDexFillPositionSync(
    dex: string,
    epoch: number,
    timestamp: number,
  ): void {
    const nextFillTimestamp =
      Number.isFinite(timestamp) && timestamp > 0 ? timestamp : 0;
    const acceptedClearinghouse = this.#dexAcceptedClearinghouseTime.get(dex);
    const alreadyCoveredByAcceptedSnapshot =
      nextFillTimestamp > 0 &&
      acceptedClearinghouse?.epoch === epoch &&
      acceptedClearinghouse.time >= nextFillTimestamp;
    if (!alreadyCoveredByAcceptedSnapshot) {
      const existingPending = this.#dexPendingFillPositionSync.get(dex);
      const fillTimestamp =
        existingPending?.epoch === epoch
          ? Math.max(existingPending.fillTimestamp, nextFillTimestamp)
          : nextFillTimestamp;
      this.#dexPendingFillPositionSync.set(dex, { epoch, fillTimestamp });
    }
    if (nextFillTimestamp > 0) {
      const existingFloor = this.#dexClearinghouseTimeFloor.get(dex);
      const floorTime =
        existingFloor?.epoch === epoch
          ? Math.max(existingFloor.time, nextFillTimestamp)
          : nextFillTimestamp;
      this.#dexClearinghouseTimeFloor.set(dex, { epoch, time: floorTime });
    }
  }

  /**
   * Find an order row by `oid` in a DEX's latest venue snapshot, including
   * nested child orders (e.g. attached TP/SL legs).
   *
   * @param dex - The DEX identifier (empty string for main DEX).
   * @param oid - Order id to search for.
   * @returns The matching venue row, or undefined if absent.
   */
  #findVenueOrderByOid(dex: string, oid: number): FrontendOrder | undefined {
    const venueOrders = this.#dexVenueOrders.get(dex);
    if (!venueOrders) {
      return undefined;
    }
    const search = (
      rows: readonly FrontendOrder[],
    ): FrontendOrder | undefined => {
      for (const row of rows) {
        if (row.oid === oid) {
          return row;
        }
        if (row.children && row.children.length > 0) {
          const found = search(row.children);
          if (found) {
            return found;
          }
        }
      }
      return undefined;
    };
    return search(venueOrders);
  }

  /**
   * Apply one `orderUpdates` frame. Statuses and remaining sizes are kept per
   * order id in `statusTimestamp` order; a final status removes the order at
   * once, and an `open` status sets the remaining size of a known order
   * (partial fill), also for an ACK that arrives later. An unknown `open`
   * order is left to the snapshot, because `orderUpdates` carries no trigger
   * or TP/SL details to build its row from.
   *
   * @param updates - The frame's order statuses.
   */
  #handleOrderUpdates(updates: OrderUpdatesWsEvent): void {
    const now = Date.now();
    const epoch = this.#clientService.getConnectionEpoch();
    this.#pruneStaleEpochReconciliation(epoch);
    const touchedDexs = new Set<string>();
    for (const { order, status, statusTimestamp } of updates) {
      const dex = parseAssetName(order.coin).dex ?? '';
      const bound = this.#userDataDexBindings.has(dex);
      if (bound) {
        touchedDexs.add(dex);
      }
      const final = status !== 'open' && status !== 'triggered';
      // The stream stays bound to the wallet while a HIP-3 DEX is disabled, so
      // its final statuses are still recorded; a delayed snapshot after the DEX
      // is enabled again must not bring the order back.
      if ((!bound && !final) || this.#isFinalOrder(order.oid, epoch)) {
        continue;
      }
      const previous = this.#openOrderOverlays.get(order.oid);
      if (
        previous?.statusTimestamp !== undefined &&
        previous.statusTimestamp > statusTimestamp
      ) {
        continue;
      }
      const sameVersionPrevious =
        previous !== undefined &&
        hasSameOriginalSize(previous.origSz, order.origSz)
          ? previous
          : undefined;
      const parsedOrderSz = parseBoundedNonNegativeDecimal(order.sz);
      if (!final && parsedOrderSz === null) {
        continue;
      }
      const parsedPreviousSz = sameVersionPrevious
        ? parseBoundedNonNegativeDecimal(sameVersionPrevious.sz)
        : null;
      const keepPrevious =
        sameVersionPrevious !== undefined &&
        parsedPreviousSz !== null &&
        (parsedOrderSz === null || parsedPreviousSz < parsedOrderSz);
      let effectiveSz = keepPrevious ? sameVersionPrevious.sz : order.sz;
      const fillBaseline = sameVersionPrevious?.streamSz ?? order.origSz;
      const parsedFillBaseline = parseBoundedNonNegativeDecimal(fillBaseline);
      const shrankSize =
        parsedOrderSz !== null &&
        parsedFillBaseline !== null &&
        parsedOrderSz < parsedFillBaseline;
      const mayChangePosition =
        status === 'filled' ||
        status === 'siblingFilledCanceled' ||
        status === 'liquidatedCanceled' ||
        shrankSize;
      if (bound && mayChangePosition) {
        this.#recordDexFillPositionSync(dex, epoch, statusTimestamp);
      }
      if (final) {
        this.#finalOrderIds.set(order.oid, epoch);
        this.#openOrderOverlays.delete(order.oid);
        this.#pendingOrderFills.delete(order.oid);
      } else {
        const previousStreamSz = sameVersionPrevious?.streamSz;
        const parsedPreviousStreamSz =
          previousStreamSz === undefined
            ? null
            : parseBoundedNonNegativeDecimal(previousStreamSz);
        let nextStreamSz =
          previousStreamSz !== undefined &&
          parsedPreviousStreamSz !== null &&
          parsedOrderSz !== null &&
          parsedPreviousStreamSz < parsedOrderSz
            ? previousStreamSz
            : order.sz;

        const pendingFill =
          sameVersionPrevious === undefined
            ? this.#pendingOrderFills.get(order.oid)
            : undefined;
        if (pendingFill !== undefined) {
          this.#pendingOrderFills.delete(order.oid);
        }
        const parsedOrigSz = parseBoundedNonNegativeDecimal(order.origSz);
        const fillBaselineSz =
          sameVersionPrevious?.fillBaselineSz ??
          (parsedOrigSz === null ? order.sz : order.origSz);
        const liveFilledSz =
          sameVersionPrevious?.liveFilledSz ??
          (pendingFill?.epoch === epoch ? pendingFill.filledSz : '0');

        if (
          sameVersionPrevious === undefined &&
          liveFilledSz !== '0' &&
          new BigNumber(liveFilledSz).gt(0)
        ) {
          const fillRemainingBn = new BigNumber(fillBaselineSz).minus(
            liveFilledSz,
          );
          if (fillRemainingBn.lte(0)) {
            this.#finalOrderIds.set(order.oid, epoch);
            this.#openOrderOverlays.delete(order.oid);
            continue;
          }
          const fillRemainingSz = fillRemainingBn.toFixed();
          if (fillRemainingBn.lt(effectiveSz)) {
            effectiveSz = fillRemainingSz;
          }
          if (fillRemainingBn.lt(nextStreamSz)) {
            nextStreamSz = fillRemainingSz;
          }
        }

        this.#openOrderOverlays.set(order.oid, {
          dex,
          sz: effectiveSz,
          origSz: order.origSz,
          fillBaselineSz,
          liveFilledSz,
          streamSz: nextStreamSz,
          statusTimestamp,
          seenAt: now,
          epoch,
          seenInSnapshot: previous?.seenInSnapshot ?? false,
        });
      }
    }
    for (const dex of touchedDexs) {
      this.#republishReconciledDexOrders(dex);
    }
  }

  /**
   * Reconcile live incremental `userFills` events into the open-orders cache
   * and arm per-DEX position-cache invalidation until `clearinghouseState`
   * catches up. Hyperliquid mainnet can deliver partial fills on `userFills`
   * without an intervening `orderUpdates` frame.
   *
   * Snapshot payloads (`isSnapshot === true`) are ignored; live fills are
   * deduplicated per connection epoch so replays or concurrent `userFills`
   * listeners never double-decrement an order's remaining size.
   *
   * @param expectedAddress - Wallet address bound to the active user-data stream.
   * @param data - Raw `userFills` WebSocket event.
   */
  #handleUserFillsForOrderReconciliation(
    expectedAddress: string,
    data: UserFillsWsEvent,
  ): void {
    if (
      !data ||
      data.isSnapshot === true ||
      !Array.isArray(data.fills) ||
      data.fills.length === 0
    ) {
      return;
    }
    if (
      typeof data.user === 'string' &&
      data.user.toLowerCase() !== expectedAddress.toLowerCase()
    ) {
      return;
    }

    const now = Date.now();
    const epoch = this.#clientService.getConnectionEpoch();
    this.#pruneStaleEpochReconciliation(epoch);
    const touchedDexs = new Set<string>();

    for (const fill of data.fills) {
      if (!fill || typeof fill !== 'object') {
        continue;
      }
      if (typeof fill.coin !== 'string' || fill.coin.length === 0) {
        continue;
      }
      const rawOid: unknown = fill.oid;
      const oid = typeof rawOid === 'bigint' ? Number(rawOid) : rawOid;
      if (typeof oid !== 'number' || !Number.isFinite(oid)) {
        continue;
      }
      const parsedFillSz = parseBoundedNonNegativeDecimal(fill.sz);
      if (parsedFillSz === null || parsedFillSz <= 0) {
        continue;
      }
      const fillSzBn = new BigNumber(fill.sz);
      if (!fillSzBn.isFinite() || fillSzBn.lte(0)) {
        continue;
      }

      const fillKey = buildReconciliationFillKey(oid, fill);
      if (this.#reconciledFillKeys.get(fillKey) === epoch) {
        continue;
      }
      if (this.#reconciledFillKeys.size >= MAX_RECONCILED_FILL_KEYS) {
        const oldestKey = this.#reconciledFillKeys.keys().next().value;
        if (oldestKey !== undefined) {
          this.#reconciledFillKeys.delete(oldestKey);
        }
      }
      this.#reconciledFillKeys.set(fillKey, epoch);

      const dex = parseAssetName(fill.coin).dex ?? '';
      const bound = this.#userDataDexBindings.has(dex);
      if (!bound) {
        continue;
      }

      const fillTime =
        typeof fill.time === 'number' &&
        Number.isFinite(fill.time) &&
        fill.time > 0
          ? fill.time
          : 0;
      this.#recordDexFillPositionSync(dex, epoch, fillTime);
      touchedDexs.add(dex);

      if (this.#isFinalOrder(oid, epoch)) {
        continue;
      }

      let overlay = this.#openOrderOverlays.get(oid);
      if (overlay === undefined) {
        const restingEntry = this.#reconciledRestingOrders.get(oid);
        const restingOrder =
          restingEntry?.dex === dex && restingEntry.epoch === epoch
            ? restingEntry.order
            : undefined;
        const venueOrder =
          restingOrder === undefined
            ? this.#findVenueOrderByOid(dex, oid)
            : undefined;
        const knownOrder = restingOrder ?? venueOrder;
        if (
          knownOrder !== undefined &&
          parseBoundedNonNegativeDecimal(knownOrder.sz) !== null
        ) {
          const parsedOrigSz = parseBoundedNonNegativeDecimal(
            knownOrder.origSz,
          );
          const fillBaselineSz =
            restingOrder !== undefined && parsedOrigSz !== null
              ? knownOrder.origSz
              : knownOrder.sz;
          const pendingFill = this.#pendingOrderFills.get(oid);
          const priorFilledSz =
            pendingFill?.epoch === epoch ? pendingFill.filledSz : '0';
          if (pendingFill !== undefined) {
            this.#pendingOrderFills.delete(oid);
          }
          overlay = {
            dex,
            sz: knownOrder.sz,
            origSz: knownOrder.origSz,
            fillBaselineSz,
            liveFilledSz: priorFilledSz,
            seenAt: now,
            epoch,
            seenInSnapshot: venueOrder !== undefined,
          };
          this.#openOrderOverlays.set(oid, overlay);
        }
      }

      if (overlay === undefined) {
        const existingPending = this.#pendingOrderFills.get(oid);
        const nextPendingFilled =
          existingPending?.epoch === epoch
            ? new BigNumber(existingPending.filledSz).plus(fillSzBn)
            : fillSzBn;
        if (
          !this.#pendingOrderFills.has(oid) &&
          this.#pendingOrderFills.size >= MAX_PENDING_ORDER_FILLS
        ) {
          const oldestOid = this.#pendingOrderFills.keys().next().value;
          if (oldestOid !== undefined) {
            this.#pendingOrderFills.delete(oldestOid);
          }
        }
        this.#pendingOrderFills.set(oid, {
          dex,
          filledSz: nextPendingFilled.toFixed(),
          seenAt: now,
          epoch,
        });
        continue;
      }

      const nextLiveFilledBn = new BigNumber(overlay.liveFilledSz).plus(
        fillSzBn,
      );
      const fillRemainingBn = new BigNumber(overlay.fillBaselineSz).minus(
        nextLiveFilledBn,
      );
      if (fillRemainingBn.lte(0)) {
        this.#finalOrderIds.set(oid, epoch);
        this.#openOrderOverlays.delete(oid);
        this.#pendingOrderFills.delete(oid);
      } else {
        const fillRemainingSz = fillRemainingBn.toFixed();
        const currentSzBn = new BigNumber(overlay.sz);
        overlay.sz = fillRemainingBn.lt(currentSzBn)
          ? fillRemainingSz
          : overlay.sz;
        overlay.liveFilledSz = nextLiveFilledBn.toFixed();
        if (
          overlay.streamSz === undefined ||
          fillRemainingBn.lt(overlay.streamSz)
        ) {
          overlay.streamSz = fillRemainingSz;
        }
        overlay.seenAt = now;
      }
    }

    for (const dex of touchedDexs) {
      this.#republishReconciledDexOrders(dex);
    }
  }

  /**
   * Capture the active user-data stream binding and connection epoch before
   * dispatching an order to the exchange. Pass the returned context to
   * `reconcileRestingOrderAck` so a deferred ACK that settles after a
   * reconnect, stream reset, DEX toggle, or account switch is ignored.
   *
   * @param symbol - Asset symbol (with optional HIP-3 DEX prefix) being ordered.
   * @returns The captured stream binding and connection epoch context.
   */
  public captureOrderAckContext(symbol: string): RestingOrderAckContext {
    const dex = parseAssetName(symbol).dex ?? '';
    return {
      binding: this.#userDataBinding,
      dexBinding: this.#userDataDexBindings.get(dex),
      epoch: this.#clientService.getConnectionEpoch(),
    };
  }

  /**
   * Show a resting order the exchange just acknowledged without waiting for
   * the next throttled `openOrders` snapshot. The order is kept until a
   * snapshot lists it and is dropped as soon as `orderUpdates` reports it
   * final, so the snapshot stays the authoritative order list.
   *
   * @param userAddress - The wallet that placed the order.
   * @param order - The acknowledged order, shaped as an `openOrders` row.
   * @param context - Optional pre-await stream binding and epoch context
   * captured via `captureOrderAckContext`; when provided, the ACK is skipped
   * if the initiating binding or connection epoch was retired.
   */
  public reconcileRestingOrderAck(
    userAddress: string,
    order: FrontendOrder,
    context?: RestingOrderAckContext,
  ): void {
    if (
      this.#userDataBinding?.address.toLowerCase() !== userAddress.toLowerCase()
    ) {
      return;
    }
    this.#ensureConnectionEpochWatch();
    const dex = parseAssetName(order.coin).dex ?? '';
    const epoch = this.#clientService.getConnectionEpoch();
    this.#pruneStaleEpochReconciliation(epoch);
    const dexBinding = this.#userDataDexBindings.get(dex);
    if (!dexBinding) {
      return;
    }
    if (
      context !== undefined &&
      (context.binding === undefined ||
        context.dexBinding === undefined ||
        context.binding !== this.#userDataBinding ||
        context.dexBinding !== dexBinding ||
        context.epoch !== epoch)
    ) {
      return;
    }
    if (this.#isFinalOrder(order.oid, epoch)) {
      return;
    }
    // Skip recording a late ACK if a current-epoch venue snapshot has already
    // listed this OID; otherwise, when orderUpdates is unavailable, a later
    // empty snapshot after cancellation would resurrect the ACK row.
    const venueOrders =
      this.#dexOrdersEpoch.get(dex) === epoch
        ? this.#dexVenueOrders.get(dex)
        : undefined;
    const overlay = this.#openOrderOverlays.get(order.oid);
    if (
      venueOrders?.some((existing) => existing.oid === order.oid) ||
      (overlay?.epoch === epoch && overlay.seenInSnapshot)
    ) {
      return;
    }
    const pendingFill = this.#pendingOrderFills.get(order.oid);
    if (pendingFill !== undefined) {
      this.#pendingOrderFills.delete(order.oid);
      if (
        pendingFill.epoch === epoch &&
        parseBoundedNonNegativeDecimal(order.sz) !== null
      ) {
        const parsedOrigSz = parseBoundedNonNegativeDecimal(order.origSz);
        const fillBaselineSz = parsedOrigSz === null ? order.sz : order.origSz;
        const fillRemainingBn = new BigNumber(fillBaselineSz).minus(
          pendingFill.filledSz,
        );
        if (fillRemainingBn.lte(0)) {
          this.#finalOrderIds.set(order.oid, epoch);
          this.#openOrderOverlays.delete(order.oid);
          return;
        }
        const fillRemainingSz = fillRemainingBn.toFixed();
        const currentSz =
          overlay !== undefined &&
          hasSameOriginalSize(overlay.origSz, order.origSz) &&
          parseBoundedNonNegativeDecimal(overlay.sz) !== null &&
          new BigNumber(overlay.sz).lt(fillRemainingBn)
            ? overlay.sz
            : fillRemainingSz;
        this.#openOrderOverlays.set(order.oid, {
          dex,
          sz: currentSz,
          origSz: order.origSz,
          fillBaselineSz,
          liveFilledSz: pendingFill.filledSz,
          streamSz: currentSz,
          statusTimestamp: overlay?.statusTimestamp,
          seenAt: Date.now(),
          epoch,
          seenInSnapshot: false,
        });
      }
    }
    this.#reconciledRestingOrders.set(order.oid, {
      dex,
      order,
      recordedAt: Date.now(),
      epoch,
    });
    this.#republishReconciledDexOrders(dex);
  }

  /**
   * Ensure the single user-wide `orderUpdates` subscription exists on the
   * shared subscription client. It only speeds up the order list, so a
   * failure is logged and the `openOrders` snapshots carry on alone.
   *
   * @param binding - The user-data binding the subscription belongs to.
   * @param subscriptionClient - The shared subscription client.
   */
  #ensureOrderUpdatesSubscription(
    binding: UserDataBinding,
    subscriptionClient: NonNullable<
      ReturnType<HyperLiquidClientService['getSubscriptionClient']>
    >,
  ): void {
    if (
      this.#orderUpdatesSubscription ||
      this.#orderUpdatesSubscriptionPromise
    ) {
      return;
    }
    const open = async (): Promise<void> => {
      try {
        const active: { subscription?: ISubscription } = {};
        const subscription = await subscriptionClient.orderUpdates(
          { user: binding.address },
          (data: OrderUpdatesWsEvent) => {
            if (this.#isCurrentUserDataStream(binding, subscriptionClient)) {
              this.#handleOrderUpdates(data);
            }
          },
          this.#failureOptions(
            subscriptionClient,
            [],
            'ensureOrderUpdatesSubscription',
            () => {
              if (
                this.#isCurrentUserDataStream(binding, subscriptionClient) &&
                (!active.subscription ||
                  this.#orderUpdatesSubscription === active.subscription)
              ) {
                this.#orderUpdatesSubscription = undefined;
              }
            },
          ),
        );
        active.subscription = subscription;
        if (!this.#isCurrentUserDataStream(binding, subscriptionClient)) {
          await subscription.unsubscribe().catch((error: Error) => {
            this.#logErrorUnlessClearing(
              ensureError(
                error,
                'HyperLiquidSubscriptionService.ensureOrderUpdatesSubscription',
              ),
              this.#getErrorContext(
                'ensureOrderUpdatesSubscription.retireLateSubscription',
              ),
            );
          });
          return;
        }
        this.#orderUpdatesSubscription = subscription;
      } catch (error) {
        this.#logErrorUnlessClearing(
          ensureError(
            error,
            'HyperLiquidSubscriptionService.ensureOrderUpdatesSubscription',
          ),
          this.#getErrorContext('ensureOrderUpdatesSubscription'),
        );
      }
    };
    const pending = open().finally(() => {
      if (this.#orderUpdatesSubscriptionPromise === pending) {
        this.#orderUpdatesSubscriptionPromise = undefined;
      }
    });
    this.#orderUpdatesSubscriptionPromise = pending;
  }

  /**
   * Ensure the single user-wide `userFills` subscription exists on the shared
   * subscription client for live partial-fill reconciliation. Like
   * `orderUpdates`, it only speeds up order reconciliation and position-cache
   * invalidation, so a failure is logged and snapshots carry on.
   *
   * @param binding - The user-data binding the subscription belongs to.
   * @param subscriptionClient - The shared subscription client.
   */
  #ensureOrderReconciliationFillsSubscription(
    binding: UserDataBinding,
    subscriptionClient: NonNullable<
      ReturnType<HyperLiquidClientService['getSubscriptionClient']>
    >,
  ): void {
    if (
      this.#orderReconciliationFillsSubscription ||
      this.#orderReconciliationFillsSubscriptionPromise ||
      typeof subscriptionClient.userFills !== 'function'
    ) {
      return;
    }
    const open = async (): Promise<void> => {
      try {
        const active: { subscription?: ISubscription } = {};
        const subscription = await subscriptionClient.userFills(
          { user: binding.address },
          (data: UserFillsWsEvent) => {
            if (this.#isCurrentUserDataStream(binding, subscriptionClient)) {
              this.#handleUserFillsForOrderReconciliation(
                binding.address,
                data,
              );
            }
          },
          this.#failureOptions(
            subscriptionClient,
            [],
            'ensureOrderReconciliationFillsSubscription',
            () => {
              if (
                this.#isCurrentUserDataStream(binding, subscriptionClient) &&
                (!active.subscription ||
                  this.#orderReconciliationFillsSubscription ===
                    active.subscription)
              ) {
                this.#orderReconciliationFillsSubscription = undefined;
              }
            },
          ),
        );
        active.subscription = subscription;
        if (!this.#isCurrentUserDataStream(binding, subscriptionClient)) {
          await subscription.unsubscribe().catch((error: Error) => {
            this.#logErrorUnlessClearing(
              ensureError(
                error,
                'HyperLiquidSubscriptionService.ensureOrderReconciliationFillsSubscription',
              ),
              this.#getErrorContext(
                'ensureOrderReconciliationFillsSubscription.retireLateSubscription',
              ),
            );
          });
          return;
        }
        this.#orderReconciliationFillsSubscription = subscription;
      } catch (error) {
        this.#logErrorUnlessClearing(
          ensureError(
            error,
            'HyperLiquidSubscriptionService.ensureOrderReconciliationFillsSubscription',
          ),
          this.#getErrorContext('ensureOrderReconciliationFillsSubscription'),
        );
      }
    };
    const pending = open().finally(() => {
      if (this.#orderReconciliationFillsSubscriptionPromise === pending) {
        this.#orderReconciliationFillsSubscriptionPromise = undefined;
      }
    });
    this.#orderReconciliationFillsSubscriptionPromise = pending;
  }

  /**
   * Forget the open-order sizes and ACK rows of a DEX whose streams are
   * retired. Its non-final frames are ignored while it is disabled, so those
   * may be outdated when it is enabled again. Final order ids are kept for the
   * current connection epoch (and terminal frames continue to be recorded
   * while the DEX is disabled).
   *
   * @param dex - The retired DEX identifier.
   */
  #forgetDexReconciliation(dex: string): void {
    for (const [oid, overlay] of this.#openOrderOverlays) {
      if (overlay.dex === dex) {
        this.#openOrderOverlays.delete(oid);
      }
    }
    for (const [oid, pendingFill] of this.#pendingOrderFills) {
      if (pendingFill.dex === dex) {
        this.#pendingOrderFills.delete(oid);
      }
    }
    for (const [oid, entry] of this.#reconciledRestingOrders) {
      if (entry.dex === dex) {
        this.#reconciledRestingOrders.delete(oid);
      }
    }
    this.#dexMaterializedAckOrders.delete(dex);
    this.#dexPendingFillPositionSync.delete(dex);
    this.#dexClearinghouseTimeFloor.delete(dex);
    this.#dexAcceptedClearinghouseTime.delete(dex);
  }

  /**
   * Unsubscribe the `orderUpdates` and reconciliation `userFills`
   * subscriptions and forget what they reported.
   *
   * @param context - Where it is torn down, for the log.
   */
  #teardownOrderUpdates(context: string): void {
    const subscription = this.#orderUpdatesSubscription;
    this.#orderUpdatesSubscription = undefined;
    this.#orderUpdatesSubscriptionPromise = undefined;
    const fillsSubscription = this.#orderReconciliationFillsSubscription;
    this.#orderReconciliationFillsSubscription = undefined;
    this.#orderReconciliationFillsSubscriptionPromise = undefined;
    this.#finalOrderIds.clear();
    this.#openOrderOverlays.clear();
    this.#reconciledFillKeys.clear();
    this.#pendingOrderFills.clear();
    this.#reconciledRestingOrders.clear();
    this.#dexMaterializedAckOrders.clear();
    this.#dexPendingFillPositionSync.clear();
    this.#dexClearinghouseTimeFloor.clear();
    this.#dexAcceptedClearinghouseTime.clear();
    this.#dexVenueOrders.clear();
    this.#reconciliationEpoch = undefined;
    subscription?.unsubscribe().catch((error: Error) => {
      this.#logErrorUnlessClearing(
        ensureError(error, `HyperLiquidSubscriptionService.${context}`),
        this.#getErrorContext(`${context}.orderUpdates`),
      );
    });
    fillsSubscription?.unsubscribe().catch((error: Error) => {
      this.#logErrorUnlessClearing(
        ensureError(error, `HyperLiquidSubscriptionService.${context}`),
        this.#getErrorContext(`${context}.orderReconciliationFills`),
      );
    });
  }

  /**
   * Whether the aggregated account covers the whole venue: every DEX the
   * current configuration requires has published an account slice on the
   * live connection, and the spot balance has loaded. A failed DEX
   * subscription or spot read leaves the account incomplete, and so does a
   * reconnect: per-DEX slices survive it, but until each DEX republishes they
   * describe the previous connection.
   *
   * @returns True when the aggregated account is the venue's full balance.
   */
  #isAccountSnapshotComplete(): boolean {
    return (
      this.#hasSpotForBoundWallet() &&
      this.#positionSnapshotDexs.size > 0 &&
      Array.from(this.#positionSnapshotDexs).every(
        (dexName) =>
          this.#dexAccountCache.has(dexName) &&
          this.#isPositionDexFresh(dexName),
      )
    );
  }

  #collectAggregatedOrders(): Order[] {
    const mainDexOrders = this.#dexOrdersCache.get('') ?? [];
    const hip3DexOrders = Array.from(this.#dexOrdersCache.entries())
      .filter(([key]) => key !== '')
      .flatMap(([, orders]) => orders);
    return [...mainDexOrders, ...hip3DexOrders];
  }

  /**
   * Collect complete-snapshot orders across all configured DEXs for the active
   * connection epoch.
   *
   * @param options - Scope and sizing requirements.
   * @param options.userAddress - Wallet the orders must belong to, if supplied.
   * @param options.requirePositionSizes - Refuse unresolved whole-position triggers.
   * @param options.excludeProvisionalAcks - Exclude unconfirmed ACK-only rows
   * until a venue `openOrders` snapshot confirms them. Defaults to true.
   * @returns Complete orders across all configured DEXs, or null until every
   * configured DEX has delivered its snapshot on the current connection.
   */
  #collectCompleteOrders(
    options: {
      userAddress?: string;
      requirePositionSizes?: boolean;
      excludeProvisionalAcks?: boolean;
    } = {},
  ): Order[] | null {
    const {
      userAddress,
      requirePositionSizes,
      excludeProvisionalAcks = true,
    } = options;
    if (userAddress !== undefined && !this.#hasUserDataWallet(userAddress)) {
      return null;
    }
    if (!this.#dexDiscoveryComplete || this.#accountSnapshotDexs.size === 0) {
      return null;
    }

    const epoch = this.#clientService.getConnectionEpoch();
    const orders: Order[] = [];
    for (const dex of this.#accountSnapshotDexs) {
      const slice = this.#dexOrdersCache.get(dex);
      if (slice === undefined || this.#dexOrdersEpoch.get(dex) !== epoch) {
        return null;
      }
      const materialized = excludeProvisionalAcks
        ? this.#dexMaterializedAckOrders.get(dex)
        : undefined;
      const filteredSlice =
        materialized?.epoch === epoch && materialized.orderIds.size > 0
          ? slice.filter((order) => !materialized.orderIds.has(order.orderId))
          : slice;
      if (
        requirePositionSizes &&
        filteredSlice.some(
          (order) => order.isPositionTpsl && Number(order.originalSize) === 0,
        )
      ) {
        return null;
      }
      orders.push(...filteredSlice);
    }
    return orders;
  }

  /**
   * Aggregate data from all DEX caches and notify subscribers if data changed
   * Used by both webData3 callback and fallback subscription callbacks
   */
  #aggregateAndNotifySubscribers(): void {
    const binding = this.#userDataBinding;
    this.#notifyAccountSubscribers();
    if (binding !== this.#userDataBinding) {
      return;
    }

    this.#notifyCompleteSnapshots(binding);
    if (binding !== this.#userDataBinding) {
      return;
    }

    // Wait for all expected DEXs to send initial data before notifying
    // This ensures positions from all DEXs appear simultaneously
    if (this.#expectedDexs.size > 0) {
      const allDexsInitialized = Array.from(this.#expectedDexs).every((dex) =>
        this.#initializedDexs.has(dex),
      );
      if (!allDexsInitialized) {
        this.#deps.debugLogger.log(
          'Waiting for all DEXs to send initial data',
          {
            expected: Array.from(this.#expectedDexs),
            initialized: Array.from(this.#initializedDexs),
          },
        );
        return; // Don't notify yet - waiting for more DEXs
      }
    }

    // Retire any prior-epoch ACK-only rows before aggregating across DEXs so
    // another DEX publishing first cannot carry forward a provisional row from
    // an older connection.
    this.#pruneStaleEpochReconciliation(
      this.#clientService.getConnectionEpoch(),
    );

    // Aggregate data from all DEX caches
    // Order: Main DEX (crypto perps) first, then HIP-3 DEXs
    const mainDexPositions = this.#dexPositionsCache.get('') ?? [];
    const hip3DexPositions = Array.from(this.#dexPositionsCache.entries())
      .filter(([key]) => key !== '')
      .flatMap(([, positions]) => positions);
    const aggregatedPositions = [...mainDexPositions, ...hip3DexPositions];

    const aggregatedOrders = this.#collectAggregatedOrders();

    const ordersHash = this.#hashOrders(aggregatedOrders);
    const ordersChanged = ordersHash !== this.#cachedOrdersHash;
    this.#updatePublishedPositions(aggregatedPositions)?.();

    if (ordersChanged && binding === this.#userDataBinding) {
      this.#cachedOrders = aggregatedOrders;
      this.#cachedOrdersHash = ordersHash;
      this.#ordersCacheInitialized = true; // Mark cache as initialized
      this.#orderSubscribers.forEach((callback) => {
        callback(aggregatedOrders);
      });
    }
  }

  #hashCompleteSnapshot(payload: unknown): string {
    const scope = [
      this.#clientService.getConnectionEpoch(),
      [...this.#accountSnapshotDexs],
    ];
    return JSON.stringify([scope, payload]);
  }

  #notifyCompleteSnapshots(binding: UserDataBinding | undefined): void {
    if (
      this.#completePositionSubscribers.size === 0 &&
      this.#completeOrderSubscribers.size === 0
    ) {
      return;
    }
    // Complete snapshots compare the full serialized payload (including
    // timestamps and metadata) along with connection epoch and DEX scope.
    if (this.#completePositionSubscribers.size > 0) {
      const positions = this.getFreshPositionsForAllDexs();
      if (positions !== null) {
        const hash = this.#hashCompleteSnapshot(positions);
        if (hash !== this.#completePositionsHash) {
          this.#completePositionsHash = hash;
          for (const callback of this.#completePositionSubscribers) {
            if (binding !== this.#userDataBinding) {
              return;
            }
            callback(positions);
          }
        }
      }
    }
    if (
      binding !== this.#userDataBinding ||
      this.#completeOrderSubscribers.size === 0
    ) {
      return;
    }
    const orders = this.#collectCompleteOrders();
    if (orders === null) {
      return;
    }
    const hash = this.#hashCompleteSnapshot(orders);
    if (hash !== this.#completeOrdersHash) {
      this.#completeOrdersHash = hash;
      for (const callback of this.#completeOrderSubscribers) {
        if (binding !== this.#userDataBinding) {
          return;
        }
        callback(orders);
      }
    }
  }

  #invalidateDexProtectionCoverage(dex: string): (() => void) | undefined {
    const markOrders = (
      orders?: PositionTriggerOrder[],
    ): PositionTriggerOrder[] | undefined =>
      orders?.map((order) => ({ ...order, coverageUnavailable: true }));
    const markPosition = (position: Position): Position => ({
      ...position,
      takeProfitOrders: markOrders(position.takeProfitOrders),
      stopLossOrders: markOrders(position.stopLossOrders),
    });

    const retainedPositions = this.#dexPositionsCache.get(dex);
    if (retainedPositions?.length) {
      this.#dexPositionsCache.set(dex, retainedPositions.map(markPosition));
    }

    // During reconnect the snapshot gate is closed. Change only previously
    // published positions on this DEX, leaving unverified orders untouched.
    if (!this.#cachedPositions) {
      return undefined;
    }
    return this.#updatePublishedPositions(
      this.#cachedPositions.map((position) =>
        (parseAssetName(position.symbol).dex ?? '') === dex
          ? markPosition(position)
          : position,
      ),
    );
  }

  #updatePublishedPositions(positions: Position[]): (() => void) | undefined {
    const hash = this.#hashPositions(positions);
    if (hash === this.#cachedPositionsHash) {
      return undefined;
    }
    this.#cachedPositions = positions;
    this.#cachedPositionsHash = hash;
    this.#positionsCacheInitialized = true;
    const subscribers = [...this.#positionSubscribers];
    return () => {
      if (this.#cachedPositions === positions) {
        for (const callback of subscribers) {
          if (this.#positionSubscribers.has(callback)) {
            callback(positions);
          }
        }
      }
    };
  }

  #hashAccountAvailability(account: AccountState): string {
    return `${this.#hashAccountState(account)}:${
      this.#isAccountSnapshotComplete() ? 'complete' : 'incomplete'
    }`;
  }

  #notifyAccountSubscribers(): void {
    const sourceAddress = this.#userDataBinding?.address.toLowerCase();
    const account = this.#aggregateAccountStates();
    const hash = account ? this.#hashAccountAvailability(account) : '';
    if (hash === this.#cachedAccountHash) {
      return;
    }
    this.#cachedAccountHash = hash;
    this.#accountSubscribers.forEach((callback) => {
      try {
        callback(account ?? null, sourceAddress);
      } catch (error) {
        this.#logErrorUnlessClearing(
          ensureError(
            error,
            'HyperLiquidSubscriptionService.notifyAccountSubscribers',
          ),
          this.#getErrorContext('notifyAccountSubscribers'),
        );
      }
    });
  }

  /**
   * Clean up webData3 subscription when no longer needed
   */
  #cleanupSharedWebData3ISubscription(): void {
    const totalSubscribers =
      this.#positionSubscriberCount +
      this.#orderSubscriberCount +
      this.#accountSubscribers.size +
      this.#oiCapSubscriberCount;

    if (totalSubscribers <= 0) {
      this.#clearConnectionEpochWatch();
      this.#userDataBinding = undefined;
      this.#webData3SubscriptionPromise = undefined;
      this.#finishDexDiscoveryWait();
      // Cleanup webData3 subscription (covers all DEXs)
      if (this.#webData3Subscriptions.size > 0) {
        this.#webData3Subscriptions.forEach((subscription, dexName) => {
          subscription.unsubscribe().catch((error: Error) => {
            this.#logErrorUnlessClearing(
              ensureError(
                error,
                'HyperLiquidSubscriptionService.cleanupSharedWebData3ISubscription',
              ),
              this.#getErrorContext(
                'cleanupSharedWebData3ISubscription.webData3',
                {
                  dex: dexName,
                },
              ),
            );
          });
        });
        this.#webData3Subscriptions.clear();
      }

      // Cleanup spotState subscriptions (per-user). Bump generation +
      // drop in-flight promises so a racing #ensureSpotStateSubscription
      // continuation discards its subscription rather than rehydrating
      // #spotStateSubscriptions after this clear.
      this.#spotStateSubscriptionGeneration += 1;
      this.#spotStateSubscriptionPromises.clear();
      if (this.#spotStateSubscriptions.size > 0) {
        this.#spotStateSubscriptions.forEach((subscription, user) => {
          subscription.unsubscribe().catch((error: Error) => {
            this.#logErrorUnlessClearing(
              ensureError(
                error,
                'HyperLiquidSubscriptionService.cleanupSharedWebData3ISubscription',
              ),
              this.#getErrorContext(
                'cleanupSharedWebData3ISubscription.spotState',
                { user },
              ),
            );
          });
        });
        this.#spotStateSubscriptions.clear();
      }

      // Cleanup individual subscriptions (clearinghouseState + openOrders)
      if (this.#clearinghouseStateSubscriptions.size > 0) {
        this.#clearinghouseStateSubscriptions.forEach(
          (subscription, dexName) => {
            subscription.unsubscribe().catch((error: Error) => {
              this.#logErrorUnlessClearing(
                ensureError(
                  error,
                  'HyperLiquidSubscriptionService.cleanupSharedWebData3ISubscription',
                ),
                this.#getErrorContext(
                  'cleanupSharedWebData3ISubscription.clearinghouseState',
                  {
                    dex: dexName,
                  },
                ),
              );
            });
          },
        );
        this.#clearinghouseStateSubscriptions.clear();
      }

      if (this.#openOrdersSubscriptions.size > 0) {
        this.#openOrdersSubscriptions.forEach((subscription, dexName) => {
          subscription.unsubscribe().catch((error: Error) => {
            this.#logErrorUnlessClearing(
              ensureError(
                error,
                'HyperLiquidSubscriptionService.cleanupSharedWebData3ISubscription',
              ),
              this.#getErrorContext(
                'cleanupSharedWebData3ISubscription.openOrders',
                {
                  dex: dexName,
                },
              ),
            );
          });
        });
        this.#openOrdersSubscriptions.clear();
      }

      this.#teardownOrderUpdates('cleanupSharedWebData3ISubscription');

      // Clear pending subscription promises (race condition prevention)
      this.#pendingClearinghouseSubscriptions.clear();
      this.#pendingOpenOrdersSubscriptions.clear();

      // Clear subscriber counts
      this.#positionSubscriberCount = 0;
      this.#orderSubscriberCount = 0;
      this.#oiCapSubscriberCount = 0;

      // Clear per-DEX caches
      this.#dexPositionsCache.clear();
      this.#dexOrdersCache.clear();
      this.#dexRawOrdersCache.clear();
      this.#dexOrdersEpoch.clear();
      this.#dexAccountCache.clear();

      // Clear DEX tracking for synchronized notifications
      this.#expectedDexs.clear();
      this.#positionSnapshotDexs.clear();
      this.#accountSnapshotDexs.clear();
      this.#userDataDexBindings.clear();
      this.#initializedDexs.clear();
      this.#dexPositionsEpoch.clear();

      // Clear aggregated caches
      this.#cachedPositions = null;
      this.#cachedOrders = null;
      this.#cachedSpotState = null;
      this.#crossMarginSpot = null;
      this.#streamedAbstraction = null;
      this.#crossMarginAccountDexs.clear();
      this.#abstractionModeRevision += 1;
      this.#cachedSpotStateUserAddress = null;
      this.#abstractionModeByUser.clear();
      this.#abstractionModeLastWsRefreshAtByUser.clear();
      // Drop in-flight refresh handles so stale hanging userAbstraction
      // requests from the prior connection can't be awaited by future calls.
      this.#abstractionModeInflightByUser.clear();
      // Bump generation so any in-flight spot fetch from a prior user discards
      // its result instead of re-populating the cache post-cleanup.
      this.#spotStateGeneration += 1;
      this.#spotStatePromise = undefined;
      this.#spotStatePromiseUserAddress = undefined;
      this.#ordersCacheInitialized = false; // Reset cache initialization flag
      this.#positionsCacheInitialized = false; // Reset cache initialization flag

      // Clear hash caches
      this.#cachedPositionsHash = '';
      this.#completePositionsHash = '';
      this.#completeOrdersHash = '';
      this.#cachedOrdersHash = '';
      this.#cachedAccountHash = '';

      this.#deps.debugLogger.log(
        'All multi-DEX subscriptions cleaned up (webData3 + individual subscriptions)',
      );
    }
  }

  /**
   * Refuse a user-data subscription for another wallet than the one the shared
   * user-data streams are open for: their caches and frames are that wallet's.
   *
   * @param accountId - Optional CAIP account ID; defaults to the selected one.
   * @throws `PROVIDER_NOT_AVAILABLE` while another wallet is bound.
   */
  #assertUserDataWallet(accountId?: CaipAccountId): void {
    const bound = this.#userDataBinding?.address.toLowerCase();
    if (bound === undefined) {
      return;
    }
    let requested: string;
    try {
      requested = this.#walletService
        .getAccountStreamAddress(accountId)
        .toLowerCase();
    } catch {
      // No wallet to compare; opening the stream reports that itself.
      return;
    }
    if (bound !== requested) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE);
    }
  }

  /**
   * Subscribe to live position updates with TP/SL data
   *
   * @param params - The subscription parameters including callback and account ID.
   * @returns A cleanup function to unsubscribe from position updates.
   */
  public subscribeToPositions(params: SubscribePositionsParams): () => void {
    const { callback, accountId, includeSnapshotStatus, onError } = params;
    this.#assertUserDataWallet(accountId);
    const scopedUserAddress = includeSnapshotStatus
      ? this.#walletService.getAccountStreamAddress(accountId)
      : undefined;
    const subscribers = includeSnapshotStatus
      ? this.#completePositionSubscribers
      : this.#positionSubscribers;
    const deliver = includeSnapshotStatus
      ? (positions: Position[]): void => {
          if (scopedUserAddress && this.#hasUserDataWallet(scopedUserAddress)) {
            callback(positions, true);
          }
        }
      : (positions: Position[]): void => {
          callback(positions);
        };
    subscribers.add(deliver);
    this.#positionSubscriberCount += 1;
    const stopErrors = this.#listenForErrors('userData', onError);
    let disposed = false;
    const unsubscribe = (): void => {
      if (disposed) {
        return;
      }
      disposed = true;
      stopErrors();
      if (!subscribers.delete(deliver)) {
        return;
      }
      // An empty opt-in set stops refreshing the dedup hash, so a stale hash
      // could suppress the next resubscriber's first change.
      if (this.#completePositionSubscribers.size === 0) {
        this.#completePositionsHash = '';
      }
      this.#positionSubscriberCount -= 1;
      this.#cleanupSharedWebData3ISubscription();
    };

    // Replay is synchronous. A failed callback has no cleanup handle yet.
    try {
      if (includeSnapshotStatus) {
        const positions = this.getFreshPositionsForAllDexs(
          false,
          scopedUserAddress,
        );
        if (positions !== null) {
          callback(positions, true);
        }
      } else if (this.#cachedPositions) {
        callback(this.#cachedPositions);
      }
    } catch (error) {
      unsubscribe();
      throw error;
    }

    // Ensure shared subscription is active
    this.#ensureSharedWebData3Subscription(accountId).catch((error) => {
      this.#reportSubscriptionError('subscribeToPositions', error, onError);
    });

    return unsubscribe;
  }

  /**
   * Subscribe to open interest cap updates
   * OI caps are extracted from the shared webData3 subscription (zero additional overhead)
   *
   * @param params - The subscription parameters including callback and account ID.
   * @returns A cleanup function to unsubscribe from OI cap updates.
   */
  public subscribeToOICaps(params: SubscribeOICapsParams): () => void {
    const { callback, accountId, onError } = params;
    this.#assertUserDataWallet(accountId);

    // Create subscription (per-registration wrapper scopes cleanup to this handle)
    const deliver = (caps: string[]): void => {
      callback(caps);
    };
    this.#oiCapSubscribers.add(deliver);

    // Increment OI cap subscriber count
    this.#oiCapSubscriberCount += 1;
    const stopErrors = this.#listenForErrors('userData', onError);
    let disposed = false;
    const unsubscribe = (): void => {
      if (disposed) {
        return;
      }
      disposed = true;
      stopErrors();
      if (!this.#oiCapSubscribers.delete(deliver)) {
        return;
      }
      this.#oiCapSubscriberCount -= 1;
      this.#cleanupSharedWebData3ISubscription();
    };

    // Replay is synchronous. A failed callback has no cleanup handle yet.
    try {
      if (this.#cachedOICaps) {
        callback(this.#cachedOICaps);
      }
    } catch (error) {
      unsubscribe();
      throw error;
    }

    // Ensure webData3 subscription is active (OI caps come from webData3)
    this.#ensureSharedWebData3Subscription(accountId).catch((error) => {
      this.#reportSubscriptionError('subscribeToOICaps', error, onError);
    });

    return unsubscribe;
  }

  /**
   * Check if OI caps cache has been initialized
   * Useful for preventing UI flashing before first data arrives
   *
   * @returns True if the condition is met.
   */
  public isOICapsCacheInitialized(): boolean {
    return this.#oiCapsCacheInitialized;
  }

  /**
   * Log a subscription that could not open and tell its subscriber.
   *
   * @param method - The subscribe method.
   * @param error - The failure.
   * @param onError - The subscriber's error handler.
   */
  #reportSubscriptionError(
    method: string,
    error: unknown,
    onError: ((error: Error) => void) | undefined,
  ): void {
    const safeError = ensureError(
      error,
      `HyperLiquidSubscriptionService.${method}`,
    );
    this.#logErrorUnlessClearing(safeError, this.#getErrorContext(method));
    onError?.(safeError);
  }

  /**
   * Tell a subscription's error handler about later failures of a venue feed
   * it reads, such as a restore after a reconnect that fails.
   *
   * @param feed - The venue feed.
   * @param onError - The subscriber's error handler.
   * @returns A function that stops it.
   */
  #listenForErrors(
    feed: string,
    onError: ((error: Error) => void) | undefined,
  ): () => void {
    if (!onError) {
      return () => undefined;
    }
    // One handler may belong to several subscriptions.
    const handler = (error: Error): void => onError(error);
    const handlers = this.#errorHandlers.get(feed) ?? new Set();
    this.#errorHandlers.set(feed, handlers);
    handlers.add(handler);
    return () => {
      handlers.delete(handler);
      if (handlers.size === 0 && this.#errorHandlers.get(feed) === handlers) {
        this.#errorHandlers.delete(feed);
      }
    };
  }

  /**
   * Log a venue feed's failure and tell every subscription that reads it.
   *
   * @param feed - The venue feed.
   * @param method - Where it failed, for the log.
   * @param error - The failure.
   * @param context - Log context.
   */
  #reportFeedError(
    feed: string,
    method: string,
    error: unknown,
    context?: Record<string, unknown>,
  ): void {
    const safeError = ensureError(
      error,
      `HyperLiquidSubscriptionService.${method}`,
    );
    this.#logErrorUnlessClearing(
      safeError,
      this.#getErrorContext(method, context),
    );
    for (const handler of [...(this.#errorHandlers.get(feed) ?? [])]) {
      handler(safeError);
    }
  }

  /**
   * SDK options for a shared subscription: after a confirmed one fails (the
   * venue refuses it when the SDK restores it on a socket that came back), the
   * SDK has dropped it. Forget it, so that the next reader opens it again, and
   * tell its readers. A connection that ended for good is restored as a whole.
   *
   * @param client - The client the subscription is opened on.
   * @param feeds - The venue feeds the subscription serves.
   * @param method - Where it failed, for the log.
   * @param forget - Drops what is held for the subscription.
   * @returns The options.
   */
  #failureOptions(
    client: ReturnType<HyperLiquidClientService['getSubscriptionClient']>,
    feeds: string[],
    method: string,
    forget: () => void,
  ): { onError: (error: Error) => void } {
    return {
      onError: (error): void => {
        if (
          this.#clientService.getSubscriptionClient() !== client ||
          this.#clientService.isConnectionTerminated()
        ) {
          return;
        }
        forget();
        if (feeds.length === 0) {
          this.#logErrorUnlessClearing(
            ensureError(error, `HyperLiquidSubscriptionService.${method}`),
            this.#getErrorContext(method),
          );
          return;
        }
        feeds.forEach((feed) => this.#reportFeedError(feed, method, error));
      },
    };
  }

  /**
   * Subscribe to live order fill updates
   * Shares subscriptions per accountId to avoid duplicate WebSocket connections
   *
   * @param params - The subscription parameters including callback and account ID.
   * @returns A cleanup function to unsubscribe from order fill updates.
   */
  public subscribeToOrderFills(params: SubscribeOrderFillsParams): () => void {
    const { callback, accountId, onError } = params;
    // Normalize accountId: undefined -> 'default' for Map key
    const normalizedAccountId = accountId ?? 'default';
    const unsubscribe = this.#createSubscription(
      this.#orderFillSubscribers,
      callback,
      normalizedAccountId,
    );

    const stopErrors = this.#listenForErrors(
      `orderFills:${normalizedAccountId}`,
      onError,
    );

    // Ensure subscription is established for this accountId
    this.#ensureOrderFillISubscription(accountId).catch((error) => {
      this.#reportSubscriptionError('subscribeToOrderFills', error, onError);
    });

    return () => {
      stopErrors();
      unsubscribe();

      // If no more subscribers for this accountId, clean up subscription
      const subscribers = this.#orderFillSubscribers.get(normalizedAccountId);
      if (!subscribers || subscribers.size === 0) {
        const subscription =
          this.#orderFillSubscriptions.get(normalizedAccountId);
        if (subscription) {
          subscription.unsubscribe().catch((error: Error) => {
            this.#logErrorUnlessClearing(
              ensureError(
                error,
                'HyperLiquidSubscriptionService.subscribeToOrderFills',
              ),
              this.#getErrorContext('subscribeToOrderFills.unsubscribe'),
            );
          });
          this.#orderFillSubscriptions.delete(normalizedAccountId);
        }
        // Invalidate any open still in flight for this account: without this
        // its continuation installs a live socket nobody is listening to.
        this.#bumpOrderFillGeneration(normalizedAccountId);
        this.#pendingOrderFillSubscriptions.delete(normalizedAccountId);
      }
    };
  }

  /**
   * Ensure order fill subscription is active for the given accountId
   * Shares subscription across all callbacks for the same accountId
   *
   * @param accountId - Optional CAIP account ID to subscribe for.
   * @returns A promise that resolves when the subscription is established.
   */
  async #ensureOrderFillISubscription(
    accountId?: CaipAccountId,
  ): Promise<void> {
    // Normalize accountId: undefined -> 'default' for Map key
    const normalizedAccountId = accountId ?? 'default';

    // If subscription already exists, no need to create another
    if (this.#orderFillSubscriptions.has(normalizedAccountId)) {
      return;
    }

    // Another caller is already opening this account's socket. Await it so
    // subscribe + reconnect do not race two userFills opens onto one key.
    // The owner of the pending open logs its failure, so swallow it here and
    // fall through to open our own. Re-read after each wait: several waiters
    // resume together and only the first should start the replacement open.
    let pending = this.#pendingOrderFillSubscriptions.get(normalizedAccountId);
    while (pending) {
      await pending.catch(() => undefined);
      if (this.#orderFillSubscriptions.has(normalizedAccountId)) {
        return;
      }
      pending = this.#pendingOrderFillSubscriptions.get(normalizedAccountId);
    }

    // A discarded open resolves without registering; if the last subscriber
    // left meanwhile, opening now would cache frames nobody is listening to.
    const subscribers = this.#orderFillSubscribers.get(normalizedAccountId);
    if (!subscribers || subscribers.size === 0) {
      return;
    }

    // Captured once here, spanning the whole open including the client
    // handshake. Capturing inside the open would let a bump that lands during
    // the handshake be adopted as the baseline and silently forgotten.
    const startGeneration = this.#orderFillGeneration(normalizedAccountId);
    const subscriptionPromise = this.#createOrderFillSubscription(
      normalizedAccountId,
      accountId,
      startGeneration,
    );
    this.#pendingOrderFillSubscriptions.set(
      normalizedAccountId,
      subscriptionPromise,
    );
    try {
      await subscriptionPromise;
    } finally {
      // Delete by identity: a reconnect may have cleared the map and installed
      // a newer open behind this one, which must not be evicted here.
      if (
        this.#pendingOrderFillSubscriptions.get(normalizedAccountId) ===
        subscriptionPromise
      ) {
        this.#pendingOrderFillSubscriptions.delete(normalizedAccountId);
      }
    }
  }

  /**
   * Open one userFills subscription and register it for teardown.
   *
   * @param normalizedAccountId - Map key for this account ('default' when unset).
   * @param accountId - Optional CAIP account ID to resolve the address from.
   * @param startGeneration - This account's generation when the open began.
   * @returns A promise that resolves once the subscription is registered.
   */
  async #createOrderFillSubscription(
    normalizedAccountId: string,
    accountId: CaipAccountId | undefined,
    startGeneration: number,
  ): Promise<void> {
    // Bootstrap the client inline rather than recursing: a recursive call
    // would re-read the generation after the handshake and adopt a bump that
    // landed during it as its own baseline.
    let subscriptionClient = this.#clientService.getSubscriptionClient();
    if (!subscriptionClient) {
      await this.#clientService.ensureSubscriptionClient(
        this.#walletService.createWalletAdapter(),
      );
      subscriptionClient = this.#clientService.getSubscriptionClient();
      if (!subscriptionClient) {
        throw new Error('SubscriptionClient not available');
      }
    }

    const userAddress =
      await this.#walletService.getUserAddressWithDefault(accountId);

    // userFills returns a Promise<ISubscription>, need to await it
    const subscription = await subscriptionClient.userFills(
      { user: userAddress },
      (data: UserFillsWsEvent) => {
        // A frame queued before an unsubscribe or reconnect must not mutate
        // the replacement's cache or reach its subscribers.
        if (
          startGeneration !== this.#orderFillGeneration(normalizedAccountId)
        ) {
          return;
        }
        // Build a Map for O(1) lookup instead of O(n) find per fill
        const orderMap = new Map<string, string>();
        if (this.#cachedOrders) {
          for (const order of this.#cachedOrders) {
            if (order.detailedOrderType) {
              orderMap.set(order.orderId, order.detailedOrderType);
            }
          }
        }
        const orderFills: OrderFill[] = data.fills.map((fill) => {
          const oid = fill.oid.toString();
          // Same execution id the REST path builds, so a client merging
          // history with this stream recognises one execution reported
          // twice, and keeps two executions that merely look alike.
          const fillId = buildHyperLiquidFillId(fill);
          return {
            orderId: oid,
            ...(fillId === undefined ? {} : { fillId }),
            symbol: fill.coin,
            side: fill.side,
            size: fill.sz,
            price: fill.px,
            fee: fill.fee,
            timestamp: fill.time,
            pnl: fill.closedPnl,
            direction: fill.dir,
            feeToken: fill.feeToken,
            startPosition: fill.startPosition,
            liquidation: fill.liquidation
              ? {
                  liquidatedUser: fill.liquidation.liquidatedUser,
                  markPx: fill.liquidation.markPx,
                  method: fill.liquidation.method,
                }
              : undefined,
            detailedOrderType: orderMap.get(oid),
          };
        });

        // Cache fills for cache-first pattern (similar to price caching)
        // This allows getOrFetchFills() to return cached data without REST API calls
        if (data.isSnapshot) {
          // Snapshot: replace cache with initial historical data, sorted newest first
          this.#cachedFills = [...orderFills]
            .sort((a, b) => b.timestamp - a.timestamp)
            .slice(0, 100);
          this.#fillsCacheInitialized = true;
        } else {
          // Streaming: prepend new fills to existing (newest first)
          this.#cachedFills = [
            ...orderFills,
            ...(this.#cachedFills ?? []),
          ].slice(0, 100);
        }

        // Distribute to all callbacks for this accountId
        const subscribers = this.#orderFillSubscribers.get(normalizedAccountId);
        if (subscribers) {
          subscribers.forEach((callback) => {
            callback(orderFills, data.isSnapshot);
          });
        }

        // Also feed live incremental fills for the bound user-data wallet into
        // open-order reconciliation and position-cache invalidation (deduped by
        // fill identity so concurrent listeners never double-decrement).
        if (
          data.isSnapshot !== true &&
          this.#userDataBinding !== undefined &&
          this.#userDataBinding.address.toLowerCase() ===
            userAddress.toLowerCase() &&
          this.#isCurrentUserDataStream(
            this.#userDataBinding,
            subscriptionClient,
          )
        ) {
          this.#handleUserFillsForOrderReconciliation(userAddress, data);
        }
      },
      this.#failureOptions(
        subscriptionClient,
        [`orderFills:${normalizedAccountId}`],
        'createOrderFillSubscription',
        () => this.#orderFillSubscriptions.delete(normalizedAccountId),
      ),
    );

    // Teardown, clearAll, or a reconnect may have run while this open was in
    // flight. Rehydrating the map here would leave a socket with no
    // subscribers, or clobber the live replacement — so drop ours instead.
    const subscribers = this.#orderFillSubscribers.get(normalizedAccountId);
    if (
      startGeneration !== this.#orderFillGeneration(normalizedAccountId) ||
      this.#orderFillSubscriptions.has(normalizedAccountId) ||
      !subscribers ||
      subscribers.size === 0
    ) {
      subscription.unsubscribe().catch(() => undefined);
      return;
    }
    this.#orderFillSubscriptions.set(normalizedAccountId, subscription);
  }

  /**
   * Subscribe to venue-native TWAP lifecycle updates.
   *
   * HyperLiquid pushes the same `twapHistory` payload the REST read returns,
   * so the caller supplies the adapter that turns raw history entries into
   * `TwapOrder`s. That keeps the venue-shape knowledge in the provider and
   * leaves this service owning transport, fan-out, and teardown only.
   *
   * The venue streams schedule state and slice fills on two channels. Both are
   * open while the account has a subscriber, and each slice fill raises its
   * schedule's fills and execution totals, so no read is needed to follow a
   * running schedule.
   *
   * @param params - Subscription parameters including callback and account ID.
   * @param params.callback - Receives adapted TWAP schedules, newest first.
   * @param params.accountId - Optional CAIP account ID; defaults to selected.
   * @param params.adapt - Maps raw venue payloads to TWAP schedules and fills.
   * @param params.onError - Receives a failure to open the streams.
   * @returns A cleanup function to unsubscribe from TWAP updates.
   */
  public subscribeToTwapOrders(
    params: SubscribeTwapOrdersParams & { adapt: TwapOrderAdapter },
  ): () => void {
    const { callback, accountId, adapt, onError } = params;
    const normalizedAccountId = accountId ?? 'default';
    const unsubscribe = this.#createSubscription(
      this.#twapOrderSubscribers,
      callback,
      normalizedAccountId,
    );
    this.#twapOrderAdapters.set(normalizedAccountId, adapt);

    // The venue sends its snapshot once per socket, so a subscriber joining an
    // already-open socket would otherwise see nothing until the next delta —
    // which may never come once schedules are idle. Replay what the socket has
    // already accumulated, mirroring the cached-data replay subscribeToOrders
    // does.
    const cached = this.#cachedTwapOrders.get(normalizedAccountId);
    if (cached && cached.size > 0) {
      callback(
        [...cached.values()].sort(
          (left, right) => right.startedAt - left.startedAt,
        ),
        true,
      );
    }

    const stopErrors = this.#listenForErrors(
      `twapOrders:${normalizedAccountId}`,
      onError,
    );
    this.#ensureTwapOrderSubscription(accountId, adapt).catch((error) => {
      this.#reportSubscriptionError('subscribeToTwapOrders', error, onError);
    });

    return () => {
      stopErrors();
      unsubscribe();

      const subscribers = this.#twapOrderSubscribers.get(normalizedAccountId);
      if (!subscribers || subscribers.size === 0) {
        const subscription =
          this.#twapOrderSubscriptions.get(normalizedAccountId);
        if (subscription) {
          subscription.unsubscribe().catch((error: Error) => {
            this.#logErrorUnlessClearing(
              ensureError(
                error,
                'HyperLiquidSubscriptionService.subscribeToTwapOrders',
              ),
              this.#getErrorContext('subscribeToTwapOrders.unsubscribe'),
            );
          });
          this.#twapOrderSubscriptions.delete(normalizedAccountId);
        }
        // Invalidate any open still in flight for this account: without this
        // its continuation installs a live socket nobody is listening to.
        this.#bumpTwapOrderGeneration(normalizedAccountId);
        this.#pendingTwapOrderSubscriptions.delete(normalizedAccountId);
        this.#twapOrderAdapters.delete(normalizedAccountId);
        this.#cachedTwapOrders.delete(normalizedAccountId);
        this.#cachedTwapOrderSources.delete(normalizedAccountId);
        this.#twapSliceFills.delete(normalizedAccountId);
      }
    };
  }

  /**
   * Ensure one TWAP history subscription is active per accountId, shared
   * across every callback registered for that account.
   *
   * @param accountId - Optional CAIP account ID to subscribe for.
   * @param adapt - Maps raw venue payloads to TWAP schedules and fills.
   * @returns A promise that resolves when the subscription is established.
   */
  async #ensureTwapOrderSubscription(
    accountId: CaipAccountId | undefined,
    adapt: TwapOrderAdapter,
  ): Promise<void> {
    const normalizedAccountId = accountId ?? 'default';

    if (this.#twapOrderSubscriptions.has(normalizedAccountId)) {
      return;
    }

    // Another subscriber is already opening this account's socket. Awaiting it
    // rather than starting a second one is what keeps two near-simultaneous
    // subscribes on one venue subscription. That open can still discard
    // itself, and it resolves rather than rejecting when it does, so verify a
    // subscription actually landed instead of assuming one did.
    const pending =
      this.#pendingTwapOrderSubscriptions.get(normalizedAccountId);
    if (pending) {
      await pending;
      if (this.#twapOrderSubscriptions.has(normalizedAccountId)) {
        return;
      }
    }

    // Captured once here, spanning the whole open including the client
    // handshake. Capturing inside the open would let a bump that lands during
    // the handshake be adopted as the baseline and silently forgotten.
    const startGeneration = this.#twapOrderGeneration(normalizedAccountId);
    const subscriptionPromise = this.#createTwapOrderSubscription(
      normalizedAccountId,
      accountId,
      adapt,
      startGeneration,
    );
    this.#pendingTwapOrderSubscriptions.set(
      normalizedAccountId,
      subscriptionPromise,
    );
    try {
      await subscriptionPromise;
    } finally {
      // Delete by identity: a reconnect may have cleared the map and installed
      // a newer open behind this one, which must not be evicted here.
      if (
        this.#pendingTwapOrderSubscriptions.get(normalizedAccountId) ===
        subscriptionPromise
      ) {
        this.#pendingTwapOrderSubscriptions.delete(normalizedAccountId);
      }
    }
  }

  /**
   * Open one TWAP history subscription and register it for teardown.
   *
   * @param normalizedAccountId - Map key for this account ('default' when unset).
   * @param accountId - Optional CAIP account ID to resolve the address from.
   * @param adapt - Maps raw venue payloads to TWAP schedules and fills.
   * @param startGeneration - This account's generation when the open began.
   * @returns A promise that resolves once the subscription is registered.
   */
  async #createTwapOrderSubscription(
    normalizedAccountId: string,
    accountId: CaipAccountId | undefined,
    adapt: TwapOrderAdapter,
    startGeneration: number,
  ): Promise<void> {
    // Bootstrap the client inline rather than recursing: a recursive call
    // would re-read the generation after the handshake and adopt a bump that
    // landed during it as its own baseline.
    let subscriptionClient = this.#clientService.getSubscriptionClient();
    if (!subscriptionClient) {
      await this.#clientService.ensureSubscriptionClient(
        this.#walletService.createWalletAdapter(),
      );
      subscriptionClient = this.#clientService.getSubscriptionClient();
      if (!subscriptionClient) {
        throw new Error('SubscriptionClient not available');
      }
    }

    const userAddress =
      await this.#walletService.getUserAddressWithDefault(accountId);

    const isCurrent = (): boolean =>
      startGeneration === this.#twapOrderGeneration(normalizedAccountId);
    // The two channels fail together: the next open starts both afresh.
    const options = this.#failureOptions(
      subscriptionClient,
      [`twapOrders:${normalizedAccountId}`],
      'createTwapOrderSubscription',
      () => {
        const failed = this.#twapOrderSubscriptions.get(normalizedAccountId);
        this.#twapOrderSubscriptions.delete(normalizedAccountId);
        this.#bumpTwapOrderGeneration(normalizedAccountId);
        failed?.unsubscribe().catch(() => undefined);
      },
    );
    const historySubscription = await subscriptionClient.userTwapHistory(
      { user: userAddress },
      (data: UserTwapHistoryWsEvent) => {
        // A frame queued before an unsubscribe or reconnect must not mutate
        // the replacement's cache or reach its subscribers. Registration is
        // guarded below, but late listener invocations need their own check.
        if (!isCurrent()) {
          return;
        }
        // Only the first message is the full set; later ones carry just the
        // schedules that changed. Merge by orderId so the callback always
        // receives the complete list its contract promises.
        const previous =
          this.#cachedTwapOrders.get(normalizedAccountId) ??
          new Map<string, TwapOrder>();
        if (data.isSnapshot) {
          this.#cachedTwapOrderSources.set(normalizedAccountId, {
            userAddress,
            epoch: this.#clientService.getConnectionEpoch(),
          });
        }
        const merged = data.isSnapshot
          ? new Map<string, TwapOrder>()
          : new Map(previous);
        for (const order of adapt.history(data.history)) {
          const existing = merged.get(order.orderId);
          if (!existing || order.lastUpdated >= existing.lastUpdated) {
            // This frame carries schedule state without slice fills, so an
            // empty `fills` here means "not sent", not "none".
            const knownFills =
              order.fills.length > 0
                ? order.fills
                : (existing?.fills ?? previous.get(order.orderId)?.fills ?? []);
            merged.set(order.orderId, { ...order, fills: knownFills });
          }
        }
        this.#publishTwapOrders(normalizedAccountId, merged, data.isSnapshot);
      },
      options,
    );
    let fillSubscription: ISubscription;
    try {
      fillSubscription = await subscriptionClient.userTwapSliceFills(
        { user: userAddress },
        (data: UserTwapSliceFillsWsEvent) => {
          if (!isCurrent()) {
            return;
          }
          const bySchedule = data.isSnapshot
            ? new Map<string, Map<string, TwapOrderFill>>()
            : (this.#twapSliceFills.get(normalizedAccountId) ??
              new Map<string, Map<string, TwapOrderFill>>());
          for (const { orderId, fill } of adapt.sliceFills(
            data.twapSliceFills,
          )) {
            const fills =
              bySchedule.get(orderId) ?? new Map<string, TwapOrderFill>();
            fills.set(fill.fillId, fill);
            bySchedule.set(orderId, fills);
          }
          this.#twapSliceFills.set(normalizedAccountId, bySchedule);
          const orders = this.#cachedTwapOrders.get(normalizedAccountId);
          if (orders) {
            this.#publishTwapOrders(normalizedAccountId, orders);
          }
        },
        options,
      );
    } catch (error) {
      historySubscription.unsubscribe().catch(() => undefined);
      throw error;
    }
    const subscription: ISubscription = {
      unsubscribe: async () => {
        await Promise.all([
          historySubscription.unsubscribe(),
          fillSubscription.unsubscribe(),
        ]);
      },
    };

    // Teardown, clearAll, or a reconnect may have run while this open was in
    // flight. Rehydrating the map here would leave a socket with no
    // subscribers, or clobber the live replacement — so drop ours instead.
    // The same applies when a concurrent caller won the race.
    // The last subscriber may also have left while this open was in flight.
    // Registering then would leave a socket whose frames reach an empty
    // subscriber set — the venue keeps streaming and every push is discarded.
    const subscribers = this.#twapOrderSubscribers.get(normalizedAccountId);
    if (
      startGeneration !== this.#twapOrderGeneration(normalizedAccountId) ||
      this.#twapOrderSubscriptions.has(normalizedAccountId) ||
      !subscribers ||
      subscribers.size === 0
    ) {
      subscription.unsubscribe().catch(() => undefined);
      return;
    }
    this.#twapOrderSubscriptions.set(normalizedAccountId, subscription);
  }

  /**
   * Add the known slice fills to an account's schedules, hold the result and
   * deliver it.
   *
   * @param normalizedAccountId - Map key for this account.
   * @param orders - The account's schedules by order ID.
   * @param isSnapshot - Whether the venue sent its full set.
   */
  #publishTwapOrders(
    normalizedAccountId: string,
    orders: Map<string, TwapOrder>,
    isSnapshot?: boolean,
  ): void {
    const sliceFills = this.#twapSliceFills.get(normalizedAccountId);
    const allOrders = [...orders.values()]
      .map((order): TwapOrder => {
        const pushed = sliceFills?.get(order.orderId);
        return pushed
          ? mergeTwapOrders(
              [order],
              [{ ...order, fills: [...pushed.values()] }],
            )[0]
          : order;
      })
      .sort((left, right) => right.startedAt - left.startedAt);
    // `userTwapHistory` is history, so terminal schedules would otherwise
    // accumulate for the life of the session. Cap only the terminal ones:
    // a long-running active schedule has an old `startedAt`, so a cap over
    // the whole set would evict the very TWAP the user is monitoring in
    // favour of newer dead ones.
    const activeOrders = allOrders.filter((order) => order.status === 'active');
    const allTerminalOrders = allOrders.filter(
      (order) => order.status !== 'active',
    );
    const terminalOrders = allTerminalOrders.slice(0, MAX_RETAINED_TWAP_ORDERS);
    // An evicted schedule's slice fills go with it.
    for (const order of allTerminalOrders.slice(MAX_RETAINED_TWAP_ORDERS)) {
      sliceFills?.delete(order.orderId);
    }
    const twapOrders = [...activeOrders, ...terminalOrders].sort(
      (left, right) => right.startedAt - left.startedAt,
    );
    this.#cachedTwapOrders.set(
      normalizedAccountId,
      new Map(twapOrders.map((order) => [order.orderId, order])),
    );
    this.#twapOrderSubscribers
      .get(normalizedAccountId)
      ?.forEach((subscriberCallback) => {
        subscriberCallback(twapOrders, isSnapshot);
      });
  }

  /**
   * Subscribe to live order updates
   * Uses the shared per-DEX subscriptions to avoid duplicate connections
   *
   * @param params - The subscription parameters including callback and account ID.
   * @returns A cleanup function to unsubscribe from order updates.
   */
  public subscribeToOrders(params: SubscribeOrdersParams): () => void {
    const { callback, accountId, includeSnapshotStatus, onError } = params;
    this.#assertUserDataWallet(accountId);
    this.#ensureConnectionEpochWatch();
    const scopedUserAddress = includeSnapshotStatus
      ? this.#walletService.getAccountStreamAddress(accountId)
      : undefined;
    const subscribers = includeSnapshotStatus
      ? this.#completeOrderSubscribers
      : this.#orderSubscribers;
    const deliver = includeSnapshotStatus
      ? (orders: Order[]): void => {
          if (scopedUserAddress && this.#hasUserDataWallet(scopedUserAddress)) {
            callback(orders, undefined, true);
          }
        }
      : (orders: Order[]): void => {
          callback(orders);
        };
    subscribers.add(deliver);
    // Increment order subscriber count
    this.#orderSubscriberCount += 1;
    const stopErrors = this.#listenForErrors('userData', onError);
    let disposed = false;
    const unsubscribe = (): void => {
      if (disposed) {
        return;
      }
      disposed = true;
      stopErrors();
      if (!subscribers.delete(deliver)) {
        return;
      }
      // See subscribeToPositions: keep the dedup hash from going stale.
      if (this.#completeOrderSubscribers.size === 0) {
        this.#completeOrdersHash = '';
      }
      this.#orderSubscriberCount -= 1;
      this.#cleanupSharedWebData3ISubscription();
    };

    // Replay is synchronous. A failed callback has no cleanup handle yet.
    try {
      if (includeSnapshotStatus) {
        const orders = this.#collectCompleteOrders({
          userAddress: scopedUserAddress,
        });
        if (orders !== null) {
          const hash = this.#hashCompleteSnapshot(orders);
          callback(orders, undefined, true);
          if (
            this.#completeOrdersHash === '' &&
            this.#completeOrderSubscribers.size > 0
          ) {
            this.#completeOrdersHash = hash;
          }
        }
      } else {
        this.#pruneStaleEpochReconciliation(
          this.#clientService.getConnectionEpoch(),
        );
        if (this.#cachedOrders) {
          callback(this.#cachedOrders);
        }
      }
    } catch (error) {
      unsubscribe();
      throw error;
    }

    // Ensure shared subscription is active
    this.#ensureSharedWebData3Subscription(accountId).catch((error) => {
      this.#reportSubscriptionError('subscribeToOrders', error, onError);
    });

    return unsubscribe;
  }

  /**
   * Subscribe to live account updates
   * Uses the shared per-DEX subscriptions to avoid duplicate connections
   *
   * @param params - The subscription parameters including callback and account ID.
   * @returns A cleanup function to unsubscribe from account updates.
   */
  public subscribeToAccount(params: SubscribeAccountParams): () => void {
    const { callback, accountId, requireCompleteAccount, onError } = params;
    const wallet = this.#walletService.getAccountStreamAddress(accountId);
    const requestedAddress = wallet.toLowerCase();
    const boundAddress = this.#userDataBinding?.address.toLowerCase();
    if (boundAddress !== undefined && boundAddress !== requestedAddress) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE);
    }
    // Setup can synchronously call connection listeners. Claim the wallet
    // before starting transport work or delivering cached data.
    this.#userDataBinding ??= {
      address: wallet,
      discoveringDexs: false,
    };
    const binding = this.#userDataBinding;
    const deliver: AccountSubscriber = (account, sourceAddress) => {
      if (sourceAddress === requestedAddress) {
        callback(
          requireCompleteAccount && !this.#isAccountSnapshotComplete()
            ? null
            : account,
        );
      }
    };
    this.#accountSubscribers.add(deliver);
    const stopErrors = this.#listenForErrors('userData', onError);
    const unsubscribe = (): void => {
      stopErrors();
      if (this.#accountSubscribers.delete(deliver)) {
        this.#cleanupSharedWebData3ISubscription();
      }
    };
    const isCurrent = (): boolean =>
      this.#userDataBinding === binding &&
      this.#accountSubscribers.has(deliver);

    // Replay the bound wallet's cache synchronously. A callback that throws
    // during setup has not received its cleanup handle yet.
    try {
      const account = this.#aggregateAccountStates();
      if (account && boundAddress === requestedAddress) {
        if (this.#accountSubscribers.size === 1) {
          this.#cachedAccountHash = this.#hashAccountAvailability(account);
        }
        deliver(account, boundAddress);
      } else if (requireCompleteAccount && this.#cachedAccountHash) {
        deliver(null, boundAddress);
      }
    } catch (error) {
      unsubscribe();
      throw error;
    }

    if (!isCurrent()) {
      return unsubscribe;
    }
    this.#ensureSpotState(wallet).catch((error) => {
      this.#logErrorUnlessClearing(
        ensureError(error, 'HyperLiquidSubscriptionService.subscribeToAccount'),
        this.#getErrorContext('subscribeToAccount.ensureSpotState'),
      );
    });

    if (!isCurrent()) {
      return unsubscribe;
    }
    this.#ensureSpotStateSubscription(wallet).catch((error) => {
      if (isCurrent()) {
        this.#reportSubscriptionError('subscribeToAccount', error, onError);
      }
    });

    if (!isCurrent()) {
      return unsubscribe;
    }
    this.#ensureSharedWebData3Subscription(accountId).catch((error) => {
      if (isCurrent()) {
        this.#reportSubscriptionError('subscribeToAccount', error, onError);
      }
    });

    return unsubscribe;
  }

  /**
   * Check if orders cache has been initialized from WebSocket
   *
   * @returns true if WebSocket has sent at least one update, false otherwise
   */
  public isOrdersCacheInitialized(): boolean {
    return this.#ordersCacheInitialized;
  }

  /**
   * Check if positions cache has been initialized from WebSocket
   *
   * @returns true if WebSocket has sent at least one update, false otherwise
   */
  public isPositionsCacheInitialized(): boolean {
    return this.#positionsCacheInitialized;
  }

  #getStreamedAccountMode(): HyperLiquidAbstractionMode | undefined {
    const mode = this.#streamedAbstraction;
    return mode &&
      mode.binding === this.#userDataBinding &&
      mode.epoch === this.#clientService.getConnectionEpoch()
      ? mode.mode
      : undefined;
  }

  /**
   * Read Cross preview inputs from the current wallet's live account data.
   *
   * @param userAddress - The account the caller is pricing.
   * @param asset - The proposed position's market.
   * @returns Preview inputs or null when the caller needs a venue read.
   */
  public getFreshCrossMarginContext(
    userAddress: string,
    asset: string,
  ): {
    summary: CrossMarginSummary;
    spotCollateral: string;
    hasPosition: boolean;
  } | null {
    const mode = this.#getStreamedAccountMode();
    const binding = this.#userDataBinding;
    const epoch = this.#clientService.getConnectionEpoch();
    if (!mode || !this.#hasUserDataWallet(userAddress)) {
      return null;
    }

    const { dex } = parseAssetName(asset);
    const dexName = dex ?? '';
    const positions = this.getCachedPositionsForDex(dexName, userAddress);
    if (positions === null || !this.#crossMarginAccountDexs.has(dexName)) {
      return null;
    }

    let summary: CrossMarginSummary | undefined;
    let spotCollateral: string | undefined;
    if (
      mode === HL_UNIFIED_ACCOUNT_MODE &&
      this.#positionSnapshotDexs.has(dexName) &&
      this.#crossMarginSpot?.binding === binding &&
      this.#crossMarginSpot?.epoch === epoch &&
      Array.from(this.#positionSnapshotDexs).every((key) =>
        this.#crossMarginAccountDexs.has(key),
      ) &&
      this.#isAccountSnapshotComplete()
    ) {
      const account = this.#aggregateAccountStates();
      summary = account?.crossMarginSummary;
      spotCollateral = account?.spotCollateral;
    } else if (isHyperLiquidStandardMode(mode) && dex === null) {
      summary = this.#dexAccountCache.get('')?.crossMarginSummary;
      spotCollateral = '0';
    }

    if (summary === undefined || spotCollateral === undefined) {
      return null;
    }
    return {
      summary,
      spotCollateral,
      hasPosition: positions.some(({ symbol }) => symbol === asset),
    };
  }

  /**
   * Get one complete position snapshot from current-connection DEX slices.
   *
   * Unlike the aggregate cache, this checks connection-epoch freshness for
   * every configured position DEX. The check and copy are synchronous, so a reconnect
   * cannot interleave between proving completeness and reading the slices.
   *
   * @param requireProtection - Also require fresh order data on DEXs with open positions.
   * @param userAddress - Wallet the snapshot must belong to, if supplied.
   * @returns A shallow-copied complete snapshot, or null until every configured
   * DEX is current.
   */
  public getFreshPositionsForAllDexs(
    requireProtection = false,
    userAddress?: string,
  ): Position[] | null {
    const epoch = this.#clientService.getConnectionEpoch();
    if (
      (userAddress !== undefined && !this.#hasUserDataWallet(userAddress)) ||
      this.#positionSnapshotDexs.size === 0 ||
      !Array.from(this.#positionSnapshotDexs).every(
        (dexName) =>
          this.#isPositionDexFresh(dexName) &&
          !this.#hasPendingFillPositionSync(dexName, epoch),
      )
    ) {
      return null;
    }

    if (requireProtection) {
      for (const dex of this.#positionSnapshotDexs) {
        if (
          this.#dexPositionsCache.get(dex)?.length &&
          this.#dexOrdersEpoch.get(dex) !== epoch
        ) {
          return null;
        }
      }
    }
    const snapshot: Position[] = [];
    for (const dexName of this.#positionSnapshotDexs) {
      const positions = this.#dexPositionsCache.get(dexName);
      if (!positions) {
        return null;
      }
      snapshot.push(...positions);
    }
    return snapshot;
  }

  /**
   * Get the live positions for one DEX, or null when that DEX has not published
   * authoritative positions on the current connection.
   *
   * `null` means the absence of a symbol proves nothing about whether a
   * position exists there.
   *
   * Prefer this over `getCachedPositions()` when a decision depends on whether a
   * specific symbol is absent. The aggregate is only rebuilt once *every*
   * expected DEX has published (`#aggregateAndNotifySubscribers`), so after a
   * reconnect — which resets `#initializedDexs` without clearing these caches —
   * the aggregate can sit frozen at its pre-reconnect contents while this map
   * keeps receiving per-DEX updates. Deciding "covered" from this map and then
   * reading the symbol from the aggregate would mix a fresh answer with stale
   * data.
   *
   * Only a DEX that has published `clearinghouseState` on the CURRENT
   * connection answers non-null. The underlying cache is not cleared on
   * resubscribe, so a key surviving from before a reconnect would otherwise
   * hand back pre-reconnect sizes as though they were live.
   *
   * @param dexName - DEX identifier, or '' for the main DEX.
   * @param userAddress - Wallet the slice must belong to, if supplied.
   * @returns That DEX's live positions, or null if its wallet or epoch is stale.
   */
  public getCachedPositionsForDex(
    dexName: string,
    userAddress?: string,
  ): Position[] | null {
    const epoch = this.#clientService.getConnectionEpoch();
    if (
      (userAddress !== undefined && !this.#hasUserDataWallet(userAddress)) ||
      !this.#isPositionDexFresh(dexName) ||
      this.#hasPendingFillPositionSync(dexName, epoch)
    ) {
      return null;
    }
    return this.#dexPositionsCache.get(dexName) ?? null;
  }

  /**
   * Whether a DEX has a fill reported on `orderUpdates` whose post-fill
   * `clearinghouseState` snapshot has not yet arrived on the live epoch.
   *
   * @param dexName - DEX identifier, or '' for the main DEX.
   * @param epoch - Active connection epoch.
   * @returns True when cached positions for `dexName` may be pre-fill.
   */
  #hasPendingFillPositionSync(
    dexName: string,
    epoch = this.#clientService.getConnectionEpoch(),
  ): boolean {
    return this.#dexPendingFillPositionSync.get(dexName)?.epoch === epoch;
  }

  /**
   * Whether a DEX's cached positions are safe to read as live right now.
   *
   * The slice must have been produced by the connection that is still current.
   * A reconnect — manual or SDK-internal — retires the epoch, so a slice cached
   * before it stops matching here without needing to be cleared anywhere. That
   * covers the window in which trading stays HTTP-capable while the socket is
   * down, during which a close built from positions that stopped updating would
   * be rejected by the exchange.
   *
   * @param dexName - DEX identifier, or '' for the main DEX.
   * @returns True when that DEX's slice was published on the live connection.
   */
  #isPositionDexFresh(dexName: string): boolean {
    const stampedEpoch = this.#dexPositionsEpoch.get(dexName);
    if (stampedEpoch === undefined) {
      return false;
    }

    return stampedEpoch === this.#clientService.getConnectionEpoch();
  }

  /**
   * Get cached positions from WebSocket subscription
   *
   * @returns Cached positions array, or null if not initialized
   */
  public getCachedPositions(): Position[] | null {
    return this.#cachedPositions;
  }

  /**
   * Get cached orders from WebSocket subscription
   *
   * @returns Cached orders array, or null if not initialized
   */
  public getCachedOrders(): Order[] | null {
    this.#pruneStaleEpochReconciliation(
      this.#clientService.getConnectionEpoch(),
    );
    return this.#cachedOrders;
  }

  /**
   * Get a DEX's live open orders as the venue sent them, or null when that
   * DEX has not published orders for this wallet on the current connection.
   *
   * @param dexName - DEX identifier, or '' for the main DEX.
   * @param userAddress - Wallet the orders must belong to.
   * @returns The venue's open orders for that DEX, or null.
   */
  public getCachedOpenOrdersForDex(
    dexName: string,
    userAddress: string,
  ): FrontendOpenOrdersResponse | null {
    if (
      !this.#hasUserDataWallet(userAddress) ||
      this.#dexOrdersEpoch.get(dexName) !==
        this.#clientService.getConnectionEpoch()
    ) {
      return null;
    }
    return this.#dexRawOrdersCache.get(dexName) ?? null;
  }

  /**
   * Get the wallet's active TWAP schedules from the live `userTwapHistory`
   * stream, or null when no stream for that wallet has delivered its
   * snapshot on the current connection.
   *
   * @param userAddress - Wallet the schedules must belong to.
   * @returns Active schedules (possibly empty), or null.
   */
  public getCachedActiveTwapOrders(userAddress: string): TwapOrder[] | null {
    const epoch = this.#clientService.getConnectionEpoch();
    for (const [accountKey, orders] of this.#cachedTwapOrders) {
      const source = this.#cachedTwapOrderSources.get(accountKey);
      if (
        source?.epoch === epoch &&
        source.userAddress.toLowerCase() === userAddress.toLowerCase()
      ) {
        return [...orders.values()].filter(
          (order) => order.status === 'active',
        );
      }
    }
    return null;
  }

  /**
   * Get a market's leverage setting (type and value) from a live
   * `activeAssetData` stream for that wallet, such as an order form's
   * available-to-trade subscription, or null when no such stream has
   * delivered a frame on the current connection.
   *
   * @param symbol - Market symbol, including any DEX prefix.
   * @param userAddress - Wallet the frame must belong to.
   * @returns The venue's leverage setting for the market, or null.
   */
  public getCachedActiveAssetLeverage(
    symbol: string,
    userAddress: string,
  ): ActiveAssetDataWsEvent['leverage'] | null {
    const epoch = this.#clientService.getConnectionEpoch();
    const user = userAddress.toLowerCase();
    for (const stream of this.#activeAssetDataStreams) {
      const latest = stream.getLatest();
      if (
        latest?.coin === symbol &&
        latest.user === user &&
        latest.epoch === epoch
      ) {
        return latest.leverage;
      }
    }
    return null;
  }

  /**
   * Get a market's leverage setting only when it is known to be current: the
   * frame comes from a stream that is still delivering on this connection,
   * and no leverage write sent since then is still awaiting its frame.
   *
   * @param symbol - Market symbol, including any DEX prefix.
   * @param userAddress - Wallet the frame must belong to.
   * @returns The venue's current leverage setting for the market, or null.
   */
  public getLiveActiveAssetLeverage(
    symbol: string,
    userAddress: string,
  ): ActiveAssetDataWsEvent['leverage'] | null {
    const key = `${userAddress.toLowerCase()}|${symbol}`;
    const liveFrame = this.#findLiveActiveAssetFrame(symbol, userAddress);
    const writes = this.#activeAssetLeverageWrites.get(key);
    if (writes) {
      if (writes.inFlight > 0) {
        return null;
      }
      if (
        writes.hasUnresolvedUnknown ||
        (writes.awaiting &&
          writes.awaiting.epoch === this.#clientService.getConnectionEpoch())
      ) {
        return null;
      }
      // Answered on an earlier connection with no unresolved unknown write:
      // frames on this connection postdate every answered write, so they
      // reflect it. Keep an unconfirmed post-settlement conflict until a
      // frame arrives on this connection so callers do not treat null as safe.
      if (liveFrame || !writes.awaiting?.lastPostSettlementLeverage) {
        this.#activeAssetLeverageWrites.delete(key);
      }
    }
    return liveFrame?.leverage ?? null;
  }

  /**
   * Check whether a live `activeAssetData` frame received after a leverage
   * write settled reports a different setting than `expected` while
   * `getLiveActiveAssetLeverage` is still suppressing reads.
   *
   * @param symbol - Market symbol, including any DEX prefix.
   * @param userAddress - Wallet the frame must belong to.
   * @param expected - The margin mode and leverage the caller expects.
   * @returns True when a post-settlement frame reported a conflicting setting.
   */
  public hasPostSettlementActiveAssetLeverageConflict(
    symbol: string,
    userAddress: string,
    expected: LeverageSetting,
  ): boolean {
    const key = `${userAddress.toLowerCase()}|${symbol}`;
    const postSettlementLeverage =
      this.#activeAssetLeverageWrites.get(key)?.awaiting
        ?.lastPostSettlementLeverage;
    if (!postSettlementLeverage) {
      return false;
    }
    return (
      postSettlementLeverage.type !== expected.type ||
      postSettlementLeverage.value !== expected.value
    );
  }

  /**
   * Register a leverage write about to be sent for a market. Until it is
   * answered, and then until a frame received after the answer reports its
   * setting on the same connection (or a later non-overlapping accepted write
   * receives a matching post-settlement frame on the same connection after an
   * unknown outcome), `getLiveActiveAssetLeverage` serves no leverage for that
   * market.
   *
   * @param symbol - Market symbol, including any DEX prefix.
   * @param userAddress - Wallet the write is for.
   * @param setting - The margin mode and leverage being sent.
   * @returns Call once with the write's outcome: `applied` when the venue
   * accepted it, `rejected` when the venue refused it, or `unknown` when the
   * request failed without a venue response (e.g. timeout or transport loss).
   */
  public beginActiveAssetLeverageWrite(
    symbol: string,
    userAddress: string,
    setting: LeverageSetting,
  ): (outcome: LeverageWriteOutcome) => void {
    const key = `${userAddress.toLowerCase()}|${symbol}`;
    const writes = this.#activeAssetLeverageWrites.get(key) ?? {
      inFlight: 0,
      overlapped: false,
      hadApplied: false,
      hadUnknown: false,
      hasUnresolvedUnknown: false,
    };
    if (writes.inFlight > 0) {
      writes.overlapped = true;
    }
    writes.inFlight += 1;
    this.#activeAssetLeverageWrites.set(key, writes);
    let finished = false;
    return (outcome) => {
      if (finished) {
        return;
      }
      finished = true;
      // clearAll() retired this registration; a newer one may own the key.
      if (this.#activeAssetLeverageWrites.get(key) !== writes) {
        return;
      }
      writes.inFlight -= 1;
      if (outcome === 'applied') {
        writes.hadApplied = true;
      } else if (outcome === 'unknown') {
        writes.hadUnknown = true;
        writes.hasUnresolvedUnknown = true;
      }
      if (writes.hadUnknown) {
        writes.awaiting = {
          setting: null,
          epoch: this.#clientService.getConnectionEpoch(),
        };
      } else if (writes.hadApplied) {
        writes.awaiting = {
          setting: writes.overlapped ? null : setting,
          epoch: this.#clientService.getConnectionEpoch(),
        };
      }
      if (writes.inFlight === 0) {
        writes.overlapped = false;
        writes.hadApplied = false;
        writes.hadUnknown = false;
        if (!writes.awaiting && !writes.hasUnresolvedUnknown) {
          this.#activeAssetLeverageWrites.delete(key);
        }
      }
    };
  }

  #findLiveActiveAssetFrame(
    symbol: string,
    userAddress: string,
  ): ActiveAssetFrame | undefined {
    const epoch = this.#clientService.getConnectionEpoch();
    const user = userAddress.toLowerCase();
    for (const stream of this.#activeAssetDataStreams) {
      const latest = stream.isDropped() ? undefined : stream.getLatest();
      if (
        latest?.coin === symbol &&
        latest.user === user &&
        latest.epoch === epoch
      ) {
        return latest;
      }
    }
    return undefined;
  }

  #hasUserDataWallet(userAddress: string): boolean {
    return (
      this.#userDataBinding?.address.toLowerCase() === userAddress.toLowerCase()
    );
  }

  /**
   * Atomically get cached orders if initialized.
   *
   * @param requireComplete - Whether every configured DEX must have published
   * its orders on the current connection.
   * @param options - Scope and sizing requirements.
   * @param options.userAddress - Wallet the orders must belong to, if supplied.
   * @param options.requirePositionSizes - Refuse unresolved whole-position triggers.
   * @returns Cached orders, or null until available.
   */
  public getOrdersCacheIfInitialized(
    requireComplete = false,
    options: { userAddress?: string; requirePositionSizes?: boolean } = {},
  ): Order[] | null {
    const { userAddress, requirePositionSizes } = options;
    if (!requireComplete) {
      if (userAddress !== undefined && !this.#hasUserDataWallet(userAddress)) {
        return null;
      }
      this.#pruneStaleEpochReconciliation(
        this.#clientService.getConnectionEpoch(),
      );
      return this.#ordersCacheInitialized
        ? [...(this.#cachedOrders ?? [])]
        : null;
    }
    return this.#collectCompleteOrders({
      userAddress,
      requirePositionSizes,
      excludeProvisionalAcks: false,
    });
  }

  /**
   * Get cached price for a symbol from WebSocket allMids subscription
   * OPTIMIZATION: Use this instead of REST infoClient.allMids() to avoid rate limiting
   *
   * @param symbol - Asset symbol (e.g., 'BTC', 'ETH', 'xyz:TSLA')
   * @returns Price string, or undefined if not cached
   */
  public getCachedPrice(symbol: string): string | undefined {
    return this.#cachedPriceData?.get(symbol)?.price;
  }

  public getLastAllMidsSnapshot(dex?: string): Record<string, string> | null {
    const dexKey = dex ?? '';
    const snapshot = this.#allMidsSnapshots.get(dexKey);
    if (!snapshot) {
      return null;
    }
    return { ...snapshot };
  }

  /**
   * Get cached fills from WebSocket userFills subscription
   * OPTIMIZATION: Use this instead of REST userFills() to avoid rate limiting
   *
   * @returns Copy of cached fills array, or null if not cached
   */
  public getCachedFills(): OrderFill[] | null {
    return this.#cachedFills ? [...this.#cachedFills] : null;
  }

  /**
   * Get cached fills only if the cache has been initialized from WebSocket
   * OPTIMIZATION: Distinguishes between "not initialized" (null) and "initialized but empty" ([])
   * - Returns null if cache hasn't received WebSocket snapshot yet (caller should use REST)
   * - Returns empty array [] if cache is initialized but user has no fills (caller can skip REST)
   * - Returns fills array if cache has data
   *
   * @returns Fills array or empty array if initialized, null if not yet initialized
   */
  public getFillsCacheIfInitialized(): OrderFill[] | null {
    if (!this.#fillsCacheInitialized) {
      return null;
    }
    return this.#cachedFills ? [...this.#cachedFills] : [];
  }

  /**
   * Create subscription with common error handling
   *
   * @param subscribers - The subscriber set or map to register the callback in.
   * @param callback - The callback function to invoke on updates.
   * @param key - Optional key for Map-based subscriber collections.
   * @returns A cleanup function to remove the subscription.
   */
  #createSubscription<TCallback>(
    subscribers: Set<TCallback> | Map<string, Set<TCallback>>,
    callback: TCallback,
    key?: string,
  ): () => void {
    if (subscribers instanceof Map && key) {
      if (!subscribers.has(key)) {
        subscribers.set(key, new Set());
      }
      subscribers.get(key)?.add(callback);
    } else if (subscribers instanceof Set) {
      subscribers.add(callback);
    }

    return () => {
      if (subscribers instanceof Map && key) {
        const set = subscribers.get(key);
        set?.delete(callback);
        if (set?.size === 0) {
          subscribers.delete(key);
        }
      } else if (subscribers instanceof Set) {
        subscribers.delete(callback);
      }
    };
  }

  /**
   * Helper function to create consolidated price updates with 24h change calculation
   *
   * @param symbol - The trading pair symbol.
   * @param price - The current price string.
   * @returns A consolidated price update object with change data.
   */
  #createPriceUpdate(symbol: string, price: string): PriceUpdate {
    const marketData = this.#marketDataCache.get(symbol);
    const orderBookData = this.#orderBookCache.get(symbol);
    const currentPrice = parseFloat(price);

    let percentChange24h: string | undefined;
    if (marketData?.prevDayPx !== undefined) {
      const change =
        ((currentPrice - marketData.prevDayPx) / marketData.prevDayPx) * 100;
      percentChange24h = change.toFixed(2);
    }

    const priceUpdate = {
      symbol,
      price,
      timestamp: Date.now(),
      percentChange24h,
      // Venue mark price (markPx) and oracle price (oraclePx) from the
      // asset contexts. They differ: mark blends oracle and book prices.
      markPrice: marketData?.markPrice,
      oraclePrice: marketData?.oraclePrice,
      // Add order book data if available
      bestBid: orderBookData?.bestBid,
      bestAsk: orderBookData?.bestAsk,
      spread: orderBookData?.spread,
      // Always include funding when available (don't default to 0, preserve undefined)
      funding: marketData?.funding,
      // The per-DEX assetCtxs feed every price subscription keeps open caches
      // these for every market, so list readers get them too.
      openInterest: marketData?.openInterest,
      volume24h: marketData?.volume24h,
      // Flag markets that are currently untradable because the mid price has drifted
      // too far from the oracle price (HyperLiquid rejects such orders). Lets clients
      // warn the user before they attempt an order that would fail. Defaults to tradable
      // when the oracle price isn't yet cached.
      isTradable: isMarketTradable({
        midPrice: currentPrice,
        oraclePrice:
          marketData?.oraclePrice === undefined
            ? undefined
            : parseFloat(marketData.oraclePrice),
        deviationLimit: this.#priceDeviationLimit,
      }),
    };

    return priceUpdate;
  }

  /**
   * Returns the fresh `activeAssetCtx` price string for a symbol, or
   * `undefined` when no price is cached or the cached price is older than
   * `#activeAssetCtxPriceTtlMs` (10 s).
   *
   * Single source of truth for the staleness check used by
   * `#projectPriceUpdate`, `#notifyAllPriceSubscribers`, and the immediate
   * emit in `subscribeToPrices`.
   *
   * @param symbol - The asset symbol to look up (e.g. `'BTC'`).
   * @returns The price as a string when fresh, or `undefined` when absent/stale.
   */
  #getFreshActiveAssetCtxPrice(symbol: string): string | undefined {
    const marketData = this.#marketDataCache.get(symbol);
    if (
      marketData?.activeAssetCtxPrice === undefined ||
      marketData.priceLastUpdated === undefined
    ) {
      return undefined;
    }
    if (
      Date.now() - marketData.priceLastUpdated >
      HyperLiquidSubscriptionService.#activeAssetCtxPriceTtlMs
    ) {
      return undefined;
    }
    return marketData.activeAssetCtxPrice.toString();
  }

  /**
   * Project a base PriceUpdate (allMids baseline) onto the per-symbol fast-stream
   * price for focused (`includeMarketData: true`) subscribers.
   *
   * Returns `base` unchanged when no fresh `activeAssetCtxPrice` is available
   * (absent or older than the 10 s TTL). Otherwise returns a shallow clone of
   * `base` with `price` and `timestamp` overridden by the fast-stream value.
   * All other fields (funding, openInterest, isTradable, etc.) are inherited
   * from the allMids baseline so cumulative metrics stay consistent.
   *
   * @param symbol - The asset symbol whose fast-stream price to look up.
   * @param base - The allMids baseline `PriceUpdate` to project onto.
   * @returns A `PriceUpdate` with the fast-stream price when fresh, or `base` unchanged.
   */
  #projectPriceUpdate(symbol: string, base: PriceUpdate): PriceUpdate {
    const fastPrice = this.#getFreshActiveAssetCtxPrice(symbol);
    if (fastPrice === undefined) {
      return base;
    }
    return {
      ...base,
      price: fastPrice,
      timestamp: Date.now(),
    };
  }

  /**
   * Ensure global allMids subscription is active (singleton pattern)
   *
   * NOTE ON PUSH CADENCE: Hyperliquid throttles the main-DEX allMids stream to
   * push every ~5 seconds. This cadence is acceptable for list/overview screens
   * that show many symbols simultaneously, but would make a focused single-symbol
   * view (trade detail, order ticket) feel noticeably stale.
   *
   * Mitigation: when a subscription is created with `includeMarketData: true`,
   * #ensureActiveAssetSubscription establishes a per-symbol activeAssetCtx
   * WebSocket that ticks at a faster cadence. #notifyAllPriceSubscribers
   * projects the fast-stream price (with a 10 s staleness gate via
   * #activeAssetCtxPriceTtlMs) for focused (includeMarketData: true) callbacks
   * only; list/overview callbacks always receive the raw allMids baseline so
   * the two subscriber types are guaranteed separate price sources.
   */
  #ensureGlobalAllMidsSubscription(): void {
    // Check both the subscription AND the promise to prevent race conditions
    if (this.#globalAllMidsSubscription ?? this.#globalAllMidsPromise) {
      return;
    }

    const subscriptionClient = this.#clientService.getSubscriptionClient();
    if (!subscriptionClient) {
      return;
    }

    // Track WebSocket metrics
    const wsMetrics = {
      messagesReceived: 0,
      lastMessageTime: Date.now(),
      reconnectCount: 0,
      startTime: Date.now(),
    };

    // Store the promise immediately to prevent duplicate calls
    this.#globalAllMidsPromise = subscriptionClient
      .allMids(
        (data: AllMidsWsEvent) => {
          wsMetrics.messagesReceived += 1;
          wsMetrics.lastMessageTime = Date.now();

          // Initialize cache if needed
          this.#cachedPriceData ??= new Map<string, PriceUpdate>();

          // Store raw snapshot for the main DEX so market fetches can reuse it without REST.
          this.#allMidsSnapshots.set('', data.mids);

          const subscribedSymbols = new Set<string>();

          // Collect all symbols that have subscribers
          for (const [
            symbol,
            subscriberSet,
          ] of this.#priceSubscribers.entries()) {
            if (subscriberSet.size > 0) {
              subscribedSymbols.add(symbol);
            }
          }

          // Track which subscribed symbols actually changed price, so
          // notification can be scoped to just those symbols
          const changedSymbols = new Set<string>();

          // Only process symbols that are actually subscribed to
          for (const symbol in data.mids) {
            // Skip if nobody is subscribed to this symbol
            if (!subscribedSymbols.has(symbol)) {
              continue;
            }

            const price = data.mids[symbol].toString();
            const cachedPrice = this.#cachedPriceData.get(symbol);

            // Skip if price hasn't changed
            if (cachedPrice?.price === price) {
              continue;
            }

            // Price changed or new symbol - update cache
            const priceUpdate = this.#createPriceUpdate(symbol, price);
            this.#cachedPriceData.set(symbol, priceUpdate);
            changedSymbols.add(symbol);
          }

          // Only notify subscribers of symbols whose price actually changed
          // This prevents unnecessary React re-renders when prices haven't changed
          if (changedSymbols.size > 0) {
            this.#notifyAllPriceSubscribers(changedSymbols);
          }
        },
        this.#failureOptions(
          subscriptionClient,
          ['prices'],
          'ensureGlobalAllMidsSubscription',
          () => {
            this.#globalAllMidsSubscription = undefined;
            this.#globalAllMidsPromise = undefined;
          },
        ),
      )
      .then((sub) => {
        this.#globalAllMidsSubscription = sub;
        this.#deps.debugLogger.log(
          'HyperLiquid: Global allMids subscription established',
        );

        // Notify existing subscribers with any cached data now that subscription is established
        if (this.#cachedPriceData && this.#cachedPriceData.size > 0) {
          this.#notifyAllPriceSubscribers();
        }
        return;
      })
      .catch((error) => {
        // Clear the promise on error so it can be retried
        this.#globalAllMidsPromise = undefined;

        this.#reportFeedError(
          'prices',
          'ensureGlobalAllMidsSubscription',
          error,
        );
      });
  }

  /**
   * Ensure global fastAssetCtxs subscription is active (singleton pattern)
   *
   * TAT-3387: Hyperliquid slowed the public assetCtxs feed cadence and
   * introduced fastAssetCtxs to preserve a fast (~5 s) cadence specifically
   * for mark/mid price diffs. This subscription owns the #cachedPriceData
   * price path going forward; assetCtxs continues to populate
   * #marketDataCache (funding/OI/volume/oracle price) unchanged, and remains
   * the price source for any symbol fastAssetCtxs does not cover.
   *
   * The SDK exposes fastAssetCtxs as a single global feed with no `dex`
   * parameter (unlike assetCtxs, which is per-DEX). The first message after
   * subscribing is a full snapshot keyed by coin; later messages contain
   * diffs for only the coins that changed. Every coin with a usable price is
   * cached in #cachedPriceData regardless of whether it currently has a
   * subscriber, so a later subscriber gets an immediate baseline instead of
   * waiting for the next snapshot/diff that happens to include the coin.
   * Notification via #notifyAllPriceSubscribers is still scoped to coins
   * with an active subscriber, matching the allMids handler's filtering.
   */
  #ensureGlobalFastAssetCtxsSubscription(): void {
    // Check both the subscription AND the promise to prevent race conditions
    if (
      this.#globalFastAssetCtxsSubscription ??
      this.#globalFastAssetCtxsPromise
    ) {
      return;
    }

    const subscriptionClient = this.#clientService.getSubscriptionClient();
    if (!subscriptionClient) {
      return;
    }

    const handleFastAssetCtxsUpdate = (data: FastAssetCtxsWsEvent): void => {
      this.#cachedPriceData ??= new Map<string, PriceUpdate>();

      // Track which subscribed symbols actually changed price, so
      // notification can be scoped to just those symbols
      const changedSymbols = new Set<string>();

      for (const coin in data) {
        if (!hasProperty(data, coin)) {
          continue;
        }

        const ctx = data[coin];
        const priceRaw = ctx.midPx ?? ctx.markPx;
        if (priceRaw === undefined || priceRaw === null) {
          // No usable price for this coin in this message — don't claim
          // ownership. Otherwise a coin with no usable price here would be
          // marked as fastAssetCtxs-owned while never having a fast price
          // cached, suppressing assetCtxs (its only remaining price source)
          // for that coin indefinitely.
          continue;
        }

        // Mark this coin as covered by fastAssetCtxs now that a usable
        // price backs that ownership (regardless of whether there's
        // currently a subscriber), so the slower per-DEX assetCtxs handler
        // knows to defer to this feed for the coin's price.
        this.#fastAssetCtxsCoins.add(coin);

        const price = priceRaw.toString();
        const cachedPrice = this.#cachedPriceData.get(coin);

        // Skip if price hasn't changed
        if (cachedPrice?.price === price) {
          continue;
        }

        const priceUpdate = this.#createPriceUpdate(coin, price);
        // Cache every valid price, even for coins nobody is subscribed to
        // yet (snapshot messages include every asset on the exchange), so
        // a later subscriber gets an immediate baseline via the
        // subscribe-time cached-price replay instead of an assetCtxs feed
        // that's been suppressed with no fastAssetCtxs price to fall back
        // on.
        this.#cachedPriceData.set(coin, priceUpdate);

        // Scope notification to coins with an active subscriber; snapshot
        // messages cover the full exchange and most coins have none.
        if (this.#priceSubscribers.get(coin)?.size) {
          changedSymbols.add(coin);
        }
      }

      // Only notify subscribers of symbols whose price actually changed
      if (changedSymbols.size > 0) {
        this.#notifyAllPriceSubscribers(changedSymbols);
      }
    };

    const subscribeWithRetry = async (): Promise<ISubscription> => {
      const maxAttempts = 3;

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
          return await subscriptionClient.fastAssetCtxs(
            handleFastAssetCtxsUpdate,
            this.#failureOptions(
              subscriptionClient,
              ['prices'],
              'ensureGlobalFastAssetCtxsSubscription',
              () => {
                this.#globalFastAssetCtxsSubscription = undefined;
                this.#globalFastAssetCtxsPromise = undefined;
                // The other feeds serve these prices meanwhile.
                this.#fastAssetCtxsCoins.clear();
              },
            ),
          );
        } catch (error) {
          const ensuredError = ensureError(
            error,
            'HyperLiquidSubscriptionService.ensureGlobalFastAssetCtxsSubscription',
          );
          const isLastAttempt = attempt === maxAttempts;
          if (isLastAttempt || !this.#isTransientSdkError(ensuredError)) {
            throw ensuredError;
          }

          const retryDelayMs = attempt * 500;
          this.#deps.debugLogger.log(
            'Transient fastAssetCtxs subscription failure during reconnect, retrying',
            {
              attempt,
              retryDelayMs,
              error: ensuredError.message,
            },
          );
          await new Promise((_resolve) => setTimeout(_resolve, retryDelayMs));
        }
      }

      throw new Error('Failed to establish fastAssetCtxs subscription');
    };

    // Store the promise immediately to prevent duplicate calls
    this.#globalFastAssetCtxsPromise = subscribeWithRetry()
      .then((sub) => {
        this.#globalFastAssetCtxsSubscription = sub;
        this.#deps.debugLogger.log(
          'HyperLiquid: Global fastAssetCtxs subscription established',
        );
        return;
      })
      .catch((error) => {
        // Clear the promise on error so it can be retried
        this.#globalFastAssetCtxsPromise = undefined;

        this.#logErrorUnlessClearing(
          ensureError(
            error,
            'HyperLiquidSubscriptionService.ensureGlobalFastAssetCtxsSubscription',
          ),
          this.#getErrorContext('ensureGlobalFastAssetCtxsSubscription'),
        );
      });
  }

  /**
   * Ensure activeAssetCtx subscription for specific symbol (with reference counting)
   *
   * @param symbol - The trading pair symbol to subscribe to.
   */
  #ensureActiveAssetSubscription(symbol: string): void {
    // Increment subscriber count
    const currentCount = this.#symbolSubscriberCounts.get(symbol) ?? 0;
    this.#symbolSubscriberCounts.set(symbol, currentCount + 1);

    // If subscription already exists or is being created, just return
    if (
      this.#globalActiveAssetSubscriptions.has(symbol) ||
      this.#pendingActiveAssetPromises.has(symbol)
    ) {
      return;
    }

    const subscriptionClient = this.#clientService.getSubscriptionClient();
    if (!subscriptionClient) {
      return;
    }

    // Track metrics for this subscription
    const subscriptionMetrics = {
      messagesReceived: 0,
      startTime: Date.now(),
    };

    const promise = subscriptionClient
      .activeAssetCtx(
        { coin: symbol },
        (data: ActiveAssetCtxWsEvent | ActiveSpotAssetCtxWsEvent) => {
          subscriptionMetrics.messagesReceived += 1;

          if (data.coin === symbol && data.ctx) {
            // Type guard using SDK types: check if this is perps (has funding) or spot (no funding)
            const isPerpsContext = (
              event: ActiveAssetCtxWsEvent | ActiveSpotAssetCtxWsEvent,
            ): event is ActiveAssetCtxWsEvent =>
              hasProperty(event.ctx, 'funding') &&
              hasProperty(event.ctx, 'openInterest') &&
              hasProperty(event.ctx, 'oraclePx');

            const { ctx } = data;

            // Cache market data for consolidation with price updates
            const ctxPrice = ctx.midPx ?? ctx.markPx;
            const now = Date.now();
            const openInterestUSD =
              isPerpsContext(data) && ctxPrice
                ? calculateOpenInterestUSD(data.ctx.openInterest, ctxPrice)
                : NaN;
            const marketData = {
              prevDayPx: ctx.prevDayPx
                ? parseFloat(ctx.prevDayPx.toString())
                : undefined,
              // Cache funding rate from activeAssetCtx for real-time updates
              // SDK defines funding as string (not nullable) in ActiveAssetCtxEvent
              funding: isPerpsContext(data)
                ? parseFloat(data.ctx.funding.toString())
                : undefined,
              openInterest: isNaN(openInterestUSD)
                ? undefined
                : openInterestUSD,
              volume24h: ctx.dayNtlVlm
                ? parseFloat(ctx.dayNtlVlm.toString())
                : undefined,
              oraclePrice: isPerpsContext(data)
                ? data.ctx.oraclePx.toString()
                : undefined,
              markPrice: ctx.markPx ? ctx.markPx.toString() : undefined,
              lastUpdated: now,
              // Store fast-stream price for per-subscriber projection in
              // #notifyAllPriceSubscribers. Used only for focused subscribers.
              activeAssetCtxPrice: ctxPrice
                ? parseFloat(ctxPrice.toString())
                : undefined,
              priceLastUpdated: ctxPrice ? now : undefined,
            };

            this.#marketDataCache.set(symbol, marketData);

            // Rebuild the allMids baseline so derived fields (isTradable,
            // funding, openInterest, volume24h, markPrice, percentChange24h)
            // pick up the new activeAssetCtx data. Only rebuild when a baseline
            // already exists to preserve the startup zero-price guard: we never
            // want to synthesize a baseline from a '0' / absent allMids price.
            const priceCache = this.#cachedPriceData;
            const existingBaseline = priceCache?.get(symbol);
            if (priceCache && existingBaseline) {
              priceCache.set(
                symbol,
                this.#createPriceUpdate(symbol, existingBaseline.price),
              );
            }

            // Notify subscribers of this symbol only. #notifyAllPriceSubscribers
            // projects the fast-stream price (now stored in #marketDataCache) for
            // focused (includeMarketData: true) subscribers, while list subscribers
            // continue to receive only the allMids baseline from #cachedPriceData.
            // Scoping to this symbol avoids redundant reference-equal allMids
            // updates to list subscribers watching other symbols, since their
            // allMids baseline hasn't changed on this tick.
            this.#notifyAllPriceSubscribers(new Set([symbol]));
          }
        },
        this.#failureOptions(
          subscriptionClient,
          [`prices:symbol:${symbol}`],
          'ensureActiveAssetSubscription',
          () => this.#globalActiveAssetSubscriptions.delete(symbol),
        ),
      )
      .then((sub) => {
        // Only clear pending ref if this is still the current promise.
        // A rapid away-and-back can replace the pending promise; blindly
        // deleting would remove the *newer* reference (#28141).
        if (this.#pendingActiveAssetPromises.get(symbol) === promise) {
          this.#pendingActiveAssetPromises.delete(symbol);
        }
        // Stale subscription: cleanup was called while pending, a newer
        // subscription already won the race, OR a different pending promise
        // exists (rapid away-and-back before this one resolved). (#28141)
        if (
          (this.#symbolSubscriberCounts.get(symbol) ?? 0) <= 0 ||
          this.#globalActiveAssetSubscriptions.has(symbol) ||
          this.#pendingActiveAssetPromises.has(symbol)
        ) {
          return sub.unsubscribe();
        }
        this.#globalActiveAssetSubscriptions.set(symbol, sub);
        this.#deps.debugLogger.log(
          `HyperLiquid: Market data subscription established for ${symbol}`,
        );
        return;
      })
      .catch((error) => {
        if (this.#pendingActiveAssetPromises.get(symbol) === promise) {
          this.#pendingActiveAssetPromises.delete(symbol);
        }
        this.#reportFeedError(
          `prices:symbol:${symbol}`,
          'ensureActiveAssetSubscription',
          error,
          { symbol },
        );
      });

    this.#pendingActiveAssetPromises.set(symbol, promise);
  }

  /**
   * Cleanup activeAssetCtx subscription when no longer needed
   *
   * @param symbol - The trading pair symbol to clean up.
   */
  #cleanupActiveAssetSubscription(symbol: string): void {
    const currentCount = this.#symbolSubscriberCounts.get(symbol) ?? 0;
    if (currentCount <= 1) {
      // Last subscriber, cleanup subscription
      this.#symbolSubscriberCounts.delete(symbol);

      const subscription = this.#globalActiveAssetSubscriptions.get(symbol);
      if (subscription && typeof subscription.unsubscribe === 'function') {
        const unsubscribeResult = Promise.resolve(subscription.unsubscribe());

        unsubscribeResult.catch(() => {
          // Ignore errors during cleanup
        });
        this.#globalActiveAssetSubscriptions.delete(symbol);
      } else if (subscription) {
        // Subscription exists but unsubscribe is not a function or doesn't return a Promise
        // Just clean up the reference
        this.#globalActiveAssetSubscriptions.delete(symbol);
      }

      // If subscription is still pending (async), the .then() handler in
      // #ensureActiveAssetSubscription will check symbolSubscriberCounts
      // and unsubscribe immediately when it resolves (#28141)
      // Clean up the pending promise reference
      this.#pendingActiveAssetPromises.delete(symbol);
    } else {
      // Still has subscribers, just decrement count
      this.#symbolSubscriberCounts.set(symbol, currentCount - 1);
    }
  }

  /**
   * Ensure assetCtxs subscription for specific DEX (HIP-3 support)
   * Uses WebSocket instead of REST polling for market data
   * Implements reference counting to track active subscribers per DEX
   *
   * @param dex - The DEX identifier (empty string for main DEX).
   * @param options - Subscription behavior overrides.
   * @param options.incrementRefCount - Skip incrementing when restoring existing subscribers after reconnect.
   * A failed open keeps its hold, which the caller releases.
   */
  async #ensureAssetCtxsSubscription(
    dex: string,
    options: { incrementRefCount?: boolean } = {},
  ): Promise<void> {
    const dexKey = dex || '';
    const { incrementRefCount = true } = options;

    if (incrementRefCount) {
      const currentCount = this.#dexSubscriberCounts.get(dexKey) ?? 0;
      this.#dexSubscriberCounts.set(dexKey, currentCount + 1);
    }

    // Return if subscription already exists
    if (this.#assetCtxsSubscriptions.has(dexKey)) {
      return;
    }

    let promise = this.#assetCtxsSubscriptionPromises.get(dexKey);
    if (!promise) {
      promise = this.#createAssetCtxsSubscription(dex);
      this.#assetCtxsSubscriptionPromises.set(dexKey, promise);
    }

    try {
      await promise;
    } catch (error) {
      if (this.#assetCtxsSubscriptionPromises.get(dexKey) === promise) {
        this.#assetCtxsSubscriptionPromises.delete(dexKey);
      }
      throw error;
    }
  }

  /**
   * Ensure a per-DEX allMids WS subscription exists (singleton per DEX).
   * Mirrors the assetCtxs subscription dedup pattern and is used only for HIP-3 DEXs.
   *
   * @param dex - The HIP-3 DEX name.
   */
  async #ensureDexAllMidsSubscription(dex: string): Promise<void> {
    if (!dex) {
      return;
    }

    if (this.#dexAllMidsSubscriptions.has(dex)) {
      return;
    }

    if (this.#dexAllMidsSubscriptionPromises.has(dex)) {
      await this.#dexAllMidsSubscriptionPromises.get(dex);
      return;
    }

    const promise = this.#createDexAllMidsSubscription(dex);
    this.#dexAllMidsSubscriptionPromises.set(dex, promise);

    try {
      await promise;
    } catch (error) {
      this.#dexAllMidsSubscriptionPromises.delete(dex);
      throw error;
    }
  }

  /**
   * Create allMids WS subscription for a specific HIP-3 DEX.
   *
   * @param dex - The HIP-3 DEX name.
   */
  async #createDexAllMidsSubscription(dex: string): Promise<void> {
    await this.#clientService.ensureSubscriptionClient(
      this.#walletService.createWalletAdapter(),
    );
    const subscriptionClient = this.#clientService.getSubscriptionClient();

    if (!subscriptionClient) {
      throw new Error('Subscription client not initialized');
    }

    return new Promise<void>((resolve, reject) => {
      subscriptionClient
        .allMids(
          { dex },
          (data: AllMidsWsEvent) => {
            this.#allMidsSnapshots.set(dex, data.mids);
          },
          this.#failureOptions(
            subscriptionClient,
            [`prices:dex:${dex}`],
            'createDexAllMidsSubscription',
            () => {
              this.#dexAllMidsSubscriptions.delete(dex);
              this.#dexAllMidsSubscriptionPromises.delete(dex);
            },
          ),
        )
        .then((sub) => {
          // If a newer subscription already won the race, discard this one (#28141)
          if (this.#dexAllMidsSubscriptions.has(dex)) {
            resolve();
            return sub.unsubscribe();
          }
          this.#dexAllMidsSubscriptions.set(dex, sub);
          this.#deps.debugLogger.log(
            `allMids subscription established for DEX: ${dex}`,
          );
          resolve();
          return;
        })
        .catch((error) => {
          this.#logErrorUnlessClearing(
            ensureError(
              error,
              'HyperLiquidSubscriptionService.createDexAllMidsSubscription',
            ),
            this.#getErrorContext('createDexAllMidsSubscription', { dex }),
          );
          reject(
            ensureError(
              error,
              'HyperLiquidSubscriptionService.createDexAllMidsSubscription',
            ),
          );
        });
    });
  }

  /**
   * Create assetCtxs subscription for specific DEX
   * Provides real-time market data for all assets on the DEX
   *
   * Performance: Uses cached meta from dexMetaCache (populated by metaAndAssetCtxs)
   * to avoid redundant meta() API calls during subscription setup
   *
   * @param dex - The DEX identifier (empty string for main DEX).
   */
  async #createAssetCtxsSubscription(dex: string): Promise<void> {
    await this.#clientService.ensureSubscriptionClient(
      this.#walletService.createWalletAdapter(),
    );
    const subscriptionClient = this.#clientService.getSubscriptionClient();

    if (!subscriptionClient) {
      throw new Error('Subscription client not initialized');
    }

    const dexKey = dex || '';
    const dexIdentifier = dex ?? 'main DEX';

    // Check cache first - populated by metaAndAssetCtxs in ensureAssetCtxsSubscription
    let perpsMeta = this.#dexMetaCache.get(dexKey);

    if (!perpsMeta) {
      // Fallback: fetch meta if not in cache (shouldn't happen in normal flow)
      this.#deps.debugLogger.log(
        `Meta cache miss for ${dexIdentifier}, fetching from API`,
      );
      const infoClient = this.#clientService.getInfoClient();
      const fetchedMeta = await infoClient.meta({ dex: dex || undefined });
      if (fetchedMeta?.universe) {
        perpsMeta = fetchedMeta;
        this.#dexMetaCache.set(dexKey, fetchedMeta);
      }
    }

    if (!perpsMeta?.universe) {
      const errorMessage = `No universe data available for ${dexIdentifier}`;
      throw new Error(errorMessage);
    }

    // Capture narrowed perpsMeta in a const for use inside closures
    const validatedMeta = perpsMeta;

    this.#deps.debugLogger.log(
      `Using ${this.#dexMetaCache.has(dexKey) ? 'cached' : 'fetched'} meta for ${dexIdentifier}`,
      {
        dex,
        universeCount: validatedMeta.universe.length,
        firstAssetSample: validatedMeta.universe[0]?.name,
      },
    );

    return new Promise<void>((resolve, reject) => {
      const subscriptionParams = dex ? { dex } : {};
      const handleAssetCtxsUpdate = (data: AssetCtxsWsEvent): void => {
        // Cache asset contexts for this DEX
        this.#dexAssetCtxsCache.set(dexKey, data.ctxs);

        // Use cached meta to map ctxs array indices to symbols (no REST API
        // call!). A market listed since this feed opened is in the newer meta.
        const { universe } = this.#dexMetaCache.get(dexKey) ?? validatedMeta;
        this.#detectMarketChange(dexKey, data.ctxs, universe);
        universe.forEach((asset, index) => {
          const ctx = data.ctxs[index];
          if (ctx && hasProperty(ctx, 'funding')) {
            // This is a perps context
            const ctxPrice = ctx.midPx ?? ctx.markPx;
            const openInterestUSD = calculateOpenInterestUSD(
              ctx.openInterest,
              ctxPrice,
            );
            // Preserve the fast-stream price fields set by the per-symbol
            // activeAssetCtx handler. assetCtxs is a per-DEX batch that does not
            // carry the fast-stream price concept, so rebuilding the entry from
            // scratch would clobber activeAssetCtxPrice/priceLastUpdated and make
            // #getFreshActiveAssetCtxPrice return stale, dropping focused
            // subscribers back to the slower allMids baseline. priceLastUpdated
            // is carried forward (not reset) so the staleness gate keeps
            // reflecting the last activeAssetCtx tick.
            const existingMarketData = this.#marketDataCache.get(asset.name);
            const marketData = {
              prevDayPx: ctx.prevDayPx
                ? parseFloat(ctx.prevDayPx.toString())
                : undefined,
              funding: parseFloat(ctx.funding.toString()),
              openInterest: isNaN(openInterestUSD)
                ? undefined
                : openInterestUSD,
              volume24h: ctx.dayNtlVlm
                ? parseFloat(ctx.dayNtlVlm.toString())
                : undefined,
              oraclePrice: ctx.oraclePx.toString(),
              markPrice: ctx.markPx ? ctx.markPx.toString() : undefined,
              lastUpdated: Date.now(),
              activeAssetCtxPrice: existingMarketData?.activeAssetCtxPrice,
              priceLastUpdated: existingMarketData?.priceLastUpdated,
            };

            this.#marketDataCache.set(asset.name, marketData);

            // HIP-3: Extract price from assetCtx and update cached prices.
            // For HIP-3 DEXs, meta() returns asset.name already containing the
            // DEX prefix (e.g., "xyz:XYZ100"), so use it directly.
            const symbol = asset.name;
            const price = ctx.midPx?.toString() ?? ctx.markPx?.toString();
            if (this.#fastAssetCtxsCoins.has(symbol)) {
              // fastAssetCtxs (TAT-3387) owns the price string for this coin
              // with fresher, ~5s-cadence data, so don't overwrite it with
              // this batch's price. Still rebuild the baseline (keeping the
              // existing price) so derived fields just refreshed above in
              // #marketDataCache (funding, openInterest, volume24h,
              // oraclePrice, percentChange24h/isTradable via markPrice) reach
              // list subscribers instead of going stale until the next
              // fastAssetCtxs/allMids price change. Only rebuild an existing
              // baseline to preserve the startup zero-price guard: we never
              // want to synthesize a baseline from a '0' / absent allMids
              // price.
              const existingBaseline = this.#cachedPriceData?.get(symbol);
              if (this.#cachedPriceData && existingBaseline) {
                this.#cachedPriceData.set(
                  symbol,
                  this.#createPriceUpdate(symbol, existingBaseline.price),
                );
              }
            } else if (price) {
              const priceUpdate = this.#createPriceUpdate(symbol, price);
              this.#cachedPriceData ??= new Map<string, PriceUpdate>();
              this.#cachedPriceData.set(symbol, priceUpdate);
            }
          }
        });

        // Notify price subscribers with updated market data
        this.#notifyAllPriceSubscribers();
      };

      const subscribeWithRetry = async (): Promise<ISubscription> => {
        const maxAttempts = 3;

        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
          try {
            return await subscriptionClient.assetCtxs(
              subscriptionParams,
              handleAssetCtxsUpdate,
              this.#failureOptions(
                subscriptionClient,
                [`prices:dex:${dexKey}`, 'marketChanges'],
                'createAssetCtxsSubscription',
                () => {
                  this.#assetCtxsSubscriptions.delete(dexKey);
                  this.#assetCtxsSubscriptionPromises.delete(dexKey);
                  // Held again when a market change reader is reopened.
                  if (this.#marketChangeDexs.delete(dexKey)) {
                    this.#releaseAssetCtxsHold(dexKey);
                  }
                },
              ),
            );
          } catch (error) {
            const ensuredError = ensureError(
              error,
              'HyperLiquidSubscriptionService.createAssetCtxsSubscription',
            );
            const isLastAttempt = attempt === maxAttempts;
            if (isLastAttempt || !this.#isTransientSdkError(ensuredError)) {
              throw ensuredError;
            }

            const retryDelayMs = attempt * 500;
            this.#deps.debugLogger.log(
              'Transient assetCtxs subscription failure during reconnect, retrying',
              {
                dex: dexKey || 'main',
                attempt,
                retryDelayMs,
                error: ensuredError.message,
              },
            );
            await new Promise((_resolve) => setTimeout(_resolve, retryDelayMs));
          }
        }

        throw new Error(
          `Failed to establish assetCtxs subscription for ${dexIdentifier}`,
        );
      };

      subscribeWithRetry()
        .then((sub) => {
          // If a newer subscription already won the race, discard this one (#28141)
          if (this.#assetCtxsSubscriptions.has(dexKey)) {
            resolve();
            return sub.unsubscribe();
          }
          this.#assetCtxsSubscriptions.set(dexKey, sub);
          this.#deps.debugLogger.log(
            `assetCtxs subscription established for ${
              dex ? `DEX: ${dex}` : 'main DEX'
            }`,
          );
          resolve();
          return;
        })
        .catch((error) => {
          this.#logErrorUnlessClearing(
            ensureError(
              error,
              'HyperLiquidSubscriptionService.createAssetCtxsSubscription',
            ),
            this.#getErrorContext('createAssetCtxsSubscription', { dex }),
          );
          reject(
            ensureError(
              error,
              'HyperLiquidSubscriptionService.createAssetCtxsSubscription',
            ),
          );
        });
    });
  }

  /**
   * Release a hold on a DEX's `assetCtxs` feed that did not open or that the
   * venue ended. Nothing is open to close.
   *
   * @param dexKey - DEX key ('' for the main DEX).
   */
  #releaseAssetCtxsHold(dexKey: string): void {
    const count = this.#dexSubscriberCounts.get(dexKey) ?? 0;
    if (count <= 1) {
      this.#dexSubscriberCounts.delete(dexKey);
    } else {
      this.#dexSubscriberCounts.set(dexKey, count - 1);
    }
  }

  /**
   * Call a listener when the venue's own `assetCtxs` push shows that its
   * markets changed: one was listed (the list grew) or delisted (the venue
   * stops quoting it and closes its open interest). The feed is the one price
   * subscribers share; no read and no timer is added.
   *
   * @param params - Subscription parameters.
   * @param params.callback - Called on each change.
   * @param params.onError - Receives a failure to open the feed.
   * @returns A cleanup function.
   */
  public subscribeToMarketChanges(params: {
    callback: () => void;
    onError?: (error: Error) => void;
  }): () => void {
    const listener = (): void => params.callback();
    this.#marketChangeSubscribers.add(listener);
    const stopErrors = this.#listenForErrors('marketChanges', params.onError);
    this.#holdMarketChangeFeeds(params.onError);
    if (this.#hasUnseenMarketChange) {
      // It happened while only price readers held the feed, so a cached
      // market list may predate it.
      this.#hasUnseenMarketChange = false;
      listener();
    }
    return () => {
      stopErrors();
      if (
        !this.#marketChangeSubscribers.delete(listener) ||
        this.#marketChangeSubscribers.size > 0
      ) {
        return;
      }
      const dexs = [...this.#marketChangeDexs];
      this.#marketChangeDexs.clear();
      dexs.forEach((dex) => this.#cleanupAssetCtxsSubscription(dex));
    };
  }

  /**
   * Hold the `assetCtxs` feed of every configured DEX for market changes.
   *
   * @param onError - Receives a failure to open a feed.
   */
  #holdMarketChangeFeeds(onError?: (error: Error) => void): void {
    if (this.#marketChangeSubscribers.size === 0) {
      return;
    }
    const dexs = this.#hip3Enabled ? ['', ...this.#enabledDexs] : [''];
    // A DEX the configuration dropped is no longer held.
    for (const dex of [...this.#marketChangeDexs]) {
      if (!dexs.includes(dex)) {
        this.#marketChangeDexs.delete(dex);
        // The hold was counted before its feed's open, which may still be
        // pending: this drops the hold and closes an installed feed once no
        // one else holds it (a failed open below only drops the count).
        this.#cleanupAssetCtxsSubscription(dex);
      }
    }
    for (const dex of dexs) {
      if (this.#marketChangeDexs.has(dex)) {
        continue;
      }
      this.#marketChangeDexs.add(dex);
      this.#ensureAssetCtxsSubscription(dex).catch((error) => {
        // A failed open keeps no reference to release.
        if (this.#marketChangeDexs.delete(dex)) {
          this.#releaseAssetCtxsHold(dex);
        }
        this.#reportSubscriptionError(
          'subscribeToMarketChanges',
          error,
          onError,
        );
      });
    }
  }

  /**
   * Compare a DEX's markets with its earlier frames and report a change. What
   * was seen is kept while the feed is closed, so markets that differ from the
   * metadata without being delisted are reported once, not on each open.
   *
   * @param dex - DEX key ('' for the main DEX).
   * @param ctxs - The frame's asset contexts, in listing order.
   * @param universe - Markets in the metadata held for the DEX, which the
   * first frame is compared with.
   */
  #detectMarketChange(
    dex: string,
    ctxs: AssetCtxsWsEvent['ctxs'],
    universe: readonly { isDelisted?: boolean }[],
  ): void {
    const frame = ctxs.map((ctx, index): [string, boolean] => [
      String(index),
      ctx.midPx === null && Number(ctx.openInterest) === 0,
    ]);
    const detector = this.#marketDetectors.get(dex);
    if (detector) {
      if (detector.update(frame, true)) {
        this.#notifyMarketChange();
      }
      return;
    }
    this.#marketDetectors.set(dex, new MarketChangeDetector(frame));
    // The metadata may predate this frame. A market that is only idle differs
    // too, so this is told apart by one read, at once and not again.
    if (
      frame.length !== universe.length ||
      frame.some(
        ([, isRetired], index) => isRetired && !universe[index].isDelisted,
      )
    ) {
      this.#notifyMarketChange();
    }
  }

  #notifyMarketChange(): void {
    this.#hasUnseenMarketChange = this.#marketChangeSubscribers.size === 0;
    for (const listener of [...this.#marketChangeSubscribers]) {
      listener();
    }
  }

  /**
   * Cleanup assetCtxs subscription for specific DEX with reference counting
   * Only unsubscribes when the last subscriber for this DEX is removed
   *
   * @param dex - The DEX identifier (empty string for main DEX).
   */
  #cleanupAssetCtxsSubscription(dex: string): void {
    const dexKey = dex || '';

    // Decrement subscriber count for this DEX
    const currentCount = this.#dexSubscriberCounts.get(dexKey) ?? 0;

    if (currentCount <= 1) {
      // Last subscriber - cleanup the subscription
      const subscription = this.#assetCtxsSubscriptions.get(dexKey);
      const allMidsSubscription = dex
        ? this.#dexAllMidsSubscriptions.get(dex)
        : undefined;

      if (subscription) {
        subscription.unsubscribe().catch((error: Error) => {
          this.#logErrorUnlessClearing(
            ensureError(
              error,
              'HyperLiquidSubscriptionService.cleanupAssetCtxsSubscription',
            ),
            this.#getErrorContext('cleanupAssetCtxsSubscription', { dex }),
          );
        });
      }

      if (allMidsSubscription) {
        allMidsSubscription.unsubscribe().catch((error: Error) => {
          this.#logErrorUnlessClearing(
            ensureError(
              error,
              'HyperLiquidSubscriptionService.cleanupDexAllMidsSubscription',
            ),
            this.#getErrorContext('cleanupDexAllMidsSubscription', { dex }),
          );
        });
      }

      this.#assetCtxsSubscriptions.delete(dexKey);
      this.#dexAssetCtxsCache.delete(dexKey);
      this.#assetCtxsSubscriptionPromises.delete(dexKey);
      this.#dexSubscriberCounts.delete(dexKey);

      if (dex) {
        this.#dexAllMidsSubscriptions.delete(dex);
        this.#dexAllMidsSubscriptionPromises.delete(dex);
        this.#allMidsSnapshots.delete(dex);
      }

      this.#deps.debugLogger.log(
        `Cleaned up assetCtxs subscription for ${
          dex ? `DEX: ${dex}` : 'main DEX'
        }`,
      );
    } else {
      // Still has subscribers - just decrement count
      this.#dexSubscriberCounts.set(dexKey, currentCount - 1);
    }
  }

  /**
   * Ensure BBO subscription for specific symbol (singleton)
   *
   * BBO provides best bid/ask without being affected by L2Book aggregation parameters,
   * keeping spread consistent across order book grouping selections (matches Hyperliquid UI).
   *
   * @param symbol - The trading pair symbol to subscribe to BBO for.
   */
  #ensureBboSubscription(symbol: string): void {
    // Skip if subscription already exists or is being created
    if (
      this.#globalBboSubscriptions.has(symbol) ||
      this.#pendingBboPromises.has(symbol)
    ) {
      return;
    }

    const subscriptionClient = this.#clientService.getSubscriptionClient();
    if (!subscriptionClient) {
      return;
    }

    const promise = subscriptionClient
      .bbo(
        { coin: symbol },
        (data: BboWsEvent) => {
          processBboData({
            symbol,
            data,
            orderBookCache: this.#orderBookCache,
            cachedPriceData: this.#cachedPriceData,
            createPriceUpdate: this.#createPriceUpdate.bind(this),
            notifySubscribers: this.#notifyAllPriceSubscribers.bind(this),
          });
        },
        this.#failureOptions(
          subscriptionClient,
          [`prices:symbol:${symbol}`],
          'ensureBboSubscription',
          () => this.#globalBboSubscriptions.delete(symbol),
        ),
      )
      .then((sub) => {
        // Only clear pending ref if this is still the current promise (#28141).
        if (this.#pendingBboPromises.get(symbol) === promise) {
          this.#pendingBboPromises.delete(symbol);
        }
        // Stale subscription: cleanup was called while pending, a newer
        // subscription already won the race, OR a different pending promise
        // exists (rapid away-and-back before this one resolved). (#28141)
        if (
          (this.#orderBookSubscribers.get(symbol)?.size ?? 0) <= 0 ||
          this.#globalBboSubscriptions.has(symbol) ||
          this.#pendingBboPromises.has(symbol)
        ) {
          return sub.unsubscribe();
        }
        this.#globalBboSubscriptions.set(symbol, sub);
        this.#deps.debugLogger.log(
          `HyperLiquid: BBO subscription established for ${symbol}`,
        );
        return;
      })
      .catch((error) => {
        if (this.#pendingBboPromises.get(symbol) === promise) {
          this.#pendingBboPromises.delete(symbol);
        }
        this.#reportFeedError(
          `prices:symbol:${symbol}`,
          'ensureBboSubscription',
          error,
          { symbol },
        );
      });

    this.#pendingBboPromises.set(symbol, promise);
  }

  /**
   * Cleanup BBO subscription when no longer needed
   *
   * @param symbol - The trading pair symbol.
   */
  #cleanupBboSubscription(symbol: string): void {
    // If anyone still wants order book (top-of-book) data for this symbol, keep the subscription alive.
    if ((this.#orderBookSubscribers.get(symbol)?.size ?? 0) > 0) {
      return;
    }

    const subscription = this.#globalBboSubscriptions.get(symbol);
    if (subscription && typeof subscription.unsubscribe === 'function') {
      const unsubscribeResult = Promise.resolve(subscription.unsubscribe());
      unsubscribeResult.catch(() => {
        // Ignore errors during cleanup
      });

      this.#globalBboSubscriptions.delete(symbol);
      this.#orderBookCache.delete(symbol);
    } else if (subscription) {
      // Subscription exists but unsubscribe is not a function or doesn't return a Promise
      // Just clean up the reference
      this.#globalBboSubscriptions.delete(symbol);
      this.#orderBookCache.delete(symbol);
    }

    // If subscription is still pending (async), the .then() handler in
    // #ensureBboSubscription will check orderBookSubscribers and
    // unsubscribe immediately when it resolves (#28141)
    this.#pendingBboPromises.delete(symbol);
  }

  /**
   * Subscribe to full order book updates with multiple depth levels
   * Creates a dedicated L2Book subscription for the requested symbol
   * and processes data into OrderBookData format for UI consumption
   *
   * @param params - Subscription parameters
   * @returns Cleanup function to unsubscribe
   */
  public subscribeToOrderBook(params: SubscribeOrderBookParams): () => void {
    const {
      symbol,
      levels = 10,
      nSigFigs = 5,
      mantissa,
      fast,
      hybridDepth,
      callback,
      onError,
    } = params;

    this.#clientService
      .ensureSubscriptionClient(this.#walletService.createWalletAdapter())
      .catch(() => {
        // Handled by getSubscriptionClient check below
      });

    const subscriptionClient = this.#clientService.getSubscriptionClient();
    if (!subscriptionClient) {
      const error = new Error('Subscription client not available');
      onError?.(error);
      this.#deps.debugLogger.log(
        'subscribeToOrderBook: Subscription client not available',
      );
      return () => {
        // No-op cleanup
      };
    }

    const stream = { subscriptionClient, symbol, nSigFigs, mantissa };
    if (hybridDepth) {
      return this.#openHybridOrderBook({
        ...stream,
        levels,
        callback,
        onError,
      });
    }
    return this.#openL2Book({
      ...stream,
      fast,
      onFrame: (data) => callback(this.#processOrderBookData(data, levels)),
      onError,
    });
  }

  /**
   * Open one `l2Book` stream, on a socket that carries no other payload for
   * the coin.
   *
   * @param params - Stream parameters.
   * @param params.subscriptionClient - The client service's current client.
   * @param params.symbol - Coin of the book.
   * @param params.nSigFigs - Price aggregation significant figures.
   * @param params.mantissa - Aggregation mantissa when `nSigFigs` is 5.
   * @param params.fast - Fast cadence (5 levels per side).
   * @param params.onFrame - Receives each frame newer than the last one.
   * @param params.onError - Receives the failure that stops the stream, once.
   * @returns Cleanup function to unsubscribe.
   */
  #openL2Book(params: {
    subscriptionClient: NonNullable<
      ReturnType<HyperLiquidClientService['getSubscriptionClient']>
    >;
    symbol: string;
    nSigFigs: NonNullable<SubscribeOrderBookParams['nSigFigs']>;
    mantissa: SubscribeOrderBookParams['mantissa'];
    fast: boolean | undefined;
    onFrame: (data: NonNullable<L2BookResponse>) => void;
    onEstablished?: () => void;
    onError: ((error: Error) => void) | undefined;
  }): () => void {
    const {
      subscriptionClient,
      symbol,
      nSigFigs,
      mantissa,
      fast,
      onFrame,
      onEstablished,
      onError,
    } = params;
    const { client, release } = this.#orderBookTransports.acquire({
      mainClient: subscriptionClient,
      isTestnet: this.#clientService.isTestnetMode(),
      coin: symbol,
      payload: JSON.stringify([nSigFigs, mantissa ?? null, fast ?? false]),
    });
    let subscription: ISubscription | undefined;
    let cancelled = false;
    // Venue time of the newest frame: a frame that arrives behind it is stale.
    let latestTime = 0;

    // The socket is given back once the venue confirms the unsubscribe, so a
    // book with another precision never meets a frame still in flight here.
    const close = async (sub: ISubscription, detail: string): Promise<void> => {
      try {
        await sub.unsubscribe();
      } catch (error) {
        this.#logErrorUnlessClearing(
          ensureError(
            error,
            'HyperLiquidSubscriptionService.subscribeToOrderBook',
          ),
          this.#getErrorContext(`subscribeToOrderBook.${detail}`, { symbol }),
        );
      } finally {
        release();
      }
    };
    const fail = (error: unknown): void => {
      release();
      if (cancelled) {
        return;
      }
      cancelled = true;
      const safeError = ensureError(
        error,
        'HyperLiquidSubscriptionService.subscribeToOrderBook',
      );
      this.#logErrorUnlessClearing(
        safeError,
        this.#getErrorContext('subscribeToOrderBook', { symbol }),
      );
      onError?.(safeError);
    };

    client
      .l2Book(
        { coin: symbol, nSigFigs, mantissa, fast },
        (data: L2BookResponse) => {
          if (
            cancelled ||
            data?.coin !== symbol ||
            !data?.levels ||
            data.time < latestTime
          ) {
            return;
          }
          latestTime = data.time;
          onFrame(data);
        },
        // A confirmed subscription that later fails: the SDK has already
        // dropped it.
        { onError: fail },
      )
      .then(async (sub) => {
        if (cancelled) {
          await close(sub, 'cleanup');
          return;
        }
        subscription = sub;
        this.#deps.debugLogger.log(
          `HyperLiquid: Order book subscription established for ${symbol}`,
        );
        onEstablished?.();
        return;
      })
      .catch(fail);

    return () => {
      if (cancelled) {
        return;
      }
      cancelled = true;
      if (subscription) {
        close(subscription, 'unsubscribe').catch(() => undefined);
      }
    };
  }

  /**
   * Open a `hybridDepth` book: the fast stream's levels, extended past them
   * by the deep stream (see `mergeHybridBookLevels`). The deep book is read
   * over REST for a new fast frame with a full side whose merge is starved
   * (the price moved past the last deep snapshot), or whose deep snapshot is
   * overdue: missing a timeout after the deep subscription is confirmed, or
   * after opening when the book replaces one just closed. Each fast frame
   * starts at most one read; reads run one at a time, at least a cooldown
   * apart. Each fast frame and each newer deep snapshot is delivered once a
   * fast frame has arrived.
   *
   * @param params - Stream parameters.
   * @param params.subscriptionClient - The client service's current client.
   * @param params.symbol - Coin of the book.
   * @param params.nSigFigs - Price aggregation significant figures.
   * @param params.mantissa - Aggregation mantissa when `nSigFigs` is 5.
   * @param params.levels - Levels per side delivered.
   * @param params.callback - Receives the merged book.
   * @param params.onError - Receives the failure of either stream, once.
   * @returns Cleanup function closing both streams.
   */
  #openHybridOrderBook(params: {
    subscriptionClient: NonNullable<
      ReturnType<HyperLiquidClientService['getSubscriptionClient']>
    >;
    symbol: string;
    nSigFigs: NonNullable<SubscribeOrderBookParams['nSigFigs']>;
    mantissa: SubscribeOrderBookParams['mantissa'];
    levels: number;
    callback: SubscribeOrderBookParams['callback'];
    onError: SubscribeOrderBookParams['onError'];
  }): () => void {
    const { levels, callback, onError, ...stream } = params;
    const { symbol, nSigFigs, mantissa } = stream;
    // A book opened right after another closed replaces it (a grouping or
    // symbol change): its snapshot timeout runs from now, not from a deep
    // confirmation that may wait on a socket handshake. A cold start waits
    // for the confirmation, so a deep socket still connecting reads nothing.
    const isReplacement =
      this.#hybridOrderBookClosedAt !== undefined &&
      Date.now() - this.#hybridOrderBookClosedAt <=
        HYPERLIQUID_CONFIG.HybridOrderBookReplacementWindowMs;
    let closed = false;
    let fastBook: NonNullable<L2BookResponse> | undefined;
    let deepBook: NonNullable<L2BookResponse> | undefined;
    let snapshotOverdue = false;
    let refreshing = false;
    let lastRefreshAt: number | undefined;
    // The fast frame the last read was started for.
    let lastReadFast: NonNullable<L2BookResponse> | undefined;
    let cooldownTimer: ReturnType<typeof setTimeout> | undefined;
    let snapshotTimer: ReturnType<typeof setTimeout> | undefined;

    // A REST read is needed only for a fast frame no read has served yet,
    // with a full fast side (a shorter side is the whole book), whose merge
    // is starved or whose deep snapshot is overdue.
    const needsRead = (): boolean => {
      if (!fastBook || fastBook === lastReadFast) {
        return false;
      }
      if (
        fastBook.levels.every(
          (side) => side.length < HYPERLIQUID_CONFIG.FastOrderBookLevels,
        )
      ) {
        return false;
      }
      if (!deepBook) {
        return snapshotOverdue;
      }
      return mergeHybridBookLevels({
        fast: fastBook.levels,
        deep: deepBook.levels,
        levels,
      }).starved;
    };
    const deliver = (): void => {
      if (closed || !fastBook) {
        return;
      }
      const merged = mergeHybridBookLevels({
        fast: fastBook.levels,
        deep: deepBook?.levels,
        levels,
      });
      callback(
        this.#processOrderBookData(
          { ...fastBook, levels: merged.levels },
          levels,
        ),
      );
    };
    const acceptDeep = (book: NonNullable<L2BookResponse>): void => {
      if (closed || (deepBook && book.time < deepBook.time)) {
        return;
      }
      deepBook = book;
      deliver();
    };
    // Reads one at a time, at least a cooldown apart; a read the cooldown
    // holds back runs when it ends if it is still needed.
    const refreshIfNeeded = (): void => {
      if (closed || refreshing || !needsRead()) {
        return;
      }
      const now = Date.now();
      const waitMs =
        lastRefreshAt === undefined
          ? 0
          : lastRefreshAt +
            HYPERLIQUID_CONFIG.HybridOrderBookRefreshCooldownMs -
            now;
      if (waitMs > 0) {
        cooldownTimer ??= setTimeout(() => {
          cooldownTimer = undefined;
          refreshIfNeeded();
        }, waitMs);
        return;
      }
      refreshing = true;
      lastRefreshAt = now;
      lastReadFast = fastBook;
      // getInfoClient throws until the client service is initialized.
      Promise.resolve()
        .then(
          async () =>
            await this.#clientService
              .getInfoClient({ useHttp: true })
              .l2Book({ coin: symbol, nSigFigs, mantissa }),
        )
        .then((book) => {
          refreshing = false;
          if (book?.levels) {
            acceptDeep(book);
          }
          // Reads again only for a fast frame that arrived meanwhile.
          refreshIfNeeded();
        })
        .catch((error: unknown) => {
          refreshing = false;
          if (!closed) {
            this.#logErrorUnlessClearing(
              ensureError(
                error,
                'HyperLiquidSubscriptionService.subscribeToOrderBook',
              ),
              this.#getErrorContext('subscribeToOrderBook.refresh', {
                symbol,
              }),
            );
          }
        });
    };
    const startSnapshotTimeout = (): void => {
      snapshotTimer ??= setTimeout(() => {
        snapshotOverdue = deepBook === undefined;
        refreshIfNeeded();
      }, HYPERLIQUID_CONFIG.HybridOrderBookSnapshotTimeoutMs);
    };

    const stops: (() => void)[] = [];
    const stop = (): void => {
      closed = true;
      this.#hybridOrderBookClosedAt = Date.now();
      clearTimeout(cooldownTimer);
      clearTimeout(snapshotTimer);
      stops.forEach((stopStream) => stopStream());
    };
    const fail = (error: Error): void => {
      if (!closed) {
        stop();
        onError?.(error);
      }
    };
    if (isReplacement) {
      startSnapshotTimeout();
    }
    stops.push(
      this.#openL2Book({
        ...stream,
        fast: true,
        onFrame: (data) => {
          fastBook = data;
          deliver();
          refreshIfNeeded();
        },
        onError: fail,
      }),
      this.#openL2Book({
        ...stream,
        fast: undefined,
        onFrame: acceptDeep,
        // The venue sends the snapshot right after confirming the
        // subscription; a socket still connecting has confirmed nothing yet.
        onEstablished: startSnapshotTimeout,
        onError: fail,
      }),
    );

    return () => {
      if (!closed) {
        stop();
      }
    };
  }

  /**
   * Stream the venue's `activeAssetData` for one account and market. Each
   * caller gets its own venue subscription, which restoreSubscriptions()
   * reopens on a replacement transport and clearAll() retires. The venue
   * pushes a new frame when the market's position, leverage or mark price
   * changes.
   *
   * @param params - Subscription parameters.
   * @param params.symbol - Market symbol, including any DEX prefix.
   * @param params.accountId - Optional CAIP account ID; defaults to the selected account.
   * @param params.callback - Receives each frame for this account and market.
   * @param params.onError - Receives a failure to open the subscription, or
   * one that stops it after it opened, once transient failures have been
   * retried on the same transport.
   * @returns Cleanup function to unsubscribe.
   */
  public subscribeToActiveAssetData(params: {
    symbol: string;
    accountId?: CaipAccountId;
    callback: (data: ActiveAssetDataWsEvent) => void;
    onError?: (error: Error) => void;
  }): () => void {
    const { symbol, accountId, callback, onError } = params;
    const maxAttempts = 3;
    let subscription: ISubscription | undefined;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let retired = false;
    // Bumped on every open, failure and retirement: a subscription, frame or
    // error that an older attempt delivers afterwards is dropped.
    let generation = 0;
    // Last frame on the current open.
    let latest: ActiveAssetFrame | undefined;
    // Consecutive failures, at open or after it, since the last frame. One
    // budget for both paths, so a venue that accepts the subscribe and then
    // fails it cannot retry forever.
    let failures = 0;
    // True once the current open failed or was dropped by the SDK, so the
    // frame kept in `latest` is no longer refreshed.
    let dropped = false;

    const unsubscribe = (sub: ISubscription): void => {
      sub.unsubscribe().catch((error: unknown) => {
        this.#logErrorUnlessClearing(
          ensureError(
            error,
            'HyperLiquidSubscriptionService.subscribeToActiveAssetData',
          ),
          this.#getErrorContext('subscribeToActiveAssetData.unsubscribe', {
            symbol,
          }),
        );
      });
    };

    // Cancel a pending retry and release a live subscription, which may sit
    // on the current transport (a retry can open there before restore runs).
    const release = (): void => {
      clearTimeout(retryTimer);
      retryTimer = undefined;
      if (subscription) {
        unsubscribe(subscription);
        subscription = undefined;
      }
    };

    const open = (): void => {
      release();
      generation += 1;
      latest = undefined;
      dropped = false;
      const thisGeneration = generation;
      const isCurrent = (): boolean =>
        !retired && thisGeneration === generation;

      // A transient SDK failure retries on the same transport with the
      // assetCtxs subscribeWithRetry backoff (attempt * 500 ms). The third
      // consecutive failure, or any non-transient one, reaches onError once;
      // the stream then waits for restoreSubscriptions() or a new subscribe.
      const fail = (error: unknown): void => {
        if (!isCurrent()) {
          return;
        }
        generation += 1;
        dropped = true;
        // Never opened, or already dropped by the SDK.
        subscription = undefined;
        failures += 1;
        const safeError = ensureError(
          error,
          'HyperLiquidSubscriptionService.subscribeToActiveAssetData',
        );
        if (failures < maxAttempts && this.#isTransientSdkError(safeError)) {
          const retryDelayMs = failures * 500;
          this.#deps.debugLogger.log(
            'Transient activeAssetData subscription failure, retrying',
            {
              symbol,
              attempt: failures,
              retryDelayMs,
              error: safeError.message,
            },
          );
          const retryGeneration = generation;
          retryTimer = setTimeout(() => {
            retryTimer = undefined;
            if (!retired && retryGeneration === generation) {
              open();
            }
          }, retryDelayMs);
          return;
        }
        this.#logErrorUnlessClearing(
          safeError,
          this.#getErrorContext('subscribeToActiveAssetData', { symbol }),
        );
        onError?.(safeError);
      };

      (async (): Promise<void> => {
        await this.#clientService.ensureSubscriptionClient(
          this.#walletService.createWalletAdapter(),
        );
        if (!isCurrent()) {
          return;
        }
        const subscriptionClient = this.#clientService.getSubscriptionClient();
        if (!subscriptionClient) {
          throw new Error('Subscription client not available');
        }
        const user =
          await this.#walletService.getUserAddressWithDefault(accountId);
        if (!isCurrent()) {
          return;
        }
        const sub = await subscriptionClient.activeAssetData(
          { user, coin: symbol },
          (data: ActiveAssetDataWsEvent) => {
            if (
              !isCurrent() ||
              data.coin !== symbol ||
              data.user.toLowerCase() !== user.toLowerCase()
            ) {
              return;
            }
            failures = 0;
            latest = {
              user: user.toLowerCase(),
              coin: symbol,
              leverage: data.leverage,
              epoch: this.#clientService.getConnectionEpoch(),
              data,
            };
            // A frame received after every write was answered, on the same
            // connection epoch and reporting the last answered setting,
            // confirms the venue holds it (and resolves any prior unknown
            // outcome). Any other post-settlement frame is recorded so
            // order-dispatch guards can distinguish a conflicting live frame
            // from an unavailable stream while reads remain suppressed.
            const writesKey = `${latest.user}|${symbol}`;
            const writes = this.#activeAssetLeverageWrites.get(writesKey);
            if (writes?.inFlight === 0 && writes.awaiting) {
              if (
                !writes.hasUnresolvedUnknown &&
                writes.awaiting.epoch !== latest.epoch
              ) {
                this.#activeAssetLeverageWrites.delete(writesKey);
              } else if (
                writes.awaiting.epoch === latest.epoch &&
                writes.awaiting.setting?.type === data.leverage.type &&
                writes.awaiting.setting.value === data.leverage.value
              ) {
                this.#activeAssetLeverageWrites.delete(writesKey);
              } else if (latest.epoch >= writes.awaiting.epoch) {
                writes.awaiting.lastPostSettlementLeverage = {
                  type: data.leverage.type,
                  value: data.leverage.value,
                };
              }
            } else if (
              writes?.awaiting &&
              latest.epoch >= writes.awaiting.epoch
            ) {
              writes.awaiting.lastPostSettlementLeverage = {
                type: data.leverage.type,
                value: data.leverage.value,
              };
            }
            callback(data);
          },
          {
            // A failure after the open (a rejected resubscription, a
            // terminated connection): the SDK has already dropped the
            // subscription.
            onError: fail,
          },
        );
        if (!isCurrent()) {
          unsubscribe(sub);
          return;
        }
        subscription = sub;
        // The SDK shares one venue subscription per payload, so a stream that
        // joins a live one gets no snapshot and would wait for the next push.
        // Replay the latest frame of a live stream for the same wallet and
        // market on this connection.
        if (latest === undefined) {
          const sibling = this.#findLiveActiveAssetFrame(symbol, user);
          if (sibling) {
            latest = sibling;
            try {
              callback(sibling.data);
            } catch (error) {
              // A consumer error is not a failed open, so it must not reach
              // `fail` and retry the subscription.
              this.#deps.debugLogger.log(
                'activeAssetData replay callback failed',
                { symbol, error },
              );
            }
          }
        }
      })().catch(fail);
    };

    const stream = {
      getLatest: (): ActiveAssetFrame | undefined => latest,
      isDropped: (): boolean => dropped,
      reopen: (): void => {
        // A replacement transport starts a fresh retry budget.
        failures = 0;
        open();
      },
      retire: (): void => {
        retired = true;
        generation += 1;
        this.#activeAssetDataStreams.delete(stream);
        release();
      },
    };

    this.#activeAssetDataStreams.add(stream);
    open();
    return stream.retire;
  }

  /**
   * Process raw L2Book data into OrderBookData format
   * Calculates cumulative totals, notional values, and spread metrics
   *
   * @param data - Raw L2Book response from WebSocket
   * @param levels - Number of levels to return per side
   * @returns Processed OrderBookData
   */
  #processOrderBookData(data: L2BookResponse, levels: number): OrderBookData {
    const bidsRaw = data?.levels?.[0] ?? [];
    const asksRaw = data?.levels?.[1] ?? [];

    // Process bids (buy orders) - highest price first
    let bidCumulativeSize = 0;
    let bidCumulativeNotional = 0;
    const bids: OrderBookLevel[] = bidsRaw.slice(0, levels).map((level) => {
      const price = parseFloat(level.px);
      const size = parseFloat(level.sz);
      const notional = price * size;
      bidCumulativeSize += size;
      bidCumulativeNotional += notional;

      return {
        price: level.px,
        size: level.sz,
        total: bidCumulativeSize.toString(),
        notional: notional.toFixed(2),
        totalNotional: bidCumulativeNotional.toFixed(2),
      };
    });

    // Process asks (sell orders) - lowest price first
    let askCumulativeSize = 0;
    let askCumulativeNotional = 0;
    const asks: OrderBookLevel[] = asksRaw.slice(0, levels).map((level) => {
      const price = parseFloat(level.px);
      const size = parseFloat(level.sz);
      const notional = price * size;
      askCumulativeSize += size;
      askCumulativeNotional += notional;

      return {
        price: level.px,
        size: level.sz,
        total: askCumulativeSize.toString(),
        notional: notional.toFixed(2),
        totalNotional: askCumulativeNotional.toFixed(2),
      };
    });

    const top = calculateOrderBookSpread({
      bestBid: bids[0]?.price,
      bestAsk: asks[0]?.price,
    });

    // Calculate max total for depth chart scaling
    const maxTotal = Math.max(bidCumulativeSize, askCumulativeSize).toString();

    return {
      bids,
      asks,
      spread: (top?.spread ?? 0).toFixed(5),
      spreadPercentage: top ? top.spreadPercentage.toFixed(4) : '0',
      midPrice: (top?.midPrice ?? 0).toFixed(5),
      lastUpdated: Date.now(),
      maxTotal,
    };
  }

  /**
   * Notify all price subscribers with per-subscriber price projection.
   *
   * Price source selection per (symbol, callback):
   * - **Focused** (`includeMarketData: true`) callbacks are identified by their
   *   presence in `#marketDataSubscribers[symbol]`. When a fresh
   *   `activeAssetCtxPrice` is cached (within the 10 s TTL), those callbacks
   *   receive a clone of the allMids baseline with `price` and `timestamp`
   *   overridden by the fast-stream value. If no fresh fast price exists they
   *   fall back to the allMids baseline.
   * - **List** (`includeMarketData: false`) callbacks always receive the raw
   *   allMids baseline. They are skipped entirely until at least one allMids
   *   tick has been cached for the symbol.
   * - When no allMids baseline exists yet but a fresh `activeAssetCtxPrice` is
   *   available, focused callbacks still receive an update so detail screens
   *   stay responsive on first render.
   *
   * @param changedSymbols - When provided, only subscribers for symbols in
   * this set are notified. This avoids redundant reference-equal updates to
   * list subscribers whose symbols were untouched by the triggering event
   * (e.g. a per-symbol `activeAssetCtx` tick for a different symbol). When
   * omitted, all symbols with subscribers are notified (fan-out-all), which
   * is the correct behavior for callers whose event isn't scoped to specific
   * symbols (e.g. subscription-established replays, per-DEX `assetCtxs`).
   */
  #notifyAllPriceSubscribers(changedSymbols?: Set<string>): void {
    const subscriberUpdates = new Map<
      (prices: PriceUpdate[]) => void,
      PriceUpdate[]
    >();

    this.#priceSubscribers.forEach((subscriberSet, symbol) => {
      if (changedSymbols && !changedSymbols.has(symbol)) {
        return;
      }

      const allMidsBase = this.#cachedPriceData?.get(symbol);
      const fastPrice = this.#getFreshActiveAssetCtxPrice(symbol);
      const now = Date.now();

      subscriberSet.forEach((callback) => {
        const isFocused =
          this.#marketDataSubscribers.get(symbol)?.has(callback) ?? false;

        let priceUpdate: PriceUpdate | undefined;

        if (isFocused && fastPrice !== undefined) {
          // Use allMids baseline as the structural base when available;
          // fall back to a freshly computed PriceUpdate if allMids hasn't
          // arrived yet so focused screens stay responsive on first render.
          const base =
            allMidsBase ?? this.#createPriceUpdate(symbol, fastPrice);
          priceUpdate = { ...base, price: fastPrice, timestamp: now };
        } else if (allMidsBase !== undefined) {
          priceUpdate = allMidsBase;
        }

        if (priceUpdate !== undefined) {
          const updates = subscriberUpdates.get(callback) ?? [];
          updates.push(priceUpdate);
          subscriberUpdates.set(callback, updates);
        }
      });
    });

    // Send batched updates to each subscriber
    subscriberUpdates.forEach((updates, callback) => {
      if (updates.length > 0) {
        callback(updates);
      }
    });
  }

  /**
   * Forget every subscription of a connection that is gone, keeping the
   * subscribers, so that a reader that reopens subscribes again.
   */
  #forgetSubscriptions(): void {
    this.#globalAllMidsSubscription = undefined;
    this.#globalAllMidsPromise = undefined;
    this.#globalFastAssetCtxsSubscription = undefined;
    this.#globalFastAssetCtxsPromise = undefined;
    this.#fastAssetCtxsCoins.clear();
    for (const accountId of this.#orderFillSubscribers.keys()) {
      this.#bumpOrderFillGeneration(accountId);
    }
    this.#orderFillSubscriptions.clear();
    this.#pendingOrderFillSubscriptions.clear();
    for (const accountId of this.#twapOrderSubscribers.keys()) {
      this.#bumpTwapOrderGeneration(accountId);
    }
    this.#twapOrderSubscriptions.clear();
    this.#pendingTwapOrderSubscriptions.clear();
    this.#webData3Subscriptions.clear();
    this.#webData3SubscriptionPromise = undefined;
    this.#clearinghouseStateSubscriptions.clear();
    this.#openOrdersSubscriptions.clear();
    this.#pendingClearinghouseSubscriptions.clear();
    this.#pendingOpenOrdersSubscriptions.clear();
    this.#orderUpdatesSubscription = undefined;
    this.#orderUpdatesSubscriptionPromise = undefined;
    this.#orderReconciliationFillsSubscription = undefined;
    this.#orderReconciliationFillsSubscriptionPromise = undefined;
    this.#pruneStaleEpochReconciliation(
      this.#clientService.getConnectionEpoch(),
    );
    this.#spotStateSubscriptionGeneration += 1;
    this.#spotStateSubscriptions.clear();
    this.#spotStateSubscriptionPromises.clear();
    this.#globalActiveAssetSubscriptions.clear();
    this.#pendingActiveAssetPromises.clear();
    this.#globalBboSubscriptions.clear();
    this.#pendingBboPromises.clear();
    this.#assetCtxsSubscriptions.clear();
    this.#assetCtxsSubscriptionPromises.clear();
    this.#dexAllMidsSubscriptions.clear();
    this.#dexAllMidsSubscriptionPromises.clear();
    for (const dex of this.#marketChangeDexs) {
      this.#releaseAssetCtxsHold(dex);
    }
    this.#marketChangeDexs.clear();
  }

  /**
   * Restore all active subscriptions after WebSocket reconnection
   * Re-establishes WebSocket subscriptions for all active subscribers
   *
   * IMPORTANT: This method verifies transport readiness before attempting
   * any subscriptions to prevent "subscribe error: undefined" errors.
   */
  public async restoreSubscriptions(): Promise<void> {
    // CRITICAL: Verify transport is ready before attempting any subscriptions
    // This prevents race conditions where subscriptions are attempted while
    // the WebSocket is still in CONNECTING state
    try {
      await this.#clientService.ensureTransportReady({ timeoutMs: 5000 });
    } catch (error) {
      this.#deps.debugLogger.log(
        'Transport not ready during subscription restore, will retry on next reconnect',
        { error: error instanceof Error ? error.message : String(error) },
      );
      // Nothing was restored, so every reader's subscription is dead.
      this.#forgetSubscriptions();
      for (const feed of [...this.#errorHandlers.keys()]) {
        this.#reportFeedError(feed, 'restoreSubscriptions', error);
      }
      return;
    }

    // Re-establish global allMids subscription if there are price subscribers
    if (this.#priceSubscribers.size > 0) {
      // Clear existing subscription reference (it's dead after reconnection)
      this.#globalAllMidsSubscription = undefined;
      this.#globalAllMidsPromise = undefined;

      // Re-establish the subscription
      this.#ensureGlobalAllMidsSubscription();

      // Re-establish the fastAssetCtxs subscription alongside allMids (TAT-3387).
      // Clear fastAssetCtxsCoins so assetCtxs can serve prices in the gap
      // until the fresh post-reconnect snapshot re-establishes coverage.
      this.#globalFastAssetCtxsSubscription = undefined;
      this.#globalFastAssetCtxsPromise = undefined;
      this.#fastAssetCtxsCoins.clear();
      this.#ensureGlobalFastAssetCtxsSubscription();
    }

    // Re-establish order fill subscriptions if there are fill subscribers
    if (this.#orderFillSubscribers.size > 0) {
      // Existing subscription references are dead after reconnection. Bump
      // each account's generation first so a pre-reconnect open still in
      // flight discards itself instead of occupying the map ahead of its
      // replacement (MetaMask/metamask-extension#47287).
      for (const normalizedAccountId of new Set([
        ...this.#orderFillSubscribers.keys(),
        ...this.#orderFillSubscriptions.keys(),
        ...this.#pendingOrderFillSubscriptions.keys(),
      ])) {
        this.#bumpOrderFillGeneration(normalizedAccountId);
      }
      this.#orderFillSubscriptions.clear();
      this.#pendingOrderFillSubscriptions.clear();

      // Re-establish subscriptions for all accountIds with subscribers
      // Note: normalizedAccountId is 'default' for undefined, need to convert back
      const normalizedAccountIds = Array.from(
        this.#orderFillSubscribers.keys(),
      );
      await Promise.all(
        normalizedAccountIds.map((normalizedAccountId) => {
          // Convert normalized key back to original accountId (undefined if 'default')
          const accountId =
            normalizedAccountId === 'default'
              ? undefined
              : (normalizedAccountId as CaipAccountId);
          return this.#ensureOrderFillISubscription(accountId).catch(
            (error) => {
              this.#reportFeedError(
                `orderFills:${normalizedAccountId}`,
                'restoreSubscriptions.orderFills',
                error,
              );
            },
          );
        }),
      );
    }

    // Re-establish TWAP subscriptions if there are TWAP subscribers
    if (this.#twapOrderSubscribers.size > 0) {
      // Existing subscription references are dead after reconnection. Bump
      // each account's generation first so a pre-reconnect open still in
      // flight discards itself instead of occupying the map ahead of its
      // replacement.
      for (const normalizedAccountId of new Set([
        ...this.#twapOrderSubscribers.keys(),
        ...this.#twapOrderSubscriptions.keys(),
        ...this.#pendingTwapOrderSubscriptions.keys(),
      ])) {
        this.#bumpTwapOrderGeneration(normalizedAccountId);
      }
      this.#twapOrderSubscriptions.clear();
      this.#pendingTwapOrderSubscriptions.clear();
      // Drop merged state: the fresh socket opens with a new snapshot.
      this.#cachedTwapOrders.clear();
      this.#cachedTwapOrderSources.clear();
      this.#twapSliceFills.clear();

      // Pair each account with its retained adapter first, so the restore map
      // has no absent-adapter case to represent.
      const restorable = Array.from(this.#twapOrderSubscribers.keys()).flatMap(
        (normalizedAccountId) => {
          const adapt = this.#twapOrderAdapters.get(normalizedAccountId);
          return adapt ? [{ normalizedAccountId, adapt }] : [];
        },
      );
      await Promise.all(
        restorable.map(async ({ normalizedAccountId, adapt }) => {
          const accountId =
            normalizedAccountId === 'default'
              ? undefined
              : (normalizedAccountId as CaipAccountId);
          await this.#ensureTwapOrderSubscription(accountId, adapt).catch(
            () => {
              // The dead subscription is already cleared, so swallowing this
              // would leave registered subscribers with no socket and no
              // further reconnect to recover them. Retry the account instead.
              this.#scheduleTwapRestoreRetry(normalizedAccountId);
            },
          );
        }),
      );
    }

    // Reopen activeAssetData streams on the replacement transport. A failure
    // reaches the caller's onError.
    this.#activeAssetDataStreams.forEach((stream) => stream.reopen());

    // Re-establish user data subscriptions if there are user data subscribers
    // The counts include opt-in complete-snapshot subscribers.
    if (
      this.#positionSubscriberCount > 0 ||
      this.#orderSubscriberCount > 0 ||
      this.#accountSubscribers.size > 0 ||
      this.#oiCapSubscribers.size > 0
    ) {
      // Retire pending opens as well as subscriptions on the old transport.
      const address = this.#userDataBinding?.address;
      this.#userDataBinding =
        address === undefined ? undefined : { address, discoveringDexs: false };
      this.#finishDexDiscoveryWait();
      this.#webData3Subscriptions.clear();
      this.#webData3SubscriptionPromise = undefined;
      this.#clearinghouseStateSubscriptions.clear();
      this.#openOrdersSubscriptions.clear();
      this.#pendingClearinghouseSubscriptions.clear();
      this.#pendingOpenOrdersSubscriptions.clear();
      this.#orderUpdatesSubscription = undefined;
      this.#orderUpdatesSubscriptionPromise = undefined;
      this.#orderReconciliationFillsSubscription = undefined;
      this.#orderReconciliationFillsSubscriptionPromise = undefined;
      this.#pruneStaleEpochReconciliation(
        this.#clientService.getConnectionEpoch(),
      );

      this.#spotStateSubscriptionGeneration += 1;
      this.#spotStateSubscriptions.clear();
      this.#spotStateSubscriptionPromises.clear();

      // Later restores still run when this one fails.
      const restores = [this.#ensureSharedWebData3Subscription()];
      if (address !== undefined && this.#accountSubscribers.size > 0) {
        restores.push(this.#ensureSpotStateSubscription(address));
      }
      for (const result of await Promise.allSettled(restores)) {
        if (result.status === 'rejected') {
          this.#reportFeedError(
            'userData',
            'restoreSubscriptions.userData',
            result.reason,
          );
        }
      }
    }

    // Re-establish activeAsset subscriptions if there are market data subscribers
    if (this.#marketDataSubscribers.size > 0) {
      // Clear existing subscriptions (they're dead after reconnection)
      this.#globalActiveAssetSubscriptions.clear();
      this.#pendingActiveAssetPromises.clear();
      // Clear reference counts to prevent double-counting after reconnection
      this.#symbolSubscriberCounts.clear();

      // Re-establish subscriptions for all symbols with market data subscribers
      const symbolsNeedingMarketData = Array.from(
        this.#marketDataSubscribers.keys(),
      );
      symbolsNeedingMarketData.forEach((symbol) => {
        this.#ensureActiveAssetSubscription(symbol);
      });
    }

    // Re-establish BBO subscriptions if there are order book subscribers
    if (this.#orderBookSubscribers.size > 0) {
      // Clear existing subscriptions (they're dead after reconnection)
      this.#globalBboSubscriptions.clear();
      this.#pendingBboPromises.clear();

      // Re-establish subscriptions for all symbols with order book subscribers
      const symbolsNeedingOrderBook = Array.from(
        this.#orderBookSubscribers.keys(),
      );
      symbolsNeedingOrderBook.forEach((symbol) => {
        this.#ensureBboSubscription(symbol);
      });
    }

    // Re-establish assetCtxs subscriptions if there are market data subscribers
    if (
      this.#marketDataSubscribers.size > 0 ||
      this.#marketChangeSubscribers.size > 0
    ) {
      // Clear existing subscriptions (they're dead after reconnection)
      this.#assetCtxsSubscriptions.clear();
      this.#assetCtxsSubscriptionPromises.clear();
      this.#dexAllMidsSubscriptions.clear();
      this.#dexAllMidsSubscriptionPromises.clear();

      // Re-establish subscriptions for all DEXs with market data subscribers
      const dexsNeeded = new Set<string>(this.#marketChangeDexs);
      this.#marketDataSubscribers.forEach((_subscribers, symbol) => {
        const { dex } = parseAssetName(symbol);
        if (dex) {
          dexsNeeded.add(dex);
        }
      });

      // Add main DEX if any main DEX symbols have subscribers
      const hasMainDexSubscribers = Array.from(
        this.#marketDataSubscribers.keys(),
      ).some((symbol) => {
        const { dex } = parseAssetName(symbol);
        return !dex;
      });
      if (hasMainDexSubscribers) {
        dexsNeeded.add('');
      }

      const marketDataRestoreOperations = Array.from(dexsNeeded).flatMap(
        (dex) => {
          const operations: {
            dex: string;
            kind: 'assetCtxs' | 'allMids';
            promise: Promise<void>;
          }[] = [
            {
              dex,
              kind: 'assetCtxs',
              promise: this.#ensureAssetCtxsSubscription(dex, {
                incrementRefCount: false,
              }),
            },
          ];

          if (dex) {
            operations.push({
              dex,
              kind: 'allMids',
              promise: this.#ensureDexAllMidsSubscription(dex),
            });
          }

          return operations;
        },
      );

      const marketDataRestoreResults = await Promise.allSettled(
        marketDataRestoreOperations.map(({ promise }) => promise),
      );
      const marketDataRestoreFailures = marketDataRestoreResults.flatMap(
        (result, index) => {
          if (result.status === 'fulfilled') {
            return [];
          }

          const operation = marketDataRestoreOperations[index];
          return [
            {
              ...operation,
              error: ensureError(
                result.reason,
                'HyperLiquidSubscriptionService.restoreSubscriptions',
              ),
            },
          ];
        },
      );

      if (marketDataRestoreFailures.length > 0) {
        marketDataRestoreFailures.forEach(({ dex, kind }) => {
          this.#scheduleRestoreRetry(dex, kind);
        });

        this.#logErrorUnlessClearing(
          new Error(
            `Failed to restore ${marketDataRestoreFailures.length} market data subscriptions`,
          ),
          this.#getErrorContext('restoreSubscriptions.marketData', {
            failures: marketDataRestoreFailures.map(
              ({ dex, kind, error }) =>
                `${kind}:${dex || 'main'}:${error.message}`,
            ),
          }),
        );
      }
    }
  }

  /**
   * Clear all subscriptions and cached data (multi-DEX support)
   */
  public clearAll(): void {
    // Suppress error logging for pending unsubscribe requests during intentional disconnect.
    // The WebSocket will be closed after this, causing pending unsubscribe promises to reject
    // with WebSocketRequestError - these are expected and should not be logged to Sentry.
    this.#isClearing = true;
    this.#clearConnectionEpochWatch();
    this.#userDataBinding = undefined;
    this.#finishDexDiscoveryWait();
    this.#pendingClearinghouseSubscriptions.clear();
    this.#pendingOpenOrdersSubscriptions.clear();

    // Bump every TWAP account's generation before anything is cleared, so an
    // in-flight open discards its subscription instead of rehydrating a
    // cleared map. Must run first: the subscriber keys are one of the three
    // sources naming the accounts to invalidate, and they are cleared below.
    for (const normalizedAccountId of new Set([
      ...this.#twapOrderSubscribers.keys(),
      ...this.#twapOrderSubscriptions.keys(),
      ...this.#pendingTwapOrderSubscriptions.keys(),
    ])) {
      this.#bumpTwapOrderGeneration(normalizedAccountId);
    }
    // Same for order fills: bump before subscriber keys are cleared so an
    // in-flight userFills open cannot rehydrate after clearAll.
    for (const normalizedAccountId of new Set([
      ...this.#orderFillSubscribers.keys(),
      ...this.#orderFillSubscriptions.keys(),
      ...this.#pendingOrderFillSubscriptions.keys(),
    ])) {
      this.#bumpOrderFillGeneration(normalizedAccountId);
    }

    // Clear all local subscriber collections
    this.#priceSubscribers.clear();
    this.#positionSubscribers.clear();
    this.#completePositionSubscribers.clear();
    this.#orderFillSubscribers.clear();
    this.#twapOrderSubscribers.clear();
    this.#twapOrderAdapters.clear();
    this.#orderSubscribers.clear();
    this.#completeOrderSubscribers.clear();
    this.#accountSubscribers.clear();
    this.#oiCapSubscribers.clear();
    this.#marketDataSubscribers.clear();
    this.#orderBookSubscribers.clear();
    this.#marketChangeSubscribers.clear();
    this.#marketChangeDexs.clear();
    this.#marketDetectors.clear();
    this.#errorHandlers.clear();
    this.#hasUnseenMarketChange = false;
    this.#orderBookTransports.clear();

    // Retire activeAssetData streams: pending opens drop their subscription
    // and open ones stop delivering frames.
    this.#activeAssetDataStreams.forEach((stream) => stream.retire());
    this.#activeAssetLeverageWrites.clear();

    // Clear order fill subscriptions; generations were bumped above.
    this.#orderFillSubscriptions.forEach((subscription) => {
      subscription.unsubscribe().catch(() => {
        // Ignore errors during cleanup
      });
    });
    this.#orderFillSubscriptions.clear();
    this.#pendingOrderFillSubscriptions.clear();

    // Clear TWAP subscriptions; generations were bumped above, before the
    // subscriber keys naming those accounts were cleared.
    this.#cachedTwapOrders.clear();
    this.#cachedTwapOrderSources.clear();
    this.#twapSliceFills.clear();
    this.#twapOrderSubscriptions.forEach((subscription) => {
      subscription.unsubscribe().catch(() => {
        // Ignore errors during cleanup
      });
    });
    this.#twapOrderSubscriptions.clear();
    this.#pendingTwapOrderSubscriptions.clear();

    // Clear spotState subscriptions. Bump generation + drop in-flight
    // promises so any racing #ensureSpotStateSubscription continuation
    // unsubscribes its fresh sub instead of rehydrating the cleared map.
    this.#spotStateSubscriptionGeneration += 1;
    this.#spotStateSubscriptionPromises.clear();
    this.#spotStateSubscriptions.forEach((subscription) => {
      subscription.unsubscribe().catch(() => {
        // Ignore errors during cleanup
      });
    });
    this.#spotStateSubscriptions.clear();

    // Clear cached data
    this.#cachedPriceData = null;
    this.#allMidsSnapshots.clear();
    this.#cachedPositions = null;
    this.#cachedOrders = null;
    this.#cachedFills = null;
    this.#ordersCacheInitialized = false; // Reset cache initialization flag
    this.#positionsCacheInitialized = false; // Reset cache initialization flag
    this.#fillsCacheInitialized = false; // Reset fills cache initialization flag
    this.#marketDataCache.clear();
    this.#orderBookCache.clear();
    this.#symbolSubscriberCounts.clear();
    this.#dexSubscriberCounts.clear();
    this.#positionSubscriberCount = 0;
    this.#orderSubscriberCount = 0;
    this.#oiCapSubscriberCount = 0;

    // Clear hash caches
    this.#cachedPositionsHash = '';
    this.#completePositionsHash = '';
    this.#completeOrdersHash = '';
    this.#cachedOrdersHash = '';
    this.#cachedAccountHash = '';

    // Clear multi-DEX caches
    this.#deps.debugLogger.log(
      'HyperLiquidSubscriptionService: Clearing per-DEX caches',
      {
        dexPositionsCacheSize: this.#dexPositionsCache.size,
        dexOrdersCacheSize: this.#dexOrdersCache.size,
        dexAccountCacheSize: this.#dexAccountCache.size,
        dexAssetCtxsCacheSize: this.#dexAssetCtxsCache.size,
        dexPositionsCacheKeys: Array.from(this.#dexPositionsCache.keys()),
        dexAssetCtxsCacheKeys: Array.from(this.#dexAssetCtxsCache.keys()),
      },
    );

    this.#dexPositionsCache.clear();
    this.#dexOrdersCache.clear();
    this.#dexRawOrdersCache.clear();
    this.#dexOrdersEpoch.clear();
    this.#dexAccountCache.clear();
    this.#dexPositionsEpoch.clear();
    this.#cachedSpotState = null;
    this.#crossMarginSpot = null;
    this.#streamedAbstraction = null;
    this.#crossMarginAccountDexs.clear();
    this.#abstractionModeRevision += 1;
    this.#cachedSpotStateUserAddress = null;
    this.#abstractionModeByUser.clear();
    this.#abstractionModeLastWsRefreshAtByUser.clear();
    this.#abstractionModeInflightByUser.clear();
    this.#spotStateGeneration += 1;
    this.#spotStatePromise = undefined;
    this.#spotStatePromiseUserAddress = undefined;
    this.#dexAssetCtxsCache.clear();

    // Unsubscribe all active subscriptions before clearing references.
    // Without this, orphaned subscriptions try to send unsubscribe frames
    // on the closing WebSocket, causing SOCKET_NOT_CONNECTED errors.
    if (this.#globalAllMidsSubscription) {
      this.#globalAllMidsSubscription.unsubscribe().catch((error: Error) => {
        this.#logErrorUnlessClearing(
          ensureError(error, 'HyperLiquidSubscriptionService.clearAll'),
          this.#getErrorContext('clearAll.globalAllMids'),
        );
      });
    }
    this.#globalAllMidsSubscription = undefined;
    this.#globalAllMidsPromise = undefined;

    if (this.#globalFastAssetCtxsSubscription) {
      this.#globalFastAssetCtxsSubscription
        .unsubscribe()
        .catch((error: Error) => {
          this.#logErrorUnlessClearing(
            ensureError(error, 'HyperLiquidSubscriptionService.clearAll'),
            this.#getErrorContext('clearAll.globalFastAssetCtxs'),
          );
        });
    }
    this.#globalFastAssetCtxsSubscription = undefined;
    this.#globalFastAssetCtxsPromise = undefined;
    this.#fastAssetCtxsCoins.clear();

    this.#globalActiveAssetSubscriptions.forEach((sub, symbol) => {
      sub.unsubscribe().catch((error: Error) => {
        this.#logErrorUnlessClearing(
          ensureError(error, 'HyperLiquidSubscriptionService.clearAll'),
          this.#getErrorContext('clearAll.activeAsset', { symbol }),
        );
      });
    });
    this.#globalActiveAssetSubscriptions.clear();
    this.#pendingActiveAssetPromises.clear();

    this.#globalBboSubscriptions.forEach((sub, symbol) => {
      sub.unsubscribe().catch((error: Error) => {
        this.#logErrorUnlessClearing(
          ensureError(error, 'HyperLiquidSubscriptionService.clearAll'),
          this.#getErrorContext('clearAll.bbo', { symbol }),
        );
      });
    });
    this.#globalBboSubscriptions.clear();
    this.#pendingBboPromises.clear();

    this.#webData3Subscriptions.forEach((sub, dexName) => {
      sub.unsubscribe().catch((error: Error) => {
        this.#logErrorUnlessClearing(
          ensureError(error, 'HyperLiquidSubscriptionService.clearAll'),
          this.#getErrorContext('clearAll.webData3', { dex: dexName }),
        );
      });
    });
    this.#webData3Subscriptions.clear();
    this.#webData3SubscriptionPromise = undefined;

    // HIP-3: Clear assetCtxs subscriptions
    this.#assetCtxsSubscriptions.forEach((sub, dexName) => {
      sub.unsubscribe().catch((error: Error) => {
        this.#logErrorUnlessClearing(
          ensureError(error, 'HyperLiquidSubscriptionService.clearAll'),
          this.#getErrorContext('clearAll.assetCtxs', { dex: dexName }),
        );
      });
    });
    this.#assetCtxsSubscriptions.clear();
    this.#assetCtxsSubscriptionPromises.clear();

    // HIP-3: Clear per-DEX allMids subscriptions
    this.#dexAllMidsSubscriptions.forEach((sub, dexName) => {
      sub.unsubscribe().catch((error: Error) => {
        this.#logErrorUnlessClearing(
          ensureError(error, 'HyperLiquidSubscriptionService.clearAll'),
          this.#getErrorContext('clearAll.dexAllMids', { dex: dexName }),
        );
      });
    });
    this.#dexAllMidsSubscriptions.clear();
    this.#dexAllMidsSubscriptionPromises.clear();

    this.#restoreRetryTimeouts.forEach((timeoutId) => {
      clearTimeout(timeoutId);
    });
    this.#restoreRetryTimeouts.clear();

    // Cleanup individual subscriptions (clearinghouseState + openOrders)
    if (this.#clearinghouseStateSubscriptions.size > 0) {
      this.#clearinghouseStateSubscriptions.forEach((subscription, dexName) => {
        subscription.unsubscribe().catch((error: Error) => {
          this.#logErrorUnlessClearing(
            ensureError(error, 'HyperLiquidSubscriptionService.clearAll'),
            this.#getErrorContext('clearAll.clearinghouseState', {
              dex: dexName,
            }),
          );
        });
      });
      this.#clearinghouseStateSubscriptions.clear();
    }

    if (this.#openOrdersSubscriptions.size > 0) {
      this.#openOrdersSubscriptions.forEach((subscription, dexName) => {
        subscription.unsubscribe().catch((error: Error) => {
          this.#logErrorUnlessClearing(
            ensureError(error, 'HyperLiquidSubscriptionService.clearAll'),
            this.#getErrorContext('clearAll.openOrders', {
              dex: dexName,
            }),
          );
        });
      });
      this.#openOrdersSubscriptions.clear();
    }

    this.#teardownOrderUpdates('clearAll');

    this.#deps.debugLogger.log(
      'HyperLiquid: Subscription service cleared (multi-DEX with individual subscriptions)',
      {
        timestamp: new Date().toISOString(),
      },
    );
  }
}
