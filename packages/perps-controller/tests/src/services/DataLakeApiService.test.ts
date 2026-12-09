import { ConstantBackoff } from '@metamask/base-data-service';
import { HttpError } from '@metamask/controller-utils';
import { Messenger, MOCK_ANY_NAMESPACE } from '@metamask/messenger';
import type {
  MessengerActions,
  MessengerEvents,
  MockAnyNamespace,
} from '@metamask/messenger';
import { describe, expect, it, vi } from 'vitest';

import { DATA_LAKE_API_CONFIG } from '../../../src/constants/perpsConfig.js';
import { DataLakeApiService } from '../../../src/services/DataLakeApiService.js';
import type { DataLakeApiServiceMessenger } from '../../../src/services/DataLakeApiService.js';

const BEARER_TOKEN = 'mock-jwt-token';
const ORDER = {
  user_id: '0xabc',
  symbol: 'BTC',
  sl_price: 90000,
  tp_price: 120000,
};

type RootMessenger = Messenger<
  MockAnyNamespace,
  MessengerActions<DataLakeApiServiceMessenger>,
  MessengerEvents<DataLakeApiServiceMessenger>
>;

const response = (status: number, body = ''): Response =>
  ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => body,
  }) as Response;

describe('DataLakeApiService', () => {
  it('posts the order with the bearer token and JSON body', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response(201));
    const { rootMessenger } = getService(fetchMock);

    await rootMessenger.call(
      'DataLakeApiService:reportOrder',
      BEARER_TOKEN,
      ORDER,
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      DATA_LAKE_API_CONFIG.OrdersEndpoint,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${BEARER_TOKEN}`,
        },
        body: JSON.stringify(ORDER),
      },
    );
  });

  it('omits the stop loss and take profit prices that are not set', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response(201));
    const { service } = getService(fetchMock);

    await service.reportOrder(BEARER_TOKEN, {
      user_id: '0xabc',
      symbol: 'BTC',
    });

    expect(fetchMock).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        body: JSON.stringify({ user_id: '0xabc', symbol: 'BTC' }),
      }),
    );
  });

  it('returns the status and body text of a 2xx response', async () => {
    const { service } = getService(
      vi.fn().mockResolvedValue(response(201, 'created')),
    );

    expect(await service.reportOrder(BEARER_TOKEN, ORDER)).toStrictEqual({
      status: 201,
      body: 'created',
    });
  });

  it('returns an empty body for an empty 2xx response', async () => {
    const { service } = getService(vi.fn().mockResolvedValue(response(204)));

    expect(await service.reportOrder(BEARER_TOKEN, ORDER)).toStrictEqual({
      status: 204,
      body: '',
    });
  });

  it('throws an HttpError on a non-2xx response without retrying', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response(500));
    const { service } = getService(fetchMock, { maxRetries: 3 });

    await expect(service.reportOrder(BEARER_TOKEN, ORDER)).rejects.toThrow(
      new HttpError(500, 'DataLake API error: 500'),
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not retry a rejected request', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('network down'));
    const { service } = getService(fetchMock, { maxRetries: 3 });

    await expect(service.reportOrder(BEARER_TOKEN, ORDER)).rejects.toThrow(
      'network down',
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('opens the circuit after repeated failures', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response(500));
    const { service } = getService(fetchMock, {
      maxConsecutiveFailures: 2,
    });

    await expect(service.reportOrder(BEARER_TOKEN, ORDER)).rejects.toThrow(
      'DataLake API error: 500',
    );
    await expect(service.reportOrder(BEARER_TOKEN, ORDER)).rejects.toThrow(
      'DataLake API error: 500',
    );
    await expect(service.reportOrder(BEARER_TOKEN, ORDER)).rejects.toThrow(
      /circuit/iu,
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

/**
 * Builds the service with a stubbed `fetch`.
 *
 * @param fetchMock - The `fetch` stand-in.
 * @param policyOptions - Policy overrides.
 * @returns The service and the root messenger.
 */
function getService(
  fetchMock: typeof fetch,
  policyOptions: Record<string, unknown> = {},
): { service: DataLakeApiService; rootMessenger: RootMessenger } {
  const rootMessenger: RootMessenger = new Messenger({
    namespace: MOCK_ANY_NAMESPACE,
  });
  const serviceMessenger = new Messenger({
    namespace: 'DataLakeApiService',
    parent: rootMessenger,
  }) as unknown as DataLakeApiServiceMessenger;
  const service = new DataLakeApiService({
    messenger: serviceMessenger,
    fetch: fetchMock,
    policyOptions: {
      backoff: new ConstantBackoff(0),
      ...policyOptions,
    },
  });
  return { service, rootMessenger };
}
