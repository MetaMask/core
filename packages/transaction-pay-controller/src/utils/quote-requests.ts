import type { TransactionMeta } from '@metamask/transaction-controller';
import { createModuleLogger } from '@metamask/utils';
import type { CaipAssetType, Hex } from '@metamask/utils';
import { BigNumber } from 'bignumber.js';

import {
  ARBITRUM_USDC_ADDRESS,
  CHAIN_ID_ARBITRUM,
  TransactionPayStrategy,
} from '../constants.js';
import { projectLogger } from '../logger.js';
import type {
  EvmPaymentToken,
  GetBalanceCallback,
  GetBalanceResponse,
  QuoteRequest,
  TransactionData,
  TransactionPayControllerMessenger,
  TransactionPayRequiredToken,
  TransactionPaymentToken,
} from '../types.js';
import { getCaipAccountId } from './account.js';
import { isPerpsDepositTransaction } from './perps.js';
import {
  buildCaipAssetType,
  getAssetFiatRate,
  getEvmAsset,
  getEvmPaymentToken,
  isSameToken,
} from './token.js';

const log = createModuleLogger(projectLogger, 'quote-requests');

/**
 * Build the quote requests for a transaction from its required tokens.
 *
 * The source amount of each request is derived on demand from the required
 * token and the payment token, so it always reflects the latest balances.
 *
 * Requests are built the same way for every payment token, identifying the
 * source by its CAIP-19 asset type and the CAIP-10 account holding it.
 * Strategies support or reject them based on the protocol of the source
 * asset. Post-quote flows with a non-EVM destination token are not supported
 * and return no requests.
 *
 * @param request - Request parameters.
 * @param request.accountOverride - Optional account receiving post-quote output.
 * @param request.from - Address from which the transaction is sent.
 * @param request.getBalance - Optional callback to override the source balance on max.
 * @param request.messenger - Controller messenger.
 * @param request.paymentToken - Payment token (source for standard flows, destination for post-quote).
 * @param request.sourceAddress - Address of the account holding the payment token.
 * @param request.transaction - Transaction metadata.
 * @param request.transactionData - Pay data for the transaction.
 * @returns Array of quote requests.
 */
export function buildQuoteRequests({
  accountOverride,
  from,
  getBalance,
  messenger,
  paymentToken,
  sourceAddress,
  transaction,
  transactionData,
}: {
  accountOverride?: Hex;
  from: Hex;
  getBalance?: GetBalanceCallback;
  messenger: TransactionPayControllerMessenger;
  paymentToken: TransactionPaymentToken | undefined;
  sourceAddress: string;
  transaction: TransactionMeta;
  transactionData: TransactionData;
}): QuoteRequest[] {
  const { isMaxAmount, isPostQuote, tokens } = transactionData;
  const { id: transactionId } = transaction;

  if (!paymentToken || !tokens.length) {
    log('No quote requests', { transactionId });
    return [];
  }

  const balanceOverride =
    getBalance && isMaxAmount
      ? getBalance({ transaction, transactionData })
      : undefined;

  const requests = isPostQuote
    ? buildPostQuoteRequests({
        accountOverride,
        balanceOverride,
        from,
        paymentToken,
        transactionData,
      })
    : buildStandardRequests({
        balanceOverride,
        from,
        messenger,
        paymentToken,
        sourceAddress,
        transaction,
        transactionData,
      });

  if (requests.length) {
    log('Built quote requests', { transactionId, requests });
  } else {
    log('No quote requests', { transactionId });
  }

  return requests;
}

/**
 * Build quote requests for standard flows, where the payment token is the
 * source and each required token is a target.
 *
 * @param request - Request parameters.
 * @param request.balanceOverride - Optional balance override from the `getBalance` callback.
 * @param request.from - Address from which the transaction is sent.
 * @param request.messenger - Controller messenger.
 * @param request.paymentToken - Selected payment token.
 * @param request.sourceAddress - Address of the account holding the payment token.
 * @param request.transaction - Transaction metadata.
 * @param request.transactionData - Pay data for the transaction.
 * @returns Array of quote requests.
 */
