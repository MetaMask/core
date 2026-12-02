[core] perps-controller: Lighter cancel all and close all submit one batched transaction

Demo: On Lighter with several open orders and positions, cancel all orders and close all positions, each as one batch, with a per-order and per-position result.

Context
Cancel all and close all work on Lighter today only through `AggregatedPerpsProvider`'s per-order fallback: one signed transaction per order, fired concurrently. `LighterProvider` does not implement the optional `cancelOrders` and `closePositions`, and `LighterClientService` has only `sendTx` (`/api/v1/sendTx`). Lighter's `POST /api/v1/sendTxBatch` takes form-encoded `tx_types` and `tx_infos` (equal-length JSON arrays of signed transactions) and returns `tx_hash[]`. Its docs do not state atomicity, maximum batch size, the nonce ordering rule or rate limits.

Affected
`@metamask/perps-controller`: `LighterProvider` (`cancelOrders`, `closePositions`), `LighterClientService` (batch submission), nonce handling in `LighterProvider`, `PerpsProvider` optional-method contracts in `src/types/index.ts`.

Acceptance criteria
AC1 [state] The atomicity, maximum batch size and nonce ordering rule of `sendTxBatch` are confirmed (testnet run with one deliberately invalid transaction) and recorded in the PR description.
AC2 [state] When `cancelOrders` is called with several open Lighter orders, all are submitted in one `sendTxBatch` and the result reports each order's outcome.
AC3 [state] When `closePositions` is called, every selected Lighter position is closed in one batch and the result reports each outcome.
AC4 [state] `LighterProvider` implements `cancelOrders` and `closePositions`, so `AggregatedPerpsProvider` calls them instead of its per-order fallback.
AC5 [state] When the batch response cannot be matched to every target (for example a shorter `tx_hash` array), the unmatched targets are reported as unconfirmed, not failed.
AC6 [state] A batch larger than the venue's limit is split into chunks and the combined result covers every target.
AC7 [state] Each behavior has a unit test against recorded `sendTxBatch` responses at the `LighterProvider` seam.

Pre-conditions: A Lighter testnet account.

Out of scope
`previewPositionModify` and Cross-margin verification, tracked in `lighter-actions.md`.

Links
Related: `lighter-batch-actions-spec.md`.
