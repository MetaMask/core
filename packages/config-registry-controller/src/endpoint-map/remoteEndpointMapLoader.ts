import { DEFAULT_REMOTE_FETCH_TIMEOUT_MS } from './constants.js';
import { extractRemoteEndpointMapData } from './parseRemoteEndpointMap.js';
import type { RemoteEndpointMapData } from './types.js';

/** Minimal fetch response interface required to load a remote endpoint map. */
export type RemoteFetchResponse = {
  status: number;
  json: () => Promise<unknown>;
  headers?: {
    get: (name: string) => string | null;
  };
};

/** Options for {@link fetchRemoteEndpointMap}. */
export type FetchRemoteEndpointMapOptions = {
  /** Full HTTPS URL for the regional endpoint map config. */
  url: string;
  /** Optional ETag from a previous successful fetch (sent as `If-None-Match`). */
  etag?: string | null;
  /** Timeout in ms. Defaults to {@link DEFAULT_REMOTE_FETCH_TIMEOUT_MS}. */
  timeoutMs?: number;
  /** Raw fetch implementation (must bypass the endpoint-map gate). */
  fetchFn: (
    url: string,
    init: { signal: AbortSignal; headers: Record<string, string> },
  ) => Promise<RemoteFetchResponse>;
};

/** Result of {@link fetchRemoteEndpointMap}. */
export type FetchRemoteEndpointMapResult =
  | {
      status: 'not-modified';
      etag: string | null;
    }
  | {
      status: 'updated';
      etag: string | null;
      data: RemoteEndpointMapData;
    }
  | {
      status: 'error';
      error: Error;
    };

/**
 * Fetches a regional endpoint-map JSON artifact from the Client Config API (or
 * China bootstrap host) with conditional ETag caching and a bounded timeout.
 *
 * Never rejects; network, timeout, HTTP, and schema errors are returned as
 * `{ status: 'error', error }`.
 *
 * @param options - URL, ETag, timeout, and fetch implementation.
 * @returns Outcome of the remote fetch.
 */
export async function fetchRemoteEndpointMap(
  options: FetchRemoteEndpointMapOptions,
): Promise<FetchRemoteEndpointMapResult> {
  const {
    url,
    etag = null,
    timeoutMs = DEFAULT_REMOTE_FETCH_TIMEOUT_MS,
    fetchFn,
  } = options;

  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const headers: Record<string, string> = {
    accept: 'application/json',
    'cache-control': 'no-cache',
  };
  if (etag) {
    headers['if-none-match'] = etag;
  }

  const timeout = new Promise<FetchRemoteEndpointMapResult>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve({
        status: 'error',
        error: new Error(
          `Remote endpoint map fetch timed out after ${timeoutMs}ms`,
        ),
      });
    }, timeoutMs);
  });

  const request = (async (): Promise<FetchRemoteEndpointMapResult> => {
    try {
      const response = await fetchFn(url, {
        signal: controller.signal,
        headers,
      });

      const responseEtag =
        response.headers?.get('etag') ?? response.headers?.get('ETag') ?? null;

      if (response.status === 304) {
        return {
          status: 'not-modified',
          etag: responseEtag ?? etag,
        };
      }

      if (response.status !== 200) {
        return {
          status: 'error',
          error: new Error(
            `Remote endpoint map fetch returned HTTP ${response.status}`,
          ),
        };
      }

      const rawJson: unknown = await response.json();
      const data = extractRemoteEndpointMapData(rawJson);
      if (!data) {
        return {
          status: 'error',
          error: new Error('Remote endpoint map response failed validation'),
        };
      }

      return {
        status: 'updated',
        etag: responseEtag,
        data,
      };
    } catch (error) {
      return {
        status: 'error',
        error: error instanceof Error ? error : new Error(String(error)),
      };
    }
  })();

  try {
    return await Promise.race([request, timeout]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}
