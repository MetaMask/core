import type { TransactionMeta } from '@metamask/transaction-controller';
import { createModuleLogger } from '@metamask/utils';
import type { CaipAssetType } from '@metamask/utils';
import { BigNumber } from 'bignumber.js';

import { projectLogger } from '../../logger.js';
import type {
  Amount,
  QuoteRequest,
  TransactionPayControllerMessenger,
  TransactionPayQuote,
} from '../../types.js';
import {
  computeSnapFee,
  getSnapReserveRaw,
  getSnapSource,
  signAndSendSnapTransaction,
  waitForSnapTransactionConfirmed,
} from '../../utils/snap-transaction.js';
import {
  getAssetBalance,
  getAssetFiatRate,
  getAssetInfo,
} from '../../utils/token.js';
import { updateTransaction } from '../../utils/transaction.js';
import { QuoteError } from '../../utils/validation.js';
import type {
  ServerQuote,
  ServerSnapQuote,
  ServerSnapTransactionStep,
} from './types.js';

const log = createModuleLogger(projectLogger, 'server-snap');

/** Network cost of a non-EVM source server quote. */
export type ServerSnapNetworkCost = {
  /** Network fee in the native asset, priced in fiat. */
  fee: Amount;

  /** Non-EVM source details to store on the quote. */
  snap: ServerSnapQuote;
};

/**
 * Get the network fee and native reserve of a non-EVM source quote by asking
 * the account Snap for the fee of the unsigned transaction built by the
 * server.
 *
 * @param request - Cost request.
 * @param request.messenger - Controller messenger.
 * @param request.quoteRequest - Non-EVM quote request.
 * @param request.steps - Steps of the server quote.
 * @returns The network fee and native reserve.
 */
export async function getServerSnapNetworkCost({
  messenger,
  quoteRequest,
  steps,
}: {
  messenger: TransactionPayControllerMessenger;
  quoteRequest: QuoteRequest;
  steps: ServerQuote['steps'];
}): Promise<ServerSnapNetworkCost> {
  const source = getSnapSource(messenger, quoteRequest);
  const { transaction } = getSnapTransactionStep(steps);

  const [{ assetId, raw: feeRaw }, reserveRaw] = await Promise.all([
    computeSnapFee(messenger, source, transaction),
    getSnapReserveRaw(messenger, source),
  ]);

  return {
    fee: getNativeAmount(messenger, assetId, feeRaw),
    snap: { feeRaw, nativeAssetId: assetId, reserveRaw },
  };
}

/**
 * Re-quote a max quote paid in the native asset of a Snap account with the
 * network fee and native reserve withheld from the balance, so the provider
 * never receives a fee-free max. Re-quotes once more if the re-quoted
 * transaction costs a higher fee.
 *
 * @param quote - Max quote for the whole balance.
 * @param requote - Fetch a quote from the same provider for a source amount.
 * @returns The max quote, or the original quote when it is not paid in the
 * native asset of a Snap account, or when the balance cannot cover the fee and
 * reserve, so balance validation reports the shortfall.
 */
export async function requoteServerSnapMax(
  quote: TransactionPayQuote<ServerQuote>,
  requote: (
    sourceTokenAmount: string,
  ) => Promise<TransactionPayQuote<ServerQuote>>,
): Promise<TransactionPayQuote<ServerQuote>> {
  if (!isNativeSource(quote)) {
    return quote;
  }

  const firstAmount = getMaxAmountRaw(quote);

  if (!firstAmount) {
    return quote;
  }

  const maxQuote = await requote(firstAmount);

  if (!isHigherFee(maxQuote, quote)) {
    return maxQuote;
  }

  log('Re-quoting native max with the higher fee', {
    feeRaw: getSnapQuote(maxQuote).feeRaw,
  });

  const secondAmount = getMaxAmountRaw(maxQuote);

  return secondAmount ? await requote(secondAmount) : maxQuote;
}

/**
 * Throw if the source account cannot cover a quote paid from a Snap account.
 *
 * A native source must cover the source amount, network fee and reserve. A
 * token source must cover the token amount, plus the native asset for the
 * network fee and reserve. Quotes without Snap fee data are not checked.
 *
 * @param messenger - Controller messenger.
 * @param quotes - Server quotes.
 */
export function validateServerSnapBalance(
  messenger: TransactionPayControllerMessenger,
  quotes: TransactionPayQuote<ServerQuote>[],
): void {
  for (const quote of quotes) {
    if (!quote.original.snap) {
      continue;
    }

    const detail = getShortfallDetail(messenger, quote);

    if (detail.length) {
      throw new QuoteError(
        {
          detail,
          message: 'Insufficient source balance for quote',
          reason: 'insufficient-source-balance',
        },
        quotes,
      );
    }
  }
}

/**
 * Sign and broadcast the unsigned transaction of the Snap transaction step of
 * a server quote, then wait until the account Snap reports it as confirmed.
 *
 * The server builds the transaction when quoting, such as with a recent
 * Solana blockhash, and quotes refresh before it expires, so it is signed with
 * one Snap request.
 *
 * @param quote - Non-EVM source server quote.
 * @param messenger - Controller messenger.
 * @param transaction - Original transaction meta.
 */
