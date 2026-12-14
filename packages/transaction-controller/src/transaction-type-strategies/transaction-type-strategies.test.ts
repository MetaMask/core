import type { TypedTxData } from '@ethereumjs/tx';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { TransactionControllerMessenger } from '../TransactionController.js';
import type { TransactionMeta } from '../types.js';
import { signAuthorizationList } from '../utils/eip7702.js';
import { signFrameTransaction } from '../utils/eip8141.js';
import { signEIP8430Transaction } from '../utils/eip8430.js';
import { signFlexAuthTransaction } from '../utils/flex-auth.js';
import { getPQ7702Account } from '../utils/metamask-sca.js';
import { getPQAccount } from '../utils/pq-account.js';
import { prepareTransaction, serializeTransaction } from '../utils/prepare.js';
import { EIP7702TransactionTypeStrategy } from './EIP7702TransactionTypeStrategy.js';
import { EIP8141TransactionTypeStrategy } from './EIP8141TransactionTypeStrategy.js';
import { EIP8430TransactionTypeStrategy } from './EIP8430TransactionTypeStrategy.js';
import { FlexAuthTransactionTypeStrategy } from './FlexAuthTransactionTypeStrategy.js';
import { StandardTransactionTypeStrategy } from './StandardTransactionTypeStrategy.js';

vi.mock('../utils/eip8430.js');
vi.mock('../utils/eip7702.js');
vi.mock('../utils/eip8141.js');
vi.mock('../utils/flex-auth.js');
vi.mock('../utils/metamask-sca.js');
vi.mock('../utils/pq-account.js');
vi.mock('../utils/prepare.js');

const RAW_TX_MOCK = '0x1234';
const KEYRING_TYPE_MOCK = 'ML-DSA-65 Keyring';
const SIGNED_TX_MOCK: TypedTxData = { r: 1n, s: 2n, v: 27n };
const FRAME_ACCOUNT_MOCK = { type: 'account' } as never;
const FRAME_7702_ACCOUNT_MOCK = { type: '7702' } as never;

const TRANSACTION_MOCK = {
  chainId: '0x539',
  txParams: { from: '0x1', to: '0x2' },
} as TransactionMeta;

describe('signing strategies', () => {
  const call = vi.fn();
  const messenger = { call } as unknown as TransactionControllerMessenger;

  beforeEach(() => {
    vi.resetAllMocks();
    call.mockResolvedValue(SIGNED_TX_MOCK);
    vi.mocked(serializeTransaction).mockReturnValue(RAW_TX_MOCK);
    vi.mocked(prepareTransaction).mockReturnValue('unsigned' as never);
    vi.mocked(getPQAccount).mockReturnValue(FRAME_ACCOUNT_MOCK);
    vi.mocked(getPQ7702Account).mockReturnValue(FRAME_7702_ACCOUNT_MOCK);
    vi.mocked(signFrameTransaction).mockResolvedValue({
      hash: '0x1',
      rawTx: RAW_TX_MOCK,
    });
    vi.mocked(signEIP8430Transaction).mockResolvedValue({
      hash: '0x1',
      rawTx: RAW_TX_MOCK,
    });
    vi.mocked(signFlexAuthTransaction).mockResolvedValue({
      hash: '0x1',
      rawTx: RAW_TX_MOCK,
    });
  });

  it.each([
    [false, FRAME_ACCOUNT_MOCK],
    [true, FRAME_7702_ACCOUNT_MOCK],
  ])(
    'signs frame transactions of the frame account if isEOA is %s',
    async (isEOA, account) => {
      expect(
        await new EIP8141TransactionTypeStrategy().signTransaction({
          messenger,
          signer: { isEOA, keyringType: KEYRING_TYPE_MOCK },
          transactionMeta: TRANSACTION_MOCK,
        }),
      ).toStrictEqual({ rawTx: RAW_TX_MOCK });

      expect(signFrameTransaction).toHaveBeenCalledWith({
        account,
        keyringType: KEYRING_TYPE_MOCK,
        messenger,
        transactionMeta: TRANSACTION_MOCK,
      });
    },
  );

  it('signs Base transactions', async () => {
    expect(
      await new EIP8430TransactionTypeStrategy().signTransaction({
        messenger,
        signer: { isEOA: true, keyringType: KEYRING_TYPE_MOCK },
        transactionMeta: TRANSACTION_MOCK,
      }),
    ).toStrictEqual({ rawTx: RAW_TX_MOCK });

    expect(signEIP8430Transaction).toHaveBeenCalledWith({
      keyringType: KEYRING_TYPE_MOCK,
      messenger,
      transactionMeta: TRANSACTION_MOCK,
    });
  });

  it('signs Monad transactions', async () => {
    expect(
      await new FlexAuthTransactionTypeStrategy().signTransaction({
        messenger,
        signer: { isEOA: false, keyringType: KEYRING_TYPE_MOCK },
        transactionMeta: TRANSACTION_MOCK,
      }),
    ).toStrictEqual({ rawTx: RAW_TX_MOCK });

    expect(signFlexAuthTransaction).toHaveBeenCalledWith({
      keyringType: KEYRING_TYPE_MOCK,
      messenger,
      transactionMeta: TRANSACTION_MOCK,
    });
  });

  it('signs standard transactions with the keyring', async () => {
    expect(
      await new StandardTransactionTypeStrategy().signTransaction({
        messenger,
        signer: { isEOA: true },
        transactionMeta: TRANSACTION_MOCK,
      }),
    ).toStrictEqual({ rawTx: RAW_TX_MOCK, signedTxData: SIGNED_TX_MOCK });

    expect(call).toHaveBeenCalledWith(
      'KeyringController:signTransaction',
      'unsigned',
      '0x1',
    );
  });

  it('signs the authorization list of EIP-7702 transactions', async () => {
    const authorizationList = [{ address: '0x3' as const }];
    const signedList = [{ address: '0x3', r: '0x1' }] as never;

    vi.mocked(signAuthorizationList).mockResolvedValue(signedList);

    const result = await new EIP7702TransactionTypeStrategy().signTransaction({
      messenger,
      signer: { isEOA: true },
      transactionMeta: {
        ...TRANSACTION_MOCK,
        txParams: { ...TRANSACTION_MOCK.txParams, authorizationList },
      },
    });

    expect(result).toStrictEqual({
      rawTx: RAW_TX_MOCK,
      signedTxData: SIGNED_TX_MOCK,
      txParams: { ...TRANSACTION_MOCK.txParams, authorizationList: signedList },
    });

    expect(prepareTransaction).toHaveBeenCalledWith(
      TRANSACTION_MOCK.chainId,
      expect.objectContaining({ authorizationList: signedList }),
    );
  });
});
