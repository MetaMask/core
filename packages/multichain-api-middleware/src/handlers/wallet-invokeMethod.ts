import type { AnalyticsControllerTrackEventAction } from '@metamask/analytics-controller';
import { numberToHex } from '@metamask/byte-utils';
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
import { isObject } from '@metamask/type-utils';
import type { Json } from '@metamask/type-utils';
import { KnownCaipNamespace } from '@metamask/utils';
import type {
  CaipChainId,
  JsonRpcRequest,
  PendingJsonRpcResponse,
} from '@metamask/utils';

import {
  isNonEvmTransactionErrorEnvelope,
  isNonEvmTransactionMethod,
  trackNonEvmDappTransactionFailed,
} from './dapp-transaction-failed-metrics.js';
import type { Caip25Caveat } from './types.js';

export type WalletInvokeMethodParams = {
  scope: ExternalScopeString;
  request: Pick<JsonRpcRequest, 'method' | 'params'>;
};

export type WalletInvokeMethodRequest =
  JsonRpcRequest<WalletInvokeMethodParams> & {
    origin: string;
    /**
     * Provenance for transports whose request origin is not verifiable, e.g.
     * WalletConnect. When present and non-empty, `selfReportedOrigin` is
     * preferred over `origin` on analytics events.
     */
    originMetadata?: {
      transport: string;
      selfReportedOrigin: string;
    } | null;
  };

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
 * @param _hooks - The hooks object. Unused.
 * @param messenger - The messenger.
 * @returns Nothing.
 */
async function handleWalletInvokeMethod(
  request: WalletInvokeMethodRequest,
  response: PendingJsonRpcResponse<Json>,
  next: JsonRpcEngineNextCallback,
  end: JsonRpcEngineEndCallback,
  _hooks: never,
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

  const isDappTransaction = isNonEvmTransactionMethod(wrappedRequest.method);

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

    if (isDappTransaction && isNonEvmTransactionErrorEnvelope(result)) {
      trackNonEvmDappTransactionFailed(messenger, {
        origin: request.originMetadata?.selfReportedOrigin ?? request.origin,
        scope,
        method: wrappedRequest.method,
        error: result.error,
      });
    }
  } catch (error) {
    if (isDappTransaction) {
      trackNonEvmDappTransactionFailed(messenger, {
        origin: request.originMetadata?.selfReportedOrigin ?? request.origin,
        scope,
        method: wrappedRequest.method,
        error,
      });
    }
    return end(error);
  }
  return end();
}

export type WalletInvokeMethodHandler = MethodHandler<
  never,
  WalletInvokeMethodActions,
  WalletInvokeMethodParams,
  Json,
  { origin: string }
>;

export const walletInvokeMethodHandler = {
  implementation: handleWalletInvokeMethod,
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
