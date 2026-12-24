# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- **BREAKING:** Change `Duration`, `JsonSize` and `KnownCaipNamespace` from enums to `as const` objects, each with a type of the same name ([#12296](https://github.com/MetaMask/core/pull/12296))
  - If you access a member at runtime (e.g. `KnownCaipNamespace.Eip155`) or use the whole type (e.g. `function f(namespace: KnownCaipNamespace)`), you do not have to change anything.
  - If you use a member as a type (e.g. `namespace: KnownCaipNamespace.Eip155`), this is breaking. Use `typeof KnownCaipNamespace.Eip155` instead.
  - `Duration` and `JsonSize` no longer have numeric reverse mappings (e.g. `Duration[1000]`), so `Object.values(Duration)` now returns only the values.
  - A value typed as plain `number` is no longer assignable to `Duration` or `JsonSize`, e.g. `inMilliseconds(2, unit)` with `unit: number`. Type it as `Duration`.
  - Object literals and `as const` assertions that include these members may now infer literal types instead of `string` or `number`. Annotate the variable (e.g. `CaipChainId`) if you need the wider type.
- **BREAKING:** Bump `@ethereumjs/common` from `^4.4.0` to `^10.1.3` and `@ethereumjs/tx` from `^5.4.0` to `^10.1.3` ([#11958](https://github.com/MetaMask/core/pull/11958))
  - Transaction types (`TypedTransaction`, `TypedTxData`, etc.) now come from `@ethereumjs/tx` v10. Consumers must upgrade `@ethereumjs/tx` and `@ethereumjs/common` to v10 and migrate to its renamed API (e.g. `createTx` in place of `TransactionFactory.fromTxData`).
- Bump `@types/lodash` from `^4.17.27` to `^4.17.28` ([#11843](https://github.com/MetaMask/core/pull/11843))
- Bump `@noble/hashes` from `^1.8.0` to `^2.5.0` ([#12137](https://github.com/MetaMask/core/pull/12137))
- Remove the `@metamask/node-utils` dependency, which is no longer used ([#12243](https://github.com/MetaMask/core/pull/12243))
- Bump `@ethereumjs/tx` from `^10.1.3` to `^10.2.0` ([#12305](https://github.com/MetaMask/core/pull/12305))

### Deprecated

- Deprecate the type-only re-exports of helpers that moved to other packages ([#12243](https://github.com/MetaMask/core/pull/12243))
  - Import `Bytes` and `Hex` from `@metamask/byte-utils` instead.
  - Import `AssertionErrorConstructor`, `Json`, `Mutable`, `NonEmptyArray`, `PartialOrAbsent`, `PublicInterface` and `RuntimeObject` from `@metamask/type-utils` instead. `PlainObject` is `RuntimeObject` there.

### Removed

- **BREAKING:** Remove the re-exports of helper functions and classes that moved to other packages ([#12243](https://github.com/MetaMask/core/pull/12243))
  - Import these from `@metamask/byte-utils` instead: `HEX_REGEX`, `STRICT_HEX_REGEX`, `add0x`, `areUint8ArraysEqual`, `assertIsBytes`, `assertIsHexString`, `assertIsStrictHexString`, `base64ToBytes`, `bigIntToBytes`, `bigIntToHex`, `bytesToBase64`, `bytesToBigInt`, `bytesToHex`, `bytesToNumber`, `bytesToSignedBigInt`, `bytesToString`, `concatBytes`, `createDataView`, `hexToBigInt`, `hexToBytes`, `hexToNumber`, `isBytes`, `isHexString`, `isStrictHexString`, `numberToBytes`, `numberToHex`, `remove0x`, `signedBigIntToBytes`, `stringToBytes`, `valueToBytes`.
  - Import these from `@metamask/error-utils` instead: `ensureError`, `getErrorMessage`, `isErrorWithCode`, `isErrorWithMessage`, `isErrorWithStack`, `wrapError`.
  - Import these from `@metamask/type-utils` instead: `AssertionError`, `assert`, `assertExhaustive`, `getKnownPropertyNames`, `hasProperty`, `isNonEmptyArray`, `isNullOrUndefined`, `isObject`, `isPlainObject`.
  - Import these from `@metamask/node-utils` instead of `@metamask/utils/node`: `FileSandbox`, `createSandbox`, `directoryExists`, `ensureDirectoryStructureExists`, `fileExists`, `forceRemove`, `readFile`, `readJsonFile`, `writeFile`, `writeJsonFile`.
  - `@metamask/utils/node` remains but now only re-exports `@metamask/utils`.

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
