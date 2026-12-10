import type {
  AccountsControllerAccountAddedEvent,
  AccountsControllerAccountRemovedEvent,
  AccountsControllerGetStateAction,
} from '@metamask/accounts-controller';
import type {
  ControllerGetStateAction,
  ControllerStateChangeEvent,
  StateMetadata,
} from '@metamask/base-controller';
import { BrokenCircuitError } from '@metamask/controller-utils';
import type {
  KeyringControllerIsUnlockedAction,
  KeyringControllerLockEvent,
  KeyringControllerUnlockEvent,
} from '@metamask/keyring-controller';
import { KeyringTypes } from '@metamask/keyring-controller';
import type { InternalAccount } from '@metamask/keyring-internal-api';
import type { Messenger } from '@metamask/messenger';
import { StaticIntervalPollingController } from '@metamask/polling-controller';
import { TransactionControllerTransactionSubmittedEvent } from '@metamask/transaction-controller';
import {
  Duration,
  inMilliseconds,
  isCaipChainId,
  parseCaipChainId,
} from '@metamask/utils';
import { Mutex } from 'async-mutex';

import type { ProfileMetricsControllerMethodActions } from './ProfileMetricsController-method-action-types.js';
import type { ProfileMetricsServiceMethodActions } from './ProfileMetricsService-method-action-types.js';
import type {
  AccountSource,
  AccountWithScopes,
} from './ProfileMetricsService.js';
import { ProfileMetricsFetchError } from './ProfileMetricsService.js';
import type { ProofOfOwnershipServiceMethodActions } from './ProofOfOwnershipService-method-action-types.js';
import {
  canonicalizeAddress,
  ProofUnsupportedNamespaceError,
} from './utils/canonicalize.js';

/**
 * The name of the {@link ProfileMetricsController}, used to namespace the
 * controller's actions and events and to namespace the controller's state data
 * when composed with other controllers.
 */
export const controllerName = 'ProfileMetricsController';

/**
 * The default delay duration before data is sent for the first time.
 */
export const DEFAULT_INITIAL_DELAY_DURATION = inMilliseconds(
  1,
  Duration.Minute,
);

/**
 * The sync queue key for accounts that are not backed by a mnemonic (hardware,
 * imported private key, and non-mnemonic Snap accounts). These are submitted
 * without an entropy source ID, which the AuthenticationController resolves
 * to the primary SRP. The value is `String(null)` so that queues persisted by
 * earlier versions keep draining.
 */
const NON_MNEMONIC_QUEUE_KEY = 'null';

/**
 * Describes the shape of the state object for {@link ProfileMetricsController}.
 */
export type ProfileMetricsControllerState = {
  /** Whether a scheduled or explicitly requested sync is executing. */
  profileMetricsSyncStatus: ProfileMetricsSyncStatus;
  /**
   * Whether existing accounts have been added
   * to the queue.
   */
  initialEnqueueCompleted: boolean;
  /**
   * The queue of accounts to be synced, with canonical addresses.
   * Each key is an entropy source ID, and each value is an array of account
   * addresses associated with that entropy source. Accounts with no entropy
   * source ID are grouped under {@link NON_MNEMONIC_QUEUE_KEY}.
   */
  syncQueue: Record<string, AccountWithScopes[]>;
  /**
   * The timestamp when the first data sending can be attempted.
   */
  initialDelayEndTimestamp?: number;
  /**
   * Whether previously-synced accounts have been re-enqueued so their
   * proofs of ownership are submitted alongside everything else. Set on
   * the first unlock after upgrading to a version that signs proofs of
   * ownership; fresh installs flip this on their initial sync since the
   * first poll already attaches proofs.
   */
  proofBackfillEnqueued: boolean;
  /**
   * Whether known accounts have been re-enqueued once so that they are
   * reported with canonical addresses and an account source. Set on the
   * first unlock after upgrading; fresh installs
   * flip this on their initial sync.
   */
  accountSourceBackfillEnqueued: boolean;
  /**
   * Canonical addresses that have already been reported. Enqueuing one of
   * these again is a no-op.
   */
  reportedAccounts: string[];
};

/**
 * The metadata for each property in {@link ProfileMetricsControllerState}.
 */
const profileMetricsControllerMetadata = {
  profileMetricsSyncStatus: {
    persist: false,
    includeInDebugSnapshot: false,
    includeInStateLogs: false,
    usedInUi: true,
  },
  initialEnqueueCompleted: {
    persist: true,
    includeInDebugSnapshot: true,
    includeInStateLogs: true,
    usedInUi: false,
  },
  syncQueue: {
    persist: true,
    includeInDebugSnapshot: false,
    includeInStateLogs: true,
    usedInUi: false,
  },
  initialDelayEndTimestamp: {
    persist: true,
    includeInDebugSnapshot: true,
    includeInStateLogs: true,
    usedInUi: false,
  },
  proofBackfillEnqueued: {
    persist: true,
    includeInDebugSnapshot: true,
    includeInStateLogs: true,
    usedInUi: false,
  },
  accountSourceBackfillEnqueued: {
    persist: true,
    includeInDebugSnapshot: true,
    includeInStateLogs: true,
    usedInUi: false,
  },
  reportedAccounts: {
    persist: true,
    includeInDebugSnapshot: false,
    includeInStateLogs: true,
    usedInUi: false,
  },
} satisfies StateMetadata<ProfileMetricsControllerState>;

