import { SUBSCRIPTION_STATUSES } from './types.js';

export const controllerName = 'SubscriptionController';

/**
 * API cancellation reason values and their client-facing text.
 */
export const CANCELLATION_REASONS = {
  // Costs more than it's worth
  TOO_EXPENSIVE: 'too_expensive',
  // I wasn't using the benefits
  NOT_USING_BENEFITS: 'not_using_benefits',
  // The benefits weren't what I expected
  BENEFITS_NOT_AS_EXPECTED: 'benefits_not_as_expected',
  // Something didn't work
  SOMETHING_DID_NOT_WORK: 'something_did_not_work',
  // Unhappy with support
  UNHAPPY_WITH_SUPPORT: 'unhappy_with_support',
  // I changed my mind
  CHANGED_MIND: 'changed_mind',
  // I subscribed by mistake
  SUBSCRIBED_BY_MISTAKE: 'subscribed_by_mistake',
  // Other
  OTHER: 'other',
} as const;

/**
 * Status of a refund requested when withdrawing from a subscription.
 */
export const REFUND_STATUSES = {
  PENDING: 'pending',
  PROCESSING: 'processing',
  SUCCEEDED: 'succeeded',
  FAILED: 'failed',
} as const;

/**
 * Reasons a subscription cannot be withdrawn with a refund. Only the first
 * failed check is returned by the API.
 */
export const REFUND_INELIGIBLE_REASONS = {
  NOT_ALLOWED: 'REFUND_NOT_ALLOWED',
  ALREADY_REQUESTED: 'REFUND_ALREADY_REQUESTED',
  NO_PAID_INVOICE: 'REFUND_NO_PAID_INVOICE',
  WINDOW_EXPIRED: 'REFUND_WINDOW_EXPIRED',
  LIMIT_REACHED: 'REFUND_LIMIT_REACHED',
} as const;

/**
 * Subscription API error codes that clients react to when withdrawing.
 */
export const SUBSCRIPTION_API_ERROR_CODES = {
  SUBSCRIPTION_REFUND_LIMIT_REACHED: 'E114',
  REFUND_NOT_ALLOWED: 'E700',
  REFUND_ALREADY_REQUESTED: 'E701',
  REFUND_NO_PAID_INVOICE: 'E702',
  REFUND_WINDOW_EXPIRED: 'E703',
  REFUND_LIMIT_REACHED: 'E704',
  REFUND_REQUIRES_IMMEDIATE_CANCEL: 'E705',
  REFUND_AMOUNT_CHANGED: 'E706',
} as const;

export enum SubscriptionControllerErrorMessage {
  UserAlreadySubscribed = `${controllerName} - User is already subscribed`,
  UserNotSubscribed = `${controllerName} - User is not subscribed`,
  SubscriptionProductsEmpty = `${controllerName} - Subscription products array cannot be empty`,
  PaymentTokenAddressAndSymbolRequiredForCrypto = `${controllerName} - Payment token address and symbol are required for crypto payment`,
  PaymentMethodNotCrypto = `${controllerName} - Payment method is not crypto`,
  ProductPriceNotFound = `${controllerName} - Product price not found`,
  SubscriptionNotValidForCryptoApproval = `${controllerName} - Subscription is not valid for crypto approval`,
  CryptoApprovalRequiresShieldApprove = `${controllerName} - Crypto approval is only supported for Shield ERC-20 approve transactions`,
  LinkRewardsFailed = `${controllerName} - Failed to link rewards`,
}

