import type { AnalyticsControllerTrackEventAction } from '@metamask/analytics-controller';
import type {
  ExternalScopeString,
  GetSessionScopesActions,
} from '@metamask/chain-agnostic-permission';
import {
  Caip25CaveatType,
  Caip25EndowmentPermissionName,
  assertIsInternalScopeString,
  getSessionScopes,
  parseScopeString,
} from '@metamask/chain-agnostic-permission';
import type {
  JsonRpcEngineEndCallback,
  JsonRpcEngineNextCallback,
  MethodHandler,
} from '@metamask/json-rpc-engine';
import type { Messenger } from '@metamask/messenger';
import type {
  NetworkControllerFindNetworkClientIdByChainIdAction,
  NetworkControllerGetStateAction,
} from '@metamask/network-controller';
import type { PermissionControllerGetCaveatAction } from '@metamask/permission-controller';
import { providerErrors, rpcErrors } from '@metamask/rpc-errors';
import type { MultichainRoutingServiceHandleRequestAction } from '@metamask/snaps-controllers';
import { isObject, KnownCaipNamespace, numberToHex } from '@metamask/utils';
import type {
  CaipChainId,
  Json,
  JsonRpcRequest,
  PendingJsonRpcResponse,
} from '@metamask/utils';

import {
  isDappTransactionErrorEnvelope,
  isDappTransactionMethod,
  trackDappTransactionFailed,
} from './dapp-transaction-failed-metrics.js';
import type { Caip25Caveat, GetMetricsOriginHook } from './types.js';

export type WalletInvokeMethodParams = {
  scope: ExternalScopeString;
  request: Pick<JsonRpcRequest, 'method' | 'params'>;
};

export type WalletInvokeMethodRequest =
  JsonRpcRequest<WalletInvokeMethodParams> & {
    origin: string;
  };

export type WalletInvokeMethodHooks = GetMetricsOriginHook;

export type WalletInvokeMethodActions =
  | AnalyticsControllerTrackEventAction
  | PermissionControllerGetCaveatAction
  | NetworkControllerFindNetworkClientIdByChainIdAction
  | NetworkControllerGetStateAction
  | MultichainRoutingServiceHandleRequestAction
  | GetSessionScopesActions;

/**
 * Handler for the `wallet_invokeMethod` RPC method as specified by [CAIP-27](https://chainagnostic.org/CAIPs/caip-27).
 * The implementation below deviates from the linked spec in that it ignores the `sessionId` param
 * and instead uses the singular session for the origin if available.
 *
 * @param request - The request object.
 * @param response - The response object. Unused.
 * @param next - The next middleware function.
 * @param end - The end function.
 * @param hooks - The hooks object.
 * @param hooks.getMetricsOrigin - An optional function that maps the request
 * origin to the origin reported on the `Dapp Transaction Failed` event.
 * @param messenger - The messenger.
 * @returns Nothing.
 */
async function handleWalletInvokeMethod(
  request: WalletInvokeMethodRequest,
  response: PendingJsonRpcResponse<Json>,
  next: JsonRpcEngineNextCallback,
  end: JsonRpcEngineEndCallback,
  hooks: WalletInvokeMethodHooks,
  messenger: Messenger<string, WalletInvokeMethodActions>,
) {
  if (!isObject(request.params)) {
    return end(rpcErrors.invalidParams({ data: { request } }));
  }

  const { scope, request: wrappedRequest } = request.params;
  assertIsInternalScopeString(scope);

  const caveat = messenger.call(
    'PermissionController:getCaveat',
    request.origin,
    Caip25EndowmentPermissionName,
    Caip25CaveatType,
  ) as Caip25Caveat | undefined;
  if (!caveat) {
    return end(providerErrors.unauthorized());
  }

  const scopeObject = getSessionScopes(caveat.value, messenger)[scope];

  if (!scopeObject?.methods?.includes(wrappedRequest.method)) {
    return end(providerErrors.unauthorized());
  }

  const { namespace, reference } = parseScopeString(scope);

  const isEvmRequest =
    (namespace === KnownCaipNamespace.Wallet &&
      (!reference || reference === KnownCaipNamespace.Eip155)) ||
    namespace === KnownCaipNamespace.Eip155;

  const unwrappedRequest = {
    ...request,
    scope,
    method: wrappedRequest.method,
    params: wrappedRequest.params,
  };

  if (isEvmRequest) {
    let networkClientId;
    if (namespace === KnownCaipNamespace.Wallet) {
      networkClientId = messenger.call(
        'NetworkController:getState',
      ).selectedNetworkClientId;
    } else if (namespace === KnownCaipNamespace.Eip155) {
      if (reference) {
        networkClientId = messenger.call(
          'NetworkController:findNetworkClientIdByChainId',
          numberToHex(parseInt(reference, 10)),
        );
      }
    }

    if (!networkClientId) {
      console.error(
        'failed to resolve network client for wallet_invokeMethod',
        request,
      );
      return end(rpcErrors.internal());
    }

    Object.assign(request, {
      ...unwrappedRequest,
      networkClientId,
    });
    return next();
  }

  const isDappTransaction = isDappTransactionMethod(wrappedRequest.method);

  try {
    const result = await messenger.call(
      'MultichainRoutingService:handleRequest',
      {
        connectedAddresses: scopeObject.accounts,
        origin: request.origin,
        // Type assertion: We know that scope is not "wallet" by now because it
        // is already being handled above.
        scope: scope as CaipChainId,
        request: unwrappedRequest,
      },
    );
    response.result = result;

    if (isDappTransaction && isDappTransactionErrorEnvelope(result)) {
      trackDappTransactionFailed(messenger, {
        origin: request.origin,
        scope,
        method: wrappedRequest.method,
        error: result.error,
        getMetricsOrigin: hooks.getMetricsOrigin,
      });
    }
  } catch (error) {
    if (isDappTransaction) {
      trackDappTransactionFailed(messenger, {
        origin: request.origin,
        scope,
        method: wrappedRequest.method,
        error,
        getMetricsOrigin: hooks.getMetricsOrigin,
      });
    }
    return end(error);
  }
  return end();
}

export type WalletInvokeMethodHandler = MethodHandler<
  WalletInvokeMethodHooks,
  WalletInvokeMethodActions,
  WalletInvokeMethodParams,
  Json,
  { origin: string }
>;

export const walletInvokeMethodHandler = {
  implementation: handleWalletInvokeMethod,
  hookNames: {
    getMetricsOrigin: true,
  },
  actionNames: [
    'AnalyticsController:trackEvent',
    'PermissionController:getCaveat',
    'NetworkController:findNetworkClientIdByChainId',
    'NetworkController:getState',
    'MultichainRoutingService:getSupportedMethods',
    'MultichainRoutingService:handleRequest',
    'AccountTreeController:getAccountContextByAddress',
    'AccountTreeController:getAccountGroupObject',
  ],
} satisfies WalletInvokeMethodHandler;
