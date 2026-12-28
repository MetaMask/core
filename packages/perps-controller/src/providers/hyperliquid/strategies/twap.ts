import type { InfoClient } from '@nktkas/hyperliquid';
import { BigNumber } from 'bignumber.js';

import { parseBigNumber } from '../../../internal/parseBigNumber.js';
import type { TwapOrderFill, TwapOrderStatus } from '../../../types/index.js';
import type { Hip3TransferContext } from '../collateral.js';
import { MILLISECONDS_PER_SECOND } from '../time.js';

export const enum HyperLiquidTwapLifecycleStatus {
  Activated = 'activated',
  Failed = 'error',
  Finished = 'finished',
  Stopped = 'stopped',
  Terminated = 'terminated',
  WaitingForTrigger = 'waitingForTrigger',
}

export const enum PerpsTwapLifecycleStatus {
  Active = 'active',
  Canceled = 'canceled',
  Completed = 'completed',
  CompletedUnderfilled = 'completed_underfilled',
  Failed = 'failed',
}

export type SdkHyperLiquidTwapHistoryEntry = Awaited<
  ReturnType<InfoClient['twapHistory']>
>[number];

export type HyperLiquidTwapNonFailureLifecycleStatus =
  | `${HyperLiquidTwapLifecycleStatus.Activated}`
  | `${HyperLiquidTwapLifecycleStatus.Finished}`
  | `${HyperLiquidTwapLifecycleStatus.Stopped}`
  | `${HyperLiquidTwapLifecycleStatus.Terminated}`
  | `${HyperLiquidTwapLifecycleStatus.WaitingForTrigger}`;

export type HyperLiquidTwapFailureLifecycleStatus =
  `${HyperLiquidTwapLifecycleStatus.Failed}`;

export type HyperLiquidTwapHistoryEntry = Omit<
  SdkHyperLiquidTwapHistoryEntry,
  'status'
> & {
  status:
    | {
        status: HyperLiquidTwapNonFailureLifecycleStatus;
      }
    | {
        status: HyperLiquidTwapFailureLifecycleStatus;
        description: string;
      };
};

export type HyperLiquidTwapSliceFillEntry = Awaited<
  ReturnType<InfoClient['userTwapSliceFills']>
>[number];

export type TwapOrderScope = {
  network: 'testnet' | 'mainnet';
  userAddress: string;
  orderId: string;
};

export type TwapAccountScope = Pick<TwapOrderScope, 'network' | 'userAddress'>;

export type TrackedTwapOrder = {
  symbol: string;
  hip3Transfer?: Hip3TransferContext;
  rebalancePromise?: Promise<boolean>;
};

export type AdaptTwapOrderParams = {
  historyEntry: HyperLiquidTwapHistoryEntry;
  sliceFills: HyperLiquidTwapSliceFillEntry[];
  now: number;
};

/**
 * Normalize the TWAP history timestamp documented in seconds while tolerating
 * an already-millisecond value from a future SDK response.
 *
 * @param timestamp - Venue timestamp in seconds or milliseconds.
 * @returns Timestamp in milliseconds.
 */
export const normalizeTwapHistoryTimestamp = (timestamp: number): number =>
  timestamp < 1_000_000_000_000
    ? timestamp * MILLISECONDS_PER_SECOND
    : timestamp;

export const getTwapOrderScopeKey = (params: TwapOrderScope): string =>
  `${params.network}:${params.userAddress.toLowerCase()}:${params.orderId}`;

