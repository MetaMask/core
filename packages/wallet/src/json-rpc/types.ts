import type { JsonRpcEngine } from '@metamask/json-rpc-engine';
import type {
  JsonRpcEngineV2,
  JsonRpcMiddleware,
  MethodHandler,
} from '@metamask/json-rpc-engine/v2';
import type { SubjectType } from '@metamask/permission-controller';
import type { Json, JsonRpcParams, JsonRpcRequest } from '@metamask/utils';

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

/**
 * A middleware that can be used in an injected v2 engine.
 */
export type WalletMiddleware = JsonRpcMiddleware<
  JsonRpcRequest,
  Json,
  DefaultApiMiddlewareContext
>;

/**
 * A v2 engine that can be injected into the wallet's JSON-RPC engines.
 */
export type WalletEngineV2 = JsonRpcEngineV2<
  JsonRpcRequest,
  DefaultApiMiddlewareContext
>;

/**
 * An engine that can be injected into the wallet's JSON-RPC engines, either a
 * legacy (v1) or a v2 engine.
 */
export type InjectedEngine = JsonRpcEngine | WalletEngineV2;

/**
 * Describes a single connection for which engines are being created.
 */
export type RpcConnection = {
  /**
   * The origin of the connecting subject.
   */
  origin: string;

  /**
   * The type of the connecting subject.
   */
  subjectType: SubjectType;

  /**
   * The API that the engines will be added to.
   */
  api: 'eip1193' | 'caip';
};

/**
 * Engines to inject into the engine of a connection. They are destroyed when
 * the connection closes.
 */
export type InjectedEngines = {
  /**
   * An engine that runs before the permission check, and so sees requests that
   * may be rejected as unauthorized.
   */
  prePermissions?: InjectedEngine;

  /**
   * An engine that runs after the permission check, and so only sees permitted
   * requests.
   */
  postPermissions?: InjectedEngine;
};

export type RpcOptions = {
  /**
   * Additional method handlers. These take precedence over the default implementations.
   */
  methodHandlers?: WalletMethodHandlers;

  /**
   * A function that creates additional engines for a connection. It is called
   * once per API (EIP-1193 and CAIP) for every connection, and the returned
   * engines are injected into that API's engine. Both legacy (v1) and v2
   * engines are supported. Notifications emitted by injected engines are not
   * forwarded.
   */
  createEngines?: (connection: RpcConnection) => InjectedEngines;
};
