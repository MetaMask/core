import type { Hex } from '@metamask/utils';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import type { TransactionControllerMessenger } from '../TransactionController.js';
import type { TransactionMeta } from '../types.js';
import {
  getFlexAuthSender,
  getFlexAuthTransactionSigningHash,
  serializeFlexAuthTransaction,
  signFlexAuthTransaction,
} from './flex-auth.js';
import type { FlexAuthTransaction } from './flex-auth.js';

type Vector = {
  authData: Hex;
  hash: Hex;
  name: string;
  pp: Hex;
  scheme: number;
  sender: Hex;
  signingHash: Hex;
  submission: Hex;
};

/**
 * Monad type 0x40 FLEX_AUTH vectors, generated with OpenSSL independently of
 * this code, from Monad's `test/data/monad_type40_flex_vectors.json`.
 */
const VECTORS = (
  JSON.parse(
    readFileSync(
      path.join(__dirname, 'fixtures', 'flex-auth-vectors.json'),
      'utf8',
    ),
  ) as { vectors: Vector[] }
).vectors;

const CHAIN_ID_MOCK = '0x4eaf' as Hex;

const KEYRING_TYPES: Record<number, string> = {
  1: 'ML-DSA-65 Monad Keyring',
  2: 'SLH-DSA-SHA2-128s Monad Keyring',
};

const FEES = {
  maxFeePerGas: 50_000_000_000n,
  maxPriorityFeePerGas: 2_000_000_000n,
};

const TRANSACTIONS: Record<string, FlexAuthTransaction> = {
  transfer: {
    ...FEES,
    chainId: CHAIN_ID_MOCK,
    gasLimit: 21_000n,
    nonce: 7n,
    to: `0x${'11'.repeat(20)}`,
    value: 10n ** 18n,
  },
  creation: {
    ...FEES,
    chainId: CHAIN_ID_MOCK,
    data: '0x602a60005260206000f3',
    gasLimit: 200_000n,
    nonce: 8n,
    value: 0n,
  },
  'access-list': {
    ...FEES,
    accessList: [
      {
        address: `0x${'22'.repeat(20)}`,
        storageKeys: [`0x${'00'.repeat(32)}`, `0x${'00'.repeat(31)}01`],
      },
    ],
    chainId: CHAIN_ID_MOCK,
    data: `0xa9059cbb${'00'.repeat(12)}${'11'.repeat(20)}${'00'.repeat(31)}64`,
    gasLimit: 200_000n,
    nonce: 9n,
    to: `0x${'11'.repeat(20)}`,
    value: 0n,
  },
};

describe('Monad transaction utils', () => {
  describe.each(VECTORS)('$name', (vector) => {
    const transaction = vector.name.endsWith('access-list')
      ? TRANSACTIONS['access-list']
      : TRANSACTIONS[vector.name.split('-').slice(-1)[0]];

    const auth = { publicKey: vector.pp, schemeId: vector.scheme };

    it('gets the sender', () => {
      expect(getFlexAuthSender(auth)).toBe(vector.sender);
    });

    it('gets the signing hash', () => {
      expect(getFlexAuthTransactionSigningHash(transaction, auth)).toBe(
        vector.signingHash,
      );
    });

    it('serializes for submission', () => {
      expect(
        serializeFlexAuthTransaction(transaction, {
          ...auth,
          authData: vector.authData,
        }),
      ).toBe(vector.submission);
    });

    it('signs with the keyring', async () => {
      const call = vi
        .fn()
        .mockResolvedValueOnce(vector.pp)
        .mockResolvedValueOnce(vector.authData);

      const result = await signFlexAuthTransaction({
        keyringType: KEYRING_TYPES[vector.scheme],
        messenger: { call } as unknown as TransactionControllerMessenger,
        transactionMeta: {
          chainId: CHAIN_ID_MOCK,
          txParams: {
            accessList: transaction.accessList,
            data: transaction.data,
            from: vector.sender,
            gas: `0x${transaction.gasLimit.toString(16)}`,
            maxFeePerGas: `0x${transaction.maxFeePerGas.toString(16)}`,
            maxPriorityFeePerGas: `0x${transaction.maxPriorityFeePerGas.toString(16)}`,
            nonce: `0x${transaction.nonce.toString(16)}`,
            to: transaction.to,
            value: `0x${transaction.value.toString(16)}`,
          },
        } as unknown as TransactionMeta,
      });

      expect(call).toHaveBeenLastCalledWith(
        'KeyringController:signTransactionHash',
        expect.objectContaining({ hash: vector.signingHash }),
      );
      expect(result).toStrictEqual({
        hash: vector.hash,
        rawTx: vector.submission,
      });
    });
  });

  it('rejects senders that are not the account of their key', async () => {
    const [vector] = VECTORS;

    await expect(
      signFlexAuthTransaction({
        keyringType: KEYRING_TYPES[vector.scheme],
        messenger: {
          call: vi.fn().mockResolvedValue(vector.pp),
        } as unknown as TransactionControllerMessenger,
        transactionMeta: {
          chainId: CHAIN_ID_MOCK,
          txParams: { from: `0x${'33'.repeat(20)}` },
        } as unknown as TransactionMeta,
      }),
    ).rejects.toThrow('is not the account of its Monad key');
  });
});
