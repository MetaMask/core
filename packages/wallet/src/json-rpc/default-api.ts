import {
  createMethodMiddleware,
  createScaffoldMiddleware,
} from '@metamask/json-rpc-engine/v2';
import type { JsonRpcMiddleware } from '@metamask/json-rpc-engine/v2';
import type { Json, JsonRpcRequest } from '@metamask/utils';

import type {
  DefaultActions,
  DefaultEvents,
  RootMessenger,
} from '../initialization/defaults.js';
import { defaultMethodHandlers } from './default/index.js';
import type { DefaultApiMiddlewareContext } from './default/types.js';

export type CreateDefaultApiOptions = {
  messenger: RootMessenger<DefaultActions, DefaultEvents>;
};

/**
 * Creates the middleware implementing the wallet's default JSON-RPC API.
 *
 * Method handlers declare the messenger actions they need and receive a
 * messenger restricted to those actions.
 *
 * @param options - Options bag.
 * @param options.messenger - The root messenger.
 * @returns A list of middleware, to be run in order.
 */
export function createDefaultApi({
  messenger,
}: CreateDefaultApiOptions): JsonRpcMiddleware<
  JsonRpcRequest,
  Json,
  DefaultApiMiddlewareContext
>[] {
  return [
    createScaffoldMiddleware<DefaultApiMiddlewareContext>({
      eth_syncing: false,
      // TODO:
      web3_clientVersion: `MetaMask/v1.0.0`,
    }),

    createMethodMiddleware<
      typeof defaultMethodHandlers,
      DefaultApiMiddlewareContext
    >({
      handlers: defaultMethodHandlers,
      messenger,
      hooks: {},
    }),
  ];
}
