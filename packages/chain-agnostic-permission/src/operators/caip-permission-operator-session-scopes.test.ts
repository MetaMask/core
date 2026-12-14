import { Messenger, MOCK_ANY_NAMESPACE } from '@metamask/messenger';
import { describe, expect, it, vi } from 'vitest';

import {
  KnownNotifications,
  KnownRpcMethods,
  KnownWalletNamespaceRpcMethods,
  KnownWalletRpcMethods,
} from '../scope/constants.js';
import type { GetSessionScopesActions } from './caip-permission-operator-session-scopes.js';
import {
  getInternalScopesObject,
  getPermittedAccountsForScopes,
  getSessionProperties,
  getSessionScopes,
} from './caip-permission-operator-session-scopes.js';

describe('CAIP-25 session scopes adapters', () => {
  describe('getInternalScopesObject', () => {
    it('returns an InternalScopesObject with only the accounts from each NormalizedScopeObject', () => {
      const result = getInternalScopesObject({
        'wallet:eip155': {
          methods: ['foo', 'bar'],
          notifications: ['baz'],
          accounts: ['wallet:eip155:0xdead'],
        },
        'eip155:1': {
          methods: ['eth_call'],
          notifications: ['eth_subscription'],
          accounts: ['eip155:1:0xdead', 'eip155:1:0xbeef'],
        },
      });

      expect(result).toStrictEqual({
        'wallet:eip155': {
          accounts: ['wallet:eip155:0xdead'],
        },
        'eip155:1': {
          accounts: ['eip155:1:0xdead', 'eip155:1:0xbeef'],
        },
      });
    });
  });

  describe('getSessionScopes', () => {
    const getNonEvmSupportedMethods = vi.fn();
    const getAccountContextByAddress = vi.fn();
    const getAccountGroupObject = vi.fn();

    const messenger = new Messenger<string, GetSessionScopesActions>({
      namespace: MOCK_ANY_NAMESPACE,
    });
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

    it('returns a NormalizedScopesObject for the wallet scope', () => {
      const result = getSessionScopes(
        {
          requiredScopes: {},
          optionalScopes: {
            wallet: {
              accounts: [],
            },
          },
          sessionProperties: {},
          isMultichainOrigin: false,
        },
        messenger,
      );

      expect(result).toStrictEqual({
        wallet: {
          methods: KnownWalletRpcMethods,
          notifications: [],
          accounts: [],
        },
      });
    });

    it('returns a NormalizedScopesObject for the wallet:eip155 scope', () => {
      const result = getSessionScopes(
        {
          requiredScopes: {},
          optionalScopes: {
            'wallet:eip155': {
              accounts: ['wallet:eip155:0xdeadbeef'],
            },
          },
          sessionProperties: {},
          isMultichainOrigin: false,
        },
        messenger,
      );

      expect(result).toStrictEqual({
        'wallet:eip155': {
          methods: KnownWalletNamespaceRpcMethods.eip155,
          notifications: [],
          accounts: ['wallet:eip155:0xdeadbeef'],
        },
      });
    });

    it('gets methods from getNonEvmSupportedMethods for scope with wallet namespace and non-evm reference', () => {
      getNonEvmSupportedMethods.mockReturnValue(['nonEvmMethod']);

      getSessionScopes(
        {
          requiredScopes: {},
          optionalScopes: {
            'wallet:foobar': {
              accounts: ['wallet:foobar:0xdeadbeef'],
            },
          },
          sessionProperties: {},
          isMultichainOrigin: false,
        },
        messenger,
      );

      expect(getNonEvmSupportedMethods).toHaveBeenCalledWith('wallet:foobar');
    });

    it('returns a NormalizedScopesObject with methods from getNonEvmSupportedMethods and empty notifications for scope with wallet namespace and non-evm reference', () => {
      getNonEvmSupportedMethods.mockReturnValue(['nonEvmMethod']);

      const result = getSessionScopes(
        {
          requiredScopes: {},
          optionalScopes: {
            'wallet:foobar': {
              accounts: ['wallet:foobar:0xdeadbeef'],
            },
          },
          sessionProperties: {},
          isMultichainOrigin: false,
        },
        messenger,
      );

      expect(result).toStrictEqual({
        'wallet:foobar': {
          methods: ['nonEvmMethod'],
          notifications: [],
          accounts: ['wallet:foobar:0xdeadbeef'],
        },
      });
    });

    it('gets methods from getNonEvmSupportedMethods for non-evm (not `eip155`, `wallet` or `wallet:eip155`) scopes', () => {
      getNonEvmSupportedMethods.mockReturnValue(['nonEvmMethod']);

      getSessionScopes(
        {
          requiredScopes: {},
          optionalScopes: {
            'foo:1': {
              accounts: ['foo:1:0xdeadbeef'],
            },
          },
          sessionProperties: {},
          isMultichainOrigin: false,
        },
        messenger,
      );

      expect(getNonEvmSupportedMethods).toHaveBeenCalledWith('foo:1');
    });

    it('returns a NormalizedScopesObject with methods from getNonEvmSupportedMethods and empty notifications for scope non-evm namespace', () => {
      getNonEvmSupportedMethods.mockReturnValue(['nonEvmMethod']);

      const result = getSessionScopes(
        {
          requiredScopes: {},
          optionalScopes: {
            'foo:1': {
              accounts: ['foo:1:0xdeadbeef'],
            },
          },
          sessionProperties: {},
          isMultichainOrigin: false,
        },
        messenger,
      );

      expect(result).toStrictEqual({
        'foo:1': {
          methods: ['nonEvmMethod'],
          notifications: [],
          accounts: ['foo:1:0xdeadbeef'],
        },
      });
    });

    it('returns a NormalizedScopesObject for a eip155 namespaced scope', () => {
      const result = getSessionScopes(
        {
          requiredScopes: {},
          optionalScopes: {
            'eip155:1': {
              accounts: ['eip155:1:0xdeadbeef'],
            },
          },
          sessionProperties: {},
          isMultichainOrigin: false,
        },
        messenger,
      );

      expect(result).toStrictEqual({
        'eip155:1': {
          methods: KnownRpcMethods.eip155,
          notifications: KnownNotifications.eip155,
          accounts: ['eip155:1:0xdeadbeef'],
        },
      });
    });

    it('sorts accounts by the last selected time of their account group', () => {
      getAccountContextByAddress.mockImplementation((address: string) => ({
        walletId: 'entropy:wallet',
        groupId: address,
      }));
      getAccountGroupObject.mockImplementation((groupId: string) => ({
        metadata: { lastSelected: { '0xbeef': 100, '0xdead': 200 }[groupId] },
      }));

      const result = getSessionScopes(
        {
          requiredScopes: {
            'eip155:1': {
              accounts: ['eip155:1:0xbeef', 'eip155:1:0xdead'],
            },
          },
          optionalScopes: {},
          sessionProperties: {},
          isMultichainOrigin: false,
        },
        messenger,
      );

      expect(result).toStrictEqual({
        'eip155:1': {
          methods: KnownRpcMethods.eip155,
          notifications: KnownNotifications.eip155,
          accounts: ['eip155:1:0xdead', 'eip155:1:0xbeef'],
        },
      });
    });

    it('ranks accounts that are not in the account tree last', () => {
      getAccountContextByAddress.mockImplementation(
        (address: string) =>
          ({ '0xdead': { walletId: 'entropy:wallet', groupId: 'group' } })[
            address
          ],
      );
      getAccountGroupObject.mockReturnValue({ metadata: { lastSelected: 1 } });

      const result = getSessionScopes(
        {
          requiredScopes: {
            'eip155:1': {
              accounts: ['eip155:1:0xbeef', 'eip155:1:0xdead'],
            },
          },
          optionalScopes: {},
          sessionProperties: {},
          isMultichainOrigin: false,
        },
        messenger,
      );

      expect(result).toStrictEqual({
        'eip155:1': {
          methods: KnownRpcMethods.eip155,
          notifications: KnownNotifications.eip155,
          accounts: ['eip155:1:0xdead', 'eip155:1:0xbeef'],
        },
      });
    });

    it('keeps the original order when the account group of an account is not found', () => {
      getAccountContextByAddress.mockReturnValue({
        walletId: 'entropy:wallet',
        groupId: 'group',
      });
      getAccountGroupObject.mockReturnValue(undefined);

      const result = getSessionScopes(
        {
          requiredScopes: {
            'eip155:1': {
              accounts: ['eip155:1:0xbeef', 'eip155:1:0xdead'],
            },
          },
          optionalScopes: {},
          sessionProperties: {},
          isMultichainOrigin: false,
        },
        messenger,
      );

      expect(result).toStrictEqual({
        'eip155:1': {
          methods: KnownRpcMethods.eip155,
          notifications: KnownNotifications.eip155,
          accounts: ['eip155:1:0xbeef', 'eip155:1:0xdead'],
        },
      });
    });

    it('sorts accounts in both required and optional scopes', () => {
      getAccountContextByAddress.mockImplementation((address: string) => ({
        walletId: 'entropy:wallet',
        groupId: address,
      }));
      getAccountGroupObject.mockImplementation((groupId: string) => ({
        metadata: {
          lastSelected: { '0xbeef': 1, '0xdead': 2, '0xcafe': 3, '0xbabe': 4 }[
            groupId
          ],
        },
      }));

      const result = getSessionScopes(
        {
          requiredScopes: {
            'eip155:1': {
              accounts: ['eip155:1:0xbeef', 'eip155:1:0xdead'],
            },
          },
          optionalScopes: {
            'eip155:137': {
              accounts: ['eip155:137:0xcafe', 'eip155:137:0xbabe'],
            },
          },
          sessionProperties: {},
          isMultichainOrigin: false,
        },
        messenger,
      );

      expect(result).toStrictEqual({
        'eip155:1': {
          methods: KnownRpcMethods.eip155,
          notifications: KnownNotifications.eip155,
          accounts: ['eip155:1:0xdead', 'eip155:1:0xbeef'],
        },
        'eip155:137': {
          methods: KnownRpcMethods.eip155,
          notifications: KnownNotifications.eip155,
          accounts: ['eip155:137:0xbabe', 'eip155:137:0xcafe'],
        },
      });
    });
  });

  describe('getSessionProperties', () => {
    it('returns the persisted session properties merged with an empty eip155Capabilities record when there are no permitted accounts', async () => {
      const getCapabilities = vi.fn();

      const result = await getSessionProperties(
        {
          requiredScopes: {},
          optionalScopes: {},
          sessionProperties: { 'eip1193-compatible': true },
        },
        {
          getCapabilities,
        },
      );

      expect(getCapabilities).not.toHaveBeenCalled();
      expect(result).toStrictEqual({
        'eip1193-compatible': true,
        eip155Capabilities: {},
      });
    });

    it('calls getCapabilities with each unique permitted EVM address', async () => {
      const getCapabilities = vi
        .fn()
        .mockResolvedValue({ '0x1': { atomic: { status: 'supported' } } });

      await getSessionProperties(
        {
          requiredScopes: {
            'eip155:1': {
              accounts: ['eip155:1:0xdead'],
            },
          },
          optionalScopes: {
            'eip155:137': {
              accounts: ['eip155:137:0xdead', 'eip155:137:0xbeef'],
            },
          },
          sessionProperties: {},
        },
        {
          getCapabilities,
        },
      );

      expect(getCapabilities).toHaveBeenCalledTimes(2);
      expect(getCapabilities).toHaveBeenCalledWith({
        address: '0xdead',
        chainIds: ['0x1', '0x89'],
      });
      expect(getCapabilities).toHaveBeenCalledWith({
        address: '0xbeef',
        chainIds: ['0x1', '0x89'],
      });
    });

    it('returns the session properties with an eip155Capabilities record keyed by address', async () => {
      const getCapabilities = vi.fn().mockResolvedValue({
        '0x1': { atomic: { status: 'supported' } },
      });

      const result = await getSessionProperties(
        {
          requiredScopes: {
            'eip155:1': {
              accounts: ['eip155:1:0xdead'],
            },
          },
          optionalScopes: {},
          sessionProperties: { expiry: '2025-01-01T00:00:00.000Z' },
        },
        {
          getCapabilities,
        },
      );

      expect(result).toStrictEqual({
        expiry: '2025-01-01T00:00:00.000Z',
        eip155Capabilities: {
          '0xdead': {
            '0x1': { atomic: { status: 'supported' } },
          },
        },
      });
    });

    it('does not call getCapabilities for non-EVM accounts', async () => {
      const getCapabilities = vi.fn();

      const result = await getSessionProperties(
        {
          requiredScopes: {},
          optionalScopes: {
            'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp': {
              accounts: [
                'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp:DdpL8XNK9hSn8m6ycGAQvBwHJVgVz9eL5tWGtZ8L',
              ],
            },
          },
          sessionProperties: {},
        },
        {
          getCapabilities,
        },
      );

      expect(getCapabilities).not.toHaveBeenCalled();
      expect(result).toStrictEqual({ eip155Capabilities: {} });
    });

    it('logs an error and omits the address when getCapabilities rejects', async () => {
      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => undefined);
      const error = new Error('failed');
      const getCapabilities = vi
        .fn()
        .mockResolvedValueOnce({ '0x1': { atomic: { status: 'supported' } } })
        .mockRejectedValueOnce(error);

      const result = await getSessionProperties(
        {
          requiredScopes: {
            'eip155:1': {
              accounts: ['eip155:1:0xdead'],
            },
          },
          optionalScopes: {
            'eip155:137': {
              accounts: ['eip155:137:0xbeef'],
            },
          },
          sessionProperties: {},
        },
        {
          getCapabilities,
        },
      );

      expect(result).toStrictEqual({
        eip155Capabilities: {
          '0xdead': { '0x1': { atomic: { status: 'supported' } } },
        },
      });
      expect(consoleErrorSpy).toHaveBeenCalledWith(
        `Error getting capabilities for address 0xbeef: ${error}`,
      );

      consoleErrorSpy.mockRestore();
    });
  });

  describe('getPermittedAccountsForScopes', () => {
    it('returns an array of permitted accounts for a given scope', () => {
      const result = getPermittedAccountsForScopes(
        {
          requiredScopes: {},
          optionalScopes: {
            'wallet:eip155': {
              accounts: ['wallet:eip155:0xdeadbeef'],
            },
          },
        },
        ['wallet:eip155'],
      );

      expect(result).toStrictEqual(['wallet:eip155:0xdeadbeef']);
    });

    it('returns an empty array if the scope does not exist', () => {
      const result = getPermittedAccountsForScopes(
        { requiredScopes: {}, optionalScopes: {} },
        ['wallet:eip155'],
      );
      expect(result).toStrictEqual([]);
    });

    it('returns an empty array if the scope does not have any accounts', () => {
      const result = getPermittedAccountsForScopes(
        {
          requiredScopes: {
            'wallet:eip155': {
              accounts: [],
            },
          },
          optionalScopes: {},
        },
        ['wallet:eip155'],
      );
      expect(result).toStrictEqual([]);
    });
  });
  it('returns an array of permitted accounts for multiple scopes and deduplicates accounts', () => {
    const result = getPermittedAccountsForScopes(
      {
        requiredScopes: {
          'wallet:eip155': { accounts: ['wallet:eip155:0xdeadbeef'] },
        },
        optionalScopes: {
          'wallet:eip155': { accounts: ['wallet:eip155:0xdeadbeef'] },
        },
      },
      ['wallet:eip155'],
    );
    expect(result).toStrictEqual(['wallet:eip155:0xdeadbeef']);
  });
});
