import type {
  ChompApiServiceGetDerivedIdentityByAddressAction,
  DerivedIdentityMigration,
} from '@metamask/chomp-api-service';
import type { Messenger } from '@metamask/messenger';
import type {
  BindingMigrationCheckContext,
  BindingMigrationCheckResult,
  BindingMigrationContext,
  BindingMigrationResult,
  BindingMigrator,
  BindingMigratorStatus,
} from '@metamask/money-account-utils';
import type { Hex } from '@metamask/utils';

import type { SubscriptionDelegationServicePrepareDelegationAction } from './subscription-delegation/SubscriptionDelegationService-method-action-types.js';
import type {
  SubscriptionControllerGetPricingAction,
  SubscriptionControllerGetSubscriptionsAction,
  SubscriptionControllerReplacePaymentMethodAction,
} from './SubscriptionController-method-action-types.js';
import type { SubscriptionControllerGetStateAction } from './SubscriptionController.js';
import {
  CRYPTO_AUTH_METHODS,
  PAYMENT_TYPES,
  PRODUCT_TYPES,
  SUBSCRIPTION_STATUSES,
} from './types.js';
import type {
  PricingResponse,
  ProductPrice,
  RecurringInterval,
  Subscription,
  SubscriptionCryptoPaymentMethod,
} from './types.js';

export const MONEY_ACCOUNT_PLUS_PAYER_MIGRATOR_ID = 'money-account-plus-payer';

// Signing the subscription delegation with the MPC Money Account needs a 2FA
// prompt until the MPC Backend pins the `subscription` config of
// `@metamask/money-account-mfa-whitelist`, so this leaves the user time to
// approve it.
const MONEY_ACCOUNT_PLUS_PAYER_MIGRATOR_TIMEOUT_MS = 5 * 60_000;

const NO_ELIGIBLE_SUBSCRIPTION_REASON =
  'The premium migration needs a Money Account Plus subscription that has not ended, paid in crypto by the Money Account or the MPC Money Account';

type AllowedActions =
  | ChompApiServiceGetDerivedIdentityByAddressAction
  | SubscriptionControllerGetPricingAction
  | SubscriptionControllerGetStateAction
  | SubscriptionControllerGetSubscriptionsAction
  | SubscriptionControllerReplacePaymentMethodAction
  | SubscriptionDelegationServicePrepareDelegationAction;

/**
 * The messenger of the migrator from
 * {@link createMoneyAccountPlusPayerMigrator}.
 */
export type MoneyAccountPlusPayerMigratorMessenger = Messenger<
  'MoneyAccountPlusPayerMigrator',
  AllowedActions
>;

type MoneyAccountPlusCryptoPayment = {
  subscription: Subscription;
  cryptoPayment: NonNullable<SubscriptionCryptoPaymentMethod['crypto']>;
};

/**
 * Creates the binding migrator that moves a Money Account Plus subscription
 * that has not ended and was not canceled, paid by the Money Account, to the
 * MPC Money Account, in the `afterLink` phase, before the migration intents
 * are registered, because CHOMP only accepts the intents of a premium
 * migration once the successor holds the premium eligibility. The MPC Money Account signs a new
 * subscription delegation, which also registers its subscription intent, and
 * becomes the payer of the subscription.
 *
 * `SubscriptionController:replacePaymentMethod` takes no idempotency key, so
 * instead of one, `reconcile` reads the payer fresh first and only moves a
 * subscription the Money Account still pays.
 *
 * Before the Money Account is linked, `checkBeforeLink` refuses a premium
 * migration the migrator could not complete, so the Money Account is not
 * frozen.
 *
 * Register it with `MoneyAccountLifecycleController:registerBindingMigrator`
 * before calling `startMigration`. Until then it does nothing.
 *
 * @param args - The arguments.
 * @param args.messenger - The messenger of the migrator.
 * @returns The binding migrator.
 */
