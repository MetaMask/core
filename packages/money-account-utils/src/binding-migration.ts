import type { Hex } from '@metamask/byte-utils';
import type { DerivedIdentityMigration } from '@metamask/chomp-api-service';
import type { Json } from '@metamask/type-utils';

/**
 * The point in `startMigration` at which a binding migrator runs.
 *
 * - `afterLink`: after the MPC Money Account is linked as the successor.
 * - `beforeFundsTransfer`: before CHOMP is asked to move the funds, after
 * which the migration can no longer be cancelled.
 * - `afterDone`: once the identity is `DONE` and the MPC Money Account of
 * this wallet is its current address.
 */
export type BindingMigrationPhase =
  | 'afterLink'
  | 'beforeFundsTransfer'
  | 'afterDone';

export type BindingMigrationContext = {
  /**
   * Derived from the previous and current addresses, so it is the same on
   * every run and every device. It is the same for every migrator, so derive
   * backend idempotency keys from it together with the migrator's id.
   */
  migrationId: Hex;
  /**
   * The SRP Money Account, lowercased.
   */
  previousAddress: Hex;
  /**
   * The MPC successor, lowercased.
   */
  currentAddress: Hex;
  identityStatus: 'MIGRATING' | 'DONE';
  /**
   * The migration CHOMP reported for the identity of the Money Account when
   * the identities were last fetched, while it is `MIGRATING`. `null` once it
   * is `DONE`, or before the successor is first linked. It can be stale, so
   * use it to report a status rather than to decide what to change.
   */
  migration: DerivedIdentityMigration | null;
};

export type BindingMigrationResult =
  | { status: 'not_required' }
  | { status: 'completed' }
  | { status: 'pending'; reason: string }
  | { status: 'blocked'; reason: string };

/**
 * What a binding migrator knows about its migration from local state alone.
 * `unknown` means it has not found out yet, for example after a reinstall.
 * `details` must not hold secrets such as signatures or signed messages.
 */
export type BindingMigratorStatus = {
  status: BindingMigrationResult['status'] | 'unknown';
  details?: Json;
};

/**
 * What a binding migrator's `checkBeforeLink` receives. The MPC Money Account
 * does not exist yet.
 */
export type BindingMigrationCheckContext = {
  /**
   * The SRP Money Account, lowercased.
   */
  previousAddress: Hex;
};

export type BindingMigrationCheckResult =
  | { status: 'allowed' }
  | { status: 'refused'; reason: string };

/**
 * Moves one integration bound to the Money Account address, such as a
 * deposit destination, to the successor when the Money Account migrates.
 */
export type BindingMigrator = {
  /**
   * Unique and stable, for example `vba`.
   */
  id: string;
  phase: BindingMigrationPhase;
  /**
   * How long `reconcile` may take before it is treated as `pending`.
   * Defaults to 30 seconds.
   */
  timeoutMs?: number;
  /**
   * Brings the binding to the successor. Must be idempotent: safe to call any
   * number of times, after a crash, and concurrently from another device.
   * A thrown error is treated as `pending`.
   */
  reconcile(context: BindingMigrationContext): Promise<BindingMigrationResult>;
  /**
   * Reads the migrator's own persisted progress, synchronously and without
   * network calls.
   */
  getStatus(context: BindingMigrationContext): BindingMigratorStatus;
  /**
   * Runs when `startMigration` starts a migration, before the MPC Money
   * Account is created and linked as the successor, which freezes the Money
   * Account until the migration completes. Returns `refused` when this
   * migrator could not complete the migration, so nothing is frozen. Must not
   * change anything. A thrown error, or taking longer than `timeoutMs`, also
   * refuses.
   */
  checkBeforeLink?(
    context: BindingMigrationCheckContext,
  ): Promise<BindingMigrationCheckResult>;
};
