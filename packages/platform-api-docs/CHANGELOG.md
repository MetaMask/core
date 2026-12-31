# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Add support for Node.js 26 ([#10981](https://github.com/MetaMask/core/pull/10981))

### Changed

- Bump `execa` from `^5.0.0` to `^10.2.1` ([#10330](https://github.com/MetaMask/core/pull/10330), [#10332](https://github.com/MetaMask/core/pull/10332), [#11645](https://github.com/MetaMask/core/pull/11645))
- Bump `yargs` from `^17.7.2` to `^18.2.1` ([#10446](https://github.com/MetaMask/core/pull/10446), [#10603](https://github.com/MetaMask/core/pull/10603), [#12267](https://github.com/MetaMask/core/pull/12267))
- Bump `@docusaurus/core` from `^3.10.1` to `^3.10.2` ([#10510](https://github.com/MetaMask/core/pull/10510))
- Bump `@docusaurus/plugin-content-docs` from `^3.10.1` to `^3.10.2` ([#10510](https://github.com/MetaMask/core/pull/10510))
- Bump `@docusaurus/preset-classic` from `^3.10.1` to `^3.10.2` ([#10510](https://github.com/MetaMask/core/pull/10510))
- Bump `@docusaurus/theme-common` from `^3.10.1` to `^3.10.2` ([#10510](https://github.com/MetaMask/core/pull/10510))
- Bump `@docusaurus/types` from `^3.10.1` to `^3.10.2` ([#10510](https://github.com/MetaMask/core/pull/10510))
- Bump `react` from `^19.0.0` to `^19.3.1` ([#10534](https://github.com/MetaMask/core/pull/10534), [#11645](https://github.com/MetaMask/core/pull/11645))
- Bump `react-dom` from `^19.0.0` to `^19.3.1` ([#10534](https://github.com/MetaMask/core/pull/10534), [#11645](https://github.com/MetaMask/core/pull/11645))
- Bump `@easyops-cn/docusaurus-search-local` from `^0.55.1` to `^0.55.3` ([#10713](https://github.com/MetaMask/core/pull/10713))
- Replace `@metamask/utils` dependency with `@metamask/node-utils` ([#10970](https://github.com/MetaMask/core/pull/10970))
- Bump `@metamask/node-utils` from `^0.0.0` to `^0.1.0` ([#11107](https://github.com/MetaMask/core/pull/11107))

### Fixed

- Include `.d.ts` declarations when scanning installed MetaMask packages, so actions and events from ESM-only packages appear in generated documentation ([#10968](https://github.com/MetaMask/core/pull/10968))

## [0.2.1]

### Changed

- Bump `@metamask/utils` from `^11.12.0` to `^12.0.0` ([#10192](https://github.com/MetaMask/core/pull/10192))

### Fixed

- Use `preserve` module kind and `bundler` resolution in type extractor ([#10240](https://github.com/MetaMask/core/pull/10240))
  - This fixes a bug where the type extractor would fail to resolve types for packages using subpath exports.

## [0.2.0]

### Changed

- **BREAKING:** Drop CommonJS support ([#9536](https://github.com/MetaMask/core/pull/9536))
  - This package is now ESM-only, but can still be used in CommonJS projects via `require(esm)` in modern Node.js versions (22+), or dynamic imports in older Node.js versions.
- **BREAKING:** Bump minimum Node.js version to 22 ([#9976](https://github.com/MetaMask/core/pull/9976))
- **BREAKING:** Bump TypeScript target to ES2022 ([#10019](https://github.com/MetaMask/core/pull/10019))
  - This package now ships ES2022 code, requiring a compatible modern environment or bundler configuration to consume.
- Speed up documentation generation by loading source files in bulk instead of one at a time ([#9990](https://github.com/MetaMask/core/pull/9990))
- Bump `@metamask/utils` from `^11.11.0` to `^11.12.0` ([#10076](https://github.com/MetaMask/core/pull/10076))

### Fixed

- Link a capability to its source rather than to the build output compiled from it, where both are available ([#10085](https://github.com/MetaMask/core/pull/10085))

## [0.1.0]

### Added

- Initial release of the platform-api-docs package ([#8012](https://github.com/MetaMask/core/pull/8012), [#9913](https://github.com/MetaMask/core/pull/9913))

[Unreleased]: https://github.com/MetaMask/core/compare/@metamask/platform-api-docs@0.2.1...HEAD
[0.2.1]: https://github.com/MetaMask/core/compare/@metamask/platform-api-docs@0.2.0...@metamask/platform-api-docs@0.2.1
[0.2.0]: https://github.com/MetaMask/core/compare/@metamask/platform-api-docs@0.1.0...@metamask/platform-api-docs@0.2.0
[0.1.0]: https://github.com/MetaMask/core/releases/tag/@metamask/platform-api-docs@0.1.0
