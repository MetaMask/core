import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_CHOICE_TTL_MS,
  DEFAULT_DEBOUNCE_MS,
  DEFAULT_ENDPOINT_MAP,
  DEFAULT_FAILURE_COOLDOWN_MS,
  DEFAULT_GATE_TIMEOUT_MS,
  DEFAULT_PROBE_TIMEOUT_MS,
} from './constants.js';
import { EndpointMapService } from './EndpointMapService.js';
import type {
  EndpointMapServiceDeps,
  ProbeResponse,
  TriggerHandlers,
} from './EndpointMapService.js';
import type {
  DnsAnswers,
  EndpointMapConfig,
  PersistedEndpointMapChoice,
  RemoteEndpointMapData,
} from './types.js';

const CLEAN: DnsAnswers = { a: ['104.18.32.47'], aaaa: [] };
const FORGED: DnsAnswers = { a: ['104.18.32.47'], aaaa: ['2001::'] };
const EMPTY: DnsAnswers = { a: [], aaaa: [] };

const DEFAULT_PROBE = 'https://client-config.api.cx.metamask.io/v1/health';
const CHINA_PROBE = 'https://client-config.api.cx.edge.example.com/v1/health';
const CX_URL = 'https://price.api.cx.metamask.io/v3/spot-prices';

const BASE_CONFIG: EndpointMapConfig = {
  enabled: true,
  probeUrl: DEFAULT_PROBE,
  maps: {
    default: DEFAULT_ENDPOINT_MAP,
    china: {
      id: 'china',
      rules: [
        {
          match: { suffix: '.cx.metamask.io' },
          to: { suffix: '.cx.edge.example.com' },
        },
        {
          match: { exact: 'mainnet.infura.io' },
          to: { host: 'mainnet-rpc.edge.example.com' },
        },
      ],
    },
  },
};

type Harness = {
  service: EndpointMapService;
  handlers: () => TriggerHandlers;
  resolveHost: ReturnType<typeof vi.fn<(host: string) => Promise<DnsAnswers>>>;
  probeFetch: ReturnType<
    typeof vi.fn<
      (
        url: string,
        init: { signal: AbortSignal; headers?: Record<string, string> },
      ) => Promise<ProbeResponse>
    >
  >;
  stored: { value: string | null };
  remoteCache: { value: string | null };
  online: { value: boolean };
  nowRef: { value: number };
  unsubscribe: ReturnType<typeof vi.fn<() => void>>;
  errors: [Error, string][];
};

function ok(body: unknown = {}, etag: string | null = null): ProbeResponse {
  return {
    status: 200,
    headers: {
      get: (name: string) => (name.toLowerCase() === 'etag' ? etag : null),
    },
    json: async () => body,
  };
}

/**
 * Builds a mock probe fetch function keyed by URL; unknown URLs fail like a network error.
 *
 * @param results - Map of URL to simulated response outcome.
 * @returns Mock probe fetch function.
 */
function createProbe(
  results: Record<string, 'ok' | 'fail' | 'hang' | number | ProbeResponse>,
): ReturnType<
  typeof vi.fn<
    (url: string, init: { signal: AbortSignal }) => Promise<ProbeResponse>
  >
> {
  return vi.fn(
    async (
      url: string,
      init: { signal: AbortSignal },
    ): Promise<ProbeResponse> => {
      const result = results[url] ?? 'fail';
      if (result === 'ok') {
        return ok();
      }
      if (typeof result === 'number') {
        return { status: result, json: async (): Promise<unknown> => ({}) };
      }
      if (result === 'hang') {
        return await new Promise<ProbeResponse>((_resolve, reject) => {
          init.signal.addEventListener('abort', () =>
            reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
          );
        });
      }
      if (typeof result === 'object') {
        return result;
      }
      throw new Error('Network request failed');
    },
  );
}

function setup(
  options: {
    dns?: DnsAnswers | Error;
    probes?: Record<string, 'ok' | 'fail' | 'hang' | number | ProbeResponse>;
    persisted?: PersistedEndpointMapChoice;
    remoteCache?: string | null;
    bundledRemoteMap?: RemoteEndpointMapData;
    staticOverrideRules?: EndpointMapServiceDeps['staticOverrideRules'];
    configOverrides?: Partial<EndpointMapConfig>;
  } = {},
): Harness {
  const stored = {
    value: options.persisted ? JSON.stringify(options.persisted) : null,
  };
  const remoteCache = {
    value: options.remoteCache ?? null,
  };
  const online = { value: true };
  const nowRef = { value: 1_000_000 };
  const errors: [Error, string][] = [];
  const unsubscribe = vi.fn<() => void>();
  let captured: TriggerHandlers | undefined;

  const resolveHost = vi.fn<(host: string) => Promise<DnsAnswers>>(async () => {
    const dns = options.dns ?? CLEAN;
    if (dns instanceof Error) {
      throw dns;
    }
    return dns;
  });
  const probeFetch = createProbe(
    options.probes ?? { [DEFAULT_PROBE]: 'ok', [CHINA_PROBE]: 'ok' },
  );

  const deps: EndpointMapServiceDeps = {
    config: {
      ...BASE_CONFIG,
      ...options.configOverrides,
    },
    resolveHost,
    probeFetch,
    storage: {
      read: () => stored.value,
      write: (value) => {
        stored.value = value;
      },
    },
    remoteCacheStorage: {
      read: () => remoteCache.value,
      write: (value) => {
        remoteCache.value = value;
      },
    },
    ...(options.bundledRemoteMap === undefined
      ? {}
      : { bundledRemoteMap: options.bundledRemoteMap }),
    ...(options.staticOverrideRules === undefined
      ? {}
      : { staticOverrideRules: options.staticOverrideRules }),
    subscribe: (handlers) => {
      captured = handlers;
      return unsubscribe;
    },
    isOnline: () => online.value,
    now: () => nowRef.value,
    onError: (error, context) => errors.push([error, context]),
  };

  return {
    service: new EndpointMapService(deps),
    handlers: () => {
      if (!captured) {
        throw new Error('service not started');
      }
      return captured;
    },
    resolveHost,
    probeFetch,
    stored,
    remoteCache,
    online,
    nowRef,
    unsubscribe,
    errors,
  };
}

