# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Add `createTypedDataNormalizationMiddleware`, which replaces each value in the typed data of `eth_signTypedData_v3` and `eth_signTypedData_v4` requests with the value that is signed for it ([#12039](https://github.com/MetaMask/core/pull/12039))
  - Add it before any middleware that reads the typed data, so that the typed data that is displayed and validated is the typed data that is signed.
  - The values are normalized with `TypedDataUtils.normalizeTypedData` from `@metamask/eth-sig-util`. For example, an `address` value that is a decimal string is replaced with the hex address that is signed.
  - Typed data that is a JSON string and is already normalized, or that cannot be parsed, is not changed. Typed data that is an object is always replaced with a JSON string, as `SignatureController` does.
  - Requests with an invalid `domain.verifyingContract` are not changed, so `createWalletMiddleware` still rejects them, and clients that do not validate it still handle them as before.
  - `domain.chainId` is not changed, so chain ID checks accept the same values as before.
  - Typed data with a number that is too large to be finite, such as `1e400`, keeps the number, so it can be signed, or fails to be signed, as before.

### Changed

- **BREAKING:** `createWalletMiddleware` now passes normalized typed data to `processTypedMessageV3` and `processTypedMessageV4` ([#12039](https://github.com/MetaMask/core/pull/12039))
  - The typed data is normalized in the same way as by `createTypedDataNormalizationMiddleware`, whether or not that middleware is used. For example, an `address` value of `10` is passed as `0x000000000000000000000000000000000000000a`, a `verifyingContract` of `"cosmos"` is passed as `0x0000000000000000000000000000000000167004`, and a `uint256` value of `" 12 "` is passed as `"12"`.
  - The signature of the normalized typed data is the same as the signature of the original typed data.
  - Hooks that display, compare or forward the values that they receive must expect the normalized values.
  - `domain.verifyingContract` is validated before it is normalized, so the values that were accepted before are still accepted.
  - `domain.chainId` is passed as it was sent.
  - A number that is too large to be finite, such as `1e400`, is passed as it was before: it is kept if the typed data was not serialized before, and replaced with `null` if it was.
  - V3 and V4 typed data that is an object is always passed as a JSON string, as `SignatureController` does.
- Bump `@metamask/eth-block-tracker` from `^16.0.0` to `^16.1.0` ([#12099](https://github.com/MetaMask/core/pull/12099))
- Bump `@metamask/eth-json-rpc-provider` from `^7.0.0` to `^7.1.0` ([#12099](https://github.com/MetaMask/core/pull/12099))
- Bump `@metamask/json-rpc-engine` from `^11.0.0` to `^11.1.0` ([#12099](https://github.com/MetaMask/core/pull/12099))
- Import the moved helpers from `@metamask/type-utils` and `@metamask/byte-utils` instead of `@metamask/utils` ([#12238](https://github.com/MetaMask/core/pull/12238))

## [26.1.0]

### Changed

- Allow a generic context type in `providerAsMiddleware` and `providerAsMiddlewareV2`, so an `InternalProvider` with a custom context type can be passed ([#11833](https://github.com/MetaMask/core/pull/11833))
- Bump `@metamask/eth-sig-util` from `^10.0.0` to `^11.0.0` ([#11546](https://github.com/MetaMask/core/pull/11546), [#12033](https://github.com/MetaMask/core/pull/12033))
- Bump `safe-stable-stringify` from `^2.5.0` to `^3.0.1` ([#11581](https://github.com/MetaMask/core/pull/11581))
- Bump `@metamask/utils` from `^12.0.2` to `^12.1.0` ([#11796](https://github.com/MetaMask/core/pull/11796))
- Bump `@metamask/message-manager` from `^15.0.1` to `^15.0.2` ([#12033](https://github.com/MetaMask/core/pull/12033))

## [26.0.1]

### Added

- Add support for Node.js 26 ([#10981](https://github.com/MetaMask/core/pull/10981))

### Changed

- Bump `@metamask/utils` from `^12.0.0` to `^12.0.2` ([#11107](https://github.com/MetaMask/core/pull/11107), [#11474](https://github.com/MetaMask/core/pull/11474))
- Bump `@metamask/eth-sig-util` from `^9.0.0` to `^10.0.0` ([#11474](https://github.com/MetaMask/core/pull/11474))
- Bump `@metamask/message-manager` from `^15.0.0` to `^15.0.1` ([#11474](https://github.com/MetaMask/core/pull/11474))

## [26.0.0]

### Changed

- **BREAKING:** `createWalletMiddleware` now requires a `getNetworkClientById` hook ([#10912](https://github.com/MetaMask/core/pull/10912))
- **BREAKING:** The `getAccounts` hook of `createWalletMiddleware` now receives the CAIP-2 scope of the request as an optional second argument ([#10912](https://github.com/MetaMask/core/pull/10912))
- Bump `@metamask/utils` from `^11.12.0` to `^12.0.0` ([#10192](https://github.com/MetaMask/core/pull/10192))
- Bump `safe-stable-stringify` from `^2.4.3` to `^2.5.0` ([#10442](https://github.com/MetaMask/core/pull/10442))
- Bump `@metamask/rpc-errors` from `^7.0.2` to `^7.0.3` ([#10718](https://github.com/MetaMask/core/pull/10718))

## [25.0.0]

### Changed

- **BREAKING:** Drop CommonJS support ([#9536](https://github.com/MetaMask/core/pull/9536))
  - This package is now ESM-only, but can still be used in CommonJS projects via `require(esm)` in modern Node.js versions (22+), or dynamic imports in older Node.js versions.
- **BREAKING:** Bump minimum Node.js version to 22 ([#9976](https://github.com/MetaMask/core/pull/9976))
- **BREAKING:** Bump TypeScript target to ES2022 ([#10019](https://github.com/MetaMask/core/pull/10019))
  - This package now ships ES2022 code, requiring a compatible modern environment or bundler configuration to consume.
- Bump `@metamask/utils` from `^11.11.0` to `^11.12.0` ([#10076](https://github.com/MetaMask/core/pull/10076))
- Bump `@metamask/eth-block-tracker` from `^15.0.1` to `^16.0.0` ([#10160](https://github.com/MetaMask/core/pull/10160))
- Bump `@metamask/eth-json-rpc-provider` from `^6.0.1` to `^7.0.0` ([#10160](https://github.com/MetaMask/core/pull/10160))
- Bump `@metamask/json-rpc-engine` from `^10.5.0` to `^11.0.0` ([#10160](https://github.com/MetaMask/core/pull/10160))
- Bump `@metamask/message-manager` from `^14.1.2` to `^15.0.0` ([#10160](https://github.com/MetaMask/core/pull/10160))

## [24.0.2]

### Changed

- Bump `@metamask/eth-sig-util` from `^8.2.0` to `^9.0.0` ([#9999](https://github.com/MetaMask/core/pull/9999))

### Fixed

- Allow `null` values for optional fields in `eth_sendTransaction` / `eth_signTransaction` params ([#10039](https://github.com/MetaMask/core/pull/10039))
  - Fields like `maxFeePerGas`, `maxPriorityFeePerGas`, `gasPrice`, `gas`, `value`, `data`, `to`, `nonce`, `chainId`, `type`, `gasLimit`, `accessList`, and `authorizationList` now accept `null` in addition to `undefined`, which is how some dApps signal an absent value in JSON

## [24.0.1]

### Changed

- Bump `@metamask/superstruct` from `^3.1.0` to `^3.4.1` ([#9754](https://github.com/MetaMask/core/pull/9754))

### Fixed

- Accept numeric values for quantity fields in `eth_sendTransaction` / `eth_signTransaction` params ([#9967](https://github.com/MetaMask/core/pull/9967))
  - `chainId` (top-level and in `authorizationList` entries) and `authorizationList` `nonce` / `yParity` now accept both hex strings and numbers, matching the other quantity fields (`gas`, `value`, `nonce`, etc.) and restoring pre-`24.0.0` behavior

## [24.0.0]

### Changed

- **BREAKING:** Add strict validation for `eth_sendTransaction` and `eth_signTransaction` params ([#9482](https://github.com/MetaMask/core/pull/9482))
  - Reject requests whose params do not match the transaction schema (extraneous top-level keys, ill-typed fields such as non-hex `to`/`data`, malformed `accessList` / `authorizationList` entries) or exceed `MAX_TRANSACTION_PARAMS_SIZE_BYTES` when serialized
  - Prevents downstream normalization / PPOM WASM from crashing on deeply-nested junk fields or padded payloads and silently bypassing security scans
- Bump `@metamask/utils` from `^11.9.0` to `^11.11.0` ([#9074](https://github.com/MetaMask/core/pull/9074))
- Bump `@metamask/json-rpc-engine` from `^10.2.4` to `^10.5.0` ([#8661](https://github.com/MetaMask/core/pull/8661), [#8746](https://github.com/MetaMask/core/pull/8746), [#8753](https://github.com/MetaMask/core/pull/8753))
- Bump `@metamask/message-manager` from `^14.1.1` to `^14.1.2` ([#8755](https://github.com/MetaMask/core/pull/8755))
- Drop `pify` dependency, which was no longer used in source ([#9064](https://github.com/MetaMask/core/pull/9064))

## [23.1.3]

### Fixed

- Allow Advanced Permissions `metadata` in signTypedData V4 requests ([#8603](https://github.com/MetaMask/core/pull/8603))

## [23.1.2]

### Changed

- Add more strict validation for signTypedData V4 requests ([#8526](https://github.com/MetaMask/core/pull/8526))

## [23.1.1]

### Changed

- Bump `@metamask/eth-json-rpc-provider` from `^6.0.0` to `^6.0.1` ([#8317](https://github.com/MetaMask/core/pull/8317))
- Bump `@metamask/message-manager` from `^14.1.0` to `^14.1.1` ([#8317](https://github.com/MetaMask/core/pull/8317))
- Bump `@metamask/json-rpc-engine` from `^10.2.1` to `^10.2.4` ([#7856](https://github.com/MetaMask/core/pull/7856), [#8078](https://github.com/MetaMask/core/pull/8078), [#8317](https://github.com/MetaMask/core/pull/8317))

## [23.1.0]

### Added

- Add prototype pollution validation for `signTypedData` methods (V1, V3, V4) to block dangerous properties (`__proto__`, `constructor`, `prototype`, etc.) in message data. ([#7732](https://github.com/MetaMask/core/pull/7732))

### Changed

- Bump `@metamask/eth-block-tracker` from `^15.0.0` to `^15.0.1` ([#7642](https://github.com/MetaMask/core/pull/7642))
- Bump `@metamask/json-rpc-engine` from `^10.2.0` to `^10.2.1` ([#7642](https://github.com/MetaMask/core/pull/7642))

## [23.0.0]

### Added

- Support for `wallet_getSupportedExecutionPermissions` and `wallet_getGrantedExecutionPermissions` RPC methods ([#7603](https://github.com/MetaMask/core/pull/7603))

### Changed

- Upgrade `@metamask/utils` from `^11.8.1` to `^11.9.0` ([#7511](https://github.com/MetaMask/core/pull/7511))
- **BREAKING:** Changed `wallet_requestExecutionPermissions` to comply with 7715 spec revisions.

## [22.0.1]

### Fixed

- Include `WalletContext` in EIP-7715 requests ([#7331](https://github.com/MetaMask/core/pull/7331))

## [22.0.0]

### Added

- Add new function `providerAsMiddlewareV2` for converting an `InternalProvider` into a `JsonRpcEngine` v2-compatible middleware ([#7138](https://github.com/MetaMask/core/pull/7138))

### Changed

- **BREAKING:** Migrate all middleware from `JsonRpcEngine` to `JsonRpcEngineV2` ([#7065](https://github.com/MetaMask/core/pull/7065))
  - To continue using this package with the legacy `JsonRpcEngine`, use the `asLegacyMiddleware` backwards compatibility function.
- **BREAKING:** Change the signatures of hooks for `createWalletMiddleware` ([#7065](https://github.com/MetaMask/core/pull/7065))
  - To wit:
    - `getAccounts` takes an origin argument (`string`) instead of a `JsonRpcRequest`
    - `processDecryptMessage` and `processEncryptionPublicKey` take a `MessageRequest` from `@metamask/message-manager` instead of `JsonRpcRequest`
    - `processPersonalMessage`, `processTransaction`, `processSignTransaction`, `processTypedMessage`, `processTypedMessageV3` and `processTypedMessageV4` take a `context` as the third argument, before any other arguments
  - Be advised that request objects are now deeply frozen, and cannot be mutated.
- **BREAKING:** Use `InternalProvider` instead of `SafeEventEmitterProvider` ([#6796](https://github.com/MetaMask/core/pull/6796))
  - Wherever a `SafeEventEmitterProvider` was expected, an `InternalProvider` is now expected instead.
- **BREAKING:** Stop retrying `undefined` results for methods that include a block tag parameter ([#7001](https://github.com/MetaMask/core/pull/7001))
  - The `retryOnEmpty` middleware will now throw an error if it encounters an `undefined` result when dispatching
    a request with a later block number than the originally requested block number.
  - In practice, this should happen rarely if ever.
- **BREAKING:** Migrate all uses of `interface` to `type` ([#6885](https://github.com/MetaMask/core/pull/6885))
- Bump `@metamask/message-manager` from `^14.0.0` to `^14.1.0` ([#7202](https://github.com/MetaMask/core/pull/7202))
- Bump `@metamask/json-rpc-engine` from `^10.1.1` to `^10.2.0` ([#7202](https://github.com/MetaMask/core/pull/7202))
- Bump `@metamask/eth-json-rpc-provider` from `^5.0.1` to `^6.0.0` ([#7202](https://github.com/MetaMask/core/pull/7202))
- Bump `@metamask/eth-block-tracker` from `^14.0.0` to `^15.0.0` ([#7202](https://github.com/MetaMask/core/pull/7202))

## [21.0.0]

### Changed

- **BREAKING:** Increase minimum Node.js version from `^18.16` to `^18.18` ([#6866](https://github.com/MetaMask/core/pull/6866))
- Bump `@metamask/eth-block-tracker` from `^12.2.1` to `^14.0.0` ([#6866](https://github.com/MetaMask/core/pull/6866), [#6883](https://github.com/MetaMask/core/pull/6883))
- Bump `@metamask/network-controller` from `^24.2.2` to `^24.3.0` ([#6883](https://github.com/MetaMask/core/pull/6883))
- This package was migrated from `MetaMask/eth-json-rpc-middleware` to the
  `MetaMask/core` monorepo.
  - See [`MetaMask/eth-json-rpc-middleware`](https://github.com/MetaMask/eth-json-rpc-middleware/blob/main/CHANGELOG.md)
    for the original changelog.

[Unreleased]: https://github.com/MetaMask/core/compare/@metamask/eth-json-rpc-middleware@26.1.0...HEAD
[26.1.0]: https://github.com/MetaMask/core/compare/@metamask/eth-json-rpc-middleware@26.0.1...@metamask/eth-json-rpc-middleware@26.1.0
[26.0.1]: https://github.com/MetaMask/core/compare/@metamask/eth-json-rpc-middleware@26.0.0...@metamask/eth-json-rpc-middleware@26.0.1
[26.0.0]: https://github.com/MetaMask/core/compare/@metamask/eth-json-rpc-middleware@25.0.0...@metamask/eth-json-rpc-middleware@26.0.0
[25.0.0]: https://github.com/MetaMask/core/compare/@metamask/eth-json-rpc-middleware@24.0.2...@metamask/eth-json-rpc-middleware@25.0.0
[24.0.2]: https://github.com/MetaMask/core/compare/@metamask/eth-json-rpc-middleware@24.0.1...@metamask/eth-json-rpc-middleware@24.0.2
[24.0.1]: https://github.com/MetaMask/core/compare/@metamask/eth-json-rpc-middleware@24.0.0...@metamask/eth-json-rpc-middleware@24.0.1
[24.0.0]: https://github.com/MetaMask/core/compare/@metamask/eth-json-rpc-middleware@23.1.3...@metamask/eth-json-rpc-middleware@24.0.0
[23.1.3]: https://github.com/MetaMask/core/compare/@metamask/eth-json-rpc-middleware@23.1.2...@metamask/eth-json-rpc-middleware@23.1.3
[23.1.2]: https://github.com/MetaMask/core/compare/@metamask/eth-json-rpc-middleware@23.1.1...@metamask/eth-json-rpc-middleware@23.1.2
[23.1.1]: https://github.com/MetaMask/core/compare/@metamask/eth-json-rpc-middleware@23.1.0...@metamask/eth-json-rpc-middleware@23.1.1
[23.1.0]: https://github.com/MetaMask/core/compare/@metamask/eth-json-rpc-middleware@23.0.0...@metamask/eth-json-rpc-middleware@23.1.0
[23.0.0]: https://github.com/MetaMask/core/compare/@metamask/eth-json-rpc-middleware@22.0.1...@metamask/eth-json-rpc-middleware@23.0.0
[22.0.1]: https://github.com/MetaMask/core/compare/@metamask/eth-json-rpc-middleware@22.0.0...@metamask/eth-json-rpc-middleware@22.0.1
[22.0.0]: https://github.com/MetaMask/core/compare/@metamask/eth-json-rpc-middleware@21.0.0...@metamask/eth-json-rpc-middleware@22.0.0
[21.0.0]: https://github.com/MetaMask/core/releases/tag/@metamask/eth-json-rpc-middleware@21.0.0
