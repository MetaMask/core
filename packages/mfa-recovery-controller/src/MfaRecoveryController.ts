import type {
  ControllerGetStateAction,
  ControllerStateChangedEvent,
  StateMetadata,
} from '@metamask/base-controller';
import { BaseController } from '@metamask/base-controller';
import type { Messenger } from '@metamask/messenger';
import type {
  AuthenticationControllerRefreshCanonicalProfileIdAction,
  AuthenticationControllerRequestMfaApprovalAction,
} from '@metamask/profile-sync-controller/auth';
import type { SeedlessOnboardingControllerGetStateAction } from '@metamask/seedless-onboarding-controller';
import { bytesToHex, hexToBytes, isHexAddress } from '@metamask/utils';

import { decodeAuthControllerToken } from './auth-controller-token.js';
import {
  decryptFromPublic,
  encryptToPublic,
  fromBase64Url,
  generateWrapKey,
  hash,
  randomId,
  unixNow,
  wrapKeyId,
} from './crypto.js';
import {
  ConfirmedLeaseInterruptedError,
  IncompleteMutationError,
  MfaRecoveryError,
  MutationRejectedError,
  mutationSupersededError,
} from './errors.js';
import {
  authorizeEscrowsWithToken,
  countDistinctIdentifiers,
  findNewSiweIdentifiers,
  getIdentifierAuthMode,
  getSiweNamespace,
  MAX_IDENTIFIERS,
  MIN_IDENTIFIERS,
  requestIdentifierLogin,
  validateSeedlessAuthData,
} from './identifier-auth.js';
import type { MfaRecoveryControllerMethodActions } from './MfaRecoveryController-method-action-types.js';
import {
  assertPayloadHash,
  assertValidPendingOperation,
  hashPendingPayload,
  pendingPayloadHasIdentifiers,
} from './pending-operation-validation.js';
import type { KeptRecoverySecret } from './pending-operation-validation.js';
import {
  getAppliedMutationReceipts,
  verifyMutationReceipt,
} from './receipt-utils.js';
import {
  assertRecoveryLeaseProfile,
  checkLeaseDuration,
} from './recovery-lease.js';
import {
  assertSameVersion,
  assertEnrolledInEvery,
  getRejectionFromEveryEscrow,
  isFulfilledResult,
  planRepair,
  getEscrowIdentifiers,
  selectHighestConsistentVersion,
} from './replica-utils.js';
import { getRecoveryPhase } from './state-machine.js';
import {
  isTrustedIdentifier,
  toTrustedIdentifier,
} from './trusted-identifiers.js';
import type {
  AuthControllerToken,
  GetIdentifiersResponse,
  Identifier,
  IdentifierAuthorization,
  IdentifierSession,
  IdentifierWitness,
  KeyBoundCredential,
  Mutation,
  MutationPayload,
  MutationReceipt,
  PendingMutationPayload,
  PendingOperation,
  PendingRecoverySecretHex,
  PendingRegisterPayload,
  PendingUpdateIdentifiersPayload,
  PendingUpdateRecoverySecretPayload,
  RecoveryApproval,
  RecoveryEscrowProvider,
  RecoveryIdentifierAuthProvider,
  RecoveryIdentifiers,
  RecoveryLease,
  RecoveryLockProvider,
  RecoveryPhase,
  RecoveredSecret,
  RecoveryTrustedIdentifierStore,
  WrappedSecret,
  WritingPendingOperation,
} from './types.js';

const CONTROLLER_NAME = 'MfaRecoveryController';

const MAX_WRITE_APPROVAL_ATTEMPTS = 2;

// How far the device clock may run ahead of an escrow's.
const CLOCK_SKEW_SECONDS = 5 * 60;

const MESSENGER_EXPOSED_METHODS = [
  'acquireLock',
  'releaseLock',
  'trustIdentifier',
  'untrustPasskey',
  'isTrusted',
  'register',
  'updateRecoverySecret',
  'updateIdentifiers',
  'authenticateIdentifier',
  'getRecoverySecret',
  'getIdentifiers',
  'resume',
  'abort',
  'getPhase',
] as const;

export type MfaRecoveryControllerState = {
  /**
   * Recovery lock ID, reused when retrying, or `null`.
   */
  lockId: string | null;
  /**
   * Pending mutation, or `null` when idle. Its recovery secret, if any, is
   * held only in memory.
   */
  pendingOperation: PendingOperation | null;
};

const mfaRecoveryControllerMetadata = {
  lockId: {
    persist: true,
    includeInDebugSnapshot: false,
    includeInStateLogs: false,
    usedInUi: false,
  },
  pendingOperation: {
    persist: true,
    includeInDebugSnapshot: false,
    includeInStateLogs: false,
    usedInUi: false,
  },
} satisfies StateMetadata<MfaRecoveryControllerState>;

/**
 * @returns The default {@link MfaRecoveryController} state.
 */
export function getDefaultMfaRecoveryControllerState(): MfaRecoveryControllerState {
  return { lockId: null, pendingOperation: null };
}

export type MfaRecoveryControllerGetStateAction = ControllerGetStateAction<
  typeof CONTROLLER_NAME,
  MfaRecoveryControllerState
>;

export type MfaRecoveryControllerActions =
  | MfaRecoveryControllerGetStateAction
  | MfaRecoveryControllerMethodActions;

type AllowedActions =
  | AuthenticationControllerRefreshCanonicalProfileIdAction
  | AuthenticationControllerRequestMfaApprovalAction
  | SeedlessOnboardingControllerGetStateAction;

export type MfaRecoveryControllerStateChangedEvent =
  ControllerStateChangedEvent<
    typeof CONTROLLER_NAME,
    MfaRecoveryControllerState
  >;

export type MfaRecoveryControllerEvents =
  MfaRecoveryControllerStateChangedEvent;

type AllowedEvents = never;

