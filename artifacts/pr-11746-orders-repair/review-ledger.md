# Discussion 4690934140 — incremental Core static review

Review target: PR 11746, branch TAT-4756-public-action-lighter-stream, head badca8fe28e14399641a4d7241f719cbd5c167ea plus the three working-tree files below. Patch base is that head; branch merge base is 5a4be30c6ffb13aeda385f316f8ed717faa9f01b. `78262ad562577cbc639eaf7317c31fc34a41266d` introduced the repair guard on this branch. Not a new review of the entire registration API. Skills checkout 4088921865373ed6c057a0ef89effe927b243fec; canonical rules 88fe4da69502988e78874961dd9dba3b32aa566d. Applied shared checklist and repos/core.md.

Reference: supplied Core checkout /Users/matthewdenton/code/consensys/core at the head above. Mobile, Extension and Terminal roots/revisions unavailable (no configured MM_HARNESS_REF_* or mm-harness). No consumer-local equivalent of private transport recovery; no consumer build or UI verification claimed. See references/owned-paths.json, parity.md and shared-packages.md.

## Changed files (SHA-256)
- `packages/perps-controller/CHANGELOG.md`: `d3e97f4de849ad928494ada5620ab48bd45bf1cda3ca1f8ad4470de5dff13d40`
- `packages/perps-controller/src/providers/LighterProvider.ts`: `25cc2492dbecfc79f14d1c803dd1bb7cd626f9ed11582bf192fead12394b46a3`
- `packages/perps-controller/tests/src/providers/LighterProvider.stream-lifecycle.test.ts`: `63e9c27a5980c7b20b8c51c47656a86f9edb9940e7de24649aeb577b1501bf90`

## Trace, acceptance and evidence

- `PerpsController.subscribeToOrders` passes through to the active provider. In the aggregate path `SubscriptionMultiplexer.subscribeToOrders` evicts only the erroring provider before forwarding the existing optional error callback. It keeps the listener. Core architecture.md (Providers, Connection, What a client must do) assigns this transport work to Core, not each client.
- A malformed snapshot used to set the repair guard even when the token refresh failed. Subsequent deltas could neither publish nor repair on a stream with no base. The catch now marks only the currently owned gap retryable before calling orders subscribers. No timer polls: when quiet, clients get an error; the next order delta starts one fresh request, while a valid snapshot resolves the gap without a retry. No socket reconnect, fill error or fabricated empty list.
- The symbol claims each request before mint. Socket, session generation, getter and repair identity must still match on completion; live wallet binding is checked on failure. Good snapshots clear the gap; session reset, release and teardown invalidate it. `#knownStreamOrders` guards an empty cache in both retryable and pending phases. No change to normal reconnect, signer authorization or order submissions.
- Inspected LighterProvider.stream-lifecycle.test.ts: expired token rejection with absent/empty prior snapshot, late listener, fills isolation, exactly one replacement for two deltas, snapshot recovery and delayed rejection after a valid snapshot. Existing cases cover delayed success, replaced getter, signer reset and downstream aggregate replay. Tests observe delivered orders/errors and actual subscribe frames, not private flags.
- Implementation evidence, recorded before static review: original provider failed both retry cases (missing onError). Final package suite: 165 files, 9,074 passed, 40 skipped. Changed files passed lint/format, changelog validation and git diff --check. Repository lint:tsc:check found no new errors; raw unsuppressed type lint reports existing diagnostics.
- Impact matrix for this fix: no new persisted/controller state, method signature, event payload, export, constant or package version. SubscribeOrdersParams.onError already describes nonterminal authentication failures. No permissions, credentials, telemetry, product flags, translations or dependencies added. No new imports, debug payloads, TODOs or one-off helper modules.
- Prior rounds preserved in ../review-ledger.md and ../pr-11746-signer-reset/review-ledger.md. Signer reuse and retired-cache fixes remain. The prior PR-description note still applies: it recommends caller polling, says tests are pending and lacks three-client compatibility notes. This is outside the requested code fix; no new code finding. No review submitted remotely.

## Rule ledger

### Blocking review checks
- PASS — Blocking review checks: No confirmed Perps anti-pattern in this fix.

### Controller Portability (Core)
- PASS — Platform import in controller: No new imports or globals.
- NOT_APPLICABLE — Deep import from app code: No UI, client imports or platform changes.
- PASS — New dependency not in DI interface: No new dependency.
- PASS — Breaking the publisher contract: Existing SubscribeOrdersParams.onError contract; impact matrix above.

### Perps Math Comes From the Controller
- NOT_APPLICABLE — Client-side trading math: No formula or advanced order operation.
- NOT_APPLICABLE — Copy or port of existing logic: No formula or advanced order operation.
- NOT_APPLICABLE — Advanced-order execution state: No formula or advanced order operation.

### Shared Formatting & Display Precision
- NOT_APPLICABLE — Local formatter copy: No formatting or precision changes.
- NOT_APPLICABLE — Missing shared capability: No formatting or precision changes.
- NOT_APPLICABLE — Precision divergence: No formatting or precision changes.
- NOT_APPLICABLE — Intl built per call: No formatting or precision changes.
- NOT_APPLICABLE — Locale formatting not reused: No formatting or precision changes.

