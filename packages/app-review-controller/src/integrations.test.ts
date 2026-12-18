import { StatusTypes } from '@metamask/bridge-controller';
import type { BridgeStatusControllerState } from '@metamask/bridge-status-controller';
import { ORIGIN_METAMASK } from '@metamask/controller-utils';
import { Messenger, MOCK_ANY_NAMESPACE } from '@metamask/messenger';
import type { MockAnyNamespace } from '@metamask/messenger';
import { RampsOrderStatus } from '@metamask/ramps-controller';
import type { RampsOrder } from '@metamask/ramps-controller';
import {
  TransactionStatus,
  TransactionType,
} from '@metamask/transaction-controller';
import type { TransactionMeta } from '@metamask/transaction-controller';
import { describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';

import { AppReviewBlocker, AppReviewTrigger } from './constants.js';
import {
  handleBridgeStatusUpdate,
  handleRampsOrderStatusUpdate,
  handleTransactionConfirmed,
  handleTransactionFailedOrDropped,
  selectBridgeStatusSnapshots,
  subscribeAppReviewIntegrations,
} from './integrations.js';
import type { AppReviewIntegrationActions } from './integrations.js';
import { APP_REVIEW_CONTROLLER_NAME } from './types.js';
import type {
  AppReviewControllerActions,
  AppReviewControllerAllowedEvents,
  AppReviewControllerEvents,
  AppReviewControllerMessenger,
} from './types.js';

function createActions(): {
  recordTrigger: Mock<AppReviewIntegrationActions['recordTrigger']>;
  recordBlocker: Mock<AppReviewIntegrationActions['recordBlocker']>;
} & AppReviewIntegrationActions {
  return {
    recordTrigger: vi.fn<AppReviewIntegrationActions['recordTrigger']>(),
    recordBlocker: vi.fn<AppReviewIntegrationActions['recordBlocker']>(),
  };
}

function createIntegrationMessenger(): {
  rootMessenger: Messenger<
    MockAnyNamespace,
    AppReviewControllerActions,
    AppReviewControllerEvents | AppReviewControllerAllowedEvents
  >;
  messenger: AppReviewControllerMessenger;
} {
  const rootMessenger = new Messenger<
    MockAnyNamespace,
    AppReviewControllerActions,
    AppReviewControllerEvents | AppReviewControllerAllowedEvents
  >({ namespace: MOCK_ANY_NAMESPACE });

  const messenger: AppReviewControllerMessenger = new Messenger({
    namespace: APP_REVIEW_CONTROLLER_NAME,
    parent: rootMessenger,
  });

  rootMessenger.delegate({
    messenger,
    events: [
      'TransactionController:transactionStatusUpdated',
      'BridgeStatusController:stateChange',
      'RampsController:orderStatusChanged',
    ],
  });

  return { rootMessenger, messenger };
}

describe('app-review integrations', () => {
  describe('selectBridgeStatusSnapshots', () => {
    it('returns a memoized status map and omits entries without status', () => {
      const state = {
        txHistory: {
          'bridge-1': {
            txMetaId: 'tx-1',
            status: { status: StatusTypes.PENDING },
          },
          'bridge-missing-status': {
            txMetaId: 'tx-2',
            status: {},
          },
        },
        quoteUpdateStatusStore: {},
      } as unknown as BridgeStatusControllerState;

      const first = selectBridgeStatusSnapshots(state);
      const second = selectBridgeStatusSnapshots(state);

      expect(first).toBe(second);
      expect(first).toStrictEqual({
        'bridge-1': {
          status: StatusTypes.PENDING,
          promptId: 'tx-1',
        },
      });
    });

    it('falls back to history id when txMetaId is missing', () => {
      const state = {
        txHistory: {
          'bridge-fallback': {
            status: { status: StatusTypes.COMPLETE },
          },
        },
      } as unknown as BridgeStatusControllerState;

      expect(selectBridgeStatusSnapshots(state)).toStrictEqual({
        'bridge-fallback': {
          status: StatusTypes.COMPLETE,
          promptId: 'bridge-fallback',
        },
      });
    });
  });

  describe('handleTransactionConfirmed', () => {
    it('records SwapConfirmed for same-chain swaps', () => {
      const actions = createActions();
      handleTransactionConfirmed(
        {
          id: 'tx-1',
          origin: ORIGIN_METAMASK,
          type: TransactionType.swap,
        } as TransactionMeta,
        actions,
      );

      expect(actions.recordTrigger).toHaveBeenCalledWith({
        trigger: AppReviewTrigger.SwapConfirmed,
        dedupeKey: 'tx:tx-1',
      });
    });

    it('records SendConfirmed for wallet-originated simpleSend', () => {
      const actions = createActions();
      handleTransactionConfirmed(
        {
          id: 'tx-2',
          origin: ORIGIN_METAMASK,
          type: TransactionType.simpleSend,
        } as TransactionMeta,
        actions,
      );

      expect(actions.recordTrigger).toHaveBeenCalledWith({
        trigger: AppReviewTrigger.SendConfirmed,
        dedupeKey: 'tx:tx-2',
      });
    });

    it('ignores dapp-originated transactions', () => {
      const actions = createActions();
      handleTransactionConfirmed(
        {
          id: 'tx-3',
          origin: 'https://uniswap.org',
          type: TransactionType.simpleSend,
        } as TransactionMeta,
        actions,
      );

      expect(actions.recordTrigger).not.toHaveBeenCalled();
    });

    it('ignores approvals, cancels, retries, and missing ids', () => {
      const actions = createActions();
      for (const tx of [
        { id: '', origin: ORIGIN_METAMASK, type: TransactionType.simpleSend },
        {
          id: 'app-1',
          origin: ORIGIN_METAMASK,
          type: TransactionType.swapApproval,
        },
        {
          id: 'cancel-1',
          origin: ORIGIN_METAMASK,
          type: TransactionType.cancel,
        },
        { id: 'retry-1', origin: ORIGIN_METAMASK, type: TransactionType.retry },
      ]) {
        handleTransactionConfirmed(tx as TransactionMeta, actions);
      }

      expect(actions.recordTrigger).not.toHaveBeenCalled();
    });
  });

  describe('handleTransactionFailedOrDropped', () => {
    it('records TransactionFailed for failed and dropped transactions', () => {
      const actions = createActions();
      handleTransactionFailedOrDropped(
        {
          status: TransactionStatus.failed,
          type: TransactionType.simpleSend,
        } as TransactionMeta,
        actions,
      );
      handleTransactionFailedOrDropped(
        {
          status: TransactionStatus.dropped,
          type: TransactionType.simpleSend,
        } as TransactionMeta,
        actions,
      );

      expect(actions.recordBlocker).toHaveBeenCalledTimes(2);
      expect(actions.recordBlocker).toHaveBeenCalledWith(
        AppReviewBlocker.TransactionFailed,
      );
    });

    it('ignores rejected, cancel, and retry transactions', () => {
      const actions = createActions();
      for (const tx of [
        {
          status: TransactionStatus.rejected,
          type: TransactionType.simpleSend,
        },
        { status: TransactionStatus.failed, type: TransactionType.cancel },
        { status: TransactionStatus.dropped, type: TransactionType.retry },
      ]) {
        handleTransactionFailedOrDropped(tx as TransactionMeta, actions);
      }

      expect(actions.recordBlocker).not.toHaveBeenCalled();
    });
  });

  describe('handleBridgeStatusUpdate', () => {
    it('records BridgeCompleted on COMPLETE and BridgeOrSwapFailure on FAILED', () => {
      const actions = createActions();
      handleBridgeStatusUpdate(
        { id: 'bridge-1', status: StatusTypes.COMPLETE },
        actions,
      );
      handleBridgeStatusUpdate(
        { id: 'bridge-2', status: StatusTypes.FAILED },
        actions,
      );
      handleBridgeStatusUpdate(
        { id: 'bridge-3', status: StatusTypes.PENDING },
        actions,
      );
      handleBridgeStatusUpdate(
        { id: '', status: StatusTypes.COMPLETE },
        actions,
      );

      expect(actions.recordTrigger).toHaveBeenCalledWith({
        trigger: AppReviewTrigger.BridgeCompleted,
        dedupeKey: 'bridge:bridge-1',
      });
      expect(actions.recordBlocker).toHaveBeenCalledWith(
        AppReviewBlocker.BridgeOrSwapFailure,
      );
      expect(actions.recordTrigger).toHaveBeenCalledTimes(1);
      expect(actions.recordBlocker).toHaveBeenCalledTimes(1);
    });
  });

  describe('handleRampsOrderStatusUpdate', () => {
    it('records BuyCompleted for COMPLETED BUY orders and ignores SELL/non-completed/empty', () => {
      const actions = createActions();
      handleRampsOrderStatusUpdate(
        { orderId: 'order-1', orderType: 'BUY', status: 'COMPLETED' },
        actions,
      );
      handleRampsOrderStatusUpdate(
        { orderId: 'order-2', orderType: 'SELL', status: 'COMPLETED' },
        actions,
      );
      handleRampsOrderStatusUpdate(
        { orderId: 'order-3', orderType: 'BUY', status: 'PENDING' },
        actions,
      );
      handleRampsOrderStatusUpdate(
        { orderId: '', orderType: 'BUY', status: 'COMPLETED' },
        actions,
      );

      expect(actions.recordTrigger).toHaveBeenCalledTimes(1);
      expect(actions.recordTrigger).toHaveBeenCalledWith({
        trigger: AppReviewTrigger.BuyCompleted,
        dedupeKey: 'ramps:order-1',
      });
    });
  });

  describe('subscribeAppReviewIntegrations', () => {
    it('translates transaction, bridge, and ramps messenger events', () => {
      const { rootMessenger, messenger } = createIntegrationMessenger();
      const actions = createActions();

      subscribeAppReviewIntegrations({ messenger, actions });

      rootMessenger.publish('TransactionController:transactionStatusUpdated', {
        transactionMeta: {
          id: 'tx-10',
          origin: ORIGIN_METAMASK,
          type: TransactionType.simpleSend,
          status: TransactionStatus.confirmed,
        } as TransactionMeta,
      });
      expect(actions.recordTrigger).toHaveBeenCalledWith({
        trigger: AppReviewTrigger.SendConfirmed,
        dedupeKey: 'tx:tx-10',
      });

      const pendingBridgeState = {
        txHistory: {
          'bridge-item-1': {
            txMetaId: 'tx-bridge-1',
            status: { status: StatusTypes.PENDING },
          },
          'bridge-item-no-status': {
            txMetaId: 'tx-bridge-2',
            status: {},
          },
        },
      } as unknown as BridgeStatusControllerState;

      const completedBridgeState = {
        txHistory: {
          'bridge-item-1': {
            txMetaId: 'tx-bridge-1',
            status: { status: StatusTypes.COMPLETE },
          },
          'bridge-item-no-status': {
            txMetaId: 'tx-bridge-2',
            status: {},
          },
        },
      } as unknown as BridgeStatusControllerState;

      rootMessenger.publish(
        'BridgeStatusController:stateChange',
        pendingBridgeState,
        [],
      );
      rootMessenger.publish(
        'BridgeStatusController:stateChange',
        completedBridgeState,
        [],
      );
      // Publishing the same status again should not re-fire (selector + previousValue).
      rootMessenger.publish(
        'BridgeStatusController:stateChange',
        completedBridgeState,
        [],
      );
      expect(actions.recordTrigger).toHaveBeenCalledWith({
        trigger: AppReviewTrigger.BridgeCompleted,
        dedupeKey: 'bridge:tx-bridge-1',
      });
      expect(actions.recordTrigger).toHaveBeenCalledTimes(2);

      rootMessenger.publish('RampsController:orderStatusChanged', {
        order: {
          id: 'order-deposit-1',
          orderType: 'DEPOSIT',
          status: RampsOrderStatus.Completed,
        } as unknown as RampsOrder,
        previousStatus: RampsOrderStatus.Pending,
      });
      rootMessenger.publish('RampsController:orderStatusChanged', {
        order: {
          id: 'order-buy-1',
          orderType: 'BUY',
          status: RampsOrderStatus.Completed,
        } as unknown as RampsOrder,
        previousStatus: RampsOrderStatus.Pending,
      });
      rootMessenger.publish('RampsController:orderStatusChanged', {
        order: {
          id: 'order-sell-1',
          orderType: 'SELL',
          status: RampsOrderStatus.Completed,
        } as unknown as RampsOrder,
        previousStatus: RampsOrderStatus.Pending,
      });
      rootMessenger.publish('RampsController:orderStatusChanged', {
        order: {
          orderType: 'BUY',
          status: RampsOrderStatus.Completed,
        } as unknown as RampsOrder,
        previousStatus: RampsOrderStatus.Pending,
      });
      rootMessenger.publish('RampsController:orderStatusChanged', {
        order: {
          id: 'order-unknown-1',
          orderType: 'UNKNOWN',
          status: RampsOrderStatus.Completed,
        } as unknown as RampsOrder,
        previousStatus: RampsOrderStatus.Pending,
      });

      expect(actions.recordTrigger).toHaveBeenCalledWith({
        trigger: AppReviewTrigger.BuyCompleted,
        dedupeKey: 'ramps:order-deposit-1',
      });
      expect(actions.recordTrigger).toHaveBeenCalledWith({
        trigger: AppReviewTrigger.BuyCompleted,
        dedupeKey: 'ramps:order-buy-1',
      });
      expect(actions.recordTrigger).toHaveBeenCalledWith({
        trigger: AppReviewTrigger.BuyCompleted,
        dedupeKey: 'ramps:order-unknown-1',
      });
      expect(actions.recordTrigger).toHaveBeenCalledTimes(5);
    });

    it('covers bridge fallback branches for missing txHistory and txMetaId', () => {
      const { rootMessenger, messenger } = createIntegrationMessenger();
      const actions = createActions();

      subscribeAppReviewIntegrations({ messenger, actions });

      rootMessenger.publish(
        'BridgeStatusController:stateChange',
        {} as BridgeStatusControllerState,
        [],
      );

      const pendingWithoutTxMetaId = {
        txHistory: {
          'bridge-fallback-id': {
            status: { status: StatusTypes.PENDING },
          },
        },
      } as unknown as BridgeStatusControllerState;
      const completedWithoutTxMetaId = {
        txHistory: {
          'bridge-fallback-id': {
            status: { status: StatusTypes.COMPLETE },
          },
        },
      } as unknown as BridgeStatusControllerState;

      rootMessenger.publish(
        'BridgeStatusController:stateChange',
        pendingWithoutTxMetaId,
        [],
      );
      rootMessenger.publish(
        'BridgeStatusController:stateChange',
        completedWithoutTxMetaId,
        [],
      );

      expect(actions.recordTrigger).toHaveBeenCalledWith({
        trigger: AppReviewTrigger.BridgeCompleted,
        dedupeKey: 'bridge:bridge-fallback-id',
      });
    });

    it('ignores pre-existing terminal bridge entries on first stateChange after restart', () => {
      const { rootMessenger, messenger } = createIntegrationMessenger();
      const actions = createActions();

      subscribeAppReviewIntegrations({ messenger, actions });

      const persistedBridgeState = {
        txHistory: {
          'historical-complete': {
            txMetaId: 'tx-old-complete',
            status: { status: StatusTypes.COMPLETE },
          },
          'historical-failed': {
            txMetaId: 'tx-old-failed',
            status: { status: StatusTypes.FAILED },
          },
        },
      } as unknown as BridgeStatusControllerState;

      rootMessenger.publish(
        'BridgeStatusController:stateChange',
        persistedBridgeState,
        [],
      );

      expect(actions.recordTrigger).not.toHaveBeenCalled();
      expect(actions.recordBlocker).not.toHaveBeenCalled();
    });

    it('does not re-fire when bridge state changes but statuses are unchanged', () => {
      const { rootMessenger, messenger } = createIntegrationMessenger();
      const actions = createActions();

      subscribeAppReviewIntegrations({ messenger, actions });

      const pendingState = {
        txHistory: {
          'bridge-item-1': {
            txMetaId: 'tx-bridge-1',
            status: { status: StatusTypes.PENDING },
          },
        },
      } as unknown as BridgeStatusControllerState;
      const completedState = {
        txHistory: {
          'bridge-item-1': {
            txMetaId: 'tx-bridge-1',
            status: { status: StatusTypes.COMPLETE },
          },
        },
      } as unknown as BridgeStatusControllerState;
      const completedStateWithUnrelatedField = {
        txHistory: {
          'bridge-item-1': {
            txMetaId: 'tx-bridge-1',
            status: { status: StatusTypes.COMPLETE },
            startTime: 123,
          },
        },
        quoteUpdateStatusStore: { unused: true },
      } as unknown as BridgeStatusControllerState;

      rootMessenger.publish(
        'BridgeStatusController:stateChange',
        pendingState,
        [],
      );
      rootMessenger.publish(
        'BridgeStatusController:stateChange',
        completedState,
        [],
      );
      rootMessenger.publish(
        'BridgeStatusController:stateChange',
        completedStateWithUnrelatedField,
        [],
      );

      expect(actions.recordTrigger).toHaveBeenCalledTimes(1);
      expect(actions.recordTrigger).toHaveBeenCalledWith({
        trigger: AppReviewTrigger.BridgeCompleted,
        dedupeKey: 'bridge:tx-bridge-1',
      });
    });
  });
});
