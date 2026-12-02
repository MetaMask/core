# Review ledger — PR #11746 review-fix delta

## Context

- Request: evaluate and fix valid concerns from review rounds 6055537783 (REQUEST_CHANGES) and 6054710024 (COMMENT); then re-review with the perps-review-pr skill.
- Repository/client: MetaMask/core (`packages/perps-controller`).
- Base: merge-base with main `5a4be30c6ffb13aeda385f316f8ed717faa9f01b`.
- Head under review: working tree on `57f201bdceb60933cc9615b7d9bc36961b79579c` (fixes uncommitted, staged).
- Reference checkouts: `mm-harness` not installed and `MM_HARNESS_REF_*` unset → no Mobile/Extension/Terminal checkout recorded. No client-relevant surface change in this delta (all changes inside the controller package); consumer parity carried from prior rounds.
- Tests executed (not just inspected): `LighterProvider.stream-lifecycle` (44), all 16 `LighterProvider.*` suites (1693), `yarn build` (tsc) clean, `oxlint` clean on touched files. Regression test verified to fail with the fix reverted.

## Changed files → families

- `src/providers/LighterProvider.ts` → Connection & WS Architecture, Data Flow & State, Missing numeric data, Embedded Signer Boundaries, Test Layer Coverage
- `src/constants/lighterConfig.ts`, `src/constants/perpsConfig.ts` → Magic Strings/Numbers
- `tests/src/providers/LighterProvider.stream-lifecycle.test.ts` → Test Layer Coverage
- `CHANGELOG.md`, `docs/architecture.md`, `docs/venues/lighter/api-keys.md` → Architecture Docs, Package Release Metadata, Evidence Expected

## Shared criteria

