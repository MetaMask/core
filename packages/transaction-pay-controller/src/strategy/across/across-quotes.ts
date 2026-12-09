import { successfulFetch, toHex } from '@metamask/controller-utils';
import {
  TransactionType,
  hasTransactionType,
} from '@metamask/transaction-controller';
import type { TransactionMeta } from '@metamask/transaction-controller';
import type { Hex } from '@metamask/utils';
import { createModuleLogger } from '@metamask/utils';
import { BigNumber } from 'bignumber.js';

import { TransactionPayStrategy } from '../../constants.js';
import { projectLogger } from '../../logger.js';
import type {
  Amount,
  FiatRates,
  PayStrategyGetQuotesRequest,
  QuoteRequest,
  TransactionPayControllerMessenger,
  TransactionPayQuote,
} from '../../types.js';
import {
  getEvmAccountOverride,
  accountSupports7702 as getAccountSupports7702,
} from '../../utils/account.js';
import { getFiatValueFromUsd, sumAmounts } from '../../utils/amounts.js';
import {
  getPayStrategiesConfig,
  getSlippage,
} from '../../utils/feature-flags.js';
import { resolveGasStationCost } from '../../utils/gas-payment.js';
import { calculateGasCost } from '../../utils/gas.js';
import { estimateQuoteGasLimits } from '../../utils/quote-gas.js';
import type { QuoteGasTransaction } from '../../utils/quote-gas.js';
import {
  buildQuoteRequest,
  getQuoteFrom,
  getQuoteSourceAmount,
  getQuoteSourceAssetId,
  getQuoteTarget,
} from '../../utils/quote-request.js';
import { getEvmQuoteSource, getTokenFiatRate } from '../../utils/token.js';
import type { AcrossDestination } from './across-actions.js';
import { getAcrossDestination } from './across-actions.js';
import { hasUnsupportedTransactionAuthorizationList } from './authorization-list.js';
import { getAcrossPerpsTarget, validateAcrossPerpsQuote } from './perps.js';
import { isAcrossQuoteRequest } from './requests.js';
import {
  getAcrossOrderedTransactions,
  getOriginalTransactionGas,
} from './transactions.js';
import type {
  AcrossAction,
  AcrossActionRequestBody,
  AcrossGasLimits,
  AcrossQuote,
  AcrossSwapApprovalResponse,
} from './types.js';

const log = createModuleLogger(projectLogger, 'across-strategy');

const UNSUPPORTED_AUTHORIZATION_LIST_ERROR =
  'Across does not support type-4/EIP-7702 authorization lists yet';

type AcrossQuoteWithoutMetaMask = Omit<AcrossQuote, 'metamask'>;

/**
 * Fetch Across quotes.
 *
 * @param request - Strategy quote request.
 * @returns Array of quotes.
 */
export async function getAcrossQuotes(
  request: PayStrategyGetQuotesRequest,
): Promise<TransactionPayQuote<AcrossQuote>[]> {
  const { transaction, transactionData } = request;

  log('Fetching quotes', { transactionId: transaction.id });

  try {
    const sourceAmount = getQuoteSourceAmount(request);

    if (!sourceAmount || !isAcrossQuoteRequest(request)) {
      return [];
    }

    if (
      hasUnsupportedTransactionAuthorizationList(
        transaction,
        transactionData.isPostQuote,
      )
    ) {
      throw new Error(UNSUPPORTED_AUTHORIZATION_LIST_ERROR);
    }

    return [
      await getQuoteWithGasStationHandling(
        request,
        sourceAmount.sourceAmountRaw,
      ),
    ];
  } catch (error) {
    log('Error fetching quotes', { error });
    throw new Error(`Failed to fetch Across quotes: ${String(error)}`);
  }
}

