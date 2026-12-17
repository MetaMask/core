import { Messenger, MOCK_ANY_NAMESPACE } from '@metamask/messenger';
import type {
  MessengerActions,
  MessengerEvents,
  MockAnyNamespace,
} from '@metamask/messenger';
import nock from 'nock';
import { describe, expect, it } from 'vitest';

import { mockCreatePerpNotification } from '../__fixtures__/mockServices.js';
import type { OrderInput } from '../types/perps/index.js';
import { PERPS_API, PerpNotificationsService } from './perp-notifications.js';
import type { PerpNotificationsServiceMessenger } from './perp-notifications.js';

const mockOrderInput = (): OrderInput => ({
  user_id: '0x111', // User Address
  coin: '0x222', // Asset address
});

const mockBearerToken = 'mock-jwt-token';

describe('PerpNotificationsService', () => {
  describe('PerpNotificationsService:createPerpOrderNotification', () => {
    it('posts the order with the bearer token and JSON body', async () => {
      const scope = nock(PERPS_API, {
        reqheaders: {
          authorization: `Bearer ${mockBearerToken}`,
          'content-type': 'application/json',
        },
      })
        .post('/api/v1/orders', mockOrderInput())
        .reply(201);
      const { rootMessenger } = getService();

      const result = await rootMessenger.call(
        'PerpNotificationsService:createPerpOrderNotification',
        mockBearerToken,
        mockOrderInput(),
      );

      expect(result).toBeUndefined();
      expect(scope.isDone()).toBe(true);
    });

    it('accepts a 2xx response with an empty body', async () => {
      const mockEndpoint = mockCreatePerpNotification({ status: 201 });
      const { service } = getService();

      expect(
        await service.createPerpOrderNotification(
          mockBearerToken,
          mockOrderInput(),
        ),
      ).toBeUndefined();
      expect(mockEndpoint.isDone()).toBe(true);
    });

    it('accepts a 2xx response with a JSON body', async () => {
      nock(PERPS_API).post('/api/v1/orders').reply(200, { success: true });
      const { service } = getService();

      expect(
        await service.createPerpOrderNotification(
          mockBearerToken,
          mockOrderInput(),
        ),
      ).toBeUndefined();
    });

    it('throws on a non-2xx response and does not retry the write', async () => {
      const mockEndpoint = mockCreatePerpNotification({ status: 500 });
      let numberOfRequests = 0;
      mockEndpoint.on('request', () => (numberOfRequests += 1));
      const { service } = getService();

      await expect(
        service.createPerpOrderNotification(mockBearerToken, mockOrderInput()),
      ).rejects.toThrow(/status '500'/u);

      expect(numberOfRequests).toBe(1);
    });

    it('shares the circuit breaker across calls', async () => {
      mockCreatePerpNotification({ status: 500 });
      const { service } = getService({
        policyOptions: { maxConsecutiveFailures: 2 },
      });

      for (let i = 0; i < 2; i++) {
        await expect(
          service.createPerpOrderNotification(
            bearerTokenFor(i),
            mockOrderInput(),
          ),
        ).rejects.toThrow(/status '500'/u);
      }

      await expect(
        service.createPerpOrderNotification(mockBearerToken, mockOrderInput()),
      ).rejects.toThrow(/circuit/iu);
    });
  });
});

/**
 * Builds a distinct token per call so each call is its own mutation.
 *
 * @param index - The call index.
 * @returns A bearer token.
 */
function bearerTokenFor(index: number): string {
  return `${mockBearerToken}-${index}`;
}

type RootMessenger = Messenger<
  MockAnyNamespace,
  MessengerActions<PerpNotificationsServiceMessenger>,
  MessengerEvents<PerpNotificationsServiceMessenger>
>;

/**
 * Constructs the root messenger for testing.
 *
 * @returns The root messenger.
 */
function getRootMessenger(): RootMessenger {
  return new Messenger({ namespace: MOCK_ANY_NAMESPACE });
}

/**
 * Constructs the service messenger for testing.
 *
 * @param rootMessenger - The root messenger.
 * @returns The service-specific messenger.
 */
function getMessenger(
  rootMessenger: RootMessenger,
): PerpNotificationsServiceMessenger {
  return new Messenger({
    namespace: 'PerpNotificationsService',
    parent: rootMessenger,
  });
}

/**
 * Constructs the service under test.
 *
 * @param options - Optional overrides for the service constructor.
 * @returns The new service and messengers.
 */
function getService(
  options: Partial<
    ConstructorParameters<typeof PerpNotificationsService>[0]
  > = {},
): {
  service: PerpNotificationsService;
  rootMessenger: RootMessenger;
  messenger: PerpNotificationsServiceMessenger;
} {
  const rootMessenger = getRootMessenger();
  const messenger = getMessenger(rootMessenger);
  const service = new PerpNotificationsService({
    fetch,
    messenger,
    ...options,
  });

  return { service, rootMessenger, messenger };
}
