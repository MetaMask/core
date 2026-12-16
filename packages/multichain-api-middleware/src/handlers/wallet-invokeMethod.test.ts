import * as chainAgnosticPermissionModule from '@metamask/chain-agnostic-permission';
import { Messenger, MOCK_ANY_NAMESPACE } from '@metamask/messenger';
import { MultichainNetwork } from '@metamask/multichain-transactions-controller';
import { providerErrors, rpcErrors } from '@metamask/rpc-errors';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type {
  WalletInvokeMethodActions,
  WalletInvokeMethodHooks,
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

const createMockedHandler = (hooks: WalletInvokeMethodHooks = {}) => {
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
  const trackEvent = vi.fn();

  const messenger = new Messenger<string, WalletInvokeMethodActions>({
    namespace: MOCK_ANY_NAMESPACE,
  });

  messenger.registerActionHandler('AnalyticsController:trackEvent', trackEvent);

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
      hooks,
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
    trackEvent,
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
          methods: ['foobar', 'signAndSendTransaction'],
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

    describe('Dapp Transaction Failed event', () => {
      const createTransactionMethodRequest = (
        method = 'signAndSendTransaction',
      ): WalletInvokeMethodRequest => {
        const request = createMockedRequest();
        return {
          ...request,
          params: {
            scope: 'nonevm:scope',
            request: {
              method,
              params: {},
            },
          },
        };
      };

      it('emits the event and ends with the error when the request is rejected with 4001', async () => {
        const error = { code: 4001, message: 'User rejected the request.' };
        const { handler, end, handleNonEvmRequestForOrigin, trackEvent } =
          createMockedHandler();
        handleNonEvmRequestForOrigin.mockRejectedValue(error);

        await handler(createTransactionMethodRequest());

        expect(end).toHaveBeenCalledWith(error);
        expect(trackEvent).toHaveBeenCalledExactlyOnceWith({
          name: 'Dapp Transaction Failed',
          properties: {
            anonymous: true,
            failure_phase: 'confirmation',
            error_code: 'user_rejected',
            origin: 'http://test.com',
            chain_id_caip: 'nonevm:scope',
            method: 'signAndSendTransaction',
          },
          sensitiveProperties: {},
          saveDataRecording: false,
          hasProperties: true,
        });
      });

      it('emits the tagged failure phase and error code when the error provides them', async () => {
        const { handler, end, handleNonEvmRequestForOrigin, trackEvent } =
          createMockedHandler();
        handleNonEvmRequestForOrigin.mockRejectedValue({
          code: -32000,
          data: { failure_phase: 'broadcast', error_code: 'sequence_conflict' },
        });

        await handler(createTransactionMethodRequest());

        expect(end).toHaveBeenCalled();
        expect(trackEvent).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({
            properties: expect.objectContaining({
              failure_phase: 'broadcast',
              error_code: 'sequence_conflict',
            }),
          }),
        );
      });

      it('emits snap_rpc for an untagged error', async () => {
        const { handler, handleNonEvmRequestForOrigin, trackEvent } =
          createMockedHandler();
        handleNonEvmRequestForOrigin.mockRejectedValue({
          code: -32000,
          message: 'boom',
        });

        await handler(createTransactionMethodRequest());

        expect(trackEvent).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({
            properties: expect.objectContaining({
              failure_phase: 'snap_rpc',
              error_code: '-32000',
            }),
          }),
        );
      });

      it('emits validation for an untagged method not found error', async () => {
        const { handler, handleNonEvmRequestForOrigin, trackEvent } =
          createMockedHandler();
        handleNonEvmRequestForOrigin.mockRejectedValue({ code: -32601 });

        await handler(createTransactionMethodRequest());

        expect(trackEvent).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({
            properties: expect.objectContaining({
              failure_phase: 'validation',
              error_code: '-32601',
            }),
          }),
        );
      });

      it('emits validation for an untagged invalid params error', async () => {
        const { handler, handleNonEvmRequestForOrigin, trackEvent } =
          createMockedHandler();
        handleNonEvmRequestForOrigin.mockRejectedValue({ code: -32602 });

        await handler(createTransactionMethodRequest());

        expect(trackEvent).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({
            properties: expect.objectContaining({
              failure_phase: 'validation',
              error_code: '-32602',
            }),
          }),
        );
      });

      it('emits the event for an error envelope and returns the result unchanged', async () => {
        const envelope = {
          error: {
            code: -32000,
            data: {
              failure_phase: 'broadcast',
              error_code: 'sequence_conflict',
            },
          },
        };
        const {
          handler,
          end,
          response,
          handleNonEvmRequestForOrigin,
          trackEvent,
        } = createMockedHandler();
        handleNonEvmRequestForOrigin.mockResolvedValue(envelope);

        await handler(createTransactionMethodRequest());

        expect(response).toStrictEqual({
          jsonrpc: '2.0',
          id: 1,
          result: envelope,
        });
        expect(end).toHaveBeenCalledWith();
        expect(trackEvent).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({
            properties: expect.objectContaining({
              anonymous: true,
              failure_phase: 'broadcast',
              error_code: 'sequence_conflict',
            }),
          }),
        );
      });

      it('does not emit the event for non-transaction methods', async () => {
        const error = { code: -32000, message: 'boom' };
        const { handler, end, handleNonEvmRequestForOrigin, trackEvent } =
          createMockedHandler();
        handleNonEvmRequestForOrigin.mockRejectedValue(error);

        await handler(createTransactionMethodRequest('foobar'));

        expect(end).toHaveBeenCalledWith(error);
        expect(trackEvent).not.toHaveBeenCalled();
      });

      it('does not emit the event when the scope method is not authorized', async () => {
        const { handler, end, trackEvent } = createMockedHandler();

        await handler(createTransactionMethodRequest('signTransaction'));

        expect(end).toHaveBeenCalledWith(providerErrors.unauthorized());
        expect(trackEvent).not.toHaveBeenCalled();
      });

      it('does not emit the event when the request succeeds', async () => {
        const {
          handler,
          end,
          response,
          handleNonEvmRequestForOrigin,
          trackEvent,
        } = createMockedHandler();
        handleNonEvmRequestForOrigin.mockResolvedValue('0x00');

        await handler(createTransactionMethodRequest());

        expect(response).toStrictEqual({
          jsonrpc: '2.0',
          id: 1,
          result: '0x00',
        });
        expect(end).toHaveBeenCalledWith();
        expect(trackEvent).not.toHaveBeenCalled();
      });

      it('ends with the error when emitting the event fails', async () => {
        const error = { code: 4001, message: 'User rejected the request.' };
        const { handler, end, handleNonEvmRequestForOrigin, trackEvent } =
          createMockedHandler();
        handleNonEvmRequestForOrigin.mockRejectedValue(error);
        trackEvent.mockImplementation(() => {
          throw new Error('tracking failed');
        });

        await handler(createTransactionMethodRequest());

        expect(end).toHaveBeenCalledWith(error);
      });

      it('reports the raw origin when no getMetricsOrigin hook is provided', async () => {
        const error = { code: 4001, message: 'User rejected the request.' };
        const { handler, handleNonEvmRequestForOrigin, trackEvent } =
          createMockedHandler({});
        handleNonEvmRequestForOrigin.mockRejectedValue(error);

        await handler(createTransactionMethodRequest());

        expect(trackEvent).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({
            properties: expect.objectContaining({
              origin: 'http://test.com',
            }),
          }),
        );
      });

      it('reports the origin mapped by the getMetricsOrigin hook', async () => {
        const error = { code: 4001, message: 'User rejected the request.' };
        const getMetricsOrigin = vi.fn(() => 'analytics-origin');
        const { handler, handleNonEvmRequestForOrigin, trackEvent } =
          createMockedHandler({ getMetricsOrigin });
        handleNonEvmRequestForOrigin.mockRejectedValue(error);

        await handler(createTransactionMethodRequest());

        expect(getMetricsOrigin).toHaveBeenCalledWith('http://test.com');
        expect(trackEvent).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({
            properties: expect.objectContaining({
              origin: 'analytics-origin',
            }),
          }),
        );
      });

      it('ends with the error when the getMetricsOrigin hook throws', async () => {
        const error = { code: 4001, message: 'User rejected the request.' };
        const hookError = new Error('getMetricsOrigin failed');
        const consoleErrorSpy = vi
          .spyOn(console, 'error')
          .mockImplementation(() => undefined);
        const { handler, end, handleNonEvmRequestForOrigin, trackEvent } =
          createMockedHandler({
            getMetricsOrigin: () => {
              throw hookError;
            },
          });
        handleNonEvmRequestForOrigin.mockRejectedValue(error);

        await handler(createTransactionMethodRequest());

        expect(end).toHaveBeenCalledWith(error);
        expect(trackEvent).not.toHaveBeenCalled();
        expect(consoleErrorSpy).toHaveBeenCalledWith(
          'Failed to track Dapp Transaction Failed event',
          hookError,
        );
        consoleErrorSpy.mockRestore();
      });

      it('returns the error envelope unchanged when the getMetricsOrigin hook throws', async () => {
        const envelope = {
          error: {
            code: -32000,
            data: {
              failure_phase: 'broadcast',
              error_code: 'sequence_conflict',
            },
          },
        };
        const consoleErrorSpy = vi
          .spyOn(console, 'error')
          .mockImplementation(() => undefined);
        const {
          handler,
          end,
          response,
          handleNonEvmRequestForOrigin,
          trackEvent,
        } = createMockedHandler({
          getMetricsOrigin: () => {
            throw new Error('getMetricsOrigin failed');
          },
        });
        handleNonEvmRequestForOrigin.mockResolvedValue(envelope);

        await handler(createTransactionMethodRequest());

        expect(response).toStrictEqual({
          jsonrpc: '2.0',
          id: 1,
          result: envelope,
        });
        expect(end).toHaveBeenCalledWith();
        expect(trackEvent).not.toHaveBeenCalled();
        consoleErrorSpy.mockRestore();
      });
    });
  });
});
