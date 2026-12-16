import { is } from '@metamask/superstruct';
import { describe, expect, it } from 'vitest';

import { createMockNetworkConfig } from '../../tests/helpers.js';
import { RegistryNetworkConfigSchema } from './types.js';

describe('RegistryNetworkConfigSchema', () => {
  const isValidChain = (chain: unknown): boolean =>
    is(chain, RegistryNetworkConfigSchema);

  it('accepts object-form RPC fallback providers', () => {
    expect(
      isValidChain(
        createMockNetworkConfig({
          chainId: 'eip155:1672',
          rpcProviders: {
            default: {
              url: 'https://rpc.pharos.xyz',
              type: 'custom',
              networkClientId: 'pharos-mainnet',
            },
            fallbacks: [
              {
                url: 'https://infra.originstake.com/pharos/evm',
                type: 'custom',
                networkClientId: 'pharos-mainnet-fallback',
              },
            ],
          },
        }),
      ),
    ).toBe(true);
  });

  it('still accepts string-form RPC fallbacks', () => {
    expect(
      isValidChain(
        createMockNetworkConfig({
          rpcProviders: {
            default: {
              url: 'https://mainnet.infura.io/v3/{infuraProjectId}',
              type: 'infura',
              networkClientId: 'mainnet',
            },
            fallbacks: ['https://mainnet.example.com'],
          },
        }),
      ),
    ).toBe(true);
  });

  it('rejects RPC fallback entries that are neither strings nor provider objects', () => {
    const validChain = createMockNetworkConfig();
    const invalidChain = {
      ...validChain,
      rpcProviders: { ...validChain.rpcProviders, fallbacks: [42] },
    };

    expect(isValidChain(invalidChain)).toBe(false);
  });

  it('accepts a chain with capabilities and a valid HTTPS landingPageUrl', () => {
    expect(
      isValidChain(
        createMockNetworkConfig({
          capabilities: {
            supportsBatchSell: true,
            isGasSponsored: true,
            supportsSmartTransactions: true,
          },
          landingPageUrl: 'https://portfolio.metamask.io/networks/ethereum',
        }),
      ),
    ).toBe(true);
  });

  it('still accepts a chain without capabilities or landingPageUrl', () => {
    const { capabilities: _capabilities, ...withoutCapabilities } =
      createMockNetworkConfig();

    expect(isValidChain(withoutCapabilities)).toBe(true);
  });

  it('rejects capabilities with missing or non-boolean fields', () => {
    const validChain = createMockNetworkConfig();

    expect(
      isValidChain({
        ...validChain,
        capabilities: {
          supportsBatchSell: true,
          isGasSponsored: true,
        },
      }),
    ).toBe(false);

    expect(
      isValidChain({
        ...validChain,
        capabilities: {
          supportsBatchSell: true,
          isGasSponsored: true,
          supportsSmartTransactions: 'yes',
        },
      }),
    ).toBe(false);
  });

  it('rejects a landingPageUrl that is not HTTPS', () => {
    expect(
      isValidChain(
        createMockNetworkConfig({
          landingPageUrl: 'http://portfolio.metamask.io/ethereum',
        }),
      ),
    ).toBe(false);
  });
});
