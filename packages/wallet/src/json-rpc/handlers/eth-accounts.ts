import { sortAddressesByLastSelected } from '@metamask/chain-agnostic-permission';
import type { GetLastSelectedActions } from '@metamask/chain-agnostic-permission';
import type { MethodHandler } from '@metamask/json-rpc-engine/v2';
import type { JsonRpcParams } from '@metamask/utils';

import type { DefaultMiddlewareContext } from '../types.js';
import { getPermittedEthAccounts } from './utils.js';
import type { GetPermittedEthAccountsActions } from './utils.js';

export type EthAccountsActions =
  | GetLastSelectedActions
  | GetPermittedEthAccountsActions;

export type EthAccountsHandler = MethodHandler<
  never,
  EthAccountsActions,
  JsonRpcParams,
  string[],
  DefaultMiddlewareContext
>;

/**
 * Handler for `eth_accounts`. Returns the accounts the requesting origin is
 * permitted to use, sorted by last selected (most recent first), or an empty
 * array if it has no permission.
 */
export const ethAccountsHandler = {
  actionNames: [
    'PermissionController:getCaveat',
    'AccountTreeController:getAccountContextByAddress',
    'AccountTreeController:getAccountGroupObject',
  ],
  implementation: ({ context, messenger }): string[] => {
    const origin = context.assertGet('origin');
    const permittedAccounts = getPermittedEthAccounts({ messenger, origin });
    return sortAddressesByLastSelected(messenger, permittedAccounts);
  },
} satisfies EthAccountsHandler;
