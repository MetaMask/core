# TAT-4756 — Perps static review ledger

**Request:** implement `docs/tat-4756-spec.md`, then run `perps-review-pr`. Core branch `TAT-4756-public-action-lighter-stream`; `origin/main` merge-base and checked-out HEAD `5a4be30c6ffb13aeda385f316f8ed717faa9f01b`. The reviewed implementation is **uncommitted**, not the content of HEAD. No PR number. Fingerprints below identify the exact overlay. Input spec SHA-256 `daea69b13f97a1d0b0e2120927d2a3aca6f5853419ef905304787d3f8d167ca0`.

**Rule revisions:** skills checkout `4088921865373ed6c057a0ef89effe927b243fec`; generated canonical source `MetaMask/experimental-metamask-recipe-perps@88fe4da69502988e78874961dd9dba3b32aa566d`. Applied `SKILL.md`, `repos/core.md`, shared/Core references, owned-paths, shared-packages, parity, and report-template. No hosted worker contract.

## Scope and references

- Core reference: `/Users/matthewdenton/code/consensys/core` at `5a4be30c6ffb13aeda385f316f8ed717faa9f01b` plus the following implementation overlay. Read owned paths under `packages/perps-controller/`. Excluded the three pre-existing untracked ticket documents from product changes. The two TAT-4756 documents are requirements, not the implementation.
- **FINDING — Mobile, Extension and Terminal reference checkouts unavailable.** No supplied roots or `MM_HARNESS_REF_MOBILE`, `_EXTENSION`, `_TERMINAL`; `mm-harness` not on PATH. No other checkouts searched. No client revisions, import inspection or compilation claimed. Supply roots/revisions for the Confirmations, messenger and stream-manager parity check.
- Core documentation examined: `docs/architecture.md` (Providers, DI, Messenger surface, state, connection, client responsibilities and balance contract), `docs/formatting.md` (Missing value or real zero), `docs/venues/lighter/api-keys.md`, `docs/client-contract.md` (Prices, margin tiers and account balances). Paths relative to the package here and below.

| Changed package file                                         | SHA-256                                                            |
| ------------------------------------------------------------ | ------------------------------------------------------------------ |
| `CHANGELOG.md`                                               | `e7389b87f6ed568c90e8fec1fa100ffabc981f2c0dbff6eb89f1eeaf15bec22c` |
| `docs/architecture.md`                                       | `075cd1a5d6895af4f2d0584dee281076158ce128cdf6732c4da68c4e5ba2a0a5` |
| `docs/venues/lighter/api-keys.md`                            | `ed65e7a475f000bfb0d4b7a2e6ffc4879feec16840dbcaf66b10232492c74a4c` |
| `src/PerpsController-method-action-types.ts`                 | `1bc88a5633cb4a277d68dc0d3464ca2340b88513c47bf97fb4251d01fe1a3653` |
| `src/PerpsController.ts`                                     | `9a854c0bc0aa51b1295ccb9051f549f0bdd6e4db587c532c909cd21e36681291` |
| `src/index.ts`                                               | `0f7d4882c6f4ed1dd7bee43feb98b0522b6861838c682e2d632b19c81816361e` |
| `src/providers/AggregatedPerpsProvider.ts`                   | `2d7827286fd6d9c6df5126ee1830bcfae7fa9906db6e8cb933f2fe3eabd79492` |
| `src/providers/LighterProvider.ts`                           | `7582d7c4a8010aba68b44ca4fcc015c5f23a7d1497541687f9d64f304b4e3d7f` |
| `src/types/index.ts`                                         | `8fa7075c207713586c293d045f096c0c65705b67aec37148e5d2a2cd9330977f` |
| `tests/public-api.test.ts`                                   | `bc0a3ed0d84b5015dc454704fb61ccb32515d296688324ad422a4e3e9c220391` |
| `tests/src/PerpsController.default-provider.test.ts`         | `d1ec5bf259bfa118ffa53eb4043caecb6868c673f7ad8adbf7bfd3c60c2c5ad2` |
| `tests/src/providers/AggregatedPerpsProvider.test.ts`        | `1e4339a1bcde511159f13712ad277b2b4c9a20e21d52caa67898d116e22e30a5` |
| `tests/src/providers/LighterProvider.account-status.test.ts` | `5e531e683302a43bdb05ab44d1224951aa49f51a03d08fbf2894129f00306ca0` |

