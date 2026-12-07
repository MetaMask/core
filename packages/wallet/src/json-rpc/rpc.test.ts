import { JsonRpcEngine } from '@metamask/json-rpc-engine';
import ObjectMultiplex from '@metamask/object-multiplex';
import { SubjectType } from '@metamask/permission-controller';
import { assertIsJsonRpcSuccess } from '@metamask/utils';
import type { Json, JsonRpcRequest, JsonRpcResponse } from '@metamask/utils';
import type { Duplex } from 'readable-stream';
import { pipeline } from 'readable-stream';
import { describe, expect, it, vi } from 'vitest';

import { createStreamPair, setupWallet } from '../../tests/test-utils.js';
import type { Wallet } from '../Wallet.js';
import type { RpcOptions, WalletMiddleware } from './types.js';

const ORIGIN = 'https://example.com';

type RequestFunction = <Result extends Json = Json>(
  request: Pick<JsonRpcRequest, 'method' | 'params'>,
) => Promise<JsonRpcResponse<Result>>;

/**
 * Create a function that sends JSON-RPC requests over a channel and resolves
 * with the response. Request IDs start at 1 and increment for each request.
 *
 * @param channel - The channel to send requests over.
 * @returns The request function.
 */
function createRequestFunction(channel: Duplex): RequestFunction {
  let nextId = 1;

  return async <Result extends Json = Json>({
    method,
    params = [],
  }: Pick<JsonRpcRequest, 'method' | 'params'>) => {
    const response = new Promise<JsonRpcResponse<Result>>((resolve) =>
      channel.once('data', resolve),
    );
    channel.write({ jsonrpc: '2.0', id: nextId, method, params });
    nextId += 1;
    return await response;
  };
}

/**
 * Create a wallet and connect its JSON-RPC APIs to a stream pair. Permission
 * requests are approved as soon as they are created.
 *
 * @param rpcOptions - Options for customizing the JSON-RPC APIs of the
 * connection, such as injected middleware.
 * @returns The wallet, the wallet-side stream, the client-side EIP-1193 and
 * CAIP channels, and functions for making requests over each of them.
 */
async function connect(rpcOptions?: RpcOptions): Promise<{
  wallet: Wallet;
  walletStream: Duplex;
  eip1193Channel: Duplex;
  caipChannel: Duplex;
  requestEip1193: RequestFunction;
  requestCaip: RequestFunction;
}> {
  const wallet = await setupWallet({}, rpcOptions);
  await wallet.init();

  wallet.messenger.subscribe(
    'ApprovalController:stateChange',
    // oxlint-disable-next-line typescript/no-misused-promises
    async (state) => {
      for (const { id, requestData } of Object.values(state.pendingApprovals)) {
        await wallet.messenger.call('ApprovalController:acceptRequest', id, {
          metadata: requestData?.metadata,
          permissions: requestData?.permissions,
        });
      }
    },
  );

  const [clientStream, walletStream] = createStreamPair();

  wallet.connectProviderRpc({
    origin: ORIGIN,
    subjectType: SubjectType.Website,
    stream: walletStream,
  });

  const clientMux = new ObjectMultiplex();
  pipeline(clientStream, clientMux, clientStream, () => undefined);

  const eip1193Channel = clientMux.createStream('metamask-provider');
  const caipChannel = clientMux.createStream('metamask-multichain-provider');

  return {
    wallet,
    walletStream,
    eip1193Channel,
    caipChannel,
    requestEip1193: createRequestFunction(eip1193Channel),
    requestCaip: createRequestFunction(caipChannel),
  };
}

