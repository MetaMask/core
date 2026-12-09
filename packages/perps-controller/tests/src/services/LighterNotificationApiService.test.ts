import { ConstantBackoff } from '@metamask/base-data-service';
import { HttpError } from '@metamask/controller-utils';
import { Messenger, MOCK_ANY_NAMESPACE } from '@metamask/messenger';
import type {
  MessengerActions,
  MessengerEvents,
  MockAnyNamespace,
} from '@metamask/messenger';
import { describe, expect, it, vi } from 'vitest';

import { LighterNotificationApiService } from '../../../src/services/LighterNotificationApiService.js';
import type { LighterNotificationApiServiceMessenger } from '../../../src/services/LighterNotificationApiService.js';

const BEARER_TOKEN = 'mock-jwt-token';
const URL_ = 'https://notify.test/api/v1/lighter/accounts';

type RootMessenger = Messenger<
  MockAnyNamespace,
  MessengerActions<LighterNotificationApiServiceMessenger>,
  MessengerEvents<LighterNotificationApiServiceMessenger>
>;

const response = (status: number): Response =>
  ({ ok: status >= 200 && status < 300, status }) as Response;

describe('LighterNotificationApiService', () => {
  it('posts only the account index with the bearer token', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response(204));
    const { rootMessenger } = getService(fetchMock);

    await rootMessenger.call(
      'LighterNotificationApiService:enrollAccount',
      URL_,
      BEARER_TOKEN,
      9828,
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(URL_, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${BEARER_TOKEN}`,
      },
      body: JSON.stringify({ account_index: 9828 }),
    });
  });

  it('returns the status of a 2xx response', async () => {
    const { service } = getService(vi.fn().mockResolvedValue(response(200)));

    expect(await service.enrollAccount(URL_, BEARER_TOKEN, 1)).toStrictEqual({
      status: 200,
    });
  });

  it('throws an HttpError on a non-2xx response without retrying', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response(503));
    const { service } = getService(fetchMock, { maxRetries: 3 });

    await expect(service.enrollAccount(URL_, BEARER_TOKEN, 1)).rejects.toThrow(
      new HttpError(503, 'Lighter notification enrollment API error: 503'),
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not retry a rejected request', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('network down'));
    const { service } = getService(fetchMock, { maxRetries: 3 });

    await expect(service.enrollAccount(URL_, BEARER_TOKEN, 1)).rejects.toThrow(
      'network down',
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('opens the circuit after repeated failures', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response(500));
    const { service } = getService(fetchMock, { maxConsecutiveFailures: 2 });

    await expect(service.enrollAccount(URL_, BEARER_TOKEN, 1)).rejects.toThrow(
      'API error: 500',
    );
    await expect(service.enrollAccount(URL_, BEARER_TOKEN, 1)).rejects.toThrow(
      'API error: 500',
    );
    await expect(service.enrollAccount(URL_, BEARER_TOKEN, 1)).rejects.toThrow(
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
): { service: LighterNotificationApiService; rootMessenger: RootMessenger } {
  const rootMessenger: RootMessenger = new Messenger({
    namespace: MOCK_ANY_NAMESPACE,
  });
  const serviceMessenger = new Messenger({
    namespace: 'LighterNotificationApiService',
    parent: rootMessenger,
  }) as unknown as LighterNotificationApiServiceMessenger;
  const service = new LighterNotificationApiService({
    messenger: serviceMessenger,
    fetch: fetchMock,
    policyOptions: {
      backoff: new ConstantBackoff(0),
      ...policyOptions,
    },
  });
  return { service, rootMessenger };
}
