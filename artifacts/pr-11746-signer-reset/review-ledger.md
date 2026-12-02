# PR 11746 — signer reset / open-order replay (incremental re-review)

Core `/Users/matthewdenton/code/consensys/core`; branch `TAT-4756-public-action-lighter-stream`. Prior reviewed / PR head at inspection `13d0c3a3cc527dfa8447ea0c7d1a1cd6ea18a602`; local commit `8736644c9e40032bb939dfc837a6cca32d181ba2` + the tracked working-tree overlay below. Branch merge-base with origin/main: `5a4be30c6ffb13aeda385f316f8ed717faa9f01b`. This is not a fresh approval of every change since main.

User request: fix Bugbot discussion 4689522540; verify old empty and populated order lists are not replayed across signer reset and do not replace unknown with a fabricated empty list. Scope includes provider, shared multiplexer, public optional error callback, tests, release note.

Skill: direct source checkout `~/code/consensys/skills` at `4088921865373ed6c057a0ef89effe927b243fec`, canonical Perps rules `88fe4da69502988e78874961dd9dba3b32aa566d`. Applied shared checklist then repos/core.md. Prior output lives one directory up; this run does not overwrite it.

## Inventory (SHA-256 of the reviewed files)

- `f740d6d68e4895ae3059c116adce6ea5e5c44235252a83aeaf97950c7a6c04f6` — `packages/perps-controller/CHANGELOG.md`
- `3e2e406ec41a7b04136bcd9b6b931f7b921b41f5cad48447a58a4642eb633aa5` — `packages/perps-controller/src/aggregation/SubscriptionMultiplexer.ts`
- `7b667db41c5e7b3d0fc1b1d5b5dc862a47ee0916fcff031dee1c67467e3b8aad` — `packages/perps-controller/src/providers/LighterProvider.ts`
- `453acac976a6cb2574b05927494357215aadd741bbabe3b40a8a554d516cdd43` — `packages/perps-controller/src/types/index.ts`
- `4d450c77939b1d74e0bda8ebe266f45f758c8fcf1b945926da9f3c7455e56293` — `packages/perps-controller/tests/src/providers/LighterProvider.stream-lifecycle.test.ts`

## Trace / history / evidence

- PASS — `PerpsController.subscribeToOrders` delegates directly or via `AggregatedPerpsProvider.subscribeToOrders` → `SubscriptionMultiplexer.subscribeToOrders`. The signer bridge reset callback and lost-client errors converge on `LighterProvider.#invalidateSignerSession`. It clears both orders replay fields, retires `account_all_orders`, then signals only interested order listeners via their existing optional error handler. No synthetic order callback. No changes to sends, trade authorization, public balances, positions or fills.
- PASS — A snapshot flag alone cannot invalidate a populated map; clearing the map alone cannot invalidate an authenticated empty snapshot. A pre-snapshot delta cannot be a full list. A validated subscribed frame re-enables replay, even for zero open orders. Malformed snapshots and wallet/disconnect cleanup use existing behavior; the reset is not an assertion about trading activity.
- PASS — Multiplexer evicts just the erroring provider before forwarding onError; does not combine stale Lighter rows with subsequent HyperLiquid deliveries. Consumers who retain a previously rendered list themselves can use onError to mark it unavailable; the provider does not reach into a client UI or emit [] to clear it.
- PASS — Behavioral tests inspected: `LighterProvider.stream-lifecycle.test.ts` (“waits for a fresh orders snapshot …” x2, “does not republish retired …”, reconnect/replacement getter); `LighterProvider.streaming-and-session.test.ts` (empty, malformed, missing orders, setup failures); `SubscriptionMultiplexer.test.ts` (tagging, multi-venue merge and error forwarding). These assert actual subscriber output, not private fields.
- Recorded implementation-phase evidence **before** the final static review: both direct tests failed on the parent provider due to immediate callbacks. Aggregate test failed against 8736644 before the overlay, returning old Lighter order 42 on a HyperLiquid delivery. All three now pass. Tracked package suites: 164 files, 9050 passed / 40 skipped; coverage 93.05% lines / 88.55% branches. The pre-existing untracked account-status suite was explicitly excluded. Type lint, changed-file format/oxlint, diff whitespace, and package changelog checks pass. No runtime operation or product edit in the final static review.
- PASS — Security/permissions/dependencies: no new import, platform global, external request, key material, auth capability, telemetry, i18n or DI seam in production additions. Existing listener exception containment remains in place. Signal: no ticket keys, debug logging, TODO or unused abstraction in the fix.
- Prior rounds: caller polling replaced by bounded discovery and registration in account snapshots in the previous implementation. Discussion 4688636857 (ready signer clobbered) was addressed in 13d0c3a; distinct from 4689522540. New direct regression addressed by 8736644; aggregate replay found on trace and addressed by working-tree overlay. Earlier ledger and reporting history preserved. The wider PR’s untracked account-status tests are not counted or implicitly submitted by this fix.

