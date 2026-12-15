import {
  CHASE_ORDER_STATUS,
  STREAM_RETRY_CONFIG,
} from '../../../constants/perpsConfig.js';
import { PERPS_ERROR_CODES } from '../../../perpsErrorCodes.js';
import type { OrderProcessingStatus } from '../../../types/hyperliquid-types.js';
import type {
  ChaseOrderMaxDistanceReached,
  ChaseOrderStatus,
  WaitingChaseSettled,
} from '../../../types/index.js';
import {
  ensureError,
  normalizeHyperLiquidError,
} from '../../../utils/errorUtils.js';
import type { Hip3TransferContext } from '../collateral.js';
import type { BuilderOrderContext } from '../fees.js';
import type { AccountSupportContext } from '../session.js';

/**
 * Retryable child refusals other than a confirmed post-only would-cross
 * rejection, which retries without bound (see `isPostOnlyWouldCrossError`).
 * The would-cross venue phrase itself is owned by the error mappings in
 * `errorUtils.ts`; it must not be listed here too.
 */
export const RETRYABLE_CHASE_PLACEMENT_MARKERS = ['price too far from oracle'];

export const CHASE_ORDER_STATUS_RETRY_COUNT = 2;
export const CHASE_ORDER_STATUS_RETRY_DELAY_MS = 100;
export const CHASE_ORDER_STATUS_UNAVAILABLE = 'status_unavailable';

export class ChaseOrderStatusUnavailableError extends Error {
  constructor() {
    super('Chase order status unavailable');
    this.name = 'ChaseOrderStatusUnavailableError';
  }
}

export const isRetryableChasePlacementError = (error: unknown): boolean => {
  const message = ensureError(
    error,
    'HyperLiquidProvider.startChaseSession',
  ).message.toLowerCase();
  return RETRYABLE_CHASE_PLACEMENT_MARKERS.some((marker) =>
    message.includes(marker),
  );
};

/**
 * A confirmed post-only would-cross refusal: the venue answered the child
 * submission itself and rejected it outright, so nothing rested on that
 * attempt. This is the one refusal a chase may retry without bound: the
 * session stays active and the next eligible cycle reprices the unfilled
 * amount from the latest book. A network timeout is never a rejection.
 *
 * @param error - The caught submission failure.
 * @returns True when the venue confirmed the order would have matched.
 */
export const isPostOnlyWouldCrossError = (error: unknown): boolean =>
  normalizeHyperLiquidError(error).errorCode ===
  PERPS_ERROR_CODES.ORDER_POST_ONLY_WOULD_CROSS;

/**
 * Read the best price on one side of the book, discounting the chase's own
 * order.
 *
 * A chase rests one tick inside the spread, so its own order *is* the best
 * price on its side. Reading the raw book would therefore see the chase's own
 * quote every tick, conclude the touch has not moved, and never re-price —
 * masking exactly the adverse moves the strategy exists to follow. Levels this
 * provider occupies are netted down by what it holds there, and are skipped
 * entirely when nothing else is left on them.
 *
 * "Own" means *every* chase this provider is running on that side, not just the
 * one asking. Two chases on the same side each netting only themselves would
 * read the other as the external touch and improve on it, then improve on the
 * improvement — walking each other toward the opposite side of an unchanged
 * market.
 *
 * The sizes must be what the orders still have resting, not what they were
 * placed for: an order netted at its original size subtracts more than it
 * occupies, which can hide external liquidity sharing the level.
 *
 * Prices are matched by value, not text: an order submitted at "74676" sits on
 * the level the book prints as "74676.0".
 *
 * @param levels - One side of the book, best-first.
 * @param ownByPrice - This provider's own resting size at each numeric price.
 * @returns The best price other participants are showing, or null.
 */
export const readBestExternalPrice = (
  levels: { px: string; sz: string }[] | undefined,
  ownByPrice: Map<number, number>,
): number | null => {
  for (const level of levels ?? []) {
    const price = parseFloat(level.px);
    if (!Number.isFinite(price) || price <= 0) {
      continue;
    }

    const size = parseFloat(level.sz) - (ownByPrice.get(price) ?? 0);
    if (size > 0) {
      return price;
    }
  }

  return null;
};

export type ChaseTerminalStatus =
  | typeof CHASE_ORDER_STATUS.Filled
  | typeof CHASE_ORDER_STATUS.Canceled
  | typeof CHASE_ORDER_STATUS.Failed;

export type ChaseOrderRemainder = {
  remainingSize: string | null;
  terminalStatus: ChaseTerminalStatus | null;
};

/**
 * @param status - Venue lifecycle state.
 * @param remaining - Size still unfilled.
 * @returns The terminal status (if known) and unfilled size.
 */
export function getChaseRemainder(
  status: OrderProcessingStatus,
  remaining: string,
): ChaseOrderRemainder {
  const remainingSize = parseFloat(remaining) > 0 ? remaining : null;
  switch (status) {
    case 'open':
    case 'triggered':
      return { remainingSize, terminalStatus: null };
    case 'filled':
      return {
        remainingSize: null,
        terminalStatus: CHASE_ORDER_STATUS.Filled,
      };
    case 'canceled':
      return remainingSize === null
        ? {
            remainingSize: null,
            terminalStatus: CHASE_ORDER_STATUS.Filled,
          }
        : {
            remainingSize,
            terminalStatus: CHASE_ORDER_STATUS.Canceled,
          };
    default:
      return {
        remainingSize,
        terminalStatus: CHASE_ORDER_STATUS.Failed,
      };
  }
}

export type ChaseTerminalResolution = {
  remainingSize: string | null;
  status: ChaseTerminalStatus;
};

