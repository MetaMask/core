import type { CHASE_ORDER_STATUS } from '../constants/perpsConfig.js';
import type {
  DirectProviderOrderCapabilitiesUnavailableReason,
  RoutedOrderCapabilitiesUnavailableReason,
} from './capabilities.js';
import type { OrderResult } from './orders.js';
import type { PerpsProviderType } from './provider.js';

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

export type ScaleOrderChild =
  | {
      state: 'resting' | 'filled' | 'canceled';
      orderId: string;
    }
  | {
      state: 'waitingForFill' | 'waitingForTrigger';
      orderId?: never;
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
