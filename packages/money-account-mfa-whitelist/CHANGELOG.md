# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Uncategorized

- Release/1526.0.0 ([#12272](https://github.com/MetaMask/core/pull/12272))
- build(deps): bump the external-non-major group across 1 directory with 15 updates ([#12267](https://github.com/MetaMask/core/pull/12267))
- Release/1524.0.0 ([#12261](https://github.com/MetaMask/core/pull/12261))
- Release 1520.0.0 ([#12208](https://github.com/MetaMask/core/pull/12208))
- Release 1519.0.0 ([#12204](https://github.com/MetaMask/core/pull/12204))
- Release 1510.0.0 ([#12099](https://github.com/MetaMask/core/pull/12099))
- chore(deps): bump @metamask/delegation-deployments from 1.4.0 to 2.1.0 ([#12073](https://github.com/MetaMask/core/pull/12073))
- Release 1505.0.0 ([#12070](https://github.com/MetaMask/core/pull/12070))
- Release 1497.0.0 ([#12040](https://github.com/MetaMask/core/pull/12040))
- test: switch coverage provider from V8 back to Istanbul ([#11979](https://github.com/MetaMask/core/pull/11979))
- chore(deps): bump the external-non-major group across 1 directory with 7 updates ([#11965](https://github.com/MetaMask/core/pull/11965))
- Release 1479.0.0 ([#11926](https://github.com/MetaMask/core/pull/11926))

### Added

- Add the `subscription-delegation` rule, which whitelists the Money Account Plus subscription delegation to the CHOMP delegate, and the optional `subscription` config it is checked against ([#11782](https://github.com/MetaMask/core/pull/11782))
  - The period transfer must be of `subscription.tokenAddress`, over 28 or 365 days, up to `maxMonthlyAmount` or `maxYearlyAmount`, and may only `transfer` to `subscription.treasuryAddress`. Subscription delegations require MFA when `subscription` is not set

### Changed

- **BREAKING:** `DelegationFrameworkContracts` requires `AllowedCalldataEnforcer` and `ERC20PeriodTransferEnforcer` ([#11782](https://github.com/MetaMask/core/pull/11782))
  - A `@metamask/delegation-deployments` entry already includes them.
- Replace `@metamask/utils` dependency with `@metamask/byte-utils` and `@metamask/type-utils`, importing `bytesToHex`, `concatBytes`, `Hex`, `hexToBytes`, `hexToNumber`, `isObject`, `isStrictHexString`, `numberToBytes` and `stringToBytes` from them ([#12168](https://github.com/MetaMask/core/pull/12168))
- Bump `@metamask/transaction-controller` from `^74.7.0` to `^74.8.0` ([#11997](https://github.com/MetaMask/core/pull/11997))
- Bump `@metamask/delegation-core` from `^2.2.1` to `^3.0.0` ([#12004](https://github.com/MetaMask/core/pull/12004))
- Bump `@noble/hashes` from `^1.8.0` to `^2.5.0` ([#12137](https://github.com/MetaMask/core/pull/12137))

## [0.4.0]

### Added

- Whitelist MetaMask Rewards mUSD claims from the Money Account ([#11731](https://github.com/MetaMask/core/pull/11731))
  - Add the `rewards-claim-delegation` rule: a single-use delegation whose exact executions are `mUSD.receiveWithAuthorization` to the Money Account, followed by a vault deposit of the same amount
  - Add the `rewards-claim-proof` rule: the Rewards claim proof message when its earning address and payout address are the Money Account and it expires within `maxMessageAge` plus one minute

### Changed

- Bump `@metamask/utils` from `^12.0.2` to `^12.1.0` ([#11796](https://github.com/MetaMask/core/pull/11796))

## [0.3.0]

### Added

- Whitelist CHOMP's successor association message for `chompSignInDomain`, so migrating to the MPC Money Account no longer asks for MFA ([#11310](https://github.com/MetaMask/core/pull/11310))

### Changed

- Bump `@metamask/abi-utils` from `^2.0.4` to `^3.0.0` ([#11356](https://github.com/MetaMask/core/pull/11356))
- Bump `@metamask/utils` from `^12.0.1` to `^12.0.2` ([#11474](https://github.com/MetaMask/core/pull/11474))

### Fixed

- Whitelist single-use vault deposit delegations that carry a `Redeemer` caveat ([#11310](https://github.com/MetaMask/core/pull/11310))

## [0.2.0]

### Added

- Add support for Node.js 26 ([#10981](https://github.com/MetaMask/core/pull/10981))

### Changed

- **BREAKING:** `DelegationFrameworkContracts` requires `TimestampEnforcer` ([#11185](https://github.com/MetaMask/core/pull/11185))
- Bump `@metamask/utils` from `^12.0.0` to `^12.0.1` ([#11107](https://github.com/MetaMask/core/pull/11107))

### Fixed

- Whitelist single-use vault deposit delegations that carry a `Timestamp` deadline caveat ([#11185](https://github.com/MetaMask/core/pull/11185))

## [0.1.0]

### Added

- Initial release ([#10841](https://github.com/MetaMask/core/pull/10841))
  - Add `getMfaRequirement`, which determines whether a hash can be signed with a Money Account's key without MFA approval, given the signature request it was computed from
  - A whitelisted request must be for the signing account and hash to exactly the given hash (EIP-191, EIP-712 or EIP-7702), so the signer can sign the hash after inspecting the request
  - Whitelist the CHOMP authentication, Rewards binding and Card sign-in messages, the EIP-7702 authorization to `EIP7702StatelessDeleGatorImpl`, standing vault delegations to the CHOMP delegate, and single-use vault deposit delegations

[Unreleased]: https://github.com/MetaMask/core/compare/@metamask/money-account-mfa-whitelist@0.4.0...HEAD
[0.4.0]: https://github.com/MetaMask/core/compare/@metamask/money-account-mfa-whitelist@0.3.0...@metamask/money-account-mfa-whitelist@0.4.0
[0.3.0]: https://github.com/MetaMask/core/compare/@metamask/money-account-mfa-whitelist@0.2.0...@metamask/money-account-mfa-whitelist@0.3.0
[0.2.0]: https://github.com/MetaMask/core/compare/@metamask/money-account-mfa-whitelist@0.1.0...@metamask/money-account-mfa-whitelist@0.2.0
[0.1.0]: https://github.com/MetaMask/core/releases/tag/@metamask/money-account-mfa-whitelist@0.1.0