/**
 * Constructs the default {@link ProfileMetricsController} state. This allows
 * consumers to provide a partial state object when initializing the controller
 * and also helps in constructing complete state objects for this controller in
 * tests.
 *
 * @returns The default {@link ProfileMetricsController} state.
 */
export function getDefaultProfileMetricsControllerState(): ProfileMetricsControllerState {
  return {
    profileMetricsSyncStatus: 'idle',
    initialEnqueueCompleted: false,
    syncQueue: {},
    proofBackfillEnqueued: false,
    accountSourceBackfillEnqueued: false,
    reportedAccounts: [],
  };
}

const MESSENGER_EXPOSED_METHODS = [
  'skipInitialDelay',
  'clearState',
  'syncNow',
] as const;

/**
 * Retrieves the state of the {@link ProfileMetricsController}.
 */
export type ProfileMetricsControllerGetStateAction = ControllerGetStateAction<
  typeof controllerName,
  ProfileMetricsControllerState
>;

/**
 * Actions that {@link ProfileMetricsControllerMessenger} exposes to other consumers.
 */
export type ProfileMetricsControllerActions =
  | ProfileMetricsControllerGetStateAction
  | ProfileMetricsControllerMethodActions;

/**
 * Actions from other messengers that {@link ProfileMetricsControllerMessenger} calls.
 */
type AllowedActions =
  | KeyringControllerIsUnlockedAction
  | ProfileMetricsServiceMethodActions
  | ProofOfOwnershipServiceMethodActions
  | AccountsControllerGetStateAction;

/**
 * Published when the state of {@link ProfileMetricsController} changes.
 */
export type ProfileMetricsControllerStateChangeEvent =
  ControllerStateChangeEvent<
    typeof controllerName,
    ProfileMetricsControllerState
  >;

/**
 * One bounded failure group shared by queue processing and reconciliation.
 */
export type ProfileMetricsFailure = {
  stage: 'fetch_verified' | 'fetch_nonces' | 'sign' | 'submit';
  errorCategory:
    | 'network'
    | 'http'
    | 'circuit_breaker'
    | 'signing_failed'
    | 'unknown';
  namespace:
    | 'eip155'
    | 'solana'
    | 'bip122'
    | 'tron'
    | 'stellar'
    | 'multiple'
    | 'unknown';
  /** Affected accounts, not requests or retries. Groups may overlap across stages. */
  accountCount: number;
  httpStatus?: number;
  /** Present only when a BrokenCircuitError blocked the operation. */
  breakerStatus?: 'open';
};

/** Count-only result for one reconciliation batch; unknown counts remain null. */
export type ProofReconciliationResult = {
  outcome: 'no_work' | 'success' | 'partial' | 'failed';
  candidateCount: number;
  /** Null means the stage did not complete and the count is unknown. */
  missingCount: number | null;
  /** Null when proof creation did not complete. */
  proofCreatedCount: number | null;
  /** Accepted submissions, not confirmed backend verification transitions. */
  proofSubmittedCount: number | null;
  failures: ProfileMetricsFailure[];
};

/** Summary of queue work attempted during one tick, excluding reconciliation. */
export type ProfileMetricsSyncQueueResult = {
  attemptedAccountCount: number;
  proofEligibleAccountCount: number;
  proofCreatedCount: number;
  submittedAccountCount: number;
  submittedWithProofsAccountCount: number;
  /** Attempted accounts not included in an accepted submission. */
  failedAccountCount: number;
  /** Includes unattempted accounts when a circuit-open error stops the loop. */
  remainingAccountCount: number;
  failures: ProfileMetricsFailure[];
};

/** Transient execution status shared by scheduled and explicit syncs. */
export type ProfileMetricsSyncStatus = 'idle' | 'syncing';

/** A finished attempt, not a guarantee of backend account verification. */
export type ProfileMetricsSyncResult =
  | {
      status: 'skipped';
      reason: 'not_opted_in' | 'locked' | 'initial_delay';
    }
  | {
      status: 'completed';
      /** Null when no queued batch was attempted. */
      queue: ProfileMetricsSyncQueueResult | null;
      /** Per-batch outcomes, including caught service and signing failures. */
      reconciliation: ProofReconciliationResult[];
    };

/** Published once after a tick that attempted at least one queued batch. */
export type ProfileMetricsControllerSyncQueueProcessedEvent = {
  type: `${typeof controllerName}:syncQueueProcessed`;
  payload: [result: ProfileMetricsSyncQueueResult];
};

/** One sanitized result per reconciliation batch after its requests finish. */
export type ProfileMetricsControllerProofReconciliationCompletedEvent = {
  type: `${typeof controllerName}:proofReconciliationCompleted`;
  payload: [result: ProofReconciliationResult];
};

/** Events exposed to consumers of the controller messenger. */
export type ProfileMetricsControllerEvents =
  | ProfileMetricsControllerStateChangeEvent
  | ProfileMetricsControllerSyncQueueProcessedEvent
  | ProfileMetricsControllerProofReconciliationCompletedEvent;

