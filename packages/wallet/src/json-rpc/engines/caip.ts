import {
  createOriginMiddleware,
  JsonRpcEngine,
  createMethodMiddleware,
} from '@metamask/json-rpc-engine';
import { asLegacyMiddleware } from '@metamask/json-rpc-engine/v2';
import type { JsonRpcMiddleware } from '@metamask/json-rpc-engine/v2';
import {
  multichainMethodCallValidatorMiddleware,
  methodHandlers as multichainMethodHandlers,
} from '@metamask/multichain-api-middleware';
import { createPermissionMiddleware } from '@metamask/permission-controller';
import type { Json, JsonRpcRequest } from '@metamask/utils';

import { createDefaultApi } from '../default-api.js';
import {
  createUnsupportedMethodMiddleware,
  UNSUPPORTED_RPC_METHODS,
} from '../middleware/unsupported-methods.js';
import { ConnectProviderRpcOptions } from '../rpc.js';

export type CreateJsonRpcEngineOptions = Pick<
  ConnectProviderRpcOptions,
  'messenger' | 'origin' | 'rpcOptions'
>;

const CAIP_API_UNSUPPORTED_METHODS = new Set([
  ...UNSUPPORTED_RPC_METHODS,
  'eth_requestAccounts',
  'eth_accounts',
]);

export function createCaipEngine({
  messenger,
  origin,
  rpcOptions,
}: CreateJsonRpcEngineOptions): { engine: JsonRpcEngine; destroy: () => void } {
  const engine = new JsonRpcEngine();

  engine.push(createOriginMiddleware(origin));

  // Inject pre-permissions here.

  engine.push(multichainMethodCallValidatorMiddleware);

  // TODO: Use v2.
  engine.push(
    createMethodMiddleware({
      handlers: multichainMethodHandlers,
      hooks: {},
    }),
  );

  engine.push(createUnsupportedMethodMiddleware(CAIP_API_UNSUPPORTED_METHODS));

  // This is not used in extension, but it probably should be?
  engine.push(createPermissionMiddleware({ messenger, origin }));

  // Inject post-permissions here.

  // TODO: Subscriptions

  // TODO: Remove this cast. The default API expects `origin` and
  // `networkClientId` in its context, which the legacy engine cannot guarantee
  // statically. They are populated by the origin and selected network
  // middleware above.
  engine.push(
    asLegacyMiddleware(
      ...(createDefaultApi({
        messenger,
        methodHandlers: rpcOptions?.methodHandlers,
      }) as unknown as JsonRpcMiddleware<JsonRpcRequest, Json>[]),
    ),
  );

  engine.push(async (request, response, _next, end) => {
    const { provider } = messenger.call(
      'NetworkController:getNetworkClientById',
      request.networkClientId,
    );
    response.result = await provider.request(request);
    return end();
  });

  const destroy = (): void => {
    engine.destroy();
  };

  return { engine, destroy };
}
