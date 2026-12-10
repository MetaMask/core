import type {
  DerivedIdentityStatus,
  MigrationStepState,
} from '@metamask/chomp-api-service';
import { isObject } from '@metamask/utils';

import {
  BindingMigrationIncompleteError,
  BindingMigrationRefusedError,
} from './binding-migration.js';
import type { MoneyAccountLifecycle } from './get-money-account-lifecycle.js';

/**
 * How many recorded log entries `MoneyAccountLifecycleDiagnostics.history`
 * keeps; older entries are dropped first.
 */
export const MAX_DIAGNOSTICS_HISTORY_LENGTH = 50;

const MAX_ERROR_MESSAGE_LENGTH = 300;

const HEX_VALUE_PATTERN = /0x[0-9a-f]{40,}/giu;

/**
 * An error reduced to what is useful for debugging. Hex values as long as an
 * address or longer are redacted from the message, and the reasons binding
 * migrators give are left out.
 */
export type MoneyAccountLifecycleErrorSummary = {
  name: string;
  message: string;
  /**
   * The error's `code`, such as a CHOMP or lifecycle error code, or that of
   * its `cause`.
   */
  code: string | null;
  /** The HTTP status of a failed request, or that of the error's `cause`. */
  httpStatus: number | null;
  /** The step of a failed `MoneyAccountUpgradeController` upgrade. */
  step: string | null;
};

/**
 * The stages of `startMigration`, in the order they run. The binding migrator
 * stages are only reached when migrators of that phase are registered and the
 * phase has not passed.
 */
export type MoneyAccountMigrationStage =
  | 'checkIdentities'
  | 'checkBindingMigrators'
  | 'createSuccessor'
  | 'restoreSuccessor'
  | 'linkSuccessor'
  | 'runAfterLinkMigrators'
  | 'registerIntents'
  | 'runBeforeFundsTransferMigrators'
  | 'startFundsTransfer'
  | 'waitForMigrationDone'
  | 'runAfterDoneMigrators';

/**
 * Why a migration that started the funds transfer resolved without running
 * its `afterDone` binding migrators to completion: the funds transfer failed,
 * the migration was not done within a minute, the wallet stopped being ready,
 * or waiting or running the migrators failed.
 */
export type MoneyAccountMigrationUnfinishedReason =
  | 'fundsTransferFailed'
  | 'migrationDoneTimedOut'
  | 'walletNotReady'
  | 'afterDoneFailed';

/**
 * Why `upgradeMoneyAccount` did not upgrade. `unavailableAfterIdentitiesFetch`
 * means the wallet locked or the feature was disabled while the upgrade
 * waited for identities, as opposed to `walletNotReady` when it was called.
 */
export type MoneyAccountUpgradeSkipReason =
  | 'migrationInFlight'
  | 'walletNotReady'
  | 'unavailableAfterIdentitiesFetch'
  | 'notUpgradable';

/**
 * Which address a CHOMP address lookup is for: the Money Account itself, the
 * current address of its identity once it is a valid MFA, or another previous
 * address of the identity, looked up for its monitoring retirement.
 */
export type MoneyAccountAddressRole =
  | 'moneyAccount'
  | 'mfaAccount'
  | 'previousAddress';

export type MoneyAccountMigrationSummary = {
  steps: MigrationStepState[];
  transferStatus: string | null;
  premiumTransferStatus: string | null;
};

/**
 * Something `MoneyAccountLifecycleController` did. Events never contain
 * addresses: they are redacted from error messages, and the reasons binding
 * migrators give are left out.
 */