describe('connectProviderRpc', () => {
  it('responds to requests on the EIP-1193 channel', async () => {
    const { requestEip1193 } = await connect();

    expect(await requestEip1193({ method: 'eth_chainId' })).toStrictEqual({
      jsonrpc: '2.0',
      id: 1,
      result: expect.stringMatching(/^0x[0-9a-f]+$/u),
    });
  });

  it('responds to requests on the CAIP channel', async () => {
    const { requestCaip } = await connect();

    expect(await requestCaip({ method: 'wallet_getSession' })).toStrictEqual({
      jsonrpc: '2.0',
      id: 1,
      result: { sessionScopes: {}, sessionProperties: {} },
    });
  });

  describe('injected middleware', () => {
    /**
     * Create a middleware that responds to the given method, and passes on
     * all other requests.
     *
     * @param method - The method to respond to.
     * @param result - The result to respond with.
     * @returns The middleware.
     */
    function createRespondingMiddleware(
      method: string,
      result: string,
    ): WalletMiddleware {
      return ({ request, next }) =>
        request.method === method ? result : next();
    }

    it('calls `createMiddleware` for each API with the connection details', async () => {
      const createMiddleware = vi.fn().mockReturnValue({});

      await connect({ createMiddleware });

      expect(createMiddleware).toHaveBeenCalledTimes(2);
      expect(createMiddleware).toHaveBeenCalledWith({
        origin: ORIGIN,
        subjectType: SubjectType.Website,
        api: 'eip1193',
      });
      expect(createMiddleware).toHaveBeenCalledWith({
        origin: ORIGIN,
        subjectType: SubjectType.Website,
        api: 'caip',
      });
    });

    it('runs pre-permission middleware before the permission check', async () => {
      const { requestEip1193, requestCaip } = await connect({
        createMiddleware: () => ({
          prePermissions: [createRespondingMiddleware('test_method', 'pre')],
        }),
      });

      expect(await requestEip1193({ method: 'test_method' })).toStrictEqual({
        jsonrpc: '2.0',
        id: 1,
        result: 'pre',
      });
      expect(await requestCaip({ method: 'test_method' })).toStrictEqual({
        jsonrpc: '2.0',
        id: 1,
        result: 'pre',
      });
    });

    it('runs post-permission middleware for permitted requests', async () => {
      const { requestEip1193 } = await connect({
        createMiddleware: () => ({
          postPermissions: [createRespondingMiddleware('eth_chainId', 'post')],
        }),
      });

      expect(await requestEip1193({ method: 'eth_chainId' })).toStrictEqual({
        jsonrpc: '2.0',
        id: 1,
        result: 'post',
      });
    });

    it('does not run post-permission middleware for unpermitted requests', async () => {
      const middleware = vi.fn();
      const { requestEip1193 } = await connect({
        createMiddleware: () => ({ postPermissions: [middleware] }),
      });

      expect(await requestEip1193({ method: 'test_method' })).toStrictEqual({
        jsonrpc: '2.0',
        id: 1,
        error: expect.any(Object),
      });
      expect(middleware).not.toHaveBeenCalled();
    });
  });

  it('forwards subscription notifications on the EIP-1193 channel', async () => {
    const { wallet, eip1193Channel, requestEip1193 } = await connect();
    const { selectedNetworkClientId } = wallet.messenger.call(
      'NetworkController:getState',
    );
    const { provider, blockTracker } = wallet.messenger.call(
      'NetworkController:getNetworkClientById',
      selectedNetworkClientId,
    );

    const response = await requestEip1193<string>({
      method: 'eth_subscribe',
      params: ['newHeads'],
    });
    assertIsJsonRpcSuccess(response);

    const block = { number: '0x2', hash: '0xabc', parentHash: '0xdef' };
    vi.spyOn(provider.__target__, 'request').mockResolvedValue(block);

    const notification = new Promise((resolve) =>
      eip1193Channel.once('data', resolve),
    );
    blockTracker.emit('sync', { oldBlock: '0x1', newBlock: '0x2' });

    expect(await notification).toStrictEqual({
      jsonrpc: '2.0',
      method: 'eth_subscription',
      params: {
        subscription: response.result,
        result: expect.objectContaining({ number: '0x2' }),
      },
    });
  });

  describe('CAIP sessions', () => {
    it('creates, updates, reads and revokes a session', async () => {
      const { requestCaip } = await connect();
      const createSession = (
        chain: string,
      ): Parameters<RequestFunction>[0] => ({
        method: 'wallet_createSession',
        params: {
          optionalScopes: {
            [chain]: { methods: ['eth_chainId'], notifications: [] },
          },
        },
      });

      await requestCaip(createSession('eip155:1'));
      // A second request updates the existing permission.
      await requestCaip(createSession('eip155:137'));

      expect(await requestCaip({ method: 'wallet_getSession' })).toStrictEqual({
        jsonrpc: '2.0',
        id: 3,
        result: {
          sessionProperties: expect.any(Object),
          sessionScopes: expect.objectContaining({
            'eip155:137': expect.any(Object),
          }),
        },
      });
      expect(
        await requestCaip({ method: 'wallet_revokeSession' }),
      ).toStrictEqual({ jsonrpc: '2.0', id: 4, result: true });
      expect(await requestCaip({ method: 'wallet_getSession' })).toStrictEqual({
        jsonrpc: '2.0',
        id: 5,
        result: { sessionProperties: {}, sessionScopes: {} },
      });
    });

    it('partially revokes a session, keeping the remaining scopes', async () => {
      const { wallet, requestCaip } = await connect();
      const [address] = await wallet.messenger.call(
        'KeyringController:getAccounts',
      );
      const scope = (chainId: string): Record<string, Json> => ({
        methods: ['eth_chainId'],
        notifications: [],
        accounts: [`eip155:${chainId}:${address}`],
      });

      await requestCaip({
        method: 'wallet_createSession',
        params: {
          optionalScopes: {
            'eip155:1': scope('1'),
            'eip155:137': scope('137'),
          },
        },
      });
      await requestCaip({
        method: 'wallet_revokeSession',
        params: { scopes: ['eip155:137'] },
      });

      expect(await requestCaip({ method: 'wallet_getSession' })).toStrictEqual({
        jsonrpc: '2.0',
        id: 3,
        result: {
          sessionProperties: expect.any(Object),
          sessionScopes: { 'eip155:1': expect.any(Object) },
        },
      });
    });
  });

  it('does not destroy the engines while the stream is open', async () => {
    await connect();
    const destroySpy = vi.spyOn(JsonRpcEngine.prototype, 'destroy');

    expect(destroySpy).not.toHaveBeenCalled();
  });

  it('destroys both engines when the stream is destroyed', async () => {
    const { walletStream } = await connect();
    const destroySpy = vi.spyOn(JsonRpcEngine.prototype, 'destroy');

    walletStream.destroy();

    await vi.waitFor(() => {
      expect(destroySpy).toHaveBeenCalledTimes(2);
    });
  });

  it('does not log "Premature close" errors when the stream is destroyed', async () => {
    const { walletStream } = await connect();
    const destroySpy = vi.spyOn(JsonRpcEngine.prototype, 'destroy');
    const errorSpy = vi.spyOn(console, 'error');

    walletStream.destroy();

    await vi.waitFor(() => {
      expect(destroySpy).toHaveBeenCalledTimes(2);
    });
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('destroys both engines and logs the error when the stream errors', async () => {
    const { walletStream } = await connect();
    const destroySpy = vi.spyOn(JsonRpcEngine.prototype, 'destroy');
    const errorSpy = vi.spyOn(console, 'error');
    const error = new Error('Boom');

    walletStream.destroy(error);

    await vi.waitFor(() => {
      expect(destroySpy).toHaveBeenCalledTimes(2);
    });
    expect(errorSpy).toHaveBeenCalledWith(error);
  });
});