## Contract / parity

- State, method signatures, event names/payload shapes, exports, constants, dependencies: unchanged **in this fix**. Existing optional onError also reports private stream authentication loss (nonterminal; no caller migration required to receive future snapshots). Multi-venue open orders exclude data from the failing venue until it reports again. Changelog: Unreleased / Fixed. No version bump or publish here.
- Owned Core paths and docs checked: providers, aggregation, types, tests, `docs/architecture.md` (provider, connection, persistence and client ownership), `docs/venues/lighter/api-keys.md` (stream vs signer recovery). Checked references/owned-paths.json, parity.md and shared-packages.md: all clients consume the published package. No duplicated client patch or UI rendering claim.
- Client evidence gap — Mobile, Extension and Terminal roots/revisions unavailable: no task-provided roots, MM_HARNESS_REF overrides or mm-harness command. No other checkouts searched. NOT_CHECKED: actual client error/retry UI and compilation. FINDING (PR evidence): PR description mentions Mobile tickets, still describes caller polling, and does not give the required contract matrix or three-client compatibility note. Ask author to update PR text, including which client integrations are unverified. No fabricated line anchor.
- NOT_APPLICABLE — test-i18n-usage delegation; no locale key/object, UI copy or locale-dependent test changed (the Error is a provider diagnostic). Not a hosted workflow; no host completion command or GitHub publication.

## Per-rule ledger
Paths/symbols above refer to the frozen files. Families listed as not applicable were considered against behavior as well as the path inventory.

### shared — Blocking review checks

| Rule | Outcome | Evidence or scope |
| --- | --- | --- |
| Blocking review checks | PASS | No confirmed Perps anti-pattern in the fix; missing PR evidence is tracked separately. |

### shared — Controller Portability (Core)

| Rule | Outcome | Evidence or scope |
| --- | --- | --- |
| Platform import in controller | PASS | Core-only cache invalidation; no app imports, host globals or new dependencies in added production lines. |
| Deep import from app code | NOT_APPLICABLE | Core-only cache invalidation; no app imports, host globals or new dependencies in added production lines. |
| New dependency not in DI interface | PASS | Core-only cache invalidation; no app imports, host globals or new dependencies in added production lines. |
| Breaking the publisher contract | PASS | Same Order[] payload and optional onError signature. See contract matrix above. |

### shared — Perps Math Comes From the Controller

| Rule | Outcome | Evidence or scope |
| --- | --- | --- |
| Client-side trading math | NOT_APPLICABLE | No formula, sizing, TWAP, chase or scale logic changes. |
| Copy or port of existing logic | NOT_APPLICABLE | No formula, sizing, TWAP, chase or scale logic changes. |
| Advanced-order execution state | NOT_APPLICABLE | No formula, sizing, TWAP, chase or scale logic changes. |

### shared — Shared Formatting & Display Precision

