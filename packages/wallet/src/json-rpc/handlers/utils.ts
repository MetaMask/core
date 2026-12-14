import {
  Caip25CaveatType,
  Caip25EndowmentPermissionName,
  getEthAccounts,
  getEthAccountsForScope,
} from '@metamask/chain-agnostic-permission';
import type { Caip25CaveatValue } from '@metamask/chain-agnostic-permission';
import type { Messenger } from '@metamask/messenger';
import type { NetworkControllerGetNetworkClientByIdAction } from '@metamask/network-controller';
import type { PermissionControllerGetCaveatAction } from '@metamask/permission-controller';
import { providerErrors, rpcErrors } from '@metamask/rpc-errors';
import type { CaipChainId, Hex } from '@metamask/utils';
import { hexToBigInt, isHexAddress } from '@metamask/utils';

import type { DefaultMiddlewareContext } from '../types.js';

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

/**
 * The messenger actions required by {@link getRequestScope}.
 */
export type GetRequestScopeActions =
  NetworkControllerGetNetworkClientByIdAction;

/**
 * The messenger actions required by {@link validateAndNormalizePermittedAccount}.
 */
export type ValidateAndNormalizePermittedAccountActions =
  PermissionControllerGetCaveatAction;

/**
 * Determines the CAIP-2 scope of a request. Uses, in order of precedence: an
 * explicit chain ID (e.g. a `chainId` transaction param), the `scope` in the
 * request context, and the chain ID of the request's network client.
 *
 * @param options - Options bag.
 * @param options.messenger - A messenger that permits {@link GetRequestScopeActions}.
 * @param options.context - The request context.
 * @param options.chainId - An explicit chain ID, if the request specifies one.
 * @returns The CAIP-2 scope of the request.
 */
export function getRequestScope({
  messenger,
  context,
  chainId,
}: {
  messenger: Messenger<string, GetRequestScopeActions>;
  context: DefaultMiddlewareContext;
  chainId?: string | number | undefined;
}): CaipChainId {
  if (chainId) {
    // All variants of chain ID are assumed parseable by the BigInt constructor.
    return `eip155:${BigInt(chainId).toString(10)}`;
  }

  const contextScope = context.get('scope');
  if (contextScope) {
    return contextScope as CaipChainId;
  }

  const { configuration } = messenger.call(
    'NetworkController:getNetworkClientById',
    context.assertGet('networkClientId'),
  );
  return `eip155:${hexToBigInt(configuration.chainId).toString(10)}`;
}

/**
 * Validates that the given address is an account the origin has been permitted
 * to use, and returns it normalized (lowercase). Throws if the address is
 * malformed or not permitted.
 *
 * @param options - Options bag.
 * @param options.messenger - A messenger that permits {@link ValidateAndNormalizePermittedAccountActions}.
 * @param options.origin - The requesting origin.
 * @param options.scope - The scope the account must be permitted on. If
 * omitted, the account may be permitted on any scope.
 * @param options.address - The address to validate.
 * @returns The normalized address.
 */
export function validateAndNormalizePermittedAccount({
  messenger,
  origin,
  scope,
  address,
}: {
  messenger: Messenger<string, ValidateAndNormalizePermittedAccountActions>;
  origin: string;
  scope?: CaipChainId | undefined;
  address: string;
}): Hex {
  if (!isHexAddress(address)) {
    throw rpcErrors.invalidParams({
      message: `Invalid parameters: must provide an Ethereum address.`,
    });
  }

  const caveat = messenger.call(
    'PermissionController:getCaveat',
    origin,
    Caip25EndowmentPermissionName,
    Caip25CaveatType,
  );

  const value = caveat?.value as Caip25CaveatValue;

  if (!value) {
    throw providerErrors.unauthorized();
  }

  const permitted = scope
    ? getEthAccountsForScope(value, scope)
    : getEthAccounts(value);
  const normalized = address.toLowerCase() as Hex;

  if (!permitted.some((account) => account.toLowerCase() === normalized)) {
    throw providerErrors.unauthorized();
  }

  return normalized;
}
