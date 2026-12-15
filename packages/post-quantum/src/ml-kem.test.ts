import { bytesToHex } from '@metamask/utils';
import { describe, expect, it } from 'vitest';

import type { MlKemLevel } from './ml-kem.js';
import { decapsulate, encapsulate, generateKeyPair } from './ml-kem.js';

/**
 * Build a deterministic seed of a given length.
 *
 * @param length - The number of bytes to produce.
 * @returns A deterministic byte array.
 */
function seedOf(length: number): Uint8Array<ArrayBuffer> {
  return Uint8Array.from({ length }, (_, index) => (index * 7 + 1) % 256);
}

const VECTORS: Record<
  MlKemLevel,
  {
    seedLength: number;
    privateKeyLength: number;
    publicKeyLength: number;
    cipherTextLength: number;
    publicKeyPrefix: string;
    privateKeyPrefix: string;
  }
> = {
  512: {
    seedLength: 64,
    privateKeyLength: 1632,
    publicKeyLength: 800,
    cipherTextLength: 768,
    publicKeyPrefix: '0x87886f1e025861b4adf5f4705bcb9348',
    privateKeyPrefix: '0x2d11451a88926e436a8af64a6565ac75',
  },
  768: {
    seedLength: 64,
    privateKeyLength: 2400,
    publicKeyLength: 1184,
    cipherTextLength: 1088,
    publicKeyPrefix: '0x7b018573944261f27d4382087e115c4a',
    privateKeyPrefix: '0xb8b7944e721693150c4ee3a1b6aa9899',
  },
  1024: {
    seedLength: 64,
    privateKeyLength: 3168,
    publicKeyLength: 1568,
    cipherTextLength: 1568,
    publicKeyPrefix: '0x22915c47365e165b3d9f20a4f2ba9418',
    privateKeyPrefix: '0xb87b617d037cb9ec2aeee561ddf921cc',
  },
};

const LEVELS: MlKemLevel[] = [512, 768, 1024];

describe('generateKeyPair', () => {
  it('defaults to ML-KEM-768', () => {
    const keyPair = generateKeyPair();
    expect(keyPair.privateKey).toHaveLength(VECTORS[768].privateKeyLength);
    expect(keyPair.publicKey).toHaveLength(VECTORS[768].publicKeyLength);
  });

  it('generates a different key pair each time without a seed', () => {
    const first = generateKeyPair();
    const second = generateKeyPair();
    expect(bytesToHex(first.publicKey)).not.toBe(bytesToHex(second.publicKey));
  });

  it.each(LEVELS)(
    'generates deterministic known-answer keys from a seed at level %i',
    (level) => {
      const vector = VECTORS[level];
      const keyPair = generateKeyPair({
        level,
        seed: seedOf(vector.seedLength),
      });

      expect(keyPair.privateKey).toHaveLength(vector.privateKeyLength);
      expect(keyPair.publicKey).toHaveLength(vector.publicKeyLength);
      expect(bytesToHex(keyPair.publicKey.slice(0, 16))).toBe(
        vector.publicKeyPrefix,
      );
      expect(bytesToHex(keyPair.privateKey.slice(0, 16))).toBe(
        vector.privateKeyPrefix,
      );
    },
  );

  it('throws if the seed length is wrong', () => {
    expect(() => generateKeyPair({ seed: new Uint8Array(63) })).toThrow(
      'Invalid seed length: Seed must be exactly 64 bytes for ML-KEM-768.',
    );
  });

  it('throws if the level is unsupported', () => {
    expect(() =>
      generateKeyPair({ level: 99 as unknown as MlKemLevel }),
    ).toThrow('Invalid ML-KEM level: Level must be one of 512, 768, or 1024.');
  });
});

describe('encapsulate and decapsulate', () => {
  it('derives the same shared secret on both sides', () => {
    const { privateKey, publicKey } = generateKeyPair();
    const { cipherText, sharedSecret } = encapsulate(publicKey);

    expect(cipherText).toHaveLength(VECTORS[768].cipherTextLength);
    expect(sharedSecret).toHaveLength(32);
    expect(bytesToHex(decapsulate(privateKey, cipherText))).toBe(
      bytesToHex(sharedSecret),
    );
  });

  it('accepts an ArrayBuffer public key', () => {
    const { privateKey, publicKey } = generateKeyPair();
    const { cipherText, sharedSecret } = encapsulate(publicKey.buffer);
    expect(bytesToHex(decapsulate(privateKey, cipherText))).toBe(
      bytesToHex(sharedSecret),
    );
  });

  it('returns a different secret for the wrong private key', () => {
    const { publicKey } = generateKeyPair();
    const other = generateKeyPair();
    const { cipherText, sharedSecret } = encapsulate(publicKey);
    expect(bytesToHex(decapsulate(other.privateKey, cipherText))).not.toBe(
      bytesToHex(sharedSecret),
    );
  });

  it('throws if the public key length is wrong', () => {
    expect(() => encapsulate(new Uint8Array(10))).toThrow(
      'Invalid public key length: Public key must be exactly 1184 bytes for ML-KEM-768.',
    );
  });

  it('throws if the private key length is wrong', () => {
    const { publicKey } = generateKeyPair();
    const { cipherText } = encapsulate(publicKey);
    expect(() => decapsulate(new Uint8Array(10), cipherText)).toThrow(
      'Invalid private key length: Private key must be exactly 2400 bytes for ML-KEM-768.',
    );
  });

  it('throws if the cipher text length is wrong', () => {
    const { privateKey } = generateKeyPair();
    expect(() => decapsulate(privateKey, new Uint8Array(10))).toThrow(
      'Invalid cipher text length: Cipher text must be exactly 1088 bytes for ML-KEM-768.',
    );
  });
});
