VERDICT: COMMENT
COMMIT: 8736644c9e40032bb939dfc837a6cca32d181ba2 + working-tree overlay (file fingerprints in ledger)

No code finding remains in the signer-reset fix. The PR description still needs a documentation update.

Since last review: ✅ stale direct replay (4689522540) and downstream replay on an unrelated venue update are fixed. The earlier ready-signer fix (4688636857) is retained.

<details>
<summary>Details for agents</summary>

| Status | Item | Evidence or gap | Ask |
|---|---|---|---|
| ⚠️ Minor | PR description | It still recommends client polling and lacks the contract matrix and three-client compatibility note. | Describe provider-owned discovery and the nonterminal orders error; include verified and unverified client status. |
| ⚠️ NOT_CHECKED | Client integrations | Mobile, Extension and Terminal reference checkouts were not configured. | No client build or UI claim. |

➖ 77 rules not applicable to this fix; individual results, prior reviews and runtime evidence in `review-ledger.md`.

</details>
