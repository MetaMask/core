import { JsonRpcEngine } from '@metamask/json-rpc-engine';
import type { Json } from '@metamask/type-utils';
import type {
  JsonRpcParams,
  JsonRpcRequest,
  JsonRpcResponse,
} from '@metamask/utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createInfuraMiddleware } from './create-infura-middleware.js';
import type { AbstractRpcServiceLike } from './types.js';

describe('createInfuraMiddleware (given an RPC service)', () => {
  it('calls the RPC service with the correct request headers and body when no `source` option given', async () => {
    const rpcService = buildRpcService();
    const requestSpy = vi.spyOn(rpcService, 'request');
    const middleware = createInfuraMiddleware({
      rpcService,
    });

    const engine = new JsonRpcEngine();
    engine.push(middleware);
    await engine.handle({
      id: 1,
      jsonrpc: '2.0',
      method: 'eth_chainId',
      params: [],
    });

    expect(requestSpy).toHaveBeenCalledWith(
      {
        id: 1,
        jsonrpc: '2.0',
        method: 'eth_chainId',
        params: [],
      },
      {
        headers: {},
      },
    );
  });

  it('includes the `origin` from the given request in the request headers under the given `source`', async () => {
    const rpcService = buildRpcService();
    const requestSpy = vi.spyOn(rpcService, 'request');
    const middleware = createInfuraMiddleware({
      rpcService,
      options: {
        source: 'metamask',
      },
    });

    const engine = new JsonRpcEngine();
    engine.push(middleware);
    const request = {
      id: 1,
      jsonrpc: '2.0' as const,
      method: 'eth_chainId',
      params: [],
    };
    // @ts-expect-error This isn't a "proper" request as it includes `origin`,
    // but that's intentional.
    // oxlint-disable-next-line typescript/await-thenable
    await engine.handle({ ...request, origin: 'somedapp.com' });

    expect(requestSpy).toHaveBeenCalledWith(
      {
        id: 1,
        jsonrpc: '2.0',
        method: 'eth_chainId',
        params: [],
      },
      {
        headers: {
          'Infura-Source': 'metamask/somedapp.com',
        },
      },
    );
  });

  it('includes provided extra request headers in the request, not allowing Infura-Source to be overwritten', async () => {
    const rpcService = buildRpcService();
    const requestSpy = vi.spyOn(rpcService, 'request');
    const middleware = createInfuraMiddleware({
      rpcService,
      options: {
        source: 'metamask',
        headers: {
          'X-Foo': 'Bar',
          'X-Baz': 'Qux',
          'Infura-Source': 'whatever',
        },
      },
    });

    const engine = new JsonRpcEngine();
    engine.push(middleware);
    const request = {
      id: 1,
      jsonrpc: '2.0' as const,
      method: 'eth_chainId',
      params: [],
    };
    // @ts-expect-error This isn't a "proper" request as it includes `origin`,
    // but that's intentional.
    // oxlint-disable-next-line typescript/await-thenable
    await engine.handle({ ...request, origin: 'somedapp.com' });

    expect(requestSpy).toHaveBeenCalledWith(
      {
        id: 1,
        jsonrpc: '2.0',
        method: 'eth_chainId',
        params: [],
      },
      {
        headers: {
          'X-Foo': 'Bar',
          'X-Baz': 'Qux',
          'Infura-Source': 'metamask/somedapp.com',
        },
      },
    );
  });

  describe('if the response from the service does not contain an `error` field', () => {
    it('returns a successful JSON-RPC response containing the value of the `result` field', async () => {
      const rpcService = buildRpcService();
      vi.spyOn(rpcService, 'request').mockResolvedValue({
        id: 1,
        jsonrpc: '2.0',
        result: 'the result',
      });
      const middleware = createInfuraMiddleware({
        rpcService,
      });

      const engine = new JsonRpcEngine();
      engine.push(middleware);
      const result = await engine.handle({
        id: 1,
        jsonrpc: '2.0',
        method: 'eth_chainId',
        params: [],
      });

      expect(result).toStrictEqual({
        id: 1,
        jsonrpc: '2.0',
        result: 'the result',
        error: undefined,
      });
    });
  });

  describe('if the response from the service contains an `error` field with a standard JSON-RPC error object', () => {
    it('returns an unsuccessful JSON-RPC response containing the error', async () => {
      const rpcService = buildRpcService();
      vi.spyOn(rpcService, 'request').mockResolvedValue({
        id: 1,
        jsonrpc: '2.0',
        error: {
          code: -1000,
          message: 'oops',
        },
      });
      const middleware = createInfuraMiddleware({
        rpcService,
      });

      const engine = new JsonRpcEngine();
      engine.push(middleware);
      const result = await engine.handle({
        id: 1,
        jsonrpc: '2.0',
        method: 'eth_chainId',
        params: [],
      });

      expect(result).toStrictEqual({
        id: 1,
        jsonrpc: '2.0',
        error: {
          code: -1000,
          message: 'oops',
        },
      });
    });
  });

  describe('if the response from the service contains an `error` field with a non-standard JSON-RPC error object', () => {
    it('returns an unsuccessful JSON-RPC response containing the error, wrapped in an "internal" error (but preserving the original message)', async () => {
      const rpcService = buildRpcService();
      vi.spyOn(rpcService, 'request').mockResolvedValue({
        id: 1,
        jsonrpc: '2.0',
        error: {
          code: -32000,
          data: {
            foo: 'bar',
          },
          message: 'VM Exception while processing transaction: revert',
          // @ts-expect-error The `name` property is not strictly part of the
          // JSON-RPC error object.
          name: 'RuntimeError',
          stack:
            'RuntimeError: VM Exception while processing transaction: revert at exactimate (/Users/elliot/code/metamask/metamask-mobile/node_modules/ganache/dist/node/webpack:/Ganache/ethereum/ethereum/lib/src/helpers/gas-estimator.js:257:23)',
        },
      });
      const middleware = createInfuraMiddleware({
        rpcService,
      });

      const engine = new JsonRpcEngine();
      engine.push(middleware);
      const result = await engine.handle({
        id: 1,
        jsonrpc: '2.0',
        method: 'eth_chainId',
        params: [],
      });

      expect(result).toStrictEqual({
        id: 1,
        jsonrpc: '2.0',
        error: {
          code: -32603,
          message: 'VM Exception while processing transaction: revert',
          data: {
            cause: {
              code: -32000,
              data: {
                foo: 'bar',
              },
              message: 'VM Exception while processing transaction: revert',
              name: 'RuntimeError',
              stack:
                'RuntimeError: VM Exception while processing transaction: revert at exactimate (/Users/elliot/code/metamask/metamask-mobile/node_modules/ganache/dist/node/webpack:/Ganache/ethereum/ethereum/lib/src/helpers/gas-estimator.js:257:23)',
            },
          },
        },
      });
    });
  });

  describe('if the request to the service throws', () => {
    it('returns an unsuccessful JSON-RPC response containing the error', async () => {
      const rpcService = buildRpcService();
      vi.spyOn(rpcService, 'request').mockRejectedValue(new Error('oops'));
      const middleware = createInfuraMiddleware({
        rpcService,
      });

      const engine = new JsonRpcEngine();
      engine.push(middleware);
      const result = await engine.handle({
        id: 1,
        jsonrpc: '2.0',
        method: 'eth_chainId',
        params: [],
      });

      expect(result).toMatchObject({
        id: 1,
        jsonrpc: '2.0',
        error: {
          code: -32603,
          data: {
            cause: {
              message: 'oops',
              stack: expect.stringContaining('Error: oops') as string,
            },
          },
        },
      });
    });
  });
});

