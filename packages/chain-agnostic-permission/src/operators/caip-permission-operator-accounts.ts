import type {
  AccountTreeControllerGetAccountContextByAddressAction,
  AccountTreeControllerGetAccountGroupObjectAction,
} from '@metamask/account-tree-controller';
import { assertIsStrictHexString } from '@metamask/byte-utils';
import type { Hex } from '@metamask/byte-utils';
import { isEqualCaseInsensitive } from '@metamask/controller-utils';
import type { InternalAccount } from '@metamask/keyring-internal-api';
import type { Messenger } from '@metamask/messenger';
import { KnownCaipNamespace, parseCaipAccountId } from '@metamask/utils';
import type {
  CaipAccountAddress,
  CaipAccountId,
  CaipChainId,
  CaipNamespace,
  CaipReference,
} from '@metamask/utils';

import type { Caip25CaveatValue } from '../caip25Permission.js';
import { KnownWalletScopeString } from '../scope/constants.js';
import { getUniqueArrayItems } from '../scope/transform.js';
import type {
  InternalScopeString,
  InternalScopesObject,
} from '../scope/types.js';
import { parseScopeString } from '../scope/types.js';

/*
 *
 *
 * EVM SPECIFIC GETTERS AND SETTERS
 *
 *
 */

/**
 *
 * Checks if a scope string is either an EIP155 or wallet namespaced scope string.
 *
 * @param scopeString - The scope string to check.
 * @returns True if the scope string is an EIP155 or wallet namespaced scope string, false otherwise.
 */
const isEip155ScopeString = (scopeString: InternalScopeString) => {
  const { namespace } = parseScopeString(scopeString);

  return (
    namespace === KnownCaipNamespace.Eip155 ||
    scopeString === KnownWalletScopeString.Eip155
  );
};

/**
 * Gets the Ethereum (EIP155 namespaced) accounts from internal scopes.
 *
 * @param scopes - The internal scopes from which to get the Ethereum accounts.
 * @returns An array of Ethereum accounts.
 */
const getEthAccountsFromScopes = (scopes: InternalScopesObject) => {
  const ethAccounts: Hex[] = [];

  Object.entries(scopes).forEach(([_, { accounts }]) => {
    accounts?.forEach((account) => {
      const { address, chainId } = parseCaipAccountId(account);

      if (isEip155ScopeString(chainId)) {
        // This address should always be a valid Hex string because
        // it's an EIP155/Ethereum account
        assertIsStrictHexString(address);
        ethAccounts.push(address);
      }
    });
  });

  return ethAccounts;
};

/**
 * Gets the Ethereum (EIP155 namespaced) accounts from the required and optional scopes.
 *
 * @param caip25CaveatValue - The CAIP-25 caveat value to get the Ethereum accounts from.
 * @returns An array of Ethereum accounts.
 */
export const getEthAccounts = (
  caip25CaveatValue: Pick<
    Caip25CaveatValue,
    'requiredScopes' | 'optionalScopes'
  >,
): Hex[] => {
  const { requiredScopes, optionalScopes } = caip25CaveatValue;

  const ethAccounts: Hex[] = [
    ...getEthAccountsFromScopes(requiredScopes),
    ...getEthAccountsFromScopes(optionalScopes),
  ];

  return getUniqueArrayItems(ethAccounts);
};

/**
 * Gets the Ethereum (EIP155 namespaced) accounts for a single scope.
 *
 * @param caip25CaveatValue - The CAIP-25 caveat value to get the Ethereum accounts from.
 * @param scope - The CAIP-2 scope to get the Ethereum accounts for.
 * @returns An array of Ethereum accounts.
 */
export function getEthAccountsForScope(
  caip25CaveatValue: Pick<
    Caip25CaveatValue,
    'requiredScopes' | 'optionalScopes'
  >,
  scope: CaipChainId,
): Hex[] {
  const { requiredScopes, optionalScopes } = caip25CaveatValue;

  const accounts = [
    ...getEthAccountsFromScopes({ [scope]: requiredScopes[scope] ?? {} }),
    ...getEthAccountsFromScopes({ [scope]: optionalScopes[scope] ?? {} }),
  ];

  return getUniqueArrayItems(accounts);
}