async function getSingleQuote(
  request: PayStrategyGetQuotesRequest,
  sourceAmountRaw: string,
): Promise<TransactionPayQuote<AcrossQuote>> {
  const { messenger, signal, transactionData } = request;
  const { isMaxAmount, isPostQuote, refundTo } = transactionData;
  const from = getQuoteFrom(request);
  const { targetAmountMinimum, targetChainId, targetTokenAddress } =
    getAcrossTarget(request);
  const { chainId: sourceChainId, tokenAddress: sourceTokenAddress } =
    getEvmQuoteSource({ sourceAssetId: getQuoteSourceAssetId(request) });

  const config = getPayStrategiesConfig(messenger);
  const slippageDecimal = getSlippage(
    messenger,
    sourceChainId,
    sourceTokenAddress,
  );

  const useExactInput = isMaxAmount ? true : isPostQuote === true;
  const amount = useExactInput ? sourceAmountRaw : targetAmountMinimum;
  const tradeType = useExactInput ? 'exactInput' : 'exactOutput';
  const destination = getAcrossDestinationForRequest(request, from);

  const quote = await requestAcrossApproval({
    actions: destination.actions,
    amount,
    apiBase: config.across.apiBase,
    depositor: from,
    destinationChainId: targetChainId,
    inputToken: sourceTokenAddress,
    originChainId: sourceChainId,
    outputToken: targetTokenAddress,
    recipient: destination.recipient,
    signal,
    refundAddress: refundTo,
    slippage: slippageDecimal,
    tradeType,
  });

  validateAcrossPerpsQuote({ targetChainId, targetTokenAddress }, quote);

  const originalQuote: AcrossQuoteWithoutMetaMask = {
    quote,
    request: {
      actions: destination.actions,
      amount,
      tradeType,
    },
  };

  const quoteRequest = buildQuoteRequest(request, {
    sourceTokenAmount: sourceAmountRaw,
    targetAmountMinimum,
    targetChainId,
    targetTokenAddress,
  });

  return await normalizeQuote(originalQuote, quoteRequest, request);
}

function getAcrossTarget(request: PayStrategyGetQuotesRequest): {
  targetAmountMinimum: string;
  targetChainId: Hex;
  targetTokenAddress: Hex;
} {
  const { targetAmountMinimum, targetChainId, targetTokenAddress } =
    getQuoteTarget(request);

  return getAcrossPerpsTarget({
    isPostQuote: request.transactionData.isPostQuote,
    targetAmountMinimum,
    targetChainId,
    targetTokenAddress,
    transaction: request.transaction,
  });
}

function getAcrossDestinationForRequest(
  request: PayStrategyGetQuotesRequest,
  from: Hex,
): AcrossDestination {
  const { messenger, transaction, transactionData } = request;
  const { accountOverride, isPostQuote } = transactionData;

  if (isPostQuote) {
    return {
      actions: [],
      recipient: getEvmAccountOverride(messenger, accountOverride) ?? from,
    };
  }

  // Destination actions use the target before any perps normalisation.
  const { targetChainId, targetTokenAddress } = getQuoteTarget(request);

  return getAcrossDestination(transaction, {
    from,
    isPostQuote,
    targetChainId,
    targetTokenAddress,
  });
}

