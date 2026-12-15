import type { AccountTreeControllerGetAccountsFromSelectedAccountGroupAction } from '@metamask/account-tree-controller';
import type {
  ConfigRegistryControllerGetStateAction,
  ConfigRegistryControllerStateChangedEvent,
  RegistryNetworkConfig,
} from '@metamask/config-registry-controller';
import type { Messenger } from '@metamask/messenger';
import { toEvmCaipChainId } from '@metamask/multichain-network-controller';
import type {
  MultichainNetworkControllerGetStateAction,
  MultichainNetworkControllerStateChange,
} from '@metamask/multichain-network-controller';
import type {
  NetworkControllerGetSelectedChainIdAction,
  NetworkControllerGetStateAction,
  NetworkControllerStateChangeEvent,
} from '@metamask/network-controller';
import type {
  NetworkEnablementControllerGetStateAction,
  NetworkEnablementControllerStateChangeEvent,
} from '@metamask/network-enablement-controller';
import { KnownCaipNamespace, isStrictHexString } from '@metamask/utils';
import type { CaipChainId } from '@metamask/utils';

import { deriveNetworkView } from './derive.js';
import type { NetworksListServiceMethodActions } from './NetworksListService-method-action-types.js';
import { NetworkCategory } from './types.js';
import type { NetworkViewEntry, NetworkViewPolicy } from './types.js';

export const SERVICE_NAME = 'NetworksListService' as const;

const MESSENGER_EXPOSED_METHODS = ['listNetworks'] as const;

export type NetworksListServiceActions = NetworksListServiceMethodActions;

/**
 * Published whenever a source controller changes, carrying the freshly built
 * composite list. Derive a view from it with `deriveNetworkView`.
 */
export type NetworksListServiceNetworksChangedEvent = {
  type: `${typeof SERVICE_NAME}:networksChanged`;
  payload: [NetworkViewEntry[]];
};

export type NetworksListServiceEvents = NetworksListServiceNetworksChangedEvent;

export type AllowedActions =
  | NetworkControllerGetStateAction
  | NetworkControllerGetSelectedChainIdAction
  | MultichainNetworkControllerGetStateAction
  | NetworkEnablementControllerGetStateAction
  | ConfigRegistryControllerGetStateAction
  | AccountTreeControllerGetAccountsFromSelectedAccountGroupAction;

export type AllowedEvents =
  | NetworkControllerStateChangeEvent
  | MultichainNetworkControllerStateChange
  | NetworkEnablementControllerStateChangeEvent
  | ConfigRegistryControllerStateChangedEvent;

export type NetworksListServiceMessenger = Messenger<
  typeof SERVICE_NAME,
  NetworksListServiceActions | AllowedActions,
  NetworksListServiceEvents | AllowedEvents
>;

export type NetworksListServiceOptions = {
  messenger: NetworksListServiceMessenger;
};

type ConfiguredNetwork = { name: string; ticker?: string };

const isEvmChainId = (chainId: CaipChainId): boolean =>
  chainId.startsWith(`${KnownCaipNamespace.Eip155}:`);

/**
 * Returns the registry config of a chain the registry still offers. A
 * configured chain whose registry entry is inactive or gone stays usable but
 * degrades to custom: registry `isActive` governs offering, never eviction.
 *
 * @param entry - The chain's registry entry, if any.
 * @returns The registry config, or `undefined` when the chain is not offered.
 */
const getListedConfig = (
  entry: RegistryNetworkConfig | undefined,
): RegistryNetworkConfig['config'] | undefined =>
  entry?.config.isActive ? entry.config : undefined;

/**
 * Maps registry flags to categories.
 *
 * @param listed - The chain's registry config, if the registry offers it.
 * @returns The categories, or `Custom` when the registry gives none.
 */