| Rule | Outcome | Evidence or scope |
| --- | --- | --- |
| Local formatter copy | NOT_APPLICABLE | No formatting, locale or precision change. |
| Missing shared capability | NOT_APPLICABLE | No formatting, locale or precision change. |
| Precision divergence | NOT_APPLICABLE | No formatting, locale or precision change. |
| Intl built per call | NOT_APPLICABLE | No formatting, locale or precision change. |
| Locale formatting not reused | NOT_APPLICABLE | No formatting, locale or precision change. |

### shared — Missing numeric data stays undefined

| Rule | Outcome | Evidence or scope |
| --- | --- | --- |
| Missing data converted to zero | NOT_APPLICABLE | No numeric fallback or parsing change; unknown orders are not a numeric zero. |
| Unknown treated as confirmed zero | PASS | No callback on reset; a validated empty snapshot can still emit []. Distinct tests for old empty and populated caches. |
| Reviewer proposes a fabricated value | NOT_APPLICABLE | No numeric fallback or parsing change; unknown orders are not a numeric zero. |
| Placeholder written into numeric state | NOT_APPLICABLE | No numeric fallback or parsing change; unknown orders are not a numeric zero. |

### shared — Magic Strings, Magic Numbers & Placeholder Values

| Rule | Outcome | Evidence or scope |
| --- | --- | --- |
| Inline timeout/delay values | NOT_APPLICABLE | No new timing, threshold, precision, market or cache-duration constant; orders/fills are existing stream labels. |
| Hardcoded leverage fallback | NOT_APPLICABLE | No new timing, threshold, precision, market or cache-duration constant; orders/fills are existing stream labels. |
| Hardcoded precision | NOT_APPLICABLE | No new timing, threshold, precision, market or cache-duration constant; orders/fills are existing stream labels. |
| Hardcoded API URLs | NOT_APPLICABLE | No new timing, threshold, precision, market or cache-duration constant; orders/fills are existing stream labels. |
| Hardcoded validation thresholds | NOT_APPLICABLE | No new timing, threshold, precision, market or cache-duration constant; orders/fills are existing stream labels. |
| Hardcoded cache durations | NOT_APPLICABLE | No new timing, threshold, precision, market or cache-duration constant; orders/fills are existing stream labels. |

### shared — Protocol Abstraction

| Rule | Outcome | Evidence or scope |
| --- | --- | --- |
| Execution identity inferred from display fields | PASS | No entity equality guessed; same per-venue orderId processing after an authoritative snapshot. |
| Entity ownership lost in transit | PASS | Mux eviction and existing callback tagging use the emitting providerId; test in real AggregatedPerpsProvider keeps HL rows, not Lighter order 42. |
| Hardcoded provider | NOT_APPLICABLE | No new route, venue-wire conversion, asset precision, order display code or identity derivation. |
| Provider identity or capability hardcoded in client code | NOT_APPLICABLE | No new route, venue-wire conversion, asset precision, order display code or identity derivation. |
| Provider-specific error handling | PASS | Mux handles existing onError by source identically for all venues. No message matching or magic sentinel in consumers. |
| Hardcoded market symbols | NOT_APPLICABLE | No new route, venue-wire conversion, asset precision, order display code or identity derivation. |
| Executable precision differs from what the user confirms | NOT_APPLICABLE | No new route, venue-wire conversion, asset precision, order display code or identity derivation. |
| `detailedOrderType` rendered directly in UI | NOT_APPLICABLE | No new route, venue-wire conversion, asset precision, order display code or identity derivation. |

### shared — Pro Mode UI Gating

| Rule | Outcome | Evidence or scope |
| --- | --- | --- |
| Single-gate assumption | NOT_APPLICABLE | No mode, flag or client view changes. |
| Fixture starts in Lite mode | NOT_APPLICABLE | No mode, flag or client view changes. |
| Pro-only code tested only via live UI | NOT_APPLICABLE | No mode, flag or client view changes. |
| Hardcoded tab index across feature gates | NOT_APPLICABLE | No mode, flag or client view changes. |

