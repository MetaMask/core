# `@metamask/subscription-controller`

Handle user subscription

## Installation

`yarn add @metamask/subscription-controller`

or

`npm install @metamask/subscription-controller`

## Architecture

[Reference](./ARCHITECTURE.md)

## Money Account Plus payer migrator

`createMoneyAccountPlusPayerMigrator` creates the `money-account-plus-payer` binding migrator for `@metamask/money-account-lifecycle-controller`. In the `afterLink` phase of a Money Account migration, it moves a Money Account Plus subscription paid in crypto by the Money Account to the MPC Money Account, whatever its status unless it has ended (`canceled` or `incomplete_expired`): the MPC Money Account signs a new subscription delegation, which also registers its subscription intent with CHOMP, and becomes the payer. CHOMP only accepts the intents of a premium migration once the MPC Money Account pays, so clients that migrate Money Accounts must register it before calling `startMigration`. It does nothing until it is registered.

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
    'SubscriptionController:updatePaymentMethod',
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
- Signing the subscription delegation needs a 2FA prompt, so its timeout is 5 minutes, and clients should only run the migration while the user is present.
- `getStatus` reads `SubscriptionController`'s state and the migration in the context. It cannot tell a missing subscription from one `SubscriptionController` has not fetched yet, so it reports `unknown` there. It also reports `unknown` while the Money Account migrates without a recorded migration, as whether the migration is premium is not known yet.
- `SubscriptionController:updatePaymentMethod` takes no idempotency key, so `reconcile` reads the payer fresh first and only moves a subscription the Money Account still pays.
- A subscription the Money Account starts paying for once the funds transfer has started is not moved, as the phase has passed.

## Contributing

This package is part of a monorepo. Instructions for contributing can be found in the [monorepo README](https://github.com/MetaMask/core#readme).