async function getQuoteWithGasStationHandling(
  request: PayStrategyGetQuotesRequest,
  sourceAmountRaw: string,
): Promise<TransactionPayQuote<AcrossQuote>> {
  const { isMaxAmount, isPostQuote } = request.transactionData;

  // Phase 1 uses the requested source amount to discover whether Across will
  // pay source-chain gas with the source token, and what the max gas cost is.
  // Phase 2 repeats the quote with that max gas cost reserved from the source
  // amount, so execution can fund both the Across deposit and token-paid gas.
  const phase1Quote = await getSingleQuote(request, sourceAmountRaw);

  if ((!isMaxAmount && !isPostQuote) || !phase1Quote.fees.isSourceGasFeeToken) {
    return phase1Quote;
  }

  const requiresSourceGasReservation =
    isPostQuote === true &&
    hasTransactionType(request.transaction, [TransactionType.predictWithdraw]);

  const adjustedSourceAmount = new BigNumber(sourceAmountRaw)
    .minus(phase1Quote.fees.sourceNetwork.max.raw)
    .integerValue(BigNumber.ROUND_DOWN);

  if (!adjustedSourceAmount.isGreaterThan(0)) {
    log('Insufficient balance after gas subtraction for Across quote');
    if (requiresSourceGasReservation) {
      throw new Error(
        'Across Predict withdraw source amount cannot cover source gas fee token',
      );
    }
    return phase1Quote;
  }

  log('Subtracting gas from source for Across quote', {
    adjustedSourceAmount: adjustedSourceAmount.toString(10),
    gasCostRaw: phase1Quote.fees.sourceNetwork.max.raw,
    originalSourceAmount: sourceAmountRaw,
  });

  try {
    const phase2Quote = await getSingleQuote(
      request,
      adjustedSourceAmount.toFixed(0, BigNumber.ROUND_DOWN),
    );

    if (!phase2Quote.fees.isSourceGasFeeToken) {
      log('Across phase 2 lost gas fee token eligibility');
      if (requiresSourceGasReservation) {
        throw new Error(
          'Across Predict withdraw quote lost source gas fee token eligibility',
        );
      }
      return phase1Quote;
    }

    const phase2GasCost = new BigNumber(phase2Quote.fees.sourceNetwork.max.raw);

    if (
      adjustedSourceAmount.plus(phase2GasCost).isGreaterThan(sourceAmountRaw)
    ) {
      log('Across phase 2 quote exceeds original source amount', {
        adjustedSourceAmount: adjustedSourceAmount.toString(10),
        gasCostRaw: phase2GasCost.toString(10),
        originalSourceAmount: sourceAmountRaw,
      });
      if (requiresSourceGasReservation) {
        throw new Error(
          'Across Predict withdraw source gas fee token quote exceeds source amount',
        );
      }
      return phase1Quote;
    }

    return phase2Quote;
  } catch (error) {
    log(
      requiresSourceGasReservation
        ? 'Across phase 2 quote failed after source gas reservation'
        : 'Across phase 2 quote failed, falling back to phase 1',
      { error },
    );
    if (requiresSourceGasReservation) {
      throw error;
    }
    return phase1Quote;
  }
}

type AcrossApprovalRequest = {
  actions: AcrossAction[];
  amount: string;
  apiBase: string;
  depositor: Hex;
  destinationChainId: Hex;
  inputToken: Hex;
  originChainId: Hex;
  outputToken: Hex;
  recipient: Hex;
  refundAddress?: Hex;
  signal?: AbortSignal;
  slippage?: number;
  tradeType: 'exactInput' | 'exactOutput';
};

async function requestAcrossApproval(
  request: AcrossApprovalRequest,
): Promise<AcrossSwapApprovalResponse> {
  const {
    actions,
    amount,
    apiBase,
    depositor,
    destinationChainId,
    inputToken,
    originChainId,
    outputToken,
    recipient,
    refundAddress,
    signal,
    slippage,
    tradeType,
  } = request;

  const params = new URLSearchParams();
  params.set('tradeType', tradeType);
  params.set('amount', amount);
  params.set('inputToken', inputToken);
  params.set('outputToken', outputToken);
  params.set('originChainId', String(parseInt(originChainId, 16)));
  params.set('destinationChainId', String(parseInt(destinationChainId, 16)));
  params.set('depositor', depositor);
  params.set('recipient', recipient);

  if (refundAddress !== undefined) {
    params.set('refundAddress', refundAddress);
  }

  if (slippage !== undefined) {
    params.set('slippage', String(slippage));
  }

  const body: AcrossActionRequestBody = { actions };
  const url = `${apiBase}/swap/approval?${params.toString()}`;
  const options: RequestInit = {
    body: JSON.stringify(body),
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    method: 'POST',
    signal,
  };

  const response = await successfulFetch(url, options);

  return (await response.json()) as AcrossSwapApprovalResponse;
}

