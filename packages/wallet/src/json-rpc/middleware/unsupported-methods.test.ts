import { jsonrpc2 } from '@metamask/utils';
import type { JsonRpcRequest, PendingJsonRpcResponse } from '@metamask/utils';
import { describe, it, expect, vi } from 'vitest';

import {
  createUnsupportedMethodMiddleware,
  UNSUPPORTED_RPC_METHODS,
} from './unsupported-methods.js';

describe('createUnsupportedMethodMiddleware', () => {
  const getMockRequest = (method: string): JsonRpcRequest => ({
    jsonrpc: jsonrpc2,
    id: 1,
    method,
  });
  const getMockResponse = (): PendingJsonRpcResponse<null> => ({
    jsonrpc: jsonrpc2,
    id: 'foo',
  });

  it('forwards requests whose methods are not on the list of unsupported methods', () => {
    const middleware = createUnsupportedMethodMiddleware();
    const nextMock = vi.fn();
    const endMock = vi.fn();

    middleware(getMockRequest('foo'), getMockResponse(), nextMock, endMock);

    expect(nextMock).toHaveBeenCalledTimes(1);
    expect(endMock).not.toHaveBeenCalled();
  });

  it.each([...UNSUPPORTED_RPC_METHODS.keys()])(
    'ends requests for methods that are on the list of unsupported methods: %s',
    (method) => {
      const middleware = createUnsupportedMethodMiddleware();
      const nextMock = vi.fn();
      const endMock = vi.fn();

      const response = getMockResponse();
      middleware(getMockRequest(method), response, nextMock, endMock);

      expect('result' in response).toBe(false);
      expect(nextMock).not.toHaveBeenCalled();
      expect(endMock).toHaveBeenCalledTimes(1);
    },
  );
});
