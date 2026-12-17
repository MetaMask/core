import type { AnalyticsTrackingEvent } from '@metamask/analytics-controller';
import { areUint8ArraysEqual } from '@metamask/byte-utils';
import type {
  FetchedSecretDataItem,
  KeyPair,
  ToprfSecureBackup,
} from '@metamask/toprf-secure-backup';
import { EncAccountDataType } from '@metamask/toprf-secure-backup';

import {
  controllerName,
  PrimarySrpRepairEventStatus,
  PrimarySrpRepairFailureReason,
  PrimarySrpRepairFailureStage,
  PrimarySrpRepairPrimaryWrite,
  PrimarySrpRepairStatus,
  PrimarySrpRepairType,
  SecretType,
} from '../constants.js';
import { createModuleLogger, projectLogger } from '../logger.js';
import { SecretMetadata } from '../SecretMetadata.js';
import type {
  PrimarySrpRepairPlan,
  PrimarySrpRepairResult,
  PrimarySrpRepairWrites,
} from '../types.js';
import {
  assertIdentityUnchanged,
  getMetadataSchemaVersion,
  InvalidPrimarySecretDataTypeError,
  isPrimarySecretCandidate,
  parseSecretMetadata,
  trackIncompleteMetadataBackupEvents,
  trackPrimarySrpRepairEvent,
  validateSecretMetadataBackup,
} from '../utils/index.js';

const log = createModuleLogger(projectLogger, controllerName);

/**
 * The identity fields a repair is planned for.
 */
type Identity = { userId?: string; authConnectionId?: string };

/**
 * The outcome of planning a repair. `plan` is set when a repair is needed,
 * `failureReason` when the backup could not be read, and neither when the
 * backup is in sync.
 */
type PrimarySrpRepairPlanResult = {
  plan?: PrimarySrpRepairPlan;
  failureReason?: PrimarySrpRepairFailureReason;
};

/**
 * The vault keys used to write to the metadata service.
 */
export type RepairVaultKeys = {
  toprfEncryptionKey: Uint8Array;
  toprfAuthKeyPair: KeyPair;
};

/**
 * Options for {@link PrimarySrpBackupRepairService}.
 */
export type PrimarySrpBackupRepairServiceOptions = {
  /**
   * Returns the current TOPRF client. A getter is used so the client is
   * resolved at call time.
   */
  getToprfClient: () => ToprfSecureBackup;
  /**
   * Fetches the decrypted remote secret data items.
   */
  fetchAllSecretData: () => Promise<FetchedSecretDataItem[]>;
  /**
   * Returns the local primary SRP bytes from the keyring.
   */
  exportPrimarySeedPhrase: (password: string) => Promise<Uint8Array>;
  /**
   * Emits a non-sensitive analytics event.
   */
  trackEvent: (event: AnalyticsTrackingEvent) => void | Promise<void>;
  /**
   * Returns the current identity fields from the controller state.
   */
  getIdentity: () => Identity;
  /**
   * Returns the saved check for the current account. Another account returns
   * `undefined`.
   */
  getPrimarySrpRepairStatus: () => PrimarySrpRepairStatus | undefined;
  /**
   * Saves the check result for the current account.
   */
  setPrimarySrpRepairStatus: (status: PrimarySrpRepairStatus) => void;
  /**
   * Runs `fn` with the vault keys, under the controller lock, while unlocked,
   * with the password in sync, and with auth token refresh.
   */
  withRepairContext: (
    fn: (keys: RepairVaultKeys) => Promise<void>,
  ) => Promise<void>;
};

/**
 * Identifies an incomplete or mismatched primary SRP backup at the metadata
 * service, reports it, and repairs it.
 */
export class PrimarySrpBackupRepairService {
  readonly #getToprfClient: PrimarySrpBackupRepairServiceOptions['getToprfClient'];

  readonly #fetchAllSecretData: PrimarySrpBackupRepairServiceOptions['fetchAllSecretData'];

  readonly #exportPrimarySeedPhrase: PrimarySrpBackupRepairServiceOptions['exportPrimarySeedPhrase'];

