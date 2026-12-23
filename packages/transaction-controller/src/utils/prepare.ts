import type { ChainConfig } from '@ethereumjs/common';
import { createCustomCommon, Hardfork, Mainnet } from '@ethereumjs/common';
import type { Common } from '@ethereumjs/common';
import type { TypedTransaction, TypedTxData } from '@ethereumjs/tx';
import { createTx } from '@ethereumjs/tx';
import { bytesToHex } from '@metamask/byte-utils';
import type { Hex } from '@metamask/byte-utils';

import type { TransactionParams } from '../types.js';

export const HARDFORK = Hardfork.Prague;

/**
 * Creates an `etheruemjs/tx` transaction object from the raw transaction parameters.
 *
 * @param chainId - Chain ID of the transaction.
 * @param txParams - Transaction parameters.
 * @returns The transaction object.
 */
export function prepareTransaction(
  chainId: Hex,
  txParams: TransactionParams,
): TypedTransaction {
  // Does not allow `gasPrice` on type 4 transactions.
  const data = txParams as TypedTxData;

  return createTx(data, {
    freeze: false,
    common: getCommonConfiguration(chainId),
  });
}

/**
 * Serializes transaction data into a hex string.
 *
 * @param chainId - Chain ID of the transaction.
 * @param txData - The signed transaction data.
 * @returns The prefixed hex string.
 */
export function serializeTransaction(chainId: Hex, txData: TypedTxData): Hex {
  return bytesToHex(
    createTx(txData, {
      freeze: false,
      common: getCommonConfiguration(chainId),
    }).serialize(),
  );
}

/**
 * Generates the configuration used to prepare transactions.
 *
 * @param chainId - Chain ID.
 * @returns The common configuration.
 */
function getCommonConfiguration(chainId: Hex): Common {
  const customChainParams: Partial<ChainConfig> = {
    chainId: parseInt(chainId, 16),
    defaultHardfork: HARDFORK,
  };

  return createCustomCommon(customChainParams, Mainnet, {
    eips: [7702],
  });
}
