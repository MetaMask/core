import type {
  ControllerGetStateAction,
  ControllerStateChangedEvent,
  StateMetadata,
} from '@metamask/base-controller';
import { BaseController } from '@metamask/base-controller';
import { ChompApiError } from '@metamask/chomp-api-service';
import type {
  AddressIdentityResponse,
  AddressMonitoringRetirement,
  ChompApiServiceGetDerivedIdentitiesAction,
  ChompApiServiceGetDerivedIdentityByAddressAction,
  ChompApiServiceStartFundsTransferAction,
  DerivedIdentitiesResponse,
  DerivedIdentity,
  DerivedIdentityMigration,
} from '@metamask/chomp-api-service';
import { KeyringTypes } from '@metamask/keyring-controller';
import type {
  KeyringControllerGetStateAction,
  KeyringControllerState,
  KeyringControllerStateChangeEvent,
} from '@metamask/keyring-controller';
import type { Messenger } from '@metamask/messenger';
import type {
  MoneyAccountControllerCreateMoneyAccountAction,
  MoneyAccountControllerGetMoneyAccountAction,
  MoneyAccountControllerSetDefaultMoneyAccountAction,
  MoneyAccountControllerStateChangeEvent,
} from '@metamask/money-account-controller';
import type {
  MoneyAccountUpgradeControllerRegisterMigrationIntentsAction,
  MoneyAccountUpgradeControllerUpgradeAccountAction,
  MoneyAccountUpgradeControllerUpgradeSuccessorAccountAction,
} from '@metamask/money-account-upgrade-controller';
import type {
  BindingMigrationCheckContext,
  BindingMigrationContext,
  BindingMigrationPhase,
  BindingMigrationResult,
  BindingMigrator,
} from '@metamask/money-account-utils';
import type {
  FeatureFlags,
  RemoteFeatureFlagControllerGetStateAction,
  RemoteFeatureFlagControllerStateChangeEvent,
} from '@metamask/remote-feature-flag-controller';
import { createDeferredPromise, getErrorMessage } from '@metamask/utils';
import type { Hex } from '@metamask/utils';
import deepEqual from 'fast-deep-equal';

import {
  BINDING_MIGRATION_PHASES,
  BindingMigrationIncompleteError,
  BindingMigrationRefusedError,
  buildBindingMigrationContext,
  getRunnableBindingMigrationPhases,
  sanitizeBindingMigrationCheckResult,
  sanitizeBindingMigrationResult,
  sanitizeBindingMigratorStatus,
} from './binding-migration.js';
import type {
  BindingMigrationRefusal,
  BindingMigrationsState,
  BindingMigratorState,
  IncompleteBindingMigration,
} from './binding-migration.js';
import { DiagnosticsRecorder } from './diagnostics-recorder.js';
import type { UpgradeDiagnostics } from './diagnostics-recorder.js';
import { getDefaultMoneyAccountLifecycleDiagnostics } from './diagnostics.js';
import type {
  MoneyAccountAddressRole,
  MoneyAccountLifecycleDiagnostics,
  MoneyAccountLifecycleLogEntry,
  MoneyAccountMigrationStage,
  MoneyAccountMigrationUnfinishedReason,
} from './diagnostics.js';
import {
  MoneyAccountLifecycleError,
  MoneyAccountLifecycleErrorCode,
} from './errors.js';
import {
  getMoneyAccountLifecycle,
  isMigrating,
} from './get-money-account-lifecycle.js';
import type { MoneyAccountLifecycle } from './get-money-account-lifecycle.js';
import type { MoneyAccountLifecycleControllerMethodActions } from './money-account-lifecycle-controller-method-action-types.js';

const CONTROLLER_NAME = 'MoneyAccountLifecycleController';

const FUNDS_TRANSFER_RETRY_DELAY_MS = 2000;

const DEFAULT_BINDING_MIGRATOR_TIMEOUT_MS = 30_000;

const MAX_TIMEOUT_MS = 2 ** 31 - 1;

type BindingMigratorOutcome = {
  result: BindingMigrationResult;
  error?: string;
};

const TIMED_OUT = Symbol('timed out');

// Not an estimate of how long CHOMP takes to move the funds: there are no
// measured transfer times yet. It only bounds how long the first
// `startMigration` call waits so `afterDone` migrators can run in that call
// when the transfer is quick. When it takes longer, the call resolves without
// running them, and the next `startMigration` call runs them.
const MIGRATION_DONE_TIMEOUT_MS = 60_000;

const MIGRATION_DONE_FIRST_CHECK_DELAY_MS = 2000;

const MIGRATION_DONE_MAX_CHECK_DELAY_MS = 16_000;

const BINDING_MIGRATION_PHASE_STAGES: Record<
  BindingMigrationPhase,
  MoneyAccountMigrationStage
> = {
  afterLink: 'runAfterLinkMigrators',
  beforeFundsTransfer: 'runBeforeFundsTransferMigrators',
  afterDone: 'runAfterDoneMigrators',
};

const RETRYABLE_FUNDS_TRANSFER_ERROR_CODES = [
  'MIGRATION_STEPS_INCOMPLETE',
  'MIGRATION_TRANSFER_CONFLICT',
];

export type AddressRegistration = {
  isRegistered: boolean;
};

export type MoneyAccountLifecycleControllerState = {
  moneyAccounts: {
    [moneyAccountAddress: string]: MoneyAccountLifecycle;
  };
  addressRegistrations: {
    [address: string]: AddressRegistration;
  };
  /**
   * The monitoring retirement of each previous address of the Money Account
   * identity, keyed by lowercased address, including when the migration away
   * from it completed. An address is absent until CHOMP has scheduled its
   * retirement.
   */
  addressRetirements: {
    [address: string]: AddressMonitoringRetirement;
  };
  bindingMigrations: BindingMigrationsState | null;
  diagnostics: MoneyAccountLifecycleDiagnostics;
};

const moneyAccountLifecycleControllerMetadata = {
  moneyAccounts: {
    includeInDebugSnapshot: false,
    includeInStateLogs: true,
    persist: true,
    usedInUi: true,
  },
  addressRegistrations: {
    includeInDebugSnapshot: false,
    includeInStateLogs: true,
    persist: true,
    usedInUi: false,
  },
  addressRetirements: {
    includeInDebugSnapshot: false,
    includeInStateLogs: true,
    persist: true,
    usedInUi: true,
  },
  bindingMigrations: {
    includeInDebugSnapshot: false,
    includeInStateLogs: true,
    persist: false,
    usedInUi: true,
  },
  diagnostics: {
    includeInDebugSnapshot: false,
    includeInStateLogs: true,
    persist: true,
    usedInUi: false,
  },
} satisfies StateMetadata<MoneyAccountLifecycleControllerState>;

export function getDefaultMoneyAccountLifecycleControllerState(): MoneyAccountLifecycleControllerState {
  return {
    moneyAccounts: {},
    addressRegistrations: {},
    addressRetirements: {},
    bindingMigrations: null,
    diagnostics: getDefaultMoneyAccountLifecycleDiagnostics(),
  };
}

const MESSENGER_EXPOSED_METHODS = [
  'init',
  'getMoneyAccountIdentity',
  'refresh',
  'upgradeMoneyAccount',
  'startMigration',
  'clearState',
  'registerBindingMigrator',
] as const;

export type MoneyAccountIdentity = Pick<
  DerivedIdentity,
  'currentAddress' | 'previousAddresses' | 'status'
> & {
  /**
   * The monitoring retirement of each previous address, keyed by lowercased
   * address, including when the migration away from it completed. A previous
   * address is absent until CHOMP has scheduled its retirement.
   */
  retirements: Record<Hex, AddressMonitoringRetirement>;
};

export type MoneyAccountLifecycleControllerGetStateAction =
  ControllerGetStateAction<
    typeof CONTROLLER_NAME,
    MoneyAccountLifecycleControllerState
  >;

export type MoneyAccountLifecycleControllerActions =
  | MoneyAccountLifecycleControllerGetStateAction
  | MoneyAccountLifecycleControllerMethodActions;

