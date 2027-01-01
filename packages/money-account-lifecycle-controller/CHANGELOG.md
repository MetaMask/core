# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- Bump `fast-deep-equal` from `^3.1.3` to `^3.1.5` ([#12337](https://github.com/MetaMask/core/pull/12337))
- Bump `reselect` from `^5.3.0` to `^5.4.0` ([#12337](https://github.com/MetaMask/core/pull/12337))

## [3.0.2]

### Changed

- Bump `@noble/hashes` from `^1.8.0` to `^2.5.0` ([#12137](https://github.com/MetaMask/core/pull/12137))
- Bump `@metamask/money-account-utils` from `^2.3.0` to `^2.4.1` ([#12204](https://github.com/MetaMask/core/pull/12204), [#12261](https://github.com/MetaMask/core/pull/12261))
- Import the moved helpers from `@metamask/byte-utils`, `@metamask/type-utils` and `@metamask/error-utils` instead of `@metamask/utils` ([#12232](https://github.com/MetaMask/core/pull/12232))
- Bump `@metamask/money-account-controller` from `^3.0.1` to `^3.0.3` ([#12261](https://github.com/MetaMask/core/pull/12261), [#12272](https://github.com/MetaMask/core/pull/12272))
- Bump `@metamask/keyring-controller` from `^28.3.0` to `^29.0.0` ([#12272](https://github.com/MetaMask/core/pull/12272))
- Bump `@metamask/money-account-upgrade-controller` from `^8.0.0` to `^8.0.1` ([#12272](https://github.com/MetaMask/core/pull/12272))

## [3.0.1]

### Changed

- Bump `@metamask/remote-feature-flag-controller` from `^7.0.0` to `^7.1.0` ([#12099](https://github.com/MetaMask/core/pull/12099))

### Fixed

- `startMigration` now waits for a Money Account upgrade in flight to settle, whatever its outcome, instead of throwing ([#12183](https://github.com/MetaMask/core/pull/12183))

## [3.0.0]

### Changed

- **BREAKING:** Rename `moneyAccounts` in `MoneyAccountLifecycleControllerState` to `moneyAccountLifecycles`, so it no longer collides with `MoneyAccountController`'s `moneyAccounts` in flattened client state ([#12079](https://github.com/MetaMask/core/pull/12079))
  - Clients that persist this controller's state must migrate `moneyAccounts` to `moneyAccountLifecycles` and remove the old key.

## [2.0.0]

### Added

- **BREAKING:** Add `bindingMigrations` to `MoneyAccountLifecycleControllerState`, recording the migration this wallet can drive and the status of each registered binding migrator, or `null` when there is none ([#11782](https://github.com/MetaMask/core/pull/11782))
- Add `registerBindingMigrator` method, also exposed through the messenger, so integrations bound to the Money Account address can be moved to the MPC Money Account during `startMigration` ([#11782](https://github.com/MetaMask/core/pull/11782))
- Add `moneyAccountLifecycleControllerSelectors`, with `selectHasUnfinishedBindingMigrations`, which tells clients to call `startMigration` again, `selectBlockedBindingMigrations` and `selectSkippedBindingMigrations` ([#11782](https://github.com/MetaMask/core/pull/11782))
- Export `BindingMigrationIncompleteError`, `getBindingMigrationId` and the binding migrator types ([#11782](https://github.com/MetaMask/core/pull/11782))
- Add optional `checkBeforeLink` to binding migrators, so `startMigration` throws `BindingMigrationRefusedError` before freezing the Money Account when a migrator could not complete the migration ([#11782](https://github.com/MetaMask/core/pull/11782))
- Add `migration` to `BindingMigrationContext`, the migration CHOMP last reported for the identity while it is `MIGRATING` ([#11814](https://github.com/MetaMask/core/pull/11814))
- Add `@metamask/money-account-utils`, `@noble/hashes` and `reselect` dependencies ([#11782](https://github.com/MetaMask/core/pull/11782))
- Record the monitoring retirement of each previous address of the Money Account identity ([#11879](https://github.com/MetaMask/core/pull/11879))
  - Each time the identity is fetched, the controller records the retirement of every previous address in the new `addressRetirements` state, keyed by lowercased address.
  - The retirement of an address that is no longer a previous address of the identity is removed, so the state never keeps an entry it no longer refreshes.

### Changed

- **BREAKING:** `startMigration` runs the registered binding migrators of each phase and throws `BindingMigrationIncompleteError` when any of them is pending or blocked ([#11782](https://github.com/MetaMask/core/pull/11782))
  - Clients should handle `BindingMigrationIncompleteError` and call `startMigration` again while `selectHasUnfinishedBindingMigrations` is true.
- **BREAKING:** `startMigration` no longer moves the Money Account Plus subscription to the MPC Money Account ([#11814](https://github.com/MetaMask/core/pull/11814))
  - Clients should register the migrator from `createMoneyAccountPlusPayerMigrator` in `@metamask/subscription-controller` with `registerBindingMigrator`.
- **BREAKING:** `MoneyAccountLifecycleControllerMessenger` no longer needs the `SubscriptionController:getPricing`, `SubscriptionController:getSubscriptions`, `SubscriptionController:updatePaymentMethod` and `SubscriptionDelegationService:prepareDelegation` actions ([#11814](https://github.com/MetaMask/core/pull/11814))
- `startMigration` no longer throws for a Money Account that has already migrated; it runs the `afterDone` binding migrators instead ([#11782](https://github.com/MetaMask/core/pull/11782))
- `startMigration` waits up to a minute for the funds to move when `afterDone` binding migrators are registered, and resolves whatever happens once it has started the funds transfer ([#11782](https://github.com/MetaMask/core/pull/11782))
- `startMigration` joins a migration in flight and shares its outcome, instead of throwing ([#11782](https://github.com/MetaMask/core/pull/11782))
- **BREAKING:** Add required `addressRetirements` property to `MoneyAccountLifecycleControllerState` ([#11879](https://github.com/MetaMask/core/pull/11879))
  - Code that builds the state, such as test fixtures, must now set it; its default is `{}`. Persisted state without it is still accepted, because the constructor merges the given state over the defaults.
- **BREAKING:** Add required `retirements` property to `MoneyAccountIdentity`, returned by `getMoneyAccountIdentity` ([#11879](https://github.com/MetaMask/core/pull/11879))
  - It maps each previous address that has a recorded retirement to that retirement, including when the address migrated and when it retires.
- **BREAKING:** Remove `MoneyAccountUpgradeController:getRegistrationStatus` from the actions `MoneyAccountLifecycleControllerMessenger` allows ([#11879](https://github.com/MetaMask/core/pull/11879))
  - The controller now looks up each address of the Money Account once with `ChompApiService:getDerivedIdentityByAddress`, and takes both its registration status and its retirement from that response. Clients must stop delegating `MoneyAccountUpgradeController:getRegistrationStatus` to this controller's messenger.
- Bump `@metamask/utils` from `^12.0.2` to `^12.1.0` ([#11796](https://github.com/MetaMask/core/pull/11796))
- Bump `@metamask/subscription-controller` from `^16.0.0` to `^16.0.1` ([#11800](https://github.com/MetaMask/core/pull/11800))
- Remove `@metamask/subscription-controller` dependency ([#11814](https://github.com/MetaMask/core/pull/11814))
- Bump `@metamask/keyring-controller` from `^28.2.2` to `^28.3.0` ([#12033](https://github.com/MetaMask/core/pull/12033))
- Bump `@metamask/chomp-api-service` from `^7.1.0` to `^8.0.0` ([#12070](https://github.com/MetaMask/core/pull/12070))
- Bump `@metamask/money-account-upgrade-controller` from `^7.0.0` to `^8.0.0` ([#12070](https://github.com/MetaMask/core/pull/12070))
- Bump `@metamask/money-account-utils` from `^2.2.1` to `^2.3.0` ([#12070](https://github.com/MetaMask/core/pull/12070))

### Fixed

- Fetch derived identities on unlock only after `KeyringController:unlock` listeners have run, so the fetch no longer fails with `getBearerToken - unable to proceed, wallet is locked` and reports an error on every unlock ([#11973](https://github.com/MetaMask/core/pull/11973))

## [1.1.1]

### Changed

- Bump `@metamask/subscription-controller` from `^15.2.2` to `^16.0.0` ([#11594](https://github.com/MetaMask/core/pull/11594), [#11611](https://github.com/MetaMask/core/pull/11611), [#11727](https://github.com/MetaMask/core/pull/11727), [#11784](https://github.com/MetaMask/core/pull/11784))

## [1.1.0]

### Added

- Add `clearState` method, also exposed through the messenger, which clears all recorded lifecycles and address registrations, for example when the wallet is reset ([#11533](https://github.com/MetaMask/core/pull/11533))

### Changed

- Bump `@metamask/subscription-controller` from `^15.2.1` to `^15.2.2` ([#11472](https://github.com/MetaMask/core/pull/11472))
- Bump `@metamask/keyring-controller` from `^28.2.0` to `^28.2.2` ([#11474](https://github.com/MetaMask/core/pull/11474), [#11537](https://github.com/MetaMask/core/pull/11537))
- Bump `@metamask/utils` from `^12.0.1` to `^12.0.2` ([#11474](https://github.com/MetaMask/core/pull/11474))
- Bump `@metamask/money-account-controller` from `^3.0.0` to `^3.0.1` ([#11537](https://github.com/MetaMask/core/pull/11537))

## [1.0.0]

### Added

- Initial release ([#10699](https://github.com/MetaMask/core/pull/10699), [#10698](https://github.com/MetaMask/core/pull/10698), [#11369](https://github.com/MetaMask/core/pull/11369))
  - Add `MoneyAccountLifecycleController`, which tracks whether the primary Money Account is a single-factor (SFA) or multi-factor (MFA) account using CHOMP derived identities
  - Add `init`, `refresh`, `getMoneyAccountIdentity`, `upgradeMoneyAccount`, and `startMigration` methods, each also exposed through the messenger
  - `startMigration` migrates the Money Account, including a Money Account Plus subscription and its funds, to the MPC Money Account, and resumes a migration that is in flight

### Changed

- Bump `@metamask/chomp-api-service` from `^7.0.0` to `^7.1.0` ([#11437](https://github.com/MetaMask/core/pull/11437))
- Bump `@metamask/money-account-upgrade-controller` from `^6.0.1` to `^7.0.0` ([#11437](https://github.com/MetaMask/core/pull/11437))
- Bump `@metamask/subscription-controller` from `^15.2.0` to `^15.2.1` ([#11437](https://github.com/MetaMask/core/pull/11437))

[Unreleased]: https://github.com/MetaMask/core/compare/@metamask/money-account-lifecycle-controller@3.0.2...HEAD
[3.0.2]: https://github.com/MetaMask/core/compare/@metamask/money-account-lifecycle-controller@3.0.1...@metamask/money-account-lifecycle-controller@3.0.2
[3.0.1]: https://github.com/MetaMask/core/compare/@metamask/money-account-lifecycle-controller@3.0.0...@metamask/money-account-lifecycle-controller@3.0.1
[3.0.0]: https://github.com/MetaMask/core/compare/@metamask/money-account-lifecycle-controller@2.0.0...@metamask/money-account-lifecycle-controller@3.0.0
[2.0.0]: https://github.com/MetaMask/core/compare/@metamask/money-account-lifecycle-controller@1.1.1...@metamask/money-account-lifecycle-controller@2.0.0
[1.1.1]: https://github.com/MetaMask/core/compare/@metamask/money-account-lifecycle-controller@1.1.0...@metamask/money-account-lifecycle-controller@1.1.1
[1.1.0]: https://github.com/MetaMask/core/compare/@metamask/money-account-lifecycle-controller@1.0.0...@metamask/money-account-lifecycle-controller@1.1.0
[1.0.0]: https://github.com/MetaMask/core/releases/tag/@metamask/money-account-lifecycle-controller@1.0.0
