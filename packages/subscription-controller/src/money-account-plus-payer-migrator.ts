import type {
  ChompApiServiceGetDerivedIdentityByAddressAction,
  DerivedIdentityMigration,
} from '@metamask/chomp-api-service';
import type { Messenger } from '@metamask/messenger';
import type {
  BindingMigrationContext,
  BindingMigrationResult,
  BindingMigrator,
  BindingMigratorStatus,
} from '@metamask/money-account-lifecycle-controller';
import type { Hex } from '@metamask/utils';

import type { SubscriptionDelegationServicePrepareDelegationAction } from './subscription-delegation/SubscriptionDelegationService-method-action-types.js';
import type {
  SubscriptionControllerGetPricingAction,
  SubscriptionControllerGetSubscriptionsAction,
  SubscriptionControllerUpdatePaymentMethodAction,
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
// prompt, as `@metamask/money-account-mfa-whitelist` does not cover it, so
// this leaves the user time to approve it.
const MONEY_ACCOUNT_PLUS_PAYER_MIGRATOR_TIMEOUT_MS = 5 * 60_000;

const ACTIVE_SUBSCRIPTION_STATUSES: string[] = [
  SUBSCRIPTION_STATUSES.active,
  SUBSCRIPTION_STATUSES.trialing,
  SUBSCRIPTION_STATUSES.provisional,
];

const NO_ELIGIBLE_SUBSCRIPTION_REASON =
  'The premium migration needs an active Money Account Plus subscription paid in crypto by the Money Account or the MPC Money Account';

type AllowedActions =
  | ChompApiServiceGetDerivedIdentityByAddressAction
  | SubscriptionControllerGetPricingAction
  | SubscriptionControllerGetStateAction
  | SubscriptionControllerGetSubscriptionsAction
  | SubscriptionControllerUpdatePaymentMethodAction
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
  cryptoPayment: SubscriptionCryptoPaymentMethod['crypto'];
  payerAddress: string;
};

/**
 * Creates the binding migrator that moves an active Money Account Plus
 * subscription paid by the Money Account to the MPC Money Account, in the
 * `afterLink` phase, before the migration intents are registered, because
 * CHOMP only accepts the intents of a premium migration once the successor
 * holds the premium eligibility. The MPC Money Account signs a new
 * subscription delegation, which also registers its subscription intent, and
 * becomes the payer of the subscription.
 *
 * `SubscriptionController:updatePaymentMethod` takes no idempotency key, so
 * instead of one, `reconcile` reads the payer fresh first and only moves a
 * subscription the Money Account still pays.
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
  const payment = findMoneyAccountPlusCryptoPayment(
    await messenger.call('SubscriptionController:getSubscriptions'),
  );

  if (payment?.payerAddress === previousAddress) {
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
      recurringInterval,
    );
    await messenger.call('SubscriptionController:updatePaymentMethod', {
      paymentType: PAYMENT_TYPES.byCrypto,
      subscriptionId: subscription.id,
      chainId: cryptoPayment.chainId,
      payerAddress: currentAddress,
      tokenSymbol: cryptoPayment.tokenSymbol,
      recurringInterval,
      billingCycles: price.minBillingCycles,
      cryptoAuthMethod: CRYPTO_AUTH_METHODS.DELEGATION,
      delegationHash,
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

  if (payment?.payerAddress === currentAddress) {
    if (isIntentMissing) {
      await prepareSubscriptionDelegation(
        messenger,
        currentAddress,
        payment.subscription.interval,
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
 * blocked when the cached pricing has no Money Account Plus price for the
 * subscription interval. It stays blocked until the cached pricing has that
 * price and `MoneyAccountLifecycleController` records the statuses again.
 * When CHOMP reports the intent missing and neither account pays, the status
 * is `unknown`, as the cached subscriptions may not have been fetched yet.
 * It is also `unknown` while the Money Account migrates without a recorded
 * migration, as whether the migration is premium is not known yet.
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
  const { subscriptions, pricing } = messenger.call(
    'SubscriptionController:getState',
  );
  const payment = findMoneyAccountPlusCryptoPayment(subscriptions);
  if (payment?.payerAddress === previousAddress) {
    const isPriceMissing =
      pricing !== undefined &&
      !findMoneyAccountPlusPrice(pricing, payment.subscription.interval);
    return { status: isPriceMissing ? 'blocked' : 'pending' };
  }

  if (identityStatus === 'MIGRATING' && !migration) {
    return { status: 'unknown' };
  }
  const isIntentMissing = isSubscriptionIntentMissing(migration);
  if (payment?.payerAddress === currentAddress) {
    return { status: isIntentMissing ? 'pending' : 'completed' };
  }
  return { status: isIntentMissing ? 'unknown' : 'not_required' };
}

function findMoneyAccountPlusCryptoPayment(
  subscriptions: Subscription[],
): MoneyAccountPlusCryptoPayment | undefined {
  const subscription = subscriptions.find(isActiveMoneyAccountPlusSubscription);
  if (subscription?.paymentMethod.type !== PAYMENT_TYPES.byCrypto) {
    return undefined;
  }
  const cryptoPayment = subscription.paymentMethod.crypto;
  return {
    subscription,
    cryptoPayment,
    payerAddress: cryptoPayment.payerAddress.toLowerCase(),
  };
}

function isActiveMoneyAccountPlusSubscription(
  subscription: Subscription,
): boolean {
  return (
    ACTIVE_SUBSCRIPTION_STATUSES.includes(subscription.status) &&
    subscription.products.some(
      (product) => product.name === PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
    )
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
  recurringInterval: RecurringInterval,
): Promise<Hex> {
  const { delegationHash } = await messenger.call(
    'SubscriptionDelegationService:prepareDelegation',
    {
      product: PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
      recurringInterval,
      payerAddress,
      isTrialRequested: false,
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