## Contract impact and acceptance criteria

| Surface                                   | Impact / evidence                                                                                                                                                                                 |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Controller methods / messenger actions    | One additive required-route read. `PerpsController.ts:1116,3470`, generated action and union; actual messenger dispatch tested after init.                                                        |
| Package exports / provider contract       | Params, result and generated action type exported in `src/index.ts`. Optional provider hook; existing implementers need no change.                                                                |
| State / events / constants / dependencies | No persisted schema, balance representation, events, constants or dependency changes. New transient wait state belongs to the Lighter stream/session.                                             |
| Client migration                          | Mobile Confirmations can opt in after its package pin (TAT-4407); no migration required for existing Extension or Terminal callers. This is a compatibility argument, not verified client builds. |

| Criteria | Static outcome and evidence                                                                                                                                                                                                                                                                                                                  |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC1, AC2 | PASS — `#lookupMasterAccount` / `#ensureAccountIndex`: configured or lowest verified Standard index; only a positive result is recorded. Account-status tests cover 21100, empty list, later discovery, cache and zero index.                                                                                                                |
| AC3      | PASS — status itself uses only account discovery. Balance/position-only recovery does not probe keys. A separately requested private stream may authenticate with a retained registered key; that cannot register a key or call personal_sign. Tested both with and without keys and with a private subscriber.                              |
| AC4      | PASS — explicit registered venue, no implicit default; direct mismatch and absent aggregated venue reject; delayed successes and 21100 across a wallet switch return the new index with no old channels.                                                                                                                                     |
| AC5      | PASS — distinct network/venue errors, malformed data/index, Premium account, foreign account and no wallet reject. `LighterClientService` normalizes HTTP and application-level errors before the provider boundary.                                                                                                                         |
| AC6      | FINDING — action is exported, generated, and documented under Unreleased Added/Fixed. Local build recorded, no new published version. Publishing is a PR-driven workflow (`docs/processes/preview-builds.md`); replace placeholder links and request the preview on the implementation PR.                                                   |
| AC7      | PASS — status/account read/recovery inventory all feed `#recordAccountIndex`. Existing callbacks get empty then live data; account, positions, trades and authenticated orders frames requested on the same socket when relevant. Private orders wait for authority. Tests cover concurrent initial absence, release, disconnect and switch. |

## Setup, base review, evidence and prior round

- PASS — reviewed requested working-tree scope, not the branch HEAD alone; first review pass found private authentication was being attempted for a public-only listener. Regression cases failed for both retained-key and keyless wallets before the fix. Re-review: `LighterProvider.ts:18810–18823` defers this work; `LighterProvider.account-status.test.ts:217` checks nonce, signer, API-key endpoint and transaction mocks.
- PASS — traced normal, error, empty, cached, released, switched and disconnected paths from controller/aggregator to Lighter and subscriber callbacks. Includes sibling recovery-inventory and signer-ready paths and auth renewal on socket open.
- PASS — permission review: read-only endpoints and existing signer bridge/venue mutexes only, no new messenger imports, outbound endpoint, analytics, stored key material, secrets or external permissions. Existing write setup is not used by automatic restore. Added production lines searched for `react-native`, `window`, `chrome`, `__DEV__`, `process.env`, `Sentry` and console calls: no matches.
- PASS — inspected `tests/public-api.test.ts`, `PerpsController.default-provider`, `AggregatedPerpsProvider`, `LighterProvider.account-status`, existing streaming/session and stream lifecycle tests and `LighterClientService` error tests. No render or manual mainnet QA claimed.
- PASS — no new ticket keys/debug code/TODOs in production source. Information on bounded polling is caller documentation; it does not install a timer.
- Recorded implementation-phase checks (not performed by the static review): build, generated action check, changelog validation, changed-file formatting/oxlint and type checks passed. Package coverage: 165 suites; 9,059 passed, 40 skipped; 93.06% lines, 88.56% branches. Root lint stopped in formatting on pre-existing untracked `docs/tat-4407-spec.md` and `docs/tat-4756-spec.md`. No claim that root lint passed.
- NOT_APPLICABLE — test-i18n-usage delegation: no locale, translation or locale-sensitive test changes. No other client overlays apply.