| Family / rule | Outcome | Evidence |
|---|---|---|
| Blocking review checks | PASS | No confirmed Perps anti-pattern in the delta (see per-family rows). |
| Controller Portability — platform import / deep import / DI / publisher contract | PASS | No new imports in the delta; `LighterProvider.ts` additions use only existing DI services (`debugLogger`), no host globals. Public API unchanged by the delta (additive surface reviewed in prior rounds). |
| Perps Math Comes From the Controller | NOT_APPLICABLE | No trading math in the diff. |
| Shared Formatting & Display Precision | NOT_APPLICABLE | No formatting in the diff. |
| Missing numeric data stays undefined | PASS | The new `[]` replay in `subscribeToPositions`/`subscribeToOrders` fires only on `#lastStreamAccount === EMPTY_ACCOUNT_STATE` — a venue-confirmed empty (genuine zero), never on missing/failed data; failed lookups still preserve the last snapshot. |
| Magic Strings, Magic Numbers & Placeholder Values | PASS | `LIGHTER_ACCOUNT_DISCOVERY_CONFIG` moved to `lighterConfig.ts` next to the other `LIGHTER_*` timings (nit from round 6055537783); no new inline literals. |
| Protocol Abstraction | NOT_APPLICABLE | No identity/ID handling changed. |
| Pro Mode UI Gating | NOT_APPLICABLE | No UI in the diff. |
| MetaMetrics Events | NOT_APPLICABLE | No tracking changes. |
| Sentry Tracing | NOT_APPLICable | No spans added. |
| Connection & WS Architecture — cleanup owner for in-flight setup | PASS | The one-shot `authenticate` retry stays inside the existing `open()` setup owned by `#accountChannelSetup`; the reconnect-resubscribe catch is still guarded by `isCurrent()` (socket, generation, wanted-channel and repair identity). No new unowned async. |
| Connection & WS Architecture — polling for stream-owned data | PASS (delta) | No client code in the delta; the PR body now tells the Mobile adoption PR to read `exchangeAccountStatus` from the stream instead of polling (prior round's ℹ️ note). |
| Data Flow & State — stale/old-context guards | PASS | Resume marker `'tradingKey'` is only set for the current binding (`channelAddress === this.#boundAddress`, current setup object, `#readyApiKeyIndex === null`); `#resumeAccountChannels` re-checks subscribers, disconnection and setup liveness. Stale-lookup race in `#ensureAccountIndex` now returns a concurrently recorded `#accountIndex` instead of throwing NotFound (registered wallet never reads as absent). |
| Trade Flow & Order Execution | NOT_APPLICABLE | No order math, units or signing payload changed. |
| Navigation Entry and Exit Parity | NOT_APPLICABLE | No navigation code. |
| Test Layer Coverage | PASS | Two new regression tests in `LighterProvider.stream-lifecycle.test.ts`: (1) transient signer-setup failure while no signer is ready → orders channel reopens when the signer becomes ready (verified to fail with the marker fix reverted); (2) reconnect token-refresh failure → orders `onError` notified, fills untouched. Fixtures use the real fake socket/bridge with per-call rejections. |
| Embedded Signer Boundaries | PASS | No new bridge message parsing or key-material flow; the retry reuses the existing validated `#getAuthToken` mint path and only upgrades after the live permission (`options.existingKeysOnly`) was explicitly widened by an order/fill listener. |
| Architecture Docs | PASS | `docs/architecture.md` AccountState table gains the `exchangeAccountStatus` row matching `ExchangeAccountStatus` (`{ registered: true; accountIndex?: number } | { registered: false }`, Lighter-only, absent for HyperLiquid); `docs/venues/lighter/api-keys.md` registration section gains its `Code:` pointer. |
| test-i18n-usage | NOT_APPLICABLE | No locale strings or translation call sites changed. |

## Core overlay (repos/core.md)

| Rule | Outcome | Evidence |
|---|---|---|
| Public Controller Contracts Must Be Versioned and Migration-Aware | PASS (delta) | The delta adds no export, state, method or event change; the additive surface and its consumer-style coverage were reviewed in prior rounds. |
| Package Release Metadata Must Match Contract Impact | PASS | CHANGELOG entry reworded to stop claiming a public root export that does not exist; the discovery timing constant is described as internal to `constants/lighterConfig`. Still under `Unreleased` → minor. |
| HyperLiquid Multi-Sig Account Handling | NOT_APPLICABLE | HyperLiquidProvider untouched. |
| `#ensureUnifiedAccountEnabled` retry/cache semantics | NOT_APPLICABLE | HyperLiquidProvider untouched. |
| Metered Benefits Need a Strict Improvement | NOT_APPLICABLE | No fee logic. |
| Read-only Account Guards Cover Every Write | PASS | The upgrade retry only mints when an explicit order/fill listener widened the setup (`!options.existingKeysOnly`); automatic rebuilds keep `existingKeysOnly: true` and recovery never registers a key. |
| One Formatter Surface in the Controller | NOT_APPLICABLE | No formatters. |
| Provider Rejections Have Two Shapes | PASS | Failures propagate as thrown errors through the existing `open()` catch; no new `ok:false` result shape. |
| Evidence Expected Before Core Perps Review | PASS | PR body now carries the contract impact matrix (state/methods/events/exports/constants) and the Mobile/Extension/Terminal compatibility note with adoption ticket links (updated via `gh pr edit` this round). |

## Cross-repository conformity

| Rule | Outcome | Evidence |
|---|---|---|
| Compare client counterparts for parity | NOT_CHECKED | No client reference checkouts available (`mm-harness` absent, env vars unset). The delta changes no client-visible surface beyond prior rounds. |
| Inspect Core and its consumers | PASS (delta) / NOT_CHECKED (consumers) | Delta confined to the controller package; consumer evidence gap unchanged from prior rounds (Terminal checkout, live empty `account_all_orders` frame, client `onError` rendering — still owed as evidence, not code). |

## Prior-round reconciliation (6055537783 items addressed this round)

- ✅ Major `#accountChannelsAwaiting` cleared and restored for one error class only → any auth-step failure while no signer is ready keeps `'tradingKey'`; regression test added.
- ✅ Minor positions/orders listeners joining during discovery never got `[]` → empty base replayed.
- ✅ Minor stale empty lookup beats a concurrently cached index → `#ensureAccountIndex` returns `#accountIndex` when set.
- ✅ Minor reconnect token-refresh failure only logged → orders `onError` + `'retry'` marker, stale cache evicted.
- ✅ Minor `readOnly` captured before the mint → live permission re-read after a read-only failure, one mint retry on mid-flight upgrade.
- ✅ Minor contract impact matrix / compatibility note → PR body updated.
- ✅ Minor api-keys.md `Code:` pointer + architecture.md `exchangeAccountStatus` row → both added.
- ✅ Nit `LIGHTER_ACCOUNT_DISCOVERY_CONFIG` placement → moved to `lighterConfig.ts`.
- ℹ️ NOT_CHECKED items requiring live evidence (testnet orders frame, Terminal consumer, client `onError` rendering) remain owed by the PR author; unchanged by this delta.
