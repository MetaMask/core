import { DEFAULT_MAX_RETRIES } from '@metamask/base-data-service';
import { Messenger, MOCK_ANY_NAMESPACE } from '@metamask/messenger';
import type {
  MessengerActions,
  MessengerEvents,
  MockAnyNamespace,
} from '@metamask/messenger';
import { create } from '@metamask/superstruct';
import { describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';

import {
  CANCELLATION_REASONS,
  REFUND_INELIGIBLE_REASONS,
  REFUND_STATUSES,
  SubscriptionControllerErrorMessage,
  SubscriptionServiceErrorMessage,
} from './constants.js';
import { SubscriptionServiceError } from './errors.js';
import { SubscriptionBenefitsResponseStruct } from './SubscriptionService-structs.js';
import { serviceName, SubscriptionService } from './SubscriptionService.js';
import type { SubscriptionServiceMessenger } from './SubscriptionService.js';
import type {
  StartSubscriptionRequest,
  StartCryptoSubscriptionRequest,
  Subscription,
  SubscriptionBenefitsResponse,
  PricingResponse,
  ReplacePaymentMethodRequest,
  UpdatePaymentMethodCardRequest,
  UpdatePaymentMethodCryptoRequest,
  SubscriptionEligibility,
} from './types.js';
import {
  CANCEL_TYPES,
  CRYPTO_AUTH_METHODS,
  PAYMENT_TYPES,
  PRODUCT_TYPES,
  RECURRING_INTERVALS,
  SUBSCRIPTION_STATUSES,
  SubscriptionUserEvent,
} from './types.js';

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

const MOCK_ACCESS_TOKEN = 'mock-access-token-12345';

const MOCK_SESSION_PROFILE = {
  profileId: 'profile-1',
  canonicalProfileId: 'canonical-profile-1',
  metaMetricsId: 'metametrics-1',
};

const MOCK_START_SUBSCRIPTION_REQUEST: StartSubscriptionRequest = {
  products: [PRODUCT_TYPES.SHIELD],
  isTrialRequested: true,
  recurringInterval: RECURRING_INTERVALS.month,
};

const MOCK_START_SUBSCRIPTION_RESPONSE = {
  checkoutSessionUrl: 'https://checkout.example.com/session/123',
};

const MOCK_HEADERS = {
  'Content-Type': 'application/json',
  Authorization: `Bearer ${MOCK_ACCESS_TOKEN}`,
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

/**
 * Creates a mock subscription eligibility response
 *
 * @param overrides - Optional overrides for the response
 * @returns Mock eligibility response
 */
function createMockEligibilityResponse(
  overrides = {},
): SubscriptionEligibility {
  return {
    product: PRODUCT_TYPES.SHIELD,
    canSubscribe: true,
    canViewEntryModal: true,
    cohorts: [],
    assignedCohort: null,
    hasAssignedCohortExpired: false,
    ...overrides,
  };
}

type RootMessenger = Messenger<
  MockAnyNamespace,
  MessengerActions<SubscriptionServiceMessenger>,
  MessengerEvents<SubscriptionServiceMessenger>
>;

const TEST_BASE_URL = 'https://subscription.test';

type MockServiceContext = {
  service: SubscriptionService;
  fetchMock: Mock;
  captureExceptionMock: Mock;
  rootMessenger: RootMessenger;
  messenger: SubscriptionServiceMessenger;
  getBearerToken: Mock;
  getSessionProfile: Mock;
};

function createRootMessenger(): RootMessenger {
  return new Messenger({ namespace: MOCK_ANY_NAMESPACE });
}

function createService({
  baseUrl = TEST_BASE_URL,
  fetchMock,
  captureExceptionMock = vi.fn(),
  getBearerToken = vi.fn().mockResolvedValue(MOCK_ACCESS_TOKEN),
  getSessionProfile = vi.fn().mockResolvedValue(MOCK_SESSION_PROFILE),
}: {
  baseUrl?: string;
  fetchMock: Mock;
  captureExceptionMock?: Mock;
  getBearerToken?: Mock;
  getSessionProfile?: Mock;
}): MockServiceContext {
  const rootMessenger = createRootMessenger();
  rootMessenger.registerActionHandler(
    'AuthenticationController:getBearerToken',
    getBearerToken,
  );
  rootMessenger.registerActionHandler(
    'AuthenticationController:getSessionProfile',
    getSessionProfile,
  );
  const messenger: SubscriptionServiceMessenger = new Messenger({
    namespace: serviceName,
    parent: rootMessenger,
  });
  rootMessenger.delegate({
    messenger,
    actions: [
      'AuthenticationController:getBearerToken',
      'AuthenticationController:getSessionProfile',
    ],
    events: [],
  });
  const service = new SubscriptionService({
    messenger,
    baseUrl,
    fetchFunction: fetchMock,
    captureException: captureExceptionMock,
  });

  return {
    service,
    fetchMock,
    captureExceptionMock,
    rootMessenger,
    messenger,
    getBearerToken,
    getSessionProfile,
  };
}

function withMockSubscriptionService(
  fn: (params: MockServiceContext) => Promise<void>,
  options: {
    getBearerToken?: Mock;
    getSessionProfile?: Mock;
  } = {},
): Promise<void> {
  const fetchMock = vi.fn();
  const captureExceptionMock = vi.fn();
  const context = createService({
    fetchMock,
    captureExceptionMock,
    getBearerToken: options.getBearerToken,
    getSessionProfile: options.getSessionProfile,
  });
  return fn(context);
}

type MockResponseOptions = {
  ok?: boolean;
  status?: number;
  jsonData?: unknown;
  textData?: string;
  contentType?: string | null;
};

function createMockResponse({
  ok = true,
  status = 200,
  jsonData,
  textData = '',
  contentType = 'application/json',
}: MockResponseOptions): Response {
  return {
    ok,
    status,
    headers: {
      get: (key: string) =>
        key.toLowerCase() === 'content-type' ? contentType : null,
    },
    json: vi.fn().mockResolvedValue(jsonData),
    text: vi.fn().mockResolvedValue(textData),
  } as unknown as Response;
}

/**
 * Builds an expected request URL.
 *
 * @param path - The endpoint path.
 * @returns The expected request URL.
 */
function subscriptionUrl(path: string): string {
  return `${TEST_BASE_URL}/v1/${path}`;
}

describe('SubscriptionService', () => {
  describe('constructor', () => {
    it('should create instance with valid config', () => {
      const { service } = createService({ fetchMock: vi.fn() });

      expect(service).toBeInstanceOf(SubscriptionService);
    });

    it('defaults fetchFunction to globalThis.fetch when omitted', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        createMockResponse({
          jsonData: {
            customerId: 'cus_1',
            subscriptions: [],
            trialedProducts: [],
          },
        }),
      );

      try {
        const rootMessenger = createRootMessenger();
        rootMessenger.registerActionHandler(
          'AuthenticationController:getBearerToken',
          async () => MOCK_ACCESS_TOKEN,
        );
        rootMessenger.registerActionHandler(
          'AuthenticationController:getSessionProfile',
          async () => MOCK_SESSION_PROFILE,
        );
        const messenger: SubscriptionServiceMessenger = new Messenger({
          namespace: serviceName,
          parent: rootMessenger,
        });
        rootMessenger.delegate({
          messenger,
          actions: [
            'AuthenticationController:getBearerToken',
            'AuthenticationController:getSessionProfile',
          ],
          events: [],
        });
        const service = new SubscriptionService({
          messenger,
          baseUrl: TEST_BASE_URL,
        });

        await service.getSubscriptions();

        expect(fetchSpy).toHaveBeenCalledWith(
          subscriptionUrl('subscriptions'),
          expect.anything(),
        );
      } finally {
        fetchSpy.mockRestore();
      }
    });

    it('uses the configured base URL for requests', async () => {
      const fetchMock = vi.fn();
      const rootMessenger = createRootMessenger();
      rootMessenger.registerActionHandler(
        'AuthenticationController:getBearerToken',
        async () => MOCK_ACCESS_TOKEN,
      );
      rootMessenger.registerActionHandler(
        'AuthenticationController:getSessionProfile',
        async () => MOCK_SESSION_PROFILE,
      );
      const messenger: SubscriptionServiceMessenger = new Messenger({
        namespace: serviceName,
        parent: rootMessenger,
      });
      rootMessenger.delegate({
        messenger,
        actions: [
          'AuthenticationController:getBearerToken',
          'AuthenticationController:getSessionProfile',
        ],
        events: [],
      });
      const service = new SubscriptionService({
        messenger,
        baseUrl: 'https://subscription.example.com',
        fetchFunction: fetchMock,
      });

      fetchMock.mockResolvedValue(
        createMockResponse({
          jsonData: {
            customerId: 'cus_1',
            subscriptions: [],
            trialedProducts: [],
          },
        }),
      );

      await service.getSubscriptions();

      expect(fetchMock).toHaveBeenCalledWith(
        'https://subscription.example.com/v1/subscriptions',
        expect.anything(),
      );
    });
  });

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

    it('rejects an eligible response without products', () => {
      expect(() =>
        create(
          { eligible: true, billingPeriodId: 'bp_2026_08_15' },
          SubscriptionBenefitsResponseStruct,
        ),
      ).toThrow(/products/u);
    });

    it('rejects an ineligible response without products', () => {
      expect(() =>
        create(
          { eligible: false, billingPeriodId: null },
          SubscriptionBenefitsResponseStruct,
        ),
      ).toThrow(/products/u);
    });

    it('rejects non-numeric lifetime earnings fields', () => {
      expect(() =>
        create(
          {
            ...MOCK_BENEFITS_RESPONSE,
            products: {
              ...MOCK_BENEFITS_RESPONSE.products,
              swaps: {
                ...MOCK_BENEFITS_RESPONSE.products.swaps,
                lifetimeWaivedFeeMicroUsd: '1200000',
              },
            },
          },
          SubscriptionBenefitsResponseStruct,
        ),
      ).toThrow(/lifetimeWaivedFeeMicroUsd/u);
    });
  });

  describe('getBenefits', () => {
    it('should fetch eligible benefits successfully', async () => {
      await withMockSubscriptionService(
        async ({ service, fetchMock, getBearerToken, getSessionProfile }) => {
          fetchMock.mockResolvedValue(
            createMockResponse({ jsonData: MOCK_BENEFITS_RESPONSE }),
          );

          const result = await service.getBenefits();

          expect(result).toStrictEqual(MOCK_BENEFITS_RESPONSE);
          expect(getBearerToken).toHaveBeenCalledTimes(1);
          expect(getSessionProfile).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('should fetch ineligible benefits successfully', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        fetchMock.mockResolvedValue(
          createMockResponse({ jsonData: MOCK_INELIGIBLE_BENEFITS_RESPONSE }),
        );

        const result = await service.getBenefits();

        expect(result).toStrictEqual(MOCK_INELIGIBLE_BENEFITS_RESPONSE);
      });
    });

    it('should throw SubscriptionServiceError for network errors', async () => {
      await withMockSubscriptionService(
        async ({ service, fetchMock, captureExceptionMock }) => {
          const networkError = new Error('Network error');
          fetchMock.mockRejectedValue(networkError);

          const error = await service
            .getBenefits()
            .catch((rejection) => rejection);

          expect(error).toBeInstanceOf(SubscriptionServiceError);
          const serviceError = error as SubscriptionServiceError;
          expect(serviceError.message).toBe(
            `Failed to make request. ${SubscriptionServiceErrorMessage.FailedToGetBenefits} (url: ${TEST_BASE_URL}/v1/benefits)`,
          );
          expect(serviceError.cause).toBe(networkError);
          expect(captureExceptionMock).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('should throw SubscriptionServiceError for non-ok responses', async () => {
      await withMockSubscriptionService(
        async ({ service, fetchMock, captureExceptionMock }) => {
          fetchMock.mockResolvedValue(
            createMockResponse({
              ok: false,
              status: 500,
              jsonData: { message: 'Internal Server Error' },
            }),
          );

          const requestPromise = service.getBenefits();

          await expect(requestPromise).rejects.toThrow(
            SubscriptionServiceError,
          );
          await expect(requestPromise).rejects.toThrow(
            `Failed to make request. ${SubscriptionServiceErrorMessage.FailedToGetBenefits} (url: ${TEST_BASE_URL}/v1/benefits)`,
          );
          expect(captureExceptionMock).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('should handle authentication errors', async () => {
      await withMockSubscriptionService(
        async ({ service, fetchMock }) => {
          const requestPromise = service.getBenefits();

          await expect(requestPromise).rejects.toThrow(
            SubscriptionServiceError,
          );
          await expect(requestPromise).rejects.toThrow(
            'Failed to get authorization header. Wallet is locked',
          );
          expect(fetchMock).not.toHaveBeenCalled();
        },
        {
          getBearerToken: vi
            .fn()
            .mockRejectedValue(new Error('Wallet is locked')),
        },
      );
    });

    it('should reject malformed responses', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        fetchMock.mockResolvedValue(
          createMockResponse({
            jsonData: { eligible: true, billingPeriodId: 'bp_2026_08_15' },
          }),
        );

        await expect(service.getBenefits()).rejects.toThrow(/products/u);
      });
    });
  });

  describe('getSubscriptions', () => {
    it.each([
      { type: 'card', card: {} },
      { type: 'crypto' },
      { type: 'crypto', crypto: { chainId: '0x1', tokenSymbol: 'USDC' } },
    ])(
      'keeps subscriptions with incomplete details: %j',
      async (paymentMethod) => {
        await withMockSubscriptionService(
          async ({ service, fetchMock, captureExceptionMock }) => {
            const subscription = {
              ...MOCK_SUBSCRIPTION,
              id: 'sub_partial',
              paymentMethod,
            };
            fetchMock.mockResolvedValue(
              createMockResponse({
                jsonData: {
                  subscriptions: [subscription, MOCK_SUBSCRIPTION],
                  lastSubscription: { ...subscription, id: 'sub_last' },
                  trialedProducts: [],
                },
              }),
            );

            const result = await service.getSubscriptions();

            expect(result.subscriptions).toStrictEqual([
              { ...subscription, paymentMethod: { type: paymentMethod.type } },
              MOCK_SUBSCRIPTION,
            ]);
            expect(result.lastSubscription?.paymentMethod).toStrictEqual({
              type: paymentMethod.type,
            });
            expect(captureExceptionMock).toHaveBeenCalledTimes(2);
            for (const id of ['sub_partial', 'sub_last']) {
              expect(captureExceptionMock).toHaveBeenCalledWith(
                new Error(
                  `Missing ${paymentMethod.type} payment details for subscription ${id}`,
                ),
              );
            }
          },
        );
      },
    );

    it('reports and rejects an unknown payment method type', async () => {
      await withMockSubscriptionService(
        async ({ service, fetchMock, captureExceptionMock }) => {
          fetchMock.mockResolvedValue(
            createMockResponse({
              jsonData: {
                subscriptions: [
                  { ...MOCK_SUBSCRIPTION, paymentMethod: { type: 'unknown' } },
                ],
                trialedProducts: [],
              },
            }),
          );
          await expect(service.getSubscriptions()).rejects.toThrow(
            /subscriptions\.0\.paymentMethod/u,
          );
          expect(captureExceptionMock).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('preserves the reward account ID and product currency returned by the API', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        const response = {
          rewardAccountId: 'test-reward-account-id',
          subscriptions: [
            {
              ...MOCK_SUBSCRIPTION,
              products: [{ ...MOCK_SUBSCRIPTION.products[0], currency: 'eur' }],
            },
          ],
          trialedProducts: [],
        };
        fetchMock.mockResolvedValue(createMockResponse({ jsonData: response }));

        expect(await service.getSubscriptions()).toStrictEqual(response);
      });
    });

    it('accepts the complete payment-error response shape', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        fetchMock.mockResolvedValue(
          createMockResponse({
            jsonData: {
              trialedProducts: [PRODUCT_TYPES.MONEY_ACCOUNT_PLUS],
              subscriptions: [
                {
                  id: 'sub_money_account_plus_123',
                  products: [
                    {
                      name: PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
                      unitAmount: 999,
                      unitDecimals: 2,
                      currency: 'usd',
                    },
                  ],
                  currentPeriodStart: '2024-01-01T00:00:00Z',
                  currentPeriodEnd: '2024-02-01T00:00:00Z',
                  status: SUBSCRIPTION_STATUSES.paused,
                  interval: RECURRING_INTERVALS.month,
                  paymentMethod: {
                    type: PAYMENT_TYPES.byCrypto,
                    crypto: {
                      payerAddress:
                        '0x123456789012345678901234567890123456abcd',
                      chainId: '0x1',
                      tokenSymbol: 'pvmUSD',
                      error: 'insufficient_balance',
                    },
                  },
                  cancelType: CANCEL_TYPES.ALLOWED_IMMEDIATE,
                  isEligibleForSupport: false,
                  lastInvoice: {
                    id: 'in_123',
                    status: 'FAILED',
                    errorCode: 'insufficient_balance',
                    updatedAt: '2026-09-20T12:00:00.000Z',
                  },
                },
              ],
            },
          }),
        );

        const result = await service.getSubscriptions();

        expect(result.trialedProducts).toStrictEqual([
          PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
        ]);
        expect(result.subscriptions[0]).toMatchObject({
          status: SUBSCRIPTION_STATUSES.paused,
          lastInvoice: {
            id: 'in_123',
            status: 'FAILED',
            errorCode: 'insufficient_balance',
            updatedAt: '2026-09-20T12:00:00.000Z',
          },
        });
      });
    });

    it('accepts delegation execution error codes on the last invoice', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        fetchMock.mockResolvedValue(
          createMockResponse({
            jsonData: {
              trialedProducts: [],
              subscriptions: [
                {
                  id: 'sub_money_account_plus_123',
                  products: [
                    {
                      name: PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
                      unitAmount: 999,
                      unitDecimals: 2,
                      currency: 'usd',
                    },
                  ],
                  currentPeriodStart: '2024-01-01T00:00:00Z',
                  currentPeriodEnd: '2024-02-01T00:00:00Z',
                  status: SUBSCRIPTION_STATUSES.paused,
                  interval: RECURRING_INTERVALS.month,
                  paymentMethod: {
                    type: PAYMENT_TYPES.byCrypto,
                    crypto: {
                      payerAddress:
                        '0x123456789012345678901234567890123456abcd',
                      chainId: '0x1',
                      tokenSymbol: 'pvmUSD',
                      error: 'insufficient_balance',
                    },
                  },
                  cancelType: CANCEL_TYPES.ALLOWED_IMMEDIATE,
                  isEligibleForSupport: false,
                  lastInvoice: {
                    id: 'in_123',
                    status: 'FAILED',
                    errorCode: 'delegation_not_found',
                    updatedAt: '2026-09-20T12:00:00.000Z',
                  },
                },
              ],
            },
          }),
        );

        const result = await service.getSubscriptions();

        expect(result).toMatchObject({
          subscriptions: [
            expect.objectContaining({
              paymentMethod: expect.objectContaining({
                crypto: expect.objectContaining({
                  error: 'insufficient_balance',
                }),
              }),
              lastInvoice: expect.objectContaining({
                errorCode: 'delegation_not_found',
              }),
            }),
          ],
        });
      });
    });

    it('accepts a last invoice without updatedAt', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        fetchMock.mockResolvedValue(
          createMockResponse({
            jsonData: {
              trialedProducts: [],
              subscriptions: [
                {
                  id: 'sub_money_account_plus_123',
                  products: [
                    {
                      name: PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
                      unitAmount: 999,
                      unitDecimals: 2,
                      currency: 'usd',
                    },
                  ],
                  currentPeriodStart: '2024-01-01T00:00:00Z',
                  currentPeriodEnd: '2024-02-01T00:00:00Z',
                  status: SUBSCRIPTION_STATUSES.active,
                  interval: RECURRING_INTERVALS.month,
                  paymentMethod: {
                    type: PAYMENT_TYPES.byCrypto,
                    crypto: {
                      payerAddress:
                        '0x123456789012345678901234567890123456abcd',
                      chainId: '0x1',
                      tokenSymbol: 'pvmUSD',
                    },
                  },
                  cancelType: CANCEL_TYPES.ALLOWED_AT_PERIOD_END,
                  isEligibleForSupport: true,
                  lastInvoice: {
                    id: 'in_123',
                    status: 'SUCCEEDED',
                  },
                },
              ],
            },
          }),
        );

        const result = await service.getSubscriptions();

        expect(result.subscriptions[0].lastInvoice).toStrictEqual({
          id: 'in_123',
          status: 'SUCCEEDED',
        });
      });
    });

    it('accepts a card payment method without displayBrand', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        fetchMock.mockResolvedValue(
          createMockResponse({
            jsonData: {
              trialedProducts: [],
              subscriptions: [
                {
                  ...MOCK_SUBSCRIPTION,
                  paymentMethod: {
                    type: PAYMENT_TYPES.byCard,
                    card: {
                      brand: 'visa',
                      last4: '1234',
                    },
                  },
                },
              ],
            },
          }),
        );

        const result = await service.getSubscriptions();

        expect(result.subscriptions[0].paymentMethod).toStrictEqual({
          type: PAYMENT_TYPES.byCard,
          card: {
            brand: 'visa',
            last4: '1234',
          },
        });
      });
    });

    it('accepts the awaiting_funds subscription status', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        fetchMock.mockResolvedValue(
          createMockResponse({
            jsonData: {
              trialedProducts: [],
              subscriptions: [
                {
                  ...MOCK_SUBSCRIPTION,
                  status: 'awaiting_funds',
                },
              ],
            },
          }),
        );

        const result = await service.getSubscriptions();

        expect(result.subscriptions[0].status).toBe(
          SUBSCRIPTION_STATUSES.awaitingFunds,
        );
      });
    });

    it('accepts unknown payment execution and payment method error codes', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        fetchMock.mockResolvedValue(
          createMockResponse({
            jsonData: {
              trialedProducts: [],
              subscriptions: [
                {
                  id: 'sub_money_account_plus_123',
                  products: [
                    {
                      name: PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
                      unitAmount: 999,
                      unitDecimals: 2,
                      currency: 'usd',
                    },
                  ],
                  currentPeriodStart: '2024-01-01T00:00:00Z',
                  currentPeriodEnd: '2024-02-01T00:00:00Z',
                  status: SUBSCRIPTION_STATUSES.paused,
                  interval: RECURRING_INTERVALS.month,
                  paymentMethod: {
                    type: PAYMENT_TYPES.byCrypto,
                    crypto: {
                      payerAddress:
                        '0x123456789012345678901234567890123456abcd',
                      chainId: '0x1',
                      tokenSymbol: 'pvmUSD',
                      error: 'unknown_payment_error',
                    },
                  },
                  cancelType: CANCEL_TYPES.ALLOWED_IMMEDIATE,
                  isEligibleForSupport: false,
                  lastInvoice: {
                    id: 'in_123',
                    status: 'FAILED',
                    errorCode: 'unknown_payment_error',
                    updatedAt: '2026-09-20T12:00:00.000Z',
                  },
                },
              ],
            },
          }),
        );

        const result = await service.getSubscriptions();
        expect(result.subscriptions[0].paymentMethod).toMatchObject({
          type: PAYMENT_TYPES.byCrypto,
          crypto: {
            error: 'unknown_payment_error',
          },
        });
        expect(result.subscriptions[0].lastInvoice?.errorCode).toBe(
          'unknown_payment_error',
        );
      });
    });

    it('returns product entitlements from the subscriptions response', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        const productEntitlements = {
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
              prioritySupport: false,
              shieldClaim: true,
            },
          },
        };
        fetchMock.mockResolvedValue(
          createMockResponse({
            jsonData: {
              subscriptions: [],
              trialedProducts: [],
              productEntitlements,
            },
          }),
        );

        const result = await service.getSubscriptions();

        expect(result.productEntitlements).toStrictEqual(productEntitlements);
      });
    });

    it('rejects malformed product entitlements', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        fetchMock.mockResolvedValue(
          createMockResponse({
            jsonData: {
              subscriptions: [],
              trialedProducts: [],
              productEntitlements: {
                [PRODUCT_TYPES.MONEY_ACCOUNT_PLUS]: {
                  plan: 'premium',
                  entitlements: {
                    perpsFeeWaiver: false,
                    predictFreeTx: true,
                    premiumApy: 'yes',
                    swapFeeWaiver: true,
                  },
                },
              },
            },
          }),
        );

        await expect(service.getSubscriptions()).rejects.toThrow(
          'Expected a value of type `boolean`',
        );
      });
    });

    it('accepts Shield product entitlements when Money Account is absent', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        const productEntitlements = {
          [PRODUCT_TYPES.SHIELD]: {
            entitlements: {
              prioritySupport: false,
              shieldClaim: true,
            },
          },
        };
        fetchMock.mockResolvedValue(
          createMockResponse({
            jsonData: {
              subscriptions: [],
              trialedProducts: [],
              productEntitlements,
            },
          }),
        );

        const result = await service.getSubscriptions();

        expect(result.productEntitlements).toStrictEqual(productEntitlements);
      });
    });

    it('accepts Money Account product entitlements when Shield is absent', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        const productEntitlements = {
          [PRODUCT_TYPES.MONEY_ACCOUNT_PLUS]: {
            plan: 'premium',
            entitlements: {
              perpsFeeWaiver: false,
              predictFreeTx: true,
              premiumApy: true,
              swapFeeWaiver: true,
            },
          },
        };
        fetchMock.mockResolvedValue(
          createMockResponse({
            jsonData: {
              subscriptions: [],
              trialedProducts: [],
              productEntitlements,
            },
          }),
        );

        const result = await service.getSubscriptions();

        expect(result.productEntitlements).toStrictEqual(productEntitlements);
      });
    });

    it('rejects product entitlements with missing required features', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        fetchMock.mockResolvedValue(
          createMockResponse({
            jsonData: {
              subscriptions: [],
              trialedProducts: [],
              productEntitlements: {
                [PRODUCT_TYPES.SHIELD]: {
                  entitlements: {
                    shieldClaim: true,
                  },
                },
              },
            },
          }),
        );

        await expect(service.getSubscriptions()).rejects.toThrow(
          'prioritySupport',
        );
      });
    });

    it('rejects Money Account entitlements with a missing plan', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        fetchMock.mockResolvedValue(
          createMockResponse({
            jsonData: {
              subscriptions: [],
              trialedProducts: [],
              productEntitlements: {
                [PRODUCT_TYPES.MONEY_ACCOUNT_PLUS]: {
                  entitlements: {
                    perpsFeeWaiver: false,
                    predictFreeTx: true,
                    premiumApy: true,
                    swapFeeWaiver: true,
                  },
                },
              },
            },
          }),
        );

        await expect(service.getSubscriptions()).rejects.toThrow('plan');
      });
    });

    it('rejects Money Account entitlements with missing required features', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        fetchMock.mockResolvedValue(
          createMockResponse({
            jsonData: {
              subscriptions: [],
              trialedProducts: [],
              productEntitlements: {
                [PRODUCT_TYPES.MONEY_ACCOUNT_PLUS]: {
                  plan: 'premium',
                  entitlements: {
                    premiumApy: true,
                    swapFeeWaiver: true,
                  },
                },
              },
            },
          }),
        );

        await expect(service.getSubscriptions()).rejects.toThrow(
          'perpsFeeWaiver',
        );
      });
    });

    it('should fetch subscriptions successfully', async () => {
      await withMockSubscriptionService(
        async ({ service, fetchMock, getBearerToken, getSessionProfile }) => {
          fetchMock.mockResolvedValue(
            createMockResponse({
              jsonData: {
                customerId: 'cus_1',
                subscriptions: [MOCK_SUBSCRIPTION],
                trialedProducts: [],
              },
            }),
          );

          const result = await service.getSubscriptions();

          expect(result).toStrictEqual({
            customerId: 'cus_1',
            subscriptions: [MOCK_SUBSCRIPTION],
            trialedProducts: [],
          });
          expect(getBearerToken).toHaveBeenCalledTimes(1);
          expect(getSessionProfile).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('should send correct URL and headers', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        fetchMock.mockResolvedValue(
          createMockResponse({
            jsonData: {
              customerId: 'cus_1',
              subscriptions: [],
              trialedProducts: [],
            },
          }),
        );

        await service.getSubscriptions();

        expect(fetchMock).toHaveBeenCalledWith(
          subscriptionUrl('subscriptions'),
          {
            method: 'GET',
            headers: MOCK_HEADERS,
            body: undefined,
          },
        );
      });
    });

    it('should throw when URL construction fails', async () => {
      const fetchMock = vi.fn();
      const captureExceptionMock = vi.fn();
      const { service } = createService({
        baseUrl: 'not-a-url',
        fetchMock,
        captureExceptionMock,
      });

      await expect(service.getSubscriptions()).rejects.toThrow('Invalid URL');
      expect(fetchMock).not.toHaveBeenCalled();
      expect(captureExceptionMock).toHaveBeenCalledTimes(1);
      const capturedError = captureExceptionMock.mock.calls[0][0] as Error & {
        cause?: Error;
      };
      expect(capturedError.message).toBe(
        'Failed to get subscription API URL. Invalid URL',
      );
    });

    it('should capture non-Error URL construction failures', async () => {
      const fetchMock = vi.fn();
      const captureExceptionMock = vi.fn();
      const { service } = createService({ fetchMock, captureExceptionMock });
      const urlSpy = vi
        .spyOn(globalThis, 'URL')
        .mockImplementation(function () {
          // eslint-disable-next-line @typescript-eslint/only-throw-error
          throw 'string error';
        });

      try {
        const error = await service
          .getSubscriptions()
          .catch((rejection) => rejection);
        expect(error).toBe('string error');
      } finally {
        urlSpy.mockRestore();
      }

      expect(fetchMock).not.toHaveBeenCalled();
      expect(captureExceptionMock).toHaveBeenCalledTimes(1);
      const capturedError = captureExceptionMock.mock.calls[0][0] as Error & {
        cause?: Error;
      };
      expect(capturedError.message).toBe(
        'Failed to get subscription API URL. Unknown error when getting subscription API URL',
      );
      expect(capturedError.cause).toBeInstanceOf(Error);
      expect(capturedError.cause?.message).toBe(
        'Unknown error when getting subscription API URL',
      );
    });

    it('should throw SubscriptionServiceError for network errors', async () => {
      await withMockSubscriptionService(
        async ({ service, fetchMock, captureExceptionMock }) => {
          const networkError = new Error('Network error');
          fetchMock.mockRejectedValue(networkError);

          const error = await service.getSubscriptions().then(
            () => {
              throw new Error('Expected getSubscriptions to throw');
            },
            (rejection) => rejection,
          );

          expect(error).toBeInstanceOf(SubscriptionServiceError);
          const serviceError = error as SubscriptionServiceError;
          expect(serviceError.message).toBe(
            `Failed to make request. ${SubscriptionServiceErrorMessage.FailedToGetSubscriptions} (url: ${TEST_BASE_URL}/v1/subscriptions)`,
          );
          expect(serviceError.cause).toBe(networkError);
          expect(captureExceptionMock).toHaveBeenCalledTimes(1);
        },
      );

      await withMockSubscriptionService(
        async ({ service, fetchMock, captureExceptionMock }) => {
          fetchMock.mockRejectedValue('string error');

          const requestPromise = service.getSubscriptions();

          await expect(requestPromise).rejects.toThrow(
            SubscriptionServiceError,
          );
          await expect(requestPromise).rejects.toThrow(
            `Failed to make request. ${SubscriptionServiceErrorMessage.FailedToGetSubscriptions} (url: ${TEST_BASE_URL}/v1/subscriptions)`,
          );
          const error = await requestPromise.catch((rejection) => rejection);
          expect(error).toBeInstanceOf(SubscriptionServiceError);
          const serviceError = error as SubscriptionServiceError;
          expect(serviceError.cause).toBeInstanceOf(Error);
          expect(serviceError.cause?.message).toBe(
            SubscriptionServiceErrorMessage.FailedToGetSubscriptions,
          );
          expect(captureExceptionMock).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('should throw SubscriptionServiceError for non-ok responses', async () => {
      await withMockSubscriptionService(
        async ({ service, fetchMock, captureExceptionMock }) => {
          fetchMock.mockResolvedValue(
            createMockResponse({
              ok: false,
              status: 500,
              jsonData: { error: 'Internal Server Error' },
            }),
          );

          const requestPromise = service.getSubscriptions();

          await expect(requestPromise).rejects.toThrow(
            SubscriptionServiceError,
          );
          await expect(requestPromise).rejects.toThrow(
            `Failed to make request. ${SubscriptionServiceErrorMessage.FailedToGetSubscriptions} (url: ${TEST_BASE_URL}/v1/subscriptions)`,
          );
          expect(captureExceptionMock).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('should handle get access token error', async () => {
      await withMockSubscriptionService(
        async ({ service }) => {
          const requestPromise = service.getSubscriptions();

          await expect(requestPromise).rejects.toThrow(
            SubscriptionServiceError,
          );
          await expect(requestPromise).rejects.toThrow(
            'Failed to get authorization header. Unknown error when getting authorization header',
          );
        },
        {
          getBearerToken: vi.fn().mockRejectedValue('string error'),
        },
      );

      await withMockSubscriptionService(
        async ({ service }) => {
          const requestPromise = service.getSubscriptions();

          await expect(requestPromise).rejects.toThrow(
            SubscriptionServiceError,
          );
          await expect(requestPromise).rejects.toThrow(
            'Failed to get authorization header. Wallet is locked',
          );
        },
        {
          getBearerToken: vi
            .fn()
            .mockRejectedValue(new Error('Wallet is locked')),
        },
      );
    });
  });

  describe('getRefundEligibility', () => {
    const MOCK_ELIGIBILITY = {
      eligible: true,
      reason: null,
      unitAmount: 4999,
      unitDecimals: 2,
      currency: 'usd',
      breakdown: { paidUnitAmount: 4999, deliveryFeeUnitAmount: 0 },
      windowEndsAt: '2026-12-31T10:00:00.000Z',
    };

    it('should fetch the refund eligibility', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        fetchMock.mockResolvedValue(
          createMockResponse({ jsonData: MOCK_ELIGIBILITY }),
        );

        const result = await service.getRefundEligibility({
          subscriptionId: 'sub_123456789',
        });

        expect(result).toStrictEqual(MOCK_ELIGIBILITY);
        expect(fetchMock).toHaveBeenCalledWith(
          subscriptionUrl('subscriptions/sub_123456789/refund-eligibility'),
          { method: 'GET', headers: MOCK_HEADERS, body: undefined },
        );
      });
    });

    it('should accept an ineligible response with null fields', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        const ineligible = {
          eligible: false,
          reason: REFUND_INELIGIBLE_REASONS.WINDOW_EXPIRED,
          unitAmount: null,
          unitDecimals: 2,
          currency: null,
          breakdown: { paidUnitAmount: 0, deliveryFeeUnitAmount: 0 },
          windowEndsAt: null,
        };
        fetchMock.mockResolvedValue(
          createMockResponse({ jsonData: ineligible }),
        );

        const result = await service.getRefundEligibility({
          subscriptionId: 'sub_123456789',
        });

        expect(result).toStrictEqual(ineligible);
      });
    });

    it('should reject an unknown ineligible reason', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        fetchMock.mockResolvedValue(
          createMockResponse({
            jsonData: { ...MOCK_ELIGIBILITY, reason: 'UNKNOWN' },
          }),
        );

        await expect(
          service.getRefundEligibility({ subscriptionId: 'sub_123456789' }),
        ).rejects.toThrow(/reason/u);
      });
    });

    it('should throw a service error when the request fails', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        fetchMock.mockResolvedValue(
          createMockResponse({
            ok: false,
            status: 400,
            jsonData: { message: 'bad', errorCode: 'E700' },
          }),
        );

        await expect(
          service.getRefundEligibility({ subscriptionId: 'sub_123456789' }),
        ).rejects.toThrow(
          `Failed to make request. ${SubscriptionServiceErrorMessage.FailedToGetRefundEligibility} (url: ${TEST_BASE_URL}/v1/subscriptions/sub_123456789/refund-eligibility)`,
        );
      });
    });
  });

  describe('getSubscriptionRefund', () => {
    const MOCK_REFUND = {
      id: 'sub_123456789',
      status: REFUND_STATUSES.SUCCEEDED,
      unitAmount: 4999,
      unitDecimals: 2,
      currency: 'usd',
      requestedAt: '2026-12-11T08:06:00.000Z',
      statusUpdatedAt: '2026-12-12T08:06:00.000Z',
      deadline: '2026-12-25T08:06:00.000Z',
      confirmationFileUrl: 'https://pay.stripe.com/credit_notes/cn_1/pdf',
    };

    it('should fetch the refund', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        fetchMock.mockResolvedValue(
          createMockResponse({ jsonData: MOCK_REFUND }),
        );

        const result = await service.getSubscriptionRefund({
          subscriptionId: 'sub_123456789',
        });

        expect(result).toStrictEqual(MOCK_REFUND);
        expect(fetchMock).toHaveBeenCalledWith(
          subscriptionUrl('subscriptions/sub_123456789/refund'),
          { method: 'GET', headers: MOCK_HEADERS, body: undefined },
        );
      });
    });

    it('should accept a null confirmationFileUrl', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        const pending = {
          ...MOCK_REFUND,
          status: REFUND_STATUSES.PENDING,
          confirmationFileUrl: null,
        };
        fetchMock.mockResolvedValue(createMockResponse({ jsonData: pending }));

        const result = await service.getSubscriptionRefund({
          subscriptionId: 'sub_123456789',
        });

        expect(result).toStrictEqual(pending);
      });
    });

    it.each(Object.values(REFUND_STATUSES))(
      'should parse the %s refund status',
      async (status) => {
        await withMockSubscriptionService(async ({ service, fetchMock }) => {
          fetchMock.mockResolvedValue(
            createMockResponse({ jsonData: { ...MOCK_REFUND, status } }),
          );

          const result = await service.getSubscriptionRefund({
            subscriptionId: 'sub_123456789',
          });

          expect(result.status).toBe(status);
        });
      },
    );

    it('should reject an unknown refund status', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        fetchMock.mockResolvedValue(
          createMockResponse({
            jsonData: { ...MOCK_REFUND, status: 'bogus' },
          }),
        );

        await expect(
          service.getSubscriptionRefund({ subscriptionId: 'sub_123456789' }),
        ).rejects.toThrow(/status/u);
      });
    });

    it('should throw a service error when the refund is not found', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        fetchMock.mockResolvedValue(
          createMockResponse({
            ok: false,
            status: 404,
            jsonData: { message: 'not found', errorCode: 'E707' },
          }),
        );

        await expect(
          service.getSubscriptionRefund({ subscriptionId: 'sub_123456789' }),
        ).rejects.toThrow(
          `Failed to make request. ${SubscriptionServiceErrorMessage.FailedToGetSubscriptionRefund} (url: ${TEST_BASE_URL}/v1/subscriptions/sub_123456789/refund)`,
        );
      });
    });
  });

  describe('cancelSubscription', () => {
    it('should serialize requestRefund and serialize expectedRefundAmount', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        fetchMock.mockResolvedValue(
          createMockResponse({ jsonData: MOCK_SUBSCRIPTION }),
        );

        await service.cancelSubscription({
          subscriptionId: 'sub_123456789',
          requestRefund: true,
          expectedRefundAmount: 4999,
          cancellationReason: CANCELLATION_REASONS.CHANGED_MIND,
        });

        expect(fetchMock).toHaveBeenCalledWith(
          subscriptionUrl('subscriptions/sub_123456789/cancel'),
          {
            method: 'POST',
            headers: MOCK_HEADERS,
            body: JSON.stringify({
              cancellationReason: CANCELLATION_REASONS.CHANGED_MIND,
              requestRefund: true,
              expectedRefundAmount: 4999,
            }),
          },
        );
      });
    });

    it('should parse refundRequestedAt and createdAt in the response', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        const withdrawn = {
          ...MOCK_SUBSCRIPTION,
          status: SUBSCRIPTION_STATUSES.canceled,
          createdAt: '2026-12-11T08:00:00.000Z',
          refundRequestedAt: '2026-12-11T08:06:00.000Z',
        };
        fetchMock.mockResolvedValue(
          createMockResponse({ jsonData: withdrawn }),
        );

        const result = await service.cancelSubscription({
          subscriptionId: 'sub_123456789',
          requestRefund: true,
        });

        expect(result).toStrictEqual(withdrawn);
      });
    });

    it('should cancel subscription successfully', async () => {
      await withMockSubscriptionService(
        async ({ service, fetchMock, getBearerToken }) => {
          fetchMock.mockResolvedValue(
            createMockResponse({ jsonData: MOCK_SUBSCRIPTION }),
          );

          const result = await service.cancelSubscription({
            subscriptionId: 'sub_123456789',
          });

          expect(result).toStrictEqual(MOCK_SUBSCRIPTION);
          expect(getBearerToken).toHaveBeenCalledTimes(1);
          expect(fetchMock).toHaveBeenCalledWith(
            subscriptionUrl('subscriptions/sub_123456789/cancel'),
            {
              method: 'POST',
              headers: MOCK_HEADERS,
              body: JSON.stringify({}),
            },
          );
        },
      );
    });

    it('should serialize cancellation reason and feedback without subscriptionId in the body', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        fetchMock.mockResolvedValue(
          createMockResponse({ jsonData: MOCK_SUBSCRIPTION }),
        );

        await service.cancelSubscription({
          subscriptionId: 'sub_123456789',
          cancelAtPeriodEnd: true,
          cancellationReason: CANCELLATION_REASONS.OTHER,
          cancellationFeedback: 'Not good for me',
        });

        expect(fetchMock).toHaveBeenCalledWith(
          subscriptionUrl('subscriptions/sub_123456789/cancel'),
          {
            method: 'POST',
            headers: MOCK_HEADERS,
            body: JSON.stringify({
              cancelAtPeriodEnd: true,
              cancellationReason: CANCELLATION_REASONS.OTHER,
              cancellationFeedback: 'Not good for me',
            }),
          },
        );
      });
    });

    it.each(Object.values(CANCELLATION_REASONS))(
      'should serialize cancellation reason %s',
      async (cancellationReason) => {
        await withMockSubscriptionService(async ({ service, fetchMock }) => {
          fetchMock.mockResolvedValue(
            createMockResponse({ jsonData: MOCK_SUBSCRIPTION }),
          );

          await service.cancelSubscription({
            subscriptionId: 'sub_123456789',
            cancellationReason,
          });

          expect(fetchMock).toHaveBeenCalledWith(
            subscriptionUrl('subscriptions/sub_123456789/cancel'),
            expect.objectContaining({
              body: JSON.stringify({ cancellationReason }),
            }),
          );
        });
      },
    );

    it('should not include cancellation feedback in the query key', async () => {
      await withMockSubscriptionService(async ({ service }) => {
        const fetchQuerySpy = vi
          .spyOn(
            service as unknown as {
              fetchQuery: SubscriptionService['fetchQuery'];
            },
            'fetchQuery',
          )
          .mockResolvedValue(MOCK_SUBSCRIPTION);
        const feedback = 'private cancellation feedback';

        await service.cancelSubscription({
          subscriptionId: 'sub_123456789',
          cancelAtPeriodEnd: true,
          cancellationReason: CANCELLATION_REASONS.OTHER,
          cancellationFeedback: feedback,
        });

        const queryKey = fetchQuerySpy.mock.calls[0]?.[0].queryKey;
        expect(JSON.stringify(queryKey)).not.toContain(feedback);
        expect(queryKey).toContainEqual({
          subscriptionId: 'sub_123456789',
          cancelAtPeriodEnd: true,
          cancellationReason: CANCELLATION_REASONS.OTHER,
        });
      });
    });

    it('should throw SubscriptionServiceError for network errors', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        fetchMock.mockRejectedValue(new Error('Network error'));

        await expect(
          service.cancelSubscription({ subscriptionId: 'sub_123456789' }),
        ).rejects.toThrow(SubscriptionServiceError);
      });
    });

    it('should throw SubscriptionServiceError for non-ok responses', async () => {
      await withMockSubscriptionService(
        async ({ service, fetchMock, captureExceptionMock }) => {
          fetchMock.mockResolvedValue(
            createMockResponse({
              ok: false,
              status: 404,
              jsonData: { message: 'Subscription not found' },
            }),
          );

          await expect(
            service.cancelSubscription({ subscriptionId: 'sub_invalid' }),
          ).rejects.toThrow(SubscriptionServiceError);
          expect(captureExceptionMock).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('should throw when the cancellation response is invalid', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        fetchMock.mockResolvedValue(createMockResponse({ jsonData: {} }));

        await expect(
          service.cancelSubscription({ subscriptionId: 'sub_123456789' }),
        ).rejects.toThrow(
          'At path: id -- Expected a string, but received: undefined',
        );
      });
    });
  });

  describe('uncancelSubscription', () => {
    it('should uncancel subscription successfully', async () => {
      await withMockSubscriptionService(
        async ({ service, fetchMock, getBearerToken }) => {
          fetchMock.mockResolvedValue(
            createMockResponse({ jsonData: MOCK_SUBSCRIPTION }),
          );

          await service.unCancelSubscription({
            subscriptionId: 'sub_123456789',
          });

          expect(getBearerToken).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('should throw SubscriptionServiceError for network errors', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        fetchMock.mockRejectedValue(new Error('Network error'));

        await expect(
          service.unCancelSubscription({ subscriptionId: 'sub_123456789' }),
        ).rejects.toThrow(SubscriptionServiceError);
      });
    });
  });

  describe('startSubscription', () => {
    it('should start subscription successfully', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        fetchMock.mockResolvedValue(
          createMockResponse({ jsonData: MOCK_START_SUBSCRIPTION_RESPONSE }),
        );

        const result = await service.startSubscriptionWithCard(
          MOCK_START_SUBSCRIPTION_REQUEST,
        );

        expect(result).toStrictEqual(MOCK_START_SUBSCRIPTION_RESPONSE);
      });
    });

    it('should start subscription without trial', async () => {
      const fetchMock = vi.fn();
      const { service } = createService({ fetchMock });
      const request: StartSubscriptionRequest = {
        products: [PRODUCT_TYPES.SHIELD],
        isTrialRequested: false,
        recurringInterval: RECURRING_INTERVALS.month,
      };

      fetchMock.mockResolvedValue(
        createMockResponse({ jsonData: MOCK_START_SUBSCRIPTION_RESPONSE }),
      );

      const result = await service.startSubscriptionWithCard(request);

      expect(result).toStrictEqual(MOCK_START_SUBSCRIPTION_RESPONSE);
    });

    it('throws when products array is empty', async () => {
      const { service } = createService({ fetchMock: vi.fn() });
      const request: StartSubscriptionRequest = {
        products: [],
        isTrialRequested: true,
        recurringInterval: RECURRING_INTERVALS.month,
      };

      await expect(service.startSubscriptionWithCard(request)).rejects.toThrow(
        SubscriptionControllerErrorMessage.SubscriptionProductsEmpty,
      );
    });

    it('should throw SubscriptionServiceError for network errors', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        fetchMock.mockRejectedValue(new Error('Network error'));

        await expect(
          service.startSubscriptionWithCard(MOCK_START_SUBSCRIPTION_REQUEST),
        ).rejects.toThrow(SubscriptionServiceError);
      });
    });
  });

  describe('startCryptoSubscription', () => {
    const MOCK_CRYPTO_REQUEST: StartCryptoSubscriptionRequest = {
      products: [PRODUCT_TYPES.SHIELD],
      isTrialRequested: false,
      recurringInterval: RECURRING_INTERVALS.month,
      billingCycles: 3,
      chainId: '0x1',
      payerAddress: '0x0000000000000000000000000000000000000001',
      tokenSymbol: 'USDC',
      rawTransaction: '0xdeadbeef',
    };

    it('should start crypto subscription successfully', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        // The Subscription API returns the created subscription (same shape
        // as `GET /subscriptions` items), not a `{ subscriptionId, status }`
        // envelope.
        const response: Subscription = {
          id: 'sub_crypto_123',
          products: [
            {
              name: PRODUCT_TYPES.SHIELD,
              currency: 'usd',
              unitAmount: 900,
              unitDecimals: 2,
            },
          ],
          status: SUBSCRIPTION_STATUSES.provisional,
          interval: RECURRING_INTERVALS.month,
          currentPeriodStart: '2024-01-01T00:00:00Z',
          currentPeriodEnd: '2024-02-01T00:00:00Z',
          paymentMethod: {
            type: PAYMENT_TYPES.byCrypto,
            crypto: {
              payerAddress: '0x0000000000000000000000000000000000000001',
              chainId: '0x1',
              tokenSymbol: 'USDC',
            },
          },
          billingCycles: 3,
          isEligibleForSupport: true,
          cancelType: CANCEL_TYPES.ALLOWED_IMMEDIATE,
        };

        fetchMock.mockResolvedValue(createMockResponse({ jsonData: response }));

        const result =
          await service.startSubscriptionWithCrypto(MOCK_CRYPTO_REQUEST);

        expect(result).toStrictEqual(response);
      });
    });

    it('passes through additional subscription fields returned by the API', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        fetchMock.mockResolvedValue(
          createMockResponse({
            jsonData: {
              id: 'sub_crypto_123',
              products: [
                {
                  name: PRODUCT_TYPES.SHIELD,
                  currency: 'usd',
                  unitAmount: 900,
                  unitDecimals: 2,
                },
              ],
              status: SUBSCRIPTION_STATUSES.awaitingFunds,
              interval: RECURRING_INTERVALS.month,
              currentPeriodStart: '2024-01-01T00:00:00Z',
              currentPeriodEnd: '2024-02-01T00:00:00Z',
              originalPeriodStart: '2024-01-01T00:00:00Z',
              renewalCount: 0,
              createdAt: '2024-01-01T00:00:00Z',
              rewardAccountId:
                'eip155:1:0x0000000000000000000000000000000000000001',
              paymentMethod: {
                type: PAYMENT_TYPES.byCrypto,
                crypto: {
                  payerAddress: '0x0000000000000000000000000000000000000001',
                  chainId: '0x1',
                  tokenSymbol: 'USDC',
                  tokenAddress: '0x0000000000000000000000000000000000000002',
                  authMethod: CRYPTO_AUTH_METHODS.ERC20_APPROVAL,
                  isVaultShareToken: false,
                },
              },
              isEligibleForSupport: true,
              cancelType: CANCEL_TYPES.ALLOWED_IMMEDIATE,
            },
          }),
        );

        const result =
          await service.startSubscriptionWithCrypto(MOCK_CRYPTO_REQUEST);

        expect(result).toMatchObject({
          id: 'sub_crypto_123',
          status: SUBSCRIPTION_STATUSES.awaitingFunds,
        });
      });
    });

    it('rejects a response that is not a subscription', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        fetchMock.mockResolvedValue(
          createMockResponse({
            jsonData: {
              subscriptionId: 'sub_crypto_123',
              status: SUBSCRIPTION_STATUSES.active,
            },
          }),
        );

        await expect(
          service.startSubscriptionWithCrypto(MOCK_CRYPTO_REQUEST),
        ).rejects.toThrow('id');
      });
    });

    it('throws when products array is empty', async () => {
      const fetchMock = vi.fn();
      const { service } = createService({ fetchMock });
      const request: StartCryptoSubscriptionRequest = {
        ...MOCK_CRYPTO_REQUEST,
        products: [],
      };

      await expect(
        service.startSubscriptionWithCrypto(request),
      ).rejects.toThrow(
        SubscriptionControllerErrorMessage.SubscriptionProductsEmpty,
      );
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it.each([
      [
        'delegation without delegationHash',
        { cryptoAuthMethod: 'delegation' as const },
      ],
      [
        'ERC-20 without rawTransaction',
        { cryptoAuthMethod: 'erc20_approval' as const },
      ],
      ['omitted method without rawTransaction', {}],
      [
        'both rawTransaction and delegationHash',
        { rawTransaction: '0xdeadbeef' as const, delegationHash: '0xabc' },
      ],
      [
        'delegation with both fields',
        {
          cryptoAuthMethod: 'delegation' as const,
          rawTransaction: '0xdeadbeef' as const,
          delegationHash: '0xabc' as const,
        },
      ],
      [
        'ERC-20 with only delegationHash',
        {
          cryptoAuthMethod: 'erc20_approval' as const,
          delegationHash: '0xabc' as const,
        },
      ],
    ])(
      'rejects %s without posting',
      async (
        _case: string,
        overrides: {
          cryptoAuthMethod?: string;
          rawTransaction?: string;
          delegationHash?: string;
        },
      ) => {
        const fetchMock = vi.fn();
        const { service } = createService({ fetchMock });
        const { rawTransaction: _rawTransaction, ...base } =
          MOCK_CRYPTO_REQUEST;
        // Intentionally invalid combos: runtime still rejects unsound callers.
        const request = {
          ...base,
          ...overrides,
        } as StartCryptoSubscriptionRequest;

        await expect(
          service.startSubscriptionWithCrypto(request),
        ).rejects.toThrow(
          SubscriptionServiceErrorMessage.InvalidCryptoAuthCombo,
        );
        expect(fetchMock).not.toHaveBeenCalled();
      },
    );
  });

  describe('getPricing', () => {
    const mockPricingResponse: PricingResponse = {
      products: [],
      paymentMethods: [],
    };

    const mockSpotToken = {
      symbol: 'USDC',
      address: '0xa9f2867708c727fe250fb0d1fbeb4b4c8e1818e8',
      decimals: 9,
      conversionRate: { usd: '1.0' },
    };

    const mockCryptoChain = {
      chainId: '0x1',
      paymentAddress: '0x00000000000000000000000000000000000000a2',
      tokens: [mockSpotToken],
    };

    it('should fetch pricing successfully', async () => {
      const fetchMock = vi.fn();
      const { service } = createService({ fetchMock });

      fetchMock.mockResolvedValue(
        createMockResponse({ jsonData: mockPricingResponse }),
      );

      const result = await service.getPricing();

      expect(result).toStrictEqual(mockPricingResponse);
    });

    /**
     * Builds a pricing response carrying a single crypto chain whose only
     * settlement token is `token`.
     *
     * @param token - The settlement token to put on the chain.
     * @returns The pricing response body.
     */
    const pricingResponseWithToken = (
      token: Record<string, unknown>,
    ): Record<string, unknown> => ({
      products: [],
      paymentMethods: [
        {
          type: PAYMENT_TYPES.byCrypto,
          chains: [{ ...mockCryptoChain, tokens: [token] }],
        },
      ],
    });

    it('rejects vault share tokens that omit accountantAddress', async () => {
      const fetchMock = vi.fn();
      const { service } = createService({ fetchMock });

      fetchMock.mockResolvedValue(
        createMockResponse({
          jsonData: pricingResponseWithToken({
            symbol: 'pvmUSD',
            address: '0x1C8a336051D2024E318A229d01F9F6CF96efD316',
            decimals: 6,
            vault: 'premium',
          }),
        }),
      );

      await expect(service.getPricing()).rejects.toThrow(/union/u);
    });

    it('accepts vault share tokens identified by accountantAddress alone', async () => {
      const fetchMock = vi.fn();
      const { service } = createService({ fetchMock });

      const token = {
        symbol: 'pvmUSD',
        address: '0x1C8a336051D2024E318A229d01F9F6CF96efD316',
        decimals: 6,
        accountantAddress: '0x98A45D90E81849a5743241d3ff765F9Fd788206a',
        vault: 'premium',
      };
      fetchMock.mockResolvedValue(
        createMockResponse({ jsonData: pricingResponseWithToken(token) }),
      );

      const result = await service.getPricing();

      expect(result.paymentMethods[0]).toStrictEqual({
        type: PAYMENT_TYPES.byCrypto,
        chains: [{ ...mockCryptoChain, tokens: [token] }],
      });
    });

    it('accepts vault names the client does not know about', async () => {
      const fetchMock = vi.fn();
      const { service } = createService({ fetchMock });

      fetchMock.mockResolvedValue(
        createMockResponse({
          jsonData: pricingResponseWithToken({
            symbol: 'pvmUSD',
            address: '0x1C8a336051D2024E318A229d01F9F6CF96efD316',
            decimals: 6,
            accountantAddress: '0x98A45D90E81849a5743241d3ff765F9Fd788206a',
            vault: 'some-vault-shipped-after-this-release',
          }),
        }),
      );

      const result = await service.getPricing();

      expect(result.paymentMethods[0]).toMatchObject({
        chains: [
          { tokens: [{ vault: 'some-vault-shipped-after-this-release' }] },
        ],
      });
    });

    it('accepts settlement tokens carrying fields added by a later API release', async () => {
      const fetchMock = vi.fn();
      const { service } = createService({ fetchMock });

      fetchMock.mockResolvedValue(
        createMockResponse({
          jsonData: pricingResponseWithToken({
            ...mockSpotToken,
            aFieldThisClientHasNeverHeardOf: 'value',
          }),
        }),
      );

      const result = await service.getPricing();

      expect(result.paymentMethods[0]).toMatchObject({
        chains: [{ tokens: [mockSpotToken] }],
      });
    });

    it('accepts payment method rows carrying fields added by a later API release', async () => {
      const fetchMock = vi.fn();
      const { service } = createService({ fetchMock });

      fetchMock.mockResolvedValue(
        createMockResponse({
          jsonData: {
            products: [],
            paymentMethods: [
              {
                type: PAYMENT_TYPES.byCard,
                aFieldThisClientHasNeverHeardOf: 'value',
              },
            ],
          },
        }),
      );

      const result = await service.getPricing();

      expect(result.paymentMethods[0]).toMatchObject({
        type: PAYMENT_TYPES.byCard,
      });
    });

    it('rejects card payment methods that include crypto-only fields', async () => {
      const fetchMock = vi.fn();
      const { service } = createService({ fetchMock });

      fetchMock.mockResolvedValue(
        createMockResponse({
          jsonData: {
            products: [],
            paymentMethods: [
              {
                type: PAYMENT_TYPES.byCard,
                cryptoAuthMethod: 'delegation',
                chains: [mockCryptoChain],
              },
            ],
          },
        }),
      );

      await expect(service.getPricing()).rejects.toThrow(/union/u);
    });
  });

  describe('replacePaymentMethod', () => {
    const cryptoPayload = {
      chainId: '0x1',
      payerAddress: '0x0000000000000000000000000000000000000001',
      tokenSymbol: 'USDC',
    } as const;
    const erc20Request = {
      subscriptionId: 'sub_123456789',
      type: 'crypto',
      crypto: {
        ...cryptoPayload,
        authMethod: CRYPTO_AUTH_METHODS.ERC20_APPROVAL,
        rawTransaction: '0xdeadbeef',
        billingCycles: 3,
        recurringInterval: RECURRING_INTERVALS.month,
      },
    } as const;

    it('should POST the nested erc20 body and return the subscription', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        fetchMock.mockResolvedValue(
          createMockResponse({ jsonData: MOCK_SUBSCRIPTION }),
        );

        const result = await service.replacePaymentMethod(erc20Request);

        expect(result).toStrictEqual(MOCK_SUBSCRIPTION);
        expect(fetchMock).toHaveBeenCalledWith(
          subscriptionUrl('subscriptions/sub_123456789/payment-method'),
          {
            method: 'POST',
            headers: MOCK_HEADERS,
            body: JSON.stringify({
              type: 'crypto',
              crypto: erc20Request.crypto,
            }),
          },
        );
      });
    });

    it('should POST a delegation body without billingCycles', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        fetchMock.mockResolvedValue(
          createMockResponse({ jsonData: MOCK_SUBSCRIPTION }),
        );
        const delegation = {
          ...cryptoPayload,
          authMethod: CRYPTO_AUTH_METHODS.DELEGATION,
          delegationHash: '0xabcdef',
        } as const;

        const result = await service.replacePaymentMethod({
          subscriptionId: 'sub_123456789',
          type: 'crypto',
          crypto: delegation,
        });

        expect(result).toStrictEqual(MOCK_SUBSCRIPTION);
        expect(fetchMock).toHaveBeenCalledWith(
          subscriptionUrl('subscriptions/sub_123456789/payment-method'),
          {
            method: 'POST',
            headers: MOCK_HEADERS,
            body: JSON.stringify({ type: 'crypto', crypto: delegation }),
          },
        );
      });
    });

    it.each([
      [
        'neither auth field',
        { ...cryptoPayload, authMethod: CRYPTO_AUTH_METHODS.ERC20_APPROVAL },
      ],
      [
        'missing authMethod',
        { ...cryptoPayload, rawTransaction: '0xdeadbeef', billingCycles: 3 },
      ],
      [
        'both auth fields',
        {
          ...erc20Request.crypto,
          delegationHash: '0xabcdef',
        },
      ],
      [
        'delegation with raw transaction',
        {
          ...erc20Request.crypto,
          authMethod: CRYPTO_AUTH_METHODS.DELEGATION,
        },
      ],
    ])('should reject an invalid auth combo: %s', async (_name, payload) => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        const request = {
          subscriptionId: 'sub_123456789',
          type: 'crypto',
          crypto: payload,
        } as unknown as ReplacePaymentMethodRequest;

        await expect(service.replacePaymentMethod(request)).rejects.toThrow(
          SubscriptionServiceErrorMessage.InvalidCryptoAuthCombo,
        );
        expect(fetchMock).not.toHaveBeenCalled();
      });
    });

    it('should throw SubscriptionServiceError on a 409 conflict', async () => {
      await withMockSubscriptionService(
        async ({ service, fetchMock, captureExceptionMock }) => {
          fetchMock.mockResolvedValue(
            createMockResponse({
              status: 409,
              ok: false,
              jsonData: { message: 'Conflict', errorCode: 'E109' },
            }),
          );

          const error = await service
            .replacePaymentMethod(erc20Request)
            .catch((caught: unknown) => caught);

          expect(error).toBeInstanceOf(SubscriptionServiceError);
          expect((error as SubscriptionServiceError).cause?.message).toContain(
            'statusCode: 409, errorCode: E109',
          );
          expect(captureExceptionMock).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('should throw SubscriptionServiceError on network error', async () => {
      await withMockSubscriptionService(
        async ({ service, fetchMock, captureExceptionMock }) => {
          fetchMock.mockRejectedValue(new Error('Network error'));

          await expect(
            service.replacePaymentMethod(erc20Request),
          ).rejects.toThrow(SubscriptionServiceError);
          expect(captureExceptionMock).toHaveBeenCalledTimes(1);
        },
      );
    });
  });

  describe('updatePaymentMethodCard', () => {
    it('should update card payment method successfully', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        const request: UpdatePaymentMethodCardRequest = {
          subscriptionId: 'sub_123456789',
          recurringInterval: RECURRING_INTERVALS.month,
        };

        fetchMock.mockResolvedValue(
          createMockResponse({
            jsonData: { redirectUrl: 'https://example.com' },
          }),
        );

        await service.updatePaymentMethodCard(request);

        expect(fetchMock).toHaveBeenCalledWith(
          subscriptionUrl('subscriptions/sub_123456789/payment-method/card'),
          {
            method: 'PATCH',
            headers: MOCK_HEADERS,
            body: JSON.stringify({
              ...request,
              subscriptionId: undefined,
            }),
          },
        );
      });
    });

    it('should update crypto payment method successfully', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        const request: UpdatePaymentMethodCryptoRequest = {
          subscriptionId: 'sub_123456789',
          chainId: '0x1',
          payerAddress: '0x0000000000000000000000000000000000000001',
          tokenSymbol: 'USDC',
          rawTransaction: '0xdeadbeef',
          recurringInterval: RECURRING_INTERVALS.month,
          billingCycles: 3,
        };

        fetchMock.mockResolvedValue(createMockResponse({ jsonData: {} }));

        await service.updatePaymentMethodCrypto(request);

        expect(fetchMock).toHaveBeenCalledWith(
          subscriptionUrl('subscriptions/sub_123456789/payment-method/crypto'),
          {
            method: 'PATCH',
            headers: MOCK_HEADERS,
            body: JSON.stringify({
              ...request,
              subscriptionId: undefined,
            }),
          },
        );
      });
    });

    it('should update crypto payment method with a delegation hash', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        const request: UpdatePaymentMethodCryptoRequest = {
          subscriptionId: 'sub_123456789',
          chainId: '0x1',
          payerAddress: '0x0000000000000000000000000000000000000001',
          tokenSymbol: 'pvmUSD',
          recurringInterval: RECURRING_INTERVALS.month,
          billingCycles: 12,
          cryptoAuthMethod: CRYPTO_AUTH_METHODS.DELEGATION,
          delegationHash: '0xabcdef1234567890',
        };

        fetchMock.mockResolvedValue(createMockResponse({ jsonData: {} }));

        await service.updatePaymentMethodCrypto(request);

        expect(fetchMock).toHaveBeenCalledWith(
          subscriptionUrl('subscriptions/sub_123456789/payment-method/crypto'),
          {
            method: 'PATCH',
            headers: MOCK_HEADERS,
            body: JSON.stringify({
              chainId: '0x1',
              payerAddress: '0x0000000000000000000000000000000000000001',
              tokenSymbol: 'pvmUSD',
              recurringInterval: RECURRING_INTERVALS.month,
              billingCycles: 12,
              cryptoAuthMethod: CRYPTO_AUTH_METHODS.DELEGATION,
              delegationHash: '0xabcdef1234567890',
            }),
          },
        );
      });
    });

    it('should throw SubscriptionServiceError for crypto payment method errors', async () => {
      await withMockSubscriptionService(
        async ({ service, fetchMock, captureExceptionMock }) => {
          fetchMock.mockRejectedValue(new Error('Network error'));

          await expect(
            service.updatePaymentMethodCrypto({
              subscriptionId: 'sub_123456789',
              chainId: '0x1',
              payerAddress: '0x0000000000000000000000000000000000000001',
              tokenSymbol: 'USDC',
              rawTransaction: '0xdeadbeef',
              recurringInterval: RECURRING_INTERVALS.month,
              billingCycles: 3,
            }),
          ).rejects.toThrow(SubscriptionServiceError);
          expect(captureExceptionMock).toHaveBeenCalledTimes(1);
        },
      );
    });
  });

  describe.each([
    ['payLastInvoice', 'last-invoice/pay'],
    ['verifyPaymentMethod', 'payment-method/verify'],
  ] as const)('%s', (methodName, endpoint) => {
    it(`should POST to ${endpoint} and return the subscription`, async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        fetchMock.mockResolvedValue(
          createMockResponse({ jsonData: MOCK_SUBSCRIPTION }),
        );

        const result = await service[methodName]({
          subscriptionId: 'sub_123456789',
        });

        expect(result).toStrictEqual(MOCK_SUBSCRIPTION);
        expect(fetchMock).toHaveBeenCalledWith(
          subscriptionUrl(`subscriptions/sub_123456789/${endpoint}`),
          {
            method: 'POST',
            headers: MOCK_HEADERS,
            body: JSON.stringify({}),
          },
        );
      });
    });

    it('should throw SubscriptionServiceError for network errors', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        fetchMock.mockRejectedValue(new Error('Network error'));

        await expect(
          service[methodName]({ subscriptionId: 'sub_123456789' }),
        ).rejects.toThrow(SubscriptionServiceError);
      });
    });
  });

  describe('getBillingPortalUrl', () => {
    it('should get billing portal url successfully', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        fetchMock.mockResolvedValue(
          createMockResponse({
            jsonData: {
              url: 'https://billing-portal.com',
            },
          }),
        );

        const result = await service.getBillingPortalUrl();

        expect(result).toStrictEqual({ url: 'https://billing-portal.com' });
      });
    });
  });

  describe('getShieldSubscriptionEligibility', () => {
    it('should get shield subscription eligibility successfully', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        const mockResponse = createMockEligibilityResponse();
        fetchMock.mockResolvedValue(
          createMockResponse({ jsonData: [mockResponse] }),
        );

        const results = await service.getSubscriptionsEligibilities();

        expect(results).toStrictEqual([mockResponse]);
      });
    });

    it('should get shield subscription eligibility with cohort information', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        const mockResponse = createMockEligibilityResponse({
          cohorts: MOCK_COHORTS,
          assignedCohort: 'post_tx',
          assignedAt: '2024-01-01T00:00:00Z',
        });

        fetchMock.mockResolvedValue(
          createMockResponse({ jsonData: [mockResponse] }),
        );

        const results = await service.getSubscriptionsEligibilities({
          balanceCategory: '1k-9.9k',
        });

        expect(results).toStrictEqual([mockResponse]);
      });
    });

    it('should get shield subscription eligibility with default values', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        fetchMock.mockResolvedValue(
          createMockResponse({
            jsonData: [
              {
                product: PRODUCT_TYPES.SHIELD,
              },
            ],
          }),
        );

        const results = await service.getSubscriptionsEligibilities();

        expect(results).toHaveLength(1);
        expect(results).toStrictEqual([
          createMockEligibilityResponse({
            canSubscribe: false,
            canViewEntryModal: false,
          }),
        ]);
      });
    });

    it('should pass balanceCategory as query parameter when provided', async () => {
      await withMockSubscriptionService(
        async ({ service, fetchMock, getBearerToken }) => {
          const mockResponse = createMockEligibilityResponse();
          fetchMock.mockResolvedValue(
            createMockResponse({ jsonData: [mockResponse] }),
          );

          await service.getSubscriptionsEligibilities({
            balanceCategory: '100-999',
          });

          expect(fetchMock).toHaveBeenCalledWith(
            expect.stringContaining('balanceCategory=100-999'),
            expect.objectContaining({
              method: 'GET',
              headers: MOCK_HEADERS,
            }),
          );
          expect(getBearerToken).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('should not pass balanceCategory query parameter when not provided', async () => {
      await withMockSubscriptionService(
        async ({ service, fetchMock, getBearerToken }) => {
          const mockResponse = createMockEligibilityResponse();
          fetchMock.mockResolvedValue(
            createMockResponse({ jsonData: [mockResponse] }),
          );

          await service.getSubscriptionsEligibilities();

          expect(fetchMock).toHaveBeenCalledWith(
            expect.not.stringMatching(/balanceCategory/u),
            expect.objectContaining({
              method: 'GET',
              headers: MOCK_HEADERS,
            }),
          );
          expect(getBearerToken).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('should throw SubscriptionServiceError for network errors', async () => {
      await withMockSubscriptionService(
        async ({ service, fetchMock, captureExceptionMock }) => {
          fetchMock.mockRejectedValue(new Error('Network error'));

          await expect(service.getSubscriptionsEligibilities()).rejects.toThrow(
            SubscriptionServiceError,
          );
          expect(captureExceptionMock).toHaveBeenCalledTimes(1);
        },
      );
    });
  });

  describe('submitUserEvent', () => {
    it('should submit user event successfully', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        fetchMock.mockResolvedValue(createMockResponse({ jsonData: {} }));

        await service.submitUserEvent({
          event: SubscriptionUserEvent.ShieldEntryModalViewed,
        });

        expect(fetchMock).toHaveBeenCalledWith(subscriptionUrl('user-events'), {
          method: 'POST',
          headers: MOCK_HEADERS,
          body: JSON.stringify({
            event: SubscriptionUserEvent.ShieldEntryModalViewed,
          }),
        });
      });
    });

    it('should submit user event with cohort successfully', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        fetchMock.mockResolvedValue(createMockResponse({ jsonData: {} }));

        await service.submitUserEvent({
          event: SubscriptionUserEvent.ShieldEntryModalViewed,
          cohort: 'post_tx',
        });

        expect(fetchMock).toHaveBeenCalledWith(subscriptionUrl('user-events'), {
          method: 'POST',
          headers: MOCK_HEADERS,
          body: JSON.stringify({
            event: SubscriptionUserEvent.ShieldEntryModalViewed,
            cohort: 'post_tx',
          }),
        });
      });
    });

    it('should throw SubscriptionServiceError for network errors', async () => {
      await withMockSubscriptionService(
        async ({ service, fetchMock, captureExceptionMock }) => {
          fetchMock.mockRejectedValue(new Error('Network error'));

          await expect(
            service.submitUserEvent({
              event: SubscriptionUserEvent.ShieldEntryModalViewed,
            }),
          ).rejects.toThrow(SubscriptionServiceError);
          expect(captureExceptionMock).toHaveBeenCalledTimes(1);
        },
      );
    });
  });

  describe('assignUserToCohort', () => {
    it('should assign user to cohort successfully', async () => {
      await withMockSubscriptionService(
        async ({ service, fetchMock, getBearerToken }) => {
          fetchMock.mockResolvedValue(createMockResponse({ jsonData: {} }));

          await service.assignUserToCohort({ cohort: 'post_tx' });

          expect(fetchMock).toHaveBeenCalledWith(
            subscriptionUrl('cohorts/assign'),
            {
              method: 'POST',
              headers: MOCK_HEADERS,
              body: JSON.stringify({
                cohort: 'post_tx',
              }),
            },
          );
          expect(getBearerToken).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('should handle cohort assignment errors', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        fetchMock.mockRejectedValue(new Error('Network error'));

        await expect(
          service.assignUserToCohort({ cohort: 'wallet_home' }),
        ).rejects.toThrow(SubscriptionServiceError);
      });
    });
  });

  describe('submitSponsorshipIntents', () => {
    it('should submit sponsorship intents successfully', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        fetchMock.mockResolvedValue(createMockResponse({ jsonData: {} }));

        await service.submitSponsorshipIntents({
          chainId: '0x1',
          address: '0x1234567890123456789012345678901234567890',
          products: [PRODUCT_TYPES.SHIELD],
          recurringInterval: RECURRING_INTERVALS.month,
          billingCycles: 12,
          paymentTokenSymbol: 'USDT',
        });

        expect(fetchMock).toHaveBeenCalledWith(
          subscriptionUrl('transaction-sponsorship/intents'),
          {
            method: 'POST',
            headers: MOCK_HEADERS,
            body: JSON.stringify({
              chainId: '0x1',
              address: '0x1234567890123456789012345678901234567890',
              products: [PRODUCT_TYPES.SHIELD],
              recurringInterval: RECURRING_INTERVALS.month,
              billingCycles: 12,
              paymentTokenSymbol: 'USDT',
            }),
          },
        );
      });
    });

    it('should throw SubscriptionServiceError for network errors', async () => {
      await withMockSubscriptionService(
        async ({ service, fetchMock, captureExceptionMock }) => {
          fetchMock.mockRejectedValue(new Error('Network error'));

          await expect(
            service.submitSponsorshipIntents({
              chainId: '0x1',
              address: '0x1234567890123456789012345678901234567890',
              products: [PRODUCT_TYPES.SHIELD],
              recurringInterval: RECURRING_INTERVALS.month,
              billingCycles: 12,
              paymentTokenSymbol: 'USDT',
            }),
          ).rejects.toThrow(SubscriptionServiceError);
          expect(captureExceptionMock).toHaveBeenCalledTimes(1);
        },
      );
    });
  });

  describe('linkRewards', () => {
    it('should link rewards successfully', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        fetchMock.mockResolvedValue(
          createMockResponse({ jsonData: { success: true } }),
        );

        await service.linkRewards({
          rewardAccountId:
            'eip155:1:0x1234567890123456789012345678901234567890',
        });

        expect(fetchMock).toHaveBeenCalledWith(
          subscriptionUrl('rewards/link'),
          {
            method: 'POST',
            headers: MOCK_HEADERS,
            body: JSON.stringify({
              rewardAccountId:
                'eip155:1:0x1234567890123456789012345678901234567890',
            }),
          },
        );
      });
    });

    it('should throw SubscriptionServiceError for network errors', async () => {
      await withMockSubscriptionService(
        async ({ service, fetchMock, captureExceptionMock }) => {
          fetchMock.mockRejectedValue(new Error('Network error'));

          await expect(
            service.linkRewards({
              rewardAccountId:
                'eip155:1:0x1234567890123456789012345678901234567890',
            }),
          ).rejects.toThrow(SubscriptionServiceError);
          expect(captureExceptionMock).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('should throw SubscriptionServiceError for non-ok responses', async () => {
      await withMockSubscriptionService(
        async ({ service, fetchMock, captureExceptionMock }) => {
          fetchMock.mockResolvedValue(
            createMockResponse({
              ok: false,
              status: 400,
              jsonData: { message: 'Bad request' },
            }),
          );

          await expect(
            service.linkRewards({
              rewardAccountId:
                'eip155:1:0x1234567890123456789012345678901234567890',
            }),
          ).rejects.toThrow(SubscriptionServiceError);
          expect(captureExceptionMock).toHaveBeenCalledTimes(1);
        },
      );
    });
  });

  describe('retry policy', () => {
    it('retries 429 responses up to the default retry limit', async () => {
      const fetchMock = vi.fn();
      let attempts = 0;
      fetchMock.mockImplementation(async () => {
        attempts += 1;
        return createMockResponse({
          ok: false,
          status: 429,
          jsonData: { error: 'rate limited' },
        });
      });
      const { service } = createService({ fetchMock });

      await expect(service.getSubscriptions()).rejects.toThrow(
        SubscriptionServiceError,
      );
      expect(attempts).toBe(DEFAULT_MAX_RETRIES + 1);
    });

    it('does not duplicate query parameters on retry', async () => {
      const fetchMock = vi.fn();
      let attempts = 0;
      fetchMock.mockImplementation(async () => {
        attempts += 1;
        if (attempts < DEFAULT_MAX_RETRIES + 1) {
          return createMockResponse({
            ok: false,
            status: 429,
            jsonData: { error: 'rate limited' },
          });
        }
        return createMockResponse({
          jsonData: [createMockEligibilityResponse()],
        });
      });
      const { service } = createService({ fetchMock });

      await service.getSubscriptionsEligibilities({
        balanceCategory: '100-999',
      });

      expect(attempts).toBe(DEFAULT_MAX_RETRIES + 1);
      for (const [url] of fetchMock.mock.calls) {
        expect(url).toContain('balanceCategory=100-999');
        expect(url).not.toMatch(/balanceCategory=100-999&balanceCategory=/u);
      }
    });
  });

  describe('multi-product support', () => {
    const MOCK_MONEY_ACCOUNT_PRICING_RESPONSE: PricingResponse = {
      products: [
        {
          name: PRODUCT_TYPES.SHIELD,
          prices: [
            {
              interval: RECURRING_INTERVALS.month,
              unitAmount: 900,
              unitDecimals: 2,
              currency: 'usd',
              trialPeriodDays: 14,
              minBillingCycles: 12,
              minBillingCyclesForBalance: 1,
            },
          ],
        },
        {
          name: PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
          prices: [
            {
              interval: RECURRING_INTERVALS.month,
              unitAmount: 499,
              unitDecimals: 2,
              currency: 'usd',
              trialPeriodDays: 0,
              minBillingCycles: 12,
              minBillingCyclesForBalance: 1,
            },
          ],
        },
      ],
      paymentMethods: [
        {
          type: PAYMENT_TYPES.byCard,
          products: [PRODUCT_TYPES.SHIELD],
        },
        {
          type: PAYMENT_TYPES.byCrypto,
          cryptoAuthMethod: 'erc20_approval',
          products: [PRODUCT_TYPES.SHIELD],
          chains: [
            {
              chainId: '0x1',
              paymentAddress: '0x00000000000000000000000000000000000000a2',
              tokens: [
                {
                  symbol: 'USDC',
                  address: '0xa9f2867708c727fe250fb0d1fbeb4b4c8e1818e8',
                  decimals: 9,
                  conversionRate: { usd: '1.0' },
                },
              ],
            },
          ],
        },
        {
          type: PAYMENT_TYPES.byCrypto,
          cryptoAuthMethod: 'delegation',
          products: [PRODUCT_TYPES.MONEY_ACCOUNT_PLUS],
          chains: [
            {
              chainId: '0x8f',
              paymentAddress: '0x00000000000000000000000000000000000000a1',
              delegateAddress: '0x00000000000000000000000000000000000000c0',
              tokens: [
                {
                  symbol: 'pvmUSD',
                  address: '0x1C8a336051D2024E318A229d01F9F6CF96efD316',
                  decimals: 6,
                  accountantAddress:
                    '0x98A45D90E81849a5743241d3ff765F9Fd788206a',
                  vault: 'premium',
                  sources: [
                    {
                      symbol: 'mUSD',
                      address: '0xacA92E438df0B2401fF60dA7E4337B687a2435DA',
                      decimals: 6,
                      conversionRate: { usd: '1.0' },
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };

    it('should validate Money Account pricing responses', async () => {
      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        fetchMock.mockResolvedValue(
          createMockResponse({ jsonData: MOCK_MONEY_ACCOUNT_PRICING_RESPONSE }),
        );

        const result = await service.getPricing();

        expect(result).toStrictEqual(MOCK_MONEY_ACCOUNT_PRICING_RESPONSE);
      });
    });

    it('should forward delegation-based Money Account crypto subscriptions', async () => {
      const delegationRequest: StartCryptoSubscriptionRequest = {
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

      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        fetchMock.mockResolvedValue(
          createMockResponse({
            jsonData: {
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
                  payerAddress: '0x0000000000000000000000000000000000000001',
                  chainId: '0x8f',
                  tokenSymbol: 'pvmUSD',
                },
              },
            },
          }),
        );

        await service.startSubscriptionWithCrypto(delegationRequest);

        expect(fetchMock).toHaveBeenCalledWith(
          subscriptionUrl('subscriptions/crypto'),
          {
            method: 'POST',
            headers: MOCK_HEADERS,
            body: JSON.stringify(delegationRequest),
          },
        );
      });
    });

    it('should return dual-product subscription responses', async () => {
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
        paymentMethod: {
          type: PAYMENT_TYPES.byCrypto,
          crypto: {
            payerAddress: '0x0000000000000000000000000000000000000001',
            chainId: '0x8f',
            tokenSymbol: 'pvmUSD',
          },
        },
      };

      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        fetchMock.mockResolvedValue(
          createMockResponse({
            jsonData: {
              customerId: 'cus_1',
              subscriptions: [MOCK_SUBSCRIPTION, moneyAccountSubscription],
              trialedProducts: [PRODUCT_TYPES.SHIELD],
            },
          }),
        );

        const result = await service.getSubscriptions();

        expect(result.subscriptions).toHaveLength(2);
        expect(result.trialedProducts).toStrictEqual([PRODUCT_TYPES.SHIELD]);
      });
    });

    it('should return Money Account eligibility responses', async () => {
      const moneyAccountEligibility: SubscriptionEligibility = {
        product: PRODUCT_TYPES.MONEY_ACCOUNT_PLUS,
        canSubscribe: true,
        canViewEntryModal: false,
        cohorts: [],
        assignedCohort: null,
        hasAssignedCohortExpired: false,
      };

      await withMockSubscriptionService(async ({ service, fetchMock }) => {
        fetchMock.mockResolvedValue(
          createMockResponse({
            jsonData: [
              createMockEligibilityResponse(),
              moneyAccountEligibility,
            ],
          }),
        );

        const results = await service.getSubscriptionsEligibilities();

        expect(results).toStrictEqual([
          createMockEligibilityResponse(),
          moneyAccountEligibility,
        ]);
      });
    });
  });

  describe('error handling', () => {
    it('rethrows SubscriptionServiceError thrown by fetchQuery without wrapping', async () => {
      const fetchMock = vi.fn();
      const { service } = createService({ fetchMock });
      const authError = new SubscriptionServiceError('auth failed');
      vi.spyOn(
        service as unknown as {
          fetchQuery: SubscriptionService['fetchQuery'];
        },
        'fetchQuery',
      ).mockRejectedValue(authError);

      await expect(service.getSubscriptions()).rejects.toBe(authError);
    });
  });
});
