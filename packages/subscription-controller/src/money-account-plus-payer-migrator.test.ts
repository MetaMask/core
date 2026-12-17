import type { Hex } from '@metamask/byte-utils';
import type {
  AddressIdentityResponse,
  DerivedIdentityMigration,
} from '@metamask/chomp-api-service';
import { Messenger, MOCK_ANY_NAMESPACE } from '@metamask/messenger';
import type { MessengerActions, MockAnyNamespace } from '@metamask/messenger';
import type { BindingMigrationContext } from '@metamask/money-account-utils';
import { describe, expect, it, vi } from 'vitest';

import {
  MONEY_ACCOUNT_PLUS_PAYER_MIGRATOR_ID,
  createMoneyAccountPlusPayerMigrator,
} from './money-account-plus-payer-migrator.js';
import type { MoneyAccountPlusPayerMigratorMessenger } from './money-account-plus-payer-migrator.js';
import type {
  PreparedSubscriptionDelegation,
  PrepareSubscriptionDelegationRequest,
} from './subscription-delegation/types.js';
import { getDefaultSubscriptionControllerState } from './SubscriptionController.js';
import type { SubscriptionControllerState } from './SubscriptionController.js';
import type {
  PricingResponse,
  ReplacePaymentMethodRequest,
  Subscription,
} from './types.js';

const MONEY_ACCOUNT_ADDRESS: Hex = '0x00000000000000000000000000000000000000AA';

const MPC_ADDRESS: Hex = '0x00000000000000000000000000000000000000BB';

const OTHER_ADDRESS: Hex = '0x00000000000000000000000000000000000000ee';

const DELEGATION_HASH: Hex =
  '0x1111111111111111111111111111111111111111111111111111111111111111';

const MONEY_ACCOUNT_PLUS_SUBSCRIPTION: Subscription = {
  id: 'money-account-plus-subscription-id',
  products: [
    {
      name: 'money_account_plus',
      currency: 'usd',
      unitAmount: 999,
      unitDecimals: 2,
    },
  ],
  currentPeriodStart: '2026-11-01T00:00:00Z',
  currentPeriodEnd: '2026-12-01T00:00:00Z',
  status: 'active',
  interval: 'month',
  paymentMethod: {
    type: 'crypto',
    crypto: {
      payerAddress: MONEY_ACCOUNT_ADDRESS,
      chainId: '0x8f',
      tokenSymbol: 'mUSD',
    },
  },
  cancelType: 'allowed_at_period_end',
  isEligibleForSupport: true,
};

const MONEY_ACCOUNT_PLUS_PRICING: PricingResponse = {
  products: [
    {
      name: 'shield',
      prices: [
        {
          interval: 'month',
          unitAmount: 999,
          unitDecimals: 2,
          currency: 'usd',
          trialPeriodDays: 0,
          minBillingCycles: 1,
          minBillingCyclesForBalance: 1,
        },
      ],
    },
    {
      name: 'money_account_plus',
      prices: [
        {
          interval: 'year',
          unitAmount: 9999,
          unitDecimals: 2,
          currency: 'usd',
          trialPeriodDays: 0,
          minBillingCycles: 1,
          minBillingCyclesForBalance: 1,
        },
        {
          interval: 'month',
          unitAmount: 999,
          unitDecimals: 2,
          currency: 'usd',
          trialPeriodDays: 0,
          minBillingCycles: 12,
          minBillingCyclesForBalance: 3,
        },
      ],
    },
  ],
  paymentMethods: [],
};

const NO_PRICING: PricingResponse = { products: [], paymentMethods: [] };

const PERIOD_RUNNING = { currentPeriodEnd: '2099-01-01T00:00:00Z' };

const PERIOD_OVER = { currentPeriodEnd: '2000-01-01T00:00:00Z' };

const CARD_PAYMENT: Subscription['paymentMethod'] = {
  type: 'card',
  card: { brand: 'visa', last4: '4242', displayBrand: 'Visa' },
};

const PREMIUM_MIGRATION: DerivedIdentityMigration = {
  from: MONEY_ACCOUNT_ADDRESS.toLowerCase() as Hex,
  to: MPC_ADDRESS.toLowerCase() as Hex,
  steps: [
    { step: 'SUCCESSOR_SUBSCRIPTION_INTENT', completed: false },
    { step: 'ROOT_DELEGATION', completed: false },
  ],
  transfer: null,
  premiumTransfer: null,
};

const STANDARD_MIGRATION: DerivedIdentityMigration = {
  ...PREMIUM_MIGRATION,
  steps: [{ step: 'ROOT_DELEGATION', completed: false }],
};

const CONTEXT: BindingMigrationContext = {
  migrationId:
    '0x10715ad7eb270b0d8c7fbb3859a25e442e8f640f03b5db0d5857d7acc092681e',
  previousAddress: MONEY_ACCOUNT_ADDRESS.toLowerCase() as Hex,
  currentAddress: MPC_ADDRESS.toLowerCase() as Hex,
  identityStatus: 'MIGRATING',
  migration: null,
};

