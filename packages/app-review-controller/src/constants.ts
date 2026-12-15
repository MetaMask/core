const DAY = 24 * 60 * 60 * 1000;

/**
 * Positive triggers that can qualify a user for an in-app store rating prompt.
 */
export enum AppReviewTrigger {
  SwapConfirmed = 'swap_confirmed',
  BridgeCompleted = 'bridge_completed',
  BuyCompleted = 'buy_completed',
  SendConfirmed = 'send_confirmed',
}

/**
 * Blockers that temporarily suppress the store rating prompt and optionally
 * reset the success counter.
 */
export enum AppReviewBlocker {
  TransactionFailed = 'transaction_failed',
  BridgeOrSwapFailure = 'bridge_or_swap_failure',
  ErrorPageOrCrash = 'error_page_or_crash',
  VaultOrStateRecovery = 'vault_or_state_recovery',
  SecurityAlert = 'security_alert',
  SupportOpened = 'support_opened',
  HardwareWalletError = 'hardware_wallet_error',
  ExtensionUpdated = 'extension_updated',
  CompetingPromptResponded = 'competing_prompt_responded',
}

/**
 * Possible outcomes for a shown store rating prompt.
 */
export enum AppReviewPromptOutcome {
  Rated = 'rated',
  Dismissed = 'dismissed',
}

export type AppReviewBlockerConfig = {
  suppressMs: number;
  resetsCount: boolean;
};

/**
 * Registry of blockers, their suppression durations, and whether they reset
 * the success count.
 */
export const APP_REVIEW_BLOCKER_REGISTRY: Record<
  AppReviewBlocker,
  AppReviewBlockerConfig
> = {
  [AppReviewBlocker.TransactionFailed]: {
    suppressMs: 7 * DAY,
    resetsCount: true,
  },
  [AppReviewBlocker.BridgeOrSwapFailure]: {
    suppressMs: 14 * DAY,
    resetsCount: true,
  },
  [AppReviewBlocker.ErrorPageOrCrash]: {
    suppressMs: 14 * DAY,
    resetsCount: true,
  },
  [AppReviewBlocker.VaultOrStateRecovery]: {
    suppressMs: 30 * DAY,
    resetsCount: true,
  },
  [AppReviewBlocker.SecurityAlert]: {
    suppressMs: 14 * DAY,
    resetsCount: false,
  },
  [AppReviewBlocker.SupportOpened]: {
    suppressMs: 14 * DAY,
    resetsCount: false,
  },
  [AppReviewBlocker.HardwareWalletError]: {
    suppressMs: 7 * DAY,
    resetsCount: false,
  },
  [AppReviewBlocker.ExtensionUpdated]: {
    suppressMs: 3 * DAY,
    resetsCount: false,
  },
  [AppReviewBlocker.CompetingPromptResponded]: {
    suppressMs: 7 * DAY,
    resetsCount: false,
  },
};

/**
 * Default thresholds and limits for the store rating prompt.
 */
export const APP_REVIEW_DEFAULTS = {
  minOnboardingAgeMs: 2 * DAY,
  minSuccessCount: 2,
  pendingTriggerTtlMs: DAY,
  cooldownMs: 90 * DAY,
  maxDismissals: 2,
  maxShowings: 3,
  maxDedupeKeys: 100,
  defaultMutualExclusionMs: 7 * DAY,
} as const;
