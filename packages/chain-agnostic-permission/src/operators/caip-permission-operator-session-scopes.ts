import type {
  AccountTreeControllerGetAccountContextByAddressAction,
  AccountTreeControllerGetAccountGroupObjectAction,
} from '@metamask/account-tree-controller';
import type { Messenger } from '@metamask/messenger';
import {
  isCaipChainId,
  KnownCaipNamespace,
  parseCaipAccountId,
} from '@metamask/utils';
import type { CaipAccountId, CaipChainId, Hex, Json } from '@metamask/utils';

import type { Caip25CaveatValue } from '../caip25Permission.js';
import {
  KnownNotifications,
  KnownRpcMethods,
  KnownWalletNamespaceRpcMethods,
  KnownWalletRpcMethods,
} from '../scope/constants.js';
import { mergeNormalizedScopes } from '../scope/transform.js';
import type {
  InternalScopesObject,
  NormalizedScopesObject,
} from '../scope/types.js';
import { parseScopeString } from '../scope/types.js';
import { getEthAccounts } from './caip-permission-operator-accounts.js';
import { getPermittedEthChainIds } from './caip-permission-operator-permittedChains.js';

/**
 * The `MultichainRoutingService:getSupportedMethods` action, inlined here to
 * avoid depending on `@metamask/snaps-controllers`.
 */
type MultichainRoutingServiceGetSupportedMethodsAction = {
  type: 'MultichainRoutingService:getSupportedMethods';
  handler: (scope: CaipChainId) => string[];
};

export type GetSessionScopesActions =
  | MultichainRoutingServiceGetSupportedMethodsAction
  | AccountTreeControllerGetAccountContextByAddressAction
  | AccountTreeControllerGetAccountGroupObjectAction;

/**
 * Converts an NormalizedScopesObject to a InternalScopesObject.
 *
 * @param normalizedScopesObject - The NormalizedScopesObject to convert.
 * @returns An InternalScopesObject.
 */
export const getInternalScopesObject = (
  normalizedScopesObject: NormalizedScopesObject,
) => {
  const internalScopes: InternalScopesObject = {};

  Object.entries(normalizedScopesObject).forEach(
    ([_scopeString, { accounts }]) => {
      const scopeString = _scopeString as keyof typeof normalizedScopesObject;

      internalScopes[scopeString] = {
        accounts,
      };
    },
  );

  return internalScopes;
};

/**
 * Converts an InternalScopesObject to a NormalizedScopesObject.
 *
 * @param internalScopesObject - The InternalScopesObject to convert.
 * @param hooks - An object containing the following properties:
 * @param hooks.getNonEvmSupportedMethods - A function that returns the supported methods for a non EVM scope.
 * @returns A NormalizedScopesObject.
 */
const getNormalizedScopesObject = (
  internalScopesObject: InternalScopesObject,
  {
    getNonEvmSupportedMethods,
  }: {
    getNonEvmSupportedMethods: (scope: CaipChainId) => string[];
  },
) => {
  const normalizedScopes: NormalizedScopesObject = {};

  Object.entries(internalScopesObject).forEach(
    ([_scopeString, { accounts }]) => {
      const scopeString = _scopeString as keyof typeof internalScopesObject;
      const { namespace, reference } = parseScopeString(scopeString);
      let methods: string[] = [];
      let notifications: string[] = [];

      if (
        scopeString === KnownCaipNamespace.Wallet ||
        namespace === KnownCaipNamespace.Wallet
      ) {
        if (reference === KnownCaipNamespace.Eip155) {
          methods = KnownWalletNamespaceRpcMethods[reference];
        } else if (isCaipChainId(scopeString)) {
          methods = getNonEvmSupportedMethods(scopeString);
        } else {
          methods = KnownWalletRpcMethods;
        }
      } else if (namespace === KnownCaipNamespace.Eip155) {
        methods = KnownRpcMethods[namespace];
        notifications = KnownNotifications[namespace];
      } else {
        methods = getNonEvmSupportedMethods(scopeString);
        notifications = [];
      }

      normalizedScopes[scopeString] = {
        methods,
        notifications,
        accounts,
      };
    },
  );

  return normalizedScopes;
};

/**
 * Takes the scopes from an endowment:caip25 permission caveat value,
 * hydrates them with supported methods and notifications, and returns a NormalizedScopesObject.
 *
 * Supported methods for non EVM scopes are resolved through the
 * `MultichainRoutingService`, and accounts within each scope are sorted by the
 * last selected time of their account group in the `AccountTreeController`.
 *
 * @param caip25CaveatValue - The CAIP-25 CaveatValue to convert.
 * @param messenger - The messenger used to resolve non EVM supported methods and
 * the last selected order of accounts.
 * @returns A NormalizedScopesObject.
 */
