import type { CaipChainId } from '@metamask/utils';
import { KnownCaipNamespace } from '@metamask/utils';
import { createSelector } from 'reselect';

import { filterNetworks } from './config-registry-api-service/filters.js';
import type {
  RegistryCapabilities,
  RegistryNetworkConfig,
} from './config-registry-api-service/types.js';
import type { ConfigRegistryControllerState } from './ConfigRegistryController.js';

const EMPTY_CAPABILITIES: RegistryCapabilities = {
  supportsBatchSell: false,
  isGasSponsored: false,
  supportsSmartTransactions: false,
};

/**
 * Orders networks the same way the registry publishes its aggregations:
 * ascending `config.priority`, then natural CAIP-2 chain-ID tie-break.
 *
 * @param a - First network to compare.
 * @param b - Second network to compare.
 * @returns Negative if `a` should sort before `b`, positive if after.
 */
function compareNetworks(
  a: RegistryNetworkConfig,
  b: RegistryNetworkConfig,
): number {
  return (
    a.config.priority - b.config.priority ||
    a.chainId.localeCompare(b.chainId, 'en', { numeric: true })
  );
}

/**
 * Builds a priority-ordered list of active chain IDs supporting a capability.
 *
 * @param networks - Network map keyed by CAIP-2 chain ID.
 * @param capability - Capability flag to test.
 * @returns Chain IDs of matching active networks.
 */
function getActiveChainIdsByCapability(
  networks: Record<string, RegistryNetworkConfig>,
  capability: keyof RegistryCapabilities,
): CaipChainId[] {
  return Object.values(networks)
    .filter(
      ({ config, capabilities }) =>
        config.isActive && capabilities?.[capability] === true,
    )
    .sort(compareNetworks)
    .map(({ chainId }) => chainId);
}

// Messenger selector subscriptions only skip work when the result is
// referentially equal, so keep the previous array when the IDs are the same.
const chainIdArrayMemoizeOptions: {
  memoizeOptions: {
    resultEqualityCheck: (a: CaipChainId[], b: CaipChainId[]) => boolean;
  };
} = {
  memoizeOptions: {
    resultEqualityCheck: (a: CaipChainId[], b: CaipChainId[]) =>
      a.length === b.length && a.every((chainId, i) => chainId === b[i]),
  },
};

/**
 * Base selector to get all networks from the controller state.
 *
 * @param state - The ConfigRegistryController state
 * @returns All network configurations keyed by chain ID
 */
export const selectNetworks = (
  state: ConfigRegistryControllerState,
): Record<string, RegistryNetworkConfig> => state.configs.networks;

/**
 * Returns all networks ordered by ascending priority with a chain-ID
 * tie-break.
 *
 * @param state - The ConfigRegistryController state
 * @returns Networks in registry display order
 */
export const selectNetworksByPriority = createSelector(
  selectNetworks,
  (networks): RegistryNetworkConfig[] =>
    Object.values(networks).sort(compareNetworks),
);

/**
 * Returns active networks ordered by priority.
 *
 * @param state - The ConfigRegistryController state
 * @returns Active networks in registry display order
 */
export const selectActiveNetworks = createSelector(
  selectNetworksByPriority,
  (networks): RegistryNetworkConfig[] =>
    networks.filter(({ config }) => config.isActive),
);

/**
 * Returns members of the default network bundle (active, non-testnet chains
 * marked `isDefault`), ordered by priority.
 *
 * @param state - The ConfigRegistryController state
 * @returns Default-bundle networks in registry display order
 */
export const selectDefaultNetworks = createSelector(
  selectNetworksByPriority,
  (networks): RegistryNetworkConfig[] =>
    filterNetworks(networks, {
      isDefault: true,
      isActive: true,
      isTestnet: false,
    }),
);

/**
 * Selector to get featured, active, non-testnet networks ordered by priority.
 * Use this for the default network list (e.g. main network picker).
 *
 * @param state - The ConfigRegistryController state
 * @returns Filtered network configurations keyed by chain ID
 */
export const selectFeaturedNetworks = createSelector(
  selectNetworksByPriority,
  (networks): Record<string, RegistryNetworkConfig> => {
    const filtered = filterNetworks(networks, {
      isFeatured: true,
      isActive: true,
      isTestnet: false,
    });
    const result: Record<string, RegistryNetworkConfig> = {};
    filtered.forEach((config) => {
      result[config.chainId] = config;
    });
    return result;
  },
);

/**
 * Returns the list of CAIP-2 chain IDs for networks that are auto-enabled in the
 * config registry.
 *
 * @param state - The config registry controller state.
 * @returns The list of CAIP-2 chain IDs for auto-enabled networks.
 */
export const selectEvmAutoEnabledNetworksChainIds = createSelector(
  selectNetworks,
  (networks): CaipChainId[] =>
    Object.values(networks)
      .filter(
        ({ chainId, config }) =>
          chainId.startsWith(KnownCaipNamespace.Eip155) &&
          config.isAutoEnabled &&
          config.isActive &&
          !config.isDeprecated,
      )
      .map((config) => config.chainId),
  chainIdArrayMemoizeOptions,
);

/**
 * Returns chain IDs of active networks that support batch sell.
 *
 * @param state - The config registry controller state.
 * @returns Chain IDs of batch-sell-capable networks in priority order.
 */
export const selectBatchSellChainIds = createSelector(
  selectNetworks,
  (networks): CaipChainId[] =>
    getActiveChainIdsByCapability(networks, 'supportsBatchSell'),
  chainIdArrayMemoizeOptions,
);

/**
 * Returns chain IDs of active networks where gas fees are sponsored.
 *
 * @param state - The config registry controller state.
 * @returns Chain IDs of gas-sponsored networks in priority order.
 */
export const selectGasSponsoredChainIds = createSelector(
  selectNetworks,
  (networks): CaipChainId[] =>
    getActiveChainIdsByCapability(networks, 'isGasSponsored'),
  chainIdArrayMemoizeOptions,
);

/**
 * Returns chain IDs of active networks that support smart transactions.
 *
 * @param state - The config registry controller state.
 * @returns Chain IDs of smart-transaction-capable networks in priority order.
 */
export const selectSmartTransactionsChainIds = createSelector(
  selectNetworks,
  (networks): CaipChainId[] =>
    getActiveChainIdsByCapability(networks, 'supportsSmartTransactions'),
  chainIdArrayMemoizeOptions,
);

/**
 * Returns the capabilities of a network, treating missing capabilities as
 * unsupported for every capability.
 *
 * @param state - The config registry controller state.
 * @param chainId - The CAIP-2 chain ID.
 * @returns The network's capabilities.
 */
export function selectNetworkCapabilities(
  state: ConfigRegistryControllerState,
  chainId: CaipChainId,
): RegistryCapabilities {
  return state.configs.networks[chainId]?.capabilities ?? EMPTY_CAPABILITIES;
}

/**
 * Returns the portfolio landing page URL for a network, if the registry
 * provides one.
 *
 * @param state - The config registry controller state.
 * @param chainId - The CAIP-2 chain ID.
 * @returns The HTTPS landing page URL or `undefined`.
 */
export function selectNetworkLandingPageUrl(
  state: ConfigRegistryControllerState,
  chainId: CaipChainId,
): string | undefined {
  return state.configs.networks[chainId]?.landingPageUrl;
}
