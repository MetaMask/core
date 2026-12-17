import { getCapabilities as getEip5792Capabilities } from '@metamask/eip-5792-middleware';
import type {
  EIP5792Messenger,
  GetCapabilitiesHooks,
} from '@metamask/eip-5792-middleware';
import { createDeferredPromise } from '@metamask/utils';
import { describe, expect, it, vi } from 'vitest';

import {
  createSessionCapabilitiesCache,
  SESSION_CAPABILITIES_FRESH_MS,
} from './sessionCapabilitiesCache.js';
import type { SessionCapabilitiesCache } from './sessionCapabilitiesCache.js';

vi.mock('@metamask/eip-5792-middleware', () => ({
  getCapabilities: vi.fn(),
}));

/**
 * Lets pending promise callbacks run.
 */
async function flushPromises(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve));
}

const ADDRESS = '0xAbC0000000000000000000000000000000000001';
const CAPABILITIES = { '0x1': { atomic: { status: 'supported' } } };

/**
 * Creates a cache with a controllable clock.
 *
 * @param computeCapabilities - The compute function.
 * @param options - The options.
 * @param options.waitOnCold - Whether a cold cache waits for the computation.
 * @returns The cache, the compute mock and the clock.
 */
function setup(
  computeCapabilities = vi.fn().mockResolvedValue(CAPABILITIES),
  { waitOnCold = true }: { waitOnCold?: boolean } = {},
): {
  cache: SessionCapabilitiesCache;
  computeCapabilities: typeof computeCapabilities;
  clock: { time: number };
} {
  vi.mocked(getEip5792Capabilities).mockImplementation(computeCapabilities);
  const clock = { time: 1_000 };
  const cache = createSessionCapabilitiesCache({
    getHooks: () => ({}) as GetCapabilitiesHooks,
    messenger: {} as EIP5792Messenger,
    now: () => clock.time,
    waitOnCold,
  });
  return { cache, computeCapabilities, clock };
}

