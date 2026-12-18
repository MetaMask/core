# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.0.1]

### Uncategorized

- build(deps): bump the external-non-major group across 1 directory with 15 updates ([#12267](https://github.com/MetaMask/core/pull/12267))
- test: switch coverage provider from V8 back to Istanbul ([#11979](https://github.com/MetaMask/core/pull/11979))
- chore(deps): bump the external-non-major group across 1 directory with 7 updates ([#11965](https://github.com/MetaMask/core/pull/11965))
- chore(deps): bump the external-non-major group across 1 directory with 17 updates ([#11815](https://github.com/MetaMask/core/pull/11815))

### Changed

- Bump `@metamask/profile-sync-controller` from `^36.1.2` to `^36.3.1` ([#11800](https://github.com/MetaMask/core/pull/11800), [#11851](https://github.com/MetaMask/core/pull/11851), [#11936](https://github.com/MetaMask/core/pull/11936), [#12005](https://github.com/MetaMask/core/pull/12005))
- Bump `@metamask/authenticated-user-storage` from `^4.2.0` to `^4.3.0` ([#11851](https://github.com/MetaMask/core/pull/11851))
- Bump `@metamask/keyring-controller` from `^28.2.2` to `^28.3.0` ([#12033](https://github.com/MetaMask/core/pull/12033))

## [1.0.0]

### Added

- Initial release ([#11170](https://github.com/MetaMask/core/pull/11170), [#11691](https://github.com/MetaMask/core/pull/11691))
  - Add `MarketingConsentSyncService`, which keeps marketing consent in sync with Authenticated User Storage and turns off marketing notification channels before an opt-out is saved
  - Add `initialize` method, which reads the controllers it depends on and starts syncing; call it once they are registered
  - Add `setMarketingConsent` method and `MarketingConsentSyncService:setMarketingConsent` action, which apply a consent change and wait until Authenticated User Storage saves it; if the save fails, the change is dropped and consent is re-read from Authenticated User Storage, the source of truth
  - Add `refresh` method and `MarketingConsentSyncService:refresh` action, which re-read consent from Authenticated User Storage
  - This package replaces `@metamask/marketing-consent-controller`. The service holds no state: the local change waiting to be saved is the `marketingConsentSyncPending` state of `AnalyticsController`, so it requires a version of `@metamask/analytics-controller` that includes it.

[Unreleased]: https://github.com/MetaMask/core/compare/@metamask/marketing-consent-sync-service@1.0.1...HEAD
[1.0.1]: https://github.com/MetaMask/core/compare/@metamask/marketing-consent-sync-service@1.0.0...@metamask/marketing-consent-sync-service@1.0.1
[1.0.0]: https://github.com/MetaMask/core/releases/tag/@metamask/marketing-consent-sync-service@1.0.0
