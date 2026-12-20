import { Duration, inMilliseconds } from '@metamask/utils';

/**
 * Positive triggers that can qualify a user for an in-app store rating prompt.
 */
// oxlint-disable-next-line no-redeclare
export const AppReviewTrigger = {
  SwapConfirmed: 'swap_confirmed',
  BridgeCompleted: 'bridge_completed',
  BuyCompleted: 'buy_completed',
  SendConfirmed: 'send_confirmed',
} as const;
export type AppReviewTrigger =
  (typeof AppReviewTrigger)[keyof typeof AppReviewTrigger];

/**
 * Blockers that temporarily suppress the store rating prompt and optionally
 * reset the success counter.
 */
// oxlint-disable-next-line no-redeclare
export const AppReviewBlocker = {
  TransactionFailed: 'transaction_failed',
  BridgeOrSwapFailure: 'bridge_or_swap_failure',
  ErrorPageOrCrash: 'error_page_or_crash',
  VaultOrStateRecovery: 'vault_or_state_recovery',
  SecurityAlert: 'security_alert',
  SupportOpened: 'support_opened',
  HardwareWalletError: 'hardware_wallet_error',
  ExtensionUpdated: 'extension_updated',
  CompetingPromptResponded: 'competing_prompt_responded',
} as const;
export type AppReviewBlocker =
  (typeof AppReviewBlocker)[keyof typeof AppReviewBlocker];

/**
 * Possible outcomes for a shown store rating prompt.
 */
// oxlint-disable-next-line no-redeclare
export const AppReviewPromptOutcome = {
  Rated: 'rated',
  Dismissed: 'dismissed',
} as const;
export type AppReviewPromptOutcome =
  (typeof AppReviewPromptOutcome)[keyof typeof AppReviewPromptOutcome];

export type AppReviewBlockerConfig = {
  suppressMs: number;
  resetsCount: boolean;
};

/**
 * Registry of blockers, their suppression durations, and whether they reset
 * the success count.
 */
export const APP_REVIEW_BLOCKER_REGISTRY = {
  [AppReviewBlocker.TransactionFailed]: {
    suppressMs: inMilliseconds(7, Duration.Day),
    resetsCount: true,
  },
  [AppReviewBlocker.BridgeOrSwapFailure]: {
    suppressMs: inMilliseconds(14, Duration.Day),
    resetsCount: true,
  },
  [AppReviewBlocker.ErrorPageOrCrash]: {
    suppressMs: inMilliseconds(14, Duration.Day),
    resetsCount: true,
  },
  [AppReviewBlocker.VaultOrStateRecovery]: {
    suppressMs: inMilliseconds(30, Duration.Day),
    resetsCount: true,
  },
  [AppReviewBlocker.SecurityAlert]: {
    suppressMs: inMilliseconds(14, Duration.Day),
    resetsCount: false,
  },
  [AppReviewBlocker.SupportOpened]: {
    suppressMs: inMilliseconds(14, Duration.Day),
    resetsCount: false,
  },
  [AppReviewBlocker.HardwareWalletError]: {
    suppressMs: inMilliseconds(7, Duration.Day),
    resetsCount: false,
  },
  [AppReviewBlocker.ExtensionUpdated]: {
    suppressMs: inMilliseconds(3, Duration.Day),
    resetsCount: false,
  },
  [AppReviewBlocker.CompetingPromptResponded]: {
    suppressMs: inMilliseconds(7, Duration.Day),
    resetsCount: false,
  },
} as const satisfies Record<AppReviewBlocker, AppReviewBlockerConfig>;

/**
 * Default thresholds and limits for the store rating prompt.
 */
export const APP_REVIEW_DEFAULTS = {
  minOnboardingAgeMs: inMilliseconds(2, Duration.Day),
  minSuccessCount: 2,
  pendingTriggerTtlMs: inMilliseconds(1, Duration.Day),
  cooldownMs: inMilliseconds(90, Duration.Day),
  maxDismissals: 2,
  maxShowings: 3,
  maxDedupeKeys: 100,
  defaultMutualExclusionMs: inMilliseconds(7, Duration.Day),
} as const;
