import {
  FrameFlags,
  FrameMode,
  SECP256K1_VERIFIER,
  createFrame8141TxFromRLP,
} from '@ethereumjs/tx-v10';
import { bytesToHex, hexToBytes } from '@metamask/utils';
import type { Hex } from '@metamask/utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { TransactionControllerMessenger } from '../TransactionController.js';
import type { TransactionMeta, TransactionProof } from '../types.js';
import {
  cropDelegationProofs,
  getDelegationProofFrames,
} from '../sca/delegation.js';
import {
  getECDSAFrameAccount,
  getPQDelegatedFrameAccount,
} from '../sca/frame-accounts.js';
import { buildFrameTransaction, signFrameTransaction } from './eip8141.js';
import { rpcRequest } from './provider.js';

vi.mock('../sca/delegation.js');
vi.mock('./provider.js');

const CHAIN_ID_MOCK = '0x539';
const FROM_MOCK = '0x1234567890123456789012345678901234567890';
const TO_MOCK = '0x0987654321098765432109876543210987654321';
const LEAN_SPHINCS_KEYRING_TYPE = 'leanSPHINCS Keyring';
const LEAN_SPHINCS_VERIFIER = '0x00000000000000000000000000000000000081a3';
const PUBLIC_KEY_MOCK: Hex = `0x${'12'.repeat(36)}`;
const SIGNATURE_MOCK: Hex = `0x${'ab'.repeat(5646)}`;
const ECDSA_SIGNATURE_MOCK: Hex = `0x${'aa'.repeat(32)}${'bb'.repeat(32)}1c`;
const ECDSA_PROOF_MOCK: Hex = `0x01${'aa'.repeat(32)}${'bb'.repeat(32)}`;

const DATA_MOCK: Hex = '0xcef6d209aaaa';
const CROPPED_DATA_MOCK: Hex = '0xcef6d209bbbb';

const EXTRA_PROOF_MOCK: TransactionProof = {
  key: `0x${'cd'.repeat(32)}`,
  message: `0x${'ef'.repeat(32)}`,
  proof: `0x${'99'.repeat(65)}`,
  verifier: SECP256K1_VERIFIER,
};