type AllowedActions =
  | ChompApiServiceGetDerivedIdentitiesAction
  | ChompApiServiceGetDerivedIdentityByAddressAction
  | ChompApiServiceStartFundsTransferAction
  | KeyringControllerGetStateAction
  | MoneyAccountControllerCreateMoneyAccountAction
  | MoneyAccountControllerGetMoneyAccountAction
  | MoneyAccountControllerSetDefaultMoneyAccountAction
  | MoneyAccountUpgradeControllerRegisterMigrationIntentsAction
  | MoneyAccountUpgradeControllerUpgradeAccountAction
  | MoneyAccountUpgradeControllerUpgradeSuccessorAccountAction
  | RemoteFeatureFlagControllerGetStateAction;

export type MoneyAccountLifecycleControllerStateChangedEvent =
  ControllerStateChangedEvent<
    typeof CONTROLLER_NAME,
    MoneyAccountLifecycleControllerState
  >;

export type MoneyAccountLifecycleControllerEvents =
  MoneyAccountLifecycleControllerStateChangedEvent;

type AllowedEvents =
  | KeyringControllerStateChangeEvent
  | MoneyAccountControllerStateChangeEvent
  | RemoteFeatureFlagControllerStateChangeEvent;

export type MoneyAccountLifecycleControllerMessenger = Messenger<
  typeof CONTROLLER_NAME,
  MoneyAccountLifecycleControllerActions | AllowedActions,
  MoneyAccountLifecycleControllerEvents | AllowedEvents
>;

export type MoneyAccountLifecycleControllerHooks = {
  isEnabled: (remoteFeatureFlags: FeatureFlags) => boolean;
  /**
   * Receives every log entry, including those kept out of the diagnostics
   * history, and those recorded after `clearState` for work started before
   * it, for example to forward them to error monitoring. Entries never contain
   * addresses.
   */
  log?: (entry: MoneyAccountLifecycleLogEntry) => void;
};

type MigrationUnfinished = {
  reason: MoneyAccountMigrationUnfinishedReason;
  error?: unknown;
};

type AddressLookup = {
  address: Hex;
  registrationRole?: Exclude<MoneyAccountAddressRole, 'previousAddress'>;
  recordRetirement: boolean;
};

export class MoneyAccountLifecycleController extends BaseController<
  typeof CONTROLLER_NAME,
  MoneyAccountLifecycleControllerState,
  MoneyAccountLifecycleControllerMessenger
