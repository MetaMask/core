import type {
  DerivedIdentity,
  DerivedIdentityMigration,
} from '@metamask/chomp-api-service';
import type {
  PricingResponse,
  Subscription,
} from '@metamask/subscription-controller';
import { createDeferredPromise } from '@metamask/utils';
import type { Hex } from '@metamask/utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  MFA_ACCOUNT_ADDRESS,
  MIGRATING_IDENTITY,
  MONEY_ACCOUNT_ADDRESS,
  MONEY_ACCOUNT_PLUS_PRICING,
  MONEY_ACCOUNT_PLUS_SUBSCRIPTION,
  SFA_IDENTITY,
  SUBSCRIPTION_DELEGATION_HASH,
  SUCCESSOR_ADDRESS,
  buildBindingMigrator,
  buildCryptoSubscription,
  buildLinkedIdentityResponse,
  withController,
} from '../tests/helpers.js';
import type { BindingMigratorState } from './binding-migration.js';
import { MONEY_ACCOUNT_PLUS_PAYER_MIGRATOR_ID } from './index.js';
import type { MoneyAccountLifecycleController } from './money-account-lifecycle-controller.js';
import { moneyAccountLifecycleControllerSelectors } from './selectors.js';

const MPC_ADDRESS = MFA_ACCOUNT_ADDRESS.toLowerCase() as Hex;

const OTHER_ADDRESS: Hex = '0x00000000000000000000000000000000000000ee';

const NO_PRICING: PricingResponse = { products: [], paymentMethods: [] };

const SUBSCRIPTION_INTENT_STEPS: DerivedIdentityMigration['steps'] = [
  { step: 'SUCCESSOR_SUBSCRIPTION_INTENT', completed: false },
  { step: 'ROOT_DELEGATION', completed: false },
];

const PREMIUM_MIGRATING_IDENTITY: DerivedIdentity = {
  ...MIGRATING_IDENTITY,
  migration: {
    ...MIGRATING_IDENTITY.migration,
    steps: SUBSCRIPTION_INTENT_STEPS,
  },
};

const PREMIUM_MIGRATING_TO_MPC_IDENTITY: DerivedIdentity = {
  ...MIGRATING_IDENTITY,
  migration: {
    ...MIGRATING_IDENTITY.migration,
    to: MPC_ADDRESS,
    steps: SUBSCRIPTION_INTENT_STEPS,
  },
};

function getPayerMigrator(
  controller: MoneyAccountLifecycleController,
): BindingMigratorState | undefined {
  return controller.state.bindingMigrations?.migrators[
    MONEY_ACCOUNT_PLUS_PAYER_MIGRATOR_ID
  ];
}