## Individual criteria

### Blocking review checks

| Rule                   | Outcome | Evidence / scope                                                   |
| ---------------------- | ------- | ------------------------------------------------------------------ |
| Blocking review checks | PASS    | Blocking checklist/spec conflict below is not downgraded to a nit. |

### Controller Portability (Core)

| Rule                               | Outcome        | Evidence / scope                                                                                                 |
| ---------------------------------- | -------------- | ---------------------------------------------------------------------------------------------------------------- |
| Platform import in controller      | PASS           | Added production lines have no new platform import or global; existing clientService and signer DI reused.       |
| Deep import from app code          | NOT_APPLICABLE | No app source/import sites modified.                                                                             |
| New dependency not in DI interface | PASS           | No package manifest, DI or host API changes.                                                                     |
| Breaking the publisher contract    | PASS           | Additive method and optional hook; no state, signature or event mutation. External verification gap noted above. |

### Perps Math Comes From the Controller

| Rule                           | Outcome        | Evidence / scope                                                                                                                                              |
| ------------------------------ | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Client-side trading math       | NOT_APPLICABLE | No calculation, strategy or advanced-order logic changed. Existing registered-read-token helper was renamed for reuse; native probe call semantics unchanged. |
| Copy or port of existing logic | NOT_APPLICABLE | No calculation, strategy or advanced-order logic changed. Existing registered-read-token helper was renamed for reuse; native probe call semantics unchanged. |
| Advanced-order execution state | NOT_APPLICABLE | No calculation, strategy or advanced-order logic changed. Existing registered-read-token helper was renamed for reuse; native probe call semantics unchanged. |

### Shared Formatting & Display Precision

| Rule                         | Outcome        | Evidence / scope                 |
| ---------------------------- | -------------- | -------------------------------- |
| Local formatter copy         | NOT_APPLICABLE | No display or formatter changes. |
| Missing shared capability    | NOT_APPLICABLE | No display or formatter changes. |
| Precision divergence         | NOT_APPLICABLE | No display or formatter changes. |
| Intl built per call          | NOT_APPLICABLE | No display or formatter changes. |
| Locale formatting not reused | NOT_APPLICABLE | No display or formatter changes. |

### Missing numeric data stays undefined

| Rule                                   | Outcome        | Evidence / scope                                                                                                                |
| -------------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Missing data converted to zero         | PASS           | Provider returns no index for absent/venue without index. Unavailability rejects. Actual index 0 preserved.                     |
| Unknown treated as confirmed zero      | PASS           | Only LighterAccountNotFoundError emits EMPTY_ACCOUNT_STATE; malformed/transport errors never imply zero. Switch resets to null. |
| Reviewer proposes a fabricated value   | NOT_APPLICABLE | No formatter or proposed substitute values.                                                                                     |
| Placeholder written into numeric state | PASS           | No numeric state writes; zero used only for venue-confirmed absence, same as before.                                            |

### Magic Strings, Magic Numbers & Placeholder Values

