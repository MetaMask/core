# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Uncategorized

- build(deps): bump the external-non-major group across 1 directory with 15 updates ([#12267](https://github.com/MetaMask/core/pull/12267))
- refactor: drop @metamask/utils from core-platform packages that only use re-exports ([#12166](https://github.com/MetaMask/core/pull/12166))
- test: switch coverage provider from V8 back to Istanbul ([#11979](https://github.com/MetaMask/core/pull/11979))
- chore(deps): bump the external-non-major group across 1 directory with 7 updates ([#11965](https://github.com/MetaMask/core/pull/11965))
- chore(deps): bump the external-non-major group across 1 directory with 17 updates ([#11815](https://github.com/MetaMask/core/pull/11815))
- Release/1462.0.0 ([#11796](https://github.com/MetaMask/core/pull/11796))
- chore: add vite as a devDependency to packages using vitest ([#11661](https://github.com/MetaMask/core/pull/11661))
- chore(deps): bump the external-non-major group across 1 directory with 23 updates ([#11645](https://github.com/MetaMask/core/pull/11645))
- chore: bump vitest stack to 5.1.1 ([#11607](https://github.com/MetaMask/core/pull/11607))
- Release 1423.0.0 ([#11474](https://github.com/MetaMask/core/pull/11474))
- chore: add `allow-scripts` script to child workspaces so Yarn doesn't fail ([#11324](https://github.com/MetaMask/core/pull/11324))
- test: turn coverage off by default and add test:coverage ([#11061](https://github.com/MetaMask/core/pull/11061))
- test: switch Vitest coverage provider to `v8` ([#11261](https://github.com/MetaMask/core/pull/11261))
- ci: validate all changelogs in a single run ([#11199](https://github.com/MetaMask/core/pull/11199))
- Release 1364.0.0 ([#11107](https://github.com/MetaMask/core/pull/11107))
- test: use import.meta.dirname in Vitest configs ([#11082](https://github.com/MetaMask/core/pull/11082))
- test: run core-platform-misc packages on Vitest ([#10973](https://github.com/MetaMask/core/pull/10973))
- chore: opt into Jest types per package instead of in tsconfig.base.json ([#10862](https://github.com/MetaMask/core/pull/10862))
- chore(deps): update dependency typedoc-plugin-missing-exports to v4 ([#10762](https://github.com/MetaMask/core/pull/10762))
- chore(deps): update dependency typedoc-plugin-missing-exports to ^2.3.0 ([#10710](https://github.com/MetaMask/core/pull/10710))

### Added

- Add support for Node.js 26 ([#10981](https://github.com/MetaMask/core/pull/10981))

## [1.1.2]

### Fixed

- Only pass `additionalData` to AES-GCM `encrypt` and `decrypt` when it is provided, as browsers such as Chrome reject `additionalData: undefined` ([#10757](https://github.com/MetaMask/core/pull/10757))

## [1.1.1]

### Fixed

- Export AES-GCM IV length ([#10654](https://github.com/MetaMask/core/pull/10654))

## [1.1.0]

### Added

- Add an `additionalData` option to AES-GCM `encrypt` and `decrypt` ([#10628](https://github.com/MetaMask/core/pull/10628))
- Allow HKDF functions to derive from an empty input when `unsafeInputKeyingMaterial` is set ([#10628](https://github.com/MetaMask/core/pull/10628))

### Fixed

- Narrow return type for AES `encrypt` function to `Uint8Array<ArrayBuffer>` ([#10623](https://github.com/MetaMask/core/pull/10623))

## [1.0.0]

### Added

- Initial release ([#10282](https://github.com/MetaMask/core/pull/10282), [#10431](https://github.com/MetaMask/core/pull/10431), [#10403](https://github.com/MetaMask/core/pull/10403), [#10468](https://github.com/MetaMask/core/pull/10468), [#10503](https://github.com/MetaMask/core/pull/10503), [#10563](https://github.com/MetaMask/core/pull/10563), [#10506](https://github.com/MetaMask/core/pull/10506), [#10608](https://github.com/MetaMask/core/pull/10608), [#10571](https://github.com/MetaMask/core/pull/10571), [#10572](https://github.com/MetaMask/core/pull/10572), [#10573](https://github.com/MetaMask/core/pull/10573), [#10613](https://github.com/MetaMask/core/pull/10613))
  - Add `sha256`, `sha384`, and `sha512` functions for computing SHA digests exported via `@metamask/cryptography/sha`
  - Add `hmacSha256`, `hmacSha384`, and `hmacSha512` functions for computing HMAC digests exported via `@metamask/cryptography/hmac`
  - Add `pbkdf2Sha256`, `pbkdf2Sha384`, and `pbkdf2Sha512` functions for key derivation exported via `@metamask/cryptography/pbkdf2`
  - Add `hkdfSha256`, `hkdfSha384`, and `hkdfSha512` functions for key derivation exported via `@metamask/cryptography/hkdf`
  - Add `generateKeyPair`, `getPublicKey` and `getSharedSecret` functions for X25519 key derivation exported via `@metamask/cryptography/x25519`
  - Add `generateKeyPair`, `getPublicKey`, `sign`, and `verify` functions for Ed25519 exported via `@metamask/cryptography/ed25519`
  - Add `encrypt` and `decrypt` functions for AES-GCM symmetric encryption exported via `@metamask/cryptography/aes-gcm`
  - Add `getRandomBytes` function for generating cryptographically secure random bytes

[Unreleased]: https://github.com/MetaMask/core/compare/@metamask/cryptography@1.1.2...HEAD
[1.1.2]: https://github.com/MetaMask/core/compare/@metamask/cryptography@1.1.1...@metamask/cryptography@1.1.2
[1.1.1]: https://github.com/MetaMask/core/compare/@metamask/cryptography@1.1.0...@metamask/cryptography@1.1.1
[1.1.0]: https://github.com/MetaMask/core/compare/@metamask/cryptography@1.0.0...@metamask/cryptography@1.1.0
[1.0.0]: https://github.com/MetaMask/core/releases/tag/@metamask/cryptography@1.0.0