/**
 * Builds the Money Account Plus subscription paid in crypto by an address.
 *
 * @param payerAddress - The address paying for the subscription.
 * @returns The subscription.
 */
function buildCryptoSubscription(payerAddress: Hex): Subscription {
  return {
    ...MONEY_ACCOUNT_PLUS_SUBSCRIPTION,
    paymentMethod: {
      type: 'crypto',
      crypto: { payerAddress, chainId: '0x8f', tokenSymbol: 'mUSD' },
    },
  };
}

/**
 * Builds what CHOMP returns for the Money Account while it is migrating.
 *
 * @param migration - The migration of the identity.
 * @returns The response.
 */
function buildIdentityResponse(
  migration: DerivedIdentityMigration | null,
): AddressIdentityResponse {
  return {
    identity: {
      currentAddress: MONEY_ACCOUNT_ADDRESS.toLowerCase() as Hex,
      previousAddresses: [],
      status: 'MIGRATING',
      migration,
    },
    address: {
      address: MONEY_ACCOUNT_ADDRESS.toLowerCase() as Hex,
      role: 'CURRENT',
      predecessor: null,
      successor: MPC_ADDRESS.toLowerCase() as Hex,
      retirement: null,
    },
  };
}

/**
 * Creates the migrator with mocked actions.
 *
 * @returns The migrator and the mocks.
 */
function setup(): {
  migrator: ReturnType<typeof createMoneyAccountPlusPayerMigrator>;
  mocks: {
    getSubscriptions: ReturnType<typeof vi.fn<() => Promise<Subscription[]>>>;
    getPricing: ReturnType<typeof vi.fn<() => Promise<PricingResponse>>>;
    getState: ReturnType<typeof vi.fn<() => SubscriptionControllerState>>;
    replacePaymentMethod: ReturnType<
      typeof vi.fn<
        (request: ReplacePaymentMethodRequest) => Promise<Subscription>
      >
    >;
    prepareDelegation: ReturnType<
      typeof vi.fn<
        (
          request: PrepareSubscriptionDelegationRequest,
        ) => Promise<PreparedSubscriptionDelegation>
      >
    >;
    getDerivedIdentityByAddress: ReturnType<
      typeof vi.fn<(address: Hex) => Promise<AddressIdentityResponse | null>>
    >;
  };
} {
  const mocks = {
    getSubscriptions: vi
      .fn<() => Promise<Subscription[]>>()
      .mockResolvedValue([]),
    getPricing: vi
      .fn<() => Promise<PricingResponse>>()
      .mockResolvedValue(MONEY_ACCOUNT_PLUS_PRICING),
    getState: vi
      .fn<() => SubscriptionControllerState>()
      .mockReturnValue(getDefaultSubscriptionControllerState()),
    replacePaymentMethod: vi
      .fn<(request: ReplacePaymentMethodRequest) => Promise<Subscription>>()
      .mockResolvedValue(MONEY_ACCOUNT_PLUS_SUBSCRIPTION),
    prepareDelegation: vi
      .fn<
        (
          request: PrepareSubscriptionDelegationRequest,
        ) => Promise<PreparedSubscriptionDelegation>
      >()
      .mockResolvedValue({
        delegationHash: DELEGATION_HASH,
        disposition: 'created',
      }),
    getDerivedIdentityByAddress: vi
      .fn<(address: Hex) => Promise<AddressIdentityResponse | null>>()
      .mockResolvedValue(buildIdentityResponse(STANDARD_MIGRATION)),
  };

  const rootMessenger = new Messenger<
    MockAnyNamespace,
    MessengerActions<MoneyAccountPlusPayerMigratorMessenger>
  >({ namespace: MOCK_ANY_NAMESPACE });
  rootMessenger.registerActionHandler(
    'SubscriptionController:getSubscriptions',
    mocks.getSubscriptions,
  );
  rootMessenger.registerActionHandler(
    'SubscriptionController:getPricing',
    mocks.getPricing,
  );
  rootMessenger.registerActionHandler(
    'SubscriptionController:getState',
    mocks.getState,
  );
  rootMessenger.registerActionHandler(
    'SubscriptionController:replacePaymentMethod',
    mocks.replacePaymentMethod,
  );
  rootMessenger.registerActionHandler(
    'SubscriptionDelegationService:prepareDelegation',
    mocks.prepareDelegation,
  );
  rootMessenger.registerActionHandler(
    'ChompApiService:getDerivedIdentityByAddress',
    mocks.getDerivedIdentityByAddress,
  );

  const messenger: MoneyAccountPlusPayerMigratorMessenger = new Messenger({
    namespace: 'MoneyAccountPlusPayerMigrator',
    parent: rootMessenger,
  });
  rootMessenger.delegate({
    messenger,
    actions: [
      'SubscriptionController:getSubscriptions',
      'SubscriptionController:getPricing',
      'SubscriptionController:getState',
      'SubscriptionController:replacePaymentMethod',
      'SubscriptionDelegationService:prepareDelegation',
      'ChompApiService:getDerivedIdentityByAddress',
    ],
  });

  return {
    migrator: createMoneyAccountPlusPayerMigrator({ messenger }),
    mocks,
  };
}

