import type { TransactionMeta } from '@metamask/transaction-controller';
import { createModuleLogger } from '@metamask/utils';
import type { CaipAssetType } from '@metamask/utils';
import { BigNumber } from 'bignumber.js';

import { ARBITRUM_USDC_ADDRESS, CHAIN_ID_ARBITRUM } from '../constants.js';
import type {
  TransactionPayControllerMessenger,
  TransactionPaymentToken,
} from '../index.js';
import { TransactionPayStrategy } from '../index.js';
import { projectLogger } from '../logger.js';
import { isLighterAsset } from '../strategy/server/lighter.js';
import type {
  EvmPaymentToken,
  GetBalanceCallback,
  GetBalanceResponse,
  TransactionPaySourceAmount,
  TransactionData,
  TransactionPayRequiredToken,
} from '../types.js';
import { isPerpsDepositTransaction } from './perps.js';
import {
  buildCaipAssetType,
  getAssetFiatRate,
  getEvmAsset,
  getPostQuoteDestinationToken,
  isSameToken,
} from './token.js';
import { getTransaction } from './transaction.js';

const log = createModuleLogger(projectLogger, 'source-amounts');

/**
 * Update the source amounts for a transaction.
 *
 * @param transactionId - ID of the transaction to update.
 * @param transactionData - Existing transaction data.
 * @param messenger - Controller messenger.
 * @param getBalance - Optional callback to override the source balance used for max-amount
 * calculation. Called only when `isMaxAmount` is true. Return `undefined` to fall back to
 * the built-in token balance.
 */
export function updateSourceAmounts(
  transactionId: string,
  transactionData: TransactionData | undefined,
  messenger: TransactionPayControllerMessenger,
  getBalance?: GetBalanceCallback,
): void {
  if (!transactionData) {
    return;
  }

  const { isMaxAmount, isPostQuote, paymentToken, tokens } = transactionData;

  if (!tokens.length || !paymentToken) {
    return;
  }

  const transaction =
    getBalance && isMaxAmount
      ? getTransaction(transactionId, messenger)
      : undefined;
  const balanceOverride =
    getBalance && transaction
      ? getBalance({ transaction, transactionData })
      : undefined;

  // For post-quote flows, source amounts are calculated differently
  // The source is the transaction's required token, not the selected token
  if (isPostQuote) {
    const evmPaymentToken = getPostQuoteDestinationToken(paymentToken);

    if (!evmPaymentToken) {
      throw new Error(
        'Post-quote payment tokens must be EVM tokens or perps balances',
      );
    }

    const { isHyperliquidSource, isPolymarketDepositWallet, paymentOverride } =
      transactionData;
    const sourceAmounts = calculatePostQuoteSourceAmounts(
      tokens,
      evmPaymentToken,
      isMaxAmount ?? false,
      isHyperliquidSource,
      isPolymarketDepositWallet,
      balanceOverride,
      Boolean(paymentOverride),
    );
    log('Updated post-quote source amounts', { transactionId, sourceAmounts });
    transactionData.sourceAmounts = sourceAmounts;
    return;
  }

  const { isQuoteRequired } = transactionData;

  const sourceAmounts = tokens
    .map((singleToken) =>
      calculateSourceAmount(
        paymentToken,
        singleToken,
        messenger,
        transactionId,
        isMaxAmount ?? false,
        isQuoteRequired,
        balanceOverride,
      ),
    )
    .filter(Boolean) as TransactionPaySourceAmount[];

  log('Updated source amounts', { transactionId, sourceAmounts });

  transactionData.sourceAmounts = sourceAmounts;
}

/**
 * Calculate source amounts for post-quote flows.
 * In this flow, the required tokens ARE the source tokens,
 * and the payment token is the target (destination). A required token the
 * client declared as a Lighter asset is a synthetic source, like HyperLiquid.
 *
 * @param tokens - Required tokens from the transaction.
 * @param paymentToken - Selected payment/destination token.
 * @param isMaxAmount - Whether the transaction is a maximum amount transaction.
 * @param isHyperliquidSource - Whether the source is HyperLiquid (perps withdrawal).
 * @param isPolymarketDepositWallet - Whether the source is a Polymarket deposit wallet.
 * @param balanceOverride - Optional balance override from the `getBalance` callback.
 * @param hasPaymentOverride - Whether the source calls are rebuilt from the quote amount.
 * @returns Array of source amounts.
 */
