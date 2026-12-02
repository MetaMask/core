# spec-001: Keep Hyperliquid Chase active after post-only refusals

## Summary

A trader submits one Chase. If the market moves and Hyperliquid refuses to rest its post-only limit order, the **order attempt** was rejected; the **Chase session** has not failed. Keep the same session visible and cancelable, even before its first order rests. On the next eligible cycle, reprice the unfilled amount from the latest book. Three confirmed would-cross refusals are not a reason to stop.

Core owns this behavior. Mobile consumes the session; it does not resubmit the trade. The primary proof is through the public `HyperLiquidProvider` API, not a live trade or a test of a private counter.

## Copy Prompt for Implementation

```text
LOCK: Follow .specs/spec-001-chase-post-only-retries.md in the Mobile checkout.
BASELINE: Mobile 8.22.0 shipped controller 24.1.0 including Core #11459. Preserve its fixes; inspect the target Core branch before editing.
CHANGE: Keep one cancelable Hyperliquid Chase across confirmed post-only refusals, both before first rest and during replacement. Preserve the existing quote algorithm, stop rules, and account/size protections. Distinguish strategy acceptance from a resting child in consumers and telemetry.
VERIFY: Use the public-provider scenarios in “How to Test”. Prove Mobile consumes the resulting contract, not that it can implement a retry loop.
CLOSEOUT: Check “Acceptance Criteria”; record red/green evidence, controller and Mobile versions, consumer checks, and outstanding release measurements in “Log”.
HARD STOPS: No live orders. No retry of an uncertain write under this rule. No increase in approved size, taker fallback, Mobile resubmission, or rewrite of ordinary limit-edit analytics.
IF STUCK: Ask any questions needed if anything ambiguous.
```

## Context