describe('createMoneyAccountPlusPayerMigrator', () => {
  it('creates the afterLink migrator, leaving several minutes for the 2FA prompt', () => {
    const { migrator, mocks } = setup();

    expect(migrator).toMatchObject({
      id: MONEY_ACCOUNT_PLUS_PAYER_MIGRATOR_ID,
      phase: 'afterLink',
      timeoutMs: 5 * 60_000,
    });
    expect(mocks.getSubscriptions).not.toHaveBeenCalled();
    expect(mocks.getState).not.toHaveBeenCalled();
  });

  describe('reconcile', () => {
    it('moves a subscription the money account pays to the MPC Money Account', async () => {
      const { migrator, mocks } = setup();
      mocks.getSubscriptions.mockResolvedValue([
        MONEY_ACCOUNT_PLUS_SUBSCRIPTION,
      ]);

      expect(await migrator.reconcile(CONTEXT)).toStrictEqual({
        status: 'completed',
      });
      expect(mocks.prepareDelegation).toHaveBeenCalledWith({
        product: 'money_account_plus',
        recurringInterval: 'month',
        payerAddress: CONTEXT.currentAddress,
        isTrialRequested: false,
      });
      expect(mocks.replacePaymentMethod).toHaveBeenCalledWith({
        subscriptionId: MONEY_ACCOUNT_PLUS_SUBSCRIPTION.id,
        type: 'crypto',
        crypto: {
          authMethod: 'delegation',
          chainId: '0x8f',
          payerAddress: CONTEXT.currentAddress,
          tokenSymbol: 'mUSD',
          recurringInterval: 'month',
          delegationHash: DELEGATION_HASH,
        },
      });
      expect(mocks.prepareDelegation.mock.invocationCallOrder[0]).toBeLessThan(
        mocks.replacePaymentMethod.mock.invocationCallOrder[0],
      );
      expect(mocks.getDerivedIdentityByAddress).not.toHaveBeenCalled();
    });

    it('uses the subscription interval', async () => {
      const { migrator, mocks } = setup();
      mocks.getSubscriptions.mockResolvedValue([
        { ...MONEY_ACCOUNT_PLUS_SUBSCRIPTION, interval: 'year' },
      ]);

      await migrator.reconcile(CONTEXT);

      expect(mocks.prepareDelegation).toHaveBeenCalledWith(
        expect.objectContaining({ recurringInterval: 'year' }),
      );
      expect(mocks.replacePaymentMethod).toHaveBeenCalledWith(
        expect.objectContaining({
          crypto: expect.objectContaining({ recurringInterval: 'year' }),
        }),
      );
    });

    it('requests the trial for the delegation when the subscription has a trial period', async () => {
      const { migrator, mocks } = setup();
      mocks.getSubscriptions.mockResolvedValue([
        { ...MONEY_ACCOUNT_PLUS_SUBSCRIPTION, trialPeriodDays: 14 },
      ]);

      await migrator.reconcile(CONTEXT);

      expect(mocks.prepareDelegation).toHaveBeenCalledWith(
        expect.objectContaining({ isTrialRequested: true }),
      );
      expect(mocks.replacePaymentMethod).toHaveBeenCalledTimes(1);
    });

    it('does not request the trial for the delegation when the subscription trial period is 0 days', async () => {
      const { migrator, mocks } = setup();
      mocks.getSubscriptions.mockResolvedValue([
        { ...MONEY_ACCOUNT_PLUS_SUBSCRIPTION, trialPeriodDays: 0 },
      ]);

      await migrator.reconcile(CONTEXT);

      expect(mocks.prepareDelegation).toHaveBeenCalledWith(
        expect.objectContaining({ isTrialRequested: false }),
      );
    });

    it.each([
      'trialing',
      'provisional',
      'past_due',
      'paused',
      'awaiting_funds',
      'unpaid',
      'incomplete',
    ] as const)(
      'moves a subscription that is %s, as the payer can be changed whatever its status',
      async (status) => {
        const { migrator, mocks } = setup();
        mocks.getSubscriptions.mockResolvedValue([
          { ...MONEY_ACCOUNT_PLUS_SUBSCRIPTION, status },
        ]);

        await migrator.reconcile(CONTEXT);

        expect(mocks.replacePaymentMethod).toHaveBeenCalledTimes(1);
      },
    );

    it('moves the Money Account Plus subscription that has not ended when there are several subscriptions', async () => {
      const { migrator, mocks } = setup();
      mocks.getSubscriptions.mockResolvedValue([
        {
          ...MONEY_ACCOUNT_PLUS_SUBSCRIPTION,
          ...PERIOD_OVER,
          id: 'canceled-subscription-id',
          status: 'canceled',
        },
        MONEY_ACCOUNT_PLUS_SUBSCRIPTION,
      ]);

      await migrator.reconcile(CONTEXT);

      expect(mocks.replacePaymentMethod).toHaveBeenCalledWith(
        expect.objectContaining({
          subscriptionId: MONEY_ACCOUNT_PLUS_SUBSCRIPTION.id,
        }),
      );
    });

    it.each<{ description: string; other: Subscription }>([
      {
        description: 'a subscription awaiting funds',
        other: {
          ...MONEY_ACCOUNT_PLUS_SUBSCRIPTION,
          id: 'other-subscription-id',
          status: 'awaiting_funds',
        },
      },
      {
        description: 'a subscription another account pays for',
        other: {
          ...buildCryptoSubscription(OTHER_ADDRESS),
          id: 'other-subscription-id',
        },
      },
    ])(
      'moves the Money Account subscription that gives premium eligibility, whatever the order, alongside $description',
      async ({ other }) => {
        for (const subscriptions of [
          [other, MONEY_ACCOUNT_PLUS_SUBSCRIPTION],
          [MONEY_ACCOUNT_PLUS_SUBSCRIPTION, other],
        ]) {
          const { migrator, mocks } = setup();
          mocks.getSubscriptions.mockResolvedValue(subscriptions);

          await migrator.reconcile(CONTEXT);

          expect(mocks.replacePaymentMethod).toHaveBeenCalledTimes(1);
          expect(mocks.replacePaymentMethod).toHaveBeenCalledWith(
            expect.objectContaining({
              subscriptionId: MONEY_ACCOUNT_PLUS_SUBSCRIPTION.id,
            }),
          );
        }
      },
    );

    it('is blocked without moving the subscription when Money Account Plus has no price for the subscription interval', async () => {
      const { migrator, mocks } = setup();
      mocks.getSubscriptions.mockResolvedValue([
        MONEY_ACCOUNT_PLUS_SUBSCRIPTION,
      ]);
      mocks.getPricing.mockResolvedValue(NO_PRICING);

      expect(await migrator.reconcile(CONTEXT)).toStrictEqual({
        status: 'blocked',
        reason: "Money Account Plus has no 'month' price",
      });
      expect(mocks.prepareDelegation).not.toHaveBeenCalled();
      expect(mocks.replacePaymentMethod).not.toHaveBeenCalled();
    });

    it('throws when moving the subscription fails, so the run is pending', async () => {
      const { migrator, mocks } = setup();
      mocks.getSubscriptions.mockResolvedValue([
        MONEY_ACCOUNT_PLUS_SUBSCRIPTION,
      ]);
      const error = new Error('Failed to replace the payment method');
      mocks.replacePaymentMethod.mockRejectedValue(error);

      await expect(migrator.reconcile(CONTEXT)).rejects.toThrow(error);
    });

    describe('when the MPC Money Account already pays', () => {
      it('prepares its subscription delegation again, without replacing the payment method, while CHOMP reports its subscription intent missing', async () => {
        const { migrator, mocks } = setup();
        mocks.getSubscriptions.mockResolvedValue([
          buildCryptoSubscription(MPC_ADDRESS),
        ]);
        mocks.getDerivedIdentityByAddress.mockResolvedValue(
          buildIdentityResponse(PREMIUM_MIGRATION),
        );

        expect(await migrator.reconcile(CONTEXT)).toStrictEqual({
          status: 'completed',
        });
        expect(mocks.getDerivedIdentityByAddress).toHaveBeenCalledWith(
          CONTEXT.previousAddress,
        );
        expect(mocks.prepareDelegation).toHaveBeenCalledWith({
          product: 'money_account_plus',
          recurringInterval: 'month',
          payerAddress: CONTEXT.currentAddress,
          isTrialRequested: false,
        });
        expect(mocks.replacePaymentMethod).not.toHaveBeenCalled();
      });

      it('requests the trial when preparing its subscription delegation again for a subscription with a trial period', async () => {
        const { migrator, mocks } = setup();
        mocks.getSubscriptions.mockResolvedValue([
          { ...buildCryptoSubscription(MPC_ADDRESS), trialPeriodDays: 14 },
        ]);
        mocks.getDerivedIdentityByAddress.mockResolvedValue(
          buildIdentityResponse(PREMIUM_MIGRATION),
        );

        await migrator.reconcile(CONTEXT);

        expect(mocks.prepareDelegation).toHaveBeenCalledWith(
          expect.objectContaining({ isTrialRequested: true }),
        );
      });

      it('does nothing once CHOMP reports its subscription intent complete', async () => {
        const { migrator, mocks } = setup();
        mocks.getSubscriptions.mockResolvedValue([
          buildCryptoSubscription(MPC_ADDRESS),
        ]);

        expect(await migrator.reconcile(CONTEXT)).toStrictEqual({
          status: 'completed',
        });
        expect(mocks.prepareDelegation).not.toHaveBeenCalled();
        expect(mocks.replacePaymentMethod).not.toHaveBeenCalled();
      });
    });

    describe('when neither account pays in crypto for a Money Account Plus subscription that has not ended', () => {
      it.each<{
        description: string;
        subscriptions: Subscription[];
        recurringInterval: string;
      }>([
        {
          description: 'there is no subscription',
          subscriptions: [],
          recurringInterval: 'month',
        },
        {
          description: 'the paid period of the canceled subscription is over',
          subscriptions: [
            {
              ...MONEY_ACCOUNT_PLUS_SUBSCRIPTION,
              ...PERIOD_OVER,
              interval: 'year',
              status: 'canceled',
            },
          ],
          recurringInterval: 'year',
        },
        {
          description:
            'the subscription was canceled, so its payer cannot be changed',
          subscriptions: [
            {
              ...MONEY_ACCOUNT_PLUS_SUBSCRIPTION,
              ...PERIOD_RUNNING,
              interval: 'year',
              status: 'canceled',
            },
          ],
          recurringInterval: 'year',
        },
        {
          description: 'the subscription expired before its first payment',
          subscriptions: [
            {
              ...MONEY_ACCOUNT_PLUS_SUBSCRIPTION,
              status: 'incomplete_expired',
            },
          ],
          recurringInterval: 'month',
        },
        {
          description: 'the subscription is for another product',
          subscriptions: [
            {
              ...MONEY_ACCOUNT_PLUS_SUBSCRIPTION,
              interval: 'year',
              products: [
                {
                  name: 'shield',
                  currency: 'usd',
                  unitAmount: 999,
                  unitDecimals: 2,
                },
              ],
            },
          ],
          recurringInterval: 'month',
        },
        {
          description: 'the subscription is paid by card',
          subscriptions: [
            {
              ...MONEY_ACCOUNT_PLUS_SUBSCRIPTION,
              interval: 'year',
              paymentMethod: CARD_PAYMENT,
            },
          ],
          recurringInterval: 'year',
        },
        {
          description: 'another address pays for the subscription',
          subscriptions: [buildCryptoSubscription(OTHER_ADDRESS)],
          recurringInterval: 'month',
        },
      ])(
        'prepares the subscription delegation of the MPC Money Account for a premium migration, without replacing the payment method, when $description',
        async ({ subscriptions, recurringInterval }) => {
          const { migrator, mocks } = setup();
          mocks.getSubscriptions.mockResolvedValue(subscriptions);
          mocks.getDerivedIdentityByAddress.mockResolvedValue(
            buildIdentityResponse(PREMIUM_MIGRATION),
          );

          expect(await migrator.reconcile(CONTEXT)).toStrictEqual({
            status: 'completed',
          });
          expect(mocks.prepareDelegation).toHaveBeenCalledTimes(1);
          expect(mocks.prepareDelegation).toHaveBeenCalledWith({
            product: 'money_account_plus',
            recurringInterval,
            payerAddress: CONTEXT.currentAddress,
            isTrialRequested: false,
          });
          expect(mocks.replacePaymentMethod).not.toHaveBeenCalled();
        },
      );

      it('uses the interval of the Money Account Plus subscription with the latest period, without requesting its trial', async () => {
        const { migrator, mocks } = setup();
        mocks.getSubscriptions.mockResolvedValue([
          {
            ...MONEY_ACCOUNT_PLUS_SUBSCRIPTION,
            id: 'older-subscription-id',
            status: 'canceled',
            currentPeriodStart: '2026-01-01T00:00:00Z',
          },
          {
            ...MONEY_ACCOUNT_PLUS_SUBSCRIPTION,
            id: 'latest-subscription-id',
            status: 'canceled',
            interval: 'year',
            trialPeriodDays: 14,
            currentPeriodStart: '2026-06-01T00:00:00Z',
          },
        ]);
        mocks.getDerivedIdentityByAddress.mockResolvedValue(
          buildIdentityResponse(PREMIUM_MIGRATION),
        );

        await migrator.reconcile(CONTEXT);

        expect(mocks.prepareDelegation).toHaveBeenCalledWith(
          expect.objectContaining({
            recurringInterval: 'year',
            isTrialRequested: false,
          }),
        );
      });

      const INVALID_PERIOD_SUBSCRIPTION: Subscription = {
        ...MONEY_ACCOUNT_PLUS_SUBSCRIPTION,
        id: 'invalid-period-subscription-id',
        status: 'incomplete_expired',
        currentPeriodStart: '',
      };
      const VALID_PERIOD_SUBSCRIPTION: Subscription = {
        ...MONEY_ACCOUNT_PLUS_SUBSCRIPTION,
        id: 'valid-period-subscription-id',
        status: 'canceled',
        interval: 'year',
      };

      it.each([
        {
          order: 'before',
          subscriptions: [
            INVALID_PERIOD_SUBSCRIPTION,
            VALID_PERIOD_SUBSCRIPTION,
          ],
        },
        {
          order: 'after',
          subscriptions: [
            VALID_PERIOD_SUBSCRIPTION,
            INVALID_PERIOD_SUBSCRIPTION,
          ],
        },
      ])(
        'ignores a Money Account Plus subscription whose period start is not a valid date, listed $order one whose period start is',
        async ({ subscriptions }) => {
          const { migrator, mocks } = setup();
          mocks.getSubscriptions.mockResolvedValue(subscriptions);
          mocks.getDerivedIdentityByAddress.mockResolvedValue(
            buildIdentityResponse(PREMIUM_MIGRATION),
          );

          await migrator.reconcile(CONTEXT);

          expect(mocks.prepareDelegation).toHaveBeenCalledWith(
            expect.objectContaining({ recurringInterval: 'year' }),
          );
        },
      );

      it('is blocked without preparing the subscription delegation when Money Account Plus has no price for the interval', async () => {
        const { migrator, mocks } = setup();
        mocks.getDerivedIdentityByAddress.mockResolvedValue(
          buildIdentityResponse(PREMIUM_MIGRATION),
        );
        mocks.getPricing.mockResolvedValue(NO_PRICING);

        expect(await migrator.reconcile(CONTEXT)).toStrictEqual({
          status: 'blocked',
          reason: "Money Account Plus has no 'month' price",
        });
        expect(mocks.prepareDelegation).not.toHaveBeenCalled();
      });

      it('throws when preparing the subscription delegation fails, so the run is pending', async () => {
        const { migrator, mocks } = setup();
        mocks.getDerivedIdentityByAddress.mockResolvedValue(
          buildIdentityResponse(PREMIUM_MIGRATION),
        );
        const error = new Error('Failed to prepare the delegation');
        mocks.prepareDelegation.mockRejectedValue(error);

        await expect(migrator.reconcile(CONTEXT)).rejects.toThrow(error);
      });

      it.each<[string, AddressIdentityResponse | null]>([
        [
          'a migration without a subscription intent',
          buildIdentityResponse(STANDARD_MIGRATION),
        ],
        ['an identity without a migration', buildIdentityResponse(null)],
        ['no identity', null],
      ])('is not required for %s', async (_description, response) => {
        const { migrator, mocks } = setup();
        mocks.getDerivedIdentityByAddress.mockResolvedValue(response);

        expect(await migrator.reconcile(CONTEXT)).toStrictEqual({
          status: 'not_required',
        });
      });
    });
  });

  describe('getStatus', () => {
    it.each<{
      description: string;
      subscriptions: Subscription[];
      pricing?: PricingResponse;
      context: BindingMigrationContext;
      status: string;
    }>([
      {
        description:
          'the money account still pays, even when the cached pricing has no price for the subscription interval, as only reconcile reads the pricing fresh',
        subscriptions: [buildCryptoSubscription(MONEY_ACCOUNT_ADDRESS)],
        pricing: NO_PRICING,
        context: { ...CONTEXT, migration: PREMIUM_MIGRATION },
        status: 'pending',
      },
      {
        description: 'the money account still pays for a past due subscription',
        subscriptions: [
          {
            ...buildCryptoSubscription(MONEY_ACCOUNT_ADDRESS),
            status: 'past_due',
          },
        ],
        context: { ...CONTEXT, migration: PREMIUM_MIGRATION },
        status: 'pending',
      },
      {
        description:
          'the MPC Money Account pays but CHOMP reports its subscription intent missing',
        subscriptions: [buildCryptoSubscription(MPC_ADDRESS)],
        context: { ...CONTEXT, migration: PREMIUM_MIGRATION },
        status: 'pending',
      },
      {
        description:
          'the MPC Money Account pays and no subscription intent is missing',
        subscriptions: [buildCryptoSubscription(MPC_ADDRESS)],
        context: { ...CONTEXT, migration: STANDARD_MIGRATION },
        status: 'completed',
      },
      {
        description:
          'no subscription is cached while CHOMP reports the subscription intent missing, as reconcile registers it whoever pays',
        subscriptions: [],
        context: { ...CONTEXT, migration: PREMIUM_MIGRATION },
        status: 'pending',
      },
      {
        description:
          'the crypto payer is missing while CHOMP reports the subscription intent missing, as reconcile registers it whoever pays',
        subscriptions: [
          {
            ...buildCryptoSubscription(OTHER_ADDRESS),
            paymentMethod: { type: 'crypto' as const },
          },
        ],
        context: { ...CONTEXT, migration: PREMIUM_MIGRATION },
        status: 'pending',
      },
      {
        description:
          'another address pays while CHOMP reports the subscription intent missing',
        subscriptions: [buildCryptoSubscription(OTHER_ADDRESS)],
        context: { ...CONTEXT, migration: PREMIUM_MIGRATION },
        status: 'pending',
      },
      {
        description:
          'no eligible subscription is cached for a migration without a subscription intent',
        subscriptions: [],
        context: { ...CONTEXT, migration: STANDARD_MIGRATION },
        status: 'not_required',
      },
      {
        description:
          'no eligible subscription is cached and no migration is recorded yet, as the migration may be premium',
        subscriptions: [],
        context: CONTEXT,
        status: 'unknown',
      },
      {
        description:
          'the MPC Money Account pays and no migration is recorded yet, as CHOMP may still report its subscription intent missing',
        subscriptions: [buildCryptoSubscription(MPC_ADDRESS)],
        context: CONTEXT,
        status: 'unknown',
      },
      {
        description:
          'the money account pays for a subscription listed after one another address pays for',
        subscriptions: [
          buildCryptoSubscription(OTHER_ADDRESS),
          buildCryptoSubscription(MONEY_ACCOUNT_ADDRESS),
        ],
        context: { ...CONTEXT, migration: PREMIUM_MIGRATION },
        status: 'pending',
      },
      {
        description:
          'the money account has migrated and the MPC Money Account pays',
        subscriptions: [buildCryptoSubscription(MPC_ADDRESS)],
        context: { ...CONTEXT, identityStatus: 'DONE' },
        status: 'completed',
      },
      {
        description:
          'the money account has migrated and still pays, as the binding was skipped',
        subscriptions: [buildCryptoSubscription(MONEY_ACCOUNT_ADDRESS)],
        pricing: NO_PRICING,
        context: { ...CONTEXT, identityStatus: 'DONE' },
        status: 'pending',
      },
      {
        description:
          'the money account has migrated and no eligible subscription is cached',
        subscriptions: [],
        context: { ...CONTEXT, identityStatus: 'DONE' },
        status: 'not_required',
      },
    ])(
      'is $status when $description',
      ({ subscriptions, pricing, context, status }) => {
        const { migrator, mocks } = setup();
        mocks.getState.mockReturnValue({
          ...getDefaultSubscriptionControllerState(),
          subscriptions,
          pricing,
        });

        expect(migrator.getStatus(context)).toStrictEqual({ status });
      },
    );
  });

  describe('checkBeforeLink', () => {
    const CHECK_CONTEXT = {
      previousAddress: MONEY_ACCOUNT_ADDRESS.toLowerCase() as Hex,
    };

    it.each<{ description: string; subscriptions: Subscription[] }>([
      { description: 'there is no subscription', subscriptions: [] },
      {
        description: 'the subscription is awaiting funds',
        subscriptions: [
          {
            ...MONEY_ACCOUNT_PLUS_SUBSCRIPTION,
            paymentMethod: CARD_PAYMENT,
            status: 'awaiting_funds',
          },
        ],
      },
      {
        description: 'the paid period of the canceled subscription is over',
        subscriptions: [
          {
            ...MONEY_ACCOUNT_PLUS_SUBSCRIPTION,
            ...PERIOD_OVER,
            paymentMethod: CARD_PAYMENT,
            status: 'canceled',
          },
        ],
      },
      {
        description: 'the subscription expired before its first payment',
        subscriptions: [
          {
            ...MONEY_ACCOUNT_PLUS_SUBSCRIPTION,
            paymentMethod: CARD_PAYMENT,
            status: 'incomplete_expired',
          },
        ],
      },
      {
        description: 'the subscription is for another product',
        subscriptions: [
          {
            ...MONEY_ACCOUNT_PLUS_SUBSCRIPTION,
            paymentMethod: CARD_PAYMENT,
            products: [
              {
                name: 'shield',
                currency: 'usd',
                unitAmount: 999,
                unitDecimals: 2,
              },
            ],
          },
        ],
      },
    ])('allows a migration when $description', async ({ subscriptions }) => {
      const { migrator, mocks } = setup();
      mocks.getSubscriptions.mockResolvedValue(subscriptions);

      expect(await migrator.checkBeforeLink?.(CHECK_CONTEXT)).toStrictEqual({
        status: 'allowed',
      });
      expect(mocks.getPricing).not.toHaveBeenCalled();
    });

    it.each<{ description: string; subscription: Subscription }>([
      {
        description: 'an active subscription',
        subscription: MONEY_ACCOUNT_PLUS_SUBSCRIPTION,
      },
      {
        description: 'a past due subscription',
        subscription: {
          ...MONEY_ACCOUNT_PLUS_SUBSCRIPTION,
          status: 'past_due',
        },
      },
    ])(
      'allows a migration when the Money Account pays in crypto for $description',
      async ({ subscription }) => {
        const { migrator, mocks } = setup();
        mocks.getSubscriptions.mockResolvedValue([subscription]);

        expect(await migrator.checkBeforeLink?.(CHECK_CONTEXT)).toStrictEqual({
          status: 'allowed',
        });
        expect(mocks.getSubscriptions).toHaveBeenCalledTimes(1);
        expect(mocks.getPricing).toHaveBeenCalledTimes(1);
        expect(mocks.prepareDelegation).not.toHaveBeenCalled();
        expect(mocks.replacePaymentMethod).not.toHaveBeenCalled();
      },
    );

    it.each<{ description: string; subscription: Subscription }>([
      {
        description: 'the subscription is paid by card',
        subscription: {
          ...MONEY_ACCOUNT_PLUS_SUBSCRIPTION,
          paymentMethod: CARD_PAYMENT,
        },
      },
      {
        description:
          'the subscription was canceled and its paid period runs, as its payer cannot be changed',
        subscription: {
          ...MONEY_ACCOUNT_PLUS_SUBSCRIPTION,
          ...PERIOD_RUNNING,
          status: 'canceled',
        },
      },
      {
        description: 'another address pays for the subscription',
        subscription: buildCryptoSubscription(OTHER_ADDRESS),
      },
    ])(
      'allows a premium migration when $description and Money Account Plus has a price for the interval of the subscription delegation reconcile signs anyway',
      async ({ subscription }) => {
        const { migrator, mocks } = setup();
        mocks.getSubscriptions.mockResolvedValue([subscription]);

        expect(await migrator.checkBeforeLink?.(CHECK_CONTEXT)).toStrictEqual({
          status: 'allowed',
        });
        expect(mocks.getPricing).toHaveBeenCalledTimes(1);
      },
    );

    it('refuses a premium migration the Money Account does not pay for in crypto when Money Account Plus has no price for the interval of the latest subscription, as reconcile would be blocked', async () => {
      const { migrator, mocks } = setup();
      mocks.getSubscriptions.mockResolvedValue([
        {
          ...MONEY_ACCOUNT_PLUS_SUBSCRIPTION,
          id: 'older-subscription-id',
          paymentMethod: CARD_PAYMENT,
          currentPeriodStart: '2026-01-01T00:00:00Z',
        },
        {
          ...MONEY_ACCOUNT_PLUS_SUBSCRIPTION,
          id: 'latest-subscription-id',
          paymentMethod: CARD_PAYMENT,
          interval: 'year',
          currentPeriodStart: '2026-06-01T00:00:00Z',
        },
      ]);
      mocks.getPricing.mockResolvedValue({
        ...MONEY_ACCOUNT_PLUS_PRICING,
        products: MONEY_ACCOUNT_PLUS_PRICING.products.map((product) => ({
          ...product,
          prices: product.prices.filter(({ interval }) => interval !== 'year'),
        })),
      });

      expect(await migrator.checkBeforeLink?.(CHECK_CONTEXT)).toStrictEqual({
        status: 'refused',
        reason: "Money Account Plus has no 'year' price",
      });
    });

    it('allows a premium migration when the Money Account pays in crypto for a new subscription that replaced a canceled one', async () => {
      const { migrator, mocks } = setup();
      mocks.getSubscriptions.mockResolvedValue([
        {
          ...MONEY_ACCOUNT_PLUS_SUBSCRIPTION,
          ...PERIOD_RUNNING,
          id: 'canceled-subscription-id',
          paymentMethod: CARD_PAYMENT,
          status: 'canceled',
        },
        MONEY_ACCOUNT_PLUS_SUBSCRIPTION,
      ]);

      expect(await migrator.checkBeforeLink?.(CHECK_CONTEXT)).toStrictEqual({
        status: 'allowed',
      });
    });

    it('allows a premium migration when the Money Account pays in crypto for a subscription listed after one awaiting funds paid by card', async () => {
      const { migrator, mocks } = setup();
      mocks.getSubscriptions.mockResolvedValue([
        {
          ...MONEY_ACCOUNT_PLUS_SUBSCRIPTION,
          id: 'awaiting-funds-subscription-id',
          paymentMethod: CARD_PAYMENT,
          status: 'awaiting_funds',
        },
        MONEY_ACCOUNT_PLUS_SUBSCRIPTION,
      ]);

      expect(await migrator.checkBeforeLink?.(CHECK_CONTEXT)).toStrictEqual({
        status: 'allowed',
      });
    });

    it('allows a migration when the Money Account pays in crypto for a subscription awaiting funds that has a price', async () => {
      const { migrator, mocks } = setup();
      mocks.getSubscriptions.mockResolvedValue([
        { ...MONEY_ACCOUNT_PLUS_SUBSCRIPTION, status: 'awaiting_funds' },
      ]);

      expect(await migrator.checkBeforeLink?.(CHECK_CONTEXT)).toStrictEqual({
        status: 'allowed',
      });
      expect(mocks.getPricing).toHaveBeenCalledTimes(1);
    });

    it('refuses a migration when the Money Account pays in crypto for a subscription awaiting funds without a price, as reconcile would be blocked', async () => {
      const { migrator, mocks } = setup();
      mocks.getSubscriptions.mockResolvedValue([
        {
          ...MONEY_ACCOUNT_PLUS_SUBSCRIPTION,
          interval: 'year',
          status: 'awaiting_funds',
        },
      ]);
      mocks.getPricing.mockResolvedValue(NO_PRICING);

      expect(await migrator.checkBeforeLink?.(CHECK_CONTEXT)).toStrictEqual({
        status: 'refused',
        reason: "Money Account Plus has no 'year' price",
      });
    });

    it('refuses a migration when Money Account Plus has no price for the interval of the subscription the Money Account pays in crypto', async () => {
      const { migrator, mocks } = setup();
      mocks.getSubscriptions.mockResolvedValue([
        MONEY_ACCOUNT_PLUS_SUBSCRIPTION,
      ]);
      mocks.getPricing.mockResolvedValue(NO_PRICING);

      expect(await migrator.checkBeforeLink?.(CHECK_CONTEXT)).toStrictEqual({
        status: 'refused',
        reason: "Money Account Plus has no 'month' price",
      });
    });
  });
});