| Rule                            | Outcome        | Evidence / scope                                                                                                                                               |
| ------------------------------- | -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Inline timeout/delay values     | NOT_APPLICABLE | No new production timeout, leverage, precision, endpoint, threshold or TTL. 21100 is the existing venue error discriminator; polling cadence is documentation. |
| Hardcoded leverage fallback     | NOT_APPLICABLE | No new production timeout, leverage, precision, endpoint, threshold or TTL. 21100 is the existing venue error discriminator; polling cadence is documentation. |
| Hardcoded precision             | NOT_APPLICABLE | No new production timeout, leverage, precision, endpoint, threshold or TTL. 21100 is the existing venue error discriminator; polling cadence is documentation. |
| Hardcoded API URLs              | NOT_APPLICABLE | No new production timeout, leverage, precision, endpoint, threshold or TTL. 21100 is the existing venue error discriminator; polling cadence is documentation. |
| Hardcoded validation thresholds | NOT_APPLICABLE | No new production timeout, leverage, precision, endpoint, threshold or TTL. 21100 is the existing venue error discriminator; polling cadence is documentation. |
| Hardcoded cache durations       | NOT_APPLICABLE | No new production timeout, leverage, precision, endpoint, threshold or TTL. 21100 is the existing venue error discriminator; polling cadence is documentation. |

### Protocol Abstraction

| Rule                                                     | Outcome        | Evidence / scope                                                                                                    |
| -------------------------------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------- |
| Execution identity inferred from display fields          | NOT_APPLICABLE | No order/fill identity, executable price, symbol, client feature branch or UI display changes.                      |
| Entity ownership lost in transit                         | PASS           | Explicit venue from controller to provider; ownership and binding generation rechecked, including configured index. |
| Hardcoded provider                                       | PASS           | Routes via active provider/interface and registry, not a hardcoded Lighter instance.                                |
| Provider identity or capability hardcoded in client code | NOT_APPLICABLE | No order/fill identity, executable price, symbol, client feature branch or UI display changes.                      |
| Provider-specific error handling                         | PASS           | 21100 classified inside Lighter adapter; shared layers propagate other errors and reject unknown routes.            |
| Hardcoded market symbols                                 | NOT_APPLICABLE | No order/fill identity, executable price, symbol, client feature branch or UI display changes.                      |
| Executable precision differs from what the user confirms | NOT_APPLICABLE | No order/fill identity, executable price, symbol, client feature branch or UI display changes.                      |
| `detailedOrderType` rendered directly in UI              | NOT_APPLICABLE | No order/fill identity, executable price, symbol, client feature branch or UI display changes.                      |

### Pro Mode UI Gating

| Rule                                     | Outcome        | Evidence / scope                     |
| ---------------------------------------- | -------------- | ------------------------------------ |
| Single-gate assumption                   | NOT_APPLICABLE | No UI, mode gate or fixture changes. |
| Fixture starts in Lite mode              | NOT_APPLICABLE | No UI, mode gate or fixture changes. |
| Pro-only code tested only via live UI    | NOT_APPLICABLE | No UI, mode gate or fixture changes. |
| Hardcoded tab index across feature gates | NOT_APPLICABLE | No UI, mode gate or fixture changes. |

### MetaMetrics Events

| Rule                                                | Outcome        | Evidence / scope                          |
| --------------------------------------------------- | -------------- | ----------------------------------------- |
| Magic string event properties                       | NOT_APPLICABLE | No event or view instrumentation changed. |
| Magic string event values                           | NOT_APPLICABLE | No event or view instrumentation changed. |
| New event instead of property                       | NOT_APPLICABLE | No event or view instrumentation changed. |
| Same meaning, two properties                        | NOT_APPLICABLE | No event or view instrumentation changed. |
| Missing `source` on screen view                     | NOT_APPLICABLE | No event or view instrumentation changed. |
| Hardcoded source in reusable component              | NOT_APPLICABLE | No event or view instrumentation changed. |
| New screen/view without tracking                    | NOT_APPLICABLE | No event or view instrumentation changed. |
| Missing `completion_duration` on transaction events | NOT_APPLICABLE | No event or view instrumentation changed. |

