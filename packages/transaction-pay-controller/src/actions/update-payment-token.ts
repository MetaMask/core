import type { Hex } from '@metamask/byte-utils';
import { createModuleLogger, parseCaipAssetType } from '@metamask/utils';
import type { CaipAssetType } from '@metamask/utils';

import { NATIVE_TOKEN_ADDRESS } from '../constants.js';
import type { TransactionPayControllerMessenger } from '../index.js';
import { projectLogger } from '../logger.js';
import { LIGHTER_USDC_DECIMALS } from '../strategy/server/lighter.js';
import type {
  TransactionPaymentToken,
  UpdatePaymentTokenRequest,
  UpdateTransactionDataCallback,
} from '../types.js';
import { getEvmAccountAddress, getAssetAccount } from '../utils/account.js';
import {
  computeTokenAmounts,
  getAssetBalance,
  getAssetFiatRate,
  getAssetInfo,
  getEvmAsset,
  getNativeToken,
  isPerpsBalanceAsset,
} from '../utils/token.js';
import { getTransaction } from '../utils/transaction.js';

const log = createModuleLogger(projectLogger, 'update-payment-token');

export type UpdatePaymentTokenOptions = {
  messenger: TransactionPayControllerMessenger;
  updateTransactionData: UpdateTransactionDataCallback;
};

/**
 * Update the payment token for a specific transaction.
 *
 * @param request - Request parameters.
 * @param options - Options bag.
 */
export function updatePaymentToken(
  request: UpdatePaymentTokenRequest,
  options: UpdatePaymentTokenOptions,
): void {
  const { assetId, transactionId } = request;
  const { messenger, updateTransactionData } = options;

  const transaction = getTransaction(transactionId, messenger);

  if (!transaction) {
    throw new Error('Transaction not found');
  }

  const state = messenger.call('TransactionPayController:getState');
  const transactionPayData = state.transactionData[transactionId];
  const accountOverride = transactionPayData?.accountOverride;
  const from = transaction.txParams.from as Hex;

  const paymentToken = isPerpsBalanceAsset(assetId)
    ? getPerpsBalancePaymentToken(assetId)
    : getPaymentToken({
        accountId: getAssetAccountId({
          accountOverride,
          assetId,
          from,
          messenger,
        }),
        assetId,
        messenger,
        // For post-quote (withdraw) flows the selected token is the receive
        // destination, which may live on a chain the wallet does not actively
        // track, so no local market price or native-currency rate exists.
        // Allow resolution without a fiat rate so selection is not blocked; the
        // received amount is determined by the quote, not local rates.
        allowMissingFiatRate: Boolean(transactionPayData?.isPostQuote),
      });

  if (!paymentToken) {
    throw new Error('Payment token not found');
  }

  log('Updated payment token', { transactionId, paymentToken });

  const isNative = isNativeAsset(assetId);

  updateTransactionData(transactionId, (data) => {
    data.paymentToken = paymentToken;
    data.fiatPayment = {};
    data.quoteError = undefined;

    if (data.isMaxAmount && !data.isPostQuote && isNative) {
      data.isMaxAmount = false;
    }
  });
}

/**
 * Generate the full payment token data for an asset from `AssetsController`
 * state.
 *
 * @param request - The payment token request parameters.
 * @param request.accountId - ID of the `InternalAccount` holding the asset.
 * @param request.assetId - CAIP-19 asset type of the payment token.
 * @param request.messenger - The transaction pay controller messenger.
 * @param request.allowMissingFiatRate - Whether to resolve the token with
 * zeroed fiat rates when no local rate is available.
 * @returns The payment token or undefined if the asset data could not be retrieved.
 */
function getPaymentToken({
  accountId,
  assetId,
  messenger,
  allowMissingFiatRate,
}: {
  accountId: string | undefined;
  assetId: CaipAssetType;
  messenger: TransactionPayControllerMessenger;
  allowMissingFiatRate: boolean;
}): TransactionPaymentToken | undefined {
  const { decimals, symbol } = getAssetInfo(messenger, assetId) ?? {};

  if (decimals === undefined || !symbol) {
    return undefined;
  }

  let fiatRates = getAssetFiatRate(messenger, assetId);

  if (fiatRates === undefined) {
    if (!allowMissingFiatRate) {
      return undefined;
    }

    // No local fiat rate for this asset, such as a withdraw destination on a
    // chain the wallet does not track. Resolve with zeroed fiat rates so the
    // token can be selected; fiat display is best-effort.
    fiatRates = { usdRate: '0', fiatRate: '0' };
  }

  const balance = accountId
    ? getAssetBalance(messenger, accountId, assetId)
    : '0';

  const {
    raw: balanceRaw,
    human: balanceHuman,
    usd: balanceUsd,
    fiat: balanceFiat,
  } = computeTokenAmounts(balance, decimals, fiatRates);

  return {
    assetId,
    balanceFiat,
    balanceHuman,
    balanceRaw,
    balanceUsd,
    decimals,
    symbol,
  };
}

/**
 * Get the payment token for a Lighter or Hyperliquid perps balance.
 *
 * `AssetsController` does not track the balance, so it is zero here and the
 * client supplies it through `getBalance` where Pay needs it.
 *
 * @param assetId - CAIP-19 asset type of the perps balance.
 * @returns The payment token.
 */
function getPerpsBalancePaymentToken(
  assetId: CaipAssetType,
): TransactionPaymentToken {
  return {
    assetId,
    balanceFiat: '0',
    balanceHuman: '0',
    balanceRaw: '0',
    balanceUsd: '0',
    decimals: LIGHTER_USDC_DECIMALS,
    symbol: 'USDC',
  };
}

/**
 * Get the ID of the `InternalAccount` holding a payment token.
 *
 * An EVM asset is held by the EVM account of the transaction. A non-EVM asset
 * is held by the account resolved by {@link getAssetAccount}.
 *
 * @param request - Request parameters.
 * @param request.accountOverride - ID of the account override of the transaction, if any.
 * @param request.assetId - CAIP-19 asset type of the payment token.
 * @param request.from - Address of the transaction sender.
 * @param request.messenger - The transaction pay controller messenger.
 * @returns The account ID, or undefined if the EVM account is not found.
 */
function getAssetAccountId({
  accountOverride,
  assetId,
  from,
  messenger,
}: {
  accountOverride: string | undefined;
  assetId: CaipAssetType;
  from: Hex;
  messenger: TransactionPayControllerMessenger;
}): string | undefined {
  if (getEvmAsset(assetId)) {
    const evmAddress = getEvmAccountAddress(messenger, accountOverride, from);
    const { accountIdByAddress } = messenger.call(
      'AccountsController:getState',
    );

    return (
      accountIdByAddress[evmAddress] ??
      accountIdByAddress[evmAddress.toLowerCase()]
    );
  }

  return getAssetAccount(messenger, { accountOverride, assetId, from }).id;
}

/**
 * Check if a CAIP-19 asset represents a native token.
 *
 * @param assetId - CAIP-19 asset type.
 * @returns True if the asset is a native token.
 */
function isNativeAsset(assetId: CaipAssetType): boolean {
  const evmAsset = getEvmAsset(assetId);

  if (evmAsset) {
    const address = evmAsset.address.toLowerCase();

    return (
      address === getNativeToken(evmAsset.chainId).toLowerCase() ||
      address === NATIVE_TOKEN_ADDRESS.toLowerCase()
    );
  }

  return parseCaipAssetType(assetId).assetNamespace === 'slip44';
}
