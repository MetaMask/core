import type { TransactionMeta } from '@metamask/transaction-controller';
import type { Hex } from '@metamask/utils';
import { createModuleLogger } from '@metamask/utils';

import { projectLogger } from '../../logger.js';
import type {
  PayStrategyResumeRequest,
  TransactionPayControllerMessenger,
} from '../../types.js';
import { failUnpublishedTransactions } from '../../utils/resume.js';
import {
  getTransaction,
  updateTransaction,
  waitForTransactionConfirmed,
} from '../../utils/transaction.js';
import {
  markIntentComplete,
  MISSING_TARGET_HASH,
  throwIfNotConfirmed,
  waitForServerCompletion,
} from './server-submit.js';

const log = createModuleLogger(projectLogger, 'server-strategy');

/**
 * Resume a server request after a restart, using the request persisted on the
 * transaction when it was submitted.
 *
 * Waits for the source transactions published before the restart, so the
 * status request has the source hash and logs, then polls until the request
 * settles. A required second leg is not submitted on resume.
 *
 * @param request - Resume request.
 * @returns An object containing the final transaction hash.
 */
export async function resumeServerQuote(
  request: PayStrategyResumeRequest,
): Promise<{ transactionHash?: Hex }> {
  const { messenger, transaction } = request;
  const { provider, requestId } = transaction.metamaskPay ?? {};

  if (!provider || !requestId) {
    throw new Error('Missing server request');
  }

  log('Resuming server request', { id: transaction.id, provider, requestId });

  await waitForSourceTransactions(transaction, messenger);

  const completion = await waitForServerCompletion(
    { id: requestId, provider },
    messenger,
    transaction.id,
  );

  log('Resumed server request completed', completion);

  throwIfNotConfirmed(completion);

  markIntentComplete(transaction.id, messenger);

  return { transactionHash: completion.targetHash ?? MISSING_TARGET_HASH };
}

/**
 * Wait for the source transactions submitted before a restart, and persist
 * the source hash so the status request can include its logs.
 *
 * Fails, and throws for, any source transaction that was never published,
 * since nothing publishes it after a restart.
 *
 * @param transaction - Parent transaction being resumed.
 * @param messenger - Controller messenger.
 */
async function waitForSourceTransactions(
  transaction: TransactionMeta,
  messenger: TransactionPayControllerMessenger,
): Promise<void> {
  const children = (transaction.requiredTransactionIds ?? [])
    .map((id) => getTransaction(id, messenger))
    .filter((child): child is TransactionMeta => Boolean(child));

  if (!children.length) {
    return;
  }

  const hasUnpublished = failUnpublishedTransactions(
    transaction.id,
    children,
    messenger,
    'Source transaction not published before restart',
  );

  if (hasUnpublished) {
    throw new Error('Source transaction not published before restart');
  }

  log('Waiting for source transactions', {
    id: transaction.id,
    transactionIds: children.map((child) => child.id),
  });

  await Promise.all(
    children.map((child) => waitForTransactionConfirmed(child.id, messenger)),
  );

  const sourceHash = getTransaction(children.at(-1)?.id as string, messenger)
    ?.hash as Hex | undefined;

  if (sourceHash && !transaction.metamaskPay?.sourceHash) {
    updateTransaction(
      {
        transactionId: transaction.id,
        messenger,
        note: 'Add source hash from resumed server transaction',
      },
      (tx) => {
        tx.metamaskPay ??= {};
        tx.metamaskPay.sourceHash = sourceHash;
      },
    );
  }
}