/**
 * Sets the Ethereum (EIP155 namespaced) accounts for the given scopes object.
 *
 * @param scopesObject - The scopes object to set the Ethereum accounts for.
 * @param accounts - The Ethereum accounts to set.
 * @returns The updated scopes object with the Ethereum accounts set.
 */
const setEthAccountsForScopesObject = (
  scopesObject: InternalScopesObject,
  accounts: Hex[],
) => {
  const updatedScopesObject: InternalScopesObject = {};
  Object.entries(scopesObject).forEach(([key, scopeObject]) => {
    // Cast needed because index type is returned as `string` by `Object.entries`
    const scopeString = key as keyof typeof scopesObject;
    const isWalletNamespace = scopeString === KnownCaipNamespace.Wallet;
    const { namespace, reference } = parseScopeString(scopeString);
    if (!isEip155ScopeString(scopeString) && !isWalletNamespace) {
      updatedScopesObject[scopeString] = scopeObject;
      return;
    }

    let caipAccounts: CaipAccountId[] = [];
    if (namespace && reference) {
      caipAccounts = accounts.map<CaipAccountId>(
        (account) => `${namespace}:${reference}:${account}`,
      );
    }

    updatedScopesObject[scopeString] = {
      ...scopeObject,
      accounts: caipAccounts,
    };
  });

  return updatedScopesObject;
};

/**
 * Sets the Ethereum (EIP155 namespaced) accounts for the given CAIP-25 caveat value.
 * We set the same accounts for all the scopes that are EIP155 or Wallet namespaced because
 * we do not provide UI/UX flows for selecting different accounts across different chains.
 *
 * @param caip25CaveatValue - The CAIP-25 caveat value to set the Ethereum accounts for.
 * @param accounts - The Ethereum accounts to set.
 * @returns The updated CAIP-25 caveat value with the Ethereum accounts set.
 */
export const setEthAccounts = (
  caip25CaveatValue: Caip25CaveatValue,
  accounts: Hex[],
): Caip25CaveatValue => {
  return {
    ...caip25CaveatValue,
    requiredScopes: setEthAccountsForScopesObject(
      caip25CaveatValue.requiredScopes,
      accounts,
    ),
    optionalScopes: setEthAccountsForScopesObject(
      caip25CaveatValue.optionalScopes,
      accounts,
    ),
  };
};

/*
 *
 *
 * GENERALIZED GETTERS AND SETTERS
 *
 *
 */

/**
 *
 * Getters
 *
 */

/**
 * Gets all accounts from an array of scopes objects
 * This extracts all account IDs from both required and optional scopes
 * and returns a unique set.
 *
 * @param scopesObjects - The scopes objects to extract accounts from
 * @returns Array of unique account IDs
 */
export function getCaipAccountIdsFromScopesObjects(
  scopesObjects: InternalScopesObject[],
): CaipAccountId[] {
  const allAccounts = new Set<CaipAccountId>();

  for (const scopeObject of scopesObjects) {
    for (const { accounts } of Object.values(scopeObject)) {
      for (const account of accounts) {
        allAccounts.add(account);
      }
    }
  }

  return Array.from(allAccounts);
}

/**
 * Gets all permitted accounts from a CAIP-25 caveat
 * This extracts all account IDs from both required and optional scopes
 * and returns a unique set.
 *
 * @param caip25CaveatValue - The CAIP-25 caveat value to extract accounts from
 * @returns Array of unique account IDs
 */
export function getCaipAccountIdsFromCaip25CaveatValue(
  caip25CaveatValue: Caip25CaveatValue,
): CaipAccountId[] {
  return getCaipAccountIdsFromScopesObjects([
    caip25CaveatValue.requiredScopes,
    caip25CaveatValue.optionalScopes,
  ]);
}

/**
 *
 * Setters
 *
 */

/**
 * Sets the CAIP account IDs to scopes with matching namespaces in the given scopes object.
 * This function should not be used with Smart Contract Accounts (SCA) because
 * it adds the same account ID to all the scopes that have the same namespace.
 *
 * @param scopesObject - The scopes object to set the CAIP account IDs for.
 * @param accounts - The CAIP account IDs to add to the appropriate scopes.
 * @returns The updated scopes object with the CAIP account IDs set.
 */