async function normalizeQuote(
  original: AcrossQuoteWithoutMetaMask,
  request: QuoteRequest,
  fullRequest: Pick<
    PayStrategyGetQuotesRequest,
    'messenger' | 'signal' | 'transaction'
  >,
): Promise<TransactionPayQuote<AcrossQuote>> {
  const { messenger } = fullRequest;
  const { quote } = original;

  const { usdToFiatRate, sourceFiatRate, targetFiatRate } = getFiatRates(
    messenger,
    quote,
  );

  const dustUsd = calculateDustUsd(quote, request, targetFiatRate);
  const dust = getFiatValueFromUsd(dustUsd, usdToFiatRate);

  const {
    gasLimits,
    is7702,
    isGasFeeToken: isSourceGasFeeToken,
    requiresAuthorizationList,
    sourceNetwork,
  } = await calculateSourceNetworkCost(
    quote,
    messenger,
    request,
    fullRequest.transaction,
    getAccountSupports7702(messenger, request.from),
  );

  const targetNetwork = getFiatValueFromUsd(new BigNumber(0), usdToFiatRate);

  const inputAmountRaw = quote.inputAmount ?? '0';
  const outputAmountRaw = new BigNumber(
    quote.expectedOutputAmount ??
      quote.minOutputAmount ??
      request.targetAmountMinimum,
  ).toString(10);

  const sourceAmount = getAmountFromTokenAmount({
    amountRaw: inputAmountRaw,
    decimals: quote.inputToken.decimals,
    fiatRate: sourceFiatRate,
  });

  const providerUsd = calculateProviderUsd(
    quote,
    inputAmountRaw,
    sourceFiatRate,
    targetFiatRate,
    quote.expectedOutputAmount,
  );
  const provider = getFiatValueFromUsd(providerUsd, usdToFiatRate);
  const metaMaskFee = getFiatValueFromUsd(
    new BigNumber(quote.fees?.app?.amountUsd ?? '0').abs(),
    usdToFiatRate,
  );

  const targetAmount = getAmountFromTokenAmount({
    amountRaw: outputAmountRaw,
    decimals: quote.outputToken.decimals,
    fiatRate: targetFiatRate,
  });

  const metamask = {
    gasLimits,
    is7702,
    ...(requiresAuthorizationList ? { requiresAuthorizationList } : {}),
  };

  return {
    dust,
    estimatedDuration: quote.expectedFillTime ?? 0,
    fees: {
      isSourceGasFeeToken,
      metaMask: metaMaskFee,
      provider,
      sourceNetwork,
      targetNetwork,
    },
    isInputBased: original.request.tradeType === 'exactInput',
    original: {
      ...original,
      metamask,
    },
    request,
    sourceAmount,
    targetAmount,
    strategy: TransactionPayStrategy.Across,
  };
}

function getFiatRates(
  messenger: TransactionPayControllerMessenger,
  quote: AcrossSwapApprovalResponse,
): {
  sourceFiatRate: FiatRates;
  targetFiatRate: FiatRates;
  usdToFiatRate: BigNumber;
} {
  const sourceFiatRate = getTokenFiatRate(
    messenger,
    quote.inputToken.address,
    toHex(quote.inputToken.chainId),
  );

  if (!sourceFiatRate) {
    throw new Error('Source token fiat rate not found');
  }

  const targetFiatRate =
    getTokenFiatRate(
      messenger,
      quote.outputToken.address,
      toHex(quote.outputToken.chainId),
    ) ?? sourceFiatRate;

  const usdToFiatRate = new BigNumber(sourceFiatRate.fiatRate).dividedBy(
    sourceFiatRate.usdRate,
  );

  return { sourceFiatRate, targetFiatRate, usdToFiatRate };
}

function calculateDustUsd(
  quote: AcrossSwapApprovalResponse,
  request: QuoteRequest,
  targetFiatRate: FiatRates,
): BigNumber {
  const expectedOutputRaw = quote.expectedOutputAmount;

  if (expectedOutputRaw === undefined) {
    return new BigNumber(0);
  }

  const expectedOutput = new BigNumber(expectedOutputRaw);
  const minimumOutput = new BigNumber(
    quote.minOutputAmount ?? request.targetAmountMinimum,
  );

  const dustRaw = expectedOutput.minus(minimumOutput).isNegative()
    ? new BigNumber(0)
    : expectedOutput.minus(minimumOutput);
  const dustHuman = dustRaw.shiftedBy(-quote.outputToken.decimals);

  return dustHuman.multipliedBy(targetFiatRate.usdRate);
}

