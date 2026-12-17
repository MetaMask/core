import {
  Caip25EndowmentPermissionName,
  createCaip25Caveat,
} from '@metamask/chain-agnostic-permission';
import type { GetLastSelectedActions } from '@metamask/chain-agnostic-permission';
import { JsonRpcEngine } from '@metamask/json-rpc-engine';
import { JsonRpcEngineV2 } from '@metamask/json-rpc-engine/v2';
import { Messenger } from '@metamask/messenger';
import ObjectMultiplex from '@metamask/object-multiplex';
import { SubjectType } from '@metamask/permission-controller';
import { assertIsJsonRpcSuccess } from '@metamask/utils';
import type { Json, JsonRpcRequest, JsonRpcResponse } from '@metamask/utils';
import type { Duplex } from 'readable-stream';
import { pipeline } from 'readable-stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createStreamPair, setupWallet } from '../../tests/test-utils.js';
import type { Wallet } from '../Wallet.js';
import type { RpcOptions, WalletEngine, WalletMiddleware } from './types.js';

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
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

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

  describe('injected engines', () => {
    /**
     * Create a v2 engine that responds to the given method, and passes on all
     * other requests.
     *
     * @param method - The method to respond to.
     * @param getResult - A function that returns the result to respond with.
     * @returns The engine.
     */
    function createEngine(
      method: string,
      getResult: (context: Parameters<WalletMiddleware>[0]['context']) => Json,
    ): WalletEngine {
      const middleware: WalletMiddleware = ({ request, context, next }) =>
        request.method === method ? getResult(context) : next();

      return JsonRpcEngineV2.create({ middleware: [middleware] });
    }

    /**
     * Create a legacy engine that responds to the given method, and passes on
     * all other requests.
     *
     * @param method - The method to respond to.
     * @param result - The result to respond with.
     * @returns The engine.
     */
    function createLegacyEngine(method: string, result: string): JsonRpcEngine {
      const engine = new JsonRpcEngine();
      engine.push((request, response, next, end) => {
        if (request.method === method) {
          response.result = result;
          return end();
        }
        return next();
      });
      return engine;
    }

    it('calls `createEngines` for each API with the connection details', async () => {
      const createEngines = vi.fn().mockReturnValue({});

      await connect({ createEngines });

      expect(createEngines).toHaveBeenCalledTimes(2);
      expect(createEngines).toHaveBeenCalledWith({
        origin: ORIGIN,
        subjectType: SubjectType.Website,
        api: 'eip1193',
      });
      expect(createEngines).toHaveBeenCalledWith({
        origin: ORIGIN,
        subjectType: SubjectType.Website,
        api: 'caip',
      });
    });

    it('runs a legacy pre-permission engine before the permission check', async () => {
      const { requestEip1193, requestCaip } = await connect({
        createEngines: () => ({
          prePermissions: createLegacyEngine('test_method', 'pre'),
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

    it('runs a v2 pre-permission engine before the permission check', async () => {
      const { requestEip1193, requestCaip } = await connect({
        createEngines: () => ({
          prePermissions: createEngine('test_method', () => 'pre'),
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

    it('gives a v2 engine access to the request context', async () => {
      const { requestEip1193 } = await connect({
        createEngines: () => ({
          prePermissions: createEngine('test_method', (context) =>
            context.assertGet('origin'),
          ),
        }),
      });

      expect(await requestEip1193({ method: 'test_method' })).toStrictEqual({
        jsonrpc: '2.0',
        id: 1,
        result: ORIGIN,
      });
    });

    it('runs post-permission engines for permitted requests', async () => {
      const { requestEip1193 } = await connect({
        createEngines: () => ({
          postPermissions: createEngine('eth_chainId', () => 'post'),
        }),
      });

      expect(await requestEip1193({ method: 'eth_chainId' })).toStrictEqual({
        jsonrpc: '2.0',
        id: 1,
        result: 'post',
      });
    });

    it('does not run post-permission engines for unpermitted requests', async () => {
      const getResult = vi.fn();
      const { requestEip1193 } = await connect({
        createEngines: () => ({
          postPermissions: createEngine('test_method', getResult),
        }),
      });

      expect(await requestEip1193({ method: 'test_method' })).toStrictEqual({
        jsonrpc: '2.0',
        id: 1,
        error: expect.any(Object),
      });
      expect(getResult).not.toHaveBeenCalled();
    });

    it('destroys injected engines when the stream is destroyed', async () => {
      const legacyEngine = createLegacyEngine('test_method', 'pre');
      const engineV2 = createEngine('test_method', () => 'post');
      const legacyDestroySpy = vi.spyOn(legacyEngine, 'destroy');
      const v2DestroySpy = vi.spyOn(engineV2, 'destroy');
      const engines = {
        eip1193: { prePermissions: legacyEngine, postPermissions: engineV2 },
        caip: {},
      };
      const { walletStream } = await connect({
        createEngines: ({ api }) => engines[api],
      });

      walletStream.destroy();

      await vi.waitFor(() => {
        expect(legacyDestroySpy).toHaveBeenCalledTimes(1);
        expect(v2DestroySpy).toHaveBeenCalledTimes(1);
      });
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

  describe('eth_accounts', () => {
    it('returns an empty array when the origin has no permission', async () => {
      const { requestEip1193 } = await connect();

      expect(await requestEip1193({ method: 'eth_accounts' })).toStrictEqual({
        jsonrpc: '2.0',
        id: 1,
        result: [],
      });
    });

    it('returns the permitted accounts sorted by last selected', async () => {
      const { wallet, requestEip1193 } = await connect();

      await wallet.messenger.call('KeyringController:addNewAccount');

      const [first, second] = (
        await wallet.messenger.call('KeyringController:getAccounts')
      ).map((address) => address.toLowerCase());

      // TODO: Remove this once AccountTreeController is in wallet.
      const accountTreeMessenger = new Messenger<
        'AccountTreeController',
        GetLastSelectedActions
      >({ namespace: 'AccountTreeController' });

      accountTreeMessenger.registerActionHandler(
        'AccountTreeController:getAccountContextByAddress',
        (address) => ({ groupId: address }) as never,
      );

      const lastSelectedByGroup: Record<string, number> = {
        [first]: 1,
        [second]: 2,
      };

      accountTreeMessenger.registerActionHandler(
        'AccountTreeController:getAccountGroupObject',
        (groupId) =>
          ({
            metadata: { lastSelected: lastSelectedByGroup[groupId] },
          }) as never,
      );

      accountTreeMessenger.delegate({
        actions: [
          'AccountTreeController:getAccountContextByAddress',
          'AccountTreeController:getAccountGroupObject',
        ],
        messenger: wallet.messenger as unknown as Messenger<
          string,
          GetLastSelectedActions
        >,
      });

      wallet.messenger.call('PermissionController:grantPermissions', {
        subject: { origin: ORIGIN },
        approvedPermissions: {
          [Caip25EndowmentPermissionName]: {
            caveats: [
              createCaip25Caveat({
                requiredScopes: {},
                optionalScopes: {
                  'eip155:1': {
                    accounts: [`eip155:1:${first}`, `eip155:1:${second}`],
                  },
                },
                sessionProperties: {},
                isMultichainOrigin: false,
              }),
            ],
          },
        },
      });

      expect(await requestEip1193({ method: 'eth_accounts' })).toStrictEqual({
        jsonrpc: '2.0',
        id: 1,
        result: [second, first],
      });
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

    it('uses `getCapabilities` from the RPC options', async () => {
      const capabilities = { '0x1': { atomic: { status: 'supported' } } };
      const getCapabilities = vi.fn().mockResolvedValue(capabilities);
      const { wallet, requestCaip } = await connect({ getCapabilities });
      const [address] = await wallet.messenger.call(
        'KeyringController:getAccounts',
      );

      const response = await requestCaip({
        method: 'wallet_createSession',
        params: {
          optionalScopes: {
            'eip155:1': {
              methods: ['eth_chainId'],
              notifications: [],
              accounts: [`eip155:1:${address}`],
            },
          },
        },
      });

      expect(getCapabilities).toHaveBeenCalledWith({
        address: address.toLowerCase(),
        chainIds: ['0x1'],
      });

      expect(response).toStrictEqual({
        jsonrpc: '2.0',
        id: 1,
        result: {
          sessionProperties: {
            eip155Capabilities: { [address.toLowerCase()]: capabilities },
          },
          sessionScopes: expect.any(Object),
        },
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
