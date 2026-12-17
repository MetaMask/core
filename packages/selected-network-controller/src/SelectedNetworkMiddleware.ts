import type { JsonRpcMiddleware } from '@metamask/json-rpc-engine';
import type { Messenger } from '@metamask/messenger';
import type { NetworkClientId } from '@metamask/network-controller';
import type { Json } from '@metamask/type-utils';
import type { JsonRpcParams, JsonRpcRequest } from '@metamask/utils';

import type { SelectedNetworkControllerGetNetworkClientIdForDomainAction } from './SelectedNetworkController-method-action-types.js';
import { SelectedNetworkControllerActionTypes } from './SelectedNetworkController.js';

export type SelectedNetworkMiddlewareJsonRpcRequest = JsonRpcRequest & {
  networkClientId?: NetworkClientId;
  origin?: string;
};

export const createSelectedNetworkMiddleware = (
  messenger: Messenger<
    string,
    SelectedNetworkControllerGetNetworkClientIdForDomainAction
  >,
): JsonRpcMiddleware<JsonRpcParams, Json> => {
  return (req: SelectedNetworkMiddlewareJsonRpcRequest, _, next) => {
    if (!req.origin) {
      throw new Error("Request object is lacking an 'origin'");
    }

    req.networkClientId = messenger.call(
      SelectedNetworkControllerActionTypes.getNetworkClientIdForDomain,
      req.origin,
    );
    return next();
  };
};
