import { createEngineStream } from '@metamask/json-rpc-middleware-stream';
import ObjectMultiplex from '@metamask/object-multiplex';
import type { SubjectType } from '@metamask/permission-controller';
import type { Duplex } from 'readable-stream';
import { pipeline } from 'readable-stream';

import type {
  DefaultActions,
  DefaultEvents,
  RootMessenger,
} from '../initialization/defaults.js';
import { createDuplicateRequestFilterStream } from './duplicate-filter-stream.js';
import { createEip1193Engine } from './engines/eip1193.js';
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
  const { engine, destroy } = createEip1193Engine(options);
  // TODO: Determine how to port this to v2.
  const providerStream = createEngineStream({ engine });
  const mux = setupMultiplex(stream);

  // TODO: Refactor to support CAIP stream/engine
  const eipStream = mux.createStream(METAMASK_EIP_1193_PROVIDER);
  const caipStream = mux.createStream(METAMASK_CAIP_MULTICHAIN_PROVIDER);

  pipeline(
    eipStream,
    createDuplicateRequestFilterStream(),
    providerStream,
    eipStream,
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
