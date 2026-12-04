# `@metamask/mfa-recovery-controller`

Coordinates MFA recovery through `AuthenticationController` and injected identifier and escrow providers.

Pending mutations are persisted in controller state without their recovery
secret, which is held only in memory. `resume()` completes them; after a
restart it reads the secret back from an escrow that applied the mutation
(pass an enrolled identifier to `resume(identifier)` for a pending `register`).
`abort()` is allowed before writing, or once the write approval expired more
than 5 minutes ago and no escrow applied the mutation. If the identifier an update started with can no
longer authenticate, pass another enrolled one to `resume(identifier)`. See
[Architecture](ARCHITECTURE.md).

## Replica Repair

Mutations and `getIdentifiers()` fail with `replica_lagging` when escrows are
at different versions, for example after an interrupted write whose pending
state was lost. Call `resume(identifier)` under the recovery lock: with no
pending mutation, it copies the highest record to escrows one version behind
it. Then retry the mutation.

## Recovery Lock

Configure `RecoveryRegistrationLockProvider` with the registration service URL,
`fetch`, and a messenger that can call `AuthenticationController:getBearerToken`
and `AuthenticationController:refreshCanonicalProfileId`.

Call `acquireLock()` before reading identifiers, hold the lease while changing
Auth identifiers and mutating, then call `releaseLock()`. Each `acquireLock()`
call acquires or renews the lease with the registration service.

Registration returns the lease lifetime as `expires_in`. The lock provider
caches confirmed leases in memory. Before requesting write approval, the
controller can reuse a lease for the same lock ID and bearer token subject
with more than 15 seconds left.
Only an acquire or renewal forces an Auth refresh.
The controller checks that the lease matches the mutation's profile and covers
the approval. If the lease is too short or has expired, the controller
acquires again with the same lock ID and the required duration, then requests
a fresh approval once. A persisted lock ID alone does not prove the lease is
held.

Mobile clients can pass `getRecoverySignal` to invalidate local leases on
backgrounding. Abort the current signal on backgrounding and return a new
signal on foregrounding.

## Auth API Integration

The controller's messenger must delegate `AuthenticationController:refreshCanonicalProfileId` and `AuthenticationController:requestMfaApproval`. It resolves the current canonical profile id for each mutation and requests approvals from `/api/v2/mfa/approvals`. Writes and reads require a
request-bound AAL2 approval; updates and reads also require an identifier proof.
Without a recent MFA verification, approvals reject with `StepUpRequiredError`:
verify, then call `resume()` or retry the read.

Before signing any Auth API passkey challenge (MFA verification), call
`isEscrowPasskeyChallenge(challenge)` and refuse if it returns `true` or
throws. Otherwise a compromised Auth API can send an escrow passkey challenge
and replay the signature at the escrow. Escrow passkey logins use
`getEscrowPasskeyChallenge(request)` as their challenge.

`register` and `updateIdentifiers` send the approval's `identifiers` to each
escrow as `approvedIdentifiers`; the escrow rejects non-SIWE payload
identifiers outside that list. Build those from Auth's entries unchanged
(verifier included): the controller rejects any other before writing, and the
mutation can then be aborted. Each SIWE wallet a mutation adds is proven
through `identifierAuthProvider` instead, including at `register`. Set
`CubistEscrowProviderOptions.authAudience` to the escrow's
`AUTH_CONTROLLER_AUDIENCE`.

Before `updateIdentifiers`, call `getIdentifiers()` (AAL1) for the enrolled
identifiers, their `epoch` (pass as `expectedEpoch`), and Auth's identifiers;
build the new set from Auth's entries.

## Trusted Identifiers

`register` and `updateIdentifiers` reject, with `untrusted_identifier`, any
passkey no user device recorded and any social identifier other than the
device's seedless login (`userId` from `SeedlessOnboardingController:getState`,
for Google and Apple), so a compromised Auth API cannot add
its own or swap a passkey's public key. After creating a passkey, record it with
`trustIdentifier({ type: 'passkey', attestationObject })`. Auth's verifier must
carry the same `rpId`, `credentialId` and `publicKey.cose`.

Before removing a passkey from Auth, call `untrustPasskey(credentialId)` so a
later approval cannot add it back.

Auth may also return identifiers another client never recorded. Pick from
Auth's identifiers with `isTrusted(identifier)`.

`UserStorageTrustedIdentifierStore` keeps one entry per passkey in user
storage encrypted from the seed phrase, so Auth can delete entries but not
write them. Its messenger needs
`UserStorageController:performGetStorageAllFeatureEntries`,
`UserStorageController:performSetStorage` and
`UserStorageController:performDeleteStorage`.

## Seedless password unlock

`RecoveryIdentifierAuthProvider` has one method, `getKeyBoundIdentifierLogin`.
It performs one identifier login and returns the key-bound recovery `token`
plus, for social logins, the seedless auth-server token set
(`seedlessAuthData`). Every controller path calls it and uses only what it
needs: `authenticateIdentifier` returns both, and mutation writes
(`updateRecoverySecret` / `updateIdentifiers`) use only the token and never
send `seedlessAuthData` to escrows.

`seedlessAuthData` on the returned `IdentifierSession` is **optional**:
passkey / SIWE logins omit it. The caller decides whether it needs it. For
seedless social password unlock, check that it is present (including
`revokeToken`):

```typescript
const session = await mfaRecoveryController.authenticateIdentifier(identifier);
if (!session.seedlessAuthData?.revokeToken) {
  throw new Error('Social login did not return seedless auth data');
}

const { seedlessAuthData, ...recoverySession } = session;
await seedlessOnboardingController.authenticate(seedlessAuthData);
// Prompt for the password, evaluate TOPRF, and decrypt the vault.
// Keep recoverySession only if a later getRecoverySecret is needed.
```

`seedlessAuthData` is the `SeedlessAuthData` type from
`@metamask/seedless-onboarding-controller`, the parameters of
`SeedlessOnboardingController.authenticate` without `skipLock`. When present,
it is checked with `parseSeedlessAuthData` from that package (required fields
present, unknown fields stripped) and its `authConnection` is checked against
the social identifier's issuer namespace using `AUTH_CONNECTION_BY_NAMESPACE`
(provider match only). Prefer dropping `seedlessAuthData` before holding the
session for `getRecoverySecret(session)`; escrow authorization uses only the
key-bound credential fields.

The seedless auth data comes only from the AAL1 social login and is never sent
to recovery escrows. `getRecoverySecret` separately requests its AAL2
approval when a recovery-secret read is needed.

## Installation

`yarn add @metamask/mfa-recovery-controller`

or

`npm install @metamask/mfa-recovery-controller`

## Contributing

This package is part of a monorepo. Instructions for contributing can be found in the [monorepo README](https://github.com/MetaMask/core#readme).
