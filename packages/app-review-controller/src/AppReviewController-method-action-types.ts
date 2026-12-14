/**
 * This file is auto generated.
 * Do not edit manually.
 */

import type { AppReviewController } from './AppReviewController.js';

/**
 * Records a qualifying positive trigger. Deduplicates by `dedupeKey`,
 * increments `successCount` even if other gates are currently failing,
 * and stores a pending trigger with a 24-hour TTL.
 *
 * @param params - Trigger details.
 * @param params.trigger - The qualifying positive trigger type.
 * @param params.dedupeKey - Unique key to prevent double-counting.
 */
export type AppReviewControllerRecordTriggerAction = {
  type: `AppReviewController:recordTrigger`;
  handler: AppReviewController['recordTrigger'];
};

/**
 * Records a blocker, sets its suppression expiry, invalidates any pending
 * trigger, and resets `successCount` if configured for that blocker.
 *
 * @param blocker - The blocker signal to record.
 */
export type AppReviewControllerRecordBlockerAction = {
  type: `AppReviewController:recordBlocker`;
  handler: AppReviewController['recordBlocker'];
};

/**
 * Evaluates eligibility without consuming the pending trigger or mutating
 * display counters. Call {@link recordPromptShown} once the UI actually
 * renders the prompt.
 *
 * @param onboardingDate - Wallet onboarding timestamp, if known.
 * @returns The eligible prompt payload, or `null`.
 */
export type AppReviewControllerGetEligiblePromptAction = {
  type: `AppReviewController:getEligiblePrompt`;
  handler: AppReviewController['getEligiblePrompt'];
};

/**
 * Records that the eligible review prompt was displayed to the user.
 * Consumes the pending trigger, increments `shownCount`, and starts the
 * cooldown window. No-op when there is no pending trigger.
 */
export type AppReviewControllerRecordPromptShownAction = {
  type: `AppReviewController:recordPromptShown`;
  handler: AppReviewController['recordPromptShown'];
};

/**
 * Records the user's interaction outcome for a shown prompt.
 *
 * @param outcome - Whether the user rated or dismissed the prompt.
 */
export type AppReviewControllerRecordPromptOutcomeAction = {
  type: `AppReviewController:recordPromptOutcome`;
  handler: AppReviewController['recordPromptOutcome'];
};

/**
 * Records that SurveyToast was displayed in this session.
 */
export type AppReviewControllerRecordSurveyToastShownAction = {
  type: `AppReviewController:recordSurveyToastShown`;
  handler: AppReviewController['recordSurveyToastShown'];
};

/**
 * Mutual 7-day exclusion check for SurveyToast. Returns false if the store
 * rating prompt was shown within the last 7 days.
 *
 * @returns `true` if SurveyToast is allowed to show.
 */
export type AppReviewControllerCanShowSurveyToastAction = {
  type: `AppReviewController:canShowSurveyToast`;
  handler: AppReviewController['canShowSurveyToast'];
};

/**
 * Union of all AppReviewController action types.
 */
export type AppReviewControllerMethodActions =
  | AppReviewControllerRecordTriggerAction
  | AppReviewControllerRecordBlockerAction
  | AppReviewControllerGetEligiblePromptAction
  | AppReviewControllerRecordPromptShownAction
  | AppReviewControllerRecordPromptOutcomeAction
  | AppReviewControllerRecordSurveyToastShownAction
  | AppReviewControllerCanShowSurveyToastAction;