const setNonSCACaipAccountIdsInScopesObject = (
  scopesObject: InternalScopesObject,
  accounts: CaipAccountId[],
) => {
  const accountsByNamespace = new Map<string, Set<string>>();

  for (const account of accounts) {
    const {
      chain: { namespace },
      address,
    } = parseCaipAccountId(account);

    if (!accountsByNamespace.has(namespace)) {
      accountsByNamespace.set(namespace, new Set());
    }

    accountsByNamespace.get(namespace)?.add(address);
  }

  const updatedScopesObject: InternalScopesObject = {};

  for (const [scopeString, scopeObject] of Object.entries(scopesObject)) {
    const { namespace, reference } = parseScopeString(scopeString);

    let caipAccounts: CaipAccountId[] = [];

    if (namespace && reference && accountsByNamespace.has(namespace)) {
      const addressSet = accountsByNamespace.get(namespace);
      if (addressSet) {
        caipAccounts = Array.from(addressSet).map(
          (address) => `${namespace}:${reference}:${address}` as const,
        );
      }
    }

    updatedScopesObject[scopeString as keyof typeof scopesObject] = {
      ...scopeObject,
      accounts: getUniqueArrayItems(caipAccounts),
    };
  }

  return updatedScopesObject;
};

/**
 * Sets the permitted accounts to scopes with matching namespaces in the given CAIP-25 caveat value.
 * This function should not be used with Smart Contract Accounts (SCA) because
 * it adds the same account ID to all scopes that have the same namespace as the account.
 *
 * @param caip25CaveatValue - The CAIP-25 caveat value to set the permitted accounts for.
 * @param accounts - The permitted accounts to add to the appropriate scopes.
 * @returns The updated CAIP-25 caveat value with the permitted accounts set.
 */
export const setNonSCACaipAccountIdsInCaip25CaveatValue = (
  caip25CaveatValue: Caip25CaveatValue,
  accounts: CaipAccountId[],
): Caip25CaveatValue => {
  return {
    ...caip25CaveatValue,
    requiredScopes: setNonSCACaipAccountIdsInScopesObject(
      caip25CaveatValue.requiredScopes,
      accounts,
    ),
    optionalScopes: setNonSCACaipAccountIdsInScopesObject(
      caip25CaveatValue.optionalScopes,
      accounts,
    ),
  };
};

/**
 * Checks if an address and list of parsed scopes are connected to any of
 * the permitted accounts based on scope matching
 *
 * @param address - The CAIP account address to check against permitted accounts
 * @param parsedAccountScopes - The list of parsed CAIP chain ID to check against permitted accounts
 * @param permittedAccounts - Array of CAIP account IDs that are permitted
 * @returns True if the address and any account scope is connected to any permitted account
 */
function isAddressWithParsedScopesInPermittedAccountIds(
  address: CaipAccountAddress,
  parsedAccountScopes: {
    namespace?: CaipNamespace;
    reference?: CaipReference;
  }[],
  permittedAccounts: CaipAccountId[],
) {
  if (!address || !parsedAccountScopes.length || !permittedAccounts.length) {
    return false;
  }

  return permittedAccounts.some((account) => {
    const parsedPermittedAccount = parseCaipAccountId(account);

    return parsedAccountScopes.some(({ namespace, reference }) => {
      if (
        namespace !== parsedPermittedAccount.chain.namespace &&
        parsedPermittedAccount.chain.namespace !== KnownCaipNamespace.Wallet
      ) {
        return false;
      }

      // handle wallet:<namespace>:<address> case where namespaces are mismatched but addresses match
      // i.e. wallet:notSolana:12389812309123 and solana:0:12389812309123
      if (
        parsedPermittedAccount.chain.namespace === KnownCaipNamespace.Wallet &&
        namespace !== parsedPermittedAccount.chain.reference
      ) {
        return false;
      }

      // handle eip155:0 case and insensitive evm address comparison
      if (namespace === KnownCaipNamespace.Eip155) {
        return (
          (reference === '0' ||
            reference === parsedPermittedAccount.chain.reference) &&
          isEqualCaseInsensitive(address, parsedPermittedAccount.address)
        );
      }

      // handle wallet:<namespace>:<address> case
      if (
        parsedPermittedAccount.chain.namespace === KnownCaipNamespace.Wallet
      ) {
        return address === parsedPermittedAccount.address;
      }

      return (
        reference === parsedPermittedAccount.chain.reference &&
        address === parsedPermittedAccount.address
      );
    });
  });
}

