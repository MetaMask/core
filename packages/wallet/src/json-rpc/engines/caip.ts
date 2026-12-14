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
import type { Hex, Json, JsonRpcRequest } from '@metamask/utils';

import { createDefaultApi } from '../middleware/default-api.js';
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

/**
 * Creates the engine serving the CAIP/Multichain API for a connection.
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
      // TODO: Remove this cast. The handlers require actions from
      // AccountTreeController, which is not yet part of the Wallet library, so
      // the root messenger is not assignable to the expected messenger type.
      // Consumers that leverage non-EVM must register the appropriate messenger actions.
      messenger: messenger as unknown as NonNullable<
        Parameters<typeof createMethodMiddleware>[0]['messenger']
      >,
      hooks: {
        getCapabilities:
          rpcOptions?.getCapabilities ??
          (async (): Promise<Record<Hex, Record<string, Json>>> => ({})),
      },
    }),
  );

  engine.push(createUnsupportedMethodMiddleware(CAIP_API_UNSUPPORTED_METHODS));

  engine.push(createPermissionMiddleware({ messenger, origin }));

  injectEngine(engine, postPermissions);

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

  // TODO: Add multichain subscription logic here, this is currently handled in the clients.

  engine.push(
    asLegacyMiddleware(
      // TODO: Remove this cast.
      // Since we are mixing v1 and v2 middleware, we cannot guarantee the expected context statically.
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
