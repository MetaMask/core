import type { JsonRpcMiddleware } from '@metamask/json-rpc-engine/v2';
import type { Messenger } from '@metamask/messenger';
import type {
  NetworkControllerGetNetworkClientByIdAction,
  NetworkControllerGetSelectedNetworkClientAction,
  NetworkControllerGetStateAction,
} from '@metamask/network-controller';
import { PermissionControllerHasPermissionsAction } from '@metamask/permission-controller';
import type { Json, JsonRpcRequest } from '@metamask/utils';

import type { DefaultMiddlewareContext } from '../types.js';

type NetworkClientMiddlewareActions =
  | NetworkControllerGetNetworkClientByIdAction
  | NetworkControllerGetStateAction
  | PermissionControllerHasPermissionsAction;

/**
 * Creates a middleware that forwards the request to the network client identified by `networkClientId` in the request context.
 *
 * @param messenger - A messenger that permits `NetworkController:getNetworkClientById`.
 * @param requirePermissions - Whether to require permissions in order to respect the `networkClientId` property
 * (for backwards compatiblity reasons).
 * @returns The middleware.
 */
export function createNetworkClientMiddleware(
  messenger: Messenger<string, NetworkClientMiddlewareActions>,
  requirePermissions: boolean = false,
): JsonRpcMiddleware<JsonRpcRequest, Json, DefaultMiddlewareContext> {
  return async ({ request, context }) => {
    // To match the behaviour of `SelectedNetworkController` we check whether the origin has permissions
    // before we consume the `networkClientId` from the request.
    const useRequestNetworkClientId =
      !requirePermissions ||
      (requirePermissions &&
        messenger.call(
          'PermissionController:hasPermissions',
          context.assertGet('origin'),
        ));

    const networkClientId = useRequestNetworkClientId
      ? context.assertGet('networkClientId')
      : messenger.call('NetworkController:getState').selectedNetworkClientId;

    const { provider } = messenger.call(
      'NetworkController:getNetworkClientById',
      networkClientId,
    );
    return await provider.request(request);
  };
}
