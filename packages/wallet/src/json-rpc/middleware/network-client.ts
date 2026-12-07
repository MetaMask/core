import type { JsonRpcMiddleware } from '@metamask/json-rpc-engine/v2';
import type { Messenger } from '@metamask/messenger';
import type { NetworkControllerGetNetworkClientByIdAction } from '@metamask/network-controller';
import type { Json, JsonRpcRequest } from '@metamask/utils';

import type { DefaultApiMiddlewareContext } from '../handlers/types.js';

/**
 * Creates a middleware that forwards the request to the network client identified by `networkClientId` in the request context.
 *
 * @param messenger - A messenger that permits `NetworkController:getNetworkClientById`.
 * @returns The middleware.
 */
export function createNetworkClientMiddleware(
  messenger: Messenger<string, NetworkControllerGetNetworkClientByIdAction>,
): JsonRpcMiddleware<JsonRpcRequest, Json, DefaultApiMiddlewareContext> {
  return async ({ request, context }) => {
    const { provider } = messenger.call(
      'NetworkController:getNetworkClientById',
      context.assertGet('networkClientId'),
    );
    return await provider.request(request);
  };
}