/**
 * Events from other messengers that {@link ProfileMetricsControllerMessenger} subscribes
 * to.
 */
type AllowedEvents =
  | KeyringControllerUnlockEvent
  | KeyringControllerLockEvent
  | AccountsControllerAccountAddedEvent
  | AccountsControllerAccountRemovedEvent
  | TransactionControllerTransactionSubmittedEvent;

/**
 * The messenger restricted to actions and events accessed by
 * {@link ProfileMetricsController}.
 */
export type ProfileMetricsControllerMessenger = Messenger<
  typeof controllerName,
  ProfileMetricsControllerActions | AllowedActions,
  ProfileMetricsControllerEvents | AllowedEvents
>;

/**
 * Manages user profile metrics.
 *
 * For users who opt-in to metrics, this controller ensures we have metrics about their user
 * profile (metrics ID and accounts).
 */
export class ProfileMetricsController extends StaticIntervalPollingController()<
  typeof controllerName,
  ProfileMetricsControllerState,
  ProfileMetricsControllerMessenger
> {
  readonly #mutex = new Mutex();

  #proofReconciliationAttempted = false;

  readonly #assertUserOptedIn: () => boolean;

  readonly #getMetaMetricsId: () => string;

  readonly #initialDelayDuration: number;

  /**
   * Constructs a new {@link ProfileMetricsController}.
   *
   * @param args - The constructor arguments.
   * @param args.messenger - The messenger suited for this controller.
   * @param args.state - The desired state with which to initialize this
   * controller. Missing properties will be filled in with defaults.
   * @param args.assertUserOptedIn - A function that asserts whether the user has
   * opted in to user profile features. If the user has not opted in, sync
   * operations will be no-ops.
   * @param args.getMetaMetricsId - A function that returns the MetaMetrics ID
   * of the user.
   * @param args.interval - The interval, in milliseconds, at which the controller will
   * attempt to send user profile data. Defaults to 10 seconds.
   * @param args.initialDelayDuration - The delay duration before data is sent
   * for the first time, in milliseconds. Defaults to 10 minutes.
   */
  constructor({
    messenger,
    state,
    assertUserOptedIn,
    getMetaMetricsId,
    interval = 10 * 1000,
    initialDelayDuration = DEFAULT_INITIAL_DELAY_DURATION,
  }: {
    messenger: ProfileMetricsControllerMessenger;
    state?: Partial<ProfileMetricsControllerState>;
    interval?: number;
    assertUserOptedIn: () => boolean;
    getMetaMetricsId: () => string;
    initialDelayDuration?: number;
  }) {
    super({
      messenger,
      metadata: profileMetricsControllerMetadata,
      name: controllerName,
      state: {
        ...getDefaultProfileMetricsControllerState(),
        ...state,
        // Execution status is never restored from a previous session.
        profileMetricsSyncStatus: 'idle',
      },
    });

    this.#assertUserOptedIn = assertUserOptedIn;
    this.#getMetaMetricsId = getMetaMetricsId;
    this.#initialDelayDuration = initialDelayDuration;

    this.messenger.registerMethodActionHandlers(
      this,
      MESSENGER_EXPOSED_METHODS,
    );

    this.messenger.subscribe('KeyringController:unlock', () => {
      if (this.#assertUserOptedIn()) {
        // If the user has already opted in at the start of the session,
        // it must have opted in during onboarding, or during a previous session.
        this.skipInitialDelay();
      }
      this.#proofReconciliationAttempted = false;
      this.#enqueueAccountsIfNeeded().catch(
        this.messenger.captureException ?? console.error,
      );
      this.startPolling(null);
    });

    this.messenger.subscribe('KeyringController:lock', () =>
      this.stopAllPolling(),
    );

    this.messenger.subscribe('TransactionController:transactionSubmitted', () =>
      this.skipInitialDelay(),
    );

    this.messenger.subscribe('AccountsController:accountAdded', (account) => {
      this.#addAccountToQueue(account).catch(console.error);
    });

    this.messenger.subscribe('AccountsController:accountRemoved', (account) => {
      this.#removeAccountFromQueue(account).catch(console.error);
    });

    this.setIntervalLength(interval);
  }

  /**
   * Skip the initial delay period by setting the end timestamp to the current time.
   * Metrics will be sent on the next poll.
   */
  skipInitialDelay(): void {
    this.update((state) => {
      state.initialDelayEndTimestamp = Date.now();
    });
  }

  /**
   * Reset the controller to its default state. Clients call this on wallet
   * reset so the next wallet does not inherit the previous wallet's sync queue
   * and reported accounts.
   * Allow proof reconciliation to run again for the new wallet.
   *
   * Waits for an in-flight poll to finish first, so that it cannot write back
   * to the cleared state.
   */
  async clearState(): Promise<void> {
    await this.#mutex.runExclusive(() => {
      this.update(() => getDefaultProfileMetricsControllerState());
      this.#proofReconciliationAttempted = false;
    });
  }

  /**
   * Execute a single poll to sync user profile data.
   *
   * Each batch of queued accounts is sent to the ProfileMetricsService and
   * then dropped from the sync queue, with its addresses recorded as
   * reported. Mnemonic batches are attributed to their own entropy source
   * and carry proofs of ownership when one can be produced (see
   * {@link #attachProofs}); the non-mnemonic batch is submitted without an
   * entropy source ID (resolved to the primary SRP downstream) and never
   * carries proofs. This operation is mutexed to prevent concurrent
   * executions.
   *
   * @returns A promise that resolves when the poll is complete.
   */
  async _executePoll(): Promise<void> {
    await this.#sync();
  }

  /**
   * Sync pending metrics immediately and allow another proof reconciliation.
   * Preserves consent, unlock checks, circuit breakers, and polling schedules.
   *
   * @returns Queue and reconciliation outcomes, or why execution was skipped.
   */
  async syncNow(): Promise<ProfileMetricsSyncResult> {
    return await this.#sync(true);
  }

  /**
   * Serialize scheduled and explicit syncs with queue updates and wallet reset.
   *
   * @param immediate - Whether to skip the delay and retry reconciliation.
   * @returns The result of this attempt.
   */
  async #sync(immediate = false): Promise<ProfileMetricsSyncResult> {
    return await this.#mutex.runExclusive(async () => {
      if (!this.#assertUserOptedIn()) {
        return { status: 'skipped', reason: 'not_opted_in' };
      }
      if (!this.messenger.call('KeyringController:isUnlocked')) {
        return { status: 'skipped', reason: 'locked' };
      }
      if (immediate) {
        this.skipInitialDelay();
      }
      this.#setInitialDelayEndTimestampIfNull();
      if (!this.#isInitialDelayComplete()) {
        return { status: 'skipped', reason: 'initial_delay' };
      }
      const { accounts } = this.messenger.call(
        'AccountsController:getState',
      ).internalAccounts;
      const hasAccounts = Object.keys(accounts).length > 0;
      if (
        !immediate &&
        !this.#hasQueuedAccounts() &&
        (this.#proofReconciliationAttempted || !hasAccounts)
      ) {
        return { status: 'completed', queue: null, reconciliation: [] };
      }

      this.update((state) => {
        state.profileMetricsSyncStatus = 'syncing';
      });
      try {
        if (immediate) {
          this.#prepareAccountsIfNeeded();
        }
        return await this.#processSync(immediate);
      } finally {
        this.update((state) => {
          state.profileMetricsSyncStatus = 'idle';
        });
      }
    });
  }

  /**
   * Check whether any account batches are queued for submission.
   *
   * @returns Whether the sync queue contains any batches.
   */
  #hasQueuedAccounts(): boolean {
    return Object.keys(this.state.syncQueue).length > 0;
  }

  /**
   * Process the existing queue and repair missing proofs while holding the mutex.
   *
   * @param forceReconciliation - Whether to allow another reconciliation this session.
   * @returns The existing per-operation summaries.
   */
  async #processSync(
    forceReconciliation: boolean,
  ): Promise<ProfileMetricsSyncResult> {
    if (!this.#hasQueuedAccounts()) {
      // Previously reported accounts may still need proofs, even with no work queued.
      return {
        status: 'completed',
        queue: null,
        reconciliation: await this.#reconcileProofs(forceReconciliation),
      };
    }
    this.#pruneStaleBatches();
    const batches = Object.entries(this.state.syncQueue);
    const proofCandidates = this.#getProofCandidatesByAddress();
    const result: ProfileMetricsSyncQueueResult = {
      attemptedAccountCount: 0,
      proofEligibleAccountCount: 0,
      proofCreatedCount: 0,
      submittedAccountCount: 0,
      submittedWithProofsAccountCount: 0,
      failedAccountCount: 0,
      remainingAccountCount: 0,
      failures: [],
    };
    for (const [queueKey, accounts] of batches) {
      const entropySourceId =
        queueKey === NON_MNEMONIC_QUEUE_KEY ? null : queueKey;
      result.attemptedAccountCount += accounts.length;
      if (entropySourceId !== null) {
        result.proofEligibleAccountCount += accounts.filter(({ address }) =>
          proofCandidates.has(address),
        ).length;
      }
      let stage: ProfileMetricsFailure['stage'] = 'fetch_nonces';
      try {
        const accountsToSubmit =
          entropySourceId === null
            ? accounts
            : await this.#attachProofs(
                accounts,
                proofCandidates,
                entropySourceId,
                result.failures,
              );
        const proofCount = accountsToSubmit.filter(
          ({ proof }) => proof !== undefined,
        ).length;
        result.proofCreatedCount += proofCount;
        stage = 'submit';
        await this.messenger.call('ProfileMetricsService:submitMetrics', {
          metametricsId: this.#getMetaMetricsId(),
          entropySourceId,
          accounts: accountsToSubmit,
        });
        result.submittedAccountCount += accountsToSubmit.length;
        result.submittedWithProofsAccountCount += proofCount;
        this.update((state) => {
          const reportedAccounts = new Set(state.reportedAccounts);
          for (const { address } of accountsToSubmit) {
            if (!reportedAccounts.has(address)) {
              reportedAccounts.add(address);
              state.reportedAccounts.push(address);
            }
          }
          delete state.syncQueue[queueKey];
        });
      } catch (error) {
        // Nonce failures are already recorded by attachProofs.
        if (stage === 'submit') {
          addFailures(
            result.failures,
            accounts,
            getFailureDiagnostics(error, stage),
          );
        }
        if (error instanceof BrokenCircuitError) {
          // Every remaining batch would fail the same way. Keep them queued
          // for a later poll instead of logging one error per batch.
          console.error(
            'Profile metrics submission paused: the circuit breaker is open.',
            error,
          );
          break;
        }
        // We want to log the error but continue processing other batches.
        console.error(
          `Failed to submit profile metrics for sync queue key ${queueKey}:`,
          error,
        );
      }
    }
    if (result.attemptedAccountCount > 0) {
      result.failedAccountCount =
        result.attemptedAccountCount - result.submittedAccountCount;
      result.remainingAccountCount = Object.values(this.state.syncQueue).reduce(
        (count, accounts) => count + accounts.length,
        0,
      );
      try {
        this.messenger.publish(
          'ProfileMetricsController:syncQueueProcessed',
          result,
        );
      } catch {
        // Telemetry must not interrupt reconciliation or change queue retries.
      }
    }
    // Check after normal submissions, even if some batches remain queued.
    // Scheduled reconciliation runs once; queued accounts retain their own retries.
    return {
      status: 'completed',
      queue: result.attemptedAccountCount > 0 ? result : null,
      reconciliation: await this.#reconcileProofs(forceReconciliation),
    };
  }

  /**
   * Try to recover missing mnemonic proofs once after each unlock,
   * or after clearState resets the wallet.
   * Recovery does not use the queue, so later polls do not retry failures.
   *
   * @param force - Whether an explicit request allows another attempt.
   * @returns Sanitized outcomes for the batches attempted.
   */
  async #reconcileProofs(force = false): Promise<ProofReconciliationResult[]> {
    if (this.#proofReconciliationAttempted && !force) {
      return [];
    }

    const { accounts: localAccounts } = this.messenger.call(
      'AccountsController:getState',
    ).internalAccounts;
    // An empty account list may mean the persisted accounts are not loaded yet.
    if (Object.keys(localAccounts).length === 0) {
      return [];
    }

    // Consume the automatic attempt before requests. Explicit syncs may retry.
    this.#proofReconciliationAttempted = true;

    const candidates = this.#getProofCandidatesByAddress();
    const queuedAddresses = new Set(
      Object.values(this.state.syncQueue).flatMap((batch) =>
        batch.map(({ address }) => address),
      ),
    );

    const batches: Record<string, AccountWithScopes[]> = {};
    for (const [address, account] of candidates) {
      const entropySourceId = getAccountEntropySourceId(account);

      // Pending normal submissions already have their own retry path.
      if (entropySourceId !== null && !queuedAddresses.has(address)) {
        (batches[entropySourceId] ??= []).push(toQueuedAccount(account));
      }
    }

    const results: ProofReconciliationResult[] = [];
    for (const [entropySourceId, accounts] of Object.entries(batches)) {
      const result: ProofReconciliationResult = {
        outcome: 'failed',
        candidateCount: accounts.length,
        missingCount: null,
        proofCreatedCount: null,
        proofSubmittedCount: null,
        failures: [],
      };
      let stage: ProfileMetricsFailure['stage'] = 'fetch_verified';
      let affectedAccounts = accounts;
      try {
        const verified = await this.messenger.call(
          'ProfileMetricsService:fetchVerifiedAccounts',
          entropySourceId,
        );

        const verifiedAddresses = new Set(
          verified.flatMap(({ account, scopes }) => {
            const [scope] = scopes;
            if (!isCaipChainId(scope)) {
              // Missing or malformed scopes cannot be matched by namespace.
              return [];
            }

            try {
              return [
                canonicalizeAddress(account, parseCaipChainId(scope).namespace),
              ];
            } catch (error) {
              // Ignore Stellar and other namespaces that cannot produce proofs.
              if (error instanceof ProofUnsupportedNamespaceError) {
                return [];
              }
              throw error;
            }
          }),
        );

        const missing = accounts.filter(
          ({ address }) => !verifiedAddresses.has(address),
        );
        result.missingCount = missing.length;
        result.proofSubmittedCount = 0;
        stage = 'fetch_nonces';
        const withProofs = (
          await this.#attachProofs(
            missing,
            candidates,
            entropySourceId,
            result.failures,
          )
        ).filter(({ proof }) => proof !== undefined);
        result.proofCreatedCount = withProofs.length;

        if (withProofs.length > 0) {
          stage = 'submit';
          affectedAccounts = withProofs;
          await this.messenger.call('ProfileMetricsService:submitMetrics', {
            metametricsId: this.#getMetaMetricsId(),
            entropySourceId,
            accounts: withProofs,
          });
          result.proofSubmittedCount = withProofs.length;
        }
        if (missing.length === 0) {
          result.outcome = 'no_work';
        } else if (withProofs.length === missing.length) {
          result.outcome = 'success';
        } else if (withProofs.length > 0) {
          result.outcome = 'partial';
        }
      } catch (error) {
        if (stage !== 'fetch_nonces') {
          addFailures(
            result.failures,
            affectedAccounts,
            getFailureDiagnostics(error, stage),
          );
        }
        console.error(
          `Failed to reconcile profile proofs for entropy source ID ${entropySourceId}:`,
          error,
        );
      }
      results.push(result);
      try {
        this.messenger.publish(
          'ProfileMetricsController:proofReconciliationCompleted',
          result,
        );
      } catch {
        // Telemetry subscribers must not interrupt recovery of other batches.
      }
    }
    return results;
  }

  /**
   * Drop the batches of entropy sources that no longer have any account.
   *
   * A reset or recreated vault leaves the previous keyrings' batches in the
   * persisted queue. They can never be submitted (the bearer token cannot be
   * resolved for an unknown entropy source), and their failures would open the
   * service circuit breaker for every other batch.
   *
   * Nothing is dropped while `AccountsController` has no accounts, as its
   * state may not be loaded yet. The non-mnemonic batch is always kept.
   */
  #pruneStaleBatches(): void {
    const { accounts } = this.messenger.call(
      'AccountsController:getState',
    ).internalAccounts;
    const liveAccounts = Object.values(accounts);
    if (liveAccounts.length === 0) {
      return;
    }
    const liveEntropySourceIds = new Set(
      liveAccounts.map(getAccountEntropySourceId),
    );
    const staleQueueKeys = Object.keys(this.state.syncQueue).filter(
      (queueKey) =>
        queueKey !== NON_MNEMONIC_QUEUE_KEY &&
        !liveEntropySourceIds.has(queueKey),
    );
    if (staleQueueKeys.length === 0) {
      return;
    }
    this.update((state) => {
      for (const queueKey of staleQueueKeys) {
        delete state.syncQueue[queueKey];
      }
    });
  }

  /**
   * Attach ownership proofs where signing succeeds for an entropy source's accounts.
   *
   * Signing failures and non-transient nonce errors leave accounts without proofs.
   * Rethrow transient nonce errors so queued submissions can retry on a later poll.
   *
   * @param accounts - The queued accounts for a single batch.
   * @param proofCandidates - Live accounts that can produce a proof, keyed by
   * canonical address (see {@link #getProofCandidatesByAddress}).
   * @param entropySourceId - The entropy source ID for this batch.
   * @param failures - Aggregated sanitized failures for this operation.
   * @returns The accounts with `proof` populated where signing succeeded.
   */
  async #attachProofs(
    accounts: AccountWithScopes[],
    proofCandidates: Map<string, InternalAccount>,
    entropySourceId: string,
    failures: ProfileMetricsFailure[],
  ): Promise<AccountWithScopes[]> {
    const identifiers = new Set(
      accounts
        .map(({ address }) => address)
        .filter((address) => proofCandidates.has(address)),
    );
    if (identifiers.size === 0) {
      return accounts;
    }

    let nonces: Record<string, string> = {};
    let nonceRequestFailed = false;
    try {
      nonces = await this.messenger.call('ProfileMetricsService:fetchNonces', {
        identifiers: [...identifiers],
        entropySourceId,
      });
    } catch (error) {
      nonceRequestFailed = true;
      addFailures(
        failures,
        accounts.filter(({ address }) => identifiers.has(address)),
        getFailureDiagnostics(error, 'fetch_nonces'),
      );
      const shouldPreserveBatch =
        error instanceof BrokenCircuitError ||
        (typeof error === 'object' &&
          error !== null &&
          'httpStatus' in error &&
          typeof error.httpStatus === 'number' &&
          // Preserve proofs on 429; polls still retry without honoring Retry-After.
          (error.httpStatus === 429 || error.httpStatus >= 500)) ||
        error instanceof ProfileMetricsFetchError;
      if (shouldPreserveBatch) {
        throw error;
      }
      console.error(
        `Failed to fetch proof-of-ownership nonces for entropy source ID ${entropySourceId}:`,
        error,
      );
    }

    return await Promise.all(
      accounts.map(async (queued): Promise<AccountWithScopes> => {
        const account = proofCandidates.get(queued.address);
        const nonce = nonces[queued.address];
        if (!account || !nonce) {
          if (account && !nonceRequestFailed) {
            addFailures(failures, [queued], {
              stage: 'fetch_nonces',
              errorCategory: 'unknown',
            });
          }
          return queued;
        }
        try {
          const proof = await this.messenger.call(
            'ProofOfOwnershipService:sign',
            { account, nonce },
          );
          return { ...queued, proof };
        } catch (error) {
          addFailures(failures, [queued], getFailureDiagnostics(error, 'sign'));
          console.error(
            `Failed to sign proof of ownership for account ${account.id}:`,
            error,
          );
          return queued;
        }
      }),
    );
  }

  /**
   * Snapshot the live accounts keyed by canonical address, so they can be
   * matched against queued accounts when signing proofs of ownership.
   * Accounts whose namespace has no canonical form cannot produce a proof
   * and are left out.
   *
   * @returns A map of canonical address → `InternalAccount`.
   */
  #getProofCandidatesByAddress(): Map<string, InternalAccount> {
    const candidates = new Map<string, InternalAccount>();
    const { accounts } = this.messenger.call(
      'AccountsController:getState',
    ).internalAccounts;
    for (const account of Object.values(accounts)) {
      const canonicalAddress = getCanonicalAddress(account);
      if (canonicalAddress) {
        candidates.set(canonicalAddress, account);
      }
    }
    return candidates;
  }

  /**
   * Enqueue all currently-known accounts onto the sync queue if needed.
   * Single entry point covering the fresh-install first sync and the
   * one-time backfills for users upgrading (proofs of ownership, then
   * canonical addresses and account sources).
   *
   * Bails for opted-out users (the poll wouldn't drain the queue
   * anyway), and bails once every bootstrap step has already run.
   * Otherwise enqueues all known accounts and flips every flag so this
   * becomes a permanent no-op for the lifetime of the install.
   */
  async #enqueueAccountsIfNeeded(): Promise<void> {
    await this.#mutex.runExclusive(() => this.#prepareAccountsIfNeeded());
  }

  /** Prepare outstanding initial submissions and backfills while holding the mutex. */
  #prepareAccountsIfNeeded(): void {
    if (!this.#assertUserOptedIn()) {
      return;
    }
    if (
      this.state.initialEnqueueCompleted &&
      this.state.proofBackfillEnqueued &&
      this.state.accountSourceBackfillEnqueued
    ) {
      return;
    }
    const { accounts } = this.messenger.call(
      'AccountsController:getState',
    ).internalAccounts;
    // Persisted accounts may not have loaded yet. Leave preparation pending.
    if (Object.keys(accounts).length === 0) {
      return;
    }
    this.update((state) => {
      // Replace the queue rather than append. `AccountsController` is
      // the source of truth, so this drops stale entries that survived
      // from a prior session and re-derives each account's canonical
      // address and source.
      state.syncQueue = {};
      enqueueAccounts(state, Object.values(accounts));
      state.initialEnqueueCompleted = true;
      state.proofBackfillEnqueued = true;
      state.accountSourceBackfillEnqueued = true;
    });
  }

  /**
   * Set the initial delay end timestamp if it is not already set.
   */
  #setInitialDelayEndTimestampIfNull(): void {
    this.update((state) => {
      state.initialDelayEndTimestamp ??=
        Date.now() + this.#initialDelayDuration;
    });
  }

  /**
   * Check if the initial delay end timestamp is in the past.
   *
   * @returns True if the initial delay period has completed, false otherwise.
   */
  #isInitialDelayComplete(): boolean {
    return (
      this.state.initialDelayEndTimestamp !== undefined &&
      Date.now() >= this.state.initialDelayEndTimestamp
    );
  }

  /**
   * Queue the given account to be synced at the next poll, unless it has
   * already been reported or queued.
   *
   * @param account - The account to sync.
   */
  async #addAccountToQueue(account: InternalAccount): Promise<void> {
    await this.#mutex.runExclusive(async () => {
      this.update((state) => {
        enqueueAccounts(state, [account]);
      });
    });
  }

  /**
   * Remove the given account from the sync queue.
   *
   * @param account - The account address to remove.
   */
  async #removeAccountFromQueue(account: string): Promise<void> {
    await this.#mutex.runExclusive(async () => {
      this.update((state) => {
        for (const [entropySourceId, groupedAddresses] of Object.entries(
          state.syncQueue,
        )) {
          const index = groupedAddresses.findIndex(
            ({ address }) => address === account,
          );
          if (index === -1) {
            continue;
          }
          groupedAddresses.splice(index, 1);
          if (groupedAddresses.length === 0) {
            delete state.syncQueue[entropySourceId];
          }
          break;
        }
      });
    });
  }
}

