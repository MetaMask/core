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
import { defaultMethodHandlers } from './handlers/index.js';
import type { DefaultApiMiddlewareContext } from './handlers/types.js';
import type { WalletMethodHandlers } from './types.js';

export type CreateDefaultApiOptions = {
  messenger: RootMessenger<DefaultActions, DefaultEvents>;
  methodHandlers?: WalletMethodHandlers;
};

/**
 * Creates the middleware implementing the wallet's default JSON-RPC API.
 *
 * Method handlers declare the messenger actions they need and receive a
 * messenger restricted to those actions.
 *
 * @param options - Options bag.
 * @param options.messenger - The root messenger.
 * @param options.methodHandlers - Additional method handlers. These take
 * precedence over the default implementations.
 * @returns A list of middleware, to be run in order.
 */
export function createDefaultApi({
  messenger,
  methodHandlers = {},
}: CreateDefaultApiOptions): JsonRpcMiddleware<
  JsonRpcRequest,
  Json,
  DefaultApiMiddlewareContext
>[] {
  const handlers: WalletMethodHandlers = {
    ...defaultMethodHandlers,
    ...methodHandlers,
  };

  return [
    createMethodMiddleware<typeof handlers, DefaultApiMiddlewareContext>({
      handlers,
      messenger,
      hooks: {},
    }),

    createScaffoldMiddleware<DefaultApiMiddlewareContext>({
      eth_syncing: false,
      // TODO:
      web3_clientVersion: `MetaMask/v1.0.0`,
    }),
  ];
}
