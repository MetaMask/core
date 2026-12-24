# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- Migrate this package from the `eth-json-rpc-filters` repository into the core monorepo ([#12277](https://github.com/MetaMask/core/pull/12277), [#12282](https://github.com/MetaMask/core/pull/12282))
  - See the [original changelog](https://github.com/MetaMask/eth-json-rpc-filters/blob/main/CHANGELOG.md) for previous releases.

### Fixed

- Encode block numbers and filter IDs as JSON-RPC quantities, without leading zeros ([#12302](https://github.com/MetaMask/core/pull/12302))
  - Log filters and `logs` subscriptions sent `eth_getLogs` requests with block numbers like `0x01470640`, which some nodes reject.

[Unreleased]: https://github.com/MetaMask/core/