export type MoneyAccountLifecycleLogEvent =
  | {
      type: 'identitiesFetchSucceeding';
      identityCount: number;
      statuses: DerivedIdentityStatus[];
    }
  | {
      type: 'identitiesFetchFailing';
      error: MoneyAccountLifecycleErrorSummary;
    }
  | {
      type: 'lifecycleChanged';
      from: MoneyAccountLifecycle['type'] | null;
      to: MoneyAccountLifecycle['type'];
      identityStatus: DerivedIdentityStatus | null;
      migration: MoneyAccountMigrationSummary | null;
    }
  | {
      type: 'registrationStatusChanged';
      role: Exclude<MoneyAccountAddressRole, 'previousAddress'>;
      isRegistered: boolean;
    }
  | {
      type: 'addressLookupFailed';
      role: MoneyAccountAddressRole;
      error: MoneyAccountLifecycleErrorSummary;
    }
  | { type: 'mpcMoneyAccountSetAsDefault' }
  | { type: 'upgradeSkipped'; reason: MoneyAccountUpgradeSkipReason }
  | { type: 'upgradeStarted'; lifecycle: 'sfa' | 'notInIdentity' }
  | { type: 'upgradeSucceeded'; durationMs: number }
  | {
      type: 'upgradeFailed';
      durationMs: number;
      error: MoneyAccountLifecycleErrorSummary;
    }
  | { type: 'migrationStarted' }
  | { type: 'migrationStageStarted'; stage: MoneyAccountMigrationStage }
  | { type: 'fundsTransferRetried'; error: MoneyAccountLifecycleErrorSummary }
  | {
      type: 'migrationSucceeded';
      durationMs: number;
      stage: MoneyAccountMigrationStage;
    }
  | {
      type: 'migrationUnfinished';
      durationMs: number;
      stage: MoneyAccountMigrationStage;
      reason: MoneyAccountMigrationUnfinishedReason;
      error: MoneyAccountLifecycleErrorSummary | null;
    }
  | {
      type: 'migrationFailed';
      durationMs: number;
      stage: MoneyAccountMigrationStage;
      error: MoneyAccountLifecycleErrorSummary;
    }
  | {
      type: 'stateCleared';
      upgradeWasInFlight: boolean;
      migrationWasInFlight: boolean;
    }
  | {
      type: 'unexpectedError';
      operation: 'sync' | 'lifecycleUpdate';
      error: MoneyAccountLifecycleErrorSummary;
    };

export type MoneyAccountLifecycleLogEntry = MoneyAccountLifecycleLogEvent & {
  timestamp: number;
};

/**
 * Events that would crowd everything else out of the history: upgrades can be
 * attempted whenever a screen asks, and each migration goes through many
 * stages. The latest upgrade outcome, and the stage each migration reached,
 * are kept in `MoneyAccountLifecycleDiagnostics.upgrade` and `migration`
 * instead.
 */
const EVENTS_KEPT_OUT_OF_HISTORY = new Set<
  MoneyAccountLifecycleLogEvent['type']
>([
  'upgradeSkipped',
  'upgradeStarted',
  'upgradeSucceeded',
  'upgradeFailed',
  'migrationStageStarted',
]);

/**
 * How fetching identities from CHOMP is going. Only changes in how it goes
 * are recorded, so that frequent fetches do not update the state each time.
 */
export type MoneyAccountIdentitiesFetchDiagnostics = {
  /**
   * When fetches started succeeding, or `null` while they fail or before the
   * first fetch.
   */
  succeedingSince: number | null;
  /** How many identities the latest successful fetch returned. */
  identityCount: number | null;
  /**
   * When fetches started failing, or `null` while they succeed or before the
   * first fetch.
   */
  failingSince: number | null;
  /** The latest failure whose error differs from the one before it. */
  lastFailure: {
    at: number;
    error: MoneyAccountLifecycleErrorSummary;
  } | null;
};

export type MoneyAccountUpgradeAttempt = {
  startedAt: number;
  finishedAt: number;
  outcome: 'succeeded' | 'skipped' | 'failed';
  skipReason: MoneyAccountUpgradeSkipReason | null;
  error: MoneyAccountLifecycleErrorSummary | null;
};

export type MoneyAccountMigrationAttempt = {
  startedAt: number;
  finishedAt: number;
  outcome: 'succeeded' | 'unfinished' | 'failed';
  /** The last stage the migration reached. */
  stage: MoneyAccountMigrationStage;
  unfinishedReason: MoneyAccountMigrationUnfinishedReason | null;
  error: MoneyAccountLifecycleErrorSummary | null;
};

export type MoneyAccountOperationDiagnostics<Attempt> = {
  /**
   * The latest attempt. A skipped attempt is not recorded when the latest
   * attempt was skipped for the same reason.
   */
  lastAttempt: Attempt | null;
  /** The latest failed or unfinished attempt. */
  lastFailure: Attempt | null;
  /**
   * Failed and unfinished attempts since the last success. Skipped attempts do
   * not count.
   */
  consecutiveFailures: number;
};

/**
 * What `MoneyAccountLifecycleController` did recently, for debugging from
 * state logs.
 */
