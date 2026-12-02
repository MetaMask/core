import { createDeferredPromise } from '@metamask/utils';
import { describe, expect, it, vi } from 'vitest';

import { flushPromises } from '../../../tests/vitest/helpers.js';
import {
  createSessionCapabilitiesCache,
  SESSION_CAPABILITIES_FRESH_MS,
  SESSION_CAPABILITIES_NOT_READY_MESSAGE,
} from './sessionCapabilitiesCache.js';
import type { SessionCapabilitiesCache } from './sessionCapabilitiesCache.js';

const ADDRESS = '0xAbC0000000000000000000000000000000000001';
const CAPABILITIES = { '0x1': { atomic: { status: 'supported' } } };

/**
 * Creates a cache with a controllable clock.
 *
 * @param computeCapabilities - The compute function.
 * @returns The cache, the compute mock and the clock.
 */
function setup(computeCapabilities = vi.fn().mockResolvedValue(CAPABILITIES)): {
  cache: SessionCapabilitiesCache;
  computeCapabilities: typeof computeCapabilities;
  clock: { time: number };
} {
  const clock = { time: 1_000 };
  const cache = createSessionCapabilitiesCache({
    computeCapabilities,
    now: () => clock.time,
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

  it('rejects on a cold cache while computing in the background', async () => {
    const { cache, computeCapabilities } = setup();

    await expect(
      cache.getCapabilities({ address: ADDRESS, chainIds: ['0x1'] }),
    ).rejects.toThrow(SESSION_CAPABILITIES_NOT_READY_MESSAGE);

    expect(computeCapabilities).toHaveBeenCalledTimes(1);
    expect(computeCapabilities).toHaveBeenCalledWith({
      address: ADDRESS,
      chainIds: ['0x1'],
    });
  });

  it('does not wait for a slow computation on a cold cache', async () => {
    const { promise } = createDeferredPromise<typeof CAPABILITIES>();
    const { cache } = setup(vi.fn().mockReturnValue(promise));

    await expect(
      cache.getCapabilities({ address: ADDRESS, chainIds: ['0x1'] }),
    ).rejects.toThrow(SESSION_CAPABILITIES_NOT_READY_MESSAGE);
  });

  it('serves the computed value once the background computation finishes', async () => {
    const { cache } = setup();
    const params = { address: ADDRESS, chainIds: ['0x1' as const] };

    await expect(cache.getCapabilities(params)).rejects.toThrow(
      SESSION_CAPABILITIES_NOT_READY_MESSAGE,
    );
    await flushPromises();

    expect(await cache.getCapabilities(params)).toStrictEqual(CAPABILITIES);
  });

  it('deduplicates in flight computations for the same key', async () => {
    const { promise } = createDeferredPromise<typeof CAPABILITIES>();
    const { cache, computeCapabilities } = setup(
      vi.fn().mockReturnValue(promise),
    );

    await Promise.allSettled([
      cache.getCapabilities({ address: ADDRESS, chainIds: ['0x1'] }),
      cache.getCapabilities({ address: ADDRESS, chainIds: ['0x1'] }),
      cache.getCapabilities({ address: ADDRESS, chainIds: ['0x1'] }),
    ]);

    expect(computeCapabilities).toHaveBeenCalledTimes(1);
  });

  it('shares entries across address case and chain order or case', async () => {
    const { cache, computeCapabilities } = setup();

    await cache
      .getCapabilities({ address: ADDRESS, chainIds: ['0xA', '0x1'] })
      .catch(() => undefined);
    await flushPromises();
    const result = await cache.getCapabilities({
      address: ADDRESS.toLowerCase(),
      chainIds: ['0x1', '0xa'],
    });

    expect(result).toStrictEqual(CAPABILITIES);
    expect(computeCapabilities).toHaveBeenCalledTimes(1);
  });

  it('keeps separate entries for different chain sets', async () => {
    const { cache, computeCapabilities } = setup();

    await cache
      .getCapabilities({ address: ADDRESS, chainIds: ['0x1'] })
      .catch(() => undefined);
    await cache
      .getCapabilities({ address: ADDRESS, chainIds: ['0x1', '0x89'] })
      .catch(() => undefined);

    expect(computeCapabilities).toHaveBeenCalledTimes(2);
  });

  it('serves a fresh value without recomputing', async () => {
    const { cache, computeCapabilities, clock } = setup();
    const params = { address: ADDRESS, chainIds: ['0x1' as const] };
    await cache.getCapabilities(params).catch(() => undefined);
    await flushPromises();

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
    await cache.getCapabilities(params).catch(() => undefined);
    await flushPromises();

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
    await cache.getCapabilities(params).catch(() => undefined);
    await flushPromises();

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
    await cache.getCapabilities(params).catch(() => undefined);
    await flushPromises();

    clock.time += SESSION_CAPABILITIES_FRESH_MS;
    await cache.getCapabilities(params);
    await flushPromises();
    expect(await cache.getCapabilities(params)).toStrictEqual(CAPABILITIES);
    await flushPromises();

    expect(computeCapabilities).toHaveBeenCalledTimes(3);
  });

  it('does not cache a failed cold computation', async () => {
    const computeCapabilities = vi
      .fn()
      .mockRejectedValueOnce(new Error('rpc down'))
      .mockResolvedValueOnce(CAPABILITIES);
    const { cache } = setup(computeCapabilities);
    const params = { address: ADDRESS, chainIds: ['0x1' as const] };

    await cache.getCapabilities(params).catch(() => undefined);
    await flushPromises();
    await expect(cache.getCapabilities(params)).rejects.toThrow(
      SESSION_CAPABILITIES_NOT_READY_MESSAGE,
    );
    await flushPromises();

    expect(computeCapabilities).toHaveBeenCalledTimes(2);
    expect(await cache.getCapabilities(params)).toStrictEqual(CAPABILITIES);
  });

  it('retries after computeCapabilities throws synchronously', async () => {
    const computeCapabilities = vi
      .fn()
      .mockImplementationOnce(() => {
        throw new Error('sync boom');
      })
      .mockResolvedValueOnce(CAPABILITIES);
    const { cache } = setup(computeCapabilities);
    const params = { address: ADDRESS, chainIds: ['0x1' as const] };

    await cache.getCapabilities(params).catch(() => undefined);
    await flushPromises();
    await cache.getCapabilities(params).catch(() => undefined);
    await flushPromises();

    expect(computeCapabilities).toHaveBeenCalledTimes(2);
    expect(await cache.getCapabilities(params)).toStrictEqual(CAPABILITIES);
  });

  it('rejects a cold read with a SessionCapabilitiesNotReadyError', async () => {
    const { cache } = setup();

    await expect(
      cache.getCapabilities({ address: ADDRESS, chainIds: ['0x1' as const] }),
    ).rejects.toMatchObject({ name: 'SessionCapabilitiesNotReadyError' });
  });

  describe('clear', () => {
    it('drops cached values so the next call is cold again', async () => {
      const { cache, computeCapabilities } = setup();
      const params = { address: ADDRESS, chainIds: ['0x1' as const] };
      await cache.getCapabilities(params).catch(() => undefined);
      await flushPromises();

      cache.clear();

      await expect(cache.getCapabilities(params)).rejects.toThrow(
        SESSION_CAPABILITIES_NOT_READY_MESSAGE,
      );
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
      await cache.getCapabilities(params).catch(() => undefined);

      cache.clear();
      first.resolve(CAPABILITIES);
      await flushPromises();
      await cache.getCapabilities(params).catch(() => undefined);
      await flushPromises();

      expect(computeCapabilities).toHaveBeenCalledTimes(2);
      expect(await cache.getCapabilities(params)).toStrictEqual({});
    });
  });
});
