# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- Import the moved helpers from `@metamask/byte-utils`, `@metamask/error-utils` and `@metamask/type-utils` instead of `@metamask/utils` ([#12227](https://github.com/MetaMask/core/pull/12227))
- Bump `@scure/base` from `^2.4.0` to `^2.5.1` ([#12267](https://github.com/MetaMask/core/pull/12267))
- Bump `@metamask/profile-sync-controller` from `^36.3.1` to `^36.3.2` ([#12272](https://github.com/MetaMask/core/pull/12272))

## [6.1.0]

### Added

- Add `sumsubSubmittedAt` to `KycClientContext`, an optional ISO 8601 timestamp of when the user successfully submitted the SumSub flow on this device. `KycService.getStep` sends it as the `sumsubSubmittedAt` query parameter when it is set ([#12200](https://github.com/MetaMask/core/pull/12200))
- `VendorOnboardingController` records `sumsubSubmittedAt` for a vendor when the SumSub flow started by `launchProviderFlow` is submitted, and sends it with every step read ([#12200](https://github.com/MetaMask/core/pull/12200))
  - It is stored in the vendor's state as `OnboardingVendorState.sumsubSubmittedAt`, and stays `undefined` until a submission happens
  - An abandoned or failed flow does not set it

### Changed

- Bump `@noble/ciphers` from `^1.3.0` to `^2.5.0` ([#12138](https://github.com/MetaMask/core/pull/12138))

## [6.0.1]

### Fixed

- `KycController.recordSessionDisclaimers` now rethrows non-409 errors from `KycService:submitSessionDisclaimers` instead of swallowing them ([#12057](https://github.com/MetaMask/core/pull/12057))
- `VendorOnboardingController.getPartnerEmail` now mints the partner identity token through the same path as the other vendor calls, so it can return the verified email before a session exists. It records identity-sharing consent for the vendor's audience first, and still returns `undefined` when no token can be minted ([#12089](https://github.com/MetaMask/core/pull/12089))

## [6.0.0]

### Added

- Add `users/link/challenge` to `KYC_VENDOR_SIGN_OPERATIONS`, signed for `/trade-api/v2/isv/users/link/challenge` with an empty body ([#11990](https://github.com/MetaMask/core/pull/11990))
- Add `KycService.sendVendorMfaOtp` and `KycService.verifyVendorMfaOtp`, which post `{ signedRequest }` to `POST /sessions/{id}/onboarding/vendor-mfa/send-otp` and `.../vendor-mfa/verify-otp` ([#11990](https://github.com/MetaMask/core/pull/11990))
- Add `VendorOnboardingController.sendVendorMfaOtp({ vendor })` and `verifyVendorMfaOtp({ vendor, code })`, also exposed as messenger actions ([#11990](https://github.com/MetaMask/core/pull/11990))
  - `sendVendorMfaOtp` signs a new `users/link/challenge` on every call, so calling it again resends the code. It returns the step read after the send, whose `metadata` says where the code went
  - It resolves whenever the send succeeded. If the step read after the send fails, it reports the error through the messenger's `captureException` and returns the last known `kalshi_mfa_challenge` step, which has no `metadata` when no earlier read brought it. Call `refreshStep` to read it again
  - `verifyVendorMfaOtp` signs `users/link/verify` with the code and returns the next step
  - Both are Kalshi only and throw for other vendors before signing anything
- Add `vendorMfaCollection` to `KYC_CURRENT_STEPS` ([#11990](https://github.com/MetaMask/core/pull/11990))
- Add the vendor MFA error codes to `KYC_KALSHI_ERROR_CODES`: `vendor_rate_limited`, `vendor_account_blocked`, `vendor_account_deactivated`, `vendor_account_unfinished`, `vendor_account_conflict`, `vendor_user_id_bound_to_other_user`, `session_not_in_vendor_mfa`, `vendor_mfa_not_supported` and `vendor_refused`. `vendor_account_unfinished` (409) can answer the email code or either vendor MFA call, and is thrown as a `KycApiError` with that `code` ([#11990](https://github.com/MetaMask/core/pull/11990))
- Add `KycApiError.retryAfterSeconds`, read from a `Retry-After` header given in whole seconds ([#11990](https://github.com/MetaMask/core/pull/11990))

### Changed

- **BREAKING:** Add the `kalshi_mfa_challenge` step to `KYC_STEPS`, `KycStep` and `KycStepObject`, between `kalshi_email_link` and `kalshi_phone_link`, for a Kalshi email that already belongs to a Kalshi account ([#11990](https://github.com/MetaMask/core/pull/11990))
  - Code that handles every step, such as an exhaustive `switch` on `step.id`, must add a case for `kalshi_mfa_challenge`
  - Once a code has been sent, the step's `metadata` says where it went: `{ id: 'kalshi_mfa_challenge', metadata: { method, hint? } }`. Before the first send the step has no `metadata`
  - Add the `KycMfaChallengeStepMetadata` type (`{ method: string; hint?: string }`) for that metadata, and its schema to `KYC_STEP_METADATA_STRUCTS`. `method` is not narrowed, so a method this version does not know still validates, and metadata without a `method` turns the step into `{ id: 'error' }`
- `VendorOnboardingController` keeps each step's `metadata` out of persisted state, state logs and debug snapshots, which keep only the step's `id`, because metadata such as the `kalshi_mfa_challenge` hint is masked personal data. After a restart the next step read brings it back ([#11990](https://github.com/MetaMask/core/pull/11990))

## [5.0.0]

### Added

- Add `KycStepObject` type, a union keyed on the step `id` that carries step-specific data under `metadata` ([#12016](https://github.com/MetaMask/core/pull/12016))
  - `KycStepMetadataById` maps each step id to its metadata type, and `KycStepMetadataStructs` maps each step id to the superstruct schema its metadata must satisfy.
  - `KYC_STEP_METADATA_STRUCTS` holds the schemas for the steps this version knows. No step has metadata yet.
- Add `toKycStepObject` function, which validates a step object from kyc-api against the schema for its `id` ([#12016](https://github.com/MetaMask/core/pull/12016))
  - A step with an unknown `id` or invalid `metadata` becomes `{ id: 'error' }`.

### Changed

- **BREAKING:** The vendor step is now a `KycStepObject` (`{ id, metadata? }`) instead of a `KycStep` string ([#12016](https://github.com/MetaMask/core/pull/12016))
  - This applies to the value `KycService.getStep` returns, the `step` property of `VendorOnboardingController` state, and the step returned by each `VendorOnboardingController` action, including `refreshStep`.
  - Code that compares a step to a string, such as `step === 'mfa'`, must compare `step.id` instead.

## [4.0.0]

### Added

- Add `phone_invalid` to `KYC_KALSHI_ERROR_CODES`, so `getKycKalshiErrorCode` and the `KycKalshiErrorCode` type cover the error Kalshi returns for a phone number it rejects ([#11987](https://github.com/MetaMask/core/pull/11987))

### Changed

- **BREAKING:** `KYC_KALSHI_ERROR_CODES` replaces `invalid_or_expired_code` with `otp_incorrect` and `otp_expired`, so a wrong code and an expired code can be told apart. Code that compares against `invalid_or_expired_code`, or the `KycKalshiErrorCode` type it narrows, must check for both new codes instead ([#11987](https://github.com/MetaMask/core/pull/11987))
- Bump `@metamask/controller-utils` from `^13.0.0` to `^13.1.0` ([#11966](https://github.com/MetaMask/core/pull/11966))
- Bump `@metamask/profile-sync-controller` from `^36.3.0` to `^36.3.1` ([#12005](https://github.com/MetaMask/core/pull/12005))

## [3.0.0]

### Changed

- **BREAKING: `VendorOnboardingController.startSession` no longer accepts email or sends an OTP when resuming an existing Kalshi session. To send a code after resuming, call sendEmailOtp({ vendor: 'kalshi', email }) explicitly. New sessions use the verified MetaMask email. ([#11899](https://github.com/MetaMask/core/pull/11899))
- `VendorOnboardingController.sendEmailOtp` requires the Kalshi `email` and signs the address the user typed, which is no longer refused when it differs from the verified email in the partner identity token. A new Kalshi session signs the token's verified email. `kalshi_signed_request_email_mismatch` is no longer thrown by the client, and a token with no verified email is still refused before a new session is signed ([#11899](https://github.com/MetaMask/core/pull/11899))

## [2.0.0]

### Added

- `KycService.getStep` returns `reasons` from `GET /vendors/{vendor}/step`. An older kyc-api that omits the field reads as `[]` ([#11914](https://github.com/MetaMask/core/pull/11914))
- `OnboardingVendorState.reasons` stores the codes from the last step answer ([#11914](https://github.com/MetaMask/core/pull/11914))
- Add `kycConsumer` to `KycDisclaimersCatalog` and `KycSessionDisclaimers`, plus the `KycConsumerDocument` type. `KycService.fetchSessionDisclaimersByCountry` and `fetchSessionDisclaimersBySessionId` validate the field as required, so a response without it is rejected as malformed ([#11918](https://github.com/MetaMask/core/pull/11918))
- `KycService.submitSessionDisclaimers` takes an optional `kycConsumer` list and posts it with the idOS and identity provider consents. An empty list is sent as `[]` ([#11918](https://github.com/MetaMask/core/pull/11918))
- `VendorOnboardingController` state gains `country` per vendor (the country the terms page loaded, not the residence country), and `acceptedDisclaimerIds` is now `string[] | undefined`: `undefined` means the user has not agreed and `[]` means they agreed to a catalog with no documents. The step read sends `acceptedDisclaimerIds` whenever it is defined, as an empty value for `[]` (`acceptedDisclaimerIds=`), and omits it when it is undefined. Saved state with accepted terms but no `country` is reset to undefined when the controller starts ([#11918](https://github.com/MetaMask/core/pull/11918))
- `KycClientContext` and `KycService.getStep` accept an optional `country`, sent as the `country` query parameter. The step read sends the country given to `submitTerms`, which kyc-api needs before it finishes the terms step ([#11918](https://github.com/MetaMask/core/pull/11918))

### Changed

- `KycService.getStep` returns `reasons` for every status, including rejection, instead of dropping them unless `status` is `retry` ([#11935](https://github.com/MetaMask/core/pull/11935))
- **BREAKING:** `VendorOnboardingController.submitTerms` for Kalshi takes `kycConsumer` (the accepted documents' `key` and `version`) instead of `disclaimerIds`. The records are kept with the pending idOS and identity provider consents and posted to the session as `kycConsumer`, and their keys are sent as `acceptedDisclaimerIds` on every step read, including as an empty value when the list is empty. `country` is required: it is the same ISO 3166-1 alpha-3 string passed to `fetchSessionDisclaimersByCountry`, kept in the new persisted `country` vendor state and sent with every step read. An empty `kycConsumer` list is valid and means the user agreed ([#11918](https://github.com/MetaMask/core/pull/11918))
- Bump `@metamask/profile-sync-controller` from `^36.2.0` to `^36.3.0` ([#11936](https://github.com/MetaMask/core/pull/11936))

## [1.2.0]

### Changed

- `VendorOnboardingController.startSession` sends `kycLevel: 0` when it creates a Kalshi session. Sessions for other vendors omit `kycLevel` ([#11894](https://github.com/MetaMask/core/pull/11894))
- `KycService.createUkycSession` accepts an optional `kycLevel` and sends it on `POST /sessions`. The field is omitted from the body when it is not provided, and `0` is sent when it is ([#11894](https://github.com/MetaMask/core/pull/11894))

## [1.1.0]

### Added

- Re-read an open decision (`step` is `decision` and `status` is not `approved` or `rejected`) on the waiting pace: every 5 seconds for the first minute, every 15 seconds for the next six minutes, then every 30 seconds. The read writes `step` and `status` the same way a refresh does. A failed read leaves state as it is and the wait continues. `reset` stops it, and a controller that starts already waiting starts it ([#11825](https://github.com/MetaMask/core/pull/11825))
- Add `VendorOnboardingController`, which follows the onboarding step kyc-api decides for a vendor ([#11441](https://github.com/MetaMask/core/pull/11441))
  - State is `vendors[vendor] = { step, status, mfaCompleted, acceptedDisclaimerIds, pendingConsents }`. `step` and `status` are `null` until kyc-api has answered. The session id is not kept in state: it always comes from the step kyc-api answers with. The other fields hold what only the phone knows: MFA done before a session exists, the Kalshi terms accepted, and the idOS and identity provider consents until a session receives them. Account link state stays on the server
  - Actions: `refreshStep`, `recordMfaCompleted`, `submitTerms`, `startSession`, `getPartnerEmail`, `fetchSessionDisclaimers`, `recordSessionDisclaimers`, `launchProviderFlow`, `sendPhoneOtp`, `verifyPhoneOtp`, `verifyEmailOtp`, `sendEmailOtp` and `reset`
  - `startSession` opens the vendor's UKYC session, or resumes the one the step carries, and creates one only when the step has none. It sends the wrapped encryption key and capability token. An existing session gets fresh authorizations every time, because the step does not say whether its capability authorization is still valid. It does not create a vendor customer. It takes `intentOpen` to sign `users/link` alone when the Kalshi enrollment intent is already open, and a resumed session posts any waiting consents and still sends a code when it is given an email
  - Kalshi's email link is signed on the phone and forwarded by kyc-api to the relay. `kalshiRequestSigner` signs `enrollment/intents`, `users/link` and `users/link/verify` into `KycSignedRequest` objects (`{ path, headers, body }`). `startSession` sends `signedRequests` (`[enrollment/intents, users/link]`) for a new Kalshi session and does not send the email beside them, `sendEmailOtp` sends `{ signedRequest }` with a new `users/link`, and `verifyEmailOtp` sends `{ signedRequest }` with `users/link/verify` and no `otp`. Signing happens right before each call, because a signature lasts 60 seconds. `sendEmailOtp` and `verifyEmailOtp` look the session up before signing, so a step read does not use up the signature's 60 seconds
  - Every signed `users/link` carries the verified email from the partner identity token, matched to what the user typed without regard to letter case. A different address is refused with `kalshi_signed_request_email_mismatch` before anything is signed. The error does not name the address. A token with no verified email is refused the same way, before anything is signed
  - A Kalshi session also mints a partner identity token for the `kalshi` audience (after recording the `kalshi` identity-sharing consent), which kyc-api uses as the email it registers. The controller does not call Kalshi itself
  - `getPartnerEmail` returns the verified email in the vendor's partner identity token, which a screen can start its email field with. It returns `undefined` when the token has no email or the email is not verified. It records no identity-sharing consent, so it returns `undefined` until the user has granted it
  - `recordMfaCompleted` saves that MFA is done on the phone, so the step after MFA is `terms` even though no session exists yet. It is sent as `mfaCompleted` with every step read. The MFA flag is cleared once the session exists, because kyc-api reads MFA from the session from then on
  - `submitTerms` for Kalshi keeps the accepted catalog ids and the idOS and identity provider consents on the phone, and sends nothing to kyc-api. The ids stay on the phone and are sent with every step read, so kyc-api asks again when Kalshi publishes new terms. `submitTerms` for Iron sends the acceptance to kyc-api right away, as before
  - Consents still on the phone are posted when a session is created or picked up, and when they are accepted while a session exists. They are forgotten only once kyc-api has them, so a failed post is retried. The email, phone and SumSub calls do not post them. A post kyc-api rejects with `400` or `422` forgets the consents and the accepted terms, so the user is asked for the terms again
  - `recordSessionDisclaimers` records the idOS and identity provider consents with kyc-api at once. `credentialReusabilityConsentGiven` is an argument, never stored or defaulted
  - `launchProviderFlow` presents SumSub through the `sumsubLauncher` option, then reads the next step. It reports `submitted`, `abandoned` or `failed` and keeps nothing on the phone. A review decision the SDK opens on counts as `submitted` only after `Pending`, `Completed` or `ActionCompleted` in the same launch, and a later `Ready`, `Initial` or `Incomplete` clears an earlier `Pending`. kyc-api works out from the relay whether the applicant still has something to do, so nothing records that they submitted
  - `reset` drops any step read still in flight, so a late answer cannot bring back a forgotten vendor
  - It shares `KycService` with `KycController` and does not touch `KycController` state
- Add `KycService.getStep`, `acceptVendorTerms`, `sendEmailOtp`, `verifyEmailOtp`, `sendPhoneOtp` and `verifyPhoneOtp`, with the matching `KycService:*` messenger actions ([#11441](https://github.com/MetaMask/core/pull/11441))
  - `getStep` is the only one that reports a step. The others run their action and report nothing about it, so the step has a single source and cannot drift
- Add the `KYC_STEPS` list, the `KycStep` and `OnboardingVendor` types, and `toKycStep`, which turns a step the client does not know into `error` ([#11441](https://github.com/MetaMask/core/pull/11441))
- Add `KYC_STEP_STATUSES`, the `KycStepStatus` and `KycStepInfo` types, and `toKycStepStatus` ([#11441](https://github.com/MetaMask/core/pull/11441))
  - Reported next to the step, because a user asked to redo the identity provider is on the same step as one doing it the first time. `OnboardingVendorState` carries both
- `KycStepInfo` carries `sessionId`, the vendor's session id from the relay, or `null` when there is none ([#11725](https://github.com/MetaMask/core/pull/11725))
  - `KycService.getStep` returns it, and `VendorOnboardingController` reads it from the step for its session calls without saving it, so it no longer looks the session up with `KycService:getSessionStatusForVendor`. `startSession` resumes the session the step carries, and creates a session only when the step has none
- Add the `KycClientContext` type, sent with a step request for the few facts only the device knows ([#11441](https://github.com/MetaMask/core/pull/11441))
- Add `KycApiError`, which `KycService` throws for a failed kyc-api call with the `code` from the response body, and `getKycKalshiErrorCode`, which finds a code kyc-api answers with (`KYC_KALSHI_ERROR_CODES`: the relay's `kalshi_*` codes, `invalid_or_expired_code`, `session_not_in_email_verification`, `kalshi_account_exists`, `not_found` and `idos_relay_unavailable`) on a failure ([#11634](https://github.com/MetaMask/core/pull/11634))
  - The code is written into the error message when the body's message does not already contain it, so a wrapped failure, which keeps only the message, still names the code
  - A client uses it to keep a wrong email code on the code screen and to ask for a retry after `kalshi_signed_request_rejected`
- Add `KYC_VENDOR_SIGN_PATHS` and `KYC_SIGNED_REQUEST_LIMITS`, which the controller checks a signer's answer against: the route for each call, at most 16 string headers, and a body of at most 4 KB ([#11634](https://github.com/MetaMask/core/pull/11634))

### Changed

- Onboarding steps are `terms`, `mfa`, `kalshi_email_link`, `kalshi_phone_link`, `sumsub`, and `decision`. Kalshi uses all of them. Iron uses `terms`, `mfa`, `sumsub`, and `decision`. Signing `users/link` and `users/link/verify` stays on the email calls ([#11634](https://github.com/MetaMask/core/pull/11634))
- `KycService.fetchVendorDisclaimers`, `getSessionStatusForVendor` and `createUkycSession` accept the `kalshi` vendor ([#11441](https://github.com/MetaMask/core/pull/11441))
- Bump `@tanstack/query-core` from `^5.107.1` to `^5.108.4` ([#11815](https://github.com/MetaMask/core/pull/11815))
- Bump `@metamask/authenticated-user-storage` from `^4.2.0` to `^4.3.0` ([#11851](https://github.com/MetaMask/core/pull/11851))
- Bump `@metamask/profile-sync-controller` from `^36.1.3` to `^36.2.0` ([#11851](https://github.com/MetaMask/core/pull/11851))

## [1.0.0]

### Added

- `KycController` accepts an optional `trace` callback and records one `KYC Provider Flow` span per `launchProviderFlow` attempt (`result`: `submitted`, `abandoned`, or `failed`). A failure to emit the span is logged and does not change the launch outcome ([#11627](https://github.com/MetaMask/core/pull/11627))

### Changed

- **BREAKING:** `generateKeyPair`, `decryptCredentials`, `deriveClientMaterial`, `signStorageAccessToken` and `mintUkycTestToken` are now async ([#10798](https://github.com/MetaMask/core/pull/10798))
  - Await the result of each of these functions wherever they are called
- Replace `tweetnacl` with `@metamask/cryptography` and `@noble/ciphers` for UKYC encryption-key wrapping ([#11794](https://github.com/MetaMask/core/pull/11794))
- Replace the JS cryptography with `@metamask/cryptography` ([#10798](https://github.com/MetaMask/core/pull/10798))
- Bump `@metamask/profile-sync-controller` from `^36.0.0` to `^36.1.3` ([#11396](https://github.com/MetaMask/core/pull/11396), [#11419](https://github.com/MetaMask/core/pull/11419), [#11474](https://github.com/MetaMask/core/pull/11474), [#11800](https://github.com/MetaMask/core/pull/11800))
- Bump `@metamask/utils` from `^12.0.1` to `^12.1.0` ([#11474](https://github.com/MetaMask/core/pull/11474), [#11796](https://github.com/MetaMask/core/pull/11796))
- Bump `@metamask/authenticated-user-storage` from `^4.1.0` to `^4.2.0` ([#11488](https://github.com/MetaMask/core/pull/11488))
- Bump `@scure/base` from `^1.2.6` to `^2.4.0` ([#10596](https://github.com/MetaMask/core/pull/10596))
- Bump `@tanstack/query-core` from `^5.103.2` to `^5.107.1` ([#11645](https://github.com/MetaMask/core/pull/11645))

### Fixed

- `launchProviderFlow` no longer reports `submitted` when the applicant closes SumSub without submitting ([#11463](https://github.com/MetaMask/core/pull/11463))
  - A review decision the SDK opens on (`TemporarilyDeclined`, `FinallyRejected` or `Approved`) now counts as a submission only when the SDK reported `Pending`, `Completed` or `ActionCompleted` earlier in the same launch
  - A `Pending` that SumSub reports partway through a level is cleared by a later `Ready`, `Initial` or `Incomplete`
  - After a close that looks like a submit, the session status is fetched up to three times, one second apart. If idOS still has the applicant on the `kyc` step with no decision, the launch reports `abandoned` and stores that status
  - A stored `submitted` outcome becomes `abandoned` when a fetched session status shows the applicant still on the `kyc` step with no decision, so a session already stuck on `submitted` can resume

## [0.16.0]

### Changed

- **BREAKING:** `KycController.deleteEncryptedStorage` now requires `{ aal2Token }` instead of taking no arguments ([#11338](https://github.com/MetaMask/core/pull/11338))
  - Pass an AAL2 token (one whose `ext.aal` is at least 2): `deleteEncryptedStorage({ aal2Token })`
  - The token is sent as the `Authorization` bearer value for both deletion requests. An empty token throws before any request is made
- **BREAKING:** `KycService.createDeletion` and `KycService.completeDeletion` require an `aal2Token` parameter, which is sent as the `Authorization` bearer value ([#11338](https://github.com/MetaMask/core/pull/11338))
  - Callers of the `KycService:createDeletion` and `KycService:completeDeletion` messenger actions must pass `aal2Token` alongside the existing parameters
  - Both methods throw if the token is empty

## [0.15.0]

### Added

- Add `KycController.deleteEncryptedStorage`, which deletes the caller's encrypted KYC blobs ([#11262](https://github.com/MetaMask/core/pull/11262))
  - `KycService.createDeletion` posts `POST /deletions` with a fresh client public key and returns `deletionId` plus the `ukycCapabilityToken` wrapping key
  - The controller mints a client-presented `delete`-scoped uKYC capability token with a 4 hour lifetime, wraps it with that key, and `KycService.completeDeletion` sends it to `DELETE /deletions/{deletionId}`
  - Both service methods are exposed as the `KycService:createDeletion` and `KycService:completeDeletion` messenger actions, and the controller method as `KycController:deleteEncryptedStorage`
  - Controller state is left unchanged

## [0.14.0]

### Added

- Add optional `currentStep` to `KycSessionStatus`. Known values are `processing`, `emailOtpCollection`, `phoneOtpCollection`, `capabilityAuthorization`, `kyc`, `approved`, and `rejected` ([#11094](https://github.com/MetaMask/core/pull/11094))
  - `KycService.getSessionStatus`, `KycService.getSessionStatusForVendor`, and `KycService.setAuthorizations` read `currentStep` from the kyc-api session response
  - A missing `currentStep` is left unset. Any other value, including one this package does not know, is returned as sent. Sessions saved before this field existed keep working until the next status fetch
  - Export `KYC_CURRENT_STEPS` and `KycCurrentStep`
- Add `KycController.ensureLocalUserSecret` and the `KycController:ensureLocalUserSecret` messenger action, which create and store the UKYC `local_user_secret` when one does not already exist ([#11099](https://github.com/MetaMask/core/pull/11099))
  - Call it after the user has expressed intent to onboard and before `startSession`, so secret generation and the Encrypted User Storage write happen before session creation
  - `startSession` still creates the secret when this method has not been called
  - The secret is not returned
- Add `KycService.getDataShares` and `KycController.getDataShares`, which list the vendors the customer's verified identity data has been shared with, newest first ([#11158](https://github.com/MetaMask/core/pull/11158))
  - `KycService.getDataShares({ externalUserId })` reads `GET /api/kyc/external-user-id/{externalUserId}/shares` on the idOS relay and returns the unwrapped `shares` array. It requires `idosRelayBaseUrl` to be configured
  - `KycController.getDataShares()` takes the external user id from the session status on state, falling back to the latest session for the vendor on state (which it does not write to state), and returns an empty array when no session can be resolved. It stores nothing
  - Both methods are exposed as the `KycService:getDataShares` and `KycController:getDataShares` messenger actions
- Export the `KycDataShare` and `GetDataSharesParams` types and the `KycServiceGetDataSharesAction` and `KycControllerGetDataSharesAction` action types ([#11158](https://github.com/MetaMask/core/pull/11158))

### Changed

- When a kyc-api session reports `finalStatus` `pending` and `currentStep` `kyc`, the session returned by those endpoints uses `finalStatus` `new`. Every other `finalStatus` is returned unchanged. This resolves a regression where `finalStatus: pending` originally was only possible after sumsub was fully submitted, but now it is possible when partially submitted. ([#11094](https://github.com/MetaMask/core/pull/11094))
  - After the SumSub SDK completes, the stored session is `finalStatus` `pending` with `currentStep` `processing`

## [0.13.0]

### Added

- Add an optional `trackKycAnalytics` constructor option for KYC analytics ([#11041](https://github.com/MetaMask/core/pull/11041))
  - `verificationOutcome` is called after the state write for each SumSub launch attempt (`submitted`, `abandoned`, `failed`), including a repeat of the previous outcome and the failures that leave state unchanged. The payload is `status`, `kycStatus`, `providerFlowStatus` and `vendor`
  - `statusChanged` is called after any state write that changes the analytics KYC status (for example `new` to `pending`, `pending` to `approved`, or `pending` to `retry`). The payload is `previousKycStatus`, `kycStatus`, `providerFlowStatus` and `vendor`. `previousKycStatus` is always present and is `none` when nothing was stored before, which covers both a session that was just created and a stored `finalStatus` outside `KYC_ANALYTICS_STATUSES`, so an absent field never has to be read as "first observation"
  - Loading a session into an empty slot (for example after a reinstall) calls neither callback
  - Neither payload carries session id, email, disclaimer or token data
  - A callback that throws leaves the stored KYC outcome unchanged. `launchProviderFlow` still returns the outcome it wrote, and polling still stops when a session reaches `approved`, `rejected`, or `retry`
- Export `getKycAnalyticsStatus`, `KYC_ANALYTICS_STATUSES` and the `KycAnalyticsTrackers`, `KycAnalyticsStatus`, `KycAnalyticsVerificationOutcome`, `KycAnalyticsVerificationOutcomePayload` and `KycAnalyticsStatusChangedPayload` types

### Changed

- Bump `@metamask/utils` from `^12.0.0` to `^12.0.1` ([#11107](https://github.com/MetaMask/core/pull/11107))

## [0.12.1]

### Changed

- Bump `@metamask/profile-sync-controller` from `^35.0.0` to `^36.0.0` ([#11092](https://github.com/MetaMask/core/pull/11092))

## [0.12.0]

### Added

- Add optional `partnerIdentityToken` to `CreateUkycSessionParams`; `KycService.createUkycSession` sends it on `POST /sessions` when provided ([#10872](https://github.com/MetaMask/core/pull/10872))
  - `KycController.startSession` now forwards the partner identity token minted for the selected vendor when creating a UKYC session
- Add support for Node.js 26 ([#10981](https://github.com/MetaMask/core/pull/10981))

### Changed

- Cache successful `KycService.fetchIdosEnclaveJwks` and `KycService.fetchIdosRelayJwks` responses in the service query cache for 24 hours ([#10894](https://github.com/MetaMask/core/pull/10894))
  - `KycService:invalidateQueries` drops the cached keys
- Session creation and capability-authorization refresh throw a short, displayable error when fetching issuer signing keys fails or an encryption schema's `jwtChain` does not verify. The original error is preserved on `cause` ([#10834](https://github.com/MetaMask/core/pull/10834))

## [0.11.0]

### Changed

- Bump `@metamask/base-controller` from `^10.0.0` to `^10.1.0` ([#10864](https://github.com/MetaMask/core/pull/10864))
- Bump `@metamask/profile-sync-controller` from `^34.0.3` to `^35.0.0` ([#10905](https://github.com/MetaMask/core/pull/10905), [#10925](https://github.com/MetaMask/core/pull/10925))

### Removed

- **BREAKING:** Remove `MoonPayFrameHandler`, `MoonPayFrameHandlerOptions`, and `clearMoonPaySession` ([#10850](https://github.com/MetaMask/core/pull/10850))
  - Clients that embedded MoonPay Check/Auth frames must implement that protocol themselves

## [0.10.0]

### Added

- Add `@metamask/authenticated-user-storage` `^4.1.0` as a dependency ([#10452](https://github.com/MetaMask/core/pull/10452))

### Changed

- **BREAKING:** `KycController` now requires messenger actions `AuthenticatedUserStorageService:putIdentitySharingConsent` and `AuthenticationController:getPartnerIdentityToken` ([#10452](https://github.com/MetaMask/core/pull/10452))
- **BREAKING:** `KycService.createVendorCustomer` and `KycService.createMoonpaySession` take `partnerIdentityToken` instead of a plaintext `email` ([#10452](https://github.com/MetaMask/core/pull/10452))
  - `POST /vendors/{vendor}/customers` sends `{ partnerIdentityToken }`
  - `POST /vendors/moonpay/sessions` sends `partnerIdentityToken` instead of `email`
  - `KycController.startSession` forwards the token minted by `AuthenticationController:getPartnerIdentityToken`
- Remove the `email` parameter from `KycController.startSession` and the `KycController:startSession` messenger action ([#10452](https://github.com/MetaMask/core/pull/10452))
  - Email is resolved from a partner identity token. The token's `ext.email` is used only when `ext.email_verified` is `true`
  - If that request returns HTTP 422 (`EmailRequiredError`), `startSession` throws when it must create a vendor customer or the controller has no stored email
- `KycService.createUkycSession` no longer sends a `jwtToken` field on `POST /sessions` ([#10630](https://github.com/MetaMask/core/pull/10630))

## [0.9.0]

### Added

- Add `KycService.resetWrappingKeys`, which posts `POST /sessions/{sessionId}/wrapping-keys` with `sessionClientPublicKey` and returns `UkycSessionResponse` ([#10692](https://github.com/MetaMask/core/pull/10692))
- Export `CAPABILITY_AUTHORIZATION_STATUSES`, `CAPABILITY_AUTHORIZATION_STATUSES_TO_REFRESH`, `FINAL_STATUSES_TO_SKIP_AUTH_REFRESH`, `needsCapabilityAuthorizationRefresh`, `KYC_STATUSES`, and `FINAL_STATUSES_TO_STOP_POLLING` ([#10692](https://github.com/MetaMask/core/pull/10692))

### Changed

- Refresh and resubmit the UKYC capability authorization when `capabilityAuthorizationStatus` is `new` or `expired` while resuming a session in `startSession` (skipped when `finalStatus` is `approved` or `rejected`) ([#10692](https://github.com/MetaMask/core/pull/10692))
- Space `KycController` session-status polls with a linear backoff. The first poll is immediate, the next waits 10 seconds, and each later wait grows by 10 seconds. Starting polling again resets the delay ([#10764](https://github.com/MetaMask/core/pull/10764))

## [0.8.0]

### Added

- Added exported `KYC_STATUSES` and `TERMINAL_SESSION_STATUSES`, so consumers can reuse the KYC status vocabulary and the terminal session-status set (`approved`, `rejected`, `retry`) from the package entry point instead of redefining them locally ([#10771](https://github.com/MetaMask/core/pull/10771))

### Changed

- `KycController.hasCompletedSessionDisclaimers` now reports completion from session `consentStatus === 'given'` instead of fetching the session disclaimer catalog ([#10760](https://github.com/MetaMask/core/pull/10760))
  - This no longer throws a 409 when the session is already in a terminal state
- Bump `@metamask/profile-sync-controller` from `^34.0.2` to `^34.0.3` ([#10761](https://github.com/MetaMask/core/pull/10761))

## [0.7.0]

### Added

- Add `KycController.readSessionStatus`, which returns `state.sessionStatus` and does not start polling, and `KycController.fetchSessionStatusOnce`, which calls `getSessionStatus` once, writes the result onto state, and does not start the session-status timer. Both are messenger actions ([#10749](https://github.com/MetaMask/core/pull/10749))
- Add optional `aal2Token` parameter to `KycController.startSession` and the `KycController:startSession` messenger action ([#10632](https://github.com/MetaMask/core/pull/10632))

### Changed

- **BREAKING:** `KycService.createUkycSession` and the `KycService:createUkycSession` messenger action now require an `aal2Token` parameter, which is sent as the `Authorization` bearer value for `POST /sessions` instead of the wallet bearer token from `AuthenticationController:getBearerToken` ([#10632](https://github.com/MetaMask/core/pull/10632))
  - Other `KycService` requests continue to use the wallet bearer token
- **BREAKING:** `KycController.startSession` now throws if no existing session is found and `aal2Token` is not provided ([#10632](https://github.com/MetaMask/core/pull/10632))
  - Pass `aal2Token` whenever `startSession` may need to create a new UKYC session
  - Reusing the session already in state, or the latest vendor session, does not require `aal2Token`
- Increase the UKYC capability token lifetime from 4 hours to 72 hours ([#10679](https://github.com/MetaMask/core/pull/10679))
- Bump `@noble/curves` from `^1.9.2` to `^1.9.7` ([#10720](https://github.com/MetaMask/core/pull/10720))
- Bump `@metamask/profile-sync-controller` from `^34.0.0` to `^34.0.2` ([#10752](https://github.com/MetaMask/core/pull/10752), [#10756](https://github.com/MetaMask/core/pull/10756))

## [0.6.1]

### Changed

- Bump `@metamask/base-data-service` from `^2.0.0` to `^2.1.0` ([#10502](https://github.com/MetaMask/core/pull/10502))
- Bump `@tanstack/query-core` from `^5.89.0` to `^5.103.2` ([#10511](https://github.com/MetaMask/core/pull/10511))
- Bump `@metamask/profile-sync-controller` from `^33.0.0` to `^34.0.0` ([#10662](https://github.com/MetaMask/core/pull/10662))

## [0.6.0]

### Added

- Add the persisted `providerFlowStatus` state field and `KycController:getProviderFlowStatus` messenger action to distinguish provider flows that were submitted, abandoned, or failed ([#10457](https://github.com/MetaMask/core/pull/10457))

### Changed

- **BREAKING:** `KycController.launchProviderFlow` and its messenger action now return the durable provider-flow outcome instead of `void` ([#10457](https://github.com/MetaMask/core/pull/10457))
- Treat a SumSub SDK `Failed` status as `failed` instead of `abandoned` ([#10457](https://github.com/MetaMask/core/pull/10457))
- Bump `deepmerge` from `^4.2.2` to `^4.3.1` ([#10437](https://github.com/MetaMask/core/pull/10437))

## [0.5.0]

### Changed

- `KycService` GET endpoints now call `fetch` directly instead of `fetchQuery`, so read responses are no longer cached in the service `QueryClient` ([#10375](https://github.com/MetaMask/core/pull/10375))
- Bump `@metamask/profile-sync-controller` from `^32.1.1` to `^33.0.0` ([#10348](https://github.com/MetaMask/core/pull/10348), [#10409](https://github.com/MetaMask/core/pull/10409), [#10418](https://github.com/MetaMask/core/pull/10418), [#10459](https://github.com/MetaMask/core/pull/10459))
- Bump `@tanstack/query-core` from `^5.62.16` to `^5.89.0` ([#9324](https://github.com/MetaMask/core/pull/9324))

## [0.4.0]

### Added

- Export `MoonPayFrameHandler`, `MoonPayFrameHandlerOptions`, and `clearMoonPaySession` so clients can own MoonPay Check/Auth frames after those methods left `KycController` ([#10293](https://github.com/MetaMask/core/pull/10293))
- Add `sessionStatus` (`KycSessionStatus | null`) to `KycControllerState` ([#10293](https://github.com/MetaMask/core/pull/10293))
- Add `KycService.getSessionStatusForVendor`, which fetches `GET /sessions/latest/status/{vendor}` and returns `KycSessionStatus` or `null` ([#10293](https://github.com/MetaMask/core/pull/10293))
- Add `KycController.fetchVendorDisclaimers`, which loads vendor T&Cs via `KycService.fetchVendorDisclaimers` ([#10293](https://github.com/MetaMask/core/pull/10293))
- Add `KycController.hasCompletedVendorDisclaimers`, which fetches the vendor T&C catalog and returns whether persisted `vendorDisclaimersAccepted` covers every fetched disclaimer ([#10293](https://github.com/MetaMask/core/pull/10293))
- Add `KycController.recordVendorDisclaimers`, which records vendor T&Cs via `KycService.submitVendorDisclaimers` and persists accepted ids on state ([#10293](https://github.com/MetaMask/core/pull/10293))
- Add `KycController.startSession`, which reuses the latest vendor session when one exists and otherwise creates the vendor customer and a UKYC session ([#10293](https://github.com/MetaMask/core/pull/10293))
- Add `KycController.launchProviderFlow`, which presents the identity-provider (SumSub) verification UI ([#10293](https://github.com/MetaMask/core/pull/10293))
- Add `KycController.startSessionStatusPolling`, which polls `GET /sessions/{id}/status` for `state.sessionStatus.id` until `finalStatus` is `approved`, `rejected`, or `retry` ([#10293](https://github.com/MetaMask/core/pull/10293))
- Expose current `KycController` methods as messenger actions: `startSession`, `reset`, `clearState`, `getSessionStatusForVendor`, `refreshSessionStatus`, `startSessionStatusPolling`, `fetchSessionDisclaimers`, `recordSessionDisclaimers`, `hasCompletedSessionDisclaimers`, `fetchVendorDisclaimers`, `recordVendorDisclaimers`, `hasCompletedVendorDisclaimers`, and `launchProviderFlow` ([#10293](https://github.com/MetaMask/core/pull/10293))

### Changed

- **BREAKING:** Add required `id` to `KycSessionStatus` ([#10293](https://github.com/MetaMask/core/pull/10293))
- **BREAKING:** Rename `CreateSessionParams` to `CreateMoonpaySessionParams`, and `KycService.createSession` / `KycService:createSession` to `createMoonpaySession` / `KycService:createMoonpaySession` ([#10293](https://github.com/MetaMask/core/pull/10293))
- `MoonPayFrameHandler.buildCheckFrameUrl` no longer sets the `skipKyc` query parameter ([#10293](https://github.com/MetaMask/core/pull/10293))
- Bump `@metamask/profile-sync-controller` from `^32.1.0` to `^32.1.1` ([#10220](https://github.com/MetaMask/core/pull/10220))

### Removed

- **BREAKING:** Remove unused `KycCustomerIdentity` ([#10293](https://github.com/MetaMask/core/pull/10293))
- **BREAKING:** Remove `sessionStatusPollIntervalMs` and `userStatusPollIntervalMs` from `KycControllerOptions`, and stop automatic session-status and user-status polling. Session-status polling is now opt-in through `startSessionStatusPolling` or `refreshSessionStatus` ([#10293](https://github.com/MetaMask/core/pull/10293))
- **BREAKING:** Remove the `reselect` dependency ([#10293](https://github.com/MetaMask/core/pull/10293))
- **BREAKING:** Remove the `polling` value from `KycSumSubStatus` ([#10293](https://github.com/MetaMask/core/pull/10293))
- **BREAKING:** Remove MoonPay Check/Auth frame methods from `KycController`: `handleFrameMessage`, `buildCheckFrameUrl`, `buildAuthFrameUrl`, and `buildResetFrameUrl`. Use `MoonPayFrameHandler` directly for frame protocol, URLs, and message handling ([#10293](https://github.com/MetaMask/core/pull/10293))
- **BREAKING:** Remove `KycService.checkKycRequired`, `CheckKycRequiredParams`, and the `KycService:checkKycRequired` messenger action ([#10293](https://github.com/MetaMask/core/pull/10293))
- **BREAKING:** Remove `KycService.fetchKycStatus`, `KycService:fetchKycStatus`, `KycController.refreshKycStatus`, `KycController:refreshKycStatus`, `KycUserStatus`, `KycUserStatusResponse`, and `KycController:statusChanged` (`KycControllerStatusChangedEvent`) ([#10293](https://github.com/MetaMask/core/pull/10293))
- **BREAKING:** Replace the previous `KycController` messenger method actions. Removed: `initialize`, `createVendorCustomer`, `loadDisclaimers`, `acceptTermsAndStartSession`, `clearSavedTerms`, `checkKycRequired`, `getKycStatus`, `getCustomerIdentity`, `startSumSub`, and `getSessionStatus` ([#10293](https://github.com/MetaMask/core/pull/10293))
- **BREAKING:** Replace `selectKycPhase`, `selectKycSumSub`, and `selectIsKycRequiredForProduct` with `selectKycVendor` and `selectKycSessionStatus` ([#10293](https://github.com/MetaMask/core/pull/10293))

## [0.3.0]

### Added

- Add `KycController.fetchSessionDisclaimers`, which fetches the idOS + KYC-provider disclaimers by `{ sessionId }` or `{ country }`. ([#10162](https://github.com/MetaMask/core/pull/10162))

### Changed

- **BREAKING:** Rename `KycService.fetchDisclaimersCatalog` to `fetchSessionDisclaimersByCountry`. ([#10162](https://github.com/MetaMask/core/pull/10162))
  - Rename `FetchDisclaimersCatalogParams` to `FetchSessionDisclaimersByCountryParams`.
  - Rename the messenger action `KycService:fetchDisclaimersCatalog` to `KycService:fetchSessionDisclaimersByCountry`.
- **BREAKING:** Rename `KycService.fetchSessionDisclaimers` to `fetchSessionDisclaimersBySessionId` ([#10162](https://github.com/MetaMask/core/pull/10162))
  - Rename `FetchSessionDisclaimersParams` to `FetchSessionDisclaimersBySessionIdParams`.
  - Rename the messenger action `KycService:fetchSessionDisclaimers` to `KycService:fetchSessionDisclaimersBySessionId`.
- Bump `@metamask/profile-sync-controller` from `^31.0.0` to `^32.1.0` ([#10166](https://github.com/MetaMask/core/pull/10166), [#10184](https://github.com/MetaMask/core/pull/10184))
- Bump `@metamask/utils` from `^11.12.0` to `^12.0.0` ([#10192](https://github.com/MetaMask/core/pull/10192))

## [0.2.0]

### Changed

- **BREAKING:** Drop CommonJS support ([#9536](https://github.com/MetaMask/core/pull/9536))
  - This package is now ESM-only, but can still be used in CommonJS projects via `require(esm)` in modern Node.js versions (22+), or dynamic imports in older Node.js versions.
- **BREAKING:** Bump minimum Node.js version to 22 ([#9976](https://github.com/MetaMask/core/pull/9976))
- **BREAKING:** Bump TypeScript target to ES2022 ([#10019](https://github.com/MetaMask/core/pull/10019))
  - This package now ships ES2022 code, requiring a compatible modern environment or bundler configuration to consume.
- Bump `@metamask/base-controller` from `^9.1.0` to `^10.0.0` ([#10160](https://github.com/MetaMask/core/pull/10160))
- Bump `@metamask/base-data-service` from `^1.0.0` to `^2.0.0` ([#10160](https://github.com/MetaMask/core/pull/10160))
- Bump `@metamask/controller-utils` from `^12.3.0` to `^13.0.0` ([#10160](https://github.com/MetaMask/core/pull/10160))
- Bump `@metamask/geolocation-controller` from `^1.0.0` to `^2.0.0` ([#10160](https://github.com/MetaMask/core/pull/10160))
- Bump `@metamask/messenger` from `^2.0.0` to `^3.0.0` ([#10160](https://github.com/MetaMask/core/pull/10160))
- Bump `@metamask/profile-sync-controller` from `^30.0.0` to `^31.0.0` ([#10160](https://github.com/MetaMask/core/pull/10160))

## [0.1.0]

### Added

- Initial Release ([#10145](https://github.com/MetaMask/core/pull/10145))

[Unreleased]: https://github.com/MetaMask/core/compare/@metamask/kyc-controller@6.1.0...HEAD
[6.1.0]: https://github.com/MetaMask/core/compare/@metamask/kyc-controller@6.0.1...@metamask/kyc-controller@6.1.0
[6.0.1]: https://github.com/MetaMask/core/compare/@metamask/kyc-controller@6.0.0...@metamask/kyc-controller@6.0.1
[6.0.0]: https://github.com/MetaMask/core/compare/@metamask/kyc-controller@5.0.0...@metamask/kyc-controller@6.0.0
[5.0.0]: https://github.com/MetaMask/core/compare/@metamask/kyc-controller@4.0.0...@metamask/kyc-controller@5.0.0
[4.0.0]: https://github.com/MetaMask/core/compare/@metamask/kyc-controller@3.0.0...@metamask/kyc-controller@4.0.0
[3.0.0]: https://github.com/MetaMask/core/compare/@metamask/kyc-controller@2.0.0...@metamask/kyc-controller@3.0.0
[2.0.0]: https://github.com/MetaMask/core/compare/@metamask/kyc-controller@1.2.0...@metamask/kyc-controller@2.0.0
[1.2.0]: https://github.com/MetaMask/core/compare/@metamask/kyc-controller@1.1.0...@metamask/kyc-controller@1.2.0
[1.1.0]: https://github.com/MetaMask/core/compare/@metamask/kyc-controller@1.0.0...@metamask/kyc-controller@1.1.0
[1.0.0]: https://github.com/MetaMask/core/compare/@metamask/kyc-controller@0.16.0...@metamask/kyc-controller@1.0.0
[0.16.0]: https://github.com/MetaMask/core/compare/@metamask/kyc-controller@0.15.0...@metamask/kyc-controller@0.16.0
[0.15.0]: https://github.com/MetaMask/core/compare/@metamask/kyc-controller@0.14.0...@metamask/kyc-controller@0.15.0
[0.14.0]: https://github.com/MetaMask/core/compare/@metamask/kyc-controller@0.13.0...@metamask/kyc-controller@0.14.0
[0.13.0]: https://github.com/MetaMask/core/compare/@metamask/kyc-controller@0.12.1...@metamask/kyc-controller@0.13.0
[0.12.1]: https://github.com/MetaMask/core/compare/@metamask/kyc-controller@0.12.0...@metamask/kyc-controller@0.12.1
[0.12.0]: https://github.com/MetaMask/core/compare/@metamask/kyc-controller@0.11.0...@metamask/kyc-controller@0.12.0
[0.11.0]: https://github.com/MetaMask/core/compare/@metamask/kyc-controller@0.10.0...@metamask/kyc-controller@0.11.0
[0.10.0]: https://github.com/MetaMask/core/compare/@metamask/kyc-controller@0.9.0...@metamask/kyc-controller@0.10.0
[0.9.0]: https://github.com/MetaMask/core/compare/@metamask/kyc-controller@0.8.0...@metamask/kyc-controller@0.9.0
[0.8.0]: https://github.com/MetaMask/core/compare/@metamask/kyc-controller@0.7.0...@metamask/kyc-controller@0.8.0
[0.7.0]: https://github.com/MetaMask/core/compare/@metamask/kyc-controller@0.6.1...@metamask/kyc-controller@0.7.0
[0.6.1]: https://github.com/MetaMask/core/compare/@metamask/kyc-controller@0.6.0...@metamask/kyc-controller@0.6.1
[0.6.0]: https://github.com/MetaMask/core/compare/@metamask/kyc-controller@0.5.0...@metamask/kyc-controller@0.6.0
[0.5.0]: https://github.com/MetaMask/core/compare/@metamask/kyc-controller@0.4.0...@metamask/kyc-controller@0.5.0
[0.4.0]: https://github.com/MetaMask/core/compare/@metamask/kyc-controller@0.3.0...@metamask/kyc-controller@0.4.0
[0.3.0]: https://github.com/MetaMask/core/compare/@metamask/kyc-controller@0.2.0...@metamask/kyc-controller@0.3.0
[0.2.0]: https://github.com/MetaMask/core/compare/@metamask/kyc-controller@0.1.0...@metamask/kyc-controller@0.2.0
[0.1.0]: https://github.com/MetaMask/core/releases/tag/@metamask/kyc-controller@0.1.0
