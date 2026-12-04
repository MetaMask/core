# `@metamask/subscription-controller`

Handle user subscription

## Installation

`yarn add @metamask/subscription-controller`

or

`npm install @metamask/subscription-controller`

## Architecture

[Reference](./ARCHITECTURE.md)

## Money Account Plus payer migrator

`createMoneyAccountPlusPayerMigrator` creates the `money-account-plus-payer` binding migrator for `@metamask/money-account-lifecycle-controller`. In the `afterLink` phase of a Money Account migration, it moves a Money Account Plus subscription paid in crypto by the Money Account to the MPC Money Account, whatever its status, except `canceled`, whose payer can't be changed, and `incomplete_expired`: the MPC Money Account signs a new subscription delegation, which also registers its subscription intent with CHOMP, and becomes the payer. CHOMP only accepts the intents of a premium migration once the MPC Money Account pays, so clients that migrate Money Accounts must register it before calling `startMigration`. It does nothing until it is registered.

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

- A premium migration without such a subscription paid by either account is `pending` until the user subscribes again.
- `reconcile` returns `blocked` for a subscription whose interval Money Account Plus has no price for, as it reads the pricing fresh. `getStatus` reports `pending` while the Money Account pays, as the pricing `SubscriptionController` has cached may be stale. Once the migration is done, a subscription the Money Account still pays stays `pending`, so it shows up in `selectSkippedBindingMigrations`.
- It is `completed` once the MPC Money Account pays and CHOMP no longer reports its subscription intent missing.
- Before the Money Account is linked, `checkBeforeLink` refuses a premium migration it could not complete, so the Money Account is not frozen. A migration is premium when the user has a Money Account Plus subscription that has not ended, whoever pays for it, unless it is `awaiting_funds`. A `canceled` subscription counts until its paid period is over. A premium migration is refused unless the Money Account pays in crypto for a subscription that gives the eligibility and was not canceled. Any migration is refused when the subscription the Money Account pays in crypto, which `reconcile` would move, has an interval Money Account Plus has no price for, even one `awaiting_funds`. When the Money Account pays for several subscriptions, the one that gives the eligibility is moved.
- The subscription delegation is whitelisted by the `subscription-delegation` rule of `@metamask/money-account-mfa-whitelist` once the MPC Backend pins its `subscription` config. Until then signing it needs a 2FA prompt, so the timeout is 5 minutes, and clients should only run the migration while the user is present.
- `getStatus` reads `SubscriptionController`'s state and the migration in the context. It cannot tell a missing subscription from one `SubscriptionController` has not fetched yet, so it reports `unknown` there. It also reports `unknown` while the Money Account migrates without a recorded migration, as whether the migration is premium is not known yet.
- The new subscription delegation requests the trial when the subscription has a `trialPeriodDays` above 0.
- `SubscriptionController:replacePaymentMethod` takes no idempotency key, so `reconcile` reads the payer fresh first and only moves a subscription the Money Account still pays.
- A subscription the Money Account starts paying for once the funds transfer has started is not moved, as the phase has passed.

## Contributing

This package is part of a monorepo. Instructions for contributing can be found in the [monorepo README](https://github.com/MetaMask/core#readme).
