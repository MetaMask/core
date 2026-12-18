import {
  createEthFilterMiddleware,
  createSubscriptionMiddleware,
} from '@metamask/eth-json-rpc-filters';
import {
  createOriginMiddleware,
  JsonRpcEngine,
} from '@metamask/json-rpc-engine';
import { asLegacyMiddleware } from '@metamask/json-rpc-engine/v2';
import type { JsonRpcMiddleware } from '@metamask/json-rpc-engine/v2';
import type { Messenger } from '@metamask/messenger';
import { createPermissionMiddleware } from '@metamask/permission-controller';
import { createSelectedNetworkMiddleware } from '@metamask/selected-network-controller';
import type { Json, JsonRpcRequest } from '@metamask/utils';

import type { LegacyApiActions } from '../handlers/index.js';
import { createDefaultApi } from '../middleware/default-api.js';
import { createLegacyApiMiddleware } from '../middleware/legacy-api.js';
import { createNetworkClientMiddleware } from '../middleware/network-client.js';
import { createUnsupportedMethodMiddleware } from '../middleware/unsupported-methods.js';
import type { ConnectProviderRpcOptions } from '../rpc.js';
import { injectEngine } from './utils.js';

export type CreateJsonRpcEngineOptions = Pick<
  ConnectProviderRpcOptions,
  'messenger' | 'origin' | 'subjectType' | 'rpcOptions'
>;

/**
 * Creates the engine serving the EIP-1193 API for a connection.
 *
 * @param options - The engine options.
 * @param options.messenger - The root messenger of the wallet.
 * @param options.origin - The origin of the connecting subject.
 * @param options.subjectType - The type of the connecting subject.
 * @param options.rpcOptions - Optional configuration for the engine, such as
 * injected engines.
 * @returns The engine, and a function that destroys it along with any injected
 * engines.
 */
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

  // For legacy reasons, some methods (e.g. `eth_accounts`) are handled before
  // the permission check.
  engine.push(
    asLegacyMiddleware(
      // TODO: Remove this cast. The handlers require actions from
      // AccountTreeController, which is not yet part of the Wallet library, so
      // the root messenger is not assignable to the expected messenger type.
      createLegacyApiMiddleware(
        messenger as unknown as Messenger<string, LegacyApiActions>,
      ) as unknown as JsonRpcMiddleware<JsonRpcRequest, Json>,
    ),
  );

  engine.push(createPermissionMiddleware({ messenger, origin }));

  injectEngine(engine, postPermissions);

  const proxyClient = messenger.call(
    'SelectedNetworkController:getProviderAndBlockTracker',
    origin,
  );

  engine.push(createEthFilterMiddleware(proxyClient));
  const subscription = createSubscriptionMiddleware(proxyClient);
  engine.push(subscription.middleware);

  // TODO: Determine how to port this to v2.
  subscription.events.on('notification', (message) =>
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
      // TODO: Remove this cast.
      // Since we are mixing v1 and v2 middleware, we cannot guarantee the expected context statically.
      createNetworkClientMiddleware(
        messenger,
        true,
      ) as unknown as JsonRpcMiddleware<JsonRpcRequest, Json>,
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
