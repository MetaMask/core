# `@metamask/profile-metrics-controller`

Manages user profile metrics. For users who opt-in to metrics, this controller and service will ensure we have metrics about their user profile (metrics ID and accounts).

## Installation

`yarn add @metamask/profile-metrics-controller`

or

`npm install @metamask/profile-metrics-controller`

## Immediate sync

Call `ProfileMetricsController:syncNow` after consent changes or an explicit retry.
It skips the initial delay, prepares outstanding initial submissions and backfills,
processes the sync queue, and allows a fresh proof reconciliation. It does not
change the recurring polling schedule or reset service circuit breakers.

The controller messenger must delegate `KeyringController:isUnlocked`. Both
scheduled and immediate syncs check consent and unlock state before executing.

`syncNow()` returns a `ProfileMetricsSyncResult`. A `skipped` result names the unmet prerequisite.
A `completed` result contains the existing queue summary and per-batch
reconciliation outcomes, including sanitized failures. Completion does not mean
every operation succeeded or that backend verification is already visible.
Unexpected errors reject the promise.

The non-persisted `profileMetricsSyncStatus` state is `syncing` while either kind of sync executes
and returns to `idle` afterward, including on error. Waiting for the mutex does
not itself set the status. Automatic reconciliation remains once per unlock;
explicit syncs can retry it in the same session. Accounts still queued use the
normal queue retry path, and previously reported accounts remain eligible for
proof reconciliation.

## Contributing

This package is part of a monorepo. Instructions for contributing can be found in the [monorepo README](https://github.com/MetaMask/core#readme).