### shared — MetaMetrics Events

| Rule | Outcome | Evidence or scope |
| --- | --- | --- |
| Magic string event properties | NOT_APPLICABLE | No analytics or user-flow instrumentation. |
| Magic string event values | NOT_APPLICABLE | No analytics or user-flow instrumentation. |
| New event instead of property | NOT_APPLICABLE | No analytics or user-flow instrumentation. |
| Same meaning, two properties | NOT_APPLICABLE | No analytics or user-flow instrumentation. |
| Missing `source` on screen view | NOT_APPLICABLE | No analytics or user-flow instrumentation. |
| Hardcoded source in reusable component | NOT_APPLICABLE | No analytics or user-flow instrumentation. |
| New screen/view without tracking | NOT_APPLICABLE | No analytics or user-flow instrumentation. |
| Missing `completion_duration` on transaction events | NOT_APPLICABLE | No analytics or user-flow instrumentation. |

### shared — Sentry Tracing

| Rule | Outcome | Evidence or scope |
| --- | --- | --- |
| Unbounded background trace volume | NOT_APPLICABLE | No trace/span or background instrumentation. |

### shared — Connection & WebSocket Architecture

| Rule | Outcome | Evidence or scope |
| --- | --- | --- |
| Cleanup has no owner for in-flight setup | PASS | Existing captured generation and getter identity fence late auth; reset clears replay synchronously before notifying listeners. |
| A second lifecycle owner | PASS | Reset stays in #invalidateSignerSession; mux only evicts derived rows. |
| Unthrottled WS → setState | NOT_APPLICABLE | No consumer, reconnect owner, polling, client render or lifecycle change outside the existing Core owner. |
| Per-consumer subscription bypasses the shared channel | NOT_APPLICABLE | No consumer, reconnect owner, polling, client render or lifecycle change outside the existing Core owner. |
| Client-local stream manager | NOT_APPLICABLE | No consumer, reconnect owner, polling, client render or lifecycle change outside the existing Core owner. |
| WS subscription leak | PASS | Reset releases only the authenticated channel; original teardown remains and tests use disconnect in finally. |
| Polling for stream-owned data | PASS | No poll/REST fallback added. Resume from an authenticated WS snapshot. |
| Stale data after async gap | PASS | subscribeToOrders cannot replay cleared cache while auth is pending; pre-snapshot deltas dropped after reset. |
| Static WebView work coupled to live ticks | NOT_APPLICABLE | No consumer, reconnect owner, polling, client render or lifecycle change outside the existing Core owner. |
| Account change without reconnect | NOT_APPLICABLE | No consumer, reconnect owner, polling, client render or lifecycle change outside the existing Core owner. |

### shared — Data Flow & State

| Rule | Outcome | Evidence or scope |
| --- | --- | --- |
| Delayed balance tracker loses its initiating context | NOT_APPLICABLE | Only transient replay/cache invalidation; no UI controls, persistence, submission, account balance or navigation changes. |
| A changed classification leaves old priority rules | NOT_APPLICABLE | Only transient replay/cache invalidation; no UI controls, persistence, submission, account balance or navigation changes. |
| State persists outside the rendered control | NOT_APPLICABLE | Only transient replay/cache invalidation; no UI controls, persistence, submission, account balance or navigation changes. |
| React persistence mistaken for WebView synchronization | NOT_APPLICABLE | Only transient replay/cache invalidation; no UI controls, persistence, submission, account balance or navigation changes. |
| Old context remains actionable | PASS | Provider stops replay and signals auth loss; mux evicts by venue on loss. No claim about client-owned renders. |
| Late defaults overwrite a user choice | NOT_APPLICABLE | Only transient replay/cache invalidation; no UI controls, persistence, submission, account balance or navigation changes. |
| Direct controller call from component | NOT_APPLICABLE | Only transient replay/cache invalidation; no UI controls, persistence, submission, account balance or navigation changes. |
| Missing `accountState` check | NOT_APPLICABLE | Only transient replay/cache invalidation; no UI controls, persistence, submission, account balance or navigation changes. |
| Derived flag promoted to structural state without its own lifecycle | PASS | Existing #hasOrdersSnapshot is reset with #wsOrders and restored by a validated subscribed frame. |
| Async flow loses ownership of cleanup | NOT_APPLICABLE | Only transient replay/cache invalidation; no UI controls, persistence, submission, account balance or navigation changes. |
| One in-flight mutation lock replaces earlier accepted outcomes | NOT_APPLICABLE | Only transient replay/cache invalidation; no UI controls, persistence, submission, account balance or navigation changes. |
| Preload data not seeded | NOT_APPLICABLE | Only transient replay/cache invalidation; no UI controls, persistence, submission, account balance or navigation changes. |
| Leverage/validation bypass | NOT_APPLICABLE | Only transient replay/cache invalidation; no UI controls, persistence, submission, account balance or navigation changes. |

