/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { getAddress } from '@ethersproject/address';
import { AddressZero } from '@ethersproject/constants';
import { isStrictHexString, numberToHex } from '@metamask/byte-utils';
import type { Hex } from '@metamask/byte-utils';
import {
  convertHexToDecimal,
  toChecksumHexAddress,
} from '@metamask/controller-utils';
import {
  BtcScope,
  SolScope,
  TrxScope,
  XlmScope,
  XrpScope,
} from '@metamask/keyring-api';
import { toEvmCaipChainId } from '@metamask/multichain-network-controller';
import {
  isCaipChainId,
  parseCaipChainId,
  isCaipReference,
  isCaipAssetType,
  CaipAssetTypeStruct,
} from '@metamask/utils';
import type { CaipAssetType, CaipChainId } from '@metamask/utils';

import type { GenericQuoteRequest } from '../types.js';
import { ChainId } from '../types.js';
import {
  getNativeAssetForChainId,
  isBitcoinChainId,
  isNativeAddress,
  isSolanaChainId,
  isStellarChainId,
  isTronChainId,
  isXrplChainId,
} from './bridge.js';

/**
 * Converts a chainId to a CaipChainId
 *
 * @param chainId - The chainId to convert
 * @returns The CaipChainId
 */
export const formatChainIdToCaip = (
  chainId: Hex | number | CaipChainId | string,
): CaipChainId => {
  if (isCaipChainId(chainId)) {
    return chainId;
  }
  if (isStrictHexString(chainId)) {
    return toEvmCaipChainId(chainId);
  }
  if (isSolanaChainId(chainId)) {
    return SolScope.Mainnet;
  }
  if (isBitcoinChainId(chainId)) {
    return BtcScope.Mainnet;
  }
  if (isTronChainId(chainId)) {
    return TrxScope.Mainnet;
  }
  if (isStellarChainId(chainId)) {
    if (chainId === XlmScope.Testnet) {
      return XlmScope.Testnet;
    }
    return XlmScope.Pubnet;
  }
  if (isXrplChainId(chainId)) {
    return XrpScope.Mainnet;
  }
  return toEvmCaipChainId(numberToHex(Number(chainId)));
};

/**
 * Converts a chainId to a decimal number that can be used for bridge-api requests
 *
 * @param chainId - The chainId to convert
 * @returns The decimal number
 */
export const formatChainIdToDec = (
  chainId: number | Hex | CaipChainId | string,
) => {
  if (isStrictHexString(chainId)) {
    return convertHexToDecimal(chainId);
  }
  if (chainId === SolScope.Mainnet) {
    return ChainId.SOLANA;
  }
  if (chainId === BtcScope.Mainnet) {
    return ChainId.BTC;
  }
  if (chainId === TrxScope.Mainnet) {
    return ChainId.TRON;
  }
  if (isStellarChainId(chainId)) {
    return ChainId.STELLAR;
  }
  if (isXrplChainId(chainId)) {
    return ChainId.XRPL;
  }
  if (isCaipChainId(chainId)) {
    return Number(chainId.split(':').at(-1));
  }
  if (typeof chainId === 'string') {
    return parseInt(chainId, 10);
  }
  return chainId;
};

/**
 * Converts a chainId to a hex string used to read controller data within the app
 * Hex chainIds are also used for fetching exchange rates
 *
 * @param chainId - The chainId to convert
 * @returns The hex string
 */
export const formatChainIdToHex = (
  chainId: Hex | CaipChainId | string | number,
): Hex => {
  if (isStrictHexString(chainId)) {
    return chainId;
  }
  if (typeof chainId === 'number' || parseInt(chainId, 10)) {
    return numberToHex(Number(chainId));
  }
  if (isCaipChainId(chainId)) {
    const { namespace, reference } = parseCaipChainId(chainId);
    // XRPL's CAIP reference is not its numeric bridge chain ID.
    if (
      namespace !== 'xrpl' &&
      isCaipReference(reference) &&
      !isNaN(Number(reference))
    ) {
      return numberToHex(Number(reference));
    }
  }
  throw new Error(`Invalid cross-chain swaps chainId: ${chainId}`);
};

/**
 * Converts an asset or account address to a string that can be used for bridge-api requests
 *
 * @param address - The address to convert
 * @returns The converted address
 */
export const formatAddressToCaipReference = (address: string) => {
  if (isStrictHexString(address)) {
    return getAddress(address);
  }
  // If the address looks like a native token, return the zero address because it's
  // what bridge-api uses to represent a native asset
  if (isNativeAddress(address)) {
    return AddressZero;
  }
  const addressWithoutPrefix = address.split(':').at(-1);
  // If the address is not a valid hex string or CAIP address, throw an error
  // This should never happen, but it's a sanity check
  if (!addressWithoutPrefix) {
    throw new Error('Invalid address');
  }
  return addressWithoutPrefix;
};

/**
 * Converts an address or assetId to a checksummed CaipAssetType
 *
 * @param addressOrAssetId - The address or assetId to convert
 * @param chainId - The chainId of the asset
 * @returns The CaipAssetType
 */
export const formatAddressToAssetId = (
  addressOrAssetId: Hex | CaipAssetType | string,
  chainId?: GenericQuoteRequest['srcChainId'],
): CaipAssetType | undefined => {
  if (isCaipAssetType(addressOrAssetId)) {
    return addressOrAssetId;
  }
  if (!chainId) {
    return undefined;
  }

  const chainIdCaip = formatChainIdToCaip(chainId);
  if (isNativeAddress(addressOrAssetId)) {
    return getNativeAssetForChainId(chainIdCaip).assetId;
  }
  if (chainIdCaip === SolScope.Mainnet || chainIdCaip === XrpScope.Mainnet) {
    return CaipAssetTypeStruct.create(
      `${chainIdCaip}/token:${addressOrAssetId}`,
    );
  }

  if (chainIdCaip === TrxScope.Mainnet) {
    return CaipAssetTypeStruct.create(
      `${chainIdCaip}/trc20:${addressOrAssetId}`,
    );
  }

  // EVM assets
  if (!isStrictHexString(addressOrAssetId)) {
    return undefined;
  }

  // EVM assets
  const checksummedAddress = toChecksumHexAddress(addressOrAssetId);
  return CaipAssetTypeStruct.create(
    `${chainIdCaip}/erc20:${checksummedAddress}`,
  );
};
