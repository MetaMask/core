import type { AccountsControllerListAccountsAction } from '@metamask/accounts-controller';
import type { AnalyticsControllerTrackEventAction } from '@metamask/analytics-controller';
import {
  Caip25CaveatType,
  Caip25EndowmentPermissionName,
  bucketScopes,
  validateAndNormalizeScopes,
  getInternalScopesObject,
  getSessionScopes,
  getSessionProperties,
  getSupportedScopeObjects,
  isKnownSessionPropertyValue,
  getCaipAccountIdsFromScopesObjects,
  getAllScopesFromScopesObjects,
  getAllScopesFromCaip25CaveatValue,
  setNonSCACaipAccountIdsInCaip25CaveatValue,
  isNamespaceInScopesObject,
} from '@metamask/chain-agnostic-permission';
import type {
  Caip25Authorization,
  NormalizedScopesObject,
  Caip25CaveatValue,
} from '@metamask/chain-agnostic-permission';
import { isEqualCaseInsensitive } from '@metamask/controller-utils';
import type {
  MethodHandler,
  JsonRpcEngineEndCallback,
  JsonRpcEngineNextCallback,
} from '@metamask/json-rpc-engine';
import type { Messenger } from '@metamask/messenger';
import type { NetworkControllerGetNetworkConfigurationByChainIdAction } from '@metamask/network-controller';
import { invalidParams } from '@metamask/permission-controller';
import type { PermissionControllerRequestPermissionsAction } from '@metamask/permission-controller';
import { JsonRpcError, rpcErrors } from '@metamask/rpc-errors';
import type {
  MultichainRoutingServiceGetSupportedAccountsAction,
  MultichainRoutingServiceGetSupportedMethodsAction,
  MultichainRoutingServiceIsSupportedScopeAction,
} from '@metamask/snaps-controllers';
import {
  isPlainObject,
  KnownCaipNamespace,
  parseCaipAccountId,
} from '@metamask/utils';
import type {
  CaipAccountId,
  CaipChainId,
  Hex,
  Json,
  JsonRpcRequest,
  PendingJsonRpcResponse,
} from '@metamask/utils';

import type {
  GetCapabilitiesHook,
  SortAccountIdsByLastSelectedHook,
} from './types.js';

const SOLANA_CAIP_CHAIN_ID = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';

export type WalletCreateSessionHooks = SortAccountIdsByLastSelectedHook &
  GetCapabilitiesHook;

export type WalletCreateSessionActions =
  | AccountsControllerListAccountsAction
  | AnalyticsControllerTrackEventAction
  | NetworkControllerGetNetworkConfigurationByChainIdAction
  | PermissionControllerRequestPermissionsAction
  | MultichainRoutingServiceGetSupportedMethodsAction
  | MultichainRoutingServiceIsSupportedScopeAction
  | MultichainRoutingServiceGetSupportedAccountsAction;

type Params = Caip25Authorization;

type Result = {
  sessionScopes: NormalizedScopesObject;
  sessionProperties?: Record<string, Json>;
};

/**
 * Handler for the `wallet_createSession` RPC method which is responsible
 * for prompting for approval and granting a CAIP-25 permission.
 *
 * This implementation primarily deviates from the CAIP-25 handler
 * specification by treating all scopes as optional regardless of
 * if they were specified in `requiredScopes` or `optionalScopes`.
 * Additionally, provided scopes, methods, notifications, and
 * account values that are invalid/malformed are ignored rather than
 * causing an error to be returned.
 *
 * @param req - The request object.
 * @param res - The response object.
 * @param _next - The next middleware function.
 * @param end - The end function.
 * @param hooks - The hooks object.
 * @param hooks.sortAccountIdsByLastSelected - A function that accepts an array of CaipAccountId and returns an array of CaipAccountId sorted by last selected.
 * @param hooks.getCapabilities - A function that returns the capabilities for a given address.
 * @param messenger - The messenger.
 * @returns A promise with wallet_createSession handler
 */
