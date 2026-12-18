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
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  AppReviewController,
  getDefaultAppReviewControllerState,
} from './AppReviewController.js';
import {
  APP_REVIEW_BLOCKER_REGISTRY,
  APP_REVIEW_DEFAULTS,
  AppReviewBlocker,
  AppReviewPromptOutcome,
  AppReviewTrigger,
} from './constants.js';
import { APP_REVIEW_CONTROLLER_NAME } from './types.js';
import type {
  AppReviewControllerActions,
  AppReviewControllerAllowedEvents,
  AppReviewControllerEvents,
  AppReviewControllerMessenger,
  AppReviewControllerOptions,
  AppReviewStoreInfo,
} from './types.js';

const SECOND = 1_000;
const HOUR = 60 * 60 * SECOND;
const DAY = 24 * 60 * 60 * SECOND;
const BASE_TIME = 1_700_000_000_000;
const ELIGIBLE_ONBOARDING_DATE = BASE_TIME - 5 * DAY;

const DEFAULT_STORE_INFO: AppReviewStoreInfo = {
  store: 'chrome_web_store',
  displayName: 'Chrome Web Store',
  reviewUrl: 'https://chromewebstore.google.com/detail/metamask/reviews',
};

function createController(
  options: {
    state?: AppReviewControllerOptions['state'];
    isEnabled?: AppReviewControllerOptions['isEnabled'];
    resolveStoreReviewInfo?: AppReviewControllerOptions['resolveStoreReviewInfo'];
    isNormalInstall?: AppReviewControllerOptions['isNormalInstall'];
    competingPrompts?: AppReviewControllerOptions['competingPrompts'];
  } = {},
): {
  controller: AppReviewController;
  messenger: AppReviewControllerMessenger;
  rootMessenger: Messenger<
    MockAnyNamespace,
    AppReviewControllerActions,
    AppReviewControllerEvents | AppReviewControllerAllowedEvents
  >;
  isEnabled: AppReviewControllerOptions['isEnabled'];
  resolveStoreReviewInfo: AppReviewControllerOptions['resolveStoreReviewInfo'];
  isNormalInstall: AppReviewControllerOptions['isNormalInstall'];
} {
  const isEnabled = options.isEnabled ?? vi.fn(() => true);
  const resolveStoreReviewInfo =
    options.resolveStoreReviewInfo ?? vi.fn(() => DEFAULT_STORE_INFO);
  const isNormalInstall = options.isNormalInstall ?? vi.fn(() => true);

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

  const controller = new AppReviewController({
    messenger,
    state: options.state,
    isEnabled,
    resolveStoreReviewInfo,
    isNormalInstall,
    competingPrompts: options.competingPrompts,
  });

  return {
    controller,
    messenger,
    rootMessenger,
    isEnabled,
    resolveStoreReviewInfo,
    isNormalInstall,
  };
}

