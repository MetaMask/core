import { deriveStateFromMetadata } from '@metamask/base-controller';
import type { Hex } from '@metamask/byte-utils';
import { Messenger, MOCK_ANY_NAMESPACE } from '@metamask/messenger';
import type {
  MessengerActions,
  MessengerEvents,
  MockAnyNamespace,
} from '@metamask/messenger';
import { create } from '@metamask/superstruct';
import {
  TransactionStatus,
  TransactionType,
} from '@metamask/transaction-controller';
import type { Mock } from 'vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { generateMockTxMeta } from '../tests/utils.js';
import {
  CANCELLATION_REASONS,
  controllerName,
  REGISTER_ADDRESS_FAILURE_WAIT_MS,
  SubscriptionControllerErrorMessage,
  SubscriptionDelegationServiceErrorMessage,
} from './constants.js';
import { SubscriptionServiceError } from './errors.js';
import {
  getDefaultSubscriptionControllerState,
  SubscriptionController,
} from './SubscriptionController.js';
import type {
  SubscriptionControllerMessenger,
  SubscriptionControllerOptions,
  SubscriptionControllerState,
} from './SubscriptionController.js';
import {
  GetSubscriptionsResponseStruct,
  SubscriptionBenefitsResponseStruct,
} from './SubscriptionService-structs.js';
import type {
  Subscription,
  SubscriptionBenefitsResponse,
  SubscriptionBenefitsState,
  PricingResponse,
  ProductPricing,
  PricingCryptoPaymentMethod,
  StartCryptoSubscriptionRequest,
  StartCryptoSubscriptionResponse,
  UpdatePaymentMethodOpts,
  Product,
  SubscriptionEligibility,
  CachedLastSelectedPaymentMethod,
  SubmitSponsorshipIntentsMethodParams,
  ProductType,
  ProductEntitlements,
  RecurringInterval,
} from './types.js';
import {
  CANCEL_TYPES,
  CRYPTO_AUTH_METHODS,
  CRYPTO_PAYMENT_ERRORS,
  INVOICE_PAYMENT_STATUSES,
  MODAL_TYPE,
  PAYMENT_TYPES,
  PRODUCT_TYPES,
  RECURRING_INTERVALS,
  ShieldFeature,
  SUBSCRIPTION_STATUSES,
  SubscriptionUserEvent,
} from './types.js';

type AllActions = MessengerActions<SubscriptionControllerMessenger>;

type AllEvents = MessengerEvents<SubscriptionControllerMessenger>;

type RootMessenger = Messenger<MockAnyNamespace, AllActions, AllEvents>;

// Mock data
const MOCK_SUBSCRIPTION: Subscription = {
  id: 'sub_123456789',
  products: [
    {
      name: PRODUCT_TYPES.SHIELD,
      currency: 'usd',
      unitAmount: 900,
      unitDecimals: 2,
    },
  ],
  currentPeriodStart: '2024-01-01T00:00:00Z',
  currentPeriodEnd: '2024-02-01T00:00:00Z',
  status: SUBSCRIPTION_STATUSES.active,
  interval: RECURRING_INTERVALS.month,
  paymentMethod: {
    type: PAYMENT_TYPES.byCard,
    card: {
      brand: 'visa',
      displayBrand: 'visa',
      last4: '1234',
    },
  },
  isEligibleForSupport: true,
  cancelType: CANCEL_TYPES.ALLOWED_AT_PERIOD_END,
};

const MOCK_MONEY_ACCOUNT_SUBSCRIPTION: Subscription = {
  ...MOCK_SUBSCRIPTION,
  id: 'sub_money_account',
  products: [
    {
      name: PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
      currency: 'usd',
      unitAmount: 499,
      unitDecimals: 2,
    },
  ],
  paymentMethod: {
    type: PAYMENT_TYPES.byCrypto,
    crypto: {
      payerAddress: '0x1234567890123456789012345678901234567890',
      chainId: '0x8f',
      tokenSymbol: 'pvmUSD',
    },
  },
};

const MOCK_CRYPTO_SUBSCRIPTION: Subscription = {
  ...MOCK_SUBSCRIPTION,
  id: 'sub_crypto_123',
  paymentMethod: {
    type: PAYMENT_TYPES.byCrypto,
    crypto: {
      payerAddress: '0x0000000000000000000000000000000000000001',
      chainId: '0x1',
      tokenSymbol: 'USDC',
    },
  },
};

const MOCK_PRODUCT_PRICE: ProductPricing = {
  name: PRODUCT_TYPES.SHIELD,
  prices: [
    {
      interval: RECURRING_INTERVALS.month,
      currency: 'usd',
      unitAmount: 900,
      unitDecimals: 2,
      trialPeriodDays: 14,
      minBillingCycles: 12,
      minBillingCyclesForBalance: 1,
    },
    {
      interval: 'year',
      unitAmount: 8000,
      unitDecimals: 2,
      currency: 'usd',
      trialPeriodDays: 14,
      minBillingCycles: 1,
      minBillingCyclesForBalance: 1,
    },
  ],
};

const MOCK_PRODUCT_PRICE_WITHOUT_TRIAL: ProductPricing = {
  ...MOCK_PRODUCT_PRICE,
  prices: MOCK_PRODUCT_PRICE.prices.map((price) => ({
    ...price,
    trialPeriodDays: 0,
  })),
};

const MOCK_MONEY_ACCOUNT_PRODUCT_PRICE: ProductPricing = {
  name: PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
  prices: [
    {
      interval: RECURRING_INTERVALS.month,
      currency: 'usd',
      unitAmount: 499,
      unitDecimals: 2,
      trialPeriodDays: 0,
      minBillingCycles: 12,
      minBillingCyclesForBalance: 1,
    },
  ],
};

const MOCK_MONEY_ACCOUNT_PRODUCT_PRICE_WITH_TRIAL: ProductPricing = {
  ...MOCK_MONEY_ACCOUNT_PRODUCT_PRICE,
  prices: MOCK_MONEY_ACCOUNT_PRODUCT_PRICE.prices.map((price) => ({
    ...price,
    trialPeriodDays: 14,
  })),
};

const MOCK_PRICING_PAYMENT_METHOD: PricingCryptoPaymentMethod = {
  type: PAYMENT_TYPES.byCrypto,
  chains: [
    {
      chainId: '0x1',
      paymentAddress: '0x00000000000000000000000000000000000000a2',
      isSponsorshipSupported: true,
      tokens: [
        {
          address: '0xtoken',
          symbol: 'USDT',
          decimals: 18,
          conversionRate: { usd: '1.0' },
        },
      ],
    },
  ],
};

const MOCK_PRICE_INFO_RESPONSE: PricingResponse = {
  products: [MOCK_PRODUCT_PRICE],
  paymentMethods: [MOCK_PRICING_PAYMENT_METHOD],
};

const MOCK_GET_SUBSCRIPTIONS_RESPONSE = {
  customerId: 'cus_1',
  subscriptions: [MOCK_SUBSCRIPTION],
  trialedProducts: [],
};

const MOCK_EMPTY_GET_SUBSCRIPTIONS_RESPONSE = {
  customerId: 'cus_1',
  subscriptions: [] as Subscription[],
  trialedProducts: [] as ProductType[],
};

const MOCK_PRODUCT_ENTITLEMENTS: ProductEntitlements = {
  [PRODUCT_TYPES.MONEY_ACCOUNT_PLUS]: {
    plan: 'premium',
    entitlements: {
      perpsFeeWaiver: false,
      predictFreeTx: true,
      premiumApy: true,
      swapFeeWaiver: true,
    },
  },
  [PRODUCT_TYPES.SHIELD]: {
    entitlements: {
      [ShieldFeature.PrioritySupport]: false,
      [ShieldFeature.ShieldClaim]: true,
    },
  },
};

const MOCK_BENEFITS_RESPONSE: SubscriptionBenefitsResponse = {
  eligible: true,
  benefitPeriodId: 'bp_2026_08_15',
  benefitPeriodStart: '2026-08-15T00:00:00.000Z',
  benefitPeriodEnd: '2026-09-15T00:00:00.000Z',
  billingPeriodId: 'bp_2026_08_15',
  products: {
    swaps: {
      feeBips: '0',
      capMicroUsd: 500_000_000,
      consumedMicroUsd: 100_000_000,
      remainingMicroUsd: 400_000_000,
      exhausted: false,
      lifetimeWaivedFeeMicroUsd: 1_200_000,
      lifetimeOriginalFeeMicroUsd: 1_500_000,
    },
    perps: {
      builderFeeBips: '0',
      capMicroUsd: 1_500_000_000,
      consumedMicroUsd: 500_000_000,
      remainingMicroUsd: 1_000_000_000,
      exhausted: false,
      lifetimeWaivedFeeMicroUsd: 800_000,
      lifetimeOriginalFeeMicroUsd: 1_000_000,
    },
    predict: {
      builderCode: '<builder-code>',
      capTxCount: 3,
      consumedTxCount: 1,
      remainingTxCount: 2,
      exhausted: false,
      lifetimeWaivedFeeMicroUsd: 250_000,
      lifetimeOriginalFeeMicroUsd: 300_000,
    },
  },
};

const MOCK_INELIGIBLE_BENEFITS_RESPONSE: SubscriptionBenefitsResponse = {
  eligible: false,
  benefitPeriodId: null,
  benefitPeriodStart: null,
  benefitPeriodEnd: null,
  billingPeriodId: null,
  products: {
    swaps: {
      feeBips: null,
      remainingMicroUsd: null,
      exhausted: false,
      lifetimeWaivedFeeMicroUsd: 1_200_000,
      lifetimeOriginalFeeMicroUsd: 1_500_000,
    },
    perps: {
      builderFeeBips: null,
      remainingMicroUsd: null,
      exhausted: false,
      lifetimeWaivedFeeMicroUsd: 800_000,
      lifetimeOriginalFeeMicroUsd: 1_000_000,
    },
    predict: {
      builderCode: null,
      remainingTxCount: null,
      exhausted: false,
      lifetimeWaivedFeeMicroUsd: 250_000,
      lifetimeOriginalFeeMicroUsd: 300_000,
    },
  },
};

const MOCK_BENEFITS_STATE: SubscriptionBenefitsState = {
  billingPeriodId: MOCK_BENEFITS_RESPONSE.billingPeriodId,
  benefitPeriodId: MOCK_BENEFITS_RESPONSE.benefitPeriodId,
  benefitPeriodStart: MOCK_BENEFITS_RESPONSE.benefitPeriodStart,
  benefitPeriodEnd: MOCK_BENEFITS_RESPONSE.benefitPeriodEnd,
  ...MOCK_BENEFITS_RESPONSE.products,
};

const MOCK_COHORTS = [
  {
    cohort: 'post_tx',
    eligibilityRate: 0.8,
    priority: 1,
    eligible: true,
  },
  {
    cohort: 'wallet_home',
    eligibilityRate: 0.2,
    priority: 2,
    eligible: true,
  },
];

const SUBSCRIPTION_SERVICE_ACTIONS = [
  'SubscriptionService:getSubscriptions',
  'SubscriptionService:getBenefits',
  'SubscriptionService:registerAddress',
  'SubscriptionService:cancelSubscription',
  'SubscriptionService:unCancelSubscription',
  'SubscriptionService:startSubscriptionWithCard',
  'SubscriptionService:startSubscriptionWithCrypto',
  'SubscriptionService:replacePaymentMethod',
  'SubscriptionService:updatePaymentMethodCard',
  'SubscriptionService:updatePaymentMethodCrypto',
  'SubscriptionService:payLastInvoice',
  'SubscriptionService:verifyPaymentMethod',
  'SubscriptionService:getSubscriptionsEligibilities',
  'SubscriptionService:submitUserEvent',
  'SubscriptionService:assignUserToCohort',
  'SubscriptionService:submitSponsorshipIntents',
  'SubscriptionService:linkRewards',
  'SubscriptionService:getPricing',
  'SubscriptionService:getBillingPortalUrl',
] as const;

/**
 * Creates a custom subscription messenger, in case tests need different permissions
 *
 * @returns base messenger, and messenger. You can pass this into the mocks below to mock messenger calls
 */
function createCustomSubscriptionMessenger(): {
  rootMessenger: RootMessenger;
  messenger: SubscriptionControllerMessenger;
} {
  const rootMessenger: RootMessenger = new Messenger({
    namespace: MOCK_ANY_NAMESPACE,
  });

  const messenger = new Messenger<
    typeof controllerName,
    AllActions,
    AllEvents,
    RootMessenger
  >({
    namespace: controllerName,
    parent: rootMessenger,
  });
  rootMessenger.delegate({
    messenger,
    actions: [
      ...SUBSCRIPTION_SERVICE_ACTIONS,
      'AuthenticationController:performSignOut',
      'SeedlessOnboardingController:getIsUserAuthenticated',
      'GeolocationController:getGeolocationData',
    ],
  });

  return {
    rootMessenger,
    messenger,
  };
}

/**
 * Mock utility to generate a mock Subscription Messenger
 *
 * @param overrideMessengers - override messengers if need to modify the underlying permissions
 * @param overrideMessengers.rootMessenger - base messenger to override
 * @param overrideMessengers.messenger - messenger to override
 * @returns series of mocks to actions that can be called
 */
function createMockSubscriptionMessenger(overrideMessengers?: {
  rootMessenger: RootMessenger;
  messenger: SubscriptionControllerMessenger;
}): {
  rootMessenger: RootMessenger;
  messenger: SubscriptionControllerMessenger;
  mockPerformSignOut: Mock;
  mockGetIsUserAuthenticated: Mock;
  mockGetGeolocationData: Mock;
} {
  const { rootMessenger, messenger } =
    overrideMessengers ?? createCustomSubscriptionMessenger();

  const mockPerformSignOut = vi.fn();
  rootMessenger.registerActionHandler(
    'AuthenticationController:performSignOut',
    mockPerformSignOut,
  );

  const mockGetIsUserAuthenticated = vi.fn().mockResolvedValue(true);
  rootMessenger.registerActionHandler(
    'SeedlessOnboardingController:getIsUserAuthenticated',
    mockGetIsUserAuthenticated,
  );

  const mockGetGeolocationData = vi.fn().mockResolvedValue({
    country: 'US',
    region: null,
    timezone: null,
  });
  rootMessenger.registerActionHandler(
    'GeolocationController:getGeolocationData',
    mockGetGeolocationData,
  );

  return {
    rootMessenger,
    messenger,
    mockPerformSignOut,
    mockGetIsUserAuthenticated,
    mockGetGeolocationData,
  };
}

function registerMockSubscriptionService(rootMessenger: RootMessenger): {
  mockService: {
    getSubscriptions: Mock;
    getBenefits: Mock;
    registerAddress: Mock;
    cancelSubscription: Mock;
    unCancelSubscription: Mock;
    startSubscriptionWithCard: Mock;
    getPricing: Mock;
    startSubscriptionWithCrypto: Mock;
    replacePaymentMethod: Mock;
    updatePaymentMethodCard: Mock;
    updatePaymentMethodCrypto: Mock;
    payLastInvoice: Mock;
    verifyPaymentMethod: Mock;
    getBillingPortalUrl: Mock;
    getSubscriptionsEligibilities: Mock;
    submitUserEvent: Mock;
    submitSponsorshipIntents: Mock;
    assignUserToCohort: Mock;
    linkRewards: Mock;
  };
  mockGetSubscriptions: Mock;
  mockGetBenefits: Mock;
  mockCancelSubscription: Mock;
  mockUnCancelSubscription: Mock;
  mockStartSubscriptionWithCard: Mock;
  mockGetPricing: Mock;
  mockStartSubscriptionWithCrypto: Mock;
  mockUpdatePaymentMethodCard: Mock;
  mockUpdatePaymentMethodCrypto: Mock;
  mockReplacePaymentMethod: Mock;
  mockSubmitSponsorshipIntents: Mock;
  mockAssignUserToCohort: Mock;
} {
  const mockGetSubscriptions = vi.fn().mockImplementation(() => undefined);
  const mockGetBenefits = vi.fn();
  const mockRegisterAddress = vi.fn().mockResolvedValue(undefined);
  const mockCancelSubscription = vi.fn();
  const mockUnCancelSubscription = vi.fn();
  const mockStartSubscriptionWithCard = vi.fn();
  const mockGetPricing = vi.fn();
  const mockStartSubscriptionWithCrypto = vi.fn();
  const mockUpdatePaymentMethodCard = vi.fn();
  const mockUpdatePaymentMethodCrypto = vi.fn();
  const mockReplacePaymentMethod = vi.fn();
  const mockPayLastInvoice = vi.fn();
  const mockVerifyPaymentMethod = vi.fn();
  const mockGetBillingPortalUrl = vi.fn();
  const mockGetSubscriptionsEligibilities = vi.fn();
  const mockSubmitUserEvent = vi.fn();
  const mockSubmitSponsorshipIntents = vi.fn();
  const mockAssignUserToCohort = vi.fn();
  const mockLinkRewards = vi.fn();

  rootMessenger.registerActionHandler(
    'SubscriptionService:getSubscriptions',
    mockGetSubscriptions,
  );
  rootMessenger.registerActionHandler(
    'SubscriptionService:getBenefits',
    mockGetBenefits,
  );
  rootMessenger.registerActionHandler(
    'SubscriptionService:registerAddress',
    mockRegisterAddress,
  );
  rootMessenger.registerActionHandler(
    'SubscriptionService:cancelSubscription',
    mockCancelSubscription,
  );
  rootMessenger.registerActionHandler(
    'SubscriptionService:unCancelSubscription',
    mockUnCancelSubscription,
  );
  rootMessenger.registerActionHandler(
    'SubscriptionService:startSubscriptionWithCard',
    mockStartSubscriptionWithCard,
  );
  rootMessenger.registerActionHandler(
    'SubscriptionService:getPricing',
    mockGetPricing,
  );
  rootMessenger.registerActionHandler(
    'SubscriptionService:startSubscriptionWithCrypto',
    mockStartSubscriptionWithCrypto,
  );
  rootMessenger.registerActionHandler(
    'SubscriptionService:replacePaymentMethod',
    mockReplacePaymentMethod,
  );
  rootMessenger.registerActionHandler(
    'SubscriptionService:updatePaymentMethodCard',
    mockUpdatePaymentMethodCard,
  );
  rootMessenger.registerActionHandler(
    'SubscriptionService:updatePaymentMethodCrypto',
    mockUpdatePaymentMethodCrypto,
  );
  rootMessenger.registerActionHandler(
    'SubscriptionService:payLastInvoice',
    mockPayLastInvoice,
  );
  rootMessenger.registerActionHandler(
    'SubscriptionService:verifyPaymentMethod',
    mockVerifyPaymentMethod,
  );
  rootMessenger.registerActionHandler(
    'SubscriptionService:getBillingPortalUrl',
    mockGetBillingPortalUrl,
  );
  rootMessenger.registerActionHandler(
    'SubscriptionService:getSubscriptionsEligibilities',
    mockGetSubscriptionsEligibilities,
  );
  rootMessenger.registerActionHandler(
    'SubscriptionService:submitUserEvent',
    mockSubmitUserEvent,
  );
  rootMessenger.registerActionHandler(
    'SubscriptionService:submitSponsorshipIntents',
    mockSubmitSponsorshipIntents,
  );
  rootMessenger.registerActionHandler(
    'SubscriptionService:assignUserToCohort',
    mockAssignUserToCohort,
  );
  rootMessenger.registerActionHandler(
    'SubscriptionService:linkRewards',
    mockLinkRewards,
  );

  const mockService = {
    getSubscriptions: mockGetSubscriptions,
    getBenefits: mockGetBenefits,
    registerAddress: mockRegisterAddress,
    cancelSubscription: mockCancelSubscription,
    unCancelSubscription: mockUnCancelSubscription,
    startSubscriptionWithCard: mockStartSubscriptionWithCard,
    getPricing: mockGetPricing,
    startSubscriptionWithCrypto: mockStartSubscriptionWithCrypto,
    replacePaymentMethod: mockReplacePaymentMethod,
    updatePaymentMethodCard: mockUpdatePaymentMethodCard,
    updatePaymentMethodCrypto: mockUpdatePaymentMethodCrypto,
    payLastInvoice: mockPayLastInvoice,
    verifyPaymentMethod: mockVerifyPaymentMethod,
    getBillingPortalUrl: mockGetBillingPortalUrl,
    getSubscriptionsEligibilities: mockGetSubscriptionsEligibilities,
    submitUserEvent: mockSubmitUserEvent,
    submitSponsorshipIntents: mockSubmitSponsorshipIntents,
    assignUserToCohort: mockAssignUserToCohort,
    linkRewards: mockLinkRewards,
  };

  return {
    mockService,
    mockGetSubscriptions,
    mockGetBenefits,
    mockCancelSubscription,
    mockUnCancelSubscription,
    mockStartSubscriptionWithCard,
    mockGetPricing,
    mockStartSubscriptionWithCrypto,
    mockUpdatePaymentMethodCard,
    mockUpdatePaymentMethodCrypto,
    mockReplacePaymentMethod,
    mockSubmitSponsorshipIntents,
    mockAssignUserToCohort,
  };
}

/**
 * Helper function to create controller with options.
 */
type WithControllerCallback<ReturnValue> = (params: {
  controller: SubscriptionController;
  initialState: SubscriptionControllerState;
  messenger: SubscriptionControllerMessenger;
  rootMessenger: RootMessenger;
  mockService: ReturnType<
    typeof registerMockSubscriptionService
  >['mockService'];
  mockPerformSignOut: Mock;
  mockGetIsUserAuthenticated: Mock;
  mockGetGeolocationData: Mock;
}) => Promise<ReturnValue> | ReturnValue;

type WithControllerOptions = Partial<SubscriptionControllerOptions>;

type WithControllerArgs<ReturnValue> =
  | [WithControllerCallback<ReturnValue>]
  | [WithControllerOptions, WithControllerCallback<ReturnValue>];

/**
 * Builds a controller based on the given options and calls the given function with that controller.
 *
 * @param args - Either a function, or an options bag + a function.
 * @returns Whatever the callback returns.
 */
async function withController<ReturnValue>(
  ...args: WithControllerArgs<ReturnValue>
): Promise<ReturnValue> {
  const [{ ...rest }, fn] = args.length === 2 ? args : [{}, args[0]];
  const {
    messenger,
    mockGetIsUserAuthenticated,
    mockGetGeolocationData,
    mockPerformSignOut,
    rootMessenger,
  } = createMockSubscriptionMessenger();
  const { mockService } = registerMockSubscriptionService(rootMessenger);

  const controller = new SubscriptionController({
    messenger,
    ...rest,
  });

  return await fn({
    controller,
    initialState: controller.state,
    messenger,
    rootMessenger,
    mockService,
    mockPerformSignOut,
    mockGetIsUserAuthenticated,
    mockGetGeolocationData,
  });
}

