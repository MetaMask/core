import type { JsonRpcEngine } from '@metamask/json-rpc-engine';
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
import { createCaipEngine } from './engines/caip.js';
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

export type WalletConnectProviderRpcOptions = Omit<
  ConnectProviderRpcOptions,
  'messenger'
>;

export type ConnectProviderRpcResult = {
  eip1193Engine: JsonRpcEngine;
  caipEngine: JsonRpcEngine;
  destroyEip1193Engine: () => void;
  destroyCaipEngine: () => void;
};

/**
 * Connects a provider stream to the wallet's JSON-RPC engines. The stream is
 * multiplexed into an EIP-1193 channel and a CAIP/Multichain channel, each
 * served by its own engine. The engines are destroyed when their channel
 * closes or when the consumer calls the destroy function.
 *
 * @param options - The connection options.
 * @param options.messenger - The root messenger of the wallet.
 * @param options.origin - The origin of the connecting subject.
 * @param options.subjectType - The type of the connecting subject.
 * @param options.stream - The duplex stream to the connecting subject.
 * @param options.rpcOptions - Optional configuration for the engines, such as
 * injected engines.
 * @returns The created engines and functions to destroy them.
 */
export function connectProviderRpc(
  options: ConnectProviderRpcOptions,
): ConnectProviderRpcResult {
  const { stream } = options;
  const { engine: eip1193Engine, destroy: destroyEip1193Engine } =
    createEip1193Engine(options);
  const { engine: caipEngine, destroy: destroyCaipEngine } =
    createCaipEngine(options);

  // TODO: Determine how to port this to v2.
  const eipProviderStream = createEngineStream({ engine: eip1193Engine });
  const caipProviderStream = createEngineStream({ engine: caipEngine });
  const mux = setupMultiplex(stream);

  const eipStream = mux.createStream(METAMASK_EIP_1193_PROVIDER);
  const caipStream = mux.createStream(METAMASK_CAIP_MULTICHAIN_PROVIDER);

  pipeline(
    eipStream,
    createDuplicateRequestFilterStream(),
    eipProviderStream,
    eipStream,
    (error) => {
      destroyEip1193Engine();
      if (error && !error.message?.match('Premature close')) {
        console.error(error);
      }
    },
  );

  pipeline(
    caipStream,
    createDuplicateRequestFilterStream(),
    caipProviderStream,
    caipStream,
    (error) => {
      destroyCaipEngine();
      if (error && !error.message?.match('Premature close')) {
        console.error(error);
      }
    },
  );

  return { eip1193Engine, caipEngine, destroyEip1193Engine, destroyCaipEngine };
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