export type MoneyAccountLifecycleDiagnostics = {
  identitiesFetch: MoneyAccountIdentitiesFetchDiagnostics;
  upgrade: MoneyAccountOperationDiagnostics<MoneyAccountUpgradeAttempt>;
  migration: MoneyAccountOperationDiagnostics<MoneyAccountMigrationAttempt>;
  /**
   * The most recent notable log entries, oldest first, up to
   * {@link MAX_DIAGNOSTICS_HISTORY_LENGTH}.
   */
  history: MoneyAccountLifecycleLogEntry[];
};

export type MoneyAccountOperation = 'upgrade' | 'migration';

export function getDefaultMoneyAccountLifecycleDiagnostics(): MoneyAccountLifecycleDiagnostics {
  const emptyOperation = {
    lastAttempt: null,
    lastFailure: null,
    consecutiveFailures: 0,
  };
  return {
    identitiesFetch: {
      succeedingSince: null,
      identityCount: null,
      failingSince: null,
      lastFailure: null,
    },
    upgrade: { ...emptyOperation },
    migration: { ...emptyOperation },
    history: [],
  };
}

/**
 * Whether a log event is kept in the diagnostics history.
 *
 * @param event - The log event.
 * @returns Whether the event is kept in the history.
 */
export function isKeptInHistory(event: MoneyAccountLifecycleLogEvent): boolean {
  return !EVENTS_KEPT_OUT_OF_HISTORY.has(event.type);
}

/**
 * Reduces an error to what is useful for debugging, without addresses or the
 * reasons binding migrators give. Never throws, whatever was thrown.
 *
 * @param error - The error.
 * @returns The error summary.
 */
export function summarizeError(
  error: unknown,
): MoneyAccountLifecycleErrorSummary {
  try {
    if (!(error instanceof Error)) {
      return {
        name: 'Error',
        message: redactMessage(String(error)),
        code: null,
        httpStatus: null,
        step: null,
      };
    }

    const { step } = error as { step?: unknown };
    const own = getErrorFields(error);
    const fromCause = getErrorFields(error.cause);
    return {
      name: String(error.name),
      message: redactMessage(getErrorMessage(error)),
      code: own.code ?? fromCause.code,
      httpStatus: own.httpStatus ?? fromCause.httpStatus,
      step: typeof step === 'string' ? step : null,
    };
  } catch {
    return {
      name: 'Error',
      message: 'The error could not be summarized',
      code: null,
      httpStatus: null,
      step: null,
    };
  }
}

function getErrorMessage(error: Error): string {
  if (error instanceof BindingMigrationIncompleteError) {
    return `Binding migrations did not complete in the '${error.phase}' phase: ${error.migrations
      .map(({ migratorId, result }) => `${migratorId} (${result.status})`)
      .join(', ')}`;
  }
  if (error instanceof BindingMigrationRefusedError) {
    return `Binding migrators refused the migration: ${error.refusals
      .map(({ migratorId }) => migratorId)
      .join(', ')}`;
  }
  return String(error.message);
}

function getErrorFields(value: unknown): {
  code: string | null;
  httpStatus: number | null;
} {
  const { code, httpStatus } = isObject(value) ? value : {};
  return {
    code: typeof code === 'string' ? code : null,
    httpStatus: typeof httpStatus === 'number' ? httpStatus : null,
  };
}

/**
 * Summarises a lifecycle without its addresses.
 *
 * @param previous - The lifecycle recorded before, if any.
 * @param lifecycle - The lifecycle recorded now.
 * @returns The `lifecycleChanged` log event.
 */
export function buildLifecycleChangedEvent(
  previous: MoneyAccountLifecycle | undefined,
  lifecycle: MoneyAccountLifecycle,
): MoneyAccountLifecycleLogEvent {
  const identity =
    lifecycle.type === 'notInIdentity' ? null : lifecycle.identity;
  const migration = identity?.migration ?? null;
  return {
    type: 'lifecycleChanged',
    from: previous?.type ?? null,
    to: lifecycle.type,
    identityStatus: identity?.status ?? null,
    migration: migration && {
      steps: migration.steps.map(({ step, completed }) => ({
        step,
        completed,
      })),
      transferStatus: migration.transfer?.status ?? null,
      premiumTransferStatus: migration.premiumTransfer?.status ?? null,
    },
  };
}

function redactMessage(message: string): string {
  const redacted = message.replace(HEX_VALUE_PATTERN, '0x[redacted]');
  return redacted.length > MAX_ERROR_MESSAGE_LENGTH
    ? `${redacted.slice(0, MAX_ERROR_MESSAGE_LENGTH)}…`
    : redacted;
}
