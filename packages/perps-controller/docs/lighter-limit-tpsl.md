[core] perps-controller: Lighter limit order with both TP and SL is venue-verified, and its attached TP and SL can be cancelled

Demo: On Lighter, place a limit order with both TP and SL, see both children activate, then cancel the TP and the SL without an error.

Context
`LighterProvider` already builds the three-order group (`_signCreateGroupedOrders`, `LIGHTER_GROUPING_ONE_TRIGGERS_OCO`) and submits it as `LIGHTER_TX_TYPE_CREATE_GROUPED_ORDERS`. Mobile's embedded signer already signs three-order OTOCO groups, so no Mobile signer change is needed. `getOrderCapabilities` reports `attachedTpsl.lifecycleVerification: 'pending'`: venue acceptance, child activation and cancellation are not verified. Cancelling the attached TP or SL errors on testnet (seen after metamask-mobile #37161). Mobile keeps the `lighter_limit_tpsl_unsupported` gate (TAT-4116) for this reason.

Affected
`@metamask/perps-controller`: `LighterProvider` (attached group placement and cancel, `getOrderCapabilities`), `src/utils/lighterAttachedOrders.ts` (ownership tracking).

Acceptance criteria
AC1 [state] When a Lighter limit order carries both TP and SL, the venue accepts the group and both children activate (testnet run).
AC2 [state] Cancelling the attached TP, or the attached SL, succeeds without an error (unit test with a recorded fixture, plus a testnet run).
AC3 [state] `getOrderCapabilities` reports `attachedTpsl.lifecycleVerification` as verified instead of `'pending'`.
AC4 [state] The cause of the current cancel error is identified in the PR description and covered by a regression test.

Pre-conditions: A Lighter testnet account.

Links
Related: TAT-4116 (limit TP/SL gate). Split from `lighter-actions.md`.