describe('createInfuraMiddleware retry timing', () => {
  const start = new Date('2026-01-01T00:00:00Z');

  afterEach(() => {
    vi.useRealTimers();
  });

  function request(
    status: number,
    retryAfter?: string,
    maxAttempts = 2,
  ): {
    fetchMock: typeof fetch;
    response: Promise<JsonRpcResponse<Json>>;
  } {
    vi.useFakeTimers();
    vi.setSystemTime(start);
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response('', {
          status,
          headers:
            retryAfter === undefined ? {} : { 'Retry-After': retryAfter },
        }),
      )
      .mockResolvedValueOnce(Response.json({ result: '0x1' }));
    vi.stubGlobal('fetch', fetchMock);
    const engine = new JsonRpcEngine();
    engine.push(createInfuraMiddleware({ projectId: 'test', maxAttempts }));

    const response = engine.handle({
      id: 1,
      jsonrpc: '2.0',
      method: 'eth_chainId',
      params: [],
    });
    return { fetchMock, response };
  }

  it.each([
    [503, '3', 3000],
    [504, 'Thu, 01 Jan 2026 00:00:05 GMT', 5000],
    [503, 'Thursday, 01-Jan-26 00:00:05 GMT', 5000],
    [503, 'Thu Jan  1 00:00:05 2026', 5000],
    [429, '30', 30000],
    [503, undefined, 1000],
    [503, '-1', 1000],
    [504, '1.5', 1000],
    [503, 'not a date', 1000],
  ] as const)(
    'retries HTTP %i with Retry-After %s after %i ms',
    async (status, header, delay) => {
      const { fetchMock, response } = request(status, header);
      await vi.advanceTimersByTimeAsync(delay - 1);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(await response).toMatchObject({ result: '0x1' });
    },
  );

  it.each(['0', 'Wed, 31 Dec 2025 23:59:59 GMT'])(
    'retries immediately when Retry-After is %s',
    async (header) => {
      const { fetchMock, response } = request(503, header);
      await vi.advanceTimersByTimeAsync(0);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(await response).toMatchObject({ result: '0x1' });
    },
  );

  it('fails without retrying early when the requested delay exceeds the limit', async () => {
    const { fetchMock, response } = request(503, '31');
    await vi.runAllTimersAsync();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await response).toMatchObject({
      error: { message: expect.stringContaining('30 seconds') },
    });
  });

  it.each([
    [429, undefined],
    [429, 'invalid'],
    [429, 'later 5'],
    [429, 'Mon 1'],
    [405, '5'],
  ] as const)(
    'does not retry HTTP %i with Retry-After %s',
    async (status, header) => {
      const { fetchMock, response } = request(status, header);
      await vi.runAllTimersAsync();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(await response).toHaveProperty('error');
    },
  );

  it('does not wait or make an extra attempt after exhausting maxAttempts', async () => {
    const { fetchMock, response } = request(503, '10', 1);
    await vi.runAllTimersAsync();
    expect(Date.now()).toBe(start.getTime());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await response).toHaveProperty('error');
  });
});

