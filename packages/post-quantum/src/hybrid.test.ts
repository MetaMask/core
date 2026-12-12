import { stringToBytes } from '@metamask/utils';
import { describe, expect, it } from 'vitest';

import { attest, verifyAttestation } from './hybrid.js';
import type { HybridBinding } from './hybrid.js';
import { generateKeyPair } from './ml-dsa.js';

/**
 * Build a deterministic seed of a given length.
 *
 * @param length - The number of bytes to produce.
 * @returns A deterministic byte array.
 */
function seedOf(length: number): Uint8Array<ArrayBuffer> {
  return Uint8Array.from({ length }, (_, index) => (index * 7 + 1) % 256);
}

/**
 * Build a sample classical binding. The classical artifacts are arbitrary
 * bytes, since this package verifies only the post-quantum half.
 *
 * @returns A hybrid binding.
 */
function sampleBinding(): HybridBinding {
  return {
    message: stringToBytes('transfer 1 ETH'),
    classicalPublicKey: stringToBytes('classical-public-key'),
    classicalSignature: stringToBytes('classical-signature'),
  };
}

describe('attest and verifyAttestation', () => {
  it('attests and verifies a classical binding', () => {
    const { privateKey, publicKey } = generateKeyPair({ seed: seedOf(32) });
    const binding = sampleBinding();

    const attestation = attest(privateKey, binding);
    expect(verifyAttestation(publicKey, attestation, binding)).toBe(true);
  });

  it('supports a non-default ML-DSA level', () => {
    const { privateKey, publicKey } = generateKeyPair({
      level: 44,
      seed: seedOf(32),
    });
    const binding = sampleBinding();

    const attestation = attest(privateKey, binding, { level: 44 });
    expect(
      verifyAttestation(publicKey, attestation, binding, { level: 44 }),
    ).toBe(true);
  });

  it('fails when the message is changed', () => {
    const { privateKey, publicKey } = generateKeyPair({ seed: seedOf(32) });
    const binding = sampleBinding();
    const attestation = attest(privateKey, binding);

    expect(
      verifyAttestation(publicKey, attestation, {
        ...binding,
        message: stringToBytes('transfer 1000 ETH'),
      }),
    ).toBe(false);
  });

  it('fails when the classical public key is changed', () => {
    const { privateKey, publicKey } = generateKeyPair({ seed: seedOf(32) });
    const binding = sampleBinding();
    const attestation = attest(privateKey, binding);

    expect(
      verifyAttestation(publicKey, attestation, {
        ...binding,
        classicalPublicKey: stringToBytes('other-public-key'),
      }),
    ).toBe(false);
  });

  it('fails when the classical signature is changed', () => {
    const { privateKey, publicKey } = generateKeyPair({ seed: seedOf(32) });
    const binding = sampleBinding();
    const attestation = attest(privateKey, binding);

    expect(
      verifyAttestation(publicKey, attestation, {
        ...binding,
        classicalSignature: stringToBytes('other-signature'),
      }),
    ).toBe(false);
  });

  it('fails for a different post-quantum key', () => {
    const { privateKey } = generateKeyPair({ seed: seedOf(32) });
    const other = generateKeyPair();
    const binding = sampleBinding();
    const attestation = attest(privateKey, binding);

    expect(verifyAttestation(other.publicKey, attestation, binding)).toBe(
      false,
    );
  });
});
