import { Messenger, MOCK_ANY_NAMESPACE } from '@metamask/messenger';
import { hasProperty } from '@metamask/type-utils';
import type { CaipAccountId } from '@metamask/utils';
import { describe, expect, it, vi } from 'vitest';

import type { Caip25CaveatValue } from '../caip25Permission.js';
import type { InternalScopesObject } from '../scope/types.js';
import {
  getEthAccounts,
  getEthAccountsForScope,
  setEthAccounts,
  setNonSCACaipAccountIdsInCaip25CaveatValue,
  getCaipAccountIdsFromScopesObjects,
  getCaipAccountIdsFromCaip25CaveatValue,
  isCaipAccountIdInPermittedAccountIds,
  isInternalAccountInPermittedAccountIds,
  sortAddressesByLastSelected,
  sortCaipAccountIdsByLastSelected,
} from './caip-permission-operator-accounts.js';
import type { GetLastSelectedActions } from './caip-permission-operator-accounts.js';

describe('CAIP-25 eth_accounts adapters', () => {
  describe('getEthAccounts', () => {
    it('returns an empty array if the required scopes are empty', () => {
      const ethAccounts = getEthAccounts({
        requiredScopes: {},
        optionalScopes: {},
      });
      expect(ethAccounts).toStrictEqual([]);
    });
    it('returns an empty array if the scope objects have no accounts', () => {
      const ethAccounts = getEthAccounts({
        requiredScopes: {
          'eip155:1': { accounts: [] },
          'eip155:2': { accounts: [] },
        },
        optionalScopes: {},
      });
      expect(ethAccounts).toStrictEqual([]);
    });
    it('returns an empty array if the scope objects have no eth accounts', () => {
      const ethAccounts = getEthAccounts({
        requiredScopes: {
          'bip122:000000000019d6689c085ae165831e93': {
            accounts: [
              'bip122:000000000019d6689c085ae165831e93:128Lkh3S7CkDTBZ8W7BbpsN3YYizJMp8p6',
            ],
          },
        },
        optionalScopes: {},
      });
      expect(ethAccounts).toStrictEqual([]);
    });

    it('returns the unique set of EIP155 accounts from the CAIP-25 caveat value', () => {
      const ethAccounts = getEthAccounts({
        requiredScopes: {
          'eip155:1': {
            accounts: ['eip155:1:0x1', 'eip155:1:0x2'],
          },
          'eip155:5': {
            accounts: ['eip155:5:0x2', 'eip155:1:0x3'],
          },
          'bip122:000000000019d6689c085ae165831e93': {
            accounts: [
              'bip122:000000000019d6689c085ae165831e93:128Lkh3S7CkDTBZ8W7BbpsN3YYizJMp8p6',
            ],
          },
        },
        optionalScopes: {
          'eip155:1': {
            accounts: ['eip155:1:0x1', 'eip155:1:0x4'],
          },
          'eip155:10': {
            accounts: [],
          },
          'eip155:100': {
            accounts: ['eip155:100:0x100'],
          },
          'wallet:eip155': {
            accounts: ['wallet:eip155:0x5'],
          },
        },
      });

      expect(ethAccounts).toStrictEqual([
        '0x1',
        '0x2',
        '0x3',
        '0x4',
        '0x100',
        '0x5',
      ]);
    });
  });

  describe('getEthAccountsForScope', () => {
    it('returns an empty array if the scope is not present', () => {
      const ethAccounts = getEthAccountsForScope(
        {
          requiredScopes: { 'eip155:1': { accounts: ['eip155:1:0x1'] } },
          optionalScopes: {},
        },
        'eip155:2',
      );
      expect(ethAccounts).toStrictEqual([]);
    });

    it('returns an empty array if the scope has no accounts', () => {
      const ethAccounts = getEthAccountsForScope(
        {
          requiredScopes: { 'eip155:1': { accounts: [] } },
          optionalScopes: {},
        },
        'eip155:1',
      );
      expect(ethAccounts).toStrictEqual([]);
    });

    it('returns the accounts from the required scope', () => {
      const ethAccounts = getEthAccountsForScope(
        {
          requiredScopes: {
            'eip155:1': { accounts: ['eip155:1:0x1', 'eip155:1:0x2'] },
            'eip155:2': { accounts: ['eip155:2:0x3'] },
          },
          optionalScopes: {},
        },
        'eip155:1',
      );
      expect(ethAccounts).toStrictEqual(['0x1', '0x2']);
    });

    it('returns the accounts from the optional scope', () => {
      const ethAccounts = getEthAccountsForScope(
        {
          requiredScopes: {},
          optionalScopes: { 'eip155:1': { accounts: ['eip155:1:0x1'] } },
        },
        'eip155:1',
      );
      expect(ethAccounts).toStrictEqual(['0x1']);
    });
  });

  describe('setEthAccounts', () => {
    it('returns a CAIP-25 caveat value with all EIP-155 scopeObject.accounts set to CAIP-10 account addresses formed from the accounts param', () => {
      const input: Caip25CaveatValue = {
        requiredScopes: {
          'eip155:1': {
            accounts: ['eip155:1:0x1', 'eip155:1:0x2'],
          },
          'eip155:5': {
            accounts: ['eip155:5:0x2', 'eip155:1:0x3'],
          },
          'bip122:000000000019d6689c085ae165831e93': {
            accounts: [
              'bip122:000000000019d6689c085ae165831e93:128Lkh3S7CkDTBZ8W7BbpsN3YYizJMp8p6',
            ],
          },
        },
        optionalScopes: {
          'eip155:1': {
            accounts: ['eip155:1:0x1', 'eip155:1:0x4'],
          },
          'eip155:10': {
            accounts: [],
          },
          'eip155:100': {
            accounts: ['eip155:100:0x100'],
          },
          'wallet:eip155': {
            accounts: [],
          },
          wallet: {
            accounts: [],
          },
        },
        sessionProperties: {},
        isMultichainOrigin: false,
      };

      const result = setEthAccounts(input, ['0x1', '0x2', '0x3']);
      expect(result).toStrictEqual({
        requiredScopes: {
          'eip155:1': {
            accounts: ['eip155:1:0x1', 'eip155:1:0x2', 'eip155:1:0x3'],
          },
          'eip155:5': {
            accounts: ['eip155:5:0x1', 'eip155:5:0x2', 'eip155:5:0x3'],
          },
          'bip122:000000000019d6689c085ae165831e93': {
            accounts: [
              'bip122:000000000019d6689c085ae165831e93:128Lkh3S7CkDTBZ8W7BbpsN3YYizJMp8p6',
            ],
          },
        },
        optionalScopes: {
          'eip155:1': {
            accounts: ['eip155:1:0x1', 'eip155:1:0x2', 'eip155:1:0x3'],
          },
          'eip155:10': {
            accounts: ['eip155:10:0x1', 'eip155:10:0x2', 'eip155:10:0x3'],
          },
          'eip155:100': {
            accounts: ['eip155:100:0x1', 'eip155:100:0x2', 'eip155:100:0x3'],
          },
          'wallet:eip155': {
            accounts: [
              'wallet:eip155:0x1',
              'wallet:eip155:0x2',
              'wallet:eip155:0x3',
            ],
          },
          wallet: {
            accounts: [],
          },
        },
        sessionProperties: {},
        isMultichainOrigin: false,
      });
    });

    it('does not modify the input CAIP-25 caveat value object in place', () => {
      const input: Caip25CaveatValue = {
        requiredScopes: {
          'eip155:1': {
            accounts: [],
          },
        },
        optionalScopes: {},
        sessionProperties: {},
        isMultichainOrigin: false,
      };

      const result = setEthAccounts(input, ['0x1', '0x2', '0x3']);
      expect(input).toStrictEqual({
        requiredScopes: {
          'eip155:1': {
            accounts: [],
          },
        },
        optionalScopes: {},
        sessionProperties: {},
        isMultichainOrigin: false,
      });
      expect(input).not.toStrictEqual(result);
    });
  });

  describe('setNonSCACaipAccountIdsInCaip25CaveatValue', () => {
    it('returns a CAIP-25 caveat value with all scopeObject.accounts set to accounts provided', () => {
      const input: Caip25CaveatValue = {
        requiredScopes: {
          'eip155:1': {
            accounts: ['eip155:1:0x1', 'eip155:1:0x2'],
          },
          'bip122:000000000019d6689c085ae165831e93': {
            accounts: ['bip122:000000000019d6689c085ae165831e93:abc123'],
          },
        },
        optionalScopes: {
          'eip155:5': {
            accounts: ['eip155:5:0x3'],
          },
          wallet: {
            accounts: [],
          },
        },
        sessionProperties: {},
        isMultichainOrigin: false,
      };

      const permittedAccounts: CaipAccountId[] = [
        'eip155:1:0xabc',
        'eip155:5:0xabc',
        'bip122:000000000019d6689c085ae165831e93:xyz789',
      ];

      const result = setNonSCACaipAccountIdsInCaip25CaveatValue(
        input,
        permittedAccounts,
      );

      expect(result).toStrictEqual({
        requiredScopes: {
          'eip155:1': {
            accounts: ['eip155:1:0xabc'],
          },
          'bip122:000000000019d6689c085ae165831e93': {
            accounts: ['bip122:000000000019d6689c085ae165831e93:xyz789'],
          },
        },
        optionalScopes: {
          'eip155:5': {
            accounts: ['eip155:5:0xabc'],
          },
          wallet: {
            accounts: [],
          },
        },
        sessionProperties: {},
        isMultichainOrigin: false,
      });
    });

    it('does not modify the input CAIP-25 caveat value object', () => {
      const input: Caip25CaveatValue = {
        requiredScopes: {
          'eip155:1': {
            accounts: ['eip155:1:0x1'],
          },
        },
        optionalScopes: {},
        sessionProperties: {},
        isMultichainOrigin: false,
      };

      const result = setNonSCACaipAccountIdsInCaip25CaveatValue(input, [
        'eip155:1:0xabc',
      ] as CaipAccountId[]);

      expect(input).toStrictEqual({
        requiredScopes: {
          'eip155:1': {
            accounts: ['eip155:1:0x1'],
          },
        },
        optionalScopes: {},
        sessionProperties: {},
        isMultichainOrigin: false,
      });
      expect(input).not.toStrictEqual(result);
    });

    it('handles empty accounts array', () => {
      const input: Caip25CaveatValue = {
        requiredScopes: {
          'eip155:1': {
            accounts: ['eip155:1:0x1'],
          },
        },
        optionalScopes: {},
        sessionProperties: {},
        isMultichainOrigin: false,
      };

      const result = setNonSCACaipAccountIdsInCaip25CaveatValue(input, []);

      expect(result).toStrictEqual({
        requiredScopes: {
          'eip155:1': {
            accounts: [],
          },
        },
        optionalScopes: {},
        sessionProperties: {},
        isMultichainOrigin: false,
      });
    });

    it('handles different CAIP namespaces in the accounts array', () => {
      const input: Caip25CaveatValue = {
        requiredScopes: {
          'eip155:1': {
            accounts: [],
          },
          'solana:4sGjMW1sUnHzSxGspuhpqLDx6wiyjNtZ': {
            accounts: [],
          },
        },
        optionalScopes: {},
        sessionProperties: {},
        isMultichainOrigin: false,
      };

      const result = setNonSCACaipAccountIdsInCaip25CaveatValue(input, [
        'eip155:1:0xabc',
        'solana:4sGjMW1sUnHzSxGspuhpqLDx6wiyjNtZ:pubkey123',
      ]);

      expect(result).toStrictEqual({
        requiredScopes: {
          'eip155:1': {
            accounts: ['eip155:1:0xabc'],
          },
          'solana:4sGjMW1sUnHzSxGspuhpqLDx6wiyjNtZ': {
            accounts: ['solana:4sGjMW1sUnHzSxGspuhpqLDx6wiyjNtZ:pubkey123'],
          },
        },
        optionalScopes: {},
        sessionProperties: {},
        isMultichainOrigin: false,
      });
    });

    it('adds accounts for scopes with matching namespaces including for accounts where the fully chainId scope does not exist in the caveat', () => {
      const input: Caip25CaveatValue = {
        requiredScopes: {
          'eip155:1': {
            accounts: ['eip155:1:0x1'],
          },
        },
        optionalScopes: {
          'eip155:5': {
            accounts: [],
          },
        },
        sessionProperties: {},
        isMultichainOrigin: false,
      };

      const result = setNonSCACaipAccountIdsInCaip25CaveatValue(input, [
        'eip155:1:0xabc',
        'eip155:5:0xdef',
        'eip155:137:0xghi',
      ]);

      expect(result).toStrictEqual({
        requiredScopes: {
          'eip155:1': {
            accounts: ['eip155:1:0xabc', 'eip155:1:0xdef', 'eip155:1:0xghi'],
          },
        },
        optionalScopes: {
          'eip155:5': {
            accounts: ['eip155:5:0xabc', 'eip155:5:0xdef', 'eip155:5:0xghi'],
          },
        },
        sessionProperties: {},
        isMultichainOrigin: false,
      });
    });
  });

  describe('getCaipAccountIdsFromScopesObjects', () => {
    it('returns all unique account IDs from multiple scopes objects', () => {
      const scopesObjects = [
        {
          'eip155:1': {
            accounts: [
              'eip155:1:0x1234567890123456789012345678901234567890',
              'eip155:1:0x2345678901234567890123456789012345678901',
            ],
          },
        },
        {
          'eip155:5': {
            accounts: [
              'eip155:5:0x1234567890123456789012345678901234567890',
              'eip155:5:0x3456789012345678901234567890123456789012',
            ],
          },
        },
        {
          'bip122:000000000019d6689c085ae165831e93': {
            accounts: [
              'bip122:000000000019d6689c085ae165831e93:128Lkh3S7CkDTBZ8W7BbpsN3YYizJMp8p6',
            ],
          },
        },
      ] as InternalScopesObject[];

      const result = getCaipAccountIdsFromScopesObjects(scopesObjects);

      expect(result).toStrictEqual([
        'eip155:1:0x1234567890123456789012345678901234567890',
        'eip155:1:0x2345678901234567890123456789012345678901',
        'eip155:5:0x1234567890123456789012345678901234567890',
        'eip155:5:0x3456789012345678901234567890123456789012',
        'bip122:000000000019d6689c085ae165831e93:128Lkh3S7CkDTBZ8W7BbpsN3YYizJMp8p6',
      ]);
    });

    it('returns an empty array if all the scopes objects are empty', () => {
      const result = getCaipAccountIdsFromScopesObjects([
        {},
        {},
      ] as InternalScopesObject[]);
      expect(result).toStrictEqual([]);
    });

    it('returns an empty array if the array of scopes objects is empty', () => {
      const result = getCaipAccountIdsFromScopesObjects(
        [] as InternalScopesObject[],
      );
      expect(result).toStrictEqual([]);
    });

    it('eliminates duplicate accounts across different scopes objects', () => {
      const scopesObjects = [
        {
          'eip155:1': {
            accounts: ['eip155:1:0x1234567890123456789012345678901234567890'],
          },
          'eip155:5': {
            accounts: ['eip155:5:0x3456789012345678901234567890123456789012'],
          },
        },
        {
          'eip155:5': {
            accounts: ['eip155:5:0x3456789012345678901234567890123456789012'],
          },
        },
      ] as InternalScopesObject[];

      const result = getCaipAccountIdsFromScopesObjects(scopesObjects);
      expect(result).toStrictEqual([
        'eip155:1:0x1234567890123456789012345678901234567890',
        'eip155:5:0x3456789012345678901234567890123456789012',
      ]);
    });
  });

  describe('getCaipAccountIdsFromCaip25CaveatValue', () => {
    it('returns all unique account IDs from both required and optional scopes', () => {
      const caveatValue: Caip25CaveatValue = {
        requiredScopes: {
          'eip155:1': {
            accounts: [
              'eip155:1:0x1234567890123456789012345678901234567890',
              'eip155:1:0x2345678901234567890123456789012345678901',
            ],
          },
          'bip122:000000000019d6689c085ae165831e93': {
            accounts: [
              'bip122:000000000019d6689c085ae165831e93:128Lkh3S7CkDTBZ8W7BbpsN3YYizJMp8p6',
            ],
          },
        },
        optionalScopes: {
          'eip155:5': {
            accounts: [
              'eip155:5:0x1234567890123456789012345678901234567890',
              'eip155:5:0x3456789012345678901234567890123456789012',
            ],
          },
          wallet: {
            accounts: [],
          },
        },
        sessionProperties: {},
        isMultichainOrigin: false,
      };

      const result = getCaipAccountIdsFromCaip25CaveatValue(caveatValue);

      expect(result).toStrictEqual([
        'eip155:1:0x1234567890123456789012345678901234567890',
        'eip155:1:0x2345678901234567890123456789012345678901',
        'bip122:000000000019d6689c085ae165831e93:128Lkh3S7CkDTBZ8W7BbpsN3YYizJMp8p6',
        'eip155:5:0x1234567890123456789012345678901234567890',
        'eip155:5:0x3456789012345678901234567890123456789012',
      ]);
    });

    it('returns an empty array if there are no accounts in any scopes', () => {
      const caveatValue: Caip25CaveatValue = {
        requiredScopes: {
          'eip155:1': { accounts: [] },
        },
        optionalScopes: {
          'eip155:5': { accounts: [] },
        },
        sessionProperties: {},
        isMultichainOrigin: false,
      };

      const result = getCaipAccountIdsFromCaip25CaveatValue(caveatValue);
      expect(result).toStrictEqual([]);
    });

    it('returns an empty array if both required and optional scopes are empty', () => {
      const caveatValue: Caip25CaveatValue = {
        requiredScopes: {},
        optionalScopes: {},
        sessionProperties: {},
        isMultichainOrigin: false,
      };

      const result = getCaipAccountIdsFromCaip25CaveatValue(caveatValue);
      expect(result).toStrictEqual([]);
    });

    it('eliminates duplicate accounts across required and optional scopes', () => {
      const caveatValue: Caip25CaveatValue = {
        requiredScopes: {
          'eip155:1': {
            accounts: ['eip155:1:0x1234567890123456789012345678901234567890'],
          },
          'eip155:5': {
            accounts: ['eip155:5:0x3456789012345678901234567890123456789012'],
          },
        },
        optionalScopes: {
          'eip155:5': {
            accounts: ['eip155:5:0x3456789012345678901234567890123456789012'],
          },
        },
        sessionProperties: {},
        isMultichainOrigin: false,
      };

      const result = getCaipAccountIdsFromCaip25CaveatValue(caveatValue);
      expect(result).toStrictEqual([
        'eip155:1:0x1234567890123456789012345678901234567890',
        'eip155:5:0x3456789012345678901234567890123456789012',
      ]);
    });
  });

  describe('isInternalAccountInPermittedAccountIds', () => {
    it('returns false if the internal account has no scopes', () => {
      const result = isInternalAccountInPermittedAccountIds(
        // @ts-expect-error partial internal account
        {
          scopes: [],
          address: '0xdeadbeef',
        },
        [],
      );
      expect(result).toBe(false);
    });

    it('returns false if internal account does not have a scopes property', () => {
      const result = isInternalAccountInPermittedAccountIds(
        // @ts-expect-error partial internal account
        {
          address: '0xdeadbeef',
        },
        [],
      );
      expect(result).toBe(false);
    });

    it('returns false if there are no permitted account ids', () => {
      const result = isInternalAccountInPermittedAccountIds(
        // @ts-expect-error partial internal account
        {
          scopes: ['eip155:0'],
          address: '0xdeadbeef',
        },
        [],
      );
      expect(result).toBe(false);
    });

    it('returns false if there are no exact matching namespaces', () => {
      const result = isInternalAccountInPermittedAccountIds(
        // @ts-expect-error partial internal account
        {
          scopes: ['eip155:1'],
          address: '0xdeadbeef',
        },
        ['solana:1:0xdeadbeef'],
      );
      expect(result).toBe(false);
    });

    it('returns true if there are exact matching permitted account ids', () => {
      const result = isInternalAccountInPermittedAccountIds(
        // @ts-expect-error partial internal account
        {
          scopes: ['eip155:1'],
          address: '0xdeadbeef',
        },
        ['eip155:1:0xdeadbeef'],
      );
      expect(result).toBe(true);
    });

    it('returns true if there are exact matching evm references but mismatched address casing', () => {
      const result = isInternalAccountInPermittedAccountIds(
        // @ts-expect-error partial internal account
        {
          scopes: ['eip155:1'],
          address: '0xdeadbeef',
        },
        ['eip155:1:0xdeadBEEF'],
      );
      expect(result).toBe(true);
    });

    it('returns false if there are exact matching non-evm references but mismatched address casing', () => {
      const result = isInternalAccountInPermittedAccountIds(
        // @ts-expect-error partial internal account
        {
          scopes: ['solana:0'],
          address: '0xdeadbeef',
        },
        ['solana:1:0xdeadbeef'],
      );
      expect(result).toBe(false);
    });

    it('returns true if there are null reference matching evm references', () => {
      const result = isInternalAccountInPermittedAccountIds(
        // @ts-expect-error partial internal account
        {
          scopes: ['eip155:0'],
          address: '0xdeadbeef',
        },
        ['eip155:1:0xdeadbeef'],
      );
      expect(result).toBe(true);
    });

    it('returns false if there are no exact matching non-evm references', () => {
      const result = isInternalAccountInPermittedAccountIds(
        // @ts-expect-error partial internal account
        {
          scopes: ['solana:0'],
          address: '0xdeadbeef',
        },
        ['solana:1:0xdeadbeef'],
      );
      expect(result).toBe(false);
    });

    it('returns true if a wallet:eip155 namespaced address is permitted and a matching (case insensitive) internal account with eip155:0 scope exists', () => {
      const result = isInternalAccountInPermittedAccountIds(
        // @ts-expect-error partial internal account
        {
          scopes: ['eip155:0'],
          address: '0xDeAdBeEf',
        },
        ['wallet:eip155:0xdeadbeef'],
      );
      expect(result).toBe(true);
    });

    it('returns true if a wallet:<non-evm-namespace> namespaced account is permitted and a matching (case sensitive) internal account with solana namespaced scope exists', () => {
      const result = isInternalAccountInPermittedAccountIds(
        // @ts-expect-error partial internal account
        {
          scopes: ['solana:0'],
          address: 'abC123',
        },
        ['wallet:solana:abC123'],
      );
      expect(result).toBe(true);
    });

    it('returns false if a wallet:<non-evm-namespace> namespaced account is permitted and a matching (case sensitive) internal account with same address but different namespace', () => {
      const result = isInternalAccountInPermittedAccountIds(
        // @ts-expect-error partial internal account
        {
          scopes: ['solana:0'],
          address: 'abC123',
        },
        ['wallet:notsolana:abC123'],
      );
      expect(result).toBe(false);
    });
  });

  describe('isCaipAccountIdInPermittedAccountIds', () => {
    it('returns false if there are no permitted account ids', () => {
      const result = isCaipAccountIdInPermittedAccountIds(
        'eip155:1:0xdeadbeef',
        [],
      );
      expect(result).toBe(false);
    });

    it('returns false if there are no exact matching namespaces', () => {
      const result = isCaipAccountIdInPermittedAccountIds(
        'eip155:1:0xdeadbeef',
        ['solana:1:0xdeadbeef'],
      );
      expect(result).toBe(false);
    });

    it('returns true if there are exact matching permitted account ids', () => {
      const result = isCaipAccountIdInPermittedAccountIds(
        'eip155:1:0xdeadbeef',
        ['eip155:1:0xdeadbeef'],
      );
      expect(result).toBe(true);
    });

    it('returns true if there are exact matching evm references but mismatched address casing', () => {
      const result = isCaipAccountIdInPermittedAccountIds(
        'eip155:1:0xdeadbeef',
        ['eip155:1:0xdeadBEEF'],
      );
      expect(result).toBe(true);
    });

    it('returns false if there are exact matching non-evm references but mismatched address casing', () => {
      const result = isCaipAccountIdInPermittedAccountIds(
        'solana:1:0xdeadbeef',
        ['solana:1:0xdeadBEEF'],
      );
      expect(result).toBe(false);
    });

    it('returns true if there are null reference matching evm references', () => {
      const result = isCaipAccountIdInPermittedAccountIds(
        'eip155:0:0xdeadbeef',
        ['eip155:1:0xdeadbeef'],
      );
      expect(result).toBe(true);
    });

    it('returns false if there are no exact matching non-evm references', () => {
      const result = isCaipAccountIdInPermittedAccountIds(
        'solana:0:0xdeadbeef',
        ['solana:1:0xdeadbeef'],
      );
      expect(result).toBe(false);
    });
  });

  describe('account sorting', () => {
    const OLD_ADDRESS = '0x71C7656EC7ab88b098defB751B7401B5f6d8976F';
    const MID_ADDRESS = '0xAb5801a7D398351b8bE11C439e05C5B3259aeC9B';
    const NEW_ADDRESS = '0x4838B106FCe9647Bdf1E7877BF73cE8B0BAD5f97';
    const NO_GROUP_ADDRESS = '0xdAC17F958D2ee523a2206206994597C13D831ec7';
    const UNKNOWN_ADDRESS = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
    const SOLANA_ADDRESS = '7EcDhSYGxXyscszYEp35KHN8vvw3svAuLKTzXwCFLtV';

    const lastSelectedByAddress: Record<string, number | undefined> = {
      [OLD_ADDRESS]: 100,
      [MID_ADDRESS]: 200,
      [NEW_ADDRESS]: 300,
      [NO_GROUP_ADDRESS]: undefined,
    };

    const createMessenger = (): Messenger<string, GetLastSelectedActions> => {
      const messenger = new Messenger<string, GetLastSelectedActions>({
        namespace: MOCK_ANY_NAMESPACE,
      });
      messenger.registerActionHandler(
        'AccountTreeController:getAccountContextByAddress',
        vi.fn((address: string) =>
          hasProperty(lastSelectedByAddress, address)
            ? { groupId: address, walletId: 'wallet', accountId: address }
            : undefined,
        ) as never,
      );
      messenger.registerActionHandler(
        'AccountTreeController:getAccountGroupObject',
        vi.fn((groupId: string) => {
          const lastSelected = lastSelectedByAddress[groupId];
          return lastSelected ? { metadata: { lastSelected } } : undefined;
        }) as never,
      );
      return messenger;
    };

    describe('sortAddressesByLastSelected', () => {
      it('sorts addresses most recently selected first', () => {
        expect(
          sortAddressesByLastSelected(createMessenger(), [
            OLD_ADDRESS,
            NEW_ADDRESS,
            MID_ADDRESS,
          ]),
        ).toStrictEqual([NEW_ADDRESS, MID_ADDRESS, OLD_ADDRESS]);
      });

      it('sorts addresses without a context or group last, keeping their order', () => {
        expect(
          sortAddressesByLastSelected(createMessenger(), [
            UNKNOWN_ADDRESS,
            NO_GROUP_ADDRESS,
            OLD_ADDRESS,
          ]),
        ).toStrictEqual([OLD_ADDRESS, UNKNOWN_ADDRESS, NO_GROUP_ADDRESS]);
      });
    });

    describe('sortCaipAccountIdsByLastSelected', () => {
      it('sorts CAIP account IDs by the last selected time of their address', () => {
        expect(
          sortCaipAccountIdsByLastSelected(createMessenger(), [
            `eip155:1:${OLD_ADDRESS}`,
            `eip155:1:${NEW_ADDRESS}`,
            `eip155:137:${MID_ADDRESS}`,
          ]),
        ).toStrictEqual([
          `eip155:1:${NEW_ADDRESS}`,
          `eip155:137:${MID_ADDRESS}`,
          `eip155:1:${OLD_ADDRESS}`,
        ]);
      });

      it('sorts unresolved accounts last, keeping their order', () => {
        const solanaAccountId = `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp:${SOLANA_ADDRESS}`;

        expect(
          sortCaipAccountIdsByLastSelected(createMessenger(), [
            solanaAccountId,
            `eip155:1:${OLD_ADDRESS}`,
          ]),
        ).toStrictEqual([`eip155:1:${OLD_ADDRESS}`, solanaAccountId]);
      });
    });
  });
});
