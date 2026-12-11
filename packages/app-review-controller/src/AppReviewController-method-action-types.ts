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
 * Atomically evaluates eligibility and consumes the pending trigger if
 * eligible. Returns the prompt payload, or `null` otherwise.
 *
 * @param onboardingDate - Wallet onboarding timestamp, if known.
 * @returns The eligible prompt payload, or `null`.
 */
export type AppReviewControllerClaimEligiblePromptAction = {
  type: `AppReviewController:claimEligiblePrompt`;
  handler: AppReviewController['claimEligiblePrompt'];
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
  | AppReviewControllerClaimEligiblePromptAction
  | AppReviewControllerRecordPromptOutcomeAction
  | AppReviewControllerRecordSurveyToastShownAction
  | AppReviewControllerCanShowSurveyToastAction;
