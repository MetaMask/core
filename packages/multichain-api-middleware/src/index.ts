export { methodHandlers } from './handlers/index.js';
export type { MethodHandlerHooks } from './handlers/index.js';

export { multichainMethodCallValidatorMiddleware } from './middlewares/multichainMethodCallValidatorMiddleware.js';
export { MultichainMiddlewareManager } from './middlewares/MultichainMiddlewareManager.js';
export { MultichainSubscriptionManager } from './middlewares/MultichainSubscriptionManager.js';
export { MultichainApiNotifications } from './handlers/types.js';

export {
  createSessionCapabilitiesCache,
  SESSION_CAPABILITIES_FRESH_MS,
  SESSION_CAPABILITIES_NOT_READY_MESSAGE,
} from './sessionCapabilitiesCache.js';
export type {
  SessionCapabilities,
  SessionCapabilitiesCache,
  SessionCapabilitiesCacheOptions,
} from './sessionCapabilitiesCache.js';
