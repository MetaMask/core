import {
  add0x,
  bytesToHex,
  concatBytes,
  hexToBytes,
  remove0x,
} from '@metamask/utils';
import type { Hex } from '@metamask/utils';
import { keccak256 } from 'ethereum-cryptography/keccak';

import {
  FrameFlags,
  FrameMode,
  PQ_ACCOUNT_FACTORY_ADDRESS,
  PQ_ACCOUNT_INIT_CODE,
  PQ_DEPLOY_FRAME_GAS,
  PQ_SENDER_FRAME_DEFAULT_GAS,
  PQ_VERIFY_FRAME_DATA,
  PQ_VERIFY_FRAME_GAS,
  SignatureScheme,
} from './constants.js';
import { getFrameTransactionSigHash } from './encode.js';
import type { Frame, FrameSigner, FrameTransaction } from './types.js';

export type PQCall = {
  data?: Hex;
  executionGas?: number;
  stateGas?: number;
  to: Hex;
  value?: bigint;
};

export type BuildPQFrameTransactionRequest = {
  calls: PQCall[];
  chainId: bigint;
  isDeployed: boolean;
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
  nonce: bigint;
  publicKey: Hex;
};

/**
 * Get the key hash committed to by a PQ account.
 *
 * @param publicKey - Public key.
 * @returns keccak256 of the public key.
 */
export function getPQKeyHash(publicKey: Hex): Hex {
  return bytesToHex(keccak256(hexToBytes(publicKey)));
}

/**
 * Get the counterfactual PQ account address for a public key.
 *
 * @param publicKey - Public key.
 * @returns CREATE2 address deployed by the factory.
 */
export function getPQAccountAddress(publicKey: Hex): Hex {
  const keyHash = hexToBytes(getPQKeyHash(publicKey));
  const initCodeHash = keccak256(
    concatBytes([hexToBytes(PQ_ACCOUNT_INIT_CODE), keyHash]),
  );

  const hash = keccak256(
    concatBytes([
      new Uint8Array([0xff]),
      hexToBytes(PQ_ACCOUNT_FACTORY_ADDRESS),
      keyHash,
      initCodeHash,
    ]),
  );

  return add0x(remove0x(bytesToHex(hash)).slice(24));
}

/**
 * Build an unsigned frame transaction for a PQ account.
 * Frames: [deploy (if needed), VERIFY(sender), SENDER(call)...].
 *
 * @param request - Build request.
 * @returns Unsigned frame transaction with an empty ARBITRARY signature entry.
 */
export function buildPQFrameTransaction(
  request: BuildPQFrameTransactionRequest,
): FrameTransaction {
  const { calls, chainId, isDeployed, nonce, publicKey } = request;
  const frames: Frame[] = [];

  if (!isDeployed) {
    frames.push({
      data: getPQKeyHash(publicKey),
      executionGas: PQ_DEPLOY_FRAME_GAS.execution,
      flags: FrameFlags.None,
      mode: FrameMode.Default,
      stateGas: PQ_DEPLOY_FRAME_GAS.state,
      target: PQ_ACCOUNT_FACTORY_ADDRESS,
      value: 0n,
    });
  }

  frames.push({
    data: PQ_VERIFY_FRAME_DATA,
    executionGas: PQ_VERIFY_FRAME_GAS.execution,
    flags: FrameFlags.ApproveExecutionAndPayment,
    mode: FrameMode.Verify,
    stateGas: PQ_VERIFY_FRAME_GAS.state,
    value: 0n,
  });

  for (const call of calls) {
    frames.push({
      data: call.data ?? '0x',
      executionGas: call.executionGas ?? PQ_SENDER_FRAME_DEFAULT_GAS.execution,
      flags: calls.length > 1 ? FrameFlags.AtomicBatch : FrameFlags.None,
      mode: FrameMode.Sender,
      stateGas: call.stateGas ?? PQ_SENDER_FRAME_DEFAULT_GAS.state,
      target: call.to,
      value: call.value ?? 0n,
    });
  }

  return {
    blobVersionedHashes: [],
    chainId,
    frames,
    maxFeePerBlobGas: 0n,
    maxFeePerGas: request.maxFeePerGas,
    maxPriorityFeePerGas: request.maxPriorityFeePerGas,
    nonceKeys: [0n],
    nonceSeq: nonce,
    sender: getPQAccountAddress(publicKey),
    signatures: [
      {
        message: '0x',
        scheme: SignatureScheme.Arbitrary,
        signature: '0x',
        signer: '0x',
      },
    ],
  };
}

/**
 * Sign a PQ frame transaction. The ARBITRARY entry holds publicKey || signature.
 *
 * @param transaction - Unsigned frame transaction.
 * @param publicKey - Public key.
 * @param sign - Signs the canonical signature hash.
 * @returns Signed frame transaction.
 */
export async function signPQFrameTransaction(
  transaction: FrameTransaction,
  publicKey: Hex,
  sign: FrameSigner,
): Promise<FrameTransaction> {
  const sigHash = getFrameTransactionSigHash(transaction);
  const signature = await sign(sigHash);

  return {
    ...transaction,
    signatures: [
      {
        message: '0x',
        scheme: SignatureScheme.Arbitrary,
        signature: add0x(remove0x(publicKey) + remove0x(signature)),
        signer: '0x',
      },
    ],
  };
}
