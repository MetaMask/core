import type { Hex } from '@metamask/byte-utils';
import { BtcScope, SolScope, XlmScope, XrpScope } from '@metamask/keyring-api';
import { describe, expect, it } from 'vitest';

import {
  ETH_USDT_ADDRESS,
  METABRIDGE_ETHEREUM_ADDRESS,
} from '../constants/bridge.js';
import { CHAIN_IDS } from '../constants/chains.js';
import { SWAPS_CHAINID_DEFAULT_TOKEN_MAP } from '../constants/tokens.js';
import { ChainId } from '../types.js';
import {
  getNativeAssetForChainId,
  isBitcoinChainId,
  isCrossChain,
  isEthUsdt,
  isNonEvmChainId,
  isSolanaChainId,
  isStellarChainId,
  isXrplChainId,
  isSwapsDefaultTokenAddress,
  isSwapsDefaultTokenSymbol,
  sumHexes,
} from './bridge.js';

describe('Bridge utils', () => {
  describe('sumHexes', () => {
    it('returns 0x0 for empty input', () => {
      expect(sumHexes()).toBe('0x0');
    });

    it('returns same value for single input', () => {
      expect(sumHexes('0xff')).toBe('0xff');
      expect(sumHexes('0x0')).toBe('0x0');
      expect(sumHexes('0x1')).toBe('0x1');
    });

    it('correctly sums two hex values', () => {
      expect(sumHexes('0x1', '0x1')).toBe('0x2');
      expect(sumHexes('0xff', '0x1')).toBe('0x100');
      expect(sumHexes('0x0', '0xff')).toBe('0xff');
    });

    it('correctly sums multiple hex values', () => {
      expect(sumHexes('0x1', '0x2', '0x3')).toBe('0x6');
      expect(sumHexes('0xff', '0xff', '0x2')).toBe('0x200');
      expect(sumHexes('0x0', '0x0', '0x0')).toBe('0x0');
    });

    it('handles large numbers', () => {
      expect(sumHexes('0xffffffff', '0x1')).toBe('0x100000000');
      expect(sumHexes('0xffffffff', '0xffffffff')).toBe('0x1fffffffe');
    });

    it('throws for invalid hex strings', () => {
      expect(() => sumHexes('0xg')).toThrow('Cannot convert 0xg to a BigInt');
    });
  });

  describe('isEthUsdt', () => {
    it('returns true for ETH USDT address on mainnet', () => {
      expect(isEthUsdt(CHAIN_IDS.MAINNET, ETH_USDT_ADDRESS)).toBe(true);
      expect(isEthUsdt(CHAIN_IDS.MAINNET, ETH_USDT_ADDRESS.toUpperCase())).toBe(
        true,
      );
    });

    it('returns false for non-mainnet chain', () => {
      expect(isEthUsdt(CHAIN_IDS.GOERLI, ETH_USDT_ADDRESS)).toBe(false);
    });

    it('returns false for different address on mainnet', () => {
      expect(isEthUsdt(CHAIN_IDS.MAINNET, METABRIDGE_ETHEREUM_ADDRESS)).toBe(
        false,
      );
    });
  });

  describe('isSwapsDefaultTokenAddress', () => {
    it('returns true for default token address of given chain', () => {
      const chainId = Object.keys(SWAPS_CHAINID_DEFAULT_TOKEN_MAP)[0] as Hex;
      const defaultToken = getNativeAssetForChainId(chainId);

      expect(isSwapsDefaultTokenAddress(defaultToken.address, chainId)).toBe(
        true,
      );
    });

    it('returns false for non-default token address', () => {
      const chainId = Object.keys(SWAPS_CHAINID_DEFAULT_TOKEN_MAP)[0] as Hex;
      expect(isSwapsDefaultTokenAddress('0x1234', chainId)).toBe(false);
    });

    it('returns false for invalid inputs', () => {
      const chainId = Object.keys(SWAPS_CHAINID_DEFAULT_TOKEN_MAP)[0] as Hex;
      expect(isSwapsDefaultTokenAddress('', chainId)).toBe(false);
      expect(isSwapsDefaultTokenAddress('0x1234', '' as Hex)).toBe(false);
    });
  });

  describe('isSwapsDefaultTokenSymbol', () => {
    it('returns true for default token symbol of given chain', () => {
      const chainId = Object.keys(SWAPS_CHAINID_DEFAULT_TOKEN_MAP)[0] as Hex;
      const defaultToken = getNativeAssetForChainId(chainId);

      expect(isSwapsDefaultTokenSymbol(defaultToken.symbol, chainId)).toBe(
        true,
      );
    });

    it('returns false for non-default token symbol', () => {
      const chainId = Object.keys(SWAPS_CHAINID_DEFAULT_TOKEN_MAP)[0] as Hex;
      expect(isSwapsDefaultTokenSymbol('FAKE', chainId)).toBe(false);
    });

    it('returns false for invalid inputs', () => {
      const chainId = Object.keys(SWAPS_CHAINID_DEFAULT_TOKEN_MAP)[0] as Hex;
      expect(isSwapsDefaultTokenSymbol('', chainId)).toBe(false);
      expect(isSwapsDefaultTokenSymbol('ETH', '' as Hex)).toBe(false);
    });
  });

  describe('isSolanaChainId', () => {
    it('returns true for ChainId.SOLANA', () => {
      expect(isSolanaChainId(1151111081099710)).toBe(true);
    });

    it('returns true for SolScope.Mainnet', () => {
      expect(isSolanaChainId(SolScope.Mainnet)).toBe(true);
    });

    it('returns false for other chainIds', () => {
      expect(isSolanaChainId(1)).toBe(false);
      expect(isSolanaChainId('0x0')).toBe(false);
    });
  });

  describe('isBitcoinChainId', () => {
    it('returns true for ChainId.BTC (numeric)', () => {
      expect(isBitcoinChainId(ChainId.BTC)).toBe(true);
      expect(isBitcoinChainId(20000000000001)).toBe(true);
    });

    it('returns true for ChainId.BTC (string)', () => {
      expect(isBitcoinChainId('20000000000001')).toBe(true);
      expect(isBitcoinChainId(ChainId.BTC.toString())).toBe(true);
    });

    it('returns true for BtcScope.Mainnet', () => {
      expect(isBitcoinChainId(BtcScope.Mainnet)).toBe(true);
    });

    it('returns true for BtcScope.Mainnet as string', () => {
      expect(isBitcoinChainId(BtcScope.Mainnet.toString())).toBe(true);
    });

    it('returns false for EVM chainIds (hex)', () => {
      expect(isBitcoinChainId('0x1')).toBe(false);
      expect(isBitcoinChainId('0x89')).toBe(false);
      expect(isBitcoinChainId(CHAIN_IDS.MAINNET)).toBe(false);
    });

    it('returns false for EVM chainIds (numeric)', () => {
      expect(isBitcoinChainId(1)).toBe(false);
      expect(isBitcoinChainId(137)).toBe(false);
      expect(isBitcoinChainId(56)).toBe(false);
    });

    it('returns false for EVM CAIP chainIds', () => {
      expect(isBitcoinChainId('eip155:1')).toBe(false);
      expect(isBitcoinChainId('eip155:137')).toBe(false);
    });

    it('returns false for Solana chainIds', () => {
      expect(isBitcoinChainId(ChainId.SOLANA)).toBe(false);
      expect(isBitcoinChainId(SolScope.Mainnet)).toBe(false);
      expect(isBitcoinChainId('1151111081099710')).toBe(false);
    });

    it('returns false for invalid chainIds', () => {
      expect(isBitcoinChainId('invalid')).toBe(false);
      expect(isBitcoinChainId('test')).toBe(false);
      expect(isBitcoinChainId('')).toBe(false);
    });
  });

  describe('isStellarChainId', () => {
    it('returns true for Stellar CAIP-2 chain ids', () => {
      expect(isStellarChainId(XlmScope.Pubnet)).toBe(true);
      expect(isStellarChainId(XlmScope.Testnet)).toBe(true);
    });

    it('returns true for internal Stellar bridge chain id', () => {
      expect(isStellarChainId(ChainId.STELLAR)).toBe(true);
      expect(isStellarChainId(String(ChainId.STELLAR))).toBe(true);
    });

    it('returns false for other chainIds', () => {
      expect(isStellarChainId(SolScope.Mainnet)).toBe(false);
      expect(isStellarChainId('0x1')).toBe(false);
      expect(isStellarChainId(1)).toBe(false);
    });
  });

  describe('isXrplChainId', () => {
    it('returns true for XRPL CAIP-2 chain id', () => {
      expect(isXrplChainId(XrpScope.Mainnet)).toBe(true);
    });

    it('returns true for internal XRPL bridge chain id', () => {
      expect(isXrplChainId(ChainId.XRPL)).toBe(true);
      expect(isXrplChainId(String(ChainId.XRPL))).toBe(true);
    });

    it('returns false for other chainIds', () => {
      expect(isXrplChainId(SolScope.Mainnet)).toBe(false);
      expect(isXrplChainId(XlmScope.Pubnet)).toBe(false);
      expect(isXrplChainId('0x1')).toBe(false);
      expect(isXrplChainId(1)).toBe(false);
      expect(isXrplChainId(0)).toBe(false);
    });
  });

  describe('isNonEvmChainId', () => {
    it('returns true for Solana chainIds', () => {
      expect(isNonEvmChainId(ChainId.SOLANA)).toBe(true);
      expect(isNonEvmChainId(SolScope.Mainnet)).toBe(true);
      expect(isNonEvmChainId('1151111081099710')).toBe(true);
    });

    it('returns true for Bitcoin chainIds', () => {
      expect(isNonEvmChainId(ChainId.BTC)).toBe(true);
      expect(isNonEvmChainId(BtcScope.Mainnet)).toBe(true);
      expect(isNonEvmChainId('20000000000001')).toBe(true);
    });

    it('returns true for Stellar chainIds', () => {
      expect(isNonEvmChainId(XlmScope.Pubnet)).toBe(true);
      expect(isNonEvmChainId(XlmScope.Testnet)).toBe(true);
      expect(isNonEvmChainId(ChainId.STELLAR)).toBe(true);
    });

    it('returns true for XRPL chainIds', () => {
      expect(isNonEvmChainId(XrpScope.Mainnet)).toBe(true);
      expect(isNonEvmChainId(ChainId.XRPL)).toBe(true);
    });

    it('returns false for EVM chainIds', () => {
      expect(isNonEvmChainId('0x1')).toBe(false);
      expect(isNonEvmChainId(1)).toBe(false);
      expect(isNonEvmChainId('eip155:1')).toBe(false);
      expect(isNonEvmChainId(ChainId.ETH)).toBe(false);
      expect(isNonEvmChainId(ChainId.POLYGON)).toBe(false);
    });

    it('returns false for invalid chainIds', () => {
      expect(isNonEvmChainId('invalid')).toBe(false);
      expect(isNonEvmChainId('test')).toBe(false);
      expect(isNonEvmChainId('')).toBe(false);
    });
  });

  describe('getNativeAssetForChainId', () => {
    it('should return native asset for hex chainId', () => {
      const result = getNativeAssetForChainId('0x1');
      expect(result).toStrictEqual({
        ...SWAPS_CHAINID_DEFAULT_TOKEN_MAP['0x1'],
        chainId: 1,
        assetId: 'eip155:1/slip44:60',
      });
    });

    it('should return native asset for decimal chainId', () => {
      const result = getNativeAssetForChainId(137);
      expect(result).toStrictEqual({
        ...SWAPS_CHAINID_DEFAULT_TOKEN_MAP['0x89'],
        chainId: 137,
        assetId: 'eip155:137/slip44:966',
      });
    });

    it('should return native asset for CAIP chainId', () => {
      const result = getNativeAssetForChainId('eip155:1');
      expect(result).toStrictEqual({
        ...SWAPS_CHAINID_DEFAULT_TOKEN_MAP['0x1'],
        chainId: 1,
        assetId: 'eip155:1/slip44:60',
      });
    });

    it('should return native asset for Solana chainId', () => {
      const result = getNativeAssetForChainId(SolScope.Mainnet);
      expect(result).toStrictEqual({
        ...SWAPS_CHAINID_DEFAULT_TOKEN_MAP[SolScope.Mainnet],
        chainId: 1151111081099710,
        assetId: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/slip44:501',
      });
    });

    it('should return native asset for Bitcoin chainId', () => {
      const result = getNativeAssetForChainId(BtcScope.Mainnet);
      expect(result).toStrictEqual({
        ...SWAPS_CHAINID_DEFAULT_TOKEN_MAP[BtcScope.Mainnet],
        chainId: 20000000000001,
        assetId: 'bip122:000000000019d6689c085ae165831e93/slip44:0',
      });
    });

    it('should return native asset for Bitcoin numeric chainId', () => {
      const result = getNativeAssetForChainId(ChainId.BTC);
      expect(result).toStrictEqual({
        ...SWAPS_CHAINID_DEFAULT_TOKEN_MAP[BtcScope.Mainnet],
        chainId: 20000000000001,
        assetId: 'bip122:000000000019d6689c085ae165831e93/slip44:0',
      });
    });

    it('should return native asset for Stellar chainId', () => {
      const result = getNativeAssetForChainId(XlmScope.Pubnet);
      expect(result).toStrictEqual({
        ...SWAPS_CHAINID_DEFAULT_TOKEN_MAP[XlmScope.Pubnet],
        chainId: ChainId.STELLAR,
        assetId: 'stellar:pubnet/slip44:148',
      });
    });

    it('should return native asset for XRPL chainId', () => {
      const result = getNativeAssetForChainId(XrpScope.Mainnet);
      expect(result).toStrictEqual({
        ...SWAPS_CHAINID_DEFAULT_TOKEN_MAP[XrpScope.Mainnet],
        chainId: ChainId.XRPL,
        assetId: 'xrpl:0/slip44:144',
      });
    });

    it('should return native asset for XRPL numeric chainId', () => {
      const result = getNativeAssetForChainId(ChainId.XRPL);
      expect(result).toStrictEqual({
        ...SWAPS_CHAINID_DEFAULT_TOKEN_MAP[XrpScope.Mainnet],
        chainId: ChainId.XRPL,
        assetId: 'xrpl:0/slip44:144',
      });
    });

    it('should throw error for unsupported chainId', () => {
      expect(() => getNativeAssetForChainId('999999')).toThrow(
        'No XChain Swaps native asset found for chainId: 999999',
      );
    });

    it('should handle different chainId formats for the same chain', () => {
      const hexResult = getNativeAssetForChainId('0x89');
      const decimalResult = getNativeAssetForChainId(137);
      const stringifiedDecimalResult = getNativeAssetForChainId('137');
      const caipResult = getNativeAssetForChainId('eip155:137');

      expect(hexResult).toStrictEqual(decimalResult);
      expect(decimalResult).toStrictEqual(caipResult);
      expect(decimalResult).toStrictEqual(stringifiedDecimalResult);
    });
  });

  describe('isCrossChain', () => {
    it('should return false when there is no destChainId', () => {
      const result = isCrossChain('0x1');
      expect(result).toBe(false);
    });

    it('should return false when srcChainId is invalid', () => {
      const result = isCrossChain('a', '0x1');
      expect(result).toBe(false);
    });

    it('should return false when destChainId is invalid', () => {
      const result = isCrossChain('0x1', 'a');
      expect(result).toBe(false);
    });
  });
});
