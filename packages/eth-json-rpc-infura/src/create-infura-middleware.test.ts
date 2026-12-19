import { JsonRpcEngine } from '@metamask/json-rpc-engine';
import type { Json } from '@metamask/type-utils';
import type {
  JsonRpcParams,
  JsonRpcRequest,
  JsonRpcResponse,
} from '@metamask/utils';
import { describe, expect, it, vi } from 'vitest';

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

describe('createInfuraMiddleware (given an RPC endpoint)', () => {
  const request = {
    id: 1,
    jsonrpc: '2.0' as const,
    method: 'eth_chainId',
  };

  /**
   * Builds an engine with the legacy Infura middleware.
   * @param maxAttempts - The maximum number of attempts.
   * @returns The configured engine.
   */
  function makeEngine(maxAttempts = 2) {
    const engine = new JsonRpcEngine();
    engine.push(createInfuraMiddleware({ projectId: 'test', maxAttempts }));
    return engine;
  }

  it.each([
    [401, -32603, 'upstream failure'],
    [405, -32601, 'The method does not exist / is not available.'],
    [429, -32603, 'Request is being rate limited.'],
    [500, -32603, 'upstream failure'],
  ])(
    'preserves HTTP %i on a non-retried response',
    async (status, code, message) => {
      const fetch = vi
        .fn()
        .mockResolvedValue(new Response('upstream failure', { status }));
      vi.stubGlobal('fetch', fetch);

      const result = await makeEngine().handle(request);

      const serialized: unknown = JSON.parse(JSON.stringify(result));
      expect(serialized).toMatchObject({
        error: { code, message, data: { httpStatus: status } },
      });
      expect(serialized).toHaveProperty('error.data', {
        httpStatus: status,
        cause: null,
      });
      expect(fetch).toHaveBeenCalledTimes(1);
    },
  );

  it.each([
    [503, 504],
    [504, 503],
  ])(
    'preserves the final HTTP status after retrying %i then %i',
    async (first, last) => {
      vi.useFakeTimers();
      try {
        const fetch = vi
          .fn()
          .mockResolvedValueOnce(new Response('', { status: first }))
          .mockResolvedValueOnce(new Response('', { status: last }));
        vi.stubGlobal('fetch', fetch);

        const pending = makeEngine().handle(request);
        await vi.runAllTimersAsync();
        const result = await pending;

        if (!result || !('error' in result)) {
          throw new Error('Expected a JSON-RPC error');
        }
        expect(result).toMatchObject({
          error: {
            code: -32603,
            message: expect.stringContaining(
              'All retries exhausted.',
            ) as string,
            data: {
              httpStatus: last,
              cause: { message: result.error.message },
            },
          },
        });
        expect(result.error.message).toContain('Gateway timeout');
        expect(result.error.message).not.toContain('httpStatus');
        expect(fetch).toHaveBeenCalledTimes(2);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it('does not add an HTTP status to a transport error', async () => {
    const fetch = vi.fn().mockRejectedValue(new Error('ECONNRESET'));
    vi.stubGlobal('fetch', fetch);

    const result = await makeEngine(1).handle(request);

    expect(result).toMatchObject({
      error: {
        code: -32603,
        message: expect.stringContaining('All retries exhausted.') as string,
      },
    });
    expect(result).not.toHaveProperty('error.data.httpStatus');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['HTTP failure then transport failure', true, undefined, 'ECONNRESET'],
    ['transport failure then HTTP failure', false, 503, 'Gateway timeout'],
  ])(
    'reports a status only for the final attempt: %s',
    async (_label, httpFirst, status, message) => {
      vi.useFakeTimers();
      try {
        const fetch = vi.fn();
        const response = new Response('', { status: 503 });
        const error = new Error('ECONNRESET');
        if (httpFirst) {
          fetch.mockResolvedValueOnce(response).mockRejectedValueOnce(error);
        } else {
          fetch.mockRejectedValueOnce(error).mockResolvedValueOnce(response);
        }
        vi.stubGlobal('fetch', fetch);

        const pending = makeEngine().handle(request);
        await vi.runAllTimersAsync();
        const result = await pending;

        expect(result).toMatchObject({
          error: {
            code: -32603,
            message: expect.stringContaining(message) as string,
          },
        });
        if (status === undefined) {
          expect(result).not.toHaveProperty('error.data.httpStatus');
        } else {
          expect(result).toHaveProperty('error.data.httpStatus', status);
        }
        expect(fetch).toHaveBeenCalledTimes(2);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it('passes through a JSON-RPC error returned in an HTTP 200 response', async () => {
    const error = { code: -32000, message: 'RPC error', data: { detail: 1 } };
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          Response.json({ id: request.id, jsonrpc: request.jsonrpc, error }),
        ),
    );

    expect(await makeEngine().handle(request)).toStrictEqual({
      id: request.id,
      jsonrpc: request.jsonrpc,
      error,
    });
  });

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