export function createMoneyAccountPlusPayerMigrator({
  messenger,
}: {
  messenger: MoneyAccountPlusPayerMigratorMessenger;
}): BindingMigrator {
  return {
    id: MONEY_ACCOUNT_PLUS_PAYER_MIGRATOR_ID,
    phase: 'afterLink',
    timeoutMs: MONEY_ACCOUNT_PLUS_PAYER_MIGRATOR_TIMEOUT_MS,
    reconcile: async (context) => await reconcile(messenger, context),
    getStatus: (context) => getStatus(messenger, context),
    checkBeforeLink: async (context) =>
      await checkBeforeLink(messenger, context),
  };
}

/**
 * CHOMP makes a migration premium when the Money Account has premium
 * eligibility, which any Money Account Plus subscription that has not ended
 * gives, whoever pays for it, except one awaiting funds. A premium migration
 * can only complete once the MPC Money Account pays for a subscription that
 * gives the eligibility, so it is refused unless the Money Account pays for
 * one in crypto. The payer of a canceled subscription cannot be changed, so a
 * premium migration is refused while only a canceled subscription gives the
 * eligibility. Whenever `reconcile` would move a subscription, premium or
 * not, the migration is also refused while Money Account Plus has no price
 * for its interval, as `reconcile` would be blocked once the Money Account
 * is frozen.
 *
 * @param messenger - The messenger of the migrator.
 * @param context - The check context.
 * @returns Whether the migration is allowed.
 */
async function checkBeforeLink(
  messenger: MoneyAccountPlusPayerMigratorMessenger,
  context: BindingMigrationCheckContext,
): Promise<BindingMigrationCheckResult> {
  const subscriptions = await messenger.call(
    'SubscriptionController:getSubscriptions',
  );
  const payment = findMoneyAccountPlusCryptoPayment(
    subscriptions,
    context.previousAddress,
  );
  const isPremium = subscriptions.some(givesPremiumEligibility);
  if (
    isPremium &&
    !(payment && givesPremiumEligibility(payment.subscription))
  ) {
    return {
      status: 'refused',
      reason: getPremiumRefusalReason(subscriptions),
    };
  }
  if (!payment) {
    return { status: 'allowed' };
  }

  const recurringInterval = payment.subscription.interval;
  const price = findMoneyAccountPlusPrice(
    await messenger.call('SubscriptionController:getPricing'),
    recurringInterval,
  );
  return price
    ? { status: 'allowed' }
    : {
        status: 'refused',
        reason: `Money Account Plus has no '${recurringInterval}' price`,
      };
}

/**
 * Moves the subscription when the Money Account pays for it. If CHOMP still
 * reports the subscription intent of the MPC Money Account missing once that
 * account pays, its subscription delegation is prepared again to register the
 * intent. If CHOMP reports it missing and neither account pays, the
 * migration waits for an eligible subscription, as the user can subscribe
 * again. A missing price for the subscription interval needs a fix, so it is
 * blocked.
 *
 * @param messenger - The messenger of the migrator.
 * @param context - The binding migration context.
 * @returns The result of the run.
 */