### Missing numeric data stays undefined
- NOT_APPLICABLE — Missing data converted to zero: No numeric conversion or financial defaults.
- PASS — Unknown treated as confirmed zero: #knownStreamOrders suppresses empty replay until validated.
- NOT_APPLICABLE — Reviewer proposes a fabricated value: No numeric conversion or financial defaults.
- NOT_APPLICABLE — Placeholder written into numeric state: No numeric conversion or financial defaults.

### Magic Strings, Magic Numbers & Placeholder Values
- NOT_APPLICABLE — Inline timeout/delay values: No production timing/configuration change.
- NOT_APPLICABLE — Hardcoded leverage fallback: No production timing/configuration change.
- NOT_APPLICABLE — Hardcoded precision: No production timing/configuration change.
- NOT_APPLICABLE — Hardcoded API URLs: No production timing/configuration change.
- NOT_APPLICABLE — Hardcoded validation thresholds: No production timing/configuration change.
- NOT_APPLICABLE — Hardcoded cache durations: No production timing/configuration change.

### Protocol Abstraction
- PASS — Execution identity inferred from display fields: Stable order IDs unchanged; unavailable snapshot cannot confirm empty.
- PASS — Entity ownership lost in transit: Getter, repair, session and socket are checked; mux tags provider.
- NOT_APPLICABLE — Hardcoded provider: No routing, identity derivation, market or order submission changes.
- NOT_APPLICABLE — Provider identity or capability hardcoded in client code: No routing, identity derivation, market or order submission changes.
- PASS — Provider-specific error handling: Same onError path for direct/multiplexed orders, no venue-prose parsing.
- NOT_APPLICABLE — Hardcoded market symbols: No routing, identity derivation, market or order submission changes.
- NOT_APPLICABLE — Executable precision differs from what the user confirms: No routing, identity derivation, market or order submission changes.
- NOT_APPLICABLE — `detailedOrderType` rendered directly in UI: No routing, identity derivation, market or order submission changes.

### Pro Mode UI Gating
- NOT_APPLICABLE — Single-gate assumption: No UI mode or flags.
- NOT_APPLICABLE — Fixture starts in Lite mode: No UI mode or flags.
- NOT_APPLICABLE — Pro-only code tested only via live UI: No UI mode or flags.
- NOT_APPLICABLE — Hardcoded tab index across feature gates: No UI mode or flags.

### MetaMetrics Events
- NOT_APPLICABLE — Magic string event properties: No analytics.
- NOT_APPLICABLE — Magic string event values: No analytics.
- NOT_APPLICABLE — New event instead of property: No analytics.
- NOT_APPLICABLE — Same meaning, two properties: No analytics.
- NOT_APPLICABLE — Missing `source` on screen view: No analytics.
- NOT_APPLICABLE — Hardcoded source in reusable component: No analytics.
- NOT_APPLICABLE — New screen/view without tracking: No analytics.
- NOT_APPLICABLE — Missing `completion_duration` on transaction events: No analytics.

### Sentry Tracing
- NOT_APPLICABLE — Unbounded background trace volume: No tracing.

### Connection & WebSocket Architecture
- PASS — Cleanup has no owner for in-flight setup: Symbol set before mint; stale success and rejection checked.
- PASS — A second lifecycle owner: Repairs only the owned channel on the existing socket.
- NOT_APPLICABLE — Unthrottled WS → setState: No client-side lifecycle, rendering or registry change.
- NOT_APPLICABLE — Per-consumer subscription bypasses the shared channel: No client-side lifecycle, rendering or registry change.
- NOT_APPLICABLE — Client-local stream manager: No client-side lifecycle, rendering or registry change.
- PASS — WS subscription leak: No new subscription owner or timer; exactly one replacement pair.
- PASS — Polling for stream-owned data: No REST fallback or timer; next frame drives retry.
- PASS — Stale data after async gap: isCurrent after mint and rejection; late rejection test.
- NOT_APPLICABLE — Static WebView work coupled to live ticks: No client-side lifecycle, rendering or registry change.
- NOT_APPLICABLE — Account change without reconnect: No client-side lifecycle, rendering or registry change.

### Data Flow & State
- NOT_APPLICABLE — Delayed balance tracker loses its initiating context: No form, balance, preload, validation or write changes.
- NOT_APPLICABLE — A changed classification leaves old priority rules: No form, balance, preload, validation or write changes.
- NOT_APPLICABLE — State persists outside the rendered control: No form, balance, preload, validation or write changes.
- NOT_APPLICABLE — React persistence mistaken for WebView synchronization: No form, balance, preload, validation or write changes.
- PASS — Old context remains actionable: Binding and generation checks; reset/teardown retire the repair.
- NOT_APPLICABLE — Late defaults overwrite a user choice: No form, balance, preload, validation or write changes.
- NOT_APPLICABLE — Direct controller call from component: No form, balance, preload, validation or write changes.
- NOT_APPLICABLE — Missing `accountState` check: No form, balance, preload, validation or write changes.
- PASS — Derived flag promoted to structural state without its own lifecycle: Null = healthy, symbol = repair awaiting snapshot, retry = failed attempt. Valid snapshot and teardown clear either gap state.
- PASS — Async flow loses ownership of cleanup: Identity guard on both outcomes; no new timer or resource.
- NOT_APPLICABLE — One in-flight mutation lock replaces earlier accepted outcomes: No form, balance, preload, validation or write changes.
- NOT_APPLICABLE — Preload data not seeded: No form, balance, preload, validation or write changes.
- NOT_APPLICABLE — Leverage/validation bypass: No form, balance, preload, validation or write changes.

