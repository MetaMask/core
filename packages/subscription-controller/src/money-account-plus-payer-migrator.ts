import type { Hex } from '@metamask/byte-utils';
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
  RECURRING_INTERVALS,
  SUBSCRIPTION_STATUSES,
} from './types.js';
import type {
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
 * MPC Money Account, in the `afterLink` phase. The MPC Money Account signs a
 * new subscription delegation, which also registers its subscription intent,
 * and becomes the payer of the subscription.
 *
 * A premium migration needs the subscription intent of the MPC Money Account
 * even when the user no longer pays for Money Account Plus: CHOMP keeps a
 * migration premium once linked, and the subscription service downgrades the
 * MPC Money Account afterwards. So when no subscription is moved, the MPC
 * Money Account signs a subscription delegation anyway.
 *
 * `SubscriptionController:replacePaymentMethod` takes no idempotency key, so
 * instead of one, `reconcile` reads the payer fresh first and only moves a
 * subscription the Money Account still pays.
 *
 * Before the Money Account is linked, `checkBeforeLink` refuses a migration
 * whose subscription delegation the migrator could not sign, so the Money
 * Account is not frozen.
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
 * Refuses a migration when Money Account Plus has no price for the interval
 * of the subscription delegation `reconcile` would sign, as it would be
 * blocked once the Money Account is frozen: that of the subscription the
 * Money Account pays in crypto, even one awaiting funds, else, when a
 * subscription gives premium eligibility, the one `reconcile` signs when
 * neither account pays.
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
  let recurringInterval: RecurringInterval;
  if (payment) {
    recurringInterval = payment.subscription.interval;
  } else if (subscriptions.some(givesPremiumEligibility)) {
    recurringInterval = getUnpaidIntentInterval(subscriptions);
  } else {
    return { status: 'allowed' };
  }

  return (await hasMoneyAccountPlusPrice(messenger, recurringInterval))
    ? { status: 'allowed' }
    : { status: 'refused', reason: getNoPriceReason(recurringInterval) };
}

/**
 * Moves the subscription when the Money Account pays for it. If CHOMP still
 * reports the subscription intent of the MPC Money Account missing once that
 * account pays, its subscription delegation is prepared again to register the
 * intent. If CHOMP reports it missing and neither account pays, the MPC Money
 * Account signs a subscription delegation anyway, with the interval of the
 * Money Account Plus subscription with the latest period, whatever its
 * status, else monthly. A missing price for the interval of a subscription
 * that is moved, or of that delegation, needs a fix, so it is blocked.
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
    if (!(await hasMoneyAccountPlusPrice(messenger, recurringInterval))) {
      return { status: 'blocked', reason: getNoPriceReason(recurringInterval) };
    }
    const delegationHash = await prepareSubscriptionDelegation(
      messenger,
      currentAddress,
      {
        recurringInterval,
        isTrialRequested: hasTrialPeriod(subscription),
      },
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
  if (!isIntentMissing) {
    return { status: currentPayment ? 'completed' : 'not_required' };
  }

  if (currentPayment) {
    await prepareSubscriptionDelegation(messenger, currentAddress, {
      recurringInterval: currentPayment.subscription.interval,
      isTrialRequested: hasTrialPeriod(currentPayment.subscription),
    });
    return { status: 'completed' };
  }

  const recurringInterval = getUnpaidIntentInterval(subscriptions);
  if (!(await hasMoneyAccountPlusPrice(messenger, recurringInterval))) {
    return { status: 'blocked', reason: getNoPriceReason(recurringInterval) };
  }
  await prepareSubscriptionDelegation(messenger, currentAddress, {
    recurringInterval,
    isTrialRequested: false,
  });
  return { status: 'completed' };
}

/**
 * Reads the status from `SubscriptionController`'s state and the migration
 * recorded in the context, without calling any backend. While the Money
 * Account pays, it is pending, even after the migration, as only `reconcile`
 * reads the pricing fresh to tell whether it is blocked. Otherwise it is
 * pending while CHOMP reports the subscription intent of the MPC Money
 * Account missing, as `reconcile` registers it whoever pays. It is `unknown`
 * while the Money Account migrates without a recorded migration, as whether
 * the migration is premium is not known yet.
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
  if (isSubscriptionIntentMissing(migration)) {
    return { status: 'pending' };
  }
  return {
    status: findMoneyAccountPlusCryptoPayment(subscriptions, currentAddress)
      ? 'completed'
      : 'not_required',
  };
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

function hasTrialPeriod(subscription: Subscription): boolean {
  return (subscription.trialPeriodDays ?? 0) > 0;
}

/**
 * The interval of the subscription delegation signed when neither account
 * pays: that of the Money Account Plus subscription with the latest period,
 * whatever its status, else monthly.
 *
 * @param subscriptions - The subscriptions.
 * @returns The interval.
 */
function getUnpaidIntentInterval(
  subscriptions: Subscription[],
): RecurringInterval {
  return findLatest(subscriptions)?.interval ?? RECURRING_INTERVALS.month;
}

/**
 * Finds the Money Account Plus subscription with the latest period, whatever
 * its status. One whose period start is not a valid date is the earliest.
 *
 * @param subscriptions - The subscriptions.
 * @returns The subscription, if any.
 */
function findLatest(subscriptions: Subscription[]): Subscription | undefined {
  return subscriptions
    .filter(({ products }) =>
      products.some(
        (product) => product.name === PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
      ),
    )
    .reduce<Subscription | undefined>(
      (latest, subscription) =>
        latest === undefined ||
        getPeriodStart(subscription) > getPeriodStart(latest)
          ? subscription
          : latest,
      undefined,
    );
}

function getPeriodStart({ currentPeriodStart }: Subscription): number {
  const time = Date.parse(currentPeriodStart);
  return Number.isNaN(time) ? -Infinity : time;
}

async function prepareSubscriptionDelegation(
  messenger: MoneyAccountPlusPayerMigratorMessenger,
  payerAddress: Hex,
  {
    recurringInterval,
    isTrialRequested,
  }: { recurringInterval: RecurringInterval; isTrialRequested: boolean },
): Promise<Hex> {
  const { delegationHash } = await messenger.call(
    'SubscriptionDelegationService:prepareDelegation',
    {
      product: PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
      recurringInterval,
      payerAddress,
      isTrialRequested,
    },
  );
  return delegationHash;
}

async function hasMoneyAccountPlusPrice(
  messenger: MoneyAccountPlusPayerMigratorMessenger,
  recurringInterval: RecurringInterval,
): Promise<boolean> {
  const pricing = await messenger.call('SubscriptionController:getPricing');
  return (
    pricing.products
      .find((product) => product.name === PRODUCT_TYPES.MONEY_ACCOUNT_PLUS)
      ?.prices.some((entry) => entry.interval === recurringInterval) ?? false
  );
}

function getNoPriceReason(recurringInterval: RecurringInterval): string {
  return `Money Account Plus has no '${recurringInterval}' price`;
}
