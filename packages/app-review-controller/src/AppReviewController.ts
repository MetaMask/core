import type { StateMetadata } from '@metamask/base-controller';
import { BaseController } from '@metamask/base-controller';

import {
  APP_REVIEW_BLOCKER_REGISTRY,
  APP_REVIEW_DEFAULTS,
  AppReviewPromptOutcome,
} from './constants.js';
import type { AppReviewBlocker, AppReviewTrigger } from './constants.js';
import { subscribeAppReviewIntegrations } from './integrations.js';
import { APP_REVIEW_CONTROLLER_NAME } from './types.js';
import type {
  AppReviewControllerMessenger,
  AppReviewControllerOptions,
  AppReviewControllerState,
  AppReviewPlatformHooks,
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
  'getEligiblePrompt',
  'recordPromptShown',
  'recordPromptOutcome',
  'recordSurveyToastShown',
  'canShowSurveyToast',
] as const;

/**
 * Central platform-agnostic controller owning eligibility, frequency caps,
 * blocker windows, and pending review triggers for in-app store rating prompts.
 * Host clients (Extension, Mobile) inject feature-flag, install, and store
 * resolution hooks via `platform`.
 */
export class AppReviewController extends BaseController<
  typeof APP_REVIEW_CONTROLLER_NAME,
  AppReviewControllerState,
  AppReviewControllerMessenger
> {
  #surveyShownInSession = false;

  readonly #platform: AppReviewPlatformHooks;

  constructor({ messenger, state = {}, platform }: AppReviewControllerOptions) {
    super({
      name: APP_REVIEW_CONTROLLER_NAME,
      metadata: controllerMetadata,
      state: {
        ...getDefaultAppReviewControllerState(),
        ...state,
      },
      messenger,
    });

    this.#platform = platform;

    this.messenger.registerMethodActionHandlers(
      this,
      MESSENGER_EXPOSED_METHODS,
    );

    subscribeAppReviewIntegrations({
      messenger: this.messenger,
      actions: {
        recordTrigger: (params) => this.recordTrigger(params),
        recordBlocker: (blocker) => this.recordBlocker(blocker),
      },
    });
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
   * Evaluates eligibility without consuming the pending trigger or mutating
   * display counters. Call {@link recordPromptShown} once the UI actually
   * renders the prompt.
   *
   * @param onboardingDate - Wallet onboarding timestamp, if known.
   * @returns The eligible prompt payload, or `null`.
   */
  getEligiblePrompt(
    onboardingDate?: number | null,
  ): EligibleReviewPrompt | null {
    if (!this.#platform.isEnabled()) {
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

    if (this.#surveyShownInSession) {
      return null;
    }

    const hasActiveBlocker = Object.values(blockerExpiries).some(
      (expiry) => typeof expiry === 'number' && expiry > now,
    );
    if (hasActiveBlocker) {
      return null;
    }

    if (!this.#platform.isNormalInstall()) {
      return null;
    }

    const storeInfo = this.#platform.resolveStoreReviewInfo();
    if (!storeInfo) {
      return null;
    }

    return {
      trigger: pendingTrigger.trigger,
      store: storeInfo.store,
      storeDisplayName: storeInfo.displayName,
      reviewUrl: storeInfo.reviewUrl,
    };
  }

  /**
   * Records that the review prompt was resolved after being shown (for
   * example Rate or Dismiss). Call this when the host UI is done offering the
   * prompt so navigating away mid-display does not consume eligibility.
   * Consumes the pending trigger, increments `shownCount`, and starts the
   * cooldown window. No-op when there is no pending trigger.
   */
  recordPromptShown(): void {
    if (!this.state.pendingTrigger) {
      return;
    }

    const now = Date.now();
    this.update((state) => {
      state.pendingTrigger = null;
      state.shownCount += 1;
      state.lastShownAt = now;
    });
  }

  /**
   * Records the user's interaction outcome for a shown prompt.
   *
   * @param outcome - Whether the user rated or dismissed the prompt.
   */
  recordPromptOutcome(outcome: AppReviewPromptOutcome): void {
    if (outcome === AppReviewPromptOutcome.Rated) {
      this.update((state) => {
        state.hasRated = true;
      });
    } else if (outcome === AppReviewPromptOutcome.Dismissed) {
      this.update((state) => {
        state.dismissedCount += 1;
      });
    }
  }

  /**
   * Records that SurveyToast was displayed in this session.
   */
  recordSurveyToastShown(): void {
    this.#surveyShownInSession = true;
  }

  /**
   * Mutual 7-day exclusion check for SurveyToast. Returns false if the store
   * rating prompt was shown within the last 7 days.
   *
   * @returns `true` if SurveyToast is allowed to show.
   */
  canShowSurveyToast(): boolean {
    const { lastShownAt } = this.state;
    if (lastShownAt === null) {
      return true;
    }
    return (
      Date.now() - lastShownAt >= APP_REVIEW_DEFAULTS.surveyMutualExclusionMs
    );
  }
}