function calculateProviderUsd(
  quote: AcrossSwapApprovalResponse,
  inputAmountRaw: string,
  sourceFiatRate: FiatRates,
  targetFiatRate: FiatRates,
  expectedOutputRaw?: string,
): BigNumber {
  const totalFeeUsd = quote.fees?.total?.amountUsd;

  if (totalFeeUsd !== undefined) {
    return new BigNumber(totalFeeUsd).abs();
  }

  if (expectedOutputRaw === undefined) {
    return new BigNumber(0);
  }

  const expectedOutput = new BigNumber(expectedOutputRaw);

  if (expectedOutput.lte(0)) {
    return new BigNumber(0);
  }

  const inputAmountUsd = new BigNumber(inputAmountRaw)
    .shiftedBy(-quote.inputToken.decimals)
    .multipliedBy(sourceFiatRate.usdRate);
  const expectedOutputUsd = expectedOutput
    .shiftedBy(-quote.outputToken.decimals)
    .multipliedBy(targetFiatRate.usdRate);
  const providerFeeUsd = inputAmountUsd.minus(expectedOutputUsd);

  return providerFeeUsd.isNegative() ? new BigNumber(0) : providerFeeUsd;
}

function getAmountFromTokenAmount({
  amountRaw,
  decimals,
  fiatRate,
}: {
  amountRaw: string;
  decimals: number;
  fiatRate: FiatRates;
}): Amount {
  const rawValue = new BigNumber(amountRaw);
  const raw = rawValue.toString(10);

  const humanValue = rawValue.shiftedBy(-decimals);
  const human = humanValue.toString(10);

  const usd = humanValue.multipliedBy(fiatRate.usdRate).toString(10);
  const fiat = humanValue.multipliedBy(fiatRate.fiatRate).toString(10);

  return {
    fiat,
    human,
    raw,
    usd,
  };
}

