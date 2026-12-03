import { Interface } from '@ethersproject/abi';
import { toHex } from '@metamask/controller-utils';
import { abiERC20 } from '@metamask/metamask-eth-abis';
import type {
  RequiredAsset,
  TransactionMeta,
} from '@metamask/transaction-controller';
import type { CaipAssetType, Hex } from '@metamask/utils';
import { createModuleLogger } from '@metamask/utils';

import { projectLogger } from '../logger.js';
import type {
  TransactionPayControllerMessenger,
  TransactionPayRequiredToken,
} from '../types.js';
import {
  buildCaipAssetType,
  computeTokenAmounts,
  getAccountId,
  getAssetBalance,
  getAssetFiatRate,
  getAssetInfo,
  getEvmAsset,
  getTokenAssetId,
} from './token.js';

const log = createModuleLogger(projectLogger, 'required-tokens');

type RequiredTokenAsset = {
  /** CAIP-19 asset type identifying the token. */
  assetId: CaipAssetType;

  /** Key of the token in `AssetsController` state. */
  stateAssetId: CaipAssetType;
};

const FOUR_BYTE_TOKEN_TRANSFER = '0xa9059cbb';

/**
 * Parse required tokens from a transaction.
 *
 * If the transaction has `requiredAssets`, those are used to determine required tokens.
 * Otherwise, falls back to parsing the transaction data for token transfers.
 *
 * @param transaction - Transaction metadata.
 * @param messenger - Controller messenger.
 * @returns An array of required tokens.
 */
export function parseRequiredTokens(
  transaction: TransactionMeta,
  messenger: TransactionPayControllerMessenger,
): TransactionPayRequiredToken[] {
  const { requiredAssets } = transaction;

  if (requiredAssets?.length) {
    const assetTokens = requiredAssets
      .map((asset) => getRequiredAssetToken(transaction, asset, messenger))
      .filter(Boolean) as TransactionPayRequiredToken[];

    return assetTokens;
  }

  const transferToken = getTokenTransferToken(transaction, messenger);
  return transferToken ? [transferToken] : [];
}

/**
 * Parse a required token from a token transfer.
 *
 * @param transaction - Transaction metadata.
 * @param messenger - Controller messenger.
 * @returns The required token or undefined if the transaction is not a token transfer.
 */
function getTokenTransferToken(
  transaction: TransactionMeta,
  messenger: TransactionPayControllerMessenger,
): TransactionPayRequiredToken | undefined {
  const { data, to } = getTokenTransferData(transaction) ?? {};

  if (!to || !data) {
    log('No token transfer detected', {
      transactionId: transaction.id,
    });
    return undefined;
  }

  let transferAmount: Hex | undefined;
  let decodeError: unknown;

  try {
    const result = new Interface(abiERC20).decodeFunctionData('transfer', data);
    transferAmount = toHex(result._value);
  } catch (error) {
    decodeError = error;
  }

  if (transferAmount === undefined) {
    log('Failed to decode transfer calldata', {
      transactionId: transaction.id,
      to,
      error: decodeError,
    });
    return undefined;
  }

  const asset = getTransactionTokenAsset(transaction, to, messenger);

  if (!asset) {
    return undefined;
  }

  return buildRequiredToken(transaction, asset, transferAmount, messenger);
}

/**
 * Get the full token properties for a required asset.
 *
 * @param transaction - Transaction metadata.
 * @param asset - Required asset.
 * @param messenger - Controller messenger.
 * @returns The full token properties or undefined if the asset is not supported
 * or the token data could not be retrieved.
 */
function getRequiredAssetToken(
  transaction: TransactionMeta,
  asset: RequiredAsset,
  messenger: TransactionPayControllerMessenger,
): TransactionPayRequiredToken | undefined {
  if (!asset.assetId) {
    const transactionAsset = getTransactionTokenAsset(
      transaction,
      asset.address,
      messenger,
    );

    return transactionAsset
      ? buildRequiredToken(
          transaction,
          transactionAsset,
          asset.amount,
          messenger,
        )
      : undefined;
  }

  if (!getEvmAsset(asset.assetId)) {
    log('Unsupported non-EVM required asset', {
      transactionId: transaction.id,
      assetId: asset.assetId,
    });
    return undefined;
  }

  return buildRequiredToken(
    transaction,
    { assetId: asset.assetId, stateAssetId: asset.assetId },
    asset.amount,
    messenger,
  );
}

