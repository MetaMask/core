import {
  Caip25CaveatMutators,
  Caip25CaveatType,
  Caip25EndowmentPermissionName,
  getCaipAccountIdsFromCaip25CaveatValue,
} from '@metamask/chain-agnostic-permission';
import type { Caip25CaveatValue } from '@metamask/chain-agnostic-permission';
import type {
  JsonRpcEngineEndCallback,
  JsonRpcEngineNextCallback,
  MethodHandler,
} from '@metamask/json-rpc-engine';
import type { Messenger } from '@metamask/messenger';
import {
  CaveatMutatorOperation,
  PermissionDoesNotExistError,
  UnrecognizedSubjectError,
} from '@metamask/permission-controller';
import type {
  PermissionControllerGetCaveatAction,
  PermissionControllerRevokePermissionAction,
  PermissionControllerUpdateCaveatAction,
} from '@metamask/permission-controller';
import { rpcErrors } from '@metamask/rpc-errors';
import { isObject } from '@metamask/utils';
import type {
  Json,
  JsonRpcRequest,
  PendingJsonRpcResponse,
} from '@metamask/utils';

import type { Caip25Caveat } from './types.js';

export type WalletRevokeSessionActions =
  | PermissionControllerGetCaveatAction
  | PermissionControllerUpdateCaveatAction
  | PermissionControllerRevokePermissionAction;

type WalletRevokeSessionMessenger = Messenger<
  string,
  WalletRevokeSessionActions
>;

type WalletRevokeSessionParams = { scopes?: string[] };

/**
 * Check whether the given error is a permission error.
 *
 * @param error - The error to check.
 * @returns Whether the error is a permission error.
 */
function isPermissionError(error: unknown) {
  if (
    !isObject(error) ||
    !('name' in error) ||
    typeof error.name !== 'string'
  ) {
    return false;
  }

  return [
    UnrecognizedSubjectError.name,
    PermissionDoesNotExistError.name,
  ].includes(error.name);
}

/**
 * Revokes specific session scopes from an existing caveat.
 * Fully revokes permission if no accounts remain permitted after iterating through scopes.
 *
 * @param messenger - The messenger.
 * @param scopes - Array of scope strings to remove from the caveat.
 * @param origin - The origin whose session is being revoked.
 */
function partialRevokePermissions(
  messenger: WalletRevokeSessionMessenger,
  scopes: string[],
  origin: string,
) {
  const caveat = messenger.call(
    'PermissionController:getCaveat',
    origin,
    Caip25EndowmentPermissionName,
    Caip25CaveatType,
  ) as Caip25Caveat | undefined;
  if (!caveat) {
    return;
  }

  let updatedCaveatValue = caveat.value;

  for (const scopeString of scopes) {
    const result = Caip25CaveatMutators[Caip25CaveatType].removeScope(
      updatedCaveatValue,
      scopeString,
    );

    // If operation is a Noop, it means a scope was passed that was not present in the permission, so we proceed with the loop
    if (result.operation === CaveatMutatorOperation.Noop) {
      continue;
    }

    updatedCaveatValue = result?.value ?? {
      requiredScopes: {},
      optionalScopes: {},
      sessionProperties: {},
      isMultichainOrigin: true,
    };
  }

  const caipAccountIds =
    getCaipAccountIdsFromCaip25CaveatValue(updatedCaveatValue);

  // We fully revoke permission if no accounts are left after scope removal loop.
  if (caipAccountIds.length) {
    messenger.call(
      'PermissionController:updateCaveat',
      origin,
      Caip25EndowmentPermissionName,
      Caip25CaveatType,
      updatedCaveatValue,
    );
  } else {
    messenger.call(
      'PermissionController:revokePermission',
      origin,
      Caip25EndowmentPermissionName,
    );
  }
}

/**
 * Handler for the `wallet_revokeSession` RPC method as specified by [CAIP-285](https://chainagnostic.org/CAIPs/caip-285).
 * The implementation below deviates from the linked spec in that it ignores the `sessionId` param
 * and instead revokes the singular session for the origin if available. Additionally,
 * the handler also does not return an error if there is currently no active session and instead
 * returns true which is the same result returned if an active session was actually revoked.
 *
 * @param request - The JSON-RPC request object. Unused.
 * @param response - The JSON-RPC response object.
 * @param _next - The next middleware function. Unused.
 * @param end - The end callback function.
 * @param _hooks - The hooks object. Unused.
 * @param messenger - The messenger.
 * @returns Nothing.
 */
async function handleWalletRevokeSession(
  request: JsonRpcRequest<WalletRevokeSessionParams> & { origin: string },
  response: PendingJsonRpcResponse<Json>,
  _next: JsonRpcEngineNextCallback,
  end: JsonRpcEngineEndCallback,
  _hooks: Record<string, never>,
  messenger: WalletRevokeSessionMessenger,
) {
  try {
    if (request.params?.scopes?.length) {
      partialRevokePermissions(
        messenger,
        request.params.scopes,
        request.origin,
      );
    } else {
      messenger.call(
        'PermissionController:revokePermission',
        request.origin,
        Caip25EndowmentPermissionName,
      );
    }
  } catch (err) {
    if (!isPermissionError(err)) {
      console.error(err);
      return end(rpcErrors.internal());
    }
  }

  response.result = true;
  return end();
}

export type WalletRevokeSessionHandler = MethodHandler<
  never,
  WalletRevokeSessionActions,
  WalletRevokeSessionParams,
  Json,
  { origin: string }
>;

export const walletRevokeSessionHandler = {
  implementation: handleWalletRevokeSession,
  actionNames: [
    'PermissionController:getCaveat',
    'PermissionController:updateCaveat',
    'PermissionController:revokePermission',
  ],
} satisfies WalletRevokeSessionHandler;
