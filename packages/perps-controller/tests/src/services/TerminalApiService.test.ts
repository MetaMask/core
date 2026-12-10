import { ConstantBackoff } from '@metamask/base-data-service';
import { HttpError } from '@metamask/controller-utils';
import { Messenger, MOCK_ANY_NAMESPACE } from '@metamask/messenger';
import type {
  MessengerActions,
  MessengerEvents,
  MockAnyNamespace,
} from '@metamask/messenger';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TERMINAL_API_CONFIG } from '../../../src/constants/perpsConfig.js';
import {
  TERMINAL_GLOBAL_SNAPSHOT_MAX_PAYLOAD_BYTES,
  TerminalApiService,
} from '../../../src/services/TerminalApiService.js';
import type { TerminalApiServiceMessenger } from '../../../src/services/TerminalApiService.js';

const MARKETS_URL = 'https://terminal.example.com/markets';
const SNAPSHOT_URL =
  'https://terminal.example.com/snapshot?provider=hyperliquid';
const ITEMS = [{ symbol: 'BTC' }, { symbol: 'ETH', maxLeverage: 25 }];

type RootMessenger = Messenger<
  MockAnyNamespace,
  MessengerActions<TerminalApiServiceMessenger>,
  MessengerEvents<TerminalApiServiceMessenger>
>;

const response = ({
  status = 200,
  body = '',
  headers = {},
}: {
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
} = {}): Response =>
  ({
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? 'OK' : 'Server Error',
    headers: { get: (name: string) => headers[name] ?? null },
    json: async () => body,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  }) as unknown as Response;