### shared — Trade Flow & Order Execution

| Rule | Outcome | Evidence or scope |
| --- | --- | --- |
| Numeric meaning changes in transit | NOT_APPLICABLE | Order stream availability only. No order mutation, fee, unit, slippage or pre/post-trade logic changes. |
| Pre-trade checks missing | NOT_APPLICABLE | Order stream availability only. No order mutation, fee, unit, slippage or pre/post-trade logic changes. |
| Post-trade state not refreshed | NOT_APPLICABLE | Order stream availability only. No order mutation, fee, unit, slippage or pre/post-trade logic changes. |
| Missing or hardcoded slippage | NOT_APPLICABLE | Order stream availability only. No order mutation, fee, unit, slippage or pre/post-trade logic changes. |

### shared — Navigation Entry and Exit Parity

| Rule | Outcome | Evidence or scope |
| --- | --- | --- |
| Only one path is fixed | NOT_APPLICABLE | No screen, route or navigation change. |

### shared — Test Layer Coverage

| Rule | Outcome | Evidence or scope |
| --- | --- | --- |
| Degenerate fixtures hide formula errors | PASS | Empty versus one actual order exercises independent flag/map replay conditions; aggregate fixture has distinct orders and two venues. |
| Numeric control units change partially | NOT_APPLICABLE | No numerical control or formula changes. |
| Clock control changes the test mechanism | PASS | Uses the package fake clock, manual socket, settle and finally teardown. No sleep to mask a race. |
| Assertions miss the behavior under review | PASS | Three observed red cases; asserts subscriber callbacks, venue membership, venue-specific onError and unaffected fill listener. |

### shared — Embedded Signer Boundaries

| Rule | Outcome | Evidence or scope |
| --- | --- | --- |
| Navigation policy mistaken for network isolation | NOT_APPLICABLE | Uses the existing local signer-reset hook; no bridge transport, new key material, network isolation or message parsing changes. |
| Bridge messages trusted by assertion | NOT_APPLICABLE | Uses the existing local signer-reset hook; no bridge transport, new key material, network isolation or message parsing changes. |

### shared — Architecture Docs

| Rule | Outcome | Evidence or scope |
| --- | --- | --- |
| Change contradicts its doc | PASS | Architecture and Lighter key docs assign auth and channel repair to the provider; no client-connection owner change. |
| Documented pattern changed without its doc | PASS | SubscribeOrdersParams and Unreleased/Fixed describe the nonterminal orders interruption; no architectural migration. |

### core — Public Controller Contracts Must Be Versioned and Migration-Aware

