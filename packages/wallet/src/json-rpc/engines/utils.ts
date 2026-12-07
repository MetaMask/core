import type { JsonRpcEngine } from '@metamask/json-rpc-engine';
import { asLegacyMiddleware } from '@metamask/json-rpc-engine/v2';
import type { JsonRpcMiddleware } from '@metamask/json-rpc-engine/v2';
import type { Json, JsonRpcRequest } from '@metamask/utils';

import type { WalletMiddleware } from '../types.js';

/**
 * Push v2 middleware onto a legacy engine.
 *
 * @param engine - The engine.
 * @param middleware - The middleware to push, in order.
 */
export function pushMiddleware(
  engine: JsonRpcEngine,
  middleware: WalletMiddleware[] = [],
): void {
  if (middleware.length === 0) {
    return;
  }

  // TODO: Remove this cast. The legacy engine cannot guarantee the context
  // that wallet middleware expects statically.
  engine.push(
    asLegacyMiddleware(
      ...(middleware as unknown as JsonRpcMiddleware<JsonRpcRequest, Json>[]),
    ),
  );
}
