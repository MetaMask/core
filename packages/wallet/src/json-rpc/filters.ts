import untypedCreateFilterMiddleware from '@metamask/eth-json-rpc-filters';
import untypedCreateSubscriptionManager from '@metamask/eth-json-rpc-filters/subscriptionManager.js';
import type { JsonRpcMiddleware } from '@metamask/json-rpc-engine';
import type {
  BlockTrackerProxy,
  ProviderProxy,
} from '@metamask/network-controller';
import type { Json, JsonRpcParams } from '@metamask/utils';

export type FilterMiddlewareOptions = {
  blockTracker: BlockTrackerProxy;
  provider: ProviderProxy;
};

export type SubscriptionManager = {
  events: {
    on(event: 'notification', listener: (message: Json) => void): unknown;
  };
  middleware: JsonRpcMiddleware<JsonRpcParams, Json>;
};

/**
 * Creates a middleware that handles `eth_*Filter` methods.
 *
 * `@metamask/eth-json-rpc-filters` ships without types, so this is a typed
 * reference to it.
 */
export const createFilterMiddleware = untypedCreateFilterMiddleware as (
  options: FilterMiddlewareOptions,
) => JsonRpcMiddleware<JsonRpcParams, Json>;

/**
 * Creates a manager that handles `eth_subscribe` and `eth_unsubscribe`.
 *
 * `@metamask/eth-json-rpc-filters` ships without types, so this is a typed
 * reference to it.
 */
export const createSubscriptionManager = untypedCreateSubscriptionManager as (
  options: FilterMiddlewareOptions,
) => SubscriptionManager;