async function calculateSourceNetworkCost(
  quote: AcrossSwapApprovalResponse,
  messenger: TransactionPayControllerMessenger,
  request: QuoteRequest,
  transaction: TransactionMeta,
  accountSupports7702: boolean,
): Promise<{
  sourceNetwork: TransactionPayQuote<AcrossQuote>['fees']['sourceNetwork'];
  gasLimits: AcrossGasLimits;
  isGasFeeToken?: boolean;
  is7702: boolean;
  requiresAuthorizationList?: true;
}> {
  const acrossFallbackGas =
    getPayStrategiesConfig(messenger).across.fallbackGas;
  const { from } = request;
  const { chainId: sourceChainId, tokenAddress: sourceTokenAddress } =
    getEvmQuoteSource(request);
  const orderedTransactions = getAcrossOrderedTransactions({ quote });
  const { swapTx } = quote;
  const swapChainId = toHex(swapTx.chainId);
  const isPredictWithdraw =
    request.isPostQuote === true &&
    hasTransactionType(transaction, [TransactionType.predictWithdraw]);
  const relaxPrefundedSourceEstimate =
    isPredictWithdraw &&
    new BigNumber(request.sourceTokenAmount).gt(request.sourceBalanceRaw);
  const gasEstimateTransactions = orderedTransactions.map(
    (orderedTransaction) => ({
      chainId: toHex(orderedTransaction.chainId),
      data: orderedTransaction.data,
      from,
      gas: orderedTransaction.gas,
      to: orderedTransaction.to,
      value: orderedTransaction.value ?? '0x0',
    }),
  );

  const gasEstimates = await estimateAcrossQuoteGasLimits({
    fallbackGas: acrossFallbackGas,
    fallbackOnSimulationFailure: relaxPrefundedSourceEstimate,
    messenger,
    transactions: gasEstimateTransactions,
  });

  const { batchGasLimit, is7702, requiresAuthorizationList, totalGasEstimate } =
    gasEstimates;

  let sourceNetwork: TransactionPayQuote<AcrossQuote>['fees']['sourceNetwork'];
  let gasLimits: AcrossGasLimits;

  if (is7702) {
    if (!batchGasLimit) {
      throw new Error('Across combined batch gas estimate missing');
    }

    const estimate = calculateGasCost({
      chainId: swapChainId,
      gas: batchGasLimit.estimate,
      maxFeePerGas: swapTx.maxFeePerGas,
      maxPriorityFeePerGas: swapTx.maxPriorityFeePerGas,
      messenger,
    });
    const max = calculateGasCost({
      chainId: swapChainId,
      gas: batchGasLimit.max,
      isMax: true,
      maxFeePerGas: swapTx.maxFeePerGas,
      maxPriorityFeePerGas: swapTx.maxPriorityFeePerGas,
      messenger,
    });

    sourceNetwork = {
      estimate,
      max,
    };
    gasLimits = [
      {
        estimate: batchGasLimit.estimate,
        max: batchGasLimit.max,
      },
    ];
  } else {
    const transactionGasLimits = orderedTransactions.map(
      (orderedTransaction, index) => ({
        gasEstimate: gasEstimates.gasLimits[index],
        orderedTransaction,
      }),
    );

    const estimate = sumAmounts(
      transactionGasLimits.map(({ gasEstimate, orderedTransaction }) =>
        calculateGasCost({
          chainId: toHex(orderedTransaction.chainId),
          gas: gasEstimate.estimate,
          maxFeePerGas: orderedTransaction.maxFeePerGas,
          maxPriorityFeePerGas: orderedTransaction.maxPriorityFeePerGas,
          messenger,
        }),
      ),
    );

    const max = sumAmounts(
      transactionGasLimits.map(({ gasEstimate, orderedTransaction }) =>
        calculateGasCost({
          chainId: toHex(orderedTransaction.chainId),
          gas: gasEstimate.max,
          isMax: true,
          maxFeePerGas: orderedTransaction.maxFeePerGas,
          maxPriorityFeePerGas: orderedTransaction.maxPriorityFeePerGas,
          messenger,
        }),
      ),
    );

    sourceNetwork = {
      estimate,
      max,
    };
    gasLimits = transactionGasLimits.map(({ gasEstimate }) => ({
      estimate: gasEstimate.estimate,
      max: gasEstimate.max,
    }));
  }

  const result = {
    sourceNetwork,
    is7702,
    ...(requiresAuthorizationList ? { requiresAuthorizationList } : {}),
    gasLimits,
    totalGasEstimate,
    totalGasLimit: gasEstimates.totalGasLimit,
  };

  const finalResult = request.isPostQuote
    ? combinePostQuoteGas(result, transaction, swapTx, messenger)
    : result;

  const originalTransactionTo = transaction.txParams.to as Hex | undefined;

  const gasStationTransactions = [
    ...(request.isPostQuote && originalTransactionTo
      ? [
          {
            data: (transaction.txParams.data as Hex | undefined) ?? '0x',
            to: originalTransactionTo,
            value: transaction.txParams.value,
          },
        ]
      : []),
    ...orderedTransactions.map(({ data, to, value }) => ({ data, to, value })),
  ];

  // Predict withdraws always consult the gas station: the user's source token
  // lives in the Safe, so a healthy native balance does not mean they can
  // actually pay gas. They do require an EIP-7702 capable account, since the
  // withdraw is submitted as a 7702 batch.
  const { amount: gasFeeTokenCost, isAvailable } = await resolveGasStationCost({
    accountSupports7702: isPredictWithdraw ? accountSupports7702 : undefined,
    messenger,
    nativeGasCostRaw: isPredictWithdraw
      ? undefined
      : finalResult.sourceNetwork.max.raw,
    request: {
      from,
      sourceChainId,
      sourceTokenAddress,
    },
    totalGasEstimate: finalResult.totalGasEstimate,
    transactions: gasStationTransactions,
  });

  let gasFeeTokenNetwork:
    | TransactionPayQuote<AcrossQuote>['fees']['sourceNetwork']
    | undefined;

  if (gasFeeTokenCost) {
    gasFeeTokenNetwork = {
      estimate: gasFeeTokenCost,
      max: gasFeeTokenCost,
    };
  } else if (isAvailable && isPredictWithdraw) {
    gasFeeTokenNetwork = calculateSourceGasFeeTokenNetworkFallback({
      messenger,
      nativeSourceNetwork: finalResult.sourceNetwork,
      quote,
      request,
    });
  }

  if (!gasFeeTokenNetwork) {
    return finalResult;
  }

  log('Using gas fee token for Across source network', {
    gasFeeTokenCost: gasFeeTokenNetwork.max,
  });

  return {
    isGasFeeToken: true,
    sourceNetwork: gasFeeTokenNetwork,
    is7702: finalResult.is7702,
    ...(requiresAuthorizationList ? { requiresAuthorizationList } : {}),
    gasLimits: finalResult.gasLimits,
  };
}

