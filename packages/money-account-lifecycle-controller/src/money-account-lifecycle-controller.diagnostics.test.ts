import { ChompApiError } from '@metamask/chomp-api-service';
import type {
  AddressIdentityResponse,
  DerivedIdentity,
} from '@metamask/chomp-api-service';
import { createDeferredPromise } from '@metamask/utils';
import type { Hex } from '@metamask/utils';
import { afterEach, describe, it, expect, vi } from 'vitest';

import {
  MFA_ACCOUNT_ADDRESS,
  MFA_IDENTITY,
  MIGRATING_IDENTITY,
  MIGRATED_IDENTITY,
  MONEY_ACCOUNT_ADDRESS,
  SFA_IDENTITY,
  SUCCESSOR_ADDRESS,
  buildBindingMigrator,
  buildLinkedIdentityResponse,
  buildMigratedIdentityResponse,
  flushPromises,
  getLoggedTypes,
  withController,
} from '../tests/helpers.js';
import { MAX_DIAGNOSTICS_HISTORY_LENGTH } from './diagnostics.js';
import type { MoneyAccountLifecycleLogEntry } from './diagnostics.js';
import {
  MoneyAccountLifecycleError,
  MoneyAccountLifecycleErrorCode,
} from './errors.js';
import type { MoneyAccountLifecycleController } from './money-account-lifecycle-controller.js';

const OLDEST_ADDRESS = '0x00000000000000000000000000000000000000Ee';

const OTHER_PREVIOUS_ADDRESS = '0x00000000000000000000000000000000000000Ff';

const ADDRESSES = [
  MONEY_ACCOUNT_ADDRESS,
  SUCCESSOR_ADDRESS,
  MFA_ACCOUNT_ADDRESS,
  OLDEST_ADDRESS,
];

const RESUMABLE_IDENTITY: DerivedIdentity = {
  ...MIGRATING_IDENTITY,
  migration: {
    ...MIGRATING_IDENTITY.migration,
    to: MFA_ACCOUNT_ADDRESS.toLowerCase() as Hex,
  },
};

function getHistoryTypes(
  controller: MoneyAccountLifecycleController,
): string[] {
  return controller.state.diagnostics.history.map(({ type }) => type);
}

function getLoggedEntries(log: {
  mock: { calls: [MoneyAccountLifecycleLogEntry][] };
}): MoneyAccountLifecycleLogEntry[] {
  return log.mock.calls.map(([entry]) => entry);
}

function getLoggedStages(log: {
  mock: { calls: [MoneyAccountLifecycleLogEntry][] };
}): string[] {
  return getLoggedEntries(log).flatMap((entry) =>
    entry.type === 'migrationStageStarted' ? [entry.stage] : [],
  );
}

function getHistoryOfType(
  controller: MoneyAccountLifecycleController,
  type: MoneyAccountLifecycleLogEntry['type'],
): MoneyAccountLifecycleLogEntry[] {
  return controller.state.diagnostics.history.filter(
    (entry) => entry.type === type,
  );
}

const MIGRATION_DONE_TIMEOUT_MS = 60_000;

const FUNDS_TRANSFER_RETRY_DELAY_MS = 2000;

