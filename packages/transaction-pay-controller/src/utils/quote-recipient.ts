import type { TransactionMeta } from '@metamask/transaction-controller';
import type { Hex } from '@metamask/utils';

import type { TransactionPayControllerMessenger } from '../types.js';
import { getPostQuotePaymentOverrideData } from './post-quote-payment-override.js';

/**
 * Resolve the quote recipient used by both Relay and Server.
 *
 * Non-atomic execution must be funded on its execution account. Ordinary
 * post-quote withdrawals pay the selected receiving account in
 * `accountOverride`, falling back to `from`.
 * Deposits default to the original transaction's execution account.
 *
 * @param options - Recipient resolution options.
 * @param options.accountOverride - EVM account receiving post-quote output.
 * @param options.atomic - Whether the quote is executed atomically.
 * @param options.from - Account sending the quote.
 * @param options.isPostQuote - Whether this is a post-quote flow.
 * @param options.messenger - Controller messenger.
 * @param options.recipient - Explicit payout recipient, if any.
 * @param options.transaction - Original transaction metadata.
 * @returns The recipient to use for the quote body.
 */
export async function resolveQuoteRecipient({
  accountOverride,
  atomic,
  from,
  isPostQuote,
  messenger,
  recipient,
  transaction,
}: {
  accountOverride?: Hex;
  atomic?: boolean;
  from: Hex;
  isPostQuote?: boolean;
  messenger: TransactionPayControllerMessenger;
  recipient?: Hex;
  transaction: TransactionMeta;
}): Promise<Hex> {
  const executionAccount = transaction.txParams.from as Hex;

  if (atomic === false && isPostQuote) {
    // The client identifies the account executing target-side override calls.
    const overrideData = await getPostQuotePaymentOverrideData({
      messenger,
      transaction,
    });

    return overrideData.recipient;
  }

  if (atomic === false) {
    // Fund the original execution account before submitting its second leg.
    return executionAccount;
  }

  if (recipient) {
    // Preserve an explicit payout recipient once second-leg funding is handled.
    return recipient;
  }

  if (isPostQuote) {
    // Ordinary withdrawals pay the selected receiving account, which can differ
    // from the account executing the source withdrawal.
    return accountOverride ?? from;
  }

  // Deposits default to the execution account, which can differ from the payer.
  return executionAccount;
}