export type MfaRecoveryControllerMessenger = Messenger<
  typeof CONTROLLER_NAME,
  MfaRecoveryControllerActions | AllowedActions,
  MfaRecoveryControllerEvents | AllowedEvents
>;

export type MfaRecoveryControllerOptions = {
  /**
   * The messenger suited for this controller.
   */
  messenger: MfaRecoveryControllerMessenger;

  /**
   * The desired state with which to initialize this controller. Missing
   * properties will be filled in with defaults.
   */
  state?: Partial<MfaRecoveryControllerState>;

  /**
   * Holds the per-profile recovery lease.
   */
  lockProvider: RecoveryLockProvider;

  /**
   * Obtains key-bound identifier tokens from an IdP.
   */
  identifierAuthProvider: RecoveryIdentifierAuthProvider;

  /**
   * Stores the identifiers user devices saw. Writes may only use these.
   */
  trustedIdentifierStore: RecoveryTrustedIdentifierStore;

  /**
   * Ordered, non-empty set of recovery escrow replicas. This is build-time
   * configuration; public methods cannot override it.
   */
  escrows: RecoveryEscrowProvider[];

  /**
   * Clock used for AuthController token expiry checks. Unix seconds.
   * Defaults to {@link unixNow}.
   */
  now?: () => number;
};

type MutateParams = {
  epoch: number;
} & (
  | {
      operation: 'register';
      payload: PendingRegisterPayload;
      recoverySecret: Uint8Array;
      identifier: null;
    }
  | {
      operation: 'updateRecoverySecret';
      payload: PendingUpdateRecoverySecretPayload;
      recoverySecret: Uint8Array;
      identifier: Identifier;
    }
  | {
      operation: 'updateIdentifiers';
      payload: PendingUpdateIdentifiersPayload;
      recoverySecret?: never;
      identifier: Identifier;
    }
);

/**
 * Coordinates MFA recovery secret replication across independent escrows.
 */
export class MfaRecoveryController extends BaseController<
  typeof CONTROLLER_NAME,
  MfaRecoveryControllerState,
  MfaRecoveryControllerMessenger