/**
 * Resolve the CAIP-19 asset types of a token on the transaction chain.
 *
 * Fallback for tokens identified only by an address.
 *
 * @param transaction - Transaction metadata.
 * @param tokenAddress - Token address on the transaction chain.
 * @param messenger - Controller messenger.
 * @returns The canonical asset type of the token and its key in
 * `AssetsController` state, or undefined if the token is not found.
 */
function getTransactionTokenAsset(
  transaction: TransactionMeta,
  tokenAddress: Hex,
  messenger: TransactionPayControllerMessenger,
): RequiredTokenAsset | undefined {
  const { chainId } = transaction;
  const stateAssetId = getTokenAssetId(messenger, chainId, tokenAddress);

  if (!stateAssetId) {
    log('Missing token data', {
      transactionId: transaction.id,
      chainId,
      tokenAddress,
      missing: { assetId: true },
    });
    return undefined;
  }

  return {
    assetId: buildCaipAssetType(chainId, tokenAddress),
    stateAssetId,
  };
}

/**
 * Get the full token properties for a specific asset and amount.
 *
 * @param transaction - Transaction metadata.
 * @param asset - Asset types of the token.
 * @param asset.assetId - CAIP-19 asset type identifying the token.
 * @param asset.stateAssetId - Key of the token in `AssetsController` state.
 * @param amountRawHex - Raw token amount in hexadecimal format.
 * @param messenger - Controller messenger.
 * @returns The full token properties or undefined if the token data could not be retrieved.
 */
function buildRequiredToken(
  transaction: TransactionMeta,
  { assetId, stateAssetId }: RequiredTokenAsset,
  amountRawHex: Hex,
  messenger: TransactionPayControllerMessenger,
): TransactionPayRequiredToken | undefined {
  const from = transaction.txParams.from as Hex;

  const { decimals: tokenDecimals, symbol } =
    getAssetInfo(messenger, stateAssetId) ?? {};

  const fiatRates = getAssetFiatRate(messenger, stateAssetId);
  const accountId = getAccountId(messenger, from);

  const tokenBalance = accountId
    ? getAssetBalance(messenger, accountId, stateAssetId)
    : '0';

  if (tokenDecimals === undefined || !symbol || fiatRates === undefined) {
    log('Missing token data', {
      transactionId: transaction.id,
      assetId,
      missing: {
        decimals: tokenDecimals === undefined,
        symbol: !symbol,
        fiatRates: fiatRates === undefined,
      },
    });
    return undefined;
  }

  const {
    human: balanceHuman,
    raw: balanceRaw,
    fiat: balanceFiat,
    usd: balanceUsd,
  } = computeTokenAmounts(tokenBalance, tokenDecimals, fiatRates);

  const {
    human: amountHuman,
    raw: amountRaw,
    fiat: amountFiat,
    usd: amountUsd,
  } = computeTokenAmounts(amountRawHex, tokenDecimals, fiatRates);

  return {
    allowUnderMinimum: false,
    amountFiat,
    amountHuman,
    amountRaw,
    amountUsd,
    assetId,
    balanceFiat,
    balanceHuman,
    balanceRaw,
    balanceUsd,
    decimals: tokenDecimals,
    skipIfBalance: false,
    symbol,
  };
}

/**
 * Find token transfer data in a transaction.
 *
 * @param transactionMeta - Transaction metadata.
 * @returns - Token transfer data or undefined if not found.
 */
function getTokenTransferData(transactionMeta: TransactionMeta):
  | {
      data: Hex;
      to: Hex;
      index?: number;
    }
  | undefined {
  const { nestedTransactions, txParams } = transactionMeta;
  const { data: singleData } = txParams;
  const singleTo = txParams?.to as Hex | undefined;

  if (singleData?.startsWith(FOUR_BYTE_TOKEN_TRANSFER) && singleTo) {
    return { data: singleData as Hex, to: singleTo, index: undefined };
  }

  const nestedCallIndex = nestedTransactions?.findIndex((call) =>
    call.data?.startsWith(FOUR_BYTE_TOKEN_TRANSFER),
  );

  const nestedCall =
    nestedCallIndex === undefined || nestedCallIndex === -1
      ? undefined
      : nestedTransactions?.[nestedCallIndex];

  if (nestedCall?.data && nestedCall.to) {
    return {
      data: nestedCall.data,
      to: nestedCall.to,
      index: nestedCallIndex,
    };
  }

  return undefined;
}
