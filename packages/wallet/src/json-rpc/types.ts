import type { MethodHandler } from '@metamask/json-rpc-engine/v2';
import type { Json, JsonRpcParams } from '@metamask/utils';

import type { DefaultActions } from '../initialization/defaults.js';
import type { DefaultApiMiddlewareContext } from './handlers/types.js';

/**
 * A method handler that can be added to the default API. It may only use
 * messenger actions that are available on the wallet's root messenger, and no
 * hooks.
 */
export type WalletMethodHandler = MethodHandler<
  never,
  DefaultActions,
  JsonRpcParams,
  Json,
  DefaultApiMiddlewareContext
>;

/**
 * Additional method handlers, keyed by JSON-RPC method name.
 */
export type WalletMethodHandlers = Record<string, WalletMethodHandler>;

export type RpcOptions = {
  /**
   * Additional method handlers. These take precedence over the default implementations.
   */
  methodHandlers?: WalletMethodHandlers;
};
