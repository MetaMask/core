# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Add support for Node.js 26 ([#10981](https://github.com/MetaMask/core/pull/10981))

### Fixed

- Fix empty or partially-populated cache directory being treated as a valid cache, which caused `foundryup` to skip installing binaries and leave dangling symlinks ([#11715](https://github.com/MetaMask/core/pull/11715))

### Changed

- Bump `tar` from `^7.4.3` to `^8.1.12` ([#10444](https://github.com/MetaMask/core/pull/10444), [#11645](https://github.com/MetaMask/core/pull/11645), [#11793](https://github.com/MetaMask/core/pull/11793), [#11896](https://github.com/MetaMask/core/pull/11896), [#11946](https://github.com/MetaMask/core/pull/11946), [#11953](https://github.com/MetaMask/core/pull/11953), [#11965](https://github.com/MetaMask/core/pull/11965), [#12062](https://github.com/MetaMask/core/pull/12062), [#12115](https://github.com/MetaMask/core/pull/12115), [#12201](https://github.com/MetaMask/core/pull/12201), [#12267](https://github.com/MetaMask/core/pull/12267), [#12276](https://github.com/MetaMask/core/pull/12276), [#12307](https://github.com/MetaMask/core/pull/12307), [#12311](https://github.com/MetaMask/core/pull/12311))
- Bump `yargs` from `^17.7.2` to `^18.2.1` ([#10446](https://github.com/MetaMask/core/pull/10446), [#10603](https://github.com/MetaMask/core/pull/10603), [#12267](https://github.com/MetaMask/core/pull/12267))
- Bump `yargs-parser` from `^21.1.1` to `^22.0.0` ([#10604](https://github.com/MetaMask/core/pull/10604))
- Bump `unzipper` from `^0.12.3` to `^0.12.5` ([#11645](https://github.com/MetaMask/core/pull/11645))
- Remove the direct `minipass` dependency ([#11896](https://github.com/MetaMask/core/pull/11896))

## [2.0.0]

### Changed

- **BREAKING:** Drop CommonJS support ([#9536](https://github.com/MetaMask/core/pull/9536))
  - This package is now ESM-only, but can still be used in CommonJS projects via `require(esm)` in modern Node.js versions (22+), or dynamic imports in older Node.js versions.
- **BREAKING:** Bump minimum Node.js version to 22 ([#9976](https://github.com/MetaMask/core/pull/9976))
- **BREAKING:** Bump TypeScript target to ES2022 ([#10019](https://github.com/MetaMask/core/pull/10019))
  - This package now ships ES2022 code, requiring a compatible modern environment or bundler configuration to consume.

## [1.0.1]

### Fixed

- fix: make anvil symlink relative ([#6202](https://github.com/MetaMask/core/pull/6202))

## [1.0.0]

### Added

- Initial release of the foundryup package ([#5810](https://github.com/MetaMask/core/pull/5810), [#5909](https://github.com/MetaMask/core/pull/5909))
  - `foundryup` is a cross-platform tool that installs and manages Foundry binaries with MetaMask-specific defaults for use in development and end-to-end testing workflows. Features included:
    - CLI tool for managing Foundry binaries in MetaMask's development environment
    - Support for downloading and installing `forge`, `anvil`, `cast`, and `chisel` binaries
    - Cross-platform support for Linux, macOS, and Windows with both amd64 and arm64 architectures
    - Binary integrity verification using SHA-256 checksums
    - Intelligent binary installation with automatic symlink creation (falls back to copy if symlink fails)
    - Configurable binary caching with local storage support
    - Cache management commands for cleaning downloaded binaries
    - Automatic version detection and management of Foundry releases

[Unreleased]: https://github.com/MetaMask/core/compare/@metamask/foundryup@2.0.0...HEAD
[2.0.0]: https://github.com/MetaMask/core/compare/@metamask/foundryup@1.0.1...@metamask/foundryup@2.0.0
[1.0.1]: https://github.com/MetaMask/core/compare/@metamask/foundryup@1.0.0...@metamask/foundryup@1.0.1
[1.0.0]: https://github.com/MetaMask/core/releases/tag/@metamask/foundryup@1.0.0