function getCategories(
  listed: RegistryNetworkConfig['config'] | undefined,
): NetworkCategory[] {
  const categories = [
    listed?.isDefault && NetworkCategory.Default,
    listed?.isFeatured && NetworkCategory.Featured,
    listed?.isTestnet && NetworkCategory.Testnet,
  ].filter((category): category is NetworkCategory => Boolean(category));
  // shortcut: a configured catalog chain that is not default, featured, or
  // testnet has no registry category, so it is marked custom to stay visible.
  // Revisit if the ADR adds a catalog category.
  return categories.length > 0 ? categories : [NetworkCategory.Custom];
}

/**
 * Builds one network list from the network controllers, the enablement map,
 * and the config registry, and serves views of it through the messenger. The
 * list is read live from the source controllers on every call: the service
 * keeps no copy of it.
 */
export class NetworksListService {
  readonly name = SERVICE_NAME;

  readonly #messenger: NetworksListServiceMessenger;

  constructor({ messenger }: NetworksListServiceOptions) {
    this.#messenger = messenger;

    for (const event of [
      'NetworkController:stateChange',
      'MultichainNetworkController:stateChange',
      'NetworkEnablementController:stateChange',
      'ConfigRegistryController:stateChanged',
    ] as const) {
      this.#messenger.subscribe(event, () =>
        this.#messenger.publish(
          `${SERVICE_NAME}:networksChanged`,
          this.listNetworks(),
        ),
      );
    }

    this.#messenger.registerMethodActionHandlers(
      this,
      MESSENGER_EXPOSED_METHODS,
    );
  }

  /**
   * Lists networks. Without a policy, returns the composite: every chain the
   * user has configured plus the featured, active registry chains, in registry
   * priority order. With a policy, applies the shared rules and returns the
   * view.
   *
   * @param policy - What the view shows. Omit only for infrastructure
   * consumers that need every state.
   * @returns The composite list, or the derived view.
   */
  listNetworks(policy?: NetworkViewPolicy): NetworkViewEntry[] {
    const networks = this.#buildNetworks();
    if (!policy) {
      return networks;
    }
    const accountScopes = policy.accountScoped
      ? this.#messenger
          .call('AccountTreeController:getAccountsFromSelectedAccountGroup')
          .flatMap(({ scopes }) => scopes)
      : [];
    return deriveNetworkView(networks, policy, accountScopes);
  }

  #buildNetworks(): NetworkViewEntry[] {
    const {
      configs: { networks: registry },
    } = this.#messenger.call('ConfigRegistryController:getState');
    const configured = this.#getConfiguredNetworks();
    const enabled = this.#getEnabledChainIds();
    const undeletable = this.#getUndeletableChainIds(configured, enabled);

    const configuredEntries = [...configured].map(([chainId, network]) =>
      this.#toConfiguredEntry(chainId, network, registry[chainId], {
        isEnabled: enabled.has(chainId),
        isUndeletable: undeletable.has(chainId),
      }),
    );
    const offeredEntries = Object.values(registry)
      .filter(
        ({ chainId, config }) =>
          config.isActive && config.isFeatured && !configured.has(chainId),
      )
      .map((entry) => this.#toOfferedEntry(entry));

    const rank = (chainId: CaipChainId): number =>
      getListedConfig(registry[chainId])?.priority ?? Infinity;
    return [...configuredEntries, ...offeredEntries].sort(
      (a, b) =>
        rank(a.chainId) - rank(b.chainId) || a.name.localeCompare(b.name),
    );
  }

  /**
   * Reads the networks the user has configured, EVM and non-EVM.
   *
   * @returns The configured networks, keyed by CAIP-2 chain ID.
   */
  #getConfiguredNetworks(): Map<CaipChainId, ConfiguredNetwork> {
    const { networkConfigurationsByChainId } = this.#messenger.call(
      'NetworkController:getState',
    );
    const { multichainNetworkConfigurationsByChainId } = this.#messenger.call(
      'MultichainNetworkController:getState',
    );

    const evm = Object.values(networkConfigurationsByChainId).map(
      ({ chainId, name, nativeCurrency }): [CaipChainId, ConfiguredNetwork] => [
        toEvmCaipChainId(chainId),
        { name, ticker: nativeCurrency },
      ],
    );
    const nonEvm = Object.values(multichainNetworkConfigurationsByChainId)
      // EVM chains are owned by NetworkController.
      .filter(({ isEvm }) => !isEvm)
      .map(({ chainId, name }): [CaipChainId, ConfiguredNetwork] => [
        chainId,
        { name },
      ]);
    return new Map([...evm, ...nonEvm]);
  }

  /**
   * Reads the user's enabled networks.
   *
   * @returns The enabled chain IDs, in CAIP-2.
   */
  #getEnabledChainIds(): Set<CaipChainId> {
    const { enabledNetworkMap } = this.#messenger.call(
      'NetworkEnablementController:getState',
    );
    // The enablement map keys EVM chains by hex and every other chain by CAIP-2.
    return new Set(
      Object.values(enabledNetworkMap).flatMap((chains) =>
        Object.entries(chains)
          .filter(([, isEnabled]) => isEnabled)
          .map(([key]) =>
            isStrictHexString(key)
              ? toEvmCaipChainId(key)
              : (key as CaipChainId),
          ),
      ),
    );
  }

  /**
   * Finds configured networks that must not be deleted whatever the registry
   * says: the selected network, and the last enabled EVM network.
   *
   * @param configured - The configured networks.
   * @param enabled - The enabled chain IDs.
   * @returns The chain IDs that cannot be deleted.
   */
  #getUndeletableChainIds(
    configured: Map<CaipChainId, ConfiguredNetwork>,
    enabled: Set<CaipChainId>,
  ): Set<CaipChainId> {
    const selected = this.#messenger.call(
      'NetworkController:getSelectedChainId',
    );
    const enabledEvm = [...configured.keys()].filter(
      (chainId) => isEvmChainId(chainId) && enabled.has(chainId),
    );
    return new Set([
      ...(selected ? [toEvmCaipChainId(selected)] : []),
      ...(enabledEvm.length === 1 ? enabledEvm : []),
    ]);
  }

  /**
   * Builds the entry of a network the user has configured.
   *
   * @param chainId - The chain ID.
   * @param network - The user's configuration.
   * @param registryEntry - The chain's registry entry, if any.
   * @param state - The chain's wallet state.
   * @param state.isEnabled - Whether the chain is enabled.
   * @param state.isUndeletable - Whether a wallet guard blocks deleting it.
   * @returns The entry.
   */
  #toConfiguredEntry(
    chainId: CaipChainId,
    network: ConfiguredNetwork,
    registryEntry: RegistryNetworkConfig | undefined,
    {
      isEnabled,
      isUndeletable,
    }: { isEnabled: boolean; isUndeletable: boolean },
  ): NetworkViewEntry {
    const listed = getListedConfig(registryEntry);
    return {
      chainId,
      name: network.name,
      imageUrl: registryEntry?.imageUrl ?? '',
      ticker: network.ticker ?? registryEntry?.assets.native.symbol ?? '',
      categories: getCategories(listed),
      isEnabled,
      deletable:
        // MultichainNetworkController cannot remove non-EVM networks.
        isEvmChainId(chainId) &&
        (listed?.isDeletable ?? true) &&
        !isUndeletable,
    };
  }

  /**
   * Builds the entry of a featured registry network the user has not added.
   *
   * @param entry - The registry entry.
   * @returns The entry: not enabled yet, and nothing to delete.
   */
  #toOfferedEntry(entry: RegistryNetworkConfig): NetworkViewEntry {
    return {
      chainId: entry.chainId,
      name: entry.name,
      imageUrl: entry.imageUrl,
      ticker: entry.assets.native.symbol,
      categories: getCategories(entry.config),
      isEnabled: false,
      deletable: false,
    };
  }
}
