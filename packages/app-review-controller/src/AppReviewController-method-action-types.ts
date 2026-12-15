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
 * Evaluates eligibility without consuming `pendingTrigger` or persisted
 * counters, and claims the in-session slot when eligible.
 *
 * @param onboardingDate - Wallet onboarding timestamp, if known.
 * @returns The eligible prompt payload, or `null`.
 */
export type AppReviewControllerGetEligiblePromptAction = {
  type: `AppReviewController:getEligiblePrompt`;
  handler: AppReviewController['getEligiblePrompt'];
};

/**
 * Marks the review prompt as shown in the current session.
 */
export type AppReviewControllerRecordPromptShownAction = {
  type: `AppReviewController:recordPromptShown`;
  handler: AppReviewController['recordPromptShown'];
};

/**
 * Records the user's outcome, consumes `pendingTrigger`, and updates
 * `shownCount` and `lastShownAt`.
 *
 * @param outcome - Whether the user rated or dismissed the prompt.
 */
export type AppReviewControllerRecordPromptOutcomeAction = {
  type: `AppReviewController:recordPromptOutcome`;
  handler: AppReviewController['recordPromptOutcome'];
};

/**
 * Marks a registered competing prompt as shown in the current session.
 *
 * @param promptId - Identifier of the competing prompt.
 */
export type AppReviewControllerRecordCompetingPromptShownAction = {
  type: `AppReviewController:recordCompetingPromptShown`;
  handler: AppReviewController['recordCompetingPromptShown'];
};

/**
 * Checks mutual exclusion for a registered competing prompt and claims the
 * in-session slot when allowed. Unregistered IDs return `true` without
 * claiming the slot.
 *
 * @param promptId - Identifier of the competing prompt.
 * @returns `true` if the competing prompt may show.
 */
export type AppReviewControllerCanShowCompetingPromptAction = {
  type: `AppReviewController:canShowCompetingPrompt`;
  handler: AppReviewController['canShowCompetingPrompt'];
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
  | AppReviewControllerRecordCompetingPromptShownAction
  | AppReviewControllerCanShowCompetingPromptAction;
