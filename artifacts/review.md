VERDICT: REQUEST_CHANGES
COMMIT: 5a4be30c6ffb13aeda385f316f8ed717faa9f01b (working-tree overlay fingerprinted in ledger)

The read and stream recovery pass the Core implementation checks. The requested polling contract needs a Perps API-owner decision before approval.

Since the first pass: ✅ balance-only recovery no longer probes registered keys or uses the signer, including for wallets that already have a key.

| Severity | file:line                                               | Problem                                                                                                                        | Ask                                                                                                      |
| -------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| ❌ Major | `packages/perps-controller/src/PerpsController.ts:3463` | The spec calls for polling registration; the Core review rule requires a subscription with an initial value for changing data. | Approve a bounded first-deposit exception, or revise the spec and API together. Balance already streams. |

<details>
<summary>Details for agents</summary>

| Status         | Item                         | Evidence or gap                                                     | Ask                                                                                           |
| -------------- | ---------------------------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| ❌             | Published consumer pin (AC6) | No PR or published preview containing this working tree.            | Open the PR, replace the changelog placeholders, and request `@metamaskbot publish-previews`. |
| ⚠️             | Cross-repository check       | Mobile, Extension and Terminal reference revisions are unavailable. | Supply the three reference roots/revisions for source comparison.                             |
| ⚠️ NOT_CHECKED | Manual venue flows           | No live mainnet wallet was exercised.                               | Verify one fresh and one registered wallet during Mobile integration.                         |

➖ 68 reference rules not applicable; full criteria and exact scope in `artifacts/review-ledger.md`.

</details>
