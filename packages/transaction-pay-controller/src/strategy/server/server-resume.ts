import type { Hex } from '@metamask/byte-utils';
import { TransactionStatus } from '@metamask/transaction-controller';
import type {
  MetamaskPayMetadata,
  TransactionMeta,
} from '@metamask/transaction-controller';
import { createModuleLogger } from '@metamask/utils';

import { projectLogger } from '../../logger.js';
import type {
  PayStrategyResumeRequest,
  TransactionPayControllerMessenger,
} from '../../types.js';
import { waitForKeyringUnlock } from '../../utils/keyring.js';
import { getRequiredTokenAddress } from '../../utils/required-tokens.js';
import { failUnpublishedTransactions } from '../../utils/resume.js';
import { getTokenInfo } from '../../utils/token.js';
import {
  getTransaction,
  updateTransaction,
  waitForTransactionConfirmed,
} from '../../utils/transaction.js';
import type { SecondLeg } from './server-submit.js';
import {
  getPaymentOverrideTransactionData,
  markIntentComplete,
  MISSING_TARGET_HASH,
  submitServerSecondLeg,
  throwIfNotConfirmed,
  waitForServerCompletion,
} from './server-submit.js';

const log = createModuleLogger(projectLogger, 'server-strategy');

/**
 * Resume a server request after a restart, using the request persisted on the
 * transaction when it was submitted.
 *
 * Works out where the flow stopped from existing state:
 * 1. If the second leg was already published, wait for it rather than
 * submitting it again.
 * 2. Otherwise wait for the source transactions, so the status request has
 * the source hash and logs, then poll until the request settles.
 * 3. Submit the second leg, if the quote required one.
 *
 * @param request - Resume request.
 * @returns An object containing the final transaction hash.
 */
export async function resumeServerQuote(
  request: PayStrategyResumeRequest,
): Promise<{ transactionHash?: Hex }> {
  const { messenger, transaction } = request;
  const { metamaskPay } = transaction;

  if (!metamaskPay?.provider || !metamaskPay.requestId) {
    throw new Error('Missing server request');
  }

  const {
    isPostQuote,
    provider,
    requestId,
    requiresSecondLeg,
    secondLegTransactionId,
  } = metamaskPay;

  log('Resuming server request', {
    id: transaction.id,
    provider,
    requestId,
    requiresSecondLeg,
  });

  const publishedSecondLegHash = requiresSecondLeg
    ? await waitForPublishedSecondLeg(
        transaction,
        secondLegTransactionId,
        messenger,
      )
    : undefined;

  if (publishedSecondLegHash) {
    markIntentComplete(transaction.id, messenger);
    return { transactionHash: publishedSecondLegHash };
  }

  await waitForSourceTransactions(
    transaction,
    secondLegTransactionId,
    messenger,
  );

  const completion = await waitForServerCompletion(
    { id: requestId, provider },
    messenger,
    transaction.id,
  );

  log('Resumed server request completed', completion);

  throwIfNotConfirmed(completion);

  const targetHash = completion.targetHash ?? MISSING_TARGET_HASH;

  let secondLegHash: Hex | undefined;

  if (requiresSecondLeg) {
    // Polling can take minutes, during which the wallet may have been locked.
    await waitForKeyringUnlock(messenger);

    const latestTransaction =
      getTransaction(transaction.id, messenger) ?? transaction;

    secondLegHash = await submitServerSecondLeg({
      isPostQuote: Boolean(isPostQuote),
      messenger,
      secondLeg: await getResumedSecondLeg(
        latestTransaction,
        metamaskPay,
        messenger,
      ),
      targetHash,
      transaction: latestTransaction,
    });
  }

  markIntentComplete(transaction.id, messenger);

  return { transactionHash: secondLegHash ?? targetHash };
}

/**
 * Rebuild the second leg of a resumed transaction, as the quote is not
 * persisted.
 *
 * A post-quote second leg settles in the selected destination token, which
 * `metamaskPay` stores as the payment token, on the account returned by the
 * payment override. Otherwise the second leg re-runs the transaction's own
 * calls, so it settles in the required token on the transaction's account.
 *
 * @param transaction - Parent transaction being resumed.
 * @param metamaskPay - Persisted pay metadata of the resumed transaction.
 * @param messenger - Controller messenger.
 * @returns The second leg.
 */
