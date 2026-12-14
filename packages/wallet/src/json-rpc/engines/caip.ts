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
import { rpcErrors } from '@metamask/rpc-errors';
import type { Json, JsonRpcRequest } from '@metamask/utils';

import { createDefaultApi } from '../default-api.js';
import { createNetworkClientMiddleware } from '../middleware/network-client.js';
import {
  createUnsupportedMethodMiddleware,
  UNSUPPORTED_RPC_METHODS,
} from '../middleware/unsupported-methods.js';
import type { ConnectProviderRpcOptions } from '../rpc.js';
import { injectEngine } from './utils.js';

export type CreateJsonRpcEngineOptions = Pick<
  ConnectProviderRpcOptions,
  'messenger' | 'origin' | 'subjectType' | 'rpcOptions'
>;

const CAIP_API_UNSUPPORTED_METHODS = new Set([
  ...UNSUPPORTED_RPC_METHODS,
  'eth_requestAccounts',
  'eth_accounts',
]);

export function createCaipEngine({
  messenger,
  origin,
  subjectType,
  rpcOptions,
}: CreateJsonRpcEngineOptions): { engine: JsonRpcEngine; destroy: () => void } {
  const engine = new JsonRpcEngine();
  const { prePermissions, postPermissions } =
    rpcOptions?.createEngines?.({
      origin,
      subjectType,
      api: 'caip',
    }) ?? {};

  engine.push(createOriginMiddleware(origin));

  injectEngine(engine, prePermissions);

  engine.push(multichainMethodCallValidatorMiddleware);

  // TODO: Use v2.
  engine.push(
    createMethodMiddleware({
      handlers: multichainMethodHandlers,
      messenger,
      hooks: {
        // TODO
        getCapabilities: async () => ({}),
      },
    }),
  );

  engine.push(createUnsupportedMethodMiddleware(CAIP_API_UNSUPPORTED_METHODS));

  // This is not used in extension, but it probably should be?
  engine.push(createPermissionMiddleware({ messenger, origin }));

  injectEngine(engine, postPermissions);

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

  engine.push(
    asLegacyMiddleware(
      createNetworkClientMiddleware(messenger) as unknown as JsonRpcMiddleware<
        JsonRpcRequest,
        Json
      >,
    ),
  );

  const destroy = (): void => {
    Promise.all([
      Promise.resolve(engine.destroy()),
      prePermissions?.destroy(),
      postPermissions?.destroy(),
    ]).catch(console.error);
  };

  return { engine, destroy };
}
