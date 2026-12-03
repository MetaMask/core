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
  FiatRates,
  TransactionPayControllerMessenger,
  TransactionPayRequiredToken,
} from '../types.js';
import {
  computeTokenAmounts,
  getAssetFiatRate,
  getAssetInfo,
  getEvmAsset,
  getTokenBalance,
  getTokenFiatRate,
  getTokenInfo,
} from './token.js';

const log = createModuleLogger(projectLogger, 'required-tokens');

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

  return buildRequiredToken(transaction, {
    amountRawHex: transferAmount,
    chainId: transaction.chainId,
    messenger,
    tokenAddress: to,
  });
}

/**
 * Get the full token properties for a required asset.
 *
 * If the asset has an EVM `assetId`, it takes precedence over `address` and
 * the transaction chain. If it has a non-EVM `assetId`, the token data is
 * looked up by `assetId`, and `address` on the transaction chain is only used
 * as an EVM stand-in for `address` and `chainId`.
 *
 * @param transaction - Transaction metadata.
 * @param asset - Required asset.
 * @param messenger - Controller messenger.
 * @returns The full token properties or undefined if the token data could not be retrieved.
 */
function getRequiredAssetToken(
  transaction: TransactionMeta,
  asset: RequiredAsset,
  messenger: TransactionPayControllerMessenger,
): TransactionPayRequiredToken | undefined {
  const { address, amount, assetId } = asset;
  const evmAsset = assetId ? getEvmAsset(assetId) : undefined;

  return buildRequiredToken(transaction, {
    amountRawHex: amount,
    assetId,
    chainId: evmAsset?.chainId ?? transaction.chainId,
    messenger,
    tokenAddress: evmAsset?.address ?? address,
  });
}

/**
 * Get the full token properties for a specific token and amount.
 *
 * @param transaction - Transaction metadata.
 * @param options - Options.
 * @param options.amountRawHex - Raw token amount in hexadecimal format.
 * @param options.assetId - Optional CAIP-19 asset type of the token.
 * @param options.chainId - Chain ID of the token.
 * @param options.messenger - Controller messenger.
 * @param options.tokenAddress - Token address.
 * @returns The full token properties or undefined if the token data could not be retrieved.
 */
function buildRequiredToken(
  transaction: TransactionMeta,
  {
    amountRawHex,
    assetId,
    chainId,
    messenger,
    tokenAddress,
  }: {
    amountRawHex: Hex;
    assetId?: CaipAssetType;
    chainId: Hex;
    messenger: TransactionPayControllerMessenger;
    tokenAddress: Hex;
  },
): TransactionPayRequiredToken | undefined {
  const { fiatRates, info, tokenBalance } = getRequiredTokenData(transaction, {
    assetId,
    chainId,
    messenger,
    tokenAddress,
  });

  const { decimals: tokenDecimals, symbol } = info ?? {};

  if (tokenDecimals === undefined || !symbol || fiatRates === undefined) {
    log('Missing token data', {
      transactionId: transaction.id,
      assetId,
      chainId,
      tokenAddress,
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
    address: tokenAddress,
    allowUnderMinimum: false,
    ...(assetId ? { assetId } : {}),
    amountFiat,
    amountHuman,
    amountRaw,
    amountUsd,
    balanceFiat,
    balanceHuman,
    balanceRaw,
    balanceUsd,
    chainId,
    decimals: tokenDecimals,
    skipIfBalance: false,
    symbol,
  };
}

/**
 * Get the info, fiat rates and balance of a required token.
 *
 * A non-EVM asset is looked up by its asset ID, with no balance, since its
 * `chainId` and `tokenAddress` are only an EVM stand-in.
 *
 * @param transaction - Transaction metadata.
 * @param options - Options.
 * @param options.assetId - Optional CAIP-19 asset type of the token.
 * @param options.chainId - Chain ID of the token.
 * @param options.messenger - Controller messenger.
 * @param options.tokenAddress - Token address.
 * @returns The token info, fiat rates and raw balance.
 */
function getRequiredTokenData(
  transaction: TransactionMeta,
  {
    assetId,
    chainId,
    messenger,
    tokenAddress,
  }: {
    assetId?: CaipAssetType;
    chainId: Hex;
    messenger: TransactionPayControllerMessenger;
    tokenAddress: Hex;
  },
): {
  fiatRates: FiatRates | undefined;
  info: { decimals: number; symbol: string } | undefined;
  tokenBalance: string;
} {
  if (assetId && !getEvmAsset(assetId)) {
    return {
      fiatRates: getAssetFiatRate(messenger, assetId),
      info: getAssetInfo(messenger, assetId),
      tokenBalance: '0',
    };
  }

  const from = transaction.txParams.from as Hex;

  return {
    fiatRates: getTokenFiatRate(messenger, tokenAddress, chainId),
    info: getTokenInfo(messenger, tokenAddress, chainId),
    tokenBalance: getTokenBalance(messenger, from, chainId, tokenAddress),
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