describe('MoneyAccountLifecycleController diagnostics', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  describe('identities fetch', () => {
    it('records and logs when fetches start succeeding', async () => {
      await withController(async ({ controller, mocks, init }) => {
        await init();

        expect(controller.state.diagnostics.identitiesFetch).toStrictEqual({
          succeedingSince: expect.any(Number),
          identityCount: 1,
          failingSince: null,
          lastFailure: null,
        });
        expect(mocks.log).toHaveBeenCalledWith({
          type: 'identitiesFetchSucceeding',
          identityCount: 1,
          statuses: ['DONE'],
          timestamp: expect.any(Number),
        });
      });
    });

    it('does not update the state or log again while fetches keep succeeding with the same identity count', async () => {
      await withController(async ({ rootMessenger, mocks, init, refetch }) => {
        await init();
        const stateChange = vi.fn();
        rootMessenger.subscribe(
          'MoneyAccountLifecycleController:stateChanged',
          stateChange,
        );
        mocks.log.mockClear();

        await refetch();
        await refetch();

        expect(stateChange).not.toHaveBeenCalled();
        expect(mocks.log).not.toHaveBeenCalled();
      });
    });

    it('records a change of identity count while fetches keep succeeding', async () => {
      await withController(async ({ controller, mocks, init, refetch }) => {
        await init();
        const { succeedingSince } =
          controller.state.diagnostics.identitiesFetch;
        mocks.getDerivedIdentities.mockResolvedValue({
          identities: [SFA_IDENTITY, MFA_IDENTITY],
        });

        await refetch();

        expect(controller.state.diagnostics.identitiesFetch).toMatchObject({
          succeedingSince,
          identityCount: 2,
        });
        expect(getHistoryTypes(controller)).toContain(
          'identitiesFetchSucceeding',
        );
      });
    });

    it('records when fetches start failing, and again only when the error changes', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(1_000);
      await withController(async ({ controller, mocks, init, refetch }) => {
        const unavailable = new ChompApiError(503, 'Unavailable', 'DOWN');
        mocks.getDerivedIdentities
          .mockRejectedValueOnce(unavailable)
          .mockRejectedValueOnce(unavailable)
          .mockRejectedValueOnce(new Error('Network request failed'));

        await init();
        vi.setSystemTime(2_000);
        await refetch();

        expect(controller.state.diagnostics.identitiesFetch).toStrictEqual({
          succeedingSince: null,
          identityCount: null,
          failingSince: 1_000,
          lastFailure: {
            at: 1_000,
            error: {
              name: 'ChompApiError',
              message: 'Unavailable',
              code: 'DOWN',
              httpStatus: 503,
              step: null,
            },
          },
        });

        vi.setSystemTime(3_000);
        await refetch();

        expect(controller.state.diagnostics.identitiesFetch).toMatchObject({
          failingSince: 1_000,
          lastFailure: {
            at: 3_000,
            error: { message: 'Network request failed' },
          },
        });
        expect(getLoggedTypes(mocks.log)).toStrictEqual([
          'identitiesFetchFailing',
          'identitiesFetchFailing',
        ]);
        expect(mocks.captureException).toHaveBeenCalledTimes(3);
      });
    });

    it('records fetches that succeed again after failing, with the same identity count', async () => {
      await withController(async ({ controller, mocks, init, refetch }) => {
        await init();
        mocks.getDerivedIdentities.mockRejectedValueOnce(new Error('Down'));
        await refetch();

        await refetch();

        expect(
          getLoggedTypes(mocks.log).filter((type) =>
            type.startsWith('identitiesFetch'),
          ),
        ).toStrictEqual([
          'identitiesFetchSucceeding',
          'identitiesFetchFailing',
          'identitiesFetchSucceeding',
        ]);
        expect(controller.state.diagnostics.identitiesFetch).toMatchObject({
          succeedingSince: expect.any(Number),
          failingSince: null,
        });
      });
    });

    it('records the same error again when fetches fail after succeeding in between', async () => {
      await withController(async ({ mocks, init, refetch }) => {
        const error = new Error('Down');
        mocks.getDerivedIdentities
          .mockRejectedValueOnce(error)
          .mockResolvedValueOnce({ identities: [SFA_IDENTITY] })
          .mockRejectedValueOnce(error);

        await init();
        await refetch();
        await refetch();

        expect(
          getLoggedTypes(mocks.log).filter((type) =>
            type.startsWith('identitiesFetch'),
          ),
        ).toStrictEqual([
          'identitiesFetchFailing',
          'identitiesFetchSucceeding',
          'identitiesFetchFailing',
        ]);
      });
    });

    it('keeps the last failure once fetches succeed again', async () => {
      await withController(async ({ controller, mocks, init, refetch }) => {
        mocks.getDerivedIdentities.mockRejectedValueOnce(new Error('Down'));
        await init();

        await refetch();

        expect(controller.state.diagnostics.identitiesFetch).toStrictEqual({
          succeedingSince: expect.any(Number),
          identityCount: 1,
          failingSince: null,
          lastFailure: {
            at: expect.any(Number),
            error: expect.objectContaining({ message: 'Down' }),
          },
        });
        expect(getHistoryTypes(controller).slice(0, 2)).toStrictEqual([
          'identitiesFetchFailing',
          'identitiesFetchSucceeding',
        ]);
      });
    });

    it('logs the fetch outcome before the lifecycle change it causes', async () => {
      await withController(async ({ mocks, init }) => {
        await init();

        expect(getLoggedTypes(mocks.log)).toStrictEqual([
          'identitiesFetchSucceeding',
          'lifecycleChanged',
          'registrationStatusChanged',
        ]);
      });
    });

    it('does not log or record a fetch superseded by another', async () => {
      await withController(async ({ controller, mocks, refetch }) => {
        const first = createDeferredPromise<{
          identities: DerivedIdentity[];
        }>();
        mocks.getDerivedIdentities
          .mockReturnValueOnce(first.promise)
          .mockResolvedValueOnce({ identities: [SFA_IDENTITY] });

        controller.init();
        await refetch();
        first.reject(new Error('Superseded'));
        await flushPromises();

        expect(getLoggedTypes(mocks.log)).not.toContain(
          'identitiesFetchFailing',
        );
        expect(
          controller.state.diagnostics.identitiesFetch.failingSince,
        ).toBeNull();
      });
    });
  });

  describe('lifecycle', () => {
    it('records each change of lifecycle in the history', async () => {
      await withController(async ({ controller, mocks, init, refetch }) => {
        await init();
        mocks.getDerivedIdentities.mockResolvedValue({
          identities: [MIGRATING_IDENTITY],
        });
        await refetch();
        await refetch();

        expect(
          controller.state.diagnostics.history.filter(
            ({ type }) => type === 'lifecycleChanged',
          ),
        ).toStrictEqual([
          {
            type: 'lifecycleChanged',
            from: null,
            to: 'sfa',
            identityStatus: 'DONE',
            migration: null,
            timestamp: expect.any(Number),
          },
          {
            type: 'lifecycleChanged',
            from: 'sfa',
            to: 'migrating',
            identityStatus: 'MIGRATING',
            migration: {
              steps: MIGRATING_IDENTITY.migration.steps,
              transferStatus: null,
              premiumTransferStatus: null,
            },
            timestamp: expect.any(Number),
          },
        ]);
      });
    });

    it('records making the MPC Money Account the default', async () => {
      await withController(
        { mpcAccountAddress: SUCCESSOR_ADDRESS },
        async ({ controller, mocks, init }) => {
          mocks.getDerivedIdentities.mockResolvedValue({
            identities: [MFA_IDENTITY],
          });

          await init();

          expect(getHistoryTypes(controller)).toContain(
            'mpcMoneyAccountSetAsDefault',
          );
        },
      );
    });

    it('records an error thrown while recording the lifecycle', async () => {
      await withController(async ({ controller, mocks, init }) => {
        mocks.getMoneyAccount.mockImplementation(() => {
          throw new Error('Money account unavailable');
        });

        await init();

        expect(controller.state.diagnostics.history.slice(1)).toStrictEqual([
          {
            type: 'unexpectedError',
            operation: 'lifecycleUpdate',
            error: expect.objectContaining({
              message: 'Money account unavailable',
            }),
            timestamp: expect.any(Number),
          },
        ]);
      });
    });

    it('records an error thrown while checking whether to fetch', async () => {
      await withController(async ({ controller, mocks }) => {
        mocks.isEnabled.mockImplementation(() => {
          throw new Error('isEnabled failed');
        });

        controller.init();

        expect(controller.state.diagnostics.history).toStrictEqual([
          expect.objectContaining({
            type: 'unexpectedError',
            operation: 'sync',
          }),
        ]);
      });
    });
  });

  describe('registration status', () => {
    it('records a registration status only when it changes', async () => {
      await withController(
        async ({ controller, rootMessenger, mocks, init, refetch }) => {
          const stateChange = vi.fn();
          await init();
          rootMessenger.subscribe(
            'MoneyAccountLifecycleController:stateChanged',
            stateChange,
            (state) => state.addressRegistrations,
          );

          await refetch();

          expect(stateChange).not.toHaveBeenCalled();

          mocks.getDerivedIdentityByAddress.mockResolvedValue(null);
          await refetch();

          expect(
            controller.state.diagnostics.history.filter(
              ({ type }) => type === 'registrationStatusChanged',
            ),
          ).toStrictEqual([
            {
              type: 'registrationStatusChanged',
              role: 'moneyAccount',
              isRegistered: true,
              timestamp: expect.any(Number),
            },
            {
              type: 'registrationStatusChanged',
              role: 'moneyAccount',
              isRegistered: false,
              timestamp: expect.any(Number),
            },
          ]);
        },
      );
    });

    it('logs the role of the address whose registration status changes', async () => {
      await withController(async ({ mocks, init }) => {
        mocks.getDerivedIdentities.mockResolvedValue({
          identities: [MFA_IDENTITY],
        });

        await init();

        expect(mocks.log).toHaveBeenCalledWith(
          expect.objectContaining({
            type: 'registrationStatusChanged',
            role: 'mfaAccount',
          }),
        );
      });
    });

    it('records a failed address lookup, and again only when the error changes', async () => {
      await withController(async ({ controller, mocks, init, refetch }) => {
        const error = new Error('Lookup failed');
        mocks.getDerivedIdentityByAddress
          .mockRejectedValueOnce(error)
          .mockRejectedValueOnce(error)
          .mockRejectedValueOnce(new Error('Timed out'));

        await init();
        await refetch();
        await refetch();

        expect(
          controller.state.diagnostics.history.filter(
            ({ type }) => type === 'addressLookupFailed',
          ),
        ).toStrictEqual([
          {
            type: 'addressLookupFailed',
            role: 'moneyAccount',
            error: expect.objectContaining({ message: 'Lookup failed' }),
            timestamp: expect.any(Number),
          },
          {
            type: 'addressLookupFailed',
            role: 'moneyAccount',
            error: expect.objectContaining({ message: 'Timed out' }),
            timestamp: expect.any(Number),
          },
        ]);
        expect(mocks.captureException).toHaveBeenCalledTimes(3);
      });
    });

    it('records a repeated address lookup failure again once a lookup has succeeded', async () => {
      await withController(async ({ mocks, init, refetch }) => {
        const error = new Error('Lookup failed');
        mocks.getDerivedIdentityByAddress
          .mockRejectedValueOnce(error)
          .mockResolvedValueOnce(buildLinkedIdentityResponse())
          .mockRejectedValueOnce(error);

        await init();
        await refetch();
        await refetch();

        expect(
          getLoggedTypes(mocks.log).filter(
            (type) => type === 'addressLookupFailed',
          ),
        ).toHaveLength(2);
      });
    });

    it('records a failed lookup of a previous address looked up for its retirement', async () => {
      await withController(async ({ controller, mocks, init }) => {
        mocks.getDerivedIdentities.mockResolvedValue({
          identities: [
            {
              ...MFA_IDENTITY,
              previousAddresses: [OLDEST_ADDRESS, MONEY_ACCOUNT_ADDRESS],
            },
          ],
        });
        mocks.getDerivedIdentityByAddress
          .mockResolvedValueOnce(buildLinkedIdentityResponse())
          .mockResolvedValueOnce(buildLinkedIdentityResponse())
          .mockRejectedValueOnce(new Error('Lookup failed'));

        await init();

        expect(mocks.getDerivedIdentityByAddress).toHaveBeenNthCalledWith(
          3,
          OLDEST_ADDRESS,
        );
        expect(
          controller.state.diagnostics.history.filter(
            ({ type }) => type === 'addressLookupFailed',
          ),
        ).toStrictEqual([
          {
            type: 'addressLookupFailed',
            role: 'previousAddress',
            error: expect.objectContaining({ message: 'Lookup failed' }),
            timestamp: expect.any(Number),
          },
        ]);
      });
    });

    it('records a repeated failure of one previous address once while another succeeds', async () => {
      await withController(async ({ controller, mocks, init, refetch }) => {
        mocks.getDerivedIdentities.mockResolvedValue({
          identities: [
            {
              ...MFA_IDENTITY,
              previousAddresses: [
                OLDEST_ADDRESS,
                OTHER_PREVIOUS_ADDRESS,
                MONEY_ACCOUNT_ADDRESS,
              ],
            },
          ],
        });
        const error = new Error('Lookup failed');
        const lookups: Record<string, () => Promise<AddressIdentityResponse>> =
          {
            [MONEY_ACCOUNT_ADDRESS.toLowerCase()]: async () =>
              buildLinkedIdentityResponse(),
            [SUCCESSOR_ADDRESS.toLowerCase()]: async () =>
              buildLinkedIdentityResponse(),
            [OTHER_PREVIOUS_ADDRESS.toLowerCase()]: async () =>
              buildLinkedIdentityResponse(),
            [OLDEST_ADDRESS.toLowerCase()]: async () => {
              throw error;
            },
          };
        mocks.getDerivedIdentityByAddress.mockImplementation(
          (address: string) => lookups[address.toLowerCase()](),
        );

        await init();
        await refetch();
        await refetch();

        expect(
          getHistoryOfType(controller, 'addressLookupFailed'),
        ).toStrictEqual([
          {
            type: 'addressLookupFailed',
            role: 'previousAddress',
            error: expect.objectContaining({ message: 'Lookup failed' }),
            timestamp: expect.any(Number),
          },
        ]);
      });
    });

    it('does not log or record a failed lookup superseded by another, but still reports it', async () => {
      await withController(async ({ controller, mocks, init, refetch }) => {
        const first = createDeferredPromise<AddressIdentityResponse | null>();
        mocks.getDerivedIdentityByAddress
          .mockReturnValueOnce(first.promise)
          .mockResolvedValueOnce(buildLinkedIdentityResponse());

        await init();
        await refetch();
        first.reject(new Error('Superseded'));
        await flushPromises();

        expect(getLoggedTypes(mocks.log)).not.toContain('addressLookupFailed');
        expect(getHistoryTypes(controller)).not.toContain(
          'addressLookupFailed',
        );
        expect(mocks.captureException).toHaveBeenCalledWith(
          expect.objectContaining({ message: 'Superseded' }),
        );
      });
    });

    it('records nothing for a lookup that fails after clearState', async () => {
      await withController(async ({ controller, mocks, init }) => {
        const first = createDeferredPromise<AddressIdentityResponse | null>();
        mocks.getDerivedIdentityByAddress.mockReturnValueOnce(first.promise);

        await init();
        controller.clearState();
        first.reject(new Error('Lookup failed'));
        await flushPromises();

        expect(getHistoryTypes(controller)).toStrictEqual(['stateCleared']);
      });
    });

    it('records a lookup failure recorded before clearState again after it', async () => {
      await withController(async ({ controller, mocks, init, refetch }) => {
        mocks.getDerivedIdentityByAddress.mockRejectedValue(
          new Error('Lookup failed'),
        );
        await init();

        controller.clearState();
        await refetch();

        expect(
          getHistoryOfType(controller, 'addressLookupFailed'),
        ).toHaveLength(1);
      });
    });
  });

  describe('upgradeMoneyAccount', () => {
    it('logs and records a successful upgrade', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(1_000);
      await withController(async ({ controller, mocks, init }) => {
        await init();
        mocks.log.mockClear();
        mocks.upgradeAccount.mockImplementation(async () => {
          vi.setSystemTime(2_500);
        });

        await controller.upgradeMoneyAccount();

        expect(getLoggedTypes(mocks.log).slice(0, 2)).toStrictEqual([
          'upgradeStarted',
          'upgradeSucceeded',
        ]);
        expect(mocks.log).toHaveBeenCalledWith(
          expect.objectContaining({ type: 'upgradeStarted', lifecycle: 'sfa' }),
        );
        expect(mocks.log).toHaveBeenCalledWith({
          type: 'upgradeSucceeded',
          durationMs: 1_500,
          timestamp: 2_500,
        });
        expect(controller.state.diagnostics.upgrade).toStrictEqual({
          lastAttempt: {
            startedAt: 1_000,
            finishedAt: 2_500,
            outcome: 'succeeded',
            skipReason: null,
            error: null,
          },
          lastFailure: null,
          consecutiveFailures: 0,
        });
      });
    });

    it('records a failed upgrade with the failing step', async () => {
      await withController(async ({ controller, mocks, init }) => {
        await init();
        const error = Object.assign(new Error('Signing failed'), {
          name: 'MoneyAccountUpgradeStepError',
          step: 'sign-delegation',
        });
        mocks.upgradeAccount.mockRejectedValue(error);

        await expect(controller.upgradeMoneyAccount()).rejects.toThrow(error);
        await expect(controller.upgradeMoneyAccount()).rejects.toThrow(error);

        const failure = {
          startedAt: expect.any(Number),
          finishedAt: expect.any(Number),
          outcome: 'failed',
          skipReason: null,
          error: {
            name: 'MoneyAccountUpgradeStepError',
            message: 'Signing failed',
            code: null,
            httpStatus: null,
            step: 'sign-delegation',
          },
        };
        expect(controller.state.diagnostics.upgrade).toStrictEqual({
          lastAttempt: failure,
          lastFailure: failure,
          consecutiveFailures: 2,
        });
        expect(getHistoryTypes(controller)).not.toContain('upgradeFailed');
      });
    });

    it('resets the failure count once an upgrade succeeds, keeping the last failure', async () => {
      await withController(async ({ controller, mocks, init }) => {
        await init();
        mocks.upgradeAccount.mockRejectedValueOnce(new Error('Failed'));
        await expect(controller.upgradeMoneyAccount()).rejects.toThrow(
          'Failed',
        );

        await controller.upgradeMoneyAccount();

        expect(controller.state.diagnostics.upgrade).toStrictEqual({
          lastAttempt: expect.objectContaining({ outcome: 'succeeded' }),
          lastFailure: expect.objectContaining({
            outcome: 'failed',
            error: expect.objectContaining({ message: 'Failed' }),
          }),
          consecutiveFailures: 0,
        });
      });
    });

    it('records a failed upgrade when the identities cannot be fetched first', async () => {
      await withController(async ({ controller, mocks }) => {
        mocks.getDerivedIdentities.mockRejectedValue(new Error('CHOMP down'));

        await expect(controller.upgradeMoneyAccount()).rejects.toThrow(
          'CHOMP down',
        );

        expect(controller.state.diagnostics.upgrade.lastFailure).toMatchObject({
          outcome: 'failed',
          error: { message: 'CHOMP down' },
        });
        expect(mocks.upgradeAccount).not.toHaveBeenCalled();
      });
    });

    it('records a failed upgrade when there is no money account', async () => {
      await withController(
        { moneyAccountAddress: undefined },
        async ({ controller }) => {
          const upgrade = controller.upgradeMoneyAccount();

          await expect(upgrade).rejects.toThrow('No Money Account to upgrade');
          await expect(upgrade).rejects.toMatchObject({
            code: MoneyAccountLifecycleErrorCode.NoMoneyAccount,
          });
          expect(
            controller.state.diagnostics.upgrade.lastFailure?.error?.code,
          ).toBe('NO_MONEY_ACCOUNT');
        },
      );
    });

    it('records an upgrade skipped because the money account is not upgradable', async () => {
      await withController(async ({ controller, mocks, init }) => {
        mocks.getDerivedIdentities.mockResolvedValue({
          identities: [MFA_IDENTITY],
        });
        await init();

        await controller.upgradeMoneyAccount();

        expect(mocks.log).toHaveBeenCalledWith(
          expect.objectContaining({
            type: 'upgradeSkipped',
            reason: 'notUpgradable',
          }),
        );
        expect(controller.state.diagnostics.upgrade).toStrictEqual({
          lastAttempt: {
            startedAt: expect.any(Number),
            finishedAt: expect.any(Number),
            outcome: 'skipped',
            skipReason: 'notUpgradable',
            error: null,
          },
          lastFailure: null,
          consecutiveFailures: 0,
        });
      });
    });

    it('does not reset the failure count when an upgrade is skipped', async () => {
      await withController(async ({ controller, mocks, init, refetch }) => {
        await init();
        mocks.upgradeAccount.mockRejectedValueOnce(new Error('Failed'));
        await expect(controller.upgradeMoneyAccount()).rejects.toThrow(
          'Failed',
        );
        mocks.getDerivedIdentities.mockResolvedValue({
          identities: [MFA_IDENTITY],
        });
        await refetch();

        await controller.upgradeMoneyAccount();

        expect(controller.state.diagnostics.upgrade).toMatchObject({
          lastAttempt: { outcome: 'skipped' },
          consecutiveFailures: 1,
        });
      });
    });

    it('records an upgrade skipped because the wallet is locked', async () => {
      await withController({ isUnlocked: false }, async ({ controller }) => {
        await controller.upgradeMoneyAccount();

        expect(controller.state.diagnostics.upgrade.lastAttempt).toMatchObject({
          outcome: 'skipped',
          skipReason: 'walletNotReady',
        });
      });
    });

    it('does not update the state for an upgrade skipped again for the same reason, but still logs it', async () => {
      await withController(
        { isUnlocked: false },
        async ({ controller, rootMessenger, mocks }) => {
          await controller.upgradeMoneyAccount();
          const { lastAttempt } = controller.state.diagnostics.upgrade;
          const stateChange = vi.fn();
          rootMessenger.subscribe(
            'MoneyAccountLifecycleController:stateChanged',
            stateChange,
          );

          await controller.upgradeMoneyAccount();

          expect(stateChange).not.toHaveBeenCalled();
          expect(controller.state.diagnostics.upgrade.lastAttempt).toBe(
            lastAttempt,
          );
          expect(
            getLoggedTypes(mocks.log).filter(
              (type) => type === 'upgradeSkipped',
            ),
          ).toHaveLength(2);
        },
      );
    });

    it('records an upgrade skipped because the wallet locked while waiting for identities', async () => {
      await withController(
        async ({ controller, mocks, gates, triggerKeyringChange }) => {
          const { promise, resolve } = createDeferredPromise<{
            identities: DerivedIdentity[];
          }>();
          mocks.getDerivedIdentities.mockReturnValueOnce(promise);
          controller.init();

          const upgrade = controller.upgradeMoneyAccount();
          gates.isUnlocked = false;
          await triggerKeyringChange();
          resolve({ identities: [SFA_IDENTITY] });
          await upgrade;

          expect(
            controller.state.diagnostics.upgrade.lastAttempt,
          ).toMatchObject({
            outcome: 'skipped',
            skipReason: 'unavailableAfterIdentitiesFetch',
          });
        },
      );
    });

    it('records an upgrade skipped because a migration is in flight', async () => {
      await withController(async ({ controller, mocks, init }) => {
        await init();
        const { promise, resolve } = createDeferredPromise<void>();
        mocks.upgradeSuccessorAccount.mockReturnValueOnce(promise);
        const migration = controller.startMigration();
        await flushPromises();

        await controller.upgradeMoneyAccount();
        resolve();
        await migration;

        expect(controller.state.diagnostics.upgrade.lastAttempt).toMatchObject({
          outcome: 'skipped',
          skipReason: 'migrationInFlight',
        });
      });
    });

    it('logs and records nothing while the feature is disabled', async () => {
      await withController(
        { isEnabled: false },
        async ({ controller, mocks }) => {
          await controller.upgradeMoneyAccount();

          expect(mocks.log).not.toHaveBeenCalled();
          expect(controller.state.diagnostics.upgrade.lastAttempt).toBeNull();
        },
      );
    });

    it('records nothing for an upgrade that outlives clearState', async () => {
      await withController(async ({ controller, mocks, init }) => {
        await init();
        const { promise, resolve } = createDeferredPromise<void>();
        mocks.upgradeAccount.mockReturnValueOnce(promise);

        const upgrade = controller.upgradeMoneyAccount();
        await flushPromises();
        controller.clearState();
        resolve();
        await upgrade;

        expect(controller.state.diagnostics.upgrade.lastAttempt).toBeNull();
        expect(controller.state.diagnostics.history).toStrictEqual([
          {
            type: 'stateCleared',
            upgradeWasInFlight: true,
            migrationWasInFlight: false,
            timestamp: expect.any(Number),
          },
        ]);
        expect(getLoggedTypes(mocks.log)).toContain('upgradeSucceeded');
      });
    });

    it('logs, but does not record, an upgrade skipped after clearState', async () => {
      await withController(async ({ controller, mocks }) => {
        const { promise, resolve } = createDeferredPromise<{
          identities: DerivedIdentity[];
        }>();
        mocks.getDerivedIdentities.mockReturnValueOnce(promise);

        const upgrade = controller.upgradeMoneyAccount();
        controller.clearState();
        resolve({ identities: [SFA_IDENTITY] });
        await upgrade;

        expect(controller.state.diagnostics.upgrade.lastAttempt).toBeNull();
        expect(mocks.log).toHaveBeenCalledWith(
          expect.objectContaining({
            type: 'upgradeSkipped',
            reason: 'unavailableAfterIdentitiesFetch',
          }),
        );
      });
    });
  });

  describe('startMigration', () => {
    it('logs each stage of a new migration, and records its start and success', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(1_000);
      await withController(async ({ controller, mocks }) => {
        mocks.registerMigrationIntents.mockImplementation(async () => {
          vi.setSystemTime(4_000);
        });

        await controller.startMigration();

        expect(getLoggedStages(mocks.log)).toStrictEqual([
          'createSuccessor',
          'linkSuccessor',
          'registerIntents',
          'startFundsTransfer',
        ]);
        expect(
          controller.state.diagnostics.history.filter(({ type }) =>
            type.startsWith('migration'),
          ),
        ).toStrictEqual([
          { type: 'migrationStarted', timestamp: 1_000 },
          {
            type: 'migrationSucceeded',
            durationMs: 3_000,
            stage: 'startFundsTransfer',
            timestamp: 4_000,
          },
        ]);
        expect(controller.state.diagnostics.migration).toStrictEqual({
          lastAttempt: {
            startedAt: 1_000,
            finishedAt: 4_000,
            outcome: 'succeeded',
            stage: 'startFundsTransfer',
            unfinishedReason: null,
            error: null,
          },
          lastFailure: null,
          consecutiveFailures: 0,
        });
      });
    });

    it('logs the stages of the binding migrators registered for it, checking them once', async () => {
      await withController(async ({ controller, mocks }) => {
        controller.registerBindingMigrator({
          ...buildBindingMigrator({ id: 'checked' }),
          checkBeforeLink: async () => ({ status: 'allowed' }),
        });
        controller.registerBindingMigrator({
          ...buildBindingMigrator({
            id: 'beforeFunds',
            phase: 'beforeFundsTransfer',
          }),
          checkBeforeLink: async () => ({ status: 'allowed' }),
        });

        await controller.startMigration();

        expect(getLoggedStages(mocks.log)).toStrictEqual([
          'checkBindingMigrators',
          'createSuccessor',
          'linkSuccessor',
          'runAfterLinkMigrators',
          'registerIntents',
          'runBeforeFundsTransferMigrators',
          'startFundsTransfer',
        ]);
        expect(getHistoryTypes(controller)).not.toContain(
          'migrationStageStarted',
        );
      });
    });

    it('records restoring the successor of a resumed migration', async () => {
      await withController(
        { mpcAccountAddress: MFA_ACCOUNT_ADDRESS },
        async ({ controller, mocks }) => {
          mocks.getDerivedIdentities.mockResolvedValue({
            identities: [RESUMABLE_IDENTITY],
          });

          await controller.startMigration();

          expect(getLoggedStages(mocks.log)).toContain('restoreSuccessor');
          expect(getLoggedStages(mocks.log)).not.toContain('createSuccessor');
        },
      );
    });

    it('records running the afterDone migrators of a migrated Money Account', async () => {
      await withController(
        { mpcAccountAddress: MFA_ACCOUNT_ADDRESS },
        async ({ controller, mocks }) => {
          mocks.getDerivedIdentities.mockResolvedValue({
            identities: [MIGRATED_IDENTITY],
          });
          controller.registerBindingMigrator(
            buildBindingMigrator({ phase: 'afterDone' }),
          );

          await controller.startMigration();

          expect(
            controller.state.diagnostics.migration.lastAttempt,
          ).toMatchObject({
            outcome: 'succeeded',
            stage: 'runAfterDoneMigrators',
          });
        },
      );
    });

    it('records a migration as unfinished when it is not done within a minute of starting the funds transfer', async () => {
      vi.useFakeTimers();
      await withController(async ({ controller }) => {
        controller.registerBindingMigrator(
          buildBindingMigrator({ phase: 'afterDone' }),
        );

        const migration = controller.startMigration();
        await vi.advanceTimersByTimeAsync(MIGRATION_DONE_TIMEOUT_MS);
        await migration;

        const unfinished = {
          startedAt: expect.any(Number),
          finishedAt: expect.any(Number),
          outcome: 'unfinished',
          stage: 'waitForMigrationDone',
          unfinishedReason: 'migrationDoneTimedOut',
          error: null,
        };
        expect(controller.state.diagnostics.migration).toStrictEqual({
          lastAttempt: unfinished,
          lastFailure: unfinished,
          consecutiveFailures: 1,
        });
        expect(
          getHistoryOfType(controller, 'migrationUnfinished'),
        ).toStrictEqual([
          {
            type: 'migrationUnfinished',
            durationMs: expect.any(Number),
            stage: 'waitForMigrationDone',
            reason: 'migrationDoneTimedOut',
            error: null,
            timestamp: expect.any(Number),
          },
        ]);
      });
    });

    it('records a migration as unfinished when its funds transfer fails', async () => {
      vi.useFakeTimers();
      await withController(async ({ controller, mocks }) => {
        const response = buildLinkedIdentityResponse();
        mocks.getDerivedIdentityByAddress.mockResolvedValue({
          ...response,
          identity: {
            ...response.identity,
            migration: {
              ...MIGRATING_IDENTITY.migration,
              transfer: { requestId: 'transfer-request-id', status: 'FAILED' },
            },
          },
        });
        controller.registerBindingMigrator(
          buildBindingMigrator({ phase: 'afterDone' }),
        );

        const migration = controller.startMigration();
        await vi.advanceTimersByTimeAsync(FUNDS_TRANSFER_RETRY_DELAY_MS);
        await migration;

        expect(
          controller.state.diagnostics.migration.lastAttempt,
        ).toMatchObject({
          outcome: 'unfinished',
          stage: 'waitForMigrationDone',
          unfinishedReason: 'fundsTransferFailed',
          error: null,
        });
      });
    });

    it('records a migration as unfinished when the wallet locks while it waits to be done', async () => {
      vi.useFakeTimers();
      await withController(async ({ controller, gates }) => {
        controller.registerBindingMigrator(
          buildBindingMigrator({ phase: 'afterDone' }),
        );

        const migration = controller.startMigration();
        await vi.advanceTimersByTimeAsync(0);
        gates.isUnlocked = false;
        await vi.advanceTimersByTimeAsync(FUNDS_TRANSFER_RETRY_DELAY_MS);
        await migration;

        expect(
          controller.state.diagnostics.migration.lastAttempt,
        ).toMatchObject({
          outcome: 'unfinished',
          unfinishedReason: 'walletNotReady',
        });
      });
    });

    it('records a migration as unfinished, with the error, when it finished on another MPC Money Account', async () => {
      vi.useFakeTimers();
      await withController(async ({ controller, mocks }) => {
        mocks.getDerivedIdentityByAddress.mockResolvedValue(
          buildMigratedIdentityResponse(),
        );
        controller.registerBindingMigrator(
          buildBindingMigrator({ phase: 'afterDone' }),
        );

        const migration = controller.startMigration();
        await vi.advanceTimersByTimeAsync(FUNDS_TRANSFER_RETRY_DELAY_MS);
        await migration;

        expect(
          controller.state.diagnostics.migration.lastAttempt,
        ).toMatchObject({
          outcome: 'unfinished',
          stage: 'waitForMigrationDone',
          unfinishedReason: 'afterDoneFailed',
          error: { code: 'SUCCESSOR_MISMATCH' },
        });
      });
    });

    it('records a migration as unfinished when its afterDone migrators do not complete', async () => {
      vi.useFakeTimers();
      await withController(
        { mpcAccountAddress: MFA_ACCOUNT_ADDRESS },
        async ({ controller, mocks }) => {
          mocks.getDerivedIdentityByAddress.mockResolvedValue(
            buildMigratedIdentityResponse(),
          );
          const migrator = buildBindingMigrator({
            id: 'rewards',
            phase: 'afterDone',
          });
          migrator.reconcile.mockResolvedValue({
            status: 'blocked',
            reason: 'Needs support',
          });
          controller.registerBindingMigrator(migrator);

          const migration = controller.startMigration();
          await vi.advanceTimersByTimeAsync(FUNDS_TRANSFER_RETRY_DELAY_MS);
          await migration;

          expect(
            controller.state.diagnostics.migration.lastAttempt,
          ).toMatchObject({
            outcome: 'unfinished',
            stage: 'runAfterDoneMigrators',
            unfinishedReason: 'afterDoneFailed',
            error: {
              code: 'BINDING_MIGRATION_INCOMPLETE',
              message:
                "Binding migrations did not complete in the 'afterDone' phase: rewards (blocked)",
            },
          });
        },
      );
    });

    it('records nothing for a migration that stops waiting to be done because of clearState, but still logs it', async () => {
      vi.useFakeTimers();
      await withController(async ({ controller, mocks }) => {
        controller.registerBindingMigrator(
          buildBindingMigrator({ phase: 'afterDone' }),
        );

        const migration = controller.startMigration();
        await vi.advanceTimersByTimeAsync(0);
        controller.clearState();
        await vi.advanceTimersByTimeAsync(FUNDS_TRANSFER_RETRY_DELAY_MS);
        await migration;

        expect(controller.state.diagnostics.migration.lastAttempt).toBeNull();
        expect(getHistoryTypes(controller)).toStrictEqual(['stateCleared']);
        expect(mocks.log).toHaveBeenCalledWith(
          expect.objectContaining({
            type: 'migrationUnfinished',
            reason: 'walletNotReady',
          }),
        );
      });
    });

    it('records nothing for a funds transfer retried after clearState', async () => {
      vi.useFakeTimers();
      await withController(async ({ controller, mocks }) => {
        const { promise, reject } = createDeferredPromise<never>();
        mocks.startFundsTransfer.mockReturnValueOnce(promise);

        const migration = controller
          .startMigration()
          .catch((error: unknown) => error);
        await vi.advanceTimersByTimeAsync(0);
        controller.clearState();
        reject(
          new ChompApiError(409, 'Incomplete', 'MIGRATION_STEPS_INCOMPLETE'),
        );
        await vi.advanceTimersByTimeAsync(FUNDS_TRANSFER_RETRY_DELAY_MS);
        await migration;

        expect(getHistoryTypes(controller)).toStrictEqual(['stateCleared']);
        expect(getLoggedTypes(mocks.log)).toContain('fundsTransferRetried');
      });
    });

    it('records a migration refused by a binding migrator', async () => {
      await withController(async ({ controller, mocks }) => {
        controller.registerBindingMigrator({
          ...buildBindingMigrator({ id: 'vba' }),
          checkBeforeLink: async () => ({
            status: 'refused',
            reason: 'Open deposit',
          }),
        });

        await expect(controller.startMigration()).rejects.toMatchObject({
          code: MoneyAccountLifecycleErrorCode.BindingMigrationRefused,
        });

        expect(
          controller.state.diagnostics.migration.lastFailure,
        ).toMatchObject({
          stage: 'checkBindingMigrators',
          error: {
            name: 'BindingMigrationRefusedError',
            code: 'BINDING_MIGRATION_REFUSED',
          },
        });
        expect(mocks.createMoneyAccount).not.toHaveBeenCalled();
      });
    });

    it('records a migration whose binding migrators did not complete', async () => {
      await withController(async ({ controller, mocks }) => {
        const migrator = buildBindingMigrator({ id: 'vba' });
        migrator.reconcile.mockResolvedValue({
          status: 'blocked',
          reason: 'Needs support',
        });
        controller.registerBindingMigrator(migrator);

        await expect(controller.startMigration()).rejects.toMatchObject({
          code: MoneyAccountLifecycleErrorCode.BindingMigrationIncomplete,
        });

        expect(
          controller.state.diagnostics.migration.lastFailure,
        ).toMatchObject({
          stage: 'runAfterLinkMigrators',
          error: {
            name: 'BindingMigrationIncompleteError',
            code: 'BINDING_MIGRATION_INCOMPLETE',
          },
        });
        expect(mocks.registerMigrationIntents).not.toHaveBeenCalled();
      });
    });

    it('records the stage a migration failed in', async () => {
      await withController(async ({ controller, mocks }) => {
        const error = new Error('Intents rejected');
        mocks.registerMigrationIntents.mockRejectedValue(error);

        await expect(controller.startMigration()).rejects.toThrow(error);

        const failure = {
          startedAt: expect.any(Number),
          finishedAt: expect.any(Number),
          outcome: 'failed',
          stage: 'registerIntents',
          unfinishedReason: null,
          error: expect.objectContaining({ message: 'Intents rejected' }),
        };
        expect(controller.state.diagnostics.migration).toStrictEqual({
          lastAttempt: failure,
          lastFailure: failure,
          consecutiveFailures: 1,
        });
        expect(controller.state.diagnostics.history).toContainEqual({
          type: 'migrationFailed',
          durationMs: expect.any(Number),
          stage: 'registerIntents',
          error: expect.objectContaining({ message: 'Intents rejected' }),
          timestamp: expect.any(Number),
        });
      });
    });

    it('resets the failure count once a migration succeeds, keeping the last failure', async () => {
      await withController(async ({ controller, mocks }) => {
        mocks.registerMigrationIntents.mockRejectedValueOnce(
          new Error('Intents rejected'),
        );
        await expect(controller.startMigration()).rejects.toThrow(
          'Intents rejected',
        );

        await controller.startMigration();

        expect(controller.state.diagnostics.migration).toStrictEqual({
          lastAttempt: expect.objectContaining({ outcome: 'succeeded' }),
          lastFailure: expect.objectContaining({
            outcome: 'failed',
            stage: 'registerIntents',
          }),
          consecutiveFailures: 0,
        });
      });
    });

    it('records the code of a migration that cannot start', async () => {
      await withController(async ({ controller, mocks }) => {
        mocks.getDerivedIdentities.mockResolvedValue({ identities: [] });

        await expect(controller.startMigration()).rejects.toStrictEqual(
          new MoneyAccountLifecycleError(
            MoneyAccountLifecycleErrorCode.NotMigratable,
            "The Money Account cannot be migrated while it is 'notInIdentity'",
          ),
        );

        expect(
          controller.state.diagnostics.migration.lastFailure,
        ).toMatchObject({
          stage: 'checkIdentities',
          error: { code: 'NOT_MIGRATABLE' },
        });
      });
    });

    it('records retrying the funds transfer', async () => {
      vi.useFakeTimers();
      await withController(async ({ controller, mocks }) => {
        mocks.startFundsTransfer.mockRejectedValueOnce(
          new ChompApiError(409, 'Incomplete', 'MIGRATION_STEPS_INCOMPLETE'),
        );

        const migration = controller.startMigration();
        await vi.advanceTimersByTimeAsync(2000);
        await migration;

        expect(controller.state.diagnostics.history).toContainEqual({
          type: 'fundsTransferRetried',
          error: expect.objectContaining({
            code: 'MIGRATION_STEPS_INCOMPLETE',
            httpStatus: 409,
          }),
          timestamp: expect.any(Number),
        });
      });
    });

    it('records a migration joined by a concurrent call once', async () => {
      await withController(async ({ controller, mocks }) => {
        const { promise, resolve } = createDeferredPromise<void>();
        mocks.upgradeSuccessorAccount.mockReturnValueOnce(promise);
        const migration = controller.startMigration();
        await flushPromises();

        const joined = controller.startMigration();
        resolve();
        await Promise.all([migration, joined]);

        expect(getHistoryOfType(controller, 'migrationStarted')).toHaveLength(
          1,
        );
        expect(getHistoryOfType(controller, 'migrationSucceeded')).toHaveLength(
          1,
        );
      });
    });

    it('records a failed migration joined by a concurrent call once', async () => {
      await withController(async ({ controller, mocks }) => {
        const { promise, reject } = createDeferredPromise<void>();
        mocks.upgradeSuccessorAccount.mockReturnValueOnce(promise);
        const migration = controller.startMigration();
        await flushPromises();

        const joined = controller.startMigration();
        reject(new Error('Link failed'));
        await expect(migration).rejects.toThrow('Link failed');
        await expect(joined).rejects.toThrow('Link failed');

        expect(getHistoryOfType(controller, 'migrationFailed')).toHaveLength(1);
        expect(controller.state.diagnostics.migration.consecutiveFailures).toBe(
          1,
        );
      });
    });

    it('joins the migration when a state change subscriber starts one while it starts', async () => {
      await withController(async ({ controller, rootMessenger, mocks }) => {
        let joined: Promise<void> | undefined;
        rootMessenger.subscribe(
          'MoneyAccountLifecycleController:stateChanged',
          () => {
            joined ??= controller.startMigration();
          },
        );

        await controller.startMigration();
        await joined;

        expect(joined).toBeDefined();
        expect(mocks.createMoneyAccount).toHaveBeenCalledTimes(1);
        expect(mocks.upgradeSuccessorAccount).toHaveBeenCalledTimes(1);
        expect(getHistoryOfType(controller, 'migrationStarted')).toHaveLength(
          1,
        );
      });
    });

    it('records a migration rejected while an upgrade is in flight', async () => {
      await withController(async ({ controller, mocks, init }) => {
        await init();
        const { promise, resolve } = createDeferredPromise<void>();
        mocks.upgradeAccount.mockReturnValueOnce(promise);
        const upgrade = controller.upgradeMoneyAccount();
        await flushPromises();

        await expect(controller.startMigration()).rejects.toMatchObject({
          code: MoneyAccountLifecycleErrorCode.UpgradeInProgress,
        });
        resolve();
        await upgrade;

        expect(controller.state.diagnostics.migration).toStrictEqual({
          lastAttempt: {
            startedAt: expect.any(Number),
            finishedAt: expect.any(Number),
            outcome: 'failed',
            stage: 'checkIdentities',
            unfinishedReason: null,
            error: expect.objectContaining({ code: 'UPGRADE_IN_PROGRESS' }),
          },
          lastFailure: expect.objectContaining({ outcome: 'failed' }),
          consecutiveFailures: 1,
        });
        expect(getHistoryTypes(controller)).not.toContain('migrationStarted');
        expect(getHistoryOfType(controller, 'migrationFailed')).toStrictEqual([
          expect.objectContaining({ durationMs: 0, stage: 'checkIdentities' }),
        ]);
        expect(mocks.createMoneyAccount).not.toHaveBeenCalled();
      });
    });

    it('records nothing for a migration interrupted by clearState', async () => {
      await withController(async ({ controller, mocks }) => {
        const { promise, resolve } = createDeferredPromise<void>();
        mocks.upgradeSuccessorAccount.mockReturnValueOnce(promise);
        const migration = controller.startMigration();
        await flushPromises();

        controller.clearState();
        resolve();

        await expect(migration).rejects.toMatchObject({
          code: MoneyAccountLifecycleErrorCode.StateCleared,
        });
        expect(controller.state.diagnostics.migration.lastAttempt).toBeNull();
        expect(controller.state.diagnostics.history).toStrictEqual([
          {
            type: 'stateCleared',
            upgradeWasInFlight: false,
            migrationWasInFlight: true,
            timestamp: expect.any(Number),
          },
        ]);
        expect(mocks.log).toHaveBeenCalledWith(
          expect.objectContaining({
            type: 'migrationFailed',
            stage: 'linkSuccessor',
          }),
        );
      });
    });

    it('records a migration started after clearState once the one it interrupted has stopped', async () => {
      await withController(async ({ controller, mocks }) => {
        const { promise, resolve } = createDeferredPromise<void>();
        mocks.upgradeSuccessorAccount.mockReturnValueOnce(promise);
        const interrupted = controller
          .startMigration()
          .catch((error: unknown) => error);
        await flushPromises();
        controller.clearState();

        const migration = controller.startMigration();
        resolve();
        await interrupted;
        await migration;

        expect(controller.state.diagnostics.migration).toMatchObject({
          lastAttempt: { outcome: 'succeeded' },
          lastFailure: null,
        });
      });
    });

    it('does not count a migration from before clearState as in flight when the state is cleared again', async () => {
      await withController(async ({ controller, mocks }) => {
        const { promise, resolve } = createDeferredPromise<void>();
        mocks.upgradeSuccessorAccount.mockReturnValueOnce(promise);
        const migration = controller
          .startMigration()
          .catch((error: unknown) => error);
        await flushPromises();

        controller.clearState();
        controller.clearState();
        resolve();
        await migration;

        expect(controller.state.diagnostics.history).toStrictEqual([
          expect.objectContaining({
            type: 'stateCleared',
            migrationWasInFlight: false,
          }),
        ]);
      });
    });
  });

  describe('log hook', () => {
    it('never passes an address to the log hook', async () => {
      await withController(
        { mpcAccountAddress: MFA_ACCOUNT_ADDRESS },
        async ({ controller, mocks, init, refetch }) => {
          await init();
          mocks.upgradeAccount.mockRejectedValueOnce(
            new Error(`Could not upgrade ${MONEY_ACCOUNT_ADDRESS}`),
          );
          await expect(controller.upgradeMoneyAccount()).rejects.toThrow(
            'Could not upgrade',
          );
          mocks.getDerivedIdentities.mockResolvedValue({
            identities: [RESUMABLE_IDENTITY],
          });
          await refetch();
          await controller.startMigration();
          mocks.getDerivedIdentities.mockResolvedValue({
            identities: [MFA_IDENTITY],
          });
          await refetch();

          const logged = JSON.stringify(getLoggedEntries(mocks.log));
          expect(mocks.log.mock.calls.length).toBeGreaterThan(10);
          for (const address of ADDRESSES) {
            expect(logged.toLowerCase()).not.toContain(address.toLowerCase());
          }
        },
      );
    });

    it('leaves out the reasons binding migrators give', async () => {
      await withController(async ({ controller, mocks }) => {
        const migrator = buildBindingMigrator({ id: 'vba' });
        migrator.reconcile.mockResolvedValue({
          status: 'pending',
          reason: 'Waiting for jdoe@example.com',
        });
        controller.registerBindingMigrator(migrator);

        await expect(controller.startMigration()).rejects.toThrow(
          'jdoe@example.com',
        );

        expect(JSON.stringify(getLoggedEntries(mocks.log))).not.toContain(
          'jdoe@example.com',
        );
        expect(mocks.log).toHaveBeenCalledWith(
          expect.objectContaining({
            type: 'migrationFailed',
            error: expect.objectContaining({
              message:
                "Binding migrations did not complete in the 'afterLink' phase: vba (pending)",
            }),
          }),
        );
      });
    });

    it('reports an error thrown by the log hook and still records the entry', async () => {
      await withController(async ({ controller, mocks, init }) => {
        const error = new Error('Hook failed');
        mocks.log.mockImplementation(() => {
          throw error;
        });

        await init();

        expect(mocks.captureException).toHaveBeenCalledWith(error);
        expect(getHistoryTypes(controller)).toContain('lifecycleChanged');
      });
    });

    it('works without a log hook', async () => {
      await withController(
        { options: { hooks: { isEnabled: () => true } } },
        async ({ controller, init }) => {
          await init();

          expect(getHistoryTypes(controller)).toContain('lifecycleChanged');
        },
      );
    });
  });

  describe('history', () => {
    it(`keeps the latest ${MAX_DIAGNOSTICS_HISTORY_LENGTH} entries`, async () => {
      await withController(async ({ controller, mocks, init, refetch }) => {
        await init();
        for (let index = 0; index < MAX_DIAGNOSTICS_HISTORY_LENGTH; index++) {
          mocks.getDerivedIdentityByAddress.mockResolvedValueOnce(
            [buildLinkedIdentityResponse(), null][index % 2],
          );
          await refetch();
        }

        const { history } = controller.state.diagnostics;
        expect(history.map(({ type }) => type)).toStrictEqual(
          Array(MAX_DIAGNOSTICS_HISTORY_LENGTH).fill(
            'registrationStatusChanged',
          ),
        );
        expect(history[0]).toMatchObject({ isRegistered: true });
        expect(history.at(-1)).toMatchObject({ isRegistered: false });
      });
    });
  });
});
