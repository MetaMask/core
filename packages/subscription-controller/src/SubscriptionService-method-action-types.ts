/**
 * This file is auto generated.
 * Do not edit manually.
 */

import type { SubscriptionService } from './SubscriptionService.js';

/**
 * Fetches the user's subscriptions.
 *
 * @returns The subscriptions response.
 */
export type SubscriptionServiceGetSubscriptionsAction = {
  type: `SubscriptionService:getSubscriptions`;
  handler: SubscriptionService['getSubscriptions'];
};

/**
 * Fetches the user's subscription benefits.
 *
 * @returns The benefits response.
 */
export type SubscriptionServiceGetBenefitsAction = {
  type: `SubscriptionService:getBenefits`;
  handler: SubscriptionService['getBenefits'];
};

/**
 * Previews whether a subscription can be withdrawn with a refund, and for
 * how much. The API writes nothing.
 *
 * @param params - The refund eligibility request.
 * @param params.subscriptionId - The subscription ID to check.
 * @returns The refund eligibility preview.
 */
export type SubscriptionServiceGetRefundEligibilityAction = {
  type: `SubscriptionService:getRefundEligibility`;
  handler: SubscriptionService['getRefundEligibility'];
};

/**
 * Gets the latest refund details of a subscription, read fresh by the API.
 *
 * @param params - The refund request.
 * @param params.subscriptionId - The subscription ID of the refund.
 * @returns The refund details.
 */
export type SubscriptionServiceGetSubscriptionRefundAction = {
  type: `SubscriptionService:getSubscriptionRefund`;
  handler: SubscriptionService['getSubscriptionRefund'];
};

/**
 * Cancels a subscription.
 *
 * @param params - The cancel subscription request.
 * @returns The updated subscription.
 */
export type SubscriptionServiceCancelSubscriptionAction = {
  type: `SubscriptionService:cancelSubscription`;
  handler: SubscriptionService['cancelSubscription'];
};

/**
 * Reverses a pending subscription cancellation.
 *
 * @param params - The uncancel subscription request.
 * @param params.subscriptionId - The subscription ID to uncancel.
 * @returns The updated subscription.
 */
export type SubscriptionServiceUnCancelSubscriptionAction = {
  type: `SubscriptionService:unCancelSubscription`;
  handler: SubscriptionService['unCancelSubscription'];
};

/**
 * Starts a card-paid subscription checkout session for the requested products
 * (e.g. Shield or Money Account Plus).
 *
 * @param request - The start subscription request.
 * @returns The checkout session response.
 */
export type SubscriptionServiceStartSubscriptionWithCardAction = {
  type: `SubscriptionService:startSubscriptionWithCard`;
  handler: SubscriptionService['startSubscriptionWithCard'];
};

/**
 * Starts a subscription with a crypto payment method.
 *
 * @param request - The start crypto subscription request.
 * @returns The created subscription. Unlike card checkout, the Subscription
 * API creates the subscription immediately and returns it in full.
 * @throws If `products` is empty.
 * @throws If the request does not use exactly one of `rawTransaction`
 * (ERC-20 approval) or `delegationHash` (delegation).
 */
export type SubscriptionServiceStartSubscriptionWithCryptoAction = {
  type: `SubscriptionService:startSubscriptionWithCrypto`;
  handler: SubscriptionService['startSubscriptionWithCrypto'];
};

/**
 * Replaces a subscription's crypto payment method.
 *
 * @param request - The replace payment method request.
 * @returns The updated subscription.
 */
export type SubscriptionServiceReplacePaymentMethodAction = {
  type: `SubscriptionService:replacePaymentMethod`;
  handler: SubscriptionService['replacePaymentMethod'];
};

/**
 * Updates a subscription's card payment method.
 *
 * @param request - The update payment method request.
 * @returns The redirect URL response.
 */
export type SubscriptionServiceUpdatePaymentMethodCardAction = {
  type: `SubscriptionService:updatePaymentMethodCard`;
  handler: SubscriptionService['updatePaymentMethodCard'];
};

/**
 * Updates a subscription's crypto payment method.
 *
 * @param request - The update payment method request.
 */
export type SubscriptionServiceUpdatePaymentMethodCryptoAction = {
  type: `SubscriptionService:updatePaymentMethodCrypto`;
  handler: SubscriptionService['updatePaymentMethodCrypto'];
};

/**
 * Pays a running subscription's last invoice with its stored crypto payment
 * method.
 *
 * @param params - The pay last invoice request.
 * @param params.subscriptionId - The subscription ID.
 * @returns The updated subscription.
 */
