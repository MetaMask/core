# `@metamask/subscription-controller`

Handle user subscription

## Installation

`yarn add @metamask/subscription-controller`

or

`npm install @metamask/subscription-controller`

## Architecture

[Reference](./ARCHITECTURE.md)

## Money Account Plus payer migrator

`createMoneyAccountPlusPayerMigrator` creates the `money-account-plus-payer` binding migrator for `@metamask/money-account-lifecycle-controller`. In the `afterLink` phase of a Money Account migration, it moves a Money Account Plus subscription paid in crypto by the Money Account to the MPC Money Account, whatever its status, except `canceled`, whose payer can't be changed, and `incomplete_expired`: the MPC Money Account signs a new subscription delegation, which also registers its subscription intent with CHOMP, and becomes the payer. A premium migration needs that subscription intent even when the user no longer pays for Money Account Plus, as CHOMP keeps a migration premium once linked and the subscription service downgrades the MPC Money Account afterwards, so clients that migrate Money Accounts must register it before calling `startMigration`. It does nothing until it is registered.

```ts
const migratorMessenger: MoneyAccountPlusPayerMigratorMessenger = new Messenger(
  {
    namespace: 'MoneyAccountPlusPayerMigrator',
    parent: rootMessenger,
  },
);
rootMessenger.delegate({
  messenger: migratorMessenger,
  actions: [
    'ChompApiService:getDerivedIdentityByAddress',
    'SubscriptionController:getPricing',
    'SubscriptionController:getState',
    'SubscriptionController:getSubscriptions',
    'SubscriptionController:replacePaymentMethod',
    'SubscriptionDelegationService:prepareDelegation',
  ],
});
rootMessenger.call(
  'MoneyAccountLifecycleController:registerBindingMigrator',
  createMoneyAccountPlusPayerMigrator({ messenger: migratorMessenger }),
);
```

- When CHOMP reports the subscription intent of the MPC Money Account missing and neither account pays, the MPC Money Account signs a subscription delegation anyway, which registers the intent without changing any subscription. It uses the interval of the Money Account Plus subscription with the latest `currentPeriodStart`, whatever its status, else `month`. A subscription whose `currentPeriodStart` is not a valid date counts as the earliest.
- `reconcile` returns `blocked` when Money Account Plus has no price for the interval of the subscription it would move, or of the delegation it would sign when neither account pays, as it reads the pricing fresh. `getStatus` reports `pending` while the Money Account pays, as the pricing `SubscriptionController` has cached may be stale. Once the migration is done, a subscription the Money Account still pays stays `pending`, so it shows up in `selectSkippedBindingMigrations`.
- It is `pending` while CHOMP reports the subscription intent of the MPC Money Account missing, and `completed` once it is registered and the MPC Money Account pays.
- Before the Money Account is linked, `checkBeforeLink` refuses a migration when Money Account Plus has no price for the interval of the subscription delegation `reconcile` would sign, so the Money Account is not frozen: that of the subscription the Money Account pays in crypto, even one `awaiting_funds`, else, when a Money Account Plus subscription gives premium eligibility, that of the delegation signed when neither account pays. When the Money Account pays for several subscriptions, one that is not `awaiting_funds` is moved first.
- The subscription delegation is whitelisted by the `subscription-delegation` rule of `@metamask/money-account-mfa-whitelist` once the MPC Backend pins its `subscription` config. Until then signing it needs a 2FA prompt, so the timeout is 5 minutes, and clients should only run the migration while the user is present.
- `getStatus` reads `SubscriptionController`'s state and the migration in the context. It reports `unknown` while the Money Account migrates without a recorded migration, as whether the migration is premium is not known yet.
- The new subscription delegation requests the trial when the subscription it moves, or the one the MPC Money Account pays, has a `trialPeriodDays` above 0. One signed for a premium migration without such a subscription does not.
- `SubscriptionController:replacePaymentMethod` takes no idempotency key, so `reconcile` reads the payer fresh first and only moves a subscription the Money Account still pays.
- A subscription the Money Account starts paying for once the funds transfer has started is not moved, as the phase has passed.

## Contributing

This package is part of a monorepo. Instructions for contributing can be found in the [monorepo README](https://github.com/MetaMask/core#readme).
