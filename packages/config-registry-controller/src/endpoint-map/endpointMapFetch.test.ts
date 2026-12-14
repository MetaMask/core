import { describe, expect, it, vi } from 'vitest';

import { DEFAULT_ENDPOINT_MAP, DEFAULT_PROBE_URL } from './constants.js';
import {
  fetchWithEndpointMap,
  getInputUrl,
  shouldUseEndpointMap,
} from './endpointMapFetch.js';
import { EndpointMapService } from './EndpointMapService.js';
import type { DnsAnswers } from './types.js';

const CX_URL = 'https://price.api.cx.metamask.io/v3/spot-prices?x=1';
const CHINA_URL = 'https://price.api.cx.edge.example.com/v3/spot-prices?x=1';

function createService(
  options: {
    enabled?: boolean;
    dns?: DnsAnswers;
    probeOk?: boolean;
  } = {},
): {
  service: EndpointMapService;
  resolveHost: ReturnType<typeof vi.fn<() => Promise<DnsAnswers>>>;
} {
  const { enabled = true, dns, probeOk = true } = options;
  const resolveHost = vi.fn<() => Promise<DnsAnswers>>(
    async () => dns ?? { a: ['104.18.32.47'], aaaa: [] },
  );
  const service = new EndpointMapService({
    config: {
      enabled,
      probeUrl: DEFAULT_PROBE_URL,
      maps: {
        default: DEFAULT_ENDPOINT_MAP,
        china: {
          id: 'china',
          rules: enabled
            ? [
                {
                  match: { suffix: '.cx.metamask.io' },
                  to: { suffix: '.cx.edge.example.com' },
                },
              ]
            : [],
        },
      },
    },
    resolveHost,
    probeFetch: vi.fn(async () => {
      if (!probeOk) {
        throw new Error('down');
      }
      return { status: 200, json: async (): Promise<unknown> => ({}) };
    }),
    storage: { read: (): string | null => null, write: vi.fn() },
    subscribe: () => (): void => undefined,
    isOnline: (): boolean => true,
  });
  return { service, resolveHost };
}

describe('getInputUrl', () => {
  it('reads a string, a URL and a Request-like object', () => {
    expect(getInputUrl('https://a.example/x')).toBe('https://a.example/x');
    expect(getInputUrl(new URL('https://a.example/x'))).toBe(
      'https://a.example/x',
    );
    expect(getInputUrl({ url: 'https://a.example/x' })).toBe(
      'https://a.example/x',
    );
  });

  it('returns an empty string for a Request-like object without a url', () => {
    expect(getInputUrl({} as { url: string })).toBe('');
  });
});

describe('shouldUseEndpointMap', () => {
  it('is true for mapped hosts when the feature is on', () => {
    const { service } = createService();

    expect(shouldUseEndpointMap(service, CX_URL)).toBe(true);
  });

  it('is false for unmapped hosts', () => {
    const { service } = createService();

    expect(shouldUseEndpointMap(service, 'https://example.com')).toBe(false);
  });

  it('is false for every host when the feature is off', () => {
    const { service } = createService({ enabled: false });

    expect(shouldUseEndpointMap(service, CX_URL)).toBe(false);
  });
});

