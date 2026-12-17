import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ProbeResponse } from './EndpointMapService.js';
import { fetchRemoteEndpointMap } from './remoteEndpointMapLoader.js';

const VALID_ENVELOPE = {
  data: {
    schemaVersion: '1.0.0',
    version: 'sha-1',
    timestamp: 1_700_000_000_000,
    region: 'china',
    enabled: true,
    hosts: {
      'portfolio.api.cx.metamask.io': {
        host: 'portfolio-api.din.dev',
        enabled: true,
      },
    },
  },
};

function createEtagHeaders(etag: string | null): {
  get: (name: string) => string | null;
} {
  return {
    get: (name: string): string | null =>
      name.toLowerCase() === 'etag' ? etag : null,
  };
}

function createExactHeaderMap(entries: Record<string, string>): {
  get: (name: string) => string | null;
} {
  return {
    get: (name: string): string | null => entries[name] ?? null,
  };
}

describe('fetchRemoteEndpointMap', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('fetches and validates a 200 envelope with ETag', async () => {
    const fetchFn = vi.fn(async (): Promise<ProbeResponse> => ({
      status: 200,
      headers: createEtagHeaders('"v1"'),
      json: async (): Promise<unknown> => VALID_ENVELOPE,
    }));

    const result = await fetchRemoteEndpointMap({
      url: 'https://client-config.api.cx.metamask.io/v1/config/endpoint-map/china',
      etag: '"v0"',
      fetchFn,
    });

    expect(fetchFn).toHaveBeenCalledWith(
      'https://client-config.api.cx.metamask.io/v1/config/endpoint-map/china',
      expect.objectContaining({
        headers: expect.objectContaining({
          'if-none-match': '"v0"',
          'cache-control': 'no-cache',
        }),
      }),
    );
    expect(result).toStrictEqual({
      status: 'updated',
      etag: '"v1"',
      data: VALID_ENVELOPE.data,
    });
  });

  it('returns not-modified on HTTP 304 and reads uppercase ETag header when present', async () => {
    const fetchFn = vi.fn(async (): Promise<ProbeResponse> => ({
      status: 304,
      headers: createExactHeaderMap({ ETag: '"v2"' }),
      json: async (): Promise<unknown> => {
        throw new Error('should not parse body on 304');
      },
    }));

    const result = await fetchRemoteEndpointMap({
      url: 'https://bootstrap.din.dev/v1/config/endpoint-map/china',
      etag: '"v1"',
      fetchFn,
    });

    expect(result).toStrictEqual({
      status: 'not-modified',
      etag: '"v2"',
    });
  });

  it('falls back to request ETag on HTTP 304 when response omits ETag', async () => {
    const fetchFn = vi.fn(async (): Promise<ProbeResponse> => ({
      status: 304,
      headers: createEtagHeaders(null),
      json: async (): Promise<unknown> => {
        throw new Error('should not parse body on 304');
      },
    }));

    const result = await fetchRemoteEndpointMap({
      url: 'https://bootstrap.din.dev/v1/config/endpoint-map/china',
      etag: '"v1"',
      fetchFn,
    });

    expect(result).toStrictEqual({
      status: 'not-modified',
      etag: '"v1"',
    });
  });

  it('returns error on non-200 HTTP status', async () => {
    const fetchFn = vi.fn(async (): Promise<ProbeResponse> => ({
      status: 503,
      json: async (): Promise<unknown> => ({}),
    }));

    const result = await fetchRemoteEndpointMap({
      url: 'https://bootstrap.din.dev/v1/config/endpoint-map/china',
      fetchFn,
    });

    expect(result).toMatchObject({
      status: 'error',
      error: expect.objectContaining({
        message: expect.stringContaining('HTTP 503'),
      }),
    });
  });

  it('returns error on invalid response payload', async () => {
    const fetchFn = vi.fn(async (): Promise<ProbeResponse> => ({
      status: 200,
      json: async (): Promise<unknown> => ({ invalid: true }),
    }));

    const result = await fetchRemoteEndpointMap({
      url: 'https://bootstrap.din.dev/v1/config/endpoint-map/china',
      fetchFn,
    });

    expect(result.status).toBe('error');
  });

  it('aborts and returns error on timeout', async () => {
    const fetchFn = vi.fn(
      async (
        _url: string,
        init: { signal: AbortSignal },
      ): Promise<ProbeResponse> =>
        await new Promise<ProbeResponse>((_resolve, reject) => {
          init.signal.addEventListener('abort', () =>
            reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
          );
        }),
    );

    const pending = fetchRemoteEndpointMap({
      url: 'https://bootstrap.din.dev/v1/config/endpoint-map/china',
      timeoutMs: 1000,
      fetchFn,
    });

    vi.advanceTimersByTime(1000);
    const result = await pending;

    expect(result).toMatchObject({
      status: 'error',
      error: expect.objectContaining({
        message: expect.stringContaining('timed out'),
      }),
    });
  });

  it('wraps non-Error rejections into an error result', async () => {
    const fetchFn = vi.fn(async (): Promise<ProbeResponse> => {
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
      return await Promise.reject('raw-network-failure');
    });

    const result = await fetchRemoteEndpointMap({
      url: 'https://bootstrap.din.dev/v1/config/endpoint-map/china',
      fetchFn,
    });

    expect(result).toMatchObject({
      status: 'error',
      error: expect.objectContaining({
        message: 'raw-network-failure',
      }),
    });
  });
});
