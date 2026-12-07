## Architecture

`@metamask/kyc-controller` is a shared, **platform-agnostic** package that owns
the end-to-end KYC / identity-verification flow used across MetaMask clients
(mobile, extension, web). It hides the vendor implementation (currently
**MoonPay** for identity + **SumSub** for document verification) behind a
vendor-neutral, per-product surface consumed by features such as **ramps** and
**card**.

This document explains:

- The package's internal building blocks and responsibilities.
- How the pieces communicate (messenger actions, injected adapters).
- The identity flow as a state machine and an end-to-end sequence.
- The encrypted frame message protocol and crypto.
- How the **metamask-mobile** client wires everything together on the client
  side.

---

### 1. Design principles

The package is built around a few deliberate constraints:

| Principle                                                   | How it shows up in the code                                                                                                                                                                          |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Vendor-neutral surface**                                  | Consumers deal with `KycProduct` (`'ramps' \| 'card' \| 'money'`) and a phase machine. Identity vendor is a parameterized `KycVendor` (`initialize({ vendor })`), not vendor-branded public methods. |
| **Platform-agnostic core**                                  | No React, no `Buffer`/`atob`, no native SDK imports. Crypto uses `@metamask/cryptography`. WebView/iframe presentation and the SumSub SDK are **injected** by each client.                           |
| **Controller owns orchestration; clients own presentation** | `KycController` owns all state, HTTP orchestration, crypto and the frame protocol. Clients only render frames, forward raw messages, and present the SumSub SDK.                                     |
| **Stateless service**                                       | `KycService` performs HTTP only; it holds no state and derives auth/geolocation from other controllers via the messenger.                                                                            |
| **Everything through the messenger**                        | Both classes register their public methods as messenger actions, and reach external capabilities (auth token, geolocation) via delegated actions.                                                    |

---

### 2. Component overview

The package splits cleanly into a **stateful orchestrator** (`KycController`), a
**stateless HTTP client** (`KycService`), and supporting modules (crypto,
selectors, types).

```mermaid
graph TB
    subgraph pkg["@metamask/kyc-controller"]
        direction TB
        Controller["KycController<br/><i>(BaseController)</i><br/>state + orchestration + frame protocol"]
        Service["KycService<br/><i>(stateless)</i><br/>HTTP + response validation"]
        Crypto["crypto.ts<br/>X25519 ECDH + AES-256-GCM"]
        Selectors["selectors.ts<br/>memoized reselect selectors"]
        Types["types.ts<br/>KycPhase, KycProduct,<br/>KycSumSubLauncher, ..."]
        Country["countryCodes.ts<br/>alpha-2 → alpha-3"]
    end

    subgraph deps["External MetaMask dependencies"]
        Base["@metamask/base-controller"]
        Msgr["@metamask/messenger"]
        CU["@metamask/controller-utils<br/>createServicePolicy, HttpError"]
        Geo["GeolocationController"]
        Auth["AuthenticationController<br/>(profile-sync)"]
    end

    subgraph vendor["Vendor backends (HTTP / frames)"]
        UKYC["Universal KYC API<br/>kyc-api.cx.metamask.io"]
        Frames["MoonPay frames<br/>blocks.moonpay.com"]
        SumSubSDK["SumSub SDK<br/>(native / web)"]
    end

    Controller -->|"decryptCredentials()"| Crypto
    Controller -->|"messenger.call(KycService:*)"| Service
    Controller -.->|"injected launcher"| SumSubSDK
    Controller -->|"builds frame URLs<br/>handles frame messages"| Frames

    Service -->|"createServicePolicy / HttpError"| CU
    Service -->|"messenger.call(GeolocationController:getGeolocation)"| Geo
    Service -->|"messenger.call(AuthenticationController:getBearerToken)"| Auth
    Service -->|"fetch()"| UKYC

    Controller --- Base
    Controller --- Msgr
    Service --- Msgr
    Selectors -.->|"read"| Controller
```

#### 2.1 `KycController`