describe('fetchWithEndpointMap', () => {
  it('sends to the original host on the default map', async () => {
    const { service } = createService();
    const send = vi.fn(async () => 'response');

    const result = await fetchWithEndpointMap(service, CX_URL, undefined, send);

    expect(result).toBe('response');
    expect(send).toHaveBeenCalledWith(CX_URL, undefined);
  });

  it('rewrites the host on the China map and keeps the init', async () => {
    const { service } = createService({
      dns: { a: ['104.18.32.47'], aaaa: ['2001::'] },
    });
    service.start();
    await service.waitUntilReady();
    const init = { method: 'POST', body: '{}' };
    const send = vi.fn(async () => 'ok');

    await fetchWithEndpointMap(service, CX_URL, init, send);

    expect(send).toHaveBeenCalledWith(CHINA_URL, init);
  });

  it('rebuilds a URL object input with the rewritten host', async () => {
    const { service } = createService({
      dns: { a: ['104.18.32.47'], aaaa: ['2001::'] },
    });
    service.start();
    await service.waitUntilReady();
    const send = vi.fn(async () => 'ok');

    await fetchWithEndpointMap(service, new URL(CX_URL), undefined, send);

    const [sentInput] = send.mock.calls[0] as unknown as [URL];
    expect(sentInput).toBeInstanceOf(URL);
    expect(sentInput.href).toBe(CHINA_URL);
  });

  it('rebuilds a Request input with the rewritten host', async () => {
    const { service } = createService({
      dns: { a: ['104.18.32.47'], aaaa: ['2001::'] },
    });
    service.start();
    await service.waitUntilReady();
    const send = vi.fn(async () => 'ok');

    await fetchWithEndpointMap(service, new Request(CX_URL), undefined, send);

    const [sentInput] = send.mock.calls[0] as unknown as [Request];
    expect(sentInput).toBeInstanceOf(Request);
    expect(sentInput.url).toBe(CHINA_URL);
  });

  it('falls back to original Request when cloning fails', async () => {
    const { service } = createService({
      dns: { a: ['104.18.32.47'], aaaa: ['2001::'] },
    });
    service.start();
    await service.waitUntilReady();
    const request = new Request(CX_URL, { method: 'POST', body: 'payload' });
    // Consume the request body so cloning `new Request(target, request)` throws.
    await request.text();
    const send = vi.fn(async () => 'ok');

    await fetchWithEndpointMap(service, request, undefined, send);

    expect(send).toHaveBeenCalledWith(request, undefined);
  });

  it('returns rewritten URL string for plain { url } input objects', async () => {
    const { service } = createService({
      dns: { a: ['104.18.32.47'], aaaa: ['2001::'] },
    });
    service.start();
    await service.waitUntilReady();
    const send = vi.fn(async () => 'ok');

    await fetchWithEndpointMap(service, { url: CX_URL }, undefined, send);

    expect(send).toHaveBeenCalledWith(CHINA_URL, undefined);
  });

  it('waits for an in-flight decision before sending', async () => {
    const { service, resolveHost } = createService({
      dns: { a: ['104.18.32.47'], aaaa: ['2001::'] },
    });
    const releases: (() => void)[] = [];
    resolveHost.mockImplementation(
      async () =>
        await new Promise<DnsAnswers>((resolve) => {
          releases.push(() =>
            resolve({ a: ['104.18.32.47'], aaaa: ['2001::'] }),
          );
        }),
    );
    service.start();
    const send = vi.fn(async () => 'ok');

    const pending = fetchWithEndpointMap(service, CX_URL, undefined, send);
    await Promise.resolve();
    expect(send).not.toHaveBeenCalled();

    releases.forEach((release) => release());
    await pending;

    expect(send).toHaveBeenCalledWith(CHINA_URL, undefined);
  });

  it('reports a network failure and rethrows the original error', async () => {
    const { service } = createService();
    const reportFailure = vi.spyOn(service, 'reportFailure');
    const failure = new Error('net::ERR_CONNECTION_RESET');
    const send = vi.fn(async () => {
      throw failure;
    });

    await expect(
      fetchWithEndpointMap(service, CX_URL, undefined, send),
    ).rejects.toBe(failure);

    expect(reportFailure).toHaveBeenCalledWith(CX_URL, failure);
  });

  it('passes the response of the transport through untouched', async () => {
    const { service } = createService();
    const response = { status: 500 };

    const result = await fetchWithEndpointMap(
      service,
      CX_URL,
      undefined,
      async () => response,
    );
    expect(result).toBe(response);
  });
});