### Sentry Tracing

| Rule                              | Outcome        | Evidence / scope           |
| --------------------------------- | -------------- | -------------------------- |
| Unbounded background trace volume | NOT_APPLICABLE | No tracing or added spans. |

### Connection & WebSocket Architecture

| Rule                                                  | Outcome        | Evidence / scope                                                                                                                                                     |
| ----------------------------------------------------- | -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cleanup has no owner for in-flight setup              | PASS           | Registry, setup promise identity, generation and bound address govern channel activation; release/disconnect/overlapping discovery exercised.                        |
| A second lifecycle owner                              | PASS           | Reuses #ensureAccountChannels, existing channel intent map and shared socket. No new connection owner.                                                               |
| Unthrottled WS → setState                             | NOT_APPLICABLE | No consumer UI lifecycle, render throttling, WebView or new stream manager.                                                                                          |
| Per-consumer subscription bypasses the shared channel | NOT_APPLICABLE | No consumer UI lifecycle, render throttling, WebView or new stream manager.                                                                                          |
| Client-local stream manager                           | NOT_APPLICABLE | No consumer UI lifecycle, render throttling, WebView or new stream manager.                                                                                          |
| WS subscription leak                                  | PASS           | Last-listener removal prevents lookup-driven setup; disconnect clears subscriber registries and waiting state; new tests exercise both.                              |
| Polling for stream-owned data                         | PASS           | No client timer or balance polling added. Registration does not exist on an indexed stream before account creation. See separate Core subscription-contract finding. |
| Stale data after async gap                            | PASS           | #ensureSessionBinding / #assertSession and setup identity checked after index lookup and token acquisition; stale 21100 test included.                               |
| Static WebView work coupled to live ticks             | NOT_APPLICABLE | No consumer UI lifecycle, render throttling, WebView or new stream manager.                                                                                          |
| Account change without reconnect                      | PASS           | Existing Lighter binding teardown/rebuild retained. Switch test checks replacement socket targets 91, never 28.                                                      |

### Data Flow & State

| Rule                                                                | Outcome        | Evidence / scope                                                                                                                                       |
| ------------------------------------------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Delayed balance tracker loses its initiating context                | NOT_APPLICABLE | No UI controls, transactions, preload, navigation, calculations or derived controller state changes.                                                   |
| A changed classification leaves old priority rules                  | NOT_APPLICABLE | No UI controls, transactions, preload, navigation, calculations or derived controller state changes.                                                   |
| State persists outside the rendered control                         | NOT_APPLICABLE | No UI controls, transactions, preload, navigation, calculations or derived controller state changes.                                                   |
| React persistence mistaken for WebView synchronization              | NOT_APPLICABLE | No UI controls, transactions, preload, navigation, calculations or derived controller state changes.                                                   |
| Old context remains actionable                                      | PASS           | Caches invalidated on switch; stream emits null/reset for previous binding, and old completions cannot activate channels.                              |
| Late defaults overwrite a user choice                               | NOT_APPLICABLE | No UI controls, transactions, preload, navigation, calculations or derived controller state changes.                                                   |
| Direct controller call from component                               | NOT_APPLICABLE | No UI controls, transactions, preload, navigation, calculations or derived controller state changes.                                                   |
| Missing `accountState` check                                        | PASS           | Controller waits for active provider readiness; registration is not inferred from a $0 balance.                                                        |
| Derived flag promoted to structural state without its own lifecycle | PASS           | Private account/trading-key wait condition set on authoritative absence or deferred auth; cleared on setup and stream reset. No persisted state added. |
| Async flow loses ownership of cleanup                               | PASS           | No timer/route added. Promise identity plus session/address guards cover asynchronous activation/teardown.                                             |
| One in-flight mutation lock replaces earlier accepted outcomes      | NOT_APPLICABLE | No UI controls, transactions, preload, navigation, calculations or derived controller state changes.                                                   |
| Preload data not seeded                                             | NOT_APPLICABLE | No UI controls, transactions, preload, navigation, calculations or derived controller state changes.                                                   |
| Leverage/validation bypass                                          | NOT_APPLICABLE | No UI controls, transactions, preload, navigation, calculations or derived controller state changes.                                                   |

