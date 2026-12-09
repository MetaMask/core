import { TransactionStatus } from '@metamask/transaction-controller';
import type { TransactionMeta } from '@metamask/transaction-controller';
import { createModuleLogger } from '@metamask/utils';

import { projectLogger } from '../logger.js';
import type { TransactionPayControllerMessenger } from '../types.js';

const log = createModuleLogger(projectLogger, 'resume');

/**
 * Fail every child transaction that was never published, since nothing
 * publishes it after a restart.
 *
 * @param parentId - Parent transaction ID, for logging.
 * @param children - Child transactions.
 * @param messenger - Controller messenger.
 * @param message - Error message to fail them with.
 * @returns True if any child was unpublished.
 */
export function failUnpublishedTransactions(
  parentId: string,
  children: TransactionMeta[],
  messenger: TransactionPayControllerMessenger,
  message: string,
): boolean {
  const unpublished = children.filter((child) =>
    [TransactionStatus.approved, TransactionStatus.signed].includes(
      child.status,
    ),
  );

  for (const child of unpublished) {
    log('Failing unpublished transaction', {
      childId: child.id,
      parentId,
      status: child.status,
    });

    messenger.call(
      'TransactionController:failTransaction',
      child.id,
      new Error(message),
    );
  }

  return unpublished.length > 0;
}
