import { describe, expect, it } from 'vitest';

import { createMockNetworkConfig } from '../tests/helpers.js';
import { ConfigRegistryControllerState } from './ConfigRegistryController.js';
import {
  selectActiveNetworks,
  selectBatchSellChainIds,
  selectDefaultNetworks,
  selectEvmAutoEnabledNetworksChainIds,
  selectFeaturedNetworks,
  selectGasSponsoredChainIds,
  selectNetworks,
  selectNetworksByPriority,
  selectNetworkCapabilities,
  selectNetworkLandingPageUrl,
  selectSmartTransactionsChainIds,
} from './selectors.js';

describe('selectors', () => {
  describe('selectNetworks', () => {
    it('returns all networks from state', () => {
      const networks = {
        'eip155:1': createMockNetworkConfig({ chainId: 'eip155:1' }),
        'eip155:137': createMockNetworkConfig({
          chainId: 'eip155:137',
          name: 'Polygon',
        }),
      };
      const state = {
        configs: { networks },
        version: '1.0.0',
        lastFetched: Date.now(),
        etag: null,
      };

      expect(selectNetworks(state)).toBe(networks);
      expect(selectNetworks(state)).toStrictEqual(networks);
    });
  });

  describe('selectFeaturedNetworks', () => {
    it('returns only featured, active, non-testnet networks', () => {
      const networks = {
        'eip155:1': createMockNetworkConfig({
          chainId: 'eip155:1',
          config: { isFeatured: true, isActive: true, isTestnet: false },
        }),
        'eip155:5': createMockNetworkConfig({
          chainId: 'eip155:5',
          name: 'Goerli',
          config: { isFeatured: true, isActive: true, isTestnet: true },
        }),
        'eip155:10': createMockNetworkConfig({
          chainId: 'eip155:10',
          name: 'Optimism',
          config: { isFeatured: false, isActive: true, isTestnet: false },
        }),
        'eip155:137': createMockNetworkConfig({
          chainId: 'eip155:137',
          name: 'Polygon',
          config: { isFeatured: true, isActive: false, isTestnet: false },
        }),
      };
      const state = {
        configs: { networks },
        version: '1.0.0',
        lastFetched: Date.now(),
        etag: null,
      };

      const featured = selectFeaturedNetworks(state);
      expect(Object.keys(featured)).toHaveLength(1);
      expect(featured['eip155:1']).toBeDefined();
      expect(featured['eip155:5']).toBeUndefined();
      expect(featured['eip155:10']).toBeUndefined();
      expect(featured['eip155:137']).toBeUndefined();
    });

    it('returns empty object when no networks match', () => {
      const networks = {
        'eip155:5': createMockNetworkConfig({
          chainId: 'eip155:5',
          config: { isTestnet: true },
        }),
      };
      const state = {
        configs: { networks },
        version: '1.0.0',
        lastFetched: Date.now(),
        etag: null,
      };

      const featured = selectFeaturedNetworks(state);
      expect(Object.keys(featured)).toHaveLength(0);
    });
  });

  describe('selectEvmAutoEnabledNetworksChainIds', () => {
    it('returns the list of CAIP-2 chain IDs for auto-enabled EVM networks', () => {
      const state: ConfigRegistryControllerState = {
        configs: {
          networks: {
            'eip155:1': createMockNetworkConfig({
              chainId: 'eip155:1',
              config: {
                isAutoEnabled: true,
                isActive: true,
                isDeprecated: false,
              },
            }),
            'eip155:3': createMockNetworkConfig({
              chainId: 'eip155:3',
              config: {
                isAutoEnabled: false,
                isActive: true,
                isDeprecated: false,
              },
            }),
            'eip155:4': createMockNetworkConfig({
              chainId: 'eip155:4',
              config: {
                isAutoEnabled: true,
                isActive: false,
                isDeprecated: false,
              },
            }),
            'eip155:5': createMockNetworkConfig({
              chainId: 'eip155:5',
              config: {
                isAutoEnabled: true,
                isActive: true,
                isDeprecated: true,
              },
            }),
            'eip155:6': createMockNetworkConfig({
              chainId: 'eip155:6',
              config: {
                isAutoEnabled: true,
                isActive: true,
                isDeprecated: false,
              },
            }),
            'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp': createMockNetworkConfig({
              chainId: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
              config: {
                isAutoEnabled: true,
                isActive: true,
                isDeprecated: false,
              },
            }),
          },
        },
        version: '1.0.0',
        lastFetched: Date.now(),
        etag: null,
      };

      const result = selectEvmAutoEnabledNetworksChainIds(state);
      expect(result).toStrictEqual(['eip155:1', 'eip155:6']);
    });

    it('returns the same array reference when the chain IDs have not changed', () => {
      const networks = {
        'eip155:1': createMockNetworkConfig({
          chainId: 'eip155:1',
          config: { isAutoEnabled: true, isActive: true, isDeprecated: false },
        }),
      };
      const state: ConfigRegistryControllerState = {
        configs: { networks },
        version: '1.0.0',
        lastFetched: 1,
        etag: null,
      };

      const first = selectEvmAutoEnabledNetworksChainIds(state);
      // Unrelated state change, same `networks` object.
      const second = selectEvmAutoEnabledNetworksChainIds({
        ...state,
        lastFetched: 2,
      });
      // New `networks` object with the same auto-enabled chain IDs.
      const third = selectEvmAutoEnabledNetworksChainIds({
        ...state,
        configs: { networks: { ...networks } },
      });

      expect(second).toBe(first);
      expect(third).toBe(first);
    });
  });

  describe('priority and default bundle selectors', () => {
    const networks = {
      'eip155:137': createMockNetworkConfig({
        chainId: 'eip155:137',
        name: 'Polygon',
        config: { priority: 2, isActive: true, isDefault: true },
      }),
      'eip155:10': createMockNetworkConfig({
        chainId: 'eip155:10',
        name: 'Optimism',
        config: { priority: 1, isActive: true, isDefault: false },
      }),
      'eip155:1': createMockNetworkConfig({
        chainId: 'eip155:1',
        name: 'Ethereum Mainnet',
        config: { priority: 1, isActive: true, isDefault: true },
      }),
      'eip155:5': createMockNetworkConfig({
        chainId: 'eip155:5',
        name: 'Goerli',
        config: {
          priority: 0,
          isActive: true,
          isTestnet: true,
          isDefault: true,
        },
      }),
      'eip155:999': createMockNetworkConfig({
        chainId: 'eip155:999',
        name: 'Archived',
        config: { priority: 0, isActive: false, isDefault: true },
      }),
    };
    const state: ConfigRegistryControllerState = {
      configs: { networks },
      version: '1.0.0',
      lastFetched: 1,
      etag: null,
    };

    it('orders networks by ascending priority with numeric chain-ID tie-break', () => {
      expect(
        selectNetworksByPriority(state).map(({ chainId }) => chainId),
      ).toStrictEqual([
        'eip155:5',
        'eip155:999',
        'eip155:1',
        'eip155:10',
        'eip155:137',
      ]);
    });

    it('returns active networks in priority order', () => {
      expect(
        selectActiveNetworks(state).map(({ chainId }) => chainId),
      ).toStrictEqual(['eip155:5', 'eip155:1', 'eip155:10', 'eip155:137']);
    });

    it('returns active non-testnet default-bundle members in priority order', () => {
      expect(
        selectDefaultNetworks(state).map(({ chainId }) => chainId),
      ).toStrictEqual(['eip155:1', 'eip155:137']);
    });

    it('keeps featured networks ordered by priority', () => {
      const featuredState: ConfigRegistryControllerState = {
        ...state,
        configs: {
          networks: {
            'eip155:137': createMockNetworkConfig({
              chainId: 'eip155:137',
              config: { priority: 4, isFeatured: true, isActive: true },
            }),
            'eip155:1': createMockNetworkConfig({
              chainId: 'eip155:1',
              config: { priority: 0, isFeatured: true, isActive: true },
            }),
          },
        },
      };
      expect(Object.keys(selectFeaturedNetworks(featuredState))).toStrictEqual([
        'eip155:1',
        'eip155:137',
      ]);
    });
  });

  describe('capabilities and landing page selectors', () => {
    const state: ConfigRegistryControllerState = {
      configs: {
        networks: {
          'eip155:1': createMockNetworkConfig({
            chainId: 'eip155:1',
            capabilities: {
              supportsBatchSell: true,
              isGasSponsored: true,
              supportsSmartTransactions: true,
            },
            landingPageUrl: 'https://portfolio.metamask.io/networks/ethereum',
            config: { priority: 0, isActive: true },
          }),
          'eip155:10': createMockNetworkConfig({
            chainId: 'eip155:10',
            capabilities: {
              supportsBatchSell: false,
              isGasSponsored: true,
              supportsSmartTransactions: false,
            },
            config: { priority: 1, isActive: true },
          }),
          'eip155:137': createMockNetworkConfig({
            chainId: 'eip155:137',
            capabilities: {
              supportsBatchSell: true,
              isGasSponsored: false,
              supportsSmartTransactions: false,
            },
            config: { priority: 0, isActive: false },
          }),
          'eip155:5': createMockNetworkConfig({
            chainId: 'eip155:5',
            capabilities: {
              supportsBatchSell: false,
              isGasSponsored: false,
              supportsSmartTransactions: false,
            },
            config: { priority: 2, isActive: true },
          }),
        },
      },
      version: '1.0.0',
      lastFetched: 1,
      etag: null,
    };

    it('returns active batch-sell chain IDs in priority order', () => {
      expect(selectBatchSellChainIds(state)).toStrictEqual(['eip155:1']);
    });

    it('returns active gas-sponsored chain IDs in priority order', () => {
      expect(selectGasSponsoredChainIds(state)).toStrictEqual([
        'eip155:1',
        'eip155:10',
      ]);
    });

    it('returns active smart-transaction chain IDs in priority order', () => {
      expect(selectSmartTransactionsChainIds(state)).toStrictEqual([
        'eip155:1',
      ]);
    });

    it('treats missing capabilities as all-false', () => {
      const withoutCapabilities = createMockNetworkConfig({
        chainId: 'eip155:2',
        capabilities: undefined,
        config: { isActive: true },
      });
      const stateWithoutCapabilities: ConfigRegistryControllerState = {
        configs: { networks: { 'eip155:2': withoutCapabilities } },
        version: '1.0.0',
        lastFetched: 1,
        etag: null,
      };

      expect(
        selectNetworkCapabilities(stateWithoutCapabilities, 'eip155:2'),
      ).toStrictEqual({
        supportsBatchSell: false,
        isGasSponsored: false,
        supportsSmartTransactions: false,
      });
      expect(selectBatchSellChainIds(stateWithoutCapabilities)).toStrictEqual(
        [],
      );
    });

    it('returns the landing page URL or undefined', () => {
      expect(selectNetworkLandingPageUrl(state, 'eip155:1')).toBe(
        'https://portfolio.metamask.io/networks/ethereum',
      );
      expect(selectNetworkLandingPageUrl(state, 'eip155:10')).toBeUndefined();
      expect(selectNetworkLandingPageUrl(state, 'eip155:999')).toBeUndefined();
    });
  });
});