describe('createInfuraMiddleware (given an RPC endpoint)', () => {
  it('throws when an empty set of options is given', () => {
    expect(() =>
      // @ts-expect-error Intentionally passing invalid options.
      createInfuraMiddleware({}),
    ).toThrow(/Invalid value for 'projectId'/u);
  });

  it('throws when the projectId is null', () => {
    expect(() =>
      createInfuraMiddleware({
        // @ts-expect-error Intentionally passing invalid options.
        projectId: null,
      }),
    ).toThrow(/Invalid value for 'projectId'/u);
  });

  it('throws when the projectId is undefined', () => {
    expect(() =>
      createInfuraMiddleware({
        // @ts-expect-error Intentionally passing invalid options.
        projectId: undefined,
      }),
    ).toThrow(/Invalid value for 'projectId'/u);
  });

  it('throws when the projectId is an empty string', () => {
    expect(() => createInfuraMiddleware({ projectId: '' })).toThrow(
      /Invalid value for 'projectId'/u,
    );
  });

  it('throws when the projectId is not a string', () => {
    expect(() =>
      createInfuraMiddleware({
        // @ts-expect-error Intentionally passing invalid options.
        projectId: 42,
      }),
    ).toThrow(/Invalid value for 'projectId'/u);
  });

  it('throws when headers is null', () => {
    expect(() =>
      // @ts-expect-error Intentionally passing invalid options.
      createInfuraMiddleware({ projectId: 'foo', headers: null }),
    ).toThrow(/Invalid value for 'headers'/u);
  });

  it('throws when headers is an empty string', () => {
    expect(() =>
      // @ts-expect-error Intentionally passing invalid options.
      createInfuraMiddleware({ projectId: 'foo', headers: '' }),
    ).toThrow(/Invalid value for 'headers'/u);
  });

  it('throws when headers is not an object', () => {
    expect(() =>
      // @ts-expect-error Intentionally passing invalid options.
      createInfuraMiddleware({ projectId: 'foo', headers: 42 }),
    ).toThrow(/Invalid value for 'headers'/u);
  });
});

/**
 * Constructs a fake RPC service for use as a failover in tests.
 * @returns The fake failover service.
 */
function buildRpcService(): AbstractRpcServiceLike {
  return {
    async request<Params extends JsonRpcParams, Result extends Json>(
      jsonRpcRequest: JsonRpcRequest<Params>,
      _fetchOptions?: RequestInit,
    ): Promise<JsonRpcResponse<Result | null>> {
      return {
        id: jsonRpcRequest.id,
        jsonrpc: jsonRpcRequest.jsonrpc,
        result: 'ok' as Result,
      };
    },
  };
}
