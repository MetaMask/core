# `@metamask/money-account-lifecycle-controller`

Manages the money account’s life cycle

## Installation

`yarn add @metamask/money-account-lifecycle-controller`

or

`npm install @metamask/money-account-lifecycle-controller`

## Binding migrators

Turning on MFA moves the Money Account from the SFA (SRP-derived) address to a new MPC address. The old address is linked to the new address in CHOMP, which sweeps funds from it for a retention window (90 days).

Other integrations are bound to the Money Account address, and that binding is not changed by CHOMP: for example, the VBA deposit destination address, the card allowance, and the rewards destination address. Each integration registers a binding migrator with `MoneyAccountLifecycleController` at runtime, so the controller does not know about each binding. The controller provides the migration context and the phase ordering; each migrator owns its own logic, persists its own state, and guarantees idempotency.

### The Money Account Plus payer migrator

The controller registers one migrator itself, `money-account-plus-payer` (exported as `MONEY_ACCOUNT_PLUS_PAYER_MIGRATOR_ID`), in the `afterLink` phase, so it runs before the migration intents are registered. It moves an active Money Account Plus subscription paid in crypto by the Money Account to the MPC Money Account: the MPC Money Account signs a new subscription delegation, which also registers its subscription intent with CHOMP, and becomes the payer. CHOMP only accepts the intents of a premium migration once the MPC Money Account holds the premium eligibility, so a premium migration without such a subscription paid by either account is `pending` until the user subscribes again. A subscription whose interval Money Account Plus has no price for is `blocked`.

- It is `completed` once the MPC Money Account pays and CHOMP no longer reports its subscription intent missing.
- It is registered before any other migrator, so it runs first in `afterLink`. Like every migrator of a phase, it runs even when another `afterLink` migrator is incomplete.
- Signing the subscription delegation needs a 2FA prompt, unlike the rule below, so its timeout is 5 minutes, and clients should only run it while the user is present.
- `getStatus` cannot tell a missing subscription from one `SubscriptionController` has not fetched yet, so it reports `unknown` there. While the Money Account pays, it reports `blocked` when the pricing `SubscriptionController` has cached has no price for the subscription's interval, and `pending` again once the pricing is fetched with that price.
- A subscription the Money Account starts paying for once the funds transfer has started is not moved, as the phase has passed.

Its `getStatus` reads `SubscriptionController`'s state and the identity the controller has recorded. `SubscriptionController:updatePaymentMethod` takes no idempotency key, so instead of one, `reconcile` reads the payer fresh first and only moves a subscription the Money Account still pays.

### Registering a migrator

```ts
messenger.call('MoneyAccountLifecycleController:registerBindingMigrator', {
  id: 'vba',
  phase: 'afterDone',
  timeoutMs: 30_000,
  reconcile: async (context) => {
    // Move the binding to `context.currentAddress`.
    return { status: 'completed' };
  },
  getStatus: (context) => ({ status: 'completed' }),
});
```

Register migrators when the client starts, before it can call `startMigration`. The migrator holds functions, so it can only be registered from within the same process.

- `id` is unique and stable, for example `vba`. Registering a migrator with the `id` of one already registered does nothing, so the first one keeps running. Registering an invalid migrator throws.
- `timeoutMs` is optional and defaults to 30 seconds.
- `reconcile` returns one of:
  - `{ status: 'not_required' }`
  - `{ status: 'completed' }`
  - `{ status: 'pending'; reason: string }`: retryable.
  - `{ status: 'blocked'; reason: string }`: terminal, needs investigation.
