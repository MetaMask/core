/**
 * This file is auto generated.
 * Do not edit manually.
 */

import type { SubscriptionController } from './SubscriptionController.js';

/**
 * Gets the pricing information from the subscription service.
 *
 * @returns The pricing information.
 */
export type SubscriptionControllerGetPricingAction = {
  type: `SubscriptionController:getPricing`;
  handler: SubscriptionController['getPricing'];
};

export type SubscriptionControllerGetSubscriptionsAction = {
  type: `SubscriptionController:getSubscriptions`;
  handler: SubscriptionController['getSubscriptions'];
};

/**
 * Gets and stores the user's subscription benefits.
 *
 * An ineligible response is a normal result. Persisted benefits are cleared
 * and the response is returned so callers can branch on `eligible`. That
 * includes a provisional subscription whose benefits are not ready yet,
 * which is distinct from having no active Money Account Plus subscription.
 *
 * @returns The benefits response, including when `eligible` is false.
 * @throws If the user is not an active Money Account Plus subscriber.
 */
export type SubscriptionControllerGetBenefitsAction = {
  type: `SubscriptionController:getBenefits`;
  handler: SubscriptionController['getBenefits'];
};

/**
 * Get the subscription by product.
 *
 * @param productType - The product type.
 * @returns The subscription.
 */
export type SubscriptionControllerGetSubscriptionByProductAction = {
  type: `SubscriptionController:getSubscriptionByProduct`;
  handler: SubscriptionController['getSubscriptionByProduct'];
};

/**
 * Whether the user is eligible to start a trial for the given product.
 *
 * Shield is eligible when the user has not trialed Shield before.
 * Money Account Plus is eligible when the user has not trialed it before
 * and is authenticated with social login. Only an unlocked wallet can
 * subscribe, so `SeedlessOnboardingController:getIsUserAuthenticated` is a
 * sufficient social-login check.
 *
 * @param productType - The product to check.
 * @returns Whether the user is eligible for a trial.
 */
export type SubscriptionControllerIsUserEligibleForTrialAction = {
  type: `SubscriptionController:isUserEligibleForTrial`;
  handler: SubscriptionController['isUserEligibleForTrial'];
};

/**
 * Get the subscriptions eligibilities.
 *
 * @param request - Optional request object containing user balance to check cohort eligibility.
 * @returns The subscriptions eligibilities.
 */
export type SubscriptionControllerGetSubscriptionsEligibilitiesAction = {
  type: `SubscriptionController:getSubscriptionsEligibilities`;
  handler: SubscriptionController['getSubscriptionsEligibilities'];
};

/**
 * Previews whether a subscription can be withdrawn with a refund, and for
 * how much. The result is not stored in state.
 *
 * @param request - The refund eligibility request.
 * @param request.subscriptionId - The subscription ID to check.
 * @returns The refund eligibility preview.
 * @throws If the user does not own the subscription.
 */
export type SubscriptionControllerGetRefundEligibilityAction = {
  type: `SubscriptionController:getRefundEligibility`;
  handler: SubscriptionController['getRefundEligibility'];
};

/**
 * Gets the latest refund details of a subscription. The result is not
 * stored in state, because the status changes and the file URL expires.
 *
 * @param request - The refund request.
 * @param request.subscriptionId - The subscription ID of the refund.
 * @returns The refund details.
 * @throws If the user does not own the subscription.
 */
export type SubscriptionControllerGetSubscriptionRefundAction = {
  type: `SubscriptionController:getSubscriptionRefund`;
  handler: SubscriptionController['getSubscriptionRefund'];
};

export type SubscriptionControllerCancelSubscriptionAction = {
  type: `SubscriptionController:cancelSubscription`;
  handler: SubscriptionController['cancelSubscription'];
};

export type SubscriptionControllerUnCancelSubscriptionAction = {
  type: `SubscriptionController:unCancelSubscription`;
  handler: SubscriptionController['unCancelSubscription'];
};