async function reconcile(
  messenger: MoneyAccountPlusPayerMigratorMessenger,
  context: BindingMigrationContext,
): Promise<BindingMigrationResult> {
  const { previousAddress, currentAddress } = context;
  const subscriptions = await messenger.call(
    'SubscriptionController:getSubscriptions',
  );
  const payment = findMoneyAccountPlusCryptoPayment(
    subscriptions,
    previousAddress,
  );

  if (payment) {
    const { subscription, cryptoPayment } = payment;
    const recurringInterval = subscription.interval;
    const price = findMoneyAccountPlusPrice(
      await messenger.call('SubscriptionController:getPricing'),
      recurringInterval,
    );
    if (!price) {
      return {
        status: 'blocked',
        reason: `Money Account Plus has no '${recurringInterval}' price`,
      };
    }
    const delegationHash = await prepareSubscriptionDelegation(
      messenger,
      currentAddress,
      subscription,
    );
    await messenger.call('SubscriptionController:replacePaymentMethod', {
      subscriptionId: subscription.id,
      type: PAYMENT_TYPES.byCrypto,
      crypto: {
        authMethod: CRYPTO_AUTH_METHODS.DELEGATION,
        chainId: cryptoPayment.chainId,
        payerAddress: currentAddress,
        tokenSymbol: cryptoPayment.tokenSymbol,
        recurringInterval,
        delegationHash,
      },
    });
    return { status: 'completed' };
  }

  const response = await messenger.call(
    'ChompApiService:getDerivedIdentityByAddress',
    previousAddress,
  );
  const isIntentMissing = isSubscriptionIntentMissing(
    response?.identity.migration,
  );

  const currentPayment = findMoneyAccountPlusCryptoPayment(
    subscriptions,
    currentAddress,
  );
  if (currentPayment) {
    if (isIntentMissing) {
      await prepareSubscriptionDelegation(
        messenger,
        currentAddress,
        currentPayment.subscription,
      );
    }
    return { status: 'completed' };
  }

  return isIntentMissing
    ? { status: 'pending', reason: NO_ELIGIBLE_SUBSCRIPTION_REASON }
    : { status: 'not_required' };
}

/**
 * Reads the status from `SubscriptionController`'s state and the migration
 * recorded in the context, without calling any backend. The migrator is
 * only completed once the MPC Money Account pays and CHOMP no longer reports
 * its subscription intent missing. While the Money Account pays, it is
 * pending, even after the migration, as only `reconcile` reads the pricing
 * fresh to tell whether it is blocked. When CHOMP reports the intent missing
 * and neither account pays, the status is `unknown`, as the cached
 * subscriptions may not have been fetched yet. It is also `unknown` while the
 * Money Account migrates without a recorded migration, as whether the
 * migration is premium is not known yet.
 *
 * @param messenger - The messenger of the migrator.
 * @param context - The binding migration context.
 * @returns The status.
 */
function getStatus(
  messenger: MoneyAccountPlusPayerMigratorMessenger,
  context: BindingMigrationContext,
): BindingMigratorStatus {
  const { previousAddress, currentAddress, identityStatus, migration } =
    context;
  const { subscriptions } = messenger.call('SubscriptionController:getState');
  if (findMoneyAccountPlusCryptoPayment(subscriptions, previousAddress)) {
    return { status: 'pending' };
  }

  if (identityStatus === 'MIGRATING' && !migration) {
    return { status: 'unknown' };
  }
  const isIntentMissing = isSubscriptionIntentMissing(migration);
  if (findMoneyAccountPlusCryptoPayment(subscriptions, currentAddress)) {
    return { status: isIntentMissing ? 'pending' : 'completed' };
  }
  return { status: isIntentMissing ? 'unknown' : 'not_required' };
}

/**
 * Finds a Money Account Plus subscription the migrator can move that an
 * address pays for in crypto, preferring one that gives premium eligibility,
 * so the result does not depend on the order of the subscriptions.
 *
 * @param subscriptions - The subscriptions.
 * @param payerAddress - The lowercase address of the payer.
 * @returns The subscription and its crypto payment, if any.
 */
function findMoneyAccountPlusCryptoPayment(
  subscriptions: Subscription[],
  payerAddress: Hex,
): MoneyAccountPlusCryptoPayment | undefined {
  const payments = subscriptions.flatMap((subscription) => {
    const { paymentMethod } = subscription;
    return isMovableMoneyAccountPlusSubscription(subscription) &&
      paymentMethod.type === PAYMENT_TYPES.byCrypto &&
      paymentMethod.crypto?.payerAddress.toLowerCase() === payerAddress
      ? [{ subscription, cryptoPayment: paymentMethod.crypto }]
      : [];
  });
  return (
    payments.find(({ subscription }) =>
      givesPremiumEligibility(subscription),
    ) ?? payments[0]
  );
}

