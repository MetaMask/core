import type {
  ControllerGetStateAction,
  ControllerStateChangedEvent,
} from '@metamask/base-controller';
import type { BridgeStatusControllerStateChangeEvent } from '@metamask/bridge-status-controller';
import type { Messenger } from '@metamask/messenger';
import type { RampsControllerOrderStatusChangedEvent } from '@metamask/ramps-controller';
import type { TransactionControllerTransactionStatusUpdatedEvent } from '@metamask/transaction-controller';

import type { AppReviewControllerMethodActions } from './AppReviewController-method-action-types.js';
import type { AppReviewBlocker, AppReviewTrigger } from './constants.js';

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

export type AppReviewControllerActions =
  | AppReviewControllerGetStateAction
  | AppReviewControllerMethodActions;

export type AppReviewControllerStateChangedEvent = ControllerStateChangedEvent<
  typeof APP_REVIEW_CONTROLLER_NAME,
  AppReviewControllerState
>;

export type AppReviewControllerEvents = AppReviewControllerStateChangedEvent;

export type AppReviewControllerAllowedEvents =
  | TransactionControllerTransactionStatusUpdatedEvent
  | BridgeStatusControllerStateChangeEvent
  | RampsControllerOrderStatusChangedEvent;

export type AppReviewControllerMessenger = Messenger<
  typeof APP_REVIEW_CONTROLLER_NAME,
  AppReviewControllerActions,
  AppReviewControllerEvents | AppReviewControllerAllowedEvents
>;

export type CompetingPromptConfig = {
  mutualExclusionMs?: number;
};

export type AppReviewControllerOptions = {
  messenger: AppReviewControllerMessenger;
  state?: Partial<AppReviewControllerState>;
  platform: AppReviewPlatformHooks;
  competingPrompts?: Record<string, CompetingPromptConfig>;
};