describe('TerminalApiService', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  describe('fetchMarkets', () => {
    it('requests the url with a GET and returns the items', async () => {
      const fetchMock = vi.fn().mockResolvedValue(response({ body: ITEMS }));
      const { rootMessenger } = getService(fetchMock);

      const items = await rootMessenger.call(
        'TerminalApiService:fetchMarkets',
        MARKETS_URL,
      );

      expect(items).toStrictEqual(ITEMS);
      expect(fetchMock).toHaveBeenCalledWith(MARKETS_URL, {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
        signal: expect.any(AbortSignal),
      });
    });

    it('serves repeated calls from the cache', async () => {
      const fetchMock = vi.fn().mockResolvedValue(response({ body: ITEMS }));
      const { service } = getService(fetchMock);

      await service.fetchMarkets(MARKETS_URL);
      await service.fetchMarkets(MARKETS_URL);

      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('shares one request between calls made at the same time', async () => {
      const fetchMock = vi.fn().mockResolvedValue(response({ body: ITEMS }));
      const { service } = getService(fetchMock);

      await Promise.all([
        service.fetchMarkets(MARKETS_URL),
        service.fetchMarkets(MARKETS_URL),
      ]);

      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('requests again once the TTL has passed', async () => {
      vi.useFakeTimers();
      const fetchMock = vi.fn().mockResolvedValue(response({ body: ITEMS }));
      const { service } = getService(fetchMock);

      await service.fetchMarkets(MARKETS_URL);
      vi.advanceTimersByTime(TERMINAL_API_CONFIG.CacheTtlMs + 1);
      await service.fetchMarkets(MARKETS_URL);

      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('requests again after the queries are invalidated', async () => {
      const fetchMock = vi.fn().mockResolvedValue(response({ body: ITEMS }));
      const { service, rootMessenger } = getService(fetchMock);

      await service.fetchMarkets(MARKETS_URL);
      await rootMessenger.call('TerminalApiService:invalidateQueries');
      await service.fetchMarkets(MARKETS_URL);

      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('throws an HttpError on a non-2xx response', async () => {
      const { service } = getService(
        vi.fn().mockResolvedValue(response({ status: 500 })),
      );

      await expect(service.fetchMarkets(MARKETS_URL)).rejects.toThrow(
        new HttpError(500, 'Terminal API returned 500: Server Error'),
      );
    });

    it('throws when the body is not an array', async () => {
      const { service } = getService(
        vi.fn().mockResolvedValue(response({ body: { symbol: 'BTC' } })),
      );

      await expect(service.fetchMarkets(MARKETS_URL)).rejects.toThrow(
        'Terminal API returned non-array body: object',
      );
    });

    it('aborts when the request times out', async () => {
      vi.useFakeTimers();
      const { service } = getService(stalledFetch());

      const settled = service
        .fetchMarkets(MARKETS_URL)
        .catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(TERMINAL_API_CONFIG.FetchTimeoutMs);

      expect(await settled).toStrictEqual(
        new Error('Terminal API fetch timed out'),
      );
    });

    it('does not retry by default', async () => {
      const fetchMock = vi.fn().mockResolvedValue(response({ status: 500 }));
      const { service } = getService(fetchMock, undefined);

      await expect(service.fetchMarkets(MARKETS_URL)).rejects.toThrow(
        'Terminal API returned 500',
      );
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('retries when the client sets maxRetries', async () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(response({ status: 500 }))
        .mockResolvedValueOnce(response({ body: ITEMS }));
      const { service } = getService(fetchMock, { maxRetries: 1 });

      expect(await service.fetchMarkets(MARKETS_URL)).toStrictEqual(ITEMS);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('opens the circuit after repeated failures', async () => {
      const fetchMock = vi.fn().mockResolvedValue(response({ status: 500 }));
      const { service } = getService(fetchMock, { maxConsecutiveFailures: 2 });

      await expect(service.fetchMarkets(MARKETS_URL)).rejects.toThrow('500');
      await expect(service.fetchMarkets(MARKETS_URL)).rejects.toThrow('500');
      await expect(service.fetchMarkets(MARKETS_URL)).rejects.toThrow(
        /circuit/iu,
      );
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
  });

  describe('fetchGlobalSnapshot', () => {
    const SNAPSHOT = { schemaVersion: 4, markets: [] };

    it('requests the url with a GET and returns the parsed body', async () => {
      const fetchMock = vi.fn().mockResolvedValue(response({ body: SNAPSHOT }));
      const { rootMessenger } = getService(fetchMock);

      const snapshot = await rootMessenger.call(
        'TerminalApiService:fetchGlobalSnapshot',
        SNAPSHOT_URL,
      );

      expect(snapshot).toStrictEqual(SNAPSHOT);
      expect(fetchMock).toHaveBeenCalledWith(SNAPSHOT_URL, {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
        signal: expect.any(AbortSignal),
      });
    });

    it('does not keep the response between calls', async () => {
      const fetchMock = vi.fn().mockResolvedValue(response({ body: SNAPSHOT }));
      const { service } = getService(fetchMock);

      await service.fetchGlobalSnapshot(SNAPSHOT_URL);
      await service.fetchGlobalSnapshot(SNAPSHOT_URL);

      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('shares one request between calls made at the same time', async () => {
      const fetchMock = vi.fn().mockResolvedValue(response({ body: SNAPSHOT }));
      const { service } = getService(fetchMock);

      await Promise.all([
        service.fetchGlobalSnapshot(SNAPSHOT_URL),
        service.fetchGlobalSnapshot(SNAPSHOT_URL),
      ]);

      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('does not share a request across cache generations', async () => {
      const fetchMock = vi.fn().mockResolvedValue(response({ body: SNAPSHOT }));
      const { service } = getService(fetchMock);

      await Promise.all([
        service.fetchGlobalSnapshot(SNAPSHOT_URL, 0),
        service.fetchGlobalSnapshot(SNAPSHOT_URL, 1),
      ]);

      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('throws an HttpError on a non-2xx response', async () => {
      const { service } = getService(
        vi.fn().mockResolvedValue(response({ status: 503 })),
      );

      await expect(service.fetchGlobalSnapshot(SNAPSHOT_URL)).rejects.toThrow(
        new HttpError(
          503,
          'Terminal global snapshot returned 503: Server Error',
        ),
      );
    });

    it('rejects a declared content length over 1 MiB without reading the body', async () => {
      const textSpy = vi.fn();
      const { service } = getService(
        vi.fn().mockResolvedValue({
          ...response({
            headers: {
              'content-length': String(
                TERMINAL_GLOBAL_SNAPSHOT_MAX_PAYLOAD_BYTES + 1,
              ),
            },
          }),
          text: textSpy,
        }),
      );

      await expect(service.fetchGlobalSnapshot(SNAPSHOT_URL)).rejects.toThrow(
        'Terminal global snapshot payload exceeds 1 MiB',
      );
      expect(textSpy).not.toHaveBeenCalled();
    });

    it('rejects a body over 1 MiB when no content length is declared', async () => {
      const { service } = getService(
        vi.fn().mockResolvedValue(
          response({
            body: 'x'.repeat(TERMINAL_GLOBAL_SNAPSHOT_MAX_PAYLOAD_BYTES + 1),
          }),
        ),
      );

      await expect(service.fetchGlobalSnapshot(SNAPSHOT_URL)).rejects.toThrow(
        'Terminal global snapshot payload exceeds 1 MiB',
      );
    });

    it('throws when the body is not JSON', async () => {
      const { service } = getService(
        vi.fn().mockResolvedValue(response({ body: 'not json' })),
      );

      await expect(service.fetchGlobalSnapshot(SNAPSHOT_URL)).rejects.toThrow(
        'Terminal global snapshot returned invalid JSON',
      );
    });

    it('aborts when the request times out', async () => {
      vi.useFakeTimers();
      const { service } = getService(stalledFetch());

      const settled = service
        .fetchGlobalSnapshot(SNAPSHOT_URL)
        .catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(TERMINAL_API_CONFIG.FetchTimeoutMs);

      expect(await settled).toStrictEqual(
        new Error('Terminal global snapshot timed out'),
      );
    });
  });
});

/**
 * A `fetch` that never resolves and rejects when its signal aborts.
 *
 * @returns The `fetch` stand-in.
 */
function stalledFetch(): typeof fetch {
  return async (_url, init) =>
    await new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () =>
        reject(
          init.signal?.reason instanceof Error
            ? init.signal.reason
            : new Error('aborted'),
        ),
      );
    });
}

/**
 * Builds the service with a stubbed `fetch`.
 *
 * @param fetchMock - The `fetch` stand-in.
 * @param policyOptions - Policy overrides.
 * @returns The service and the root messenger.
 */
function getService(
  fetchMock: typeof fetch,
  policyOptions?: Record<string, unknown>,
): { service: TerminalApiService; rootMessenger: RootMessenger } {
  const rootMessenger: RootMessenger = new Messenger({
    namespace: MOCK_ANY_NAMESPACE,
  });
  const serviceMessenger = new Messenger({
    namespace: 'TerminalApiService',
    parent: rootMessenger,
  }) as unknown as TerminalApiServiceMessenger;
  const service = new TerminalApiService({
    messenger: serviceMessenger,
    fetch: fetchMock,
    ...(policyOptions && {
      policyOptions: { backoff: new ConstantBackoff(0), ...policyOptions },
    }),
  });
  return { service, rootMessenger };
}