/**
 * Explains why a premium migration is refused when the Money Account pays
 * in crypto for no subscription that gives premium eligibility.
 *
 * @param subscriptions - The subscriptions.
 * @returns The reason.
 */
function getPremiumRefusalReason(subscriptions: Subscription[]): string {
  const subscription = subscriptions.find(
    (entry) =>
      givesPremiumEligibility(entry) &&
      isMovableMoneyAccountPlusSubscription(entry),
  );
  if (!subscription) {
    return 'Money Account Plus was canceled, and the payer of a canceled subscription cannot be changed until its paid period is over';
  }
  const payer =
    subscription.paymentMethod.type === PAYMENT_TYPES.byCrypto
      ? 'another account'
      : 'card';
  return `Money Account Plus is paid by ${payer}, and the migration can only move a payment in crypto from the Money Account`;
}

/**
 * A Money Account Plus subscription that has not ended: any but one that
 * expired before its first payment, or was canceled and its paid period is
 * over.
 *
 * @param subscription - The subscription.
 * @returns Whether it is a Money Account Plus subscription that has not ended.
 */
function isMoneyAccountPlusSubscription(subscription: Subscription): boolean {
  const { status, currentPeriodEnd, products } = subscription;
  const hasEnded =
    status === SUBSCRIPTION_STATUSES.incompleteExpired ||
    (status === SUBSCRIPTION_STATUSES.canceled &&
      Date.parse(currentPeriodEnd) <= Date.now());
  return (
    !hasEnded &&
    products.some(
      (product) => product.name === PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
    )
  );
}

/**
 * A Money Account Plus subscription that has not ended and whose payer can
 * be changed, which is any but a canceled one.
 *
 * @param subscription - The subscription.
 * @returns Whether the migrator can move the subscription.
 */
function isMovableMoneyAccountPlusSubscription(
  subscription: Subscription,
): boolean {
  return (
    isMoneyAccountPlusSubscription(subscription) &&
    subscription.status !== SUBSCRIPTION_STATUSES.canceled
  );
}

/**
 * A Money Account Plus subscription that gives premium eligibility, whoever
 * pays for it: one that has not ended and is not awaiting funds.
 *
 * @param subscription - The subscription.
 * @returns Whether the subscription gives premium eligibility.
 */
function givesPremiumEligibility(subscription: Subscription): boolean {
  return (
    isMoneyAccountPlusSubscription(subscription) &&
    subscription.status !== SUBSCRIPTION_STATUSES.awaitingFunds
  );
}

function isSubscriptionIntentMissing(
  migration: DerivedIdentityMigration | null | undefined,
): boolean {
  return (
    migration?.steps.some(
      ({ step, completed }) =>
        step === 'SUCCESSOR_SUBSCRIPTION_INTENT' && !completed,
    ) ?? false
  );
}

async function prepareSubscriptionDelegation(
  messenger: MoneyAccountPlusPayerMigratorMessenger,
  payerAddress: Hex,
  subscription: Subscription,
): Promise<Hex> {
  const { delegationHash } = await messenger.call(
    'SubscriptionDelegationService:prepareDelegation',
    {
      product: PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
      recurringInterval: subscription.interval,
      payerAddress,
      isTrialRequested: (subscription.trialPeriodDays ?? 0) > 0,
    },
  );
  return delegationHash;
}

function findMoneyAccountPlusPrice(
  pricing: PricingResponse,
  recurringInterval: RecurringInterval,
): ProductPrice | undefined {
  return pricing.products
    .find((product) => product.name === PRODUCT_TYPES.MONEY_ACCOUNT_PLUS)
    ?.prices.find((entry) => entry.interval === recurringInterval);
}