| Rule | Outcome | Evidence or scope |
| --- | --- | --- |
| State shape changes without client migration | NOT_APPLICABLE | No new state field, signature, event, package export or client-specific method. Only existing optional orders onError semantics clarified. |
| Method signature changes without compatibility plan | NOT_APPLICABLE | No new state field, signature, event, package export or client-specific method. Only existing optional orders onError semantics clarified. |
| Event name/payload drift | NOT_APPLICABLE | No new state field, signature, event, package export or client-specific method. Only existing optional orders onError semantics clarified. |
| Package export changes without package-level tests | NOT_APPLICABLE | No new state field, signature, event, package export or client-specific method. Only existing optional orders onError semantics clarified. |
| One-client API shape | PASS | Uses existing direct/aggregate subscribeToOrders contract; no client timer or new action. |

### core — Package Release Metadata Must Match Contract Impact

| Rule | Outcome | Evidence or scope |
| --- | --- | --- |
| Public API/state change without changelog | PASS | Unreleased/Fixed entry with PR link documents observable behavior; no signature/schema change. |
| Breaking change released as minor/patch | NOT_APPLICABLE | No package bump/release or breaking contract change in this patch. |
| Controller package and client integration out of sync | NOT_APPLICABLE | No package bump/release or breaking contract change in this patch. |

### core — HyperLiquid Multi-Sig Account Handling in HyperLiquidProvider

| Rule | Outcome | Evidence or scope |
| --- | --- | --- |
| Catch-path classifier without proactive probe | NOT_APPLICABLE | No HyperLiquid venue writes or multi-sig changes. |
| Proactive probe without catch-path classifier | NOT_APPLICABLE | No HyperLiquid venue writes or multi-sig changes. |
| Probe placed too early | NOT_APPLICABLE | No HyperLiquid venue writes or multi-sig changes. |

### core — `#ensureUnifiedAccountEnabled` — Retry vs Permanent-Failure Cache Semantics

| Rule | Outcome | Evidence or scope |
| --- | --- | --- |
| Permanent account-shape condition cached as retryable | NOT_APPLICABLE | No HyperLiquid readiness cache/migration changes. |
| Retryable flag + permanent condition | NOT_APPLICABLE | No HyperLiquid readiness cache/migration changes. |
| Deferred or skipped path treated as a failure | NOT_APPLICABLE | No HyperLiquid readiness cache/migration changes. |

### core — Metered Benefits Need a Strict Improvement

| Rule | Outcome | Evidence or scope |
| --- | --- | --- |
| Metered Benefits Need a Strict Improvement | NOT_APPLICABLE | No fee/benefit selection. |

### core — Read-only Account Guards Cover Every Write

| Rule | Outcome | Evidence or scope |
| --- | --- | --- |
| Read-only Account Guards Cover Every Write | NOT_APPLICABLE | No exchange write or read-only capability claim; this changes callback/cache lifetime only. |

### core — One Formatter Surface in the Controller

| Rule | Outcome | Evidence or scope |
| --- | --- | --- |
| Duplicate formatting logic | NOT_APPLICABLE | No formatter, export or rendering change. |
| Variant function instead of an option | NOT_APPLICABLE | No formatter, export or rendering change. |

### core — Provider Rejections Have Two Shapes

| Rule | Outcome | Evidence or scope |
| --- | --- | --- |
| One rejection shape handled | NOT_APPLICABLE | No new API-response parser; existing thrown/returned signer failures converge on the same invalidator. |
| Shared fix proven on one provider | PASS | Real Lighter and aggregate with HyperLiquid counterpart test venue-scoped eviction and correct surviving output. |

### core — Evidence Expected Before Core Perps Review

| Rule | Outcome | Evidence or scope |
| --- | --- | --- |
| Evidence Expected Before Core Perps Review | FINDING | Core runtime, abstraction and grep evidence recorded above; PR still needs matrix/three-client note and correction of superseded polling instructions. |

## Reconciliation
{'PASS': 23, 'NOT_APPLICABLE': 77, 'FINDING': 1}. Shared and Core rule labels above; setup/base/parity and reviewer-side NOT_CHECKED evidence above. No in-diff actionable finding remains. One unanchored PR-evidence request leads to COMMENT for handoff, not a request to rework the fix.