> {
  readonly #isEnabled: MoneyAccountLifecycleControllerHooks['isEnabled'];

  readonly #diagnostics: DiagnosticsRecorder;

  #initialized = false;

  #syncedRemoteFeatureFlags?: FeatureFlags;

  #derivedIdentitiesRequest?: Promise<DerivedIdentitiesResponse>;

  #isFetchingDerivedIdentities = false;

  #derivedIdentities?: DerivedIdentity[];

  readonly #upgradesInFlight = new Map<string, Promise<void>>();

  readonly #addressDetailsRequests = new Map<
    string,
    Promise<AddressIdentityResponse | null>
  >();

  #migrationInFlight?: { promise: Promise<void>; generation: number };

  readonly #bindingMigrators = new Map<string, BindingMigrator>();

  readonly #bindingMigrationResults = new Map<
    string,
    Pick<BindingMigratorState, 'lastResult' | 'lastError'> & {
      migrationId: Hex;
    }
  >();

  readonly #reconcilesInFlight = new Map<string, Promise<unknown>>();

  /**
   * Bumped by `clearState`. Upgrades and migrations capture it when they
   * start and stop once it has moved on, so nothing started before the state
   * was cleared carries on or records anything afterwards.
   */
  #generation = 0;

  #migrationGeneration = 0;

  constructor({
    messenger,
    state,
    hooks,
  }: {
    messenger: MoneyAccountLifecycleControllerMessenger;
    state?: Partial<MoneyAccountLifecycleControllerState>;
    hooks: MoneyAccountLifecycleControllerHooks;
  }) {
    super({
      messenger,
      metadata: moneyAccountLifecycleControllerMetadata,
      name: CONTROLLER_NAME,
      state: {
        ...getDefaultMoneyAccountLifecycleControllerState(),
        ...state,
      },
    });

    this.#isEnabled = hooks.isEnabled;
    this.#diagnostics = new DiagnosticsRecorder({
      getDiagnostics: (): MoneyAccountLifecycleDiagnostics =>
        this.state.diagnostics,
      updateDiagnostics: (recipe): void => {
        this.update((draft) => recipe(draft.diagnostics));
      },
      getGeneration: (): number => this.#generation,
      logHook: hooks.log,
      reportError: (error): void => this.#reportError(error),
    });

    this.messenger.registerMethodActionHandlers(
      this,
      MESSENGER_EXPOSED_METHODS,
    );
  }

  /**
   * Fetches derived identities from CHOMP whenever the feature is enabled and
   * the wallet is unlocked with an HD keyring. Identities are cleared on lock
   * and refetched on unlock, when the remote feature flag values change, or on
   * the next trigger after a failed fetch.
   *
   * After each fetch, and whenever the primary Money Account changes, records
   * whether that account is not in an identity, a valid SFA, migrating to a
   * successor, or a valid MFA, along with its identity. After each fetch, or
   * when the recorded lifecycle changes, looks up whether the Money Account
   * address, and the identity's current address for a valid MFA, are
   * registered with CHOMP, and records the monitoring retirement of each
   * previous address of the identity. For a valid MFA, makes
   * `MoneyAccountController`'s MPC money account its default once that
   * account exists and matches the identity's current address; it never
   * creates the MPC money account.
   * Never upgrades the Money Account itself; clients do so through
   * `upgradeMoneyAccount`.
   */
  init(): void {
    if (this.#initialized) {
      return;
    }
    this.#initialized = true;

    this.messenger.subscribe(
      'KeyringController:stateChange',
      (isReady) => {
        if (!isReady) {
          this.#sync();
          return;
        }
        // KeyringController publishes `stateChange` before `unlock`, and
        // AuthenticationController only unlocks on `unlock`, so fetching now
        // fails for want of a bearer token. Both are published in the same
        // synchronous turn, so a microtask runs after every unlock listener.
        queueMicrotask(() => this.#sync());
      },
      isWalletReady,
    );
    this.messenger.subscribe('RemoteFeatureFlagController:stateChange', () =>
      this.#sync(),
    );
    this.messenger.subscribe('MoneyAccountController:stateChange', () =>
      this.#updateMoneyAccountLifecycle({ isRehydrating: false }),
    );
    this.#sync();
  }

  /**
   * Projects the identity of the primary Money Account from the recorded
   * lifecycle, so consumers can read balances across every address in its
   * chain. `currentAddress` is authoritative: while migrating it is still the
   * old address.
   *
   * A Money Account that is not in an identity has not been registered with
   * CHOMP yet, so it is projected as its own identity with status `NONE`.
   *
   * @returns The identity's current address, previous addresses, status, and
   * the recorded monitoring retirement of each previous address, or
   * `undefined` when there is no Money Account or no lifecycle has been
   * recorded for it yet.
   */
  getMoneyAccountIdentity(): MoneyAccountIdentity | undefined {
    const moneyAccount = this.messenger.call(
      'MoneyAccountController:getMoneyAccount',
      { type: 'mnemonic' },
    );
    if (!moneyAccount) {
      return undefined;
    }

    const moneyAccountKey = moneyAccount.address.toLowerCase() as Hex;
    const lifecycle = this.state.moneyAccounts[moneyAccountKey];
    if (!lifecycle) {
      return undefined;
    }

    if (lifecycle.type === 'notInIdentity') {
      return {
        currentAddress: moneyAccountKey,
        previousAddresses: [],
        status: 'NONE',
        retirements: {},
      };
    }

    const { currentAddress, previousAddresses, status } = lifecycle.identity;
    const retirements: Record<Hex, AddressMonitoringRetirement> = {};
    for (const previousAddress of previousAddresses) {
      const addressKey = previousAddress.toLowerCase() as Hex;
      const retirement = this.state.addressRetirements[addressKey];
      if (retirement) {
        retirements[addressKey] = retirement;
      }
    }
    return { currentAddress, previousAddresses, status, retirements };
  }

  /**
   * Refetches derived identities from CHOMP and re-records the Money Account
   * lifecycle, registration statuses, and previous address retirements. CHOMP cannot push updates, so clients
   * call this to pick up changes made elsewhere, such as another device
   * migrating the Money Account to MFA (for example, when a screen gains focus).
   * Joins a fetch already in flight instead of starting another.
   *
   * @returns A promise that resolves once the latest fetch has been recorded,
   * or straight away when the feature is disabled or the wallet is not ready.
   * @throws The error from fetching identities, unchanged.
   */
  async refresh(): Promise<void> {
    if (!this.#isReady()) {
      return;
    }

    if (!this.#isFetchingDerivedIdentities) {
      this.#fetchDerivedIdentities();
    }
    await this.#waitForLatestDerivedIdentities();
  }

  /**
   * Triggers the Money Account upgrade process for the primary Money Account,
   * including its EIP-7702 upgrade, through `MoneyAccountUpgradeController`.
   * Only a Money Account that is not in an identity or is a valid SFA is
   * upgraded, judged from the latest identity fetch, and never while a
   * migration is in flight. Makes a single attempt;
   * clients decide when to call it and how to retry. Concurrent calls share the
   * attempt in flight. After upgrading, refetches identities so the recorded
   * lifecycle reflects the upgrade.
   *
   * @returns A promise that resolves once the attempt completes, or straight
   * away when the feature is disabled, the wallet is not ready, a migration is
   * in flight, or the Money Account cannot be upgraded.
   * @throws When there is no Money Account, or the error from fetching
   * identities before upgrading or from the upgrade, unchanged.
   */
  async upgradeMoneyAccount(): Promise<void> {
    const { remoteFeatureFlags } = this.messenger.call(
      'RemoteFeatureFlagController:getState',
    );
    if (!this.#isEnabled(remoteFeatureFlags)) {
      return;
    }

    const diagnostics = this.#diagnostics.trackUpgrade();
    if (this.#migrationInFlight) {
      diagnostics.skipped('migrationInFlight');
      return;
    }
    if (!isWalletReady(this.messenger.call('KeyringController:getState'))) {
      diagnostics.skipped('walletNotReady');
      return;
    }

    const moneyAccount = this.messenger.call(
      'MoneyAccountController:getMoneyAccount',
      { type: 'mnemonic' },
    );
    if (!moneyAccount) {
      const error = new MoneyAccountLifecycleError(
        MoneyAccountLifecycleErrorCode.NoMoneyAccount,
        'No Money Account to upgrade',
      );
      diagnostics.failed(error);
      throw error;
    }

    const moneyAccountKey = moneyAccount.address.toLowerCase();
    const upgradeInFlight = this.#upgradesInFlight.get(moneyAccountKey);
    if (upgradeInFlight) {
      return upgradeInFlight;
    }

    const upgrade = this.#upgradeMoneyAccount(
      moneyAccount.address as Hex,
      diagnostics,
    ).finally(() => {
      if (this.#upgradesInFlight.get(moneyAccountKey) === upgrade) {
        this.#upgradesInFlight.delete(moneyAccountKey);
      }
    });
    this.#upgradesInFlight.set(moneyAccountKey, upgrade);
    return upgrade;
  }

  async #upgradeMoneyAccount(
    moneyAccountAddress: Hex,
    diagnostics: UpgradeDiagnostics,
  ): Promise<void> {
    const generation = this.#generation;
    try {
      await this.#waitForLatestDerivedIdentities();
    } catch (error) {
      diagnostics.failed(error);
      throw error;
    }
    if (!this.#isCurrent(generation)) {
      diagnostics.skipped('unavailableAfterIdentitiesFetch');
      return;
    }

    const lifecycle =
      this.state.moneyAccounts[moneyAccountAddress.toLowerCase()];
    if (lifecycle?.type !== 'sfa' && lifecycle?.type !== 'notInIdentity') {
      diagnostics.skipped('notUpgradable');
      return;
    }

    diagnostics.started(lifecycle.type);
    try {
      await this.messenger.call(
        'MoneyAccountUpgradeController:upgradeAccount',
        moneyAccountAddress,
      );
    } catch (error) {
      diagnostics.failed(error);
      throw error;
    }

    diagnostics.succeeded();
    if (!this.#isCurrent(generation)) {
      return;
    }

    this.#fetchDerivedIdentities();
    await this.#waitForLatestDerivedIdentities().catch(() => undefined);
  }

  async #waitForLatestDerivedIdentities(): Promise<void> {
    if (!this.#derivedIdentitiesRequest) {
      this.#fetchDerivedIdentities();
    }

    let request = this.#derivedIdentitiesRequest;
    while (request) {
      try {
        await request;
      } catch (error) {
        // A failed latest request clears #derivedIdentitiesRequest, which may
        // happen before this resumes, so only a newer request supersedes it.
        if (
          !this.#derivedIdentitiesRequest ||
          this.#derivedIdentitiesRequest === request
        ) {
          throw error;
        }
      }
      request =
        this.#derivedIdentitiesRequest === request
          ? undefined
          : this.#derivedIdentitiesRequest;
    }
  }

  #isReady(
    remoteFeatureFlags: FeatureFlags = this.messenger.call(
      'RemoteFeatureFlagController:getState',
    ).remoteFeatureFlags,
  ): boolean {
    return (
      this.#isEnabled(remoteFeatureFlags) &&
      isWalletReady(this.messenger.call('KeyringController:getState'))
    );
  }

  /**
   * Starts migrating the primary Money Account from its SFA address to a new
   * MFA address, or resumes its migration if one is already in flight. Once
   * it has migrated, only runs the `afterDone` binding migrators, which
   * requires the MPC Money Account of this wallet to be the identity's
   * current address.
   *
   * Reads the profile's identities fresh from CHOMP and records them, then
   * only proceeds when the wallet is still ready and the Money Account is in
   * no other identity. If the Money Account is migrating, and no other
   * identity is, the migration is resumed, but only towards the MPC Money
   * Account of this wallet, which has to sign the successor's steps. That
   * account is restored first when it is missing, as after a reinstall.
   *
   * Otherwise, the Money Account must be a valid SFA and no identity may be
   * migrating. Asks `MoneyAccountController` to create the MPC Money Account,
   * or returns the one an earlier attempt created. Creating it may run the
   * MPC setup, so afterwards the identities are read and checked again, and
   * the MFA address must not be part of any identity. CHOMP itself rejects
   * linking an MFA address that already has active intents.
   *
   * Then, through `MoneyAccountUpgradeController`, links the MFA address as
   * the successor of the Money Account and upgrades it, which starts the
   * migration on CHOMP and freezes the Money Account until it completes, and
   * registers the intents the Money Account signs for the migration. Both
   * only do the work CHOMP reports missing.
   *
   * Finally, asks CHOMP to start moving the funds of the Money Account to the
   * MFA address. From then on, the migration can no longer be cancelled.
   * CHOMP refuses while a step is missing, for example while the MFA address
   * is not yet monitored, or when a concurrent request conflicts, so the
   * request is retried once after a short delay. If that fails too, calling
   * this again starts the transfer.
   *
   * Identities are then refetched, so the recorded lifecycle becomes
   * `migrating`, even when any of these steps fails.
   *
   * Registered binding migrators run once the successor is linked
   * (`afterLink`) and before the funds transfer starts
   * (`beforeFundsTransfer`), until CHOMP has started the funds transfer:
   * from then on those phases have passed, and their migrators are never run
   * again, even when the migration resumes. When `afterDone` migrators are
   * registered, this then waits up to a minute for CHOMP to finish moving the
   * funds and runs them. If the funds have not moved by then, or their
   * transfer failed, this resolves without running them; calling this again
   * once the migration has finished runs them. Once this call has started the
   * funds transfer, which can't be undone, it resolves whatever happens while
   * waiting or running the `afterDone` migrators: their outcome is recorded
   * in `bindingMigrations`.
   *
   * Only one migration runs at a time. A call made while one is in flight
   * joins it instead of starting another: it gets the same promise, so it
   * resolves or rejects with that migration's outcome. A call made after it
   * settles starts a new run. After `clearState`, a call waits for the
   * migration that was in flight to stop, without taking on its outcome, and
   * then starts a new run.
   *
   * @returns A promise that resolves once the migration run, started by this
   * call or joined by it, completes.
   * @throws If a Money Account upgrade is in flight, the checks fail, the
   * wallet stops being ready part way, or linking the successor, registering
   * the intents or starting the funds transfer fails. A
   * `BindingMigrationRefusedError`, before anything is created or linked, if
   * a binding migrator's `checkBeforeLink` refuses a migration this call
   * would start. A `BindingMigrationIncompleteError` once every binding
   * migrator of a phase has run, if any of them is pending or blocked, except
   * for the `afterDone` migrators run after this call started the funds
   * transfer.
   */
  async startMigration(): Promise<void> {
    const inFlight = this.#migrationInFlight;
    if (inFlight?.generation === this.#generation) {
      return await inFlight.promise;
    }
    if (inFlight) {
      await inFlight.promise.catch(() => undefined);
      return await this.startMigration();
    }

    if (this.#upgradesInFlight.size > 0) {
      const error = new MoneyAccountLifecycleError(
        MoneyAccountLifecycleErrorCode.UpgradeInProgress,
        'A Money Account upgrade is in progress',
      );
      this.#diagnostics.migrationRejected(error);
      throw error;
    }

    // Set before the migration runs, because recording its start publishes a
    // state change, and a subscriber calling this must join it.
    const { promise, resolve, reject } = createDeferredPromise();
    this.#migrationInFlight = { promise, generation: this.#generation };
    this.#runMigration()
      .finally(() => {
        this.#migrationInFlight = undefined;
      })
      .then(resolve)
      .catch(reject);
    return await promise;
  }

  async #runMigration(): Promise<void> {
    this.#diagnostics.migrationStarted();
    let unfinished: MigrationUnfinished | undefined;
    try {
      unfinished = await this.#startMigration();
    } catch (error) {
      this.#diagnostics.migrationFailed(error);
      throw error;
    }
    if (unfinished) {
      this.#diagnostics.migrationUnfinished(
        unfinished.reason,
        unfinished.error,
      );
    } else {
      this.#diagnostics.migrationSucceeded();
    }
  }

  /**
   * Clears all recorded lifecycles, address registrations, address
   * retirements, and diagnostics, for example when the wallet is reset, then
   * records in the diagnostics history that the state was cleared. Also
   * discards the derived identities and any identity, registration status, or
   * retirement request in flight, so nothing from the previous wallet is
   * recorded afterwards, and the next sync fetches identities again. An
   * upgrade in flight stops without refetching identities, and a migration in
   * flight throws before its next step.
   */
  clearState(): void {
    const upgradeWasInFlight = this.#upgradesInFlight.size > 0;
    const migrationWasInFlight =
      this.#migrationInFlight?.generation === this.#generation;
    this.#generation += 1;
    this.#upgradesInFlight.clear();
    this.#syncedRemoteFeatureFlags = undefined;
    this.#derivedIdentitiesRequest = undefined;
    this.#isFetchingDerivedIdentities = false;
    this.#derivedIdentities = undefined;
    this.#addressDetailsRequests.clear();
    this.#bindingMigrationResults.clear();

    this.update(() => getDefaultMoneyAccountLifecycleControllerState());
    this.#diagnostics.stateCleared({
      upgradeWasInFlight,
      migrationWasInFlight,
    });
  }

  /**
   * Registers a migrator that moves an integration bound to the Money Account
   * address, such as a deposit destination, to the MPC Money Account when the
   * Money Account migrates. `startMigration` runs it in its phase, in
   * registration order. A migrator is never run once its phase has passed,
   * including when it is registered after that: owners must roll out a
   * migrator before the migrations it has to cover reach its phase.
   *
   * While the Money Account is migrating or migrated, and this wallet can
   * drive that migration, its status from `getStatus` is recorded in
   * `bindingMigrations`, now, after each identity fetch, and after each of
   * its runs. Register migrators when the client starts, before it can call
   * `startMigration`.
   *
   * Registering a migrator with the id of one already registered does
   * nothing, so the first one registered keeps running.
   *
   * @param migrator - The binding migrator. It holds functions, so it can
   * only be passed within the same process.
   * @throws If the migrator is invalid.
   */
  registerBindingMigrator(migrator: BindingMigrator): void {
    assertValidBindingMigrator(migrator);
    if (this.#bindingMigrators.has(migrator.id)) {
      return;
    }
    this.#bindingMigrators.set(migrator.id, migrator);

    try {
      const moneyAccount = this.messenger.call(
        'MoneyAccountController:getMoneyAccount',
        { type: 'mnemonic' },
      );
      if (moneyAccount && this.#isReady()) {
        this.#recordBindingMigratorStatuses(moneyAccount.address);
      }
    } catch (error) {
      this.#reportError(error);
    }
  }

  #recordBindingMigratorStatuses(moneyAccountAddress: string): void {
    const context =
      this.#bindingMigrators.size > 0
        ? this.#getBindingMigrationContext(moneyAccountAddress)
        : undefined;
    this.#setBindingMigrations(
      context ? this.#buildBindingMigrations(context) : null,
    );
  }

  #buildBindingMigrations(
    context: BindingMigrationContext,
  ): BindingMigrationsState {
    const migrators: BindingMigrationsState['migrators'] = {};
    for (const migrator of this.#bindingMigrators.values()) {
      const previous = this.#bindingMigrationResults.get(migrator.id);
      const isSameMigration = previous?.migrationId === context.migrationId;
      migrators[migrator.id] = {
        phase: migrator.phase,
        ...this.#getBindingMigratorStatus(migrator, context),
        lastResult: isSameMigration ? previous.lastResult : null,
        lastError: isSameMigration ? previous.lastError : null,
      };
    }
    return {
      migrationId: context.migrationId,
      previousAddress: context.previousAddress,
      currentAddress: context.currentAddress,
      migrators,
    };
  }

  #getBindingMigratorStatus(
    migrator: BindingMigrator,
    context: BindingMigrationContext,
  ): Pick<BindingMigratorState, 'status' | 'details'> {
    try {
      const status = sanitizeBindingMigratorStatus(migrator.getStatus(context));
      if (status) {
        return status;
      }
      this.#reportError(
        new Error(
          `Binding migrator '${migrator.id}' returned an invalid status`,
        ),
      );
    } catch (error) {
      this.#reportError(error);
    }
    return { status: 'unknown', details: null };
  }

  #setBindingMigrations(
    bindingMigrations: MoneyAccountLifecycleControllerState['bindingMigrations'],
  ): void {
    if (deepEqual(this.state.bindingMigrations, bindingMigrations)) {
      return;
    }
    this.update((state) => {
      state.bindingMigrations = bindingMigrations;
    });
  }

  /**
   * The context of the migration this wallet can drive, if any. A migrating
   * Money Account can be resumed when its MPC Money Account is missing, as
   * `startMigration` restores it, but not towards another wallet's MPC Money
   * Account. The `afterDone` migrators of a migrated Money Account only run
   * when this wallet holds the MPC Money Account it migrated to.
   *
   * @param moneyAccountAddress - The address of the Money Account.
   * @returns The context, or `undefined` when there is none.
   */
  #getBindingMigrationContext(
    moneyAccountAddress: string,
  ): BindingMigrationContext | undefined {
    const lifecycle =
      this.state.moneyAccounts[moneyAccountAddress.toLowerCase()];
    if (lifecycle?.type !== 'migrating' && lifecycle?.type !== 'mfa') {
      return undefined;
    }

    const mpcAddress = this.messenger
      .call('MoneyAccountController:getMoneyAccount', { type: 'mpc' })
      ?.address.toLowerCase();
    if (lifecycle.type === 'migrating') {
      const { migration } = lifecycle.identity;
      const migratingCount =
        this.#derivedIdentities?.filter(isMigrating).length ?? 0;
      if (
        !migration ||
        migratingCount > 1 ||
        migration.from.toLowerCase() !== moneyAccountAddress.toLowerCase() ||
        (mpcAddress !== undefined && mpcAddress !== migration.to.toLowerCase())
      ) {
        return undefined;
      }
      return buildBindingMigrationContext(
        migration.from,
        migration.to,
        'MIGRATING',
        migration,
      );
    }
    if (mpcAddress !== lifecycle.identity.currentAddress.toLowerCase()) {
      return undefined;
    }
    return buildBindingMigrationContext(
      moneyAccountAddress,
      lifecycle.identity.currentAddress,
      'DONE',
    );
  }

  async #startMigration(): Promise<MigrationUnfinished | undefined> {
    this.#migrationGeneration = this.#generation;
    this.#assertReadyToMigrate();

    const moneyAccount = this.messenger.call(
      'MoneyAccountController:getMoneyAccount',
      { type: 'mnemonic' },
    );
    if (!moneyAccount) {
      throw new MoneyAccountLifecycleError(
        MoneyAccountLifecycleErrorCode.NoMoneyAccount,
        'There is no Money Account to migrate',
      );
    }
    const moneyAccountAddress = moneyAccount.address as Hex;

    const { lifecycle, migration } =
      await this.#fetchMigratableIdentities(moneyAccountAddress);
    if (lifecycle.type === 'mfa') {
      await this.#runAfterDoneMigrators(
        moneyAccountAddress,
        lifecycle.identity,
      );
      return undefined;
    }

    if (!migration) {
      await this.#checkBindingMigratorsBeforeLink(moneyAccountAddress);
    }
    const successorAddress = migration
      ? await this.#getResumableSuccessor(migration)
      : await this.#createSuccessor(moneyAccountAddress);
    const context = buildBindingMigrationContext(
      moneyAccountAddress,
      successorAddress,
      'MIGRATING',
      migration,
    );
    const runnablePhases = getRunnableBindingMigrationPhases(lifecycle);

    try {
      this.#diagnostics.migrationStageStarted('linkSuccessor');
      await this.messenger.call(
        'MoneyAccountUpgradeController:upgradeSuccessorAccount',
        successorAddress,
        moneyAccountAddress,
      );
      await this.#runBindingMigrationPhase(
        'afterLink',
        context,
        runnablePhases,
      );
      this.#diagnostics.migrationStageStarted('registerIntents');
      await this.messenger.call(
        'MoneyAccountUpgradeController:registerMigrationIntents',
        moneyAccountAddress,
        successorAddress,
      );
      await this.#runBindingMigrationPhase(
        'beforeFundsTransfer',
        context,
        runnablePhases,
      );
      this.#diagnostics.migrationStageStarted('startFundsTransfer');
      await this.#startFundsTransfer(moneyAccountAddress);
    } finally {
      if (this.#isCurrent(this.#migrationGeneration)) {
        this.#fetchDerivedIdentities();
        await this.#waitForLatestDerivedIdentities().catch(() => undefined);
      }
    }

    if (!this.#hasBindingMigrators('afterDone')) {
      return undefined;
    }
    try {
      return await this.#finishMigration(moneyAccountAddress);
    } catch (error) {
      if (
        !(error instanceof BindingMigrationIncompleteError) &&
        this.#isCurrent(this.#migrationGeneration)
      ) {
        this.#reportError(error);
      }
      return { reason: 'afterDoneFailed', error };
    }
  }

  /**
   * Waits for CHOMP to finish moving the funds, then runs the `afterDone`
   * migrators. The migration can no longer be cancelled by then, so
   * `#startMigration` does not let this fail it: the outcome of the
   * migrators is recorded in `bindingMigrations`.
   *
   * @param moneyAccountAddress - The address of the Money Account.
   * @returns Why the migration is unfinished, if it is.
   */
  async #finishMigration(
    moneyAccountAddress: Hex,
  ): Promise<MigrationUnfinished | undefined> {
    this.#diagnostics.migrationStageStarted('waitForMigrationDone');
    const migratedIdentity =
      await this.#waitForMigrationDone(moneyAccountAddress);
    if (typeof migratedIdentity === 'string') {
      return { reason: migratedIdentity };
    }

    this.#assertReadyToMigrate();
    this.#fetchDerivedIdentities();
    await this.#waitForLatestDerivedIdentities().catch(() => undefined);
    await this.#runAfterDoneMigrators(moneyAccountAddress, migratedIdentity);
    return undefined;
  }

  /**
   * Polls CHOMP until the identity of the Money Account is `DONE`. Counts the
   * time it has waited rather than reading the clock, so a clock change
   * cannot extend the wait.
   *
   * @param moneyAccountAddress - The address of the Money Account.
   * @returns The identity once it is `DONE`, or why it is not: it is not
   * `DONE` within the time limit, its funds transfer failed, or the wallet
   * stops being ready.
   */
  async #waitForMigrationDone(
    moneyAccountAddress: Hex,
  ): Promise<
    | DerivedIdentity
    | Exclude<MoneyAccountMigrationUnfinishedReason, 'afterDoneFailed'>
  > {
    let waited = 0;
    let delay = MIGRATION_DONE_FIRST_CHECK_DELAY_MS;
    while (waited < MIGRATION_DONE_TIMEOUT_MS) {
      const wait = Math.min(delay, MIGRATION_DONE_TIMEOUT_MS - waited);
      await sleep(wait);
      waited += wait;
      if (!this.#isCurrent(this.#migrationGeneration)) {
        return 'walletNotReady';
      }
      try {
        const response = await this.messenger.call(
          'ChompApiService:getDerivedIdentityByAddress',
          moneyAccountAddress,
        );
        if (response?.identity.status === 'DONE') {
          return response.identity;
        }
        const migration = response?.identity.migration;
        if (
          migration?.transfer?.status === 'FAILED' ||
          migration?.premiumTransfer?.status === 'FAILED'
        ) {
          return 'fundsTransferFailed';
        }
      } catch (error) {
        this.#reportError(error);
      }
      delay = Math.min(delay * 2, MIGRATION_DONE_MAX_CHECK_DELAY_MS);
    }
    return 'migrationDoneTimedOut';
  }

  async #runAfterDoneMigrators(
    moneyAccountAddress: Hex,
    identity: DerivedIdentity,
  ): Promise<void> {
    if (!this.#hasBindingMigrators('afterDone')) {
      return;
    }

    const mpcMoneyAccount = this.messenger.call(
      'MoneyAccountController:getMoneyAccount',
      { type: 'mpc' },
    );
    if (
      mpcMoneyAccount?.address.toLowerCase() !==
      identity.currentAddress.toLowerCase()
    ) {
      throw new MoneyAccountLifecycleError(
        MoneyAccountLifecycleErrorCode.SuccessorMismatch,
        'The Money Account has migrated to an address that is not the MPC Money Account of this wallet',
      );
    }

    await this.#runBindingMigrationPhase(
      'afterDone',
      buildBindingMigrationContext(
        moneyAccountAddress,
        identity.currentAddress,
        'DONE',
      ),
    );
  }

  /**
   * Runs the `checkBeforeLink` of every registered migrator, whatever its
   * phase, in registration order, before anything is created or linked.
   *
   * @param moneyAccountAddress - The address of the Money Account.
   * @throws A `BindingMigrationRefusedError` once every migrator has been
   * checked, if any of them refused.
   */
  async #checkBindingMigratorsBeforeLink(
    moneyAccountAddress: Hex,
  ): Promise<void> {
    const context = {
      previousAddress: moneyAccountAddress.toLowerCase() as Hex,
    };
    const refusals: BindingMigrationRefusal[] = [];
    let checked = false;
    for (const migrator of this.#bindingMigrators.values()) {
      if (!migrator.checkBeforeLink) {
        continue;
      }
      if (!checked) {
        checked = true;
        this.#diagnostics.migrationStageStarted('checkBindingMigrators');
      }
      const reason = await this.#checkBindingMigratorBeforeLink(
        migrator,
        context,
      );
      this.#assertReadyToMigrate();
      if (reason !== undefined) {
        refusals.push({ migratorId: migrator.id, reason });
      }
    }
    if (refusals.length > 0) {
      throw new BindingMigrationRefusedError(refusals);
    }
  }

  /**
   * @param migrator - The binding migrator.
   * @param context - The check context.
   * @returns Why the migrator refused the migration, or `undefined` when it
   * allowed it. A check that throws, times out or returns an invalid result
   * refuses, and is reported.
   */
  async #checkBindingMigratorBeforeLink(
    migrator: BindingMigrator,
    context: BindingMigrationCheckContext,
  ): Promise<string | undefined> {
    const timeoutMs = migrator.timeoutMs ?? DEFAULT_BINDING_MIGRATOR_TIMEOUT_MS;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    try {
      const outcome = await Promise.race([
        (async (): Promise<unknown> =>
          await migrator.checkBeforeLink?.(context))(),
        new Promise<typeof TIMED_OUT>((resolve) => {
          timeoutId = setTimeout(() => resolve(TIMED_OUT), timeoutMs);
        }),
      ]);
      if (outcome === TIMED_OUT) {
        this.#reportError(
          new Error(
            `Binding migrator '${migrator.id}' timed out after ${timeoutMs} ms checking before linking`,
          ),
        );
        return `Timed out after ${timeoutMs} ms`;
      }
      const result = sanitizeBindingMigrationCheckResult(outcome);
      if (!result) {
        this.#reportError(
          new Error(
            `Binding migrator '${migrator.id}' returned an invalid check result`,
          ),
        );
        return 'Invalid result';
      }
      return result.status === 'refused' ? result.reason : undefined;
    } catch (error) {
      this.#reportError(error);
      return getSafeErrorMessage(error);
    } finally {
      clearTimeout(timeoutId);
    }
  }

  #hasBindingMigrators(phase: BindingMigrationPhase): boolean {
    return [...this.#bindingMigrators.values()].some(
      (migrator) => migrator.phase === phase,
    );
  }

  async #runBindingMigrationPhase(
    phase: BindingMigrationPhase,
    context: BindingMigrationContext,
    runnablePhases: readonly BindingMigrationPhase[] = BINDING_MIGRATION_PHASES,
  ): Promise<void> {
    this.#assertReadyToMigrate();
    if (!runnablePhases.includes(phase)) {
      return;
    }

    const migrators = [...this.#bindingMigrators.values()].filter(
      (migrator) => migrator.phase === phase,
    );
    if (migrators.length > 0) {
      this.#diagnostics.migrationStageStarted(
        BINDING_MIGRATION_PHASE_STAGES[phase],
      );
    }
    const incomplete: IncompleteBindingMigration[] = [];
    for (const migrator of migrators) {
      const { result, error } = await this.#reconcileBindingMigrator(
        migrator,
        context,
      );
      this.#assertReadyToMigrate();

      this.#bindingMigrationResults.set(migrator.id, {
        migrationId: context.migrationId,
        lastResult: result,
        lastError: error ?? null,
      });
      this.#setBindingMigrations(this.#buildBindingMigrations(context));

      if (result.status === 'pending' || result.status === 'blocked') {
        incomplete.push({ migratorId: migrator.id, result });
      }
    }

    if (incomplete.length > 0) {
      throw new BindingMigrationIncompleteError(phase, incomplete);
    }
  }

  async #reconcileBindingMigrator(
    migrator: BindingMigrator,
    context: BindingMigrationContext,
  ): Promise<BindingMigratorOutcome> {
    const timeoutMs = migrator.timeoutMs ?? DEFAULT_BINDING_MIGRATOR_TIMEOUT_MS;
    const settled = this.#reconcile(migrator, context)
      .then((outcome) => this.#toBindingMigratorOutcome(migrator, outcome))
      .catch((error: unknown): BindingMigratorOutcome => {
        this.#reportError(error);
        const message = getSafeErrorMessage(error);
        return {
          result: { status: 'pending', reason: message },
          error: message,
        };
      });

    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    try {
      const outcome = await Promise.race([
        settled,
        new Promise<typeof TIMED_OUT>((resolve) => {
          timeoutId = setTimeout(() => resolve(TIMED_OUT), timeoutMs);
        }),
      ]);
      if (outcome !== TIMED_OUT) {
        return outcome;
      }

      const reason = `Timed out after ${timeoutMs} ms`;
      this.#reportError(
        new Error(
          `Binding migrator '${migrator.id}' timed out after ${timeoutMs} ms`,
        ),
      );
      const timedOut: BindingMigratorOutcome = {
        result: { status: 'pending', reason },
        error: reason,
      };
      this.#recordLateOutcome(migrator, context, timedOut.result, settled);
      return timedOut;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  #toBindingMigratorOutcome(
    migrator: BindingMigrator,
    outcome: unknown,
  ): BindingMigratorOutcome {
    const result = sanitizeBindingMigrationResult(outcome);
    if (!result) {
      const reason = 'Invalid result';
      this.#reportError(
        new Error(
          `Binding migrator '${migrator.id}' returned an invalid result`,
        ),
      );
      return { result: { status: 'pending', reason }, error: reason };
    }
    if (result.status === 'blocked') {
      this.#reportError(
        new Error(
          `Binding migrator '${migrator.id}' is blocked: ${result.reason}`,
        ),
      );
    }
    return { result };
  }

  /**
   * Records what a migrator's `reconcile` settles with after it timed out,
   * so `bindingMigrations` does not wait for the next identity fetch. Only
   * while the timed out result is still the one recorded for it, so neither
   * a newer run nor a lock or `clearState` since is overwritten.
   *
   * @param migrator - The binding migrator.
   * @param context - The migration context it ran with.
   * @param timedOutResult - The result recorded when it timed out.
   * @param settled - What its `reconcile` settles with.
   */
  #recordLateOutcome(
    migrator: BindingMigrator,
    context: BindingMigrationContext,
    timedOutResult: BindingMigrationResult,
    settled: Promise<BindingMigratorOutcome>,
  ): void {
    const generation = this.#generation;
    settled
      .then(({ result, error }) => {
        if (
          !this.#isCurrent(generation) ||
          this.#bindingMigrationResults.get(migrator.id)?.lastResult !==
            timedOutResult
        ) {
          return;
        }
        this.#bindingMigrationResults.set(migrator.id, {
          migrationId: context.migrationId,
          lastResult: result,
          lastError: error ?? null,
        });
        this.#recordBindingMigratorStatuses(context.previousAddress);
      })
      .catch((error: unknown) => this.#reportError(error));
  }

  /**
   * Calls `reconcile`, unless an earlier call for the same migration is still
   * running, for example after it timed out, in which case this waits for
   * that call rather than overlapping it.
   *
   * @param migrator - The binding migrator.
   * @param context - The migration context.
   * @returns What `reconcile` resolved with.
   */
  async #reconcile(
    migrator: BindingMigrator,
    context: BindingMigrationContext,
  ): Promise<unknown> {
    const key = `${migrator.id}:${context.migrationId}`;
    const inFlight = this.#reconcilesInFlight.get(key);
    if (inFlight) {
      return await inFlight;
    }

    const reconciling = (async (): Promise<unknown> =>
      await migrator.reconcile(context))();
    this.#reconcilesInFlight.set(key, reconciling);
    const forget = (): void => {
      this.#reconcilesInFlight.delete(key);
    };
    reconciling.finally(forget).catch(() => undefined);
    return await reconciling;
  }

  async #startFundsTransfer(moneyAccountAddress: Hex): Promise<void> {
    try {
      await this.messenger.call(
        'ChompApiService:startFundsTransfer',
        moneyAccountAddress,
      );
    } catch (error) {
      if (
        !(error instanceof ChompApiError) ||
        !RETRYABLE_FUNDS_TRANSFER_ERROR_CODES.includes(error.code ?? '')
      ) {
        throw error;
      }
      this.#diagnostics.fundsTransferRetried(error);
      await sleep(FUNDS_TRANSFER_RETRY_DELAY_MS);
      this.#assertReadyToMigrate();
      await this.messenger.call(
        'ChompApiService:startFundsTransfer',
        moneyAccountAddress,
      );
    }
  }

  #assertReadyToMigrate(): void {
    if (this.#migrationGeneration !== this.#generation) {
      throw new MoneyAccountLifecycleError(
        MoneyAccountLifecycleErrorCode.StateCleared,
        'Money Account migration was interrupted because the state was cleared',
      );
    }
    if (!this.#isReady()) {
      throw new MoneyAccountLifecycleError(
        MoneyAccountLifecycleErrorCode.MigrationNotAvailable,
        'Money Account migration is not available',
      );
    }
  }

  #isCurrent(generation: number): boolean {
    return generation === this.#generation && this.#isReady();
  }

  async #fetchMigratableIdentities(moneyAccountAddress: Hex): Promise<{
    identities: DerivedIdentity[];
    lifecycle: MoneyAccountLifecycle;
    migration: DerivedIdentityMigration | null;
  }> {
    this.#fetchDerivedIdentities();
    await this.#waitForLatestDerivedIdentities();
    const identities = this.#derivedIdentities;
    if (!this.#isReady() || !identities) {
      throw new MoneyAccountLifecycleError(
        MoneyAccountLifecycleErrorCode.MigrationNotAvailable,
        'Money Account migration is not available',
      );
    }

    if (countIdentityAddresses(moneyAccountAddress, identities) > 1) {
      throw new MoneyAccountLifecycleError(
        MoneyAccountLifecycleErrorCode.MultipleIdentities,
        'The Money Account belongs to more than one identity',
      );
    }

    const lifecycle = getMoneyAccountLifecycle(moneyAccountAddress, identities);
    if (lifecycle.type === 'mfa') {
      return { identities, lifecycle, migration: null };
    }

    const migratingCount = identities.filter(isMigrating).length;
    if (lifecycle.type === 'migrating' && migratingCount === 1) {
      const { migration } = lifecycle.identity;
      if (migration?.from.toLowerCase() !== moneyAccountAddress.toLowerCase()) {
        throw new MoneyAccountLifecycleError(
          MoneyAccountLifecycleErrorCode.MigrationNotResumable,
          'The migration of the Money Account cannot be resumed',
        );
      }
      return { identities, lifecycle, migration };
    }

    if (migratingCount > 0) {
      throw new MoneyAccountLifecycleError(
        MoneyAccountLifecycleErrorCode.IdentityAlreadyMigrating,
        'A Money Account identity is already migrating',
      );
    }

    if (lifecycle.type !== 'sfa') {
      throw notMigratableError(lifecycle);
    }

    return { identities, lifecycle, migration: null };
  }

  async #getResumableSuccessor(
    migration: DerivedIdentityMigration,
  ): Promise<Hex> {
    this.#diagnostics.migrationStageStarted('restoreSuccessor');
    const mpcMoneyAccount = await this.messenger.call(
      'MoneyAccountController:createMoneyAccount',
      { type: 'mpc' },
    );
    this.#assertReadyToMigrate();
    if (mpcMoneyAccount.address.toLowerCase() !== migration.to.toLowerCase()) {
      throw new MoneyAccountLifecycleError(
        MoneyAccountLifecycleErrorCode.SuccessorMismatch,
        'The Money Account is migrating to an address that is not the MPC Money Account of this wallet',
      );
    }
    return mpcMoneyAccount.address as Hex;
  }

  async #createSuccessor(moneyAccountAddress: Hex): Promise<Hex> {
    this.#diagnostics.migrationStageStarted('createSuccessor');
    const mpcMoneyAccount = await this.messenger.call(
      'MoneyAccountController:createMoneyAccount',
      { type: 'mpc' },
    );
    const mfaAddress = mpcMoneyAccount.address as Hex;
    const { identities, lifecycle, migration } =
      await this.#fetchMigratableIdentities(moneyAccountAddress);
    if (migration) {
      throw new MoneyAccountLifecycleError(
        MoneyAccountLifecycleErrorCode.IdentityAlreadyMigrating,
        'A Money Account identity is already migrating',
      );
    }
    if (lifecycle.type !== 'sfa') {
      throw notMigratableError(lifecycle);
    }
    this.#assertFreshForChomp(mfaAddress, identities);
    this.#assertReadyToMigrate();
    return mfaAddress;
  }

  #assertFreshForChomp(mfaAddress: Hex, identities: DerivedIdentity[]): void {
    if (countIdentityAddresses(mfaAddress, identities) > 0) {
      throw new MoneyAccountLifecycleError(
        MoneyAccountLifecycleErrorCode.SuccessorAlreadyInIdentity,
        'The MPC Money Account is already part of a Money Account identity',
      );
    }
  }

  #sync(): void {
    try {
      const { remoteFeatureFlags } = this.messenger.call(
        'RemoteFeatureFlagController:getState',
      );

      if (!this.#isReady(remoteFeatureFlags)) {
        this.#syncedRemoteFeatureFlags = undefined;
        this.#derivedIdentitiesRequest = undefined;
        this.#isFetchingDerivedIdentities = false;
        this.#derivedIdentities = undefined;
        this.#bindingMigrationResults.clear();
        this.#setBindingMigrations(null);
        return;
      }

      if (
        this.#syncedRemoteFeatureFlags &&
        deepEqual(this.#syncedRemoteFeatureFlags, remoteFeatureFlags)
      ) {
        return;
      }

      this.#syncedRemoteFeatureFlags = remoteFeatureFlags;
      this.#fetchDerivedIdentities();
    } catch (error) {
      this.#reportUnexpectedError('sync', error);
    }
  }

  #fetchDerivedIdentities(): void {
    const request = this.messenger.call('ChompApiService:getDerivedIdentities');
    this.#derivedIdentitiesRequest = request;
    this.#isFetchingDerivedIdentities = true;

    request
      .then(({ identities }) => {
        if (this.#derivedIdentitiesRequest === request) {
          this.#isFetchingDerivedIdentities = false;
          this.#derivedIdentities = identities;
          this.#diagnostics.identitiesFetchSucceeded(identities);
          this.#updateMoneyAccountLifecycle({ isRehydrating: true });
        }
      })
      .catch((error: unknown) => {
        if (this.#derivedIdentitiesRequest === request) {
          this.#syncedRemoteFeatureFlags = undefined;
          this.#derivedIdentitiesRequest = undefined;
          this.#isFetchingDerivedIdentities = false;
          this.#derivedIdentities = undefined;
          this.#diagnostics.identitiesFetchFailed(error);
        }
        this.#reportError(error);
      });
  }

  #updateMoneyAccountLifecycle({
    isRehydrating,
  }: {
    isRehydrating: boolean;
  }): void {
    if (!this.#derivedIdentities) {
      return;
    }

    try {
      const moneyAccount = this.messenger.call(
        'MoneyAccountController:getMoneyAccount',
        { type: 'mnemonic' },
      );
      if (!moneyAccount) {
        return;
      }

      const lifecycle = getMoneyAccountLifecycle(
        moneyAccount.address,
        this.#derivedIdentities,
      );
      const moneyAccountKey = moneyAccount.address.toLowerCase();
      const previousLifecycle = this.state.moneyAccounts[moneyAccountKey];
      const hasChanged = !deepEqual(previousLifecycle, lifecycle);
      if (hasChanged) {
        this.update((state) => {
          state.moneyAccounts[moneyAccountKey] = lifecycle;
        });
        this.#diagnostics.lifecycleChanged(previousLifecycle, lifecycle);
      }

      if (lifecycle.type === 'mfa') {
        this.#setMpcMoneyAccountAsDefault(lifecycle.identity.currentAddress);
      }

      this.#recordBindingMigratorStatuses(moneyAccount.address);

      if (!hasChanged && !isRehydrating) {
        return;
      }

      this.#fetchAddressDetails({
        registrationAddresses: [
          { address: moneyAccount.address as Hex, role: 'moneyAccount' },
          ...(lifecycle.type === 'mfa'
            ? [
                {
                  address: lifecycle.identity.currentAddress,
                  role: 'mfaAccount' as const,
                },
              ]
            : []),
        ],
        retirementAddresses:
          lifecycle.type === 'notInIdentity'
            ? []
            : lifecycle.identity.previousAddresses,
      });
    } catch (error) {
      this.#reportUnexpectedError('lifecycleUpdate', error);
    }
  }

  #setMpcMoneyAccountAsDefault(mpcAddress: string): void {
    const mpcMoneyAccount = this.messenger.call(
      'MoneyAccountController:getMoneyAccount',
      { type: 'mpc' },
    );
    if (
      mpcMoneyAccount?.address.toLowerCase() !== mpcAddress.toLowerCase() ||
      this.messenger.call('MoneyAccountController:getMoneyAccount')?.id ===
        mpcMoneyAccount.id
    ) {
      return;
    }

    this.messenger.call(
      'MoneyAccountController:setDefaultMoneyAccount',
      mpcMoneyAccount.id,
    );
    this.#diagnostics.mpcMoneyAccountSetAsDefault();
  }

  /**
   * Looks up each address with CHOMP once, recording whether the address is
   * registered and, for a previous address of the identity, its monitoring
   * retirement. CHOMP reports both in the same response. The retirement of an
   * address that is no longer a previous address is removed, and a lookup in
   * flight for an address that is no longer looked up is discarded.
   *
   * @param args - The addresses to look up.
   * @param args.registrationAddresses - Addresses whose registration status
   * is recorded.
   * @param args.retirementAddresses - Previous addresses whose monitoring
   * retirement is recorded.
   */
  #fetchAddressDetails({
    registrationAddresses,
    retirementAddresses,
  }: {
    registrationAddresses: {
      address: Hex;
      role: NonNullable<AddressLookup['registrationRole']>;
    }[];
    retirementAddresses: Hex[];
  }): void {
    const lookups = new Map<string, AddressLookup>();
    const getLookup = (address: Hex): AddressLookup => {
      const addressKey = address.toLowerCase();
      const lookup = lookups.get(addressKey) ?? {
        address,
        recordRetirement: false,
      };
      lookups.set(addressKey, lookup);
      return lookup;
    };
    registrationAddresses.forEach(({ address, role }) => {
      getLookup(address).registrationRole = role;
    });
    retirementAddresses.forEach((address) => {
      getLookup(address).recordRetirement = true;
    });

    this.#discardRetirementsExcept(
      new Set(
        [...lookups]
          .filter(([, { recordRetirement }]) => recordRetirement)
          .map(([addressKey]) => addressKey),
      ),
    );
    for (const addressKey of this.#addressDetailsRequests.keys()) {
      if (!lookups.has(addressKey)) {
        this.#addressDetailsRequests.delete(addressKey);
      }
    }

    for (const lookup of lookups.values()) {
      this.#fetchAddressDetail(lookup).catch((error: unknown) =>
        this.#reportError(error),
      );
    }
  }

  /**
   * Removes the recorded retirement of every address that is no longer a
   * previous address of the Money Account identity, since it is not looked up
   * again.
   *
   * @param retirementKeys - The lowercased previous addresses.
   */
  #discardRetirementsExcept(retirementKeys: Set<string>): void {
    const staleKeys = Object.keys(this.state.addressRetirements).filter(
      (addressKey) => !retirementKeys.has(addressKey),
    );
    if (staleKeys.length === 0) {
      return;
    }

    this.update((state) => {
      for (const addressKey of staleKeys) {
        delete state.addressRetirements[addressKey];
      }
    });
  }

  /**
   * Looks up an address with CHOMP and records what was asked for. CHOMP only
   * reports a retirement once it has scheduled it, so until then nothing is
   * recorded for the address.
   *
   * @param lookup - The address and what to record.
   * @param lookup.address - The address.
   * @param lookup.registrationRole - The role of the address when its
   * registration status is recorded.
   * @param lookup.recordRetirement - Whether to record the monitoring
   * retirement of the address.
   */
  async #fetchAddressDetail({
    address,
    registrationRole,
    recordRetirement,
  }: AddressLookup): Promise<void> {
    const addressKey = address.toLowerCase();
    const role = registrationRole ?? 'previousAddress';
    const request = this.messenger.call(
      'ChompApiService:getDerivedIdentityByAddress',
      address,
    );
    this.#addressDetailsRequests.set(addressKey, request);

    try {
      const response = await request;
      if (this.#addressDetailsRequests.get(addressKey) !== request) {
        return;
      }
      this.#diagnostics.addressLookupSucceeded(role, addressKey);

      const isRegistered = response !== null;
      const retirement = response?.address.retirement ?? undefined;
      const registrationChanged =
        registrationRole !== undefined &&
        this.state.addressRegistrations[addressKey]?.isRegistered !==
          isRegistered;
      const retirementChanged =
        recordRetirement &&
        !deepEqual(this.state.addressRetirements[addressKey], retirement);
      if (!registrationChanged && !retirementChanged) {
        return;
      }

      this.update((state) => {
        if (registrationChanged) {
          state.addressRegistrations[addressKey] = { isRegistered };
        }
        if (retirementChanged) {
          if (retirement) {
            state.addressRetirements[addressKey] = retirement;
          } else {
            delete state.addressRetirements[addressKey];
          }
        }
      });
      if (registrationRole && registrationChanged) {
        this.#diagnostics.registrationStatusChanged(
          registrationRole,
          isRegistered,
        );
      }
    } catch (error) {
      if (this.#addressDetailsRequests.get(addressKey) === request) {
        this.#diagnostics.addressLookupFailed(role, addressKey, error);
      }
      throw error;
    } finally {
      if (this.#addressDetailsRequests.get(addressKey) === request) {
        this.#addressDetailsRequests.delete(addressKey);
      }
    }
  }

  #reportUnexpectedError(
    operation: 'sync' | 'lifecycleUpdate',
    error: unknown,
  ): void {
    this.#diagnostics.unexpectedError(operation, error);
    this.#reportError(error);
  }

  #reportError(error: unknown): void {
    this.messenger.captureException?.(
      error instanceof Error ? error : new Error(getSafeErrorMessage(error)),
    );
  }
}

