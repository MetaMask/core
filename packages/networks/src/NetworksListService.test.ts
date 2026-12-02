import type { AccountTreeControllerGetAccountsFromSelectedAccountGroupAction } from '@metamask/account-tree-controller';
import type {
  ConfigRegistryControllerState,
  RegistryNetworkConfig,
} from '@metamask/config-registry-controller';
import { Messenger, MOCK_ANY_NAMESPACE } from '@metamask/messenger';
import type {
  MessengerActions,
  MessengerEvents,
  MockAnyNamespace,
} from '@metamask/messenger';
import type { MultichainNetworkControllerState } from '@metamask/multichain-network-controller';
import type {
  NetworkConfiguration,
  NetworkState,
} from '@metamask/network-controller';
import type { NetworkEnablementControllerState } from '@metamask/network-enablement-controller';
import { KnownCaipNamespace } from '@metamask/utils';
import type { CaipChainId, Hex } from '@metamask/utils';
import { describe, expect, it, vi } from 'vitest';

import { filterEnabled, filterNamespaces } from './derive.js';
import { NetworksListService } from './NetworksListService.js';
import type { NetworksListServiceMessenger } from './NetworksListService.js';
import { NetworkCategory } from './types.js';
import type { NetworkViewEntry } from './types.js';

type RootMessenger = Messenger<
  MockAnyNamespace,
  MessengerActions<NetworksListServiceMessenger>,
  MessengerEvents<NetworksListServiceMessenger>
>;

type AccountsInGroup = ReturnType<
  AccountTreeControllerGetAccountsFromSelectedAccountGroupAction['handler']
>;

const SOLANA = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
const BITCOIN = 'bip122:000000000019d6689c085ae165831e93';

const registryEntry = (
  chainId: CaipChainId,
  name: string,
  symbol: string,
  config: Partial<RegistryNetworkConfig['config']>,
): RegistryNetworkConfig => ({
  chainId,
  name,
  imageUrl: `${name.toLowerCase()}.svg`,
  coingeckoPlatformId: '',
  assets: {
    native: { assetId: '', imageUrl: '', name: symbol, symbol, decimals: 18 },
  },
  rpcProviders: {
    default: { url: '', type: '', networkClientId: '' },
    fallbacks: [],
  },
  blockExplorerUrls: { default: '', fallbacks: [] },
  config: {
    isActive: true,
    isTestnet: false,
    isDefault: false,
    isFeatured: false,
    isDeprecated: false,
    isDeletable: true,
    priority: 2,
    ...config,
  },
});

const REGISTRY = [
  registryEntry('eip155:1', 'Ethereum', 'ETH', {
    isDefault: true,
    isFeatured: true,
    isDeletable: false,
    priority: 0,
  }),
  registryEntry('eip155:59144', 'Linea', 'ETH', { isFeatured: true }),
  // Featured but not configured: offered.
  registryEntry('eip155:8453', 'Base', 'ETH', { isFeatured: true }),
  // In the catalog but neither default, featured, nor testnet.
  registryEntry('eip155:534352', 'Scroll', 'ETH', { priority: 3 }),
  // Configured, then deprecated in the registry: degrades to custom.
  registryEntry('eip155:50', 'XDC', 'XDC', {
    isActive: false,
    isFeatured: true,
    isDeletable: false,
  }),
  // Prelaunch and not configured: never offered.
  registryEntry('eip155:4663', 'Prelaunch', 'PRE', {
    isActive: false,
    isFeatured: true,
  }),
  // Active but not featured and not configured: not offered.
  registryEntry('eip155:999', 'Catalog only', 'CAT', {}),
  registryEntry(SOLANA, 'Solana', 'SOL', {
    isFeatured: true,
    isDeletable: false,
  }),
  registryEntry('eip155:11155111', 'Sepolia', 'SepoliaETH', {
    isTestnet: true,
    priority: 3,
  }),
];

const evmConfig = (
  chainId: Hex,
  name: string,
  nativeCurrency: string,
): NetworkConfiguration => ({
  chainId,
  name,
  nativeCurrency,
  blockExplorerUrls: [],
  defaultRpcEndpointIndex: 0,
  rpcEndpoints: [],
});

