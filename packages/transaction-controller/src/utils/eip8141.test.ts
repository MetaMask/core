import { FrameMode, createFrame8141TxFromRLP } from '@ethereumjs/tx-v10';
import { bytesToHex, hexToBytes } from '@metamask/utils';
import type { Hex } from '@metamask/utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { TransactionControllerMessenger } from '../TransactionController.js';
import type { TransactionMeta } from '../types.js';
import { buildFrameTransaction, signFrameTransaction } from './eip8141.js';
import { getPQ7702Account } from './metamask-sca.js';
import { rpcRequest } from './provider.js';

vi.mock('./provider.js');

const CHAIN_ID_MOCK = '0x539';
const FROM_MOCK = '0x1234567890123456789012345678901234567890';
const TO_MOCK = '0x0987654321098765432109876543210987654321';
const LEAN_SPHINCS_KEYRING_TYPE = 'leanSPHINCS Keyring';
const LEAN_SPHINCS_VERIFIER = '0x00000000000000000000000000000000000081a3';
const PUBLIC_KEY_MOCK: Hex = `0x${'12'.repeat(36)}`;
const SIGNATURE_MOCK: Hex = `0x${'ab'.repeat(5646)}`;

describe('Frame utils', () => {
  const account = getPQ7702Account(LEAN_SPHINCS_KEYRING_TYPE, CHAIN_ID_MOCK);

  describe('buildFrameTransaction', () => {
    it('places PROOF frames with placeholder proofs before the validation frames', () => {
      const tx = buildFrameTransaction({
        account,
        calls: [{ to: TO_MOCK, value: 1n }],
        chainId: CHAIN_ID_MOCK,
        from: FROM_MOCK,
        isDeployed: true,
        maxFeePerGas: 2n,
        maxPriorityFeePerGas: 1n,
        nonce: 3n,
        publicKey: PUBLIC_KEY_MOCK,
      });

      expect(tx.frames.map((frame) => Number(frame.mode))).toStrictEqual([
        FrameMode.Proof,
        FrameMode.Verify,
        FrameMode.Sender,
      ]);
      expect(tx.frames[0].target?.toString()).toBe(LEAN_SPHINCS_VERIFIER);
      expect(tx.getProofs()[0]).toStrictEqual(new Uint8Array(36 + 5646));
      expect(tx.raw()[1]).toStrictEqual([]);
      expect(tx.maxFee).toBe(2n * tx.gasLimit);
    });
  });

  describe('signFrameTransaction', () => {
    const call = vi.fn();
    const messenger = { call } as unknown as TransactionControllerMessenger;

    beforeEach(() => {
      vi.mocked(rpcRequest).mockResolvedValue('0x1');
      call.mockImplementation(async (action: string) =>
        action === 'KeyringController:getSigningPublicKey'
          ? PUBLIC_KEY_MOCK
          : SIGNATURE_MOCK,
      );
    });

    it('signs the signature hash and inserts the proof', async () => {
      const { hash, rawTx } = await signFrameTransaction({
        account,
        messenger,
        transactionMeta: {
          chainId: CHAIN_ID_MOCK,
          networkClientId: 'localhost',
          txParams: {
            from: FROM_MOCK,
            maxFeePerGas: '0x2',
            maxPriorityFeePerGas: '0x1',
            nonce: '0x3',
            to: TO_MOCK,
            value: '0x1',
          },
        } as TransactionMeta,
      });

      const { common } = buildFrameTransaction({
        account,
        calls: [{ to: TO_MOCK }],
        chainId: CHAIN_ID_MOCK,
        from: FROM_MOCK,
        isDeployed: true,
        maxFeePerGas: 0n,
        maxPriorityFeePerGas: 0n,
        nonce: 0n,
        publicKey: PUBLIC_KEY_MOCK,
      });

      const signed = createFrame8141TxFromRLP(hexToBytes(rawTx), { common });

      expect(bytesToHex(signed.getProofs()[0])).toBe(
        `${PUBLIC_KEY_MOCK}${SIGNATURE_MOCK.slice(2)}`,
      );
      expect(bytesToHex(signed.hash())).toBe(hash);
      expect(call).toHaveBeenCalledWith(
        'KeyringController:signTransactionHash',
        { from: FROM_MOCK, hash: bytesToHex(signed.sigHash()) },
      );
    });
  });
});
