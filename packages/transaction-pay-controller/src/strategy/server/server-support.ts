import type { TransactionMeta } from '@metamask/transaction-controller';
import {
  hasTransactionType,
  TransactionType,
} from '@metamask/transaction-controller';

import type { PayStrategyGetQuotesRequest } from '../../types.js';
import {
  getQuoteIsHyperliquidSource,
  getQuoteSourceAmount,
  getQuoteSourceAssetId,
  getQuoteTarget,
} from '../../utils/quote-request.js';
import { isPerpsBalanceAsset } from '../../utils/token.js';
import { isTrueExactOutputSupported } from '../../utils/trade-type.js';

/**
 * Parent transaction types enabled for the server strategy by default.
 *
 * Intentionally empty so that turning on `confirmations_pay_server.enabled` alone
 * never diverts live traffic away from the relay strategy. Flows are opted in
 * one at a time via the `confirmations_pay_server.enabledTransactionTypes`
 * remote feature flag, which lets a single flow be validated in isolation before the
 * next one is added.
 */
export const DEFAULT_SERVER_ENABLED_TRANSACTION_TYPES: TransactionType[] = [];

/** Why the server strategy declined to handle a request. */
export enum ServerUnsupportedReason {
  /** The parent transaction type is not in the remote-flag allowlist. */
  DisabledTransactionType = 'disabledTransactionType',

  /**
   * A true exact output was requested together with the maximum amount or a
   * non-atomic execution.
   */
  UnsupportedTrueExactOutput = 'unsupportedTrueExactOutput',
}

/**
 * Determine whether the server strategy can handle a transaction.
 *
 * Flows are gated by a remote-flag allowlist of transaction types, so they can
 * be rolled out and rolled back one at a time. A transaction can carry several
 * types across its nested transactions, so the allowlist is matched against the
 * transaction and its nested transactions.
 *
 * True exact output requests are also declined with a maximum amount or a
 * non-atomic execution, see {@link isTrueExactOutputSupported}.
 *
 * @param options - Options bag.
 * @param options.enabledTransactionTypes - Transaction types opted in via
 * remote feature flag.
 * @param options.request - Strategy quote request, if any.
 * @param options.transaction - Metadata of the original target transaction.
 * @returns The reason the transaction is unsupported, or `undefined` if it is
 * supported.
 */
export function getServerUnsupportedReason({
  enabledTransactionTypes,
  request,
  transaction,
}: {
  enabledTransactionTypes: TransactionType[];
  request?: PayStrategyGetQuotesRequest;
  transaction?: TransactionMeta;
}): ServerUnsupportedReason | undefined {
  if (request && !isTrueExactOutputSupported(request)) {
    return ServerUnsupportedReason.UnsupportedTrueExactOutput;
  }

  if (hasTransactionType(transaction, enabledTransactionTypes)) {
    return undefined;
  }

  if (isPerpsAccountTransfer({ request, transaction })) {
    return undefined;
  }

  return ServerUnsupportedReason.DisabledTransactionType;
}

/**
 * Whether a Perps deposit or withdraw moves funds between the Perps accounts,
 * such as Hyperliquid to Lighter: a withdraw to a Perps balance, or a deposit
 * paid from one. Only the server strategy can quote a Perps balance, so these
 * transfers are supported without the allowlist. Other Perps deposits and
 * withdraws still need it.
 *
 * @param options - Options bag.
 * @param options.request - Strategy quote request, if any.
 * @param options.transaction - Metadata of the original target transaction.
 * @returns Whether the quote moves funds between Perps balances.
 */
function isPerpsAccountTransfer({
  request,
  transaction,
}: {
  request?: PayStrategyGetQuotesRequest;
  transaction?: TransactionMeta;
}): boolean {
  if (!request || !getQuoteSourceAmount(request)) {
    return false;
  }

  const { isPostQuote } = request.transactionData;

  if (hasTransactionType(transaction, [TransactionType.perpsWithdraw])) {
    return (
      isPostQuote === true &&
      isPerpsBalanceAsset(getQuoteTarget(request).targetAssetIdOverride)
    );
  }

  if (hasTransactionType(transaction, [TransactionType.perpsDeposit])) {
    return (
      !isPostQuote &&
      (isPerpsBalanceAsset(getQuoteSourceAssetId(request)) ||
        getQuoteIsHyperliquidSource(request) === true)
    );
  }

  return false;
}