function assertValidBindingMigrator(migrator: BindingMigrator): void {
  const { id, phase, timeoutMs } = migrator;
  if (typeof id !== 'string' || id === '' || id === '__proto__') {
    throw new MoneyAccountLifecycleError(
      MoneyAccountLifecycleErrorCode.InvalidBindingMigrator,
      'A binding migrator needs a non-empty string id other than __proto__',
    );
  }
  if (!BINDING_MIGRATION_PHASES.includes(phase)) {
    throw new MoneyAccountLifecycleError(
      MoneyAccountLifecycleErrorCode.InvalidBindingMigrator,
      `Binding migrator '${id}' has an unknown phase '${String(phase)}'`,
    );
  }
  if (
    typeof migrator.reconcile !== 'function' ||
    typeof migrator.getStatus !== 'function'
  ) {
    throw new MoneyAccountLifecycleError(
      MoneyAccountLifecycleErrorCode.InvalidBindingMigrator,
      `Binding migrator '${id}' needs reconcile and getStatus functions`,
    );
  }
  if (
    migrator.checkBeforeLink !== undefined &&
    typeof migrator.checkBeforeLink !== 'function'
  ) {
    throw new MoneyAccountLifecycleError(
      MoneyAccountLifecycleErrorCode.InvalidBindingMigrator,
      `Binding migrator '${id}' has a checkBeforeLink that is not a function`,
    );
  }
  if (
    timeoutMs !== undefined &&
    !(
      typeof timeoutMs === 'number' &&
      timeoutMs > 0 &&
      timeoutMs <= MAX_TIMEOUT_MS
    )
  ) {
    throw new MoneyAccountLifecycleError(
      MoneyAccountLifecycleErrorCode.InvalidBindingMigrator,
      `The timeout of binding migrator '${id}' must be a positive number of milliseconds up to ${MAX_TIMEOUT_MS}`,
    );
  }
}

function notMigratableError(
  lifecycle: MoneyAccountLifecycle,
): MoneyAccountLifecycleError {
  return new MoneyAccountLifecycleError(
    MoneyAccountLifecycleErrorCode.NotMigratable,
    `The Money Account cannot be migrated while it is '${lifecycle.type}'`,
  );
}

function getSafeErrorMessage(error: unknown): string {
  try {
    return getErrorMessage(error);
  } catch {
    return 'Unknown error';
  }
}

async function sleep(milliseconds: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function countIdentityAddresses(
  address: string,
  identities: DerivedIdentity[],
): number {
  const normalizedAddress = address.toLowerCase();
  return identities
    .flatMap(({ currentAddress, previousAddresses }) => [
      currentAddress,
      ...previousAddresses,
    ])
    .filter(
      (identityAddress) => identityAddress.toLowerCase() === normalizedAddress,
    ).length;
}

function isWalletReady({
  isUnlocked,
  keyrings,
}: KeyringControllerState): boolean {
  return (
    isUnlocked && keyrings.some((keyring) => keyring.type === KeyringTypes.hd)
  );
}