export async function submitServerSnapTransaction(
  quote: TransactionPayQuote<ServerQuote>,
  messenger: TransactionPayControllerMessenger,
  transaction: TransactionMeta,
): Promise<void> {
  const source = getSnapSource(messenger, quote.request);

  const transactionId = await signAndSendSnapTransaction(
    messenger,
    source,
    getSnapTransactionStep(quote.original.steps).transaction,
  );

  log('Submitted Snap source transaction', { transactionId });

  updateTransaction(
    {
      transactionId: transaction.id,
      messenger,
      note: 'Add source hash from Snap source transaction',
    },
    (tx) => {
      tx.metamaskPay ??= {};
      tx.metamaskPay.sourceHash = transactionId;
    },
  );

  const isConfirmed = await waitForSnapTransactionConfirmed({
    messenger,
    source,
    transactionId,
  });

  log('Snap source transaction settled', { isConfirmed, transactionId });
}

/**
 * Get the source address of a non-EVM quote request, used as the quote sender
 * and refund address.
 *
 * @param messenger - Controller messenger.
 * @param quoteRequest - Non-EVM quote request.
 * @returns The source address.
 */
export function getServerSnapSender(
  messenger: TransactionPayControllerMessenger,
  quoteRequest: QuoteRequest,
): string {
  return getSnapSource(messenger, quoteRequest).address;
}

function isNativeSource(quote: TransactionPayQuote<ServerQuote>): boolean {
  return quote.request.sourceAssetId === quote.original.snap?.nativeAssetId;
}

function getMaxAmountRaw(
  quote: TransactionPayQuote<ServerQuote>,
): string | undefined {
  const { feeRaw, reserveRaw } = getSnapQuote(quote);

  const amount = new BigNumber(quote.request.sourceBalanceRaw)
    .minus(feeRaw)
    .minus(reserveRaw);

  return amount.gt(0) ? amount.toFixed(0) : undefined;
}

function isHigherFee(
  quote: TransactionPayQuote<ServerQuote>,
  previousQuote: TransactionPayQuote<ServerQuote>,
): boolean {
  return new BigNumber(getSnapQuote(quote).feeRaw).gt(
    getSnapQuote(previousQuote).feeRaw,
  );
}

function getSnapQuote(
  quote: TransactionPayQuote<ServerQuote>,
): ServerSnapQuote {
  return quote.original.snap as ServerSnapQuote;
}

function getSnapTransactionStep(
  steps: ServerQuote['steps'],
): ServerSnapTransactionStep {
  const snapSteps = steps.filter(
    (step): step is ServerSnapTransactionStep =>
      step.type === 'snapTransaction',
  );

  if (snapSteps.length !== 1 || snapSteps.length !== steps.length) {
    throw new Error('Server quote must have a single Snap transaction step');
  }

  return snapSteps[0];
}

function getShortfallDetail(
  messenger: TransactionPayControllerMessenger,
  quote: TransactionPayQuote<ServerQuote>,
): string[] {
  const { request, sourceAmount } = quote;
  const { feeRaw, nativeAssetId, reserveRaw } = getSnapQuote(quote);
  const isNative = isNativeSource(quote);
  const reserve = new BigNumber(feeRaw).plus(reserveRaw);

  const requiredSource = isNative
    ? reserve.plus(sourceAmount.raw)
    : new BigNumber(sourceAmount.raw);

  const sourceShortfall = BigNumber.maximum(
    requiredSource.minus(request.sourceBalanceRaw),
    0,
  );

  const nativeShortfall = isNative
    ? new BigNumber(0)
    : BigNumber.maximum(
        reserve.minus(
          getAssetBalance(
            messenger,
            getSnapSource(messenger, request).accountId,
            nativeAssetId,
          ),
        ),
        0,
      );

  if (sourceShortfall.isZero() && nativeShortfall.isZero()) {
    return [];
  }

  const toHuman = (assetId: CaipAssetType, raw: BigNumber.Value): string => {
    const info = getAssetInfo(messenger, assetId);

    return info
      ? `${new BigNumber(raw).shiftedBy(-info.decimals).toFixed()} ${info.symbol}`
      : new BigNumber(raw).toFixed();
  };

  return [
    `Network fee: ${toHuman(nativeAssetId, feeRaw)}`,
    `Reserve: ${toHuman(nativeAssetId, reserveRaw)}`,
    ...(nativeShortfall.gt(0)
      ? [`Missing native: ${toHuman(nativeAssetId, nativeShortfall)}`]
      : []),
    ...(sourceShortfall.gt(0)
      ? [`Missing source: ${toHuman(request.sourceAssetId, sourceShortfall)}`]
      : []),
  ];
}

function getNativeAmount(
  messenger: TransactionPayControllerMessenger,
  assetId: CaipAssetType,
  raw: string,
): Amount {
  const fiatRates = getAssetFiatRate(messenger, assetId);
  const decimals = getAssetInfo(messenger, assetId)?.decimals;

  if (!fiatRates || decimals === undefined) {
    throw new Error('Native fiat rate not found');
  }

  const human = new BigNumber(raw).shiftedBy(-decimals);

  return {
    fiat: human.multipliedBy(fiatRates.fiatRate).toString(10),
    human: human.toString(10),
    raw,
    usd: human.multipliedBy(fiatRates.usdRate).toString(10),
  };
}
