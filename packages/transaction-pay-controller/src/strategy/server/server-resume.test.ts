import type { Hex } from '@metamask/byte-utils';
import { TransactionStatus } from '@metamask/transaction-controller';
import type {
  TransactionControllerGetStateAction,
  TransactionControllerState,
  TransactionMeta,
} from '@metamask/transaction-controller';
import { cloneDeep } from 'lodash-es';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockedFunction } from 'vitest';

import { getMessengerMock } from '../../../tests/messenger-mock.js';
import { PaymentOverride } from '../../constants.js';
import type { TransactionPayControllerGetPaymentOverrideDataAction } from '../../TransactionPayController-method-action-types.js';
import type { TransactionPayControllerGetStateAction } from '../../types.js';
import { getServerPollingInterval } from '../../utils/feature-flags.js';
import { waitForKeyringUnlock } from '../../utils/keyring.js';
import { submitSecondLeg } from '../../utils/second-leg.js';
import { getTokenInfo } from '../../utils/token.js';
import {
  getTransaction,
  updateTransaction,
  waitForTransactionConfirmed,
} from '../../utils/transaction.js';
import { getServerStatus } from './server-api.js';
import { resumeServerQuote } from './server-resume.js';
import { ServerStatus } from './types.js';

vi.mock(import('../../utils/feature-flags.js'));
vi.mock(import('../../utils/keyring.js'));
vi.mock(import('../../utils/provider.js'), async (importOriginal) => ({
  ...(await importOriginal()),
  rpcRequest: vi.fn(),
}));
vi.mock(import('../../utils/second-leg.js'));
vi.mock(import('../../utils/token.js'), async (importOriginal) => ({
  ...(await importOriginal()),
  getTokenInfo: vi.fn(),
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
const ORIGINAL_FROM_MOCK = '0x1111111111111111111111111111111111111111' as Hex;
const TARGET_TOKEN_ADDRESS_MOCK =
  '0x6666666666666666666666666666666666666666' as Hex;
const SECOND_LEG_HASH_MOCK = '0xsecondleg' as Hex;
const MONEY_ACCOUNT_MOCK = '0x7777777777777777777777777777777777777777' as Hex;

const TRANSACTION_META_MOCK = {
  chainId: '0x1',
  id: 'original-transaction-id',
  networkClientId: 'mainnet',
  status: TransactionStatus.unapproved,
  time: 12345,
  txParams: {
    from: ORIGINAL_FROM_MOCK,
    nonce: '0x7',
    to: '0x3333333333333333333333333333333333333333',
    value: '0x0',
  },
} as TransactionMeta;

describe('resumeServerQuote', () => {
  const {
    failTransactionMock,
    getControllerStateMock: controllerStateMock,
    getPaymentOverrideDataMock: paymentOverrideDataMock,
    getTransactionControllerStateMock: transactionControllerStateMock,
    messenger,
  } = getMessengerMock();

  const getControllerStateMock: MockedFunction<
    TransactionPayControllerGetStateAction['handler']
  > = controllerStateMock;

  const getPaymentOverrideDataMock: MockedFunction<
    TransactionPayControllerGetPaymentOverrideDataAction['handler']
  > = paymentOverrideDataMock;

  const getTransactionControllerStateMock: MockedFunction<
    TransactionControllerGetStateAction['handler']
  > = transactionControllerStateMock;

  const getServerPollingIntervalMock = vi.mocked(getServerPollingInterval);
  const getServerStatusMock = vi.mocked(getServerStatus);
  const updateTransactionMock = vi.mocked(updateTransaction);
  const getTokenInfoMock = vi.mocked(getTokenInfo);
  const getTransactionMock = vi.mocked(getTransaction);
  const submitSecondLegMock = vi.mocked(submitSecondLeg);
  const waitForKeyringUnlockMock = vi.mocked(waitForKeyringUnlock);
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
    submitSecondLegMock.mockResolvedValue({
      transactionHash: SECOND_LEG_HASH_MOCK,
    });
    waitForKeyringUnlockMock.mockResolvedValue();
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

  describe('second leg', () => {
    beforeEach(() => {
      resumeTransaction.metamaskPay = {
        ...resumeTransaction.metamaskPay,
        requiresSecondLeg: true,
      };
      resumeTransaction.requiredAssets = [
        {
          address: TARGET_TOKEN_ADDRESS_MOCK,
          amount: '0x1',
          standard: 'erc20',
        },
      ];
    });

    it('submits the second leg from the transaction account after the request settles', async () => {
      const result = await resumeServerQuote({
        messenger,
        transaction: resumeTransaction,
      });

      expect(submitSecondLegMock).toHaveBeenCalledWith({
        chainId: '0x1',
        from: ORIGINAL_FROM_MOCK,
        getCalls: undefined,
        messenger,
        settlementHash: TARGET_HASH_MOCK,
        tokenAddress: TARGET_TOKEN_ADDRESS_MOCK,
        transaction: resumeTransaction,
      });
      expect(result).toStrictEqual({ transactionHash: SECOND_LEG_HASH_MOCK });
      expect(currentTransaction.isIntentComplete).toBe(true);
    });

    it('submits the second leg for the token transferred by the transaction', async () => {
      resumeTransaction.requiredAssets = undefined;
      resumeTransaction.txParams = {
        ...resumeTransaction.txParams,
        data: '0xa9059cbb0000',
        to: TARGET_TOKEN_ADDRESS_MOCK,
      };

      await resumeServerQuote({ messenger, transaction: resumeTransaction });

      expect(submitSecondLegMock).toHaveBeenCalledWith(
        expect.objectContaining({ tokenAddress: TARGET_TOKEN_ADDRESS_MOCK }),
      );
    });

    it('throws when the transaction requires no token', async () => {
      resumeTransaction.requiredAssets = undefined;

      await expect(
        resumeServerQuote({ messenger, transaction: resumeTransaction }),
      ).rejects.toThrow('Missing second leg token');

      expect(submitSecondLegMock).not.toHaveBeenCalled();
    });

    it('submits the second leg with the latest parent transaction', async () => {
      const latestTransaction = { ...resumeTransaction, hash: '0xlatest' };

      getTransactionMock.mockReturnValue(latestTransaction);

      await resumeServerQuote({ messenger, transaction: resumeTransaction });

      expect(submitSecondLegMock).toHaveBeenCalledWith(
        expect.objectContaining({ transaction: latestTransaction }),
      );
    });

    it('submits the second leg with the resumed transaction when it is no longer in state', async () => {
      getTransactionMock.mockReturnValue(undefined);

      await resumeServerQuote({ messenger, transaction: resumeTransaction });

      expect(submitSecondLegMock).toHaveBeenCalledWith(
        expect.objectContaining({ transaction: resumeTransaction }),
      );
    });

    it('waits for keyring unlock before submitting the second leg', async () => {
      waitForKeyringUnlockMock.mockImplementation(async () => {
        expect(submitSecondLegMock).not.toHaveBeenCalled();
      });

      await resumeServerQuote({ messenger, transaction: resumeTransaction });

      expect(waitForKeyringUnlockMock).toHaveBeenCalledWith(messenger);
      expect(submitSecondLegMock).toHaveBeenCalled();
    });

    it('falls back to the target hash when the second leg returns none', async () => {
      submitSecondLegMock.mockResolvedValue({ transactionHash: undefined });

      const result = await resumeServerQuote({
        messenger,
        transaction: resumeTransaction,
      });

      expect(result).toStrictEqual({ transactionHash: TARGET_HASH_MOCK });
    });

    it('does not submit the second leg when the request fails', async () => {
      getServerStatusMock.mockResolvedValue({ status: ServerStatus.Failed });

      await expect(
        resumeServerQuote({ messenger, transaction: resumeTransaction }),
      ).rejects.toThrow('Server intent failed');

      expect(submitSecondLegMock).not.toHaveBeenCalled();
    });

    describe('post-quote', () => {
      const OVERRIDE_CALLS_MOCK = [
        {
          data: '0xdeposit' as Hex,
          to: MONEY_ACCOUNT_MOCK,
          value: '0x0' as Hex,
        },
      ];

      const REBUILT_TRANSACTION_DATA_MOCK = {
        atomic: false,
        isLoading: false,
        isPostQuote: true,
        paymentOverride: PaymentOverride.MoneyAccount,
        tokens: [],
      };

      beforeEach(() => {
        resumeTransaction.metamaskPay = {
          ...resumeTransaction.metamaskPay,
          chainId: '0x8f',
          isPostQuote: true,
          paymentOverride: PaymentOverride.MoneyAccount,
          tokenAddress: TARGET_TOKEN_ADDRESS_MOCK,
        };

        getControllerStateMock.mockReturnValue({ transactionData: {} });
        getPaymentOverrideDataMock.mockResolvedValue({
          calls: OVERRIDE_CALLS_MOCK,
          recipient: MONEY_ACCOUNT_MOCK,
        });
        getTokenInfoMock.mockReturnValue({ decimals: 6, symbol: 'mUSD' });
      });

      it('submits the second leg in the destination token from the payment override recipient', async () => {
        await resumeServerQuote({
          messenger,
          transaction: resumeTransaction,
        });

        expect(getTokenInfoMock).toHaveBeenCalledWith(
          messenger,
          TARGET_TOKEN_ADDRESS_MOCK,
          '0x8f',
        );
        expect(getPaymentOverrideDataMock).toHaveBeenCalledWith({
          amount: '0',
          transaction: resumeTransaction,
          transactionData: REBUILT_TRANSACTION_DATA_MOCK,
        });
        expect(submitSecondLegMock).toHaveBeenCalledWith(
          expect.objectContaining({
            chainId: '0x8f',
            from: MONEY_ACCOUNT_MOCK,
            tokenAddress: TARGET_TOKEN_ADDRESS_MOCK,
          }),
        );
      });

      it('builds the calls for the settled amount from the rebuilt transaction data', async () => {
        await resumeServerQuote({
          messenger,
          transaction: resumeTransaction,
        });

        const { getCalls } = submitSecondLegMock.mock.calls[0][0];

        expect(await getCalls?.('1500000')).toStrictEqual(OVERRIDE_CALLS_MOCK);
        expect(getPaymentOverrideDataMock).toHaveBeenLastCalledWith({
          amount: '1.5',
          secondLeg: true,
          transaction: resumeTransaction,
          transactionData: REBUILT_TRANSACTION_DATA_MOCK,
        });
      });

      it.each([
        ['chain ID', { chainId: undefined }],
        ['token address', { tokenAddress: undefined }],
      ])(
        'throws when the destination %s is missing',
        async (_, metamaskPay) => {
          resumeTransaction.metamaskPay = {
            ...resumeTransaction.metamaskPay,
            ...metamaskPay,
          };

          await expect(
            resumeServerQuote({ messenger, transaction: resumeTransaction }),
          ).rejects.toThrow('Missing second leg token');
        },
      );

      it('throws when the destination token decimals are unknown', async () => {
        getTokenInfoMock.mockReturnValue(undefined);

        await expect(
          resumeServerQuote({ messenger, transaction: resumeTransaction }),
        ).rejects.toThrow('Missing second leg token decimals');
      });

      it('throws when the payment override returns no recipient', async () => {
        getPaymentOverrideDataMock.mockResolvedValue({ calls: [] });

        await expect(
          resumeServerQuote({ messenger, transaction: resumeTransaction }),
        ).rejects.toThrow('Missing post-quote payment override recipient');

        expect(submitSecondLegMock).not.toHaveBeenCalled();
      });
    });

    it('waits for a published second leg instead of submitting it again', async () => {
      resumeTransaction.requiredTransactionIds = ['source-1', 'leg-1'];
      resumeTransaction.metamaskPay = {
        ...resumeTransaction.metamaskPay,
        secondLegTransactionId: 'leg-1',
      };

      children = [
        buildChild('source-1', TransactionStatus.confirmed, SOURCE_HASH_MOCK),
        buildChild('leg-1', TransactionStatus.submitted, SECOND_LEG_HASH_MOCK),
      ];

      const result = await resumeServerQuote({
        messenger,
        transaction: resumeTransaction,
      });

      expect(waitForTransactionConfirmedMock).toHaveBeenCalledWith(
        'leg-1',
        messenger,
      );
      expect(waitForTransactionConfirmedMock).not.toHaveBeenCalledWith(
        'source-1',
        messenger,
      );
      expect(getServerStatusMock).not.toHaveBeenCalled();
      expect(submitSecondLegMock).not.toHaveBeenCalled();
      expect(result).toStrictEqual({ transactionHash: SECOND_LEG_HASH_MOCK });
      expect(currentTransaction.isIntentComplete).toBe(true);
    });

    it.each([TransactionStatus.approved, TransactionStatus.signed])(
      'fails a %s second leg and submits it again',
      async (status) => {
        resumeTransaction.requiredTransactionIds = ['source-1', 'leg-1'];
        resumeTransaction.metamaskPay = {
          ...resumeTransaction.metamaskPay,
          secondLegTransactionId: 'leg-1',
        };

        children = [
          buildChild('source-1', TransactionStatus.confirmed, SOURCE_HASH_MOCK),
          buildChild('leg-1', status),
        ];

        const result = await resumeServerQuote({
          messenger,
          transaction: resumeTransaction,
        });

        expect(failTransactionMock).toHaveBeenCalledWith(
          'leg-1',
          new Error('Second leg not published before restart'),
        );
        expect(waitForTransactionConfirmedMock).toHaveBeenCalledWith(
          'source-1',
          messenger,
        );
        expect(waitForTransactionConfirmedMock).not.toHaveBeenCalledWith(
          'leg-1',
          messenger,
        );
        expect(submitSecondLegMock).toHaveBeenCalled();
        expect(result).toStrictEqual({
          transactionHash: SECOND_LEG_HASH_MOCK,
        });
      },
    );

    it('submits the second leg again when the recorded transaction no longer exists', async () => {
      resumeTransaction.metamaskPay = {
        ...resumeTransaction.metamaskPay,
        secondLegTransactionId: 'leg-1',
      };

      await resumeServerQuote({ messenger, transaction: resumeTransaction });

      expect(failTransactionMock).not.toHaveBeenCalled();
      expect(submitSecondLegMock).toHaveBeenCalled();
    });
  });
});
