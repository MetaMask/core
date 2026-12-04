import { Messenger, MOCK_ANY_NAMESPACE } from '@metamask/messenger';
import type {
  MessengerActions,
  MessengerEvents,
  MockAnyNamespace,
} from '@metamask/messenger';
import { createDeferredPromise } from '@metamask/utils';
import { describe, expect, it, vi } from 'vitest';

import { ConfirmedLeaseInterruptedError } from './errors.js';
import { checkLeaseDuration } from './recovery-lease.js';
import type { RecoveryRegistrationLockProviderMessenger } from './recovery-registration-lock-provider.js';
import { RecoveryRegistrationLockProvider } from './recovery-registration-lock-provider.js';

type RootMessenger = Messenger<
  MockAnyNamespace,
  MessengerActions<RecoveryRegistrationLockProviderMessenger>,
  MessengerEvents<RecoveryRegistrationLockProviderMessenger>
>;

const PROFILE_ID = 'profile-1';
const LEASE_RESPONSE = { expires_in: 360 };
const bearer = makeBearer(PROFILE_ID);

/**
 * @param sub - The bearer token subject.
 * @returns An unsigned JWT fixture.
 */
function makeBearer(sub: string): string {
  return `header.${Buffer.from(JSON.stringify({ sub })).toString('base64url')}.signature`;
}

/**
 * Builds a provider backed by mock AuthenticationController actions.
 *
 * @param response - The response `fetch` resolves with.
 * @param getRecoverySignal - The current recovery session signal.
 * @returns The provider and its mocks.
 */
function setup(
  response = new Response(null, { status: 204 }),
  getRecoverySignal?: () => AbortSignal,
): {
  provider: RecoveryRegistrationLockProvider;
  fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;
  getBearerToken: ReturnType<typeof vi.fn<() => Promise<string>>>;
  refreshProfile: ReturnType<typeof vi.fn<() => Promise<string>>>;
} {
  const rootMessenger: RootMessenger = new Messenger({
    namespace: MOCK_ANY_NAMESPACE,
  });
  const messenger: RecoveryRegistrationLockProviderMessenger = new Messenger({
    namespace: 'RecoveryRegistrationLockProvider',
    parent: rootMessenger,
  });
  rootMessenger.delegate({
    actions: [
      'AuthenticationController:getBearerToken',
      'AuthenticationController:refreshCanonicalProfileId',
    ],
    events: [],
    messenger,
  });
  const getBearerToken = vi.fn(async () => bearer);
  const refreshProfile = vi.fn(async () => PROFILE_ID);
  rootMessenger.registerActionHandler(
    'AuthenticationController:getBearerToken',
    getBearerToken,
  );
  rootMessenger.registerActionHandler(
    'AuthenticationController:refreshCanonicalProfileId',
    refreshProfile,
  );
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockImplementation(async () => response.clone());
  return {
    provider: new RecoveryRegistrationLockProvider({
      baseUrl: 'https://registration.example/',
      messenger,
      fetch: fetchMock,
      getRecoverySignal,
    }),
    fetchMock,
    getBearerToken,
    refreshProfile,
  };
}

