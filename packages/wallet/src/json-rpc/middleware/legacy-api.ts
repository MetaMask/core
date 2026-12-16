import { createMethodMiddleware } from '@metamask/json-rpc-engine/v2';
import type { JsonRpcMiddleware } from '@metamask/json-rpc-engine/v2';
import type { Json, JsonRpcRequest } from '@metamask/utils';

import type {
  DefaultActions,
  DefaultEvents,
  RootMessenger,
} from '../../initialization/defaults.js';
import { legacyMethodHandlers } from '../handlers/index.js';
import type { DefaultMiddlewareContext } from '../types.js';

/**
 * Creates the middleware implementing the methods that, for legacy reasons,
 * run before the permission middleware, such as `eth_accounts`. Requests for
 * other methods are passed on.
 *
 * @param messenger - The messenger.
 * @returns The middleware.
 */
export function createLegacyApiMiddleware(
  messenger: RootMessenger<DefaultActions, DefaultEvents>,
): JsonRpcMiddleware<JsonRpcRequest, Json, DefaultMiddlewareContext> {
  return createMethodMiddleware<
    typeof legacyMethodHandlers,
    DefaultMiddlewareContext
  >({
    handlers: legacyMethodHandlers,
    messenger,
  });
}
