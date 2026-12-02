## Problem Statement

A Lighter trader using MetaMask Perps can cancel orders and close positions one at a time, but the venue-level shortcuts HyperLiquid users have are missing. Cancel all and close all run today only through the aggregated provider's per-order fallback: one signed transaction per order, fired concurrently, so a large account pays per-order latency and risks contention on the account's nonce sequence.

## Solution

On Lighter, cancel all and close all each submit a single batched transaction and report a per-order or per-position outcome.

## User Stories

1. As a Lighter trader, I want to cancel all my open orders in one action, so that I can get out of the market quickly.
2. As a Lighter trader, I want cancel all to use one batched transaction, so that it does not slow down with the number of orders.
3. As a Lighter trader, I want to see which orders were cancelled and which failed, so that I know what is still resting.
4. As a Lighter trader, I want a partial batch failure to leave the successful cancellations in place, so that one bad order does not block the rest.
5. As a Lighter trader with no open orders, I want cancel all to report that nothing was cancelled, so that I am not told it succeeded.
6. As a Lighter trader, I want to close all my positions in one action, so that I can flatten my account in a fast market.
7. As a Lighter trader, I want to close a chosen subset of positions together, so that I do not have to close each one by hand.
8. As a Lighter trader, I want to see which positions closed and which did not, so that I know my remaining exposure.
9. As a Lighter trader with no open positions, I want close all to report that there was nothing to close.
10. As a Lighter trader, I want cancelling a mix of order types (limit, trigger, TP/SL) to work in one batch.
11. As a Lighter trader with several accounts or a changed account, I want a batch to apply only to the selected account, so that I never act on the wrong one.
12. As a Lighter trader, I want a batch interrupted by a network error to tell me what is unconfirmed, so that I do not retry blindly.
13. As a Mobile or Extension developer, I want Lighter to behave like HyperLiquid for batch cancel and close through the same provider contract, so that I need no Lighter-specific code path.
14. As a controller maintainer, I want batch behavior covered by tests that run offline, so that regressions are caught without a funded account.

## Implementation Decisions

- Lighter implements the two optional batch methods on the provider contract, `cancelOrders` and `closePositions`. The aggregated provider already prefers them when present and otherwise falls back to per-order calls, so no routing change is needed. HyperLiquid's `hasBatchCancel` and `hasBatchClose` are debug logging, not capability flags, so there is no capability field to add.
- Batch cancel signs one cancel transaction per order and submits them together through a new batch submission method on the Lighter client service, alongside the existing single-transaction submit. Nonces for the batch are reserved in one step using the provider's existing nonce ledger so the signed transactions are contiguous.
- Results are mapped back to the caller's order list so each target gets its own success flag and error, matching the HyperLiquid result shape. A batch with some failures reports success when at least one target succeeded, as the aggregated fallback does.
- A response that cannot be matched to specific transactions marks the affected targets as unconfirmed rather than failed, so callers do not retry orders that may have been cancelled.
- Batch close resolves its targets through the existing close-selection logic (explicit symbols or close all), builds one reduce-only closing order per position and submits them as one batch. Position sizes are read before signing; stale reads are rejected as with single close.

## Testing Decisions

- Seam: the `PerpsProvider` interface, exercised against `LighterProvider` with the Lighter client service and signer bridge mocked at their edge. This is the existing seam for about fifteen `LighterProvider` test files using a shared builder, and it is the highest point at which Lighter-specific behavior (one batch submission, nonce reservation, per-target results) is observable. The aggregated provider and controller sit above it but only route to this interface and already have a per-order fallback, so tests there would pass without proving batching. The client service sits below it and only checks HTTP shape.
- A good test asserts external behavior: the submitted batch contents and the per-target results returned, not private helpers.
- Cover: all succeed, partial failure, empty list, a response that cannot be mapped (unconfirmed), mixed order types, stale position reads on close.
- Prior art: the existing `LighterProvider` order, TP/SL and edit test files and their builder; HyperLiquid's batch cancel and close tests for result shape.
- The repo has no recorded Lighter response fixtures today, only inline mocks. Add small recorded batch responses for the new endpoint rather than assuming an existing set.

## Out of Scope

- `previewPositionModify` and Cross-margin verification, tracked in `lighter-actions.md`.
- `getHistoricalPortfolio` on Lighter, tracked separately.
- Limit orders with both TP and SL and cancelling their attached orders, tracked separately.
- Mobile changes, including removing the TP/SL gate.
- Triage of TAT-4319, TAT-4320 and TAT-4322 unless their root cause is in this package.

## Further Notes

- The ticket (`lighter-batch-actions.md`) carries the acceptance criteria and affected symbols, which this spec leaves out by design.
- Pre-conditions: a Lighter testnet account to settle the open questions below.
- Batch endpoint contract (from Lighter's `sendTxBatch` docs): form-encoded `tx_types` and `tx_infos`, each a JSON array of equal length and order, with every entry signed first. The response carries `code`, a `tx_hash` array, `predicted_execution_time_ms` and optional `message`, `volume_quota_remaining` and `remaining_send_tx` (Premium only). Zero or empty fields may be omitted, so the decoder must tolerate missing optional fields. Failures return HTTP 400 with `code` and `message`.
- Open questions the docs do not answer: whether a batch is atomic or per-transaction, how a partial failure is reported, the maximum batch size, the nonce ordering rule, and rate limits. The result mapping, the "success if any succeeded" rule and chunking of large cancel-all calls depend on these, so confirm them (developer docs or a testnet run) before implementation. Until then, treat a `tx_hash` array shorter than the request as unconfirmed targets.