describe('RecoveryRegistrationLockProvider', () => {
  it('does not reuse a lease from an interrupted recovery session', async () => {
    let foreground = new AbortController();
    const { provider, fetchMock } = setup(
      Response.json(LEASE_RESPONSE),
      () => foreground.signal,
    );
    const previous = await provider.acquire('operation-1');
    foreground.abort();
    foreground = new AbortController();

    const lease = await provider.acquire('operation-1', 0);

    expect(previous.remainingSeconds).toThrow(
      expect.objectContaining({ code: 'recovery_lock_unavailable' }),
    );
    expect(lease.remainingSeconds()).toBeGreaterThan(0);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('rejects an acquisition interrupted before its response', async () => {
    const foreground = new AbortController();
    const { provider, fetchMock } = setup(
      Response.json(LEASE_RESPONSE),
      () => foreground.signal,
    );
    fetchMock.mockImplementationOnce(async () => {
      foreground.abort();
      return Response.json(LEASE_RESPONSE);
    });

    await expect(provider.acquire('operation-1')).rejects.toBeInstanceOf(
      ConfirmedLeaseInterruptedError,
    );
  });

  it.each([
    [
      'acquire',
      'POST',
      '/recovery/lock',
      {
        headers: {
          Authorization: `Bearer ${bearer}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ lock_id: 'operation-1' }),
      },
    ],
    // The service rejects a JSON content type with an empty body.
    [
      'release',
      'DELETE',
      '/recovery/lock/operation-1',
      { headers: { Authorization: `Bearer ${bearer}` } },
    ],
  ] as const)(
    'sends an authenticated %s request',
    async (action, method, path, init) => {
      const { provider, fetchMock } = setup(Response.json(LEASE_RESPONSE));

      await provider[action]('operation-1');

      expect(fetchMock).toHaveBeenCalledWith(
        `https://registration.example${path}`,
        { method, ...init },
      );
    },
  );

  it('refreshes Auth before acquiring an uncached lease', async () => {
    const { provider, getBearerToken, refreshProfile } = setup(
      Response.json(LEASE_RESPONSE),
    );

    const lease = await provider.acquire('operation-1');

    expect(lease.profileId).toBe(PROFILE_ID);
    expect(lease.remainingSeconds()).toBeGreaterThan(0);
    expect(getBearerToken).toHaveBeenCalledOnce();
    expect(refreshProfile).toHaveBeenCalledOnce();
    expect(refreshProfile.mock.invocationCallOrder[0]).toBeLessThan(
      getBearerToken.mock.invocationCallOrder[0],
    );
  });

  it.each([
    ['operation-1', 340, undefined, 2],
    ['operation-1', 60, 0, 1],
    ['operation-1', 344, 0, 1],
    ['operation-1', 345, 0, 2],
    ['operation-1', 361, 0, 2],
    ['operation-2', 0, 0, 2],
    ['operation-1', 33, 325, 1],
    ['operation-1', 34, 325, 2],
  ] as const)(
    'reuses only with matching ID and enough time (%s after %i seconds, requiring %s)',
    async (lockId, elapsed, requiredSeconds, postCount) => {
      const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
      const { provider, fetchMock, getBearerToken, refreshProfile } = setup(
        Response.json(LEASE_RESPONSE),
      );
      const first = await provider.acquire('operation-1');
      clock.mockReturnValue(elapsed * 1000);

      const lease = await provider.acquire(lockId, requiredSeconds);

      expect(lease === first).toBe(postCount === 1);
      expect(fetchMock).toHaveBeenCalledTimes(postCount);
      expect(getBearerToken).toHaveBeenCalledTimes(2);
      expect(refreshProfile).toHaveBeenCalledTimes(postCount);
    },
  );

  it('renews on retry when a freshly acquired lease has become too short', async () => {
    const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
    const { provider, fetchMock } = setup(Response.json(LEASE_RESPONSE));
    const lease = await provider.acquire('operation-1');
    const requiredSeconds = 240;

    clock.mockReturnValue(119_000);
    expect(checkLeaseDuration(lease.remainingSeconds(), requiredSeconds)).toBe(
      false,
    );
    expect(fetchMock).toHaveBeenCalledOnce();

    const renewed = await provider.acquire('operation-1', requiredSeconds);
    expect(
      checkLeaseDuration(renewed.remainingSeconds(), requiredSeconds),
    ).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not extend the lease when a wall-clock correction masks elapsed time', async () => {
    const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
    const wallClock = vi.spyOn(Date, 'now').mockReturnValue(100_000);
    const { provider, fetchMock } = setup(Response.json(LEASE_RESPONSE));
    const lease = await provider.acquire('operation-1');

    clock.mockReturnValue(361_000);
    wallClock.mockReturnValue(101_000);
    expect(lease.remainingSeconds()).toBeLessThanOrEqual(0);

    await provider.acquire('operation-1', 0);

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('renews an expired lease after sleep pauses the monotonic clock', async () => {
    vi.spyOn(performance, 'now').mockReturnValue(0);
    const wallClock = vi.spyOn(Date, 'now').mockReturnValue(100_000);
    const { provider, fetchMock } = setup(Response.json(LEASE_RESPONSE));
    const lease = await provider.acquire('operation-1');

    wallClock.mockReturnValue(700_000);
    expect(lease.remainingSeconds()).toBeLessThanOrEqual(0);

    await provider.acquire('operation-1', 0);

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('counts time spent waiting for the lease response', async () => {
    const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
    vi.spyOn(Date, 'now').mockReturnValue(0);
    const { provider, fetchMock } = setup(Response.json(LEASE_RESPONSE));
    fetchMock.mockImplementationOnce(async () => {
      clock.mockReturnValue(2_000);
      return Response.json(LEASE_RESPONSE);
    });

    const lease = await provider.acquire('operation-1');

    expect(lease.remainingSeconds()).toBe(358);
  });

  it('does not reuse a lease when the bearer subject changes', async () => {
    const { provider, fetchMock, getBearerToken, refreshProfile } = setup(
      Response.json(LEASE_RESPONSE),
    );
    await provider.acquire('operation-1');
    getBearerToken.mockResolvedValue(makeBearer('profile-2'));
    refreshProfile.mockResolvedValue('profile-2');

    const lease = await provider.acquire('operation-1', 0);

    expect(lease.profileId).toBe('profile-2');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(refreshProfile).toHaveBeenCalledTimes(2);
  });

  it('does not acquire a lease with a bearer for another profile', async () => {
    const { provider, fetchMock, getBearerToken } = setup();
    getBearerToken.mockResolvedValueOnce(makeBearer('profile-2'));

    await expect(provider.acquire('operation-1')).rejects.toMatchObject({
      code: 'recovery_lock_unavailable',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rechecks the remaining time after getting the bearer for a cache hit', async () => {
    const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
    const { provider, fetchMock, getBearerToken } = setup(
      Response.json(LEASE_RESPONSE),
    );
    await provider.acquire('operation-1');
    getBearerToken.mockImplementationOnce(async () => {
      clock.mockReturnValue(345_000);
      return bearer;
    });

    await provider.acquire('operation-1', 0);

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('releases an in-flight acquisition without leaving it cached', async () => {
    const { provider, fetchMock } = setup(Response.json(LEASE_RESPONSE));
    const postStarted = createDeferredPromise<void>();
    const postResponse = createDeferredPromise<Response>();
    fetchMock
      .mockImplementationOnce(async () => {
        postStarted.resolve();
        return await postResponse.promise;
      })
      .mockResolvedValueOnce(new Response(null, { status: 204 }));

    const acquire = provider.acquire('operation-1');
    await postStarted.promise;
    const release = provider.release('operation-1');
    postResponse.resolve(Response.json(LEASE_RESPONSE));
    const [lease] = await Promise.all([acquire, release]);
    expect(lease.remainingSeconds).toThrow(
      expect.objectContaining({ code: 'recovery_lock_unavailable' }),
    );
    await provider.acquire('operation-1', 0);

    const methods = fetchMock.mock.calls.map(([, request]) => request?.method);
    expect(methods).toStrictEqual(['POST', 'DELETE', 'POST']);
  });

  it.each(['invalid', makeBearer('')])(
    'rejects a bearer without a profile before reusing the lease',
    async (token) => {
      const { provider, fetchMock, getBearerToken } = setup(
        Response.json(LEASE_RESPONSE),
      );
      await provider.acquire('operation-1');
      getBearerToken.mockResolvedValueOnce(token);

      await expect(provider.acquire('operation-1', 0)).rejects.toMatchObject({
        code: 'recovery_lock_unavailable',
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    },
  );

  it('invalidates the cached lease even if release fails', async () => {
    const { provider, fetchMock } = setup(Response.json(LEASE_RESPONSE));
    const lease = await provider.acquire('operation-1');
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 503 }));

    await expect(provider.release('operation-1')).rejects.toMatchObject({
      code: 'recovery_lock_unavailable',
    });
    expect(lease.remainingSeconds).toThrow(
      expect.objectContaining({ code: 'recovery_lock_unavailable' }),
    );
    await provider.acquire('operation-1', 0);

    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it.each([
    new Response(null, { status: 204 }),
    Response.json({ ...LEASE_RESPONSE, expires_in: '360' }),
    Response.json({ ...LEASE_RESPONSE, expires_in: 0 }),
    Response.json({}),
  ])('rejects an incomplete or invalid lease response', async (response) => {
    const { provider, fetchMock } = setup(response);

    await expect(provider.acquire('operation-1')).rejects.toMatchObject({
      code: 'recovery_lock_unavailable',
    });
    await expect(provider.acquire('operation-1')).rejects.toMatchObject({
      code: 'recovery_lock_unavailable',
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    [409, 'recovery_lock_conflict'],
    [503, 'recovery_lock_unavailable'],
  ])('maps HTTP %i to %s', async (status, code) => {
    const { provider } = setup(new Response(null, { status }));

    await expect(provider.release('operation-1')).rejects.toMatchObject({
      code,
    });
  });
});
