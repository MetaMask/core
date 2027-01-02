import { ACTIVE_SUBSCRIPTION_STATUSES } from './constants.js';
import type { SubscriptionControllerState } from './SubscriptionController.js';
import {
  CRYPTO_PAYMENT_ERRORS,
  INVOICE_PAYMENT_STATUSES,
  PAYMENT_TYPES,
  PRODUCT_TYPES,
  SUBSCRIPTION_STATUSES,
} from './types.js';
import type {
  CryptoPaymentError,
  ProductEntitlementFeatureMap,
  ProductType,
  Subscription,
  SubscriptionCryptoPaymentMethod,
} from './types.js';

/**
 * Returns the subscription that includes the given product.
 *
 * @param state - The subscription controller state.
 * @param productType - The product to look up.
 * @returns The subscription, if any.
 */
export function getSubscriptionByProduct(
  state: SubscriptionControllerState,
  productType: ProductType,
): Subscription | undefined {
  return state.subscriptions.find((subscription) =>
    subscription.products.some((product) => product.name === productType),
  );
}

/**
 * Returns whether a crypto subscription is stuck on a charge that a funded
 * Money Account can unblock with `SubscriptionController:retryCryptoCharge`.
 *
 * Mirrors the Subscription API retry rules. Failed invoices only qualify when
 * the failure was `insufficient_balance`; other failures cannot be fixed by a
 * deposit, and retrying them would re-queue the same failing collection.
 *
 * @param subscription - The subscription to check.
 * @returns Whether the charge can be retried.
 */
export function isSubscriptionChargeRetryable(
  subscription: Subscription,
): subscription is Subscription & {
  paymentMethod: Required<SubscriptionCryptoPaymentMethod>;
} {
  const { paymentMethod, lastInvoice, status } = subscription;
  if (paymentMethod.type !== PAYMENT_TYPES.byCrypto || !paymentMethod.crypto) {
    return false;
  }
  const isBalanceFailure =
    lastInvoice?.status === INVOICE_PAYMENT_STATUSES.FAILED &&
    lastInvoice.errorCode === CRYPTO_PAYMENT_ERRORS.INSUFFICIENT_BALANCE;
  // Above the paused return: a later poll re-sends the charge otherwise.
  if (
    lastInvoice?.status === INVOICE_PAYMENT_STATUSES.PROCESSING ||
    (lastInvoice?.status === INVOICE_PAYMENT_STATUSES.FAILED &&
      !isBalanceFailure)
  ) {
    return false;
  }
  if (status === SUBSCRIPTION_STATUSES.paused) {
    return true;
  }
  return (
    isBalanceFailure &&
    (status === SUBSCRIPTION_STATUSES.pastDue ||
      (status === SUBSCRIPTION_STATUSES.active &&
        Boolean(paymentMethod.crypto.error)))
  );
}

function getPaymentExecutionError(
  state: SubscriptionControllerState,
  productType: ProductType,
): CryptoPaymentError | undefined {
  const subscription = getSubscriptionByProduct(state, productType);

  if (
    subscription?.paymentMethod.type !== PAYMENT_TYPES.byCrypto ||
    subscription.lastInvoice?.status !== INVOICE_PAYMENT_STATUSES.FAILED
  ) {
    return undefined;
  }

  return subscription.lastInvoice?.errorCode;
}

/**
 * Returns whether a specific product feature entitlement is enabled.
 *
 * Use this to gate paid UX. Missing products or missing features fail closed
 * (`false`). Combine with `selectIsActiveSubscriber` when that is the
 * product rule; this selector only reads the entitlement boolean.
 *
 * @param state - The subscription controller state.
 * @param productType - The product whose entitlement is queried.
 * @param feature - The feature whose entitlement flag is queried.
 * @returns Whether the feature entitlement is true.
 */
export function selectHasEntitlement<TProduct extends ProductType>(
  state: SubscriptionControllerState,
  productType: TProduct,
  feature: ProductEntitlementFeatureMap[TProduct],
): boolean {
  const entitlements = state.productEntitlements?.[productType]
    ?.entitlements as
    | Record<ProductEntitlementFeatureMap[TProduct], boolean>
    | undefined;

  return Boolean(entitlements?.[feature]);
}

/**
 * Usage availability currently matches entitlement because the server folds
 * metered-cap exhaustion into the entitlement flag. Keeping this selector
 * separate gives consumers a stable API if explicit usage claims are added.
 *
 * @param state - The subscription controller state.
 * @param productType - The product whose usage availability is queried.
 * @param feature - The feature whose usage availability is queried.
 * @returns Whether usage is currently available for the feature.
 */
export function selectIsUsageAvailable<TProduct extends ProductType>(
  state: SubscriptionControllerState,
  productType: TProduct,
  feature: ProductEntitlementFeatureMap[TProduct],
): boolean {
  return selectHasEntitlement(state, productType, feature);
}

/**
 * Returns whether the user has an active subscription for a specific product.
 *
 * Active includes `active`, `trialing`, and `provisional`. Missing products
 * and non-active statuses fail closed (`false`).
 *
 * @param state - The subscription controller state.
 * @param productType - The product to check.
 * @returns Whether the user is an active subscriber for the product.
 */
