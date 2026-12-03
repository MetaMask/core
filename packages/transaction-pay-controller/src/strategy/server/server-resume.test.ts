import { TransactionStatus } from '@metamask/transaction-controller';
import type {
  TransactionControllerGetStateAction,
  TransactionControllerState,
  TransactionMeta,
} from '@metamask/transaction-controller';
import type { Hex } from '@metamask/utils';
import { cloneDeep } from 'lodash-es';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockedFunction } from 'vitest';

import { getMessengerMock } from '../../../tests/messenger-mock.js';
import { getServerPollingInterval } from '../../utils/feature-flags.js';
import {
  getTransaction,
  updateTransaction,
  waitForTransactionConfirmed,
} from '../../utils/transaction.js';
import { getServerStatus } from './server-api.js';
import { resumeServerQuote } from './server-resume.js';
import { ServerStatus } from './types.js';

vi.mock(import('../../utils/feature-flags.js'));
vi.mock(import('../../utils/provider.js'), async (importOriginal) => ({
  ...(await importOriginal()),
  rpcRequest: vi.fn(),
}));
vi.mock(import('../../utils/transaction.js'), async (importOriginal) => ({
  ...(await importOriginal()),
  getTransaction: vi.fn(),
  updateTransaction: vi.fn(),
  waitForTransactionConfirmed: vi.fn(),
}));
vi.mock(import('./server-api.js'), async (importOriginal) => ({
  ...(await importOriginal()),
  getServerStatus: vi.fn(),
}));

const TARGET_HASH_MOCK = '0xtarget' as Hex;
const SOURCE_HASH_MOCK = '0xsource' as Hex;

const TRANSACTION_META_MOCK = {
  chainId: '0x1',
  id: 'original-transaction-id',
  networkClientId: 'mainnet',
  status: TransactionStatus.unapproved,
  time: 12345,
  txParams: {
    from: '0x1111111111111111111111111111111111111111',
    nonce: '0x7',
    to: '0x3333333333333333333333333333333333333333',
    value: '0x0',
  },
} as TransactionMeta;