- **What shipped:** [Core #11459](https://github.com/MetaMask/core/pull/11459) fixed numeric own-price netting, next-tick recovery after a refused replacement, and the sub-minimum remainder after a partial fill. Mobile release `b1957fa7ff8` resolves `@metamask/perps-controller` to `24.1.0`. Its [initial-placement tests](https://github.com/MetaMask/core/blob/25f7b922385ec54d3c207bd647a4eecae4370df0/packages/perps-controller/tests/src/providers/HyperLiquidProvider.strategy-chase-placement.test.ts#L191) and [replacement tests](https://github.com/MetaMask/core/blob/25f7b922385ec54d3c207bd647a4eecae4370df0/packages/perps-controller/tests/src/providers/HyperLiquidProvider.strategy-chase-reprice-edge-cases.test.ts#L313) explicitly expect failure after three refusals. Those two expectations are the change.
- **Venue contract:** [Hyperliquid order types](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/order-types) defines a maker-only quote one tick above the best bid for a buy or below the best ask for a sell, joining the same-side best when the spread is one tick. [BadAloPx](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/error-responses) is the venue's explicit “Post only order would have immediately matched” refusal.
- **Observed web behavior, not an API guarantee:** the [trade screen](https://app.hyperliquid.xyz/trade/BTC) and [inspected public build](https://app.hyperliquid.xyz/assets/config-BcgPwV3n.js) register the session before first rest, retain it on that refusal, and check again on a one-second timer, skipping in-flight work. The web client caps the quote at max distance. MetaMask keeps **its own configured cadence and stop-at-distance behavior** as required by [the Mobile report](../docs/perps/chase-order.md). Neither a one-tick retreat nor a new first-placement timeout is required for parity.
- **What was measured:** the reported Oct 22–Nov 16 cohort had 13 failed placements out of 86 submissions, 10 post-only. Nov 17–Dec 2 had 8/48, one post-only, with no 8.22.0 submissions in the extract. These are placement events, not running-session outcomes. Automatic Chase uses cancel and new order, not the exchange `modify` path: do not attribute the 103 reported `limit` modify failures to Chase. There is no measured post-fix rate in those data.

## Hypothesis

If Core treats a confirmed would-cross response as evidence that **nothing rested on that attempt**, a trader can keep the same maker-only strategy running without approving another trade. The falsifiable result: refuse three successive attempts, move the book, then accept the fourth. There is still one session, its fourth price uses the new book, and it cannot fill more than the original approved size. This should remove refusal-count-only failures; it cannot fix account eligibility, margin, or minimum-size failures.

## Decisions

| Decision          | Contract                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Retry eligibility | Only a definitive Hyperliquid post-only would-cross rejection gains this behavior. Recognize the normalized code where available and the known venue response on the child-order path, including its order-index prefix. Do **not** remove the cap from the whole existing retry classifier: oracle-distance refusals retain their current policy.                                                                                                                                            |
| Price and cadence | Keep the existing venue tick grid, numeric own-order exclusion, distance bounds, and ALO time-in-force. Use the latest usable book each eligible cycle. No replay of the rejected price without repricing, no mandatory retreat, no fallback to GTC/IOC/market, no immediate retry loop. An unchanged book may legitimately yield the same price.                                                                                                                                             |
| Before first rest | After preflight, register one session with a stable handle, an arrival reference, and a start time. Once a confirmed refusal leaves the session waiting, `placeOrder` must resolve with the strategy handle and no accepted child IDs; it must not wait indefinitely for a rest. `getChaseOrders` exposes the active session with `restingOrderId: null`; `cancelOrder` works by handle. Preserve the normal first-rest result and existing actionable errors for genuine placement failures. |
| Replacement       | Cancel and reconcile the old child first. Retry only the **confirmed remaining size**; never reuse the initial size after a fill. Keep the handle, original distance reference, deadline, and session slot. A refused attempt does not count as a successful repricing.                                                                                                                                                                                                                       |
| Stop conditions   | Preserve user cancel, fill, configured max distance/duration/repricing limits, suspension, and account/network teardown. Start time and arrival reference do not reset on refusal. A deadline reached with no resting child is **duration reached**, not failed. A reached distance bound must not start another retry cycle; preserve existing treatment of a surviving child. Do not invent a default timeout when none was configured.                                                     |
| Non-goals         | Do not redo #11459, add venue-native Chase, change Lighter or ordinary limit orders, change the foreground poll frequency, or solve multisig eligibility. Do not equate a network timeout with a rejection.                                                                                                                                                                                                                                                                                   |

## Implementation Details

**Core session lifecycle.** Use the current strategy handle and session list; no new Mobile “retry” action. A waiting session counts once toward the active-session limit and owns no confirmed resting order. A formerly non-nullable price in a snapshot must not be presented as a resting child price when the child ID is null. Release the foreground placement guard once the session owns the retry; otherwise a pending first rest can starve its own scheduler or other Chases. Recheck ownership and stop conditions after asynchronous book, cancel, and status reads and before signing. If termination races an already-dispatched write, reconcile the late result under its original account; never report a clean cancel while a child may still rest.

**Public contract and integration.** A Chase `OrderResult.orderId` names a strategy, not a venue child. Preserve the existing shape where possible: waiting means a handle with an empty `childOrderIds`; a confirmed rest has a real child ID. Audit callers that treat `success` as venue acceptance, including Mobile success feedback, watchers, analytics, and other Core consumers. A pending handle is neither a fill nor a resting-order confirmation. Keep genuine failures observable after the handle is returned. Publish the changed behavior in Core's changelog; validate the built package in Mobile before upgrading its pin.

**Measurement.** Keep one `Perp Trade Transaction` submission per user intent. Do not emit `executed` solely because Core allocated a handle, nor `failed` for each recoverable attempt. Preserve first venue acceptance as the placement-success boundary, exactly once. Report post-only refusals separately with `order_type=chase`, provider, phase (`initial` or `replacement`), and retry/terminal disposition; distinguish normal stop reasons from terminal errors. Use bounded counts or summaries rather than one high-volume product event per tick. A session canceled before first rest may have neither an executed nor a failed placement: report that outcome explicitly, not as a missing fill. Do not relabel genuine `limit` edits or infer running-session failures from placement events.

## Development Flow

```mermaid
flowchart TD
  A[Validated Chase: reserve one handle] --> B[Check ownership, stop conditions and remaining size]
  B -->|Stopped or filled| Z[Expose actual outcome and reconcile any child]
  B -->|Eligible| C[Read book and compute maker quote within limits]
  C -->|Limit reached| Z
  C -->|New child needed| D[If replacing: cancel and confirm unfilled size]
  D -->|Safe to place| E[Submit one ALO child]
  D -->|Unknown state| U[Reconcile without a blind write]
  E -->|Confirmed would-cross| F[Active, no resting child; wait for next cycle]
  F --> B
  E -->|Rested| R[Publish real child ID; monitor fill or reprice]
  R --> B
  E -->|Definitive other error| X[Apply existing error policy]
  E -->|Acceptance unknown| U
  U -->|Proven outcome| B
```

## Performance

Reuse the Core scheduler and configured interval. At most one child mutation in flight per session; no second Mobile timer, extra book subscription, or background wake-up. A prolonged refusal must not hold the placement queue open, consume additional session slots, or generate unbounded telemetry. Device capability: no new screen polling, list, or animation; waiting is representable from existing Chase snapshots on all device/network tiers.

## Security

Keep the approved account, market, direction, size cap, reduce-only intent, and venue fixed. Only confirmed refusals are safe to retry this way. An uncertain submission or cancel must follow existing reconciliation; never assume a missing response means the exchange has no order. Backgrounding, disconnect, or account change must not allow a delayed tick to sign for the wrong session. Do not add wallet addresses, raw signed payloads, or exchange order IDs to product analytics.

## UX

On both iOS and Android, a valid Chase can be active **with no order on the book**. Show it in Chase, keep cancellation available, and do not show a resting price, a fill, a repeated placement toast, or a post-only error for this state. Once a child rests, update the same row. On cancellation, a configured stop, or suspension, show what actually happened and whether a limit order remains. A genuine failure still shows an actionable error. No new retry button or extra approval.

## Open Questions

- Release measurement only: what is the first 14-day cohort on a Mobile build containing this change, and how many submissions does it contain? Report counts and app versions with percentages. This does not block implementation.

## Not yet specified

None.

## Acceptance Criteria

1. **First rest:** after three or more consecutive confirmed post-only refusals, the same session is active and cancelable with no child. When the venue next accepts, exactly one ALO child rests at the newly calculated price. No additional user submission occurs.
2. **Replacement:** after a partial fill and a confirmed cancel, three or more refused replacements do not fail the session. The accepted child uses only the confirmed remainder. At no point can two live children execute for that session.
3. **Stops win:** cancel, configured deadline, or distance limit during either waiting phase yields the corresponding normal outcome, with no subsequent placement. A late acknowledgement is reconciled. Suspension/teardown cannot resurrect a stopped session. Preserve the successful-repricing cap and #11459's partial-fill dust handling.
4. **Only would-cross changes:** definitive margin/minimum/eligibility errors remain errors; oracle-distance policy is unchanged. An ambiguous response never triggers an unverified duplicate. Single-tick and wider spreads, for both buys and sells, remain maker-only.
5. **Release evidence:** distinguish an accepted session, a rested child, a recoverable refusal, and a terminal session in presentation/telemetry. Track the report's 14-day targets: all-cause Chase placement failure **<3%**, overall order success **≥98.5%**, and near-zero terminal Chase failures caused solely by would-cross. These are monitoring targets, not a claim about pre-release samples or about ordinary `modify` events.

## How to Test

### Agent

**One primary seam:** exercise the real `HyperLiquidProvider` via `placeOrder`, `getChaseOrders`, and `cancelOrder`. The existing strategy-placement and reprice-edge-case fixtures supply a scripted exchange/info client and controllable clock. Assert public snapshots and actual outgoing orders/cancels at that boundary. Higher controller forwarding tests mock the provider and cannot prove this behavior. Do not assert private counters or introduce a Mobile race simulator.

| Scenario             | Scripted venue / time                                                                                                                                                                     | Observable evidence                                                                                                                                              |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Initial recovery     | Refuse three or more placements; change BBO; accept the next. Exercise buys/sells and narrow/wide spreads.                                                                                | While waiting: one handle, null child ID, cancellation available. On rest: same handle, fresh grid-valid ALO price and one child; no false earlier confirmation. |
| Replacement recovery | Rest a child, partially fill it, confirm cancel and remaining size, refuse three replacements, then rest one.                                                                             | Same active handle throughout; no live child while waiting; one cancel of the old child; new order size equals the confirmed remainder.                          |
| Stop while waiting   | Cancel by handle before first rest and between replacement ticks; separately advance through a deadline or move beyond max distance. Deliver later quotes and advance several more ticks. | Correct stop reason, no new signed order. If nothing rested, no ordinary limit order is shown.                                                                   |
| In-flight race       | Hold a child response; cancel or switch account; then return a late rest acknowledgement.                                                                                                 | No overlapping write, orphaned live child reported as canceled, or signing under the new account. Advance the clock to prove it stays stopped.                   |
| Controls             | Inject insufficient margin, oracle-distance refusal, and unknown transport outcome separately. Retain #11459 numeric-netting and partial-fill-dust cases.                                 | No broadened retry policy, no increase in size, no blind duplicate, existing outcomes unchanged.                                                                 |

Start by replacing the two expectations that enshrine the third-refusal failure; demonstrate the new scenarios fail against the baseline and pass after the change. Keep the existing one-refusal recovery tests. If Mobile rendering or event translation changes, cover **only that consumer contract** with an existing view or event fixture, not the retry matrix again. Verify one submitted intent and no false executed/failed event while waiting. Check impacted Core consumer types against the built package.

### Human — Android

With a test fixture that refuses the first children, open Pro → Chase. Verify one cancelable waiting row, no resting price/error toast, and no order after cancel and another tick. Repeat with a later accepted child; verify the same row updates.

### Human — iOS

Using the same fixture, background the app while the Chase is waiting and return. Verify no phantom limit order or resumed retry. Check that normal cancellation and a genuine margin error remain distinguishable. No funded account or live trade is needed for either platform check.

### Optional

Compare the intended price and controls with the read-only Hyperliquid Pro → Chase screen. After release, compare placement and session-outcome cohorts separately by app version and provider, and investigate non-post-only failures outside this spec.

## Log

- Planning: verified the 8.22.0 release pin, #11459 ancestry, and release-tagged tests; compared official Hyperliquid documentation with the public web client. The public-provider test seam was agreed before drafting.
- Implementation (this branch, controller `27.0.0` + change):
  - Red/green: replaced the two expectations that enshrine the third-refusal failure (`stops after three retryable initial-placement rejections`, `ends failed once the venue keeps refusing the replacement`) and the two childless-stop failures (`ends a chase failed rather than backgrounded/duration-reached when nothing rests`). All 10 new/updated scenarios failed against the baseline and pass after the change; the existing one-refusal recovery, pendingReplacement race, cancel-while-waiting, #11459 partial-fill dust and numeric-netting tests pass unchanged. Full package: 172 files, 9655 passing.
  - Provider (`HyperLiquidProvider.ts`): confirmed would-cross refusals (normalized `ORDER_POST_ONLY_WOULD_CROSS`, matched through the raw `Chase order failed`/`rejected` response JSON, prefixes included) no longer count against `InitialPlacementAttempts` on the initial path (a third refusal registers a waiting session and `placeOrder` resolves `success: true` with an empty `childOrderIds`) or the replacement path (the cap is checked only for retryable refusals that are not would-cross). Waiting sessions are reachable by handle in `cancelOrder` and `cancelOrders`; a waiting session counts once toward the active-session cap; a deadline reached with nothing resting ends `duration_reached`; suspension of a childless session ends `backgrounded`; a reached distance bound stops a waiting session before placing another child; a first rest after waiting clears `pendingInitialPlacement` without incrementing `repricings` and emits the single `executed` Trade Transaction boundary event.
  - Telemetry: `TradingService.#trackOrderResult` reports a waiting Chase handle as `submitted`, never `executed` or `failed`; first venue acceptance is emitted exactly once (by `TradingService` when the child rests inside `placeOrder`, by the provider at the first rest otherwise). No wallet addresses, raw payloads or exchange order IDs in analytics.
  - Consumer checks: `getChaseOrders` snapshots already expose `restingOrderId: null` for a childless active session and `isChaseOrderCancelable` treats running sessions as cancelable; controller forwarding and public-API tests pass against the built package. Mobile pin remains `24.1.0` — upgrade after Mobile consumes the waiting-handle contract (empty `childOrderIds`, `restingOrderId: null`); no Core-side Mobile code changed.
  - Outstanding release measurement: first 14-day cohort on a Mobile build containing this change (all-cause Chase placement failure <3%, overall order success ≥98.5%, near-zero terminal Chase failures caused solely by would-cross), reported by app version and provider. Not yet available; not blocking.
  - Review round (requested changes, all addressed):
    - Childless stops now use the Lighter `stopReason` contract: `canceled` + `stopReason` (`duration_reached`, `backgrounded`, `max_distance_reached`) instead of statuses that read as a resting limit order; the snapshot carries `stopReason`.
    - Waiting is explicit data: `OrderResult.placement: 'waiting'` on the waiting return only; TradingService branches on it, never on `childOrderIds ?? []` (a filled Lighter Chase with no remaining children stays `executed` — regression-tested).
    - Event sequence per `docs/contracts/events.md`: one `submitted` (pre-call), no result event at placement for a waiting Chase, `executed` exactly once at first rest emitted by TradingService — with the full result property set and completion duration from submit start — read off the provider's chase-orders stream (no polling); a Chase that never rests gets no result event, its outcome being the snapshot status.
    - `ChaseOrder.restingPrice`/`distanceChasedBps` are now optional and absent while no child rests (BREAKING; package bumped to 28.0.0, workspace dependency updated). A paired Mobile change must accompany the upgrade; no Mobile PR exists yet.
    - The oracle-distance counter no longer counts would-cross refusals, and a waiting session starts it at 0; regression-tested with one oracle refusal after a would-cross run.
    - The duplicated max-distance stop is extracted into `#stopChaseAtMaxDistance`; the would-cross venue phrase is owned solely by `errorUtils.ts` (removed from `RETRYABLE_CHASE_PLACEMENT_MARKERS`); `pendingInitialPlacement` is a required boolean; the new tests avoid untyped member access (suppression count back to 12).
    - CHANGELOG rewritten: BREAKING marker, PR placeholder link, short consumer-facing bullets; events contract doc updated in the same change.
  - Review round 2 (requested changes, all addressed):
    - First rest is now pushed as data from the provider: a new `onChaseOrderFirstRest({ handle, restingOrderId, restingPrice?, timestamp, providerId })` option, fired where `pendingInitialPlacement` flips (first rest) and once more with `restingOrderId: null` when a waiting session stops without resting (cancel, deadline, distance bound, suspension, teardown — via `#stopChaseSession` and the childless stop sites). `PerpsController` wires it to `TradingService.handleChaseFirstRest`, which owns a `Map<handle, watch>` entry (params, result, submit start, data-lake closure), emits the single `executed` event and the deferred data-lake "open" report from it, and drops the entry on either disposition. The TradingService subscription of round 1 is gone — no per-order venue subscriptions, no follow-up resets, no refresh-mode change, no reads, no retry budget (the inline cap and its unnamed `5` went with it).
    - `ChaseOrder.restingPrice`/`distanceChasedBps` are absent only while the session has **never rested** (`pendingInitialPlacement`), not whenever `orderId` is null: a mid-reprice window and a filled child keep the last chased price. Tests added for the refused-replacement snapshot, the filled snapshot, the first-rest push and the settled-without-rest push.
    - The data-lake "open" report no longer fires for a waiting result at placement; it moves to the first-rest point with `executed`.
    - `package.json` version bumps reverted (27.0.0 / ^27.0.0); the BREAKING entry stays under `[Unreleased]` for the release PR to version.
    - Nits: `placement?: 'waiting'` (no unused `'resting'`); `#stopChaseAtMaxDistance` takes an options object with `maxDistanceBps` narrowed by the caller (silent guard removed); `measuredDistanceBps` takes one session-shaped object; `isWaitingChaseResult` is a type guard so no `orderId as string` cast; dead post-subscribe branch removed.
  - Review round 3 (one Major, one Minor, all addressed):
    - Major: the settle push no longer flips `pendingInitialPlacement` — the flag keeps meaning "never rested" for the snapshot gate, and a new `firstRestReported` boolean guards at-most-once delivery. A waiting session that stops (cancel, deadline, distance bound, suspension) still publishes no price; every terminal test asserts `not.toHaveProperty('restingPrice'/'distanceChasedBps')` for the never-rested variants (suspension, deadline, distance bound in one `it.each`), and the rested-then-refused variants assert the kept last-chased price instead.
    - Minor: every `session.active = false` path in the provider now routes through `#reportWaitingSessionEnded` (newly: `#recoverFailedChaseTick`'s Failed end, the below-venue-minimum end, the between-ticks terminal, the Gone path, the no-remainder path and the repricing cap), so the `#waitingChases` entry is always dropped; tests added for a waiting session ending via three oracle refusals and via a below-minimum remainder, each asserting one `outcome: 'ended'` push. The map entry is registered before the `await #handleOrderSuccess` window, so a push arriving during it finds it.
    - Nits: the event type is now the discriminated union `WaitingChaseSettled` (`outcome: 'rested' | 'ended'`) with the option renamed `onWaitingChaseSettled` and the handler `handleWaitingChaseSettled`; `PerpsController` binds one `#onWaitingChaseSettled` field instead of two inline lambdas; the data-lake closure has one named `ReportOrderToDataLake` type (all six inline copies replaced); the two push sites report `providerId: this.protocolId`; the new `### Added` changelog entry lists the export and option.
  - Review round 4 (comment, five nits, all addressed): deleted the dead `ChaseOrderFirstRest` type; removed the stale duplicate JSDoc block on `#reportWaitingSessionEnded`; renamed `ChaseOrderFirstRestHandler` → `WaitingChaseSettledHandler` and `firstRestReported` → `settledReported` to match the settle model; corrected the `OrderResult.placement` doc sentence (it describes the state at the moment `placeOrder` returned, not a live flag). Reviewer verdict: non-blocking, ready to approve after these; PR body must link the paired Mobile migration for the BREAKING optional fields.
  - Review round 5 (two Majors, four Minors, one nit, all addressed):
    - Major: a stop landing while the waiting session's first submission is in flight no longer pushes `ended` — `#reportWaitingSessionEnded` waits for `pendingReplacement` to settle and re-evaluates: an accepted attempt is reported by the first-rest path (`rested`, exactly once, before the watch is dropped), and only a refused one fires `ended`. Tests added for a cancel landing during an in-flight first submission with the venue accepting and refusing, and for a disconnect during one.
    - Major: cancelling a childless running session (a waiting Chase cancelled before its first child, newly reachable from a successful placement) now sets `canceled` and returns its snapshot in `#performChaseTermination`'s childless branch, so the controller's merger records the cancellation as history instead of silently dropping the row. Covered by the refused-race test's `chaseOrder` assertion.
    - Minor: `TradingService` retains settlements that arrive before their watch registers (`#earlySettlements`, bounded at 25, consumed at registration) — suspension during initial placement can push before the result finishes propagating. Test added with a push fired inside the provider round trip.
    - Minor: `#stopChaseAtMaxDistance` takes `boundaryPrice` (log-only) and the `chaseOrderMaxDistanceReached` event carries `restingPrice` only when a child rests — the event type's field is now optional (included in the BREAKING changelog bullet and the PR description's Mobile note).
    - Minor: `WaitingChaseSettled` has consumer-style type contracts in `public-api-types.ts` through the package entry point: both outcome branches, narrowing via `Extract`, and the optional snapshot fields.
    - Minor: stale references aligned — `events.md` and the changelog analytics bullet name `onWaitingChaseSettled`; TradingService's comment names `handleWaitingChaseSettled`.
    - Nit: `isWaitingChaseResult` checks `typeof result.orderId === 'string'` before narrowing to a handle.
  - Review round 6 (two Majors, all addressed):
    - Major: a user cancellation landing during a repricing cancel no longer records a guessed cancellation for a previously-rested Chase. Both stop windows in the reprice flow — the stopped-tick branch and the cancelled-mid-reprice branch — now reconcile the cancelled child's ending (`#readOrderRemainder`: terminal status and remainder; a still-open read falls back to the confirmed cancellation), keeping the child ID as `unresolvedOrderId` when the read fails. `#performChaseTermination`'s childless branch infers `canceled` only when the outcome is known — a terminal status, a never-rested waiting session, or no unresolved child — and otherwise leaves the session registered so a later read publishes the truth. Test added: a cancellation during a reprice cancel whose response reports the child gone (filled) records `filled` with remainder `0` in the snapshot.
    - Major: the deferred data-lake report is bound to the initiating account and network. `placeOrder` captures `placementOwnership` (`isTestnet` + selected address) and passes it through the `reportOrderToDataLake` closure; `PerpsController.reportOrderToDataLake` carries the placement network into both the Lighter enrollment and the data-lake call, and skips the report when the selected account has changed (the current bearer token belongs to the other account). Controller tests added: matching ownership reports with the captured network, the captured network survives a later testnet toggle, and a changed account skips the report.
    - Non-blocking follow-ups noted by the reviewer and left as-is: `measuredDistanceBps` still clamps non-finite input to 0 (moved unchanged from main), and Lighter's chase snapshot still publishes the arrival price when no child exists.
- Implementation and rollout evidence: pending. Record the baseline failures, passing scenarios, released controller/Mobile versions, and the 14-day counts here.
