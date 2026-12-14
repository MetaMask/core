import type { JsonRpcEngine } from '@metamask/json-rpc-engine';
import { asLegacyMiddleware } from '@metamask/json-rpc-engine/v2';
import type { JsonRpcEngineV2 } from '@metamask/json-rpc-engine/v2';
import type { JsonRpcRequest } from '@metamask/utils';

import type { AnyJsonRpcEngine } from '../types.js';

/**
 * Inject an engine onto a legacy engine, as a middleware.
 *
 * @param engine - The engine to inject into.
 * @param injectedEngine - The legacy or v2 engine to push.
 */
export function injectEngine(
  engine: JsonRpcEngine,
  injectedEngine?: AnyJsonRpcEngine,
): void {
  if (!injectedEngine) {
    return;
  }

  if ('push' in injectedEngine) {
    engine.push(injectedEngine.asMiddleware());
    return;
  }

  // TODO: Remove this cast. The legacy engine cannot guarantee the context
  // that wallet middleware expects statically.
  engine.push(
    asLegacyMiddleware(
      injectedEngine as unknown as JsonRpcEngineV2<JsonRpcRequest>,
    ),
  );
}