export const getSessionScopes = (
  caip25CaveatValue: Pick<
    Caip25CaveatValue,
    'requiredScopes' | 'optionalScopes'
  >,
  messenger: Messenger<string, GetSessionScopesActions>,
) => {
  const getNonEvmSupportedMethods = (scope: CaipChainId): string[] =>
    messenger.call('MultichainRoutingService:getSupportedMethods', scope);

  const mergedScopes = mergeNormalizedScopes(
    getNormalizedScopesObject(caip25CaveatValue.requiredScopes, {
      getNonEvmSupportedMethods,
    }),
    getNormalizedScopesObject(caip25CaveatValue.optionalScopes, {
      getNonEvmSupportedMethods,
    }),
  );

  Object.keys(mergedScopes).forEach((scopeString) => {
    const scope = scopeString as keyof typeof mergedScopes;
    const scopeObject = mergedScopes[scope];
    if (scopeObject && scopeObject.accounts.length > 1) {
      scopeObject.accounts = sortAccountsByLastSelected(
        messenger,
        scopeObject.accounts,
      );
    }
  });

  return mergedScopes;
};

/**
 * Sorts CAIP account IDs by the last selected time of the account group that
 * the account belongs to, most recently selected first. Accounts that cannot
 * be resolved to an account group are ranked last, keeping their relative
 * order.
 *
 * @param messenger - The messenger.
 * @param accountIds - The CAIP account IDs to sort.
 * @returns A new array of CAIP account IDs sorted by last selected.
 */
function sortAccountsByLastSelected(
  messenger: Messenger<string, GetSessionScopesActions>,
  accountIds: CaipAccountId[],
): CaipAccountId[] {
  const getLastSelected = (accountId: CaipAccountId): number => {
    const { address } = parseCaipAccountId(accountId);
    const context = messenger.call(
      'AccountTreeController:getAccountContextByAddress',
      address,
    );

    if (!context) {
      return 0;
    }

    const group = messenger.call(
      'AccountTreeController:getAccountGroupObject',
      context.groupId,
    );

    return group?.metadata.lastSelected ?? 0;
  };

  return accountIds
    .map((accountId) => ({
      accountId,
      lastSelected: getLastSelected(accountId),
    }))
    .sort((first, second) => second.lastSelected - first.lastSelected)
    .map(({ accountId }) => accountId);
}

/**
 * Builds the session properties for an endowment:caip25 permission caveat value,
 * hydrating the persisted session properties with an `eip155Capabilities` record
 * that maps each permitted EVM account address to its per-chain capabilities.
 *
 * @param caip25CaveatValue - The CAIP-25 CaveatValue to get the session properties from.
 * @param hooks - An object containing the following properties:
 * @param hooks.getCapabilities - A function that resolves the per-chain capabilities for a given address.
 * It also receives the permitted EVM `chainIds` (empty when none).
 * @returns A promise that resolves to the session properties merged with an `eip155Capabilities` record keyed by account address.
 */
export const getSessionProperties = async (
  caip25CaveatValue: Pick<
    Caip25CaveatValue,
    'requiredScopes' | 'optionalScopes' | 'sessionProperties'
  >,
  {
    getCapabilities,
  }: {
    getCapabilities: (params: {
      address: string;
      chainIds: Hex[];
    }) => Promise<Record<Hex, Record<string, Json>>>;
  },
): Promise<Record<string, Json>> => {
  const addresses = getEthAccounts(caip25CaveatValue);
  const chainIds = getPermittedEthChainIds(caip25CaveatValue);

  const eip155Capabilities: Record<Hex, Record<string, Json>> = {};

  await Promise.all(
    addresses.map(async (address) => {
      try {
        eip155Capabilities[address] = await getCapabilities({
          address,
          chainIds,
        });
      } catch (error) {
        console.error(
          `Error getting capabilities for address ${address}: ${String(error)}`,
        );
      }
    }),
  );

  return {
    ...caip25CaveatValue.sessionProperties,
    eip155Capabilities,
  };
};

/**
 * Get the permitted accounts for the given scopes.
 *
 * @param caip25CaveatValue - The CAIP-25 CaveatValue to get the permitted accounts for
 * @param scopes - The scopes to get the permitted accounts for
 * @returns An array of permitted accounts
 */
export const getPermittedAccountsForScopes = (
  caip25CaveatValue: Pick<
    Caip25CaveatValue,
    'requiredScopes' | 'optionalScopes'
  >,
  scopes: CaipChainId[],
): CaipAccountId[] => {
  const scopeAccounts: CaipAccountId[] = [];

  scopes.forEach((scope) => {
    const requiredScope = caip25CaveatValue.requiredScopes[scope];
    const optionalScope = caip25CaveatValue.optionalScopes[scope];
    if (requiredScope) {
      scopeAccounts.push(...requiredScope.accounts);
    }

    if (optionalScope) {
      scopeAccounts.push(...optionalScope.accounts);
    }
  });
  return [...new Set(scopeAccounts)];
};