/**
 * Extract bounded diagnostics without exposing messages, causes, or request data.
 *
 * @param error - The caught service or signing error.
 * @param stage - The operation stage that failed.
 * @returns Sanitized diagnostics to group by namespace.
 */
function getFailureDiagnostics(
  error: unknown,
  stage: ProfileMetricsFailure['stage'],
): Omit<ProfileMetricsFailure, 'namespace' | 'accountCount'> {
  if (error instanceof BrokenCircuitError) {
    return { stage, errorCategory: 'circuit_breaker', breakerStatus: 'open' };
  }
  if (
    error !== null &&
    typeof error === 'object' &&
    'httpStatus' in error &&
    typeof error.httpStatus === 'number' &&
    Number.isInteger(error.httpStatus) &&
    error.httpStatus >= 100 &&
    error.httpStatus <= 599
  ) {
    return {
      stage,
      errorCategory: 'http',
      httpStatus: error.httpStatus,
    };
  }
  if (error instanceof ProfileMetricsFetchError) {
    return { stage, errorCategory: 'network' };
  }
  return {
    stage,
    errorCategory: stage === 'sign' ? 'signing_failed' : 'unknown',
  };
}

/**
 * Classify all scopes into one bounded namespace without exporting chain IDs.
 *
 * @param account - The affected account.
 * @returns A single namespace, multiple, or unknown.
 */