const EVM_CONFIGS = [
  evmConfig('0x1', 'Ethereum Mainnet', 'ETH'),
  evmConfig('0xe708', 'Linea', 'ETH'),
  evmConfig('0x82750', 'Scroll', 'ETH'),
  evmConfig('0x32', 'XDC Network', 'XDC'),
  evmConfig('0xaa36a7', 'Sepolia', 'SepoliaETH'),
  evmConfig('0x539', 'Localhost 8545', 'ETH'),
];

const ENABLED_NETWORK_MAP: NetworkEnablementControllerState['enabledNetworkMap'] =
  {
    [KnownCaipNamespace.Eip155]: {
      '0x1': true,
      '0xe708': true,
      '0x82750': false,
      '0x32': true,
      '0xaa36a7': false,
      '0x539': false,
      // Enabled in the map but not configured: not enabled.
      '0x2105': true,
    },
    [KnownCaipNamespace.Solana]: { [SOLANA]: true },
    [KnownCaipNamespace.Bip122]: { [BITCOIN]: false },
  };

const COMPOSITE: NetworkViewEntry[] = [
  {
    chainId: 'eip155:1',
    name: 'Ethereum Mainnet',
    imageUrl: 'ethereum.svg',
    ticker: 'ETH',
    categories: [NetworkCategory.Default, NetworkCategory.Featured],
    isEnabled: true,
    deletable: false,
  },
  {
    chainId: 'eip155:8453',
    name: 'Base',
    imageUrl: 'base.svg',
    ticker: 'ETH',
    categories: [NetworkCategory.Featured],
    isEnabled: false,
    deletable: false,
  },
  {
    chainId: 'eip155:59144',
    name: 'Linea',
    imageUrl: 'linea.svg',
    ticker: 'ETH',
    categories: [NetworkCategory.Featured],
    isEnabled: true,
    deletable: true,
  },
  {
    chainId: SOLANA,
    name: 'Solana',
    imageUrl: 'solana.svg',
    ticker: 'SOL',
    categories: [NetworkCategory.Featured],
    isEnabled: true,
    deletable: false,
  },
  {
    chainId: 'eip155:534352',
    name: 'Scroll',
    imageUrl: 'scroll.svg',
    ticker: 'ETH',
    categories: [NetworkCategory.Custom],
    isEnabled: false,
    deletable: true,
  },
  {
    chainId: 'eip155:11155111',
    name: 'Sepolia',
    imageUrl: 'sepolia.svg',
    ticker: 'SepoliaETH',
    categories: [NetworkCategory.Testnet],
    isEnabled: false,
    deletable: true,
  },
  {
    chainId: BITCOIN,
    name: 'Bitcoin',
    imageUrl: '',
    ticker: '',
    categories: [NetworkCategory.Custom],
    isEnabled: false,
    deletable: false,
  },
  {
    chainId: 'eip155:1337',
    name: 'Localhost 8545',
    imageUrl: '',
    ticker: 'ETH',
    categories: [NetworkCategory.Custom],
    isEnabled: false,
    deletable: false,
  },
  {
    chainId: 'eip155:50',
    name: 'XDC Network',
    imageUrl: 'xdc.svg',
    ticker: 'XDC',
    categories: [NetworkCategory.Custom],
    isEnabled: true,
    deletable: true,
  },
];

const byChainId = (networks: NetworkViewEntry[]): string[] =>
  networks.map(({ chainId }) => chainId);

/**
 * Builds the service over mutable source states.
 *
 * @returns The service, the root messenger, and the mutable sources.
 */