### Trade Flow & Order Execution

| Rule                               | Outcome        | Evidence / scope                                                       |
| ---------------------------------- | -------------- | ---------------------------------------------------------------------- |
| Numeric meaning changes in transit | NOT_APPLICABLE | No financial order submission, execution or slippage behavior changed. |
| Pre-trade checks missing           | NOT_APPLICABLE | No financial order submission, execution or slippage behavior changed. |
| Post-trade state not refreshed     | NOT_APPLICABLE | No financial order submission, execution or slippage behavior changed. |
| Missing or hardcoded slippage      | NOT_APPLICABLE | No financial order submission, execution or slippage behavior changed. |

### Navigation Entry and Exit Parity

| Rule                   | Outcome        | Evidence / scope |
| ---------------------- | -------------- | ---------------- |
| Only one path is fixed | NOT_APPLICABLE | No navigation.   |

### Test Layer Coverage

| Rule                                      | Outcome        | Evidence / scope                                                                                                                               |
| ----------------------------------------- | -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Degenerate fixtures hide formula errors   | PASS           | Non-first master index 0 and distinct wallet indexes 28 and 91 expose wrong selection; empty snapshot and later positive balance are distinct. |
| Numeric control units change partially    | NOT_APPLICABLE | No numeric control, formula or view behavior changed.                                                                                          |
| Clock control changes the test mechanism  | PASS           | Uses package clock setup and deterministic deferred lookups; no live venue or wall-clock deposit delay.                                        |
| Assertions miss the behavior under review | PASS           | Assertions inspect public messenger/status, exact thrown errors, mock I/O, sent channels, and subscriber payloads.                             |

### Embedded Signer Boundaries

| Rule                                             | Outcome        | Evidence / scope                                                              |
| ------------------------------------------------ | -------------- | ----------------------------------------------------------------------------- |
| Navigation policy mistaken for network isolation | NOT_APPLICABLE | No embedded transport, origin, WebView, message parser or key import changes. |
| Bridge messages trusted by assertion             | NOT_APPLICABLE | No embedded transport, origin, WebView, message parser or key import changes. |

### Architecture Docs

| Rule                                       | Outcome | Evidence / scope                                                                                                                                        |
| ------------------------------------------ | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Change contradicts its doc                 | PASS    | Core provider/connection boundaries and balance shape preserved. Account registration lives at venue boundary.                                          |
| Documented pattern changed without its doc | PASS    | Lighter api-keys.md documents new read, bounded polling and private-order credentials; architecture.md describes generated methods without stale count. |

### Public Controller Contracts Must Be Versioned and Migration-Aware

| Rule                                                | Outcome        | Evidence / scope                                                                                                                                                                                                                                                                     |
| --------------------------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| State shape changes without client migration        | NOT_APPLICABLE | No existing state, signature or event changed.                                                                                                                                                                                                                                       |
| Method signature changes without compatibility plan | NOT_APPLICABLE | No existing state, signature or event changed.                                                                                                                                                                                                                                       |
| Event name/payload drift                            | NOT_APPLICABLE | No existing state, signature or event changed.                                                                                                                                                                                                                                       |
| Package export changes without package-level tests  | PASS           | tests/public-api.test.ts imports package entrypoint; account-status test dispatches through real Messenger after init.                                                                                                                                                               |
| One-client API shape                                | FINDING        | The route is generic, but the Core rule requires a subscription with an initial value for changing data. The spec explicitly mandates caller polling after first deposit and excludes an account-creation event. Accept an explicit exception, or revise the contract/spec together. |

