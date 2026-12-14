import type {
  AddressIdentityResponse,
  AddressMonitoringRetirement,
  DerivedIdentitiesResponse,
} from '@metamask/chomp-api-service';
import { createDeferredPromise } from '@metamask/utils';
import { describe, it, expect } from 'vitest';

import {
  MONEY_ACCOUNT_ADDRESS,
  MONEY_ACCOUNT_KEY,
  SUCCESSOR_ADDRESS,
  SFA_IDENTITY,
  MFA_IDENTITY,
  MIGRATING_IDENTITY,
  SCHEDULED_RETIREMENT,
  buildLinkedIdentityResponse,
  buildPreviousAddressResponse,
  flushPromises,
  getLifecycle,
  withController,
} from '../tests/helpers.js';

describe('MoneyAccountLifecycleController', () => {
  describe('address registration', () => {
    it('records the registration status of the money account once for an SFA, keyed by lowercased address', async () => {
      await withController(async ({ controller, mocks, init }) => {
        await init();

        expect(mocks.getDerivedIdentityByAddress).toHaveBeenCalledTimes(1);
        expect(mocks.getDerivedIdentityByAddress).toHaveBeenCalledWith(
          MONEY_ACCOUNT_ADDRESS,
        );
        expect(controller.state.addressRegistrations).toStrictEqual({
          [MONEY_ACCOUNT_KEY]: { isRegistered: true },
        });
      });
    });

    it('records the registration status of both the money account and the current address of an MFA', async () => {
      await withController(async ({ controller, mocks, init }) => {
        mocks.getDerivedIdentities.mockResolvedValue({
          identities: [MFA_IDENTITY],
        });
        mocks.getDerivedIdentityByAddress
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce(buildLinkedIdentityResponse());

        await init();

        expect(mocks.getDerivedIdentityByAddress).toHaveBeenCalledTimes(2);
        expect(controller.state.addressRegistrations).toStrictEqual({
          [MONEY_ACCOUNT_KEY]: { isRegistered: false },
          [SUCCESSOR_ADDRESS.toLowerCase()]: { isRegistered: true },
        });
      });
    });

    it('refreshes the registration status on every identity fetch', async () => {
      await withController(async ({ controller, mocks, init, refetch }) => {
        mocks.upgradeAccount.mockReturnValue(
          createDeferredPromise<void>().promise,
        );
        mocks.getDerivedIdentityByAddress
          .mockResolvedValueOnce(buildLinkedIdentityResponse())
          .mockResolvedValueOnce(null);

        await init();
        await refetch();

        expect(mocks.getDerivedIdentityByAddress).toHaveBeenCalledTimes(2);
        expect(controller.state.addressRegistrations).toStrictEqual({
          [MONEY_ACCOUNT_KEY]: { isRegistered: false },
        });
      });
    });

    it('discards a lookup response that arrives after a newer lookup for the same address', async () => {
      await withController(async ({ controller, mocks, init }) => {
        const { promise, resolve } =
          createDeferredPromise<AddressIdentityResponse | null>();
        mocks.getDerivedIdentityByAddress
          .mockReturnValueOnce(promise)
          .mockResolvedValueOnce(buildLinkedIdentityResponse());
        await init();

        await controller.refresh();
        await flushPromises();
        resolve(null);
        await flushPromises();

        expect(controller.state.addressRegistrations).toStrictEqual({
          [MONEY_ACCOUNT_KEY]: { isRegistered: true },
        });
      });
    });

    it('does not refresh the registration status when a money account change leaves the lifecycle unchanged', async () => {
      await withController(
        async ({ mocks, init, triggerMoneyAccountChange }) => {
          await init();
          await triggerMoneyAccountChange();

          expect(mocks.getDerivedIdentityByAddress).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('reports a failed lookup and keeps the previously recorded status', async () => {
      await withController(
        {
          options: {
            state: {
              addressRegistrations: {
                [MONEY_ACCOUNT_KEY]: { isRegistered: true },
              },
            },
          },
        },
        async ({ controller, mocks, init }) => {
          const error = new Error('Lookup failed');
          mocks.getDerivedIdentityByAddress.mockRejectedValue(error);

          await init();

          expect(mocks.captureException).toHaveBeenCalledWith(error);
          expect(controller.state.addressRegistrations).toStrictEqual({
            [MONEY_ACCOUNT_KEY]: { isRegistered: true },
          });
        },
      );
    });

    it('reports a failed lookup of the current address of an MFA', async () => {
      await withController(async ({ controller, mocks, init }) => {
        const error = new Error('Lookup failed');
        mocks.getDerivedIdentities.mockResolvedValue({
          identities: [MFA_IDENTITY],
        });
        mocks.getDerivedIdentityByAddress
          .mockResolvedValueOnce(buildPreviousAddressResponse(null))
          .mockRejectedValueOnce(error);

        await init();

        expect(mocks.captureException).toHaveBeenCalledWith(error);
        expect(controller.state.addressRegistrations).toStrictEqual({
          [MONEY_ACCOUNT_KEY]: { isRegistered: true },
        });
      });
    });
  });

  describe('address retirement', () => {
    it('records the retirement of each previous address of an MFA, keyed by lowercased address, from the same lookup as its registration status', async () => {
      await withController(async ({ controller, mocks, init }) => {
        mocks.getDerivedIdentities.mockResolvedValue({
          identities: [MFA_IDENTITY],
        });
        mocks.getDerivedIdentityByAddress.mockResolvedValue(
          buildPreviousAddressResponse(SCHEDULED_RETIREMENT),
        );

        await init();
        await flushPromises();

        expect(mocks.getDerivedIdentityByAddress).toHaveBeenCalledTimes(2);
        expect(mocks.getDerivedIdentityByAddress).toHaveBeenNthCalledWith(
          1,
          MONEY_ACCOUNT_ADDRESS,
        );
        expect(mocks.getDerivedIdentityByAddress).toHaveBeenNthCalledWith(
          2,
          SUCCESSOR_ADDRESS,
        );
        expect(controller.state.addressRegistrations).toStrictEqual({
          [MONEY_ACCOUNT_KEY]: { isRegistered: true },
          [SUCCESSOR_ADDRESS.toLowerCase()]: { isRegistered: true },
        });
        expect(controller.state.addressRetirements).toStrictEqual({
          [MONEY_ACCOUNT_KEY]: SCHEDULED_RETIREMENT,
        });
        expect(controller.getMoneyAccountIdentity()?.retirements).toStrictEqual(
          { [MONEY_ACCOUNT_KEY]: SCHEDULED_RETIREMENT },
        );
      });
    });

    it('records only the retirement of an older previous address, which is not the money account', async () => {
      const olderAddress = '0x00000000000000000000000000000000000000Ee';
      await withController(async ({ controller, mocks, init }) => {
        mocks.getDerivedIdentities.mockResolvedValue({
          identities: [
            {
              ...MFA_IDENTITY,
              previousAddresses: [
                olderAddress,
                ...MFA_IDENTITY.previousAddresses,
              ],
            },
          ],
        });
        mocks.getDerivedIdentityByAddress.mockResolvedValue(
          buildPreviousAddressResponse(SCHEDULED_RETIREMENT),
        );

        await init();
        await flushPromises();

        expect(mocks.getDerivedIdentityByAddress).toHaveBeenCalledTimes(3);
        expect(controller.state.addressRegistrations).toStrictEqual({
          [MONEY_ACCOUNT_KEY]: { isRegistered: true },
          [SUCCESSOR_ADDRESS.toLowerCase()]: { isRegistered: true },
        });
        expect(controller.state.addressRetirements).toStrictEqual({
          [olderAddress.toLowerCase()]: SCHEDULED_RETIREMENT,
          [MONEY_ACCOUNT_KEY]: SCHEDULED_RETIREMENT,
        });
      });
    });

    it.each([
      { lifecycle: 'an MFA', identities: [MFA_IDENTITY] },
      { lifecycle: 'an SFA', identities: [SFA_IDENTITY] },
      { lifecycle: 'not in an identity', identities: [] },
    ])(
      'removes the recorded retirement of an address that is no longer a previous address when the money account is $lifecycle',
      async ({ identities }) => {
        const olderKey = '0x00000000000000000000000000000000000000ee';
        await withController(
          {
            options: {
              state: {
                addressRetirements: { [olderKey]: SCHEDULED_RETIREMENT },
              },
            },
          },
          async ({ controller, mocks, init }) => {
            mocks.getDerivedIdentities.mockResolvedValue({ identities });
            mocks.getDerivedIdentityByAddress.mockResolvedValue(null);

            await init();
            await flushPromises();

            expect(controller.state.addressRetirements).toStrictEqual({});
          },
        );
      },
    );

    it('discards a lookup in flight for an address that is no longer a previous address', async () => {
      const olderAddress = '0x00000000000000000000000000000000000000Ee';
      await withController(async ({ controller, mocks, init }) => {
        const { promise, resolve } =
          createDeferredPromise<AddressIdentityResponse>();
        mocks.getDerivedIdentities
          .mockResolvedValueOnce({
            identities: [
              {
                ...MFA_IDENTITY,
                previousAddresses: [
                  ...MFA_IDENTITY.previousAddresses,
                  olderAddress,
                ],
              },
            ],
          })
          .mockResolvedValue({ identities: [MFA_IDENTITY] });
        mocks.getDerivedIdentityByAddress
          .mockResolvedValueOnce(buildPreviousAddressResponse(null))
          .mockResolvedValueOnce(buildLinkedIdentityResponse())
          .mockReturnValueOnce(promise)
          .mockResolvedValue(buildPreviousAddressResponse(null));
        await init();

        await controller.refresh();
        await flushPromises();
        resolve(buildPreviousAddressResponse(SCHEDULED_RETIREMENT));
        await flushPromises();

        expect(mocks.getDerivedIdentityByAddress).toHaveBeenNthCalledWith(
          3,
          olderAddress,
        );
        expect(controller.state.addressRetirements).toStrictEqual({});
      });
    });

    it('records no retirement for an SFA, which has no previous addresses', async () => {
      await withController(async ({ controller, mocks, init }) => {
        mocks.getDerivedIdentityByAddress.mockResolvedValue(
          buildPreviousAddressResponse(SCHEDULED_RETIREMENT),
        );

        await init();
        await flushPromises();

        expect(mocks.getDerivedIdentityByAddress).toHaveBeenCalledTimes(1);
        expect(controller.state.addressRetirements).toStrictEqual({});
      });
    });

    it.each([
      ['no retirement', buildPreviousAddressResponse(null)],
      ['no address identity', null],
    ])(
      'removes a recorded retirement when CHOMP reports %s for the address',
      async (_description, response) => {
        await withController(
          {
            options: {
              state: {
                addressRetirements: {
                  [MONEY_ACCOUNT_KEY]: SCHEDULED_RETIREMENT,
                },
              },
            },
          },
          async ({ controller, mocks, init }) => {
            mocks.getDerivedIdentities.mockResolvedValue({
              identities: [MFA_IDENTITY],
            });
            mocks.getDerivedIdentityByAddress.mockResolvedValue(response);

            await init();
            await flushPromises();

            expect(controller.state.addressRetirements).toStrictEqual({});
          },
        );
      },
    );

    it('leaves the recorded retirements untouched when CHOMP reports the same retirement', async () => {
      const addressRetirements = {
        [MONEY_ACCOUNT_KEY]: SCHEDULED_RETIREMENT,
      };
      await withController(
        { options: { state: { addressRetirements } } },
        async ({ controller, mocks, init }) => {
          mocks.getDerivedIdentities.mockResolvedValue({
            identities: [MFA_IDENTITY],
          });
          mocks.getDerivedIdentityByAddress.mockResolvedValue(
            buildPreviousAddressResponse({ ...SCHEDULED_RETIREMENT }),
          );
          const recorded = controller.state.addressRetirements;

          await init();
          await flushPromises();

          expect(mocks.getDerivedIdentityByAddress).toHaveBeenCalledTimes(2);
          expect(controller.state.addressRetirements).toBe(recorded);
        },
      );
    });

    it('discards a lookup response that arrives after a newer lookup for the same address', async () => {
      await withController(async ({ controller, mocks, init }) => {
        const { promise, resolve } =
          createDeferredPromise<AddressIdentityResponse>();
        const retired: AddressMonitoringRetirement = {
          ...SCHEDULED_RETIREMENT,
          state: 'RETIRED',
          retiredAt: SCHEDULED_RETIREMENT.retiresAt,
        };
        mocks.getDerivedIdentities.mockResolvedValue({
          identities: [MFA_IDENTITY],
        });
        mocks.getDerivedIdentityByAddress
          .mockReturnValueOnce(promise)
          .mockResolvedValueOnce(buildLinkedIdentityResponse())
          .mockResolvedValueOnce(buildPreviousAddressResponse(retired));
        await init();

        await controller.refresh();
        await flushPromises();
        resolve(buildPreviousAddressResponse(SCHEDULED_RETIREMENT));
        await flushPromises();

        expect(controller.state.addressRetirements).toStrictEqual({
          [MONEY_ACCOUNT_KEY]: retired,
        });
      });
    });

    it('reports a failed lookup and keeps the previously recorded retirement', async () => {
      await withController(
        {
          options: {
            state: {
              addressRetirements: {
                [MONEY_ACCOUNT_KEY]: SCHEDULED_RETIREMENT,
              },
            },
          },
        },
        async ({ controller, mocks, init }) => {
          const error = new Error('Lookup failed');
          mocks.getDerivedIdentities.mockResolvedValue({
            identities: [MFA_IDENTITY],
          });
          mocks.getDerivedIdentityByAddress.mockRejectedValue(error);

          await init();
          await flushPromises();

          expect(mocks.captureException).toHaveBeenCalledWith(error);
          expect(controller.state.addressRetirements).toStrictEqual({
            [MONEY_ACCOUNT_KEY]: SCHEDULED_RETIREMENT,
          });
        },
      );
    });
  });

  describe('upgradeMoneyAccount', () => {
    it('does not upgrade an unregistered money account on its own', async () => {
      await withController(async ({ mocks, init, refetch }) => {
        mocks.getDerivedIdentityByAddress.mockResolvedValue(null);

        await init();
        await refetch();

        expect(mocks.upgradeAccount).not.toHaveBeenCalled();
      });
    });

    it.each([
      { lifecycle: 'a valid SFA', identities: [SFA_IDENTITY] },
      { lifecycle: 'not in an identity', identities: [] },
    ])(
      'upgrades the money account when it is $lifecycle and records the refreshed registration status',
      async ({ identities }) => {
        await withController(async ({ controller, mocks, init }) => {
          mocks.getDerivedIdentities.mockResolvedValue({ identities });
          mocks.getDerivedIdentityByAddress
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce(buildLinkedIdentityResponse());
          await init();

          await controller.upgradeMoneyAccount();
          await flushPromises();

          expect(mocks.upgradeAccount).toHaveBeenCalledTimes(1);
          expect(mocks.upgradeAccount).toHaveBeenCalledWith(
            MONEY_ACCOUNT_ADDRESS,
          );
          expect(controller.state.addressRegistrations).toStrictEqual({
            [MONEY_ACCOUNT_KEY]: { isRegistered: true },
          });
        });
      },
    );

    it.each([
      { lifecycle: 'migrating', identity: MIGRATING_IDENTITY },
      { lifecycle: 'a valid MFA', identity: MFA_IDENTITY },
    ])(
      'resolves without upgrading when the recorded lifecycle is $lifecycle',
      async ({ identity }) => {
        await withController(async ({ controller, mocks, init }) => {
          mocks.getDerivedIdentities.mockResolvedValue({
            identities: [identity],
          });
          await init();

          await controller.upgradeMoneyAccount();

          expect(mocks.upgradeAccount).not.toHaveBeenCalled();
        });
      },
    );

    it('uses the recorded lifecycle without fetching identities again', async () => {
      await withController(async ({ controller, mocks, init }) => {
        mocks.getDerivedIdentities
          .mockResolvedValueOnce({ identities: [MFA_IDENTITY] })
          .mockResolvedValue({ identities: [SFA_IDENTITY] });
        await init();

        await controller.upgradeMoneyAccount();

        expect(mocks.getDerivedIdentities).toHaveBeenCalledTimes(1);
        expect(mocks.upgradeAccount).not.toHaveBeenCalled();
      });
    });

    it('fetches identities fresh and records the lifecycle when none has been recorded', async () => {
      await withController(async ({ controller, mocks }) => {
        await controller.upgradeMoneyAccount();

        expect(mocks.getDerivedIdentities).toHaveBeenCalledTimes(2);
        expect(controller.state.moneyAccountLifecycles).toStrictEqual({
          [MONEY_ACCOUNT_KEY]: { type: 'sfa', identity: SFA_IDENTITY },
        });
        expect(mocks.upgradeAccount).toHaveBeenCalledWith(
          MONEY_ACCOUNT_ADDRESS,
        );
      });
    });

    it('waits for the identity fetch in flight instead of fetching again', async () => {
      await withController(async ({ controller, mocks, init }) => {
        const { promise, resolve } =
          createDeferredPromise<DerivedIdentitiesResponse>();
        mocks.getDerivedIdentities.mockReturnValueOnce(promise);
        await init();

        const upgrade = controller.upgradeMoneyAccount();
        resolve({ identities: [SFA_IDENTITY] });
        await upgrade;

        expect(mocks.getDerivedIdentities).toHaveBeenCalledTimes(2);
        expect(mocks.upgradeAccount).toHaveBeenCalledWith(
          MONEY_ACCOUNT_ADDRESS,
        );
      });
    });

    it('fetches identities again when the last fetch failed', async () => {
      await withController(async ({ controller, mocks, init }) => {
        mocks.getDerivedIdentities.mockRejectedValueOnce(
          new Error('CHOMP unavailable'),
        );
        await init();

        await controller.upgradeMoneyAccount();

        expect(mocks.getDerivedIdentities).toHaveBeenCalledTimes(3);
        expect(mocks.upgradeAccount).toHaveBeenCalledWith(
          MONEY_ACCOUNT_ADDRESS,
        );
      });
    });

    it('waits for the identity fetch in flight even when a lifecycle was persisted', async () => {
      await withController(
        {
          options: {
            state: {
              moneyAccountLifecycles: {
                [MONEY_ACCOUNT_KEY]: { type: 'sfa', identity: SFA_IDENTITY },
              },
            },
          },
        },
        async ({ controller, mocks, init }) => {
          const { promise, resolve } =
            createDeferredPromise<DerivedIdentitiesResponse>();
          mocks.getDerivedIdentities.mockReturnValueOnce(promise);
          await init();

          const upgrade = controller.upgradeMoneyAccount();
          resolve({ identities: [MIGRATING_IDENTITY] });
          await upgrade;

          expect(mocks.upgradeAccount).not.toHaveBeenCalled();
        },
      );
    });

    it('resolves with the newer identities when a fetch it waited for is superseded and fails', async () => {
      await withController(async ({ controller, mocks, init, refetch }) => {
        const { promise, reject } =
          createDeferredPromise<DerivedIdentitiesResponse>();
        mocks.getDerivedIdentities
          .mockReturnValueOnce(promise)
          .mockResolvedValue({ identities: [MFA_IDENTITY] });
        await init();

        const upgrade = controller.upgradeMoneyAccount();
        await refetch();
        reject(new Error('CHOMP unavailable'));
        await upgrade;

        expect(getLifecycle(controller)).toStrictEqual({
          type: 'mfa',
          identity: MFA_IDENTITY,
        });
        expect(mocks.upgradeAccount).not.toHaveBeenCalled();
      });
    });

    it('uses the newer identities when a fetch supersedes the one it waited for', async () => {
      await withController(async ({ controller, mocks, init, refetch }) => {
        const { promise, resolve } =
          createDeferredPromise<DerivedIdentitiesResponse>();
        mocks.getDerivedIdentities.mockReturnValueOnce(promise);
        await init();

        const upgrade = controller.upgradeMoneyAccount();
        mocks.getDerivedIdentities.mockResolvedValueOnce({
          identities: [MFA_IDENTITY],
        });
        await refetch();
        resolve({ identities: [SFA_IDENTITY] });
        await upgrade;

        expect(getLifecycle(controller)).toStrictEqual({
          type: 'mfa',
          identity: MFA_IDENTITY,
        });
        expect(mocks.upgradeAccount).not.toHaveBeenCalled();
      });
    });

    it.each([
      {
        reason: 'the wallet locks',
        gate: 'isUnlocked',
        trigger: 'triggerKeyringChange',
      },
      {
        reason: 'the feature is disabled',
        gate: 'isEnabled',
        trigger: 'triggerFlagChange',
      },
    ] as const)(
      'resolves without upgrading or recording a lifecycle when $reason while identities are being fetched',
      async ({ gate, trigger }) => {
        await withController(async (payload) => {
          const { controller, mocks, gates, init, triggerMoneyAccountChange } =
            payload;
          const { promise, resolve } =
            createDeferredPromise<DerivedIdentitiesResponse>();
          mocks.getDerivedIdentities.mockReturnValueOnce(promise);
          await init();

          const upgrade = controller.upgradeMoneyAccount();
          gates[gate] = false;
          await payload[trigger]();
          resolve({ identities: [SFA_IDENTITY] });
          await upgrade;
          await triggerMoneyAccountChange();

          expect(mocks.upgradeAccount).not.toHaveBeenCalled();
          expect(controller.state.moneyAccountLifecycles).toStrictEqual({});
        });
      },
    );

    it('resolves without upgrading when the freshly fetched lifecycle is not upgradeable', async () => {
      await withController(async ({ controller, mocks }) => {
        mocks.getDerivedIdentities.mockResolvedValue({
          identities: [MIGRATING_IDENTITY],
        });

        await controller.upgradeMoneyAccount();

        expect(mocks.upgradeAccount).not.toHaveBeenCalled();
      });
    });

    it('rejects with the error when fetching identities fails', async () => {
      await withController(async ({ controller, mocks }) => {
        const error = new Error('CHOMP unavailable');
        mocks.getDerivedIdentities.mockRejectedValue(error);

        await expect(controller.upgradeMoneyAccount()).rejects.toBe(error);
        expect(mocks.upgradeAccount).not.toHaveBeenCalled();
      });
    });

    it('rejects with the upgrade error unchanged, without reporting it', async () => {
      await withController(async ({ controller, mocks, init }) => {
        const error = new Error('Upgrade failed');
        mocks.upgradeAccount.mockRejectedValue(error);
        await init();

        await expect(controller.upgradeMoneyAccount()).rejects.toBe(error);
        expect(mocks.captureException).not.toHaveBeenCalled();
      });
    });

    it('refetches identities after upgrading and records the new lifecycle', async () => {
      await withController(async ({ controller, mocks, init }) => {
        mocks.getDerivedIdentities
          .mockResolvedValueOnce({ identities: [] })
          .mockResolvedValue({ identities: [SFA_IDENTITY] });
        await init();

        await controller.upgradeMoneyAccount();

        expect(mocks.getDerivedIdentities).toHaveBeenCalledTimes(2);
        expect(getLifecycle(controller)).toStrictEqual({
          type: 'sfa',
          identity: SFA_IDENTITY,
        });
        expect(controller.getMoneyAccountIdentity()).toStrictEqual({
          currentAddress: MONEY_ACCOUNT_ADDRESS,
          previousAddresses: [],
          status: 'DONE',
          retirements: {},
        });
      });
    });

    it('does not refetch identities after upgrading when the wallet locked during the upgrade', async () => {
      await withController(
        async ({ controller, mocks, gates, init, triggerKeyringChange }) => {
          const { promise, resolve } = createDeferredPromise<void>();
          mocks.upgradeAccount.mockReturnValueOnce(promise);
          await init();

          const upgrade = controller.upgradeMoneyAccount();
          await flushPromises();
          gates.isUnlocked = false;
          await triggerKeyringChange();
          resolve();
          await upgrade;

          expect(mocks.upgradeAccount).toHaveBeenCalledTimes(1);
          expect(mocks.getDerivedIdentities).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('reports a failed identity refetch after upgrading, without rejecting', async () => {
      await withController(async ({ controller, mocks, init }) => {
        await init();
        const error = new Error('CHOMP unavailable');
        mocks.getDerivedIdentities.mockRejectedValueOnce(error);

        await controller.upgradeMoneyAccount();

        expect(mocks.upgradeAccount).toHaveBeenCalledTimes(1);
        expect(mocks.captureException).toHaveBeenCalledWith(error);
      });
    });

    it('reports a failed registration status refresh after upgrading, without rejecting', async () => {
      await withController(async ({ controller, mocks, init }) => {
        await init();
        const error = new Error('Lookup failed');
        mocks.getDerivedIdentityByAddress.mockRejectedValueOnce(error);

        await controller.upgradeMoneyAccount();
        await flushPromises();

        expect(mocks.upgradeAccount).toHaveBeenCalledTimes(1);
        expect(mocks.captureException).toHaveBeenCalledWith(error);
      });
    });

    it('shares an in-flight upgrade across concurrent calls, and starts a new one once it settles', async () => {
      await withController(async ({ controller, mocks, init }) => {
        const { promise, resolve } = createDeferredPromise<void>();
        mocks.upgradeAccount.mockReturnValueOnce(promise);
        await init();

        const first = controller.upgradeMoneyAccount();
        const second = controller.upgradeMoneyAccount();
        await flushPromises();
        resolve();
        await Promise.all([first, second]);

        expect(mocks.upgradeAccount).toHaveBeenCalledTimes(1);

        await controller.upgradeMoneyAccount();

        expect(mocks.upgradeAccount).toHaveBeenCalledTimes(2);
      });
    });

    it('starts a new upgrade after a failed one settles', async () => {
      await withController(async ({ controller, mocks, init }) => {
        mocks.upgradeAccount.mockRejectedValueOnce(new Error('Upgrade failed'));
        await init();

        await expect(controller.upgradeMoneyAccount()).rejects.toThrow(
          'Upgrade failed',
        );
        await controller.upgradeMoneyAccount();

        expect(mocks.upgradeAccount).toHaveBeenCalledTimes(2);
      });
    });

    it('throws without fetching or upgrading when there is no money account', async () => {
      await withController(
        { moneyAccountAddress: undefined },
        async ({ controller, mocks }) => {
          await expect(controller.upgradeMoneyAccount()).rejects.toThrow(
            'No Money Account to upgrade',
          );

          expect(mocks.getDerivedIdentities).not.toHaveBeenCalled();
          expect(mocks.upgradeAccount).not.toHaveBeenCalled();
        },
      );
    });

    it.each([
      { reason: 'the feature is disabled', isEnabled: false },
      { reason: 'the wallet is locked', isUnlocked: false },
      { reason: 'there is no HD keyring', hasHdKeyring: false },
    ])(
      'resolves without fetching or upgrading when $reason',
      async ({ reason: _reason, ...gates }) => {
        await withController(gates, async ({ controller, mocks }) => {
          await controller.upgradeMoneyAccount();

          expect(mocks.getDerivedIdentities).not.toHaveBeenCalled();
          expect(mocks.upgradeAccount).not.toHaveBeenCalled();
        });
      },
    );
  });
});