function setup(): {
  service: NetworksListService;
  rootMessenger: RootMessenger;
  sources: {
    enabledNetworkMap: NetworkEnablementControllerState['enabledNetworkMap'];
    selectedChainId: Hex | undefined;
    accounts: AccountsInGroup;
  };
  publishEnablementChange: () => void;
} {
  const sources = {
    enabledNetworkMap: ENABLED_NETWORK_MAP,
    selectedChainId: '0x539' as Hex | undefined,
    accounts: [] as AccountsInGroup,
  };

  const rootMessenger: RootMessenger = new Messenger({
    namespace: MOCK_ANY_NAMESPACE,
  });
  const messenger: NetworksListServiceMessenger = new Messenger({
    namespace: 'NetworksListService',
    parent: rootMessenger,
  });
  rootMessenger.delegate({
    actions: [
      'NetworkController:getState',
      'NetworkController:getSelectedChainId',
      'MultichainNetworkController:getState',
      'NetworkEnablementController:getState',
      'ConfigRegistryController:getState',
      'AccountTreeController:getAccountsFromSelectedAccountGroup',
    ],
    events: [
      'NetworkController:stateChange',
      'MultichainNetworkController:stateChange',
      'NetworkEnablementController:stateChange',
      'ConfigRegistryController:stateChanged',
    ],
    messenger,
  });

  rootMessenger.registerActionHandler(
    'NetworkController:getState',
    () =>
      ({
        networkConfigurationsByChainId: Object.fromEntries(
          EVM_CONFIGS.map((config) => [config.chainId, config]),
        ),
      }) as NetworkState,
  );
  rootMessenger.registerActionHandler(
    'NetworkController:getSelectedChainId',
    () => sources.selectedChainId,
  );
  rootMessenger.registerActionHandler(
    'MultichainNetworkController:getState',
    () =>
      ({
        multichainNetworkConfigurationsByChainId: {
          [SOLANA]: {
            chainId: SOLANA,
            name: 'Solana',
            isEvm: false,
            nativeCurrency: `${SOLANA}/slip44:501`,
          },
          [BITCOIN]: {
            chainId: BITCOIN,
            name: 'Bitcoin',
            isEvm: false,
            nativeCurrency: `${BITCOIN}/slip44:0`,
          },
          // EVM chains are owned by NetworkController, so this is ignored.
          'eip155:1': {
            chainId: 'eip155:1',
            name: 'Ignored',
            isEvm: true,
            nativeCurrency: 'ETH',
            blockExplorerUrls: [],
          },
        },
      }) as unknown as MultichainNetworkControllerState,
  );
  rootMessenger.registerActionHandler(
    'NetworkEnablementController:getState',
    () => ({
      enabledNetworkMap: sources.enabledNetworkMap,
      nativeAssetIdentifiers: {},
    }),
  );
  rootMessenger.registerActionHandler(
    'ConfigRegistryController:getState',
    () =>
      ({
        configs: {
          networks: Object.fromEntries(
            REGISTRY.map((entry) => [entry.chainId, entry]),
          ),
        },
      }) as ConfigRegistryControllerState,
  );
  rootMessenger.registerActionHandler(
    'AccountTreeController:getAccountsFromSelectedAccountGroup',
    () => sources.accounts,
  );

  const service = new NetworksListService({ messenger });
  const publishEnablementChange = (): void =>
    rootMessenger.publish(
      'NetworkEnablementController:stateChange',
      {
        enabledNetworkMap: sources.enabledNetworkMap,
        nativeAssetIdentifiers: {},
      },
      [],
    );

  return { service, rootMessenger, sources, publishEnablementChange };
}