describe('AppReviewController', () => {
  let currentTime: number;

  beforeEach(() => {
    currentTime = BASE_TIME;
    vi.spyOn(Date, 'now').mockImplementation(() => currentTime);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const advanceTime = (ms: number): void => {
    currentTime += ms;
  };

  const recordTwoTriggers = (
    controller: AppReviewController,
    keyPrefix = 'tx',
  ): void => {
    controller.recordTrigger({
      trigger: AppReviewTrigger.SendConfirmed,
      dedupeKey: `${keyPrefix}-1`,
    });
    controller.recordTrigger({
      trigger: AppReviewTrigger.SendConfirmed,
      dedupeKey: `${keyPrefix}-2`,
    });
  };

  describe('getDefaultAppReviewControllerState', () => {
    it('returns a fresh default state object', () => {
      const stateA = getDefaultAppReviewControllerState();
      const stateB = getDefaultAppReviewControllerState();

      expect(stateA).toStrictEqual({
        successCount: 0,
        dedupeKeys: [],
        pendingTrigger: null,
        blockerExpiries: {},
        lastShownAt: null,
        shownCount: 0,
        dismissedCount: 0,
        hasRated: false,
      });
      expect(stateA).not.toBe(stateB);
    });
  });

  describe('constructor event subscriptions', () => {
    it('records triggers and blockers from delegated messenger events', () => {
      const { controller, rootMessenger } = createController();

      rootMessenger.publish('TransactionController:transactionStatusUpdated', {
        transactionMeta: {
          id: 'wired-tx-1',
          origin: ORIGIN_METAMASK,
          type: TransactionType.simpleSend,
          status: TransactionStatus.confirmed,
        } as TransactionMeta,
      });

      expect(controller.state.successCount).toBe(1);
      expect(controller.state.pendingTrigger?.trigger).toBe(
        AppReviewTrigger.SendConfirmed,
      );

      rootMessenger.publish('TransactionController:transactionStatusUpdated', {
        transactionMeta: {
          id: 'wired-tx-2',
          origin: ORIGIN_METAMASK,
          type: TransactionType.simpleSend,
          status: TransactionStatus.failed,
        } as TransactionMeta,
      });

      expect(controller.state.pendingTrigger).toBeNull();
      expect(
        controller.state.blockerExpiries[AppReviewBlocker.TransactionFailed],
      ).toBeGreaterThan(currentTime);
    });

    it('records BridgeCompleted only after a status transition', () => {
      const { controller, rootMessenger } = createController();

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
      expect(controller.state.successCount).toBe(0);

      rootMessenger.publish(
        'BridgeStatusController:stateChange',
        completedBridgeState,
        [],
      );
      rootMessenger.publish(
        'BridgeStatusController:stateChange',
        completedBridgeState,
        [],
      );

      expect(controller.state.successCount).toBe(1);
      expect(controller.state.dedupeKeys).toContain('tx:tx-bridge-1');
      expect(controller.state.pendingTrigger?.trigger).toBe(
        AppReviewTrigger.BridgeCompleted,
      );
    });

    it('counts a same-chain swap only once when both tx and bridge paths fire', () => {
      const { controller, rootMessenger } = createController();
      const swapId = 'tx-swap-1';

      rootMessenger.publish('TransactionController:transactionStatusUpdated', {
        transactionMeta: {
          id: swapId,
          origin: ORIGIN_METAMASK,
          type: TransactionType.swap,
          status: TransactionStatus.confirmed,
        } as TransactionMeta,
      });

      rootMessenger.publish(
        'BridgeStatusController:stateChange',
        {
          txHistory: {
            'bridge-item-1': {
              txMetaId: swapId,
              status: { status: StatusTypes.PENDING },
            },
          },
        } as unknown as BridgeStatusControllerState,
        [],
      );
      rootMessenger.publish(
        'BridgeStatusController:stateChange',
        {
          txHistory: {
            'bridge-item-1': {
              txMetaId: swapId,
              status: { status: StatusTypes.COMPLETE },
            },
          },
        } as unknown as BridgeStatusControllerState,
        [],
      );

      expect(controller.state.successCount).toBe(1);
      expect(controller.state.dedupeKeys).toStrictEqual([`tx:${swapId}`]);
      expect(controller.claimPromptSlot(ELIGIBLE_ONBOARDING_DATE)).toBeNull();
    });

    it('falls back to bridge history id when txMetaId is missing', () => {
      const { controller, rootMessenger } = createController();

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

      expect(controller.state.dedupeKeys).toContain('tx:bridge-fallback-id');
    });

    it('ignores pre-existing terminal bridge entries on first stateChange after restart', () => {
      const { controller, rootMessenger } = createController();

      rootMessenger.publish(
        'BridgeStatusController:stateChange',
        {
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
        } as unknown as BridgeStatusControllerState,
        [],
      );

      expect(controller.state.successCount).toBe(0);
      expect(controller.state.blockerExpiries).toStrictEqual({});
    });

    it('does not re-fire when bridge state changes but statuses are unchanged', () => {
      const { controller, rootMessenger } = createController();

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

      expect(controller.state.successCount).toBe(1);
      expect(controller.state.dedupeKeys).toStrictEqual(['tx:tx-bridge-1']);
    });

    it('records BuyCompleted from ramps order status changes', () => {
      const { controller, rootMessenger } = createController();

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

      expect(controller.state.dedupeKeys).toStrictEqual([
        'ramps:order-deposit-1',
        'ramps:order-buy-1',
        'ramps:order-unknown-1',
      ]);
      expect(controller.state.successCount).toBe(3);
    });
  });

  describe('recordTrigger', () => {
    it('increments successCount, deduplicates by key, and stores pendingTrigger', () => {
      const { controller } = createController();

      controller.recordTrigger({
        trigger: AppReviewTrigger.SwapConfirmed,
        dedupeKey: 'tx-1',
      });
      controller.recordTrigger({
        trigger: AppReviewTrigger.SwapConfirmed,
        dedupeKey: 'tx-1',
      });

      expect(controller.state.successCount).toBe(1);
      expect(controller.state.dedupeKeys).toStrictEqual(['tx-1']);
      expect(controller.state.pendingTrigger?.trigger).toBe(
        AppReviewTrigger.SwapConfirmed,
      );
    });

    it('caps dedupeKeys at maxDedupeKeys', () => {
      const { controller } = createController();

      for (let i = 0; i < APP_REVIEW_DEFAULTS.maxDedupeKeys + 10; i += 1) {
        controller.recordTrigger({
          trigger: AppReviewTrigger.SendConfirmed,
          dedupeKey: `tx-${i}`,
        });
      }

      expect(controller.state.dedupeKeys).toHaveLength(
        APP_REVIEW_DEFAULTS.maxDedupeKeys,
      );
      expect(controller.state.dedupeKeys[0]).toBe('tx-10');
    });
  });

  describe('recordBlocker', () => {
    it('sets blocker expiry, invalidates pendingTrigger, and resets successCount when configured', () => {
      const { controller } = createController();

      recordTwoTriggers(controller);
      controller.recordBlocker(AppReviewBlocker.TransactionFailed);

      expect(controller.state.successCount).toBe(0);
      expect(controller.state.pendingTrigger).toBeNull();
      expect(
        controller.state.blockerExpiries[AppReviewBlocker.TransactionFailed],
      ).toBe(currentTime + 7 * DAY);
    });

    it('preserves successCount for non-resetting blockers like SecurityAlert', () => {
      const { controller } = createController();

      recordTwoTriggers(controller);
      controller.recordBlocker(AppReviewBlocker.SecurityAlert);

      expect(controller.state.successCount).toBe(2);
      expect(controller.state.pendingTrigger).toBeNull();
    });

    it('ignores unknown blockers', () => {
      const { controller } = createController();
      recordTwoTriggers(controller);

      controller.recordBlocker('not_a_blocker' as AppReviewBlocker);

      expect(controller.state.pendingTrigger).not.toBeNull();
      expect(controller.state.blockerExpiries).toStrictEqual({});
    });

    it('does not shorten an existing blocker expiry', () => {
      const { controller } = createController();
      controller.recordBlocker(AppReviewBlocker.SecurityAlert);
      const firstExpiry =
        controller.state.blockerExpiries[AppReviewBlocker.SecurityAlert];

      controller.recordBlocker(AppReviewBlocker.SecurityAlert);

      expect(
        controller.state.blockerExpiries[AppReviewBlocker.SecurityAlert],
      ).toBe(firstExpiry);
    });
  });

  describe('claimPromptSlot', () => {
    it('returns eligible prompt without consuming pendingTrigger or incrementing shownCount', () => {
      const { controller } = createController();

      controller.recordTrigger({
        trigger: AppReviewTrigger.SwapConfirmed,
        dedupeKey: 'tx-1',
      });
      controller.recordTrigger({
        trigger: AppReviewTrigger.BridgeCompleted,
        dedupeKey: 'bridge-1',
      });

      const prompt = controller.claimPromptSlot(ELIGIBLE_ONBOARDING_DATE);

      expect(prompt).toStrictEqual({
        trigger: AppReviewTrigger.BridgeCompleted,
        store: DEFAULT_STORE_INFO.store,
        storeDisplayName: DEFAULT_STORE_INFO.displayName,
        reviewUrl: DEFAULT_STORE_INFO.reviewUrl,
      });
      expect(controller.state.pendingTrigger).not.toBeNull();
      expect(controller.state.shownCount).toBe(0);
      expect(controller.state.lastShownAt).toBeNull();
    });

    it('returns null when platform feature flag is disabled', () => {
      const { controller } = createController({
        isEnabled: vi.fn(() => false),
      });
      recordTwoTriggers(controller);

      expect(controller.claimPromptSlot(ELIGIBLE_ONBOARDING_DATE)).toBeNull();
    });

    it('treats missing onboardingDate as eligible', () => {
      const { controller } = createController();
      recordTwoTriggers(controller);

      expect(controller.claimPromptSlot(null)).not.toBeNull();
    });

    it('returns null if onboarding was less than 2 days ago', () => {
      const { controller } = createController();
      recordTwoTriggers(controller);

      expect(controller.claimPromptSlot(BASE_TIME - DAY)).toBeNull();
      expect(controller.state.pendingTrigger).not.toBeNull();
      expect(controller.state.shownCount).toBe(0);
    });

    it('uses store and install hooks', () => {
      const isNormalInstall = vi.fn(() => false);
      const resolveStoreReviewInfo = vi.fn<() => AppReviewStoreInfo | null>(
        () => DEFAULT_STORE_INFO,
      );
      const { controller } = createController({
        isNormalInstall,
        resolveStoreReviewInfo,
      });
      recordTwoTriggers(controller);

      expect(controller.claimPromptSlot(ELIGIBLE_ONBOARDING_DATE)).toBeNull();

      isNormalInstall.mockReturnValue(true);
      resolveStoreReviewInfo.mockReturnValue(null);
      expect(controller.claimPromptSlot(ELIGIBLE_ONBOARDING_DATE)).toBeNull();
    });

    it('expires pendingTrigger after 24 hours', () => {
      const { controller } = createController();
      recordTwoTriggers(controller);

      advanceTime(DAY + SECOND);

      expect(controller.claimPromptSlot(ELIGIBLE_ONBOARDING_DATE)).toBeNull();
      expect(controller.state.pendingTrigger).toBeNull();
    });

    it('returns null when successCount is below the minimum', () => {
      const { controller } = createController();

      controller.recordTrigger({
        trigger: AppReviewTrigger.SendConfirmed,
        dedupeKey: 'tx-1',
      });

      expect(controller.claimPromptSlot(ELIGIBLE_ONBOARDING_DATE)).toBeNull();
      expect(controller.state.pendingTrigger).not.toBeNull();
      expect(controller.state.shownCount).toBe(0);
    });

    it('returns null during the cooldown window with a fresh pending trigger', () => {
      const { controller } = createController();

      recordTwoTriggers(controller);
      expect(
        controller.claimPromptSlot(ELIGIBLE_ONBOARDING_DATE),
      ).not.toBeNull();
      controller.recordPromptShown();
      controller.recordPromptOutcome(AppReviewPromptOutcome.Dismissed);

      controller.recordTrigger({
        trigger: AppReviewTrigger.SwapConfirmed,
        dedupeKey: 'tx-3',
      });
      advanceTime(HOUR);

      expect(controller.claimPromptSlot(ELIGIBLE_ONBOARDING_DATE)).toBeNull();
      expect(controller.state.pendingTrigger).not.toBeNull();
    });

    it('allows a prompt after the cooldown expires', () => {
      const { controller } = createController();

      recordTwoTriggers(controller);
      expect(
        controller.claimPromptSlot(ELIGIBLE_ONBOARDING_DATE),
      ).not.toBeNull();
      controller.recordPromptShown();
      controller.recordPromptOutcome(AppReviewPromptOutcome.Dismissed);

      advanceTime(APP_REVIEW_DEFAULTS.cooldownMs);
      controller.recordTrigger({
        trigger: AppReviewTrigger.SwapConfirmed,
        dedupeKey: 'tx-3',
      });

      expect(
        controller.claimPromptSlot(ELIGIBLE_ONBOARDING_DATE),
      ).not.toBeNull();
    });

    it('returns null once maxDismissals is reached', () => {
      const { controller } = createController();

      recordTwoTriggers(controller);
      expect(
        controller.claimPromptSlot(ELIGIBLE_ONBOARDING_DATE),
      ).not.toBeNull();
      controller.recordPromptShown();
      controller.recordPromptOutcome(AppReviewPromptOutcome.Dismissed);

      advanceTime(APP_REVIEW_DEFAULTS.cooldownMs);
      controller.recordTrigger({
        trigger: AppReviewTrigger.SwapConfirmed,
        dedupeKey: 'tx-3',
      });
      expect(
        controller.claimPromptSlot(ELIGIBLE_ONBOARDING_DATE),
      ).not.toBeNull();
      controller.recordPromptShown();
      controller.recordPromptOutcome(AppReviewPromptOutcome.Dismissed);

      advanceTime(APP_REVIEW_DEFAULTS.cooldownMs);
      controller.recordTrigger({
        trigger: AppReviewTrigger.SwapConfirmed,
        dedupeKey: 'tx-4',
      });

      expect(controller.claimPromptSlot(ELIGIBLE_ONBOARDING_DATE)).toBeNull();
    });

    it('returns null once maxShowings is reached', () => {
      const { controller } = createController({
        state: {
          successCount: APP_REVIEW_DEFAULTS.minSuccessCount,
          shownCount: APP_REVIEW_DEFAULTS.maxShowings,
          dismissedCount: 0,
          pendingTrigger: {
            trigger: AppReviewTrigger.SendConfirmed,
            createdAt: BASE_TIME,
          },
        },
      });

      expect(controller.claimPromptSlot(ELIGIBLE_ONBOARDING_DATE)).toBeNull();
      expect(controller.state.pendingTrigger).not.toBeNull();
    });

    it('returns null while a persisted blocker is active', () => {
      const { controller } = createController();

      recordTwoTriggers(controller);
      controller.recordBlocker(AppReviewBlocker.SecurityAlert);
      controller.recordTrigger({
        trigger: AppReviewTrigger.SendConfirmed,
        dedupeKey: 'tx-3',
      });

      expect(controller.claimPromptSlot(ELIGIBLE_ONBOARDING_DATE)).toBeNull();
      expect(controller.state.pendingTrigger).not.toBeNull();
    });

    it('allows a prompt after a persisted blocker expires', () => {
      const { controller } = createController();

      recordTwoTriggers(controller);
      controller.recordBlocker(AppReviewBlocker.SecurityAlert);

      advanceTime(
        APP_REVIEW_BLOCKER_REGISTRY[AppReviewBlocker.SecurityAlert].suppressMs,
      );
      controller.recordTrigger({
        trigger: AppReviewTrigger.SendConfirmed,
        dedupeKey: 'tx-3',
      });

      expect(
        controller.claimPromptSlot(ELIGIBLE_ONBOARDING_DATE),
      ).not.toBeNull();
    });

    it('permanently stops after user clicks Rate', () => {
      const { controller } = createController();
      recordTwoTriggers(controller);
      expect(
        controller.claimPromptSlot(ELIGIBLE_ONBOARDING_DATE),
      ).not.toBeNull();
      controller.recordPromptShown();
      controller.recordPromptOutcome(AppReviewPromptOutcome.Rated);

      advanceTime(100 * DAY);
      controller.recordTrigger({
        trigger: AppReviewTrigger.SendConfirmed,
        dedupeKey: 'tx-3',
      });
      expect(controller.claimPromptSlot(ELIGIBLE_ONBOARDING_DATE)).toBeNull();
    });

    it('ignores unknown prompt outcomes', () => {
      const { controller } = createController();
      recordTwoTriggers(controller);
      expect(
        controller.claimPromptSlot(ELIGIBLE_ONBOARDING_DATE),
      ).not.toBeNull();
      controller.recordPromptShown();

      controller.recordPromptOutcome('unknown' as AppReviewPromptOutcome);

      expect(controller.state.hasRated).toBe(false);
      expect(controller.state.dismissedCount).toBe(0);
      expect(controller.state.shownCount).toBe(0);
      expect(controller.state.lastShownAt).toBeNull();
    });

    it('returns null when there is no pending trigger', () => {
      const { controller } = createController();
      expect(controller.claimPromptSlot(ELIGIBLE_ONBOARDING_DATE)).toBeNull();
    });
  });

  describe('recordPromptShown and recordPromptOutcome', () => {
    it('blocks competing prompts in-session without consuming pendingTrigger or counters on recordPromptShown', () => {
      const { controller } = createController({
        competingPrompts: {
          feedbackToast: {},
        },
      });
      recordTwoTriggers(controller);

      controller.recordPromptShown();

      expect(controller.claimCompetingPromptSlot('feedbackToast')).toBe(false);
      expect(controller.state.pendingTrigger).not.toBeNull();
      expect(controller.state.shownCount).toBe(0);
      expect(controller.state.lastShownAt).toBeNull();
    });

    it('consumes pendingTrigger, increments shownCount, and records lastShownAt on outcome', () => {
      const { controller } = createController();
      recordTwoTriggers(controller);

      controller.recordPromptShown();
      controller.recordPromptOutcome(AppReviewPromptOutcome.Dismissed);

      expect(controller.state.pendingTrigger).toBeNull();
      expect(controller.state.shownCount).toBe(1);
      expect(controller.state.lastShownAt).toBe(BASE_TIME);
      expect(controller.state.dismissedCount).toBe(1);
    });

    it('still increments shownCount and records lastShownAt when a blocker cleared pendingTrigger while open', () => {
      const { controller } = createController();
      recordTwoTriggers(controller);

      controller.recordPromptShown();
      controller.recordBlocker(AppReviewBlocker.TransactionFailed);
      expect(controller.state.pendingTrigger).toBeNull();

      controller.recordPromptOutcome(AppReviewPromptOutcome.Rated);

      expect(controller.state.shownCount).toBe(1);
      expect(controller.state.lastShownAt).toBe(BASE_TIME);
      expect(controller.state.hasRated).toBe(true);
    });

    it('records outcome without clearing another prompt session slot', () => {
      const { controller } = createController({
        competingPrompts: {
          feedbackToast: {},
          promoToast: {},
        },
      });

      controller.recordCompetingPromptShown('feedbackToast');
      controller.recordPromptOutcome(AppReviewPromptOutcome.Dismissed);

      expect(controller.state.shownCount).toBe(1);
      expect(controller.state.dismissedCount).toBe(1);
      expect(controller.claimCompetingPromptSlot('promoToast')).toBe(false);
    });
  });

  describe('Competing prompt mutual exclusion', () => {
    it('allows a registered competing prompt when no prompt has been shown', () => {
      const { controller } = createController({
        competingPrompts: {
          feedbackToast: {},
        },
      });
      expect(controller.claimCompetingPromptSlot('feedbackToast')).toBe(true);
    });

    it('atomically blocks competing prompts once claimPromptSlot claims the session slot and for the configured window after outcome', () => {
      const { controller } = createController({
        competingPrompts: {
          feedbackToast: {},
          promoToast: { mutualExclusionMs: 14 * DAY },
        },
      });

      recordTwoTriggers(controller);
      expect(
        controller.claimPromptSlot(ELIGIBLE_ONBOARDING_DATE),
      ).not.toBeNull();

      // Even before recordPromptShown is called, concurrent competing prompts are blocked.
      expect(controller.claimCompetingPromptSlot('feedbackToast')).toBe(false);
      expect(controller.claimCompetingPromptSlot('promoToast')).toBe(false);

      // Re-checking claimPromptSlot (e.g. React StrictMode) still succeeds.
      expect(
        controller.claimPromptSlot(ELIGIBLE_ONBOARDING_DATE),
      ).not.toBeNull();

      controller.recordPromptShown();
      expect(controller.claimCompetingPromptSlot('feedbackToast')).toBe(false);

      controller.recordPromptOutcome(AppReviewPromptOutcome.Dismissed);
      expect(controller.claimCompetingPromptSlot('feedbackToast')).toBe(false);

      // Default 7-day window elapses for feedbackToast, custom 14-day window still blocks promoToast.
      advanceTime(7 * DAY);
      expect(controller.claimCompetingPromptSlot('promoToast')).toBe(false);
      expect(controller.claimCompetingPromptSlot('feedbackToast')).toBe(true);
    });

    it('atomically blocks rating prompt and other registered prompts once a competing prompt claims the session slot', () => {
      const { controller } = createController({
        competingPrompts: {
          feedbackToast: {},
          promoToast: {},
        },
      });
      recordTwoTriggers(controller);

      expect(controller.claimCompetingPromptSlot('feedbackToast')).toBe(true);
      // Re-checking the same prompt (e.g. React StrictMode) still succeeds.
      expect(controller.claimCompetingPromptSlot('feedbackToast')).toBe(true);

      // Both the review prompt and other registered prompts are blocked in-session.
      expect(controller.claimPromptSlot(ELIGIBLE_ONBOARDING_DATE)).toBeNull();
      expect(controller.claimCompetingPromptSlot('promoToast')).toBe(false);
      expect(controller.state.pendingTrigger).not.toBeNull();
    });

    it('does not block competing prompts when claimPromptSlot returns null', () => {
      const { controller } = createController({
        competingPrompts: {
          feedbackToast: {},
        },
      });

      expect(controller.claimPromptSlot(ELIGIBLE_ONBOARDING_DATE)).toBeNull();
      expect(controller.claimCompetingPromptSlot('feedbackToast')).toBe(true);
    });

    it('releases the review prompt slot so competing prompts can claim it again', () => {
      const { controller } = createController({
        competingPrompts: {
          feedbackToast: {},
        },
      });
      recordTwoTriggers(controller);

      expect(
        controller.claimPromptSlot(ELIGIBLE_ONBOARDING_DATE),
      ).not.toBeNull();
      expect(controller.claimCompetingPromptSlot('feedbackToast')).toBe(false);

      controller.releasePromptSlot();

      expect(controller.claimCompetingPromptSlot('feedbackToast')).toBe(true);
    });

    it('releases a competing prompt slot so the review prompt can claim it again', () => {
      const { controller } = createController({
        competingPrompts: {
          feedbackToast: {},
        },
      });
      recordTwoTriggers(controller);

      expect(controller.claimCompetingPromptSlot('feedbackToast')).toBe(true);
      controller.releaseCompetingPromptSlot('feedbackToast');

      expect(
        controller.claimPromptSlot(ELIGIBLE_ONBOARDING_DATE),
      ).not.toBeNull();
    });

    it('ignores release calls from a non-owner', () => {
      const { controller } = createController({
        competingPrompts: {
          feedbackToast: {},
        },
      });
      recordTwoTriggers(controller);

      expect(controller.claimCompetingPromptSlot('feedbackToast')).toBe(true);
      controller.releasePromptSlot();
      controller.releaseCompetingPromptSlot('otherToast');

      expect(controller.claimCompetingPromptSlot('feedbackToast')).toBe(true);
      expect(controller.claimPromptSlot(ELIGIBLE_ONBOARDING_DATE)).toBeNull();
    });

    it('ignores unregistered prompt IDs without claiming the session slot', () => {
      const { controller } = createController({
        competingPrompts: {
          feedbackToast: {},
        },
      });
      recordTwoTriggers(controller);

      expect(controller.claimCompetingPromptSlot('unregisteredToast')).toBe(
        true,
      );
      controller.recordCompetingPromptShown('unregisteredToast');

      // Review prompt is still eligible because unregistered IDs did not claim the slot.
      expect(
        controller.claimPromptSlot(ELIGIBLE_ONBOARDING_DATE),
      ).not.toBeNull();
    });

    it('blocks rating prompt in the same session when recordCompetingPromptShown is called', () => {
      const { controller } = createController({
        competingPrompts: {
          feedbackToast: {},
        },
      });
      recordTwoTriggers(controller);

      controller.recordCompetingPromptShown('feedbackToast');
      expect(controller.claimPromptSlot(ELIGIBLE_ONBOARDING_DATE)).toBeNull();
      expect(controller.state.pendingTrigger).not.toBeNull();
    });

    it('blocks rating prompt while CompetingPromptResponded blocker is active', () => {
      const { controller } = createController();
      recordTwoTriggers(controller);

      controller.recordBlocker(AppReviewBlocker.CompetingPromptResponded);
      controller.recordTrigger({
        trigger: AppReviewTrigger.SendConfirmed,
        dedupeKey: 'tx-3',
      });
      expect(controller.claimPromptSlot(ELIGIBLE_ONBOARDING_DATE)).toBeNull();

      advanceTime(
        APP_REVIEW_BLOCKER_REGISTRY[AppReviewBlocker.CompetingPromptResponded]
          .suppressMs,
      );
      controller.recordTrigger({
        trigger: AppReviewTrigger.SendConfirmed,
        dedupeKey: 'tx-4',
      });
      expect(
        controller.claimPromptSlot(ELIGIBLE_ONBOARDING_DATE),
      ).not.toBeNull();
    });
  });
});
