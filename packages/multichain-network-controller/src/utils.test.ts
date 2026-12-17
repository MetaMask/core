import {
  BtcScope,
  SolScope,
  EthScope,
  XlmScope,
  XrpScope,
} from '@metamask/keyring-api';
import type { CaipChainId } from '@metamask/keyring-api';
import type { NetworkConfiguration } from '@metamask/network-controller';
import { KnownCaipNamespace } from '@metamask/utils';
import { describe, expect, it } from 'vitest';

import {
  isEvmCaipChainId,
  toEvmCaipChainId,
  convertEvmCaipToHexChainId,
  getChainIdForNonEvm,
  checkIfSupportedCaipChainId,
  toMultichainNetworkConfiguration,
  toMultichainNetworkConfigurationsByChainId,
  isKnownCaipNamespace,
} from './utils.js';

describe('utils', () => {
  describe('getChainIdForNonEvm', () => {
    it('returns Solana chain ID for Solana scopes', () => {
      const scopes = [SolScope.Mainnet, SolScope.Testnet, SolScope.Devnet];
      expect(getChainIdForNonEvm(scopes)).toBe(SolScope.Mainnet);
    });

    it('returns Bitcoin chain ID for Bitcoin scopes', () => {
      let scopes = [BtcScope.Mainnet];
      expect(getChainIdForNonEvm(scopes)).toBe(BtcScope.Mainnet);

      scopes = [BtcScope.Testnet];
      expect(getChainIdForNonEvm(scopes)).toBe(BtcScope.Testnet);
    });

    it('returns Stellar chain ID for Stellar scopes', () => {
      const scopes = [XlmScope.Pubnet, XlmScope.Testnet];
      expect(getChainIdForNonEvm(scopes)).toBe(XlmScope.Pubnet);
    });

    it('returns Ripple chain ID for XRPL scopes', () => {
      const scopes = [XrpScope.Mainnet];
      expect(getChainIdForNonEvm(scopes)).toBe(XrpScope.Mainnet);
    });

    it('throws error if network is not found', () => {
      const scopes = ['unknown:scope' as CaipChainId];
      expect(() => getChainIdForNonEvm(scopes)).toThrow(
        'Unsupported scope: unknown:scope.',
      );
    });
  });

  describe('checkIfSupportedCaipChainId', () => {
    it('returns true for supported CAIP chain IDs', () => {
      expect(checkIfSupportedCaipChainId(SolScope.Mainnet)).toBe(true);
      expect(checkIfSupportedCaipChainId(BtcScope.Mainnet)).toBe(true);
      expect(checkIfSupportedCaipChainId(XlmScope.Pubnet)).toBe(true);
      expect(checkIfSupportedCaipChainId(XlmScope.Testnet)).toBe(true);
      expect(checkIfSupportedCaipChainId(XrpScope.Mainnet)).toBe(true);
    });

    it('returns false for non-CAIP IDs', () => {
      expect(checkIfSupportedCaipChainId('mainnet' as CaipChainId)).toBe(false);
    });

    it('returns false for unsupported CAIP chain IDs', () => {
      expect(checkIfSupportedCaipChainId('eip155:1')).toBe(false);
    });
  });

  describe('toMultichainNetworkConfiguration', () => {
    it('updates the network configuration for a single EVM network', () => {
      const network: NetworkConfiguration = {
        chainId: '0x1',
        name: 'Ethereum Mainnet',
        nativeCurrency: 'ETH',
        blockExplorerUrls: ['https://etherscan.io'],
        defaultBlockExplorerUrlIndex: 0,
        rpcEndpoints: [],
        defaultRpcEndpointIndex: 0,
      };
      expect(toMultichainNetworkConfiguration(network)).toStrictEqual({
        chainId: 'eip155:1',
        isEvm: true,
        name: 'Ethereum Mainnet',
        nativeCurrency: 'ETH',
        blockExplorerUrls: ['https://etherscan.io'],
        defaultBlockExplorerUrlIndex: 0,
      });
    });

    it('updates the network configuration for a single non-EVM network with undefined name', () => {
      const network: NetworkConfiguration = {
        chainId: '0x1',
        // @ts-expect-error - set as undefined for test case
        name: undefined,
        nativeCurrency: 'ETH',
        blockExplorerUrls: ['https://etherscan.io'],
        defaultBlockExplorerUrlIndex: 0,
        rpcEndpoints: [
          {
            url: 'https://mainnet.infura.io/',
            networkClientId: 'random-id',
            // @ts-expect-error - network-controller does not export RpcEndpointType
            type: 'custom',
          },
        ],
        defaultRpcEndpointIndex: 0,
      };
      expect(toMultichainNetworkConfiguration(network)).toStrictEqual({
        chainId: 'eip155:1',
        isEvm: true,
        name: 'https://mainnet.infura.io/',
        nativeCurrency: 'ETH',
        blockExplorerUrls: ['https://etherscan.io'],
        defaultBlockExplorerUrlIndex: 0,
      });
    });

    it('uses default block explorer index when undefined', () => {
      const network: NetworkConfiguration = {
        chainId: '0x1',
        name: 'Ethereum Mainnet',
        nativeCurrency: 'ETH',
        blockExplorerUrls: ['https://etherscan.io'],
        defaultBlockExplorerUrlIndex: undefined,
        rpcEndpoints: [],
        defaultRpcEndpointIndex: 0,
      };
      expect(toMultichainNetworkConfiguration(network)).toStrictEqual({
        chainId: 'eip155:1',
        isEvm: true,
        name: 'Ethereum Mainnet',
        nativeCurrency: 'ETH',
        blockExplorerUrls: ['https://etherscan.io'],
        defaultBlockExplorerUrlIndex: 0,
      });
    });
  });

  describe('toMultichainNetworkConfigurationsByChainId', () => {
    it('updates the network configurations for multiple EVM networks', () => {
      const networks: Record<string, NetworkConfiguration> = {
        '0x1': {
          chainId: '0x1',
          name: 'Ethereum Mainnet',
          nativeCurrency: 'ETH',
          blockExplorerUrls: ['https://etherscan.io'],
          defaultBlockExplorerUrlIndex: 0,
          rpcEndpoints: [],
          defaultRpcEndpointIndex: 0,
        },
        '0xe708': {
          chainId: '0xe708',
          name: 'Linea',
          nativeCurrency: 'ETH',
          blockExplorerUrls: ['https://lineascan.build'],
          defaultBlockExplorerUrlIndex: 0,
          rpcEndpoints: [],
          defaultRpcEndpointIndex: 0,
        },
      };
      expect(
        toMultichainNetworkConfigurationsByChainId(networks),
      ).toStrictEqual({
        'eip155:1': {
          chainId: 'eip155:1',
          isEvm: true,
          name: 'Ethereum Mainnet',
          nativeCurrency: 'ETH',
          blockExplorerUrls: ['https://etherscan.io'],
          defaultBlockExplorerUrlIndex: 0,
        },
        'eip155:59144': {
          chainId: 'eip155:59144',
          isEvm: true,
          name: 'Linea',
          nativeCurrency: 'ETH',
          blockExplorerUrls: ['https://lineascan.build'],
          defaultBlockExplorerUrlIndex: 0,
        },
      });
    });
  });

  describe('convertEvmCaipToHexChainId', () => {
    it('converts a hex chain ID to a CAIP chain ID', () => {
      expect(toEvmCaipChainId('0x1')).toBe('eip155:1');
      expect(toEvmCaipChainId('0xe708')).toBe('eip155:59144');
      expect(toEvmCaipChainId('0x539')).toBe('eip155:1337');
    });
  });

  describe('convertCaipToHexChainId', () => {
    it('converts a CAIP chain ID to a hex chain ID', () => {
      expect(convertEvmCaipToHexChainId(EthScope.Mainnet)).toBe('0x1');
      expect(convertEvmCaipToHexChainId('eip155:56')).toBe('0x38');
      expect(convertEvmCaipToHexChainId('eip155:80094')).toBe('0x138de');
      expect(convertEvmCaipToHexChainId('eip155:8453')).toBe('0x2105');
    });

    it('throws an error given a CAIP chain ID with an unsupported namespace', () => {
      expect(() => convertEvmCaipToHexChainId(BtcScope.Mainnet)).toThrow(
        'Unsupported CAIP chain ID namespace: bip122. Only eip155 is supported.',
      );
      expect(() => convertEvmCaipToHexChainId(SolScope.Mainnet)).toThrow(
        'Unsupported CAIP chain ID namespace: solana. Only eip155 is supported.',
      );
    });
  });

  describe('isEvmCaipChainId', () => {
    it('returns true for EVM chain IDs', () => {
      expect(isEvmCaipChainId(EthScope.Mainnet)).toBe(true);
      expect(isEvmCaipChainId(SolScope.Mainnet)).toBe(false);
      expect(isEvmCaipChainId(BtcScope.Mainnet)).toBe(false);
    });
  });

  describe('isKnownCaipNamespace', () => {
    it('returns true for known CAIP namespaces', () => {
      expect(isKnownCaipNamespace(KnownCaipNamespace.Eip155)).toBe(true);
      expect(isKnownCaipNamespace(KnownCaipNamespace.Bip122)).toBe(true);
      expect(isKnownCaipNamespace(KnownCaipNamespace.Solana)).toBe(true);
    });

    it('returns false for unknown namespaces', () => {
      expect(isKnownCaipNamespace('unknown')).toBe(false);
      expect(isKnownCaipNamespace('cosmos')).toBe(false);
      expect(isKnownCaipNamespace('')).toBe(false);
    });
  });
});
