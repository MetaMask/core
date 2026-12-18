import type { JsonRpcEngine } from '@metamask/json-rpc-engine';
import type {
  JsonRpcEngineV2,
  JsonRpcMiddleware,
  MiddlewareContext,
} from '@metamask/json-rpc-engine/v2';
import type { SubjectType } from '@metamask/permission-controller';
import type { Hex, Json, JsonRpcRequest } from '@metamask/utils';

export type MiddlewareContextValues = {
  networkClientId: string;
  origin: string;
  scope?: string;
};

export type DefaultMiddlewareContext =
  MiddlewareContext<MiddlewareContextValues>;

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
  DefaultMiddlewareContext
>;

/**
 * A v2 engine that can be injected into the wallet's JSON-RPC engines.
 */
export type WalletEngine = JsonRpcEngineV2<
  JsonRpcRequest,
  DefaultMiddlewareContext
>;

/**
 * A utility type for supporting both a v1 and a v2 engine.
 */
export type AnyJsonRpcEngine = JsonRpcEngine | WalletEngine;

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
  prePermissions?: AnyJsonRpcEngine;

  /**
   * An engine that runs after the permission check, and so only sees permitted
   * requests.
   */
  postPermissions?: AnyJsonRpcEngine;
};

export type GetCapabilities = (params: {
  /**
   * The address to get the capabilities for.
   */
  address: string;
  /**
   * The EVM chain IDs permitted by the session. Empty when none.
   */
  chainIds: Hex[];
}) => Promise<Record<Hex, Record<string, Json>>>;

export type RpcOptions = {
  /**
   * A function that returns the EIP-5792 capabilities of an account, keyed by
   * chain ID. It is used by the Multichain/CAIP API, e.g. for
   * `wallet_createSession` and `wallet_getSession`. Defaults to returning no
   * capabilities.
   */
  getCapabilities?: GetCapabilities;

  /**
   * A function that creates additional engines for a connection. It is called
   * once per API (EIP-1193 and CAIP) for every connection, and the returned
   * engines are injected into that API's engine. Both legacy (v1) and v2
   * engines are supported. Notifications emitted by injected engines are not
   * forwarded.
   */
  createEngines?: (connection: RpcConnection) => InjectedEngines;

  /**
   * Additional method handlers. These take precedence over the default implementations.
   */
  methodHandlers?: WalletMethodHandlers;
};