function calculatePostQuoteSourceAmounts(
  tokens: TransactionPayRequiredToken[],
  paymentToken: EvmPaymentToken,
  isMaxAmount: boolean,
  isHyperliquidSource?: boolean,
  isPolymarketDepositWallet?: boolean,
  balanceOverride?: GetBalanceResponse,
  hasPaymentOverride?: boolean,
): TransactionPaySourceAmount[] {
  // Synthetic sources and payment overrides are funded from the quote, so a
  // max with no encoded amount still uses the live balance. Every other
  // post-quote transfer is funded by the prepended call, which cannot pay a
  // Relay deposit while its amount is still 0.
  const isSynthetic = (token: TransactionPayRequiredToken): boolean =>
    Boolean(isHyperliquidSource) || isLighterAsset(token.assetId);

  const isFundedByPrependedTransfer = (
    token: TransactionPayRequiredToken,
  ): boolean =>
    !isSynthetic(token) && !isPolymarketDepositWallet && !hasPaymentOverride;

  return tokens
    .filter((token) => {
      if (token.skipIfBalance) {
        return false;
      }

      if (
        token.amountRaw === '0' &&
        (!isMaxAmount || isFundedByPrependedTransfer(token))
      ) {
        log('Skipping token as zero amount', { tokenAddress: token.address });
        return false;
      }

      // Skip same token on same chain, unless the source is a synthetic
      // upstream (HyperLiquid HyperCore, Lighter or Polymarket deposit wallet)
      // that the strategy renormalizes to a different effective source.
      if (
        isSameToken(token, paymentToken) &&
        !isSynthetic(token) &&
        !isPolymarketDepositWallet
      ) {
        log('Skipping token as same as destination token');
        return false;
      }

      return true;
    })
    .map((token) => {
      const sourceBalanceRaw = balanceOverride?.balanceRaw ?? token.balanceRaw;

      // On max, the batch funds the source account with the amount encoded in
      // the original transaction, which is prepended ahead of the Relay
      // deposit. A balance refreshed after that amount was encoded can exceed
      // it, and the deposit then reverts for the difference. Synthetic sources
      // (HyperLiquid, Polymarket deposit wallet) and payment overrides build
      // their funding from the quote amount itself, so they are not bounded by
      // the original transaction.
      const isCapped =
        isMaxAmount &&
        !isSynthetic(token) &&
        !isPolymarketDepositWallet &&
        !hasPaymentOverride &&
        token.amountRaw !== '0' &&
        new BigNumber(sourceBalanceRaw).gt(token.amountRaw);

      let sourceAmountHuman = token.amountHuman;
      let sourceAmountRaw = token.amountRaw;

      if (isMaxAmount && !isCapped) {
        sourceAmountHuman = token.balanceHuman;
        sourceAmountRaw = sourceBalanceRaw;
      }

      return {
        sourceAmountHuman,
        sourceAmountRaw,
        ...(token.assetId ? { sourceAssetId: token.assetId } : {}),
        sourceBalanceRaw,
        sourceChainId: token.chainId,
        sourceTokenAddress: token.address,
        targetTokenAddress: paymentToken.address,
      };
    });
}

/**
 * Calculate the required source amount for a payment token to cover a target token.
 *
 * @param paymentToken - Selected payment token.
 * @param token - Target token to cover.
 * @param messenger - Controller messenger.
 * @param transactionId - ID of the transaction.
 * @param isMaxAmount - Whether the transaction is a maximum amount transaction.
 * @param isQuoteRequired - When true, a quote is always fetched even when source and target tokens are identical.
 * @param balanceOverride - Optional balance override from the `getBalance` callback.
 * @returns The source amount or undefined if calculation failed.
 */