function buildStandardRequests({
  balanceOverride,
  from,
  messenger,
  paymentToken,
  sourceAddress,
  transaction,
  transactionData,
}: {
  balanceOverride?: GetBalanceResponse;
  from: Hex;
  messenger: TransactionPayControllerMessenger;
  paymentToken: TransactionPaymentToken;
  sourceAddress: string;
  transaction: TransactionMeta;
  transactionData: TransactionData;
}): QuoteRequest[] {
  const {
    atomic,
    isMaxAmount = false,
    isQuoteRequired,
    isTrueExactOutput,
    paymentOverride,
    refundTo,
    tokens,
  } = transactionData;

  const sourceAccountId = getCaipAccountId(paymentToken.assetId, sourceAddress);

  return tokens.flatMap((token) => {
    const sourceTokenAmount = getSourceTokenAmount({
      balanceOverride,
      isMaxAmount,
      isQuoteRequired,
      messenger,
      paymentToken,
      token,
      transaction,
    });

    if (sourceTokenAmount === undefined) {
      return [];
    }

    return [
      {
        atomic,
        from,
        ...(isTrueExactOutput ? { isTrueExactOutput } : {}),
        isMaxAmount,
        paymentOverride,
        refundTo,
        sourceAccountId,
        sourceAssetId: paymentToken.assetId,
        sourceBalanceRaw: paymentToken.balanceRaw,
        sourceTokenAmount,
        targetAmountMinimum: token.allowUnderMinimum ? '0' : token.amountRaw,
        targetChainId: token.chainId,
        targetTokenAddress: token.address,
      },
    ];
  });
}

/**
 * Calculate the amount of payment token required to cover a required token.
 *
 * @param request - Request parameters.
 * @param request.balanceOverride - Optional balance override from the `getBalance` callback.
 * @param request.isMaxAmount - Whether the transaction is a maximum amount transaction.
 * @param request.isQuoteRequired - When true, a quote is always fetched even when source and target tokens are identical.
 * @param request.messenger - Controller messenger.
 * @param request.paymentToken - Selected payment token.
 * @param request.token - Required token to cover.
 * @param request.transaction - Transaction metadata.
 * @returns The source amount in atomic format, or `undefined` if the required
 * token does not need a quote.
 */
function getSourceTokenAmount({
  balanceOverride,
  isMaxAmount,
  isQuoteRequired,
  messenger,
  paymentToken,
  token,
  transaction,
}: {
  balanceOverride?: GetBalanceResponse;
  isMaxAmount: boolean;
  isQuoteRequired?: boolean;
  messenger: TransactionPayControllerMessenger;
  paymentToken: TransactionPaymentToken;
  token: TransactionPayRequiredToken;
  transaction: TransactionMeta;
}): string | undefined {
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

  const isAlwaysRequired = isQuoteAlwaysRequired({
    isQuoteRequired,
    messenger,
    token,
    transaction,
  });

  if (isSameAsset(token, paymentToken.assetId) && !isAlwaysRequired) {
    log('Skipping token as same as payment token');
    return undefined;
  }

  if (token.amountRaw === '0') {
    log('Skipping token as zero amount', { tokenAddress: token.address });
    return undefined;
  }

  // On Max, use the exact source balance. The client `getBalance` callback is
  // authoritative and owns all balance complexity (perps, predict, money
  // account, payment overrides): when it returns a `balanceOverride`, use it;
  // when it returns `undefined`, that is a deliberate signal to use the pay
  // token's on-chain balance. This path is payment-override agnostic.
  if (isMaxAmount) {
    return balanceOverride?.balanceRaw ?? paymentToken.balanceRaw;
  }

  return new BigNumber(token.amountUsd)
    .div(paymentTokenFiatRate.usdRate)
    .shiftedBy(paymentToken.decimals)
    .toFixed(0);
}

/**
 * Build quote requests for post-quote flows.
 *
 * In this flow, the required token is the source and the payment token is
 * the target (destination).
 *
 * @param request - Request parameters.
 * @param request.accountOverride - Optional account receiving the output.
 * @param request.balanceOverride - Optional balance override from the `getBalance` callback.
 * @param request.from - Address from which the transaction is sent.
 * @param request.paymentToken - Selected destination token.
 * @param request.transactionData - Pay data for the transaction.
 * @returns Array of quote requests for post-quote flow.
 */