export const resolveTwapOrderStatus = (
  historyEntry: HyperLiquidTwapHistoryEntry,
  executedSize: BigNumber,
  totalSize: BigNumber,
): TwapOrderStatus => {
  switch (historyEntry.status.status) {
    case HyperLiquidTwapLifecycleStatus.Activated:
    case HyperLiquidTwapLifecycleStatus.WaitingForTrigger:
      return PerpsTwapLifecycleStatus.Active;
    case HyperLiquidTwapLifecycleStatus.Finished:
      return executedSize.isLessThan(totalSize)
        ? PerpsTwapLifecycleStatus.CompletedUnderfilled
        : PerpsTwapLifecycleStatus.Completed;
    case HyperLiquidTwapLifecycleStatus.Terminated:
    case HyperLiquidTwapLifecycleStatus.Stopped:
      return PerpsTwapLifecycleStatus.Canceled;
    case HyperLiquidTwapLifecycleStatus.Failed:
      return PerpsTwapLifecycleStatus.Failed;
    default:
      // A new venue status is not proof that a schedule stopped. Keep it
      // non-terminal so collateral cannot be reclaimed from a live TWAP.
      return PerpsTwapLifecycleStatus.Active;
  }
};

/**
 * Whether a venue TWAP history entry can be read as a schedule: a safe,
 * non-negative `twapId` and finite sizes, notional and times. The stream
 * cache (`#adaptTwapOrder`) and the REST lock read both drop the rest, so
 * they agree on which schedules exist.
 *
 * @param entry - One venue TWAP history entry.
 * @returns True when the entry identifies a readable schedule.
 */
export const isReadableTwapHistoryEntry = (
  entry: HyperLiquidTwapHistoryEntry,
): entry is HyperLiquidTwapHistoryEntry & { twapId: number } => {
  const { state, twapId } = entry;
  return (
    twapId !== undefined &&
    Number.isSafeInteger(twapId) &&
    twapId >= 0 &&
    parseBigNumber(state.sz).isFinite() &&
    parseBigNumber(state.executedSz).isFinite() &&
    parseBigNumber(state.executedNtl).isFinite() &&
    Number.isFinite(state.timestamp) &&
    Number.isFinite(entry.time) &&
    Number.isFinite(state.minutes)
  );
};

/**
 * Whether a raw `twapHistory` read shows a live schedule on a market. The
 * latest entry per schedule decides; waiting and unknown venue states count
 * as live. Native TWAP schedules are absent from frontendOpenOrders before a
 * slice rests or fills, so the history is the only REST source for them.
 *
 * @param history - The venue's TWAP history for one wallet.
 * @param symbol - Market symbol, including its DEX route when applicable.
 * @returns True when a schedule on that market has not terminated.
 */
export const hasActiveTwapInHistory = (
  history: HyperLiquidTwapHistoryEntry[],
  symbol: string,
): boolean => {
  const latestTwaps = new Map<
    HyperLiquidTwapHistoryEntry['twapId'],
    HyperLiquidTwapHistoryEntry
  >();
  for (const entry of history) {
    if (entry.state.coin !== symbol || !isReadableTwapHistoryEntry(entry)) {
      continue;
    }
    const previous = latestTwaps.get(entry.twapId);
    if (
      !previous ||
      normalizeTwapHistoryTimestamp(entry.time) >=
        normalizeTwapHistoryTimestamp(previous.time)
    ) {
      latestTwaps.set(entry.twapId, entry);
    }
  }
  return [...latestTwaps.values()].some(
    (entry) =>
      resolveTwapOrderStatus(
        entry,
        new BigNumber(entry.state.executedSz),
        new BigNumber(entry.state.sz),
      ) === PerpsTwapLifecycleStatus.Active,
  );
};

export const adaptTwapOrderFill = (
  entry: HyperLiquidTwapSliceFillEntry,
): TwapOrderFill => ({
  fillId: entry.fill.tid.toString(),
  orderId: entry.fill.oid.toString(),
  side: entry.fill.side === 'B' ? 'buy' : 'sell',
  price: entry.fill.px,
  size: entry.fill.sz,
  fee: entry.fill.fee,
  feeToken: entry.fill.feeToken,
  ...(entry.fill.builderFee === undefined
    ? {}
    : { builderFee: entry.fill.builderFee }),
  timestamp: entry.fill.time,
  transactionHash: entry.fill.hash,
});
