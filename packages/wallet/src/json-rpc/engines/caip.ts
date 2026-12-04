import {
  createOriginMiddleware,
  JsonRpcEngine,
  createMethodMiddleware,
} from '@metamask/json-rpc-engine';
import { asLegacyMiddleware } from '@metamask/json-rpc-engine/v2';
import type { JsonRpcMiddleware } from '@metamask/json-rpc-engine/v2';
import {
  multichainMethodCallValidatorMiddleware,
  methodHandlers as multichainMethodHandlers,
} from '@metamask/multichain-api-middleware';
import { createPermissionMiddleware } from '@metamask/permission-controller';
import { rpcErrors } from '@metamask/rpc-errors';
import type { Json, JsonRpcRequest } from '@metamask/utils';

import { createDefaultApi } from '../default-api.js';
import {
  createUnsupportedMethodMiddleware,
  UNSUPPORTED_RPC_METHODS,
} from '../middleware/unsupported-methods.js';
import { ConnectProviderRpcOptions } from '../rpc.js';

export type CreateJsonRpcEngineOptions = Pick<
  ConnectProviderRpcOptions,
  'messenger' | 'origin' | 'rpcOptions'
>;

const CAIP_API_UNSUPPORTED_METHODS = new Set([
  ...UNSUPPORTED_RPC_METHODS,
  'eth_requestAccounts',
  'eth_accounts',
]);

export function createCaipEngine({
  messenger,
  origin,
  rpcOptions,
}: CreateJsonRpcEngineOptions): { engine: JsonRpcEngine; destroy: () => void } {
  const engine = new JsonRpcEngine();

  engine.push(createOriginMiddleware(origin));

  // Inject pre-permissions here.

  engine.push(multichainMethodCallValidatorMiddleware);

  // TODO: Use v2.
  engine.push(
    createMethodMiddleware({
      handlers: multichainMethodHandlers,
      // TODO: Rewrite these handlers to use the messenger.
      hooks: {
        listAccounts: () => messenger.call('AccountsController:listAccounts'),
        findNetworkClientIdByChainId: (chainId) =>
          messenger.call(
            'NetworkController:findNetworkClientIdByChainId',
            chainId,
          ),
        getSelectedNetworkClientId: () =>
          messenger.call('NetworkController:getState').selectedNetworkClientId,
        getCaveatForOrigin: (endowmentPermissionName, caveatType) =>
          messenger.call(
            'PermissionController:getCaveat',
            origin,
            endowmentPermissionName,
            caveatType,
          ),
        requestPermissionsForOrigin: (requestedPermissions, options = {}) =>
          messenger.call(
            'PermissionController:requestPermissions',
            { origin },
            requestedPermissions,
            options,
          ),
        revokePermissionForOrigin: (permissionName) =>
          messenger.call(
            'PermissionController:revokePermission',
            origin,
            permissionName,
          ),
        updateCaveat: (target, caveatType, caveatValue) =>
          messenger.call(
            'PermissionController:updateCaveat',
            origin,
            target,
            caveatType,
            caveatValue,
          ),
        // TODO: Wire up non-EVM hooks to MultichainRoutingService once it is
        // available to the wallet. These are inert placeholders until then.
        getNonEvmSupportedMethods: () => [],
        isNonEvmScopeSupported: () => false,
        getNonEvmAccountAddresses: () => [],
        handleNonEvmRequestForOrigin: async () => {
          throw rpcErrors.internal('Non-EVM requests are not supported.');
        },
        // TODO: Sort by last selected account (see the extension's
        // `sortAccountIdsByLastSelected`).
        sortAccountIdsByLastSelected: (accountIds) => accountIds,
        getCapabilities: async () => ({}),
        trackSessionCreatedEvent: null,
      },
    }),
  );

  engine.push(createUnsupportedMethodMiddleware(CAIP_API_UNSUPPORTED_METHODS));

  // This is not used in extension, but it probably should be?
  engine.push(createPermissionMiddleware({ messenger, origin }));

  // Inject post-permissions here.

  // TODO: Subscriptions

  // TODO: Remove this cast. The default API expects `origin` and
  // `networkClientId` in its context, which the legacy engine cannot guarantee
  // statically. They are populated by the origin and selected network
  // middleware above.
  engine.push(
    asLegacyMiddleware(
      ...(createDefaultApi({
        messenger,
        methodHandlers: rpcOptions?.methodHandlers,
      }) as unknown as JsonRpcMiddleware<JsonRpcRequest, Json>[]),
    ),
  );

  engine.push(async (request, response, _next, end) => {
    const { provider } = messenger.call(
      'NetworkController:getNetworkClientById',
      request.networkClientId,
    );
    response.result = await provider.request(request);
    return end();
  });

  const destroy = (): void => {
    engine.destroy();
  };

  return { engine, destroy };
}
