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
 * Marks the review prompt as shown in the current session.
 */
export type AppReviewControllerRecordPromptShownAction = {
  type: `AppReviewController:recordPromptShown`;
  handler: AppReviewController['recordPromptShown'];
};

/**
 * Evaluates eligibility without consuming `pendingTrigger` or persisted
 * counters, and claims the in-session slot when eligible.
 *
 * @param onboardingDate - Wallet onboarding timestamp, if known.
 * @returns The eligible prompt payload, or `null`.
 */
export type AppReviewControllerClaimPromptSlotAction = {
  type: `AppReviewController:claimPromptSlot`;
  handler: AppReviewController['claimPromptSlot'];
};

/**
 * Releases the review prompt's in-session slot when the claim was not
 * rendered, so competing prompts are not blocked for the rest of the session.
 */
export type AppReviewControllerReleasePromptSlotAction = {
  type: `AppReviewController:releasePromptSlot`;
  handler: AppReviewController['releasePromptSlot'];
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
export type AppReviewControllerClaimCompetingPromptSlotAction = {
  type: `AppReviewController:claimCompetingPromptSlot`;
  handler: AppReviewController['claimCompetingPromptSlot'];
};

/**
 * Releases a competing prompt's in-session slot when the claim was not
 * rendered. No-op if another owner holds the slot.
 *
 * @param promptId - Identifier of the competing prompt.
 */
export type AppReviewControllerReleaseCompetingPromptSlotAction = {
  type: `AppReviewController:releaseCompetingPromptSlot`;
  handler: AppReviewController['releaseCompetingPromptSlot'];
};

/**
 * Union of all AppReviewController action types.
 */
export type AppReviewControllerMethodActions =
  | AppReviewControllerRecordTriggerAction
  | AppReviewControllerRecordBlockerAction
  | AppReviewControllerRecordPromptShownAction
  | AppReviewControllerClaimPromptSlotAction
  | AppReviewControllerReleasePromptSlotAction
  | AppReviewControllerRecordPromptOutcomeAction
  | AppReviewControllerRecordCompetingPromptShownAction
  | AppReviewControllerClaimCompetingPromptSlotAction
  | AppReviewControllerReleaseCompetingPromptSlotAction;
