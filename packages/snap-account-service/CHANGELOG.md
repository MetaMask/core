# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [4.1.1]

### Changed

- Bump `@metamask/account-api` from `^2.2.2` to `^2.2.3` ([#12269](https://github.com/MetaMask/core/pull/12269))
- Bump `@metamask/eth-snap-keyring` from `^25.0.0` to `^25.0.1` ([#12269](https://github.com/MetaMask/core/pull/12269))
- Bump `@metamask/keyring-api` from `^24.4.0` to `^24.4.2` ([#12269](https://github.com/MetaMask/core/pull/12269))
- Bump `@metamask/keyring-internal-snap-client` from `^11.1.1` to `^11.1.4` ([#12269](https://github.com/MetaMask/core/pull/12269))
- Bump `@metamask/keyring-snap-sdk` from `^10.0.1` to `^10.0.3` ([#12269](https://github.com/MetaMask/core/pull/12269))
- Bump `@metamask/snaps-controllers` from `^19.0.1` to `^24.0.2` ([#12269](https://github.com/MetaMask/core/pull/12269))
- Bump `@metamask/snaps-sdk` from `^11.2.0` to `^13.1.0` ([#12269](https://github.com/MetaMask/core/pull/12269))
- Bump `@metamask/accounts-controller` from `^41.0.0` to `^41.0.1` ([#12272](https://github.com/MetaMask/core/pull/12272))
- Bump `@metamask/keyring-controller` from `^28.3.0` to `^29.0.0` ([#12272](https://github.com/MetaMask/core/pull/12272))

## [4.1.0]

### Added

- Add support for Node.js 26 ([#10981](https://github.com/MetaMask/core/pull/10981))

### Changed

- Bump `@metamask/eth-snap-keyring` from `^24.2.0` to `^25.0.0` ([#11958](https://github.com/MetaMask/core/pull/11958))
- Bump `lodash-es` from `^4.17.21` to `^4.18.1` ([#10447](https://github.com/MetaMask/core/pull/10447))
- Bump `@metamask/keyring-internal-snap-client` from `^11.0.0` to `^11.1.1` ([#10734](https://github.com/MetaMask/core/pull/10734), [#10792](https://github.com/MetaMask/core/pull/10792))
- Bump `@metamask/snaps-controllers` from `^19.0.0` to `^19.0.1` ([#10719](https://github.com/MetaMask/core/pull/10719))
- Bump `@metamask/eth-snap-keyring` from `^24.0.0` to `^24.2.0` ([#10732](https://github.com/MetaMask/core/pull/10732), [#10792](https://github.com/MetaMask/core/pull/10792), [#11494](https://github.com/MetaMask/core/pull/11494), [#12058](https://github.com/MetaMask/core/pull/12058))
- Bump `@metamask/keyring-api` from `^24.0.0` to `^24.4.0` ([#10717](https://github.com/MetaMask/core/pull/10717), [#10792](https://github.com/MetaMask/core/pull/10792), [#10844](https://github.com/MetaMask/core/pull/10844), [#12058](https://github.com/MetaMask/core/pull/12058))
- Bump `@metamask/keyring-snap-sdk` from `^10.0.0` to `^10.0.1` ([#10792](https://github.com/MetaMask/core/pull/10792))
- Bump `@metamask/accounts-controller` from `^40.0.0` to `^41.0.0` ([#10851](https://github.com/MetaMask/core/pull/10851), [#11390](https://github.com/MetaMask/core/pull/11390), [#11936](https://github.com/MetaMask/core/pull/11936), [#12005](https://github.com/MetaMask/core/pull/12005), [#12261](https://github.com/MetaMask/core/pull/12261))
- Bump `@metamask/keyring-controller` from `^28.1.0` to `^28.3.0` ([#10851](https://github.com/MetaMask/core/pull/10851), [#11474](https://github.com/MetaMask/core/pull/11474), [#11537](https://github.com/MetaMask/core/pull/11537), [#12033](https://github.com/MetaMask/core/pull/12033))
- Bump `@metamask/account-api` from `^2.1.0` to `^2.2.2` ([#10694](https://github.com/MetaMask/core/pull/10694), [#12058](https://github.com/MetaMask/core/pull/12058), [#12221](https://github.com/MetaMask/core/pull/12221))
- Bump `@metamask/utils` from `^12.0.0` to `^12.1.0` ([#11107](https://github.com/MetaMask/core/pull/11107), [#11474](https://github.com/MetaMask/core/pull/11474), [#11796](https://github.com/MetaMask/core/pull/11796))
- Bump `@metamask/snaps-sdk` from `^11.0.0` to `^11.2.0` ([#10737](https://github.com/MetaMask/core/pull/10737))
- Import the moved helpers from `@metamask/type-utils` instead of `@metamask/utils` ([#12234](https://github.com/MetaMask/core/pull/12234))

## [4.0.0]

### Changed

- **BREAKING:** `SnapAccountService` now reads `AccountsController` state to filter account data update events by Snap ownership. ([#10057](https://github.com/MetaMask/core/pull/10057))
  - Filter account data update events (`notify:accountTransactionsUpdated`, `notify:accountBalancesUpdated`, and `notify:accountAssetListUpdated`) to the accounts that the originating Snap actually owns before republishing them.
- Bump `@metamask/utils` from `^11.12.0` to `^12.0.0` ([#10192](https://github.com/MetaMask/core/pull/10192))
- Bump `@metamask/account-api` from `^2.0.0` to `^2.1.0` ([#10263](https://github.com/MetaMask/core/pull/10263))
- Bump `@metamask/keyring-controller` from `^28.0.0` to `^28.1.0` ([#10418](https://github.com/MetaMask/core/pull/10418))

## [3.0.0]

### Changed

- **BREAKING:** Drop CommonJS support ([#9536](https://github.com/MetaMask/core/pull/9536))
  - This package is now ESM-only, but can still be used in CommonJS projects via `require(esm)` in modern Node.js versions (22+), or dynamic imports in older Node.js versions.
- **BREAKING:** Bump minimum Node.js version to 22 ([#9976](https://github.com/MetaMask/core/pull/9976))
- **BREAKING:** Bump TypeScript target to ES2022 ([#10019](https://github.com/MetaMask/core/pull/10019))
  - This package now ships ES2022 code, requiring a compatible modern environment or bundler configuration to consume.
- Bump `@metamask/utils` from `^11.11.0` to `^11.12.0` ([#10076](https://github.com/MetaMask/core/pull/10076))
- Bump `@metamask/keyring-controller` from `^27.1.1` to `^28.0.0` ([#10160](https://github.com/MetaMask/core/pull/10160))
- Bump `@metamask/messenger` from `^2.0.0` to `^3.0.0` ([#10160](https://github.com/MetaMask/core/pull/10160))

## [2.1.2]

### Changed

- Bump `@metamask/account-api` from `^1.1.1` to `^2.0.0` ([#9754](https://github.com/MetaMask/core/pull/9754))
- Bump `@metamask/eth-snap-keyring` from `^23.0.0` to `^24.0.0` ([#9754](https://github.com/MetaMask/core/pull/9754))
- Bump `@metamask/keyring-api` from `^23.7.0` to `^24.0.0` ([#9754](https://github.com/MetaMask/core/pull/9754))
- Bump `@metamask/keyring-internal-snap-client` from `^10.0.5` to `^11.0.0` ([#9754](https://github.com/MetaMask/core/pull/9754))
- Bump `@metamask/keyring-snap-sdk` from `^9.2.1` to `^10.0.0` ([#9754](https://github.com/MetaMask/core/pull/9754))
- Bump `@metamask/keyring-controller` from `^27.1.0` to `^27.1.1` ([#9791](https://github.com/MetaMask/core/pull/9791))

## [2.1.1]

### Fixed

- Fix global catch for migration error ([#9720](https://github.com/MetaMask/core/pull/9720))
  - The global catch was only used during automatic migration on vault unlock.
  - It is now properly setup for any migration entry point.

## [2.1.0]

### Added

- Report migration error in case of failure ([#9696](https://github.com/MetaMask/core/pull/9696))
  - The migration is a mandatory and it is not supposed to fail.
  - Reporting should help identifying which step could have failed and help addressing the actual issue.

### Changed

- Bump `@metamask/account-tree-controller` from `^7.5.4` to `^7.5.5` ([#9470](https://github.com/MetaMask/core/pull/9470))
- Bump `@metamask/account-api` from `^1.0.4` to `^1.1.1` ([#9676](https://github.com/MetaMask/core/pull/9676))
- Bump `@metamask/keyring-api` from `^23.5.0` to `^23.7.0` ([#9676](https://github.com/MetaMask/core/pull/9676))
- Bump `@metamask/keyring-snap-sdk` from `^9.2.0` to `^9.2.1` ([#9676](https://github.com/MetaMask/core/pull/9676))

## [2.0.0]

### Added

- Add `getCapabilities` action to expose a Snap's keyring capabilities ([#9377](https://github.com/MetaMask/core/pull/9377))
  - Reads the capabilities the bridge keyring populated from the Snap's manifest, letting consumers decide whether to drive the Snap through the v1 or v2 keyring path.
- **BREAKING:** Add `SnapAccountService:getAccount{Assets,Balances,Transactions}`, `SnapAccountService:resolveAccountAddress`, and `SnapAccountService:setSelectedAccounts` messenger actions ([#9390](https://github.com/MetaMask/core/pull/9390))
  - These actions proxy the corresponding `KeyringClient` (v2) methods, with `snapId` as the first parameter to identify the target Snap.
  - Each call goes through `ensureReady` to guarantee the Snap is ready before the request is sent.
  - `setSelectedAccounts` routes through the keyring's v1 interface for v1 Snaps, and via the RPC client for v2 Snaps.
  - The service messenger now additionally requires `SnapController:handleRequest`.

### Changed

- Bump `@metamask/keyring-api` from `^23.1.0` to `^23.5.0` ([#9249](https://github.com/MetaMask/core/pull/9249), [#9390](https://github.com/MetaMask/core/pull/9390))
- Bump `@metamask/keyring-snap-sdk` from `^9.0.1` to `^9.2.0` ([#9249](https://github.com/MetaMask/core/pull/9249), [#9390](https://github.com/MetaMask/core/pull/9390))
- Bump `@metamask/messenger` from `^1.2.0` to `^2.0.0` ([#9392](https://github.com/MetaMask/core/pull/9392))
- Bump `@metamask/eth-snap-keyring` from `^22.3.0` to `^23.0.0` ([#9390](https://github.com/MetaMask/core/pull/9390))
- Bump `@metamask/account-tree-controller` from `^7.5.3` to `^7.5.4` ([#9429](https://github.com/MetaMask/core/pull/9429))

## [1.0.0]

### Added

- Add `ensureMigrated` ([#8732](https://github.com/MetaMask/core/pull/8732))
  - Migrates the legacy global Snap keyring (v1) to per-Snap keyrings (v2).
  - The migration is triggered automatically whenever a consumer request access to any Snap keyring (v2).
  - If the migration is not successful, it will get retried on the next call.
  - It is concurrent-free and can safely be called by multiple execution flows.
  - Once the migration has run, the legacy Snap keyring will be removed.
  - Selected-account forwarding now targets v2 Snap keyrings.
  - The service messenger now requires the `KeyringController:withKeyringV2Unsafe`.

### Changed

- `SnapAccountService.ensureReady` now automatically creates the Snap keyring (v2) for a given Snap ID if it was not available ([#8732](https://github.com/MetaMask/core/pull/8732))
- Bump `@metamask/eth-snap-keyring` from `^22.0.1` to `^22.3.0` ([#8732](https://github.com/MetaMask/core/pull/8732))
- Bump `@metamask/utils` from `^11.9.0` to `^11.11.0` ([#9074](https://github.com/MetaMask/core/pull/9074))
- Bump `@metamask/keyring-controller` from `^27.0.0` to `^27.1.0` ([#9129](https://github.com/MetaMask/core/pull/9129))
- Bump `@metamask/account-tree-controller` from `^7.5.2` to `^7.5.3` ([#9231](https://github.com/MetaMask/core/pull/9231))

### Removed

- **BREAKING:** Removed `getLegacySnapKeyring` ([#8732](https://github.com/MetaMask/core/pull/8732))
  - The legacy Snap keyring should not be used anymore after the migration has completed.

## [0.3.1]

### Changed

- Bump `@metamask/account-tree-controller` from `^7.5.1` to `^7.5.2` ([#9058](https://github.com/MetaMask/core/pull/9058))
- Bump `@metamask/keyring-controller` from `^26.0.0` to `^27.0.0` ([#9058](https://github.com/MetaMask/core/pull/9058))

## [0.3.0]

### Added

- Add `SnapAccountService:account{AssetList,Balances,Transactions}Updated` events ([#8916](https://github.com/MetaMask/core/pull/8916))

### Changed

- Faster `:getLegacySnapKeyring` ([#8865](https://github.com/MetaMask/core/pull/8865))
  - We now check if the keyring exists with `:withKeyringUnsafe` and returns it right away.
  - If the keyring does not exist yet, we do create it with `:withController` (next calls will then be faster thanks to `:withKeyringUnsafe` pre-check).
- Bump `@metamask/account-tree-controller` from `^7.5.0` to `^7.5.1` ([#8999](https://github.com/MetaMask/core/pull/8999))

### Fixed

- Re-publish account-data update events from `:handleKeyringSnapMessage` without requiring the legacy Snap keyring.
- Prevent double-lock in `:handleKeyringSnapMessage` for some events/methods ([#8860](https://github.com/MetaMask/core/pull/8860))
  - The service messenger now requires the `KeyringController:withKeyringUnsafe` action.
  - We now check if the keyring is available before delegating those messages.
  - We still auto-create the keyring in some specific calls (e.g `notify:accountCreated`).

## Removed

- Removed `init` in favor of synchronous initialization when constructing the service ([#8877](https://github.com/MetaMask/core/pull/8877))

## [0.2.1]

### Changed

- Bump `@metamask/keyring-controller` from `^25.5.0` to `^26.0.0` ([#8912](https://github.com/MetaMask/core/pull/8912))
- Bump `@metamask/account-tree-controller` from `^7.4.0` to `^7.5.0` ([#8912](https://github.com/MetaMask/core/pull/8912))

## [0.2.0]

### Added

- Add `SnapAccountService{GetLegacySnapKeyring,HandleKeyringSnapMessage}Action` ([#8842](https://github.com/MetaMask/core/pull/8842))

## [0.1.0]

### Added

- Add `SnapAccountService` ([#8414](https://github.com/MetaMask/core/pull/8414))
- Add `SnapPlatformWatcher` and `SnapAccountService.ensureReady` ([#8715](https://github.com/MetaMask/core/pull/8715), [#8725](https://github.com/MetaMask/core/pull/8725))
  - Waits for the Snap platform to be ready and for a Snap keyring to appear in `KeyringController` state before allowing Snap account operations.
  - Callers must ensure `init()` has run and the Snap is currently installed, enabled, non-blocked, and declares `endowment:keyring`.
  - `SnapAccountService.ensureReady` now awaits the watcher, so it only resolves once both conditions hold (or rejects if the Snap keyring does not appear within the configured timeout).
  - `SnapAccountService.ensureReady` now throws `Unknown snap: "<id>"` when called with a Snap ID that isn't tracked as an account-management Snap.
- Add `config` option to `SnapAccountService` constructor with a `snapPlatformWatcher` field exposing `ensureOnboardingComplete` and `snapKeyringWaitTimeoutMs` ([#8715](https://github.com/MetaMask/core/pull/8715))
  - Export `SnapAccountServiceConfig` and `SnapPlatformWatcherConfig` types.
- Add `@metamask/keyring-controller` dependency ([#8715](https://github.com/MetaMask/core/pull/8715))
  - The service messenger now requires the `KeyringController:getState` action and `KeyringController:stateChange` event.
- Add `getSnaps` action to `SnapAccountService`, returning the IDs of installed, enabled, non-blocked Snaps that declare the `endowment:keyring` permission ([#8725](https://github.com/MetaMask/core/pull/8725))
  - Export `SnapAccountServiceGetSnapsAction` type.
  - The service now seeds its internal set from `SnapController:getRunnableSnaps` during `init()` and keeps it in sync via `SnapController` lifecycle events (`snapInstalled`, `snapEnabled`, `snapDisabled`, `snapBlocked`, `snapUninstalled`).
  - The service messenger now requires the `SnapController:getRunnableSnaps` action and the five lifecycle events listed above.
- Add `getLegacySnapKeyring` ([#8757](https://github.com/MetaMask/core/pull/8757))
  - This is a concurrent-safe variant of the existing `getSnapKeyring` function that exist on clients.
  - The service messenger now requires the `KeyringController:withController` action.
- Add `handleKeyringSnapMessage` ([#8758](https://github.com/MetaMask/core/pull/8758))
  - This will be the new entry point for consumer that needs to forward keyring events to a account management Snap (instead of using the legacy Snap keyring instance directly).
- Forward selected account group accounts ([#8763](https://github.com/MetaMask/core/pull/8763), [#8770](https://github.com/MetaMask/core/pull/8770))
  - This logic used to live on the clients.
  - The service messenger now requires the `KeyringController:unlock`, `AccountTreeController:selectedAccountGroupChange`, `AccountTreeController:accountGroup{Created,Updated,Removed}` events.
  - The service messenger now requires the `AccountTreeController:getSelectedAccountGroup` and `AccountTreeController:getAccountGroupObject` actions.

### Changed

- Bump `@metamask/messenger` from `^1.1.1` to `^1.2.0` ([#8632](https://github.com/MetaMask/core/pull/8632))
- Bump `@metamask/account-tree-controller` from `^7.3.0` to `^7.4.0` ([#8783](https://github.com/MetaMask/core/pull/8783))

[Unreleased]: https://github.com/MetaMask/core/compare/@metamask/snap-account-service@4.1.1...HEAD
[4.1.1]: https://github.com/MetaMask/core/compare/@metamask/snap-account-service@4.1.0...@metamask/snap-account-service@4.1.1
[4.1.0]: https://github.com/MetaMask/core/compare/@metamask/snap-account-service@4.0.0...@metamask/snap-account-service@4.1.0
[4.0.0]: https://github.com/MetaMask/core/compare/@metamask/snap-account-service@3.0.0...@metamask/snap-account-service@4.0.0
[3.0.0]: https://github.com/MetaMask/core/compare/@metamask/snap-account-service@2.1.2...@metamask/snap-account-service@3.0.0
[2.1.2]: https://github.com/MetaMask/core/compare/@metamask/snap-account-service@2.1.1...@metamask/snap-account-service@2.1.2
[2.1.1]: https://github.com/MetaMask/core/compare/@metamask/snap-account-service@2.1.0...@metamask/snap-account-service@2.1.1
[2.1.0]: https://github.com/MetaMask/core/compare/@metamask/snap-account-service@2.0.0...@metamask/snap-account-service@2.1.0
[2.0.0]: https://github.com/MetaMask/core/compare/@metamask/snap-account-service@1.0.0...@metamask/snap-account-service@2.0.0
[1.0.0]: https://github.com/MetaMask/core/compare/@metamask/snap-account-service@0.3.1...@metamask/snap-account-service@1.0.0
[0.3.1]: https://github.com/MetaMask/core/compare/@metamask/snap-account-service@0.3.0...@metamask/snap-account-service@0.3.1
[0.3.0]: https://github.com/MetaMask/core/compare/@metamask/snap-account-service@0.2.1...@metamask/snap-account-service@0.3.0
[0.2.1]: https://github.com/MetaMask/core/compare/@metamask/snap-account-service@0.2.0...@metamask/snap-account-service@0.2.1
[0.2.0]: https://github.com/MetaMask/core/compare/@metamask/snap-account-service@0.1.0...@metamask/snap-account-service@0.2.0
[0.1.0]: https://github.com/MetaMask/core/releases/tag/@metamask/snap-account-service@0.1.0