describe('resumeServerQuote', () => {
  const {
    failTransactionMock,
    getTransactionControllerStateMock: transactionControllerStateMock,
    messenger,
  } = getMessengerMock();

  const getTransactionControllerStateMock: MockedFunction<
    TransactionControllerGetStateAction['handler']
  > = transactionControllerStateMock;

  const getServerPollingIntervalMock = vi.mocked(getServerPollingInterval);
  const getServerStatusMock = vi.mocked(getServerStatus);
  const updateTransactionMock = vi.mocked(updateTransaction);
  const getTransactionMock = vi.mocked(getTransaction);
  const waitForTransactionConfirmedMock = vi.mocked(
    waitForTransactionConfirmed,
  );

  let children: TransactionMeta[];
  let resumeTransaction: TransactionMeta;

  /**
   * Build a child transaction of the resumed transaction.
   *
   * @param id - Child transaction ID.
   * @param status - Child transaction status.
   * @param hash - Child transaction hash.
   * @returns The child transaction.
   */
  function buildChild(
    id: string,
    status: TransactionStatus,
    hash?: Hex,
  ): TransactionMeta {
    return { hash, id, status } as TransactionMeta;
  }

  let currentTransaction: TransactionMeta;

  beforeEach(() => {
    vi.resetAllMocks();

    children = [];
    currentTransaction = cloneDeep(TRANSACTION_META_MOCK);

    getServerPollingIntervalMock.mockReturnValue(0);
    getServerStatusMock.mockResolvedValue({
      status: ServerStatus.Confirmed,
      targetHash: TARGET_HASH_MOCK,
    });
    getTransactionControllerStateMock.mockReturnValue({
      transactions: [],
    } as unknown as TransactionControllerState);
    updateTransactionMock.mockImplementation((_options, updater) => {
      updater(currentTransaction);
    });

    resumeTransaction = {
      ...cloneDeep(TRANSACTION_META_MOCK),
      metamaskPay: { provider: 'm0', requestId: 'resume-id' },
      status: TransactionStatus.approved,
      submittedTime: 1000,
    };

    getTransactionMock.mockImplementation(
      (id) =>
        children.find((child) => child.id === id) ??
        (id === resumeTransaction.id ? resumeTransaction : undefined),
    );
    waitForTransactionConfirmedMock.mockResolvedValue();
  });

  it.each([
    ['no pay metadata', undefined],
    ['no request ID', { provider: 'm0' }],
  ])('throws when there is %s', async (_, metamaskPay) => {
    await expect(
      resumeServerQuote({
        messenger,
        transaction: { ...resumeTransaction, metamaskPay },
      }),
    ).rejects.toThrow('Missing server request');

    expect(getServerStatusMock).not.toHaveBeenCalled();
  });

  it('polls the persisted request with elapsed time from the submitted time', async () => {
    const dateNowMock = vi.spyOn(Date, 'now').mockReturnValue(61000);

    await resumeServerQuote({ messenger, transaction: resumeTransaction });

    expect(getServerStatusMock).toHaveBeenCalledWith(messenger, {
      elapsedMs: 60000,
      hash: undefined,
      id: 'resume-id',
      logs: undefined,
      provider: 'm0',
    });

    dateNowMock.mockRestore();
  });

  it('returns the target hash and marks the intent complete', async () => {
    const result = await resumeServerQuote({
      messenger,
      transaction: resumeTransaction,
    });

    expect(result).toStrictEqual({ transactionHash: TARGET_HASH_MOCK });
    expect(currentTransaction.isIntentComplete).toBe(true);
  });

  it('returns a placeholder hash when no target hash is reported', async () => {
    getServerStatusMock.mockResolvedValue({ status: ServerStatus.Confirmed });

    const result = await resumeServerQuote({
      messenger,
      transaction: resumeTransaction,
    });

    expect(result).toStrictEqual({ transactionHash: '0x' });
  });

  it.each([
    [ServerStatus.Failed, 'Server intent failed'],
    [ServerStatus.Refunded, 'Server intent refunded'],
    [ServerStatus.Timeout, 'Server intent timed out'],
  ])('throws when the intent is %s', async (status, message) => {
    getServerStatusMock.mockResolvedValue({ status });

    await expect(
      resumeServerQuote({ messenger, transaction: resumeTransaction }),
    ).rejects.toThrow(message);

    expect(currentTransaction.isIntentComplete).toBeUndefined();
  });

  describe('source transactions', () => {
    beforeEach(() => {
      resumeTransaction.requiredTransactionIds = ['source-1', 'source-2'];
    });

    it('waits for published source transactions before polling', async () => {
      children = [
        buildChild('source-1', TransactionStatus.confirmed, '0xsource1'),
        buildChild('source-2', TransactionStatus.submitted, SOURCE_HASH_MOCK),
      ];

      waitForTransactionConfirmedMock.mockImplementation(async () => {
        expect(getServerStatusMock).not.toHaveBeenCalled();
      });

      await resumeServerQuote({ messenger, transaction: resumeTransaction });

      expect(waitForTransactionConfirmedMock).toHaveBeenCalledWith(
        'source-1',
        messenger,
      );
      expect(waitForTransactionConfirmedMock).toHaveBeenCalledWith(
        'source-2',
        messenger,
      );
      expect(getServerStatusMock).toHaveBeenCalled();
    });

    it('persists the hash of the last source transaction', async () => {
      children = [
        buildChild('source-1', TransactionStatus.confirmed, '0xsource1'),
        buildChild('source-2', TransactionStatus.confirmed, SOURCE_HASH_MOCK),
      ];

      await resumeServerQuote({ messenger, transaction: resumeTransaction });

      expect(currentTransaction.metamaskPay?.sourceHash).toBe(SOURCE_HASH_MOCK);
    });

    it('does not replace a persisted source hash', async () => {
      resumeTransaction.metamaskPay = {
        ...resumeTransaction.metamaskPay,
        sourceHash: '0xexisting',
      };

      children = [
        buildChild('source-1', TransactionStatus.confirmed, '0xsource1'),
        buildChild('source-2', TransactionStatus.confirmed, SOURCE_HASH_MOCK),
      ];

      await resumeServerQuote({ messenger, transaction: resumeTransaction });

      expect(updateTransactionMock).not.toHaveBeenCalledWith(
        expect.objectContaining({
          note: 'Add source hash from resumed server transaction',
        }),
        expect.any(Function),
      );
    });

    it.each([TransactionStatus.approved, TransactionStatus.signed])(
      'fails a %s source transaction and throws',
      async (status) => {
        children = [
          buildChild('source-1', TransactionStatus.confirmed, '0xsource1'),
          buildChild('source-2', status),
        ];

        await expect(
          resumeServerQuote({ messenger, transaction: resumeTransaction }),
        ).rejects.toThrow('Source transaction not published before restart');

        expect(failTransactionMock).toHaveBeenCalledTimes(1);
        expect(failTransactionMock).toHaveBeenCalledWith(
          'source-2',
          new Error('Source transaction not published before restart'),
        );
        expect(getServerStatusMock).not.toHaveBeenCalled();
      },
    );

    it('throws when a source transaction fails', async () => {
      children = [
        buildChild('source-1', TransactionStatus.submitted, '0xsource1'),
      ];

      waitForTransactionConfirmedMock.mockRejectedValue(
        new Error('Transaction failed'),
      );

      await expect(
        resumeServerQuote({ messenger, transaction: resumeTransaction }),
      ).rejects.toThrow('Transaction failed');

      expect(getServerStatusMock).not.toHaveBeenCalled();
    });
  });
});