function calculateSourceGasFeeTokenNetworkFallback({
  messenger,
  nativeSourceNetwork,
  quote,
  request,
}: {
  messenger: TransactionPayControllerMessenger;
  nativeSourceNetwork: TransactionPayQuote<AcrossQuote>['fees']['sourceNetwork'];
  quote: AcrossSwapApprovalResponse;
  request: QuoteRequest;
}): TransactionPayQuote<AcrossQuote>['fees']['sourceNetwork'] | undefined {
  const { chainId: sourceChainId, tokenAddress: sourceTokenAddress } =
    getEvmQuoteSource(request);
  const sourceFiatRate = getTokenFiatRate(
    messenger,
    sourceTokenAddress,
    sourceChainId,
  );

  if (!sourceFiatRate) {
    return undefined;
  }

  const estimate = calculateSourceGasFeeTokenAmountFallback({
    decimals: quote.inputToken.decimals,
    fiatRate: sourceFiatRate,
    nativeGasCost: nativeSourceNetwork.estimate,
  });
  const max = calculateSourceGasFeeTokenAmountFallback({
    decimals: quote.inputToken.decimals,
    fiatRate: sourceFiatRate,
    nativeGasCost: nativeSourceNetwork.max,
  });

  if (!estimate || !max) {
    return undefined;
  }

  return { estimate, max };
}

function calculateSourceGasFeeTokenAmountFallback({
  decimals,
  fiatRate,
  nativeGasCost,
}: {
  decimals: number;
  fiatRate: FiatRates;
  nativeGasCost: Amount;
}): Amount | undefined {
  const usdRate = new BigNumber(fiatRate.usdRate);
  const nativeGasUsd = new BigNumber(nativeGasCost.usd);

  if (
    !usdRate.isFinite() ||
    !usdRate.isGreaterThan(0) ||
    !nativeGasUsd.isFinite() ||
    !nativeGasUsd.isGreaterThan(0)
  ) {
    return undefined;
  }

  const amountRaw = nativeGasUsd
    .dividedBy(usdRate)
    .shiftedBy(decimals)
    .integerValue(BigNumber.ROUND_CEIL)
    .toFixed(0);

  return getAmountFromTokenAmount({
    amountRaw,
    decimals,
    fiatRate,
  });
}

async function estimateAcrossQuoteGasLimits({
  fallbackGas,
  fallbackOnSimulationFailure,
  messenger,
  transactions,
}: {
  fallbackGas?: {
    estimate: number;
    max: number;
  };
  fallbackOnSimulationFailure: boolean;
  messenger: TransactionPayControllerMessenger;
  transactions: QuoteGasTransaction[];
}): Promise<Awaited<ReturnType<typeof estimateQuoteGasLimits>>> {
  try {
    const gasEstimates = await estimateQuoteGasLimits({
      fallbackGas,
      fallbackOnSimulationFailure,
      messenger,
      transactions,
    });

    if (
      fallbackOnSimulationFailure &&
      fallbackGas !== undefined &&
      gasEstimates.is7702 &&
      gasEstimates.batchGasLimit !== undefined &&
      gasEstimates.batchGasLimit.max > fallbackGas.max
    ) {
      // Prefunded Predict withdraws can produce inflated 7702 batch estimates
      // because the source account does not yet hold the funds. Keep the gas
      // reservation bounded by the configured Across fallback for this path.
      return {
        ...gasEstimates,
        batchGasLimit: fallbackGas,
        gasLimits: [fallbackGas],
        totalGasEstimate: fallbackGas.estimate,
        totalGasLimit: fallbackGas.max,
      };
    }

    return gasEstimates;
  } catch (error) {
    if (!fallbackOnSimulationFailure || transactions.length <= 1) {
      throw error;
    }

    const perTransactionGasEstimates = await Promise.all(
      transactions.map((transaction) =>
        estimateQuoteGasLimits({
          fallbackGas,
          fallbackOnSimulationFailure: true,
          messenger,
          transactions: [transaction],
        }),
      ),
    );
    const gasLimits = perTransactionGasEstimates.map(
      (estimate) => estimate.gasLimits[0],
    );
    const totalGasEstimate = gasLimits.reduce(
      (total, gasLimit) => total + gasLimit.estimate,
      0,
    );
    const totalGasLimit = gasLimits.reduce(
      (total, gasLimit) => total + gasLimit.max,
      0,
    );

    return {
      gasLimits,
      is7702: false,
      totalGasEstimate,
      totalGasLimit,
      usedBatch: false,
    };
  }
}

