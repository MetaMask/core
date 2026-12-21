import type { StateMetadata } from '@metamask/base-controller';
import { BaseController } from '@metamask/base-controller';
import type { BridgeStatusControllerState } from '@metamask/bridge-status-controller';
import type { RampsOrder } from '@metamask/ramps-controller';
import { TransactionStatus } from '@metamask/transaction-controller';
import type { TransactionMeta } from '@metamask/transaction-controller';

import {
  APP_REVIEW_BLOCKER_REGISTRY,
  APP_REVIEW_DEFAULTS,
  AppReviewPromptOutcome,
} from './constants.js';
import type { AppReviewBlocker, AppReviewTrigger } from './constants.js';
import {
  handleBridgeStatusUpdate,
  handleRampsOrderStatusUpdate,
  handleTransactionConfirmed,
  handleTransactionFailedOrDropped,
  selectBridgeStatusSnapshots,
} from './integrations.js';
import type { BridgeStatusSnapshots } from './integrations.js';
import { APP_REVIEW_CONTROLLER_NAME } from './types.js';
import type {
  AppReviewControllerMessenger,
  AppReviewControllerOptions,
  AppReviewControllerState,
  AppReviewStoreInfo,
  EligibleReviewPrompt,
} from './types.js';

/**
 * Constructs the default {@link AppReviewController} state.
 *
 * @returns A fresh default state object.
 */
export function getDefaultAppReviewControllerState(): AppReviewControllerState {
  return {
    successCount: 0,
    dedupeKeys: [],
    pendingTrigger: null,
    blockerExpiries: {},
    lastShownAt: null,
    shownCount: 0,
    dismissedCount: 0,
    hasRated: false,
  };
}

const controllerMetadata: StateMetadata<AppReviewControllerState> = {
  successCount: {
    includeInStateLogs: true,
    persist: true,
    includeInDebugSnapshot: true,
    usedInUi: false,
  },
  dedupeKeys: {
    includeInStateLogs: false,
    persist: true,
    includeInDebugSnapshot: false,
    usedInUi: false,
  },
  pendingTrigger: {
    includeInStateLogs: true,
    persist: true,
    includeInDebugSnapshot: true,
    usedInUi: false,
  },
  blockerExpiries: {
    includeInStateLogs: true,
    persist: true,
    includeInDebugSnapshot: true,
    usedInUi: false,
  },
  lastShownAt: {
    includeInStateLogs: true,
    persist: true,
    includeInDebugSnapshot: true,
    usedInUi: false,
  },
  shownCount: {
    includeInStateLogs: true,
    persist: true,
    includeInDebugSnapshot: true,
    usedInUi: false,
  },
  dismissedCount: {
    includeInStateLogs: true,
    persist: true,
    includeInDebugSnapshot: true,
    usedInUi: false,
  },
  hasRated: {
    includeInStateLogs: true,
    persist: true,
    includeInDebugSnapshot: true,
    usedInUi: false,
  },
};

const MESSENGER_EXPOSED_METHODS = [
  'recordTrigger',
  'recordBlocker',
  'claimPromptSlot',
  'releasePromptSlot',
  'recordPromptShown',
  'recordPromptOutcome',
  'recordCompetingPromptShown',
  'claimCompetingPromptSlot',
  'releaseCompetingPromptSlot',
] as const;

const APP_REVIEW_SLOT_ID = Symbol('app_review_prompt');

/**
 * Central platform-agnostic controller owning eligibility, frequency caps,
 * blocker windows, and pending review triggers for in-app store rating prompts.
 * Host clients (Extension, Mobile) inject feature-flag, install, and store
 * resolution callbacks, plus optional competing prompts via `competingPrompts`.
 */
export class AppReviewController extends BaseController<
  typeof APP_REVIEW_CONTROLLER_NAME,
  AppReviewControllerState,
  AppReviewControllerMessenger