export enum SubscriptionServiceErrorMessage {
  FailedToGetSubscriptions = 'Failed to get subscriptions',
  FailedToGetBenefits = 'Failed to get benefits',
  FailedToGetRefundEligibility = 'Failed to get refund eligibility',
  FailedToCancelSubscription = 'Failed to cancel subscription',
  FailedToUncancelSubscription = 'Failed to uncancel subscription',
  FailedToStartSubscriptionWithCard = 'Failed to start subscription with card',
  FailedToStartSubscriptionWithCrypto = 'Failed to start subscription with crypto',
  InvalidCryptoAuthCombo = 'Crypto subscription requires exactly one of rawTransaction (erc20_approval) or delegationHash (delegation)',
  FailedToUpdatePaymentMethodCard = 'Failed to update payment method card',
  FailedToUpdatePaymentMethodCrypto = 'Failed to update payment method crypto',
  FailedToPayLastInvoice = 'Failed to pay last invoice',
  FailedToReplacePaymentMethod = 'Failed to replace payment method',
  FailedToVerifyPaymentMethod = 'Failed to verify payment method',
  FailedToGetSubscriptionsEligibilities = 'Failed to get subscriptions eligibilities',
  FailedToSubmitUserEvent = 'Failed to submit user event',
  FailedToAssignUserToCohort = 'Failed to assign user to cohort',
  FailedToSubmitSponsorshipIntents = 'Failed to submit sponsorship intents',
  FailedToLinkRewards = 'Failed to link rewards',
  FailedToGetPricing = 'Failed to get pricing',
  FailedToGetBillingPortalUrl = 'Failed to get billing portal url',
}

export enum SubscriptionDelegationServiceErrorMessage {
  InvalidAmount = 'Subscription delegation amount must be a non-negative integer',
  InvalidDecimals = 'Subscription delegation decimals must be a non-negative integer',
  InvalidTrialPeriodDays = 'Subscription delegation trial period days must be a non-negative integer',
  InvalidMinimumFundingCycles = 'Subscription delegation minimum funding cycles must be a positive integer',
  LossyAmountScale = 'Subscription delegation amount cannot be scaled to token decimals without remainder',
  UnsupportedRecurringInterval = 'Unsupported subscription recurring interval',
  UnsupportedProduct = 'Subscription delegation is only supported for Money Account',
  MissingMoneyAccountVaultConfig = 'Money Account vault configuration is missing or invalid',
  DelegationContractsNotFound = 'Subscription delegation contracts were not found for the configured chain',
  PricingConfigurationNotFound = 'Subscription delegation pricing configuration was not found',
  InvalidRecipientAddress = 'Subscription delegation recipient must be a valid 20-byte address',
  InsufficientBalance = 'Money Account balance is insufficient for the subscription funding requirement',
  ChompRejectedDelegation = 'CHOMP rejected the subscription delegation',
  ChompMissingDelegationHash = 'CHOMP verify response did not include a delegation hash',
  ChompDelegationHashMismatch = 'CHOMP verify response delegation hash does not match the locally computed hash',
  ChainMismatch = 'Subscription delegation chain does not match the Money Account chain',
  ReusableDelegationInvalid = 'Reusable subscription delegation is missing or invalid',
  TrialEligibilityChanged = 'Subscription trial eligibility changed after authorization',
  ChompIntentNotActive = 'CHOMP subscription intent is not active',
}

export const DEFAULT_POLLING_INTERVAL = 5 * 60 * 1_000; // 5 minutes

export const ACTIVE_SUBSCRIPTION_STATUSES = [
  SUBSCRIPTION_STATUSES.active,
  SUBSCRIPTION_STATUSES.trialing,
  SUBSCRIPTION_STATUSES.provisional,
] as string[];

export const EXISTING_SUBSCRIPTION_STATUSES = [
  ...ACTIVE_SUBSCRIPTION_STATUSES,
  SUBSCRIPTION_STATUSES.awaitingFunds,
  SUBSCRIPTION_STATUSES.paused,
  SUBSCRIPTION_STATUSES.pastDue,
  SUBSCRIPTION_STATUSES.unpaid,
];

/**
 * ISO 3166-1 alpha-2 country codes eligible for refund (EU 27 + EEA).
 *
 * Used to set `isEligibleForRefund` when starting a subscription.
 */
export const REFUND_ELIGIBLE_COUNTRIES: ReadonlySet<string> = new Set([
  // EU 27
  'AT',
  'BE',
  'BG',
  'HR',
  'CY',
  'CZ',
  'DK',
  'EE',
  'FI',
  'FR',
  'DE',
  'GR',
  'HU',
  'IE',
  'IT',
  'LV',
  'LT',
  'LU',
  'MT',
  'NL',
  'PL',
  'PT',
  'RO',
  'SK',
  'SI',
  'ES',
  'SE',
  // EEA (non-EU)
  'IS',
  'LI',
  'NO',
]);
