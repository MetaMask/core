# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- **BREAKING:** Bump `@ethereumjs/common` from `^4.4.0` to `^10.1.3` and `@ethereumjs/tx` from `^5.4.0` to `^10.1.3` ([#11958](https://github.com/MetaMask/core/pull/11958))
  - Transaction types (`TypedTransaction`, `TypedTxData`, etc.) now come from `@ethereumjs/tx` v10. Consumers must upgrade `@ethereumjs/tx` and `@ethereumjs/common` to v10 and migrate to its renamed API (e.g. `createTx` in place of `TransactionFactory.fromTxData`).
  - Breaking changes in `@ethereumjs/tx` (5.4.0 to 10.1.3):
    - 6.0.0-alpha.1: tx classes were renamed (`FeeMarketEIP1559Transaction` to `FeeMarket1559Tx`, `AccessListEIP2930Transaction` to `AccessList2930Tx`, `BlobEIP4844Transaction` to `Blob4844Tx`). Static constructors are now standalone functions, e.g. `TransactionFactory.fromTxData` to `createTx` and `TransactionFactory.fromSerializedData` to `createTxFromRLP`. `getBaseFee()` is now `getIntrinsicGas()` and `getDataFee()` is now `getDataGas()`. The default hardfork changed from Shanghai to Cancun.
    - 10.0.0: `BaseTransaction` was removed, as were the `AccessListJSON` and `AuthorizationListJSON` properties (use `accessListBytesToJSON` and `authorizationListBytesToJSON`). `EOACode7702Transaction` was renamed to `EOACode7702Tx`. `ecsign` takes an `ecSignOpts` object instead of a plain `chainId`.
    - 10.1.x: Node.js 18 is no longer supported. The EIP-7825 transaction gas limit cap is now validated.
  - Breaking changes in `@ethereumjs/common` (4.4.0 to 10.1.3):
    - 5.0.0-alpha.1: `Common.custom` is now `createCustomCommon`. The chain is passed as a config object (`Mainnet`) instead of the `Chain` enum, and `chainId` in chain configs is a string instead of a `BigInt`. The `customChains` option and `ttd` logic were removed, and the default hardfork changed from Shanghai to Cancun. Parameters are read without topics, e.g. `common.param('ecAddGas')`.
    - 10.0.0: `common.events` now uses `eventemitter3` instead of the Node.js `EventEmitter`. Goerli support was removed.