export type SubscriptionServicePayLastInvoiceAction = {
  type: `SubscriptionService:payLastInvoice`;
  handler: SubscriptionService['payLastInvoice'];
};

/**
 * Verifies a paused subscription's stored crypto payment method, which
 * charges it and resumes the subscription.
 *
 * @param params - The verify payment method request.
 * @param params.subscriptionId - The subscription ID.
 * @returns The updated subscription.
 */
export type SubscriptionServiceVerifyPaymentMethodAction = {
  type: `SubscriptionService:verifyPaymentMethod`;
  handler: SubscriptionService['verifyPaymentMethod'];
};

/**
 * Get the eligibility for a shield subscription.
 *
 * @param request - Optional request object containing user balance category to check cohort eligibility
 * @returns The eligibility for a shield subscription
 */
export type SubscriptionServiceGetSubscriptionsEligibilitiesAction = {
  type: `SubscriptionService:getSubscriptionsEligibilities`;
  handler: SubscriptionService['getSubscriptionsEligibilities'];
};

/**
 * Submit a user event. (e.g. shield modal viewed)
 *
 * @param request - Request object containing the event to submit.
 * @example { event: SubscriptionUserEvent.ShieldEntryModalViewed, cohort: 'post_tx' }
 */
export type SubscriptionServiceSubmitUserEventAction = {
  type: `SubscriptionService:submitUserEvent`;
  handler: SubscriptionService['submitUserEvent'];
};

/**
 * Assign user to a cohort.
 *
 * @param request - Request object containing the cohort to assign the user to.
 * @example { cohort: 'post_tx' }
 */
export type SubscriptionServiceAssignUserToCohortAction = {
  type: `SubscriptionService:assignUserToCohort`;
  handler: SubscriptionService['assignUserToCohort'];
};

/**
 * Submit sponsorship intents to the Subscription Service backend.
 *
 * This is intended to be used together with the crypto subscription flow.
 * When the user has enabled the smart transaction feature, we will sponsor the gas fees for the subscription approval transaction.
 *
 * @param request - Request object containing the address and products.
 * @example { address: '0x1234567890123456789012345678901234567890', products: [ProductType.Shield] }
 */
export type SubscriptionServiceSubmitSponsorshipIntentsAction = {
  type: `SubscriptionService:submitSponsorshipIntents`;
  handler: SubscriptionService['submitSponsorshipIntents'];
};

/**
 * Link rewards to a subscription.
 *
 * @param request - Request object containing the reward account ID.
 * @example { rewardAccountId: 'eip155:1:0x1234567890123456789012345678901234567890' }
 * @returns The response from the API.
 */
export type SubscriptionServiceLinkRewardsAction = {
  type: `SubscriptionService:linkRewards`;
  handler: SubscriptionService['linkRewards'];
};

/**
 * Fetches subscription pricing information.
 *
 * @returns The pricing response.
 */
export type SubscriptionServiceGetPricingAction = {
  type: `SubscriptionService:getPricing`;
  handler: SubscriptionService['getPricing'];
};

/**
 * Fetches the billing portal URL.
 *
 * @returns The billing portal response.
 */
export type SubscriptionServiceGetBillingPortalUrlAction = {
  type: `SubscriptionService:getBillingPortalUrl`;
  handler: SubscriptionService['getBillingPortalUrl'];
};

/**
 * Union of all SubscriptionService action types.
 */
export type SubscriptionServiceMethodActions =
  | SubscriptionServiceGetSubscriptionsAction
  | SubscriptionServiceGetBenefitsAction
  | SubscriptionServiceGetRefundEligibilityAction
  | SubscriptionServiceGetSubscriptionRefundAction
  | SubscriptionServiceCancelSubscriptionAction
  | SubscriptionServiceUnCancelSubscriptionAction
  | SubscriptionServiceStartSubscriptionWithCardAction
  | SubscriptionServiceStartSubscriptionWithCryptoAction
  | SubscriptionServiceReplacePaymentMethodAction
  | SubscriptionServiceUpdatePaymentMethodCardAction
  | SubscriptionServiceUpdatePaymentMethodCryptoAction
  | SubscriptionServicePayLastInvoiceAction
  | SubscriptionServiceVerifyPaymentMethodAction
  | SubscriptionServiceGetSubscriptionsEligibilitiesAction
  | SubscriptionServiceSubmitUserEventAction
  | SubscriptionServiceAssignUserToCohortAction
  | SubscriptionServiceSubmitSponsorshipIntentsAction
  | SubscriptionServiceLinkRewardsAction
  | SubscriptionServiceGetPricingAction
  | SubscriptionServiceGetBillingPortalUrlAction;