export function selectIsActiveSubscriber(
  state: SubscriptionControllerState,
  productType: ProductType,
): boolean {
  return state.subscriptions.some(
    (subscription) =>
      ACTIVE_SUBSCRIPTION_STATUSES.includes(subscription.status) &&
      subscription.products.some((product) => product.name === productType),
  );
}

/**
 * Returns whether the product's latest crypto payment failed.
 *
 * The result is based on the latest invoice status. Payment-method setup
 * errors in `paymentMethod.crypto.error` are intentionally not treated as
 * invoice execution failures by this selector.
 *
 * @param state - The subscription controller state.
 * @param productType - The product whose payment state is queried.
 * @returns Whether the latest crypto payment failed.
 */
export function selectIsPaymentFailed(
  state: SubscriptionControllerState,
  productType: ProductType,
): boolean {
  const subscription = getSubscriptionByProduct(state, productType);

  return Boolean(
    subscription?.paymentMethod.type === PAYMENT_TYPES.byCrypto &&
    subscription.lastInvoice?.status === INVOICE_PAYMENT_STATUSES.FAILED,
  );
}

/**
 * Returns the raw Subscription API execution error for the latest crypto
 * payment.
 *
 * @param state - The subscription controller state.
 * @param productType - The product whose payment failure is queried.
 * @returns The raw payment execution error, if present.
 */
export function selectPaymentFailureReason(
  state: SubscriptionControllerState,
  productType: ProductType,
): CryptoPaymentError | undefined {
  return getPaymentExecutionError(state, productType);
}

/**
 * Returns whether the latest payment needs renewal or delegation recovery.
 *
 * The Subscription API signals this through `lastInvoice.errorCode` rather
 * than a derived boolean.
 *
 * @param state - The subscription controller state.
 * @param productType - The product whose renewal state is queried.
 * @returns Whether renewal/recovery can be offered.
 */
export function selectIsRenewalNeeded(
  state: SubscriptionControllerState,
  productType: ProductType,
): boolean {
  const errorCode = getPaymentExecutionError(state, productType);

  return (
    errorCode === CRYPTO_PAYMENT_ERRORS.INSUFFICIENT_BALANCE ||
    errorCode === CRYPTO_PAYMENT_ERRORS.DELEGATION_NOT_FOUND
  );
}

/**
 * Returns whether the delegation has exhausted its allowance.
 *
 * @param state - The subscription controller state.
 * @param productType - The product whose delegation state is queried.
 * @returns Whether the delegation allowance is exhausted.
 */
export function selectIsDelegationExhausted(
  state: SubscriptionControllerState,
  productType: ProductType,
): boolean {
  return (
    getPaymentExecutionError(state, productType) ===
    CRYPTO_PAYMENT_ERRORS.EXCEEDS_DELEGATION_ALLOWANCE
  );
}

/**
 * Returns whether `SubscriptionDelegationService` will retry the stuck Money
 * Account Plus charge once the Money Account covers it.
 *
 * The retry only runs while the wallet is unlocked and signed in. Once the
 * charge is sent, the latest invoice becomes `PROCESSING` and this returns
 * `false`.
 *
 * @param state - The subscription controller state.
 * @returns Whether a Money Account Plus charge retry is pending.
 */
export function selectIsChargeRetryPending(
  state: SubscriptionControllerState,
): boolean {
  const subscription = getSubscriptionByProduct(
    state,
    PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
  );

  return Boolean(subscription && isSubscriptionChargeRetryable(subscription));
}

/**
 * Returns whether a Money Account Plus charge is being retried: either
 * `SubscriptionDelegationService` is sending the charge, or the Subscription
 * API is collecting it (latest invoice `PROCESSING`).
 *
 * @param state - The subscription controller state.
 * @returns Whether a Money Account Plus charge retry is in progress.
 */
export function selectIsChargeRetryInProgress(
  state: SubscriptionControllerState,
): boolean {
  const subscription = getSubscriptionByProduct(
    state,
    PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
  );

  return (
    Boolean(state.isChargeRetryInProgress) ||
    (subscription?.paymentMethod.type === PAYMENT_TYPES.byCrypto &&
      subscription.lastInvoice?.status === INVOICE_PAYMENT_STATUSES.PROCESSING)
  );
}

/**
 * Returns when a refund was requested for the subscription that includes the
 * product. Use it to know that a refund exists, then fetch the details with
 * `SubscriptionController:getSubscriptionRefund`.
 *
 * Checks the current `subscriptions` first, then `lastSubscription`, because a
 * withdrawn (canceled) subscription can move to `lastSubscription`.
 *
 * @param state - The subscription controller state.
 * @param productType - The product to look up.
 * @returns The ISO 8601 request time, or undefined when there is none.
 */
export function selectRefundRequestedAt(
  state: SubscriptionControllerState,
  productType: ProductType,
): string | undefined {
  // A current subscription is authoritative. Do not fall back to
  // `lastSubscription`, or a resubscribe would show the old withdrawal.
  const currentSubscription = getSubscriptionByProduct(state, productType);
  if (currentSubscription) {
    return currentSubscription.refundRequestedAt;
  }

  const { lastSubscription } = state;
  if (
    !lastSubscription?.products.some((product) => product.name === productType)
  ) {
    return undefined;
  }
  return lastSubscription.refundRequestedAt;
}
