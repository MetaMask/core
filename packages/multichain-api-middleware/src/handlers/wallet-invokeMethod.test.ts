import * as chainAgnosticPermissionModule from '@metamask/chain-agnostic-permission';
import { Messenger, MOCK_ANY_NAMESPACE } from '@metamask/messenger';
import { MultichainNetwork } from '@metamask/multichain-transactions-controller';
import { providerErrors, rpcErrors } from '@metamask/rpc-errors';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type {
  WalletInvokeMethodActions,
  WalletInvokeMethodRequest,
} from './wallet-invokeMethod.js';
import { walletInvokeMethodHandler } from './wallet-invokeMethod.js';

const { Caip25CaveatType, Caip25EndowmentPermissionName } =
  chainAgnosticPermissionModule;

const createMockedRequest = () => ({
  jsonrpc: '2.0' as const,
  id: 0,
  origin: 'http://test.com',
  method: 'wallet_invokeMethod',
  params: {
    scope: 'eip155:1',
    request: {
      method: 'eth_call',
      params: {
        foo: 'bar',
      },
    },
  },
});

const createMockedHandler = () => {
  const next = vi.fn();
  const end = vi.fn();
  const getCaveatForOrigin = vi.fn().mockReturnValue({
    value: {
      requiredScopes: {
        'eip155:1': {
          accounts: [],
        },
        'eip155:5': {
          accounts: [],
        },
      },
      optionalScopes: {
        'eip155:1': {
          accounts: [],
        },
        wallet: {
          accounts: [],
        },
      },
      isMultichainOrigin: true,
    },
  });
  const findNetworkClientIdByChainId = vi.fn().mockReturnValue('mainnet');
  const getSelectedNetworkClientId = vi
    .fn()
    .mockReturnValue('selectedNetworkClientId');
  const getNonEvmSupportedMethods = vi.fn().mockReturnValue([]);
  const getAccountContextByAddress = vi.fn();
  const getAccountGroupObject = vi.fn();
  const handleNonEvmRequestForOrigin = vi.fn().mockResolvedValue(null);

  const messenger = new Messenger<string, WalletInvokeMethodActions>({
    namespace: MOCK_ANY_NAMESPACE,
  });

  messenger.registerActionHandler(
    'PermissionController:getCaveat',
    getCaveatForOrigin,
  );

  messenger.registerActionHandler(
    'NetworkController:findNetworkClientIdByChainId',
    findNetworkClientIdByChainId,
  );

  messenger.registerActionHandler(
    'NetworkController:getState',
    () =>
      ({
        selectedNetworkClientId: getSelectedNetworkClientId(),
      }) as never,
  );

  messenger.registerActionHandler(
    'MultichainRoutingService:getSupportedMethods',
    getNonEvmSupportedMethods,
  );

  messenger.registerActionHandler(
    'AccountTreeController:getAccountContextByAddress',
    getAccountContextByAddress,
  );

  messenger.registerActionHandler(
    'AccountTreeController:getAccountGroupObject',
    getAccountGroupObject,
  );

  messenger.registerActionHandler(
    'MultichainRoutingService:handleRequest',
    handleNonEvmRequestForOrigin,
  );

  const response = { jsonrpc: '2.0' as const, id: 1 };
  const handler = (request: WalletInvokeMethodRequest) =>
    walletInvokeMethodHandler.implementation(
      request,
      response,
      next,
      end,
      undefined as never,
      messenger,
    );

  return {
    response,
    next,
    end,
    getCaveatForOrigin,
    findNetworkClientIdByChainId,
    getSelectedNetworkClientId,
    getNonEvmSupportedMethods,
    messenger,
    handleNonEvmRequestForOrigin,
    handler,
  };
};

