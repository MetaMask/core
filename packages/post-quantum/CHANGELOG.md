# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Initial release
  - Add `generateKeyPair`, `getPublicKey`, `sign`, and `verify` functions for ML-DSA (FIPS 204) signatures exported via `@metamask/post-quantum/ml-dsa`
  - Add `generateKeyPair`, `encapsulate`, and `decapsulate` functions for ML-KEM (FIPS 203) key encapsulation exported via `@metamask/post-quantum/ml-kem`
  - Add `generateKeyPair`, `sign`, and `verify` functions for SLH-DSA (FIPS 205) signatures exported via `@metamask/post-quantum/slh-dsa`
  - Add `attest` and `verifyAttestation` functions that bind a classical signature to a post quantum ML-DSA attestation exported via `@metamask/post-quantum/hybrid`

[Unreleased]: https://github.com/MetaMask/core/
