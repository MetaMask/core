import { Messenger, MOCK_ANY_NAMESPACE } from '@metamask/messenger';
import type { MessengerActions, MockAnyNamespace } from '@metamask/messenger';
import type { BindingMigrationContext } from '@metamask/money-account-utils';
import type { Hex } from '@metamask/utils';
import { describe, expect, it, vi } from 'vitest';

import type { VbaMigrationRecord } from './RampsController.js';
import { getDefaultRampsControllerState } from './RampsController.js';
import type { RampsControllerState } from './RampsController.js';
import {
  createVbaBindingMigrator,
  VBA_BINDING_MIGRATOR_ID,
} from './vba-binding-migrator.js';
import type { VbaBindingMigratorMessenger } from './vba-binding-migrator.js';

const MONEY_ACCOUNT_ADDRESS: Hex = '0x00000000000000000000000000000000000000AA';

const MPC_ADDRESS: Hex = '0x00000000000000000000000000000000000000BB';

const MIGRATION_ID: Hex =
  '0x10715ad7eb270b0d8c7fbb3859a25e442e8f640f03b5db0d5857d7acc092681e';

const CONTEXT: BindingMigrationContext = {
  migrationId: MIGRATION_ID,
  previousAddress: MONEY_ACCOUNT_ADDRESS.toLowerCase() as Hex,
  currentAddress: MPC_ADDRESS.toLowerCase() as Hex,
  identityStatus: 'DONE',
  migration: null,
};

const OWNERSHIP_MESSAGE = {
  migrationId: MIGRATION_ID,
  address: MPC_ADDRESS,
  message: `I am verifying ownership of the wallet address ${MPC_ADDRESS} as customer test-customer-id. This message was signed on 09/12/2026 to confirm my control over this wallet.`,
  signedOn: '2026-12-09',
};

const SIGNATURE: Hex =
  '0x1111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111';

function buildMessenger(): {
  messenger: VbaBindingMigratorMessenger;
  mockActions: {
    getState: ReturnType<typeof vi.fn<() => RampsControllerState>>;
    getVbaMigrationStatus: ReturnType<typeof vi.fn>;
    getVbaMigrationOwnershipMessage: ReturnType<typeof vi.fn>;
    submitVbaMigration: ReturnType<typeof vi.fn>;
    signPersonalMessage: ReturnType<typeof vi.fn>;
    getFeatureFlagState: ReturnType<typeof vi.fn>;
  };
  updateState: (updates: Partial<RampsControllerState>) => void;
} {
  const state = getDefaultRampsControllerState();

  const mockActions = {
    getState: vi.fn<() => RampsControllerState>(() => state),
    getVbaMigrationStatus: vi.fn(),
    getVbaMigrationOwnershipMessage: vi.fn(() =>
      Promise.resolve(OWNERSHIP_MESSAGE),
    ),
    submitVbaMigration: vi.fn(),
    signPersonalMessage: vi.fn(() => Promise.resolve(SIGNATURE)),
    getFeatureFlagState: vi.fn(() => ({
      rampsVbaMigration: { enabled: true },
    })),
  };

  const updateState = (updates: Partial<RampsControllerState>) => {
    Object.assign(state, updates);
  };

  const rootMessenger = new Messenger<
    MockAnyNamespace,
    MessengerActions<VbaBindingMigratorMessenger>
  >({ namespace: MOCK_ANY_NAMESPACE });

  rootMessenger.registerActionHandler(
    'RampsController:getState',
    mockActions.getState,
  );
  rootMessenger.registerActionHandler(
    'RampsController:getVbaMigrationStatus',
    mockActions.getVbaMigrationStatus,
  );
  rootMessenger.registerActionHandler(
    'RampsController:getVbaMigrationOwnershipMessage',
    mockActions.getVbaMigrationOwnershipMessage,
  );
  rootMessenger.registerActionHandler(
    'RampsController:submitVbaMigration',
    mockActions.submitVbaMigration,
  );
  rootMessenger.registerActionHandler(
    'KeyringController:signPersonalMessage',
    mockActions.signPersonalMessage,
  );
  rootMessenger.registerActionHandler(
    'RemoteFeatureFlagController:getState',
    mockActions.getFeatureFlagState,
  );

  const messenger: VbaBindingMigratorMessenger = new Messenger({
    namespace: 'VbaBindingMigrator',
    parent: rootMessenger,
  });

  rootMessenger.delegate({
    messenger,
    actions: [
      'RampsController:getState',
      'RampsController:getVbaMigrationStatus',
      'RampsController:getVbaMigrationOwnershipMessage',
      'RampsController:submitVbaMigration',
      'KeyringController:signPersonalMessage',
      'RemoteFeatureFlagController:getState',
    ],
  });

  return {
    messenger,
    mockActions,
    updateState,
  };
}

