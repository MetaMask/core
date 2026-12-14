import { RLP } from '@ethereumjs/rlp';
import { bytesToHex, concatBytes, hexToBytes } from '@metamask/utils';
import { keccak256 } from 'ethereum-cryptography/keccak';
import { describe, expect, it, vi } from 'vitest';

import type { TransactionControllerMessenger } from '../TransactionController.js';
import type { TransactionMeta } from '../types.js';
import {
  getEIP8430TransactionGasLimit,
  getEIP8430TransactionSigningHash,
  serializeEIP8430Transaction,
  signEIP8430Transaction,
} from './eip8430.js';
import type { EIP8430Transaction } from './eip8430.js';
import { PQ_CHAINS } from './pq-chain.js';

const CHAIN_ID_MOCK = '0x509d889';
const FROM_MOCK = '0x1234567890123456789012345678901234567890';
const TO_MOCK = `0x${'11'.repeat(20)}`;
const ML_DSA_65_KEYRING_TYPE = 'ML-DSA-65 Keyring';
const PUBLIC_KEY_MOCK = `0x${'ab'.repeat(1952)}`;
const SIGNATURE_MOCK = `0x${'cd'.repeat(3309)}`;
const AUTHENTICATOR =
  PQ_CHAINS[CHAIN_ID_MOCK].authenticators[ML_DSA_65_KEYRING_TYPE];

const TRANSACTION_MOCK: EIP8430Transaction = {
  calls: [[{ data: '0x1234', to: TO_MOCK, value: 5n }]],
  chainId: CHAIN_ID_MOCK,
  gasLimit: 300_000n,
  maxFeePerGas: 2_000_000_000n,
  maxPriorityFeePerGas: 1_000_000_000n,
  nonce: 3n,
  sender: FROM_MOCK,
};

/**
 * Expected RLP fields of the transaction mock, through `payer`.
 */
const FIELDS_MOCK = [
  84531337n,
  hexToBytes(FROM_MOCK),
  0n,
  3n,
  0n,
  0n,
  1_000_000_000n,
  2_000_000_000n,
  300_000n,
  [],
  [[[hexToBytes(TO_MOCK), 5n, hexToBytes('0x1234')]]],
  new Uint8Array(),
  new Uint8Array(),
];

describe('EIP-8430 transaction utils', () => {
  it('gets the sender signing hash', () => {
    expect(getEIP8430TransactionSigningHash(TRANSACTION_MOCK)).toBe(
      bytesToHex(
        keccak256(
          concatBytes([new Uint8Array([0x79, 0x00]), RLP.encode(FIELDS_MOCK)]),
        ),
      ),
    );
  });

  it('serializes with the sender and empty payer authorizations', () => {
    expect(serializeEIP8430Transaction(TRANSACTION_MOCK, '0xaabb')).toBe(
      bytesToHex(
        concatBytes([
          new Uint8Array([0x79]),
          RLP.encode([...FIELDS_MOCK, hexToBytes('0xaabb'), new Uint8Array()]),
        ]),
      ),
    );
  });

  it('adds the authorization calldata, verifier and authentication gas', () => {
    expect(
      getEIP8430TransactionGasLimit({
        gas: 21_000n,
        keyringType: ML_DSA_65_KEYRING_TYPE,
        publicKey: PUBLIC_KEY_MOCK,
      }),
    ).toBe(21_000n + BigInt(16 * (20 + 1952 + 3309)) + 6500n + 100_000n);
  });

  it('signs with the authenticator, public key and signature', async () => {
    const call = vi
      .fn()
      .mockResolvedValueOnce(PUBLIC_KEY_MOCK)
      .mockResolvedValueOnce(SIGNATURE_MOCK);

    const { hash, rawTx } = await signEIP8430Transaction({
      keyringType: ML_DSA_65_KEYRING_TYPE,
      messenger: { call } as unknown as TransactionControllerMessenger,
      transactionMeta: {
        chainId: CHAIN_ID_MOCK,
        txParams: {
          data: '0x1234',
          from: FROM_MOCK,
          gas: '0x5208',
          maxFeePerGas: '0x77359400',
          maxPriorityFeePerGas: '0x3b9aca00',
          nonce: '0x3',
          to: TO_MOCK,
          value: '0x5',
        },
      } as unknown as TransactionMeta,
    });

    const transaction = {
      ...TRANSACTION_MOCK,
      gasLimit: getEIP8430TransactionGasLimit({
        gas: 21_000n,
        keyringType: ML_DSA_65_KEYRING_TYPE,
        publicKey: PUBLIC_KEY_MOCK,
      }),
    };

    expect(call).toHaveBeenCalledWith('KeyringController:signTransactionHash', {
      from: FROM_MOCK,
      hash: getEIP8430TransactionSigningHash(transaction),
      keyringType: ML_DSA_65_KEYRING_TYPE,
    });

    expect(rawTx).toBe(
      serializeEIP8430Transaction(
        transaction,
        `0x${AUTHENTICATOR.slice(2)}${PUBLIC_KEY_MOCK.slice(2)}${SIGNATURE_MOCK.slice(2)}`,
      ),
    );

    expect(hash).toBe(bytesToHex(keccak256(hexToBytes(rawTx))));
  });

  it('rejects contract creation', async () => {
    await expect(
      signEIP8430Transaction({
        keyringType: ML_DSA_65_KEYRING_TYPE,
        messenger: {
          call: vi.fn(),
        } as unknown as TransactionControllerMessenger,
        transactionMeta: {
          chainId: CHAIN_ID_MOCK,
          txParams: { from: FROM_MOCK },
        } as unknown as TransactionMeta,
      }),
    ).rejects.toThrow('EIP-8430 transactions cannot create contracts');
  });
});