function calculateSourceAmount(
  paymentToken: TransactionPaymentToken,
  token: TransactionPayRequiredToken,
  messenger: TransactionPayControllerMessenger,
  transactionId: string,
  isMaxAmount: boolean,
  isQuoteRequired?: boolean,
  balanceOverride?: GetBalanceResponse,
): TransactionPaySourceAmount | undefined {
  const paymentTokenFiatRate = getAssetFiatRate(
    messenger,
    paymentToken.assetId,
  );

  if (!paymentTokenFiatRate) {
    return undefined;
  }

  const hasBalance = new BigNumber(token.balanceRaw).gte(token.amountRaw);

  if (token.skipIfBalance && hasBalance) {
    log('Skipping token as sufficient balance', {
      tokenAddress: token.address,
    });
    return undefined;
  }

  const { strategy, transaction } = getStrategyContext(
    transactionId,
    messenger,
  );
  const isAlwaysRequired = isQuoteAlwaysRequired(
    token,
    strategy,
    transaction,
    isQuoteRequired,
  );

  if (isSameAsset(token, paymentToken.assetId) && !isAlwaysRequired) {
    log('Skipping token as same as payment token');
    return undefined;
  }

  if (token.amountRaw === '0') {
    log('Skipping token as zero amount', { tokenAddress: token.address });
    return undefined;
  }

  const sourceAmountHumanValue = new BigNumber(token.amountUsd).div(
    paymentTokenFiatRate.usdRate,
  );

  const sourceAmountHuman = sourceAmountHumanValue.toString(10);

  const sourceAmountRaw = sourceAmountHumanValue
    .shiftedBy(paymentToken.decimals)
    .toFixed(0);

  // On Max, use the exact source balance. The client `getBalance` callback is
  // authoritative and owns all balance complexity (perps, predict, money
  // account, payment overrides): when it returns a `balanceOverride`, use it;
  // when it returns `undefined`, that is a deliberate signal to use the pay
  // token's on-chain balance. This path is payment-override agnostic.
  if (isMaxAmount) {
    return {
      sourceAmountHuman: paymentToken.balanceHuman,
      sourceAmountRaw: balanceOverride?.balanceRaw ?? paymentToken.balanceRaw,
      targetTokenAddress: token.address,
    };
  }

  return {
    sourceAmountHuman,
    sourceAmountRaw,
    targetTokenAddress: token.address,
  };
}

/**
 * Determine if a quote is always required for a token and strategy.
 *
 * @param token - Target token.
 * @param strategy - Payment strategy.
 * @param transaction - Parent transaction.
 * @param isQuoteRequired - When true, a quote is always fetched even when source and target tokens are identical.
 * @returns True if a quote is always required, false otherwise.
 */
function isQuoteAlwaysRequired(
  token: TransactionPayRequiredToken,
  strategy: TransactionPayStrategy,
  transaction: TransactionMeta,
  isQuoteRequired?: boolean,
): boolean {
  // A Lighter target is a deposit into the Lighter balance, even when the
  // payment token is the mainnet USDC that stands in for it.
  if (isQuoteRequired || isLighterAsset(token.assetId)) {
    return true;
  }

  const isHyperliquidDeposit =
    token.chainId === CHAIN_ID_ARBITRUM &&
    token.address.toLowerCase() === ARBITRUM_USDC_ADDRESS.toLowerCase();

  return (
    isHyperliquidDeposit &&
    (strategy === TransactionPayStrategy.Relay ||
      (strategy === TransactionPayStrategy.Across &&
        isPerpsDepositTransaction(transaction)))
  );
}

function getStrategyContext(
  transactionId: string,
  messenger: TransactionPayControllerMessenger,
): {
  strategy: TransactionPayStrategy;
  transaction: TransactionMeta;
} {
  const transaction = getTransaction(
    transactionId,
    messenger,
  ) as TransactionMeta;

  return {
    strategy: messenger.call(
      'TransactionPayController:getStrategy',
      transaction,
    ),
    transaction,
  };
}

/**
 * Check if a required token is the asset identified by a CAIP-19 asset type.
 *
 * Both are compared as canonical CAIP-19 asset types, so a native asset keyed
 * by address and by SLIP-44 coin type, or an address in a different case,
 * still match.
 *
 * @param token - Required token.
 * @param assetId - CAIP-19 asset type.
 * @returns True if the required token is the asset.
 */
function isSameAsset(
  token: TransactionPayRequiredToken,
  assetId: CaipAssetType,
): boolean {
  if (token.assetId && !getEvmAsset(token.assetId)) {
    return token.assetId.toLowerCase() === assetId.toLowerCase();
  }

  const evmAsset = getEvmAsset(assetId);

  return (
    evmAsset !== undefined &&
    buildCaipAssetType(token.chainId, token.address).toLowerCase() ===
      buildCaipAssetType(evmAsset.chainId, evmAsset.address).toLowerCase()
  );
}
