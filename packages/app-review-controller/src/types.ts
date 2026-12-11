import type {
  ControllerGetStateAction,
  ControllerStateChangeEvent,
} from '@metamask/base-controller';
import type { Messenger } from '@metamask/messenger';

import type {
  AppReviewBlocker,
  AppReviewPromptOutcome,
  AppReviewTrigger,
} from './constants.js';

export const APP_REVIEW_CONTROLLER_NAME = 'AppReviewController';

export type PendingReviewTrigger = {
  trigger: AppReviewTrigger;
  createdAt: number;
};

/**
 * Store metadata returned by the host platform (Extension or Mobile).
 */
export type AppReviewStoreInfo = {
  store: string;
  displayName: string;
  reviewUrl: string;
};

export type EligibleReviewPrompt = {
  trigger: AppReviewTrigger;
  store: string;
  storeDisplayName: string;
  reviewUrl: string;
};

/**
 * Platform-specific hooks injected by the host app (Extension or Mobile).
 */
export type AppReviewPlatformHooks = {
  isEnabled: () => boolean;
  resolveStoreReviewInfo: () => AppReviewStoreInfo | null;
  isNormalInstall: () => boolean;
};

export type AppReviewControllerState = {
  successCount: number;
  dedupeKeys: string[];
  pendingTrigger: PendingReviewTrigger | null;
  blockerExpiries: Partial<Record<AppReviewBlocker, number>>;
  lastShownAt: number | null;
  shownCount: number;
  dismissedCount: number;
  hasRated: boolean;
};

export type AppReviewControllerGetStateAction = ControllerGetStateAction<
  typeof APP_REVIEW_CONTROLLER_NAME,
  AppReviewControllerState
>;

export type AppReviewControllerRecordTriggerAction = {
  type: `${typeof APP_REVIEW_CONTROLLER_NAME}:recordTrigger`;
  handler: (params: { trigger: AppReviewTrigger; dedupeKey: string }) => void;
};

export type AppReviewControllerRecordBlockerAction = {
  type: `${typeof APP_REVIEW_CONTROLLER_NAME}:recordBlocker`;
  handler: (blocker: AppReviewBlocker) => void;
};

export type AppReviewControllerClaimEligiblePromptAction = {
  type: `${typeof APP_REVIEW_CONTROLLER_NAME}:claimEligiblePrompt`;
  handler: (onboardingDate?: number | null) => EligibleReviewPrompt | null;
};

export type AppReviewControllerRecordPromptOutcomeAction = {
  type: `${typeof APP_REVIEW_CONTROLLER_NAME}:recordPromptOutcome`;
  handler: (outcome: AppReviewPromptOutcome) => void;
};

export type AppReviewControllerRecordSurveyToastShownAction = {
  type: `${typeof APP_REVIEW_CONTROLLER_NAME}:recordSurveyToastShown`;
  handler: () => void;
};

export type AppReviewControllerCanShowSurveyToastAction = {
  type: `${typeof APP_REVIEW_CONTROLLER_NAME}:canShowSurveyToast`;
  handler: () => boolean;
};

export type AppReviewControllerActions =
  | AppReviewControllerGetStateAction
  | AppReviewControllerRecordTriggerAction
  | AppReviewControllerRecordBlockerAction
  | AppReviewControllerClaimEligiblePromptAction
  | AppReviewControllerRecordPromptOutcomeAction
  | AppReviewControllerRecordSurveyToastShownAction
  | AppReviewControllerCanShowSurveyToastAction;

export type AppReviewControllerStateChangeEvent = ControllerStateChangeEvent<
  typeof APP_REVIEW_CONTROLLER_NAME,
  AppReviewControllerState
>;

export type AppReviewControllerEvents = AppReviewControllerStateChangeEvent;

export type AppReviewControllerMessenger = Messenger<
  typeof APP_REVIEW_CONTROLLER_NAME,
  AppReviewControllerActions,
  AppReviewControllerEvents
>;

export type AppReviewControllerOptions = {
  messenger: AppReviewControllerMessenger;
  state?: Partial<AppReviewControllerState>;
  platform: AppReviewPlatformHooks;
};
