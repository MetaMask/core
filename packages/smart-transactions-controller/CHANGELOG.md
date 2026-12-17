# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [28.0.1]

### Uncategorized

- test: switch coverage provider from V8 back to Istanbul ([#11979](https://github.com/MetaMask/core/pull/11979))
- chore(deps): bump the external-non-major group across 1 directory with 7 updates ([#11965](https://github.com/MetaMask/core/pull/11965))
- chore(deps): bump the external-non-major group across 1 directory with 17 updates ([#11815](https://github.com/MetaMask/core/pull/11815))
- chore: add vite as a devDependency to packages using vitest ([#11661](https://github.com/MetaMask/core/pull/11661))
- Revert "Release 1441.0.0 (#11653)" ([#11665](https://github.com/MetaMask/core/pull/11665))
- Release 1441.0.0 ([#11653](https://github.com/MetaMask/core/pull/11653))
- chore(deps): bump the external-non-major group across 1 directory with 23 updates ([#11645](https://github.com/MetaMask/core/pull/11645))
- chore: bump vitest stack to 5.1.1 ([#11607](https://github.com/MetaMask/core/pull/11607))

### Changed

- Bump `@metamask/transaction-controller` from `^74.2.0` to `^74.10.0` ([#11669](https://github.com/MetaMask/core/pull/11669), [#11732](https://github.com/MetaMask/core/pull/11732), [#11761](https://github.com/MetaMask/core/pull/11761), [#11784](https://github.com/MetaMask/core/pull/11784), [#11789](https://github.com/MetaMask/core/pull/11789), [#11840](https://github.com/MetaMask/core/pull/11840), [#11926](https://github.com/MetaMask/core/pull/11926), [#11997](https://github.com/MetaMask/core/pull/11997), [#12040](https://github.com/MetaMask/core/pull/12040), [#12208](https://github.com/MetaMask/core/pull/12208))
- Bump `@metamask/utils` from `^12.0.2` to `^12.1.0` ([#11796](https://github.com/MetaMask/core/pull/11796))
- Bump `@metamask/sentinel-api-service` from `^2.3.0` to `^2.5.0` ([#11869](https://github.com/MetaMask/core/pull/11869), [#12040](https://github.com/MetaMask/core/pull/12040))
- Bump `@metamask/polling-controller` from `^17.0.0` to `^17.1.0` ([#11936](https://github.com/MetaMask/core/pull/11936))
- Bump `@metamask/controller-utils` from `^13.0.0` to `^13.1.0` ([#11966](https://github.com/MetaMask/core/pull/11966))
- Bump `@metamask/network-controller` from `^38.0.1` to `^38.0.2` ([#12009](https://github.com/MetaMask/core/pull/12009))
- Bump `@metamask/eth-json-rpc-provider` from `^7.0.0` to `^7.1.0` ([#12099](https://github.com/MetaMask/core/pull/12099))
- Bump `@metamask/remote-feature-flag-controller` from `^7.0.0` to `^7.1.0` ([#12099](https://github.com/MetaMask/core/pull/12099))
- Import the moved helpers from `@metamask/byte-utils` and `@metamask/type-utils` instead of `@metamask/utils` ([#12242](https://github.com/MetaMask/core/pull/12242))

## [28.0.0]

### Added

- **BREAKING:** Use `@metamask/sentinel-api-service` for all Sentinel API calls instead of calling the endpoints directly ([#11516](https://github.com/MetaMask/core/pull/11516))
  - Consumers must construct a `SentinelApiService` and delegate the `SentinelApiService:getNetwork`, `SentinelApiService:getFees`, `SentinelApiService:submitTransactions`, `SentinelApiService:cancel` and `SentinelApiService:getBatchStatus` actions to the `SmartTransactionsController` messenger.
  - `fetchLiveness` now calls `SentinelApiService:getNetwork`, and `getFees` calls `SentinelApiService:getFees`. The `getFees` return type is unchanged.
  - `submitSignedTransactions` now calls `SentinelApiService:submitTransactions`. `signedCanceledTransactions` is forwarded as `rawCancelTxs`, and `SignedTransactionWithMetadata.tx` is now typed as `Hex`.
  - `cancelSmartTransaction` now calls `SentinelApiService:cancel`. It still accepts `uuid` and an optional `networkClientId`, and still resolves to `void`.
  - `fetchSmartTransactionsStatus` now calls `SentinelApiService:getBatchStatus`. It still resolves to a `Record<string, SmartTransactionsStatus>` keyed by UUID.
  - A non-2xx response from `submitTransactions`, `getFees`, `getBatchStatus`, or `cancel` is still thrown as `Fetch error: <status>` with the response body on `data`.
  - A batch status response that does not match the Sentinel batch status schema now throws instead of being processed.
  - Remove `AuthenticationController:getBearerToken` from `SmartTransactionsControllerMessenger`'s allowed actions; consumers must stop delegating it to the `SmartTransactionsController` messenger (delegate it to the `SentinelApiService` messenger instead). `@metamask/profile-sync-controller` is no longer a dependency.
  - `Feature` and `Kind` are no longer exported. `SentinelMeta` is now re-exported from `@metamask/sentinel-api-service`.
  - Re-export `SentinelCancellationReason`, `SentinelMinedTxStatus` and `SentinelOriginalTransactionStatus` from `@metamask/sentinel-api-service`, and use them for the `cancellationReason`, `minedTx` and `originalTransactionStatus` types of `SmartTransactionsStatus`.
  - `calculateStatus` no longer special-cases `minedTx === 'unknown'`; any unrecognised `minedTx` value resolves to `SmartTransactionStatuses.UNKNOWN`.
  - Remove `SmartTransactionMinedTx`, `SmartTransactionCancellationReason` and `OriginalTransactionStatus`; use `SentinelMinedTxStatus`, `SentinelCancellationReason` and `SentinelOriginalTransactionStatus` instead. The string values are unchanged, but members are PascalCase (e.g. `SmartTransactionMinedTx.NOT_MINED` becomes `SentinelMinedTxStatus.NotMined`). `SmartTransactionMinedTx.UNKNOWN` has no replacement.

### Changed

- Bump `@metamask/transaction-controller` from `^74.1.0` to `^74.2.0` ([#11605](https://github.com/MetaMask/core/pull/11605))

## [27.3.0]

### Added

- Add optional `accountHardwareType` to sentinel transaction metadata ([#10842](https://github.com/MetaMask/core/pull/10842))

### Changed

- Bump `@metamask/transaction-controller` from `^74.0.0` to `^74.1.0` ([#11579](https://github.com/MetaMask/core/pull/11579))
- Bump `@metamask/profile-sync-controller` from `^36.1.1` to `^36.1.2` ([#11474](https://github.com/MetaMask/core/pull/11474))
- Bump `@metamask/utils` from `^12.0.1` to `^12.0.2` ([#11474](https://github.com/MetaMask/core/pull/11474))

## [27.2.3]

### Changed

- Bump `@metamask/profile-sync-controller` from `^36.0.0` to `^36.1.1` ([#11396](https://github.com/MetaMask/core/pull/11396), [#11419](https://github.com/MetaMask/core/pull/11419))
- Bump `@metamask/network-controller` from `^38.0.0` to `^38.0.1` ([#11447](https://github.com/MetaMask/core/pull/11447))
- Bump `@metamask/transaction-controller` from `^73.1.2` to `^74.0.0` ([#11472](https://github.com/MetaMask/core/pull/11472))

## [27.2.2]

### Changed

- Bump `@metamask/transaction-controller` from `^73.0.0` to `^73.1.2` ([#11289](https://github.com/MetaMask/core/pull/11289), [#11300](https://github.com/MetaMask/core/pull/11300), [#11390](https://github.com/MetaMask/core/pull/11390))
- Bump `@metamask/network-controller` from `^37.1.1` to `^38.0.0` ([#11390](https://github.com/MetaMask/core/pull/11390))

## [27.2.1]

### Changed

- Bump `@metamask/transaction-controller` from `^72.2.1` to `^73.0.0` ([#11154](https://github.com/MetaMask/core/pull/11154), [#11203](https://github.com/MetaMask/core/pull/11203))
- Bump `@metamask/utils` from `^12.0.0` to `^12.0.1` ([#11107](https://github.com/MetaMask/core/pull/11107))

## [27.2.0]

### Added

- Add support for Node.js 26 ([#10981](https://github.com/MetaMask/core/pull/10981))

### Changed

- Bump `@metamask/network-controller` from `^37.1.0` to `^37.1.1` ([#10982](https://github.com/MetaMask/core/pull/10982))
- Bump `@metamask/profile-sync-controller` from `^35.0.0` to `^36.0.0` ([#11092](https://github.com/MetaMask/core/pull/11092))

## [27.1.1]

### Changed

- Bump `reselect` from `^5.1.1` to `^5.3.0` ([#10532](https://github.com/MetaMask/core/pull/10532))
- Bump `@metamask/profile-sync-controller` from `^34.0.0` to `^35.0.0` ([#10752](https://github.com/MetaMask/core/pull/10752), [#10756](https://github.com/MetaMask/core/pull/10756), [#10761](https://github.com/MetaMask/core/pull/10761), [#10905](https://github.com/MetaMask/core/pull/10905), [#10925](https://github.com/MetaMask/core/pull/10925))
- Bump `@babel/runtime` from `^7.23.9` to `^7.29.7` ([#10711](https://github.com/MetaMask/core/pull/10711))
- Bump `@metamask/transaction-controller` from `^72.1.0` to `^72.2.1` ([#10772](https://github.com/MetaMask/core/pull/10772), [#10817](https://github.com/MetaMask/core/pull/10817))
- Bump `@metamask/base-controller` from `^10.0.0` to `^10.1.0` ([#10864](https://github.com/MetaMask/core/pull/10864))
- Bump `@metamask/network-controller` from `^37.0.1` to `^37.1.0` ([#10864](https://github.com/MetaMask/core/pull/10864))

## [27.1.0]

### Changed

- Expose structured fetch error data ([#10494](https://github.com/MetaMask/core/pull/10494))
- Export `getErrorData` util to parse Sentinel API errors ([#10642](https://github.com/MetaMask/core/pull/10642))
- Bump `@metamask/transaction-controller` from `^72.0.0` to `^72.1.0` ([#10462](https://github.com/MetaMask/core/pull/10462), [#10652](https://github.com/MetaMask/core/pull/10652))
- Bump `@ethersproject/bytes` from `^5.7.0` to `^5.8.0` ([#10480](https://github.com/MetaMask/core/pull/10480))
- Bump `lodash-es` from `^4.17.21` to `^4.18.1` ([#10447](https://github.com/MetaMask/core/pull/10447))
- Bump `@ethersproject/transactions` from `^5.7.0` to `^5.8.0` ([#10483](https://github.com/MetaMask/core/pull/10483))
- Bump `@metamask/network-controller` from `^37.0.0` to `^37.0.1` ([#10658](https://github.com/MetaMask/core/pull/10658))
- Bump `@metamask/profile-sync-controller` from `^33.0.0` to `^34.0.0` ([#10662](https://github.com/MetaMask/core/pull/10662))

## [27.0.3]

### Changed

- Bump `@metamask/profile-sync-controller` from `^32.3.1` to `^33.0.0` ([#10459](https://github.com/MetaMask/core/pull/10459))

## [27.0.2]

### Changed

- Bump `@metamask/profile-sync-controller` from `^32.0.0` to `^32.3.1` ([#10184](https://github.com/MetaMask/core/pull/10184), [#10220](https://github.com/MetaMask/core/pull/10220), [#10348](https://github.com/MetaMask/core/pull/10348), [#10409](https://github.com/MetaMask/core/pull/10409), [#10418](https://github.com/MetaMask/core/pull/10418))
- Bump `@metamask/utils` from `^11.12.0` to `^12.0.0` ([#10192](https://github.com/MetaMask/core/pull/10192))
- Bump `@metamask/transaction-controller` from `^70.0.0` to `^72.0.0` ([#10242](https://github.com/MetaMask/core/pull/10242), [#10262](https://github.com/MetaMask/core/pull/10262), [#10386](https://github.com/MetaMask/core/pull/10386), [#10423](https://github.com/MetaMask/core/pull/10423))

## [27.0.1]

### Changed

- Bump `@metamask/profile-sync-controller` from `^31.0.0` to `^32.0.0` ([#10166](https://github.com/MetaMask/core/pull/10166))

## [27.0.0]

### Changed

- **BREAKING:** Drop CommonJS support ([#9536](https://github.com/MetaMask/core/pull/9536))
  - This package is now ESM-only, but can still be used in CommonJS projects via `require(esm)` in modern Node.js versions (22+), or dynamic imports in older Node.js versions.
- **BREAKING:** Bump minimum Node.js version to 22 ([#9976](https://github.com/MetaMask/core/pull/9976))
- **BREAKING:** Bump TypeScript target to ES2022 ([#10019](https://github.com/MetaMask/core/pull/10019))
  - This package now ships ES2022 code, requiring a compatible modern environment or bundler configuration to consume.
- Bump `@metamask/base-controller` from `^9.1.0` to `^10.0.0` ([#10160](https://github.com/MetaMask/core/pull/10160))
- Bump `@metamask/controller-utils` from `^12.3.0` to `^13.0.0` ([#10160](https://github.com/MetaMask/core/pull/10160))
- Bump `@metamask/eth-json-rpc-provider` from `^6.0.1` to `^7.0.0` ([#10160](https://github.com/MetaMask/core/pull/10160))
- Bump `@metamask/messenger` from `^2.0.0` to `^3.0.0` ([#10160](https://github.com/MetaMask/core/pull/10160))
- Bump `@metamask/network-controller` from `^36.0.0` to `^37.0.0` ([#10160](https://github.com/MetaMask/core/pull/10160))
- Bump `@metamask/polling-controller` from `^16.0.9` to `^17.0.0` ([#10160](https://github.com/MetaMask/core/pull/10160))
- Bump `@metamask/profile-sync-controller` from `^30.0.0` to `^31.0.0` ([#10160](https://github.com/MetaMask/core/pull/10160))
- Bump `@metamask/remote-feature-flag-controller` from `^6.1.1` to `^7.0.0` ([#10160](https://github.com/MetaMask/core/pull/10160))
- Bump `@metamask/transaction-controller` from `^69.8.1` to `^70.0.0` ([#10160](https://github.com/MetaMask/core/pull/10160))

## [26.0.1]

### Changed

- Bump `@metamask/transaction-controller` from `^69.6.1` to `^69.8.1` ([#10046](https://github.com/MetaMask/core/pull/10046), [#10080](https://github.com/MetaMask/core/pull/10080), [#10124](https://github.com/MetaMask/core/pull/10124))
- Bump `@metamask/utils` from `^11.11.0` to `^11.12.0` ([#10076](https://github.com/MetaMask/core/pull/10076))
- Bump `@metamask/remote-feature-flag-controller` from `^6.1.0` to `^6.1.1` ([#10129](https://github.com/MetaMask/core/pull/10129))
- Bump `@metamask/profile-sync-controller` from `^29.0.0` to `^30.0.0` ([#10139](https://github.com/MetaMask/core/pull/10139))

## [26.0.0]

### Changed

- Bump `@metamask/remote-feature-flag-controller` from `^6.0.0` to `^6.1.0` ([#9980](https://github.com/MetaMask/core/pull/9980))

### Removed

- **BREAKING:** Remove `API_BASE_URL` export and STX migration feature flags (`stxMigrationGetFees`, `stxMigrationSubmitTransactions`, `stxMigrationCancel`, `stxMigrationBatchStatus`) — all API calls now always route to the sentinel API ([#9996](https://github.com/MetaMask/core/pull/9996))

## [25.1.1]

### Changed

- Bump `@metamask/transaction-controller` from `^69.5.0` to `^69.6.1` ([#9798](https://github.com/MetaMask/core/pull/9798), [#9823](https://github.com/MetaMask/core/pull/9823), [#9960](https://github.com/MetaMask/core/pull/9960), [#9969](https://github.com/MetaMask/core/pull/9969))
- Bump `@metamask/superstruct` from `^3.1.0` to `^3.4.1` ([#9754](https://github.com/MetaMask/core/pull/9754))
- Bump `@metamask/remote-feature-flag-controller` from `^5.0.0` to `^6.0.0` ([#9945](https://github.com/MetaMask/core/pull/9945))
- Bump `@metamask/network-controller` from `^35.0.1` to `^36.0.0` ([#9969](https://github.com/MetaMask/core/pull/9969))

## [25.1.0]

### Changed

- Add Robinhood mainnet tx-sentinel URL ([#9783](https://github.com/MetaMask/core/pull/9783))
- Bump `@metamask/transaction-controller` from `^69.4.0` to `^69.5.0` ([#9780](https://github.com/MetaMask/core/pull/9780))
- Bump `@metamask/superstruct` from `^3.1.0` to `^3.4.1` ([#9754](https://github.com/MetaMask/core/pull/9754))

## [25.0.3]

### Changed

- Bump `@metamask/network-controller` from `^35.0.0` to `^35.0.1` ([#9758](https://github.com/MetaMask/core/pull/9758))
- Bump `@metamask/profile-sync-controller` from `^28.3.0` to `^29.0.0` ([#9779](https://github.com/MetaMask/core/pull/9779))

## [25.0.2]

### Changed

- Bump `@metamask/transaction-controller` from `^69.0.0` to `^69.4.0` ([#9568](https://github.com/MetaMask/core/pull/9568), [#9589](https://github.com/MetaMask/core/pull/9589), [#9593](https://github.com/MetaMask/core/pull/9593), [#9693](https://github.com/MetaMask/core/pull/9693), [#9735](https://github.com/MetaMask/core/pull/9735))
- Bump `@metamask/network-controller` from `^34.0.0` to `^35.0.0` ([#9735](https://github.com/MetaMask/core/pull/9735))
- Bump `@metamask/polling-controller` from `^16.0.8` to `^16.0.9` ([#9735](https://github.com/MetaMask/core/pull/9735))
- Bump `@metamask/remote-feature-flag-controller` from `^4.2.2` to `^5.0.0` ([#9735](https://github.com/MetaMask/core/pull/9735))

## [25.0.1]

### Changed

- Bump `@metamask/transaction-controller` from `^68.3.0` to `^69.0.0` ([#9456](https://github.com/MetaMask/core/pull/9456), [#9470](https://github.com/MetaMask/core/pull/9470))
- Bump `@metamask/profile-sync-controller` from `^28.2.0` to `^28.3.0` ([#9463](https://github.com/MetaMask/core/pull/9463))

## [25.0.0]

### Changed

- **BREAKING:** Fail the associated regular transaction via the new `TransactionController:failTransaction` action instead of `TransactionController:updateTransaction` when a smart transaction is cancelled ([#9400](https://github.com/MetaMask/core/pull/9400))
  - Consumers must now grant the smart transactions controller messenger access to the `TransactionController:failTransaction` action (previously `TransactionController:updateTransaction`).
  - `updateTransaction` only patches state and does not emit transaction lifecycle events, so consumers that react to `transactionFailed`/`transactionStatusUpdated` (e.g. the bridge status controller and metrics) were never notified, leaving cancelled smart transactions — such as bridges — stuck as pending indefinitely.
- Bump `@metamask/messenger` from `^1.2.0` to `^2.0.0` ([#9392](https://github.com/MetaMask/core/pull/9392))
- Bump `@metamask/transaction-controller` from `^68.2.2` to `^68.3.0` ([#9421](https://github.com/MetaMask/core/pull/9421))

## [24.2.4]

### Changed

- Bump `@metamask/transaction-controller` from `^68.1.1` to `^68.2.2` ([#9253](https://github.com/MetaMask/core/pull/9253), [#9337](https://github.com/MetaMask/core/pull/9337), [#9349](https://github.com/MetaMask/core/pull/9349))
- Bump `@metamask/network-controller` from `^33.0.0` to `^34.0.0` ([#9349](https://github.com/MetaMask/core/pull/9349))
- Bump `@metamask/polling-controller` from `^16.0.7` to `^16.0.8` ([#9349](https://github.com/MetaMask/core/pull/9349))

## [24.2.3]

### Changed

- Bump `@metamask/transaction-controller` from `^68.0.1` to `^68.1.1` ([#9203](https://github.com/MetaMask/core/pull/9203), [#9218](https://github.com/MetaMask/core/pull/9218))
- Bump `@metamask/controller-utils` from `^12.2.0` to `^12.3.0` ([#9218](https://github.com/MetaMask/core/pull/9218))
- Bump `@metamask/network-controller` from `^32.0.0` to `^33.0.0` ([#9218](https://github.com/MetaMask/core/pull/9218))
- Bump `@metamask/polling-controller` from `^16.0.6` to `^16.0.7` ([#9218](https://github.com/MetaMask/core/pull/9218))

## [24.2.2]

### Changed

- This package was migrated from `MetaMask/smart-transactions-controller` to the `MetaMask/core` monorepo ([#9139](https://github.com/MetaMask/core/pull/9139))
  - See [MetaMask/smart-transactions-controller](https://github.com/MetaMask/smart-transactions-controller/blob/main/CHANGELOG.md) for the original changelog.
- Bump `@metamask/transaction-controller` from `^68.0.0` to `^68.0.1` ([#9177](https://github.com/MetaMask/core/pull/9177))
- Drop unused dependencies `@ethereumjs/tx`, `@ethereumjs/util`, and `fast-json-patch` ([#9139](https://github.com/MetaMask/core/pull/9139))

[Unreleased]: https://github.com/MetaMask/core/compare/@metamask/smart-transactions-controller@28.0.1...HEAD
[28.0.1]: https://github.com/MetaMask/core/compare/@metamask/smart-transactions-controller@28.0.0...@metamask/smart-transactions-controller@28.0.1
[28.0.0]: https://github.com/MetaMask/core/compare/@metamask/smart-transactions-controller@27.3.0...@metamask/smart-transactions-controller@28.0.0
[27.3.0]: https://github.com/MetaMask/core/compare/@metamask/smart-transactions-controller@27.2.3...@metamask/smart-transactions-controller@27.3.0
[27.2.3]: https://github.com/MetaMask/core/compare/@metamask/smart-transactions-controller@27.2.2...@metamask/smart-transactions-controller@27.2.3
[27.2.2]: https://github.com/MetaMask/core/compare/@metamask/smart-transactions-controller@27.2.1...@metamask/smart-transactions-controller@27.2.2
[27.2.1]: https://github.com/MetaMask/core/compare/@metamask/smart-transactions-controller@27.2.0...@metamask/smart-transactions-controller@27.2.1
[27.2.0]: https://github.com/MetaMask/core/compare/@metamask/smart-transactions-controller@27.1.1...@metamask/smart-transactions-controller@27.2.0
[27.1.1]: https://github.com/MetaMask/core/compare/@metamask/smart-transactions-controller@27.1.0...@metamask/smart-transactions-controller@27.1.1
[27.1.0]: https://github.com/MetaMask/core/compare/@metamask/smart-transactions-controller@27.0.3...@metamask/smart-transactions-controller@27.1.0
[27.0.3]: https://github.com/MetaMask/core/compare/@metamask/smart-transactions-controller@27.0.2...@metamask/smart-transactions-controller@27.0.3
[27.0.2]: https://github.com/MetaMask/core/compare/@metamask/smart-transactions-controller@27.0.1...@metamask/smart-transactions-controller@27.0.2
[27.0.1]: https://github.com/MetaMask/core/compare/@metamask/smart-transactions-controller@27.0.0...@metamask/smart-transactions-controller@27.0.1
[27.0.0]: https://github.com/MetaMask/core/compare/@metamask/smart-transactions-controller@26.0.1...@metamask/smart-transactions-controller@27.0.0
[26.0.1]: https://github.com/MetaMask/core/compare/@metamask/smart-transactions-controller@26.0.0...@metamask/smart-transactions-controller@26.0.1
[26.0.0]: https://github.com/MetaMask/core/compare/@metamask/smart-transactions-controller@25.1.1...@metamask/smart-transactions-controller@26.0.0
[25.1.1]: https://github.com/MetaMask/core/compare/@metamask/smart-transactions-controller@25.1.0...@metamask/smart-transactions-controller@25.1.1
[25.1.0]: https://github.com/MetaMask/core/compare/@metamask/smart-transactions-controller@25.0.3...@metamask/smart-transactions-controller@25.1.0
[25.0.3]: https://github.com/MetaMask/core/compare/@metamask/smart-transactions-controller@25.0.2...@metamask/smart-transactions-controller@25.0.3
[25.0.2]: https://github.com/MetaMask/core/compare/@metamask/smart-transactions-controller@25.0.1...@metamask/smart-transactions-controller@25.0.2
[25.0.1]: https://github.com/MetaMask/core/compare/@metamask/smart-transactions-controller@25.0.0...@metamask/smart-transactions-controller@25.0.1
[25.0.0]: https://github.com/MetaMask/core/compare/@metamask/smart-transactions-controller@24.2.4...@metamask/smart-transactions-controller@25.0.0
[24.2.4]: https://github.com/MetaMask/core/compare/@metamask/smart-transactions-controller@24.2.3...@metamask/smart-transactions-controller@24.2.4
[24.2.3]: https://github.com/MetaMask/core/compare/@metamask/smart-transactions-controller@24.2.2...@metamask/smart-transactions-controller@24.2.3
[24.2.2]: https://github.com/MetaMask/core/releases/tag/@metamask/smart-transactions-controller@24.2.2
