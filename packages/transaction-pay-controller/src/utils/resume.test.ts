import { TransactionStatus } from '@metamask/transaction-controller';
import type {
  TransactionControllerFailTransactionAction,
  TransactionMeta,
} from '@metamask/transaction-controller';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockedFunction } from 'vitest';

import { getMessengerMock } from '../../tests/messenger-mock.js';
import type { TransactionPayControllerMessenger } from '../types.js';
import { failUnpublishedTransactions } from './resume.js';

const ERROR_MESSAGE_MOCK = 'Not published before restart';
const PARENT_ID_MOCK = 'parent-id';

/**
 * Build a child transaction.
 *
 * @param id - Child transaction ID.
 * @param status - Child transaction status.
 * @returns The child transaction.
 */
function buildChild(id: string, status: TransactionStatus): TransactionMeta {
  return { id, status } as TransactionMeta;
}

describe('failUnpublishedTransactions', () => {
  const {
    failTransactionMock: failTransactionMockUntyped,
    messenger: messengerUntyped,
  } = getMessengerMock();

  const failTransactionMock: MockedFunction<
    TransactionControllerFailTransactionAction['handler']
  > = failTransactionMockUntyped;
  const messenger: TransactionPayControllerMessenger = messengerUntyped;

  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('fails approved and signed children and returns true', () => {
    const result = failUnpublishedTransactions(
      PARENT_ID_MOCK,
      [
        buildChild('approved-1', TransactionStatus.approved),
        buildChild('signed-1', TransactionStatus.signed),
        buildChild('submitted-1', TransactionStatus.submitted),
        buildChild('confirmed-1', TransactionStatus.confirmed),
      ],
      messenger,
      ERROR_MESSAGE_MOCK,
    );

    expect(result).toBe(true);
    expect(failTransactionMock).toHaveBeenCalledTimes(2);
    expect(failTransactionMock).toHaveBeenCalledWith(
      'approved-1',
      new Error(ERROR_MESSAGE_MOCK),
    );
    expect(failTransactionMock).toHaveBeenCalledWith(
      'signed-1',
      new Error(ERROR_MESSAGE_MOCK),
    );
  });

  it('returns false when every child was published', () => {
    const result = failUnpublishedTransactions(
      PARENT_ID_MOCK,
      [
        buildChild('submitted-1', TransactionStatus.submitted),
        buildChild('confirmed-1', TransactionStatus.confirmed),
      ],
      messenger,
      ERROR_MESSAGE_MOCK,
    );

    expect(result).toBe(false);
    expect(failTransactionMock).not.toHaveBeenCalled();
  });
});