function getTelemetryNamespace(
  account: AccountWithScopes,
): ProfileMetricsFailure['namespace'] {
  const namespaces = new Set<string>();
  for (const scope of account.scopes) {
    if (!isCaipChainId(scope)) {
      return 'unknown';
    }
    namespaces.add(parseCaipChainId(scope).namespace);
  }
  if (namespaces.size > 1) {
    return 'multiple';
  }
  const [namespace] = namespaces;
  switch (namespace) {
    case 'eip155':
    case 'solana':
    case 'bip122':
    case 'tron':
    case 'stellar':
      return namespace;
    default:
      return 'unknown';
  }
}

/**
 * Aggregate affected accounts by bounded diagnostic dimensions. Account groups
 * can overlap across stages, so their sum is not a unique failure count.
 *
 * @param failures - The summary to mutate.
 * @param accounts - Accounts affected by this failure.
 * @param diagnostic - Sanitized failure details.
 */
function addFailures(
  failures: ProfileMetricsFailure[],
  accounts: AccountWithScopes[],
  diagnostic: Omit<ProfileMetricsFailure, 'namespace' | 'accountCount'>,
): void {
  for (const account of accounts) {
    const namespace = getTelemetryNamespace(account);
    const existing = failures.find(
      (failure) =>
        failure.namespace === namespace &&
        failure.stage === diagnostic.stage &&
        failure.errorCategory === diagnostic.errorCategory &&
        failure.httpStatus === diagnostic.httpStatus &&
        failure.breakerStatus === diagnostic.breakerStatus,
    );
    if (existing) {
      existing.accountCount += 1;
    } else {
      failures.push({ ...diagnostic, namespace, accountCount: 1 });
    }
  }
}