describe('createSessionCapabilitiesCache', () => {
  it('resolves to an empty object without computing when no chains are permitted', async () => {
    const { cache, computeCapabilities } = setup();

    expect(
      await cache.getCapabilities({ address: ADDRESS, chainIds: [] }),
    ).toStrictEqual({});
    expect(computeCapabilities).not.toHaveBeenCalled();
  });

  it('computes and returns the value on a cold cache', async () => {
    const { cache, computeCapabilities } = setup();

    expect(
      await cache.getCapabilities({ address: ADDRESS, chainIds: ['0x1'] }),
    ).toStrictEqual(CAPABILITIES);

    expect(computeCapabilities).toHaveBeenCalledTimes(1);
    expect(computeCapabilities).toHaveBeenCalledWith({}, {}, ADDRESS, ['0x1']);
  });

  it('waits for a slow computation on a cold cache', async () => {
    const { promise, resolve } = createDeferredPromise<typeof CAPABILITIES>();
    const { cache } = setup(vi.fn().mockReturnValue(promise));

    const result = cache.getCapabilities({
      address: ADDRESS,
      chainIds: ['0x1'],
    });
    resolve(CAPABILITIES);

    expect(await result).toStrictEqual(CAPABILITIES);
  });

  describe('when waitOnCold is false', () => {
    it('resolves to an empty object while computing in the background', async () => {
      const { promise, resolve } = createDeferredPromise<typeof CAPABILITIES>();
      const { cache, computeCapabilities } = setup(
        vi.fn().mockReturnValue(promise),
        { waitOnCold: false },
      );
      const params = { address: ADDRESS, chainIds: ['0x1' as const] };

      expect(await cache.getCapabilities(params)).toStrictEqual({});
      expect(await cache.getCapabilities(params)).toStrictEqual({});
      expect(computeCapabilities).toHaveBeenCalledTimes(1);

      resolve(CAPABILITIES);
      await flushPromises();

      expect(await cache.getCapabilities(params)).toStrictEqual(CAPABILITIES);
      expect(computeCapabilities).toHaveBeenCalledTimes(1);
    });

    it('does not reject or cache a failed background computation', async () => {
      const computeCapabilities = vi
        .fn()
        .mockRejectedValueOnce(new Error('rpc down'))
        .mockResolvedValueOnce(CAPABILITIES);
      const { cache } = setup(computeCapabilities, { waitOnCold: false });
      const params = { address: ADDRESS, chainIds: ['0x1' as const] };

      expect(await cache.getCapabilities(params)).toStrictEqual({});
      await flushPromises();
      expect(await cache.getCapabilities(params)).toStrictEqual({});
      await flushPromises();

      expect(await cache.getCapabilities(params)).toStrictEqual(CAPABILITIES);
      expect(computeCapabilities).toHaveBeenCalledTimes(2);
    });
  });

  it('serves the cached value on the next call', async () => {
    const { cache, computeCapabilities } = setup();
    const params = { address: ADDRESS, chainIds: ['0x1' as const] };

    await cache.getCapabilities(params);

    expect(await cache.getCapabilities(params)).toStrictEqual(CAPABILITIES);
    expect(computeCapabilities).toHaveBeenCalledTimes(1);
  });

  it('deduplicates in flight computations for the same key', async () => {
    const { promise, resolve } = createDeferredPromise<typeof CAPABILITIES>();
    const { cache, computeCapabilities } = setup(
      vi.fn().mockReturnValue(promise),
    );

    const results = Promise.all([
      cache.getCapabilities({ address: ADDRESS, chainIds: ['0x1'] }),
      cache.getCapabilities({ address: ADDRESS, chainIds: ['0x1'] }),
      cache.getCapabilities({ address: ADDRESS, chainIds: ['0x1'] }),
    ]);
    resolve(CAPABILITIES);
    await results;

    expect(computeCapabilities).toHaveBeenCalledTimes(1);
  });

  it('shares entries across address case and chain order or case', async () => {
    const { cache, computeCapabilities } = setup();

    await cache.getCapabilities({ address: ADDRESS, chainIds: ['0xA', '0x1'] });
    const result = await cache.getCapabilities({
      address: ADDRESS.toLowerCase(),
      chainIds: ['0x1', '0xa'],
    });

    expect(result).toStrictEqual(CAPABILITIES);
    expect(computeCapabilities).toHaveBeenCalledTimes(1);
  });

  it('keeps separate entries for different chain sets', async () => {
    const { cache, computeCapabilities } = setup();

    await cache.getCapabilities({ address: ADDRESS, chainIds: ['0x1'] });
    await cache.getCapabilities({
      address: ADDRESS,
      chainIds: ['0x1', '0x89'],
    });

    expect(computeCapabilities).toHaveBeenCalledTimes(2);
  });

  it('serves a fresh value without recomputing', async () => {
    const { cache, computeCapabilities, clock } = setup();
    const params = { address: ADDRESS, chainIds: ['0x1' as const] };
    await cache.getCapabilities(params);

    clock.time += SESSION_CAPABILITIES_FRESH_MS - 1;
    await cache.getCapabilities(params);

    expect(computeCapabilities).toHaveBeenCalledTimes(1);
  });

  it('serves a stale value immediately and refreshes it in the background', async () => {
    const updated = { '0x1': { atomic: { status: 'unsupported' } } };
    const computeCapabilities = vi
      .fn()
      .mockResolvedValueOnce(CAPABILITIES)
      .mockResolvedValueOnce(updated);
    const { cache, clock } = setup(computeCapabilities);
    const params = { address: ADDRESS, chainIds: ['0x1' as const] };
    await cache.getCapabilities(params);

    clock.time += SESSION_CAPABILITIES_FRESH_MS;
    expect(await cache.getCapabilities(params)).toStrictEqual(CAPABILITIES);
    await flushPromises();

    expect(computeCapabilities).toHaveBeenCalledTimes(2);
    expect(await cache.getCapabilities(params)).toStrictEqual(updated);
  });

  it('deduplicates background refreshes of a stale value', async () => {
    const refresh = createDeferredPromise<typeof CAPABILITIES>();
    const computeCapabilities = vi
      .fn()
      .mockResolvedValueOnce(CAPABILITIES)
      .mockReturnValueOnce(refresh.promise);
    const { cache, clock } = setup(computeCapabilities);
    const params = { address: ADDRESS, chainIds: ['0x1' as const] };
    await cache.getCapabilities(params);

    clock.time += SESSION_CAPABILITIES_FRESH_MS;
    await cache.getCapabilities(params);
    await cache.getCapabilities(params);

    expect(computeCapabilities).toHaveBeenCalledTimes(2);
  });

  it('keeps serving a stale value when the refresh fails and retries later', async () => {
    const computeCapabilities = vi
      .fn()
      .mockResolvedValueOnce(CAPABILITIES)
      .mockRejectedValueOnce(new Error('rpc down'))
      .mockResolvedValueOnce(CAPABILITIES);
    const { cache, clock } = setup(computeCapabilities);
    const params = { address: ADDRESS, chainIds: ['0x1' as const] };
    await cache.getCapabilities(params);

    clock.time += SESSION_CAPABILITIES_FRESH_MS;
    await cache.getCapabilities(params);
    await flushPromises();
    expect(await cache.getCapabilities(params)).toStrictEqual(CAPABILITIES);
    await flushPromises();

    expect(computeCapabilities).toHaveBeenCalledTimes(3);
  });

  it('rejects a failed cold computation without caching it', async () => {
    const computeCapabilities = vi
      .fn()
      .mockRejectedValueOnce(new Error('rpc down'))
      .mockResolvedValueOnce(CAPABILITIES);
    const { cache } = setup(computeCapabilities);
    const params = { address: ADDRESS, chainIds: ['0x1' as const] };

    await expect(cache.getCapabilities(params)).rejects.toThrow('rpc down');

    expect(await cache.getCapabilities(params)).toStrictEqual(CAPABILITIES);
    expect(computeCapabilities).toHaveBeenCalledTimes(2);
  });

  describe('clear', () => {
    it('drops cached values so the next call is cold again', async () => {
      const { cache, computeCapabilities } = setup();
      const params = { address: ADDRESS, chainIds: ['0x1' as const] };
      await cache.getCapabilities(params);

      cache.clear();

      await cache.getCapabilities(params);
      expect(computeCapabilities).toHaveBeenCalledTimes(2);
    });

    it('discards computations that were in flight when it was called', async () => {
      const first = createDeferredPromise<typeof CAPABILITIES>();
      const computeCapabilities = vi
        .fn()
        .mockReturnValueOnce(first.promise)
        .mockResolvedValueOnce({});
      const { cache } = setup(computeCapabilities);
      const params = { address: ADDRESS, chainIds: ['0x1' as const] };
      const inFlight = cache.getCapabilities(params);

      cache.clear();
      first.resolve(CAPABILITIES);
      await inFlight;
      await cache.getCapabilities(params);

      expect(computeCapabilities).toHaveBeenCalledTimes(2);
      expect(await cache.getCapabilities(params)).toStrictEqual({});
    });

    it('leaves the cache untouched when an in flight computation fails after it was called', async () => {
      const first = createDeferredPromise<typeof CAPABILITIES>();
      const computeCapabilities = vi
        .fn()
        .mockReturnValueOnce(first.promise)
        .mockResolvedValueOnce(CAPABILITIES);
      const { cache } = setup(computeCapabilities);
      const params = { address: ADDRESS, chainIds: ['0x1' as const] };
      const inFlight = cache.getCapabilities(params);

      cache.clear();
      first.reject(new Error('rpc down'));

      await expect(inFlight).rejects.toThrow('rpc down');
      expect(await cache.getCapabilities(params)).toStrictEqual(CAPABILITIES);
      expect(computeCapabilities).toHaveBeenCalledTimes(2);
    });
  });

  describe('options', () => {
    it('uses the real clock and default freshness when they are not provided', async () => {
      vi.mocked(getEip5792Capabilities).mockResolvedValue(CAPABILITIES);
      const cache = createSessionCapabilitiesCache({
        getHooks: () => ({}) as GetCapabilitiesHooks,
        messenger: {} as EIP5792Messenger,
      });
      const params = { address: ADDRESS, chainIds: ['0x1' as const] };

      expect(await cache.getCapabilities(params)).toStrictEqual({});
      await flushPromises();
      expect(await cache.getCapabilities(params)).toStrictEqual(CAPABILITIES);
      expect(getEip5792Capabilities).toHaveBeenCalledTimes(1);
    });

    it('honors a custom freshness window', async () => {
      const computeCapabilities = vi.fn().mockResolvedValue(CAPABILITIES);
      vi.mocked(getEip5792Capabilities).mockImplementation(computeCapabilities);
      const clock = { time: 1_000 };
      const cache = createSessionCapabilitiesCache({
        getHooks: () => ({}) as GetCapabilitiesHooks,
        messenger: {} as EIP5792Messenger,
        now: () => clock.time,
        freshMs: 10,
        waitOnCold: true,
      });
      const params = { address: ADDRESS, chainIds: ['0x1' as const] };
      await cache.getCapabilities(params);

      clock.time += 11;
      await cache.getCapabilities(params);
      await flushPromises();

      expect(computeCapabilities).toHaveBeenCalledTimes(2);
    });
  });
});
