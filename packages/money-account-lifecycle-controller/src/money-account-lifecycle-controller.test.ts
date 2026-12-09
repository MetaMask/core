import { deriveStateFromMetadata } from '@metamask/base-controller';
import type {
  AddressIdentityResponse,
  DerivedIdentitiesResponse,
} from '@metamask/chomp-api-service';
import { createDeferredPromise } from '@metamask/utils';
import { describe, it, expect, vi } from 'vitest';

import {
  MONEY_ACCOUNT_ADDRESS,
  MONEY_ACCOUNT_KEY,
  SUCCESSOR_ADDRESS,
  SFA_IDENTITY,
  MFA_IDENTITY,
  MIGRATING_IDENTITY,
  SCHEDULED_RETIREMENT,
  buildPreviousAddressResponse,
  getLifecycle,
  flushPromises,
  withController,
} from '../tests/helpers.js';
import { getDefaultMoneyAccountLifecycleDiagnostics } from './diagnostics.js';
import { MoneyAccountLifecycleController } from './money-account-lifecycle-controller.js';

describe('MoneyAccountLifecycleController', () => {
  describe('constructor', () => {
    it('fills in missing initial state with defaults', async () => {
      await withController(({ controller }) => {
        expect(controller.state).toStrictEqual({
          moneyAccounts: {},
          addressRegistrations: {},
          addressRetirements: {},
          bindingMigrations: null,
          diagnostics: getDefaultMoneyAccountLifecycleDiagnostics(),
        });
      });
    });

    it('accepts initial state', async () => {
      const state = {
        moneyAccounts: {
          [MONEY_ACCOUNT_KEY]: {
            type: 'sfa' as const,
            identity: SFA_IDENTITY,
          },
        },
        addressRegistrations: {
          [MONEY_ACCOUNT_KEY]: { isRegistered: true },
        },
        addressRetirements: {
          [MONEY_ACCOUNT_KEY]: SCHEDULED_RETIREMENT,
        },
        bindingMigrations: null,
        diagnostics: {
          ...getDefaultMoneyAccountLifecycleDiagnostics(),
          history: [
            {
              type: 'mpcMoneyAccountSetAsDefault' as const,
              timestamp: 1,
            },
          ],
        },
      };

      await withController({ options: { state } }, ({ controller }) => {
        expect(controller.state).toStrictEqual(state);
      });
    });

    it('does not fetch derived identities before init is called', async () => {
      await withController(async ({ mocks }) => {
        await flushPromises();

        expect(mocks.getDerivedIdentities).not.toHaveBeenCalled();
      });
    });
  });

  describe('init', () => {
    it('fetches derived identities when the feature is enabled and the wallet is ready', async () => {
      await withController(async ({ controller, mocks, init }) => {
        await init();

        expect(mocks.getDerivedIdentities).toHaveBeenCalledTimes(1);
        expect(getLifecycle(controller)).toStrictEqual({
          type: 'sfa',
          identity: SFA_IDENTITY,
        });
      });
    });

    it('passes the remote feature flags to the isEnabled hook', async () => {
      const remoteFeatureFlags = { someFlag: true };

      await withController({ remoteFeatureFlags }, async ({ mocks, init }) => {
        await init();

        expect(mocks.isEnabled).toHaveBeenCalledWith(remoteFeatureFlags);
      });
    });

    it('does not subscribe or fetch again when called more than once', async () => {
      await withController(async ({ controller, mocks, init, refetch }) => {
        controller.init();
        await init();
        await refetch();

        expect(mocks.getDerivedIdentities).toHaveBeenCalledTimes(2);
      });
    });

    it.each([
      { gate: 'isUnlocked', trigger: 'triggerKeyringChange' },
      { gate: 'hasHdKeyring', trigger: 'triggerKeyringChange' },
      { gate: 'isEnabled', trigger: 'triggerFlagChange' },
    ] as const)(
      'does not fetch while $gate is false, and fetches once it becomes true',
      async ({ gate, trigger }) => {
        await withController({ [gate]: false }, async (payload) => {
          const { controller, gates, mocks, init } = payload;
          await init();

          expect(mocks.getDerivedIdentities).not.toHaveBeenCalled();

          gates[gate] = true;
          await payload[trigger]();

          expect(mocks.getDerivedIdentities).toHaveBeenCalledTimes(1);
          expect(getLifecycle(controller)).toStrictEqual({
            type: 'sfa',
            identity: SFA_IDENTITY,
          });
        });
      },
    );

    it.each([
      { gate: 'isUnlocked', trigger: 'triggerKeyringChange' },
      { gate: 'isEnabled', trigger: 'triggerFlagChange' },
    ] as const)(
      'clears derived identities but keeps the recorded lifecycle while $gate is false, and refetches once it is true again',
      async ({ gate, trigger }) => {
        await withController(async (payload) => {
          const { controller, gates, mocks, init, triggerMoneyAccountChange } =
            payload;
          await init();

          gates[gate] = false;
          await payload[trigger]();
          await triggerMoneyAccountChange();

          expect(mocks.getMoneyAccount).toHaveBeenCalledTimes(1);
          expect(getLifecycle(controller)).toStrictEqual({
            type: 'sfa',
            identity: SFA_IDENTITY,
          });

          gates[gate] = true;
          await payload[trigger]();

          expect(mocks.getDerivedIdentities).toHaveBeenCalledTimes(2);
          expect(mocks.getMoneyAccount).toHaveBeenCalledTimes(2);
        });
      },
    );

    it('waits for the unlock to finish before fetching, so listeners of KeyringController:unlock run first', async () => {
      await withController(
        { isUnlocked: false },
        async ({
          controller,
          gates,
          messenger,
          mocks,
          rootMessenger,
          init,
        }) => {
          mocks.getDerivedIdentities.mockRejectedValue(
            new Error('getBearerToken - unable to proceed, wallet is locked'),
          );
          await init();

          gates.isUnlocked = true;
          rootMessenger.publish(
            'KeyringController:stateChange',
            messenger.call('KeyringController:getState'),
            [],
          );
          mocks.getDerivedIdentities.mockResolvedValue({
            identities: [SFA_IDENTITY],
          });
          await flushPromises();

          expect(mocks.getDerivedIdentities).toHaveBeenCalledTimes(1);
          expect(mocks.captureException).not.toHaveBeenCalled();
          expect(getLifecycle(controller)).toStrictEqual({
            type: 'sfa',
            identity: SFA_IDENTITY,
          });
        },
      );
    });

    it('refetches when the remote feature flags change', async () => {
      await withController(async ({ controller, mocks, init, refetch }) => {
        await init();

        mocks.getDerivedIdentities.mockResolvedValue({
          identities: [MFA_IDENTITY],
        });
        await refetch();

        expect(mocks.getDerivedIdentities).toHaveBeenCalledTimes(2);
        expect(getLifecycle(controller)).toStrictEqual({
          type: 'mfa',
          identity: MFA_IDENTITY,
        });
      });
    });

    it('does not refetch when the remote feature flags refresh without changing, even while a fetch is in flight', async () => {
      await withController(async ({ controller, mocks, triggerFlagChange }) => {
        mocks.getDerivedIdentities.mockReturnValue(
          createDeferredPromise<DerivedIdentitiesResponse>().promise,
        );

        controller.init();
        await triggerFlagChange();

        expect(mocks.getDerivedIdentities).toHaveBeenCalledTimes(1);
      });
    });

    it('discards a response that arrives after the wallet has locked', async () => {
      await withController(
        async ({ controller, gates, mocks, triggerKeyringChange }) => {
          const { promise, resolve } =
            createDeferredPromise<DerivedIdentitiesResponse>();
          mocks.getDerivedIdentities.mockReturnValue(promise);

          controller.init();
          gates.isUnlocked = false;
          await triggerKeyringChange();
          resolve({ identities: [SFA_IDENTITY] });
          await flushPromises();

          expect(controller.state.moneyAccounts).toStrictEqual({});
        },
      );
    });

    it('discards a response that was superseded by a fetch for newer flags', async () => {
      await withController(async ({ controller, mocks, refetch }) => {
        const first = createDeferredPromise<DerivedIdentitiesResponse>();
        mocks.getDerivedIdentities
          .mockReturnValueOnce(first.promise)
          .mockResolvedValueOnce({ identities: [MFA_IDENTITY] });

        controller.init();
        await refetch();
        first.resolve({ identities: [SFA_IDENTITY] });
        await flushPromises();

        expect(getLifecycle(controller)).toStrictEqual({
          type: 'mfa',
          identity: MFA_IDENTITY,
        });
      });
    });

    it('reports a failed fetch and retries on the next trigger', async () => {
      await withController(
        async ({ controller, mocks, init, triggerFlagChange }) => {
          const error = new Error('Chomp is down');
          mocks.getDerivedIdentities
            .mockRejectedValueOnce(error)
            .mockResolvedValueOnce({ identities: [SFA_IDENTITY] });

          await init();

          expect(mocks.captureException).toHaveBeenCalledWith(error);
          expect(controller.state.moneyAccounts).toStrictEqual({});

          await triggerFlagChange();

          expect(mocks.getDerivedIdentities).toHaveBeenCalledTimes(2);
          expect(getLifecycle(controller)).toStrictEqual({
            type: 'sfa',
            identity: SFA_IDENTITY,
          });
        },
      );
    });

    it('does not let a superseded failed fetch force a refetch', async () => {
      await withController(
        async ({ controller, mocks, refetch, triggerFlagChange }) => {
          const first = createDeferredPromise<DerivedIdentitiesResponse>();
          const error = new Error('Chomp is down');
          mocks.getDerivedIdentities
            .mockReturnValueOnce(first.promise)
            .mockResolvedValueOnce({ identities: [MFA_IDENTITY] });

          controller.init();
          await refetch();
          first.reject(error);
          await flushPromises();
          await triggerFlagChange();

          expect(mocks.captureException).toHaveBeenCalledWith(error);
          expect(mocks.getDerivedIdentities).toHaveBeenCalledTimes(2);
          expect(getLifecycle(controller)).toStrictEqual({
            type: 'mfa',
            identity: MFA_IDENTITY,
          });
        },
      );
    });

    it('reports an error thrown while checking whether to fetch, without throwing', async () => {
      await withController(async ({ controller, mocks }) => {
        mocks.isEnabled.mockImplementation(() => {
          throw new Error('isEnabled failed');
        });

        expect(() => controller.init()).not.toThrow();
        expect(mocks.captureException).toHaveBeenCalledWith(
          new Error('isEnabled failed'),
        );
        expect(mocks.getDerivedIdentities).not.toHaveBeenCalled();
      });
    });

    it('wraps a non-Error rejection in an Error when reporting it', async () => {
      await withController(async ({ mocks, init }) => {
        mocks.getDerivedIdentities.mockRejectedValue('Chomp is down');

        await init();

        expect(mocks.captureException).toHaveBeenCalledWith(
          new Error('Chomp is down'),
        );
      });
    });
  });

  describe('getMoneyAccountIdentity', () => {
    it.each([
      { lifecycle: { type: 'sfa', identity: SFA_IDENTITY } },
      { lifecycle: { type: 'migrating', identity: MIGRATING_IDENTITY } },
      { lifecycle: { type: 'mfa', identity: MFA_IDENTITY } },
    ] as const)(
      'projects the identity of a recorded $lifecycle.type money account',
      async ({ lifecycle }) => {
        await withController(
          {
            options: {
              state: { moneyAccounts: { [MONEY_ACCOUNT_KEY]: lifecycle } },
            },
          },
          ({ rootMessenger }) => {
            expect(
              rootMessenger.call(
                'MoneyAccountLifecycleController:getMoneyAccountIdentity',
              ),
            ).toStrictEqual({
              currentAddress: lifecycle.identity.currentAddress,
              previousAddresses: lifecycle.identity.previousAddresses,
              status: lifecycle.identity.status,
              retirements: {},
            });
          },
        );
      },
    );

    it('projects the identity recorded from the latest fetch', async () => {
      await withController(async ({ controller, mocks, init }) => {
        mocks.getDerivedIdentities.mockResolvedValue({
          identities: [MFA_IDENTITY],
        });

        await init();

        expect(controller.getMoneyAccountIdentity()).toStrictEqual({
          currentAddress: SUCCESSOR_ADDRESS,
          previousAddresses: [MONEY_ACCOUNT_ADDRESS],
          status: 'DONE',
          retirements: {},
        });
      });
    });

    it('projects the money account as its own unregistered identity when it is not in an identity', async () => {
      await withController(
        {
          options: {
            state: {
              moneyAccounts: { [MONEY_ACCOUNT_KEY]: { type: 'notInIdentity' } },
            },
          },
        },
        ({ controller }) => {
          expect(controller.getMoneyAccountIdentity()).toStrictEqual({
            currentAddress: MONEY_ACCOUNT_KEY,
            previousAddresses: [],
            status: 'NONE',
            retirements: {},
          });
        },
      );
    });

    it('returns undefined when no lifecycle has been recorded for the money account', async () => {
      await withController(({ controller }) => {
        expect(controller.getMoneyAccountIdentity()).toBeUndefined();
      });
    });

    it('returns undefined when there is no money account', async () => {
      await withController(
        {
          moneyAccountAddress: undefined,
          options: {
            state: {
              moneyAccounts: {
                [MONEY_ACCOUNT_KEY]: { type: 'sfa', identity: SFA_IDENTITY },
              },
            },
          },
        },
        ({ controller }) => {
          expect(controller.getMoneyAccountIdentity()).toBeUndefined();
        },
      );
    });

    it('includes the recorded retirement of each previous address', async () => {
      await withController(
        {
          options: {
            state: {
              moneyAccounts: {
                [MONEY_ACCOUNT_KEY]: { type: 'mfa', identity: MFA_IDENTITY },
              },
              addressRetirements: {
                [MONEY_ACCOUNT_KEY]: SCHEDULED_RETIREMENT,
                '0x00000000000000000000000000000000000000ee':
                  SCHEDULED_RETIREMENT,
              },
            },
          },
        },
        ({ controller }) => {
          expect(controller.getMoneyAccountIdentity()).toStrictEqual({
            currentAddress: SUCCESSOR_ADDRESS,
            previousAddresses: [MONEY_ACCOUNT_ADDRESS],
            status: 'DONE',
            retirements: { [MONEY_ACCOUNT_KEY]: SCHEDULED_RETIREMENT },
          });
        },
      );
    });
  });

  describe('refresh', () => {
    it('refetches identities and records the lifecycle another device moved it to', async () => {
      await withController(async ({ controller, mocks, init }) => {
        await init();
        mocks.getDerivedIdentities.mockResolvedValue({
          identities: [MFA_IDENTITY],
        });

        await controller.refresh();

        expect(mocks.getDerivedIdentities).toHaveBeenCalledTimes(2);
        expect(getLifecycle(controller)).toStrictEqual({
          type: 'mfa',
          identity: MFA_IDENTITY,
        });
      });
    });

    it('refreshes the registration status', async () => {
      await withController(async ({ controller, mocks, init }) => {
        await init();
        mocks.getDerivedIdentityByAddress.mockResolvedValue(null);

        await controller.refresh();
        await flushPromises();

        expect(controller.state.addressRegistrations).toStrictEqual({
          [MONEY_ACCOUNT_KEY]: { isRegistered: false },
        });
      });
    });

    it('joins a fetch in flight instead of starting another', async () => {
      await withController(async ({ controller, mocks }) => {
        const { promise, resolve } =
          createDeferredPromise<DerivedIdentitiesResponse>();
        mocks.getDerivedIdentities.mockReturnValueOnce(promise);
        controller.init();

        const first = controller.refresh();
        const second = controller.refresh();
        resolve({ identities: [MFA_IDENTITY] });
        await Promise.all([first, second]);

        expect(mocks.getDerivedIdentities).toHaveBeenCalledTimes(1);
        expect(getLifecycle(controller)).toStrictEqual({
          type: 'mfa',
          identity: MFA_IDENTITY,
        });
      });
    });

    it('resolves with the newer fetch when a superseded fetch fails', async () => {
      await withController(async ({ controller, mocks, refetch }) => {
        const { promise, reject } =
          createDeferredPromise<DerivedIdentitiesResponse>();
        mocks.getDerivedIdentities
          .mockReturnValueOnce(promise)
          .mockResolvedValue({ identities: [MFA_IDENTITY] });
        controller.init();

        const refresh = controller.refresh();
        await refetch();
        reject(new Error('CHOMP unavailable'));

        expect(await refresh).toBeUndefined();
        expect(getLifecycle(controller)).toStrictEqual({
          type: 'mfa',
          identity: MFA_IDENTITY,
        });
      });
    });

    it('rejects with the error when a fetch it joined fails', async () => {
      await withController(async ({ controller, mocks }) => {
        const error = new Error('CHOMP unavailable');
        const { promise, reject } =
          createDeferredPromise<DerivedIdentitiesResponse>();
        mocks.getDerivedIdentities.mockReturnValueOnce(promise);
        controller.init();

        const refresh = controller.refresh();
        reject(error);

        await expect(refresh).rejects.toBe(error);
        expect(mocks.getDerivedIdentities).toHaveBeenCalledTimes(1);
      });
    });

    it('rejects with the error when fetching identities fails', async () => {
      await withController(async ({ controller, mocks, init }) => {
        await init();
        const error = new Error('CHOMP unavailable');
        mocks.getDerivedIdentities.mockRejectedValue(error);

        await expect(controller.refresh()).rejects.toBe(error);
      });
    });

    it.each([
      { reason: 'the feature is disabled', isEnabled: false },
      { reason: 'the wallet is locked', isUnlocked: false },
      { reason: 'there is no HD keyring', hasHdKeyring: false },
    ])(
      'resolves without fetching when $reason',
      async ({ reason: _reason, ...gates }) => {
        await withController(gates, async ({ controller, mocks }) => {
          await controller.refresh();

          expect(mocks.getDerivedIdentities).not.toHaveBeenCalled();
        });
      },
    );
  });

  describe('clearState', () => {
    it('resets the state to its defaults', async () => {
      await withController(async ({ controller, init }) => {
        await init();
        await flushPromises();
        expect(controller.state.moneyAccounts).not.toStrictEqual({});
        expect(controller.state.addressRegistrations).not.toStrictEqual({});

        controller.clearState();

        expect(controller.state).toStrictEqual({
          moneyAccounts: {},
          addressRegistrations: {},
          addressRetirements: {},
          bindingMigrations: null,
          diagnostics: {
            ...getDefaultMoneyAccountLifecycleDiagnostics(),
            history: [
              {
                type: 'stateCleared',
                upgradeWasInFlight: false,
                migrationWasInFlight: false,
                timestamp: expect.any(Number),
              },
            ],
          },
        });
      });
    });

    it('does not record the lifecycle again from the derived identities it had already fetched', async () => {
      await withController(
        async ({ controller, mocks, init, triggerMoneyAccountChange }) => {
          await init();

          controller.clearState();
          await triggerMoneyAccountChange();

          expect(controller.state.moneyAccounts).toStrictEqual({});
          expect(mocks.getMoneyAccount).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('discards a derived identities response that arrives after it is called', async () => {
      await withController(async ({ controller, mocks }) => {
        const { promise, resolve } =
          createDeferredPromise<DerivedIdentitiesResponse>();
        mocks.getDerivedIdentities.mockReturnValue(promise);

        controller.init();
        controller.clearState();
        resolve({ identities: [SFA_IDENTITY] });
        await flushPromises();

        expect(controller.state.moneyAccounts).toStrictEqual({});
      });
    });

    it('discards an address lookup response that arrives after it is called', async () => {
      await withController(async ({ controller, mocks, init }) => {
        const { promise, resolve } =
          createDeferredPromise<AddressIdentityResponse>();
        mocks.getDerivedIdentities.mockResolvedValue({
          identities: [MFA_IDENTITY],
        });
        mocks.getDerivedIdentityByAddress.mockReturnValue(promise);

        await init();
        controller.clearState();
        resolve(buildPreviousAddressResponse(SCHEDULED_RETIREMENT));
        await flushPromises();

        expect(controller.state.addressRegistrations).toStrictEqual({});
        expect(controller.state.addressRetirements).toStrictEqual({});
      });
    });

    it('stops an upgrade in flight without refetching identities', async () => {
      await withController(async ({ controller, mocks, init }) => {
        const { promise, resolve } = createDeferredPromise<void>();
        mocks.upgradeAccount.mockReturnValueOnce(promise);
        await init();

        const upgrade = controller.upgradeMoneyAccount();
        await flushPromises();
        controller.clearState();
        resolve();
        await upgrade;

        expect(mocks.upgradeAccount).toHaveBeenCalledTimes(1);
        expect(mocks.getDerivedIdentities).toHaveBeenCalledTimes(1);
        expect(controller.state.moneyAccounts).toStrictEqual({});
      });
    });

    it('stops an upgrade waiting for identities before it upgrades', async () => {
      await withController(async ({ controller, mocks }) => {
        const { promise, resolve } =
          createDeferredPromise<DerivedIdentitiesResponse>();
        mocks.getDerivedIdentities.mockReturnValueOnce(promise);

        const upgrade = controller.upgradeMoneyAccount();
        controller.clearState();
        resolve({ identities: [SFA_IDENTITY] });
        await upgrade;

        expect(mocks.upgradeAccount).not.toHaveBeenCalled();
        expect(controller.state.moneyAccounts).toStrictEqual({});
      });
    });

    it('lets a new upgrade start instead of joining one that was in flight', async () => {
      await withController(async ({ controller, mocks, init }) => {
        const first = createDeferredPromise<void>();
        mocks.upgradeAccount.mockReturnValueOnce(first.promise);
        await init();

        const staleUpgrade = controller.upgradeMoneyAccount();
        await flushPromises();
        controller.clearState();
        const upgrade = controller.upgradeMoneyAccount();
        first.resolve();
        await Promise.all([staleUpgrade, upgrade]);

        expect(mocks.upgradeAccount).toHaveBeenCalledTimes(2);
        expect(getLifecycle(controller)).toStrictEqual({
          type: 'sfa',
          identity: SFA_IDENTITY,
        });
      });
    });

    it('does not forget a new upgrade when one from before it finishes', async () => {
      await withController(async ({ controller, mocks, init }) => {
        const first = createDeferredPromise<void>();
        const second = createDeferredPromise<void>();
        mocks.upgradeAccount
          .mockReturnValueOnce(first.promise)
          .mockReturnValueOnce(second.promise);
        await init();

        const staleUpgrade = controller.upgradeMoneyAccount();
        await flushPromises();
        controller.clearState();
        const upgrade = controller.upgradeMoneyAccount();
        await flushPromises();
        first.resolve();
        await staleUpgrade;

        const joined = controller.upgradeMoneyAccount();
        second.resolve();
        await Promise.all([upgrade, joined]);

        expect(mocks.upgradeAccount).toHaveBeenCalledTimes(2);
      });
    });

    it('interrupts a migration in flight before its next step, without refetching identities', async () => {
      await withController(async ({ controller, mocks, init }) => {
        await init();
        mocks.upgradeSuccessorAccount.mockImplementationOnce(async () => {
          controller.clearState();
        });

        await expect(controller.startMigration()).rejects.toThrow(
          'Money Account migration was interrupted because the state was cleared',
        );
        expect(mocks.registerMigrationIntents).not.toHaveBeenCalled();
        expect(mocks.startFundsTransfer).not.toHaveBeenCalled();
        expect(mocks.getDerivedIdentities).toHaveBeenCalledTimes(3);
        expect(controller.state.moneyAccounts).toStrictEqual({});
      });
    });

    it('lets a migration start once an interrupted one has settled', async () => {
      await withController(async ({ controller, mocks, init }) => {
        await init();
        mocks.upgradeSuccessorAccount.mockImplementationOnce(async () => {
          controller.clearState();
        });
        await expect(controller.startMigration()).rejects.toThrow(
          'Money Account migration was interrupted because the state was cleared',
        );

        await controller.startMigration();

        expect(mocks.startFundsTransfer).toHaveBeenCalledTimes(1);
      });
    });

    it('fetches derived identities again when the remote feature flags refresh without changing', async () => {
      await withController(
        async ({ controller, mocks, init, triggerFlagChange }) => {
          await init();

          controller.clearState();
          await triggerFlagChange();

          expect(mocks.getDerivedIdentities).toHaveBeenCalledTimes(2);
          expect(getLifecycle(controller)).toStrictEqual({
            type: 'sfa',
            identity: SFA_IDENTITY,
          });
        },
      );
    });
  });

  describe('metadata', () => {
    it('includes expected state in debug snapshots', async () => {
      await withController(({ controller }) => {
        expect(
          deriveStateFromMetadata(
            controller.state,
            controller.metadata,
            'includeInDebugSnapshot',
          ),
        ).toMatchInlineSnapshot(`{}`);
      });
    });

    it('includes expected state in state logs', async () => {
      await withController(({ controller }) => {
        expect(
          deriveStateFromMetadata(
            controller.state,
            controller.metadata,
            'includeInStateLogs',
          ),
        ).toMatchInlineSnapshot(`
          {
            "addressRegistrations": {},
            "addressRetirements": {},
            "bindingMigrations": null,
            "diagnostics": {
              "history": [],
              "identitiesFetch": {
                "failingSince": null,
                "identityCount": null,
                "lastFailure": null,
                "succeedingSince": null,
              },
              "migration": {
                "consecutiveFailures": 0,
                "lastAttempt": null,
                "lastFailure": null,
              },
              "upgrade": {
                "consecutiveFailures": 0,
                "lastAttempt": null,
                "lastFailure": null,
              },
            },
            "moneyAccounts": {},
          }
        `);
      });
    });

    it('persists expected state', async () => {
      await withController(({ controller }) => {
        expect(
          deriveStateFromMetadata(
            controller.state,
            controller.metadata,
            'persist',
          ),
        ).toMatchInlineSnapshot(`
          {
            "addressRegistrations": {},
            "addressRetirements": {},
            "diagnostics": {
              "history": [],
              "identitiesFetch": {
                "failingSince": null,
                "identityCount": null,
                "lastFailure": null,
                "succeedingSince": null,
              },
              "migration": {
                "consecutiveFailures": 0,
                "lastAttempt": null,
                "lastFailure": null,
              },
              "upgrade": {
                "consecutiveFailures": 0,
                "lastAttempt": null,
                "lastFailure": null,
              },
            },
            "moneyAccounts": {},
          }
        `);
      });
    });

    it('exposes expected state to the UI', async () => {
      await withController(({ controller }) => {
        expect(
          deriveStateFromMetadata(
            controller.state,
            controller.metadata,
            'usedInUi',
          ),
        ).toMatchInlineSnapshot(`
          {
            "addressRetirements": {},
            "bindingMigrations": null,
            "moneyAccounts": {},
          }
        `);
      });
    });
  });

  describe('MoneyAccountLifecycleController:init', () => {
    it('calls init on the controller', async () => {
      const initSpy = vi.spyOn(
        MoneyAccountLifecycleController.prototype,
        'init',
      );

      await withController(({ rootMessenger }) => {
        rootMessenger.call('MoneyAccountLifecycleController:init');

        expect(initSpy).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe('MoneyAccountLifecycleController:refresh', () => {
    it('calls refresh on the controller', async () => {
      const refreshSpy = vi
        .spyOn(MoneyAccountLifecycleController.prototype, 'refresh')
        .mockResolvedValue(undefined);

      await withController(async ({ rootMessenger }) => {
        await rootMessenger.call('MoneyAccountLifecycleController:refresh');

        expect(refreshSpy).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe('MoneyAccountLifecycleController:upgradeMoneyAccount', () => {
    it('calls upgradeMoneyAccount on the controller', async () => {
      const upgradeMoneyAccountSpy = vi
        .spyOn(MoneyAccountLifecycleController.prototype, 'upgradeMoneyAccount')
        .mockResolvedValue(undefined);

      await withController(async ({ rootMessenger }) => {
        await rootMessenger.call(
          'MoneyAccountLifecycleController:upgradeMoneyAccount',
        );

        expect(upgradeMoneyAccountSpy).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe('MoneyAccountLifecycleController:clearState', () => {
    it('calls clearState on the controller', async () => {
      const clearStateSpy = vi.spyOn(
        MoneyAccountLifecycleController.prototype,
        'clearState',
      );

      await withController(({ rootMessenger }) => {
        rootMessenger.call('MoneyAccountLifecycleController:clearState');

        expect(clearStateSpy).toHaveBeenCalledTimes(1);
      });
    });
  });
});