/**
 * Starts a card-paid subscription checkout session for the requested products
 * (e.g. Shield or Money Account Plus).
 *
 * `isTrialRequested` on the request is ignored and overwritten from
 * `isUserEligibleForTrial` and `trialPeriodDays > 0`. Shield is eligible
 * when it has not been trialed. Money Account Plus is eligible when it has
 * not been trialed and the user is authenticated with social login.
 *
 * `isEligibleForRefund` is sent as provided. When omitted, it is resolved
 * from geolocation (EU/EEA), or `false` if the lookup fails.
 *
 * @param request - The start subscription request.
 * @returns The checkout session response.
 */
export type SubscriptionControllerStartSubscriptionWithCardAction = {
  type: `SubscriptionController:startSubscriptionWithCard`;
  handler: SubscriptionController['startSubscriptionWithCard'];
};

/**
 * Starts a crypto-paid subscription for the requested products
 * (e.g. Shield or Money Account Plus). Unlike card checkout, this
 * creates the subscription immediately, so local state is refreshed
 * afterwards.
 *
 * `isTrialRequested` on the request is ignored and overwritten from
 * `isUserEligibleForTrial` and `trialPeriodDays > 0`. Shield is eligible
 * when it has not been trialed. Money Account Plus is eligible when it has
 * not been trialed and the user is authenticated with social login.
 *
 * `isEligibleForRefund` is sent as provided. When omitted, it is resolved
 * from geolocation (EU/EEA), or `false` if the lookup fails.
 *
 * @param request - The start crypto subscription request.
 * @returns The start crypto subscription response.
 * @throws If `products` is empty.
 */
export type SubscriptionControllerStartSubscriptionWithCryptoAction = {
  type: `SubscriptionController:startSubscriptionWithCrypto`;
  handler: SubscriptionController['startSubscriptionWithCrypto'];
};

/**
 * Submits a Shield ERC-20 crypto approval transaction to start or update a
 * crypto subscription.
 *
 * This handler is Shield / `TransactionType.shieldSubscriptionApprove` only.
 * Delegation-based products (e.g. Money Account) must call
 * `startSubscriptionWithCrypto` instead.
 *
 * @param request - The crypto approval request.
 * @param request.productType - The subscription product. Typed as
 * `typeof PRODUCT_TYPES.SHIELD` only at the moment (future might support more
 * product).
 * @param request.txMeta - The transaction metadata. Must have type
 * `TransactionType.shieldSubscriptionApprove`.
 * @param request.isSponsored - Whether the transaction is sponsored.
 * @param request.rewardAccountId - The account ID of the reward subscription
 * to link.
 * @throws If `productType` is not Shield or `txMeta.type` is not
 * `shieldSubscriptionApprove`.
 * @returns void
 */
export type SubscriptionControllerSubmitSubscriptionCryptoApprovalAction = {
  type: `SubscriptionController:submitSubscriptionCryptoApproval`;
  handler: SubscriptionController['submitSubscriptionCryptoApproval'];
};

/**
 * Get transaction params to create crypto approve transaction for subscription payment
 *
 * @param request - The request object
 * @param request.chainId - The chain ID
 * @param request.tokenAddress - The address of the token
 * @param request.productType - The product type
 * @param request.interval - The interval
 * @returns The crypto approve transaction params
 */
export type SubscriptionControllerGetCryptoApproveTransactionParamsAction = {
  type: `SubscriptionController:getCryptoApproveTransactionParams`;
  handler: SubscriptionController['getCryptoApproveTransactionParams'];
};

export type SubscriptionControllerUpdatePaymentMethodAction = {
  type: `SubscriptionController:updatePaymentMethod`;
  handler: SubscriptionController['updatePaymentMethod'];
};

/**
 * Replaces a subscription's crypto payment method, then refreshes the
 * subscriptions and the access token.
 *
 * @param request - The replace payment method request.
 * @returns The updated subscription.
 */
export type SubscriptionControllerReplacePaymentMethodAction = {
  type: `SubscriptionController:replacePaymentMethod`;
  handler: SubscriptionController['replacePaymentMethod'];
};

/**
 * Retries a failed crypto charge with the stored payment method: verifies
 * the payment method of a paused subscription, otherwise pays the last
 * invoice. The charged subscription from the response replaces the one in
 * the refreshed subscriptions.
 *
 * @param request - The retry request.
 * @param request.subscriptionId - The subscription to retry.
 * @returns The refreshed subscriptions.
 */