export type ChaseRestingOrder = {
  orderId: string;
  /** Numeric, so it matches the book level whichever way that prints it. */
  price: number;
  size: string;
};

export type ChaseOrderMaxDistanceReachedHandler = (
  event: ChaseOrderMaxDistanceReached,
) => void;

export type WaitingChaseSettledHandler = (event: WaitingChaseSettled) => void;

/**
 * Key for the account and network a chase belongs to.
 *
 * @param context - Account context the chase was placed under.
 * @returns The scope key.
 */
export const getChaseScope = (
  context: Pick<AccountSupportContext, 'network' | 'userAddress'>,
): string => `${context.network}:${context.userAddress.toLowerCase()}`;

/**
 * Delay before another read of a chase that could not be settled.
 *
 * @param followUps - Follow-ups so far.
 * @returns The delay in milliseconds.
 */
export const getChaseFollowUpDelay = (followUps: number): number =>
  Math.min(
    STREAM_RETRY_CONFIG.BaseDelayMs * 2 ** followUps,
    STREAM_RETRY_CONFIG.MaxDelayMs,
  );

/**
 * A running chase: the order currently resting, and the loop re-pricing it.
 */
export type ChaseSession = {
  accountContext: AccountSupportContext;
  symbol: string;
  assetId: number;
  isBuy: boolean;
  szDecimals: number;
  reduceOnly: boolean;
  /** Exchange ID of the order resting right now, or null once it is gone. */
  orderId: string | null;
  /** Previous child ID while a replacement is between cancel and rest. */
  replacingOrderId: string | null;
  /**
   * Last child ID the caller saw while a refused replacement has not rested,
   * so cancelling that ID still reaches this chase (and releases its handle if
   * the chase has ended). Cleared once a replacement rests.
   */
  retryingOrderId: string | null;
  /**
   * Size the order resting right now was placed for.
   *
   * Shrinks as the chase re-prices: a child that partially filled before it was
   * cancelled leaves less to chase, and re-placing the original size would
   * execute more than the caller asked for.
   */
  size: string;
  originalSize: string;
  /**
   * Settles when an in-flight replacement has finished resting (or failed).
   * Null while no placement is in flight.
   *
   * `orderId` is null throughout placement. A first-rest watch must wait
   * for the venue response before reporting that a stopped session never rested.
   */
  pendingReplacement: Promise<void> | null;
  /** Price the resting order sits at. */
  restingPrice: string;
  arrivalPrice: string;
  startedAt: number;
  maxDistanceBps?: number;
  intervalMs: number;
  /** Last live remainder refresh used by client-facing snapshots. */
  lastSnapshotSizeRefreshAt: number;
  /** The venue pushed a change of the resting child since that refresh. */
  isRemainderStale?: boolean;
  /** Child the last refresh read; another one has not been read yet. */
  refreshedOrderId?: string;
  /**
   * Builder fee this chase was quoted at, in tenths of a basis point.
   *
   * Captured when the session starts because the rewards discount it reflects
   * is set around the caller's `placeOrder` and cleared as soon as that returns.
   * A chase returns immediately, so every replacement runs after the clear and
   * would otherwise be re-quoted at the undiscounted maximum.
   */
  builder?: BuilderOrderContext;
  /**
   * Whether this chase's orders carry the subscription cloid marking.
   *
   * Captured with {@link builder} and for the same reason: the fee resolution
   * that decides it is live only around the caller's `placeOrder`, and a chase
   * returns immediately, so every replacement runs after it is cleared. Without
   * this a replacement would pay the discounted fee the session captured while
   * shipping an unmarked cloid, and the fill could not be attributed.
   */
  marksSubscriptionCloid?: boolean;
  /** Manual HIP-3 collateral retained while this session has venue exposure. */
  hip3Transfer?: Hip3TransferContext;
  /** Coalesces concurrent terminal cleanup reads for this session. */
  hip3RebalancePromise?: Promise<boolean>;
  /** Remove a canceled session once deferred collateral cleanup succeeds. */
  removeAfterRebalance?: boolean;
  /**
   * Child the venue reported gone on cancel whose ending could not be read.
   * A later read asks the venue again; until then the status stays unchanged.
   */
  unresolvedOrderId?: string;
  /** Exact signed identity of a submission that may have landed without an acknowledgement. */
  unresolvedSubmission?: { cloid: string; price: string };
  /** Reads so far that left something of this session to settle. */
  followUps?: number;
  /** When the next such read may run. */
  nextFollowUpAt?: number;
  /** Absolute deadline, as a `Date.now()` stamp. */
  deadline: number;
  maxRepricings: number;
  repricings: number;
  /** Replacements the venue refused in a row since one last rested. */
  replacementRefusals: number;
  /**
   * True while a refused replacement waits for the next tick: nothing rests,
   * but the chase is still running.
   */
  replacementRetryDue: boolean;
  /**
   * True while the session's first child has never rested: confirmed
   * would-cross refusals of the initial placement left it waiting for its
   * next tick, which rests the full approved size. Cleared once a child
   * rests, so that first rest is not counted as a repricing.
   */
  pendingInitialPlacement: boolean;
  /** True once the session's settle push has been sent, whatever it said. */
  settledReported: boolean;
  /** Why this session stopped without a resting child, when the status alone
   * would read as one that kept a child on the book. */
  stopReason?: ChaseOrderStatus;
  /** Cleared when the session stops; null while no tick is pending. */
  timer: ReturnType<typeof setTimeout> | null;
  /** False once the chase has stopped re-pricing, whatever the reason. */
  active: boolean;
  status: ChaseOrderStatus;
};
