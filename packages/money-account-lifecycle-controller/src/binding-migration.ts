import type { DerivedIdentityMigration } from '@metamask/chomp-api-service';
import type {
  BindingMigrationCheckResult,
  BindingMigrationContext,
  BindingMigrationPhase,
  BindingMigrationResult,
  BindingMigratorStatus,
} from '@metamask/money-account-utils';
import {
  bytesToHex,
  getSafeJson,
  isObject,
  stringToBytes,
} from '@metamask/utils';
import type { Hex, Json } from '@metamask/utils';
import { keccak_256 as keccak256 } from '@noble/hashes/sha3';

import {
  MoneyAccountLifecycleError,
  MoneyAccountLifecycleErrorCode,
} from './errors.js';
import type { MoneyAccountLifecycle } from './get-money-account-lifecycle.js';

export const BINDING_MIGRATION_PHASES: readonly BindingMigrationPhase[] = [
  'afterLink',
  'beforeFundsTransfer',
  'afterDone',
];

const BINDING_MIGRATOR_STATUSES: readonly BindingMigratorStatus['status'][] = [
  'not_required',
  'completed',
  'pending',
  'blocked',
  'unknown',
];

/**
 * The binding migrations of the Money Account's migration. The migration's
 * id and addresses are recorded alongside the migrators because a status
 * only holds for the migration it was read for, so consumers can tell which
 * migration these statuses describe, and whether they are stale.
 */
export type BindingMigrationsState = {
  migrationId: Hex;
  previousAddress: Hex;
  currentAddress: Hex;
  migrators: {
    [migratorId: string]: BindingMigratorState;
  };
};

export type BindingMigratorState = {
  phase: BindingMigrationPhase;
  status: BindingMigratorStatus['status'];
  details: Json | null;
  lastResult: BindingMigrationResult | null;
  lastError: string | null;
};

export type IncompleteBindingMigration = {
  migratorId: string;
  result: Extract<BindingMigrationResult, { status: 'pending' | 'blocked' }>;
};

/**
 * Thrown by `startMigration` when a binding migrator of a phase returns
 * `pending` or `blocked`, or throws. Every migrator of the phase has run.
 */
export class BindingMigrationIncompleteError extends MoneyAccountLifecycleError {
  readonly phase: BindingMigrationPhase;

  readonly migrations: IncompleteBindingMigration[];

  constructor(
    phase: BindingMigrationPhase,
    migrations: IncompleteBindingMigration[],
  ) {
    super(
      MoneyAccountLifecycleErrorCode.BindingMigrationIncomplete,
      `Binding migrations did not complete in the '${phase}' phase: ${migrations
        .map(
          ({ migratorId, result }) =>
            `${migratorId} (${result.status}: ${result.reason})`,
        )
        .join(', ')}`,
    );
    this.name = 'BindingMigrationIncompleteError';
    this.phase = phase;
    this.migrations = migrations;
  }
}

export type BindingMigrationRefusal = {
  migratorId: string;
  reason: string;
};

/**
 * Thrown by `startMigration` when a binding migrator's `checkBeforeLink`
 * refuses a migration, before anything is created or linked. Every
 * migrator has been checked.
 */
export class BindingMigrationRefusedError extends MoneyAccountLifecycleError {
  readonly refusals: BindingMigrationRefusal[];

  constructor(refusals: BindingMigrationRefusal[]) {
    super(
      MoneyAccountLifecycleErrorCode.BindingMigrationRefused,
      `Binding migrators refused the migration: ${refusals
        .map(({ migratorId, reason }) => `${migratorId} (${reason})`)
        .join(', ')}`,
    );
    this.name = 'BindingMigrationRefusedError';
    this.refusals = refusals;
  }
}

export function getBindingMigrationId(
  previousAddress: string,
  currentAddress: string,
): Hex {
  return bytesToHex(
    keccak256(
      stringToBytes(
        `${previousAddress.toLowerCase()}:${currentAddress.toLowerCase()}`,
      ),
    ),
  );
}

/**
 * The phases whose migrators `startMigration` can still run for a Money
 * Account in the given lifecycle. `afterLink` and `beforeFundsTransfer` have
 * passed once CHOMP has started the funds transfer.
 *
 * @param lifecycle - The lifecycle of the Money Account.
 * @returns The phases that can still run.
 */
export function getRunnableBindingMigrationPhases(
  lifecycle: MoneyAccountLifecycle | undefined,
): BindingMigrationPhase[] {
  const migration =
    lifecycle?.type === 'migrating' ? lifecycle.identity.migration : null;
  if (
    lifecycle?.type === 'mfa' ||
    migration?.transfer ||
    migration?.premiumTransfer
  ) {
    return ['afterDone'];
  }
  return [...BINDING_MIGRATION_PHASES];
}

/**
 * Copies the result a migrator returned, keeping only the fields of a valid
 * result.
 *
 * @param value - What `reconcile` resolved with.
 * @returns The result, or `undefined` when it is not a valid result.
 */
export function sanitizeBindingMigrationResult(
  value: unknown,
): BindingMigrationResult | undefined {
  if (!isObject(value)) {
    return undefined;
  }
  const { status, reason } = value;
  if (status === 'not_required' || status === 'completed') {
    return { status };
  }
  if (
    (status === 'pending' || status === 'blocked') &&
    typeof reason === 'string'
  ) {
    return { status, reason };
  }
  return undefined;
}

/**
 * Copies the result a migrator's `checkBeforeLink` resolved with, keeping
 * only the fields of a valid result.
 *
 * @param value - What `checkBeforeLink` resolved with.
 * @returns The result, or `undefined` when it is not a valid result.
 */
export function sanitizeBindingMigrationCheckResult(
  value: unknown,
): BindingMigrationCheckResult | undefined {
  if (!isObject(value)) {
    return undefined;
  }
  const { status, reason } = value;
  if (status === 'allowed') {
    return { status };
  }
  if (status === 'refused' && typeof reason === 'string') {
    return { status, reason };
  }
  return undefined;
}

/**
 * Copies the status a migrator returned, keeping only the fields of a valid
 * status and copying its details, so the migrator's own objects are never
 * stored, and frozen, in state.
 *
 * @param value - What `getStatus` returned.
 * @returns The status, or `undefined` when it is not a valid status.
 */
export function sanitizeBindingMigratorStatus(
  value: unknown,
): Pick<BindingMigratorState, 'status' | 'details'> | undefined {
  if (!isObject(value)) {
    return undefined;
  }
  const { status, details } = value;
  if (
    !BINDING_MIGRATOR_STATUSES.includes(
      status as BindingMigratorStatus['status'],
    )
  ) {
    return undefined;
  }
  if (details === undefined) {
    return { status: status as BindingMigratorStatus['status'], details: null };
  }
  try {
    return {
      status: status as BindingMigratorStatus['status'],
      details: getSafeJson(details),
    };
  } catch {
    return undefined;
  }
}

export function buildBindingMigrationContext(
  previousAddress: string,
  currentAddress: string,
  identityStatus: BindingMigrationContext['identityStatus'],
  migration: DerivedIdentityMigration | null = null,
): BindingMigrationContext {
  return {
    migrationId: getBindingMigrationId(previousAddress, currentAddress),
    previousAddress: previousAddress.toLowerCase() as Hex,
    currentAddress: currentAddress.toLowerCase() as Hex,
    identityStatus,
    migration,
  };
}