function buildPostQuoteRequests({
  accountOverride,
  balanceOverride,
  from,
  paymentToken,
  transactionData,
}: {
  accountOverride?: Hex;
  balanceOverride?: GetBalanceResponse;
  from: Hex;
  paymentToken: TransactionPaymentToken;
  transactionData: TransactionData;
}): QuoteRequest[] {
  const {
    atomic,
    isHyperliquidSource,
    isMaxAmount = false,
    isPolymarketDepositWallet,
    paymentOverride,
    refundTo,
    tokens,
  } = transactionData;

  const destinationToken = getEvmPaymentToken(paymentToken);

  if (!destinationToken) {
    return [];
  }

  // Synthetic sources and payment overrides are funded from the quote, so a
  // max with no encoded amount still uses the live balance. Every other
  // post-quote transfer is funded by the prepended call, which cannot pay a
  // Relay deposit while its amount is still 0.
  const isFundedFromQuote =
    Boolean(isHyperliquidSource) ||
    Boolean(isPolymarketDepositWallet) ||
    Boolean(paymentOverride);

  // Currently only single token post-quote flows are supported.
  // Multiple token support would require multiple quotes for each required token.
  const sourceToken = tokens.find((token) =>
    isPostQuoteSource({
      destinationToken,
      isFundedFromQuote,
      isMaxAmount,
      isSyntheticSource:
        Boolean(isHyperliquidSource) || Boolean(isPolymarketDepositWallet),
      token,
    }),
  );

  if (!sourceToken) {
    return [];
  }

  const sourceBalanceRaw =
    balanceOverride?.balanceRaw ?? sourceToken.balanceRaw;

  // On max, the batch funds the source account with the amount encoded in the
  // original transaction, which is prepended ahead of the Relay deposit. A
  // balance refreshed after that amount was encoded can exceed it, and the
  // deposit then reverts for the difference. Synthetic sources (HyperLiquid,
  // Polymarket deposit wallet) and payment overrides build their funding from
  // the quote amount itself, so they are not bounded by the original
  // transaction.
  const isCapped =
    isMaxAmount &&
    !isFundedFromQuote &&
    sourceToken.amountRaw !== '0' &&
    new BigNumber(sourceBalanceRaw).gt(sourceToken.amountRaw);

  const sourceTokenAmount =
    isMaxAmount && !isCapped ? sourceBalanceRaw : sourceToken.amountRaw;

  const sourceAssetId = buildCaipAssetType(
    sourceToken.chainId,
    sourceToken.address,
  );

  return [
    {
      accountOverride,
      atomic,
      from,
      isHyperliquidSource,
      isMaxAmount,
      isPolymarketDepositWallet,
      isPostQuote: true,
      paymentOverride,
      refundTo,
      sourceAccountId: getCaipAccountId(sourceAssetId, from),
      sourceAssetId,
      sourceBalanceRaw,
      sourceTokenAmount,
      targetAmountMinimum: '0',
      targetChainId: destinationToken.chainId,
      targetTokenAddress: destinationToken.address,
    },
  ];
}

/**
 * Determine if a required token is a valid source for a post-quote request.
 *
 * @param request - Request parameters.
 * @param request.destinationToken - Selected destination token.
 * @param request.isFundedFromQuote - Whether the source is funded from the quote amount.
 * @param request.isMaxAmount - Whether the transaction is a maximum amount transaction.
 * @param request.isSyntheticSource - Whether the source is HyperLiquid or a Polymarket deposit wallet.
 * @param request.token - Required token.
 * @returns True if the required token should be quoted.
 */
function isPostQuoteSource({
  destinationToken,
  isFundedFromQuote,
  isMaxAmount,
  isSyntheticSource,
  token,
}: {
  destinationToken: EvmPaymentToken;
  isFundedFromQuote: boolean;
  isMaxAmount: boolean;
  isSyntheticSource: boolean;
  token: TransactionPayRequiredToken;
}): boolean {
  if (token.skipIfBalance) {
    return false;
  }

  if (token.amountRaw === '0' && (!isMaxAmount || !isFundedFromQuote)) {
    log('Skipping token as zero amount', { tokenAddress: token.address });
    return false;
  }

  // Skip same token on same chain, unless the source is a synthetic upstream
  // (HyperLiquid HyperCore or Polymarket deposit wallet) that the strategy
  // renormalizes to a different effective source.
  if (isSameToken(token, destinationToken) && !isSyntheticSource) {
    log('Skipping token as same as destination token');
    return false;
  }

  return true;
}

/**
 * Determine if a quote is always required for a token.
 *
 * @param request - Request parameters.
 * @param request.isQuoteRequired - When true, a quote is always fetched even when source and target tokens are identical.
 * @param request.messenger - Controller messenger.
 * @param request.token - Required token.
 * @param request.transaction - Transaction metadata.
 * @returns True if a quote is always required, false otherwise.
 */
function isQuoteAlwaysRequired({
  isQuoteRequired,
  messenger,
  token,
  transaction,
}: {
  isQuoteRequired?: boolean;
  messenger: TransactionPayControllerMessenger;
  token: TransactionPayRequiredToken;
  transaction: TransactionMeta;
}): boolean {
  if (isQuoteRequired) {
    return true;
  }

  const isHyperliquidDeposit =
    token.chainId === CHAIN_ID_ARBITRUM &&
    token.address.toLowerCase() === ARBITRUM_USDC_ADDRESS.toLowerCase();

  if (!isHyperliquidDeposit) {
    return false;
  }

  const strategy = messenger.call(
    'TransactionPayController:getStrategy',
    transaction,
  );

  return (
    strategy === TransactionPayStrategy.Relay ||
    (strategy === TransactionPayStrategy.Across &&
      isPerpsDepositTransaction(transaction))
  );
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
  const evmAsset = getEvmAsset(assetId);

  return (
    evmAsset !== undefined &&
    buildCaipAssetType(token.chainId, token.address).toLowerCase() ===
      buildCaipAssetType(evmAsset.chainId, evmAsset.address).toLowerCase()
  );
}