export type SubscriptionControllerRetryCryptoChargeAction = {
  type: `SubscriptionController:retryCryptoCharge`;
  handler: SubscriptionController['retryCryptoCharge'];
};

/**
 * Gets the billing portal URL.
 *
 * @returns The billing portal URL
 */
export type SubscriptionControllerGetBillingPortalUrlAction = {
  type: `SubscriptionController:getBillingPortalUrl`;
  handler: SubscriptionController['getBillingPortalUrl'];
};

/**
 * Cache the last selected payment method for a specific product.
 *
 * @param request - The request object.
 * @param request.product - The product to cache the payment method for.
 * @param request.paymentMethod - The payment method to cache.
 * @param request.paymentMethod.type - The type of the payment method.
 * @param request.paymentMethod.paymentTokenAddress - The payment token address.
 * @param request.paymentMethod.plan - The plan of the payment method.
 */
export type SubscriptionControllerCacheLastSelectedPaymentMethodAction = {
  type: `SubscriptionController:cacheLastSelectedPaymentMethod`;
  handler: SubscriptionController['cacheLastSelectedPaymentMethod'];
};

/**
 * Clear the last selected payment method for a specific product.
 *
 * @param product - The product to clear the payment method for.
 */
export type SubscriptionControllerClearLastSelectedPaymentMethodAction = {
  type: `SubscriptionController:clearLastSelectedPaymentMethod`;
  handler: SubscriptionController['clearLastSelectedPaymentMethod'];
};

/**
 * Sets whether `SubscriptionDelegationService` is retrying a stuck Money
 * Account Plus charge.
 *
 * @param isChargeRetryInProgress - Whether the charge retry is in progress.
 */
export type SubscriptionControllerSetChargeRetryInProgressAction = {
  type: `SubscriptionController:setChargeRetryInProgress`;
  handler: SubscriptionController['setChargeRetryInProgress'];
};

/**
 * Submit sponsorship intents to the Subscription Service backend.
 *
 * This is intended to be used together with the crypto subscription flow.
 * When the user has enabled the smart transaction feature, we will sponsor the gas fees for the subscription approval transaction.
 *
 * @param request - Request object containing the address and products.
 * @example {
 * address: '0x1234567890123456789012345678901234567890',
 * products: [ProductType.Shield],
 * recurringInterval: RecurringInterval.Month,
 * billingCycles: 1,
 * }
 * @returns resolves to true if the sponsorship is supported and intents were submitted successfully, false if the chain does not support sponsorship or the user has already trialed
 * @throws If the crypto payment method or chain is missing from pricing
 */
export type SubscriptionControllerSubmitSponsorshipIntentsAction = {
  type: `SubscriptionController:submitSponsorshipIntents`;
  handler: SubscriptionController['submitSponsorshipIntents'];
};

/**
 * Submit a user event from the UI. (e.g. shield modal viewed)
 *
 * @param request - Request object containing the event to submit.
 * @example { event: SubscriptionUserEvent.ShieldEntryModalViewed, cohort: 'post_tx' }
 */
export type SubscriptionControllerSubmitUserEventAction = {
  type: `SubscriptionController:submitUserEvent`;
  handler: SubscriptionController['submitUserEvent'];
};

/**
 * Assign user to a cohort.
 *
 * @param request - Request object containing the cohort to assign the user to.
 * @example { cohort: 'post_tx' }
 */
export type SubscriptionControllerAssignUserToCohortAction = {
  type: `SubscriptionController:assignUserToCohort`;
  handler: SubscriptionController['assignUserToCohort'];
};

/**
 * Link rewards to a subscription.
 *
 * @param request - Request object containing the reward subscription ID.
 * @param request.subscriptionId - The ID of the subscription to link rewards to.
 * @param request.rewardAccountId - The account ID of the reward subscription to link to the subscription.
 * @example { subscriptionId: '1234567890', rewardAccountId: 'eip155:1:0x1234567890123456789012345678901234567890' }
 * @returns Resolves when the rewards are linked successfully.
 */
