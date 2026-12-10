import { bytesToHex, hexToBytes } from '@noble/hashes/utils';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  LEAN_SPHINCS_SIGNATURE_LENGTH,
  leanSphincsKeygen,
  leanSphincsSign,
  leanSphincsVerify,
} from './lean-sphincs.js';

/** A signature of the reference repository's EVM test (`python_key0_0`). */
const vector = JSON.parse(
  readFileSync(
    new URL('../../tests/fixtures/lean-sphincs-vector.json', import.meta.url),
    'utf8',
  ),
) as { message: string; publicKey: string; seed: string; signature: string };

/**
 * Decode a 0x-prefixed hex string.
 *
 * @param value - Hex string.
 * @returns Bytes.
 */
function fromHex(value: string): Uint8Array {
  return hexToBytes(value.slice(2));
}

describe('leanSPHINCS', () => {
  const seed = fromHex(vector.seed);
  const message = fromHex(vector.message);

  it('derives the public key of the reference test vector', () => {
    expect(`0x${bytesToHex(leanSphincsKeygen(seed))}`).toBe(vector.publicKey);
  });

  it('signs the reference test vector', () => {
    const signature = leanSphincsSign(seed, message);

    expect(signature).toHaveLength(LEAN_SPHINCS_SIGNATURE_LENGTH);
    expect(`0x${bytesToHex(signature)}`).toBe(vector.signature);
  });

  it('verifies the reference test vector and rejects tampering', () => {
    const publicKey = fromHex(vector.publicKey);
    const signature = fromHex(vector.signature);
    const tampered = signature.slice();
    tampered[100] = 255 - tampered[100];

    expect(leanSphincsVerify(publicKey, message, signature)).toBe(true);
    expect(leanSphincsVerify(publicKey, message, tampered)).toBe(false);
    expect(
      leanSphincsVerify(publicKey, message.slice().reverse(), signature),
    ).toBe(false);
  });

  it('rejects messages that are not 36 bytes', () => {
    expect(() => leanSphincsSign(seed, new Uint8Array(32))).toThrow(
      'leanSPHINCS signs 36-byte messages',
    );
  });
});
