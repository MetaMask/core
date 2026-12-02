# Review — PR #11746 review-fix delta

VERDICT: APPROVE
COMMIT: 57f201bdceb60933cc9615b7d9bc36961b79579c (fixes staged, uncommitted)

All eight actionable findings from review rounds 6055537783 and 6054710024 are addressed; the new regression tests were executed and the marker fix was verified to fail without its code change.
⚠️ NOT_CHECKED: no Mobile/Extension/Terminal reference checkouts were available (`mm-harness` not installed); live-venue evidence items from the prior round remain owed by the author.

| Severity | file:line | Problem | Ask |
|---|---|---|---|

<details>
<summary>Details for agents</summary>

| Status | Item | Evidence or gap | Ask |
|---|---|---|---|
| ⚠️ NOT_CHECKED | Client reference checkouts | `mm-harness` absent and `MM_HARNESS_REF_*` unset; the delta changes no client-visible surface. | Name a Terminal checkout or confirm in the adoption PR (unchanged from prior rounds). |
| ⚠️ NOT_CHECKED | Live empty `account_all_orders` snapshot shape; client handling of orders `onError` prose | Carried from round 6055537783; requires live testnet frames and client confirmation, not code. | Attach the testnet frame / confirm client rendering in the PR. |

Fixes verified this round (full ledger: `artifacts/pr-11746-review-fixes/review-ledger.md`, 28 shared rules + 9 core rules):
- ✅ Major: `'tradingKey'` resume marker kept for any auth-step failure while no signer is ready (`LighterProvider.ts` `#ensureAccountChannels` catch); regression test added and proven to fail on the old code.
- ✅ Minor: `[]` empty base replayed to positions/orders listeners joining during the discovery window.
- ✅ Minor: `#ensureAccountIndex` returns a concurrently recorded index instead of throwing NotFound after a stale empty lookup.
- ✅ Minor: reconnect token-refresh failure now notifies orders `onError`, evicts the stale orders cache and sets the `'retry'` marker.
- ✅ Minor: live permission re-read after a read-only auth failure; one mint retry when an explicit listener upgraded the setup mid-flight.
- ✅ Minor: contract impact matrix + consumer compatibility note added to the PR body.
- ✅ Minor: `exchangeAccountStatus` row added to `architecture.md`; `Code:` pointer added to `api-keys.md`.
- ✅ Nit: `LIGHTER_ACCOUNT_DISCOVERY_CONFIG` moved to `lighterConfig.ts`; CHANGELOG reworded to stop claiming a public export.

➖ 21 rules not applicable to this diff (no math, formatting, UI, analytics, navigation or HyperLiquid surface touched); full ledger in `artifacts/pr-11746-review-fixes/review-ledger.md`.

</details>