async function handleWalletCreateSession(
  req: JsonRpcRequest<Params> & { origin: string },
  res: PendingJsonRpcResponse<Result>,
  _next: JsonRpcEngineNextCallback,
  end: JsonRpcEngineEndCallback,
  hooks: WalletCreateSessionHooks,
  messenger: Messenger<string, WalletCreateSessionActions>,
): Promise<void> {
  if (!isPlainObject(req.params)) {
    return end(invalidParams({ data: { request: req } }));
  }
  const { requiredScopes, optionalScopes, sessionProperties } = req.params;

  if (sessionProperties && Object.keys(sessionProperties).length === 0) {
    return end(new JsonRpcError(5302, 'Invalid sessionProperties requested'));
  }

  const filteredSessionProperties = Object.fromEntries(
    Object.entries(sessionProperties ?? {}).filter(([key]) =>
      isKnownSessionPropertyValue(key),
    ),
  );

  try {
    const { normalizedRequiredScopes, normalizedOptionalScopes } =
      validateAndNormalizeScopes(requiredScopes || {}, optionalScopes || {});

    const getNonEvmSupportedMethods = (scope: CaipChainId): string[] =>
      messenger.call('MultichainRoutingService:getSupportedMethods', scope);

    const isNonEvmScopeSupported = (scope: CaipChainId): boolean =>
      messenger.call('MultichainRoutingService:isSupportedScope', scope);

    const requiredScopesWithSupportedMethodsAndNotifications =
      getSupportedScopeObjects(normalizedRequiredScopes, {
        getNonEvmSupportedMethods,
      });
    const optionalScopesWithSupportedMethodsAndNotifications =
      getSupportedScopeObjects(normalizedOptionalScopes, {
        getNonEvmSupportedMethods,
      });

    const networkClientExistsForChainId = (chainId: Hex): boolean =>
      messenger.call(
        'NetworkController:getNetworkConfigurationByChainId',
        chainId,
      ) !== undefined;

    // if solana is a requested scope but not supported, we add a promptToCreateSolanaAccount flag to request
    const isSolanaRequested =
      isNamespaceInScopesObject(
        requiredScopesWithSupportedMethodsAndNotifications,
        KnownCaipNamespace.Solana,
      ) ||
      isNamespaceInScopesObject(
        optionalScopesWithSupportedMethodsAndNotifications,
        KnownCaipNamespace.Solana,
      );

    let promptToCreateSolanaAccount = false;
    if (isSolanaRequested) {
      const supportedSolanaAccounts = messenger.call(
        'MultichainRoutingService:getSupportedAccounts',
        SOLANA_CAIP_CHAIN_ID,
      );
      promptToCreateSolanaAccount = supportedSolanaAccounts.length === 0;
    }

    const { supportedScopes: supportedRequiredScopes } = bucketScopes(
      requiredScopesWithSupportedMethodsAndNotifications,
      {
        isEvmChainIdSupported: networkClientExistsForChainId,
        isEvmChainIdSupportable: () => false, // intended for future usage with eip3085 scopedProperties
        getNonEvmSupportedMethods,
        isNonEvmScopeSupported,
      },
    );

    const { supportedScopes: supportedOptionalScopes } = bucketScopes(
      optionalScopesWithSupportedMethodsAndNotifications,
      {
        isEvmChainIdSupported: networkClientExistsForChainId,
        isEvmChainIdSupportable: () => false, // intended for future usage with eip3085 scopedProperties
        getNonEvmSupportedMethods,
        isNonEvmScopeSupported,
      },
    );

    const allRequestedAccountAddresses = getCaipAccountIdsFromScopesObjects([
      supportedRequiredScopes,
      supportedOptionalScopes,
    ]);

    const allSupportedRequestedCaipChainIds = getAllScopesFromScopesObjects([
      supportedRequiredScopes,
      supportedOptionalScopes,
    ]);

    const existingEvmAddresses = messenger
      .call('AccountsController:listAccounts')
      .map((account) => account.address);

    const supportedRequestedAccountAddresses =
      allRequestedAccountAddresses.filter(
        (requestedAccountAddress: CaipAccountId) => {
          const {
            address,
            chain: { namespace },
            chainId: caipChainId,
          } = parseCaipAccountId(requestedAccountAddress);
          if (namespace === KnownCaipNamespace.Eip155.toString()) {
            return existingEvmAddresses.some((existingEvmAddress) => {
              return isEqualCaseInsensitive(address, existingEvmAddress);
            });
          }

          // If the namespace is not eip155 (EVM) we do a case sensitive check
          return messenger
            .call('MultichainRoutingService:getSupportedAccounts', caipChainId)
            .some((existingCaipAddress) => {
              return requestedAccountAddress === existingCaipAddress;
            });
        },
      );

    const requestedCaip25CaveatValue = {
      requiredScopes: getInternalScopesObject(supportedRequiredScopes),
      optionalScopes: getInternalScopesObject(supportedOptionalScopes),
      isMultichainOrigin: true,
      sessionProperties: filteredSessionProperties,
    };

    const requestedCaip25CaveatValueWithSupportedAccounts =
      setNonSCACaipAccountIdsInCaip25CaveatValue(
        requestedCaip25CaveatValue,
        supportedRequestedAccountAddresses,
      );

    // if `promptToCreateSolanaAccount` is true and there are no other valid scopes requested,
    // we add a `wallet` scope to the request in order to get passed the CAIP-25 caveat validator.
    // This is very hacky but is necessary because the solana opt-in flow breaks key assumptions
    // of the CAIP-25 permission specification -  namely that we can have valid requests with no scopes.
    if (allSupportedRequestedCaipChainIds.length === 0) {
      if (promptToCreateSolanaAccount) {
        requestedCaip25CaveatValueWithSupportedAccounts.optionalScopes[
          KnownCaipNamespace.Wallet
        ] = {
          accounts: [],
        };
      } else {
        // if solana is not requested and there are no supported scopes, we return an error
        return end(
          new JsonRpcError(5100, 'Requested scopes are not supported'),
        );
      }
    }

    const [grantedPermissions] = await messenger.call(
      'PermissionController:requestPermissions',
      { origin: req.origin },
      {
        [Caip25EndowmentPermissionName]: {
          caveats: [
            {
              type: Caip25CaveatType,
              value: requestedCaip25CaveatValueWithSupportedAccounts,
            },
          ],
        },
      },
      {
        metadata: { promptToCreateSolanaAccount },
      },
    );

    const approvedCaip25Permission =
      grantedPermissions[Caip25EndowmentPermissionName];
    const approvedCaip25CaveatValue = approvedCaip25Permission?.caveats?.find(
      (caveat) => caveat.type === Caip25CaveatType,
    )?.value as Caip25CaveatValue;
    if (!approvedCaip25CaveatValue) {
      throw rpcErrors.internal();
    }

    const sessionScopes = getSessionScopes(approvedCaip25CaveatValue, {
      getNonEvmSupportedMethods,
      sortAccountIdsByLastSelected: hooks.sortAccountIdsByLastSelected,
    });

    const approvedSessionProperties = await getSessionProperties(
      approvedCaip25CaveatValue,
      {
        getCapabilities: hooks.getCapabilities,
      },
    );

    messenger.call('AnalyticsController:trackEvent', {
      name: 'Permissions Requested',
      properties: {
        api_source: 'multichain_api',
        method: 'wallet_createSession',
        chain_id_list: getAllScopesFromCaip25CaveatValue(
          approvedCaip25CaveatValue,
        ),
      },
      sensitiveProperties: {},
      saveDataRecording: false,
      hasProperties: true,
    });

    res.result = {
      sessionScopes,
      sessionProperties: approvedSessionProperties,
    };
    return end();
  } catch (err) {
    return end(err);
  }
}

export type WalletCreateSessionHandler = MethodHandler<
  WalletCreateSessionHooks,
  WalletCreateSessionActions,
  Params,
  Result,
  { origin: string }
>;

export const walletCreateSessionHandler = {
  implementation: handleWalletCreateSession,
  hookNames: {
    sortAccountIdsByLastSelected: true,
    getCapabilities: true,
  },
  actionNames: [
    'AccountsController:listAccounts',
    'AnalyticsController:trackEvent',
    'NetworkController:getNetworkConfigurationByChainId',
    'PermissionController:requestPermissions',
    'MultichainRoutingService:getSupportedMethods',
    'MultichainRoutingService:isSupportedScope',
    'MultichainRoutingService:getSupportedAccounts',
  ],
} satisfies WalletCreateSessionHandler;