describe('Money Account Plus payer binding migrator', () => {
  it('is registered without calling the messenger in the constructor', async () => {
    await withController(async ({ controller, mocks, init }) => {
      expect(mocks.getMoneyAccount).not.toHaveBeenCalled();
      expect(mocks.getSubscriptionControllerState).not.toHaveBeenCalled();
      const impostor = buildBindingMigrator({
        id: MONEY_ACCOUNT_PLUS_PAYER_MIGRATOR_ID,
      });
      controller.registerBindingMigrator(impostor);
      mocks.getDerivedIdentities.mockResolvedValue({
        identities: [PREMIUM_MIGRATING_TO_MPC_IDENTITY],
      });

      await init();

      expect(getPayerMigrator(controller)?.phase).toBe('afterLink');
      expect(impostor.getStatus).not.toHaveBeenCalled();
    });
  });

  it('runs first in the afterLink phase, once the successor is linked, before the migration intents are registered', async () => {
    await withController(async ({ controller, mocks }) => {
      const migrator = buildBindingMigrator({ phase: 'afterLink' });
      controller.registerBindingMigrator(migrator);
      mocks.getSubscriptions.mockResolvedValue([
        MONEY_ACCOUNT_PLUS_SUBSCRIPTION,
      ]);

      await controller.startMigration();

      const [getSubscriptionsOrder] =
        mocks.getSubscriptions.mock.invocationCallOrder;
      expect(getSubscriptionsOrder).toBeGreaterThan(
        mocks.upgradeSuccessorAccount.mock.invocationCallOrder[0],
      );
      expect(getSubscriptionsOrder).toBeLessThan(
        migrator.reconcile.mock.invocationCallOrder[0],
      );
      expect(
        mocks.updatePaymentMethod.mock.invocationCallOrder[0],
      ).toBeLessThan(
        mocks.registerMigrationIntents.mock.invocationCallOrder[0],
      );
    });
  });

  it('moves the subscription even when another afterLink migrator is incomplete, then stops before the migration intents', async () => {
    await withController(async ({ controller, mocks }) => {
      const migrator = buildBindingMigrator({ phase: 'afterLink' });
      migrator.reconcile.mockResolvedValue({
        status: 'blocked',
        reason: 'Denied',
      });
      controller.registerBindingMigrator(migrator);
      mocks.getSubscriptions.mockResolvedValue([
        MONEY_ACCOUNT_PLUS_SUBSCRIPTION,
      ]);

      await expect(controller.startMigration()).rejects.toThrow(
        "Binding migrations did not complete in the 'afterLink' phase: test-migrator (blocked: Denied)",
      );
      expect(mocks.updatePaymentMethod).toHaveBeenCalledTimes(1);
      expect(mocks.registerMigrationIntents).not.toHaveBeenCalled();
    });
  });

  describe('when signing the subscription delegation takes a while', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('leaves the user several minutes to approve the 2FA prompt', async () => {
      await withController(async ({ controller, mocks }) => {
        mocks.getSubscriptions.mockResolvedValue([
          MONEY_ACCOUNT_PLUS_SUBSCRIPTION,
        ]);
        const signed = createDeferredPromise<{
          delegationHash: Hex;
          disposition: 'created';
        }>();
        mocks.prepareDelegation.mockReturnValue(signed.promise);

        const migration = controller.startMigration();
        await vi.advanceTimersByTimeAsync(4 * 60_000);
        signed.resolve({
          delegationHash: SUBSCRIPTION_DELEGATION_HASH,
          disposition: 'created',
        });

        expect(await migration).toBeUndefined();
        expect(mocks.updatePaymentMethod).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe('status', () => {
    it.each<{
      description: string;
      subscriptions: Subscription[];
      pricing?: PricingResponse;
      identity: DerivedIdentity;
      status: BindingMigratorState['status'];
    }>([
      {
        description: 'the money account still pays and no pricing is cached',
        subscriptions: [buildCryptoSubscription(MONEY_ACCOUNT_ADDRESS)],
        identity: PREMIUM_MIGRATING_IDENTITY,
        status: 'pending',
      },
      {
        description:
          'the money account still pays and the cached pricing has a price for the subscription interval',
        subscriptions: [buildCryptoSubscription(MONEY_ACCOUNT_ADDRESS)],
        pricing: MONEY_ACCOUNT_PLUS_PRICING,
        identity: PREMIUM_MIGRATING_IDENTITY,
        status: 'pending',
      },
      {
        description:
          'the money account still pays and the cached pricing has no price for the subscription interval',
        subscriptions: [buildCryptoSubscription(MONEY_ACCOUNT_ADDRESS)],
        pricing: NO_PRICING,
        identity: PREMIUM_MIGRATING_IDENTITY,
        status: 'blocked',
      },
      {
        description:
          'the successor pays while the cached pricing has no price for the subscription interval',
        subscriptions: [buildCryptoSubscription(SUCCESSOR_ADDRESS)],
        pricing: NO_PRICING,
        identity: MIGRATING_IDENTITY,
        status: 'completed',
      },
      {
        description:
          'the successor pays but CHOMP reports its subscription intent missing',
        subscriptions: [buildCryptoSubscription(SUCCESSOR_ADDRESS)],
        identity: PREMIUM_MIGRATING_IDENTITY,
        status: 'pending',
      },
      {
        description: 'the successor pays and no subscription intent is missing',
        subscriptions: [buildCryptoSubscription(SUCCESSOR_ADDRESS)],
        identity: MIGRATING_IDENTITY,
        status: 'completed',
      },
      {
        description:
          'no eligible subscription is cached while CHOMP reports the subscription intent missing, as the cache may not be loaded yet',
        subscriptions: [],
        identity: PREMIUM_MIGRATING_IDENTITY,
        status: 'unknown',
      },
      {
        description:
          'another address pays while CHOMP reports the subscription intent missing',
        subscriptions: [buildCryptoSubscription(OTHER_ADDRESS)],
        identity: PREMIUM_MIGRATING_IDENTITY,
        status: 'unknown',
      },
      {
        description:
          'no eligible subscription is cached for a migration without a subscription intent',
        subscriptions: [],
        identity: MIGRATING_IDENTITY,
        status: 'not_required',
      },
      {
        description:
          'the money account has migrated without an eligible subscription',
        subscriptions: [],
        identity: {
          currentAddress: SUCCESSOR_ADDRESS,
          previousAddresses: [MONEY_ACCOUNT_ADDRESS],
          status: 'DONE',
          migration: null,
        },
        status: 'not_required',
      },
    ])(
      'is $status when $description',
      async ({ subscriptions, pricing, identity, status }) => {
        await withController(
          { mpcAccountAddress: SUCCESSOR_ADDRESS },
          async ({ controller, mocks, init }) => {
            mocks.getSubscriptionControllerState.mockReturnValue({
              subscriptions,
              trialedProducts: [],
              pricing,
            });
            mocks.getDerivedIdentities.mockResolvedValue({
              identities: [identity],
            });

            await init();

            expect(getPayerMigrator(controller)?.status).toBe(status);
          },
        );
      },
    );

    it('is completed once the subscription has moved and CHOMP reports the subscription intent complete', async () => {
      await withController(async ({ controller, mocks }) => {
        mocks.getDerivedIdentities
          .mockResolvedValueOnce({ identities: [SFA_IDENTITY] })
          .mockResolvedValueOnce({ identities: [SFA_IDENTITY] })
          .mockResolvedValue({
            identities: [
              {
                ...MIGRATING_IDENTITY,
                migration: { ...MIGRATING_IDENTITY.migration, to: MPC_ADDRESS },
              },
            ],
          });
        mocks.getSubscriptions.mockResolvedValue([
          MONEY_ACCOUNT_PLUS_SUBSCRIPTION,
        ]);
        mocks.updatePaymentMethod.mockImplementation(async () => {
          mocks.getSubscriptionControllerState.mockReturnValue({
            subscriptions: [buildCryptoSubscription(MPC_ADDRESS)],
            trialedProducts: [],
          });
          return [];
        });

        await controller.startMigration();

        expect(getPayerMigrator(controller)).toStrictEqual({
          phase: 'afterLink',
          status: 'completed',
          details: null,
          lastResult: { status: 'completed' },
          lastError: null,
        });
      });
    });

    it('stays pending while no eligible subscription is paid, so clients retry', async () => {
      await withController(async ({ controller, mocks }) => {
        mocks.getDerivedIdentities
          .mockResolvedValueOnce({ identities: [SFA_IDENTITY] })
          .mockResolvedValueOnce({ identities: [SFA_IDENTITY] })
          .mockResolvedValue({
            identities: [PREMIUM_MIGRATING_TO_MPC_IDENTITY],
          });
        mocks.getDerivedIdentityByAddress.mockResolvedValue(
          buildLinkedIdentityResponse(SUBSCRIPTION_INTENT_STEPS),
        );

        await expect(controller.startMigration()).rejects.toThrow(
          'money-account-plus-payer (pending:',
        );

        expect(getPayerMigrator(controller)).toMatchObject({
          status: 'unknown',
          lastResult: { status: 'pending' },
        });
        expect(
          moneyAccountLifecycleControllerSelectors.selectHasUnfinishedBindingMigrations(
            controller.state,
          ),
        ).toBe(true);
        expect(
          moneyAccountLifecycleControllerSelectors.selectBlockedBindingMigrations(
            controller.state,
          ),
        ).toStrictEqual([]);
      });
    });

    it('stays blocked while the cached pricing has no price for the subscription interval, so clients stop retrying', async () => {
      await withController(async ({ controller, mocks }) => {
        mocks.getDerivedIdentities
          .mockResolvedValueOnce({ identities: [SFA_IDENTITY] })
          .mockResolvedValueOnce({ identities: [SFA_IDENTITY] })
          .mockResolvedValue({
            identities: [PREMIUM_MIGRATING_TO_MPC_IDENTITY],
          });
        mocks.getDerivedIdentityByAddress.mockResolvedValue(
          buildLinkedIdentityResponse(SUBSCRIPTION_INTENT_STEPS),
        );
        mocks.getSubscriptions.mockResolvedValue([
          MONEY_ACCOUNT_PLUS_SUBSCRIPTION,
        ]);
        mocks.getPricing.mockResolvedValue(NO_PRICING);
        mocks.getSubscriptionControllerState.mockReturnValue({
          subscriptions: [MONEY_ACCOUNT_PLUS_SUBSCRIPTION],
          trialedProducts: [],
          pricing: NO_PRICING,
        });

        await expect(controller.startMigration()).rejects.toThrow(
          'money-account-plus-payer (blocked:',
        );

        expect(getPayerMigrator(controller)?.status).toBe('blocked');
        expect(
          moneyAccountLifecycleControllerSelectors.selectHasUnfinishedBindingMigrations(
            controller.state,
          ),
        ).toBe(false);
        expect(
          moneyAccountLifecycleControllerSelectors.selectBlockedBindingMigrations(
            controller.state,
          ),
        ).toStrictEqual([MONEY_ACCOUNT_PLUS_PAYER_MIGRATOR_ID]);
      });
    });

    it('is pending again when a run fails once the price is back, so clients retry', async () => {
      await withController(async ({ controller, mocks }) => {
        mocks.getDerivedIdentities
          .mockResolvedValueOnce({ identities: [SFA_IDENTITY] })
          .mockResolvedValueOnce({ identities: [SFA_IDENTITY] })
          .mockResolvedValue({
            identities: [PREMIUM_MIGRATING_TO_MPC_IDENTITY],
          });
        mocks.getDerivedIdentityByAddress.mockResolvedValue(
          buildLinkedIdentityResponse(SUBSCRIPTION_INTENT_STEPS),
        );
        mocks.getSubscriptions.mockResolvedValue([
          MONEY_ACCOUNT_PLUS_SUBSCRIPTION,
        ]);
        mocks.getPricing.mockResolvedValueOnce(NO_PRICING);
        mocks.getSubscriptionControllerState.mockReturnValue({
          subscriptions: [MONEY_ACCOUNT_PLUS_SUBSCRIPTION],
          trialedProducts: [],
          pricing: NO_PRICING,
        });
        await expect(controller.startMigration()).rejects.toThrow(
          'money-account-plus-payer (blocked:',
        );
        mocks.getSubscriptionControllerState.mockReturnValue({
          subscriptions: [MONEY_ACCOUNT_PLUS_SUBSCRIPTION],
          trialedProducts: [],
          pricing: MONEY_ACCOUNT_PLUS_PRICING,
        });
        mocks.updatePaymentMethod.mockRejectedValueOnce(
          new Error('Failed to update the payment method'),
        );

        await expect(controller.startMigration()).rejects.toThrow(
          'money-account-plus-payer (pending: Failed to update the payment method)',
        );

        expect(getPayerMigrator(controller)).toMatchObject({
          status: 'pending',
          lastResult: { status: 'pending' },
        });
        expect(
          moneyAccountLifecycleControllerSelectors.selectHasUnfinishedBindingMigrations(
            controller.state,
          ),
        ).toBe(true);
        expect(
          moneyAccountLifecycleControllerSelectors.selectBlockedBindingMigrations(
            controller.state,
          ),
        ).toStrictEqual([]);
      });
    });

    it('is blocked when Money Account Plus has no price for the subscription interval, as retrying cannot help', async () => {
      await withController(async ({ controller, mocks }) => {
        mocks.getSubscriptions.mockResolvedValue([
          MONEY_ACCOUNT_PLUS_SUBSCRIPTION,
        ]);
        mocks.getPricing.mockResolvedValue(NO_PRICING);

        await expect(controller.startMigration()).rejects.toThrow(
          "money-account-plus-payer (blocked: Money Account Plus has no 'month' price)",
        );
        expect(mocks.updatePaymentMethod).not.toHaveBeenCalled();
      });
    });
  });
});
