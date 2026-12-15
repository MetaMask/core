import { KnownCaipNamespace, parseCaipChainId } from '@metamask/utils';
import type { CaipChainId } from '@metamask/utils';

import type { NetworkViewEntry, NetworkViewPolicy } from './types.js';

/**
 * Keeps only the user's enabled networks.
 *
 * @param networks - The networks to filter.
 * @returns The enabled networks, in the same order.
 */
export const filterEnabled = (
  networks: readonly NetworkViewEntry[],
): NetworkViewEntry[] => networks.filter(({ isEnabled }) => isEnabled);

/**
 * Keeps only the networks in the given CAIP namespaces.
 *
 * @param networks - The networks to filter.
 * @param namespaces - The namespaces to keep.
 * @returns The matching networks, in the same order.
 */
export const filterNamespaces = (
  networks: readonly NetworkViewEntry[],
  namespaces: readonly KnownCaipNamespace[],
): NetworkViewEntry[] =>
  networks.filter(({ chainId }) =>
    (namespaces as readonly string[]).includes(
      parseCaipChainId(chainId).namespace,
    ),
  );

/**
 * Whether a chain is covered by a set of account scopes.
 *
 * @param chainId - The chain to check.
 * @param accountScopes - The scopes of the selected account group's accounts.
 * @returns `true` when the chain is in scope.
 */
const isInAccountScopes = (
  chainId: CaipChainId,
  accountScopes: readonly CaipChainId[],
): boolean =>
  accountScopes.includes(chainId) ||
  // EVM EOAs are scoped to `eip155:0`, meaning every EVM chain.
  (parseCaipChainId(chainId).namespace === KnownCaipNamespace.Eip155 &&
    accountScopes.includes(`${KnownCaipNamespace.Eip155}:0`));

/**
 * Applies a view policy to the composite network list. This is the function
 * behind `NetworksListService:listNetworks`, exported so that subscribers to
 * `NetworksListService:networksChanged` apply the same rules to the payload.
 *
 * @param networks - The composite list, already in registry priority order.
 * @param policy - What the view shows.
 * @param accountScopes - The selected account group's scopes. Only read when
 * the policy is `accountScoped`.
 * @returns The derived view.
 */
export function deriveNetworkView(
  networks: readonly NetworkViewEntry[],
  policy: NetworkViewPolicy,
  accountScopes: readonly CaipChainId[] = [],
): NetworkViewEntry[] {
  const { namespaces, categories, includeDisabled, accountScoped, ordering } =
    policy;

  let view = (includeDisabled ? networks : filterEnabled(networks)).filter(
    (entry) =>
      entry.categories.some((category) => categories.includes(category)),
  );
  if (namespaces) {
    view = filterNamespaces(view, namespaces);
  }
  if (accountScoped) {
    view = view.filter(({ chainId }) =>
      isInAccountScopes(chainId, accountScopes),
    );
  }
  return ordering ? view.sort(ordering) : view;
}