describe('createVbaBindingMigrator', () => {
  it('creates a migrator with the correct id and phase', () => {
    const { messenger } = buildMessenger();
    const migrator = createVbaBindingMigrator({ messenger });

    expect(migrator.id).toBe(VBA_BINDING_MIGRATOR_ID);
    expect(migrator.phase).toBe('afterDone');
    expect(migrator.timeoutMs).toBe(30_000);
  });

  describe('reconcile', () => {
    it('returns not_required when kill switch is off', async () => {
      const { messenger, mockActions } = buildMessenger();
      mockActions.getFeatureFlagState.mockReturnValue({
        rampsVbaMigration: { enabled: false },
      });

      const migrator = createVbaBindingMigrator({ messenger });
      const result = await migrator.reconcile(CONTEXT);

      expect(result).toStrictEqual({ status: 'not_required' });
      expect(mockActions.getVbaMigrationStatus).not.toHaveBeenCalled();
    });

    it('returns not_required when proxy status is not_required', async () => {
      const { messenger, mockActions } = buildMessenger();
      mockActions.getVbaMigrationStatus.mockResolvedValue({
        migrationId: MIGRATION_ID,
        status: 'not_required',
        reason: 'no_autoramps',
      });

      const migrator = createVbaBindingMigrator({ messenger });
      const result = await migrator.reconcile(CONTEXT);

      expect(result).toStrictEqual({ status: 'not_required' });
      expect(mockActions.getVbaMigrationStatus).toHaveBeenCalledWith({
        migrationId: MIGRATION_ID,
        previousAddress: MONEY_ACCOUNT_ADDRESS.toLowerCase(),
        currentAddress: MPC_ADDRESS.toLowerCase(),
      });
    });

    it('returns completed when proxy status is completed', async () => {
      const { messenger, mockActions } = buildMessenger();
      mockActions.getVbaMigrationStatus.mockResolvedValue({
        migrationId: MIGRATION_ID,
        status: 'completed',
      });

      const migrator = createVbaBindingMigrator({ messenger });
      const result = await migrator.reconcile(CONTEXT);

      expect(result).toStrictEqual({ status: 'completed' });
    });

    it('returns blocked with reason when proxy status is blocked', async () => {
      const { messenger, mockActions } = buildMessenger();
      mockActions.getVbaMigrationStatus.mockResolvedValue({
        migrationId: MIGRATION_ID,
        status: 'blocked',
        reason: 'address_mismatch',
      });

      const migrator = createVbaBindingMigrator({ messenger });
      const result = await migrator.reconcile(CONTEXT);

      expect(result).toStrictEqual({
        status: 'blocked',
        reason: 'address_mismatch',
      });
    });

    it('returns pending with reason when proxy status is processing', async () => {
      const { messenger, mockActions } = buildMessenger();
      mockActions.getVbaMigrationStatus.mockResolvedValue({
        migrationId: MIGRATION_ID,
        status: 'processing',
      });

      const migrator = createVbaBindingMigrator({ messenger });
      const result = await migrator.reconcile(CONTEXT);

      expect(result).toStrictEqual({
        status: 'pending',
        reason: 'moonpay_processing',
      });
    });

    it('signs message and submits when status is awaiting_signature', async () => {
      const { messenger, mockActions } = buildMessenger();
      mockActions.getVbaMigrationStatus.mockResolvedValue({
        migrationId: MIGRATION_ID,
        status: 'awaiting_signature',
      });
      mockActions.submitVbaMigration.mockResolvedValue({
        migrationId: MIGRATION_ID,
        status: 'completed',
      });

      const migrator = createVbaBindingMigrator({ messenger });
      const result = await migrator.reconcile(CONTEXT);

      expect(mockActions.getVbaMigrationOwnershipMessage).toHaveBeenCalledWith({
        migrationId: MIGRATION_ID,
        previousAddress: MONEY_ACCOUNT_ADDRESS.toLowerCase(),
        currentAddress: MPC_ADDRESS.toLowerCase(),
      });
      expect(mockActions.signPersonalMessage).toHaveBeenCalledWith({
        from: MPC_ADDRESS.toLowerCase(),
        data: OWNERSHIP_MESSAGE.message,
      });
      expect(mockActions.submitVbaMigration).toHaveBeenCalledWith({
        migrationId: MIGRATION_ID,
        previousAddress: MONEY_ACCOUNT_ADDRESS.toLowerCase(),
        currentAddress: MPC_ADDRESS.toLowerCase(),
        ownershipProof: {
          message: OWNERSHIP_MESSAGE.message,
          signature: SIGNATURE,
        },
      });
      expect(result).toStrictEqual({ status: 'completed' });
    });

    it('returns pending when submit result is processing', async () => {
      const { messenger, mockActions } = buildMessenger();
      mockActions.getVbaMigrationStatus.mockResolvedValue({
        migrationId: MIGRATION_ID,
        status: 'awaiting_signature',
      });
      mockActions.submitVbaMigration.mockResolvedValue({
        migrationId: MIGRATION_ID,
        status: 'processing',
      });

      const migrator = createVbaBindingMigrator({ messenger });
      const result = await migrator.reconcile(CONTEXT);

      expect(result).toStrictEqual({
        status: 'pending',
        reason: 'moonpay_processing',
      });
    });

    it('returns blocked when submit result is blocked', async () => {
      const { messenger, mockActions } = buildMessenger();
      mockActions.getVbaMigrationStatus.mockResolvedValue({
        migrationId: MIGRATION_ID,
        status: 'awaiting_signature',
      });
      mockActions.submitVbaMigration.mockResolvedValue({
        migrationId: MIGRATION_ID,
        status: 'blocked',
        reason: 'wallet_not_registered',
      });

      const migrator = createVbaBindingMigrator({ messenger });
      const result = await migrator.reconcile(CONTEXT);

      expect(result).toStrictEqual({
        status: 'blocked',
        reason: 'wallet_not_registered',
      });
    });

    it('does not sign again when submitAttemptedAt is set and status is still awaiting_signature', async () => {
      const { messenger, mockActions, updateState } = buildMessenger();
      updateState({
        vbaMigrations: {
          [MIGRATION_ID]: {
            status: 'submitting',
            submitAttemptedAt: Date.now() - 10000,
            lastCheckedAt: Date.now(),
          },
        },
      });
      mockActions.getVbaMigrationStatus.mockResolvedValue({
        migrationId: MIGRATION_ID,
        status: 'awaiting_signature',
      });

      const migrator = createVbaBindingMigrator({ messenger });
      const result = await migrator.reconcile(CONTEXT);

      expect(mockActions.signPersonalMessage).not.toHaveBeenCalled();
      expect(mockActions.submitVbaMigration).not.toHaveBeenCalled();
      expect(result).toStrictEqual({
        status: 'pending',
        reason: 'submission_in_flight',
      });
    });

    it('resumes migration when kill switch turns back on', async () => {
      const { messenger, mockActions } = buildMessenger();

      // First run: kill switch off
      mockActions.getFeatureFlagState.mockReturnValue({
        rampsVbaMigration: { enabled: false },
      });

      const migrator = createVbaBindingMigrator({ messenger });
      let result = await migrator.reconcile(CONTEXT);
      expect(result).toStrictEqual({ status: 'not_required' });

      // Second run: kill switch back on, migration proceeds
      mockActions.getFeatureFlagState.mockReturnValue({
        rampsVbaMigration: { enabled: true },
      });
      mockActions.getVbaMigrationStatus.mockResolvedValue({
        migrationId: MIGRATION_ID,
        status: 'completed',
      });

      result = await migrator.reconcile(CONTEXT);
      expect(result).toStrictEqual({ status: 'completed' });
    });
  });

  describe('getStatus', () => {
    it('returns unknown when no record exists', () => {
      const { messenger } = buildMessenger();
      const migrator = createVbaBindingMigrator({ messenger });

      const status = migrator.getStatus(CONTEXT);

      expect(status).toStrictEqual({ status: 'unknown' });
    });

    it('returns completed when record status is completed', () => {
      const { messenger, updateState } = buildMessenger();
      updateState({
        vbaMigrations: {
          [MIGRATION_ID]: {
            status: 'completed',
            lastCheckedAt: Date.now(),
          },
        },
      });

      const migrator = createVbaBindingMigrator({ messenger });
      const status = migrator.getStatus(CONTEXT);

      expect(status).toStrictEqual({ status: 'completed' });
    });

    it('returns not_required when record status is not_required', () => {
      const { messenger, updateState } = buildMessenger();
      updateState({
        vbaMigrations: {
          [MIGRATION_ID]: {
            status: 'not_required',
            lastCheckedAt: Date.now(),
          },
        },
      });

      const migrator = createVbaBindingMigrator({ messenger });
      const status = migrator.getStatus(CONTEXT);

      expect(status).toStrictEqual({ status: 'not_required' });
    });

    it('returns blocked with details when record status is blocked', () => {
      const { messenger, updateState } = buildMessenger();
      updateState({
        vbaMigrations: {
          [MIGRATION_ID]: {
            status: 'blocked',
            lastCheckedAt: Date.now(),
            blockedReason: 'address_mismatch',
          },
        },
      });

      const migrator = createVbaBindingMigrator({ messenger });
      const status = migrator.getStatus(CONTEXT);

      expect(status).toStrictEqual({
        status: 'blocked',
        details: { reason: 'address_mismatch' },
      });
    });

    it('returns pending when record status is submitting', () => {
      const { messenger, updateState } = buildMessenger();
      updateState({
        vbaMigrations: {
          [MIGRATION_ID]: {
            status: 'submitting',
            lastCheckedAt: Date.now(),
            submitAttemptedAt: Date.now(),
          },
        },
      });

      const migrator = createVbaBindingMigrator({ messenger });
      const status = migrator.getStatus(CONTEXT);

      expect(status).toStrictEqual({ status: 'pending' });
    });

    it('returns pending when record status is processing', () => {
      const { messenger, updateState } = buildMessenger();
      updateState({
        vbaMigrations: {
          [MIGRATION_ID]: {
            status: 'processing',
            lastCheckedAt: Date.now(),
          },
        },
      });

      const migrator = createVbaBindingMigrator({ messenger });
      const status = migrator.getStatus(CONTEXT);

      expect(status).toStrictEqual({ status: 'pending' });
    });

    it('makes no network calls', () => {
      const { messenger, mockActions, updateState } = buildMessenger();
      updateState({
        vbaMigrations: {
          [MIGRATION_ID]: {
            status: 'processing',
            lastCheckedAt: Date.now(),
          },
        },
      });

      const migrator = createVbaBindingMigrator({ messenger });
      migrator.getStatus(CONTEXT);

      expect(mockActions.getVbaMigrationStatus).not.toHaveBeenCalled();
      expect(
        mockActions.getVbaMigrationOwnershipMessage,
      ).not.toHaveBeenCalled();
      expect(mockActions.submitVbaMigration).not.toHaveBeenCalled();
    });
  });
});
