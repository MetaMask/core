import { RLP } from '@ethereumjs/rlp';
import type { Input } from '@ethereumjs/rlp';
import { bytesToHex, hexToBytes, remove0x } from '@metamask/utils';
import type { Hex } from '@metamask/utils';
import { keccak256 } from 'ethereum-cryptography/keccak';

import { FRAME_TRANSACTION_TYPE } from './constants.js';
import type { FrameSignature, FrameTransaction } from './types.js';

/**
 * Serialize a frame transaction as `0x06 || rlp(payload)`.
 *
 * @param transaction - Frame transaction.
 * @returns Raw transaction hex.
 */
export function serializeFrameTransaction(transaction: FrameTransaction): Hex {
  return bytesToHex(encode(transaction, transaction.signatures));
}

/**
 * Compute the canonical signature hash, eliding signature bytes of every
 * entry with an empty message.
 *
 * @param transaction - Frame transaction.
 * @returns 32-byte signature hash.
 */
export function getFrameTransactionSigHash(
  transaction: FrameTransaction,
): Uint8Array {
  const signatures = transaction.signatures.map((signature) =>
    isEmpty(signature.message)
      ? { ...signature, signature: '0x' as const }
      : signature,
  );

  return keccak256(encode(transaction, signatures));
}

/**
 * Compute the transaction hash.
 *
 * @param transaction - Frame transaction.
 * @returns Transaction hash.
 */
export function getFrameTransactionHash(transaction: FrameTransaction): Hex {
  return bytesToHex(keccak256(encode(transaction, transaction.signatures)));
}

/**
 * Encode the typed transaction envelope.
 *
 * @param transaction - Frame transaction.
 * @param signatures - Signature list to encode.
 * @returns Envelope bytes.
 */
function encode(
  transaction: FrameTransaction,
  signatures: FrameSignature[],
): Uint8Array {
  const payload: Input = [
    transaction.chainId,
    transaction.nonceKeys,
    transaction.nonceSeq,
    toBytes(transaction.sender),
    transaction.frames.map((frame) => [
      frame.mode,
      frame.flags,
      frame.target ? toBytes(frame.target) : new Uint8Array(),
      [frame.executionGas, frame.stateGas],
      frame.value,
      toBytes(frame.data),
    ]),
    signatures.map((signature) => [
      signature.scheme,
      toBytes(signature.signer),
      toBytes(signature.message),
      toBytes(signature.signature),
    ]),
    [
      transaction.maxPriorityFeePerGas,
      transaction.maxFeePerGas,
      transaction.maxFeePerBlobGas,
    ],
    transaction.blobVersionedHashes.map(toBytes),
  ];

  const rlp = RLP.encode(payload);
  const result = new Uint8Array(rlp.length + 1);
  result[0] = FRAME_TRANSACTION_TYPE;
  result.set(rlp, 1);
  return result;
}

/**
 * Convert hex to bytes, treating `0x` as empty.
 *
 * @param value - Hex value.
 * @returns Bytes.
 */
function toBytes(value: Hex): Uint8Array {
  return isEmpty(value) ? new Uint8Array() : hexToBytes(value);
}

/**
 * Check if hex is empty.
 *
 * @param value - Hex value.
 * @returns True if empty.
 */
function isEmpty(value: Hex): boolean {
  return remove0x(value).length === 0;
}