> {
  #activeSessionPrompt: string | typeof APP_REVIEW_SLOT_ID | null = null;

  readonly #competingPrompts: ReadonlyMap<
    string,
    { mutualExclusionMs: number }
  >;

  readonly #isEnabled: () => boolean;

  readonly #resolveStoreReviewInfo: () => AppReviewStoreInfo | null;

  readonly #isNormalInstall: () => boolean;

  constructor({
    messenger,
    state = {},
    isEnabled,
    resolveStoreReviewInfo,
    isNormalInstall,
    competingPrompts = {},
  }: AppReviewControllerOptions) {
    super({
      name: APP_REVIEW_CONTROLLER_NAME,
      metadata: controllerMetadata,
      state: {
        ...getDefaultAppReviewControllerState(),
        ...state,
      },
      messenger,
    });

    this.#isEnabled = isEnabled;
    this.#resolveStoreReviewInfo = resolveStoreReviewInfo;
    this.#isNormalInstall = isNormalInstall;
    this.#competingPrompts = new Map(
      Object.entries(competingPrompts).map(([promptId, config]) => [
        promptId,
        {
          mutualExclusionMs:
            config.mutualExclusionMs ??
            APP_REVIEW_DEFAULTS.defaultMutualExclusionMs,
        },
      ]),
    );

    this.messenger.registerMethodActionHandlers(
      this,
      MESSENGER_EXPOSED_METHODS,
    );

    this.#subscribeIntegrations();
  }

  /**
   * Subscribes to shared Transaction, Bridge, and Ramps controller events
   * and translates them into triggers and blockers.
   */
  #subscribeIntegrations(): void {
    const actions = {
      recordTrigger: this.recordTrigger.bind(this),
      recordBlocker: this.recordBlocker.bind(this),
    };

    this.messenger.subscribe(
      'TransactionController:transactionStatusUpdated',
      ({ transactionMeta }: { transactionMeta: TransactionMeta }) => {
        if (transactionMeta.status === TransactionStatus.confirmed) {
          handleTransactionConfirmed(transactionMeta, actions);
        }
        handleTransactionFailedOrDropped(transactionMeta, actions);
      },
    );

    this.messenger.subscribe(
      'BridgeStatusController:stateChange',
      (
        statuses: BridgeStatusSnapshots,
        previousStatuses: BridgeStatusSnapshots | undefined,
      ) => {
        if (!previousStatuses) {
          return;
        }

        for (const [historyId, next] of Object.entries(statuses)) {
          const previous = previousStatuses[historyId];
          if (previous === undefined || previous.status === next.status) {
            continue;
          }

          handleBridgeStatusUpdate(
            {
              id: next.promptId,
              status: next.status,
            },
            actions,
          );
        }
      },
      (state: BridgeStatusControllerState) =>
        selectBridgeStatusSnapshots(state),
    );

    this.messenger.subscribe(
      'RampsController:orderStatusChanged',
      ({ order }: { order: RampsOrder; previousStatus: string }) => {
        const normalizedOrderType = order.orderType?.toUpperCase();
        let orderType: 'BUY' | 'SELL' | undefined;
        if (
          normalizedOrderType === 'BUY' ||
          normalizedOrderType === 'DEPOSIT'
        ) {
          orderType = 'BUY';
        } else if (normalizedOrderType === 'SELL') {
          orderType = 'SELL';
        }

        handleRampsOrderStatusUpdate(
          {
            orderId: order.id ?? '',
            orderType,
            status: order.status,
          },
          actions,
        );
      },
    );
  }

  /**
   * Records a qualifying positive trigger. Deduplicates by `dedupeKey`,
   * increments `successCount` even if other gates are currently failing,
   * and stores a pending trigger with a 24-hour TTL.
   *
   * @param params - Trigger details.
   * @param params.trigger - The qualifying positive trigger type.
   * @param params.dedupeKey - Unique key to prevent double-counting.
   */
  recordTrigger({
    trigger,
    dedupeKey,
  }: {
    trigger: AppReviewTrigger;
    dedupeKey: string;
  }): void {
    if (!dedupeKey || this.state.dedupeKeys.includes(dedupeKey)) {
      return;
    }

    const timestamp = Date.now();

    this.update((state) => {
      state.successCount += 1;
      state.dedupeKeys.push(dedupeKey);
      if (state.dedupeKeys.length > APP_REVIEW_DEFAULTS.maxDedupeKeys) {
        state.dedupeKeys.splice(
          0,
          state.dedupeKeys.length - APP_REVIEW_DEFAULTS.maxDedupeKeys,
        );
      }
      state.pendingTrigger = {
        trigger,
        createdAt: timestamp,
      };
    });
  }

  /**
   * Records a blocker, sets its suppression expiry, invalidates any pending
   * trigger, and resets `successCount` if configured for that blocker.
   *
   * @param blocker - The blocker signal to record.
   */
  recordBlocker(blocker: AppReviewBlocker): void {
    const config = APP_REVIEW_BLOCKER_REGISTRY[blocker];
    if (!config) {
      return;
    }

    const timestamp = Date.now();
    const newExpiry = timestamp + config.suppressMs;

    this.update((state) => {
      const existingExpiry = state.blockerExpiries[blocker] ?? 0;
      if (newExpiry > existingExpiry) {
        state.blockerExpiries[blocker] = newExpiry;
      }
      if (config.resetsCount) {
        state.successCount = 0;
      }
      state.pendingTrigger = null;
    });
  }

  /**
   * Marks the review prompt as shown in the current session.
   */
  recordPromptShown(): void {
    this.#activeSessionPrompt = APP_REVIEW_SLOT_ID;
  }

  /**
   * Evaluates eligibility without consuming `pendingTrigger` or persisted
   * counters, and claims the in-session slot when eligible.
   *
   * @param onboardingDate - Wallet onboarding timestamp, if known.
   * @returns The eligible prompt payload, or `null`.
   */
  claimPromptSlot(onboardingDate?: number | null): EligibleReviewPrompt | null {
    if (!this.#isEnabled()) {
      return null;
    }

    const now = Date.now();
    const {
      pendingTrigger,
      hasRated,
      dismissedCount,
      shownCount,
      lastShownAt,
      successCount,
      blockerExpiries,
    } = this.state;

    if (!pendingTrigger) {
      return null;
    }

    if (
      now - pendingTrigger.createdAt >
      APP_REVIEW_DEFAULTS.pendingTriggerTtlMs
    ) {
      this.update((state) => {
        state.pendingTrigger = null;
      });
      return null;
    }

    if (
      hasRated ||
      dismissedCount >= APP_REVIEW_DEFAULTS.maxDismissals ||
      shownCount >= APP_REVIEW_DEFAULTS.maxShowings
    ) {
      return null;
    }

    if (
      lastShownAt !== null &&
      now - lastShownAt < APP_REVIEW_DEFAULTS.cooldownMs
    ) {
      return null;
    }

    if (successCount < APP_REVIEW_DEFAULTS.minSuccessCount) {
      return null;
    }

    if (
      typeof onboardingDate === 'number' &&
      now - onboardingDate < APP_REVIEW_DEFAULTS.minOnboardingAgeMs
    ) {
      return null;
    }

    if (
      this.#activeSessionPrompt !== null &&
      this.#activeSessionPrompt !== APP_REVIEW_SLOT_ID
    ) {
      return null;
    }

    const hasActiveBlocker = Object.values(blockerExpiries).some(
      (expiry) => typeof expiry === 'number' && expiry > now,
    );
    if (hasActiveBlocker) {
      return null;
    }

    if (!this.#isNormalInstall()) {
      return null;
    }

    const storeInfo = this.#resolveStoreReviewInfo();
    if (!storeInfo) {
      return null;
    }

    this.#activeSessionPrompt = APP_REVIEW_SLOT_ID;

    return {
      trigger: pendingTrigger.trigger,
      store: storeInfo.store,
      storeDisplayName: storeInfo.displayName,
      reviewUrl: storeInfo.reviewUrl,
    };
  }

  /**
   * Releases the review prompt's in-session slot when the claim was not
   * rendered, so competing prompts are not blocked for the rest of the session.
   */
  releasePromptSlot(): void {
    if (this.#activeSessionPrompt === APP_REVIEW_SLOT_ID) {
      this.#activeSessionPrompt = null;
    }
  }

  /**
   * Records the user's outcome, consumes `pendingTrigger`, and updates
   * `shownCount` and `lastShownAt`.
   *
   * @param outcome - Whether the user rated or dismissed the prompt.
   */
  recordPromptOutcome(outcome: AppReviewPromptOutcome): void {
    if (
      outcome !== AppReviewPromptOutcome.Rated &&
      outcome !== AppReviewPromptOutcome.Dismissed
    ) {
      return;
    }

    const now = Date.now();
    if (this.#activeSessionPrompt === APP_REVIEW_SLOT_ID) {
      this.#activeSessionPrompt = null;
    }
    this.update((state) => {
      state.pendingTrigger = null;
      state.shownCount += 1;
      state.lastShownAt = now;
      if (outcome === AppReviewPromptOutcome.Rated) {
        state.hasRated = true;
      } else {
        state.dismissedCount += 1;
      }
    });
  }

  /**
   * Marks a registered competing prompt as shown in the current session.
   *
   * @param promptId - Identifier of the competing prompt.
   */
  recordCompetingPromptShown(promptId: string): void {
    if (!this.#competingPrompts.has(promptId)) {
      return;
    }
    this.#activeSessionPrompt = promptId;
  }

  /**
   * Checks mutual exclusion for a registered competing prompt and claims the
   * in-session slot when allowed. Unregistered IDs return `true` without
   * claiming the slot.
   *
   * @param promptId - Identifier of the competing prompt.
   * @returns `true` if the competing prompt may show.
   */
  claimCompetingPromptSlot(promptId: string): boolean {
    const config = this.#competingPrompts.get(promptId);
    if (!config) {
      return true;
    }

    if (
      this.#activeSessionPrompt !== null &&
      this.#activeSessionPrompt !== promptId
    ) {
      return false;
    }

    const { lastShownAt } = this.state;
    if (
      lastShownAt !== null &&
      Date.now() - lastShownAt < config.mutualExclusionMs
    ) {
      return false;
    }

    this.#activeSessionPrompt = promptId;
    return true;
  }

  /**
   * Releases a competing prompt's in-session slot when the claim was not
   * rendered. No-op if another owner holds the slot.
   *
   * @param promptId - Identifier of the competing prompt.
   */
  releaseCompetingPromptSlot(promptId: string): void {
    if (this.#activeSessionPrompt === promptId) {
      this.#activeSessionPrompt = null;
    }
  }
}