describe('Frame utils', () => {
  const account = getPQDelegatedFrameAccount(
    LEAN_SPHINCS_KEYRING_TYPE,
    CHAIN_ID_MOCK,
  );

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

  describe('getECDSAFrameAccount', () => {
    it('proves the EOA address with the secp256k1 verifier', () => {
      expect(
        getECDSAFrameAccount().getProofs({
          publicKey: FROM_MOCK,
          signature: ECDSA_PROOF_MOCK,
        }),
      ).toStrictEqual([
        {
          gasLimit: 3100,
          key: FROM_MOCK,
          proof: ECDSA_PROOF_MOCK,
          verifier: SECP256K1_VERIFIER,
        },
      ]);
    });

    it('uses a 65 byte placeholder proof before signing', () => {
      expect(
        getECDSAFrameAccount().getProofs({ publicKey: FROM_MOCK })[0].proof,
      ).toBe(65);
    });

    it('returns a VERIFY frame approving execution and payment', () => {
      expect(
        getECDSAFrameAccount().getValidationFrames({
          chainId: CHAIN_ID_MOCK,
          isDeployed: true,
          publicKey: FROM_MOCK,
        }),
      ).toStrictEqual([
        {
          data: '0x',
          flags: FrameFlags.ApproveExecutionAndPayment,
          gasLimit: 10_000,
          mode: FrameMode.Verify,
          stateGasLimit: 0,
          value: 0n,
        },
      ]);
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
        keyringType: LEAN_SPHINCS_KEYRING_TYPE,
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
        {
          from: FROM_MOCK,
          hash: bytesToHex(signed.sigHash()),
          keyringType: LEAN_SPHINCS_KEYRING_TYPE,
        },
      );
      expect(call).not.toHaveBeenCalledWith(
        'KeyringController:signMessage',
        expect.anything(),
      );
    });

    it.each([
      [
        'the defaults if the estimate is within them',
        '0x5208',
        100_000n,
        200_000n,
      ],
      [
        'the estimate if heavier than the defaults',
        '0xa362b',
        669_227n,
        669_227n,
      ],
    ])(
      'gives the SENDER frame %s',
      async (_title, gas, gasLimit, stateGasLimit) => {
        call.mockResolvedValue(ECDSA_SIGNATURE_MOCK);
        vi.mocked(cropDelegationProofs).mockReturnValue(undefined);

        const ecdsaAccount = getECDSAFrameAccount();

        const { rawTx } = await signFrameTransaction({
          account: ecdsaAccount,
          messenger,
          transactionMeta: {
            chainId: CHAIN_ID_MOCK,
            networkClientId: 'localhost',
            txParams: {
              data: DATA_MOCK,
              from: FROM_MOCK,
              gas,
              maxFeePerGas: '0x2',
              maxPriorityFeePerGas: '0x1',
              nonce: '0x3',
              to: TO_MOCK,
            },
          } as TransactionMeta,
        });

        const { common } = buildFrameTransaction({
          account: ecdsaAccount,
          calls: [{ to: TO_MOCK }],
          chainId: CHAIN_ID_MOCK,
          from: FROM_MOCK,
          isDeployed: true,
          maxFeePerGas: 0n,
          maxPriorityFeePerGas: 0n,
          nonce: 0n,
          publicKey: FROM_MOCK,
        });

        const sender = createFrame8141TxFromRLP(hexToBytes(rawTx), {
          common,
        }).frames.at(-1);

        expect(sender?.gasLimit).toBe(gasLimit);
        expect(sender?.stateGasLimit).toBe(stateGasLimit);
      },
    );

    it('also proves the ECDSA key of the sender if required', async () => {
      call.mockImplementation(async (action: string) => {
        if (action === 'KeyringController:getSigningPublicKey') {
          return PUBLIC_KEY_MOCK;
        }

        return action === 'KeyringController:signMessage'
          ? ECDSA_SIGNATURE_MOCK
          : SIGNATURE_MOCK;
      });

      const getProofs = vi.fn(account.getProofs);

      await signFrameTransaction({
        account: { ...account, getProofs, isECDSAProofRequired: true },
        calls: [{ data: '0x1234', to: FROM_MOCK }],
        keyringType: LEAN_SPHINCS_KEYRING_TYPE,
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
          },
        } as TransactionMeta,
      });

      expect(getProofs).toHaveBeenLastCalledWith({
        ecdsaSignature: ECDSA_PROOF_MOCK,
        publicKey: PUBLIC_KEY_MOCK,
        signature: SIGNATURE_MOCK,
      });
    });

    it('signs with the ECDSA key of the sender and moves delegation proofs to PROOF frames', async () => {
      call.mockResolvedValue(ECDSA_SIGNATURE_MOCK);

      vi.mocked(cropDelegationProofs).mockReturnValue({
        data: CROPPED_DATA_MOCK,
        proofs: [
          {
            claimKey: EXTRA_PROOF_MOCK.key,
            delegator: FROM_MOCK,
            messageHash: `0x${'12'.repeat(32)}`,
            proof: EXTRA_PROOF_MOCK.proof,
            verifier: EXTRA_PROOF_MOCK.verifier,
          },
        ],
      });

      vi.mocked(getDelegationProofFrames).mockReturnValue([EXTRA_PROOF_MOCK]);

      const ecdsaAccount = getECDSAFrameAccount();

      const { hash, rawTx } = await signFrameTransaction({
        account: ecdsaAccount,
        messenger,
        transactionMeta: {
          chainId: CHAIN_ID_MOCK,
          networkClientId: 'localhost',
          txParams: {
            from: FROM_MOCK,
            gas: '0x30d40',
            maxFeePerGas: '0x2',
            maxPriorityFeePerGas: '0x1',
            data: DATA_MOCK,
            nonce: '0x3',
            to: TO_MOCK,
            value: '0x1',
          },
        } as TransactionMeta,
      });

      const { common } = buildFrameTransaction({
        account: ecdsaAccount,
        calls: [{ to: TO_MOCK }],
        chainId: CHAIN_ID_MOCK,
        from: FROM_MOCK,
        isDeployed: true,
        maxFeePerGas: 0n,
        maxPriorityFeePerGas: 0n,
        nonce: 0n,
        publicKey: FROM_MOCK,
      });

      const signed = createFrame8141TxFromRLP(hexToBytes(rawTx), { common });

      expect(signed.frames.map((frame) => Number(frame.mode))).toStrictEqual([
        FrameMode.Proof,
        FrameMode.Proof,
        FrameMode.Verify,
        FrameMode.Sender,
      ]);
      expect(
        signed.getProofs().map((proof) => bytesToHex(proof)),
      ).toStrictEqual([ECDSA_PROOF_MOCK, EXTRA_PROOF_MOCK.proof]);
      expect(bytesToHex(signed.frames[3].data)).toBe(CROPPED_DATA_MOCK);
      expect(cropDelegationProofs).toHaveBeenCalledWith({
        chainId: CHAIN_ID_MOCK,
        data: DATA_MOCK,
        to: TO_MOCK,
      });
      expect(signed.frames[3].gasLimit).toBe(200_000n);
      expect(signed.frames[3].stateGasLimit).toBe(500_000n);
      expect(bytesToHex(signed.hash())).toBe(hash);
      expect(call).toHaveBeenCalledWith('KeyringController:signMessage', {
        data: bytesToHex(signed.sigHash()),
        from: FROM_MOCK,
      });
      expect(call).not.toHaveBeenCalledWith(
        'KeyringController:getSigningPublicKey',
        expect.anything(),
      );
    });
  });
});