  readonly #trackEvent: PrimarySrpBackupRepairServiceOptions['trackEvent'];

  readonly #getIdentity: PrimarySrpBackupRepairServiceOptions['getIdentity'];

  readonly #getPrimarySrpRepairStatus: PrimarySrpBackupRepairServiceOptions['getPrimarySrpRepairStatus'];

  readonly #setPrimarySrpRepairStatus: PrimarySrpBackupRepairServiceOptions['setPrimarySrpRepairStatus'];

  readonly #withRepairContext: PrimarySrpBackupRepairServiceOptions['withRepairContext'];

  /**
   * In-flight repair run and the identity it was started for, used to coalesce
   * overlapping calls for the same user.
   */
  #pendingRun: { identity: Identity; promise: Promise<void> } | undefined;

  /**
   * @param options - The options.
   * @param options.getToprfClient - Returns the current TOPRF client.
   * @param options.fetchAllSecretData - Fetches the remote secret data items.
   * @param options.exportPrimarySeedPhrase - Returns the local primary SRP.
   * @param options.trackEvent - Emits a non-sensitive analytics event.
   * @param options.getIdentity - Returns the current identity fields.
   * @param options.getPrimarySrpRepairStatus - Returns the saved check for the
   * current account.
   * @param options.setPrimarySrpRepairStatus - Saves the check result for the
   * current account.
   * @param options.withRepairContext - Runs the repair write under the
   * controller's guards.
   */
  constructor({
    getToprfClient,
    fetchAllSecretData,
    exportPrimarySeedPhrase,
    trackEvent,
    getIdentity,
    getPrimarySrpRepairStatus,
    setPrimarySrpRepairStatus,
    withRepairContext,
  }: PrimarySrpBackupRepairServiceOptions) {
    this.#getToprfClient = getToprfClient;
    this.#fetchAllSecretData = fetchAllSecretData;
    this.#exportPrimarySeedPhrase = exportPrimarySeedPhrase;
    this.#trackEvent = trackEvent;
    this.#getIdentity = getIdentity;
    this.#getPrimarySrpRepairStatus = getPrimarySrpRepairStatus;
    this.#setPrimarySrpRepairStatus = setPrimarySrpRepairStatus;
    this.#withRepairContext = withRepairContext;
  }