/**
 * Checks if an internal account is connected to any of the permitted accounts
 * based on scope matching
 *
 * @param internalAccount - The internal account to check against permitted accounts
 * @param permittedAccounts - Array of CAIP account IDs that are permitted
 * @returns True if the account is connected to any permitted account
 */
export function isInternalAccountInPermittedAccountIds(
  internalAccount: InternalAccount,
  permittedAccounts: CaipAccountId[],
): boolean {
  // temporary fix for the issue where the internal account has no scopes and or scopes is undefined
  // TODO: remove this once the bug is fixed (tracked here: https://github.com/MetaMask/accounts-planning/issues/941)
  // there is currently a bug where an account associated with a snap can fail to add scopes to the internal account in time
  // before we attempt to access this state
  if (!internalAccount?.scopes?.length) {
    return false;
  }

  const parsedInteralAccountScopes = internalAccount.scopes.map((scope) => {
    return parseScopeString(scope);
  });

  return isAddressWithParsedScopesInPermittedAccountIds(
    internalAccount.address,
    parsedInteralAccountScopes,
    permittedAccounts,
  );
}

/**
 * Checks if an CAIP account ID is connected to any of the permitted accounts
 * based on scope matching
 *
 * @param accountId - The CAIP account ID to check against permitted accounts
 * @param permittedAccounts - Array of CAIP account IDs that are permitted
 * @returns True if the account is connected to any permitted account
 */
export function isCaipAccountIdInPermittedAccountIds(
  accountId: CaipAccountId,
  permittedAccounts: CaipAccountId[],
): boolean {
  const { address, chain } = parseCaipAccountId(accountId);

  return isAddressWithParsedScopesInPermittedAccountIds(
    address,
    [chain],
    permittedAccounts,
  );
}

/**
 * The messenger actions required to resolve the last selected time of an
 * account.
 */
export type GetLastSelectedActions =
  | AccountTreeControllerGetAccountContextByAddressAction
  | AccountTreeControllerGetAccountGroupObjectAction;

/**
 * Gets the last selected time of the account group that an address belongs to.
 *
 * @param messenger - The messenger.
 * @param address - The raw account address.
 * @returns The last selected timestamp, or 0 if the address cannot be resolved
 * to an account group.
 */
function getLastSelected(
  messenger: Messenger<string, GetLastSelectedActions>,
  address: string,
): number {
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
}

/**
 * Sorts raw (non-CAIP) account addresses by the last selected time of the
 * account group that the account belongs to, most recently selected first.
 * Addresses that cannot be resolved to an account group are ranked last,
 * keeping their relative order.
 *
 * @param messenger - The messenger.
 * @param addresses - The raw account addresses to sort.
 * @returns A new array of addresses sorted by last selected.
 */
export function sortAddressesByLastSelected(
  messenger: Messenger<string, GetLastSelectedActions>,
  addresses: string[],
): string[] {
  return addresses
    .map((address) => ({
      address,
      lastSelected: getLastSelected(messenger, address),
    }))
    .sort((first, second) => second.lastSelected - first.lastSelected)
    .map(({ address }) => address);
}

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
export function sortCaipAccountIdsByLastSelected(
  messenger: Messenger<string, GetLastSelectedActions>,
  accountIds: CaipAccountId[],
): CaipAccountId[] {
  return accountIds
    .map((accountId) => ({
      accountId,
      lastSelected: getLastSelected(
        messenger,
        parseCaipAccountId(accountId).address,
      ),
    }))
    .sort((first, second) => second.lastSelected - first.lastSelected)
    .map(({ accountId }) => accountId);
}
