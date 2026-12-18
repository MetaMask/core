import { StatusTypes } from '@metamask/bridge-controller';
import type { BridgeStatusControllerState } from '@metamask/bridge-status-controller';
import { ORIGIN_METAMASK } from '@metamask/controller-utils';
import {
  TransactionStatus,
  TransactionType,
} from '@metamask/transaction-controller';
import type { TransactionMeta } from '@metamask/transaction-controller';
import { createSelector } from 'reselect';

import { AppReviewBlocker, AppReviewTrigger } from './constants.js';

type BridgeStatusSnapshot = {
  status: StatusTypes;
  promptId: string;
};

/**
 * Memoized bridge history map keyed by history id, used by the messenger
 * subscription selector to detect status transitions.
 */
export type BridgeStatusSnapshots = Record<string, BridgeStatusSnapshot>;

const EMPTY_BRIDGE_TX_HISTORY: BridgeStatusControllerState['txHistory'] = {};

/**
 * Selects a stable map of bridge history id → status snapshot used by the
 * messenger subscription selector. Memoized so unrelated BridgeStatusController
 * state updates that keep the same `txHistory` reference do not rebuild the map.
 *
 * @param state - BridgeStatusController state.
 * @returns Status snapshots keyed by bridge history id.
 */
export const selectBridgeStatusSnapshots = createSelector(
  [
    (
      state: BridgeStatusControllerState,
    ): BridgeStatusControllerState['txHistory'] =>
      state.txHistory ?? EMPTY_BRIDGE_TX_HISTORY,
  ],
  (txHistory): BridgeStatusSnapshots => {
    const snapshots: BridgeStatusSnapshots = {};
    for (const [id, item] of Object.entries(txHistory)) {
      const status = item.status?.status;
      if (!status) {
        continue;
      }
      snapshots[id] = {
        status,
        promptId: item.txMetaId ?? id,
      };
    }
    return snapshots;
  },
);

/**
 * Actions invoked by shared trigger/blocker event handlers.
 */
export type AppReviewIntegrationActions = {
  recordTrigger: (params: {
    trigger: AppReviewTrigger;
    dedupeKey: string;
  }) => void;
  recordBlocker: (blocker: AppReviewBlocker) => void;
};

/**
 * Normalized bridge history entry consumed by {@link handleBridgeStatusUpdate}.
 */
export type BridgeStatusItem = {
  id: string;
  status: StatusTypes;
};

/**
 * Normalized ramps order event consumed by {@link handleRampsOrderStatusUpdate}.
 */
export type RampsOrderEvent = {
  orderId: string;
  orderType?: 'BUY' | 'SELL';
  status: string;
};

const SEND_TYPES = new Set<TransactionType>([
  TransactionType.simpleSend,
  TransactionType.tokenMethodTransfer,
  TransactionType.tokenMethodTransferFrom,
  TransactionType.tokenMethodSafeTransferFrom,
]);

/**
 * Handles a confirmed transaction and records a qualifying trigger for
 * same-chain swaps and wallet-originated sends (excluding dapp txs,
 * approvals, cancels, and speed-ups).
 *
 * @param txMeta - Confirmed transaction metadata.
 * @param actions - Controller action callbacks.
 */
export function handleTransactionConfirmed(
  txMeta: TransactionMeta,
  actions: AppReviewIntegrationActions,
): void {
  if (!txMeta.id) {
    return;
  }

  // Ignore dapp-originated transactions.
  if (txMeta.origin && txMeta.origin !== ORIGIN_METAMASK) {
    return;
  }

  if (
    txMeta.type === TransactionType.cancel ||
    txMeta.type === TransactionType.retry
  ) {
    return;
  }

  if (txMeta.type === TransactionType.swap) {
    actions.recordTrigger({
      trigger: AppReviewTrigger.SwapConfirmed,
      dedupeKey: `tx:${txMeta.id}`,
    });
    return;
  }

  if (txMeta.type && SEND_TYPES.has(txMeta.type)) {
    actions.recordTrigger({
      trigger: AppReviewTrigger.SendConfirmed,
      dedupeKey: `tx:${txMeta.id}`,
    });
  }
}

/**
 * Handles failed or dropped transactions, recording a TransactionFailed blocker.
 * Ignores user rejections, cancellations, and speed-ups.
 *
 * @param txMeta - Transaction metadata.
 * @param actions - Controller action callbacks.
 */
export function handleTransactionFailedOrDropped(
  txMeta: TransactionMeta,
  actions: AppReviewIntegrationActions,
): void {
  if (
    txMeta.status === TransactionStatus.rejected ||
    txMeta.type === TransactionType.cancel ||
    txMeta.type === TransactionType.retry
  ) {
    return;
  }

  if (
    txMeta.status === TransactionStatus.failed ||
    txMeta.status === TransactionStatus.dropped
  ) {
    actions.recordBlocker(AppReviewBlocker.TransactionFailed);
  }
}

/**
 * Handles bridge status updates:
 * - Records `BridgeCompleted` when funds arrive.
 * - Records `BridgeOrSwapFailure` when the bridge fails.
 *
 * @param item - Bridge status entry.
 * @param actions - Controller action callbacks.
 */
export function handleBridgeStatusUpdate(
  item: BridgeStatusItem,
  actions: AppReviewIntegrationActions,
): void {
  if (!item.id) {
    return;
  }

  if (item.status === StatusTypes.COMPLETE) {
    actions.recordTrigger({
      trigger: AppReviewTrigger.BridgeCompleted,
      dedupeKey: `bridge:${item.id}`,
    });
    return;
  }

  if (item.status === StatusTypes.FAILED) {
    actions.recordBlocker(AppReviewBlocker.BridgeOrSwapFailure);
  }
}

/**
 * Handles Ramps order status changes and records `BuyCompleted` when a buy
 * order reaches the terminal completed status.
 *
 * @param event - Normalized ramps order event.
 * @param actions - Controller action callbacks.
 */
export function handleRampsOrderStatusUpdate(
  event: RampsOrderEvent,
  actions: Pick<AppReviewIntegrationActions, 'recordTrigger'>,
): void {
  if (!event.orderId) {
    return;
  }

  if (event.orderType && event.orderType !== 'BUY') {
    return;
  }

  if (event.status.toUpperCase() === 'COMPLETED') {
    actions.recordTrigger({
      trigger: AppReviewTrigger.BuyCompleted,
      dedupeKey: `ramps:${event.orderId}`,
    });
  }
}
