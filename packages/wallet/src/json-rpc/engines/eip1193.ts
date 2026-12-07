import {
  createOriginMiddleware,
  JsonRpcEngine,
} from '@metamask/json-rpc-engine';
import { asLegacyMiddleware } from '@metamask/json-rpc-engine/v2';
import type { JsonRpcMiddleware } from '@metamask/json-rpc-engine/v2';
import { createPermissionMiddleware } from '@metamask/permission-controller';
import { createSelectedNetworkMiddleware } from '@metamask/selected-network-controller';
import type { Json, JsonRpcRequest } from '@metamask/utils';

import { createDefaultApi } from '../default-api.js';
import {
  createFilterMiddleware,
  createSubscriptionManager,
} from '../middleware/filters.js';
import { createNetworkClientMiddleware } from '../middleware/network-client.js';
import { createUnsupportedMethodMiddleware } from '../middleware/unsupported-methods.js';
import type { ConnectProviderRpcOptions } from '../rpc.js';
import { injectEngine } from './utils.js';

export type CreateJsonRpcEngineOptions = Pick<
  ConnectProviderRpcOptions,
  'messenger' | 'origin' | 'subjectType' | 'rpcOptions'
>;

export function createEip1193Engine({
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
      api: 'eip1193',
    }) ?? {};

  engine.push(createOriginMiddleware(origin));

  engine.push(createSelectedNetworkMiddleware(messenger));

  injectEngine(engine, prePermissions);

  engine.push(createUnsupportedMethodMiddleware());

  // In extension this is gated with a SubjectType check, verify if still used.
  engine.push(createPermissionMiddleware({ messenger, origin }));

  injectEngine(engine, postPermissions);

  const proxyClient = messenger.call(
    'SelectedNetworkController:getProviderAndBlockTracker',
    origin,
  );

  engine.push(createFilterMiddleware(proxyClient));
  const subscriptionManager = createSubscriptionManager(proxyClient);
  engine.push(subscriptionManager.middleware);

  // TODO: Determine how to port this to v2.
  subscriptionManager.events.on('notification', (message) =>
    engine.emit('notification', message),
  );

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