### Package Release Metadata Must Match Contract Impact

| Rule                                                  | Outcome        | Evidence / scope                                                                                                                                                         |
| ----------------------------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Public API/state change without changelog             | PASS           | Unreleased Added and Fixed describe new contracts, hook and stream recovery.                                                                                             |
| Breaking change released as minor/patch               | NOT_APPLICABLE | No breaking change/version bump in this source change.                                                                                                                   |
| Controller package and client integration out of sync | FINDING        | Acceptance criterion AC6 explicitly requires a published pin. No implementation PR or published preview; current manifest is 26.1.0, not a build containing this change. |

### HyperLiquid Multi-Sig Account Handling in HyperLiquidProvider

| Rule                                          | Outcome        | Evidence / scope              |
| --------------------------------------------- | -------------- | ----------------------------- |
| Catch-path classifier without proactive probe | NOT_APPLICABLE | No HyperLiquid write changes. |
| Proactive probe without catch-path classifier | NOT_APPLICABLE | No HyperLiquid write changes. |
| Probe placed too early                        | NOT_APPLICABLE | No HyperLiquid write changes. |

### `#ensureUnifiedAccountEnabled` — Retry vs Permanent-Failure Cache Semantics

| Rule                                                  | Outcome        | Evidence / scope                        |
| ----------------------------------------------------- | -------------- | --------------------------------------- |
| Permanent account-shape condition cached as retryable | NOT_APPLICABLE | No HyperLiquid readiness/cache changes. |
| Retryable flag + permanent condition                  | NOT_APPLICABLE | No HyperLiquid readiness/cache changes. |
| Deferred or skipped path treated as a failure         | NOT_APPLICABLE | No HyperLiquid readiness/cache changes. |

### Metered Benefits Need a Strict Improvement

| Rule                                       | Outcome        | Evidence / scope                          |
| ------------------------------------------ | -------------- | ----------------------------------------- |
| Metered Benefits Need a Strict Improvement | NOT_APPLICABLE | No fee benefits or allowance consumption. |

### Read-only Account Guards Cover Every Write

| Rule                                       | Outcome | Evidence / scope                                                                                                                                                                                                                               |
| ------------------------------------------ | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Read-only Account Guards Cover Every Write | PASS    | Status discovery cannot enter trading setup. Automatic private auth uses verified registered-read-token path, not key registration; public-only recovery avoids even key discovery. Unchanged explicit trading methods retain existing guards. |

### One Formatter Surface in the Controller

| Rule                                  | Outcome        | Evidence / scope     |
| ------------------------------------- | -------------- | -------------------- |
| Duplicate formatting logic            | NOT_APPLICABLE | No formatting logic. |
| Variant function instead of an option | NOT_APPLICABLE | No formatting logic. |

### Provider Rejections Have Two Shapes

| Rule                              | Outcome | Evidence / scope                                                                                                                                           |
| --------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| One rejection shape handled       | PASS    | LighterClientService.ts:1388–1406 normalizes non-success bodies and HTTP errors. Existing service error tests plus provider tests cover distinct failures. |
| Shared fix proven on one provider | PASS    | Direct and aggregated fallback tests cover a venue without a hook; Lighter tests cover hook, cache and errors.                                             |

### Evidence Expected Before Core Perps Review

| Rule                                       | Outcome | Evidence / scope                                                                                                                                                   |
| ------------------------------------------ | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Evidence Expected Before Core Perps Review | FINDING | Contract matrix, Core wiring and tests are available. Consumer references/revisions are missing; Mobile, Extension and Terminal compatibility cannot be certified. |

## Reconciliation

101 shared/Core reference rules: 30 PASS, 68 NOT_APPLICABLE, 3 FINDING. Setup, base review, acceptance criteria, reference gaps and prior round are recorded separately above. Branch-only review: no line comments posted and no invented PR number. Recommendation: **REQUEST_CHANGES**.