/**
 * Retrieves the entropy source ID from the given account, if it exists.
 *
 * @param account - The account from which to retrieve the entropy source ID.
 * @returns The entropy source ID, or null if it does not exist.
 */
function getAccountEntropySourceId(account: InternalAccount): string | null {
  if (account.options.entropy?.type === 'mnemonic') {
    return account.options.entropy.id;
  }
  return null;
}

/**
 * Derive the account source to report for the given account, from its
 * entropy source and keyring type.
 *
 * @param account - The account to classify.
 * @returns The account source, or undefined for unrecognized keyring types
 * (the auth API rejects unknown values, so those are left untagged).
 */
function getAccountSource(account: InternalAccount): AccountSource | undefined {
  if (getAccountEntropySourceId(account) !== null) {
    return 'mnemonic';
  }
  switch (account.metadata.keyring.type) {
    case KeyringTypes.simple:
      return 'imported';
    case KeyringTypes.snap:
      return 'snap';
    case KeyringTypes.qr:
    case KeyringTypes.trezor:
    case KeyringTypes.oneKey:
    case KeyringTypes.ledger:
    case KeyringTypes.lattice:
      return 'hardware';
    default:
      return undefined;
  }
}

/**
 * Retrieves the canonical address of the given account, as expected by the
 * auth API (see {@link canonicalizeAddress}).
 *
 * @param account - The account whose address to canonicalize.
 * @returns The canonical address, or undefined when the account's namespace
 * has no canonical form (in which case it cannot produce a proof of
 * ownership either).
 */
