import type { Hex } from '@metamask/utils';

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
  /**
   * Computes uncached capabilities for an address on the given chains. This
   * is typically slow, as it fans out one RPC call per chain.
   */
  computeCapabilities: GetCapabilitiesHook['getCapabilities'];
  /**
   * How long a cached value is served before it is refreshed in the
   * background, in milliseconds.
   */
  freshMs?: number;
  /**
   * Returns the current time in milliseconds.
   */
  now?: () => number;
};

export type SessionCapabilitiesCache = {
  /**
   * A `getCapabilities` hook for the session handlers, backed by the cache.
   */
  getCapabilities: GetCapabilitiesHook['getCapabilities'];
  /**
   * Drops every cached value. Computations already in flight are discarded
   * rather than cached.
   */
  clear: () => void;
};

/**
 * How long a cached value is served before it is refreshed, in milliseconds.
 */
export const SESSION_CAPABILITIES_FRESH_MS = 5 * 60 * 1000;

/**
 * The message of the error the cache rejects with while a value is not yet
 * available.
 */
export const SESSION_CAPABILITIES_NOT_READY_MESSAGE =
  'Session capabilities are not ready yet';

/**
 * Creates a cached `getCapabilities` hook for the capabilities that hydrate
 * `sessionProperties.eip155Capabilities` in `wallet_createSession`,
 * `wallet_getSession` and `wallet_sessionChanged`.
 *
 * Computing capabilities fans out one RPC call per chain, which is too slow to
 * wait for during a session handshake: a delayed session response lets dapps
 * act on a session they already know about before the handshake finishes, and
 * Multichain API clients use short session restore timeouts. Results are
 * therefore cached with stale while revalidate semantics and in flight
 * deduplication, and callers never wait. A cold cache starts the computation
 * in the background and rejects with `Session capabilities are not ready yet`.
 * The session handlers treat a rejection as "leave this address out", so later
 * session responses include the capabilities.
 *
 * Cached values can lag behind wallet state (preferences, network
 * configuration, account delegation) by up to `freshMs`. That is acceptable
 * because the field is a hint for dapp side caches, while a direct
 * `wallet_getCapabilities` request stays authoritative. Call `clear` to drop
 * the cache earlier.
 *
 * The cache lives as long as the returned object, so create it once per
 * wallet and share it with every middleware instance (for example every
 * origin), rather than once per request or per origin. Entries are keyed by
 * address and permitted chains, not by origin, so origins with the same
 * grants share work.
 *
 * Failures are never cached and never evict a value that can still be served.
 *
 * @param options - The options.
 * @param options.computeCapabilities - Computes uncached capabilities.
 * @param options.freshMs - How long a cached value is served before it is
 * refreshed in the background.
 * @param options.now - Returns the current time in milliseconds.
 * @returns The cached `getCapabilities` hook and a `clear` function.
 */
export function createSessionCapabilitiesCache({
  computeCapabilities,
  freshMs = SESSION_CAPABILITIES_FRESH_MS,
  now = Date.now,
}: SessionCapabilitiesCacheOptions): SessionCapabilitiesCache {
  const cache = new Map<string, CacheEntry>();
  // Bumped by `clear` so that computations started before it are not cached.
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

    // No permitted chains means no capabilities to disclose or compute.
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

    // Never wait for a computation. A cold cache starts it in the background
    // and the address is left out of this response.
    if (!entry?.pending) {
      const pending = computeAndCache(key, params);
      pending.catch(() => undefined);
      cache.set(key, { timestamp: 0, pending });
    }
    return Promise.reject(new Error(SESSION_CAPABILITIES_NOT_READY_MESSAGE));
  };

  return {
    getCapabilities,
    clear: () => {
      generation += 1;
      cache.clear();
    },
  };
}
