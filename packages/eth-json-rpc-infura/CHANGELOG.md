# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- Migrate this package from the `eth-json-rpc-infura` repository into the core monorepo ([#12116](https://github.com/MetaMask/core/pull/12116), [#12121](https://github.com/MetaMask/core/pull/12121))
  - See the [original changelog](https://github.com/MetaMask/eth-json-rpc-infura/blob/main/CHANGELOG.md) for previous releases.
- Import the moved helpers from `@metamask/type-utils` instead of `@metamask/utils` ([#12238](https://github.com/MetaMask/core/pull/12238))

### Fixed

- Preserve the HTTP response status in `error.data.httpStatus` when the deprecated project ID middleware reports a failed HTTP response, including after retry exhaustion.

[Unreleased]: https://github.com/MetaMask/core/