function getCanonicalAddress(account: InternalAccount): string | undefined {
  try {
    const [scope] = account.scopes;
    if (!scope) {
      throw new Error(`Scope not found for account ${account.id}`);
    }
    return canonicalizeAddress(
      account.address,
      parseCaipChainId(scope).namespace,
    );
  } catch (error) {
    // Unsupported namespaces are an expected pass-through; anything
    // else is logged so a new namespace doesn't go unnoticed.
    if (!(error instanceof ProofUnsupportedNamespaceError)) {
      console.error(
        `Failed to canonicalize address for account ${account.id}:`,
        error,
      );
    }
    return undefined;
  }
}

/**
 * Convert an internal account to the payload stored in the sync queue and
 * submitted to the ProfileMetricsService.
 *
 * @param account - The internal account.
 * @returns The queued account, with a canonical address and, when known, an
 * account source.
 */
function toQueuedAccount(account: InternalAccount): AccountWithScopes {
  const accountSource = getAccountSource(account);
  return {
    address: getCanonicalAddress(account) ?? account.address,
    scopes: account.scopes,
    ...(accountSource ? { accountSource } : {}),
  };
}

/**
 * Push the given accounts onto the sync queue held in `state`, skipping any
 * whose canonical address has already been reported or is already queued.
 *
 * Duplicates must be caught here: two entries for one address would share a
 * single queue key, hence a single batch, and `#attachProofs` would sign the
 * same single-use nonce twice. The known addresses are collected into a set
 * once so that enqueuing `n` accounts stays linear.
 *
 * @param state - The controller state to mutate.
 * @param accounts - The accounts to enqueue.
 */
function enqueueAccounts(
  state: ProfileMetricsControllerState,
  accounts: InternalAccount[],
): void {
  const knownAddresses = new Set([
    ...state.reportedAccounts,
    ...Object.values(state.syncQueue).flatMap((batch) =>
      batch.map(({ address }) => address),
    ),
  ]);
  for (const account of accounts) {
    const queuedAccount = toQueuedAccount(account);
    if (knownAddresses.has(queuedAccount.address)) {
      continue;
    }
    knownAddresses.add(queuedAccount.address);
    const queueKey =
      getAccountEntropySourceId(account) ?? NON_MNEMONIC_QUEUE_KEY;
    (state.syncQueue[queueKey] ??= []).push(queuedAccount);
  }
}
