import type { CaipChainId, KnownCaipNamespace } from '@metamask/utils';

export enum NetworkCategory {
  Default = 'default',
  Featured = 'featured',
  Custom = 'custom',
  Testnet = 'testnet',
}

/**
 * One network, reconciled across the network controllers, the enablement
 * map, and the config registry. Every chain has the same shape whatever its
 * state: configured, featured but not yet added, or custom.
 */
export type NetworkViewEntry = {
  chainId: CaipChainId;
  /** The user's name when the chain is configured, the registry name otherwise. */
  name: string;
  /** The registry logo, or an empty string for the client to fall back on its own. */
  imageUrl: string;
  /** The native asset symbol. */
  ticker: string;
  /** `Custom` marks chains outside the catalog, or degraded out of it. */
  categories: NetworkCategory[];
  /** Part of the user's enabled networks. When `false`, the chain can be enabled in one tap. */
  isEnabled: boolean;
  deletable: boolean;
};

/**
 * What a view shows. The service never knows which view asks: view identity
 * lives only in the policies clients define.
 */
export type NetworkViewPolicy = {
  /** Default: all namespaces. */
  namespaces?: readonly KnownCaipNamespace[];
  /** An entry is included when any of its categories is admitted. */
  categories: readonly NetworkCategory[];
  /** Default `false`: only the user's enabled networks. */
  includeDisabled?: boolean;
  /** Default `false`. When `true`, narrows to the selected account group's scopes. */
  accountScoped?: boolean;
  /** Default: registry priority, the order of the composite list. */
  ordering?: (a: NetworkViewEntry, b: NetworkViewEntry) => number;
};
