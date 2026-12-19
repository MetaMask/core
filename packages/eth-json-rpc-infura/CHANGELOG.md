# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Honor `Retry-After` on rate-limited and retriable HTTP responses when using `createInfuraMiddleware` with a project ID. Requests fail if the server asks for more than 30 seconds between attempts ([#12158](https://github.com/MetaMask/core/pull/12158))

### Changed

- Migrate this package from the `eth-json-rpc-infura` repository into the core monorepo ([#12116](https://github.com/MetaMask/core/pull/12116), [#12121](https://github.com/MetaMask/core/pull/12121))
  - See the [original changelog](https://github.com/MetaMask/eth-json-rpc-infura/blob/main/CHANGELOG.md) for previous releases.
- Import the moved helpers from `@metamask/type-utils` instead of `@metamask/utils` ([#12238](https://github.com/MetaMask/core/pull/12238))

[Unreleased]: https://github.com/MetaMask/core/
