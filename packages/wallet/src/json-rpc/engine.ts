import { providerAsMiddleware } from '@metamask/eth-json-rpc-middleware';
import {
  createOriginMiddleware,
  JsonRpcEngine,
} from '@metamask/json-rpc-engine';
import { asLegacyMiddleware } from '@metamask/json-rpc-engine/v2';
import type { JsonRpcMiddleware } from '@metamask/json-rpc-engine/v2';
import { createEngineStream } from '@metamask/json-rpc-middleware-stream';
import ObjectMultiplex from '@metamask/object-multiplex';
import { createPermissionMiddleware } from '@metamask/permission-controller';
import type { SubjectType } from '@metamask/permission-controller';
import { createSelectedNetworkMiddleware } from '@metamask/selected-network-controller';
import type { Json, JsonRpcRequest } from '@metamask/utils';
import type { Duplex } from 'readable-stream';
import { pipeline } from 'readable-stream';

import type {
  DefaultActions,
  DefaultEvents,
  RootMessenger,
} from '../initialization/defaults.js';
import { createDefaultApi } from './default-api.js';
import { createDuplicateRequestFilterStream } from './duplicate-filter-stream.js';
import {
  createFilterMiddleware,
  createSubscriptionManager,
} from './filters.js';
import { createUnsupportedMethodMiddleware } from './middleware/unsupported-methods.js';
import type { RpcOptions } from './types.js';

const METAMASK_EIP_1193_PROVIDER = 'metamask-provider';
const METAMASK_CAIP_MULTICHAIN_PROVIDER = 'metamask-multichain-provider';

export type ConnectProviderRpcOptions = {
  messenger: RootMessenger<DefaultActions, DefaultEvents>;
  origin: string;
  subjectType: SubjectType;
  stream: Duplex;
  rpcOptions?: RpcOptions;
};

export function connectProviderRpc(options: ConnectProviderRpcOptions): void {
  const { stream } = options;
  const { engine, destroy } = createJsonRpcEngine(options);
  // TODO: Determine how to port this to v2.
  const providerStream = createEngineStream({ engine });
  const mux = setupMultiplex(stream);

  // TODO: Refactor to support CAIP stream/engine
  const outStream = mux.createStream(METAMASK_EIP_1193_PROVIDER);

  pipeline(
    outStream,
    createDuplicateRequestFilterStream(),
    providerStream,
    outStream,
    (error) => {
      destroy();
      if (error && !error.message?.match('Premature close')) {
        console.error(error);
      }
    },
  );
}

/**
 * Sets up stream multiplexing for the given stream.
 *
 * @param connectionStream - The stream to mux.
 * @returns The multiplexed stream.
 */
export function setupMultiplex(connectionStream: Duplex): ObjectMultiplex {
  const mux = new ObjectMultiplex();
  pipeline(connectionStream, mux, connectionStream, (error) => {
    if (error && !error.message?.match('Premature close')) {
      console.error(error);
    }
  });
  return mux;
}

export type CreateJsonRpcEngineOptions = Pick<
  ConnectProviderRpcOptions,
  'messenger' | 'origin' | 'rpcOptions'
>;

function createJsonRpcEngine({
  messenger,
  origin,
  rpcOptions,
}: CreateJsonRpcEngineOptions): { engine: JsonRpcEngine; destroy: () => void } {
  const engine = new JsonRpcEngine();

  engine.push(createOriginMiddleware(origin));

  engine.push(createSelectedNetworkMiddleware(messenger));

  // Inject pre-permissions here.

  engine.push(createUnsupportedMethodMiddleware());

  // In extension this is gated with a SubjectType check, verify if still used.
  engine.push(createPermissionMiddleware({ messenger, origin }));

  // Inject post-permissions here.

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

  engine.push(providerAsMiddleware(proxyClient.provider));

  const destroy = (): void => {
    engine.destroy();
  };

  return { engine, destroy };
}
