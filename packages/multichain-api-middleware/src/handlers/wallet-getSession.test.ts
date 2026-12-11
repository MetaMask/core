import * as chainAgnosticPermissionModule from '@metamask/chain-agnostic-permission';
import { Messenger, MOCK_ANY_NAMESPACE } from '@metamask/messenger';
import { MultichainNetwork } from '@metamask/multichain-transactions-controller';
import type { JsonRpcRequest } from '@metamask/utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { WalletGetSessionActions } from './wallet-getSession.js';
import { walletGetSessionHandler } from './wallet-getSession.js';

const { Caip25CaveatType, Caip25EndowmentPermissionName } =
  chainAgnosticPermissionModule;

const baseRequest: JsonRpcRequest & { origin: string } = {
  origin: 'http://test.com',
  jsonrpc: '2.0' as const,
  method: 'wallet_getSession',
  params: {},
  id: 1,
};

const createMockedHandler = () => {
  const next = vi.fn();
  const end = vi.fn();
  const getNonEvmSupportedMethods = vi.fn();
  const sortAccountIdsByLastSelected = vi.fn((accounts) => accounts);
  const getCapabilities = vi.fn().mockResolvedValue({});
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
    },
  });

  const messenger = new Messenger<string, WalletGetSessionActions>({
    namespace: MOCK_ANY_NAMESPACE,
  });

  messenger.registerActionHandler(
    'PermissionController:getCaveat',
    getCaveatForOrigin,
  );

  messenger.registerActionHandler(
    'MultichainRoutingService:getSupportedMethods',
    getNonEvmSupportedMethods,
  );

  const response = {
    result: {
      sessionScopes: {},
      sessionProperties: {},
    },
    id: 1,
    jsonrpc: '2.0' as const,
  };

  const handler = (request: JsonRpcRequest & { origin: string }) =>
    walletGetSessionHandler.implementation(
      request,
      response,
      next,
      end,
      {
        sortAccountIdsByLastSelected,
        getCapabilities,
      },
      messenger,
    );

  return {
    next,
    response,
    end,
    getCaveatForOrigin,
    getNonEvmSupportedMethods,
    sortAccountIdsByLastSelected,
    getCapabilities,
    handler,
  };
};

describe('wallet_getSession', () => {
  beforeEach(() => {
    vi.spyOn(chainAgnosticPermissionModule, 'getSessionScopes').mockReturnValue(
      {},
    );
    vi.spyOn(
      chainAgnosticPermissionModule,
      'getSessionProperties',
    ).mockResolvedValue({});
  });

  it('gets the authorized scopes from the CAIP-25 endowment permission', async () => {
    const { handler, getCaveatForOrigin } = createMockedHandler();

    await handler(baseRequest);
    expect(getCaveatForOrigin).toHaveBeenCalledWith(
      'http://test.com',
      Caip25EndowmentPermissionName,
      Caip25CaveatType,
    );
  });

  it('returns empty scopes if the CAIP-25 endowment permission does not exist', async () => {
    const { handler, response, getCaveatForOrigin } = createMockedHandler();
    getCaveatForOrigin.mockReturnValue(undefined);

    await handler(baseRequest);
    expect(response.result).toStrictEqual({
      sessionScopes: {},
      sessionProperties: {},
    });
  });

  it('gets the session properties from the CAIP-25 caveat value', async () => {
    const { handler, getCapabilities } = createMockedHandler();

    await handler(baseRequest);
    expect(
      chainAgnosticPermissionModule.getSessionProperties,
    ).toHaveBeenCalledWith(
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
      },
      {
        getCapabilities,
      },
    );
  });

  it('returns the session scopes and session properties', async () => {
    const { handler, response } = createMockedHandler();

    vi.spyOn(chainAgnosticPermissionModule, 'getSessionScopes').mockReturnValue(
      {
        'eip155:1': {
          methods: ['eth_call', 'net_version'],
          notifications: ['chainChanged'],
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
      },
    );
    vi.spyOn(
      chainAgnosticPermissionModule,
      'getSessionProperties',
    ).mockResolvedValue({
      eip155Capabilities: {
        '0x1': { '0x1': { atomic: { status: 'supported' } } },
      },
    });

    await handler(baseRequest);
    expect(response.result).toStrictEqual({
      sessionScopes: {
        'eip155:1': {
          methods: ['eth_call', 'net_version'],
          notifications: ['chainChanged'],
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
      },
      sessionProperties: {
        eip155Capabilities: {
          '0x1': { '0x1': { atomic: { status: 'supported' } } },
        },
      },
    });
  });

  it('resolves non-EVM supported methods through the routing service', async () => {
    const { handler, response, getNonEvmSupportedMethods } =
      createMockedHandler();
    getNonEvmSupportedMethods.mockReturnValue(['signAndSendTransaction']);
    vi.spyOn(
      chainAgnosticPermissionModule,
      'getSessionScopes',
    ).mockImplementation((_caveatValue, hooks) => ({
      [MultichainNetwork.Solana]: {
        methods: hooks.getNonEvmSupportedMethods(MultichainNetwork.Solana),
        notifications: [],
        accounts: [],
      },
    }));

    await handler(baseRequest);

    expect(response.result.sessionScopes).toStrictEqual({
      [MultichainNetwork.Solana]: {
        methods: ['signAndSendTransaction'],
        notifications: [],
        accounts: [],
      },
    });
    expect(getNonEvmSupportedMethods).toHaveBeenCalledWith(
      MultichainNetwork.Solana,
    );
  });
});
