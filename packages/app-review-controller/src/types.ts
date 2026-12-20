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

/**
 * Qualifying positive event waiting to power a store rating prompt.
 * Cleared when consumed by an outcome or when its TTL expires.
 */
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

/**
 * Payload returned when the review prompt slot is successfully claimed.
 * Hosts use this to render the in-app rating UI for the given store.
 */
export type EligibleReviewPrompt = {
  trigger: AppReviewTrigger;
  store: string;
  storeDisplayName: string;
  reviewUrl: string;
};

/**
 * Persisted AppReviewController state used for eligibility, caps, and blockers.
 */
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

/**
 * Action to retrieve the current AppReviewController state.
 */
export type AppReviewControllerGetStateAction = ControllerGetStateAction<
  typeof APP_REVIEW_CONTROLLER_NAME,
  AppReviewControllerState
>;

/**
 * Union of all actions published by AppReviewController.
 */
export type AppReviewControllerActions =
  | AppReviewControllerGetStateAction
  | AppReviewControllerMethodActions;

/**
 * Event published whenever AppReviewController state changes.
 */
export type AppReviewControllerStateChangedEvent = ControllerStateChangedEvent<
  typeof APP_REVIEW_CONTROLLER_NAME,
  AppReviewControllerState
>;

/**
 * Union of all events published by AppReviewController.
 */
export type AppReviewControllerEvents = AppReviewControllerStateChangedEvent;

/**
 * External controller events AppReviewController may subscribe to.
 */
export type AppReviewControllerAllowedEvents =
  | TransactionControllerTransactionStatusUpdatedEvent
  | BridgeStatusControllerStateChangeEvent
  | RampsControllerOrderStatusChangedEvent;

/**
 * Restricted messenger for AppReviewController actions and events.
 */
export type AppReviewControllerMessenger = Messenger<
  typeof APP_REVIEW_CONTROLLER_NAME,
  AppReviewControllerActions,
  AppReviewControllerEvents | AppReviewControllerAllowedEvents
>;

/**
 * Host-registered prompt that mutually excludes the store rating prompt.
 * `mutualExclusionMs` overrides the default post-outcome exclusion window.
 */
export type CompetingPromptConfig = {
  mutualExclusionMs?: number;
};

/**
 * Constructor options for AppReviewController.
 * Hosts inject feature-flag, install, and store resolution callbacks, plus
 * optional competing prompts that share the in-session prompt slot.
 */
export type AppReviewControllerOptions = {
  messenger: AppReviewControllerMessenger;
  state?: Partial<AppReviewControllerState>;
  isEnabled: () => boolean;
  resolveStoreReviewInfo: () => AppReviewStoreInfo | null;
  isNormalInstall: () => boolean;
  competingPrompts?: Record<string, CompetingPromptConfig>;
};