- `getStatus` returns `{ status, details? }`, where `status` is one of the `reconcile` statuses or `unknown` (the migrator has no local record yet, for example after a reinstall), and `details` is any JSON the migrator wants to expose.
- The controller stores copies of what `reconcile` and `getStatus` return, keeping only the fields above. A `reconcile` result it does not recognise is treated as `pending` and reported; a `getStatus` result it does not recognise is recorded as `unknown` and reported.
- `checkBeforeLink` is optional. See [Checking before linking](#checking-before-linking).

### Checking before linking

Linking the MPC Money Account as the successor freezes the Money Account until the migration completes. A migrator that can tell up front that it could not complete a migration implements `checkBeforeLink`, so `startMigration` refuses it before anything is frozen:

```ts
checkBeforeLink: async ({ previousAddress }) =>
  (await canMoveBinding(previousAddress))
    ? { status: 'allowed' }
    : { status: 'refused', reason: 'The binding cannot be moved' },
```

- When `startMigration` starts a migration, it calls the `checkBeforeLink` of every registered migrator, whatever its phase, in registration order, before it creates the MPC Money Account. It is not called when a migration resumes, as the Money Account is already frozen, or once it has finished.
- The context only holds `previousAddress`, as the MPC Money Account does not exist yet.
- If any migrator refuses, `startMigration` throws a `BindingMigrationRefusedError` listing each refusal's `migratorId` and `reason`, without creating or linking anything. Clients should tell the user what to resolve, rather than retry.
- A check that throws, returns an invalid result, or takes longer than the migrator's `timeoutMs` refuses, and is reported. A refusal itself is not reported.
- `checkBeforeLink` must not change anything, as the migration may never start.

### Phases

`startMigration` runs each phase's migrators at its step boundary:

| Phase                 | When it runs                                                                            |
| --------------------- | --------------------------------------------------------------------------------------- |
| `afterLink`           | After the MPC address is linked as the successor (`upgradeSuccessorAccount`).           |
| `beforeFundsTransfer` | Before CHOMP is asked to move the funds (`startFundsTransfer`).                         |
| `afterDone`           | Once the identity is `DONE` and this wallet's MPC Money Account is its current address. |

- Within a phase, migrators run in the order they were registered.
- `afterLink` and `beforeFundsTransfer` have passed once CHOMP has started the funds transfer. From then on their migrators are never run for that migration, even when `startMigration` resumes it, and `afterDone` migrators only run once the migration is `DONE`.
- A migrator registered after its phase has passed for a migration is never run for that migration, including when it is registered after the migration has finished. The controller does not catch up on it: owners must roll out a migrator before the migrations it has to cover reach its phase, or choose a later phase.
- Every migrator of a phase runs. If any returns `pending` or `blocked`, `startMigration` then stops before the next step and throws a `BindingMigrationIncompleteError` naming those migrators. The exception is a call that started the funds transfer: as the migration can no longer be cancelled, it resolves whatever happens while it waits for the funds to move or runs the `afterDone` migrators, and their outcome is only recorded in `bindingMigrations`.
- An incomplete `afterLink` or `beforeFundsTransfer` migrator holds back the migration itself. Linking the successor freezes the Money Account on CHOMP until the migration completes, so the funds stay frozen until every migrator of the phase completes and `startMigration` runs again. Clients don't call `startMigration` again while a migrator is `blocked`, so a `blocked` result in these phases keeps the funds frozen until the migrator is fixed. Prefer `afterDone` unless the binding must move before the funds do. An incomplete `afterDone` migrator doesn't hold anything back, as the funds have already moved.
- A migrator that throws, or takes longer than its `timeoutMs`, is treated as `pending` and reported. A `blocked` result is reported too. A `reconcile` that timed out keeps running; a later run on the same device waits for it rather than calling `reconcile` again. Once it settles, its result is recorded in `bindingMigrations`, unless the wallet has locked, the state has been cleared, or a newer run has recorded a result since.
- When `afterDone` migrators are registered, `startMigration` waits up to a minute for CHOMP to finish moving the funds, then runs them. The minute only bounds how long that call waits; it is not an estimate of how long the transfer takes. If the funds have not moved by then, calling `startMigration` again once the migration has finished runs them.

### Context

`reconcile` and `getStatus` receive:

- `migrationId`: deterministic, derived from the previous and current addresses (lowercased).
- `previousAddress`: the SRP Money Account.
- `currentAddress`: the MPC successor.

Only one migration, from the SRP Money Account to the MPC Money Account, is supported.

- `identityStatus`: `MIGRATING` in `afterLink` and `beforeFundsTransfer`, `DONE` in `afterDone`.

### Idempotency rules

Every migrator must follow these rules:

- `reconcile` must be safe to call any number of times. That includes after a crash at any point, after a reinstall, and concurrently from another device.
- Whether a migration is needed must come from the authoritative source (backend or chain).
- A migrator must never create a duplicate binding. For example, it must not create a second AutoRamp.
- Every backend write uses an idempotency key derived from `migrationId`. Every migrator gets the same `migrationId`, so include the migrator's `id` when deriving the key.
- If a submission's outcome is unknown, the migrator queries its status before signing or submitting again.
- Once completed, it stays completed. Later calls return quickly without side effects.
- A context the migrator doesn't apply to returns `not_required`; it doesn't throw. A thrown error is treated as `pending` and reported.
- Any signature a migrator needs must not trigger an extra 2FA prompt. For example, it must be covered by `@metamask/money-account-mfa-whitelist`, because calls can happen unattended.
- The migrator owns its kill switch. While disabled it returns `not_required` from `reconcile` and `getStatus` and keeps any pending work in its own state. The controller reads statuses again when remote feature flags change, so turning the flag back on makes `getStatus` report the pending work, and the next `startMigration` resumes it without creating a duplicate. A disabled migrator does not hold back its phase, so if the phase passes while it is disabled, the work is never run.
- The migrator owns and persists its own progress. `getStatus` reads that state synchronously, makes no network calls, and must not return secrets (no signatures or signed messages).
- Results, reasons, thrown error messages and `details` are recorded in state logs and reported to Sentry, so they must not contain secrets or personal data.
- A migrator should return `not_required` from `getStatus` and `reconcile` if `currentAddress` in the context matches the current address used by that workload (for example, if a feature was added after an earlier migration run, so no migration was ever needed).

### State and clients

While the Money Account is migrating or migrated, and this wallet can drive that migration, `bindingMigrations` in the controller state records the migration's `migrationId`, `previousAddress` and `currentAddress`, and for each migrator its `phase`, `status`, `details`, `lastResult` and `lastError`. It is `null` otherwise. As the controller registers its own migrator, it is never `null` for a migration this wallet can drive. It is not persisted: it is refreshed from `getStatus` when a migrator registers, after each identity fetch and after each run, and cleared on lock and by `clearState`.

The controller does not run migrators by itself. Clients call `startMigration` again when `moneyAccountLifecycleControllerSelectors.selectHasUnfinishedBindingMigrations` is true: a migrator that `startMigration` can still run is `pending` or `unknown`. Blocked migrators need investigation rather than another run, and as `startMigration` stops at a blocked migrator's phase, the selector also ignores migrators from that phase onwards; `selectBlockedBindingMigrations` lists their ids. It also ignores `afterDone` migrators while the funds transfer is in progress, as `startMigration` could only wait for it to finish. While the Money Account migrates and the funds transfer has not started, the selector is true once no `afterLink` or `beforeFundsTransfer` migrator holds the migration back, even when every migrator has finished: they can finish outside a run, for example when a timed-out `reconcile` settles, and `startMigration` still has to register the migration intents and start the funds transfer. A migrator counts as blocked when `getStatus` reports `blocked`, or when its last run for the recorded migration returned `blocked` and `getStatus` still reports `pending` or `unknown`. A migrator whose local state can be stale can therefore leave deciding that it is blocked to `reconcile`, and report `pending` from `getStatus`. A blocked last run is forgotten on lock, so the next unlock lets clients try again. A call made while a migration is in flight joins it and gets its outcome.

`selectSkippedBindingMigrations` lists the migrators whose phase has passed while they are `pending` or `unknown`, for example because they were registered after the migration reached their phase. `startMigration` never runs them, so report them to the owning team. A migrator that ran on another device, or before a reinstall, can also be `unknown` there.

## Contributing

This package is part of a monorepo. Instructions for contributing can be found in the [monorepo README](https://github.com/MetaMask/core#readme).
