# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.0.1]

### Changed

- Bump `@metamask/profile-sync-controller` from `^36.1.2` to `^36.3.2` ([#11800](https://github.com/MetaMask/core/pull/11800), [#11851](https://github.com/MetaMask/core/pull/11851), [#11936](https://github.com/MetaMask/core/pull/11936), [#12005](https://github.com/MetaMask/core/pull/12005), [#12272](https://github.com/MetaMask/core/pull/12272))
- Bump `@metamask/authenticated-user-storage` from `^4.2.0` to `^4.3.0` ([#11851](https://github.com/MetaMask/core/pull/11851))
- Bump `@metamask/keyring-controller` from `^28.2.2` to `^29.0.0` ([#12033](https://github.com/MetaMask/core/pull/12033), [#12272](https://github.com/MetaMask/core/pull/12272))

### Fixed

- Revert local marketing consent directly to its pre-call state when saving to Authenticated User Storage fails, without re-reading AUS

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
