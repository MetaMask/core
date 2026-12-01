import type { TransactionMeta } from '@metamask/transaction-controller';
import { BigNumber } from 'bignumber.js';

import { TransactionPayStrategy } from '../constants.js';
import type {
  Amount,
  FiatValue,
  TransactionPayControllerMessenger,
  TransactionPayQuote,
  TransactionPayRequiredToken,
  TransactionPayTotals,
} from '../types.js';
import { calculateTransactionGasCost } from './gas.js';

const ZERO_AMOUNT: Amount = { fiat: '0', human: '0', raw: '0', usd: '0' };

const ZERO_FIAT: FiatValue = { fiat: '0', usd: '0' };

/**
 * Calculate totals for a quote and tokens.
 *
 * @param request - Request parameters.
 * @param request.fiatPaymentAmount - The amount of the transaction in fiat.
 * @param request.messenger - Controller messenger.
 * @param request.quote - Executable quote for the transaction, if any.
 * @param request.tokens - List of required tokens.
 * @param request.transaction - Transaction metadata.
 * @returns The calculated totals in USD and fiat currency.
 */
export function calculateTotals({
  fiatPaymentAmount,
  messenger,
  quote,
  tokens,
  transaction,
}: {
  fiatPaymentAmount?: string;
  messenger: TransactionPayControllerMessenger;
  quote?: TransactionPayQuote<unknown>;
  tokens: TransactionPayRequiredToken[];
  transaction: TransactionMeta;
}): TransactionPayTotals {
  const metaMaskFee = quote?.fees.metaMask ?? ZERO_FIAT;
  const providerFee = quote?.fees.provider ?? ZERO_FIAT;
  const providerFiatFee = quote?.fees.providerFiat ?? ZERO_FIAT;
  const hasFiatStrategy = quote?.strategy === TransactionPayStrategy.Fiat;
  const sourceNetworkFeeMax = quote?.fees.sourceNetwork.max ?? ZERO_AMOUNT;

  const sourceNetworkFeeEstimate =
    quote?.fees.sourceNetwork.estimate ?? ZERO_AMOUNT;

  const transactionNetworkFee = calculateTransactionGasCost(
    transaction,
    messenger,
  );

  const targetNetworkFee = quote
    ? { ...quote.fees.targetNetwork, isGasFeeToken: false }
    : transactionNetworkFee;

  const sourceAmount = quote?.sourceAmount ?? ZERO_AMOUNT;
  const targetAmount = quote?.targetAmount ?? ZERO_FIAT;

  const quoteTokens = tokens.filter(
    (singleToken) => !singleToken.skipIfBalance,
  );

  const amountFiat = sumProperty(quoteTokens, (token) => token.amountFiat);
  const amountUsd = sumProperty(quoteTokens, (token) => token.amountUsd);
  const hasQuotes = Boolean(quote);
  const isInputBased = quote?.isInputBased === true;

  const sourceAmountFiat = getSourceAmount({
    hasFiatStrategy,
    fiatPaymentAmount,
    hasQuotes,
    targetAmount: targetAmount.fiat,
    tokenAmount: amountFiat,
    useTargetAmount: isInputBased,
  });

  const sourceAmountUsd = getSourceAmount({
    hasFiatStrategy,
    fiatPaymentAmount,
    hasQuotes,
    targetAmount: targetAmount.usd,
    tokenAmount: amountUsd,
    useTargetAmount: isInputBased,
  });

  const includedFees = quote?.areFeesIncludedInSourceAmount
    ? {
        fiat: getQuoteFeeTotal(quote, 'fiat'),
        usd: getQuoteFeeTotal(quote, 'usd'),
      }
    : ZERO_FIAT;

  const totalFiat = new BigNumber(providerFee.fiat)
    .plus(metaMaskFee.fiat)
    .plus(sourceNetworkFeeEstimate.fiat)
    .plus(targetNetworkFee.fiat)
    .plus(sourceAmountFiat)
    .minus(includedFees.fiat)
    .toString(10);

  const totalUsd = new BigNumber(providerFee.usd)
    .plus(metaMaskFee.usd)
    .plus(sourceNetworkFeeEstimate.usd)
    .plus(targetNetworkFee.usd)
    .plus(sourceAmountUsd)
    .minus(includedFees.usd)
    .toString(10);

  const estimatedDuration = quote?.estimatedDuration ?? 0;
  const isSourceGasFeeToken = quote?.fees.isSourceGasFeeToken === true;

  const isTargetGasFeeToken =
    Boolean(targetNetworkFee.isGasFeeToken) ||
    quote?.fees.isTargetGasFeeToken === true;

  return {
    estimatedDuration,
    fees: {
      isSourceGasFeeToken,
      isTargetGasFeeToken,
      providerFiat: providerFiatFee,
      metaMask: metaMaskFee,
      provider: providerFee,
      sourceNetwork: {
        estimate: sourceNetworkFeeEstimate,
        max: sourceNetworkFeeMax,
      },
      targetNetwork: targetNetworkFee,
    },
    isInputBased,
    sourceAmount,
    targetAmount,
    total: {
      fiat: totalFiat,
      usd: totalUsd,
    },
  };
}

function getQuoteFeeTotal(
  quote: TransactionPayQuote<unknown>,
  currency: keyof FiatValue,
): string {
  return new BigNumber(quote.fees.provider[currency])
    .plus(quote.fees.metaMask[currency])
    .plus(quote.fees.sourceNetwork.estimate[currency])
    .plus(quote.fees.targetNetwork[currency])
    .toString(10);
}

/**
 * Get the source amount to include in totals.
 *
 * @param request - Request parameters.
 * @param request.hasFiatStrategy - Whether a fiat strategy quote is present.
 * @param request.fiatPaymentAmount - The fiat payment amount, if applicable.
 * @param request.hasQuotes - Whether any quotes are present.
 * @param request.targetAmount - The target amount from quotes.
 * @param request.tokenAmount - The summed token amount.
 * @param request.useTargetAmount - Whether fees are already included in the source amount.
 * @returns The payment amount to include in totals.
 */
function getSourceAmount({
  hasFiatStrategy,
  fiatPaymentAmount,
  hasQuotes,
  targetAmount,
  tokenAmount,
  useTargetAmount,
}: {
  hasFiatStrategy: boolean;
  fiatPaymentAmount?: string;
  hasQuotes: boolean;
  targetAmount: string;
  tokenAmount: string;
  useTargetAmount: boolean;
}): string {
  if (hasFiatStrategy) {
    return fiatPaymentAmount ?? '0';
  }

  if (useTargetAmount && hasQuotes) {
    return targetAmount;
  }

  return tokenAmount;
}

/**
 * Sum a specific property from a list of items.
 *
 * @param data - List of items.
 * @param getProperty - Function to extract the property to sum from each item.
 * @returns The summed value as a string.
 */
function sumProperty<DataType>(
  data: DataType[],
  getProperty: (item: DataType) => BigNumber.Value,
): string {
  return data
    .map(getProperty)
    .reduce<BigNumber>((total, value) => total.plus(value), new BigNumber(0))
    .toString(10);
}