- Bump `@types/lodash` from `^4.17.27` to `^4.17.28` ([#11843](https://github.com/MetaMask/core/pull/11843))

## [12.1.0]

### Added

- Add XRPL CAIP namespace ([#11786](https://github.com/MetaMask/core/pull/11786))

### Changed

- Bump `semver` from `^7.8.5` to `^7.8.6` ([#11645](https://github.com/MetaMask/core/pull/11645))

## [12.0.2]

### Fixed

- Build declaration files with `exactOptionalPropertyTypes` ([#11337](https://github.com/MetaMask/core/pull/11337))
  - This TypeScript compiler option was accidentally dropped from the build in 12.0.1, so this change restores types to what they were prior to this version.
  - `| undefined` is dropped from `params`, `data` and `stack` fields across `JsonRpcErrorStruct`, `JsonRpcRequestStruct`, `JsonRpcNotificationStruct`, `PendingJsonRpcResponseStruct`, `JsonRpcFailureStruct`, and `JsonRpcResponseStruct`, and in the types inferred from them (e.g., `JsonRpcRequestStruct` and `JsonRpcRequest` now match)

## [12.0.1]

### Added

- Add support for Node.js 26 ([#10981](https://github.com/MetaMask/core/pull/10981))

### Changed

- This package was migrated from `MetaMask/utils` to the `MetaMask/core` monorepo ([#10175](https://github.com/MetaMask/core/pull/10175))
  - See [MetaMask/utils](https://github.com/MetaMask/utils/blob/main/CHANGELOG.md) for the original changelog, which covers every release up to and including `12.0.0`.
- Move `Json`, `Mutable`, `NonEmptyArray`, `PartialOrAbsent`, `RuntimeObject`, `getKnownPropertyNames`, `hasProperty`, `isNullOrUndefined`, `isObject`, and `isPlainObject` to `@metamask/type-utils` ([#10908](https://github.com/MetaMask/core/pull/10908))
  - These are still re-exported from `@metamask/utils`, so the public API is unchanged.
  - It's recommended to import these types and functions from `@metamask/type-utils` instead of `@metamask/utils` going forward.
- Move `AssertionError`, `AssertionErrorConstructor`, `assert`, and `assertExhaustive` to `@metamask/type-utils` ([#10983](https://github.com/MetaMask/core/pull/10983))
  - These are still re-exported from `@metamask/utils`, so the public API is unchanged.
  - It's recommended to import these types and functions from `@metamask/type-utils` instead of `@metamask/utils` going forward.
- Move `ensureError`, `getErrorMessage`, `isErrorWithCode`, `isErrorWithMessage`, `isErrorWithStack`, and `wrapError` to `@metamask/error-utils` ([#10917](https://github.com/MetaMask/core/pull/10917))
  - These are still re-exported from `@metamask/utils`, so the public API is unchanged.
  - It's recommended to import these functions from `@metamask/error-utils` instead of `@metamask/utils` going forward.
- Move `FileSandbox`, `createSandbox`, `directoryExists`, `ensureDirectoryStructureExists`, `fileExists`, `forceRemove`, `readFile`, `readJsonFile`, `writeFile`, and `writeJsonFile` to `@metamask/node-utils` ([#10926](https://github.com/MetaMask/core/pull/10926))
  - These are still re-exported from `@metamask/utils/node`, so the public API is unchanged.
  - It's recommended to import these types and functions from `@metamask/node-utils` instead of `@metamask/utils/node` going forward.
- Move `Bytes`, `Hex`, `HEX_REGEX`, `STRICT_HEX_REGEX`, `add0x`, `areUint8ArraysEqual`, `assertIsBytes`, `assertIsHexString`, `assertIsStrictHexString`, `base64ToBytes`, `bigIntToBytes`, `bigIntToHex`, `bytesToBase64`, `bytesToBigInt`, `bytesToHex`, `bytesToNumber`, `bytesToSignedBigInt`, `bytesToString`, `concatBytes`, `createDataView`, `hexToBigInt`, `hexToBytes`, `hexToNumber`, `isBytes`, `isHexString`, `isStrictHexString`, `numberToBytes`, `numberToHex`, `remove0x`, `signedBigIntToBytes`, `stringToBytes`, and `valueToBytes` to `@metamask/byte-utils` ([#11037](https://github.com/MetaMask/core/pull/11037))
  - These are still re-exported from `@metamask/utils`, so the public API is unchanged.
  - It's recommended to import these types and functions from `@metamask/byte-utils` instead of `@metamask/utils` going forward.
- Bump `uuid` from `^9.0.1` to `^11.1.1` ([#10243](https://github.com/MetaMask/core/pull/10243))
- Bump `semver` from `^7.6.3` to `^7.8.5` ([#10443](https://github.com/MetaMask/core/pull/10443))
- Bump `pony-cause` from `^2.1.10` to `^2.1.11` ([#10440](https://github.com/MetaMask/core/pull/10440))
- Bump `@types/lodash` from `^4.17.20` to `^4.17.27` ([#10435](https://github.com/MetaMask/core/pull/10435), [#10832](https://github.com/MetaMask/core/pull/10832), [#11081](https://github.com/MetaMask/core/pull/11081))
- Bump `lodash` from `^4.17.21` to `^4.18.1` ([#10447](https://github.com/MetaMask/core/pull/10447))
- Bump `debug` from `^4.3.4` to `^4.4.3` ([#10523](https://github.com/MetaMask/core/pull/10523))
- Bump `@metamask/byte-utils` from `^0.0.0` to `^0.1.0` ([#11107](https://github.com/MetaMask/core/pull/11107))
- Bump `@metamask/error-utils` from `^0.0.0` to `^0.1.0` ([#11107](https://github.com/MetaMask/core/pull/11107))
- Bump `@metamask/node-utils` from `^0.0.0` to `^0.1.0` ([#11107](https://github.com/MetaMask/core/pull/11107))
- Bump `@metamask/type-utils` from `^0.0.0` to `^0.1.0` ([#11107](https://github.com/MetaMask/core/pull/11107))

### Fixed

- Narrow byte helper return types to `Uint8Array<ArrayBuffer>` ([#10617](https://github.com/MetaMask/core/pull/10617))
  - These functions already returned a `Uint8Array` backed by an `ArrayBuffer`, but were typed as returning `Uint8Array<ArrayBufferLike>`.

[Unreleased]: https://github.com/MetaMask/core/compare/@metamask/utils@12.1.0...HEAD
[12.1.0]: https://github.com/MetaMask/core/compare/@metamask/utils@12.0.2...@metamask/utils@12.1.0
[12.0.2]: https://github.com/MetaMask/core/compare/@metamask/utils@12.0.1...@metamask/utils@12.0.2
[12.0.1]: https://github.com/MetaMask/core/releases/tag/@metamask/utils@12.0.1
