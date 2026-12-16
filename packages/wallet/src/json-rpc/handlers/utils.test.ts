import {
  Caip25CaveatType,
  Caip25EndowmentPermissionName,
} from '@metamask/chain-agnostic-permission';
import { Messenger } from '@metamask/messenger';
import type { PermissionControllerGetCaveatAction } from '@metamask/permission-controller';
import { describe, expect, it, vi } from 'vitest';

import { getPermittedEthAccounts } from './utils.js';

const ORIGIN = 'https://example.com';
const ACCOUNT_1 = '0x1111111111111111111111111111111111111111';
const ACCOUNT_2 = '0x2222222222222222222222222222222222222222';

const CAVEAT = {
  type: Caip25CaveatType,
  value: {
    requiredScopes: {},
    optionalScopes: {
      'eip155:1': { accounts: [`eip155:1:${ACCOUNT_1}`] },
      'eip155:137': { accounts: [`eip155:137:${ACCOUNT_2}`] },
    },
    sessionProperties: {},
    isMultichainOrigin: false,
  },
};

/**
 * Create a messenger with a `PermissionController:getCaveat` action that
 * returns the given caveat.
 *
 * @param caveat - The caveat to return, if any.
 * @returns The messenger and the action handler.
 */
function createMessenger(
  caveat?: typeof CAVEAT,
): Messenger<'PermissionController', PermissionControllerGetCaveatAction> {
  const getCaveat = vi.fn().mockReturnValue(caveat);

  const messenger = new Messenger<
    'PermissionController',
    PermissionControllerGetCaveatAction
  >({ namespace: 'PermissionController' });

  messenger.registerActionHandler('PermissionController:getCaveat', getCaveat);

  return messenger;
}

describe('getPermittedEthAccounts', () => {
  it('returns the accounts permitted on any scope', () => {
    const messenger = createMessenger(CAVEAT);

    expect(
      getPermittedEthAccounts({ messenger, origin: ORIGIN }),
    ).toStrictEqual([ACCOUNT_1, ACCOUNT_2]);
  });

  it('returns the accounts permitted on the given scope', () => {
    const messenger = createMessenger(CAVEAT);

    expect(
      getPermittedEthAccounts({
        messenger,
        origin: ORIGIN,
        scope: 'eip155:137',
      }),
    ).toStrictEqual([ACCOUNT_2]);
  });

  it('returns an empty array if the origin has no CAIP-25 permission', () => {
    const messenger = createMessenger();

    expect(
      getPermittedEthAccounts({ messenger, origin: ORIGIN }),
    ).toStrictEqual([]);
  });
});
