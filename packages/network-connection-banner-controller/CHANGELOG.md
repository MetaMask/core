# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.2.0]

### Uncategorized

- build(deps): bump the external-non-major group across 1 directory with 15 updates ([#12267](https://github.com/MetaMask/core/pull/12267))
- test: switch coverage provider from V8 back to Istanbul ([#11979](https://github.com/MetaMask/core/pull/11979))
- chore(deps): bump the external-non-major group across 1 directory with 7 updates ([#11965](https://github.com/MetaMask/core/pull/11965))
- chore(deps): bump the external-non-major group across 1 directory with 17 updates ([#11815](https://github.com/MetaMask/core/pull/11815))
- chore: add vite as a devDependency to packages using vitest ([#11661](https://github.com/MetaMask/core/pull/11661))
- Revert "Release 1441.0.0 (#11653)" ([#11665](https://github.com/MetaMask/core/pull/11665))
- Release 1441.0.0 ([#11653](https://github.com/MetaMask/core/pull/11653))
- chore(deps): bump the external-non-major group across 1 directory with 23 updates ([#11645](https://github.com/MetaMask/core/pull/11645))
- chore: bump vitest stack to 5.1.1 ([#11607](https://github.com/MetaMask/core/pull/11607))

### Changed

- Bump `@metamask/network-controller` from `^38.0.0` to `^38.0.2` ([#11447](https://github.com/MetaMask/core/pull/11447), [#12009](https://github.com/MetaMask/core/pull/12009))
- Bump `@metamask/network-enablement-controller` from `^7.1.1` to `^7.2.0` ([#11447](https://github.com/MetaMask/core/pull/11447), [#11472](https://github.com/MetaMask/core/pull/11472), [#11669](https://github.com/MetaMask/core/pull/11669), [#11974](https://github.com/MetaMask/core/pull/11974), [#12261](https://github.com/MetaMask/core/pull/12261))
- Bump `@metamask/keyring-controller` from `^28.2.0` to `^28.3.0` ([#11474](https://github.com/MetaMask/core/pull/11474), [#11537](https://github.com/MetaMask/core/pull/11537), [#12033](https://github.com/MetaMask/core/pull/12033))
- Bump `@metamask/utils` from `^12.0.1` to `^12.1.0` ([#11474](https://github.com/MetaMask/core/pull/11474), [#11796](https://github.com/MetaMask/core/pull/11796))
- Import the moved helpers from `@metamask/byte-utils` instead of `@metamask/utils` ([#12240](https://github.com/MetaMask/core/pull/12240))

## [1.1.0]

### Added

- Add support for Node.js 26 ([#10981](https://github.com/MetaMask/core/pull/10981))

### Changed

- Bump `@metamask/utils` from `^11.12.0` to `^12.0.1` ([#10192](https://github.com/MetaMask/core/pull/10192), [#11107](https://github.com/MetaMask/core/pull/11107))
- Bump `@metamask/keyring-controller` from `^28.0.0` to `^28.2.0` ([#10418](https://github.com/MetaMask/core/pull/10418), [#10851](https://github.com/MetaMask/core/pull/10851))
- Bump `@metamask/network-enablement-controller` from `^7.0.0` to `^7.1.1` ([#10423](https://github.com/MetaMask/core/pull/10423), [#10658](https://github.com/MetaMask/core/pull/10658), [#11203](https://github.com/MetaMask/core/pull/11203), [#11390](https://github.com/MetaMask/core/pull/11390))
- Bump `@metamask/network-controller` from `^37.0.0` to `^38.0.0` ([#10658](https://github.com/MetaMask/core/pull/10658), [#10864](https://github.com/MetaMask/core/pull/10864), [#10982](https://github.com/MetaMask/core/pull/10982), [#11390](https://github.com/MetaMask/core/pull/11390))
- Bump `reselect` from `^5.1.1` to `^5.3.0` ([#10532](https://github.com/MetaMask/core/pull/10532))
- Bump `@metamask/base-controller` from `^10.0.0` to `^10.1.0` ([#10864](https://github.com/MetaMask/core/pull/10864))

## [1.0.0]

### Changed

- **BREAKING:** Drop CommonJS support ([#9536](https://github.com/MetaMask/core/pull/9536))
  - This package is now ESM-only, but can still be used in CommonJS projects via `require(esm)` in modern Node.js versions (22+), or dynamic imports in older Node.js versions.
- **BREAKING:** Bump minimum Node.js version to 22 ([#9976](https://github.com/MetaMask/core/pull/9976))
- **BREAKING:** Bump TypeScript target to ES2022 ([#10019](https://github.com/MetaMask/core/pull/10019))
  - This package now ships ES2022 code, requiring a compatible modern environment or bundler configuration to consume.
- Bump `@metamask/utils` from `^11.11.0` to `^11.12.0` ([#10076](https://github.com/MetaMask/core/pull/10076))
- Bump `@metamask/base-controller` from `^9.1.0` to `^10.0.0` ([#10160](https://github.com/MetaMask/core/pull/10160))
- Bump `@metamask/client-controller` from `^1.0.1` to `^2.0.0` ([#10160](https://github.com/MetaMask/core/pull/10160))
- Bump `@metamask/connectivity-controller` from `^0.3.0` to `^1.0.0` ([#10160](https://github.com/MetaMask/core/pull/10160))
- Bump `@metamask/keyring-controller` from `^27.1.1` to `^28.0.0` ([#10160](https://github.com/MetaMask/core/pull/10160))
- Bump `@metamask/messenger` from `^2.0.0` to `^3.0.0` ([#10160](https://github.com/MetaMask/core/pull/10160))
- Bump `@metamask/network-controller` from `^36.0.0` to `^37.0.0` ([#10160](https://github.com/MetaMask/core/pull/10160))
- Bump `@metamask/network-enablement-controller` from `^6.0.5` to `^7.0.0` ([#10160](https://github.com/MetaMask/core/pull/10160))

## [0.2.1]

### Changed

- Bump `@metamask/network-enablement-controller` from `^6.0.3` to `^6.0.5` ([#9923](https://github.com/MetaMask/core/pull/9923), [#9969](https://github.com/MetaMask/core/pull/9969))
- Bump `@metamask/network-controller` from `^35.0.1` to `^36.0.0` ([#9969](https://github.com/MetaMask/core/pull/9969))

## [0.2.0]

### Changed

- **BREAKING:** `NetworkConnectionBannerControllerMessenger` now requires `ClientController:stateChange` to be delegated instead of `ClientController:stateChanged` ([#9893](https://github.com/MetaMask/core/pull/9893))
- Bump `@metamask/network-controller` from `^35.0.0` to `^35.0.1` ([#9758](https://github.com/MetaMask/core/pull/9758))
- Bump `@metamask/network-enablement-controller` from `^6.0.1` to `^6.0.3` ([#9740](https://github.com/MetaMask/core/pull/9740), [#9791](https://github.com/MetaMask/core/pull/9791))
- Bump `@metamask/keyring-controller` from `^27.1.0` to `^27.1.1` ([#9791](https://github.com/MetaMask/core/pull/9791))

## [0.1.2]

### Changed

- Bump `@metamask/network-controller` from `^34.0.0` to `^35.0.0` ([#9735](https://github.com/MetaMask/core/pull/9735))
- Bump `@metamask/network-enablement-controller` from `^6.0.0` to `^6.0.1` ([#9735](https://github.com/MetaMask/core/pull/9735))

## [0.1.1]

### Changed

- Bump `@metamask/network-enablement-controller` from `^5.4.1` to `^6.0.0` ([#9470](https://github.com/MetaMask/core/pull/9470), [#9520](https://github.com/MetaMask/core/pull/9520), [#9706](https://github.com/MetaMask/core/pull/9706))

## [0.1.0]

### Added

- Add `NetworkConnectionBannerController`, which evaluates enabled network RPC
  health after initialization and manages degraded and unavailable banner state,
  dismissal, and switching custom RPC endpoints to an available Infura endpoint
  ([#9041](https://github.com/MetaMask/core/pull/9041))

[Unreleased]: https://github.com/MetaMask/core/compare/@metamask/network-connection-banner-controller@1.2.0...HEAD
[1.2.0]: https://github.com/MetaMask/core/compare/@metamask/network-connection-banner-controller@1.1.0...@metamask/network-connection-banner-controller@1.2.0
[1.1.0]: https://github.com/MetaMask/core/compare/@metamask/network-connection-banner-controller@1.0.0...@metamask/network-connection-banner-controller@1.1.0
[1.0.0]: https://github.com/MetaMask/core/compare/@metamask/network-connection-banner-controller@0.2.1...@metamask/network-connection-banner-controller@1.0.0
[0.2.1]: https://github.com/MetaMask/core/compare/@metamask/network-connection-banner-controller@0.2.0...@metamask/network-connection-banner-controller@0.2.1
[0.2.0]: https://github.com/MetaMask/core/compare/@metamask/network-connection-banner-controller@0.1.2...@metamask/network-connection-banner-controller@0.2.0
[0.1.2]: https://github.com/MetaMask/core/compare/@metamask/network-connection-banner-controller@0.1.1...@metamask/network-connection-banner-controller@0.1.2
[0.1.1]: https://github.com/MetaMask/core/compare/@metamask/network-connection-banner-controller@0.1.0...@metamask/network-connection-banner-controller@0.1.1
[0.1.0]: https://github.com/MetaMask/core/releases/tag/@metamask/network-connection-banner-controller@0.1.0
