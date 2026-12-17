import { createSelector } from 'reselect';

import { getRunnableBindingMigrationPhases } from './binding-migration.js';
import type { BindingMigratorState } from './binding-migration.js';
import type { MoneyAccountLifecycleControllerState } from './money-account-lifecycle-controller.js';

const UNFINISHED_BINDING_MIGRATOR_STATUSES = ['pending', 'unknown'];

/**
 * A migrator is blocked when `getStatus` says so, or when its last run for
 * the recorded migration was blocked and `getStatus` has not seen it finish
 * since. `getStatus` only reads local state, which may be stale, so a
 * migrator can leave deciding that it is blocked to `reconcile`.
 *
 * @param migrator - The recorded binding migrator.
 * @returns The status that the selectors act on.
 */
function getEffectiveStatus(
  migrator: BindingMigratorState,
): BindingMigratorState['status'] {
  const { status, lastResult } = migrator;
  return lastResult?.status === 'blocked' &&
    UNFINISHED_BINDING_MIGRATOR_STATUSES.includes(status)
    ? 'blocked'
    : status;
}

const selectBindingMigrations = (
  state: MoneyAccountLifecycleControllerState,
): MoneyAccountLifecycleControllerState['bindingMigrations'] =>
  state.bindingMigrations;

const selectMoneyAccountLifecycles = (
  state: MoneyAccountLifecycleControllerState,
): MoneyAccountLifecycleControllerState['moneyAccountLifecycles'] =>
  state.moneyAccountLifecycles;

/**
 * Selects whether a binding migrator that `startMigration` can still run has
 * not finished, in which case clients call `startMigration` again. Migrators
 * of phases that have passed are left out, as `startMigration` never runs
 * them again. A blocked migrator needs investigation rather than another run,
 * and `startMigration` stops at its phase, so nothing from that phase onwards
 * counts. Neither do `afterDone` migrators while the funds transfer is in
 * progress, as `startMigration` could only wait for it to finish.
 *
 * It is also true while the Money Account migrates and the funds transfer
 * has not started, once no `afterLink` or `beforeFundsTransfer` migrator
 * holds the migration back. Those migrators can finish outside a run, for
 * example when a timed-out `reconcile` settles, after `startMigration` stopped
 * at their phase, so `startMigration` still has to register the migration
 * intents and start the funds transfer.
 *
 * @param state - The MoneyAccountLifecycleController state.
 * @returns True if a binding migrator that can still run is pending or
 * unknown, or the migration still has to start its funds transfer.
 */
const selectHasUnfinishedBindingMigrations = createSelector(
  [selectBindingMigrations, selectMoneyAccountLifecycles],
  (bindingMigrations, moneyAccountLifecycles): boolean => {
    if (!bindingMigrations) {
      return false;
    }
    const migrators = Object.values(bindingMigrations.migrators);
    const lifecycle = moneyAccountLifecycles[bindingMigrations.previousAddress];
    const migration =
      lifecycle?.type === 'migrating' ? lifecycle.identity.migration : null;
    const isTransferringFunds = Boolean(
      migration?.transfer ?? migration?.premiumTransfer,
    );
    for (const phase of getRunnableBindingMigrationPhases(lifecycle)) {
      if (phase === 'afterDone' && lifecycle?.type === 'migrating') {
        return !isTransferringFunds;
      }
      const statuses = migrators
        .filter((migrator) => migrator.phase === phase)
        .map(getEffectiveStatus);
      if (statuses.includes('blocked')) {
        return false;
      }
      if (
        statuses.some((status) =>
          UNFINISHED_BINDING_MIGRATOR_STATUSES.includes(status),
        )
      ) {
        return true;
      }
    }
    return false;
  },
);

/**
 * Selects the ids of the blocked binding migrators, whatever their phase, for
 * support and UI, including those whose last run was blocked while
 * `getStatus` reports them pending or unknown. A blocked migrator needs
 * investigation.
 *
 * @param state - The MoneyAccountLifecycleController state.
 * @returns The ids of the blocked binding migrators.
 */
const selectBlockedBindingMigrations = createSelector(
  [selectBindingMigrations],
  (bindingMigrations): string[] =>
    Object.entries(bindingMigrations?.migrators ?? {})
      .filter(([, migrator]) => getEffectiveStatus(migrator) === 'blocked')
      .map(([migratorId]) => migratorId),
);

/**
 * Selects the ids of the binding migrators whose phase has passed for the
 * recorded migration while they are pending or unknown, so their work may
 * never run: `startMigration` does not run a phase again once it has passed.
 * This happens when a migrator is registered after the migration reached its
 * phase. A migrator that ran on another device, or before a reinstall, can
 * also be unknown here.
 *
 * @param state - The MoneyAccountLifecycleController state.
 * @returns The ids of the skipped binding migrators.
 */
const selectSkippedBindingMigrations = createSelector(
  [selectBindingMigrations, selectMoneyAccountLifecycles],
  (bindingMigrations, moneyAccountLifecycles): string[] => {
    if (!bindingMigrations) {
      return [];
    }
    const runnablePhases = getRunnableBindingMigrationPhases(
      moneyAccountLifecycles[bindingMigrations.previousAddress],
    );
    return Object.entries(bindingMigrations.migrators)
      .filter(
        ([, migrator]) =>
          !runnablePhases.includes(migrator.phase) &&
          UNFINISHED_BINDING_MIGRATOR_STATUSES.includes(
            getEffectiveStatus(migrator),
          ),
      )
      .map(([migratorId]) => migratorId);
  },
);

/**
 * Selectors for the MoneyAccountLifecycleController state.
 * These can be used with Redux or directly with controller state.
 */
export const moneyAccountLifecycleControllerSelectors = {
  selectHasUnfinishedBindingMigrations,
  selectBlockedBindingMigrations,
  selectSkippedBindingMigrations,
};
