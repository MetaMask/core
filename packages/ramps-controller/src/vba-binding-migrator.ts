import type { Messenger } from '@metamask/messenger';
import type {
  BindingMigrationContext,
  BindingMigrationResult,
  BindingMigrator,
  BindingMigratorStatus,
} from '@metamask/money-account-utils';
import type { RemoteFeatureFlagControllerGetStateAction } from '@metamask/remote-feature-flag-controller';

import type {
  RampsControllerGetStateAction,
  RampsControllerGetVbaMigrationOwnershipMessageAction,
  RampsControllerGetVbaMigrationStatusAction,
  RampsControllerSubmitVbaMigrationAction,
} from './RampsController-method-action-types.js';
import type { KeyringControllerSignPersonalMessageAction } from './RampsController.js';

/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, eslint-comments/no-unlimited-disable, prefer-destructuring */

export const VBA_BINDING_MIGRATOR_ID = 'vba';

type AllowedActions =
  | RampsControllerGetStateAction
  | RampsControllerGetVbaMigrationStatusAction
  | RampsControllerGetVbaMigrationOwnershipMessageAction
  | RampsControllerSubmitVbaMigrationAction
  | KeyringControllerSignPersonalMessageAction
  | RemoteFeatureFlagControllerGetStateAction;

/**
 * The messenger of the migrator from {@link createVbaBindingMigrator}.
 */
export type VbaBindingMigratorMessenger = Messenger<
  'VbaBindingMigrator',
  AllowedActions
>;

/**
 * Creates the binding migrator that moves a user's MoonPay AutoRamps from the
 * legacy Money Account address to the MPC Money Account address, in the
 * `afterDone` phase. The migrator is silent, idempotent, and resumable.
 *
 * The migration repoints each autoramp's crypto recipient address to the MPC
 * Money Account through the neobank-proxy VBA migration API. It never signs
 * twice when an outcome is unknown: it queries status before signing again.
 *
 * A kill switch (remote feature flag) allows disabling the migrator without
 * losing pending work. When off, it returns `not_required` and keeps any
 * persisted state. When turned back on, it resumes from where it left off.
 *
 * Register it with `MoneyAccountLifecycleController:registerBindingMigrator`
 * before calling `startMigration`. Until then it does nothing.
 *
 * @param args - The arguments.
 * @param args.messenger - The messenger of the migrator.
 * @returns The binding migrator.
 */
export function createVbaBindingMigrator({
  messenger,
}: {
  messenger: VbaBindingMigratorMessenger;
}): BindingMigrator {
  return {
    id: VBA_BINDING_MIGRATOR_ID,
    phase: 'afterDone',
    timeoutMs: 30_000,
    reconcile: async (context) => await reconcile(messenger, context),
    getStatus: (context) => getStatus(messenger, context),
  };
}

/**
 * Moves the VBA AutoRamps to the MPC Money Account. The flow is:
 * 1. Check kill switch
 * 2. Query migration status from the proxy
 * 3. If completed or not_required, return that
 * 4. If awaiting_signature, sign the ownership message and submit
 * 5. If processing, return pending
 * 6. If blocked, return blocked
 *
 * The migrator is idempotent: it always queries status first, and only
 * signs when both the proxy says `awaiting_signature` AND either no
 * previous submission was attempted OR the previous submission's outcome
 * is known to have not been received.
 *
 * @param messenger - The messenger of the migrator.
 * @param context - The binding migration context.
 * @returns The result of the run.
 */
async function reconcile(
  messenger: VbaBindingMigratorMessenger,
  context: BindingMigrationContext,
): Promise<BindingMigrationResult> {
  const { previousAddress, currentAddress, migrationId } = context;

  try {
    // Check kill switch
    const featureFlags = messenger.call('RemoteFeatureFlagController:getState');
    const rampsVbaMigration = featureFlags.rampsVbaMigration;
    if (
      !rampsVbaMigration ||
      typeof rampsVbaMigration !== 'object' ||
      !('enabled' in rampsVbaMigration) ||
      rampsVbaMigration.enabled !== true
    ) {
      return { status: 'not_required' };
    }

    // Always query status first
    const proxyStatus = await messenger.call(
      'RampsController:getVbaMigrationStatus',
      {
        migrationId,
        previousAddress,
        currentAddress,
      },
    );

    if (proxyStatus.status === 'not_required') {
      return { status: 'not_required' };
    }

    if (proxyStatus.status === 'completed') {
      return { status: 'completed' };
    }

    if (proxyStatus.status === 'blocked') {
      return {
        status: 'blocked',
        reason: proxyStatus.reason ?? 'migration_blocked',
      };
    }

    if (proxyStatus.status === 'processing') {
      return { status: 'pending', reason: 'moonpay_processing' };
    }

    // Status is awaiting_signature
    const { vbaMigrations } = messenger.call('RampsController:getState');
    const record = vbaMigrations[migrationId];

    // If a submission was attempted and status is still awaiting_signature,
    // the previous outcome was unknown. Wait before trying again.
    if (
      record?.submitAttemptedAt &&
      proxyStatus.status === 'awaiting_signature'
    ) {
      // A previous submission is in-flight or outcome unknown; don't sign again yet
      return { status: 'pending', reason: 'submission_in_flight' };
    }

    // Get the ownership message
    const ownershipMessage = await messenger.call(
      'RampsController:getVbaMigrationOwnershipMessage',
      {
        migrationId,
        previousAddress,
        currentAddress,
      },
    );

    // Sign the message with the MPC Money Account via KeyringController
    const signature = await messenger.call(
      'KeyringController:signPersonalMessage',
      {
        from: currentAddress,
        data: ownershipMessage.message,
      },
    );

    // Submit the migration with the signature
    const submitResult = await messenger.call(
      'RampsController:submitVbaMigration',
      {
        migrationId,
        previousAddress,
        currentAddress,
        ownershipProof: {
          message: ownershipMessage.message,
          signature,
        },
      },
    );

    if (submitResult.status === 'completed') {
      return { status: 'completed' };
    }

    if (submitResult.status === 'blocked') {
      return {
        status: 'blocked',
        reason: submitResult.reason ?? 'submit_blocked',
      };
    }

    if (submitResult.status === 'processing') {
      return { status: 'pending', reason: 'moonpay_processing' };
    }

    return { status: 'pending', reason: 'proxy_unavailable' };
  } catch {
    // On any error, return pending so the migrator can retry
    return { status: 'pending', reason: 'reconcile_error' };
  }
}

/**
 * Reads the status from persisted state only, without network calls.
 *
 * @param messenger - The messenger of the migrator.
 * @param context - The binding migration context.
 * @returns The status.
 */
function getStatus(
  messenger: VbaBindingMigratorMessenger,
  context: BindingMigrationContext,
): BindingMigratorStatus {
  const { migrationId } = context;
  const { vbaMigrations } = messenger.call('RampsController:getState');
  const record = vbaMigrations[migrationId];

  if (!record) {
    return { status: 'unknown' };
  }

  if (record.status === 'completed') {
    return { status: 'completed' };
  }

  if (record.status === 'not_required') {
    return { status: 'not_required' };
  }

  if (record.status === 'blocked') {
    return {
      status: 'blocked',
      details: record.blockedReason ? { reason: record.blockedReason } : null,
    };
  }

  // submitting or processing
  return { status: 'pending' };
}
