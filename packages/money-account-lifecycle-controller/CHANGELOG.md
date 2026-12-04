# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [2.0.0]

### Added

- **BREAKING:** Add `bindingMigrations` to `MoneyAccountLifecycleControllerState` ([#11782](https://github.com/MetaMask/core/pull/11782))
  - It records the migration this wallet can drive and the status of each registered binding migrator, or is `null` when there is none.
- **BREAKING:** Add `addressRetirements` to `MoneyAccountLifecycleControllerState` ([#11879](https://github.com/MetaMask/core/pull/11879))
  - Each time the identity is fetched, the controller records the monitoring retirement of every previous address of the Money Account, keyed by lowercased address, and drops entries for addresses that are no longer previous addresses.
  - Code that builds the state, such as test fixtures, must now set it; the default is `{}`. Persisted state without it is still accepted.
- **BREAKING:** Add `retirements` to `MoneyAccountIdentity`, returned by `getMoneyAccountIdentity` ([#11879](https://github.com/MetaMask/core/pull/11879))
  - It maps each previous address with a recorded retirement to that retirement, including when the address migrated and when it retires.
- Add binding migrators, which move integrations bound to the Money Account address to the MPC Money Account during `startMigration` ([#11782](https://github.com/MetaMask/core/pull/11782))
  - Register them with the `registerBindingMigrator` method, also exposed through the messenger.
  - A migrator can implement `checkBeforeLink`, so `startMigration` throws `BindingMigrationRefusedError` before freezing the Money Account when that migrator could not complete the migration.
  - Export `BindingMigrationIncompleteError`, `getBindingMigrationId` and the binding migrator types.
- Add `moneyAccountLifecycleControllerSelectors` ([#11782](https://github.com/MetaMask/core/pull/11782))
  - `selectHasUnfinishedBindingMigrations` tells clients to call `startMigration` again; `selectBlockedBindingMigrations` and `selectSkippedBindingMigrations` list the migrators that need attention.
- Add `@metamask/money-account-utils` (`^2.3.0`), `@noble/hashes` and `reselect` dependencies ([#11782](https://github.com/MetaMask/core/pull/11782), [#11933](https://github.com/MetaMask/core/pull/11933))

### Changed

- **BREAKING:** `startMigration` runs the registered binding migrators of each phase, and throws `BindingMigrationIncompleteError` when any of them is pending or blocked ([#11782](https://github.com/MetaMask/core/pull/11782))
  - Clients should catch `BindingMigrationIncompleteError` and call `startMigration` again while `selectHasUnfinishedBindingMigrations` is true.
- **BREAKING:** The messenger no longer allows `MoneyAccountUpgradeController:getRegistrationStatus` ([#11879](https://github.com/MetaMask/core/pull/11879))
  - The controller now looks up each address of the Money Account once with `ChompApiService:getDerivedIdentityByAddress`, and takes both its registration status and its retirement from that response. Clients must stop delegating `MoneyAccountUpgradeController:getRegistrationStatus` to this controller's messenger.
- **BREAKING:** Bump `@metamask/chomp-api-service` from `^7.1.0` to `^8.0.0` ([#11933](https://github.com/MetaMask/core/pull/11933))
- `startMigration` is now safe to call repeatedly ([#11782](https://github.com/MetaMask/core/pull/11782))
  - It joins a migration already in flight and shares its outcome, instead of throwing.
  - For a Money Account that has already migrated, it runs the `afterDone` binding migrators instead of throwing.
  - When `afterDone` binding migrators are registered, it waits up to a minute for the funds to move, and resolves once it has started the funds transfer, whatever happens next.
- Bump `@metamask/utils` from `^12.0.2` to `^12.1.0` ([#11796](https://github.com/MetaMask/core/pull/11796))
- Bump `@metamask/subscription-controller` from `^16.0.0` to `^16.0.1` ([#11800](https://github.com/MetaMask/core/pull/11800))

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

[Unreleased]: https://github.com/MetaMask/core/compare/@metamask/money-account-lifecycle-controller@2.0.0...HEAD
[2.0.0]: https://github.com/MetaMask/core/compare/@metamask/money-account-lifecycle-controller@1.1.1...@metamask/money-account-lifecycle-controller@2.0.0
[1.1.1]: https://github.com/MetaMask/core/compare/@metamask/money-account-lifecycle-controller@1.1.0...@metamask/money-account-lifecycle-controller@1.1.1
[1.1.0]: https://github.com/MetaMask/core/compare/@metamask/money-account-lifecycle-controller@1.0.0...@metamask/money-account-lifecycle-controller@1.1.0
[1.0.0]: https://github.com/MetaMask/core/releases/tag/@metamask/money-account-lifecycle-controller@1.0.0
