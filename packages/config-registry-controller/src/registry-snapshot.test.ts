import { is } from '@metamask/superstruct';
import { describe, expect, it } from 'vitest';

import { createMockNetworkConfig } from '../tests/helpers.js';
import {
  ChainsSnapshotSchema,
  chainsSnapshotToFallbackConfig,
} from './registry-snapshot.js';

function createSnapshot(): {
  data: {
    snapshotSchemaVersion: number;
    version: string;
    timestamp: number;
    chains: {
      all: ReturnType<typeof createMockNetworkConfig>[];
      featured: ReturnType<typeof createMockNetworkConfig>[];
      active: ReturnType<typeof createMockNetworkConfig>[];
      default: ReturnType<typeof createMockNetworkConfig>[];
    };
  };
} {
  const ethereum = createMockNetworkConfig({
    chainId: 'eip155:1',
    name: 'Ethereum Mainnet',
    capabilities: {
      supportsBatchSell: true,
      isGasSponsored: true,
      supportsSmartTransactions: true,
    },
    landingPageUrl: 'https://portfolio.metamask.io/networks/ethereum',
  });
  const polygon = createMockNetworkConfig({
    chainId: 'eip155:137',
    name: 'Polygon',
  });

  return {
    data: {
      snapshotSchemaVersion: 1,
      version: 'abcdef1234567890',
      timestamp: 1700000000000,
      chains: {
        all: [ethereum, polygon],
        featured: [ethereum, polygon],
        active: [ethereum, polygon],
        default: [ethereum],
      },
    },
  };
}

describe('ChainsSnapshotSchema', () => {
  it('accepts a valid snapshots artifact', () => {
    expect(is(createSnapshot(), ChainsSnapshotSchema)).toBe(true);
  });

  it('rejects an unsupported snapshotSchemaVersion', () => {
    const snapshot = createSnapshot();
    snapshot.data.snapshotSchemaVersion = 2;

    expect(is(snapshot, ChainsSnapshotSchema)).toBe(false);
  });

  it('rejects missing aggregations', () => {
    const snapshot = createSnapshot();
    // @ts-expect-error testing invalid input
    delete snapshot.data.chains.default;

    expect(is(snapshot, ChainsSnapshotSchema)).toBe(false);
  });
});

describe('chainsSnapshotToFallbackConfig', () => {
  it('collapses chains.all into a map keyed by chain ID', () => {
    const result = chainsSnapshotToFallbackConfig(createSnapshot());

    expect(Object.keys(result)).toStrictEqual(['eip155:1', 'eip155:137']);
    expect(result['eip155:1']?.name).toBe('Ethereum Mainnet');
    expect(result['eip155:137']?.name).toBe('Polygon');
  });

  it('preserves capabilities and landingPageUrl from the snapshot', () => {
    const result = chainsSnapshotToFallbackConfig(createSnapshot());

    expect(result['eip155:1']?.capabilities).toStrictEqual({
      supportsBatchSell: true,
      isGasSponsored: true,
      supportsSmartTransactions: true,
    });
    expect(result['eip155:1']?.landingPageUrl).toBe(
      'https://portfolio.metamask.io/networks/ethereum',
    );
  });

  it('throws on a malformed snapshot', () => {
    expect(() =>
      chainsSnapshotToFallbackConfig({ data: { snapshotSchemaVersion: 1 } }),
    ).toThrow(/At path: data\.version/u);
  });
});