  /**
   * Identify an incomplete or mismatched primary SRP backup, report it, and
   * repair it.
   *
   * Concurrent calls for the same identity share the in-flight run rather than
   * planning and writing twice.
   *
   * Never rejects, so it is safe to call without awaiting. It must not be
   * awaited while the controller lock is held: the repair takes that lock.
   *
   * @param password - The password used to export the local primary SRP.
   * @returns A promise that resolves after identification, telemetry and
   * repair have completed.
   */
  async run(password: string): Promise<void> {
    const expectedIdentity = this.#getIdentity();
    if (
      this.#pendingRun &&
      this.#pendingRun.identity.userId === expectedIdentity.userId &&
      this.#pendingRun.identity.authConnectionId ===
        expectedIdentity.authConnectionId
    ) {
      return await this.#pendingRun.promise;
    }

    const promise = this.#executeRun(password, expectedIdentity).finally(() => {
      if (this.#pendingRun?.promise === promise) {
        this.#pendingRun = undefined;
      }
    });
    this.#pendingRun = { identity: expectedIdentity, promise };
    return await promise;
  }

  /**
   * Execute one identification, telemetry, and repair pass for `expectedIdentity`.
   *
   * @param password - The password used to export the local primary SRP.
   * @param expectedIdentity - The identity this run was started for.
   */
  async #executeRun(
    password: string,
    expectedIdentity: Identity,
  ): Promise<void> {
    // Repair not required for healthy backups.
    if (this.#getPrimarySrpRepairStatus() === PrimarySrpRepairStatus.None) {
      return;
    }

    const { plan, failureReason } = await this.#planRepair(password);
    await trackIncompleteMetadataBackupEvents({
      plan,
      trackEvent: this.#trackEvent,
    });

    if (failureReason) {
      this.#saveRepairStatus(PrimarySrpRepairStatus.Fail, expectedIdentity);
      await trackPrimarySrpRepairEvent({
        status: PrimarySrpRepairEventStatus.Failed,
        result: {
          failureStage: PrimarySrpRepairFailureStage.Plan,
          failureReason,
        },
        trackEvent: this.#trackEvent,
      });
      return;
    }

    if (plan) {
      await this.#repairAndTrack(plan, expectedIdentity);
    } else {
      // no plan means no need to repair, so save the status as none.
      this.#saveRepairStatus(PrimarySrpRepairStatus.None, expectedIdentity);
    }
  }

  /**
   * Write the repair and report its start and outcome.
   *
   * @param plan - The repair plan.
   * @param expectedIdentity - The identity the repair was planned for.
   */
  async #repairAndTrack(
    plan: PrimarySrpRepairPlan,
    expectedIdentity: Identity,
  ): Promise<void> {
    await trackPrimarySrpRepairEvent({
      status: PrimarySrpRepairEventStatus.Started,
      plan,
      trackEvent: this.#trackEvent,
    });

    const result = await this.#repairPrimarySrpBackup(plan, expectedIdentity);
    if (result.failureReason) {
      this.#saveRepairStatus(PrimarySrpRepairStatus.Fail, expectedIdentity);
    }
    await trackPrimarySrpRepairEvent({
      status: result.primaryWrite
        ? PrimarySrpRepairEventStatus.Succeeded
        : PrimarySrpRepairEventStatus.Failed,
      plan,
      result,
      trackEvent: this.#trackEvent,
    });
  }

  /**
   * Compare the remote primary SRP backup with the local primary SRP, and
   * decide which repair applies.
   *
   * Legacy metadata is ordered by the client-side timestamp and its first
   * mnemonic is treated as the remote primary candidate. Newer metadata uses
   * the explicit `PrimarySrp` data type. When no mnemonic can be the primary
   * the backup is `missing`, otherwise the candidate is compared with the local
   * primary SRP and a difference is a `mismatch`.
   *
   * This only reads data. Each read step that fails is logged and returns the
   * matching `failureReason`, with no plan.
   *
   * @param password - The password used to export the local primary SRP.
   * @returns The plan when a repair is needed, the `failureReason` when the
   * backup could not be read, and neither when the backup is in sync.
   */
  async #planRepair(password: string): Promise<PrimarySrpRepairPlanResult> {
    let secretMetadata: SecretMetadata[];
    try {
      const remoteItems = await this.#fetchAllSecretData();
      secretMetadata = parseSecretMetadata(remoteItems);
    } catch (error) {
      log('Error planning primary SRP repair', error);
      return { failureReason: PrimarySrpRepairFailureReason.BackupUnreadable };
    }

    // Read once up front, so both the mismatch and missing results reuse it.
    let localPrimarySRP: Uint8Array;
    try {
      localPrimarySRP = await this.#exportPrimarySeedPhrase(password);
    } catch (error) {
      log('Error planning primary SRP repair', error);
      return { failureReason: PrimarySrpRepairFailureReason.ExportFailed };
    }

    try {
      const [primarySecretMetadata] =
        validateSecretMetadataBackup(secretMetadata);
      if (areUint8ArraysEqual(primarySecretMetadata.data, localPrimarySRP)) {
        return {};
      }

      return {
        plan: {
          repairType: PrimarySrpRepairType.Mismatch,
          secretMetadata,
          metadataSchemaVersion: getMetadataSchemaVersion(secretMetadata),
          localPrimarySRP,
        },
      };
    } catch (error) {
      // No mnemonic can be used as the primary secret, so the primary SRP is
      // missing and the local primary SRP read above is the data to write.
      if (error instanceof InvalidPrimarySecretDataTypeError) {
        return {
          plan: {
            repairType: PrimarySrpRepairType.Missing,
            secretMetadata,
            metadataSchemaVersion: getMetadataSchemaVersion(secretMetadata),
            localPrimarySRP,
          },
        };
      }

      // Safety net: validation only throws InvalidPrimarySecretDataTypeError,
      // so this is unreachable in normal flow. It keeps an unexpected error
      // from rejecting the run.
      /* istanbul ignore next */
      log('Error planning primary SRP repair', error);
      /* istanbul ignore next */
      return { failureReason: PrimarySrpRepairFailureReason.Unknown };
    }
  }

  /**
   * Decide the remote writes that make the local primary SRP the remote
   * primary SRP, for a missing or mismatched primary SRP.
   *
   * Every remote secret item except the local primary SRP is retagged as
   * imported, which demotes the old primary. Items that are already imported
   * are left alone. The retag stores every changed item as `v2`, so a `v1`
   * backup is migrated. The local primary SRP is then promoted from its remote
   * copy, or added if there is none.
   *
   * This is pure: it only reads the plan.
   *
   * @param plan - The repair plan.
   * @param plan.secretMetadata - The parsed remote backup.
   * @param plan.localPrimarySRP - The local primary SRP.
   * @returns The writes to apply in order.
   */
  static #getWrites({
    secretMetadata,
    localPrimarySRP,
  }: PrimarySrpRepairPlan): PrimarySrpRepairWrites {
    const localCopy = secretMetadata.find(
      (secret) =>
        SecretMetadata.matchesType(secret, SecretType.Mnemonic) &&
        areUint8ArraysEqual(secret.data, localPrimarySRP),
    );

    const retag: PrimarySrpRepairWrites['retag'] = [];
    for (const secret of secretMetadata) {
      if (secret === localCopy || !secret.itemId) {
        continue;
      }
      if (isPrimarySecretCandidate(secret)) {
        retag.push({
          itemId: secret.itemId,
          dataType: EncAccountDataType.ImportedSrp,
        });
      } else if (!secret.dataType) {
        // An untagged secret that can't be the primary is a legacy private key.
        retag.push({
          itemId: secret.itemId,
          dataType: EncAccountDataType.ImportedPrivateKey,
        });
      }
    }

    return {
      retag,
      primary: localCopy?.itemId
        ? {
            type: PrimarySrpRepairPrimaryWrite.Promote,
            itemId: localCopy.itemId,
          }
        : { type: PrimarySrpRepairPrimaryWrite.Add },
    };
  }

  /**
   * Make the local primary SRP the remote primary SRP.
   *
   * The remote items are retagged first, which also demotes the old primary,
   * and the local primary SRP is then promoted or added. The two steps can't
   * be one request: the service rejects a new primary while another primary
   * item is stored. If the second step fails, the backup is left without a
   * primary SRP, which the next unlock repairs.
   *
   * This is a best-effort repair: any failure is logged and never thrown, so
   * it can't block the unlock flow.
   *
   * @param plan - The repair plan.
   * @param expectedIdentity - The identity the repair was planned for. The
   * repair is aborted if the identity changed in the meantime.
   * @returns The repair outcome.
   */
  async #repairPrimarySrpBackup(
    plan: PrimarySrpRepairPlan,
    expectedIdentity: Identity,
  ): Promise<PrimarySrpRepairResult> {
    const { retag, primary } = PrimarySrpBackupRepairService.#getWrites(plan);

    // The step reached so far, reported on failure.
    let stage: PrimarySrpRepairFailureStage =
      PrimarySrpRepairFailureStage.ControllerLocked;
    const numberOfRetaggedItems = retag.length;
    try {
      await this.#withRepairContext(async (keys) => {
        stage = PrimarySrpRepairFailureStage.IdentityChanged;
        assertIdentityUnchanged(this.#getIdentity(), expectedIdentity);
        const toprfClient = this.#getToprfClient();

        stage = PrimarySrpRepairFailureStage.Retag;
        await PrimarySrpBackupRepairService.#retag(
          toprfClient,
          retag,
          keys.toprfAuthKeyPair,
        );

        stage = PrimarySrpRepairFailureStage.Primary;
        await PrimarySrpBackupRepairService.#writePrimary(
          toprfClient,
          primary,
          plan.localPrimarySRP,
          keys,
        );
      });

      return {
        primaryWrite: primary.type,
        numberOfRetaggedItems,
      };
    } catch (error) {
      log('Error repairing primary SRP backup', error);
      return {
        numberOfRetaggedItems,
        failureStage: stage,
        failureReason:
          PrimarySrpBackupRepairService.#getWriteFailureReason(stage),
      };
    }
  }

  /**
   * Retag the remote items, in one request when there are many.
   *
   * @param toprfClient - The TOPRF client.
   * @param retag - The items to retag.
   * @param authKeyPair - The TOPRF auth key pair.
   */
  static async #retag(
    toprfClient: ToprfSecureBackup,
    retag: PrimarySrpRepairWrites['retag'],
    authKeyPair: KeyPair,
  ): Promise<void> {
    if (retag.length === 1) {
      await toprfClient.updateSecretDataItem({ ...retag[0], authKeyPair });
    } else if (retag.length > 1) {
      await toprfClient.batchUpdateSecretDataItems({
        updateItems: retag,
        authKeyPair,
      });
    }
  }

  /**
   * Promote the remote copy of the local primary SRP, or add it when there is
   * none.
   *
   * @param toprfClient - The TOPRF client.
   * @param primary - The primary write to apply.
   * @param localPrimarySRP - The local primary SRP.
   * @param keys - The vault keys.
   * @param keys.toprfEncryptionKey - Encrypts the added item.
   * @param keys.toprfAuthKeyPair - Authorizes the write.
   */
  static async #writePrimary(
    toprfClient: ToprfSecureBackup,
    primary: PrimarySrpRepairWrites['primary'],
    localPrimarySRP: Uint8Array,
    { toprfEncryptionKey, toprfAuthKeyPair }: RepairVaultKeys,
  ): Promise<void> {
    if (primary.type === PrimarySrpRepairPrimaryWrite.Promote) {
      await toprfClient.updateSecretDataItem({
        itemId: primary.itemId,
        dataType: EncAccountDataType.PrimarySrp,
        authKeyPair: toprfAuthKeyPair,
      });
      return;
    }

    const primarySecretMetadata = new SecretMetadata(localPrimarySRP, {
      dataType: EncAccountDataType.PrimarySrp,
    });
    await toprfClient.addSecretDataItem({
      encKey: toprfEncryptionKey,
      secretData: primarySecretMetadata.toBytes(),
      authKeyPair: toprfAuthKeyPair,
      dataType: EncAccountDataType.PrimarySrp,
      version: 'v2',
    });
  }

  /**
   * Save the check result when the account is still the one this run started
   * for. A logout or an account switch during the run leaves the saved check
   * unchanged.
   *
   * @param status - The check result.
   * @param expectedIdentity - The identity this run was started for.
   */
  #saveRepairStatus(
    status: PrimarySrpRepairStatus,
    expectedIdentity: Identity,
  ): void {
    const identity = this.#getIdentity();
    if (
      identity.userId === expectedIdentity.userId &&
      identity.authConnectionId === expectedIdentity.authConnectionId
    ) {
      this.#setPrimarySrpRepairStatus(status);
    }
  }

  /**
   * Map the write step that failed to a non-sensitive failure reason.
   *
   * A failure in the controller guard is reported as `locked`. A failure in
   * the identity check is an identity mismatch. A failure in either metadata
   * write is a failed write.
   *
   * @param stage - The write step that failed.
   * @returns The failure reason for the step.
   */
  static #getWriteFailureReason(
    stage: PrimarySrpRepairFailureStage,
  ): PrimarySrpRepairFailureReason {
    switch (stage) {
      case PrimarySrpRepairFailureStage.IdentityChanged:
        return PrimarySrpRepairFailureReason.IdentityMismatch;
      case PrimarySrpRepairFailureStage.ControllerLocked:
        return PrimarySrpRepairFailureReason.Locked;
      default:
        return PrimarySrpRepairFailureReason.WriteFailed;
    }
  }
}