describe('wallet_invokeMethod', () => {
  beforeEach(() => {
    vi.spyOn(chainAgnosticPermissionModule, 'getSessionScopes').mockReturnValue(
      {
        'eip155:1': {
          methods: ['eth_call', 'net_version'],
          notifications: [],
          accounts: [],
        },
        'eip155:5': {
          methods: ['eth_chainId'],
          notifications: [],
          accounts: [],
        },
        wallet: {
          methods: ['wallet_watchAsset'],
          notifications: [],
          accounts: [],
        },
        'wallet:eip155': {
          methods: ['wallet_watchAsset'],
          notifications: [],
          accounts: [],
        },
        'nonevm:scope': {
          methods: ['foobar'],
          notifications: [],
          accounts: ['nonevm:scope:0x1'],
        },
      },
    );
  });

  it('returns invalid params when params is not a plain object', async () => {
    const { handler, end, getCaveatForOrigin, next } = createMockedHandler();
    const request = {
      ...createMockedRequest(),
      params: [
        'not-a-plain-object',
      ] as unknown as WalletInvokeMethodRequest['params'],
    };
    await handler(request);
    expect(end).toHaveBeenCalledWith(
      rpcErrors.invalidParams({ data: { request } }),
    );
    expect(getCaveatForOrigin).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it('gets the authorized scopes from the CAIP-25 endowment permission', async () => {
    const request = createMockedRequest();
    const { handler, getCaveatForOrigin } = createMockedHandler();
    await handler(request);
    expect(getCaveatForOrigin).toHaveBeenCalledWith(
      'http://test.com',
      Caip25EndowmentPermissionName,
      Caip25CaveatType,
    );
  });

  it('gets the session scopes from the CAIP-25 caveat value', async () => {
    const request = createMockedRequest();
    const { handler, messenger } = createMockedHandler();
    await handler(request);
    expect(chainAgnosticPermissionModule.getSessionScopes).toHaveBeenCalledWith(
      {
        requiredScopes: {
          'eip155:1': {
            accounts: [],
          },
          'eip155:5': {
            accounts: [],
          },
        },
        optionalScopes: {
          'eip155:1': {
            accounts: [],
          },
          wallet: {
            accounts: [],
          },
        },
        isMultichainOrigin: true,
      },
      messenger,
    );
  });

  it('throws an unauthorized error when there is no CAIP-25 endowment permission', async () => {
    const request = createMockedRequest();
    const { handler, getCaveatForOrigin, end } = createMockedHandler();
    getCaveatForOrigin.mockReturnValue(undefined);
    await handler(request);
    expect(end).toHaveBeenCalledWith(providerErrors.unauthorized());
  });

  it('throws an unauthorized error if the requested scope is not authorized', async () => {
    const request = createMockedRequest();
    const { handler, end } = createMockedHandler();

    await handler({
      ...request,
      params: {
        ...request.params,
        scope: 'eip155:999',
      },
    });
    expect(end).toHaveBeenCalledWith(providerErrors.unauthorized());
  });

  it('throws an unauthorized error if the requested scope method is not authorized', async () => {
    const request = createMockedRequest();
    const { handler, end } = createMockedHandler();

    await handler({
      ...request,
      params: {
        ...request.params,
        request: {
          ...request.params.request,
          method: 'unauthorized_method',
        },
      },
    });
    expect(end).toHaveBeenCalledWith(providerErrors.unauthorized());
  });

  describe('ethereum scope', () => {
    it('gets the networkClientId for the chainId', async () => {
      const request = createMockedRequest();
      const { handler, findNetworkClientIdByChainId } = createMockedHandler();

      await handler(request);
      expect(findNetworkClientIdByChainId).toHaveBeenCalledWith('0x1');
    });

    it('throws an internal error if a networkClientId does not exist for the chainId', async () => {
      const request = createMockedRequest();
      const { handler, findNetworkClientIdByChainId, end } =
        createMockedHandler();
      findNetworkClientIdByChainId.mockReturnValue(undefined);

      await handler(request);
      expect(end).toHaveBeenCalledWith(rpcErrors.internal());
    });

    it('sets the networkClientId and unwraps the CAIP-27 request', async () => {
      const request = createMockedRequest();
      const { handler, next } = createMockedHandler();

      await handler(request);
      expect(request).toStrictEqual({
        jsonrpc: '2.0' as const,
        id: 0,
        scope: 'eip155:1',
        origin: 'http://test.com',
        networkClientId: 'mainnet',
        method: 'eth_call',
        params: {
          foo: 'bar',
        },
      });
      expect(next).toHaveBeenCalled();
    });
  });

  describe('wallet scope', () => {
    it('gets the networkClientId for the globally selected network', async () => {
      const request = createMockedRequest();
      const { handler, getSelectedNetworkClientId } = createMockedHandler();

      await handler({
        ...request,
        params: {
          ...request.params,
          scope: 'wallet',
          request: {
            ...request.params.request,
            method: 'wallet_watchAsset',
          },
        },
      });
      expect(getSelectedNetworkClientId).toHaveBeenCalled();
    });

    it('throws an internal error if a networkClientId cannot be retrieved for the globally selected network', async () => {
      const request = createMockedRequest();
      const { handler, getSelectedNetworkClientId, end } =
        createMockedHandler();
      getSelectedNetworkClientId.mockReturnValue(undefined);

      await handler({
        ...request,
        params: {
          ...request.params,
          scope: 'wallet',
          request: {
            ...request.params.request,
            method: 'wallet_watchAsset',
          },
        },
      });
      expect(end).toHaveBeenCalledWith(rpcErrors.internal());
    });

    it('sets the networkClientId and unwraps the CAIP-27 request', async () => {
      const request = createMockedRequest();
      const { handler, next } = createMockedHandler();

      const walletRequest = {
        ...request,
        params: {
          ...request.params,
          scope: 'wallet',
          request: {
            ...request.params.request,
            method: 'wallet_watchAsset',
          },
        },
      };
      await handler(walletRequest);
      expect(walletRequest).toStrictEqual({
        jsonrpc: '2.0' as const,
        id: 0,
        scope: 'wallet',
        origin: 'http://test.com',
        networkClientId: 'selectedNetworkClientId',
        method: 'wallet_watchAsset',
        params: {
          foo: 'bar',
        },
      });
      expect(next).toHaveBeenCalled();
    });
  });

  describe("'wallet:eip155' scope", () => {
    it('gets the networkClientId for the globally selected network', async () => {
      const request = createMockedRequest();
      const { handler, getSelectedNetworkClientId } = createMockedHandler();

      await handler({
        ...request,
        params: {
          ...request.params,
          scope: 'wallet:eip155',
          request: {
            ...request.params.request,
            method: 'wallet_watchAsset',
          },
        },
      });
      expect(getSelectedNetworkClientId).toHaveBeenCalled();
    });

    it('throws an internal error if a networkClientId cannot be retrieved for the globally selected network', async () => {
      const request = createMockedRequest();
      const { handler, getSelectedNetworkClientId, end } =
        createMockedHandler();
      getSelectedNetworkClientId.mockReturnValue(undefined);

      await handler({
        ...request,
        params: {
          ...request.params,
          scope: 'wallet:eip155',
          request: {
            ...request.params.request,
            method: 'wallet_watchAsset',
          },
        },
      });
      expect(end).toHaveBeenCalledWith(rpcErrors.internal());
    });

    it('sets the networkClientId and unwraps the CAIP-27 request', async () => {
      const request = createMockedRequest();
      const { handler, next } = createMockedHandler();

      const walletRequest = {
        ...request,
        params: {
          ...request.params,
          scope: 'wallet:eip155',
          request: {
            ...request.params.request,
            method: 'wallet_watchAsset',
          },
        },
      };
      await handler(walletRequest);
      expect(walletRequest).toStrictEqual({
        jsonrpc: '2.0' as const,
        id: 0,
        scope: 'wallet:eip155',
        origin: 'http://test.com',
        networkClientId: 'selectedNetworkClientId',
        method: 'wallet_watchAsset',
        params: {
          foo: 'bar',
        },
      });
      expect(next).toHaveBeenCalled();
    });
  });

  it('authorizes non-EVM methods based on the routing service supported methods', async () => {
    const request = createMockedRequest();
    const {
      handler,
      getCaveatForOrigin,
      getNonEvmSupportedMethods,
      handleNonEvmRequestForOrigin,
      response,
      end,
    } = createMockedHandler();
    vi.mocked(chainAgnosticPermissionModule.getSessionScopes).mockRestore();
    getCaveatForOrigin.mockReturnValue({
      value: {
        requiredScopes: {},
        optionalScopes: { [MultichainNetwork.Solana]: { accounts: [] } },
      },
    });
    getNonEvmSupportedMethods.mockReturnValue(['signAndSendTransaction']);
    handleNonEvmRequestForOrigin.mockResolvedValue('0x00');

    await handler({
      ...request,
      params: {
        scope: MultichainNetwork.Solana,
        request: { method: 'signAndSendTransaction', params: {} },
      },
    });

    expect(response).toStrictEqual({
      jsonrpc: '2.0',
      id: 1,
      result: '0x00',
    });
    expect(end).toHaveBeenCalledWith();
  });

  it('rejects non-EVM methods that the routing service does not support', async () => {
    const request = createMockedRequest();
    const { handler, getCaveatForOrigin, getNonEvmSupportedMethods, end } =
      createMockedHandler();
    vi.mocked(chainAgnosticPermissionModule.getSessionScopes).mockRestore();
    getCaveatForOrigin.mockReturnValue({
      value: {
        requiredScopes: {},
        optionalScopes: { [MultichainNetwork.Solana]: { accounts: [] } },
      },
    });
    getNonEvmSupportedMethods.mockReturnValue([]);

    await handler({
      ...request,
      params: {
        scope: MultichainNetwork.Solana,
        request: { method: 'signAndSendTransaction', params: {} },
      },
    });

    expect(end).toHaveBeenCalledWith(providerErrors.unauthorized());
  });

  describe('non-evm scope', () => {
    it('forwards the unwrapped CAIP-27 request for authorized non-evm scopes to handleNonEvmRequestForOrigin', async () => {
      const request = createMockedRequest();
      const { handler, handleNonEvmRequestForOrigin } = createMockedHandler();

      await handler({
        ...request,
        params: {
          ...request.params,
          scope: 'nonevm:scope',
          request: {
            ...request.params.request,
            method: 'foobar',
          },
        },
      });

      expect(handleNonEvmRequestForOrigin).toHaveBeenCalledWith({
        connectedAddresses: ['nonevm:scope:0x1'],
        origin: 'http://test.com',
        scope: 'nonevm:scope',
        request: {
          id: 0,
          jsonrpc: '2.0',
          method: 'foobar',
          origin: 'http://test.com',
          params: {
            foo: 'bar',
          },
          scope: 'nonevm:scope',
        },
      });
    });

    it('sets response.result to the return value from handleNonEvmRequestForOrigin', async () => {
      const request = createMockedRequest();
      const { handler, handleNonEvmRequestForOrigin, end, response } =
        createMockedHandler();
      handleNonEvmRequestForOrigin.mockResolvedValue('nonEvmResult');
      await handler({
        ...request,
        params: {
          ...request.params,
          scope: 'nonevm:scope',
          request: {
            ...request.params.request,
            method: 'foobar',
          },
        },
      });

      expect(response).toStrictEqual({
        jsonrpc: '2.0',
        id: 1,
        result: 'nonEvmResult',
      });
      expect(end).toHaveBeenCalledWith();
    });

    it('returns an error if handleNonEvmRequestForOrigin throws', async () => {
      const request = createMockedRequest();
      const { handler, handleNonEvmRequestForOrigin, end } =
        createMockedHandler();
      handleNonEvmRequestForOrigin.mockRejectedValue(
        new Error('handleNonEvemRequest failed'),
      );
      await handler({
        ...request,
        params: {
          ...request.params,
          scope: 'nonevm:scope',
          request: {
            ...request.params.request,
            method: 'foobar',
          },
        },
      });

      expect(end).toHaveBeenCalledWith(
        new Error('handleNonEvemRequest failed'),
      );
    });
  });
});
