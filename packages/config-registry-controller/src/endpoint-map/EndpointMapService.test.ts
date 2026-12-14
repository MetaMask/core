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
  });
});
