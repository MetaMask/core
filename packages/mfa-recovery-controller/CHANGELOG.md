# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Uncategorized

- build(deps): bump the external-non-major group across 1 directory with 15 updates ([#12267](https://github.com/MetaMask/core/pull/12267))

### Changed

- Bump `@noble/hashes` from `^1.8.0` to `^2.5.0` ([#12137](https://github.com/MetaMask/core/pull/12137))
- Import the moved helpers from `@metamask/byte-utils` and `@metamask/type-utils` instead of `@metamask/utils` ([#12230](https://github.com/MetaMask/core/pull/12230))
- Bump `@metamask/profile-sync-controller` from `^36.3.1` to `^36.3.2` ([#12272](https://github.com/MetaMask/core/pull/12272))
- Bump `@metamask/seedless-onboarding-controller` from `^13.0.1` to `^13.0.2` ([#12272](https://github.com/MetaMask/core/pull/12272))

## [0.3.0]

### Changed

- Bump `@metamask/profile-sync-controller` from `^36.1.3` to `^36.3.1` ([#11851](https://github.com/MetaMask/core/pull/11851), [#11936](https://github.com/MetaMask/core/pull/11936), [#12005](https://github.com/MetaMask/core/pull/12005))
- Bump `@levischuck/tiny-cbor` from `^0.3.6` to `^0.4.2` ([#11843](https://github.com/MetaMask/core/pull/11843))
- Bump `@metamask/seedless-onboarding-controller` from `^13.0.0` to `^13.0.1` ([#12043](https://github.com/MetaMask/core/pull/12043))

### Removed

- **BREAKING:** Removes the `CubistEscrowProvider` and `CubistEscrowProviderOptions` exports. Consumers that used them should supply their own `RecoveryEscrowProvider` implementation ([#12020](https://github.com/MetaMask/core/pull/12020))
- Removes the `@cubist-labs/cubesigner-sdk`, `@cubist-labs/cubesigner-sdk-fs-storage` and `tsx` dependencies, along with the `cubesigner:invoke-escrow` and `cubesigner:register` scripts ([#12020](https://github.com/MetaMask/core/pull/12020))

## [0.2.0]

### Added

- Adds `trustIdentifier`, which records a passkey a user device created, `untrustPasskey`, which forgets a removed passkey, `isTrusted`, which tells whether writes accept an identifier, and exports `UserStorageTrustedIdentifierStore`, which keeps one entry per passkey in encrypted user storage ([#11606](https://github.com/MetaMask/core/pull/11606))
- Add dependencies `@levischuck/tiny-cbor` `^0.3.6` and `@noble/hashes` `^1.8.0` ([#11606](https://github.com/MetaMask/core/pull/11606))

### Changed

- **BREAKING:** Requires a `trustedIdentifierStore` and `SeedlessOnboardingController:getState` on the messenger; `register` and `updateIdentifiers` reject, with `untrusted_identifier`, passkeys no user device recorded and social identifiers other than the device's seedless login. A passkey must match the recorded RP ID hash, credential ID and COSE public key ([#11606](https://github.com/MetaMask/core/pull/11606))
- **BREAKING:** `getKeyBoundIdentifierLogin` receives a `notAfter` 5 minutes ahead, copies it into the token, and signs `hash([proofPublicKey, requestHash, notAfter])` as the passkey challenge or OIDC / SIWE nonce, so escrows reject identifier logins replayed later. The key-bound token must also match the requested `notAfter` ([#11571](https://github.com/MetaMask/core/pull/11571))
- **BREAKING:** Passkey providers must use `getEscrowPasskeyChallenge(request)`, which prefixes that hash with `MetaMask escrow login:`. Before signing an Auth API passkey challenge, clients must check `isEscrowPasskeyChallenge(challenge)` and refuse if it returns `true` ([#11576](https://github.com/MetaMask/core/pull/11576))
- **BREAKING:** `MfaRecoveryController` no longer takes an `authProvider` option; it requests approvals through `AuthenticationController:requestMfaApproval` and resolves the canonical profile id through `AuthenticationController:refreshCanonicalProfileId` on its messenger ([#11643](https://github.com/MetaMask/core/pull/11643))
  - Delegate both actions to the controller's messenger and remove the `authProvider` option.
- **BREAKING:** `MfaRecoveryController` no longer takes a `pendingOperationEncryptor` option, and its `pendingOperation` state is the `PendingOperation` itself instead of an encrypted string. The recovery secret of a pending `register` or `updateRecoverySecret` is held only in memory and never persisted ([#11679](https://github.com/MetaMask/core/pull/11679))
  - Remove the `pendingOperationEncryptor` option.
  - Reset a persisted string `pendingOperation` to `null` in a client migration; the controller rejects it with `invalid_pending_operation`.
  - `PendingRegisterPayload` and `PendingUpdateRecoverySecretPayload` no longer include `recoverySecret`, though `payloadHash` still covers it.
- **BREAKING:** `pendingOperation` is no longer exposed to the UI, since it holds identifiers and the approval token ([#11679](https://github.com/MetaMask/core/pull/11679))
  - Use `getPhase()` instead of reading `pendingOperation` from UI state.
- **BREAKING:** After a restart, `resume()` reads the recovery secret of a pending `writing` `register` or `updateRecoverySecret` back from the escrows that applied it, logging in with the update's identifier or, for `register`, the `identifier` passed to `resume` ([#11679](https://github.com/MetaMask/core/pull/11679))
  - Throws `identifier_required` for a pending `register` resumed without an `identifier`, and `payload_mismatch` if the secret read back does not match the mutation.
  - Throws `no_available_escrow`, before the identifier login, when no escrow that applied the mutation is available.
  - Throws `invalid_pending_operation` when the read approval is for another profile than the mutation's, and `read_failed` when the secret read back is not at the mutation's `newVersion`.
  - Throws `recovery_secret_unavailable` when no escrow applied the mutation; it is cleared once its approval expired more than 5 minutes ago.
  - Clears a pending `authorizing` `register` or `updateRecoverySecret`, which reached no escrow, and throws `MutationRejectedError`.
- **BREAKING:** `Identifier.verifier` is typed as `Json` instead of `unknown`, since identifiers are persisted in controller state ([#11679](https://github.com/MetaMask/core/pull/11679))
- `register` and `updateRecoverySecret` reject an empty recovery secret with `invalid_recovery_secret` before requesting approval ([#11679](https://github.com/MetaMask/core/pull/11679))
- Bump `@metamask/utils` from `^12.0.2` to `^12.1.0` ([#11796](https://github.com/MetaMask/core/pull/11796))
- Bump `@metamask/seedless-onboarding-controller` from `^12.1.0` to `^13.0.0` ([#11800](https://github.com/MetaMask/core/pull/11800))
- Bump `@metamask/profile-sync-controller` from `^36.1.2` to `^36.1.3` ([#11800](https://github.com/MetaMask/core/pull/11800))

### Removed

- **BREAKING:** Remove `AuthApiRecoveryAuthProvider`, `AuthApiRecoveryAuthProviderOptions`, `AuthApiRecoveryAuthProviderMessenger`, and the `RecoveryAuthProvider` type ([#11643](https://github.com/MetaMask/core/pull/11643))
- **BREAKING:** Remove the `PendingOperationEncryptor` and `EncryptedPendingOperation` types ([#11679](https://github.com/MetaMask/core/pull/11679))

### Fixed

- Fix `isTrusted` to compare social identifiers against `SeedlessOnboardingController`'s already-hashed `userId` ([#11776](https://github.com/MetaMask/core/pull/11776))

## [0.1.0]

### Added

- `authenticateIdentifier` returns an `IdentifierSession` from one identifier login: key-bound recovery material for `getRecoverySecret`, plus optional `seedlessAuthData` on that session when the login returned it (social logins; passkey / SIWE omit it) ([#11224](https://github.com/MetaMask/core/pull/11224))
  - `RecoveryIdentifierAuthProvider` has a single method, `getKeyBoundIdentifierLogin`, which returns the key-bound `token` and optional `seedlessAuthData` (`KeyBoundIdentifierLogin`). It replaces `getKeyBoundIdentifierToken`; reads and mutation writes both call it.
  - Callers decide whether they need `session.seedlessAuthData`, including checking `revokeToken` for the seedless password unlock path. Mutation writes and `getRecoverySecret` use only the key-bound credential fields and never send seedless tokens to escrows.
  - Validates that the key-bound token matches the requested identifier, proof key, and request hash. Empty request `identifier.value` (provider-discovered subject) is allowed only on `authenticateIdentifier`, not on mutation writes.
  - `seedlessAuthData` is `SeedlessAuthData` from `@metamask/seedless-onboarding-controller` (the `authenticate` parameters, without `skipLock`; based on `AuthenticatedUserDetails` without `nodeAuthTokens`). Shape checks use that package's `parseSeedlessAuthData`, and the issuer-namespace map is its `AUTH_CONNECTION_BY_NAMESPACE`. `authConnection` is still checked against the social identifier's issuer namespace (provider check only; subject / `userId` are not compared).
- Initial release of `MfaRecoveryController`, which manages MFA recovery flows and persists in-flight operations in its state ([#10022](https://github.com/MetaMask/core/pull/10022), [#11280](https://github.com/MetaMask/core/pull/11280))
  - Requires recent, request-bound AAL2 approvals for writes and reads.
  - Sends the approval's identifiers to escrows as `approvedIdentifiers` with `register` and `updateIdentifiers` mutations, and rejects payload identifiers that are not exactly among them before writing ([#10883](https://github.com/MetaMask/core/pull/10883))
  - Adds `getIdentifiers`, which returns the enrolled identifiers and their escrow version as `epoch` along with Auth's identifiers, for building `updateIdentifiers` calls ([#11149](https://github.com/MetaMask/core/pull/11149))
  - Passes the operation's AuthController token to `RecoveryEscrowProvider.generateChallenge`, and requires `RecoveryEscrowProvider.getIdentifiers` ([#11149](https://github.com/MetaMask/core/pull/11149))
  - Proves each SIWE identifier an escrow has not enrolled through `identifierAuthProvider`, including at `register`, instead of requiring it in `approvedIdentifiers`, and passes `RecoveryEscrowProvider.applyMutation` a list of identifier authorizations sharing one challenge ([#11151](https://github.com/MetaMask/core/pull/11151))
  - Rejects SIWE identifiers with malformed verifier fields, an invalid address or domain, or a `namespace` that is not their verifier's `domain:chainId` with `invalid_identifier` ([#11151](https://github.com/MetaMask/core/pull/11151))
  - Rejects duplicate identifiers with `duplicate_identifier` and more than 16 identifiers with `too_many_identifiers` ([#11151](https://github.com/MetaMask/core/pull/11151))
  - Clears a `writing` mutation in `abort()` and `resume()` once its approval has expired and no escrow applied it; `resume()` then throws `MutationRejectedError` ([#11151](https://github.com/MetaMask/core/pull/11151))
  - Requires a `lockProvider` and adds `acquireLock` and `releaseLock`; the lease is acquired, or extended if already held, before every approval, and its ID is persisted in `lockId` ([#10910](https://github.com/MetaMask/core/pull/10910))
  - Exports `RecoveryRegistrationLockProvider`, `RecoveryRegistrationLockProviderOptions`, `RecoveryRegistrationLockProviderMessenger` and `RecoveryLockProvider` for holding the lease in the recovery registration service ([#10910](https://github.com/MetaMask/core/pull/10910))
  - Requires every escrow for `getIdentifiers`, as for mutations ([#11200](https://github.com/MetaMask/core/pull/11200))
  - Rejects new mutations and `getIdentifiers` with `replica_lagging` when escrows are at different versions, and adds an optional `identifier` to `resume`; with no pending mutation, `resume(identifier)` copies the highest escrow record to escrows one version behind it ([#11200](https://github.com/MetaMask/core/pull/11200))
  - Requires `RecoveryEscrowProvider.getMutationReceipt`, implemented by `CubistEscrowProvider`, and uses it to check escrows that moved off a mutation's `expectedVersion` before writing the rest ([#11200](https://github.com/MetaMask/core/pull/11200))
  - Rejects updates whose `identifier` is not enrolled on every target escrow with `identifier_not_enrolled`, before requesting approval and again before each write ([#11200](https://github.com/MetaMask/core/pull/11200))
  - Authorizes a pending update with the `identifier` passed to `resume`, instead of the saved one, and saves it for later resumes ([#11200](https://github.com/MetaMask/core/pull/11200))
  - Clears a pending mutation with `mutation_superseded`, without sending it, when an escrow that moved off `expectedVersion` has no receipt for it ([#11200](https://github.com/MetaMask/core/pull/11200))
  - Waits until a `writing` mutation's approval expired more than 5 minutes ago, allowing for device clock skew, before `abort()` or `resume()` clears it ([#11200](https://github.com/MetaMask/core/pull/11200))
  - Compares only the secret, not `lastMutationId`, when checking replicas at the highest version on reads ([#11200](https://github.com/MetaMask/core/pull/11200))
  - Requires `RecoveryEscrowProvider.getIdentifiers` to report a missing record as `{ identifiers: [], version: 0 }`, so `getIdentifiers` returns `epoch: 0` before registration ([#11200](https://github.com/MetaMask/core/pull/11200))
  - Exports `MfaRecoveryController`, `getDefaultMfaRecoveryControllerState`, and the controller's action, event, messenger, state, and options types.
  - Exports `AuthApiRecoveryAuthProvider`, `AuthApiRecoveryAuthProviderOptions` and `AuthApiRecoveryAuthProviderMessenger` for requesting approvals through `AuthenticationController:requestMfaApproval`, using the profile id from `AuthenticationController:refreshCanonicalProfileId` ([#10883](https://github.com/MetaMask/core/pull/10883))
  - Exports `CubistEscrowProvider` and `CubistEscrowProviderOptions` for storing recovery secrets with CubeSigner. `CubistEscrowProviderOptions` takes a `getClient` callback instead of a CubeSigner client so callers can create and refresh the session lazily ([#11280](https://github.com/MetaMask/core/pull/11280))
  - Exports `MfaRecoveryError`, `IncompleteMutationError`, and `MutationRejectedError`.
  - Exports `MIN_IDENTIFIERS`, `IDENTIFIER_AUTH_MODES`, and `getIdentifierAuthMode` for identifier authentication.
  - Exports types for the recovery providers (`RecoveryAuthProvider`, `RecoveryIdentifierAuthProvider`, `RecoveryEscrowProvider`) and the pending operation encryptor (`PendingOperationEncryptor`), along with the related identifier, mutation, and recovery phase types, including `GetIdentifiersResponse` and `RecoveryIdentifiers` ([#11149](https://github.com/MetaMask/core/pull/11149))
- Add support for Node.js 26 ([#10981](https://github.com/MetaMask/core/pull/10981))

### Changed

- Bump `@metamask/seedless-onboarding-controller` from `^12.0.0` to `^12.1.0` ([#11569](https://github.com/MetaMask/core/pull/11569))
- Bump `@metamask/utils` from `^12.0.0` to `^12.0.2` ([#11107](https://github.com/MetaMask/core/pull/11107), [#11474](https://github.com/MetaMask/core/pull/11474))
- Bump `@metamask/profile-sync-controller` from `^36.0.0` to `^36.1.2` ([#11396](https://github.com/MetaMask/core/pull/11396), [#11419](https://github.com/MetaMask/core/pull/11419), [#11474](https://github.com/MetaMask/core/pull/11474))

[Unreleased]: https://github.com/MetaMask/core/compare/@metamask/mfa-recovery-controller@0.3.0...HEAD
[0.3.0]: https://github.com/MetaMask/core/compare/@metamask/mfa-recovery-controller@0.2.0...@metamask/mfa-recovery-controller@0.3.0
[0.2.0]: https://github.com/MetaMask/core/compare/@metamask/mfa-recovery-controller@0.1.0...@metamask/mfa-recovery-controller@0.2.0
[0.1.0]: https://github.com/MetaMask/core/releases/tag/@metamask/mfa-recovery-controller@0.1.0