describe('NetworksListService', () => {
  describe('listNetworks', () => {
    it('reconciles the sources into the composite, in registry priority order', () => {
      const { service } = setup();

      expect(service.listNetworks()).toStrictEqual(COMPOSITE);
    });

    it('reads the source controllers live on every call', () => {
      const { service, sources } = setup();
      service.listNetworks();

      sources.selectedChainId = undefined;

      expect(
        service.listNetworks().find(({ chainId }) => chainId === 'eip155:1337')
          ?.deletable,
      ).toBe(true);
    });

    it('is exposed as a messenger action', () => {
      const { rootMessenger } = setup();

      expect(
        rootMessenger.call('NetworksListService:listNetworks'),
      ).toStrictEqual(COMPOSITE);
    });

    it('returns only enabled networks by default', () => {
      const { service } = setup();

      expect(
        byChainId(
          service.listNetworks({ categories: [NetworkCategory.Featured] }),
        ),
      ).toStrictEqual(['eip155:1', 'eip155:59144', SOLANA]);
    });

    it('includes networks that can be enabled when `includeDisabled` is set', () => {
      const { service } = setup();

      expect(
        byChainId(
          service.listNetworks({
            categories: [NetworkCategory.Featured],
            includeDisabled: true,
          }),
        ),
      ).toStrictEqual(['eip155:1', 'eip155:8453', 'eip155:59144', SOLANA]);
    });

    it('filters by namespace', () => {
      const { service } = setup();

      expect(
        byChainId(
          service.listNetworks({
            categories: Object.values(NetworkCategory),
            namespaces: [KnownCaipNamespace.Eip155],
          }),
        ),
      ).toStrictEqual(['eip155:1', 'eip155:59144', 'eip155:50']);
    });

    it('treats the `eip155:0` account scope as every EVM chain', () => {
      const { service, sources } = setup();
      sources.accounts = [{ scopes: ['eip155:0'] }] as AccountsInGroup;

      expect(
        byChainId(
          service.listNetworks({
            categories: Object.values(NetworkCategory),
            accountScoped: true,
          }),
        ),
      ).toStrictEqual(['eip155:1', 'eip155:59144', 'eip155:50']);
    });

    it('narrows to explicit account scopes', () => {
      const { service, sources } = setup();
      sources.accounts = [
        { scopes: ['eip155:59144'] },
        { scopes: [SOLANA] },
      ] as AccountsInGroup;

      expect(
        byChainId(
          service.listNetworks({
            categories: Object.values(NetworkCategory),
            accountScoped: true,
          }),
        ),
      ).toStrictEqual(['eip155:59144', SOLANA]);
    });

    it('applies a custom ordering', () => {
      const { service } = setup();

      expect(
        byChainId(
          service.listNetworks({
            categories: [NetworkCategory.Featured],
            ordering: (a, b) => b.name.localeCompare(a.name),
          }),
        ),
      ).toStrictEqual([SOLANA, 'eip155:59144', 'eip155:1']);
    });

    it('does not let the last enabled EVM network be deleted', () => {
      const { service, sources } = setup();
      sources.enabledNetworkMap = {
        [KnownCaipNamespace.Eip155]: { '0xe708': true },
      };
      sources.selectedChainId = undefined;

      const deletable = service
        .listNetworks({
          categories: Object.values(NetworkCategory),
          includeDisabled: true,
        })
        .filter((entry) => entry.deletable)
        .map(({ chainId }) => chainId);

      expect(deletable).toStrictEqual([
        'eip155:534352',
        'eip155:11155111',
        'eip155:1337',
        'eip155:50',
      ]);
    });
  });

  describe('networksChanged', () => {
    it('publishes the freshly built list when a source changes', () => {
      const { service, rootMessenger, sources, publishEnablementChange } =
        setup();
      const listener = vi.fn<(networks: NetworkViewEntry[]) => void>();
      rootMessenger.subscribe('NetworksListService:networksChanged', listener);

      sources.enabledNetworkMap = {
        ...ENABLED_NETWORK_MAP,
        [KnownCaipNamespace.Eip155]: {
          ...ENABLED_NETWORK_MAP[KnownCaipNamespace.Eip155],
          '0x82750': true,
        },
      };
      publishEnablementChange();

      const [[networks]] = listener.mock.calls;
      expect(
        networks.find(({ chainId }) => chainId === 'eip155:534352')?.isEnabled,
      ).toBe(true);
      expect(service.listNetworks()).toStrictEqual(networks);
    });
  });
});

describe('derivation helpers', () => {
  it('filterEnabled keeps enabled networks', () => {
    expect(byChainId(filterEnabled(COMPOSITE))).toStrictEqual([
      'eip155:1',
      'eip155:59144',
      SOLANA,
      'eip155:50',
    ]);
  });

  it('filterNamespaces keeps the given namespaces', () => {
    expect(
      byChainId(filterNamespaces(COMPOSITE, [KnownCaipNamespace.Bip122])),
    ).toStrictEqual([BITCOIN]);
  });
});