> {
  readonly #lockProvider: RecoveryLockProvider;

  readonly #identifierAuthProvider: RecoveryIdentifierAuthProvider;

  readonly #trustedIdentifierStore: RecoveryTrustedIdentifierStore;

  readonly #escrows: RecoveryEscrowProvider[];

  readonly #now: () => number;

  #lock: Promise<void> = Promise.resolve();

  #keptRecoverySecret: KeptRecoverySecret | null = null;

  constructor({
    messenger,
    state,
    lockProvider,
    identifierAuthProvider,
    trustedIdentifierStore,
    escrows,
    now = unixNow,
  }: MfaRecoveryControllerOptions) {
    if (escrows.length === 0) {
      throw new MfaRecoveryError(
        'At least one escrow is required',
        'empty_escrow_set',
      );
    }
    const escrowIds = escrows.map((escrow) => escrow.id);
    if (new Set(escrowIds).size !== escrowIds.length) {
      throw new MfaRecoveryError('Duplicate escrow id', 'duplicate_escrow_id');
    }

    super({
      messenger,
      metadata: mfaRecoveryControllerMetadata,
      name: CONTROLLER_NAME,
      state: {
        ...getDefaultMfaRecoveryControllerState(),
        ...state,
      },
    });

    this.#lockProvider = lockProvider;
    this.#identifierAuthProvider = identifierAuthProvider;
    this.#trustedIdentifierStore = trustedIdentifierStore;
    this.#escrows = [...escrows];
    this.#now = now;

    this.messenger.registerMethodActionHandlers(
      this,
      MESSENGER_EXPOSED_METHODS,
    );
  }

  /**
   * Ensures the current profile has a recovery lease. Hold it from the first
   * read through any Auth identifier changes and mutations.
   */
  async acquireLock(): Promise<void> {
    await this.#withLock(async () => await this.#acquireLease());
  }

  /**
   * Releases the lease. A pending mutation must finish first.
   */
  async releaseLock(): Promise<void> {
    await this.#withLock(async () => await this.#releaseLease());
  }

  /**
   * Records a passkey the device just created. `register` and
   * `updateIdentifiers` only accept recorded passkeys and the device's social
   * login, so a compromised Auth API cannot add its own.
   *
   * @param witness - What the device saw.
   */
  async trustIdentifier(witness: IdentifierWitness): Promise<void> {
    await this.#trustedIdentifierStore.add(toTrustedIdentifier(witness));
  }

  /**
   * Returns whether writes accept the identifier: a user device saw it, or it
   * is SIWE. Use it to pick from the identifiers Auth returns.
   *
   * @param identifier - An identifier from Auth.
   * @returns Whether the identifier is trusted.
   */
  async isTrusted(identifier: Identifier): Promise<boolean> {
    return (
      identifier.type === 'siwe' ||
      isTrustedIdentifier(
        identifier,
        await this.#trustedIdentifierStore.get(),
        this.messenger.call('SeedlessOnboardingController:getState'),
      )
    );
  }

  /**
   * Stops trusting a passkey, so a later approval cannot add it back. Call it
   * before removing the passkey from Auth.
   *
   * @param credentialId - The passkey's base64url WebAuthn credential ID.
   */
  async untrustPasskey(credentialId: string): Promise<void> {
    const id = bytesToHex(fromBase64Url(credentialId));
    for (const entry of await this.#trustedIdentifierStore.get()) {
      if (entry.credentialId === id) {
        await this.#trustedIdentifierStore.remove(entry);
      }
    }
  }

  /**
   * Creates version 1 of a recovery record.
   *
   * @param recoverySecret - Secret replicated in full to every escrow.
   * @param identifiers - Ownership-approved identifier set. Must contain at
   * least two identifiers.
   */
  async register(
    recoverySecret: Uint8Array,
    identifiers: Identifier[],
  ): Promise<void> {
    this.#assertValidIdentifiers(identifiers);
    this.#assertIdentifierSet(identifiers);
    await this.#assertTrusted(identifiers);
    await this.#mutate({
      operation: 'register',
      payload: { identifiers },
      recoverySecret,
      identifier: null,
      epoch: 0,
    });
  }

  /**
   * Replaces the recovery secret.
   *
   * @param identifier - Currently registered identifier used to authorize.
   * @param recoverySecret - New secret.
   * @param epoch - Current recovery version, used as `expectedVersion`.
   */
  async updateRecoverySecret(
    identifier: Identifier,
    recoverySecret: Uint8Array,
    epoch: number,
  ): Promise<void> {
    this.#assertValidIdentifiers([identifier]);
    await this.#mutate({
      operation: 'updateRecoverySecret',
      payload: {},
      recoverySecret,
      identifier,
      epoch,
    });
  }

  /**
   * Replaces the complete identifier set.
   *
   * @param identifier - Currently registered identifier used to authorize.
   * @param identifiers - New identifier set. Must contain at least two
   * identifiers.
   * @param epoch - Current recovery version, used as `expectedVersion`.
   */
  async updateIdentifiers(
    identifier: Identifier,
    identifiers: Identifier[],
    epoch: number,
  ): Promise<void> {
    this.#assertValidIdentifiers([identifier, ...identifiers]);
    this.#assertIdentifierSet(identifiers);
    await this.#assertTrusted(identifiers);
    await this.#mutate({
      operation: 'updateIdentifiers',
      payload: { identifiers },
      identifier,
      epoch,
    });
  }

  /**
   * Authenticates an identifier with a single login. Returns an ephemeral
   * {@link IdentifierSession} for {@link getRecoverySecret}. For seedless
   * social logins, the session also carries `seedlessAuthData` for
   * `SeedlessOnboardingController.authenticate`. Callers decide whether they
   * need `seedlessAuthData` (and its `revokeToken`), drop it after seedless
   * authenticate, and keep the key-bound session fields for recovery reads.
   *
   * @param identifier - Identifier to authenticate.
   * @returns Session for recovery reads, with seedless auth data when the
   * login returned it.
   */
  async authenticateIdentifier(
    identifier: Identifier,
  ): Promise<IdentifierSession> {
    this.#assertValidIdentifiers([identifier]);
    const requestId = randomId();
    const ephemeral = await generateWrapKey();
    const pkE = ephemeral.publicKey;
    const requestHash = await hash({
      operation: 'getRecoverySecret',
      requestId,
      pkE,
    });
    const { seedlessAuthData, ...credential } = await requestIdentifierLogin({
      identifier,
      requestHash,
      now: this.#now(),
      identifierAuthProvider: this.#identifierAuthProvider,
    });
    return {
      ...credential,
      requestId,
      ephemeralPrivateKey: ephemeral.privateKey,
      pkE,
      ...(seedlessAuthData === undefined
        ? {}
        : {
            seedlessAuthData: validateSeedlessAuthData(
              seedlessAuthData,
              identifier,
            ),
          }),
    };
  }

  /**
   * Reads the recovery secret from available escrows and returns the highest
   * consistent version. `epoch` is the current recovery version and is required
   * by later mutations. Does not wait for a pending mutation to be repaired.
   *
   * @param session - Identifier authentication session used to authorize the
   * read.
   * @returns Recovered secret bytes and the selected epoch.
   */
  async getRecoverySecret(
    session: IdentifierSession,
  ): Promise<RecoveredSecret> {
    return await this.#withLock(
      async () =>
        await this.#readRecoverySecret(
          session,
          await this.#getReadableEscrows(this.#escrows),
        ),
    );
  }

  /**
   * Reads the enrolled identifiers from every escrow, with Auth's current
   * identifiers. Needs no recent MFA, so a new device can build an
   * {@link updateIdentifiers} call from it. Throws `replica_lagging` when
   * escrows are at different versions.
   *
   * @returns Enrolled identifiers, `epoch`, and Auth's identifiers.
   */
  async getIdentifiers(): Promise<RecoveryIdentifiers> {
    return await this.#withLock(async () => {
      const { escrowIdentifiers, authIdentifiers } = await this.#readReplicas(
        this.#escrows,
      );
      assertSameVersion(escrowIdentifiers);
      const hashes = await Promise.all(
        escrowIdentifiers.map(
          async ({ identifiers }) => await hash(identifiers),
        ),
      );
      if (new Set(hashes).size !== 1) {
        throw new MfaRecoveryError('Replica corruption', 'replica_corruption');
      }
      const [{ identifiers, version: epoch }] = escrowIdentifiers;
      return { identifiers, epoch, authIdentifiers };
    });
  }

  /**
   * Completes a persisted pending mutation. With none pending and an
   * `identifier`, copies the highest escrow record to escrows one version
   * behind it; pass an identifier when a mutation fails with
   * `replica_lagging`. Clears a `writing` mutation, throwing
   * `MutationRejectedError`, once its approval expired more than 5 minutes ago
   * and no escrow applied it.
   *
   * The recovery secret of a pending `register` or `updateRecoverySecret` is
   * held only in memory. After a restart, a `writing` one reads it back from an
   * escrow that applied it, with the update's identifier or, for `register`,
   * `identifier`. Without such an escrow it throws
   * `recovery_secret_unavailable` until the approval expires. An
   * `authorizing` one reached no escrow, so it is cleared, throwing
   * `MutationRejectedError`.
   *
   * @param identifier - Enrolled identifier that authorizes the repair,
   * replaces the one authorizing a pending update (e.g. if it was lost), or
   * reads back the recovery secret of a pending `register`.
   */
  async resume(identifier?: Identifier): Promise<void> {
    const hadPending = await this.#withLock(async () => {
      const pending = await this.#loadPending();
      if (pending) {
        await this.#finishPendingMutation(
          identifier && pending.identifier
            ? { ...pending, identifier }
            : pending,
          identifier,
        );
      }
      return pending !== null;
    });
    if (!hadPending && identifier) {
      await this.#repairReplicas(identifier);
    }
  }

  /**
   * Drops `authorizing` pending. Drops `writing` pending only once its approval
   * expired more than 5 minutes ago and no escrow applied it; otherwise finish
   * it with {@link resume}.
   */
  async abort(): Promise<void> {
    await this.#withLock(async () => {
      const pending = await this.#loadPending();
      if (pending?.phase === 'writing' && !(await this.#isUnapplied(pending))) {
        throw new MfaRecoveryError(
          'Cannot abort a mutation that may have been applied',
          'abort_not_allowed',
        );
      }
      if (pending) {
        await this.#clearPending();
      }
    });
  }

  /**
   * @returns Current recovery phase.
   */
  async getPhase(): Promise<RecoveryPhase> {
    return await this.#withLock(async () =>
      getRecoveryPhase(await this.#loadPending()),
    );
  }

  // No write can land after its approval expires, and escrow versions only
  // grow, so every target escrow below `newVersion` means none applied it.
  async #isUnapplied({
    mutation,
    authControllerToken,
  }: WritingPendingOperation): Promise<boolean> {
    if (!this.#isExpiredForEscrows(authControllerToken)) {
      return false;
    }
    const escrows = this.#getTargetEscrows(mutation);
    const approval = await this.#authorizeProfileRead(mutation, escrows);
    const results = await Promise.allSettled(
      escrows.map(async (escrow) => await escrow.getIdentifiers(approval)),
    );
    return results.every(
      (result) =>
        isFulfilledResult(result) && result.value.version < mutation.newVersion,
    );
  }

  #isExpiredForEscrows(token: AuthControllerToken): boolean {
    const claims = decodeAuthControllerToken(token);
    return (
      claims === undefined || claims.exp + CLOCK_SKEW_SECONDS <= this.#now()
    );
  }

  async #mutate(params: MutateParams, escrows = this.#escrows): Promise<void> {
    const { operation, payload, identifier, epoch } = params;
    if (params.recoverySecret?.length === 0) {
      throw new MfaRecoveryError(
        'The recovery secret must not be empty',
        'invalid_recovery_secret',
      );
    }
    const recoverySecret =
      params.recoverySecret === undefined
        ? undefined
        : bytesToHex(params.recoverySecret);
    await this.#withLock(async () => {
      if (await this.#loadPending()) {
        throw new MfaRecoveryError(
          'A pending mutation must be resumed or aborted first',
          'pending_mutation',
        );
      }

      const { escrowIdentifiers } = await this.#readReplicas(escrows);
      assertSameVersion(escrowIdentifiers);
      assertEnrolledInEvery(escrowIdentifiers, identifier);

      const profileId = await this.messenger.call(
        'AuthenticationController:refreshCanonicalProfileId',
      );
      const audiences = escrows.map((escrow) => escrow.id);
      const currentVersion = this.#resolveCurrentRecoveryVersion(epoch);
      const payloadHash = await hashPendingPayload(payload, recoverySecret);

      const mutationFields = {
        id: randomId(),
        profileId,
        operation,
        expectedVersion: currentVersion,
        newVersion: currentVersion + 1,
        payloadHash,
        audiences,
      };
      const mutation: Mutation = {
        ...mutationFields,
        requestHash: await hash(mutationFields),
      };

      const pending: PendingOperation = {
        phase: 'authorizing',
        mutation,
        payload,
        identifier,
      };
      this.#keptRecoverySecret =
        recoverySecret === undefined
          ? null
          : { mutationId: mutation.id, recoverySecret };
      await this.#persistPending(pending);

      await this.#replicateMutation(await this.#authorizeWrite(pending));
    });
  }

  // Checks the approval covers the mutation before any proof or write.
  async #authorizeWrite(
    pending: PendingOperation,
  ): Promise<WritingPendingOperation> {
    const { approval, identifiers } = await this.#requestWriteApproval(
      pending.mutation,
    );
    const isRenewal = pending.phase === 'writing';
    const writing: WritingPendingOperation = {
      ...pending,
      phase: 'writing',
      authControllerToken: approval,
      approvedIdentifiers: identifiers,
      receipts: isRenewal ? pending.receipts : [],
    };
    await this.#assertPending(writing);
    return writing;
  }

  async #requestWriteApproval(mutation: Mutation): Promise<RecoveryApproval> {
    const request = {
      requestHash: mutation.requestHash,
      audiences: this.#getTargetEscrows(mutation).map(
        (escrow) => escrow.authAudience,
      ),
      requireTwoFactor: true,
    };

    let requiredSeconds: number | undefined;
    for (let attempt = 0; attempt < MAX_WRITE_APPROVAL_ATTEMPTS; attempt += 1) {
      const lease = await this.#acquireLease(requiredSeconds);
      assertRecoveryLeaseProfile(lease, mutation.profileId);
      const approval = await this.#authorizeRecoveryRequest(request);
      if (checkLeaseDuration(lease.remainingSeconds(), approval.expiresIn)) {
        return approval;
      }
      requiredSeconds = approval.expiresIn;
    }
    throw new MfaRecoveryError(
      'Recovery lease does not cover the write approval',
      'recovery_lock_unavailable',
    );
  }

  async #authorizeRecoveryRequest({
    requestHash,
    audiences,
    requireTwoFactor,
  }: {
    requestHash: string;
    audiences: string[];
    requireTwoFactor?: boolean;
  }): Promise<RecoveryApproval> {
    const { approval, identifiers, expiresIn } = await this.messenger.call(
      'AuthenticationController:requestMfaApproval',
      {
        requestHash,
        audiences,
        requireVerification: requireTwoFactor === true,
        includeIdentifiers: true,
        reason: { operation: 'mfa_recovery' },
      },
    );
    return { approval, identifiers: identifiers ?? [], expiresIn };
  }

  async #finishPendingMutation(
    pending: PendingOperation,
    readIdentifier?: Identifier,
  ): Promise<void> {
    if (pending.phase === 'authorizing') {
      if (
        pending.mutation.operation !== 'updateIdentifiers' &&
        this.#getKeptRecoverySecret(pending.mutation) === undefined
      ) {
        await this.#clearPending();
        throw new MutationRejectedError(
          'The recovery secret of a mutation no escrow received was not kept',
        );
      }
      await this.#assertEscrowsAvailable(
        this.#getTargetEscrows(pending.mutation),
      );
      await this.#replicateMutation(await this.#authorizeWrite(pending));
      return;
    }

    // writing phase
    await this.#replicateMutation(pending, readIdentifier);
  }

  async #replicateMutation(
    pending: WritingPendingOperation,
    readIdentifier?: Identifier,
  ): Promise<void> {
    const prepared = await this.#prepareWrite(pending, readIdentifier);
    if (!prepared) {
      return;
    }
    const { writing, remainingEscrows, escrowIdentifiers, recoverySecret } =
      prepared;
    const { mutation } = writing;
    const authorizations = await this.#authorizeEscrows(
      writing,
      remainingEscrows,
      escrowIdentifiers,
    );
    const payloads = await Promise.all(
      remainingEscrows.map(async (escrow) =>
        this.#payloadForEscrow(writing.payload, recoverySecret, escrow),
      ),
    );

    await this.#persistPending(writing);
    const results = await Promise.allSettled(
      remainingEscrows.map((escrow, index) =>
        escrow.applyMutation(
          mutation,
          writing.authControllerToken,
          authorizations[index],
          payloads[index],
          writing.approvedIdentifiers,
        ),
      ),
    );

    const { receipts, hasInvalidReceipt } = await this.#collectMutationReceipts(
      results,
      remainingEscrows,
      mutation,
      writing.receipts,
    );
    const rejection = getRejectionFromEveryEscrow(results);
    if (rejection) {
      await this.#clearPending();
      throw rejection;
    }
    await this.#persistPending({ ...writing, receipts });

    if (hasInvalidReceipt) {
      throw new MfaRecoveryError('Invalid mutation receipt', 'invalid_receipt');
    }

    if (
      new Set(receipts.map((receipt) => receipt.escrowId)).size !==
      mutation.audiences.length
    ) {
      throw new IncompleteMutationError(mutation.id);
    }
    await this.#clearPending();
  }

  // Finds the escrows left to write. Renews an expired approval only if any
  // are left.
  async #prepareWrite(
    pending: WritingPendingOperation,
    readIdentifier?: Identifier,
  ): Promise<{
    writing: WritingPendingOperation;
    remainingEscrows: RecoveryEscrowProvider[];
    escrowIdentifiers: GetIdentifiersResponse[];
    recoverySecret: PendingRecoverySecretHex | undefined;
  } | null> {
    const { mutation } = pending;
    const remainingEscrows = await this.#getRemainingEscrows(pending);
    if (remainingEscrows.length === 0) {
      await this.#clearPending();
      return null;
    }

    let approval = pending.authControllerToken;
    if (this.#isApprovalExpired(approval)) {
      // Reads with a read-only approval, which needs no 2FA.
      approval = await this.#authorizeProfileRead(mutation, remainingEscrows);
    }
    const escrowIdentifiers = await getEscrowIdentifiers(
      remainingEscrows,
      approval,
    );
    const writtenEscrows = remainingEscrows.filter(
      (_, index) =>
        escrowIdentifiers[index].version !== mutation.expectedVersion,
    );
    if (writtenEscrows.length > 0) {
      return await this.#prepareWrite(
        await this.#withAppliedMutationReceipts(
          pending,
          writtenEscrows,
          approval,
        ),
        readIdentifier,
      );
    }

    // No escrow applied it and none can now. Renewing would only prompt for
    // MFA again.
    if (
      pending.receipts.length === 0 &&
      this.#isExpiredForEscrows(pending.authControllerToken)
    ) {
      await this.#clearPending();
      throw new MutationRejectedError(
        'No escrow applied the mutation before its approval expired',
      );
    }

    // `resume` can replace the identifier, so check its enrollment again.
    assertEnrolledInEvery(escrowIdentifiers, pending.identifier);
    const recoverySecret = await this.#loadRecoverySecret(
      pending,
      readIdentifier,
    );
    // Reading the secret back can outlast the approval.
    const writing = this.#isApprovalExpired(pending.authControllerToken)
      ? await this.#authorizeWrite(pending)
      : pending;
    return { writing, remainingEscrows, escrowIdentifiers, recoverySecret };
  }

  #isApprovalExpired(token: AuthControllerToken): boolean {
    const claims = decodeAuthControllerToken(token);
    return claims === undefined || claims.exp <= this.#now();
  }

  // Fetches the receipts this client never got for escrows it already wrote,
  // so they are not written again. Clears the mutation if another client
  // wrote any of them instead.
  async #withAppliedMutationReceipts(
    pending: WritingPendingOperation,
    writtenEscrows: RecoveryEscrowProvider[],
    approval: AuthControllerToken,
  ): Promise<WritingPendingOperation> {
    const receipts = await getAppliedMutationReceipts(
      writtenEscrows,
      approval,
      pending.mutation,
    );
    if (!receipts) {
      await this.#clearPending();
      throw mutationSupersededError();
    }
    return { ...pending, receipts: [...pending.receipts, ...receipts] };
  }

  // Runs outside the controller lock: `#mutate` and `getRecoverySecret` take it.
  async #repairReplicas(identifier: Identifier): Promise<void> {
    this.#assertValidIdentifiers([identifier]);
    const { escrowIdentifiers } = await this.#readReplicas(this.#escrows);
    const plan = await planRepair(this.#escrows, escrowIdentifiers);
    if (!plan) {
      return;
    }
    // Lagging escrows are at `epoch - 1`: replay the write they missed.
    const { operation, epoch, identifiers, laggingEscrows } = plan;
    if (operation === 'updateIdentifiers') {
      await this.#mutate(
        {
          operation,
          payload: { identifiers },
          identifier,
          epoch: epoch - 1,
        },
        laggingEscrows,
      );
      return;
    }

    const secret = await this.getRecoverySecret(
      await this.authenticateIdentifier(identifier),
    );
    if (secret.epoch !== epoch) {
      throw new MfaRecoveryError(
        'Could not read the highest escrow record',
        'read_failed',
      );
    }
    const { recoverySecret } = secret;
    await this.#mutate(
      operation === 'register'
        ? {
            operation,
            payload: { identifiers },
            recoverySecret,
            identifier: null,
            epoch: 0,
          }
        : {
            operation,
            payload: {},
            recoverySecret,
            identifier,
            epoch: epoch - 1,
          },
      laggingEscrows,
    );
  }

  /**
   * The recovery secret is not persisted. After a restart, reads it back from
   * the escrows that applied the mutation.
   *
   * @param writing - Writing pending mutation, with receipts from every
   * escrow that applied it.
   * @param readIdentifier - Identifier that reads a pending `register`.
   * @returns The recovery secret, or `undefined` for `updateIdentifiers`.
   */
  async #loadRecoverySecret(
    writing: WritingPendingOperation,
    readIdentifier: Identifier | undefined,
  ): Promise<PendingRecoverySecretHex | undefined> {
    const { mutation } = writing;
    if (mutation.operation === 'updateIdentifiers') {
      return undefined;
    }
    const kept = this.#getKeptRecoverySecret(mutation);
    if (kept !== undefined) {
      return kept;
    }
    const appliedEscrows = this.#getTargetEscrows(mutation).filter(({ id }) =>
      writing.receipts.some((receipt) => receipt.escrowId === id),
    );
    if (appliedEscrows.length === 0) {
      throw new MfaRecoveryError(
        'The recovery secret was not kept and no escrow applied the mutation; abort it once its approval expires',
        'recovery_secret_unavailable',
      );
    }
    const identifier = writing.identifier ?? readIdentifier;
    if (identifier === undefined) {
      throw new MfaRecoveryError(
        'Resume with an enrolled identifier to read back the recovery secret',
        'identifier_required',
      );
    }
    const available = await this.#getReadableEscrows(appliedEscrows);
    const secret = await this.#readRecoverySecret(
      await this.authenticateIdentifier(identifier),
      available,
      mutation.profileId,
    );
    if (secret.epoch !== mutation.newVersion) {
      throw new MfaRecoveryError(
        'Could not read the recovery secret the mutation wrote',
        'read_failed',
      );
    }
    const recoverySecret = bytesToHex(secret.recoverySecret);
    await assertPayloadHash(mutation, writing.payload, recoverySecret);
    this.#keptRecoverySecret = { mutationId: mutation.id, recoverySecret };
    return recoverySecret;
  }

  #getKeptRecoverySecret(
    mutation: Mutation,
  ): PendingRecoverySecretHex | undefined {
    const kept = this.#keptRecoverySecret;
    return kept?.mutationId === mutation.id ? kept.recoverySecret : undefined;
  }

  // `profileId` binds a read-back to the pending mutation's profile.
  async #readRecoverySecret(
    session: IdentifierSession,
    available: RecoveryEscrowProvider[],
    profileId?: string,
  ): Promise<RecoveredSecret> {
    const { token, requestId, pkE } = session;
    this.#assertValidIdentifiers([token.identifier]);
    const requestHash = await hash({
      operation: 'getRecoverySecret',
      requestId,
      pkE,
    });
    if (token.requestHash !== requestHash) {
      throw new MfaRecoveryError(
        'Invalid identifier session',
        'invalid_identifier_session',
      );
    }
    const { approval } = await this.#authorizeRecoveryRequest({
      requestHash,
      audiences: available.map((escrow) => escrow.authAudience),
      requireTwoFactor: true,
    });
    if (
      profileId !== undefined &&
      decodeAuthControllerToken(approval)?.sub !== profileId
    ) {
      throw new MfaRecoveryError(
        'Pending mutation is for another profile',
        'invalid_pending_operation',
      );
    }
    const authorizedEscrows = await authorizeEscrowsWithToken({
      escrows: available,
      credentials: [
        {
          token: session.token,
          proofPrivateKey: session.proofPrivateKey,
        },
      ],
      authControllerToken: approval,
    });
    const results = await Promise.allSettled(
      authorizedEscrows.map(async ({ escrow, authorizations }) => {
        const [authorization] = authorizations;
        const response = await escrow.getSecret(
          approval,
          authorization,
          requestId,
          pkE,
        );
        if (response.wrapKeyId !== (await wrapKeyId(escrow.wrapPublicKey))) {
          throw new MfaRecoveryError(
            'Unexpected wrap key',
            'wrap_key_mismatch',
          );
        }
        return {
          escrowId: escrow.id,
          recoverySecret: await decryptFromPublic(
            session.ephemeralPrivateKey,
            escrow.wrapPublicKey,
            response.recoverySecret.ciphertext,
          ),
          version: response.version,
        };
      }),
    );
    const selected = selectHighestConsistentVersion(results);
    return {
      recoverySecret: selected.recoverySecret,
      epoch: selected.version,
    };
  }

  async #authorizeRead(
    escrows: RecoveryEscrowProvider[],
  ): Promise<RecoveryApproval> {
    return await this.#authorizeRecoveryRequest({
      requestHash: await hash({ operation: 'getIdentifiers' }),
      audiences: escrows.map((escrow) => escrow.authAudience),
    });
  }

  async #authorizeProfileRead(
    mutation: Mutation,
    escrows: RecoveryEscrowProvider[],
  ): Promise<AuthControllerToken> {
    const { approval } = await this.#authorizeRead(escrows);
    if (decodeAuthControllerToken(approval)?.sub !== mutation.profileId) {
      throw new MfaRecoveryError(
        'Pending mutation is for another profile',
        'invalid_pending_operation',
      );
    }
    return approval;
  }

  // Reads the escrows with a read-only approval, which also returns Auth's
  // identifiers.
  async #readReplicas(escrows: RecoveryEscrowProvider[]): Promise<{
    escrowIdentifiers: GetIdentifiersResponse[];
    authIdentifiers: Identifier[];
  }> {
    const { approval, identifiers } = await this.#authorizeRead(escrows);
    return {
      escrowIdentifiers: await getEscrowIdentifiers(escrows, approval),
      authIdentifiers: identifiers,
    };
  }

  #getTargetEscrows(mutation: Mutation): RecoveryEscrowProvider[] {
    return this.#escrows.filter(({ id }) => mutation.audiences.includes(id));
  }

  async #assertEscrowsAvailable(
    escrows: RecoveryEscrowProvider[],
  ): Promise<void> {
    const availableEscrows = await this.#getAvailableEscrows(escrows);
    // Do we want to wait for all escrows to be available?
    if (availableEscrows.length !== escrows.length) {
      throw new MfaRecoveryError(
        'All configured escrows are required for mutation',
        'escrow_unavailable',
      );
    }
  }

  async #getRemainingEscrows(
    pending: WritingPendingOperation,
  ): Promise<RecoveryEscrowProvider[]> {
    const { mutation } = pending;
    const remainingEscrows: RecoveryEscrowProvider[] = [];
    for (const escrow of this.#getTargetEscrows(mutation)) {
      const receipt = pending.receipts.find(
        (item) => item.escrowId === escrow.id,
      );
      if (receipt === undefined) {
        remainingEscrows.push(escrow);
        continue;
      }
      if (!(await verifyMutationReceipt(receipt, mutation, escrow))) {
        throw new MfaRecoveryError(
          'Invalid mutation receipt',
          'invalid_receipt',
        );
      }
    }
    if (
      remainingEscrows.length + pending.receipts.length !==
      mutation.audiences.length
    ) {
      throw new MfaRecoveryError(
        'Receipt escrow is not configured',
        'unknown_receipt_escrow',
      );
    }
    return remainingEscrows;
  }

  async #collectMutationReceipts(
    results: PromiseSettledResult<MutationReceipt>[],
    escrows: RecoveryEscrowProvider[],
    mutation: Mutation,
    existingReceipts: MutationReceipt[],
  ): Promise<{ receipts: MutationReceipt[]; hasInvalidReceipt: boolean }> {
    const receipts = [...existingReceipts];
    let hasInvalidReceipt = false;
    for (const [index, result] of results.entries()) {
      if (!isFulfilledResult(result)) {
        continue;
      }
      const escrow = escrows[index];
      if (!(await verifyMutationReceipt(result.value, mutation, escrow))) {
        hasInvalidReceipt = true;
        continue;
      }
      receipts.push(result.value);
    }
    return { receipts, hasInvalidReceipt };
  }

  /**
   * Proves the update's enrolled identifier and each SIWE identifier the
   * escrows have not enrolled, all against one challenge per escrow.
   *
   * @param writing - Writing pending mutation.
   * @param escrows - Escrows to authorize.
   * @param escrowIdentifiers - Their identifiers and versions, in `escrows`
   * order.
   * @returns Each escrow's identifier authorizations, in `escrows` order.
   */
  async #authorizeEscrows(
    writing: WritingPendingOperation,
    escrows: RecoveryEscrowProvider[],
    escrowIdentifiers: GetIdentifiersResponse[],
  ): Promise<IdentifierAuthorization[][]> {
    const identifiers = [
      ...(writing.identifier ? [writing.identifier] : []),
      ...findNewSiweIdentifiers(writing, escrowIdentifiers),
    ];
    if (identifiers.length === 0) {
      return escrows.map(() => []);
    }
    const credentials: KeyBoundCredential[] = [];
    for (const identifier of identifiers) {
      getIdentifierAuthMode(identifier.type);
      const { token, proofPrivateKey } = await requestIdentifierLogin({
        identifier,
        requestHash: writing.mutation.requestHash,
        now: this.#now(),
        identifierAuthProvider: this.#identifierAuthProvider,
      });
      credentials.push({ token, proofPrivateKey });
    }
    const authorized = await authorizeEscrowsWithToken({
      escrows,
      credentials,
      authControllerToken: writing.authControllerToken,
    });
    if (authorized.length !== escrows.length) {
      throw new MfaRecoveryError(
        'Unable to authorize every escrow',
        'identifier_auth_failed',
      );
    }
    return authorized.map(({ authorizations }) => authorizations);
  }

  async #payloadForEscrow(
    payload: PendingMutationPayload,
    recoverySecret: PendingRecoverySecretHex | undefined,
    escrow: RecoveryEscrowProvider,
  ): Promise<MutationPayload> {
    if (recoverySecret === undefined) {
      return {
        identifiers: (payload as PendingUpdateIdentifiersPayload).identifiers,
      };
    }
    const wrapped = await this.#wrapRecoverySecret(
      hexToBytes(recoverySecret),
      escrow.wrapPublicKey,
    );
    if (pendingPayloadHasIdentifiers(payload)) {
      return {
        identifiers: payload.identifiers,
        recoverySecret: wrapped,
      };
    }
    return { recoverySecret: wrapped };
  }

  #resolveCurrentRecoveryVersion(epoch: number): number {
    if (!Number.isInteger(epoch) || epoch < 0) {
      throw new MfaRecoveryError('Invalid epoch', 'invalid_epoch');
    }
    return epoch;
  }

  async #getReadableEscrows(
    escrows: RecoveryEscrowProvider[],
  ): Promise<RecoveryEscrowProvider[]> {
    const available = await this.#getAvailableEscrows(escrows);
    if (available.length === 0) {
      throw new MfaRecoveryError(
        'No escrow is available',
        'no_available_escrow',
      );
    }
    return available;
  }

  async #getAvailableEscrows(
    escrows: RecoveryEscrowProvider[] = this.#escrows,
  ): Promise<RecoveryEscrowProvider[]> {
    const flags = await Promise.allSettled(
      escrows.map(async (escrow) => ({
        escrow,
        available: await escrow.isAvailable(),
      })),
    );
    return flags.flatMap((result) =>
      isFulfilledResult(result) && result.value.available
        ? [result.value.escrow]
        : [],
    );
  }

  #assertValidIdentifiers(identifiers: Identifier[]): void {
    for (const identifier of identifiers) {
      getIdentifierAuthMode(identifier.type);
      if (
        identifier.type === 'siwe' &&
        (!isHexAddress(identifier.value.toLowerCase()) ||
          identifier.namespace !== getSiweNamespace(identifier))
      ) {
        throw new MfaRecoveryError(
          'SIWE value must be an address and namespace the verifier domain:chainId',
          'invalid_identifier',
        );
      }
    }
  }

  // SIWE identifiers are proven by their own authorizations.
  async #assertTrusted(identifiers: Identifier[]): Promise<void> {
    const trusted = await this.#trustedIdentifierStore.get();
    const socialLogin = this.messenger.call(
      'SeedlessOnboardingController:getState',
    );
    if (
      identifiers.some(
        (identifier) =>
          identifier.type !== 'siwe' &&
          !isTrustedIdentifier(identifier, trusted, socialLogin),
      )
    ) {
      throw new MfaRecoveryError(
        'Identifier was not seen on a user device; call trustIdentifier first',
        'untrusted_identifier',
      );
    }
  }

  #assertIdentifierSet(identifiers: Identifier[]): void {
    const distinct = countDistinctIdentifiers(identifiers);
    if (distinct < MIN_IDENTIFIERS) {
      throw new MfaRecoveryError(
        `Requires at least ${MIN_IDENTIFIERS} identifiers`,
        'too_few_identifiers',
      );
    }
    if (distinct !== identifiers.length) {
      throw new MfaRecoveryError(
        'Duplicate identifier',
        'duplicate_identifier',
      );
    }
    if (identifiers.length > MAX_IDENTIFIERS) {
      throw new MfaRecoveryError(
        `Supports at most ${MAX_IDENTIFIERS} identifiers`,
        'too_many_identifiers',
      );
    }
  }

  async #wrapRecoverySecret(
    plaintext: Uint8Array,
    wrapPublicKey: Uint8Array,
  ): Promise<WrappedSecret> {
    const ephemeral = await generateWrapKey();
    return {
      pkE: ephemeral.publicKey,
      ciphertext: await encryptToPublic(
        ephemeral.privateKey,
        wrapPublicKey,
        plaintext,
      ),
    };
  }

  async #loadPending(): Promise<PendingOperation | null> {
    const { pendingOperation } = this.state;
    if (pendingOperation === null) {
      return null;
    }
    await this.#assertPending(pendingOperation);
    return pendingOperation;
  }

  async #persistPending(operation: PendingOperation): Promise<void> {
    await this.#assertPending(operation);
    this.update((state) => {
      state.pendingOperation = operation;
    });
  }

  async #assertPending(pending: unknown): Promise<void> {
    await assertValidPendingOperation(
      pending,
      this.#escrows.map((escrow) => escrow.id),
      this.#keptRecoverySecret ?? undefined,
    );
  }

  async #clearPending(): Promise<void> {
    this.#keptRecoverySecret = null;
    this.update((state) => {
      state.pendingOperation = null;
    });
  }

  async #acquireLease(requiredSeconds?: number): Promise<RecoveryLease> {
    const lockId = this.state.lockId ?? randomId();
    this.update((state) => {
      state.lockId = lockId;
    });
    try {
      return await this.#lockProvider.acquire(lockId, requiredSeconds);
    } catch (error) {
      // A conflict means another ID holds the lease. Other failures may have
      // acquired it, so keep the ID for a retry.
      if (
        error instanceof MfaRecoveryError &&
        error.code === 'recovery_lock_conflict'
      ) {
        this.update((state) => {
          state.lockId = null;
        });
      } else if (error instanceof ConfirmedLeaseInterruptedError) {
        // The POST finished, so cleanup cannot overtake this acquire.
        await this.#releaseLease().catch(() => undefined);
      }
      throw error;
    }
  }

  async #releaseLease(): Promise<void> {
    if (await this.#loadPending()) {
      throw new MfaRecoveryError(
        'A pending mutation must be resumed or aborted first',
        'pending_mutation',
      );
    }
    const { lockId } = this.state;
    if (lockId === null) {
      return;
    }
    try {
      await this.#lockProvider.release(lockId);
    } catch (error) {
      // A conflict means another ID holds the lease, so it is not ours.
      if (
        !(error instanceof MfaRecoveryError) ||
        error.code !== 'recovery_lock_conflict'
      ) {
        throw error;
      }
    }
    this.update((state) => {
      state.lockId = null;
    });
  }

  async #withLock<ReturnValue>(
    fn: () => Promise<ReturnValue>,
  ): Promise<ReturnValue> {
    const run = this.#lock.then(fn, fn);
    this.#lock = run.then(
      () => undefined,
      () => undefined,
    );
    return await run;
  }
}
