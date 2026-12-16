import {
  Caip25CaveatType,
  Caip25EndowmentPermissionName,
  getEthAccounts,
  getEthAccountsForScope,
} from '@metamask/chain-agnostic-permission';
import type { Caip25CaveatValue } from '@metamask/chain-agnostic-permission';
import type { Messenger } from '@metamask/messenger';
import type { PermissionControllerGetCaveatAction } from '@metamask/permission-controller';
import type { CaipChainId, Hex } from '@metamask/utils';

/**
 * The messenger actions required by {@link getPermittedEthAccounts}.
 */
export type GetPermittedEthAccountsActions =
  PermissionControllerGetCaveatAction;

/**
 * Gets the Ethereum accounts that an origin has been permitted to use, in the
 * order they are stored in the origin's CAIP-25 permission. Returns an empty
 * array if the origin has no CAIP-25 permission.
 *
 * @param options - Options bag.
 * @param options.messenger - A messenger that permits {@link GetPermittedEthAccountsActions}.
 * @param options.origin - The requesting origin.
 * @param options.scope - If specified, only the accounts permitted on this
 * scope are returned. Otherwise, the accounts permitted on any scope are
 * returned.
 * @returns The permitted accounts.
 */
export function getPermittedEthAccounts({
  messenger,
  origin,
  scope,
}: {
  messenger: Messenger<string, GetPermittedEthAccountsActions>;
  origin: string;
  scope?: CaipChainId | undefined;
}): Hex[] {
  const caveat = messenger.call(
    'PermissionController:getCaveat',
    origin,
    Caip25EndowmentPermissionName,
    Caip25CaveatType,
  );

  const value = caveat?.value as Caip25CaveatValue | undefined;
  if (!value) {
    return [];
  }

  return scope ? getEthAccountsForScope(value, scope) : getEthAccounts(value);
}