/**
 * Lets pending promise callbacks run without advancing fake timers.
 *
 * @param times - Number of microtask turns to flush.
 */
async function flush(times = 25): Promise<void> {
  for (let index = 0; index < times; index += 1) {
    // eslint-disable-next-line no-await-in-loop
    await Promise.resolve();
  }
}

describe('EndpointMapService', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('when the feature is off', () => {
    it('stays on the default map and never touches the network when China has no rules', async () => {
      const harness = setup({
        configOverrides: {
          maps: {
            default: DEFAULT_ENDPOINT_MAP,
            china: { id: 'china', rules: [] },
          },
        },
      });

      harness.service.start();
      await flush();

      expect(harness.service.isEnabled()).toBe(false);
      expect(harness.service.getActiveMapId()).toBe('default');
      expect(harness.resolveHost).not.toHaveBeenCalled();
      expect(harness.probeFetch).not.toHaveBeenCalled();
      expect(harness.service.rewrite(CX_URL)).toBe(CX_URL);
      expect(harness.service.isMappedUrl(CX_URL)).toBe(false);
    });

    it('stays off with the kill switch even when China hosts are set', async () => {
      const harness = setup({ configOverrides: { enabled: false } });

      harness.service.start();
      await flush();

      expect(harness.resolveHost).not.toHaveBeenCalled();
    });
  });

  describe('forced map', () => {
    it('uses the forced map without detection', async () => {
      const harness = setup({ configOverrides: { forcedMapId: 'china' } });

      harness.service.start();
      await flush();

      expect(harness.service.getActiveMapId()).toBe('china');
      expect(harness.service.getStatus()).toBe('decided');
      expect(harness.resolveHost).not.toHaveBeenCalled();
      expect(harness.service.rewrite(CX_URL)).toBe(
        'https://price.api.cx.edge.example.com/v3/spot-prices',
      );
    });
  });

  describe('launch without a persisted choice', () => {
    it('closes the gate synchronously so no request can slip through', () => {
      const harness = setup();

      harness.service.start();

      expect(harness.service.getStatus()).toBe('probing');
    });

    it('selects the default map for clean DNS after a 200 probe', async () => {
      const harness = setup({ dns: CLEAN });

      harness.service.start();
      await flush();

      expect(harness.service.getActiveMapId()).toBe('default');
      expect(harness.service.getStatus()).toBe('decided');
      expect(harness.probeFetch).toHaveBeenCalledTimes(1);
      expect(harness.probeFetch.mock.calls[0]?.[0]).toBe(DEFAULT_PROBE);
    });

    it('selects the China map for forged DNS and never probes the default map', async () => {
      const harness = setup({ dns: FORGED });

      harness.service.start();
      await flush();

      expect(harness.service.getActiveMapId()).toBe('china');
      expect(harness.service.getStatus()).toBe('decided');
      const probed = harness.probeFetch.mock.calls.map(([url]) => url);
      expect(probed).toStrictEqual([CHINA_PROBE]);
    });

    it('falls back to the China map when the default probe fails on clean DNS', async () => {
      const harness = setup({
        dns: CLEAN,
        probes: { [DEFAULT_PROBE]: 'fail', [CHINA_PROBE]: 'ok' },
      });

      harness.service.start();
      await flush();

      expect(harness.service.getActiveMapId()).toBe('china');
      expect(harness.service.getStatus()).toBe('decided');
    });

    it('treats a non-200 answer as a failed probe', async () => {
      const harness = setup({
        dns: CLEAN,
        probes: { [DEFAULT_PROBE]: 403, [CHINA_PROBE]: 'ok' },
      });

      harness.service.start();
      await flush();

      expect(harness.service.getActiveMapId()).toBe('china');
    });

    it('treats a 200 with an unparseable body as a failed probe', async () => {
      const harness = setup({
        dns: CLEAN,
        probes: {
          [DEFAULT_PROBE]: {
            status: 200,
            json: async (): Promise<unknown> => {
              throw new SyntaxError('Unexpected token <');
            },
          },
          [CHINA_PROBE]: 'ok',
        },
      });

      harness.service.start();
      await flush();

      expect(harness.service.getActiveMapId()).toBe('china');
    });

    it('fails quickly when the default probe hangs, then tries the other map', async () => {
      const harness = setup({
        dns: CLEAN,
        probes: { [DEFAULT_PROBE]: 'hang', [CHINA_PROBE]: 'ok' },
      });

      harness.service.start();
      await flush();
      expect(harness.service.getActiveMapId()).toBe('default');

      vi.advanceTimersByTime(DEFAULT_PROBE_TIMEOUT_MS);
      await flush();

      expect(harness.service.getActiveMapId()).toBe('china');
      expect(harness.service.getStatus()).toBe('decided');
    });

    it('tries the default map first when DNS lookups fail or come back empty', async () => {
      const failedDns = setup({ dns: new Error('lookup failed') });
      failedDns.service.start();
      await flush();
      expect(failedDns.service.getActiveMapId()).toBe('default');
      expect(failedDns.probeFetch.mock.calls[0]?.[0]).toBe(DEFAULT_PROBE);

      const emptyDns = setup({ dns: EMPTY });
      emptyDns.service.start();
      await flush();
      expect(emptyDns.probeFetch.mock.calls[0]?.[0]).toBe(DEFAULT_PROBE);
    });

    it('stays on China when forged DNS and China probe fails', async () => {
      const harness = setup({ dns: FORGED, probes: {} });

      harness.service.start();
      await flush();

      expect(harness.service.getStatus()).toBe('failed');
      expect(harness.service.getActiveMapId()).toBe('china');
      expect(harness.probeFetch).toHaveBeenCalledTimes(1);
    });

    it('persists the confirmed choice and ignores failed decisions', async () => {
      const confirmed = setup({ dns: FORGED });
      confirmed.service.start();
      await flush();
      expect(JSON.parse(confirmed.stored.value as string)).toStrictEqual({
        mapId: 'china',
        decidedAt: confirmed.nowRef.value,
        classification: 'forged',
      });

      const failed = setup({ dns: CLEAN, probes: {} });
      failed.service.start();
      await flush();
      expect(failed.stored.value).toBeNull();
    });
  });

  describe('launch with a persisted choice', () => {
    const persistedChina: PersistedEndpointMapChoice = {
      mapId: 'china',
      decidedAt: 1_000_000 - 1000,
      classification: 'forged',
    };

    it('skips HTTP probe when DNS matches and choice is within TTL', async () => {
      const harness = setup({ persisted: persistedChina, dns: FORGED });

      harness.service.start();
      await flush();

      expect(harness.resolveHost).toHaveBeenCalled();
      expect(harness.probeFetch).not.toHaveBeenCalled();
      expect(harness.service.getActiveMapId()).toBe('china');
    });

    it('probes again when persisted choice is older than TTL', async () => {
      const harness = setup({
        persisted: {
          ...persistedChina,
          decidedAt: 1_000_000 - DEFAULT_CHOICE_TTL_MS - 1,
        },
        dns: FORGED,
      });

      harness.service.start();
      await flush();

      expect(harness.probeFetch).toHaveBeenCalledTimes(1);
    });

    it('switches back to default when DNS turns clean', async () => {
      const harness = setup({ persisted: persistedChina, dns: CLEAN });

      harness.service.start();
      await flush();

      expect(harness.service.getActiveMapId()).toBe('default');
      expect(harness.probeFetch.mock.calls[0]?.[0]).toBe(DEFAULT_PROBE);
    });
  });

  describe('network changes, foreground, gate, and request failures', () => {
    it('closes gate on network change and coalesces bursts', async () => {
      const harness = setup({ dns: CLEAN });
      harness.service.start();
      await flush();
      harness.resolveHost.mockClear();

      harness.handlers().onNetworkChange();
      const ready = vi.fn();
      const waitPromise = harness.service.waitUntilReady().then(ready);
      await flush();
      expect(ready).not.toHaveBeenCalled();

      vi.advanceTimersByTime(DEFAULT_DEBOUNCE_MS - 50);
      harness.handlers().onNetworkChange();
      harness.resolveHost.mockResolvedValue(FORGED);
      vi.advanceTimersByTime(DEFAULT_DEBOUNCE_MS);
      await waitPromise;
      await flush();

      expect(ready).toHaveBeenCalled();
      expect(harness.resolveHost).toHaveBeenCalledTimes(2);
      expect(harness.service.getActiveMapId()).toBe('china');
    });

    it('notifies listeners and isolates throwing listeners', async () => {
      const harness = setup({ dns: FORGED });
      const bad = vi.fn(() => {
        throw new Error('listener failed');
      });
      const good = vi.fn();
      harness.service.onMapChange(bad);
      harness.service.onMapChange(good);

      harness.service.start();
      await flush();

      expect(good).toHaveBeenCalledWith('china', 'default', 'launch');
      expect(harness.errors[0]?.[1]).toBe('map-change-listener');
    });

    it('resolves waitUntilReady after cap even if DNS hangs', async () => {
      const harness = setup({ dns: CLEAN });
      harness.resolveHost.mockImplementation(
        async () => await new Promise<DnsAnswers>(() => undefined),
      );
      harness.service.start();
      const ready = vi.fn();
      const waitPromise = harness.service
        .waitUntilReady(DEFAULT_GATE_TIMEOUT_MS)
        .then(ready);

      await flush();
      expect(ready).not.toHaveBeenCalled();
      vi.advanceTimersByTime(DEFAULT_GATE_TIMEOUT_MS);
      await waitPromise;
      expect(ready).toHaveBeenCalled();
    });

    it('switches to China after repeated mapped failures when default fails and China passes', async () => {
      const harness = setup({ dns: CLEAN });
      harness.service.start();
      await flush();
      harness.probeFetch.mockClear();
      harness.probeFetch.mockImplementation(
        createProbe({ [DEFAULT_PROBE]: 'fail', [CHINA_PROBE]: 'ok' }),
      );

      harness.service.reportFailure(CX_URL, new Error('net::ERR_FAILED'));
      harness.service.reportFailure(CX_URL, new Error('net::ERR_FAILED'));
      await flush();

      expect(harness.service.getActiveMapId()).toBe('china');
    });

    it('rate-limits failure probes by cooldown and stops cleanly', async () => {
      const harness = setup({ dns: CLEAN });
      harness.service.start();
      await flush();
      harness.probeFetch.mockClear();

      harness.service.reportFailure(CX_URL, new Error('x'));
      harness.service.reportFailure(CX_URL, new Error('x'));
      await flush();
      const callsAfterFirst = harness.probeFetch.mock.calls.length;

      harness.service.reportFailure(CX_URL, new Error('x'));
      harness.service.reportFailure(CX_URL, new Error('x'));
      await flush();
      expect(harness.probeFetch.mock.calls).toHaveLength(callsAfterFirst);

      harness.nowRef.value += DEFAULT_FAILURE_COOLDOWN_MS + 1;
      harness.service.reportFailure(CX_URL, new Error('x'));
      harness.service.reportFailure(CX_URL, new Error('x'));
      await flush();
      expect(harness.probeFetch.mock.calls.length).toBeGreaterThan(
        callsAfterFirst,
      );

      harness.service.stop();
      expect(harness.unsubscribe).toHaveBeenCalled();
    });
  });

  describe('remote config loading, cache priority, allowlist, and kill switch', () => {
    const BUNDLED_MAP: RemoteEndpointMapData = {
      schemaVersion: '1.0.0',
      version: 'bundled-1',
      region: 'china',
      enabled: true,
      probeUrl: DEFAULT_PROBE,
      hosts: {
        'client-config.api.cx.metamask.io': {
          host: 'client-config-api.din.dev',
          enabled: true,
        },
        'portfolio.api.cx.metamask.io': {
          host: 'portfolio-bundled.din.dev',
          enabled: true,
        },
      },
    };

    const CACHED_MAP: RemoteEndpointMapData = {
      schemaVersion: '1.0.0',
      version: 'cached-2',
      region: 'china',
      enabled: true,
      probeUrl: DEFAULT_PROBE,
      hosts: {
        'client-config.api.cx.metamask.io': {
          host: 'client-config-api.din.dev',
          enabled: true,
        },
        'portfolio.api.cx.metamask.io': {
          host: 'portfolio-cached.din.dev',
          enabled: true,
        },
      },
    };

    const LIVE_MAP: RemoteEndpointMapData = {
      schemaVersion: '1.0.0',
      version: 'live-3',
      region: 'china',
      enabled: true,
      probeUrl: DEFAULT_PROBE,
      hosts: {
        'client-config.api.cx.metamask.io': {
          host: 'client-config-api.din.dev',
          enabled: true,
        },
        'portfolio.api.cx.metamask.io': {
          host: 'portfolio-live.din.dev',
          enabled: true,
        },
      },
    };

    it('loads bundled fallback synchronously when cache is empty', () => {
      const harness = setup({
        bundledRemoteMap: BUNDLED_MAP,
        configOverrides: {
          allowedTargetDomains: ['din.dev'],
          forcedMapId: 'china',
          maps: {
            default: DEFAULT_ENDPOINT_MAP,
            china: { id: 'china', rules: [] },
          },
        },
      });
      harness.service.start();

      expect(harness.service.getRemoteMapMetadata().source).toBe('bundled');
      expect(
        harness.service.rewrite('https://portfolio.api.cx.metamask.io/v1'),
      ).toBe('https://portfolio-bundled.din.dev/v1');
    });

    it('prefers validated remote cache over bundled fallback on cold start', () => {
      const harness = setup({
        bundledRemoteMap: BUNDLED_MAP,
        remoteCache: JSON.stringify({
          etag: '"v2"',
          fetchedAt: 900_000,
          data: CACHED_MAP,
        }),
        configOverrides: {
          allowedTargetDomains: ['din.dev'],
          forcedMapId: 'china',
          maps: {
            default: DEFAULT_ENDPOINT_MAP,
            china: { id: 'china', rules: [] },
          },
        },
      });
      harness.service.start();

      expect(harness.service.getRemoteMapMetadata()).toMatchObject({
        source: 'remote-cache',
        etag: '"v2"',
        version: 'cached-2',
      });
      expect(
        harness.service.rewrite('https://portfolio.api.cx.metamask.io/v1'),
      ).toBe('https://portfolio-cached.din.dev/v1');
    });

    it('fetches via bootstrapConfigUrl when DNS is forged and applies updated rules', async () => {
      const bootstrapUrl =
        'https://bootstrap.din.dev/v1/config/endpoint-map/china';
      const defaultUrl =
        'https://client-config.api.cx.metamask.io/v1/config/endpoint-map/china';
      const chinaProbe = 'https://client-config-api.din.dev/v1/health';

      const harness = setup({
        dns: FORGED,
        bundledRemoteMap: BUNDLED_MAP,
        probes: {
          [chinaProbe]: 'ok',
          [bootstrapUrl]: ok({ data: LIVE_MAP }, '"v3"'),
        },
        configOverrides: {
          allowedTargetDomains: ['din.dev'],
          defaultConfigUrl: defaultUrl,
          bootstrapConfigUrl: bootstrapUrl,
          maps: {
            default: DEFAULT_ENDPOINT_MAP,
            china: { id: 'china', rules: [] },
          },
        },
      });

      harness.service.start();
      await flush();

      const fetchedUrls = harness.probeFetch.mock.calls.map(([url]) => url);
      expect(fetchedUrls).toContain(bootstrapUrl);
      expect(fetchedUrls).not.toContain(defaultUrl);
      expect(harness.service.getRemoteMapMetadata()).toMatchObject({
        source: 'remote-live',
        etag: '"v3"',
        version: 'live-3',
      });
      expect(
        harness.service.rewrite('https://portfolio.api.cx.metamask.io/v1'),
      ).toBe('https://portfolio-live.din.dev/v1');
      expect(harness.remoteCache.value).toContain('portfolio-live.din.dev');
    });

    it('layers staticOverrideRules ahead of bundled exact rules', () => {
      const harness = setup({
        bundledRemoteMap: BUNDLED_MAP,
        staticOverrideRules: [
          {
            match: { suffix: '.cx.metamask.io' },
            to: { suffix: '.cx.qa-override.example.com' },
          },
        ],
        configOverrides: {
          forcedMapId: 'china',
          allowedTargetDomains: ['din.dev'],
          maps: {
            default: DEFAULT_ENDPOINT_MAP,
            china: { id: 'china', rules: [] },
          },
        },
      });
      harness.service.start();

      expect(
        harness.service.rewrite('https://portfolio.api.cx.metamask.io/v1'),
      ).toBe('https://portfolio.api.cx.qa-override.example.com/v1');
    });

    it('rejects applyRemoteMap when all targets violate allowedTargetDomains', () => {
      const harness = setup({
        bundledRemoteMap: BUNDLED_MAP,
        configOverrides: {
          allowedTargetDomains: ['din.dev'],
          forcedMapId: 'china',
          maps: {
            default: DEFAULT_ENDPOINT_MAP,
            china: { id: 'china', rules: [] },
          },
        },
      });
      harness.service.start();

      const applied = harness.service.applyRemoteMap({
        schemaVersion: '1.0.0',
        region: 'china',
        enabled: true,
        hosts: {
          'portfolio.api.cx.metamask.io': {
            host: 'evil.attacker.com',
            enabled: true,
          },
        },
      });

      expect(applied).toBe(false);
      // Working bundled map remains intact.
      expect(
        harness.service.rewrite('https://portfolio.api.cx.metamask.io/v1'),
      ).toBe('https://portfolio-bundled.din.dev/v1');
    });

    it('honors remote kill switch (enabled: false) and switches active china map back to default', async () => {
      const chinaProbe = 'https://client-config-api.din.dev/v1/health';
      const harness = setup({
        dns: FORGED,
        bundledRemoteMap: BUNDLED_MAP,
        probes: { [chinaProbe]: 'ok' },
        configOverrides: {
          allowedTargetDomains: ['din.dev'],
          maps: {
            default: DEFAULT_ENDPOINT_MAP,
            china: { id: 'china', rules: [] },
          },
        },
      });
      const listener = vi.fn();
      harness.service.onMapChange(listener);

      harness.service.start();
      await flush();
      expect(harness.service.getActiveMapId()).toBe('china');
      listener.mockClear();

      const applied = harness.service.applyRemoteMap({
        ...BUNDLED_MAP,
        enabled: false,
      });

      expect(applied).toBe(true);
      expect(harness.service.isEnabled()).toBe(false);
      expect(harness.service.getActiveMapId()).toBe('default');
      expect(listener).toHaveBeenCalledWith(
        'default',
        'china',
        'remote-config',
      );
    });

    it('exposes getChinaMap, supports unsubscribing listeners, and wraps non-Error throws', async () => {
      const harness = setup({
        dns: FORGED,
        probes: { [CHINA_PROBE]: 'ok' },
      });

      expect(harness.service.getChinaMap().id).toBe('china');

      const removedListener = vi.fn();
      const unsubscribe = harness.service.onMapChange(removedListener);
      unsubscribe();

      harness.service.onMapChange(() => {
        // eslint-disable-next-line no-throw-literal, @typescript-eslint/only-throw-error
        throw 'listener-string-error';
      });

      harness.service.start();
      await flush();

      expect(removedListener).not.toHaveBeenCalled();
      expect(harness.errors).toStrictEqual([
        [
          expect.objectContaining({ message: 'listener-string-error' }),
          'map-change-listener',
        ],
      ]);
    });

    it('handles invalid persisted choice, storage read/write errors, and inconclusive persisted choice', async () => {
      const errors: [Error, string][] = [];
      const throwingService = new EndpointMapService({
        config: BASE_CONFIG,
        resolveHost: vi.fn(async () => CLEAN),
        probeFetch: createProbe({ [DEFAULT_PROBE]: 'ok' }),
        storage: {
          read: (): string | null => {
            throw new Error('read-boom');
          },
          write: (): void => {
            throw new Error('write-boom');
          },
        },
        remoteCacheStorage: {
          read: (): string | null => {
            throw new Error('cache-read-boom');
          },
          write: (): void => {
            throw new Error('cache-write-boom');
          },
        },
        subscribe: (): (() => void) => vi.fn(),
        isOnline: (): boolean => true,
        onError: (error, context): void => {
          errors.push([error, context]);
        },
      });

      throwingService.start();
      await flush();
      throwingService.applyRemoteMap(LIVE_MAP);

      expect(errors).toStrictEqual([
        [expect.objectContaining({ message: 'write-boom' }), 'persist'],
        [
          expect.objectContaining({ message: 'cache-write-boom' }),
          'persist-remote-cache',
        ],
      ]);

      // Invalid persisted choice shape (valid JSON, wrong fields) is ignored.
      const invalidShape = setup({
        dns: CLEAN,
        probes: { [DEFAULT_PROBE]: 'ok' },
      });
      invalidShape.stored.value = JSON.stringify({
        mapId: 'invalid',
        decidedAt: 1000,
        classification: 'clean',
      });
      invalidShape.service.start();
      await flush();
      expect(invalidShape.service.getActiveMapId()).toBe('default');

      // Persisted choice with inconclusive classification is accepted optimistically.
      const inconclusive = setup({
        dns: CLEAN,
        probes: { [DEFAULT_PROBE]: 'ok' },
        persisted: {
          mapId: 'default',
          decidedAt: 1_700_000_000_000,
          classification: 'inconclusive',
        },
      });
      inconclusive.service.start();
      await flush();
      expect(inconclusive.service.getStatus()).toBe('decided');
    });

    it('handles corrupt/invalid remote cache and bundled fallbacks with probeUrl and timestamp', () => {
      const badCache = setup({
        remoteCache: '{not-json',
        bundledRemoteMap: {
          ...BUNDLED_MAP,
          version: undefined,
          timestamp: 1_700_000_001_000,
          probeUrl: 'https://client-config.api.cx.metamask.io/v1/flags',
        },
        configOverrides: {
          allowedTargetDomains: ['din.dev'],
        },
      });
      expect(badCache.service.getRemoteMapMetadata()).toMatchObject({
        source: 'bundled',
        timestamp: 1_700_000_001_000,
      });

      // Valid JSON cache with wrong shape falls back to bundled.
      const wrongCacheShape = setup({
        remoteCache: JSON.stringify({ etag: 123, fetchedAt: 'bad', data: {} }),
        bundledRemoteMap: BUNDLED_MAP,
        configOverrides: { allowedTargetDomains: ['din.dev'] },
      });
      expect(wrongCacheShape.service.getRemoteMapMetadata().source).toBe(
        'bundled',
      );

      // Cached map with wrong region / empty accepted rules falls back cleanly.
      const wrongCacheRegion = setup({
        remoteCache: JSON.stringify({
          etag: '"r"',
          fetchedAt: 1,
          data: { ...BUNDLED_MAP, region: 'eu' },
        }),
        bundledRemoteMap: { ...BUNDLED_MAP, region: 'eu' },
        configOverrides: { allowedTargetDomains: ['din.dev'] },
      });
      expect(wrongCacheRegion.service.getRemoteMapMetadata().source).toBe(
        'static',
      );

      const rejectedCacheAndBundled = setup({
        remoteCache: JSON.stringify({
          etag: '"r"',
          fetchedAt: 1,
          data: {
            ...BUNDLED_MAP,
            hosts: {
              'portfolio.api.cx.metamask.io': {
                host: 'evil.attacker.com',
                enabled: true,
              },
            },
          },
        }),
        bundledRemoteMap: {
          ...BUNDLED_MAP,
          hosts: {
            'portfolio.api.cx.metamask.io': {
              host: 'evil.attacker.com',
              enabled: true,
            },
          },
        },
        configOverrides: { allowedTargetDomains: ['din.dev'] },
      });
      expect(
        rejectedCacheAndBundled.service.getRemoteMapMetadata().source,
      ).toBe('static');

      // Invalid raw bundled payload (truthy object) is ignored.
      const invalidBundled = setup({
        bundledRemoteMap: {} as unknown as RemoteEndpointMapData,
      });
      expect(invalidBundled.service.getRemoteMapMetadata().source).toBe(
        'static',
      );

      // Valid cached map without probeUrl leaves default probeUrl intact.
      const cacheWithoutProbe = setup({
        remoteCache: JSON.stringify({
          etag: '"v5"',
          fetchedAt: 100,
          data: {
            ...BUNDLED_MAP,
            probeUrl: undefined,
          },
        }),
        configOverrides: { allowedTargetDomains: ['din.dev'] },
      });
      expect(cacheWithoutProbe.service.getRemoteMapMetadata().source).toBe(
        'remote-cache',
      );

      // Valid bundled map without probeUrl leaves default probeUrl intact.
      const bundledWithoutProbe = setup({
        bundledRemoteMap: {
          ...BUNDLED_MAP,
          probeUrl: undefined,
        },
        configOverrides: { allowedTargetDomains: ['din.dev'] },
      });
      expect(bundledWithoutProbe.service.getRemoteMapMetadata().source).toBe(
        'bundled',
      );
    });

    it('merges exact and suffix staticOverrideRules against exact and suffix base rules', () => {
      const harness = setup({
        bundledRemoteMap: {
          ...BUNDLED_MAP,
          suffixRules: [
            {
              matchSuffix: '.api.cx.metamask.io',
              targetSuffix: '.cx.din.dev',
            },
            {
              matchSuffix: '.other.metamask.io',
              targetSuffix: '.other.din.dev',
            },
          ],
        },
        staticOverrideRules: [
          {
            match: { exact: 'portfolio.api.cx.metamask.io' },
            to: { host: 'portfolio-override.example.com' },
          },
          {
            match: { suffix: '.api.cx.metamask.io' },
            to: { suffix: '.api-override.example.com' },
          },
        ],
        configOverrides: {
          forcedMapId: 'china',
          allowedTargetDomains: ['din.dev'],
          maps: {
            default: DEFAULT_ENDPOINT_MAP,
            china: { id: 'china', rules: [] },
          },
        },
      });
      harness.service.start();

      expect(
        harness.service.rewrite('https://portfolio.api.cx.metamask.io/v1'),
      ).toBe('https://portfolio-override.example.com/v1');
      expect(
        harness.service.rewrite('https://price.api.cx.metamask.io/v1'),
      ).toBe('https://price.api-override.example.com/v1');
      expect(harness.service.rewrite('https://foo.other.metamask.io/v1')).toBe(
        'https://foo.other.din.dev/v1',
      );
    });

    it('handles applyRemoteMap edge cases (invalid payload, wrong region, probeUrl, persist: false, deferred start, no remoteCacheStorage)', async () => {
      const chinaProbe = 'https://client-config-api.din.dev/v1/flags';
      const noCacheService = new EndpointMapService({
        config: {
          ...BASE_CONFIG,
          allowedTargetDomains: ['din.dev'],
          maps: {
            default: DEFAULT_ENDPOINT_MAP,
            china: { id: 'china', rules: [] },
          },
        },
        resolveHost: vi.fn(async () => FORGED),
        probeFetch: createProbe({ [chinaProbe]: 'ok' }),
        storage: { read: (): string | null => null, write: vi.fn() },
        subscribe: (): (() => void) => vi.fn(),
        isOnline: (): boolean => true,
      });

      // start() called while disabled (0 rules); remember startRequested.
      noCacheService.start();
      expect(noCacheService.isEnabled()).toBe(false);

      expect(
        noCacheService.applyRemoteMap(null as unknown as RemoteEndpointMapData),
      ).toBe(false);
      expect(noCacheService.applyRemoteMap({ ...LIVE_MAP, region: 'eu' })).toBe(
        false,
      );

      // Applying a valid remote map with probeUrl triggers deferred start()!
      const applied = noCacheService.applyRemoteMap(
        {
          ...LIVE_MAP,
          probeUrl: 'https://client-config.api.cx.metamask.io/v1/flags',
        },
        { etag: '"e1"', persist: false },
      );
      expect(applied).toBe(true);
      await flush();
      expect(noCacheService.getActiveMapId()).toBe('china');

      // Calling applyRemoteMap with persist: true and no probeUrl when remoteCacheStorage is undefined is a safe no-op.
      expect(
        noCacheService.applyRemoteMap(
          { ...LIVE_MAP, probeUrl: undefined },
          { persist: true },
        ),
      ).toBe(true);
    });

    it('handles refreshRemoteMap offline/disabled, throttling, 304 not-modified, and all-failed URLs', async () => {
      const bootstrapUrl =
        'https://bootstrap.din.dev/v1/config/endpoint-map/china';

      // Disabled or offline returns false immediately.
      const disabledHarness = setup({
        configOverrides: { enabled: false, bootstrapConfigUrl: bootstrapUrl },
      });
      expect(await disabledHarness.service.refreshRemoteMap()).toBe(false);

      const offlineHarness = setup({
        configOverrides: { bootstrapConfigUrl: bootstrapUrl },
      });
      offlineHarness.online.value = false;
      expect(await offlineHarness.service.refreshRemoteMap()).toBe(false);

      // No config URLs returns false.
      const noUrlHarness = setup();
      expect(await noUrlHarness.service.refreshRemoteMap()).toBe(false);

      // 304 Not Modified without lastRemoteData and with lastRemoteData, plus throttling.
      const notModifiedNoData = setup({
        probes: {
          [bootstrapUrl]: {
            status: 304,
            headers: { get: () => '"v-304"' },
            json: async () => ({}),
          },
        },
        configOverrides: {
          bootstrapConfigUrl: bootstrapUrl,
          remoteRefreshMinIntervalMs: 60_000,
        },
      });
      expect(await notModifiedNoData.service.refreshRemoteMap()).toBe(false);
      // Immediate second non-forced refresh is throttled.
      expect(await notModifiedNoData.service.refreshRemoteMap()).toBe(false);

      const notModifiedWithData = setup({
        bundledRemoteMap: BUNDLED_MAP,
        probes: {
          [bootstrapUrl]: {
            status: 304,
            headers: { get: () => '"v-304-cached"' },
            json: async () => ({}),
          },
        },
        configOverrides: {
          allowedTargetDomains: ['din.dev'],
          bootstrapConfigUrl: bootstrapUrl,
        },
      });
      expect(
        await notModifiedWithData.service.refreshRemoteMap({ force: true }),
      ).toBe(false);
      expect(notModifiedWithData.remoteCache.value).toContain('v-304-cached');

      // All candidate URLs fail -> returns false.
      const allFail = setup({
        probes: { [bootstrapUrl]: 503 },
        configOverrides: { bootstrapConfigUrl: bootstrapUrl },
      });
      expect(await allFail.service.refreshRemoteMap({ force: true })).toBe(
        false,
      );
    });

    it('handles foreground trigger, stop() clearing pending debounce timer, epoch races, and unexpected errors', async () => {
      const harness = setup({
        dns: CLEAN,
        probes: { [DEFAULT_PROBE]: 'ok' },
      });
      harness.service.start();
      await flush();

      // Foreground trigger schedules an optimistic debounced decide.
      harness.handlers().onForeground();
      vi.advanceTimersByTime(DEFAULT_DEBOUNCE_MS);
      await flush();
      expect(harness.service.getActiveMapId()).toBe('default');

      // stop() clears a pending debounce timer cleanly.
      harness.handlers().onNetworkChange();
      harness.service.stop();
      vi.advanceTimersByTime(DEFAULT_DEBOUNCE_MS);
      await flush();

      // Epoch change during DNS lookup aborts decide cleanly.
      const dnsReleases: (() => void)[] = [];
      const dnsRace = setup({ probes: { [DEFAULT_PROBE]: 'ok' } });
      dnsRace.resolveHost.mockImplementation(
        async () =>
          await new Promise<DnsAnswers>((resolve) => {
            dnsReleases.push(() => resolve(FORGED));
          }),
      );
      dnsRace.service.start();
      dnsRace.service.stop();
      dnsReleases.forEach((release) => release());
      await flush();
      expect(dnsRace.service.getActiveMapId()).toBe('default');

      // Epoch change during probe aborts decide cleanly.
      let releaseProbe!: () => void;
      const probeRace = setup({ dns: FORGED });
      probeRace.probeFetch.mockImplementation(
        async () =>
          await new Promise<ProbeResponse>((resolve) => {
            releaseProbe = (): void => resolve(ok());
          }),
      );
      probeRace.service.start();
      await flush();
      probeRace.service.stop();
      releaseProbe();
      await flush();
      expect(probeRace.service.getActiveMapId()).toBe('default');

      // Unexpected error inside decide is routed to onError and releases the gate.
      const unexpectedErrors: [Error, string][] = [];
      const boomService = new EndpointMapService({
        config: BASE_CONFIG,
        resolveHost: vi.fn(async () => CLEAN),
        probeFetch: createProbe({ [DEFAULT_PROBE]: 'ok' }),
        storage: { read: (): string | null => null, write: vi.fn() },
        subscribe: (): (() => void) => vi.fn(),
        isOnline: (): boolean => true,
        now: (): number => {
          throw new Error('clock-boom');
        },
        onError: (error, context): void => {
          unexpectedErrors.push([error, context]);
        },
      });
      boomService.start();
      await flush();
      expect(unexpectedErrors).toStrictEqual([
        [expect.objectContaining({ message: 'clock-boom' }), 'decide'],
      ]);
    });

    it('handles reportFailure offline guard, failed china probe, epoch races, and undefined classification', async () => {
      // Offline guard ignores reportFailure.
      const offline = setup({
        configOverrides: { failureThreshold: 1 },
      });
      offline.online.value = false;
      offline.service.reportFailure(CX_URL, new Error('net'));
      await flush();
      expect(offline.probeFetch).not.toHaveBeenCalled();

      // Undefined classification before start() falls back to 'inconclusive' when switching.
      const beforeStart = setup({
        probes: { [DEFAULT_PROBE]: 'fail', [CHINA_PROBE]: 'ok' },
        configOverrides: { failureThreshold: 1 },
      });
      beforeStart.service.reportFailure(CX_URL, new Error('net'));
      await flush();
      expect(beforeStart.service.getActiveMapId()).toBe('china');

      // Failed china probe keeps default map.
      const chinaFails = setup({
        probes: { [DEFAULT_PROBE]: 'fail', [CHINA_PROBE]: 'fail' },
        configOverrides: { failureThreshold: 1 },
      });
      chinaFails.service.reportFailure(CX_URL, new Error('net'));
      await flush();
      expect(chinaFails.service.getActiveMapId()).toBe('default');

      // Epoch changes while default probe in #switchAfterFailures is in flight.
      let releaseDefault!: () => void;
      const defaultRace = setup({ configOverrides: { failureThreshold: 1 } });
      defaultRace.probeFetch.mockImplementationOnce(
        async () =>
          await new Promise<ProbeResponse>((resolve) => {
            releaseDefault = (): void =>
              resolve({ status: 503, json: async () => ({}) });
          }),
      );
      defaultRace.service.reportFailure(CX_URL, new Error('net'));
      defaultRace.service.stop();
      releaseDefault();
      await flush();
      expect(defaultRace.service.getActiveMapId()).toBe('default');

      // Epoch changes while china probe in #switchAfterFailures is in flight.
      let releaseChina!: () => void;
      const chinaRace = setup({ configOverrides: { failureThreshold: 1 } });
      chinaRace.probeFetch
        .mockImplementationOnce(async () => ({
          status: 503,
          json: async (): Promise<unknown> => ({}),
        }))
        .mockImplementationOnce(
          async () =>
            await new Promise<ProbeResponse>((resolve) => {
              releaseChina = (): void => resolve(ok());
            }),
        );
      chinaRace.service.reportFailure(CX_URL, new Error('net'));
      await flush();
      chinaRace.service.stop();
      releaseChina();
      await flush();
      expect(chinaRace.service.getActiveMapId()).toBe('default');
    });
  });
});
