import type { NormalizedScopesObject } from '@metamask/chain-agnostic-permission';
import {
  Caip25CaveatType,
  Caip25EndowmentPermissionName,
  getSessionProperties,
  getSessionScopes,
} from '@metamask/chain-agnostic-permission';
import type {
  JsonRpcEngineEndCallback,
  JsonRpcEngineNextCallback,
  MethodHandler,
} from '@metamask/json-rpc-engine';
import type { Messenger } from '@metamask/messenger';
import type { PermissionControllerGetCaveatAction } from '@metamask/permission-controller';
import type { MultichainRoutingServiceGetSupportedMethodsAction } from '@metamask/snaps-controllers';
import type {
  Json,
  JsonRpcParams,
  JsonRpcRequest,
  PendingJsonRpcResponse,
} from '@metamask/utils';

import type {
  Caip25Caveat,
  GetCapabilitiesHook,
  SortAccountIdsByLastSelectedHook,
} from './types.js';

type WalletGetSessionResult = {
  sessionScopes: NormalizedScopesObject;
  sessionProperties: Record<string, Json>;
};

export type WalletGetSessionHooks = SortAccountIdsByLastSelectedHook &
  GetCapabilitiesHook;

export type WalletGetSessionActions =
  | PermissionControllerGetCaveatAction
  | MultichainRoutingServiceGetSupportedMethodsAction;

/**
 * Handler for the `wallet_getSession` RPC method as specified by [CAIP-312](https://chainagnostic.org/CAIPs/caip-312).
 * The implementation below deviates from the linked spec in that it ignores the `sessionId` param entirely,
 * and that an empty object is returned for the `sessionScopes` result rather than throwing an error if there
 * is no active session for the origin.
 *
 * @param request - The request object.
 * @param response - The response object.
 * @param _next - The next middleware function. Unused.
 * @param end - The end function.
 * @param hooks - The hooks object.
 * @param hooks.sortAccountIdsByLastSelected - A function that accepts an array of CaipAccountId and returns an array of CaipAccountId sorted by corresponding last selected account in the wallet.
 * @param hooks.getCapabilities - A function that returns the capabilities for a given address.
 * @param messenger - The messenger.
 * @returns Nothing.
 */
async function handleWalletGetSession(
  request: JsonRpcRequest & { origin: string },
  response: PendingJsonRpcResponse<WalletGetSessionResult>,
  _next: JsonRpcEngineNextCallback,
  end: JsonRpcEngineEndCallback,
  hooks: WalletGetSessionHooks,
  messenger: Messenger<string, WalletGetSessionActions>,
) {
  const caveat = messenger.call(
    'PermissionController:getCaveat',
    request.origin,
    Caip25EndowmentPermissionName,
    Caip25CaveatType,
  ) as Caip25Caveat | undefined;

  if (!caveat) {
    response.result = { sessionScopes: {}, sessionProperties: {} };
    return end();
  }

  response.result = {
    sessionScopes: getSessionScopes(caveat.value, {
      getNonEvmSupportedMethods: (scope) =>
        messenger.call('MultichainRoutingService:getSupportedMethods', scope),
      sortAccountIdsByLastSelected: hooks.sortAccountIdsByLastSelected,
    }),
    sessionProperties: await getSessionProperties(caveat.value, {
      getCapabilities: hooks.getCapabilities,
    }),
  };
  return end();
}

export type WalletGetSessionHandler = MethodHandler<
  WalletGetSessionHooks,
  WalletGetSessionActions,
  JsonRpcParams,
  WalletGetSessionResult,
  { origin: string }
>;

export const walletGetSessionHandler = {
  implementation: handleWalletGetSession,
  hookNames: {
    sortAccountIdsByLastSelected: true,
    getCapabilities: true,
  },
  actionNames: [
    'PermissionController:getCaveat',
    'MultichainRoutingService:getSupportedMethods',
  ],
} satisfies WalletGetSessionHandler;