function combinePostQuoteGas(
  gasResult: {
    sourceNetwork: TransactionPayQuote<AcrossQuote>['fees']['sourceNetwork'];
    gasLimits: AcrossGasLimits;
    is7702: boolean;
    requiresAuthorizationList?: true;
    totalGasEstimate: number;
    totalGasLimit: number;
  },
  transaction: TransactionMeta,
  swapTx: AcrossSwapApprovalResponse['swapTx'],
  messenger: TransactionPayControllerMessenger,
): typeof gasResult {
  const originalTxGas = getOriginalTransactionGas(transaction);

  if (originalTxGas === undefined) {
    return gasResult;
  }

  const gasLimits = gasResult.is7702
    ? [
        {
          estimate: gasResult.gasLimits[0].estimate + originalTxGas,
          max: gasResult.gasLimits[0].max + originalTxGas,
        },
      ]
    : [
        {
          estimate: originalTxGas,
          max: originalTxGas,
        },
        ...gasResult.gasLimits,
      ];

  const totalGasEstimate = gasResult.totalGasEstimate + originalTxGas;
  const totalGasLimit = gasResult.totalGasLimit + originalTxGas;
  const originalSourceNetwork = calculateOriginalSourceNetworkCost({
    gas: originalTxGas,
    messenger,
    swapTx,
    transaction,
  });

  return {
    ...gasResult,
    sourceNetwork: {
      estimate: sumAmounts([
        gasResult.sourceNetwork.estimate,
        originalSourceNetwork.estimate,
      ]),
      max: sumAmounts([gasResult.sourceNetwork.max, originalSourceNetwork.max]),
    },
    gasLimits,
    totalGasEstimate,
    totalGasLimit,
  };
}

function calculateOriginalSourceNetworkCost({
  gas,
  messenger,
  swapTx,
  transaction,
}: {
  gas: number;
  messenger: TransactionPayControllerMessenger;
  swapTx: AcrossSwapApprovalResponse['swapTx'];
  transaction: TransactionMeta;
}): TransactionPayQuote<AcrossQuote>['fees']['sourceNetwork'] {
  const originalTransactionWithGas = transaction.nestedTransactions?.find(
    (tx) => tx.gas,
  );
  const maxFeePerGas =
    originalTransactionWithGas?.maxFeePerGas ??
    transaction.txParams.maxFeePerGas;
  const maxPriorityFeePerGas =
    originalTransactionWithGas?.maxPriorityFeePerGas ??
    transaction.txParams.maxPriorityFeePerGas;

  return {
    estimate: calculateGasCost({
      chainId: transaction.chainId ?? toHex(swapTx.chainId),
      gas,
      maxFeePerGas,
      maxPriorityFeePerGas,
      messenger,
    }),
    max: calculateGasCost({
      chainId: transaction.chainId ?? toHex(swapTx.chainId),
      gas,
      isMax: true,
      maxFeePerGas,
      maxPriorityFeePerGas,
      messenger,
    }),
  };
}
