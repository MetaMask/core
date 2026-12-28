# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Add `NetworksListService`, which builds one network list live from the network controllers, the enablement map, and the config registry, served through the `NetworksListService:listNetworks` action and republished on every source change through the `NetworksListService:networksChanged` event
- Add `deriveNetworkView`, `filterEnabled`, and `filterNamespaces` to derive a view from the list
- Add support for Node.js 26 ([#10981](https://github.com/MetaMask/core/pull/10981))

[Unreleased]: https://github.com/MetaMask/core/