- Extends `BaseController<'KycController', KycControllerState, KycControllerMessenger>`.
- Holds **all flow state** (see [§3](#3-state-shape)).
- Owns an ephemeral **X25519 keypair** (`#keypair`) generated at construction —
  never persisted, used only for the frame key exchange.
- Registers its public methods as messenger actions via
  `registerMethodActionHandlers`.
- Calls `KycService` exclusively **through the messenger** (`KycService:*`
  actions), never a direct reference.
- Delegates SumSub SDK presentation to an injected `sumsubLauncher`
  (`KycSumSubLauncher`).
- When the flow is scoped to a product (passed to `initialize` /
  `acceptTermsAndStartSession` and stored as `activeProduct`), automatically
  runs the KYC-required check once authenticated and chains into document
  verification when KYC is required — no extra consumer calls needed.

Exposed messenger actions (`MESSENGER_EXPOSED_METHODS`):

`initialize`, `loadDisclaimers`, `fetchSessionDisclaimers`, `acceptTermsAndStartSession`,
`createVendorCustomer`, `clearSavedTerms`, `handleFrameMessage`,
`buildCheckFrameUrl`, `buildAuthFrameUrl`, `buildResetFrameUrl`,
`checkKycRequired`, `getKycStatus`, `getCustomerIdentity`, `refreshKycStatus`,
`startSumSub`, `reset`.

#### 2.2 `KycService`

- **Stateless**, platform-agnostic HTTP client for the Universal KYC (UKYC)
  backend.
- Base URL derived from `env` (`production` / `development`) or an explicit
  `baseUrl` override.
- Every request is wrapped in a **service policy** (`createServicePolicy`) for
  retries/circuit-breaking, and carries a **bearer token** obtained from
  `AuthenticationController:getBearerToken`.
- Every response is validated with **superstruct** before being returned;
  malformed responses throw a descriptive error.
- Resolves the customer's country from `GeolocationController:getGeolocation`
  and maps alpha-2 → alpha-3.

Exposed messenger actions (`MESSENGER_EXPOSED_METHODS`):

`getGeoCountry`, `fetchVendorDisclaimers`, `createSession`, `checkKycRequired`,
`createVendorCustomer`, `submitVendorDisclaimers`, `fetchSessionDisclaimersByCountry`, `fetchSessionDisclaimersBySessionId`, `submitSessionDisclaimers`,
`fetchKycStatus`, `fetchIdosEnclaveJwks`, `fetchIdosRelayJwks`, `createUkycSession`, `setAuthorizations`,
`createJourney`, `getSessionStatus`.

Endpoints:

| Method                               | HTTP   | Endpoint                                     | Purpose                                                                                |
| ------------------------------------ | ------ | -------------------------------------------- | -------------------------------------------------------------------------------------- |
| `getGeoCountry`                      | —      | (geolocation action)                         | Resolve alpha-3 country                                                                |
| `fetchVendorDisclaimers`             | `GET`  | `/vendors/{vendor}/disclaimers?country=`     | Vendor T&Cs to accept (`vendor` defaults to `moonpay`)                                 |
| `createSession`                      | `POST` | `/vendors/moonpay/sessions`                  | Create MoonPay vendor session                                                          |
| `checkKycRequired`                   | `POST` | `/vendors/{vendor}/kyc-required`             | Is KYC required? (normalizes `required` → `kycRequired`)                               |
| `createVendorCustomer`               | `POST` | `/vendors/{vendor}/customers`                | Create or resume an empty-shell vendor customer                                        |
| `submitVendorDisclaimers`            | `POST` | `/vendors/{vendor}/disclaimers`              | Record vendor T&C signings (`disclaimerIds`)                                           |
| `fetchSessionDisclaimersByCountry`   | `GET`  | `/disclaimers?country=`                      | Global idOS + KYC-provider catalog (no consent state)                                  |
| `fetchSessionDisclaimersBySessionId` | `GET`  | `/sessions/{id}/disclaimers`                 | Session-scoped catalog, with `consented` flags + credential-reuse flag                 |
| `submitSessionDisclaimers`           | `POST` | `/sessions/{id}/disclaimers`                 | Record `{ idOS, kycProvider, credentialReusabilityConsentGiven }` consents             |
| `fetchKycStatus`                     | `GET`  | `/kyc/status`                                | User-keyed simplified KYC status                                                       |
| `fetchIdosEnclaveJwks`               | `GET`  | `{idosEnclaveBaseUrl}/.well-known/jwks.json` | idOS enclave JWKS for `encryptionDataKey` attestation                                  |
| `fetchIdosRelayJwks`                 | `GET`  | `{idosRelayBaseUrl}/.well-known/jwks.json`   | idOS relay JWKS for `ukycCapabilityToken` attestation                                  |
| `createUkycSession`                  | `POST` | `/sessions`                                  | Start SumSub sub-flow; registers session client public key; returns encryption schemas |
| `setAuthorizations`                  | `POST` | `/sessions/{id}/authorizations`              | Submit wrapped DEK and capability token(s)                                             |
| `createJourney`                      | `POST` | `/sessions/{id}/journey`                     | Create verification journey → applicant token                                          |

##### Separate storage and Kwil authorization

The host app must pass `idosRelayInserterId` to `KycController` as a canonical
lowercase UUID. Pair it with the exact Relay URL in use after resolving
`IDOS_RELAY_URL` and any local override or fallback. A build label alone is not
enough. The controller validates the ID before registering with the messenger.
It does not look up the ID or persist it in state.

On session creation and normal status-gated refresh, `KycController` wraps the
DEK to the attested enclave key and wraps two tokens independently to the same
attested Relay key. The pair shares a user signing key, issue time, and 72-hour
lifetime. Both tokens grant exactly `['read', 'write']`. The storage token has
only the `metamask:user-storage:ukyc` audience. The registry token has only the
`idos:kwil` audience and includes signed `act.sub` set to the inserter UUID.
On Kwil, `read` lists credentials and `write` creates users or credentials.
Changing client configuration does not force a refresh. Accepted authorizations
expire on their normal schedule.

For deletion, the controller mints both tokens only after AAL2 `POST /deletions`
succeeds and it verifies the Relay wrapping key. Each token grants exactly
`['delete']`, with a shared user signing key, issue time, and four-hour lifetime.
The controller seals each token to the same attested key and sends them to
`DELETE /deletions/{deletionId}` with the same AAL2 bearer. If either token
cannot be minted or wrapped, the controller does not request completion. Relay
must validate both tokens for the same user and prepared deletion before either
irreversible operation: deleting encrypted blobs from UKYC Storage or freezing
and wiping the user's idOS registry data. This does not erase historic ledger
entries.

`KycService` sends the registry envelope as `wrappedRegistryActionToken` on
both endpoints. `CompleteDeletionParams` requires it, while
`SetAuthorizationsParams` still allows omission for `VendorOnboardingController`.
The kyc-api contract remains optional on both endpoints. idOS decides whether
to accept legacy single-token requests. `KycController` does not retry with one
token or roll back after rejection. The standalone storage signer and test-token
utility still default to a dual-audience token. idOS must keep the storage half
of a split pair out of Kwil.

**Rollout:** Start in staging with an idOS-compatible fixture. Verify that
the target kyc-api forwards both envelopes for session creation, refresh, and
deletion, and that the exact configured Relay and Kwil deployment accepts the
pair and enforces its scopes and lifetimes before rolling out the client.

### 2.3 `crypto.ts`

Implements the Check/Auth frame credential decryption:

1. Client generates an X25519 keypair; the public key (hex) is added to the
   frame URL.
2. The frame returns `{ ephemeralPublicKey, iv|nonce, ciphertext }`.
3. Client derives `shared = X25519(ourPriv, theirEphemeralPub)`, then
   `key = HKDF-SHA256(shared, 32 bytes)`, then AES-256-GCM decrypts the
   ciphertext (which includes the 16-byte tag). IV must be 12 bytes.

It tolerates envelopes delivered as an object, a JSON string, or base64(JSON),
and hex-or-base64 binary fields.

#### 2.4 `selectors.ts`

Memoized `reselect` selectors over `KycControllerState`:
`selectKycPhase`, `selectKycSumSub`, and the parametric
`selectIsKycRequiredForProduct(product)`.

#### 2.5 `VendorOnboardingController`

A second controller for vendors whose onboarding kyc-api drives (Kalshi, and
later Iron). It sits next to `KycController`, shares `KycService`, and never
touches `KycController` state.

- **kyc-api decides the step.** Each action sends its change to kyc-api, then
  reads `GET /vendors/{vendor}/step` and saves the answer. The client maps each
  `KycStep` to a screen; it never works out where the user is.
- **State is a cache.** `vendors[vendor] = { step, status, sessionId, mfaCompleted, acceptedDisclaimerIds, pendingConsents }`. Every step read saves `step`, `status` and `sessionId`, and `sessionId` is the vendor's session id from the relay (`null` when there is none), so session calls never look the session up themselves. The phone holds what kyc-api cannot see: MFA done before a session exists, the Kalshi terms accepted, and the idOS and identity provider consents until a session exists. The MFA flag and the terms ids are sent with each step read. The consents are posted where a session and consents meet: when the session is created or picked up, and when they are accepted while a session already exists. They are forgotten only after kyc-api has them, so a failed post is tried again at the next of those. A post kyc-api rejects with `400` or `422` forgets them and the terms, so the terms are asked for again. The terms ids stay on the phone, because they are the only record of which Kalshi terms were accepted, so a reinstall or a second device accepts the Kalshi terms again. Consents and account link state stay on the server.
- **Step reads are ordered.** A plain `refreshStep` joins a read already in
  flight; an action always starts its own. An answer that arrives after a newer
  read started (or after `reset`) is dropped.
- **Session authorization** lives in `src/ukyc/sessionAuthorization.ts`:
  `startSession` opens or resumes the UKYC session, then wraps the
  `data_encryption_key` and a `ukyc_capability_token` for idOS after verifying
  both encryption schemas' `jwtChain`. A session that already exists (the id
  saved in state, or the `sessionId` the step reports when state has none)
  gets fresh authorizations every time, because the step does not say whether
  its capability authorization is still valid. It does not create a vendor
  customer.
- **Injected adapters.** `kalshiRequestSigner` signs Kalshi calls
  (`enrollment/intents`, `users/link`, `users/link/verify`) with the device
  key into `{ path, headers, body }` objects, where `body` is the exact signed
  string. The controller sends them as `signedRequests` on session creation
  (`[intents, link]`, or `[link]` when `intentOpen` says the intent is
  already open), and as `signedRequest` on the email calls on
  `kalshi_email_link` (`sendEmailOtp` signs a fresh `users/link`,
  `verifyEmailOtp` signs `users/link/verify` with the code in its body and
  sends no `otp`). It signs right before each call, because a signature lasts
  60 seconds, and it checks each answer against the route and kyc-api's
  limits (16 string headers, 4 KB body). A Kalshi session also sends a
  partner identity token minted for the `kalshi` audience; kyc-api registers
  that token's verified `ext.email`. A new session signs `users/link` with
  that address, and a token with no verified email is refused before anything
  is signed. `sendEmailOtp` signs the address the user typed, which the relay
  checks against that token. A resumed session signs and sends nothing at
  `startSession`; `sendEmailOtp` sends the code.
  `kalshi_phone_link` is the phone and its code, and it is not signed here. kyc-api forwards the signed calls to the relay, which is
  the only Kalshi client. Relay errors reach the client as a `KycApiError`
  whose `code` `getKycKalshiErrorCode` reads. Iron uses `terms`, `mfa`,
  `sumsub`, and `decision`. `sumsubLauncher` presents SumSub.

Exposed messenger actions (`MESSENGER_EXPOSED_METHODS`):

`refreshStep`, `recordMfaCompleted`, `submitTerms`, `startSession`,
`getPartnerEmail`, `fetchSessionDisclaimers`, `recordSessionDisclaimers`,
`launchProviderFlow`, `sendPhoneOtp`, `verifyPhoneOtp`, `verifyEmailOtp`,
`sendEmailOtp`, `reset`.

It uses these `KycService` endpoints on top of the ones above:

| Method                     | HTTP   | Endpoint                                     | Purpose                                    |
| -------------------------- | ------ | -------------------------------------------- | ------------------------------------------ |
| `getStep`                  | `GET`  | `/vendors/{vendor}/step`                     | The vendor's step, status and session id   |
| `acceptVendorTerms`        | `POST` | `/vendors/{vendor}/disclaimers`              | Iron terms acceptance (no session)         |
| `submitSessionDisclaimers` | `POST` | `/sessions/{id}/disclaimers`                 | Record idOS and identity provider consents |
| `sendEmailOtp`             | `POST` | `/sessions/{id}/onboarding/email/resend-otp` | Send the vendor's email code again         |
| `verifyEmailOtp`           | `POST` | `/sessions/{id}/onboarding/email/verify-otp` | Verify the vendor's email code             |
| `sendPhoneOtp`             | `POST` | `/sessions/{id}/onboarding/phone/send-otp`   | Send the vendor's SMS code                 |
| `verifyPhoneOtp`           | `POST` | `/sessions/{id}/onboarding/phone/verify-otp` | Verify the vendor's SMS code               |

---

### 3. State shape

```mermaid
classDiagram
    class KycControllerState {
        +KycPhase phase
        +string statusMessage
        +string error
        +string email
        +KycVendorDisclaimersAccepted vendorDisclaimersAccepted [persisted]
        +KycDisclaimer[] vendorDisclaimers
        +string vendorError
        +string geoCountry
        +string moonpaySessionToken [secret]
        +string moonpayAccessToken [secret]
        +string moonpayCustomerId
        +KycProduct activeProduct
        +Record kycRequiredByProduct [persisted]
        +string lastCheckedAt [persisted]
        +SumSubState sumsub
    }
    class SumSubState {
        +KycSumSubStatus status
        +Json result
        +string sessionId
        +string applicantAccessToken
    }
    KycControllerState --> SumSubState : sumsub
```

> Note: nullable fields (`error`, `email`, `moonpaySessionToken`, …) are typed as
> `T | null` in the source; `Record` is `Partial<Record<KycProduct, boolean>>`.
> Types are simplified above for diagram readability.

State metadata highlights (`kycControllerMetadata`):

- **Persisted** (`persist: true`): `vendorDisclaimersAccepted`,
  `providerDisclaimersAccepted`, `idosDisclaimersAccepted`,
  `kycRequiredByProduct`, `lastCheckedAt`. These survive restarts so the flow
  can skip already-accepted terms and reuse cached results. Session-scoped
  `sessionDisclaimers` and `credentialReusabilityConsentGiven` are in-memory
  only (`persist: false`) and are cleared on `reset()`.
  Acceptance is vendor-scoped: `initialize` (and `createVendorCustomer`) drops
  the stored acceptance when it belongs to a different vendor, so one vendor's
  disclaimer ids are never submitted to another. The drop waits until the
  vendor switch commits (`createVendorCustomer` succeeds, or the MoonPay
  path proceeds); a failed or reset switch leaves the previous vendor's
  acceptance in place.
- **Secrets, never persisted / never logged**: `moonpaySessionToken`, `moonpayAccessToken`,
  `moonpayCustomerId`, `email`, `vendorDisclaimers`, and the whole `sumsub` sub-tree.
  Switching away from MoonPay (`initialize` / `createVendorCustomer`) drops
  these MoonPay Check/Auth artifacts immediately so `buildCheckFrameUrl` cannot
  return a MoonPay URL while `activeVendor` is a consents-path vendor.
- Additional non-state secrets kept **off** the state object entirely: the
  X25519 private key (`#keypair`) and the Auth-frame client token
  (`#authClientToken`). The auth client token is cleared on the same vendor
  switch.

---

### 4. The identity flow (phase state machine)

`KycPhase` models the linear identity flow. Each transition is driven by a
controller method or an incoming frame message.

```mermaid
stateDiagram-v2
    [*] --> idle
    idle --> terms : initialize() (no saved terms)
    idle --> session : initialize() (saved terms + email)

    terms --> session : acceptTermsAndStartSession({ providerDisclaimersAccepted, idosDisclaimersAccepted })
    session --> check : createSession() ok
    session --> terms : createSession() fails<br/>(clears saved terms, activeProduct + stale tokens)

    check --> form : Check frame → active (already authenticated)
    check --> auth : Check frame → connectionRequired (needs OTP)
    check --> terms : Check frame → termsAcceptanceRequired

    auth --> form : Auth frame → active (OTP verified)
    auth --> terms : Auth frame → termsAcceptanceRequired

    form --> submit : checkKycRequired()<br/>(auto when a product is set)
    submit --> done : kyc-required response ok
    submit --> error : request failed

    check --> error : unexpected status / decrypt failure
    auth --> error : unexpected status
    done --> [*]
    error --> idle : reset()
    done --> idle : reset()
```

> When the flow is scoped to a product (a `product` is passed to `initialize`
> or `acceptTermsAndStartSession`), reaching `form` **automatically** runs the
> KYC-required check (`form → submit → done`) with no user interaction, and — if
> KYC is required — automatically launches the SumSub document-verification
> sub-flow (see [§7](#7-sumsub-sub-flow)). When no product is set the flow stops
> at `form` and the consumer drives `checkKycRequired` / `startSumSub` manually.

> **Non-MoonPay vendors use a consents path.** `initialize({ vendor: 'iron' })`
> creates an empty-shell customer, loads vendor disclaimers, and — after terms
> are accepted — records vendor T&Cs (`POST /vendors/{vendor}/disclaimers`),
> creates a UKYC session, records session-scoped idOS / KYC-provider
> disclaimers, and launches SumSub. MoonPay Check/Auth frames are skipped;
> `phase` moves `terms → session → submit → done`. A SumSub failure (thrown step
> or SDK close without completion) rewinds to `terms` instead of forcing `done`.
> A terminal UKYC rejection after the SDK reported `Completed` still finishes as
> `done` so `refreshKycStatus` can surface the decision.
> `acceptTermsAndStartSession` requires `providerDisclaimersAccepted` and `idosDisclaimersAccepted`
> (T&C2) for every vendor; omitted flags fail the flow instead of defaulting to
> `true`. Those flags are mapped onto the session catalog's `idOS` /
> `kycProvider` document records; `credentialReusabilityConsentGiven` is
> forwarded as well (defaults to `false`).

> **`initialize` and `createVendorCustomer` never tear down an active flow.** If
> `phase` is already one of the in-progress phases (`session`, `check`, `auth`,
> `form`, `submit`), a repeat `initialize` or `createVendorCustomer` is a
> **no-op** — it will not create a new session, switch `activeVendor`, clear
> tokens, or reset `activeProduct`. Call `reset()` first to start over.
> When a switch away from MoonPay is allowed, leftover `moonpaySessionToken`,
> `moonpayAccessToken`, `moonpayCustomerId`, and `#authClientToken` are cleared so
> Check/Auth URLs cannot outlive the MoonPay session. Check/Auth `complete`
> messages are also ignored unless `activeVendor` is `moonpay`, so a
> still-mounted MoonPay frame cannot recapture `moonpayCustomerId` under
> another vendor.

> **`reset()` is callable from any phase and supersedes in-flight work.** In
> addition to returning `phase` to `idle` (and clearing tokens, `activeProduct`,
> and the `sumsub` sub-tree), `reset()` bumps an internal flow generation so any
> still-pending async step (geolocation, disclaimers, session creation, the
> KYC-required check, or the SumSub sub-flow) discards its result instead of
> writing it onto the now-idle controller.

Phase meanings (from `types.ts`):

| Phase     | Meaning                                                                                                     |
| --------- | ----------------------------------------------------------------------------------------------------------- |
| `idle`    | Nothing started.                                                                                            |
| `terms`   | Waiting for the customer to accept vendor terms.                                                            |
| `session` | Creating the vendor session.                                                                                |
| `check`   | Running the **invisible** connection-check frame.                                                           |
| `auth`    | Running the **visible** authentication (email OTP) frame.                                                   |
| `form`    | Authenticated. Auto-runs the KYC-required check when a product is set; otherwise waits for the consumer.    |
| `submit`  | Submitting the KYC-required check.                                                                          |
| `done`    | Complete — see `kycRequiredByProduct` / `sumsub`. Document verification auto-launches when KYC is required. |
| `error`   | Halted — see `error`.                                                                                       |

---

### 5. End-to-end sequence

This sequence shows the full happy path including the two frames and the SumSub
hand-off. The **client transport** (WebView on mobile, iframe on web) is
generic — it only forwards raw frame messages to `handleFrameMessage` and posts
back any returned `reply`.

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant UI as Client UI + transport<br/>(WebView/iframe)
    participant Ctrl as KycController
    participant Svc as KycService
    participant Geo as GeolocationController
    participant API as UKYC API
    participant Frame as MoonPay Check/Auth frame
    participant Launcher as SumSub launcher (injected)

    User->>Ctrl: initialize({ email, product })
    Ctrl->>Svc: getGeoCountry()
    Svc->>Geo: getGeolocation()
    Note over Svc: map alpha-2 → alpha-3 locally
    Ctrl->>Svc: fetchVendorDisclaimers({ country })
    Svc->>API: GET /vendors/moonpay/disclaimers?country=
    Ctrl-->>UI: phase = terms (+ vendorDisclaimers)

    User->>Ctrl: acceptTermsAndStartSession({ email, providerDisclaimersAccepted, idosDisclaimersAccepted })
    Ctrl->>Svc: createSession({ email, termsAcceptedAt, disclaimerIds })
    Svc->>API: POST /sessions
    Ctrl-->>UI: phase = check (+ moonpaySessionToken)

    UI->>Ctrl: buildCheckFrameUrl()
    Ctrl-->>UI: URL (sessionToken + publicKey)
    UI->>Frame: load Check frame (invisible)
    Frame-->>UI: handshake
    UI->>Ctrl: handleFrameMessage(handshake)
    Ctrl-->>UI: reply = ack
    UI->>Frame: post ack
    Frame-->>UI: complete (status + encrypted credentials)
    UI->>Ctrl: handleFrameMessage(complete)
    Note over Ctrl: decryptCredentials() → accessToken / clientToken

    alt Check → connectionRequired
        Ctrl-->>UI: phase = auth
        UI->>Frame: load Auth frame (visible, OTP)
        Frame-->>UI: complete (active + credentials)
        UI->>Ctrl: handleFrameMessage(complete)
    end

    Ctrl-->>UI: phase = form (moonpayAccessToken set)

    Note over Ctrl: activeProduct set at initialize →<br/>continue automatically (no user action)
    Ctrl->>Svc: checkKycRequired({ accessToken, country, capabilities })
    Svc->>API: POST /kyc-required
    Ctrl-->>UI: phase = done (kycRequiredByProduct[product])

    opt kycRequired === true → auto-launch document verification
        Ctrl->>Svc: createUkycSession({ jwtToken, sessionClientPublicKey, residenceCountry, vendorMetadata })
        Svc->>API: POST /sessions
        Note over Ctrl: verify encryptionDataKey vs idOS enclave JWKS,<br/>ukycCapabilityToken vs idOS relay JWKS;<br/>wrap the DEK and both capability tokens
        Ctrl->>Svc: setAuthorizations({ sessionId, wrappedEncryptionDataKey, wrappedUkycCapabilityToken, wrappedRegistryActionToken })
        Svc->>API: POST /sessions/{id}/authorizations
        Ctrl->>Svc: createJourney(sessionId)
        Svc->>API: POST /sessions/{id}/journey
        Ctrl->>Launcher: launch({ applicantAccessToken, onTokenExpiration, onStatusChange })
        Launcher-->>Ctrl: SDK result
        Ctrl-->>UI: sumsub.status = complete (+ result)
    end
```

> The KYC-required check and the document-verification launch after `form` are
> driven by the controller itself, not the user — the flow captures the
> `product` at `initialize` and continues automatically. If `initialize` is
> called without a `product`, the flow stops at `form` and the consumer triggers
> `checkKycRequired` (and later `startSumSub`) explicitly.

---

### 6. Frame message protocol & crypto

The Check, Auth and Reset frames all speak a small `postMessage` protocol.
`KycController.handleFrameMessage` implements the identity portion; the client
transport is responsible only for delivering messages and injecting replies.

```mermaid
sequenceDiagram
    autonumber
    participant Frame as MoonPay frame
    participant UI as Client transport
    participant Ctrl as KycController

    Frame->>UI: { kind: "handshake", meta:{channelId} }
    UI->>Ctrl: handleFrameMessage({ message })
    Ctrl-->>UI: { reply: { version:2, meta:{channelId}, kind:"ack" } }
    UI->>Frame: postMessage(ack)

    Frame->>UI: { kind:"complete", meta:{channelId},<br/>payload:{ status, credentials, customer } }
    UI->>Ctrl: handleFrameMessage({ message })
    Note over Ctrl: 1. phase guard: only honor ch_1 in `check`,<br/>ch_2 in `auth` — else drop the message<br/>2. store customer.id (moonpayCustomerId)<br/>3. decryptCredentials(envelope, privKey)<br/>4. route by channelId (ch_1 Check / ch_2 Auth)
    Ctrl->>Ctrl: apply outcome → next phase
```

Channels: `ch_1` = Check, `ch_2` = Auth, `ch_reset` = Reset.

> **Phase-guarded intake.** A `complete` is only processed when the flow is
> actually waiting on that frame — `ch_1` while `phase === 'check'`, `ch_2`
> while `phase === 'auth'`. Because both outcome handlers advance `phase` to
> `form` synchronously, a stale, duplicate, or post-`reset()` `complete`
> (delivered once the flow has moved on) is dropped before any state is touched,
> so it cannot resurrect tokens, re-store `customer.id`, or rewind `phase`.
> Frame messages are external input and are not covered by the `#generation`
> guard used for the controller's own async steps, so this boundary check is how
> late frame posts are neutralized.

Credential decryption (`crypto.ts`):

```mermaid
graph LR
    A["envelope<br/>{ ephemeralPublicKey, iv|nonce, ciphertext }"] --> B["X25519 ECDH<br/>shared = f(ourPriv, theirPub)"]
    B --> C["HKDF-SHA256<br/>key (32 bytes)"]
    C --> D["AES-256-GCM decrypt<br/>(iv = 12 bytes)"]
    D --> E["JSON credentials<br/>{ accessToken?, clientToken? }"]
```

Check-frame outcomes (`#handleCheckOutcome`):

- `active` + `accessToken` → phase `form` (already authenticated).
- `connectionRequired` + `clientToken` → store `#authClientToken`, phase `auth`.
- `termsAcceptanceRequired` → clear saved terms, phase `terms`.
- anything else → `error`.

Auth-frame outcomes (`#handleAuthOutcome`):

- `active` + `accessToken` → phase `form`.
- `termsAcceptanceRequired` → clear saved terms, phase `terms`.
- anything else → `error`.

---

### 7. SumSub sub-flow

The document-verification sub-flow tracks its own status independently of the
identity `phase`, and delegates the actual SDK presentation to the injected
launcher.

```mermaid
stateDiagram-v2
    [*] --> idle
    idle --> creatingSession : startSumSub()
    creatingSession --> fetchingToken : setAuthorizations() ok
    creatingSession --> vendorProcessing : setAuthorizations() kycStatus=approved, finalStatus=pending
    fetchingToken --> launching : createJourney() ok
    launching --> inProgress : onStatusChange (non-Completed)
    launching --> complete : onStatusChange = Completed
    inProgress --> complete : onStatusChange = Completed
    launching --> failed : resolves without a Completed status
    inProgress --> failed : resolves without a Completed status
    creatingSession --> failed : error
    fetchingToken --> failed : error
    launching --> failed : launcher unavailable / error
```

> **Already processing on the vendor.** A user who already finished the journey
> can return to a session the relay has approved (`kycStatus: approved`) while
> the vendor is still finalizing its decision (`finalStatus: pending`). When
> authorizations report this, the sub-flow stops at `vendorProcessing`
> (setting `statusMessage`) instead of launching the SDK, so an already-approved
> applicant is not asked to verify again.

> **Completion is status-driven, not resolution-driven.** A resolved `launch`
> is only recorded as `complete` when the SDK reported the `Completed` status
> via `onStatusChange` at least once. If `launch` resolves without ever having
> reported `Completed` (e.g. the applicant abandoned the flow, or a non-success
> outcome), the controller records `failed` — so consumers never mistake an
> unfinished flow for a verified one.

The `KycSumSubLauncher` interface (injected per client):

```ts
type KycSumSubLauncher = {
  isAvailable(): boolean;
  launch(params: KycSumSubLaunchParams): Promise<Record<string, unknown>>;
};
```

`launch` receives `applicantAccessToken`, an `onTokenExpiration` callback (the
controller re-runs `createJourney` to refresh — but **refuses to refresh
after a `reset()`**, throwing instead so a still-open SDK cannot keep an
orphaned UKYC session alive), and an `onStatusChange` callback that the
controller maps into `sumsub.status`.

---

### 8. Messenger wiring

Both classes are messenger-driven. The controller depends on the service's
actions; the service depends on auth + geolocation actions from other
controllers.

```mermaid
graph LR
    subgraph CtrlMsgr["KycControllerMessenger"]
        C_own["Own actions:<br/>KycController:getState + 12 methods"]
        C_ext["Allowed (delegated):<br/>KycService:*"]
    end
    subgraph SvcMsgr["KycServiceMessenger"]
        S_own["Own actions:<br/>KycService: messenger methods"]
        S_ext["Allowed (delegated):<br/>AuthenticationController:getBearerToken<br/>GeolocationController:getGeolocation"]
    end

    C_ext -.delegates.-> S_own
    S_ext -.delegates.-> Auth["AuthenticationController"]
    S_ext -.delegates.-> Geo["GeolocationController"]
```

- `KycController` emits `KycController:stateChange` and exposes
  `KycController:getState` plus its method actions.
- `KycController`'s `AllowedActions` = `KycServiceMethodActions` — it can call
  the service.
- `KycService`'s `AllowedActions` = the auth bearer-token and geolocation
  actions.

---

### 9. Client-side usage (metamask-mobile)

The mobile app is a reference consumer. It wires the controller/service into the
Engine, injects a React Native SumSub launcher, bridges WebView frame messages,
and reads state through Redux selectors. The **package stays free of any of
this** — all React/native/WebView code lives in the app.

```mermaid
graph TB
    subgraph app["metamask-mobile"]
        direction TB
        subgraph engine["Engine wiring"]
            CInit["kyc-controller-init.ts<br/>new KycController({ messenger, state, sumsubLauncher, idosRelayInserterId })"]
            SInit["kyc-service-init.ts<br/>new KycService({ messenger, baseUrl, idosEnclaveBaseUrl, idosRelayBaseUrl })"]
            CMsgr["kyc-controller-messenger.ts<br/>delegates KycService:*"]
            SMsgr["kyc-service-messenger.ts<br/>delegates Auth + Geolocation"]
            Launcher["reactNativeSumSubLauncher.ts<br/>lazy-loads @sumsub/react-native-mobilesdk-module"]
        end
        subgraph ui["UI layer"]
            Hook["useKycFlow.ts<br/>binds controller ↔ React"]
            Frame["MoonpayFrame + useMoonpayFrame<br/>WebView postMessage bridge"]
            Reset["useMoonpayReset.ts<br/>Reset frame"]
            Demo["MoonpayDemo / SumSubDemo / KYCDemo<br/>screens"]
        end
        subgraph redux["Redux"]
            Sel["selectors/kycController.ts<br/>wraps core selectors"]
        end
    end

    subgraph core["@metamask/kyc-controller"]
        KC["KycController"]
        KS["KycService"]
    end

    CInit --> KC
    SInit --> KS
    CInit --> Launcher
    Launcher -. injected .-> KC
    CMsgr --> KC
    SMsgr --> KS

    Hook -->|"Engine.context.KycController.*"| KC
    Hook -->|"useSelector"| Sel
    Sel -->|"state.engine.backgroundState.KycController"| KC
    Frame -->|"raw frame message"| Hook
    Hook -->|"handleFrameMessage()"| KC
    Demo --> Hook
    Demo --> Frame
    Demo --> Reset
```

#### 9.1 Engine wiring

- **`kyc-controller-init.ts`** constructs `KycController` with the persisted
  state slice and injects `reactNativeSumSubLauncher`. When upgrading, pass
  `idosRelayInserterId` for the same Relay URL used by `KycService`.
- **`kyc-service-init.ts`** constructs `KycService` with an `env` derived from
  `isProduction()` and (currently) a dev `baseUrl` override. It does not inject
  a `fetch`; `KycService` defaults to the runtime's native `fetch`.
- **`kyc-controller-messenger.ts`** delegates `KycService:*` actions to
  the controller's messenger.
- **`kyc-service-messenger.ts`** delegates
  `AuthenticationController:getBearerToken` and
  `GeolocationController:getGeolocation` to the service's messenger.

#### 9.2 SumSub launcher adapter

`reactNativeSumSubLauncher` implements `KycSumSubLauncher`:

- `isAvailable()` checks for the native module (`NativeModules.SNSMobileSDKModule`).
- `launch()` **lazily imports** `@sumsub/react-native-mobilesdk-module` (so
  merely wiring the controller never loads the native module — important for
  Jest / Expo Go), initializes the SDK with the applicant token, and forwards
  `onStatusChanged` / token-expiration callbacks back to the controller.

#### 9.3 React binding — `useKycFlow`

A thin hook that:

- Reads controller state from Redux via the `selectors/kycController.ts`
  selectors.
- Forwards user intents to controller actions through
  `Engine.context.KycController.*` (`initialize`, `acceptTermsAndStartSession`,
  `checkKycRequired`, `startSumSub`, `clearSavedTerms`, `reset`).
- Builds frame URLs on demand (`buildCheckFrameUrl` / `buildAuthFrameUrl`) as
  the phase changes.
- Bridges WebView frame messages into `handleFrameMessage` and posts back the
  returned `reply`.
- Keeps view-only concerns (email input, debug log, frame visibility) in local
  React state.

#### 9.4 WebView transport — `useMoonpayFrame` / `MoonpayFrame`

- Injects a `postMessage` bridge into the frame that forwards the frame's
  outbound messages to React Native via `window.ReactNativeWebView.postMessage`.
- **Validates the origin** (`https://blocks.moonpay.com`) before handing a
  message to the controller.
- Implements `reply()` by dispatching a `MessageEvent` back into the WebView on
  both `document` and `window` (platform quirk between iOS WKWebView and Android
  System WebView).
- The Check frame is rendered **invisible** (1×1, opacity 0) unless the user
  toggles it in the debug panel; the Auth frame is rendered visibly for OTP.

#### 9.5 Redux selectors

`selectors/kycController.ts` wraps the package's core selectors and reads the
slice at `state.engine.backgroundState.KycController`, exposing app-friendly
selectors (`selectKycPhase`, `selectKycSumSub`,
`selectIsKycRequiredForProduct(product)`, plus per-field selectors).

---

### 10. Boundaries & responsibilities summary

```mermaid
graph LR
    subgraph shared["Shared package (platform-agnostic)"]
        A1["Flow orchestration + state"]
        A2["HTTP + response validation"]
        A3["Crypto (X25519 / AES-GCM)"]
        A4["Frame message protocol"]
        A5["Selectors + vendor-neutral types"]
    end
    subgraph client["Client (per platform)"]
        B1["Engine/DI wiring"]
        B2["WebView / iframe transport"]
        B3["SumSub SDK launcher"]
        B4["Auth token + geolocation providers"]
        B5["UI + Redux binding"]
    end
    shared -. injected adapters .- client
```

| Concern                              | Owner                                       |
| ------------------------------------ | ------------------------------------------- |
| Flow phase machine & state           | `KycController` (shared)                    |
| UKYC HTTP + validation + retries     | `KycService` (shared)                       |
| Credential decryption / key exchange | `crypto.ts` (shared)                        |
| Frame message semantics              | `KycController.handleFrameMessage` (shared) |
| Frame **transport** (WebView/iframe) | Client                                      |
| SumSub SDK presentation              | Client (via `KycSumSubLauncher`)            |
| Auth bearer token / geolocation      | Other controllers (via messenger)           |
| Persistence of state                 | Client (base-controller persistence)        |

---

### Appendix — key source files

| File                                | Responsibility                                       |
| ----------------------------------- | ---------------------------------------------------- |
| `src/KycController.ts`              | Stateful orchestrator, phase machine.                |
| `src/VendorOnboardingController.ts` | Follows the step kyc-api decides per vendor.         |
| `src/ukyc/sessionAuthorization.ts`  | Opens a UKYC session and wraps its authorizations.   |
| `src/KycService.ts`                 | Stateless UKYC HTTP client + superstruct validation. |
| `src/crypto.ts`                     | X25519 ECDH + AES-256-GCM credential decryption.     |
| `src/selectors.ts`                  | Memoized selectors over controller state.            |
| `src/types.ts`                      | `KycPhase`, `KycProduct`, `KycSumSubLauncher`, etc.  |
| `src/countryCodes.ts`               | ISO alpha-2 → alpha-3 mapping.                       |
| `src/index.ts`                      | Public exports (no barrel wildcards).                |

Reference client (metamask-mobile):

| File                                                           | Responsibility                          |
| -------------------------------------------------------------- | --------------------------------------- |
| `app/core/Engine/controllers/kyc/kyc-controller-init.ts`       | Construct controller + inject launcher. |
| `app/core/Engine/controllers/kyc/kyc-service-init.ts`          | Construct service.                      |
| `app/core/Engine/controllers/kyc/reactNativeSumSubLauncher.ts` | Native SumSub adapter.                  |
| `app/core/Engine/messengers/kyc/*.ts`                          | Messenger delegation.                   |
| `app/components/Views/MoonpayDemo/useKycFlow.ts`               | React ↔ controller binding.             |
| `app/components/Views/MoonpayDemo/useMoonpayFrame.ts`          | WebView postMessage bridge.             |
| `app/selectors/kycController.ts`                               | Redux selectors.                        |