async function getResumedSecondLeg(
  transaction: TransactionMeta,
  metamaskPay: MetamaskPayMetadata,
  messenger: TransactionPayControllerMessenger,
): Promise<SecondLeg> {
  const { chainId, isPostQuote, tokenAddress } = metamaskPay;

  if (!isPostQuote) {
    const requiredTokenAddress = getRequiredTokenAddress(transaction);

    if (!requiredTokenAddress) {
      throw new Error('Missing second leg token');
    }

    return {
      chainId: transaction.chainId,
      from: transaction.txParams.from as Hex,
      tokenAddress: requiredTokenAddress,
    };
  }

  if (!chainId || !tokenAddress) {
    throw new Error('Missing second leg token');
  }

  const decimals = getTokenInfo(messenger, tokenAddress, chainId)?.decimals;

  if (decimals === undefined) {
    throw new Error('Missing second leg token decimals');
  }

  const { recipient } = await messenger.call(
    'TransactionPayController:getPaymentOverrideData',
    {
      amount: '0',
      transaction,
      transactionData: getPaymentOverrideTransactionData(
        transaction,
        messenger,
      ),
    },
  );

  if (!recipient) {
    throw new Error('Missing post-quote payment override recipient');
  }

  return { chainId, decimals, from: recipient, tokenAddress };
}

/**
 * Wait for a second leg published before a restart.
 *
 * Fails any second-leg transaction that was never published, since nothing
 * publishes it after a restart.
 *
 * @param transaction - Parent transaction being resumed.
 * @param secondLegTransactionId - ID of the recorded second leg transaction.
 * @param messenger - Controller messenger.
 * @returns The hash of the confirmed second leg, or undefined if it was never
 * published.
 */
async function waitForPublishedSecondLeg(
  transaction: TransactionMeta,
  secondLegTransactionId: string | undefined,
  messenger: TransactionPayControllerMessenger,
): Promise<Hex | undefined> {
  const [child] = getChildTransactions(
    secondLegTransactionId ? [secondLegTransactionId] : [],
    messenger,
  );

  if (!child) {
    return undefined;
  }

  failUnpublishedTransactions(
    transaction.id,
    [child],
    messenger,
    'Second leg not published before restart',
  );

  if (
    ![TransactionStatus.confirmed, TransactionStatus.submitted].includes(
      child.status,
    )
  ) {
    return undefined;
  }

  log('Waiting for published second leg', {
    id: transaction.id,
    secondLegTransactionId: child.id,
  });

  await waitForTransactionConfirmed(child.id, messenger);

  return getTransaction(child.id, messenger)?.hash as Hex | undefined;
}

/**
 * Wait for the source transactions submitted before a restart, and persist
 * the source hash so the status request can include its logs.
 *
 * Fails, and throws for, any source transaction that was never published,
 * since nothing publishes it after a restart.
 *
 * @param transaction - Parent transaction being resumed.
 * @param secondLegTransactionId - ID of the recorded second leg transaction.
 * @param messenger - Controller messenger.
 */
async function waitForSourceTransactions(
  transaction: TransactionMeta,
  secondLegTransactionId: string | undefined,
  messenger: TransactionPayControllerMessenger,
): Promise<void> {
  const sourceIds = (transaction.requiredTransactionIds ?? []).filter(
    (id) => id !== secondLegTransactionId,
  );

  const children = getChildTransactions(sourceIds, messenger);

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

/**
 * Get the child transactions with the given IDs that still exist.
 *
 * @param transactionIds - Child transaction IDs.
 * @param messenger - Controller messenger.
 * @returns The child transactions.
 */
function getChildTransactions(
  transactionIds: string[],
  messenger: TransactionPayControllerMessenger,
): TransactionMeta[] {
  return transactionIds
    .map((id) => getTransaction(id, messenger))
    .filter((child): child is TransactionMeta => Boolean(child));
}