describe('SubscriptionController', () => {
  describe('SubscriptionBenefitsResponseStruct', () => {
    it('accepts an eligible benefits response', () => {
      expect(
        create(MOCK_BENEFITS_RESPONSE, SubscriptionBenefitsResponseStruct),
      ).toStrictEqual(MOCK_BENEFITS_RESPONSE);
    });

    it('accepts an ineligible benefits response', () => {
      expect(
        create(
          MOCK_INELIGIBLE_BENEFITS_RESPONSE,
          SubscriptionBenefitsResponseStruct,
        ),
      ).toStrictEqual(MOCK_INELIGIBLE_BENEFITS_RESPONSE);
    });
  });

  describe('constructor', () => {
    it('should be able to instantiate with default options', async () => {
      await withController(async ({ controller }) => {
        expect(controller.state).toStrictEqual(
          getDefaultSubscriptionControllerState(),
        );
      });
    });

    it('should be able to instantiate with initial state', () => {
      const { messenger, rootMessenger } = createMockSubscriptionMessenger();
      registerMockSubscriptionService(rootMessenger);
      const initialState: Partial<SubscriptionControllerState> = {
        subscriptions: [MOCK_SUBSCRIPTION],
      };

      const controller = new SubscriptionController({
        messenger,
        state: initialState,
        pollingInterval: 10_000,
      });

      expect(controller).toBeDefined();
      expect(controller.state.subscriptions).toStrictEqual([MOCK_SUBSCRIPTION]);
    });

    it('should default benefits to undefined', async () => {
      await withController(async ({ controller }) => {
        expect(controller.state.benefits).toBeUndefined();
      });
    });

    it('should preserve supplied benefits state', async () => {
      await withController(
        {
          state: {
            benefits: MOCK_BENEFITS_STATE,
          },
        },
        async ({ controller }) => {
          expect(controller.state.benefits).toStrictEqual(MOCK_BENEFITS_STATE);
        },
      );
    });
  });

  describe('getBenefits', () => {
    it('should fetch, store, and return benefits for an active Money Account Plus subscriber', async () => {
      await withController(
        {
          state: {
            subscriptions: [MOCK_MONEY_ACCOUNT_SUBSCRIPTION],
          },
        },
        async ({ controller, rootMessenger, mockService }) => {
          mockService.getBenefits.mockResolvedValue(MOCK_BENEFITS_RESPONSE);

          const result = await rootMessenger.call(
            'SubscriptionController:getBenefits',
          );

          expect(result).toStrictEqual(MOCK_BENEFITS_RESPONSE);
          expect(controller.state.benefits).toStrictEqual(MOCK_BENEFITS_STATE);
          expect(mockService.getBenefits).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('should store lifetime earnings in benefits state', async () => {
      await withController(
        {
          state: {
            subscriptions: [MOCK_MONEY_ACCOUNT_SUBSCRIPTION],
          },
        },
        async ({ controller, rootMessenger, mockService }) => {
          mockService.getBenefits.mockResolvedValue(MOCK_BENEFITS_RESPONSE);

          await rootMessenger.call('SubscriptionController:getBenefits');

          expect(controller.state.benefits?.swaps).toMatchObject({
            lifetimeWaivedFeeMicroUsd: 1_200_000,
            lifetimeOriginalFeeMicroUsd: 1_500_000,
          });
          expect(controller.state.benefits?.perps).toMatchObject({
            lifetimeWaivedFeeMicroUsd: 800_000,
            lifetimeOriginalFeeMicroUsd: 1_000_000,
          });
          expect(controller.state.benefits?.predict).toMatchObject({
            lifetimeWaivedFeeMicroUsd: 250_000,
            lifetimeOriginalFeeMicroUsd: 300_000,
          });
        },
      );
    });

    it('should not restore benefits when the subscription becomes inactive while the request is pending', async () => {
      await withController(
        {
          state: {
            subscriptions: [MOCK_MONEY_ACCOUNT_SUBSCRIPTION],
            benefits: MOCK_BENEFITS_STATE,
          },
        },
        async ({ controller, rootMessenger, mockService }) => {
          let resolveBenefits!: (
            benefits: SubscriptionBenefitsResponse,
          ) => void;
          const benefitsRequest = new Promise<SubscriptionBenefitsResponse>(
            (resolve) => {
              resolveBenefits = resolve;
            },
          );
          mockService.getBenefits.mockReturnValue(benefitsRequest);

          const getBenefitsPromise = rootMessenger.call(
            'SubscriptionController:getBenefits',
          );

          mockService.getSubscriptions.mockResolvedValue({
            customerId: 'cus_1',
            subscriptions: [
              {
                ...MOCK_MONEY_ACCOUNT_SUBSCRIPTION,
                status: SUBSCRIPTION_STATUSES.canceled,
              },
            ],
            trialedProducts: [],
          });
          await rootMessenger.call('SubscriptionController:getSubscriptions');

          expect(controller.state.benefits).toBeUndefined();

          resolveBenefits(MOCK_BENEFITS_RESPONSE);

          await expect(getBenefitsPromise).rejects.toThrow(
            SubscriptionControllerErrorMessage.UserNotSubscribed,
          );
          expect(controller.state.benefits).toBeUndefined();
        },
      );
    });

    it.each([
      SUBSCRIPTION_STATUSES.trialing,
      SUBSCRIPTION_STATUSES.provisional,
    ])(
      'should fetch benefits for a Money Account Plus subscription with active status %s',
      async (status) => {
        await withController(
          {
            state: {
              subscriptions: [{ ...MOCK_MONEY_ACCOUNT_SUBSCRIPTION, status }],
            },
          },
          async ({ controller, rootMessenger, mockService }) => {
            mockService.getBenefits.mockResolvedValue(MOCK_BENEFITS_RESPONSE);

            await rootMessenger.call('SubscriptionController:getBenefits');

            expect(controller.state.benefits).toStrictEqual(
              MOCK_BENEFITS_STATE,
            );
            expect(mockService.getBenefits).toHaveBeenCalledTimes(1);
          },
        );
      },
    );

    it('should store exhausted benefits and refresh them through the public method', async () => {
      const exhaustedResponse: SubscriptionBenefitsResponse = {
        ...MOCK_BENEFITS_RESPONSE,
        products: {
          ...MOCK_BENEFITS_RESPONSE.products,
          swaps: {
            ...MOCK_BENEFITS_RESPONSE.products.swaps,
            consumedMicroUsd: 500_000_000,
            remainingMicroUsd: 0,
            exhausted: true,
          },
        },
      };

      await withController(
        {
          state: {
            subscriptions: [MOCK_MONEY_ACCOUNT_SUBSCRIPTION],
          },
        },
        async ({ controller, rootMessenger, mockService }) => {
          mockService.getBenefits
            .mockResolvedValueOnce(exhaustedResponse)
            .mockResolvedValue(MOCK_BENEFITS_RESPONSE);

          await rootMessenger.call('SubscriptionController:getBenefits');

          expect(controller.state.benefits?.swaps).toStrictEqual({
            ...MOCK_BENEFITS_STATE.swaps,
            consumedMicroUsd: 500_000_000,
            remainingMicroUsd: 0,
            exhausted: true,
          });

          await rootMessenger.call('SubscriptionController:getBenefits');

          expect(controller.state.benefits).toStrictEqual(MOCK_BENEFITS_STATE);
          expect(mockService.getBenefits).toHaveBeenCalledTimes(2);
        },
      );
    });

    it('should clear benefits state and return an ineligible response', async () => {
      await withController(
        {
          state: {
            subscriptions: [MOCK_MONEY_ACCOUNT_SUBSCRIPTION],
            benefits: MOCK_BENEFITS_STATE,
          },
        },
        async ({ controller, rootMessenger, mockService }) => {
          mockService.getBenefits.mockResolvedValue(
            MOCK_INELIGIBLE_BENEFITS_RESPONSE,
          );

          const result = await rootMessenger.call(
            'SubscriptionController:getBenefits',
          );

          expect(result).toStrictEqual(MOCK_INELIGIBLE_BENEFITS_RESPONSE);
          expect(controller.state.benefits).toBeUndefined();
          expect(mockService.getBenefits).toHaveBeenCalledTimes(1);
        },
      );
    });

    it.each([
      SUBSCRIPTION_STATUSES.incomplete,
      SUBSCRIPTION_STATUSES.incompleteExpired,
      SUBSCRIPTION_STATUSES.awaitingFunds,
      SUBSCRIPTION_STATUSES.pastDue,
      SUBSCRIPTION_STATUSES.unpaid,
      SUBSCRIPTION_STATUSES.canceled,
      SUBSCRIPTION_STATUSES.paused,
    ])(
      'should reject a Money Account Plus subscription with inactive status %s without calling the service',
      async (status) => {
        await withController(
          {
            state: {
              subscriptions: [{ ...MOCK_MONEY_ACCOUNT_SUBSCRIPTION, status }],
              benefits: MOCK_BENEFITS_STATE,
            },
          },
          async ({ controller, rootMessenger, mockService }) => {
            await expect(
              rootMessenger.call('SubscriptionController:getBenefits'),
            ).rejects.toThrow(
              SubscriptionControllerErrorMessage.UserNotSubscribed,
            );
            expect(mockService.getBenefits).not.toHaveBeenCalled();
            expect(controller.state.benefits).toBeUndefined();
          },
        );
      },
    );

    it('should reject an active subscription for a different product without calling the service', async () => {
      await withController(
        {
          state: {
            subscriptions: [MOCK_SUBSCRIPTION],
            benefits: MOCK_BENEFITS_STATE,
          },
        },
        async ({ controller, rootMessenger, mockService }) => {
          await expect(
            rootMessenger.call('SubscriptionController:getBenefits'),
          ).rejects.toThrow(
            SubscriptionControllerErrorMessage.UserNotSubscribed,
          );
          expect(mockService.getBenefits).not.toHaveBeenCalled();
          expect(controller.state.benefits).toBeUndefined();
        },
      );
    });

    it('should reject without updating state when benefits are already undefined', async () => {
      await withController(
        async ({ controller, rootMessenger, mockService }) => {
          await expect(
            rootMessenger.call('SubscriptionController:getBenefits'),
          ).rejects.toThrow(
            SubscriptionControllerErrorMessage.UserNotSubscribed,
          );

          expect(controller.state.benefits).toBeUndefined();
          expect(mockService.getBenefits).not.toHaveBeenCalled();
        },
      );
    });

    it('should clear benefits state', async () => {
      await withController(
        {
          state: {
            benefits: MOCK_BENEFITS_STATE,
          },
        },
        async ({ controller }) => {
          controller.clearState();

          expect(controller.state.benefits).toBeUndefined();
        },
      );
    });
  });

  describe('getSubscriptions', () => {
    it('replaces cached active state with past_due despite malformed crypto payment details', async () => {
      await withController(
        { state: { subscriptions: [MOCK_CRYPTO_SUBSCRIPTION] } },
        async ({ controller, rootMessenger, mockService }) => {
          const pastDue = {
            ...MOCK_CRYPTO_SUBSCRIPTION,
            status: SUBSCRIPTION_STATUSES.pastDue,
            paymentMethod: { type: PAYMENT_TYPES.byCrypto },
          };
          mockService.getSubscriptions.mockResolvedValue(
            create(
              {
                ...MOCK_GET_SUBSCRIPTIONS_RESPONSE,
                subscriptions: [
                  {
                    ...pastDue,
                    paymentMethod: {
                      ...pastDue.paymentMethod,
                      crypto: { tokenSymbol: 'USDC' },
                    },
                  },
                ],
              },
              GetSubscriptionsResponseStruct,
            ),
          );

          await rootMessenger.call('SubscriptionController:getSubscriptions');

          expect(controller.state.subscriptions).toStrictEqual([pastDue]);
        },
      );
    });

    it('stores product entitlements', async () => {
      await withController(
        async ({ controller, rootMessenger, mockService }) => {
          mockService.getSubscriptions.mockResolvedValue({
            ...MOCK_EMPTY_GET_SUBSCRIPTIONS_RESPONSE,
            productEntitlements: MOCK_PRODUCT_ENTITLEMENTS,
          });

          await rootMessenger.call('SubscriptionController:getSubscriptions');

          expect(controller.state.productEntitlements).toStrictEqual(
            MOCK_PRODUCT_ENTITLEMENTS,
          );
        },
      );
    });

    it('updates state when only product entitlements change', async () => {
      await withController(
        {
          state: {
            ...MOCK_EMPTY_GET_SUBSCRIPTIONS_RESPONSE,
            productEntitlements: MOCK_PRODUCT_ENTITLEMENTS,
          },
        },
        async ({ controller, rootMessenger, mockService }) => {
          const productEntitlements = {
            [PRODUCT_TYPES.MONEY_ACCOUNT_PLUS]: {
              plan: 'premium',
              entitlements: {
                perpsFeeWaiver: false,
                predictFreeTx: false,
                premiumApy: false,
                swapFeeWaiver: false,
              },
            },
          };
          mockService.getSubscriptions.mockResolvedValue({
            ...MOCK_EMPTY_GET_SUBSCRIPTIONS_RESPONSE,
            productEntitlements,
          });

          await rootMessenger.call('SubscriptionController:getSubscriptions');

          expect(controller.state.productEntitlements).toStrictEqual(
            productEntitlements,
          );
        },
      );
    });

    it('stores Shield entitlements when Money Account entitlements are absent', async () => {
      await withController(
        async ({ controller, rootMessenger, mockService }) => {
          const productEntitlements = {
            [PRODUCT_TYPES.SHIELD]:
              MOCK_PRODUCT_ENTITLEMENTS[PRODUCT_TYPES.SHIELD],
          };
          mockService.getSubscriptions.mockResolvedValue({
            ...MOCK_EMPTY_GET_SUBSCRIPTIONS_RESPONSE,
            productEntitlements,
          });

          await rootMessenger.call('SubscriptionController:getSubscriptions');

          expect(controller.state.productEntitlements).toStrictEqual(
            productEntitlements,
          );
        },
      );
    });

    it('stores Money Account entitlements when Shield entitlements are absent', async () => {
      await withController(
        async ({ controller, rootMessenger, mockService }) => {
          const productEntitlements = {
            [PRODUCT_TYPES.MONEY_ACCOUNT_PLUS]:
              MOCK_PRODUCT_ENTITLEMENTS[PRODUCT_TYPES.MONEY_ACCOUNT_PLUS],
          };
          mockService.getSubscriptions.mockResolvedValue({
            ...MOCK_EMPTY_GET_SUBSCRIPTIONS_RESPONSE,
            productEntitlements,
          });

          await rootMessenger.call('SubscriptionController:getSubscriptions');

          expect(controller.state.productEntitlements).toStrictEqual(
            productEntitlements,
          );
        },
      );
    });

    it('clears product entitlements when a successful fetch returns an empty map', async () => {
      await withController(
        {
          state: {
            ...MOCK_EMPTY_GET_SUBSCRIPTIONS_RESPONSE,
            productEntitlements: MOCK_PRODUCT_ENTITLEMENTS,
          },
        },
        async ({ controller, rootMessenger, mockService }) => {
          mockService.getSubscriptions.mockResolvedValue({
            ...MOCK_EMPTY_GET_SUBSCRIPTIONS_RESPONSE,
            productEntitlements: {},
          });

          await rootMessenger.call('SubscriptionController:getSubscriptions');

          expect(controller.state.productEntitlements).toStrictEqual({});
        },
      );
    });

    it('clears product entitlements when a successful fetch omits them', async () => {
      await withController(
        {
          state: {
            ...MOCK_EMPTY_GET_SUBSCRIPTIONS_RESPONSE,
            productEntitlements: MOCK_PRODUCT_ENTITLEMENTS,
          },
        },
        async ({ controller, rootMessenger, mockService }) => {
          mockService.getSubscriptions.mockResolvedValue(
            MOCK_EMPTY_GET_SUBSCRIPTIONS_RESPONSE,
          );

          await rootMessenger.call('SubscriptionController:getSubscriptions');

          expect(controller.state.productEntitlements).toStrictEqual({});
        },
      );
    });

    it('clears product entitlements when subscriptions change and the fetch omits them', async () => {
      await withController(
        {
          state: {
            ...MOCK_EMPTY_GET_SUBSCRIPTIONS_RESPONSE,
            productEntitlements: MOCK_PRODUCT_ENTITLEMENTS,
          },
        },
        async ({ controller, rootMessenger, mockService }) => {
          mockService.getSubscriptions.mockResolvedValue(
            MOCK_GET_SUBSCRIPTIONS_RESPONSE,
          );

          await rootMessenger.call('SubscriptionController:getSubscriptions');

          expect(controller.state.subscriptions).toStrictEqual([
            MOCK_SUBSCRIPTION,
          ]);
          expect(controller.state.productEntitlements).toStrictEqual({});
        },
      );
    });

    it('does not update state when product entitlements are unchanged', async () => {
      await withController(
        {
          state: {
            ...MOCK_EMPTY_GET_SUBSCRIPTIONS_RESPONSE,
            productEntitlements: MOCK_PRODUCT_ENTITLEMENTS,
          },
        },
        async ({ rootMessenger, mockService, mockPerformSignOut }) => {
          mockService.getSubscriptions.mockResolvedValue({
            ...MOCK_EMPTY_GET_SUBSCRIPTIONS_RESPONSE,
            productEntitlements: { ...MOCK_PRODUCT_ENTITLEMENTS },
          });

          await rootMessenger.call('SubscriptionController:getSubscriptions');

          expect(mockPerformSignOut).not.toHaveBeenCalled();
        },
      );
    });

    it('does not sign out when product entitlements differ only by key order', async () => {
      const productEntitlementsWithReorderedKeys: ProductEntitlements = {
        [PRODUCT_TYPES.SHIELD]: {
          entitlements: {
            [ShieldFeature.ShieldClaim]: true,
            [ShieldFeature.PrioritySupport]: false,
          },
        },
        [PRODUCT_TYPES.MONEY_ACCOUNT_PLUS]: {
          entitlements: {
            swapFeeWaiver: true,
            premiumApy: true,
            predictFreeTx: true,
            perpsFeeWaiver: false,
          },
          plan: 'premium',
        },
      };

      expect(JSON.stringify(MOCK_PRODUCT_ENTITLEMENTS)).not.toBe(
        JSON.stringify(productEntitlementsWithReorderedKeys),
      );

      await withController(
        {
          state: {
            ...MOCK_EMPTY_GET_SUBSCRIPTIONS_RESPONSE,
            productEntitlements: MOCK_PRODUCT_ENTITLEMENTS,
          },
        },
        async ({
          controller,
          rootMessenger,
          mockService,
          mockPerformSignOut,
        }) => {
          mockService.getSubscriptions.mockResolvedValue({
            ...MOCK_EMPTY_GET_SUBSCRIPTIONS_RESPONSE,
            productEntitlements: productEntitlementsWithReorderedKeys,
          });

          await rootMessenger.call('SubscriptionController:getSubscriptions');

          expect(mockPerformSignOut).not.toHaveBeenCalled();
          expect(controller.state.productEntitlements).toBe(
            MOCK_PRODUCT_ENTITLEMENTS,
          );
        },
      );
    });

    it.each([
      {
        name: 'created',
        currentSubscriptions: [],
        nextSubscriptions: [MOCK_MONEY_ACCOUNT_SUBSCRIPTION],
      },
      {
        name: 'payment failed while status remains active',
        currentSubscriptions: [MOCK_MONEY_ACCOUNT_SUBSCRIPTION],
        nextSubscriptions: [
          {
            ...MOCK_MONEY_ACCOUNT_SUBSCRIPTION,
            lastInvoice: {
              id: 'in_payment_failed',
              status: 'FAILED',
              errorCode: 'internal_server_error',
              updatedAt: '2026-09-20T12:00:00.000Z',
            },
          },
        ],
      },
      {
        name: 'renewal needed',
        currentSubscriptions: [MOCK_MONEY_ACCOUNT_SUBSCRIPTION],
        nextSubscriptions: [
          {
            ...MOCK_MONEY_ACCOUNT_SUBSCRIPTION,
            lastInvoice: {
              id: 'in_renewal_needed',
              status: 'FAILED',
              errorCode: 'delegation_not_found',
              updatedAt: '2026-09-20T12:00:00.000Z',
            },
          },
        ],
      },
      {
        name: 'delegation exhausted',
        currentSubscriptions: [MOCK_MONEY_ACCOUNT_SUBSCRIPTION],
        nextSubscriptions: [
          {
            ...MOCK_MONEY_ACCOUNT_SUBSCRIPTION,
            lastInvoice: {
              id: 'in_exhausted',
              status: 'FAILED',
              errorCode: 'exceeds_delegation_allowance',
              updatedAt: '2026-09-20T12:00:00.000Z',
            },
          },
        ],
      },
      {
        name: 'cancelled',
        currentSubscriptions: [MOCK_MONEY_ACCOUNT_SUBSCRIPTION],
        nextSubscriptions: [
          {
            ...MOCK_MONEY_ACCOUNT_SUBSCRIPTION,
            status: SUBSCRIPTION_STATUSES.canceled,
          },
        ],
      },
      {
        name: 'expired',
        currentSubscriptions: [MOCK_MONEY_ACCOUNT_SUBSCRIPTION],
        nextSubscriptions: [
          {
            ...MOCK_MONEY_ACCOUNT_SUBSCRIPTION,
            status: SUBSCRIPTION_STATUSES.incompleteExpired,
          },
        ],
      },
    ])(
      'refreshes the access token when a Money Account subscription is $name',
      async ({ currentSubscriptions, nextSubscriptions }) => {
        await withController(
          {
            state: {
              subscriptions: currentSubscriptions,
            },
          },
          async ({ rootMessenger, mockService, mockPerformSignOut }) => {
            mockService.getSubscriptions.mockResolvedValue({
              subscriptions: nextSubscriptions,
              trialedProducts: [],
            });

            await rootMessenger.call('SubscriptionController:getSubscriptions');

            expect(mockPerformSignOut).toHaveBeenCalledTimes(1);
          },
        );
      },
    );

    it('does not refresh the access token when the Money Account subscription is unchanged', async () => {
      await withController(
        {
          state: {
            subscriptions: [MOCK_MONEY_ACCOUNT_SUBSCRIPTION],
          },
        },
        async ({ rootMessenger, mockService, mockPerformSignOut }) => {
          mockService.getSubscriptions.mockResolvedValue({
            subscriptions: [MOCK_MONEY_ACCOUNT_SUBSCRIPTION],
            trialedProducts: [],
          });

          await rootMessenger.call('SubscriptionController:getSubscriptions');

          expect(mockPerformSignOut).not.toHaveBeenCalled();
        },
      );
    });

    it('preserves Shield refresh behavior when Shield subscription state changes', async () => {
      const cancelledShieldSubscription = {
        ...MOCK_SUBSCRIPTION,
        status: SUBSCRIPTION_STATUSES.canceled,
      };

      await withController(
        {
          state: {
            subscriptions: [MOCK_SUBSCRIPTION],
          },
        },
        async ({ rootMessenger, mockService, mockPerformSignOut }) => {
          mockService.getSubscriptions.mockResolvedValue({
            subscriptions: [cancelledShieldSubscription],
            trialedProducts: [],
          });

          await rootMessenger.call('SubscriptionController:getSubscriptions');

          expect(mockPerformSignOut).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('should fetch and store subscription successfully', async () => {
      await withController(
        async ({ controller, rootMessenger, mockService }) => {
          mockService.getSubscriptions.mockResolvedValue(
            MOCK_GET_SUBSCRIPTIONS_RESPONSE,
          );

          const result = await rootMessenger.call(
            'SubscriptionController:getSubscriptions',
          );

          expect(result).toStrictEqual([MOCK_SUBSCRIPTION]);
          expect(controller.state.subscriptions).toStrictEqual([
            MOCK_SUBSCRIPTION,
          ]);
          expect(mockService.getSubscriptions).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('should handle null subscription response', async () => {
      await withController(
        async ({ controller, rootMessenger, mockService }) => {
          mockService.getSubscriptions.mockResolvedValue({
            customerId: 'cus_1',
            subscriptions: [],
            trialedProducts: [],
          });

          const result = await rootMessenger.call(
            'SubscriptionController:getSubscriptions',
          );

          expect(result).toHaveLength(0);
          expect(controller.state.subscriptions).toStrictEqual([]);
          expect(mockService.getSubscriptions).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('should handle subscription service errors', async () => {
      await withController(
        async ({ controller, rootMessenger, mockService }) => {
          const errorMessage = 'Failed to fetch subscription';
          mockService.getSubscriptions.mockRejectedValue(
            new SubscriptionServiceError(errorMessage),
          );

          await expect(
            rootMessenger.call('SubscriptionController:getSubscriptions'),
          ).rejects.toThrow(SubscriptionServiceError);

          expect(controller.state.subscriptions).toStrictEqual([]);
          expect(mockService.getSubscriptions).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('should surface triggerAccessTokenRefresh errors', async () => {
      await withController(
        async ({ rootMessenger, mockService, mockPerformSignOut }) => {
          mockService.getSubscriptions.mockResolvedValue(
            MOCK_GET_SUBSCRIPTIONS_RESPONSE,
          );
          mockPerformSignOut.mockImplementation(() => {
            throw new Error('Wallet is locked');
          });

          await expect(
            rootMessenger.call('SubscriptionController:getSubscriptions'),
          ).rejects.toThrow('Wallet is locked');
        },
      );
    });

    it('should update state when subscription is fetched', async () => {
      const initialSubscription = { ...MOCK_SUBSCRIPTION, id: 'sub_old' };
      const newSubscription = { ...MOCK_SUBSCRIPTION, id: 'sub_new' };

      await withController(
        {
          state: {
            subscriptions: [initialSubscription],
          },
        },
        async ({ controller, rootMessenger, mockService }) => {
          expect(controller.state.subscriptions).toStrictEqual([
            initialSubscription,
          ]);

          // Fetch new subscription
          mockService.getSubscriptions.mockResolvedValue({
            customerId: 'cus_1',
            subscriptions: [newSubscription],
            trialedProducts: [],
          });
          const result = await rootMessenger.call(
            'SubscriptionController:getSubscriptions',
          );

          expect(result).toStrictEqual([newSubscription]);
          expect(controller.state.subscriptions).toStrictEqual([
            newSubscription,
          ]);
          expect(controller.state.subscriptions[0]?.id).toBe('sub_new');
        },
      );
    });

    it('should not update state when multiple subscriptions are the same but in different order', async () => {
      const mockSubscription1 = { ...MOCK_SUBSCRIPTION, id: 'sub_1' };
      const mockSubscription2 = { ...MOCK_SUBSCRIPTION, id: 'sub_2' };
      const mockSubscription3 = { ...MOCK_SUBSCRIPTION, id: 'sub_3' };

      await withController(
        {
          state: {
            customerId: 'cus_1',
            subscriptions: [
              mockSubscription1,
              mockSubscription2,
              mockSubscription3,
            ],
          },
        },
        async ({ controller, rootMessenger, mockService }) => {
          // Return the same subscriptions but in different order
          mockService.getSubscriptions.mockResolvedValue({
            customerId: 'cus_1',
            subscriptions: [
              mockSubscription3,
              mockSubscription1,
              mockSubscription2,
            ], // Different order
            trialedProducts: [],
          });

          const initialState = [...controller.state.subscriptions];
          await rootMessenger.call('SubscriptionController:getSubscriptions');

          // Should not update state since subscriptions are the same (just different order)
          expect(controller.state.subscriptions).toStrictEqual(initialState);
        },
      );
    });

    it('should not update state when subscriptions are the same but the products are in different order', async () => {
      const mockProduct1: Product = {
        // @ts-expect-error - mock data
        name: 'Product 1',
        currency: 'usd',
        unitAmount: 900,
        unitDecimals: 2,
      };
      const mockProduct2: Product = {
        // @ts-expect-error - mock data
        name: 'Product 2',
        currency: 'usd',
        unitAmount: 900,
        unitDecimals: 2,
      };
      const mockSubscription = {
        ...MOCK_SUBSCRIPTION,
        products: [mockProduct1, mockProduct2],
      };

      await withController(
        {
          state: {
            subscriptions: [mockSubscription],
            trialedProducts: [PRODUCT_TYPES.SHIELD],
          },
        },
        async ({ controller, rootMessenger, mockService }) => {
          mockService.getSubscriptions.mockResolvedValue({
            ...MOCK_SUBSCRIPTION,
            subscriptions: [
              { ...MOCK_SUBSCRIPTION, products: [mockProduct2, mockProduct1] },
            ],
            trialedProducts: [PRODUCT_TYPES.SHIELD],
          });
          await rootMessenger.call('SubscriptionController:getSubscriptions');
          expect(controller.state.subscriptions).toStrictEqual([
            mockSubscription,
          ]);
        },
      );
    });

    it('should update state when subscriptions are the same but the trialed products are different', async () => {
      const mockProduct1: Product = {
        // @ts-expect-error - mock data
        name: 'Product 1',
        currency: 'usd',
        unitAmount: 900,
        unitDecimals: 2,
      };
      const mockProduct2: Product = {
        // @ts-expect-error - mock data
        name: 'Product 2',
        currency: 'usd',
        unitAmount: 900,
        unitDecimals: 2,
      };
      const mockSubscription = {
        ...MOCK_SUBSCRIPTION,
        products: [mockProduct1, mockProduct2],
      };

      await withController(
        {
          state: {
            subscriptions: [mockSubscription],
          },
        },
        async ({ controller, rootMessenger, mockService }) => {
          mockService.getSubscriptions.mockResolvedValue({
            ...MOCK_SUBSCRIPTION,
            subscriptions: [
              { ...MOCK_SUBSCRIPTION, products: [mockProduct1, mockProduct2] },
            ],
            trialedProducts: [PRODUCT_TYPES.SHIELD],
          });
          await rootMessenger.call('SubscriptionController:getSubscriptions');
          expect(controller.state.subscriptions).toStrictEqual([
            mockSubscription,
          ]);
          expect(controller.state.trialedProducts).toStrictEqual([
            PRODUCT_TYPES.SHIELD,
          ]);
        },
      );
    });

    it('should update state when lastSubscription changes from undefined to defined', async () => {
      await withController(
        {
          state: {
            lastSubscription: undefined,
          },
        },
        async ({ controller, rootMessenger, mockService }) => {
          mockService.getSubscriptions.mockResolvedValue({
            customerId: 'cus_1',
            subscriptions: [],
            trialedProducts: [],
            lastSubscription: MOCK_SUBSCRIPTION,
          });

          await rootMessenger.call('SubscriptionController:getSubscriptions');

          expect(controller.state.lastSubscription).toStrictEqual(
            MOCK_SUBSCRIPTION,
          );
        },
      );
    });

    it('should update state when rewardAccountId changes from undefined to defined', async () => {
      await withController(
        {
          state: {
            rewardAccountId: undefined,
          },
        },
        async ({ controller, rootMessenger, mockService }) => {
          mockService.getSubscriptions.mockResolvedValue({
            customerId: 'cus_1',
            subscriptions: [],
            trialedProducts: [],
            rewardAccountId:
              'eip155:1:0x1234567890123456789012345678901234567890',
          });

          await rootMessenger.call('SubscriptionController:getSubscriptions');

          expect(controller.state.rewardAccountId).toBe(
            'eip155:1:0x1234567890123456789012345678901234567890',
          );
        },
      );
    });

    it('should not update state when rewardAccountId is the same', async () => {
      const mockRewardAccountId =
        'eip155:1:0x1234567890123456789012345678901234567890';

      await withController(
        {
          state: {
            customerId: 'cus_1',
            subscriptions: [],
            trialedProducts: [],
            rewardAccountId: mockRewardAccountId,
          },
        },
        async ({ mockService, rootMessenger }) => {
          mockService.getSubscriptions.mockResolvedValue({
            customerId: 'cus_1',
            subscriptions: [],
            trialedProducts: [],
            rewardAccountId: mockRewardAccountId,
          });

          const stateChangeListener = vi.fn();
          rootMessenger.subscribe(
            'SubscriptionController:stateChange',
            stateChangeListener,
          );

          await rootMessenger.call('SubscriptionController:getSubscriptions');

          // State should not have changed since rewardAccountId is the same
          expect(stateChangeListener).not.toHaveBeenCalled();
        },
      );
    });

    it('should fetch and store active Shield and Money Account subscriptions together', async () => {
      await withController(
        async ({ controller, rootMessenger, mockService }) => {
          mockService.getSubscriptions.mockResolvedValue({
            customerId: 'cus_1',
            subscriptions: [MOCK_SUBSCRIPTION, MOCK_MONEY_ACCOUNT_SUBSCRIPTION],
            trialedProducts: [PRODUCT_TYPES.SHIELD],
          });

          const result = await rootMessenger.call(
            'SubscriptionController:getSubscriptions',
          );

          expect(result).toStrictEqual([
            MOCK_SUBSCRIPTION,
            MOCK_MONEY_ACCOUNT_SUBSCRIPTION,
          ]);
          expect(controller.state.subscriptions).toStrictEqual([
            MOCK_SUBSCRIPTION,
            MOCK_MONEY_ACCOUNT_SUBSCRIPTION,
          ]);
          expect(controller.state.trialedProducts).toStrictEqual([
            PRODUCT_TYPES.SHIELD,
          ]);
          expect(
            rootMessenger.call(
              'SubscriptionController:getSubscriptionByProduct',
              PRODUCT_TYPES.SHIELD,
            ),
          ).toStrictEqual(MOCK_SUBSCRIPTION);
          expect(
            rootMessenger.call(
              'SubscriptionController:getSubscriptionByProduct',
              PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
            ),
          ).toStrictEqual(MOCK_MONEY_ACCOUNT_SUBSCRIPTION);
        },
      );
    });
  });

  describe('getSubscriptionByProduct', () => {
    it('should get subscription by product successfully', async () => {
      await withController(
        {
          state: {
            subscriptions: [MOCK_SUBSCRIPTION],
          },
        },
        async ({ rootMessenger }) => {
          expect(
            rootMessenger.call(
              'SubscriptionController:getSubscriptionByProduct',
              PRODUCT_TYPES.SHIELD,
            ),
          ).toStrictEqual(MOCK_SUBSCRIPTION);
        },
      );
    });

    it('should return undefined if no subscription is found', async () => {
      await withController(async ({ rootMessenger }) => {
        expect(
          rootMessenger.call(
            'SubscriptionController:getSubscriptionByProduct',
            PRODUCT_TYPES.SHIELD,
          ),
        ).toBeUndefined();
      });
    });
  });

  describe('isUserEligibleForTrial', () => {
    it('returns true for Shield when the user has not trialed it', async () => {
      await withController(
        async ({ controller, mockGetIsUserAuthenticated, rootMessenger }) => {
          expect(
            await controller.isUserEligibleForTrial(PRODUCT_TYPES.SHIELD),
          ).toBe(true);
          expect(
            await rootMessenger.call(
              'SubscriptionController:isUserEligibleForTrial',
              PRODUCT_TYPES.SHIELD,
            ),
          ).toBe(true);
          expect(mockGetIsUserAuthenticated).not.toHaveBeenCalled();
        },
      );
    });

    it('returns false for Shield when the user has already trialed it', async () => {
      await withController(
        {
          state: {
            trialedProducts: [PRODUCT_TYPES.SHIELD],
          },
        },
        async ({ controller, mockGetIsUserAuthenticated }) => {
          expect(
            await controller.isUserEligibleForTrial(PRODUCT_TYPES.SHIELD),
          ).toBe(false);
          expect(mockGetIsUserAuthenticated).not.toHaveBeenCalled();
        },
      );
    });

    it('returns true for Money Account Plus when the user has not trialed it and is authenticated with social login', async () => {
      await withController(
        async ({ controller, mockGetIsUserAuthenticated }) => {
          expect(
            await controller.isUserEligibleForTrial(
              PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
            ),
          ).toBe(true);
          expect(mockGetIsUserAuthenticated).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('returns false for Money Account Plus when the user is not authenticated with social login', async () => {
      await withController(
        async ({ controller, mockGetIsUserAuthenticated }) => {
          mockGetIsUserAuthenticated.mockResolvedValue(false);

          expect(
            await controller.isUserEligibleForTrial(
              PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
            ),
          ).toBe(false);
          expect(mockGetIsUserAuthenticated).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('throws for an unexpected product type', async () => {
      await withController(
        async ({ controller, mockGetIsUserAuthenticated }) => {
          await expect(
            controller.isUserEligibleForTrial('unknown' as ProductType),
          ).rejects.toThrow('Unexpected product type: unknown');
          expect(mockGetIsUserAuthenticated).not.toHaveBeenCalled();
        },
      );
    });

    it('returns false for Money Account Plus when the user has already trialed it', async () => {
      await withController(
        {
          state: {
            trialedProducts: [PRODUCT_TYPES.MONEY_ACCOUNT_PLUS],
          },
        },
        async ({ controller, mockGetIsUserAuthenticated }) => {
          expect(
            await controller.isUserEligibleForTrial(
              PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
            ),
          ).toBe(false);
          expect(mockGetIsUserAuthenticated).not.toHaveBeenCalled();
        },
      );
    });
  });

  describe('multi-product subscriptions', () => {
    it('should hold active Shield and Money Account subscriptions simultaneously', async () => {
      await withController(
        {
          state: {
            subscriptions: [MOCK_SUBSCRIPTION, MOCK_MONEY_ACCOUNT_SUBSCRIPTION],
            trialedProducts: [PRODUCT_TYPES.SHIELD],
            lastSelectedPaymentMethod: {
              [PRODUCT_TYPES.SHIELD]: {
                type: PAYMENT_TYPES.byCrypto,
                paymentTokenAddress: '0xtoken',
                paymentTokenSymbol: 'USDT',
                plan: RECURRING_INTERVALS.month,
              },
              [PRODUCT_TYPES.MONEY_ACCOUNT_PLUS]: {
                type: PAYMENT_TYPES.byCrypto,
                paymentTokenAddress: '0xmoneytoken',
                paymentTokenSymbol: 'pvmUSD',
                plan: RECURRING_INTERVALS.month,
                cryptoAuthMethod: 'delegation',
              },
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          expect(
            rootMessenger.call(
              'SubscriptionController:getSubscriptionByProduct',
              PRODUCT_TYPES.SHIELD,
            ),
          ).toStrictEqual(MOCK_SUBSCRIPTION);
          expect(
            rootMessenger.call(
              'SubscriptionController:getSubscriptionByProduct',
              PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
            ),
          ).toStrictEqual(MOCK_MONEY_ACCOUNT_SUBSCRIPTION);
          expect(controller.state.subscriptions).toHaveLength(2);
          expect(controller.state.trialedProducts).toStrictEqual([
            PRODUCT_TYPES.SHIELD,
          ]);
          expect(
            controller.state.lastSelectedPaymentMethod?.[PRODUCT_TYPES.SHIELD],
          ).toBeDefined();
          expect(
            controller.state.lastSelectedPaymentMethod?.[
              PRODUCT_TYPES.MONEY_ACCOUNT_PLUS
            ],
          ).toBeDefined();
        },
      );
    });

    it('should allow starting Money Account card checkout while Shield is active', async () => {
      const checkoutResponse = {
        checkoutSessionUrl: 'https://checkout.example.com/money-account',
      };

      await withController(
        {
          state: {
            subscriptions: [MOCK_SUBSCRIPTION],
            pricing: {
              products: [MOCK_MONEY_ACCOUNT_PRODUCT_PRICE],
              paymentMethods: [],
            },
          },
        },
        async ({ rootMessenger, mockService }) => {
          mockService.getSubscriptions.mockResolvedValue({
            customerId: 'cus_1',
            subscriptions: [MOCK_SUBSCRIPTION],
            trialedProducts: [],
          });
          mockService.startSubscriptionWithCard.mockResolvedValue(
            checkoutResponse,
          );

          const result = await rootMessenger.call(
            'SubscriptionController:startSubscriptionWithCard',
            {
              products: [PRODUCT_TYPES.MONEY_ACCOUNT_PLUS],
              isTrialRequested: false,
              recurringInterval: RECURRING_INTERVALS.month,
            },
          );

          expect(result).toStrictEqual(checkoutResponse);
          expect(mockService.startSubscriptionWithCard).toHaveBeenCalledWith({
            products: [PRODUCT_TYPES.MONEY_ACCOUNT_PLUS],
            isTrialRequested: false,
            recurringInterval: RECURRING_INTERVALS.month,
            isEligibleForRefund: false,
          });
        },
      );
    });

    it('should sync lastSubscription from API without using it as active product lookup', async () => {
      const canceledShieldSubscription = {
        ...MOCK_SUBSCRIPTION,
        status: SUBSCRIPTION_STATUSES.canceled,
      };

      await withController(
        {
          state: {
            subscriptions: [MOCK_MONEY_ACCOUNT_SUBSCRIPTION],
            lastSubscription: undefined,
          },
        },
        async ({ controller, rootMessenger, mockService }) => {
          mockService.getSubscriptions.mockResolvedValue({
            customerId: 'cus_1',
            subscriptions: [MOCK_MONEY_ACCOUNT_SUBSCRIPTION],
            trialedProducts: [],
            lastSubscription: canceledShieldSubscription,
          });

          await rootMessenger.call('SubscriptionController:getSubscriptions');

          expect(controller.state.lastSubscription).toStrictEqual(
            canceledShieldSubscription,
          );
          expect(
            rootMessenger.call(
              'SubscriptionController:getSubscriptionByProduct',
              PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
            ),
          ).toStrictEqual(MOCK_MONEY_ACCOUNT_SUBSCRIPTION);
          expect(
            rootMessenger.call(
              'SubscriptionController:getSubscriptionByProduct',
              PRODUCT_TYPES.SHIELD,
            ),
          ).toBeUndefined();
        },
      );
    });

    it('should refresh benefits after fetching an active Money Account Plus subscription', async () => {
      await withController(
        async ({ controller, rootMessenger, mockService }) => {
          mockService.getSubscriptions.mockResolvedValue({
            customerId: 'cus_1',
            subscriptions: [MOCK_MONEY_ACCOUNT_SUBSCRIPTION],
            trialedProducts: [],
          });
          mockService.getBenefits.mockResolvedValue(MOCK_BENEFITS_RESPONSE);

          await rootMessenger.call('SubscriptionController:getSubscriptions');

          expect(controller.state.benefits).toStrictEqual(MOCK_BENEFITS_STATE);
          expect(mockService.getBenefits).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('should not call the benefits service for an active Shield-only subscription and should clear stale benefits', async () => {
      await withController(
        {
          state: {
            benefits: MOCK_BENEFITS_STATE,
          },
        },
        async ({ controller, rootMessenger, mockService }) => {
          mockService.getSubscriptions.mockResolvedValue(
            MOCK_GET_SUBSCRIPTIONS_RESPONSE,
          );

          await rootMessenger.call('SubscriptionController:getSubscriptions');

          expect(controller.state.subscriptions).toStrictEqual([
            MOCK_SUBSCRIPTION,
          ]);
          expect(controller.state.benefits).toBeUndefined();
          expect(mockService.getBenefits).not.toHaveBeenCalled();
        },
      );
    });

    it('should still persist a new Money Account Plus subscription when the benefits refresh fails', async () => {
      await withController(
        async ({ controller, rootMessenger, mockService }) => {
          mockService.getSubscriptions.mockResolvedValue({
            customerId: 'cus_1',
            subscriptions: [MOCK_MONEY_ACCOUNT_SUBSCRIPTION],
            trialedProducts: [],
          });
          mockService.getBenefits.mockRejectedValue(
            new SubscriptionServiceError('Failed to get benefits'),
          );

          expect(
            await rootMessenger.call('SubscriptionController:getSubscriptions'),
          ).toStrictEqual([MOCK_MONEY_ACCOUNT_SUBSCRIPTION]);

          expect(controller.state.subscriptions).toStrictEqual([
            MOCK_MONEY_ACCOUNT_SUBSCRIPTION,
          ]);
          expect(controller.state.benefits).toBeUndefined();
          expect(mockService.getBenefits).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('should refresh benefits when polling reports a new Money Account Plus billing period', async () => {
      const nextPeriodSubscription: Subscription = {
        ...MOCK_MONEY_ACCOUNT_SUBSCRIPTION,
        currentPeriodStart: '2024-02-01T00:00:00Z',
        currentPeriodEnd: '2024-03-01T00:00:00Z',
      };
      const nextPeriodBenefits: SubscriptionBenefitsResponse = {
        ...MOCK_BENEFITS_RESPONSE,
        benefitPeriodId: 'bp_2024_02_01',
        benefitPeriodStart: '2024-02-01T00:00:00.000Z',
        benefitPeriodEnd: '2024-03-01T00:00:00.000Z',
        billingPeriodId: 'bp_2024_02_01',
      };

      await withController(
        {
          state: {
            subscriptions: [MOCK_MONEY_ACCOUNT_SUBSCRIPTION],
            benefits: MOCK_BENEFITS_STATE,
          },
        },
        async ({ controller, rootMessenger, mockService }) => {
          mockService.getSubscriptions.mockResolvedValue({
            customerId: 'cus_1',
            subscriptions: [nextPeriodSubscription],
            trialedProducts: [],
          });
          mockService.getBenefits.mockResolvedValue(nextPeriodBenefits);

          await rootMessenger.call('SubscriptionController:getSubscriptions');

          expect(controller.state.subscriptions).toStrictEqual([
            nextPeriodSubscription,
          ]);
          expect(controller.state.benefits).toStrictEqual({
            billingPeriodId: nextPeriodBenefits.billingPeriodId,
            benefitPeriodId: nextPeriodBenefits.benefitPeriodId,
            benefitPeriodStart: nextPeriodBenefits.benefitPeriodStart,
            benefitPeriodEnd: nextPeriodBenefits.benefitPeriodEnd,
            ...nextPeriodBenefits.products,
          });
          expect(mockService.getBenefits).toHaveBeenCalledTimes(1);
        },
      );
    });
  });

  describe('cancelSubscription', () => {
    it('should cancel subscription successfully', async () => {
      const mockSubscription2 = { ...MOCK_SUBSCRIPTION, id: 'sub_2' };
      await withController(
        {
          state: {
            subscriptions: [MOCK_SUBSCRIPTION, mockSubscription2],
          },
        },
        async ({ controller, rootMessenger, mockService }) => {
          const cancellationRequest = {
            subscriptionId: MOCK_SUBSCRIPTION.id,
            cancellationReason: CANCELLATION_REASONS.OTHER,
            cancellationFeedback: 'Not good for me',
          };
          const cancelledSubscription = {
            ...MOCK_SUBSCRIPTION,
            status: SUBSCRIPTION_STATUSES.canceled,
          };
          mockService.cancelSubscription.mockResolvedValue(
            cancelledSubscription,
          );
          mockService.getSubscriptions.mockResolvedValue({
            customerId: 'cus_1',
            subscriptions: [cancelledSubscription, mockSubscription2],
            trialedProducts: [],
            productEntitlements: MOCK_PRODUCT_ENTITLEMENTS,
          });
          expect(
            await rootMessenger.call(
              'SubscriptionController:cancelSubscription',
              cancellationRequest,
            ),
          ).toBeUndefined();
          expect(controller.state.subscriptions).toStrictEqual([
            cancelledSubscription,
            mockSubscription2,
          ]);
          expect(controller.state.productEntitlements).toStrictEqual(
            MOCK_PRODUCT_ENTITLEMENTS,
          );
          expect(mockService.cancelSubscription).toHaveBeenCalledWith({
            ...cancellationRequest,
          });
          expect(mockService.cancelSubscription).toHaveBeenCalledTimes(1);
          expect(mockService.getSubscriptions).toHaveBeenCalledTimes(1);
          expect(JSON.stringify(controller.state)).not.toContain(
            cancellationRequest.cancellationFeedback,
          );
        },
      );
    });

    it('should throw error when user is not subscribed', async () => {
      await withController(
        {
          state: {
            subscriptions: [],
          },
        },
        async ({ rootMessenger }) => {
          await expect(
            rootMessenger.call('SubscriptionController:cancelSubscription', {
              subscriptionId: 'sub_123456789',
            }),
          ).rejects.toThrow(
            SubscriptionControllerErrorMessage.UserNotSubscribed,
          );
        },
      );
    });

    it('should not call subscription service when user is not subscribed', async () => {
      await withController(
        {
          state: {
            subscriptions: [],
          },
        },
        async ({ rootMessenger, mockService }) => {
          await expect(
            rootMessenger.call('SubscriptionController:cancelSubscription', {
              subscriptionId: 'sub_123456789',
            }),
          ).rejects.toThrow(
            SubscriptionControllerErrorMessage.UserNotSubscribed,
          );

          // Verify the subscription service was not called
          expect(mockService.cancelSubscription).not.toHaveBeenCalled();
        },
      );
    });

    it('should handle subscription service errors during cancellation', async () => {
      await withController(
        {
          state: {
            subscriptions: [MOCK_SUBSCRIPTION],
          },
        },
        async ({ rootMessenger, mockService }) => {
          const errorMessage = 'Failed to cancel subscription';
          mockService.cancelSubscription.mockRejectedValue(
            new SubscriptionServiceError(errorMessage),
          );

          await expect(
            rootMessenger.call('SubscriptionController:cancelSubscription', {
              subscriptionId: 'sub_123456789',
            }),
          ).rejects.toThrow(SubscriptionServiceError);

          expect(mockService.cancelSubscription).toHaveBeenCalledWith({
            subscriptionId: 'sub_123456789',
          });
          expect(mockService.cancelSubscription).toHaveBeenCalledTimes(1);
          expect(mockService.getSubscriptions).not.toHaveBeenCalled();
        },
      );
    });

    it('should clear benefits without calling the benefits service after cancelling Money Account Plus', async () => {
      await withController(
        {
          state: {
            subscriptions: [MOCK_MONEY_ACCOUNT_SUBSCRIPTION],
            benefits: MOCK_BENEFITS_STATE,
          },
        },
        async ({ controller, rootMessenger, mockService }) => {
          const cancelledSubscription = {
            ...MOCK_MONEY_ACCOUNT_SUBSCRIPTION,
            status: SUBSCRIPTION_STATUSES.canceled,
          };
          mockService.cancelSubscription.mockResolvedValue(
            cancelledSubscription,
          );
          mockService.getSubscriptions.mockResolvedValue({
            customerId: 'cus_1',
            subscriptions: [cancelledSubscription],
            trialedProducts: [],
            productEntitlements: {},
          });

          await rootMessenger.call(
            'SubscriptionController:cancelSubscription',
            {
              subscriptionId: MOCK_MONEY_ACCOUNT_SUBSCRIPTION.id,
            },
          );

          expect(controller.state.subscriptions).toStrictEqual([
            {
              ...MOCK_MONEY_ACCOUNT_SUBSCRIPTION,
              status: SUBSCRIPTION_STATUSES.canceled,
            },
          ]);
          expect(controller.state.benefits).toBeUndefined();
          expect(mockService.getBenefits).not.toHaveBeenCalled();
          expect(mockService.getSubscriptions).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('should keep the cancelled subscription when a remaining Money Account Plus benefits refresh fails', async () => {
      await withController(
        {
          state: {
            subscriptions: [MOCK_SUBSCRIPTION, MOCK_MONEY_ACCOUNT_SUBSCRIPTION],
            benefits: MOCK_BENEFITS_STATE,
          },
        },
        async ({ controller, rootMessenger, mockService }) => {
          const cancelledSubscription = {
            ...MOCK_SUBSCRIPTION,
            status: SUBSCRIPTION_STATUSES.canceled,
          };
          mockService.cancelSubscription.mockResolvedValue(
            cancelledSubscription,
          );
          mockService.getSubscriptions.mockResolvedValue({
            customerId: 'cus_1',
            subscriptions: [
              cancelledSubscription,
              MOCK_MONEY_ACCOUNT_SUBSCRIPTION,
            ],
            trialedProducts: [],
            productEntitlements: MOCK_PRODUCT_ENTITLEMENTS,
          });
          mockService.getBenefits.mockRejectedValue(
            new SubscriptionServiceError('Failed to get benefits'),
          );

          expect(
            await rootMessenger.call(
              'SubscriptionController:cancelSubscription',
              {
                subscriptionId: MOCK_SUBSCRIPTION.id,
              },
            ),
          ).toBeUndefined();

          expect(controller.state.subscriptions).toStrictEqual([
            { ...MOCK_SUBSCRIPTION, status: SUBSCRIPTION_STATUSES.canceled },
            MOCK_MONEY_ACCOUNT_SUBSCRIPTION,
          ]);
          expect(controller.state.benefits).toStrictEqual(MOCK_BENEFITS_STATE);
          expect(mockService.getBenefits).toHaveBeenCalledTimes(1);
          expect(mockService.getSubscriptions).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('should preserve the cancelled subscription when the subscription refresh fails', async () => {
      await withController(
        {
          state: {
            subscriptions: [MOCK_SUBSCRIPTION],
          },
        },
        async ({ controller, rootMessenger, mockService }) => {
          const cancelledSubscription = {
            ...MOCK_SUBSCRIPTION,
            status: SUBSCRIPTION_STATUSES.canceled,
          };
          mockService.cancelSubscription.mockResolvedValue(
            cancelledSubscription,
          );
          mockService.getSubscriptions.mockRejectedValue(
            new SubscriptionServiceError('Failed to refresh subscriptions'),
          );

          expect(
            await rootMessenger.call(
              'SubscriptionController:cancelSubscription',
              {
                subscriptionId: MOCK_SUBSCRIPTION.id,
              },
            ),
          ).toBeUndefined();

          expect(controller.state.subscriptions).toStrictEqual([
            cancelledSubscription,
          ]);
          expect(mockService.getSubscriptions).toHaveBeenCalledTimes(1);
        },
      );
    });
  });

  describe('unCancelSubscription', () => {
    it('should unCancel subscription successfully', async () => {
      const mockSubscription2 = { ...MOCK_SUBSCRIPTION, id: 'sub_2' };
      await withController(
        {
          state: {
            subscriptions: [MOCK_SUBSCRIPTION, mockSubscription2],
          },
        },
        async ({ controller, rootMessenger, mockService }) => {
          const uncancelledSubscription = {
            ...MOCK_SUBSCRIPTION,
            status: SUBSCRIPTION_STATUSES.active,
          };
          mockService.unCancelSubscription.mockResolvedValue(
            uncancelledSubscription,
          );
          mockService.getSubscriptions.mockResolvedValue({
            customerId: 'cus_1',
            subscriptions: [uncancelledSubscription, mockSubscription2],
            trialedProducts: [],
            productEntitlements: MOCK_PRODUCT_ENTITLEMENTS,
          });
          expect(
            await rootMessenger.call(
              'SubscriptionController:unCancelSubscription',
              {
                subscriptionId: MOCK_SUBSCRIPTION.id,
              },
            ),
          ).toBeUndefined();
          expect(controller.state.subscriptions).toStrictEqual([
            uncancelledSubscription,
            mockSubscription2,
          ]);
          expect(mockService.unCancelSubscription).toHaveBeenCalledWith({
            subscriptionId: MOCK_SUBSCRIPTION.id,
          });
          expect(mockService.unCancelSubscription).toHaveBeenCalledTimes(1);
          expect(mockService.getSubscriptions).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('should clear a stale cancelAtPeriodEnd when the uncancel response omits it', async () => {
      const pendingCancellation = {
        ...MOCK_SUBSCRIPTION,
        cancelAtPeriodEnd: true,
      };
      const resumedSubscription = {
        ...MOCK_SUBSCRIPTION,
        status: SUBSCRIPTION_STATUSES.active,
      };

      await withController(
        {
          state: {
            subscriptions: [pendingCancellation],
          },
        },
        async ({ controller, rootMessenger, mockService }) => {
          mockService.unCancelSubscription.mockResolvedValue(
            resumedSubscription,
          );
          mockService.getSubscriptions.mockResolvedValue({
            customerId: 'cus_1',
            subscriptions: [resumedSubscription],
            trialedProducts: [],
            productEntitlements: MOCK_PRODUCT_ENTITLEMENTS,
          });

          await rootMessenger.call(
            'SubscriptionController:unCancelSubscription',
            {
              subscriptionId: MOCK_SUBSCRIPTION.id,
            },
          );

          expect(controller.state.subscriptions).toStrictEqual([
            resumedSubscription,
          ]);
          expect(
            controller.state.subscriptions[0]?.cancelAtPeriodEnd,
          ).toBeUndefined();
          expect(mockService.getSubscriptions).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('should replace the subscription with the uncancel response when the subscription refresh fails', async () => {
      const pendingCancellation = {
        ...MOCK_SUBSCRIPTION,
        cancelAtPeriodEnd: true,
        canceledAt: '2024-01-15T00:00:00Z',
      };
      const resumedSubscription = {
        ...MOCK_SUBSCRIPTION,
        status: SUBSCRIPTION_STATUSES.active,
      };

      await withController(
        {
          state: {
            subscriptions: [pendingCancellation],
          },
        },
        async ({ controller, rootMessenger, mockService }) => {
          mockService.unCancelSubscription.mockResolvedValue(
            resumedSubscription,
          );
          mockService.getSubscriptions.mockRejectedValue(
            new SubscriptionServiceError('Failed to refresh subscriptions'),
          );

          await rootMessenger.call(
            'SubscriptionController:unCancelSubscription',
            {
              subscriptionId: MOCK_SUBSCRIPTION.id,
            },
          );

          expect(controller.state.subscriptions).toStrictEqual([
            resumedSubscription,
          ]);
          expect(mockService.getSubscriptions).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('should throw error when user is not subscribed', async () => {
      await withController(
        {
          state: {
            subscriptions: [],
          },
        },
        async ({ rootMessenger }) => {
          await expect(
            rootMessenger.call('SubscriptionController:unCancelSubscription', {
              subscriptionId: 'sub_123456789',
            }),
          ).rejects.toThrow(
            SubscriptionControllerErrorMessage.UserNotSubscribed,
          );
        },
      );
    });

    it('should not call subscription service when user is not subscribed', async () => {
      await withController(
        {
          state: {
            subscriptions: [],
          },
        },
        async ({ rootMessenger, mockService }) => {
          await expect(
            rootMessenger.call('SubscriptionController:unCancelSubscription', {
              subscriptionId: 'sub_123456789',
            }),
          ).rejects.toThrow(
            SubscriptionControllerErrorMessage.UserNotSubscribed,
          );

          // Verify the subscription service was not called
          expect(mockService.unCancelSubscription).not.toHaveBeenCalled();
        },
      );
    });

    it('should handle subscription service errors during cancellation', async () => {
      await withController(
        {
          state: {
            subscriptions: [MOCK_SUBSCRIPTION],
          },
        },
        async ({ rootMessenger, mockService }) => {
          const errorMessage = 'Failed to unCancel subscription';
          mockService.unCancelSubscription.mockRejectedValue(
            new SubscriptionServiceError(errorMessage),
          );

          await expect(
            rootMessenger.call('SubscriptionController:unCancelSubscription', {
              subscriptionId: 'sub_123456789',
            }),
          ).rejects.toThrow(SubscriptionServiceError);

          expect(mockService.unCancelSubscription).toHaveBeenCalledWith({
            subscriptionId: 'sub_123456789',
          });
          expect(mockService.unCancelSubscription).toHaveBeenCalledTimes(1);
          expect(mockService.getSubscriptions).not.toHaveBeenCalled();
        },
      );
    });

    it('should refresh benefits after uncancelling a Money Account Plus subscription', async () => {
      await withController(
        {
          state: {
            subscriptions: [
              {
                ...MOCK_MONEY_ACCOUNT_SUBSCRIPTION,
                status: SUBSCRIPTION_STATUSES.canceled,
              },
            ],
          },
        },
        async ({ controller, rootMessenger, mockService }) => {
          mockService.unCancelSubscription.mockResolvedValue(
            MOCK_MONEY_ACCOUNT_SUBSCRIPTION,
          );
          mockService.getSubscriptions.mockResolvedValue({
            customerId: 'cus_1',
            subscriptions: [MOCK_MONEY_ACCOUNT_SUBSCRIPTION],
            trialedProducts: [],
            productEntitlements: {},
          });
          mockService.getBenefits.mockResolvedValue(MOCK_BENEFITS_RESPONSE);

          await rootMessenger.call(
            'SubscriptionController:unCancelSubscription',
            {
              subscriptionId: MOCK_MONEY_ACCOUNT_SUBSCRIPTION.id,
            },
          );

          expect(controller.state.subscriptions).toStrictEqual([
            MOCK_MONEY_ACCOUNT_SUBSCRIPTION,
          ]);
          expect(controller.state.benefits).toStrictEqual(MOCK_BENEFITS_STATE);
          expect(mockService.getBenefits).toHaveBeenCalledTimes(1);
          expect(mockService.getSubscriptions).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('should keep the uncancelled Money Account Plus subscription when the benefits refresh fails', async () => {
      await withController(
        {
          state: {
            subscriptions: [
              {
                ...MOCK_MONEY_ACCOUNT_SUBSCRIPTION,
                status: SUBSCRIPTION_STATUSES.canceled,
              },
            ],
          },
        },
        async ({ controller, rootMessenger, mockService }) => {
          mockService.unCancelSubscription.mockResolvedValue(
            MOCK_MONEY_ACCOUNT_SUBSCRIPTION,
          );
          mockService.getSubscriptions.mockResolvedValue({
            customerId: 'cus_1',
            subscriptions: [MOCK_MONEY_ACCOUNT_SUBSCRIPTION],
            trialedProducts: [],
            productEntitlements: {},
          });
          mockService.getBenefits.mockRejectedValue(
            new SubscriptionServiceError('Failed to get benefits'),
          );

          expect(
            await rootMessenger.call(
              'SubscriptionController:unCancelSubscription',
              {
                subscriptionId: MOCK_MONEY_ACCOUNT_SUBSCRIPTION.id,
              },
            ),
          ).toBeUndefined();

          expect(controller.state.subscriptions).toStrictEqual([
            MOCK_MONEY_ACCOUNT_SUBSCRIPTION,
          ]);
          expect(controller.state.benefits).toBeUndefined();
          expect(mockService.getBenefits).toHaveBeenCalledTimes(1);
          expect(mockService.getSubscriptions).toHaveBeenCalledTimes(1);
        },
      );
    });
  });

  describe('startSubscriptionWithCard', () => {
    const MOCK_START_SUBSCRIPTION_RESPONSE = {
      checkoutSessionUrl: 'https://checkout.example.com/session/123',
    };

    it('should start shield subscription successfully when user is not subscribed', async () => {
      await withController(
        {
          state: {
            subscriptions: [],
            pricing: MOCK_PRICE_INFO_RESPONSE,
          },
        },
        async ({ rootMessenger, mockService }) => {
          mockService.getSubscriptions.mockResolvedValue(
            MOCK_EMPTY_GET_SUBSCRIPTIONS_RESPONSE,
          );
          mockService.startSubscriptionWithCard.mockResolvedValue(
            MOCK_START_SUBSCRIPTION_RESPONSE,
          );

          const result = await rootMessenger.call(
            'SubscriptionController:startSubscriptionWithCard',
            {
              products: [PRODUCT_TYPES.SHIELD],
              isTrialRequested: true,
              recurringInterval: RECURRING_INTERVALS.month,
            },
          );

          expect(result).toStrictEqual(MOCK_START_SUBSCRIPTION_RESPONSE);
          expect(mockService.startSubscriptionWithCard).toHaveBeenCalledWith({
            products: [PRODUCT_TYPES.SHIELD],
            isTrialRequested: true,
            recurringInterval: RECURRING_INTERVALS.month,
            isEligibleForRefund: false,
          });
        },
      );
    });

    it.each([
      SUBSCRIPTION_STATUSES.active,
      SUBSCRIPTION_STATUSES.awaitingFunds,
      SUBSCRIPTION_STATUSES.paused,
      SUBSCRIPTION_STATUSES.pastDue,
      SUBSCRIPTION_STATUSES.unpaid,
    ])(
      'rejects a %s subscription even after a canceled one for the same product',
      async (status) => {
        await withController(async ({ rootMessenger, mockService }) => {
          mockService.getSubscriptions.mockResolvedValue({
            customerId: 'cus_1',
            subscriptions: [
              {
                ...MOCK_SUBSCRIPTION,
                id: 'sub_old',
                status: SUBSCRIPTION_STATUSES.canceled,
              },
              { ...MOCK_SUBSCRIPTION, status },
            ],
            trialedProducts: [],
          });

          await expect(
            rootMessenger.call(
              'SubscriptionController:startSubscriptionWithCard',
              {
                products: [PRODUCT_TYPES.SHIELD],
                isTrialRequested: true,
                recurringInterval: RECURRING_INTERVALS.month,
              },
            ),
          ).rejects.toThrow(
            SubscriptionControllerErrorMessage.UserAlreadySubscribed,
          );

          // Verify the subscription service was not called
          expect(mockService.startSubscriptionWithCard).not.toHaveBeenCalled();
        });
      },
    );

    it('should handle subscription service errors during start subscription', async () => {
      await withController(
        {
          state: {
            subscriptions: [],
            pricing: MOCK_PRICE_INFO_RESPONSE,
          },
        },
        async ({ rootMessenger, mockService }) => {
          mockService.getSubscriptions.mockResolvedValue(
            MOCK_EMPTY_GET_SUBSCRIPTIONS_RESPONSE,
          );
          const errorMessage = 'Failed to start subscription';
          mockService.startSubscriptionWithCard.mockRejectedValue(
            new SubscriptionServiceError(errorMessage),
          );

          await expect(
            rootMessenger.call(
              'SubscriptionController:startSubscriptionWithCard',
              {
                products: [PRODUCT_TYPES.SHIELD],
                isTrialRequested: true,
                recurringInterval: RECURRING_INTERVALS.month,
              },
            ),
          ).rejects.toThrow(SubscriptionServiceError);

          expect(mockService.startSubscriptionWithCard).toHaveBeenCalledWith({
            products: [PRODUCT_TYPES.SHIELD],
            isTrialRequested: true,
            recurringInterval: RECURRING_INTERVALS.month,
            isEligibleForRefund: false,
          });
        },
      );
    });

    it('overwrites client-supplied isTrialRequested from pricing and trialedProducts', async () => {
      await withController(
        {
          state: {
            subscriptions: [],
            trialedProducts: [],
            pricing: MOCK_PRICE_INFO_RESPONSE,
          },
        },
        async ({ rootMessenger, mockService }) => {
          mockService.getSubscriptions.mockResolvedValue(
            MOCK_EMPTY_GET_SUBSCRIPTIONS_RESPONSE,
          );
          mockService.startSubscriptionWithCard.mockResolvedValue(
            MOCK_START_SUBSCRIPTION_RESPONSE,
          );

          await rootMessenger.call(
            'SubscriptionController:startSubscriptionWithCard',
            {
              products: [PRODUCT_TYPES.SHIELD],
              isTrialRequested: false,
              recurringInterval: RECURRING_INTERVALS.month,
            },
          );

          expect(mockService.startSubscriptionWithCard).toHaveBeenCalledWith({
            products: [PRODUCT_TYPES.SHIELD],
            isTrialRequested: true,
            recurringInterval: RECURRING_INTERVALS.month,
            isEligibleForRefund: false,
          });
        },
      );
    });

    it('does not request a Money Account Plus trial when the user is not authenticated with social login', async () => {
      await withController(
        {
          state: {
            subscriptions: [],
            trialedProducts: [],
            pricing: {
              products: [MOCK_MONEY_ACCOUNT_PRODUCT_PRICE_WITH_TRIAL],
              paymentMethods: [],
            },
          },
        },
        async ({ rootMessenger, mockService, mockGetIsUserAuthenticated }) => {
          mockGetIsUserAuthenticated.mockResolvedValue(false);
          mockService.getSubscriptions.mockResolvedValue(
            MOCK_EMPTY_GET_SUBSCRIPTIONS_RESPONSE,
          );
          mockService.startSubscriptionWithCard.mockResolvedValue(
            MOCK_START_SUBSCRIPTION_RESPONSE,
          );

          await rootMessenger.call(
            'SubscriptionController:startSubscriptionWithCard',
            {
              products: [PRODUCT_TYPES.MONEY_ACCOUNT_PLUS],
              isTrialRequested: true,
              recurringInterval: RECURRING_INTERVALS.month,
            },
          );

          expect(mockService.startSubscriptionWithCard).toHaveBeenCalledWith({
            products: [PRODUCT_TYPES.MONEY_ACCOUNT_PLUS],
            isTrialRequested: false,
            recurringInterval: RECURRING_INTERVALS.month,
            isEligibleForRefund: false,
          });
        },
      );
    });

    it('does not request a trial when the product has already been trialed', async () => {
      await withController(
        {
          state: {
            subscriptions: [],
            trialedProducts: [PRODUCT_TYPES.SHIELD],
            pricing: MOCK_PRICE_INFO_RESPONSE,
          },
        },
        async ({ rootMessenger, mockService }) => {
          mockService.getSubscriptions.mockResolvedValue({
            customerId: 'cus_1',
            subscriptions: [],
            trialedProducts: [PRODUCT_TYPES.SHIELD],
          });
          mockService.startSubscriptionWithCard.mockResolvedValue(
            MOCK_START_SUBSCRIPTION_RESPONSE,
          );

          await rootMessenger.call(
            'SubscriptionController:startSubscriptionWithCard',
            {
              products: [PRODUCT_TYPES.SHIELD],
              isTrialRequested: true,
              recurringInterval: RECURRING_INTERVALS.month,
            },
          );

          expect(mockService.startSubscriptionWithCard).toHaveBeenCalledWith({
            products: [PRODUCT_TYPES.SHIELD],
            isTrialRequested: false,
            recurringInterval: RECURRING_INTERVALS.month,
            isEligibleForRefund: false,
          });
        },
      );
    });

    it('does not request a trial when pricing has no trial period', async () => {
      await withController(
        {
          state: {
            subscriptions: [],
            trialedProducts: [],
            pricing: {
              products: [MOCK_MONEY_ACCOUNT_PRODUCT_PRICE],
              paymentMethods: [],
            },
          },
        },
        async ({ rootMessenger, mockService }) => {
          mockService.getSubscriptions.mockResolvedValue(
            MOCK_EMPTY_GET_SUBSCRIPTIONS_RESPONSE,
          );
          mockService.startSubscriptionWithCard.mockResolvedValue(
            MOCK_START_SUBSCRIPTION_RESPONSE,
          );

          await rootMessenger.call(
            'SubscriptionController:startSubscriptionWithCard',
            {
              products: [PRODUCT_TYPES.MONEY_ACCOUNT_PLUS],
              isTrialRequested: true,
              recurringInterval: RECURRING_INTERVALS.month,
            },
          );

          expect(mockService.startSubscriptionWithCard).toHaveBeenCalledWith({
            products: [PRODUCT_TYPES.MONEY_ACCOUNT_PLUS],
            isTrialRequested: false,
            recurringInterval: RECURRING_INTERVALS.month,
            isEligibleForRefund: false,
          });
        },
      );
    });

    it('does not request a trial when Shield pricing has trialPeriodDays of 0', async () => {
      await withController(
        {
          state: {
            subscriptions: [],
            trialedProducts: [],
            pricing: {
              products: [MOCK_PRODUCT_PRICE_WITHOUT_TRIAL],
              paymentMethods: [],
            },
          },
        },
        async ({ rootMessenger, mockService }) => {
          mockService.getSubscriptions.mockResolvedValue(
            MOCK_EMPTY_GET_SUBSCRIPTIONS_RESPONSE,
          );
          mockService.startSubscriptionWithCard.mockResolvedValue(
            MOCK_START_SUBSCRIPTION_RESPONSE,
          );

          await rootMessenger.call(
            'SubscriptionController:startSubscriptionWithCard',
            {
              products: [PRODUCT_TYPES.SHIELD],
              isTrialRequested: true,
              recurringInterval: RECURRING_INTERVALS.month,
            },
          );

          expect(mockService.startSubscriptionWithCard).toHaveBeenCalledWith({
            products: [PRODUCT_TYPES.SHIELD],
            isTrialRequested: false,
            recurringInterval: RECURRING_INTERVALS.month,
            isEligibleForRefund: false,
          });
        },
      );
    });

    it('throws when product pricing is not available', async () => {
      await withController(
        {
          state: {
            subscriptions: [],
          },
        },
        async ({ rootMessenger, mockService }) => {
          mockService.getSubscriptions.mockResolvedValue(
            MOCK_EMPTY_GET_SUBSCRIPTIONS_RESPONSE,
          );

          await expect(
            rootMessenger.call(
              'SubscriptionController:startSubscriptionWithCard',
              {
                products: [PRODUCT_TYPES.SHIELD],
                isTrialRequested: true,
                recurringInterval: RECURRING_INTERVALS.month,
              },
            ),
          ).rejects.toThrow(
            SubscriptionControllerErrorMessage.ProductPriceNotFound,
          );

          expect(mockService.startSubscriptionWithCard).not.toHaveBeenCalled();
        },
      );
    });

    it('does not request a trial when refreshed subscriptions show the product was already trialed', async () => {
      await withController(
        {
          state: {
            subscriptions: [],
            trialedProducts: [],
            pricing: MOCK_PRICE_INFO_RESPONSE,
          },
        },
        async ({ rootMessenger, mockService }) => {
          mockService.getSubscriptions.mockResolvedValue({
            customerId: 'cus_1',
            subscriptions: [],
            trialedProducts: [PRODUCT_TYPES.SHIELD],
          });
          mockService.startSubscriptionWithCard.mockResolvedValue(
            MOCK_START_SUBSCRIPTION_RESPONSE,
          );

          await rootMessenger.call(
            'SubscriptionController:startSubscriptionWithCard',
            {
              products: [PRODUCT_TYPES.SHIELD],
              isTrialRequested: true,
              recurringInterval: RECURRING_INTERVALS.month,
            },
          );

          expect(mockService.getSubscriptions).toHaveBeenCalledTimes(1);
          expect(mockService.startSubscriptionWithCard).toHaveBeenCalledWith({
            products: [PRODUCT_TYPES.SHIELD],
            isTrialRequested: false,
            recurringInterval: RECURRING_INTERVALS.month,
            isEligibleForRefund: false,
          });
        },
      );
    });

    it('requests a trial when refreshed subscriptions show the product has not been trialed', async () => {
      await withController(
        {
          state: {
            subscriptions: [],
            trialedProducts: [PRODUCT_TYPES.SHIELD],
            pricing: MOCK_PRICE_INFO_RESPONSE,
          },
        },
        async ({ rootMessenger, mockService }) => {
          mockService.getSubscriptions.mockResolvedValue({
            customerId: 'cus_1',
            subscriptions: [],
            trialedProducts: [],
          });
          mockService.startSubscriptionWithCard.mockResolvedValue(
            MOCK_START_SUBSCRIPTION_RESPONSE,
          );

          await rootMessenger.call(
            'SubscriptionController:startSubscriptionWithCard',
            {
              products: [PRODUCT_TYPES.SHIELD],
              isTrialRequested: false,
              recurringInterval: RECURRING_INTERVALS.month,
            },
          );

          expect(mockService.getSubscriptions).toHaveBeenCalledTimes(1);
          expect(mockService.startSubscriptionWithCard).toHaveBeenCalledWith({
            products: [PRODUCT_TYPES.SHIELD],
            isTrialRequested: true,
            recurringInterval: RECURRING_INTERVALS.month,
            isEligibleForRefund: false,
          });
        },
      );
    });

    it.each([
      ['DE', true],
      ['NO', true],
      ['US', false],
      ['GB', false],
      [null, false],
    ] as const)(
      'sets isEligibleForRefund from geolocation country %s',
      async (country, isEligibleForRefund) => {
        await withController(
          {
            state: {
              subscriptions: [],
              pricing: MOCK_PRICE_INFO_RESPONSE,
            },
          },
          async ({ rootMessenger, mockService, mockGetGeolocationData }) => {
            mockService.getSubscriptions.mockResolvedValue(
              MOCK_EMPTY_GET_SUBSCRIPTIONS_RESPONSE,
            );
            mockService.startSubscriptionWithCard.mockResolvedValue(
              MOCK_START_SUBSCRIPTION_RESPONSE,
            );
            mockGetGeolocationData.mockResolvedValue({
              country,
              region: null,
              timezone: null,
            });

            await rootMessenger.call(
              'SubscriptionController:startSubscriptionWithCard',
              {
                products: [PRODUCT_TYPES.SHIELD],
                isTrialRequested: true,
                recurringInterval: RECURRING_INTERVALS.month,
              },
            );

            expect(mockGetGeolocationData).toHaveBeenCalledTimes(1);
            expect(mockService.startSubscriptionWithCard).toHaveBeenCalledWith(
              expect.objectContaining({ isEligibleForRefund }),
            );
          },
        );
      },
    );

    it('continues with isEligibleForRefund false when geolocation lookup fails', async () => {
      await withController(
        {
          state: {
            subscriptions: [],
            pricing: MOCK_PRICE_INFO_RESPONSE,
          },
        },
        async ({ rootMessenger, mockService, mockGetGeolocationData }) => {
          mockService.getSubscriptions.mockResolvedValue(
            MOCK_EMPTY_GET_SUBSCRIPTIONS_RESPONSE,
          );
          mockService.startSubscriptionWithCard.mockResolvedValue(
            MOCK_START_SUBSCRIPTION_RESPONSE,
          );
          mockGetGeolocationData.mockRejectedValue(
            new Error('geolocation unavailable'),
          );

          await rootMessenger.call(
            'SubscriptionController:startSubscriptionWithCard',
            {
              products: [PRODUCT_TYPES.SHIELD],
              isTrialRequested: true,
              recurringInterval: RECURRING_INTERVALS.month,
            },
          );

          expect(mockService.startSubscriptionWithCard).toHaveBeenCalledWith(
            expect.objectContaining({ isEligibleForRefund: false }),
          );
        },
      );
    });

    it.each([true, false])(
      'sends caller-provided isEligibleForRefund %s and skips geolocation',
      async (isEligibleForRefund) => {
        await withController(
          {
            state: {
              subscriptions: [],
              pricing: MOCK_PRICE_INFO_RESPONSE,
            },
          },
          async ({ rootMessenger, mockService, mockGetGeolocationData }) => {
            mockService.getSubscriptions.mockResolvedValue(
              MOCK_EMPTY_GET_SUBSCRIPTIONS_RESPONSE,
            );
            mockService.startSubscriptionWithCard.mockResolvedValue(
              MOCK_START_SUBSCRIPTION_RESPONSE,
            );

            await rootMessenger.call(
              'SubscriptionController:startSubscriptionWithCard',
              {
                products: [PRODUCT_TYPES.SHIELD],
                isTrialRequested: true,
                recurringInterval: RECURRING_INTERVALS.month,
                isEligibleForRefund,
              },
            );

            expect(mockGetGeolocationData).not.toHaveBeenCalled();
            expect(mockService.startSubscriptionWithCard).toHaveBeenCalledWith(
              expect.objectContaining({ isEligibleForRefund }),
            );
          },
        );
      },
    );
  });

  describe('startCryptoSubscription', () => {
    it.each([
      { statuses: [] },
      { statuses: [SUBSCRIPTION_STATUSES.canceled] },
      { statuses: [SUBSCRIPTION_STATUSES.incomplete] },
      { statuses: [SUBSCRIPTION_STATUSES.incompleteExpired] },
    ])(
      'starts crypto checkout with previous subscription statuses $statuses',
      async ({ statuses }) => {
        await withController(
          {
            state: {
              subscriptions: [],
              pricing: MOCK_PRICE_INFO_RESPONSE,
            },
          },
          async ({ rootMessenger, mockService }) => {
            const request: StartCryptoSubscriptionRequest = {
              products: [PRODUCT_TYPES.SHIELD],
              isTrialRequested: true,
              recurringInterval: RECURRING_INTERVALS.month,
              billingCycles: 3,
              chainId: '0x1',
              payerAddress: '0x0000000000000000000000000000000000000001',
              tokenSymbol: 'USDC',
              rawTransaction: '0xdeadbeef',
            };

            const response: StartCryptoSubscriptionResponse =
              MOCK_CRYPTO_SUBSCRIPTION;

            mockService.startSubscriptionWithCrypto.mockResolvedValue(response);
            mockService.getSubscriptions
              .mockResolvedValueOnce({
                ...MOCK_EMPTY_GET_SUBSCRIPTIONS_RESPONSE,
                subscriptions: statuses.map((status) => ({
                  ...MOCK_CRYPTO_SUBSCRIPTION,
                  status,
                })),
              })
              .mockResolvedValue(MOCK_GET_SUBSCRIPTIONS_RESPONSE);

            const result = await rootMessenger.call(
              'SubscriptionController:startSubscriptionWithCrypto',
              request,
            );

            expect(result).toStrictEqual(response);
            expect(
              mockService.startSubscriptionWithCrypto,
            ).toHaveBeenCalledWith({
              ...request,
              isEligibleForRefund: false,
            });
            expect(mockService.getSubscriptions).toHaveBeenCalledTimes(2);
            expect(mockService.getBenefits).not.toHaveBeenCalled();
          },
        );
      },
    );

    it('should throw error when products array is empty', async () => {
      await withController(async ({ rootMessenger, mockService }) => {
        await expect(
          rootMessenger.call(
            'SubscriptionController:startSubscriptionWithCrypto',
            {
              products: [],
              isTrialRequested: true,
              recurringInterval: RECURRING_INTERVALS.month,
              billingCycles: 3,
              chainId: '0x1',
              payerAddress: '0x0000000000000000000000000000000000000001',
              tokenSymbol: 'USDC',
              rawTransaction: '0xdeadbeef',
            },
          ),
        ).rejects.toThrow(
          SubscriptionControllerErrorMessage.SubscriptionProductsEmpty,
        );

        expect(mockService.startSubscriptionWithCrypto).not.toHaveBeenCalled();
        expect(mockService.getSubscriptions).not.toHaveBeenCalled();
      });
    });

    it('should fetch benefits once when starting another crypto subscription while Money Account Plus is active', async () => {
      await withController(
        {
          state: {
            subscriptions: [MOCK_MONEY_ACCOUNT_SUBSCRIPTION],
            pricing: MOCK_PRICE_INFO_RESPONSE,
          },
        },
        async ({ rootMessenger, mockService }) => {
          mockService.startSubscriptionWithCrypto.mockResolvedValue({
            subscriptionId: MOCK_SUBSCRIPTION.id,
            status: SUBSCRIPTION_STATUSES.active,
          });
          mockService.getSubscriptions
            .mockResolvedValueOnce({
              customerId: 'cus_1',
              subscriptions: [MOCK_MONEY_ACCOUNT_SUBSCRIPTION],
              trialedProducts: [],
            })
            .mockResolvedValue({
              customerId: 'cus_1',
              subscriptions: [
                MOCK_MONEY_ACCOUNT_SUBSCRIPTION,
                MOCK_SUBSCRIPTION,
              ],
              trialedProducts: [],
            });
          mockService.getBenefits.mockResolvedValue(MOCK_BENEFITS_RESPONSE);

          await rootMessenger.call(
            'SubscriptionController:startSubscriptionWithCrypto',
            {
              products: [PRODUCT_TYPES.SHIELD],
              isTrialRequested: false,
              recurringInterval: RECURRING_INTERVALS.month,
              billingCycles: 3,
              chainId: '0x1',
              payerAddress: '0x0000000000000000000000000000000000000001',
              tokenSymbol: 'USDC',
              rawTransaction: '0xdeadbeef',
            },
          );

          expect(mockService.getSubscriptions).toHaveBeenCalledTimes(2);
          expect(mockService.getBenefits).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('should refresh subscriptions after a successful Money Account crypto start', async () => {
      const moneyAccountSubscription: Subscription = {
        ...MOCK_SUBSCRIPTION,
        id: 'sub_money_account',
        products: [
          {
            name: PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
            currency: 'usd',
            unitAmount: 499,
            unitDecimals: 2,
          },
        ],
      };

      await withController(
        {
          state: {
            subscriptions: [],
            pricing: {
              products: [MOCK_MONEY_ACCOUNT_PRODUCT_PRICE],
              paymentMethods: [],
            },
          },
        },
        async ({ controller, rootMessenger, mockService }) => {
          const request: StartCryptoSubscriptionRequest = {
            products: [PRODUCT_TYPES.MONEY_ACCOUNT_PLUS],
            isTrialRequested: false,
            recurringInterval: RECURRING_INTERVALS.month,
            billingCycles: 12,
            chainId: '0x8f',
            payerAddress: '0x0000000000000000000000000000000000000001',
            tokenSymbol: 'pvmUSD',
            cryptoAuthMethod: 'delegation',
            delegationHash: '0xabc',
          };

          mockService.startSubscriptionWithCrypto.mockResolvedValue(
            MOCK_MONEY_ACCOUNT_SUBSCRIPTION,
          );
          mockService.getSubscriptions
            .mockResolvedValueOnce({
              subscriptions: [],
              trialedProducts: [],
            })
            .mockResolvedValue({
              customerId: 'cus_1',
              subscriptions: [moneyAccountSubscription],
              trialedProducts: [],
            });
          mockService.getBenefits.mockResolvedValue(MOCK_BENEFITS_RESPONSE);

          const triggerAccessTokenRefreshSpy = vi.spyOn(
            controller,
            'triggerAccessTokenRefresh',
          );

          await rootMessenger.call(
            'SubscriptionController:startSubscriptionWithCrypto',
            request,
          );

          expect(mockService.getSubscriptions).toHaveBeenCalledTimes(2);
          expect(mockService.getBenefits).toHaveBeenCalledTimes(1);
          expect(controller.state.benefits).toStrictEqual(MOCK_BENEFITS_STATE);
          expect(
            rootMessenger.call(
              'SubscriptionController:getSubscriptionByProduct',
              PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
            ),
          ).toStrictEqual(moneyAccountSubscription);
          expect(triggerAccessTokenRefreshSpy).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('should keep a successful Money Account crypto start when the benefits refresh fails', async () => {
      await withController(
        {
          state: {
            subscriptions: [],
            pricing: {
              products: [MOCK_MONEY_ACCOUNT_PRODUCT_PRICE],
              paymentMethods: [],
            },
          },
        },
        async ({ controller, rootMessenger, mockService }) => {
          mockService.startSubscriptionWithCrypto.mockResolvedValue({
            subscriptionId: MOCK_MONEY_ACCOUNT_SUBSCRIPTION.id,
            status: SUBSCRIPTION_STATUSES.active,
          });
          mockService.getSubscriptions
            .mockResolvedValueOnce(MOCK_EMPTY_GET_SUBSCRIPTIONS_RESPONSE)
            .mockResolvedValue({
              customerId: 'cus_1',
              subscriptions: [MOCK_MONEY_ACCOUNT_SUBSCRIPTION],
              trialedProducts: [],
            });
          mockService.getBenefits.mockRejectedValue(
            new SubscriptionServiceError('Failed to get benefits'),
          );

          expect(
            await rootMessenger.call(
              'SubscriptionController:startSubscriptionWithCrypto',
              {
                products: [PRODUCT_TYPES.MONEY_ACCOUNT_PLUS],
                isTrialRequested: false,
                recurringInterval: RECURRING_INTERVALS.month,
                billingCycles: 12,
                chainId: '0x8f',
                payerAddress: '0x0000000000000000000000000000000000000001',
                tokenSymbol: 'pvmUSD',
                cryptoAuthMethod: 'delegation',
                delegationHash: '0xabc',
              },
            ),
          ).toStrictEqual({
            subscriptionId: MOCK_MONEY_ACCOUNT_SUBSCRIPTION.id,
            status: SUBSCRIPTION_STATUSES.active,
          });

          expect(controller.state.subscriptions).toStrictEqual([
            MOCK_MONEY_ACCOUNT_SUBSCRIPTION,
          ]);
          expect(controller.state.benefits).toBeUndefined();
          expect(mockService.getBenefits).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('should not refresh subscriptions after a failed crypto start', async () => {
      await withController(
        {
          state: {
            subscriptions: [],
            pricing: {
              products: [MOCK_MONEY_ACCOUNT_PRODUCT_PRICE],
              paymentMethods: [],
            },
          },
        },
        async ({ rootMessenger, mockService }) => {
          mockService.getSubscriptions.mockResolvedValue(
            MOCK_EMPTY_GET_SUBSCRIPTIONS_RESPONSE,
          );
          mockService.startSubscriptionWithCrypto.mockRejectedValue(
            new SubscriptionServiceError('Failed to start crypto subscription'),
          );

          await expect(
            rootMessenger.call(
              'SubscriptionController:startSubscriptionWithCrypto',
              {
                products: [PRODUCT_TYPES.MONEY_ACCOUNT_PLUS],
                isTrialRequested: false,
                recurringInterval: RECURRING_INTERVALS.month,
                billingCycles: 12,
                chainId: '0x8f',
                payerAddress: '0x0000000000000000000000000000000000000001',
                tokenSymbol: 'pvmUSD',
                cryptoAuthMethod: 'delegation',
                delegationHash: '0xabc',
              },
            ),
          ).rejects.toThrow(SubscriptionServiceError);

          expect(mockService.getSubscriptions).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('overwrites client-supplied isTrialRequested from pricing and trialedProducts', async () => {
      await withController(
        {
          state: {
            subscriptions: [],
            trialedProducts: [],
            pricing: MOCK_PRICE_INFO_RESPONSE,
          },
        },
        async ({ rootMessenger, mockService }) => {
          mockService.startSubscriptionWithCrypto.mockResolvedValue(
            MOCK_CRYPTO_SUBSCRIPTION,
          );
          mockService.getSubscriptions
            .mockResolvedValueOnce(MOCK_EMPTY_GET_SUBSCRIPTIONS_RESPONSE)
            .mockResolvedValue(MOCK_GET_SUBSCRIPTIONS_RESPONSE);

          await rootMessenger.call(
            'SubscriptionController:startSubscriptionWithCrypto',
            {
              products: [PRODUCT_TYPES.SHIELD],
              isTrialRequested: false,
              recurringInterval: RECURRING_INTERVALS.month,
              billingCycles: 3,
              chainId: '0x1',
              payerAddress: '0x0000000000000000000000000000000000000001',
              tokenSymbol: 'USDC',
              rawTransaction: '0xdeadbeef',
            },
          );

          expect(mockService.startSubscriptionWithCrypto).toHaveBeenCalledWith(
            expect.objectContaining({
              isTrialRequested: true,
            }),
          );
        },
      );
    });

    it('does not request a Money Account Plus trial when the user is not authenticated with social login', async () => {
      await withController(
        {
          state: {
            subscriptions: [],
            trialedProducts: [],
            pricing: {
              products: [MOCK_MONEY_ACCOUNT_PRODUCT_PRICE_WITH_TRIAL],
              paymentMethods: [],
            },
          },
        },
        async ({ rootMessenger, mockService, mockGetIsUserAuthenticated }) => {
          mockGetIsUserAuthenticated.mockResolvedValue(false);
          mockService.startSubscriptionWithCrypto.mockResolvedValue(
            MOCK_MONEY_ACCOUNT_SUBSCRIPTION,
          );
          mockService.getSubscriptions.mockResolvedValue(
            MOCK_EMPTY_GET_SUBSCRIPTIONS_RESPONSE,
          );

          await rootMessenger.call(
            'SubscriptionController:startSubscriptionWithCrypto',
            {
              products: [PRODUCT_TYPES.MONEY_ACCOUNT_PLUS],
              isTrialRequested: true,
              recurringInterval: RECURRING_INTERVALS.month,
              billingCycles: 12,
              chainId: '0x8f',
              payerAddress: '0x0000000000000000000000000000000000000001',
              tokenSymbol: 'pvmUSD',
              cryptoAuthMethod: 'delegation',
              delegationHash: '0xabc',
            },
          );

          expect(mockService.startSubscriptionWithCrypto).toHaveBeenCalledWith(
            expect.objectContaining({
              isTrialRequested: false,
            }),
          );
        },
      );
    });

    it('requests a Money Account Plus trial when the user is authenticated with social login', async () => {
      await withController(
        {
          state: {
            subscriptions: [],
            trialedProducts: [],
            pricing: {
              products: [MOCK_MONEY_ACCOUNT_PRODUCT_PRICE_WITH_TRIAL],
              paymentMethods: [],
            },
          },
        },
        async ({ rootMessenger, mockService, mockGetIsUserAuthenticated }) => {
          mockGetIsUserAuthenticated.mockResolvedValue(true);
          mockService.startSubscriptionWithCrypto.mockResolvedValue(
            MOCK_MONEY_ACCOUNT_SUBSCRIPTION,
          );
          mockService.getSubscriptions.mockResolvedValue(
            MOCK_EMPTY_GET_SUBSCRIPTIONS_RESPONSE,
          );

          await rootMessenger.call(
            'SubscriptionController:startSubscriptionWithCrypto',
            {
              products: [PRODUCT_TYPES.MONEY_ACCOUNT_PLUS],
              isTrialRequested: false,
              recurringInterval: RECURRING_INTERVALS.month,
              billingCycles: 12,
              chainId: '0x8f',
              payerAddress: '0x0000000000000000000000000000000000000001',
              tokenSymbol: 'pvmUSD',
              cryptoAuthMethod: 'delegation',
              delegationHash: '0xabc',
            },
          );

          expect(mockGetIsUserAuthenticated).toHaveBeenCalledTimes(1);
          expect(mockService.startSubscriptionWithCrypto).toHaveBeenCalledWith(
            expect.objectContaining({
              isTrialRequested: true,
            }),
          );
        },
      );
    });

    it('does not request a Money Account Plus trial when the product was already trialed, without checking social login', async () => {
      await withController(
        {
          state: {
            subscriptions: [],
            trialedProducts: [PRODUCT_TYPES.MONEY_ACCOUNT_PLUS],
            pricing: {
              products: [MOCK_MONEY_ACCOUNT_PRODUCT_PRICE_WITH_TRIAL],
              paymentMethods: [],
            },
          },
        },
        async ({ rootMessenger, mockService, mockGetIsUserAuthenticated }) => {
          mockGetIsUserAuthenticated.mockResolvedValue(true);
          mockService.startSubscriptionWithCrypto.mockResolvedValue(
            MOCK_MONEY_ACCOUNT_SUBSCRIPTION,
          );
          mockService.getSubscriptions.mockResolvedValue({
            customerId: 'cus_1',
            subscriptions: [],
            trialedProducts: [PRODUCT_TYPES.MONEY_ACCOUNT_PLUS],
          });

          await rootMessenger.call(
            'SubscriptionController:startSubscriptionWithCrypto',
            {
              products: [PRODUCT_TYPES.MONEY_ACCOUNT_PLUS],
              isTrialRequested: true,
              recurringInterval: RECURRING_INTERVALS.month,
              billingCycles: 12,
              chainId: '0x8f',
              payerAddress: '0x0000000000000000000000000000000000000001',
              tokenSymbol: 'pvmUSD',
              cryptoAuthMethod: 'delegation',
              delegationHash: '0xabc',
            },
          );

          expect(mockGetIsUserAuthenticated).not.toHaveBeenCalled();
          expect(mockService.startSubscriptionWithCrypto).toHaveBeenCalledWith(
            expect.objectContaining({
              isTrialRequested: false,
            }),
          );
        },
      );
    });

    it('still requests a Shield trial when the user is not authenticated with social login', async () => {
      await withController(
        {
          state: {
            subscriptions: [],
            trialedProducts: [],
            pricing: MOCK_PRICE_INFO_RESPONSE,
          },
        },
        async ({ rootMessenger, mockService, mockGetIsUserAuthenticated }) => {
          mockGetIsUserAuthenticated.mockResolvedValue(false);
          mockService.startSubscriptionWithCrypto.mockResolvedValue(
            MOCK_CRYPTO_SUBSCRIPTION,
          );
          mockService.getSubscriptions
            .mockResolvedValueOnce(MOCK_EMPTY_GET_SUBSCRIPTIONS_RESPONSE)
            .mockResolvedValue(MOCK_GET_SUBSCRIPTIONS_RESPONSE);

          await rootMessenger.call(
            'SubscriptionController:startSubscriptionWithCrypto',
            {
              products: [PRODUCT_TYPES.SHIELD],
              isTrialRequested: false,
              recurringInterval: RECURRING_INTERVALS.month,
              billingCycles: 3,
              chainId: '0x1',
              payerAddress: '0x0000000000000000000000000000000000000001',
              tokenSymbol: 'USDC',
              rawTransaction: '0xdeadbeef',
            },
          );

          expect(mockGetIsUserAuthenticated).not.toHaveBeenCalled();
          expect(mockService.startSubscriptionWithCrypto).toHaveBeenCalledWith(
            expect.objectContaining({
              isTrialRequested: true,
            }),
          );
        },
      );
    });

    it('rejects changed trial eligibility when the caller requires an exact match', async () => {
      await withController(
        {
          state: {
            subscriptions: [],
            trialedProducts: [],
            pricing: MOCK_PRICE_INFO_RESPONSE,
          },
        },
        async ({ rootMessenger, mockService }) => {
          mockService.getSubscriptions.mockResolvedValue(
            MOCK_EMPTY_GET_SUBSCRIPTIONS_RESPONSE,
          );

          await expect(
            rootMessenger.call(
              'SubscriptionController:startSubscriptionWithCrypto',
              {
                products: [PRODUCT_TYPES.SHIELD],
                isTrialRequested: false,
                assertTrialEligibility: true,
                recurringInterval: RECURRING_INTERVALS.month,
                billingCycles: 3,
                chainId: '0x1',
                payerAddress: '0x0000000000000000000000000000000000000001',
                tokenSymbol: 'USDC',
                rawTransaction: '0xdeadbeef',
              },
            ),
          ).rejects.toThrow(
            SubscriptionDelegationServiceErrorMessage.TrialEligibilityChanged,
          );
          expect(
            mockService.startSubscriptionWithCrypto,
          ).not.toHaveBeenCalled();
        },
      );
    });

    it('does not request a trial when the product has already been trialed', async () => {
      await withController(
        {
          state: {
            subscriptions: [],
            trialedProducts: [PRODUCT_TYPES.SHIELD],
            pricing: MOCK_PRICE_INFO_RESPONSE,
          },
        },
        async ({ rootMessenger, mockService }) => {
          mockService.startSubscriptionWithCrypto.mockResolvedValue(
            MOCK_CRYPTO_SUBSCRIPTION,
          );
          mockService.getSubscriptions
            .mockResolvedValueOnce({
              customerId: 'cus_1',
              subscriptions: [],
              trialedProducts: [PRODUCT_TYPES.SHIELD],
            })
            .mockResolvedValue(MOCK_GET_SUBSCRIPTIONS_RESPONSE);

          await rootMessenger.call(
            'SubscriptionController:startSubscriptionWithCrypto',
            {
              products: [PRODUCT_TYPES.SHIELD],
              isTrialRequested: true,
              recurringInterval: RECURRING_INTERVALS.month,
              billingCycles: 3,
              chainId: '0x1',
              payerAddress: '0x0000000000000000000000000000000000000001',
              tokenSymbol: 'USDC',
              rawTransaction: '0xdeadbeef',
            },
          );

          expect(mockService.startSubscriptionWithCrypto).toHaveBeenCalledWith(
            expect.objectContaining({
              isTrialRequested: false,
            }),
          );
        },
      );
    });

    it('does not request a trial when pricing has no trial period', async () => {
      await withController(
        {
          state: {
            subscriptions: [],
            trialedProducts: [],
            pricing: {
              products: [MOCK_MONEY_ACCOUNT_PRODUCT_PRICE],
              paymentMethods: [],
            },
          },
        },
        async ({ rootMessenger, mockService }) => {
          mockService.startSubscriptionWithCrypto.mockResolvedValue(
            MOCK_MONEY_ACCOUNT_SUBSCRIPTION,
          );
          mockService.getSubscriptions.mockResolvedValue({
            customerId: 'cus_1',
            subscriptions: [],
            trialedProducts: [],
          });

          await rootMessenger.call(
            'SubscriptionController:startSubscriptionWithCrypto',
            {
              products: [PRODUCT_TYPES.MONEY_ACCOUNT_PLUS],
              isTrialRequested: true,
              recurringInterval: RECURRING_INTERVALS.month,
              billingCycles: 12,
              chainId: '0x8f',
              payerAddress: '0x0000000000000000000000000000000000000001',
              tokenSymbol: 'pvmUSD',
              cryptoAuthMethod: 'delegation',
              delegationHash: '0xabc',
            },
          );

          expect(mockService.startSubscriptionWithCrypto).toHaveBeenCalledWith(
            expect.objectContaining({
              isTrialRequested: false,
            }),
          );
        },
      );
    });

    it('does not request a trial when Shield pricing has trialPeriodDays of 0', async () => {
      await withController(
        {
          state: {
            subscriptions: [],
            trialedProducts: [],
            pricing: {
              products: [MOCK_PRODUCT_PRICE_WITHOUT_TRIAL],
              paymentMethods: [],
            },
          },
        },
        async ({ rootMessenger, mockService }) => {
          mockService.startSubscriptionWithCrypto.mockResolvedValue(
            MOCK_CRYPTO_SUBSCRIPTION,
          );
          mockService.getSubscriptions
            .mockResolvedValueOnce(MOCK_EMPTY_GET_SUBSCRIPTIONS_RESPONSE)
            .mockResolvedValue(MOCK_GET_SUBSCRIPTIONS_RESPONSE);

          await rootMessenger.call(
            'SubscriptionController:startSubscriptionWithCrypto',
            {
              products: [PRODUCT_TYPES.SHIELD],
              isTrialRequested: true,
              recurringInterval: RECURRING_INTERVALS.month,
              billingCycles: 3,
              chainId: '0x1',
              payerAddress: '0x0000000000000000000000000000000000000001',
              tokenSymbol: 'USDC',
              rawTransaction: '0xdeadbeef',
            },
          );

          expect(mockService.startSubscriptionWithCrypto).toHaveBeenCalledWith(
            expect.objectContaining({
              isTrialRequested: false,
            }),
          );
        },
      );
    });

    it('does not request a trial when refreshed subscriptions show the product was already trialed', async () => {
      await withController(
        {
          state: {
            subscriptions: [],
            trialedProducts: [],
            pricing: MOCK_PRICE_INFO_RESPONSE,
          },
        },
        async ({ rootMessenger, mockService }) => {
          mockService.startSubscriptionWithCrypto.mockResolvedValue(
            MOCK_CRYPTO_SUBSCRIPTION,
          );
          mockService.getSubscriptions
            .mockResolvedValueOnce({
              customerId: 'cus_1',
              subscriptions: [],
              trialedProducts: [PRODUCT_TYPES.SHIELD],
            })
            .mockResolvedValue(MOCK_GET_SUBSCRIPTIONS_RESPONSE);

          await rootMessenger.call(
            'SubscriptionController:startSubscriptionWithCrypto',
            {
              products: [PRODUCT_TYPES.SHIELD],
              isTrialRequested: true,
              recurringInterval: RECURRING_INTERVALS.month,
              billingCycles: 3,
              chainId: '0x1',
              payerAddress: '0x0000000000000000000000000000000000000001',
              tokenSymbol: 'USDC',
              rawTransaction: '0xdeadbeef',
            },
          );

          expect(mockService.getSubscriptions).toHaveBeenCalled();
          expect(mockService.startSubscriptionWithCrypto).toHaveBeenCalledWith(
            expect.objectContaining({
              isTrialRequested: false,
            }),
          );
        },
      );
    });

    it('requests a trial when refreshed subscriptions show the product has not been trialed', async () => {
      await withController(
        {
          state: {
            subscriptions: [],
            trialedProducts: [PRODUCT_TYPES.SHIELD],
            pricing: MOCK_PRICE_INFO_RESPONSE,
          },
        },
        async ({ rootMessenger, mockService }) => {
          mockService.startSubscriptionWithCrypto.mockResolvedValue(
            MOCK_CRYPTO_SUBSCRIPTION,
          );
          mockService.getSubscriptions
            .mockResolvedValueOnce({
              customerId: 'cus_1',
              subscriptions: [],
              trialedProducts: [],
            })
            .mockResolvedValue(MOCK_GET_SUBSCRIPTIONS_RESPONSE);

          await rootMessenger.call(
            'SubscriptionController:startSubscriptionWithCrypto',
            {
              products: [PRODUCT_TYPES.SHIELD],
              isTrialRequested: false,
              recurringInterval: RECURRING_INTERVALS.month,
              billingCycles: 3,
              chainId: '0x1',
              payerAddress: '0x0000000000000000000000000000000000000001',
              tokenSymbol: 'USDC',
              rawTransaction: '0xdeadbeef',
            },
          );

          expect(mockService.getSubscriptions).toHaveBeenCalled();
          expect(mockService.startSubscriptionWithCrypto).toHaveBeenCalledWith(
            expect.objectContaining({
              isTrialRequested: true,
            }),
          );
        },
      );
    });

    it('should start Money Account crypto subscription while Shield is active', async () => {
      await withController(
        {
          state: {
            subscriptions: [MOCK_SUBSCRIPTION],
            pricing: {
              products: [MOCK_MONEY_ACCOUNT_PRODUCT_PRICE],
              paymentMethods: [],
            },
          },
        },
        async ({ controller, rootMessenger, mockService }) => {
          mockService.startSubscriptionWithCrypto.mockResolvedValue(
            MOCK_MONEY_ACCOUNT_SUBSCRIPTION,
          );
          mockService.getSubscriptions
            .mockResolvedValueOnce({
              customerId: 'cus_1',
              subscriptions: [MOCK_SUBSCRIPTION],
              trialedProducts: [PRODUCT_TYPES.SHIELD],
            })
            .mockResolvedValue({
              customerId: 'cus_1',
              subscriptions: [
                MOCK_SUBSCRIPTION,
                MOCK_MONEY_ACCOUNT_SUBSCRIPTION,
              ],
              trialedProducts: [PRODUCT_TYPES.SHIELD],
            });

          await rootMessenger.call(
            'SubscriptionController:startSubscriptionWithCrypto',
            {
              products: [PRODUCT_TYPES.MONEY_ACCOUNT_PLUS],
              isTrialRequested: false,
              recurringInterval: RECURRING_INTERVALS.month,
              billingCycles: 12,
              chainId: '0x8f',
              payerAddress: '0x0000000000000000000000000000000000000001',
              tokenSymbol: 'pvmUSD',
              cryptoAuthMethod: 'delegation',
              delegationHash: '0xabc',
            },
          );

          expect(mockService.startSubscriptionWithCrypto).toHaveBeenCalledWith(
            expect.objectContaining({
              products: [PRODUCT_TYPES.MONEY_ACCOUNT_PLUS],
              cryptoAuthMethod: 'delegation',
              isTrialRequested: false,
            }),
          );
          expect(controller.state.subscriptions).toHaveLength(2);
          expect(
            rootMessenger.call(
              'SubscriptionController:getSubscriptionByProduct',
              PRODUCT_TYPES.SHIELD,
            ),
          ).toStrictEqual(MOCK_SUBSCRIPTION);
          expect(
            rootMessenger.call(
              'SubscriptionController:getSubscriptionByProduct',
              PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
            ),
          ).toStrictEqual(MOCK_MONEY_ACCOUNT_SUBSCRIPTION);
        },
      );
    });

    it.each([
      SUBSCRIPTION_STATUSES.active,
      SUBSCRIPTION_STATUSES.awaitingFunds,
      SUBSCRIPTION_STATUSES.paused,
      SUBSCRIPTION_STATUSES.pastDue,
      SUBSCRIPTION_STATUSES.unpaid,
    ])(
      'rejects crypto start when the refreshed Money Account subscription is %s',
      async (status) => {
        await withController(
          {
            state: {
              subscriptions: [],
              pricing: {
                products: [MOCK_MONEY_ACCOUNT_PRODUCT_PRICE],
                paymentMethods: [],
              },
            },
          },
          async ({ rootMessenger, mockService }) => {
            mockService.getSubscriptions.mockResolvedValue({
              customerId: 'cus_1',
              subscriptions: [{ ...MOCK_MONEY_ACCOUNT_SUBSCRIPTION, status }],
              trialedProducts: [],
            });

            await expect(
              rootMessenger.call(
                'SubscriptionController:startSubscriptionWithCrypto',
                {
                  products: [PRODUCT_TYPES.MONEY_ACCOUNT_PLUS],
                  isTrialRequested: false,
                  recurringInterval: RECURRING_INTERVALS.month,
                  billingCycles: 12,
                  chainId: '0x8f',
                  payerAddress: '0x0000000000000000000000000000000000000001',
                  tokenSymbol: 'pvmUSD',
                  cryptoAuthMethod: 'delegation',
                  delegationHash: '0xabc',
                },
              ),
            ).rejects.toThrow(
              SubscriptionControllerErrorMessage.UserAlreadySubscribed,
            );

            expect(
              mockService.startSubscriptionWithCrypto,
            ).not.toHaveBeenCalled();
          },
        );
      },
    );

    it('throws when product pricing is not available', async () => {
      await withController(
        {
          state: {
            subscriptions: [],
          },
        },
        async ({ rootMessenger, mockService }) => {
          mockService.getSubscriptions.mockResolvedValue(
            MOCK_EMPTY_GET_SUBSCRIPTIONS_RESPONSE,
          );

          await expect(
            rootMessenger.call(
              'SubscriptionController:startSubscriptionWithCrypto',
              {
                products: [PRODUCT_TYPES.MONEY_ACCOUNT_PLUS],
                isTrialRequested: false,
                recurringInterval: RECURRING_INTERVALS.month,
                billingCycles: 12,
                chainId: '0x8f',
                payerAddress: '0x0000000000000000000000000000000000000001',
                tokenSymbol: 'pvmUSD',
                cryptoAuthMethod: 'delegation',
                delegationHash: '0xabc',
              },
            ),
          ).rejects.toThrow(
            SubscriptionControllerErrorMessage.ProductPriceNotFound,
          );

          expect(
            mockService.startSubscriptionWithCrypto,
          ).not.toHaveBeenCalled();
        },
      );
    });

    it.each([
      ['DE', true],
      ['NO', true],
      ['US', false],
      ['GB', false],
      [null, false],
    ] as const)(
      'sets isEligibleForRefund from geolocation country %s',
      async (country, isEligibleForRefund) => {
        await withController(
          {
            state: {
              subscriptions: [],
              pricing: MOCK_PRICE_INFO_RESPONSE,
            },
          },
          async ({ rootMessenger, mockService, mockGetGeolocationData }) => {
            mockService.getSubscriptions
              .mockResolvedValueOnce(MOCK_EMPTY_GET_SUBSCRIPTIONS_RESPONSE)
              .mockResolvedValue(MOCK_GET_SUBSCRIPTIONS_RESPONSE);
            mockService.startSubscriptionWithCrypto.mockResolvedValue(
              MOCK_CRYPTO_SUBSCRIPTION,
            );
            mockGetGeolocationData.mockResolvedValue({
              country,
              region: null,
              timezone: null,
            });

            await rootMessenger.call(
              'SubscriptionController:startSubscriptionWithCrypto',
              {
                products: [PRODUCT_TYPES.SHIELD],
                isTrialRequested: true,
                recurringInterval: RECURRING_INTERVALS.month,
                billingCycles: 3,
                chainId: '0x1',
                payerAddress: '0x0000000000000000000000000000000000000001',
                tokenSymbol: 'USDC',
                rawTransaction: '0xdeadbeef',
              },
            );

            expect(mockGetGeolocationData).toHaveBeenCalledTimes(1);
            expect(
              mockService.startSubscriptionWithCrypto,
            ).toHaveBeenCalledWith(
              expect.objectContaining({ isEligibleForRefund }),
            );
          },
        );
      },
    );

    it('continues with isEligibleForRefund false when geolocation lookup fails', async () => {
      await withController(
        {
          state: {
            subscriptions: [],
            pricing: MOCK_PRICE_INFO_RESPONSE,
          },
        },
        async ({ rootMessenger, mockService, mockGetGeolocationData }) => {
          mockService.getSubscriptions
            .mockResolvedValueOnce(MOCK_EMPTY_GET_SUBSCRIPTIONS_RESPONSE)
            .mockResolvedValue(MOCK_GET_SUBSCRIPTIONS_RESPONSE);
          mockService.startSubscriptionWithCrypto.mockResolvedValue(
            MOCK_CRYPTO_SUBSCRIPTION,
          );
          mockGetGeolocationData.mockRejectedValue(
            new Error('geolocation unavailable'),
          );

          await rootMessenger.call(
            'SubscriptionController:startSubscriptionWithCrypto',
            {
              products: [PRODUCT_TYPES.SHIELD],
              isTrialRequested: true,
              recurringInterval: RECURRING_INTERVALS.month,
              billingCycles: 3,
              chainId: '0x1',
              payerAddress: '0x0000000000000000000000000000000000000001',
              tokenSymbol: 'USDC',
              rawTransaction: '0xdeadbeef',
            },
          );

          expect(mockService.startSubscriptionWithCrypto).toHaveBeenCalledWith(
            expect.objectContaining({ isEligibleForRefund: false }),
          );
        },
      );
    });

    it.each([true, false])(
      'sends caller-provided isEligibleForRefund %s and skips geolocation',
      async (isEligibleForRefund) => {
        await withController(
          {
            state: {
              subscriptions: [],
              pricing: MOCK_PRICE_INFO_RESPONSE,
            },
          },
          async ({ rootMessenger, mockService, mockGetGeolocationData }) => {
            mockService.getSubscriptions
              .mockResolvedValueOnce(MOCK_EMPTY_GET_SUBSCRIPTIONS_RESPONSE)
              .mockResolvedValue(MOCK_GET_SUBSCRIPTIONS_RESPONSE);
            mockService.startSubscriptionWithCrypto.mockResolvedValue(
              MOCK_CRYPTO_SUBSCRIPTION,
            );

            await rootMessenger.call(
              'SubscriptionController:startSubscriptionWithCrypto',
              {
                products: [PRODUCT_TYPES.SHIELD],
                isTrialRequested: true,
                recurringInterval: RECURRING_INTERVALS.month,
                billingCycles: 3,
                chainId: '0x1',
                payerAddress: '0x0000000000000000000000000000000000000001',
                tokenSymbol: 'USDC',
                rawTransaction: '0xdeadbeef',
                isEligibleForRefund,
              },
            );

            expect(mockGetGeolocationData).not.toHaveBeenCalled();
            expect(
              mockService.startSubscriptionWithCrypto,
            ).toHaveBeenCalledWith(
              expect.objectContaining({ isEligibleForRefund }),
            );
          },
        );
      },
    );
  });

  describe('startPolling', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('should call getSubscriptions with the correct interval', async () => {
      await withController(async ({ controller }) => {
        const getSubscriptionsSpy = vi.spyOn(controller, 'getSubscriptions');
        controller.startPolling({});
        await vi.advanceTimersByTimeAsync(0);
        expect(getSubscriptionsSpy).toHaveBeenCalledTimes(1);
      });
    });

    it('should call `triggerAccessTokenRefresh` when the state changes', async () => {
      await withController(async ({ controller, mockService }) => {
        mockService.getSubscriptions.mockResolvedValue(
          MOCK_GET_SUBSCRIPTIONS_RESPONSE,
        );
        const triggerAccessTokenRefreshSpy = vi.spyOn(
          controller,
          'triggerAccessTokenRefresh',
        );
        controller.startPolling({});
        await vi.advanceTimersByTimeAsync(0);
        expect(triggerAccessTokenRefreshSpy).toHaveBeenCalledTimes(1);
      });
    });

    it('should refresh benefits when polling an active Money Account Plus subscription', async () => {
      await withController(
        {
          state: {
            subscriptions: [MOCK_MONEY_ACCOUNT_SUBSCRIPTION],
          },
        },
        async ({ controller, mockService }) => {
          mockService.getSubscriptions.mockResolvedValue({
            customerId: 'cus_1',
            subscriptions: [MOCK_MONEY_ACCOUNT_SUBSCRIPTION],
            trialedProducts: [],
          });
          mockService.getBenefits.mockResolvedValue(MOCK_BENEFITS_RESPONSE);

          controller.startPolling({});
          await vi.advanceTimersByTimeAsync(0);

          expect(controller.state.benefits).toStrictEqual(MOCK_BENEFITS_STATE);
          expect(mockService.getBenefits).toHaveBeenCalledTimes(1);
        },
      );
    });
  });

  describe('integration scenarios', () => {
    it('should handle complete subscription lifecycle with updated logic', async () => {
      await withController(
        async ({ controller, rootMessenger, mockService }) => {
          // 1. Initially no subscription
          expect(controller.state.subscriptions).toStrictEqual([]);

          // 2. Try to cancel subscription (should fail - user not subscribed)
          await expect(
            rootMessenger.call('SubscriptionController:cancelSubscription', {
              subscriptionId: 'sub_123456789',
            }),
          ).rejects.toThrow(
            SubscriptionControllerErrorMessage.UserNotSubscribed,
          );

          // 3. Fetch subscription
          mockService.getSubscriptions.mockResolvedValue({
            customerId: 'cus_1',
            subscriptions: [MOCK_SUBSCRIPTION],
            trialedProducts: [],
          });
          const subscriptions = await rootMessenger.call(
            'SubscriptionController:getSubscriptions',
          );

          expect(subscriptions).toStrictEqual([MOCK_SUBSCRIPTION]);
          expect(controller.state.subscriptions).toStrictEqual([
            MOCK_SUBSCRIPTION,
          ]);

          // 4. Now cancel should work (user is subscribed)
          mockService.cancelSubscription.mockResolvedValue(MOCK_SUBSCRIPTION);
          expect(
            await rootMessenger.call(
              'SubscriptionController:cancelSubscription',
              {
                subscriptionId: 'sub_123456789',
              },
            ),
          ).toBeUndefined();

          expect(mockService.cancelSubscription).toHaveBeenCalledWith({
            subscriptionId: 'sub_123456789',
          });
        },
      );
    });
  });

  describe('getPricing', () => {
    const mockPricingResponse: PricingResponse = {
      products: [],
      paymentMethods: [],
    };

    it('should return pricing response', async () => {
      await withController(async ({ rootMessenger, mockService }) => {
        mockService.getPricing.mockResolvedValue(mockPricingResponse);

        const result = await rootMessenger.call(
          'SubscriptionController:getPricing',
        );

        expect(result).toStrictEqual(mockPricingResponse);
      });
    });
  });

  describe('getCryptoApproveTransactionParams', () => {
    it('selects the erc20 approval payment method for the requested product', async () => {
      await withController(
        {
          state: {
            pricing: {
              products: [MOCK_PRODUCT_PRICE],
              paymentMethods: [
                {
                  type: PAYMENT_TYPES.byCrypto,
                  cryptoAuthMethod: 'delegation',
                  products: [PRODUCT_TYPES.MONEY_ACCOUNT_PLUS],
                  chains: [
                    {
                      chainId: '0x8f',
                      paymentAddress:
                        '0x00000000000000000000000000000000000000c0',
                      tokens: [],
                    },
                  ],
                },
                {
                  type: PAYMENT_TYPES.byCrypto,
                  cryptoAuthMethod: 'erc20_approval',
                  products: [PRODUCT_TYPES.SHIELD],
                  chains: MOCK_PRICING_PAYMENT_METHOD.chains,
                },
              ],
            },
          },
        },
        async ({ rootMessenger }) => {
          const result = rootMessenger.call(
            'SubscriptionController:getCryptoApproveTransactionParams',
            {
              chainId: '0x1',
              paymentTokenAddress: '0xtoken',
              productType: PRODUCT_TYPES.SHIELD,
              interval: RECURRING_INTERVALS.month,
            },
          );

          expect(result).toStrictEqual({
            approveAmount: '108000000000000000000',
            paymentAddress: '0x00000000000000000000000000000000000000a2',
            paymentTokenAddress: '0xtoken',
            chainId: '0x1',
          });
        },
      );
    });

    it('does not treat omitted products and cryptoAuthMethod as wildcards for Money Account', async () => {
      const shieldPaymentAddress = '0x00000000000000000000000000000000000000a2';
      const mapPaymentAddress = '0x00000000000000000000000000000000000000c0';
      const mapProductPrice: ProductPricing = {
        ...MOCK_PRODUCT_PRICE,
        name: PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
      };
      const [legacyShieldChain] = MOCK_PRICING_PAYMENT_METHOD.chains ?? [];

      await withController(
        {
          state: {
            pricing: {
              products: [MOCK_PRODUCT_PRICE, mapProductPrice],
              paymentMethods: [
                {
                  type: PAYMENT_TYPES.byCrypto,
                  chains: MOCK_PRICING_PAYMENT_METHOD.chains,
                },
                {
                  type: PAYMENT_TYPES.byCrypto,
                  cryptoAuthMethod: 'erc20_approval',
                  products: [PRODUCT_TYPES.MONEY_ACCOUNT_PLUS],
                  chains: [
                    {
                      chainId: '0x1',
                      paymentAddress: mapPaymentAddress,
                      tokens: legacyShieldChain.tokens,
                    },
                  ],
                },
              ],
            },
          },
        },
        async ({ rootMessenger }) => {
          const result = rootMessenger.call(
            'SubscriptionController:getCryptoApproveTransactionParams',
            {
              chainId: '0x1',
              paymentTokenAddress: '0xtoken',
              productType: PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
              interval: RECURRING_INTERVALS.month,
            },
          );

          expect(result.paymentAddress).toBe(mapPaymentAddress);
          expect(result.paymentAddress).not.toBe(shieldPaymentAddress);
        },
      );
    });

    it('does not return Shield spender for Money Account when pricing is legacy crypto-only', async () => {
      const mapProductPrice: ProductPricing = {
        ...MOCK_PRODUCT_PRICE,
        name: PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
      };

      await withController(
        {
          state: {
            pricing: {
              products: [MOCK_PRODUCT_PRICE, mapProductPrice],
              paymentMethods: [
                {
                  type: PAYMENT_TYPES.byCrypto,
                  chains: MOCK_PRICING_PAYMENT_METHOD.chains,
                },
              ],
            },
          },
        },
        async ({ rootMessenger }) => {
          expect(() =>
            rootMessenger.call(
              'SubscriptionController:getCryptoApproveTransactionParams',
              {
                chainId: '0x1',
                paymentTokenAddress: '0xtoken',
                productType: PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
                interval: RECURRING_INTERVALS.month,
              },
            ),
          ).toThrow('Chains payment info not found');
        },
      );
    });

    it('does not default omitted cryptoAuthMethod to erc20_approval when products is set', async () => {
      const mapProductPrice: ProductPricing = {
        ...MOCK_PRODUCT_PRICE,
        name: PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
      };
      const [legacyShieldChain] = MOCK_PRICING_PAYMENT_METHOD.chains ?? [];

      await withController(
        {
          state: {
            pricing: {
              products: [MOCK_PRODUCT_PRICE, mapProductPrice],
              paymentMethods: [
                {
                  type: PAYMENT_TYPES.byCrypto,
                  products: [PRODUCT_TYPES.MONEY_ACCOUNT_PLUS],
                  chains: [
                    {
                      chainId: '0x1',
                      paymentAddress:
                        '0x00000000000000000000000000000000000000c0',
                      tokens: legacyShieldChain.tokens,
                    },
                  ],
                },
              ],
            },
          },
        },
        async ({ rootMessenger }) => {
          expect(() =>
            rootMessenger.call(
              'SubscriptionController:getCryptoApproveTransactionParams',
              {
                chainId: '0x1',
                paymentTokenAddress: '0xtoken',
                productType: PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
                interval: RECURRING_INTERVALS.month,
              },
            ),
          ).toThrow('Chains payment info not found');
        },
      );
    });

    it('does not treat empty products as Shield', async () => {
      await withController(
        {
          state: {
            pricing: {
              products: [MOCK_PRODUCT_PRICE],
              paymentMethods: [
                {
                  type: PAYMENT_TYPES.byCrypto,
                  products: [],
                  chains: MOCK_PRICING_PAYMENT_METHOD.chains,
                },
              ],
            },
          },
        },
        async ({ rootMessenger }) => {
          expect(() =>
            rootMessenger.call(
              'SubscriptionController:getCryptoApproveTransactionParams',
              {
                chainId: '0x1',
                paymentTokenAddress: '0xtoken',
                productType: PRODUCT_TYPES.SHIELD,
                interval: RECURRING_INTERVALS.month,
              },
            ),
          ).toThrow('Chains payment info not found');
        },
      );
    });

    it('prefers an explicit Shield row over a leftover unscoped crypto row', async () => {
      const leftoverPaymentAddress =
        '0x00000000000000000000000000000000000000aa';
      const shieldPaymentAddress = '0x00000000000000000000000000000000000000a2';
      const [legacyShieldChain] = MOCK_PRICING_PAYMENT_METHOD.chains ?? [];

      await withController(
        {
          state: {
            pricing: {
              products: [MOCK_PRODUCT_PRICE],
              paymentMethods: [
                {
                  type: PAYMENT_TYPES.byCrypto,
                  chains: [
                    {
                      ...legacyShieldChain,
                      paymentAddress: leftoverPaymentAddress,
                    },
                  ],
                },
                {
                  type: PAYMENT_TYPES.byCrypto,
                  cryptoAuthMethod: 'erc20_approval',
                  products: [PRODUCT_TYPES.SHIELD],
                  chains: MOCK_PRICING_PAYMENT_METHOD.chains,
                },
              ],
            },
          },
        },
        async ({ rootMessenger }) => {
          const result = rootMessenger.call(
            'SubscriptionController:getCryptoApproveTransactionParams',
            {
              chainId: '0x1',
              paymentTokenAddress: '0xtoken',
              productType: PRODUCT_TYPES.SHIELD,
              interval: RECURRING_INTERVALS.month,
            },
          );

          expect(result.paymentAddress).toBe(shieldPaymentAddress);
          expect(result.paymentAddress).not.toBe(leftoverPaymentAddress);
        },
      );
    });

    it('throws when multiple equally specific crypto payment methods match', async () => {
      const [legacyShieldChain] = MOCK_PRICING_PAYMENT_METHOD.chains ?? [];

      await withController(
        {
          state: {
            pricing: {
              products: [MOCK_PRODUCT_PRICE],
              paymentMethods: [
                {
                  type: PAYMENT_TYPES.byCrypto,
                  cryptoAuthMethod: 'erc20_approval',
                  products: [PRODUCT_TYPES.SHIELD],
                  chains: MOCK_PRICING_PAYMENT_METHOD.chains,
                },
                {
                  type: PAYMENT_TYPES.byCrypto,
                  cryptoAuthMethod: 'erc20_approval',
                  products: [PRODUCT_TYPES.SHIELD],
                  chains: [
                    {
                      chainId: '0x1',
                      paymentAddress:
                        '0x00000000000000000000000000000000000000bb',
                      tokens: legacyShieldChain.tokens,
                    },
                  ],
                },
              ],
            },
          },
        },
        async ({ rootMessenger }) => {
          expect(() =>
            rootMessenger.call(
              'SubscriptionController:getCryptoApproveTransactionParams',
              {
                chainId: '0x1',
                paymentTokenAddress: '0xtoken',
                productType: PRODUCT_TYPES.SHIELD,
                interval: RECURRING_INTERVALS.month,
              },
            ),
          ).toThrow('Multiple matching crypto payment methods found');
        },
      );
    });

    it('returns transaction params for crypto approve transaction', async () => {
      await withController(
        {
          state: {
            pricing: MOCK_PRICE_INFO_RESPONSE,
          },
        },
        async ({ rootMessenger }) => {
          const result = rootMessenger.call(
            'SubscriptionController:getCryptoApproveTransactionParams',
            {
              chainId: '0x1',
              paymentTokenAddress: '0xtoken',
              productType: PRODUCT_TYPES.SHIELD,
              interval: RECURRING_INTERVALS.month,
            },
          );

          expect(result).toStrictEqual({
            approveAmount: '108000000000000000000',
            paymentAddress: '0x00000000000000000000000000000000000000a2',
            paymentTokenAddress: '0xtoken',
            chainId: '0x1',
          });
        },
      );
    });

    it('matches the payment token address case-insensitively', async () => {
      await withController(
        {
          state: {
            pricing: MOCK_PRICE_INFO_RESPONSE,
          },
        },
        async ({ controller }) => {
          const result = controller.getCryptoApproveTransactionParams({
            chainId: '0x1',
            paymentTokenAddress: '0xToKeN',
            productType: PRODUCT_TYPES.SHIELD,
            interval: RECURRING_INTERVALS.month,
          });

          expect(result).toStrictEqual({
            approveAmount: '108000000000000000000',
            paymentAddress: '0x00000000000000000000000000000000000000a2',
            paymentTokenAddress: '0xToKeN',
            chainId: '0x1',
          });
        },
      );
    });

    it('throws when pricing not found', async () => {
      await withController(async ({ rootMessenger }) => {
        expect(() =>
          rootMessenger.call(
            'SubscriptionController:getCryptoApproveTransactionParams',
            {
              chainId: '0x1',
              paymentTokenAddress: '0xtoken',
              productType: PRODUCT_TYPES.SHIELD,
              interval: RECURRING_INTERVALS.month,
            },
          ),
        ).toThrow('Subscription pricing not found');
      });
    });

    it('throws when product price not found', async () => {
      await withController(
        {
          state: {
            pricing: {
              products: [],
              paymentMethods: [],
            },
          },
        },
        async ({ rootMessenger }) => {
          expect(() =>
            rootMessenger.call(
              'SubscriptionController:getCryptoApproveTransactionParams',
              {
                chainId: '0x1',
                paymentTokenAddress: '0xtoken',
                productType: PRODUCT_TYPES.SHIELD,
                interval: RECURRING_INTERVALS.month,
              },
            ),
          ).toThrow('Product price not found');
        },
      );
    });

    it('throws when price not found for interval', async () => {
      await withController(
        {
          state: {
            pricing: {
              products: [
                {
                  name: PRODUCT_TYPES.SHIELD,
                  prices: [
                    {
                      interval: RECURRING_INTERVALS.year,
                      currency: 'usd',
                      unitAmount: 10,
                      unitDecimals: 18,
                      trialPeriodDays: 0,
                      minBillingCycles: 1,
                      minBillingCyclesForBalance: 1,
                    },
                  ],
                },
              ],
              paymentMethods: [],
            },
          },
        },
        async ({ rootMessenger }) => {
          expect(() =>
            rootMessenger.call(
              'SubscriptionController:getCryptoApproveTransactionParams',
              {
                chainId: '0x1',
                paymentTokenAddress: '0xtoken',
                productType: PRODUCT_TYPES.SHIELD,
                interval: RECURRING_INTERVALS.month,
              },
            ),
          ).toThrow('Price not found');
        },
      );
    });

    it('throws when chains payment info not found', async () => {
      await withController(
        {
          state: {
            pricing: {
              ...MOCK_PRICE_INFO_RESPONSE,
              paymentMethods: [
                {
                  type: PAYMENT_TYPES.byCard,
                },
              ],
            },
          },
        },
        async ({ rootMessenger }) => {
          expect(() =>
            rootMessenger.call(
              'SubscriptionController:getCryptoApproveTransactionParams',
              {
                chainId: '0x1',
                paymentTokenAddress: '0xtoken',
                productType: PRODUCT_TYPES.SHIELD,
                interval: RECURRING_INTERVALS.month,
              },
            ),
          ).toThrow('Chains payment info not found');
        },
      );
    });

    it('throws when invalid chain id', async () => {
      await withController(
        {
          state: {
            pricing: {
              ...MOCK_PRICE_INFO_RESPONSE,
              paymentMethods: [
                {
                  type: PAYMENT_TYPES.byCrypto,
                  chains: [
                    {
                      chainId: '0x2',
                      paymentAddress:
                        '0x00000000000000000000000000000000000000a2',
                      tokens: [],
                    },
                  ],
                },
              ],
            },
          },
        },
        async ({ rootMessenger }) => {
          expect(() =>
            rootMessenger.call(
              'SubscriptionController:getCryptoApproveTransactionParams',
              {
                chainId: '0x1',
                paymentTokenAddress: '0xtoken',
                productType: PRODUCT_TYPES.SHIELD,
                interval: RECURRING_INTERVALS.month,
              },
            ),
          ).toThrow('Invalid chain id');
        },
      );
    });

    it('throws when invalid token address', async () => {
      await withController(
        {
          state: {
            pricing: MOCK_PRICE_INFO_RESPONSE,
          },
        },
        async ({ rootMessenger }) => {
          expect(() =>
            rootMessenger.call(
              'SubscriptionController:getCryptoApproveTransactionParams',
              {
                chainId: '0x1',
                paymentTokenAddress: '0xtoken-invalid',
                productType: PRODUCT_TYPES.SHIELD,
                interval: RECURRING_INTERVALS.month,
              },
            ),
          ).toThrow('Invalid token address');
        },
      );
    });

    it('throws when conversion rate not found', async () => {
      await withController(
        {
          state: {
            pricing: {
              ...MOCK_PRICE_INFO_RESPONSE,
              paymentMethods: [
                {
                  type: PAYMENT_TYPES.byCrypto,
                  chains: [
                    {
                      chainId: '0x1',
                      paymentAddress:
                        '0x00000000000000000000000000000000000000a2',
                      tokens: [
                        {
                          address: '0xtoken',
                          decimals: 18,
                          symbol: 'USDT',
                          conversionRate: {} as { usd: string },
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          },
        },
        async ({ rootMessenger }) => {
          expect(() =>
            rootMessenger.call(
              'SubscriptionController:getCryptoApproveTransactionParams',
              {
                chainId: '0x1',
                paymentTokenAddress: '0xtoken',
                productType: PRODUCT_TYPES.SHIELD,
                interval: RECURRING_INTERVALS.month,
              },
            ),
          ).toThrow('Conversion rate not found');
        },
      );
    });
  });

  describe('getTokenMinimumBalanceAmount', () => {
    it('returns correct minimum balance amount for token', async () => {
      await withController(async ({ rootMessenger }) => {
        const [price] = MOCK_PRODUCT_PRICE.prices;
        const { chains } = MOCK_PRICING_PAYMENT_METHOD;
        if (!chains || chains.length === 0) {
          throw new Error('Mock chains not found');
        }
        const [tokenPaymentInfo] = chains[0].tokens;

        const result = rootMessenger.call(
          'SubscriptionController:getTokenMinimumBalanceAmount',
          price,
          tokenPaymentInfo,
        );

        expect(result).toBe('9000000000000000000');
      });
    });

    it('throws when conversion rate not found', async () => {
      await withController(async ({ rootMessenger }) => {
        const price = MOCK_PRODUCT_PRICE.prices[0];
        const tokenPaymentInfoWithoutRate = {
          address: '0xtoken' as const,
          decimals: 18,
          symbol: 'USDT',
          conversionRate: {} as { usd: string },
        };

        expect(() =>
          rootMessenger.call(
            'SubscriptionController:getTokenMinimumBalanceAmount',
            price,
            tokenPaymentInfoWithoutRate,
          ),
        ).toThrow('Conversion rate not found');
      });
    });
  });

  describe('triggerAuthTokenRefresh', () => {
    it('should trigger auth token refresh', async () => {
      await withController(async ({ rootMessenger, mockPerformSignOut }) => {
        rootMessenger.call('SubscriptionController:triggerAccessTokenRefresh');

        expect(mockPerformSignOut).toHaveBeenCalledWith();
      });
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
        ).toMatchInlineSnapshot(`
          {
            "trialedProducts": [],
          }
        `);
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
            "trialedProducts": [],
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
            "subscriptions": [],
            "trialedProducts": [],
          }
        `);
      });
    });

    it('persists Shield and Money Account product entitlements', async () => {
      await withController(
        {
          state: {
            productEntitlements: MOCK_PRODUCT_ENTITLEMENTS,
          },
        },
        ({ controller }) => {
          expect(
            deriveStateFromMetadata(
              controller.state,
              controller.metadata,
              'persist',
            ).productEntitlements,
          ).toStrictEqual(MOCK_PRODUCT_ENTITLEMENTS);
        },
      );
    });

    it('exposes expected state to UI', async () => {
      await withController(({ controller }) => {
        expect(
          deriveStateFromMetadata(
            controller.state,
            controller.metadata,
            'usedInUi',
          ),
        ).toMatchInlineSnapshot(`
          {
            "subscriptions": [],
            "trialedProducts": [],
          }
        `);
      });
    });

    it('persists benefits without including them in logs or debug snapshots', async () => {
      await withController(
        {
          state: {
            benefits: MOCK_BENEFITS_STATE,
          },
        },
        ({ controller }) => {
          expect(
            deriveStateFromMetadata(
              controller.state,
              controller.metadata,
              'persist',
            ).benefits,
          ).toStrictEqual(MOCK_BENEFITS_STATE);
          expect(
            deriveStateFromMetadata(
              controller.state,
              controller.metadata,
              'includeInStateLogs',
            ),
          ).not.toHaveProperty('benefits');
          expect(
            deriveStateFromMetadata(
              controller.state,
              controller.metadata,
              'includeInDebugSnapshot',
            ),
          ).not.toHaveProperty('benefits');
        },
      );
    });
  });

  describe('replacePaymentMethod', () => {
    const request = {
      subscriptionId: 'sub_123456789',
      type: 'crypto',
      crypto: {
        authMethod: CRYPTO_AUTH_METHODS.ERC20_APPROVAL,
        chainId: '0x1',
        payerAddress: '0x0000000000000000000000000000000000000001',
        tokenSymbol: 'USDC',
        rawTransaction: '0xdeadbeef',
        billingCycles: 3,
      },
    } as const;

    it('should keep the response when the subscription refresh returns stale data', async () => {
      const updatedSubscription = {
        ...MOCK_SUBSCRIPTION,
        status: SUBSCRIPTION_STATUSES.pastDue,
      };

      await withController(
        {
          state: {
            customerId: MOCK_GET_SUBSCRIPTIONS_RESPONSE.customerId,
            subscriptions: [MOCK_SUBSCRIPTION],
            lastSubscription: MOCK_SUBSCRIPTION,
          },
        },
        async ({ controller, rootMessenger, mockService }) => {
          mockService.replacePaymentMethod.mockResolvedValue(
            updatedSubscription,
          );
          mockService.getSubscriptions.mockResolvedValue({
            ...MOCK_GET_SUBSCRIPTIONS_RESPONSE,
            lastSubscription: MOCK_SUBSCRIPTION,
          });
          const refreshSpy = vi.spyOn(controller, 'triggerAccessTokenRefresh');

          const result = await rootMessenger.call(
            'SubscriptionController:replacePaymentMethod',
            request,
          );

          expect(mockService.replacePaymentMethod).toHaveBeenCalledWith(
            request,
          );
          expect(result).toStrictEqual(updatedSubscription);
          expect(controller.state.subscriptions).toStrictEqual([
            updatedSubscription,
          ]);
          expect(controller.state.lastSubscription).toStrictEqual(
            updatedSubscription,
          );
          expect(refreshSpy).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('keeps the replacement when the refresh lacks crypto payment details', async () => {
      const posted = {
        ...MOCK_CRYPTO_SUBSCRIPTION,
        id: request.subscriptionId,
      };
      await withController(
        { state: { subscriptions: [MOCK_SUBSCRIPTION] } },
        async ({ controller, rootMessenger, mockService }) => {
          mockService.replacePaymentMethod.mockResolvedValue(posted);
          mockService.getSubscriptions.mockResolvedValue({
            ...MOCK_GET_SUBSCRIPTIONS_RESPONSE,
            subscriptions: [
              { ...posted, paymentMethod: { type: PAYMENT_TYPES.byCrypto } },
            ],
          });

          await rootMessenger.call(
            'SubscriptionController:replacePaymentMethod',
            request,
          );

          expect(controller.state.subscriptions).toStrictEqual([posted]);
        },
      );
    });

    it('should keep the refreshed subscription when GET already reflects the new payment method', async () => {
      const postSubscription = {
        ...MOCK_SUBSCRIPTION,
        paymentMethod: {
          type: PAYMENT_TYPES.byCrypto,
          crypto: {
            payerAddress: request.crypto.payerAddress,
            chainId: request.crypto.chainId,
            tokenSymbol: request.crypto.tokenSymbol,
          },
        },
        lastInvoice: {
          id: 'in_123',
          status: INVOICE_PAYMENT_STATUSES.PROCESSING,
        },
      };
      const getSubscription = {
        ...postSubscription,
        lastInvoice: {
          id: 'in_123',
          status: INVOICE_PAYMENT_STATUSES.SUCCEEDED,
        },
      };

      await withController(
        {
          state: {
            customerId: MOCK_GET_SUBSCRIPTIONS_RESPONSE.customerId,
            subscriptions: [MOCK_SUBSCRIPTION],
          },
        },
        async ({ controller, rootMessenger, mockService }) => {
          mockService.replacePaymentMethod.mockResolvedValue(postSubscription);
          mockService.getSubscriptions.mockResolvedValue({
            ...MOCK_GET_SUBSCRIPTIONS_RESPONSE,
            subscriptions: [getSubscription],
          });
          const refreshSpy = vi.spyOn(controller, 'triggerAccessTokenRefresh');

          const result = await rootMessenger.call(
            'SubscriptionController:replacePaymentMethod',
            request,
          );

          expect(result).toStrictEqual(getSubscription);
          expect(controller.state.subscriptions).toStrictEqual([
            getSubscription,
          ]);
          expect(refreshSpy).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('should keep SUCCEEDED from the GET for a same-payer replacement of the same invoice', async () => {
      const previousSubscription = {
        ...MOCK_CRYPTO_SUBSCRIPTION,
        id: request.subscriptionId,
        status: SUBSCRIPTION_STATUSES.pastDue,
        lastInvoice: {
          id: 'in_123',
          status: INVOICE_PAYMENT_STATUSES.FAILED,
        },
      };
      const postSubscription = {
        ...previousSubscription,
        status: SUBSCRIPTION_STATUSES.paused,
        paymentMethod: {
          type: PAYMENT_TYPES.byCrypto,
          crypto: {
            payerAddress: request.crypto.payerAddress,
            chainId: request.crypto.chainId,
            tokenSymbol: request.crypto.tokenSymbol,
            error: 'insufficient_balance',
          },
        },
        lastInvoice: {
          id: 'in_123',
          status: INVOICE_PAYMENT_STATUSES.PROCESSING,
          errorCode: 'insufficient_balance',
        },
      };
      const getSubscription = {
        ...previousSubscription,
        status: SUBSCRIPTION_STATUSES.active,
        lastInvoice: {
          id: 'in_123',
          status: INVOICE_PAYMENT_STATUSES.SUCCEEDED,
        },
      };
      const expected = {
        ...postSubscription,
        status: SUBSCRIPTION_STATUSES.active,
        paymentMethod: getSubscription.paymentMethod,
        lastInvoice: getSubscription.lastInvoice,
      };

      await withController(
        {
          state: {
            customerId: MOCK_GET_SUBSCRIPTIONS_RESPONSE.customerId,
            subscriptions: [previousSubscription],
            lastSubscription: previousSubscription,
          },
        },
        async ({ controller, rootMessenger, mockService }) => {
          mockService.replacePaymentMethod.mockResolvedValue(postSubscription);
          mockService.getSubscriptions.mockResolvedValue({
            ...MOCK_GET_SUBSCRIPTIONS_RESPONSE,
            subscriptions: [getSubscription],
            lastSubscription: getSubscription,
          });

          const result = await rootMessenger.call(
            'SubscriptionController:replacePaymentMethod',
            request,
          );

          expect(result).toStrictEqual(expected);
          expect(controller.state.subscriptions).toStrictEqual([expected]);
          expect(controller.state.lastSubscription).toStrictEqual(expected);
        },
      );
    });

    it('should keep the response when the subscription refresh fails', async () => {
      const updatedSubscription = {
        ...MOCK_SUBSCRIPTION,
        status: SUBSCRIPTION_STATUSES.pastDue,
      };

      const otherSubscription = {
        ...MOCK_SUBSCRIPTION,
        id: 'sub_other',
      };

      await withController(
        {
          state: {
            subscriptions: [MOCK_SUBSCRIPTION, otherSubscription],
          },
        },
        async ({ controller, rootMessenger, mockService }) => {
          mockService.replacePaymentMethod.mockResolvedValue(
            updatedSubscription,
          );
          mockService.getSubscriptions.mockRejectedValue(
            new Error('refresh failed'),
          );
          const refreshSpy = vi.spyOn(controller, 'triggerAccessTokenRefresh');

          const result = await rootMessenger.call(
            'SubscriptionController:replacePaymentMethod',
            request,
          );

          expect(result).toStrictEqual(updatedSubscription);
          expect(controller.state.subscriptions).toStrictEqual([
            updatedSubscription,
            otherSubscription,
          ]);
          expect(refreshSpy).toHaveBeenCalledTimes(1);
        },
      );
    });

    const pausedSubscription = {
      ...MOCK_CRYPTO_SUBSCRIPTION,
      id: request.subscriptionId,
      status: SUBSCRIPTION_STATUSES.paused,
    };
    const otherSubscription = {
      ...MOCK_SUBSCRIPTION,
      id: 'sub_other',
    };
    const subscriptions = [pausedSubscription, otherSubscription];

    it.each([
      [
        'stale',
        'mockResolvedValue',
        {
          ...MOCK_GET_SUBSCRIPTIONS_RESPONSE,
          subscriptions,
          lastSubscription: pausedSubscription,
        },
      ],
      ['failed', 'mockRejectedValue', new Error('refresh failed')],
    ] as const)(
      'keeps the POST response for a same-method approval when the GET is %s',
      async (_refresh, mockGet, getResult) => {
        const updatedSubscription = {
          ...pausedSubscription,
          status: SUBSCRIPTION_STATUSES.provisional,
        };

        await withController(
          {
            state: {
              customerId: MOCK_GET_SUBSCRIPTIONS_RESPONSE.customerId,
              subscriptions,
              lastSubscription: pausedSubscription,
            },
          },
          async ({ controller, rootMessenger, mockService }) => {
            mockService.replacePaymentMethod.mockResolvedValue(
              updatedSubscription,
            );
            mockService.getSubscriptions[mockGet](getResult);
            const refreshSpy = vi.spyOn(
              controller,
              'triggerAccessTokenRefresh',
            );

            const result = await rootMessenger.call(
              'SubscriptionController:replacePaymentMethod',
              request,
            );

            expect(mockService.getSubscriptions).toHaveBeenCalledTimes(1);
            expect(result).toStrictEqual(updatedSubscription);
            expect(controller.state.subscriptions).toStrictEqual([
              updatedSubscription,
              otherSubscription,
            ]);
            expect(controller.state.lastSubscription).toStrictEqual(
              updatedSubscription,
            );
            expect(refreshSpy).toHaveBeenCalledTimes(1);
          },
        );
      },
    );

    it('should propagate service errors without refreshing', async () => {
      await withController(
        async ({ controller, rootMessenger, mockService }) => {
          mockService.replacePaymentMethod.mockRejectedValue(new Error('boom'));
          const refreshSpy = vi.spyOn(controller, 'triggerAccessTokenRefresh');

          await expect(
            rootMessenger.call(
              'SubscriptionController:replacePaymentMethod',
              request,
            ),
          ).rejects.toThrow('boom');
          expect(mockService.getSubscriptions).not.toHaveBeenCalled();
          expect(refreshSpy).not.toHaveBeenCalled();
        },
      );
    });
  });

  describe('updatePaymentMethod', () => {
    it('should update card payment method successfully', async () => {
      await withController(async ({ rootMessenger, mockService }) => {
        const redirectUrl = 'https://redirect.com';
        mockService.updatePaymentMethodCard.mockResolvedValue({
          redirectUrl,
        });
        mockService.getSubscriptions.mockResolvedValue(
          MOCK_GET_SUBSCRIPTIONS_RESPONSE,
        );

        const result = await rootMessenger.call(
          'SubscriptionController:updatePaymentMethod',
          {
            subscriptionId: 'sub_123456789',
            paymentType: PAYMENT_TYPES.byCard,
            recurringInterval: RECURRING_INTERVALS.month,
          },
        );

        expect(mockService.updatePaymentMethodCard).toHaveBeenCalledWith({
          subscriptionId: 'sub_123456789',
          recurringInterval: RECURRING_INTERVALS.month,
        });
        expect(result).toStrictEqual({ redirectUrl });
      });
    });

    it('should update crypto payment method successfully', async () => {
      await withController(
        async ({ controller, rootMessenger, mockService }) => {
          mockService.updatePaymentMethodCrypto.mockResolvedValue(undefined);
          mockService.getSubscriptions.mockResolvedValue(
            MOCK_GET_SUBSCRIPTIONS_RESPONSE,
          );

          const opts: UpdatePaymentMethodOpts = {
            paymentType: PAYMENT_TYPES.byCrypto,
            subscriptionId: 'sub_123456789',
            chainId: '0x1',
            payerAddress: '0x0000000000000000000000000000000000000001',
            tokenSymbol: 'USDC',
            rawTransaction: '0xdeadbeef',
            recurringInterval: RECURRING_INTERVALS.month,
            billingCycles: 3,
          };

          await rootMessenger.call(
            'SubscriptionController:updatePaymentMethod',
            opts,
          );

          const req = {
            ...opts,
            paymentType: undefined,
          };
          expect(mockService.updatePaymentMethodCrypto).toHaveBeenCalledWith(
            req,
          );

          expect(controller.state.subscriptions).toStrictEqual([
            MOCK_SUBSCRIPTION,
          ]);
        },
      );
    });

    it('should update crypto payment method with a delegation hash and refresh state', async () => {
      await withController(
        async ({ controller, rootMessenger, mockService }) => {
          mockService.updatePaymentMethodCrypto.mockResolvedValue(undefined);
          mockService.getSubscriptions.mockResolvedValue(
            MOCK_GET_SUBSCRIPTIONS_RESPONSE,
          );

          const opts: UpdatePaymentMethodOpts = {
            paymentType: PAYMENT_TYPES.byCrypto,
            subscriptionId: 'sub_123456789',
            chainId: '0x1',
            payerAddress: '0x0000000000000000000000000000000000000001',
            tokenSymbol: 'pvmUSD',
            recurringInterval: RECURRING_INTERVALS.month,
            billingCycles: 12,
            cryptoAuthMethod: CRYPTO_AUTH_METHODS.DELEGATION,
            delegationHash: '0xabcdef1234567890',
          };

          await rootMessenger.call(
            'SubscriptionController:updatePaymentMethod',
            opts,
          );

          expect(mockService.updatePaymentMethodCrypto).toHaveBeenCalledWith({
            subscriptionId: 'sub_123456789',
            chainId: '0x1',
            payerAddress: '0x0000000000000000000000000000000000000001',
            tokenSymbol: 'pvmUSD',
            recurringInterval: RECURRING_INTERVALS.month,
            billingCycles: 12,
            cryptoAuthMethod: CRYPTO_AUTH_METHODS.DELEGATION,
            delegationHash: '0xabcdef1234567890',
          });
          expect(controller.state.subscriptions).toStrictEqual([
            MOCK_SUBSCRIPTION,
          ]);
        },
      );
    });

    it('throws when invalid payment type', async () => {
      await withController(async ({ rootMessenger }) => {
        const opts = {
          subscriptionId: 'sub_123456789',
          paymentType: 'invalid',
          recurringInterval: RECURRING_INTERVALS.month,
        };
        await expect(
          rootMessenger.call(
            'SubscriptionController:updatePaymentMethod',
            // @ts-expect-error Intentionally testing with invalid payment type.
            opts,
          ),
        ).rejects.toThrow('Invalid payment type');
      });
    });
  });

  describe('retryCryptoCharge', () => {
    it.each([
      [SUBSCRIPTION_STATUSES.paused, 'verifyPaymentMethod', 'payLastInvoice'],
      [SUBSCRIPTION_STATUSES.pastDue, 'payLastInvoice', 'verifyPaymentMethod'],
      [SUBSCRIPTION_STATUSES.active, 'payLastInvoice', 'verifyPaymentMethod'],
    ] as const)(
      'calls %s subscriptions through %s and refreshes state',
      async (status, calledMethod, skippedMethod) => {
        await withController(
          { state: { subscriptions: [{ ...MOCK_SUBSCRIPTION, status }] } },
          async ({ controller, rootMessenger, mockService }) => {
            mockService[calledMethod].mockResolvedValue(MOCK_SUBSCRIPTION);
            mockService.getSubscriptions.mockResolvedValue(
              MOCK_GET_SUBSCRIPTIONS_RESPONSE,
            );

            await rootMessenger.call(
              'SubscriptionController:retryCryptoCharge',
              { subscriptionId: MOCK_SUBSCRIPTION.id },
            );

            expect(mockService[calledMethod]).toHaveBeenCalledWith({
              subscriptionId: MOCK_SUBSCRIPTION.id,
            });
            expect(mockService[skippedMethod]).not.toHaveBeenCalled();
            expect(controller.state.subscriptions).toStrictEqual([
              MOCK_SUBSCRIPTION,
            ]);
          },
        );
      },
    );

    it('keeps the charged subscription when the refresh returns stale state', async () => {
      const failed: Subscription = {
        ...MOCK_CRYPTO_SUBSCRIPTION,
        status: SUBSCRIPTION_STATUSES.pastDue,
        lastInvoice: {
          id: 'in_1',
          status: INVOICE_PAYMENT_STATUSES.FAILED,
          errorCode: CRYPTO_PAYMENT_ERRORS.INSUFFICIENT_BALANCE,
        },
      };
      const charged: Subscription = {
        ...failed,
        lastInvoice: {
          id: 'in_1',
          status: INVOICE_PAYMENT_STATUSES.PROCESSING,
        },
      };
      await withController(
        { state: { subscriptions: [failed] } },
        async ({ controller, rootMessenger, mockService }) => {
          mockService.payLastInvoice.mockResolvedValue(charged);
          mockService.getSubscriptions.mockResolvedValue({
            ...MOCK_GET_SUBSCRIPTIONS_RESPONSE,
            subscriptions: [failed, MOCK_SUBSCRIPTION],
          });

          const result = await rootMessenger.call(
            'SubscriptionController:retryCryptoCharge',
            { subscriptionId: failed.id },
          );

          expect(controller.state.subscriptions).toStrictEqual([
            charged,
            MOCK_SUBSCRIPTION,
          ]);
          expect(result).toStrictEqual(controller.state.subscriptions);
        },
      );
    });

    it('refreshes the access token when the refresh returns unchanged state', async () => {
      const failed: Subscription = {
        ...MOCK_CRYPTO_SUBSCRIPTION,
        status: SUBSCRIPTION_STATUSES.paused,
      };
      await withController(
        {
          state: {
            customerId: 'cus_1',
            subscriptions: [failed],
            trialedProducts: [],
          },
        },
        async ({ controller, rootMessenger, mockService }) => {
          mockService.verifyPaymentMethod.mockResolvedValue({
            ...failed,
            status: SUBSCRIPTION_STATUSES.provisional,
          });
          mockService.getSubscriptions.mockResolvedValue({
            customerId: 'cus_1',
            subscriptions: [failed],
            trialedProducts: [],
          });
          const triggerAccessTokenRefreshSpy = vi.spyOn(
            controller,
            'triggerAccessTokenRefresh',
          );

          await rootMessenger.call('SubscriptionController:retryCryptoCharge', {
            subscriptionId: failed.id,
          });

          expect(triggerAccessTokenRefreshSpy).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('throws when the user has no such subscription', async () => {
      await withController(async ({ rootMessenger, mockService }) => {
        await expect(
          rootMessenger.call('SubscriptionController:retryCryptoCharge', {
            subscriptionId: 'sub_unknown',
          }),
        ).rejects.toThrow(SubscriptionControllerErrorMessage.UserNotSubscribed);
        expect(mockService.payLastInvoice).not.toHaveBeenCalled();
        expect(mockService.verifyPaymentMethod).not.toHaveBeenCalled();
      });
    });
  });

  describe('getBillingPortalUrl', () => {
    it('should get the billing portal URL', async () => {
      await withController(async ({ rootMessenger, mockService }) => {
        mockService.getBillingPortalUrl.mockResolvedValue({
          url: 'https://billing-portal.com',
        });

        const result = await rootMessenger.call(
          'SubscriptionController:getBillingPortalUrl',
        );
        expect(result).toStrictEqual({ url: 'https://billing-portal.com' });
      });
    });
  });

  describe('getSubscriptionsEligibilities', () => {
    const MOCK_SUBSCRIPTION_ELIGIBILITY: SubscriptionEligibility = {
      product: PRODUCT_TYPES.SHIELD,
      canSubscribe: true,
      canViewEntryModal: true,
      modalType: MODAL_TYPE.A,
      cohorts: [],
      assignedCohort: null,
      hasAssignedCohortExpired: false,
    };

    it('should get the subscriptions eligibilities', async () => {
      await withController(async ({ rootMessenger, mockService }) => {
        mockService.getSubscriptionsEligibilities.mockResolvedValue([
          MOCK_SUBSCRIPTION_ELIGIBILITY,
        ]);

        const result = await rootMessenger.call(
          'SubscriptionController:getSubscriptionsEligibilities',
        );
        expect(result).toStrictEqual([MOCK_SUBSCRIPTION_ELIGIBILITY]);
      });
    });

    it('should get the subscriptions eligibilities with balanceCategory parameter', async () => {
      await withController(async ({ rootMessenger, mockService }) => {
        const mockEligibilityWithCohorts: SubscriptionEligibility = {
          ...MOCK_SUBSCRIPTION_ELIGIBILITY,
          cohorts: MOCK_COHORTS,
          assignedCohort: 'post_tx',
        };

        mockService.getSubscriptionsEligibilities.mockResolvedValue([
          mockEligibilityWithCohorts,
        ]);

        const balanceCategory = '1k-9.9k';
        const result = await rootMessenger.call(
          'SubscriptionController:getSubscriptionsEligibilities',
          {
            balanceCategory,
          },
        );
        expect(result).toStrictEqual([mockEligibilityWithCohorts]);
        expect(mockService.getSubscriptionsEligibilities).toHaveBeenCalledWith({
          balanceCategory,
        });
      });
    });

    it('should handle subscription service errors', async () => {
      await withController(async ({ rootMessenger, mockService }) => {
        const errorMessage = 'Failed to get subscriptions eligibilities';
        mockService.getSubscriptionsEligibilities.mockRejectedValue(
          new SubscriptionServiceError(errorMessage),
        );

        await expect(
          rootMessenger.call(
            'SubscriptionController:getSubscriptionsEligibilities',
          ),
        ).rejects.toThrow(SubscriptionServiceError);
      });
    });
  });

  describe('submitUserEvent', () => {
    it('should submit user event successfully', async () => {
      await withController(async ({ rootMessenger, mockService }) => {
        const submitUserEventSpy = vi
          .spyOn(mockService, 'submitUserEvent')
          .mockResolvedValue(undefined);

        const result = await rootMessenger.call(
          'SubscriptionController:submitUserEvent',
          {
            event: SubscriptionUserEvent.ShieldEntryModalViewed,
          },
        );
        expect(result).toBeUndefined();
        expect(submitUserEventSpy).toHaveBeenCalledWith({
          event: SubscriptionUserEvent.ShieldEntryModalViewed,
        });
        expect(submitUserEventSpy).toHaveBeenCalledTimes(1);
      });
    });

    it('should submit user event with cohort successfully', async () => {
      await withController(async ({ rootMessenger, mockService }) => {
        const submitUserEventSpy = vi
          .spyOn(mockService, 'submitUserEvent')
          .mockResolvedValue(undefined);

        const result = await rootMessenger.call(
          'SubscriptionController:submitUserEvent',
          {
            event: SubscriptionUserEvent.ShieldCohortAssigned,
            cohort: 'post_tx',
          },
        );
        expect(result).toBeUndefined();
        expect(submitUserEventSpy).toHaveBeenCalledWith({
          event: SubscriptionUserEvent.ShieldCohortAssigned,
          cohort: 'post_tx',
        });
        expect(submitUserEventSpy).toHaveBeenCalledTimes(1);
      });
    });

    it('should handle subscription service errors', async () => {
      await withController(async ({ rootMessenger, mockService }) => {
        const errorMessage = 'Failed to submit user event';
        mockService.submitUserEvent.mockRejectedValue(
          new SubscriptionServiceError(errorMessage),
        );

        await expect(
          rootMessenger.call('SubscriptionController:submitUserEvent', {
            event: SubscriptionUserEvent.ShieldEntryModalViewed,
          }),
        ).rejects.toThrow(SubscriptionServiceError);
      });
    });
  });

  describe('assignUserToCohort', () => {
    it('should assign user to cohort successfully', async () => {
      await withController(async ({ rootMessenger, mockService }) => {
        const assignUserToCohortSpy = vi
          .spyOn(mockService, 'assignUserToCohort')
          .mockResolvedValue(undefined);

        const result = await rootMessenger.call(
          'SubscriptionController:assignUserToCohort',
          {
            cohort: 'post_tx',
          },
        );
        expect(result).toBeUndefined();
        expect(assignUserToCohortSpy).toHaveBeenCalledWith({
          cohort: 'post_tx',
        });
        expect(assignUserToCohortSpy).toHaveBeenCalledTimes(1);
      });
    });

    it('should handle subscription service errors', async () => {
      await withController(async ({ rootMessenger, mockService }) => {
        const errorMessage = 'Failed to assign user to cohort';
        mockService.assignUserToCohort.mockRejectedValue(
          new SubscriptionServiceError(errorMessage),
        );

        await expect(
          rootMessenger.call('SubscriptionController:assignUserToCohort', {
            cohort: 'post_tx',
          }),
        ).rejects.toThrow(SubscriptionServiceError);
      });
    });
  });

  describe('cacheLastSelectedPaymentMethod', () => {
    const MOCK_CACHED_PAYMENT_METHOD: CachedLastSelectedPaymentMethod = {
      type: PAYMENT_TYPES.byCrypto,
      paymentTokenAddress: '0x123',
      paymentTokenSymbol: 'USDT',
      plan: RECURRING_INTERVALS.month,
    };

    it('should cache last selected payment method successfully', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        rootMessenger.call(
          'SubscriptionController:cacheLastSelectedPaymentMethod',
          {
            product: PRODUCT_TYPES.SHIELD,
            paymentMethod: {
              type: PAYMENT_TYPES.byCard,
              plan: RECURRING_INTERVALS.month,
            },
          },
        );

        expect(controller.state.lastSelectedPaymentMethod).toStrictEqual({
          [PRODUCT_TYPES.SHIELD]: {
            type: PAYMENT_TYPES.byCard,
            plan: RECURRING_INTERVALS.month,
          },
        });
      });
    });

    it('should cache Money Account payment method without clobbering Shield', async () => {
      await withController(
        {
          state: {
            lastSelectedPaymentMethod: {
              [PRODUCT_TYPES.SHIELD]: {
                type: PAYMENT_TYPES.byCrypto,
                paymentTokenAddress: '0xtoken',
                paymentTokenSymbol: 'USDT',
                plan: RECURRING_INTERVALS.month,
              },
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          rootMessenger.call(
            'SubscriptionController:cacheLastSelectedPaymentMethod',
            {
              product: PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
              paymentMethod: {
                type: PAYMENT_TYPES.byCrypto,
                paymentTokenAddress: '0xmoneytoken',
                paymentTokenSymbol: 'pvmUSD',
                plan: RECURRING_INTERVALS.month,
                cryptoAuthMethod: 'delegation',
              },
            },
          );

          expect(controller.state.lastSelectedPaymentMethod).toStrictEqual({
            [PRODUCT_TYPES.SHIELD]: {
              type: PAYMENT_TYPES.byCrypto,
              paymentTokenAddress: '0xtoken',
              paymentTokenSymbol: 'USDT',
              plan: RECURRING_INTERVALS.month,
            },
            [PRODUCT_TYPES.MONEY_ACCOUNT_PLUS]: {
              type: PAYMENT_TYPES.byCrypto,
              paymentTokenAddress: '0xmoneytoken',
              paymentTokenSymbol: 'pvmUSD',
              plan: RECURRING_INTERVALS.month,
              cryptoAuthMethod: 'delegation',
            },
          });
        },
      );
    });

    it('should update the last selected payment method for the same product', async () => {
      await withController(
        {
          state: {
            lastSelectedPaymentMethod: {
              [PRODUCT_TYPES.SHIELD]: {
                type: PAYMENT_TYPES.byCard,
                plan: RECURRING_INTERVALS.month,
              },
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          expect(controller.state.lastSelectedPaymentMethod).toStrictEqual({
            [PRODUCT_TYPES.SHIELD]: {
              type: PAYMENT_TYPES.byCard,
              plan: RECURRING_INTERVALS.month,
            },
          });

          rootMessenger.call(
            'SubscriptionController:cacheLastSelectedPaymentMethod',
            {
              product: PRODUCT_TYPES.SHIELD,
              paymentMethod: MOCK_CACHED_PAYMENT_METHOD,
            },
          );

          expect(controller.state.lastSelectedPaymentMethod).toStrictEqual({
            [PRODUCT_TYPES.SHIELD]: MOCK_CACHED_PAYMENT_METHOD,
          });
        },
      );
    });

    it('should throw error when payment token address is not provided for crypto payment', async () => {
      await withController(({ rootMessenger }) => {
        expect(() =>
          rootMessenger.call(
            'SubscriptionController:cacheLastSelectedPaymentMethod',
            {
              product: PRODUCT_TYPES.SHIELD,
              paymentMethod: {
                type: PAYMENT_TYPES.byCrypto,
                plan: RECURRING_INTERVALS.month,
              },
            },
          ),
        ).toThrow(
          SubscriptionControllerErrorMessage.PaymentTokenAddressAndSymbolRequiredForCrypto,
        );
      });
    });
  });

  describe('setChargeRetryInProgress', () => {
    it('sets and clears the charge retry in-progress flag', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        rootMessenger.call(
          'SubscriptionController:setChargeRetryInProgress',
          true,
        );
        expect(controller.state.isChargeRetryInProgress).toBe(true);

        rootMessenger.call(
          'SubscriptionController:setChargeRetryInProgress',
          false,
        );
        expect(controller.state.isChargeRetryInProgress).toBe(false);
      });
    });
  });

  describe('clearLastSelectedPaymentMethod', () => {
    it('should clear last selected payment method successfully', async () => {
      await withController(
        {
          state: {
            lastSelectedPaymentMethod: {
              [PRODUCT_TYPES.SHIELD]: {
                type: PAYMENT_TYPES.byCard,
                plan: RECURRING_INTERVALS.month,
              },
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          expect(controller.state.lastSelectedPaymentMethod).toStrictEqual({
            [PRODUCT_TYPES.SHIELD]: {
              type: PAYMENT_TYPES.byCard,
              plan: RECURRING_INTERVALS.month,
            },
          });

          rootMessenger.call(
            'SubscriptionController:clearLastSelectedPaymentMethod',
            PRODUCT_TYPES.SHIELD,
          );

          expect(controller.state.lastSelectedPaymentMethod).toStrictEqual({});
        },
      );
    });

    it('should do nothing when lastSelectedPaymentMethod is undefined', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        expect(controller.state.lastSelectedPaymentMethod).toBeUndefined();

        rootMessenger.call(
          'SubscriptionController:clearLastSelectedPaymentMethod',
          PRODUCT_TYPES.SHIELD,
        );

        expect(controller.state.lastSelectedPaymentMethod).toBeUndefined();
      });
    });

    it('should remove the product key while preserving the state object', async () => {
      await withController(
        {
          state: {
            lastSelectedPaymentMethod: {
              [PRODUCT_TYPES.SHIELD]: {
                type: PAYMENT_TYPES.byCrypto,
                paymentTokenAddress: '0x123',
                paymentTokenSymbol: 'USDT',
                plan: RECURRING_INTERVALS.month,
              },
              'test-product-type': {
                type: PAYMENT_TYPES.byCard,
              },
            } as Record<ProductType, CachedLastSelectedPaymentMethod>,
          },
        },
        async ({ controller, rootMessenger }) => {
          expect(
            controller.state.lastSelectedPaymentMethod?.[PRODUCT_TYPES.SHIELD],
          ).toBeDefined();

          rootMessenger.call(
            'SubscriptionController:clearLastSelectedPaymentMethod',
            PRODUCT_TYPES.SHIELD,
          );

          expect(
            controller.state.lastSelectedPaymentMethod?.[
              'test-product-type' as ProductType
            ],
          ).toBeDefined();
          expect(
            controller.state.lastSelectedPaymentMethod?.[PRODUCT_TYPES.SHIELD],
          ).toBeUndefined();
        },
      );
    });
  });

  describe('registerAddress', () => {
    const ADDRESS = '0xabcdef0123456789abcdef0123456789abcdef01';
    const MIXED_CASE_ADDRESS = '0xAbCdEf0123456789aBcDeF0123456789AbCdEf01';
    const activeState = { subscriptions: [MOCK_MONEY_ACCOUNT_SUBSCRIPTION] };

    afterEach(() => {
      vi.useRealTimers();
    });

    /**
     * Puts the active Money Account Plus subscription back into state.
     *
     * @param controller - The controller.
     * @param mockService - The mock service.
     */
    async function restoreSubscription(
      controller: SubscriptionController,
      mockService: { getSubscriptions: Mock; getBenefits: Mock },
    ): Promise<void> {
      mockService.getBenefits.mockResolvedValue(MOCK_BENEFITS_RESPONSE);
      mockService.getSubscriptions.mockResolvedValue({
        ...MOCK_GET_SUBSCRIPTIONS_RESPONSE,
        subscriptions: [MOCK_MONEY_ACCOUNT_SUBSCRIPTION],
      });
      await controller.getSubscriptions();
    }

    it('sends the lowercase address for a CAIP-10 account ID', async () => {
      await withController(
        { state: activeState },
        async ({ rootMessenger, mockService }) => {
          await rootMessenger.call(
            'SubscriptionController:registerAddress',
            `eip155:999:${MIXED_CASE_ADDRESS}`,
          );

          expect(mockService.registerAddress).toHaveBeenCalledTimes(1);
          expect(mockService.registerAddress).toHaveBeenCalledWith(ADDRESS);
        },
      );
    });

    it('sends the lowercase address for a bare address', async () => {
      await withController(
        { state: activeState },
        async ({ rootMessenger, mockService }) => {
          await rootMessenger.call(
            'SubscriptionController:registerAddress',
            MIXED_CASE_ADDRESS,
          );

          expect(mockService.registerAddress).toHaveBeenCalledWith(ADDRESS);
        },
      );
    });

    it('rejects without a request when there is no active Money Account Plus subscription', async () => {
      await withController(async ({ controller, mockService }) => {
        await expect(controller.registerAddress(ADDRESS)).rejects.toThrow(
          SubscriptionControllerErrorMessage.UserNotSubscribed,
        );
        expect(mockService.registerAddress).not.toHaveBeenCalled();
      });
    });

    it.each([
      [
        'a non-EVM namespace',
        `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp:${ADDRESS}`,
      ],
      ['an invalid address', '0x1234'],
      ['an invalid CAIP-10 ID', 'eip155:1'],
      ['an empty string', ''],
    ])('rejects without a request for %s', async (_name, input) => {
      await withController(
        { state: activeState },
        async ({ controller, mockService }) => {
          await expect(controller.registerAddress(input)).rejects.toThrow(
            SubscriptionControllerErrorMessage.InvalidAddress,
          );
          expect(mockService.registerAddress).not.toHaveBeenCalled();
        },
      );
    });

    it('rejects when the request fails', async () => {
      await withController(
        { state: activeState },
        async ({ controller, mockService }) => {
          mockService.registerAddress.mockRejectedValue(new Error('E102'));

          await expect(controller.registerAddress(ADDRESS)).rejects.toThrow(
            'E102',
          );
        },
      );
    });

    it('sends no request for an address that is registered', async () => {
      await withController(
        { state: activeState },
        async ({ controller, mockService }) => {
          await controller.registerAddress(ADDRESS);
          await controller.registerAddress(MIXED_CASE_ADDRESS);

          expect(mockService.registerAddress).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('sends one request for concurrent calls with the same address', async () => {
      await withController(
        { state: activeState },
        async ({ controller, mockService }) => {
          await Promise.all([
            controller.registerAddress(ADDRESS),
            controller.registerAddress(`eip155:1:${ADDRESS}`),
          ]);

          expect(mockService.registerAddress).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('rejects without a request within 30 seconds of a failure, and retries after', async () => {
      vi.useFakeTimers();
      await withController(
        { state: activeState },
        async ({ controller, mockService }) => {
          mockService.registerAddress.mockRejectedValueOnce(new Error('5xx'));
          await expect(controller.registerAddress(ADDRESS)).rejects.toThrow(
            '5xx',
          );

          vi.advanceTimersByTime(REGISTER_ADDRESS_FAILURE_WAIT_MS - 1);
          await expect(controller.registerAddress(ADDRESS)).rejects.toThrow(
            SubscriptionControllerErrorMessage.RegisterAddressRetryLater,
          );
          expect(mockService.registerAddress).toHaveBeenCalledTimes(1);

          vi.advanceTimersByTime(1);
          await controller.registerAddress(ADDRESS);
          expect(mockService.registerAddress).toHaveBeenCalledTimes(2);
        },
      );
    });

    it('clears the cache on `clearState`', async () => {
      await withController(
        { state: activeState },
        async ({ controller, mockService }) => {
          await controller.registerAddress(ADDRESS);
          controller.clearState();
          await restoreSubscription(controller, mockService);

          await controller.registerAddress(ADDRESS);

          expect(mockService.registerAddress).toHaveBeenCalledTimes(2);
        },
      );
    });

    it('clears the cache when the subscription ends', async () => {
      await withController(
        { state: activeState },
        async ({ controller, mockService }) => {
          await controller.registerAddress(ADDRESS);
          mockService.getSubscriptions.mockResolvedValue(
            MOCK_EMPTY_GET_SUBSCRIPTIONS_RESPONSE,
          );
          await controller.getSubscriptions();
          await expect(controller.registerAddress(ADDRESS)).rejects.toThrow(
            SubscriptionControllerErrorMessage.UserNotSubscribed,
          );
          await restoreSubscription(controller, mockService);

          await controller.registerAddress(ADDRESS);

          expect(mockService.registerAddress).toHaveBeenCalledTimes(2);
        },
      );
    });

    it('clears the cache when the customer changes', async () => {
      await withController(
        { state: { ...activeState, customerId: 'cus_1' } },
        async ({ controller, mockService }) => {
          mockService.getBenefits.mockResolvedValue(MOCK_BENEFITS_RESPONSE);
          await controller.registerAddress(ADDRESS);
          mockService.getSubscriptions.mockResolvedValue({
            ...MOCK_GET_SUBSCRIPTIONS_RESPONSE,
            subscriptions: [MOCK_MONEY_ACCOUNT_SUBSCRIPTION],
            customerId: 'cus_2',
          });

          await controller.getSubscriptions();
          await controller.registerAddress(ADDRESS);

          expect(mockService.registerAddress).toHaveBeenCalledTimes(2);
        },
      );
    });

    it('does not cache a request that finishes after the cache is cleared', async () => {
      await withController(
        { state: activeState },
        async ({ controller, mockService }) => {
          let resolveRequest!: () => void;
          mockService.registerAddress.mockReturnValueOnce(
            new Promise<void>((resolve) => {
              resolveRequest = resolve;
            }),
          );
          const first = controller.registerAddress(ADDRESS);
          controller.clearState();
          await restoreSubscription(controller, mockService);
          resolveRequest();
          await first;

          await controller.registerAddress(ADDRESS);

          expect(mockService.registerAddress).toHaveBeenCalledTimes(2);
        },
      );
    });
  });

  describe('getBenefits with an address', () => {
    const ADDRESS = '0xabcdef0123456789abcdef0123456789abcdef01';
    const activeState = { subscriptions: [MOCK_MONEY_ACCOUNT_SUBSCRIPTION] };

    it('returns `addressRegistered: true` when registration succeeds', async () => {
      await withController(
        { state: activeState },
        async ({ controller, mockService }) => {
          mockService.getBenefits.mockResolvedValue(MOCK_BENEFITS_RESPONSE);

          const result = await controller.getBenefits({ address: ADDRESS });

          expect(result).toStrictEqual({
            ...MOCK_BENEFITS_RESPONSE,
            addressRegistered: true,
          });
          expect(mockService.registerAddress).toHaveBeenCalledWith(ADDRESS);
          expect(controller.state.benefits).toStrictEqual(MOCK_BENEFITS_STATE);
        },
      );
    });

    it('returns `addressRegistered: false` when registration fails', async () => {
      await withController(
        { state: activeState },
        async ({ controller, mockService }) => {
          mockService.getBenefits.mockResolvedValue(MOCK_BENEFITS_RESPONSE);
          mockService.registerAddress.mockRejectedValue(new Error('E102'));

          const result = await controller.getBenefits({ address: ADDRESS });

          expect(result).toStrictEqual({
            ...MOCK_BENEFITS_RESPONSE,
            addressRegistered: false,
          });
        },
      );
    });

    it('returns `addressRegistered: false` for an invalid address', async () => {
      await withController(
        { state: activeState },
        async ({ controller, mockService }) => {
          mockService.getBenefits.mockResolvedValue(MOCK_BENEFITS_RESPONSE);

          const result = await controller.getBenefits({ address: 'bad' });

          expect(result.addressRegistered).toBe(false);
          expect(mockService.registerAddress).not.toHaveBeenCalled();
        },
      );
    });

    it('does not register an address or set `addressRegistered` without an address', async () => {
      await withController(
        { state: activeState },
        async ({ controller, mockService }) => {
          mockService.getBenefits.mockResolvedValue(MOCK_BENEFITS_RESPONSE);

          const result = await controller.getBenefits();

          expect(result).toStrictEqual(MOCK_BENEFITS_RESPONSE);
          expect(result).not.toHaveProperty('addressRegistered');
          expect(mockService.registerAddress).not.toHaveBeenCalled();
        },
      );
    });
  });

  describe('clearState', () => {
    it('should reset state to default values', async () => {
      await withController(
        {
          state: {
            subscriptions: [MOCK_SUBSCRIPTION],
            pricing: MOCK_PRICE_INFO_RESPONSE,
            lastSelectedPaymentMethod: {
              [PRODUCT_TYPES.SHIELD]: {
                type: PAYMENT_TYPES.byCrypto,
                paymentTokenAddress: '0xtoken',
                paymentTokenSymbol: 'USDT',
                plan: RECURRING_INTERVALS.month,
              },
            },
          },
        },
        async ({ controller, rootMessenger }) => {
          expect(controller.state.subscriptions).toStrictEqual([
            MOCK_SUBSCRIPTION,
          ]);
          expect(controller.state.pricing).toStrictEqual(
            MOCK_PRICE_INFO_RESPONSE,
          );

          rootMessenger.call('SubscriptionController:clearState');

          expect(controller.state).toStrictEqual(
            getDefaultSubscriptionControllerState(),
          );
          expect(controller.state.subscriptions).toHaveLength(0);
          expect(controller.state.pricing).toBeUndefined();
          expect(controller.state.lastSelectedPaymentMethod).toBeUndefined();
        },
      );
    });
  });

  describe('submitSponsorshipIntents', () => {
    const MOCK_SUBMISSION_INTENTS_REQUEST: SubmitSponsorshipIntentsMethodParams =
      {
        chainId: '0x1',
        address: '0x1234567890123456789012345678901234567890',
        products: [PRODUCT_TYPES.SHIELD],
      };
    const MOCK_CACHED_PAYMENT_METHOD: Record<
      ProductType,
      CachedLastSelectedPaymentMethod
    > = {
      [PRODUCT_TYPES.SHIELD]: {
        type: PAYMENT_TYPES.byCrypto,
        paymentTokenAddress: '0xtoken',
        paymentTokenSymbol: 'USDT',
        plan: RECURRING_INTERVALS.month,
      },
    };

    it('should submit sponsorship intents successfully', async () => {
      await withController(
        {
          state: {
            lastSelectedPaymentMethod: MOCK_CACHED_PAYMENT_METHOD,
            pricing: MOCK_PRICE_INFO_RESPONSE,
          },
        },
        async ({ rootMessenger, mockService }) => {
          const submitSponsorshipIntentsSpy = vi
            .spyOn(mockService, 'submitSponsorshipIntents')
            .mockResolvedValue(undefined);

          await rootMessenger.call(
            'SubscriptionController:submitSponsorshipIntents',
            MOCK_SUBMISSION_INTENTS_REQUEST,
          );
          expect(submitSponsorshipIntentsSpy).toHaveBeenCalledWith({
            ...MOCK_SUBMISSION_INTENTS_REQUEST,
            paymentTokenSymbol: 'USDT',
            billingCycles: 12,
            recurringInterval: RECURRING_INTERVALS.month,
          });
        },
      );
    });

    it('should throw error when products array is empty', async () => {
      await withController(async ({ rootMessenger }) => {
        await expect(
          rootMessenger.call(
            'SubscriptionController:submitSponsorshipIntents',
            {
              ...MOCK_SUBMISSION_INTENTS_REQUEST,
              products: [],
            },
          ),
        ).rejects.toThrow(
          SubscriptionControllerErrorMessage.SubscriptionProductsEmpty,
        );
      });
    });

    it('should throw error when user is already subscribed', async () => {
      await withController(
        {
          state: {
            subscriptions: [MOCK_SUBSCRIPTION],
          },
        },
        async ({ rootMessenger, mockService }) => {
          await expect(
            rootMessenger.call(
              'SubscriptionController:submitSponsorshipIntents',
              MOCK_SUBMISSION_INTENTS_REQUEST,
            ),
          ).rejects.toThrow(
            SubscriptionControllerErrorMessage.UserAlreadySubscribed,
          );

          // Verify the subscription service was not called
          expect(mockService.submitSponsorshipIntents).not.toHaveBeenCalled();
        },
      );
    });

    it('should not submit sponsorship intents if the user has trailed the products before', async () => {
      await withController(
        {
          state: {
            lastSelectedPaymentMethod: MOCK_CACHED_PAYMENT_METHOD,
            subscriptions: [
              {
                ...MOCK_SUBSCRIPTION,
                status: SUBSCRIPTION_STATUSES.canceled,
              },
            ],
            pricing: MOCK_PRICE_INFO_RESPONSE,
            trialedProducts: [PRODUCT_TYPES.SHIELD],
          },
        },
        async ({ rootMessenger, mockService }) => {
          mockService.submitSponsorshipIntents.mockResolvedValue(undefined);

          const isSponsored = await rootMessenger.call(
            'SubscriptionController:submitSponsorshipIntents',
            MOCK_SUBMISSION_INTENTS_REQUEST,
          );
          expect(isSponsored).toBe(false);
          expect(mockService.submitSponsorshipIntents).not.toHaveBeenCalled();
        },
      );
    });

    it('should not submit sponsorship intents if the chain does not support sponsorship', async () => {
      await withController(
        {
          state: {
            lastSelectedPaymentMethod: MOCK_CACHED_PAYMENT_METHOD,
            pricing: {
              ...MOCK_PRICE_INFO_RESPONSE,
              paymentMethods: [
                ...MOCK_PRICE_INFO_RESPONSE.paymentMethods.map(
                  (paymentMethod) =>
                    paymentMethod.type === PAYMENT_TYPES.byCrypto
                      ? {
                          ...paymentMethod,
                          chains: paymentMethod.chains?.map((chain) => ({
                            ...chain,
                            isSponsorshipSupported: false, // <==== Sponsorship not supported
                          })),
                        }
                      : paymentMethod,
                ),
              ],
            },
          },
        },
        async ({ rootMessenger, mockService }) => {
          const isSponsored = await rootMessenger.call(
            'SubscriptionController:submitSponsorshipIntents',
            MOCK_SUBMISSION_INTENTS_REQUEST,
          );
          expect(isSponsored).toBe(false);
          expect(mockService.submitSponsorshipIntents).not.toHaveBeenCalled();
        },
      );
    });

    it('looks up sponsorship on the selected crypto auth method, not always erc20_approval', async () => {
      const moneyAccountPrice: ProductPricing = {
        ...MOCK_PRODUCT_PRICE,
        name: PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
      };
      const moneyAccountRequest: SubmitSponsorshipIntentsMethodParams = {
        ...MOCK_SUBMISSION_INTENTS_REQUEST,
        products: [PRODUCT_TYPES.MONEY_ACCOUNT_PLUS],
      };

      await withController(
        {
          state: {
            lastSelectedPaymentMethod: {
              [PRODUCT_TYPES.MONEY_ACCOUNT_PLUS]: {
                type: PAYMENT_TYPES.byCrypto,
                paymentTokenAddress: '0xtoken',
                paymentTokenSymbol: 'USDC',
                plan: RECURRING_INTERVALS.month,
                cryptoAuthMethod: 'delegation',
              },
            },
            pricing: {
              products: [moneyAccountPrice],
              paymentMethods: [
                {
                  type: PAYMENT_TYPES.byCrypto,
                  cryptoAuthMethod: 'erc20_approval',
                  products: [PRODUCT_TYPES.SHIELD],
                  chains: [
                    {
                      chainId: '0x1',
                      paymentAddress:
                        '0x00000000000000000000000000000000000000a2',
                      isSponsorshipSupported: false,
                      tokens: [],
                    },
                  ],
                },
                {
                  type: PAYMENT_TYPES.byCrypto,
                  cryptoAuthMethod: 'delegation',
                  products: [PRODUCT_TYPES.MONEY_ACCOUNT_PLUS],
                  chains: [
                    {
                      chainId: '0x1',
                      paymentAddress:
                        '0x00000000000000000000000000000000000000c0',
                      isSponsorshipSupported: true,
                      tokens: [],
                    },
                  ],
                },
              ],
            },
          },
        },
        async ({ rootMessenger, mockService }) => {
          mockService.submitSponsorshipIntents.mockResolvedValue(undefined);

          const isSponsored = await rootMessenger.call(
            'SubscriptionController:submitSponsorshipIntents',
            moneyAccountRequest,
          );

          expect(isSponsored).toBe(true);
          expect(mockService.submitSponsorshipIntents).toHaveBeenCalledWith({
            ...moneyAccountRequest,
            paymentTokenSymbol: 'USDC',
            billingCycles: 12,
            recurringInterval: RECURRING_INTERVALS.month,
          });
        },
      );
    });

    it('throws when the pricing chain row is missing instead of treating it as not sponsored', async () => {
      await withController(
        {
          state: {
            lastSelectedPaymentMethod: MOCK_CACHED_PAYMENT_METHOD,
            pricing: MOCK_PRICE_INFO_RESPONSE,
          },
        },
        async ({ rootMessenger, mockService }) => {
          await expect(
            rootMessenger.call(
              'SubscriptionController:submitSponsorshipIntents',
              {
                ...MOCK_SUBMISSION_INTENTS_REQUEST,
                chainId: '0x89',
              },
            ),
          ).rejects.toThrow('Invalid chain id');
          expect(mockService.submitSponsorshipIntents).not.toHaveBeenCalled();
        },
      );
    });

    it('throws when pricing is missing instead of treating it as not sponsored', async () => {
      await withController(
        {
          state: {
            lastSelectedPaymentMethod: MOCK_CACHED_PAYMENT_METHOD,
          },
        },
        async ({ rootMessenger, mockService }) => {
          await expect(
            rootMessenger.call(
              'SubscriptionController:submitSponsorshipIntents',
              MOCK_SUBMISSION_INTENTS_REQUEST,
            ),
          ).rejects.toThrow('Chains payment info not found');
          expect(mockService.submitSponsorshipIntents).not.toHaveBeenCalled();
        },
      );
    });

    it('throws when the crypto payment method row is missing instead of treating it as not sponsored', async () => {
      await withController(
        {
          state: {
            lastSelectedPaymentMethod: MOCK_CACHED_PAYMENT_METHOD,
            pricing: {
              ...MOCK_PRICE_INFO_RESPONSE,
              paymentMethods: [
                {
                  type: PAYMENT_TYPES.byCard,
                  products: [PRODUCT_TYPES.SHIELD],
                },
              ],
            },
          },
        },
        async ({ rootMessenger, mockService }) => {
          await expect(
            rootMessenger.call(
              'SubscriptionController:submitSponsorshipIntents',
              MOCK_SUBMISSION_INTENTS_REQUEST,
            ),
          ).rejects.toThrow('Chains payment info not found');
          expect(mockService.submitSponsorshipIntents).not.toHaveBeenCalled();
        },
      );
    });

    it('should throw error when no cached payment method is found', async () => {
      await withController(async ({ rootMessenger }) => {
        await expect(
          rootMessenger.call(
            'SubscriptionController:submitSponsorshipIntents',
            MOCK_SUBMISSION_INTENTS_REQUEST,
          ),
        ).rejects.toThrow(
          SubscriptionControllerErrorMessage.PaymentMethodNotCrypto,
        );
      });
    });

    it('should throw error when payment method is not crypto', async () => {
      await withController(
        {
          state: {
            lastSelectedPaymentMethod: {
              [PRODUCT_TYPES.SHIELD]: {
                type: PAYMENT_TYPES.byCard,
                plan: RECURRING_INTERVALS.month,
              },
            },
          },
        },
        async ({ rootMessenger }) => {
          await expect(
            rootMessenger.call(
              'SubscriptionController:submitSponsorshipIntents',
              MOCK_SUBMISSION_INTENTS_REQUEST,
            ),
          ).rejects.toThrow(
            SubscriptionControllerErrorMessage.PaymentMethodNotCrypto,
          );
        },
      );
    });

    it('should throw error when product price is not found', async () => {
      await withController(
        {
          state: {
            lastSelectedPaymentMethod: MOCK_CACHED_PAYMENT_METHOD,
            pricing: {
              products: [],
              paymentMethods: [MOCK_PRICING_PAYMENT_METHOD],
            },
          },
        },
        async ({ rootMessenger }) => {
          await expect(
            rootMessenger.call(
              'SubscriptionController:submitSponsorshipIntents',
              MOCK_SUBMISSION_INTENTS_REQUEST,
            ),
          ).rejects.toThrow(
            SubscriptionControllerErrorMessage.ProductPriceNotFound,
          );
        },
      );
    });

    it('should handle subscription service errors', async () => {
      await withController(
        {
          state: {
            lastSelectedPaymentMethod: {
              [PRODUCT_TYPES.SHIELD]: {
                ...MOCK_CACHED_PAYMENT_METHOD[PRODUCT_TYPES.SHIELD],
                plan: RECURRING_INTERVALS.year,
              },
            },
            pricing: MOCK_PRICE_INFO_RESPONSE,
          },
        },
        async ({ rootMessenger, mockService }) => {
          mockService.submitSponsorshipIntents.mockRejectedValue(
            new SubscriptionServiceError(
              'Failed to submit sponsorship intents',
            ),
          );

          await expect(
            rootMessenger.call(
              'SubscriptionController:submitSponsorshipIntents',
              MOCK_SUBMISSION_INTENTS_REQUEST,
            ),
          ).rejects.toThrow(SubscriptionServiceError);
          expect(mockService.submitSponsorshipIntents).toHaveBeenCalledWith({
            ...MOCK_SUBMISSION_INTENTS_REQUEST,
            paymentTokenSymbol: 'USDT',
            billingCycles: 1,
            recurringInterval: RECURRING_INTERVALS.year,
          });
        },
      );
    });
  });

  describe('submitSubscriptionCryptoApproval', () => {
    it('accepts only Shield as productType at compile time', () => {
      type ProductArg = Parameters<
        SubscriptionController['submitSubscriptionCryptoApproval']
      >[0]['productType'];

      const shield: ProductArg = PRODUCT_TYPES.SHIELD;
      expect(shield).toBe(PRODUCT_TYPES.SHIELD);

      // @ts-expect-error only Shield is a valid productType
      const moneyAccount: ProductArg = PRODUCT_TYPES.MONEY_ACCOUNT_PLUS;
      expect(moneyAccount).toBe(PRODUCT_TYPES.MONEY_ACCOUNT_PLUS);
    });

    it('should handle subscription crypto approval when shield subscription transaction is submitted', async () => {
      await withController(
        {
          state: {
            pricing: MOCK_PRICE_INFO_RESPONSE,
            trialedProducts: [],
            subscriptions: [],
            lastSelectedPaymentMethod: {
              [PRODUCT_TYPES.SHIELD]: {
                type: PAYMENT_TYPES.byCrypto,
                paymentTokenAddress: '0xtoken',
                paymentTokenSymbol: 'USDT',
                plan: RECURRING_INTERVALS.month,
              },
            },
          },
        },
        async ({ rootMessenger, mockService }) => {
          mockService.startSubscriptionWithCrypto.mockResolvedValue({
            subscriptionId: 'sub_123',
            status: SUBSCRIPTION_STATUSES.trialing,
          });

          mockService.getSubscriptions
            .mockResolvedValueOnce({
              subscriptions: [],
              trialedProducts: [],
            })
            .mockResolvedValueOnce({
              subscriptions: [],
              trialedProducts: [],
            })
            .mockResolvedValue(MOCK_GET_SUBSCRIPTIONS_RESPONSE);

          // Create a shield subscription approval transaction
          const txMeta = {
            ...generateMockTxMeta(),
            type: TransactionType.shieldSubscriptionApprove,
            chainId: '0x1' as Hex,
            rawTx: '0x123',
            txParams: {
              data: '0x456',
              from: '0x1234567890123456789012345678901234567890',
              to: '0xtoken',
            },
            status: TransactionStatus.submitted,
          };

          await rootMessenger.call(
            'SubscriptionController:submitSubscriptionCryptoApproval',
            {
              productType: PRODUCT_TYPES.SHIELD,
              txMeta,
            },
          );

          expect(mockService.startSubscriptionWithCrypto).toHaveBeenCalledTimes(
            1,
          );
          expect(mockService.startSubscriptionWithCrypto).toHaveBeenCalledWith({
            products: [PRODUCT_TYPES.SHIELD],
            isTrialRequested: true,
            recurringInterval: RECURRING_INTERVALS.month,
            billingCycles: 12,
            chainId: '0x1',
            payerAddress: '0x1234567890123456789012345678901234567890',
            tokenSymbol: 'USDT',
            rawTransaction: '0x123',
            cryptoAuthMethod: 'erc20_approval',
            isSponsored: undefined,
            useTestClock: undefined,
            rewardAccountId: undefined,
            isEligibleForRefund: false,
          });
        },
      );
    });

    it('should not request trial when Shield pricing has trialPeriodDays of 0', async () => {
      await withController(
        {
          state: {
            pricing: {
              products: [MOCK_PRODUCT_PRICE_WITHOUT_TRIAL],
              paymentMethods: MOCK_PRICE_INFO_RESPONSE.paymentMethods,
            },
            trialedProducts: [],
            subscriptions: [],
            lastSelectedPaymentMethod: {
              [PRODUCT_TYPES.SHIELD]: {
                type: PAYMENT_TYPES.byCrypto,
                paymentTokenAddress: '0xtoken',
                paymentTokenSymbol: 'USDT',
                plan: RECURRING_INTERVALS.month,
              },
            },
          },
        },
        async ({ rootMessenger, mockService }) => {
          mockService.startSubscriptionWithCrypto.mockResolvedValue({
            subscriptionId: 'sub_123',
            status: SUBSCRIPTION_STATUSES.active,
          });

          mockService.getSubscriptions
            .mockResolvedValueOnce({
              subscriptions: [],
              trialedProducts: [],
            })
            .mockResolvedValueOnce({
              subscriptions: [],
              trialedProducts: [],
            })
            .mockResolvedValue(MOCK_GET_SUBSCRIPTIONS_RESPONSE);

          const txMeta = {
            ...generateMockTxMeta(),
            type: TransactionType.shieldSubscriptionApprove,
            chainId: '0x1' as Hex,
            rawTx: '0x123',
            txParams: {
              data: '0x456',
              from: '0x1234567890123456789012345678901234567890',
              to: '0xtoken',
            },
            status: TransactionStatus.submitted,
          };

          await rootMessenger.call(
            'SubscriptionController:submitSubscriptionCryptoApproval',
            {
              productType: PRODUCT_TYPES.SHIELD,
              txMeta,
            },
          );

          expect(mockService.startSubscriptionWithCrypto).toHaveBeenCalledWith(
            expect.objectContaining({
              products: [PRODUCT_TYPES.SHIELD],
              isTrialRequested: false,
              cryptoAuthMethod: 'erc20_approval',
            }),
          );
        },
      );
    });

    it('should throw when Shield crypto approval is submitted with only Money Account payment method cached', async () => {
      await withController(
        {
          state: {
            pricing: MOCK_PRICE_INFO_RESPONSE,
            trialedProducts: [],
            subscriptions: [],
            lastSelectedPaymentMethod: {
              [PRODUCT_TYPES.MONEY_ACCOUNT_PLUS]: {
                type: PAYMENT_TYPES.byCrypto,
                paymentTokenAddress: '0xmoneytoken',
                paymentTokenSymbol: 'pvmUSD',
                plan: RECURRING_INTERVALS.month,
                cryptoAuthMethod: 'delegation',
              },
            },
          },
        },
        async ({ rootMessenger, mockService }) => {
          const txMeta = {
            ...generateMockTxMeta(),
            type: TransactionType.shieldSubscriptionApprove,
            chainId: '0x1' as Hex,
            rawTx: '0x123',
            txParams: {
              data: '0x456',
              from: '0x1234567890123456789012345678901234567890',
              to: '0xtoken',
            },
            status: TransactionStatus.submitted,
          };

          await expect(
            rootMessenger.call(
              'SubscriptionController:submitSubscriptionCryptoApproval',
              {
                productType: PRODUCT_TYPES.SHIELD,
                txMeta,
              },
            ),
          ).rejects.toThrow(
            SubscriptionControllerErrorMessage.PaymentMethodNotCrypto,
          );

          expect(
            mockService.startSubscriptionWithCrypto,
          ).not.toHaveBeenCalled();
        },
      );
    });

    it('should not request trial when product was already trialed', async () => {
      await withController(
        {
          state: {
            pricing: MOCK_PRICE_INFO_RESPONSE,
            trialedProducts: [PRODUCT_TYPES.SHIELD],
            subscriptions: [],
            lastSelectedPaymentMethod: {
              [PRODUCT_TYPES.SHIELD]: {
                type: PAYMENT_TYPES.byCrypto,
                paymentTokenAddress: '0xtoken',
                paymentTokenSymbol: 'USDT',
                plan: RECURRING_INTERVALS.month,
              },
            },
          },
        },
        async ({ rootMessenger, mockService }) => {
          mockService.startSubscriptionWithCrypto.mockResolvedValue({
            subscriptionId: 'sub_123',
            status: SUBSCRIPTION_STATUSES.active,
          });

          mockService.getSubscriptions
            .mockResolvedValueOnce({
              subscriptions: [],
              trialedProducts: [PRODUCT_TYPES.SHIELD],
            })
            .mockResolvedValueOnce({
              subscriptions: [],
              trialedProducts: [PRODUCT_TYPES.SHIELD],
            })
            .mockResolvedValue(MOCK_GET_SUBSCRIPTIONS_RESPONSE);

          const txMeta = {
            ...generateMockTxMeta(),
            type: TransactionType.shieldSubscriptionApprove,
            chainId: '0x1' as Hex,
            rawTx: '0x123',
            txParams: {
              data: '0x456',
              from: '0x1234567890123456789012345678901234567890',
              to: '0xtoken',
            },
            status: TransactionStatus.submitted,
          };

          await rootMessenger.call(
            'SubscriptionController:submitSubscriptionCryptoApproval',
            {
              productType: PRODUCT_TYPES.SHIELD,
              txMeta,
            },
          );

          expect(mockService.startSubscriptionWithCrypto).toHaveBeenCalledWith(
            expect.objectContaining({
              isTrialRequested: false,
            }),
          );
        },
      );
    });

    it('should not request trial when refreshed subscriptions show the product was already trialed', async () => {
      await withController(
        {
          state: {
            pricing: MOCK_PRICE_INFO_RESPONSE,
            trialedProducts: [],
            subscriptions: [],
            lastSelectedPaymentMethod: {
              [PRODUCT_TYPES.SHIELD]: {
                type: PAYMENT_TYPES.byCrypto,
                paymentTokenAddress: '0xtoken',
                paymentTokenSymbol: 'USDT',
                plan: RECURRING_INTERVALS.month,
              },
            },
          },
        },
        async ({ rootMessenger, mockService }) => {
          mockService.startSubscriptionWithCrypto.mockResolvedValue({
            subscriptionId: 'sub_123',
            status: SUBSCRIPTION_STATUSES.active,
          });

          mockService.getSubscriptions
            .mockResolvedValueOnce({
              subscriptions: [],
              trialedProducts: [PRODUCT_TYPES.SHIELD],
            })
            .mockResolvedValueOnce({
              subscriptions: [],
              trialedProducts: [PRODUCT_TYPES.SHIELD],
            })
            .mockResolvedValue(MOCK_GET_SUBSCRIPTIONS_RESPONSE);

          const txMeta = {
            ...generateMockTxMeta(),
            type: TransactionType.shieldSubscriptionApprove,
            chainId: '0x1' as Hex,
            rawTx: '0x123',
            txParams: {
              data: '0x456',
              from: '0x1234567890123456789012345678901234567890',
              to: '0xtoken',
            },
            status: TransactionStatus.submitted,
          };

          await rootMessenger.call(
            'SubscriptionController:submitSubscriptionCryptoApproval',
            {
              productType: PRODUCT_TYPES.SHIELD,
              txMeta,
            },
          );

          expect(mockService.startSubscriptionWithCrypto).toHaveBeenCalledWith(
            expect.objectContaining({
              isTrialRequested: false,
            }),
          );
        },
      );
    });

    it('should handle subscription crypto approval when shield subscription transaction is submitted with reward subscription ID', async () => {
      await withController(
        {
          state: {
            pricing: MOCK_PRICE_INFO_RESPONSE,
            trialedProducts: [],
            subscriptions: [],
            lastSelectedPaymentMethod: {
              [PRODUCT_TYPES.SHIELD]: {
                type: PAYMENT_TYPES.byCrypto,
                paymentTokenAddress: '0xtoken',
                paymentTokenSymbol: 'USDT',
                plan: RECURRING_INTERVALS.month,
              },
            },
          },
        },
        async ({ rootMessenger, mockService }) => {
          mockService.startSubscriptionWithCrypto.mockResolvedValue({
            subscriptionId: 'sub_123',
            status: SUBSCRIPTION_STATUSES.trialing,
          });

          mockService.getSubscriptions
            .mockResolvedValueOnce({
              subscriptions: [],
              trialedProducts: [],
            })
            .mockResolvedValueOnce({
              subscriptions: [],
              trialedProducts: [],
            })
            .mockResolvedValue(MOCK_GET_SUBSCRIPTIONS_RESPONSE);

          // Create a shield subscription approval transaction
          const txMeta = {
            ...generateMockTxMeta(),
            type: TransactionType.shieldSubscriptionApprove,
            chainId: '0x1' as Hex,
            rawTx: '0x123',
            txParams: {
              data: '0x456',
              from: '0x1234567890123456789012345678901234567890',
              to: '0xtoken',
            },
            status: TransactionStatus.submitted,
          };

          await rootMessenger.call(
            'SubscriptionController:submitSubscriptionCryptoApproval',
            {
              productType: PRODUCT_TYPES.SHIELD,
              txMeta,
              isSponsored: false,
              rewardAccountId:
                'eip155:1:0x1234567890123456789012345678901234567890',
            },
          );

          expect(mockService.startSubscriptionWithCrypto).toHaveBeenCalledWith({
            products: [PRODUCT_TYPES.SHIELD],
            isTrialRequested: true,
            recurringInterval: RECURRING_INTERVALS.month,
            billingCycles: 12,
            chainId: '0x1',
            payerAddress: '0x1234567890123456789012345678901234567890',
            tokenSymbol: 'USDT',
            rawTransaction: '0x123',
            cryptoAuthMethod: 'erc20_approval',
            isSponsored: false,
            useTestClock: undefined,
            rewardAccountId:
              'eip155:1:0x1234567890123456789012345678901234567890',
            isEligibleForRefund: false,
          });
        },
      );
    });

    it('should not handle subscription crypto approval when pricing is not found', async () => {
      await withController(
        {
          state: {
            pricing: undefined,
            trialedProducts: [],
            subscriptions: [],
          },
        },
        async ({ rootMessenger, mockService }) => {
          // Create a non-shield subscription transaction
          const txMeta = {
            ...generateMockTxMeta(),
            type: TransactionType.shieldSubscriptionApprove,
            status: TransactionStatus.submitted,
            hash: '0x123',
            rawTx: '0x123',
          };

          await expect(
            rootMessenger.call(
              'SubscriptionController:submitSubscriptionCryptoApproval',
              {
                productType: PRODUCT_TYPES.SHIELD,
                txMeta,
              },
            ),
          ).rejects.toThrow('Subscription pricing not found');

          // Verify that startSubscriptionWithCrypto was not called
          expect(
            mockService.startSubscriptionWithCrypto,
          ).not.toHaveBeenCalled();
        },
      );
    });

    it('should throw for non-shield-approve transaction types', async () => {
      await withController(
        {
          state: {
            pricing: MOCK_PRICE_INFO_RESPONSE,
            trialedProducts: [],
            subscriptions: [],
          },
        },
        async ({ rootMessenger, mockService }) => {
          const txMeta = {
            ...generateMockTxMeta(),
            type: TransactionType.contractInteraction,
            status: TransactionStatus.submitted,
            hash: '0x123',
          };

          await expect(
            rootMessenger.call(
              'SubscriptionController:submitSubscriptionCryptoApproval',
              {
                productType: PRODUCT_TYPES.SHIELD,
                txMeta,
              },
            ),
          ).rejects.toThrow(
            SubscriptionControllerErrorMessage.CryptoApprovalRequiresShieldApprove,
          );

          expect(
            mockService.startSubscriptionWithCrypto,
          ).not.toHaveBeenCalled();
        },
      );
    });

    it('should throw when productType is not Shield', async () => {
      await withController(
        {
          state: {
            pricing: MOCK_PRICE_INFO_RESPONSE,
            trialedProducts: [],
            subscriptions: [],
            lastSelectedPaymentMethod: {
              [PRODUCT_TYPES.MONEY_ACCOUNT_PLUS]: {
                type: PAYMENT_TYPES.byCrypto,
                paymentTokenAddress: '0xtoken',
                paymentTokenSymbol: 'USDT',
                plan: RECURRING_INTERVALS.month,
              },
            },
          },
        },
        async ({ rootMessenger, mockService }) => {
          const txMeta = {
            ...generateMockTxMeta(),
            type: TransactionType.shieldSubscriptionApprove,
            chainId: '0x1' as Hex,
            rawTx: '0x123',
            txParams: {
              data: '0x456',
              from: '0x1234567890123456789012345678901234567890',
              to: '0xtoken',
            },
            status: TransactionStatus.submitted,
          };

          await expect(
            rootMessenger.call(
              'SubscriptionController:submitSubscriptionCryptoApproval',
              {
                // @ts-expect-error only Shield is a valid productType
                productType: PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
                txMeta,
              },
            ),
          ).rejects.toThrow(
            SubscriptionControllerErrorMessage.CryptoApprovalRequiresShieldApprove,
          );

          expect(
            mockService.startSubscriptionWithCrypto,
          ).not.toHaveBeenCalled();
        },
      );
    });

    it('should throw error when chainId is missing', async () => {
      await withController(
        {
          state: {
            pricing: MOCK_PRICE_INFO_RESPONSE,
            trialedProducts: [],
            subscriptions: [],
          },
        },
        async ({ rootMessenger, mockService }) => {
          // Create a transaction without chainId
          const txMeta = {
            ...generateMockTxMeta(),
            type: TransactionType.shieldSubscriptionApprove,
            chainId: undefined as unknown as Hex,
            rawTx: '0x123',
            txParams: {
              data: '0x456',
              from: '0x1234567890123456789012345678901234567890',
              to: '0x789',
            },
            status: TransactionStatus.submitted,
            hash: '0x123',
          };

          await expect(
            rootMessenger.call(
              'SubscriptionController:submitSubscriptionCryptoApproval',
              {
                productType: PRODUCT_TYPES.SHIELD,
                txMeta,
              },
            ),
          ).rejects.toThrow('Chain ID or raw transaction not found');

          // Verify that decodeTransactionDataHandler was not called due to early error
          expect(
            mockService.startSubscriptionWithCrypto,
          ).not.toHaveBeenCalled();
        },
      );
    });

    it('should throw error when last selected payment method is not found', async () => {
      await withController(
        {
          state: {
            pricing: MOCK_PRICE_INFO_RESPONSE,
            trialedProducts: [],
            subscriptions: [],
          },
        },
        async ({ rootMessenger, mockService }) => {
          // Create a shield subscription approval transaction with token address that doesn't exist
          const txMeta = {
            ...generateMockTxMeta(),
            type: TransactionType.shieldSubscriptionApprove,
            chainId: '0x1' as Hex,
            rawTx: '0x123',
            txParams: {
              data: '0x456',
              from: '0x1234567890123456789012345678901234567890',
              to: '0xnonexistent',
            },
            status: TransactionStatus.submitted,
            hash: '0x123',
          };

          await expect(
            rootMessenger.call(
              'SubscriptionController:submitSubscriptionCryptoApproval',
              {
                productType: PRODUCT_TYPES.SHIELD,
                txMeta,
              },
            ),
          ).rejects.toThrow('Last selected payment method not found');

          expect(
            mockService.startSubscriptionWithCrypto,
          ).not.toHaveBeenCalled();
        },
      );
    });

    it('should throw error when product price is not found', async () => {
      await withController(
        {
          state: {
            pricing: MOCK_PRICE_INFO_RESPONSE,
            trialedProducts: [],
            subscriptions: [],
            lastSelectedPaymentMethod: {
              [PRODUCT_TYPES.SHIELD]: {
                type: PAYMENT_TYPES.byCrypto,
                paymentTokenAddress: '0xtoken',
                paymentTokenSymbol: 'USDT',
                plan: 'invalidPlan' as RecurringInterval,
              },
            },
          },
        },
        async ({ rootMessenger, mockService }) => {
          // Create a shield subscription approval transaction
          const txMeta = {
            ...generateMockTxMeta(),
            type: TransactionType.shieldSubscriptionApprove,
            chainId: '0x1' as Hex,
            rawTx: '0x123',
            txParams: {
              data: '0x456',
              from: '0x1234567890123456789012345678901234567890',
              to: '0xtoken',
            },
            status: TransactionStatus.submitted,
            hash: '0x123',
          };

          await expect(
            rootMessenger.call(
              'SubscriptionController:submitSubscriptionCryptoApproval',
              {
                productType: PRODUCT_TYPES.SHIELD,
                txMeta,
              },
            ),
          ).rejects.toThrow(
            SubscriptionControllerErrorMessage.ProductPriceNotFound,
          );

          expect(
            mockService.startSubscriptionWithCrypto,
          ).not.toHaveBeenCalled();
        },
      );
    });

    it('should update payment method when user has active subscription', async () => {
      await withController(
        {
          state: {
            pricing: MOCK_PRICE_INFO_RESPONSE,
            trialedProducts: [],
            subscriptions: [MOCK_SUBSCRIPTION],
            lastSelectedPaymentMethod: {
              [PRODUCT_TYPES.SHIELD]: {
                type: PAYMENT_TYPES.byCrypto,
                paymentTokenAddress: '0xtoken',
                paymentTokenSymbol: 'USDT',
                plan: RECURRING_INTERVALS.month,
              },
            },
          },
        },
        async ({ rootMessenger, mockService }) => {
          mockService.updatePaymentMethodCrypto.mockResolvedValue(undefined);
          mockService.getSubscriptions.mockResolvedValue(
            MOCK_GET_SUBSCRIPTIONS_RESPONSE,
          );

          const txMeta = {
            ...generateMockTxMeta(),
            type: TransactionType.shieldSubscriptionApprove,
            chainId: '0x1' as Hex,
            rawTx: '0x123',
            txParams: {
              data: '0x456',
              from: '0x1234567890123456789012345678901234567890',
              to: '0xtoken',
            },
            status: TransactionStatus.submitted,
          };

          await rootMessenger.call(
            'SubscriptionController:submitSubscriptionCryptoApproval',
            {
              productType: PRODUCT_TYPES.SHIELD,
              txMeta,
            },
          );

          expect(mockService.updatePaymentMethodCrypto).toHaveBeenCalledTimes(
            1,
          );
          expect(
            mockService.startSubscriptionWithCrypto,
          ).not.toHaveBeenCalled();
        },
      );
    });

    it('should update payment method when the subscription is awaiting funds', async () => {
      await withController(
        {
          state: {
            pricing: MOCK_PRICE_INFO_RESPONSE,
            trialedProducts: [],
            subscriptions: [],
            lastSelectedPaymentMethod: {
              [PRODUCT_TYPES.SHIELD]: {
                type: PAYMENT_TYPES.byCrypto,
                paymentTokenAddress: '0xtoken',
                paymentTokenSymbol: 'USDT',
                plan: RECURRING_INTERVALS.month,
              },
            },
          },
        },
        async ({ rootMessenger, mockService }) => {
          mockService.updatePaymentMethodCrypto.mockResolvedValue(undefined);
          mockService.getSubscriptions.mockResolvedValue({
            subscriptions: [
              {
                ...MOCK_CRYPTO_SUBSCRIPTION,
                status: SUBSCRIPTION_STATUSES.awaitingFunds,
              },
            ],
            trialedProducts: [],
          });

          const txMeta = {
            ...generateMockTxMeta(),
            type: TransactionType.shieldSubscriptionApprove,
            chainId: '0x1' as Hex,
            rawTx: '0x123',
            txParams: {
              data: '0x456',
              from: '0x1234567890123456789012345678901234567890',
              to: '0xtoken',
            },
            status: TransactionStatus.submitted,
          };

          await rootMessenger.call(
            'SubscriptionController:submitSubscriptionCryptoApproval',
            {
              productType: PRODUCT_TYPES.SHIELD,
              txMeta,
            },
          );

          expect(mockService.updatePaymentMethodCrypto).toHaveBeenCalledTimes(
            1,
          );
          expect(
            mockService.startSubscriptionWithCrypto,
          ).not.toHaveBeenCalled();
        },
      );
    });

    it('should throw error when subscription status is not valid for crypto approval', async () => {
      await withController(
        {
          state: {
            pricing: MOCK_PRICE_INFO_RESPONSE,
            trialedProducts: [],
            subscriptions: [],
            lastSelectedPaymentMethod: {
              [PRODUCT_TYPES.SHIELD]: {
                type: PAYMENT_TYPES.byCrypto,
                paymentTokenAddress: '0xtoken',
                paymentTokenSymbol: 'USDT',
                plan: RECURRING_INTERVALS.month,
              },
            },
          },
        },
        async ({ rootMessenger, mockService }) => {
          mockService.getSubscriptions.mockResolvedValue({
            subscriptions: [
              {
                ...MOCK_SUBSCRIPTION,
                status: SUBSCRIPTION_STATUSES.incomplete,
              },
            ],
            trialedProducts: [],
          });

          const txMeta = {
            ...generateMockTxMeta(),
            type: TransactionType.shieldSubscriptionApprove,
            chainId: '0x1' as Hex,
            rawTx: '0x123',
            txParams: {
              data: '0x456',
              from: '0x1234567890123456789012345678901234567890',
              to: '0xtoken',
            },
            status: TransactionStatus.submitted,
          };

          await expect(
            rootMessenger.call(
              'SubscriptionController:submitSubscriptionCryptoApproval',
              {
                productType: PRODUCT_TYPES.SHIELD,
                txMeta,
              },
            ),
          ).rejects.toThrow(
            SubscriptionControllerErrorMessage.SubscriptionNotValidForCryptoApproval,
          );
        },
      );
    });
  });

  describe('linkRewards', () => {
    it('should link rewards successfully', async () => {
      await withController(
        {
          state: {
            subscriptions: [MOCK_SUBSCRIPTION],
          },
        },
        async ({ rootMessenger, mockService }) => {
          const linkRewardsSpy = vi
            .spyOn(mockService, 'linkRewards')
            .mockResolvedValue({
              success: true,
            });
          await rootMessenger.call('SubscriptionController:linkRewards', {
            subscriptionId: 'sub_123456789',
            rewardAccountId:
              'eip155:1:0x1234567890123456789012345678901234567890',
          });
          expect(linkRewardsSpy).toHaveBeenCalledWith({
            rewardAccountId:
              'eip155:1:0x1234567890123456789012345678901234567890',
          });
          expect(linkRewardsSpy).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('should throw error when user is not subscribed', async () => {
      await withController(async ({ rootMessenger }) => {
        await expect(
          rootMessenger.call('SubscriptionController:linkRewards', {
            subscriptionId: 'sub_123456789',
            rewardAccountId:
              'eip155:1:0x1234567890123456789012345678901234567890',
          }),
        ).rejects.toThrow(SubscriptionControllerErrorMessage.UserNotSubscribed);
      });
    });

    it('should throw error when link rewards fails', async () => {
      await withController(
        {
          state: {
            subscriptions: [MOCK_SUBSCRIPTION],
          },
        },
        async ({ rootMessenger, mockService }) => {
          mockService.linkRewards.mockResolvedValue({
            success: false,
          });
          await expect(
            rootMessenger.call('SubscriptionController:linkRewards', {
              subscriptionId: 'sub_123456789',
              rewardAccountId:
                'eip155:1:0x1234567890123456789012345678901234567890',
            }),
          ).rejects.toThrow(
            SubscriptionControllerErrorMessage.LinkRewardsFailed,
          );
        },
      );
    });
  });
});
