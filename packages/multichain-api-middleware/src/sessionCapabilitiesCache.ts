import type { Hex } from '@metamask/byte-utils';
import { getCapabilities as getEip5792Capabilities } from '@metamask/eip-5792-middleware';
import type {
  EIP5792Messenger,
  GetCapabilitiesHooks,
} from '@metamask/eip-5792-middleware';

import type { GetCapabilitiesHook } from './handlers/types.js';

export type SessionCapabilities = Awaited<
  ReturnType<GetCapabilitiesHook['getCapabilities']>
>;

type GetCapabilitiesParams = Parameters<
  GetCapabilitiesHook['getCapabilities']
>[0];

type CacheEntry = {
  value?: SessionCapabilities;
  timestamp: number;
  pending?: Promise<SessionCapabilities>;
};

export type SessionCapabilitiesCacheOptions = {
  /** Returns the EIP-5792 hooks used to compute capabilities for an address. */
  getHooks: (address: Hex) => GetCapabilitiesHooks;
  /** The messenger used to compute capabilities. */
  messenger: EIP5792Messenger;
  /** How long a cached value is served before a background refresh, in ms. */
  freshMs?: number;
  /** Returns the current time in ms. */
  now?: () => number;
  /**
   * Whether a cold cache waits for the first computation. When `false`, a cold
   * call resolves to an empty object right away while the computation runs in
   * the background, so the next call is served from the cache.
   */
  waitOnCold?: boolean;
};

export type SessionCapabilitiesCache = {
  /** A `getCapabilities` hook for the session handlers, backed by the cache. */
  getCapabilities: GetCapabilitiesHook['getCapabilities'];
  /** Drops every cached value and discards computations still running. */
  clear: () => void;
};

/** How long a cached value is served before a background refresh, in ms. */
export const SESSION_CAPABILITIES_FRESH_MS = 5 * 60 * 1000;

/**
 * Creates a cached `getCapabilities` hook for hydrating
 * `sessionProperties.eip155Capabilities`.
 *
 * Computing capabilities takes one RPC call per chain. Values are cached with
 * stale while revalidate semantics: a cached value is returned right away and
 * refreshed in the background once stale. Concurrent computations are shared.
 * A cold cache either waits for the first computation or, by default, resolves
 * to an empty object while it runs in the background (see `waitOnCold`).
 *
 * Cached values can lag wallet state by up to `freshMs`. A direct
 * `wallet_getCapabilities` request stays authoritative. Entries are keyed by
 * address and chains, not origin, so create the cache once and share it across
 * middleware instances. Failures are never cached.
 *
 * @param options - The options.
 * @param options.getHooks - Returns the EIP-5792 hooks for an address.
 * @param options.messenger - The messenger used to compute capabilities.
 * @param options.freshMs - How long a cached value is served before a
 * background refresh.
 * @param options.now - Returns the current time in ms.
 * @param options.waitOnCold - Whether a cold cache waits for the first
 * computation. Defaults to `false`.
 * @returns The cached `getCapabilities` hook and a `clear` function.
 */
export function createSessionCapabilitiesCache({
  getHooks,
  messenger,
  freshMs = SESSION_CAPABILITIES_FRESH_MS,
  now = Date.now,
  waitOnCold = false,
}: SessionCapabilitiesCacheOptions): SessionCapabilitiesCache {
  const computeCapabilities = (
    params: GetCapabilitiesParams,
  ): Promise<SessionCapabilities> => {
    const address = params.address as Hex;
    return getEip5792Capabilities(
      getHooks(address),
      messenger,
      address,
      params.chainIds,
    );
  };

  const cache = new Map<string, CacheEntry>();
  // Bumped by `clear` so earlier computations are not cached.
  let generation = 0;

  const buildKey = (address: string, chainIds: Hex[]): string => {
    const chainsKey = chainIds
      .map((chainId) => chainId.toLowerCase())
      .sort((a, b) => a.localeCompare(b))
      .join(',');
    return `${address.toLowerCase()}:${chainsKey}`;
  };

  const computeAndCache = async (
    key: string,
    params: GetCapabilitiesParams,
  ): Promise<SessionCapabilities> => {
    const startedAt = generation;
    try {
      const value = await computeCapabilities(params);
      if (startedAt === generation) {
        cache.set(key, { value, timestamp: now() });
      }
      return value;
    } catch (error) {
      if (startedAt === generation) {
        const entry = cache.get(key);
        if (entry?.value) {
          entry.pending = undefined;
        } else {
          cache.delete(key);
        }
      }
      throw error;
    }
  };

  const getCapabilities: GetCapabilitiesHook['getCapabilities'] = (params) => {
    const { address, chainIds } = params;

    // No permitted chains, nothing to compute.
    if (chainIds.length === 0) {
      return Promise.resolve({});
    }

    const key = buildKey(address, chainIds);
    const entry = cache.get(key);

    if (entry?.value) {
      if (now() - entry.timestamp >= freshMs && !entry.pending) {
        entry.pending = computeAndCache(key, params);
        entry.pending.catch(() => undefined);
      }
      return Promise.resolve(entry.value);
    }

    // Cold cache: share one computation across callers.
    let pending = entry?.pending;
    if (!pending) {
      pending = computeAndCache(key, params);
      cache.set(key, { timestamp: 0, pending });
      if (!waitOnCold) {
        // Nobody awaits this computation, so avoid an unhandled rejection.
        pending.catch(() => undefined);
      }
    }
    return waitOnCold ? pending : Promise.resolve({});
  };

  return {
    getCapabilities,
    clear: () => {
      generation += 1;
      cache.clear();
    },
  };
}