### Trade Flow & Order Execution
- NOT_APPLICABLE — Numeric meaning changes in transit: No transaction or order execution.
- NOT_APPLICABLE — Pre-trade checks missing: No transaction or order execution.
- NOT_APPLICABLE — Post-trade state not refreshed: No transaction or order execution.
- NOT_APPLICABLE — Missing or hardcoded slippage: No transaction or order execution.

### Navigation Entry and Exit Parity
- NOT_APPLICABLE — Only one path is fixed: No navigation.

### Test Layer Coverage
- NOT_APPLICABLE — Degenerate fixtures hide formula errors: No numeric control or financial math.
- NOT_APPLICABLE — Numeric control units change partially: No numeric control or financial math.
- PASS — Clock control changes the test mechanism: Fake system time expires cached token; settle drains microtasks; disconnect in finally and suite timer teardown.
- PASS — Assertions miss the behavior under review: Test checks recipient, error, actual frames and delivered order 42; old code failed.

### Embedded Signer Boundaries
- NOT_APPLICABLE — Navigation policy mistaken for network isolation: No embedded transport or signer key handling changes.
- NOT_APPLICABLE — Bridge messages trusted by assertion: No embedded transport or signer key handling changes.

### Architecture Docs
- PASS — Change contradicts its doc: Matches provider ownership and SubscribeOrdersParams.onError.
- PASS — Documented pattern changed without its doc: Existing architecture remains; Fixed entry describes changed behavior.

### Public Controller Contracts Must Be Versioned and Migration-Aware
- NOT_APPLICABLE — State shape changes without client migration: No published method, state, event or export change.
- NOT_APPLICABLE — Method signature changes without compatibility plan: No published method, state, event or export change.
- NOT_APPLICABLE — Event name/payload drift: No published method, state, event or export change.
- NOT_APPLICABLE — Package export changes without package-level tests: No published method, state, event or export change.
- NOT_APPLICABLE — One-client API shape: No published method, state, event or export change.

### Package Release Metadata Must Match Contract Impact
- PASS — Public API/state change without changelog: Unreleased Fixed entry updated; no surface change.
- NOT_APPLICABLE — Breaking change released as minor/patch: No version bump or breaking release.
- NOT_APPLICABLE — Controller package and client integration out of sync: No version bump or breaking release.

### HyperLiquid Multi-Sig Account Handling in HyperLiquidProvider
- NOT_APPLICABLE — Catch-path classifier without proactive probe: No HyperLiquid write.
- NOT_APPLICABLE — Proactive probe without catch-path classifier: No HyperLiquid write.
- NOT_APPLICABLE — Probe placed too early: No HyperLiquid write.

### `#ensureUnifiedAccountEnabled` — Retry vs Permanent-Failure Cache Semantics
- NOT_APPLICABLE — Permanent account-shape condition cached as retryable: No unified-account setup.
- NOT_APPLICABLE — Retryable flag + permanent condition: No unified-account setup.
- NOT_APPLICABLE — Deferred or skipped path treated as a failure: No unified-account setup.

### Metered Benefits Need a Strict Improvement
- NOT_APPLICABLE — Metered Benefits Need a Strict Improvement: No fees/benefit selection.

### Read-only Account Guards Cover Every Write
- NOT_APPLICABLE — Read-only Account Guards Cover Every Write: No exchange or wallet write.

### One Formatter Surface in the Controller
- NOT_APPLICABLE — Duplicate formatting logic: No formatting.
- NOT_APPLICABLE — Variant function instead of an option: No formatting.

### Provider Rejections Have Two Shapes
- PASS — One rejection shape handled: Existing #getAuthToken converts token.error or absent token to a rejection; the repaired catch handles the rejected getter, not a new venue response adapter.
- NOT_APPLICABLE — Shared fix proven on one provider: No shared provider fix.

### Evidence Expected Before Core Perps Review
- FINDING — Evidence Expected Before Core Perps Review: Prior unanchored PR description issue remains (see history); impact and limits of this incremental fix recorded above.

### Base / delegation / parity
- PASS — Trace, permissions, dependencies, signal over noise and inspected test evidence: see acceptance trace above.
- NOT_APPLICABLE — test-i18n-usage: no locale changes.
- NOT_CHECKED — Mobile, Extension and Terminal runtime: no configured references; no product UI claim.