export type SubscriptionControllerLinkRewardsAction = {
  type: `SubscriptionController:linkRewards`;
  handler: SubscriptionController['linkRewards'];
};

/**
 * Calculate token approve amount from price info
 *
 * @param price - The price info
 * @param tokenPaymentInfo - The token price info
 * @returns The token approve amount
 */
export type SubscriptionControllerGetTokenApproveAmountAction = {
  type: `SubscriptionController:getTokenApproveAmount`;
  handler: SubscriptionController['getTokenApproveAmount'];
};

/**
 * Calculate token minimum balance amount from price info
 *
 * @param price - The price info
 * @param tokenPaymentInfo - The token price info
 * @returns The token balance amount
 */
export type SubscriptionControllerGetTokenMinimumBalanceAmountAction = {
  type: `SubscriptionController:getTokenMinimumBalanceAmount`;
  handler: SubscriptionController['getTokenMinimumBalanceAmount'];
};

/**
 * Clears the subscription state and resets to default values.
 */
export type SubscriptionControllerClearStateAction = {
  type: `SubscriptionController:clearState`;
  handler: SubscriptionController['clearState'];
};

/**
 * Triggers an access token refresh.
 */
export type SubscriptionControllerTriggerAccessTokenRefreshAction = {
  type: `SubscriptionController:triggerAccessTokenRefresh`;
  handler: SubscriptionController['triggerAccessTokenRefresh'];
};

export type SubscriptionControllerStartPollingAction = {
  type: `SubscriptionController:startPolling`;
  handler: SubscriptionController['startPolling'];
};

export type SubscriptionControllerStopPollingByPollingTokenAction = {
  type: `SubscriptionController:stopPollingByPollingToken`;
  handler: SubscriptionController['stopPollingByPollingToken'];
};

export type SubscriptionControllerStopAllPollingAction = {
  type: `SubscriptionController:stopAllPolling`;
  handler: SubscriptionController['stopAllPolling'];
};

/**
 * Union of all SubscriptionController action types.
 */
export type SubscriptionControllerMethodActions =
  | SubscriptionControllerGetPricingAction
  | SubscriptionControllerGetSubscriptionsAction
  | SubscriptionControllerGetBenefitsAction
  | SubscriptionControllerGetSubscriptionByProductAction
  | SubscriptionControllerIsUserEligibleForTrialAction
  | SubscriptionControllerGetSubscriptionsEligibilitiesAction
  | SubscriptionControllerGetRefundEligibilityAction
  | SubscriptionControllerGetSubscriptionRefundAction
  | SubscriptionControllerCancelSubscriptionAction
  | SubscriptionControllerUnCancelSubscriptionAction
  | SubscriptionControllerStartSubscriptionWithCardAction
  | SubscriptionControllerStartSubscriptionWithCryptoAction
  | SubscriptionControllerSubmitSubscriptionCryptoApprovalAction
  | SubscriptionControllerGetCryptoApproveTransactionParamsAction
  | SubscriptionControllerUpdatePaymentMethodAction
  | SubscriptionControllerReplacePaymentMethodAction
  | SubscriptionControllerRetryCryptoChargeAction
  | SubscriptionControllerGetBillingPortalUrlAction
  | SubscriptionControllerCacheLastSelectedPaymentMethodAction
  | SubscriptionControllerClearLastSelectedPaymentMethodAction
  | SubscriptionControllerSetChargeRetryInProgressAction
  | SubscriptionControllerSubmitSponsorshipIntentsAction
  | SubscriptionControllerSubmitUserEventAction
  | SubscriptionControllerAssignUserToCohortAction
  | SubscriptionControllerLinkRewardsAction
  | SubscriptionControllerGetTokenApproveAmountAction
  | SubscriptionControllerGetTokenMinimumBalanceAmountAction
  | SubscriptionControllerClearStateAction
  | SubscriptionControllerTriggerAccessTokenRefreshAction
  | SubscriptionControllerStartPollingAction
  | SubscriptionControllerStopPollingByPollingTokenAction
  | SubscriptionControllerStopAllPollingAction;
