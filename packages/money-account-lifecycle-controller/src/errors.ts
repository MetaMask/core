/**
 * Codes for the errors `MoneyAccountLifecycleController` throws, so clients
 * can tell failures apart without parsing messages.
 */
export enum MoneyAccountLifecycleErrorCode {
  UpgradeInProgress = 'UPGRADE_IN_PROGRESS',
  NoMoneyAccount = 'NO_MONEY_ACCOUNT',
  StateCleared = 'STATE_CLEARED',
  MigrationNotAvailable = 'MIGRATION_NOT_AVAILABLE',
  MultipleIdentities = 'MULTIPLE_IDENTITIES',
  MigrationNotResumable = 'MIGRATION_NOT_RESUMABLE',
  IdentityAlreadyMigrating = 'IDENTITY_ALREADY_MIGRATING',
  NotMigratable = 'NOT_MIGRATABLE',
  SuccessorMismatch = 'SUCCESSOR_MISMATCH',
  SuccessorAlreadyInIdentity = 'SUCCESSOR_ALREADY_IN_IDENTITY',
  InvalidBindingMigrator = 'INVALID_BINDING_MIGRATOR',
  BindingMigrationRefused = 'BINDING_MIGRATION_REFUSED',
  BindingMigrationIncomplete = 'BINDING_MIGRATION_INCOMPLETE',
}

/**
 * An error thrown by `MoneyAccountLifecycleController`. Apart from the reasons
 * binding migrators give, messages never contain addresses, so they are safe
 * to report to error monitoring.
 */
export class MoneyAccountLifecycleError extends Error {
  readonly code: MoneyAccountLifecycleErrorCode;

  constructor(code: MoneyAccountLifecycleErrorCode, message: string) {
    super(message);
    this.name = 'MoneyAccountLifecycleError';
    this.code = code;
  }
}
