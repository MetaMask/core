# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Uncategorized

- build(deps): bump the external-non-major group across 1 directory with 15 updates ([#12267](https://github.com/MetaMask/core/pull/12267))

## [2.4.1]

### Changed

- Bump `@metamask/transaction-controller` from `^74.9.0` to `^75.0.0` ([#12208](https://github.com/MetaMask/core/pull/12208), [#12261](https://github.com/MetaMask/core/pull/12261))
- Import the moved helpers from `@metamask/byte-utils` and `@metamask/type-utils` instead of `@metamask/utils` ([#12232](https://github.com/MetaMask/core/pull/12232))

## [2.4.0]

### Added

- Add `buildMoneyAccountMultiVaultWithdrawBatch` to redeem Money Account withdrawals from base, premium, or both vaults based on on-chain holdings ([#12133](https://github.com/MetaMask/core/pull/12133))

## [2.3.0]

### Added

- Add `BindingMigrator`, `BindingMigrationCheckContext`, `BindingMigrationCheckResult`, `BindingMigrationContext`, `BindingMigrationPhase`, `BindingMigrationResult` and `BindingMigratorStatus` types, for binding migrators registered with `@metamask/money-account-lifecycle-controller` ([#11782](https://github.com/MetaMask/core/pull/11782))

### Changed

- Add `@metamask/chomp-api-service` dependency ([#11814](https://github.com/MetaMask/core/pull/11814), [#12070](https://github.com/MetaMask/core/pull/12070))
- Bump `@metamask/transaction-controller` from `^74.0.0` to `^74.9.0` ([#11579](https://github.com/MetaMask/core/pull/11579), [#11605](https://github.com/MetaMask/core/pull/11605), [#11669](https://github.com/MetaMask/core/pull/11669), [#11732](https://github.com/MetaMask/core/pull/11732), [#11761](https://github.com/MetaMask/core/pull/11761), [#11784](https://github.com/MetaMask/core/pull/11784), [#11789](https://github.com/MetaMask/core/pull/11789), [#11840](https://github.com/MetaMask/core/pull/11840), [#11926](https://github.com/MetaMask/core/pull/11926), [#11997](https://github.com/MetaMask/core/pull/11997), [#12040](https://github.com/MetaMask/core/pull/12040))
- Bump `@metamask/utils` from `^12.0.1` to `^12.1.0` ([#11474](https://github.com/MetaMask/core/pull/11474), [#11796](https://github.com/MetaMask/core/pull/11796))
- Bump `@ethersproject/abi` from `^5.7.0` to `^5.8.0` ([#11645](https://github.com/MetaMask/core/pull/11645))
- Bump `@ethersproject/contracts` from `^5.7.0` to `^5.8.0` ([#11645](https://github.com/MetaMask/core/pull/11645))

## [2.2.1]

### Changed

- Bump `@metamask/transaction-controller` from `^73.0.0` to `^74.0.0` ([#11289](https://github.com/MetaMask/core/pull/11289), [#11300](https://github.com/MetaMask/core/pull/11300), [#11390](https://github.com/MetaMask/core/pull/11390), [#11472](https://github.com/MetaMask/core/pull/11472))

## [2.2.0]

### Added

- Add support for Node.js 26 ([#10981](https://github.com/MetaMask/core/pull/10981))

### Changed

- Bump `@metamask/transaction-controller` from `^72.0.1` to `^73.0.0` ([#10652](https://github.com/MetaMask/core/pull/10652), [#10772](https://github.com/MetaMask/core/pull/10772), [#10817](https://github.com/MetaMask/core/pull/10817), [#11154](https://github.com/MetaMask/core/pull/11154), [#11203](https://github.com/MetaMask/core/pull/11203))
- Bump `@metamask/utils` from `^12.0.0` to `^12.0.1` ([#11107](https://github.com/MetaMask/core/pull/11107))

## [2.1.0]

### Added

- Add `MONEY_ACCOUNT_PREMIUM_VAULT_CONFIG_FLAG_NAME` and `getMoneyAccountPremiumVaultConfig` for the `moneyAccountPremiumVaultConfig` remote feature flag ([#10430](https://github.com/MetaMask/core/pull/10430))
  - The premium flag is parsed with the same `MoneyAccountVaultConfig` shape as `moneyAccountVaultConfig`; its Veda adapter comes from CHOMP service details.

### Changed

- Bump `@metamask/transaction-controller` from `^72.0.0` to `^72.0.1` ([#10462](https://github.com/MetaMask/core/pull/10462))
- Bump `@ethersproject/abstract-provider` from `^5.7.0` to `^5.8.0` ([#10477](https://github.com/MetaMask/core/pull/10477))

## [2.0.1]

### Changed

- Bump `@metamask/utils` from `^11.12.0` to `^12.0.0` ([#10192](https://github.com/MetaMask/core/pull/10192))
- Bump `@metamask/transaction-controller` from `^70.0.0` to `^72.0.0` ([#10242](https://github.com/MetaMask/core/pull/10242), [#10262](https://github.com/MetaMask/core/pull/10262), [#10386](https://github.com/MetaMask/core/pull/10386), [#10423](https://github.com/MetaMask/core/pull/10423))

## [2.0.0]

### Changed

- **BREAKING:** Drop CommonJS support ([#9536](https://github.com/MetaMask/core/pull/9536))
  - This package is now ESM-only, but can still be used in CommonJS projects via `require(esm)` in modern Node.js versions (22+), or dynamic imports in older Node.js versions.
- **BREAKING:** Bump minimum Node.js version to 22 ([#9976](https://github.com/MetaMask/core/pull/9976))
- **BREAKING:** Bump TypeScript target to ES2022 ([#10019](https://github.com/MetaMask/core/pull/10019))
  - This package now ships ES2022 code, requiring a compatible modern environment or bundler configuration to consume.
- Bump `@metamask/transaction-controller` from `^69.8.0` to `^70.0.0` ([#10124](https://github.com/MetaMask/core/pull/10124), [#10160](https://github.com/MetaMask/core/pull/10160))

## [1.2.0]

### Added

- Add Money Account vault-config helpers, shared by the upgrade controller and clients ([#10072](https://github.com/MetaMask/core/pull/10072))
  - `getMoneyAccountVaultConfig` and `parseMoneyAccountVaultConfig` read and validate the `moneyAccountVaultConfig` remote feature flag into a `MoneyAccountVaultConfig` whose chain id and addresses are known-good `Hex`; `underlyingToken` is optional so flags deployed before that field existed still parse
  - `areMoneyAccountVaultConfigsEqual` compares configs field by field so consumers keyed on the config (bootstraps, caches) can detect changes
  - `MONEY_ACCOUNT_VAULT_CONFIG_FLAG_NAME` names the flag

### Changed

- Bump `@metamask/transaction-controller` from `^69.4.0` to `^69.8.0` ([#9780](https://github.com/MetaMask/core/pull/9780), [#10080](https://github.com/MetaMask/core/pull/10080), [#9798](https://github.com/MetaMask/core/pull/9798), [#9823](https://github.com/MetaMask/core/pull/9823), [#9960](https://github.com/MetaMask/core/pull/9960), [#9969](https://github.com/MetaMask/core/pull/9969), [#10046](https://github.com/MetaMask/core/pull/10046))
- Bump `@metamask/utils` from `^11.11.0` to `^11.12.0` ([#10076](https://github.com/MetaMask/core/pull/10076))

## [1.1.0]

### Added

- Add Money Account transaction batch builders, ported from MetaMask Mobile ([#9680](https://github.com/MetaMask/core/pull/9680))
  - `buildMoneyAccountDepositBatch` builds the approve + deposit call pair, deriving `minimumMint` from the vault lens' `previewDeposit` less a 0.2% slippage tolerance
  - `buildMoneyAccountWithdrawBatch` builds the withdraw + transfer call pair, converting the asset amount to vault shares at the accountant's current rate
  - Both take an `@ethersproject` `Provider` for their read calls, and both throw on a zero amount rather than encoding a call that cannot succeed — a zero-share redemption is rejected by the teller, and a zero-amount deposit mints nothing
  - `buildMoneyAccountDepositPlaceholderBatch` and `buildMoneyAccountWithdrawPlaceholderBatch` resolve their call targets and types without calldata, for placeholder batches that MetaMask Pay re-encodes once the user picks an amount. They perform no vault reads, so they are synchronous and take only `chainId` and `tellerAddress`
  - `getMoneyAccountDepositAssetId` returns the CAIP-19 asset id of the deposit asset for a chain, or `undefined` if mUSD is not deployed there. Clients that want Money Account's Monad-only default apply it at the call site
  - Supporting exports: `applySlippage`, `getSharesForWithdrawal`, `getMoneyAccountDepositAssetAddress`, `TELLER_ABI`, and the `MoneyAccountTxParams`, `MoneyAccountPlaceholderTxParams`, `MoneyAccountDepositBatchResult`, `MoneyAccountDepositPlaceholderBatchResult`, `MoneyAccountWithdrawBatchResult`, `MoneyAccountWithdrawPlaceholderBatchResult`, `BuildMoneyAccountDepositBatchOptions`, `BuildMoneyAccountDepositPlaceholderBatchOptions`, `BuildMoneyAccountWithdrawBatchOptions`, `BuildMoneyAccountWithdrawPlaceholderBatchOptions` types

### Changed

- Type the values of `MUSD_TOKEN_ASSET_ID_BY_CHAIN` as `CaipAssetType` rather than `string` ([#9680](https://github.com/MetaMask/core/pull/9680))
- Bump `@metamask/transaction-controller` from `^69.3.0` to `^69.4.0` ([#9735](https://github.com/MetaMask/core/pull/9735))

## [1.0.0]

### Added

- Add mUSD token constants and guards, ported from MetaMask Mobile ([#9397](https://github.com/MetaMask/core/pull/9397))
  - Constants: `MUSD_TOKEN` (without client icon assets), `MUSD_DECIMALS`, `MUSD_TOKEN_ADDRESS`, `MUSD_TOKEN_ADDRESS_BY_CHAIN`, `MUSD_TOKEN_ASSET_ID_BY_CHAIN`, `MUSD_CURRENCY`, `MUSD_MONEY_ACCOUNT_CHAIN_IDS`
  - Guards: `isMusdToken`, `isMusdTokenOnChain`, `isMusdOnMoneyAccountChain`
- Add `getTokenDisplaySymbol`, ported from MetaMask Mobile, which canonicalises the registry symbol of the mUSD token to its branded casing (`MUSD` → `mUSD`) and passes all other symbols through unchanged ([#9397](https://github.com/MetaMask/core/pull/9397))

[Unreleased]: https://github.com/MetaMask/core/compare/@metamask/money-account-utils@2.4.1...HEAD
[2.4.1]: https://github.com/MetaMask/core/compare/@metamask/money-account-utils@2.4.0...@metamask/money-account-utils@2.4.1
[2.4.0]: https://github.com/MetaMask/core/compare/@metamask/money-account-utils@2.3.0...@metamask/money-account-utils@2.4.0
[2.3.0]: https://github.com/MetaMask/core/compare/@metamask/money-account-utils@2.2.1...@metamask/money-account-utils@2.3.0
[2.2.1]: https://github.com/MetaMask/core/compare/@metamask/money-account-utils@2.2.0...@metamask/money-account-utils@2.2.1
[2.2.0]: https://github.com/MetaMask/core/compare/@metamask/money-account-utils@2.1.0...@metamask/money-account-utils@2.2.0
[2.1.0]: https://github.com/MetaMask/core/compare/@metamask/money-account-utils@2.0.1...@metamask/money-account-utils@2.1.0
[2.0.1]: https://github.com/MetaMask/core/compare/@metamask/money-account-utils@2.0.0...@metamask/money-account-utils@2.0.1
[2.0.0]: https://github.com/MetaMask/core/compare/@metamask/money-account-utils@1.2.0...@metamask/money-account-utils@2.0.0
[1.2.0]: https://github.com/MetaMask/core/compare/@metamask/money-account-utils@1.1.0...@metamask/money-account-utils@1.2.0
[1.1.0]: https://github.com/MetaMask/core/compare/@metamask/money-account-utils@1.0.0...@metamask/money-account-utils@1.1.0
[1.0.0]: https://github.com/MetaMask/core/releases/tag/@metamask/money-account-utils@1.0.0
