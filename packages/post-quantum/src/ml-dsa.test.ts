import { bytesToHex, stringToBytes } from '@metamask/utils';
import { describe, expect, it } from 'vitest';

import type { MlDsaLevel } from './ml-dsa.js';
import { generateKeyPair, getPublicKey, sign, verify } from './ml-dsa.js';

/**
 * Build a deterministic seed of a given length.
 *
 * @param length - The number of bytes to produce.
 * @returns A deterministic byte array.
 */
function seedOf(length: number): Uint8Array<ArrayBuffer> {
  return Uint8Array.from({ length }, (_, index) => (index * 7 + 1) % 256);
}

// Known-answer vectors from the deterministic seed above, pinned so a change in
// the underlying implementation is caught.
const VECTORS: Record<
  MlDsaLevel,
  {
    seedLength: number;
    privateKeyLength: number;
    publicKeyLength: number;
    signatureLength: number;
    prefix: string;
  }
> = {
  44: {
    seedLength: 32,
    privateKeyLength: 2560,
    publicKeyLength: 1312,
    signatureLength: 2420,
    prefix: '0x8bf92c62d16839f85d79efb7a92b2c7f',
  },
  65: {
    seedLength: 32,
    privateKeyLength: 4032,
    publicKeyLength: 1952,
    signatureLength: 3309,
    prefix: '0x67557452e64c508f80d6c25cec3aa4bc',
  },
  87: {
    seedLength: 32,
    privateKeyLength: 4896,
    publicKeyLength: 2592,
    signatureLength: 4627,
    prefix: '0xe3d83ad7a5d3463bc535f46168547e06',
  },
};

const LEVELS: MlDsaLevel[] = [44, 65, 87];

describe('generateKeyPair', () => {
  it('defaults to ML-DSA-65', () => {
    const keyPair = generateKeyPair();
    expect(keyPair.privateKey).toHaveLength(VECTORS[65].privateKeyLength);
    expect(keyPair.publicKey).toHaveLength(VECTORS[65].publicKeyLength);
  });

  it('generates a different key pair each time without a seed', () => {
    const first = generateKeyPair();
    const second = generateKeyPair();
    expect(bytesToHex(first.privateKey)).not.toBe(
      bytesToHex(second.privateKey),
    );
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
      expect(bytesToHex(keyPair.publicKey.slice(0, 16))).toBe(vector.prefix);

      const repeat = generateKeyPair({
        level,
        seed: seedOf(vector.seedLength),
      });
      expect(bytesToHex(repeat.privateKey)).toBe(
        bytesToHex(keyPair.privateKey),
      );
    },
  );

  it('throws if the seed length is wrong', () => {
    expect(() =>
      generateKeyPair({ level: 65, seed: new Uint8Array(31) }),
    ).toThrow(
      'Invalid seed length: Seed must be exactly 32 bytes for ML-DSA-65.',
    );
  });

  it('throws if the level is unsupported', () => {
    expect(() =>
      generateKeyPair({ level: 99 as unknown as MlDsaLevel }),
    ).toThrow('Invalid ML-DSA level: Level must be one of 44, 65, or 87.');
  });
});

describe('getPublicKey', () => {
  it('derives the public key that key generation produced', () => {
    const { privateKey, publicKey } = generateKeyPair({ seed: seedOf(32) });
    expect(bytesToHex(getPublicKey(privateKey))).toBe(bytesToHex(publicKey));
  });

  it('accepts an ArrayBuffer private key', () => {
    const { privateKey, publicKey } = generateKeyPair({ seed: seedOf(32) });
    expect(bytesToHex(getPublicKey(privateKey.buffer))).toBe(
      bytesToHex(publicKey),
    );
  });

  it('throws if the private key length is wrong', () => {
    expect(() => getPublicKey(new Uint8Array(10))).toThrow(
      'Invalid private key length: Private key must be exactly 4032 bytes for ML-DSA-65.',
    );
  });
});

describe('sign and verify', () => {
  it('signs and verifies a message', () => {
    const { privateKey, publicKey } = generateKeyPair({ seed: seedOf(32) });
    const message = stringToBytes('quantova');
    const signature = sign(privateKey, message);

    expect(signature).toHaveLength(VECTORS[65].signatureLength);
    expect(verify(publicKey, signature, message)).toBe(true);
  });

  it('accepts DataView inputs', () => {
    const { privateKey, publicKey } = generateKeyPair({ seed: seedOf(32) });
    const message = stringToBytes('quantova');
    const signature = sign(
      new DataView(privateKey.buffer),
      new DataView(message.buffer),
    );
    expect(verify(publicKey, signature, message)).toBe(true);
  });

  it('returns false for a tampered signature', () => {
    const { privateKey, publicKey } = generateKeyPair({ seed: seedOf(32) });
    const message = stringToBytes('quantova');
    const signature = sign(privateKey, message);
    signature[0] = (signature[0] + 1) % 256;
    expect(verify(publicKey, signature, message)).toBe(false);
  });

  it('returns false when the message does not match', () => {
    const { privateKey, publicKey } = generateKeyPair({ seed: seedOf(32) });
    const signature = sign(privateKey, stringToBytes('quantova'));
    expect(verify(publicKey, signature, stringToBytes('other'))).toBe(false);
  });

  it('binds a context so a different context does not verify', () => {
    const { privateKey, publicKey } = generateKeyPair({ seed: seedOf(32) });
    const message = stringToBytes('quantova');
    const context = stringToBytes('context-a');
    const signature = sign(privateKey, message, { context });

    expect(verify(publicKey, signature, message, { context })).toBe(true);
    expect(verify(publicKey, signature, message)).toBe(false);
    expect(
      verify(publicKey, signature, message, {
        context: stringToBytes('context-b'),
      }),
    ).toBe(false);
  });

  it('throws if the public key length is wrong', () => {
    const { privateKey } = generateKeyPair({ seed: seedOf(32) });
    const signature = sign(privateKey, stringToBytes('quantova'));
    expect(() =>
      verify(new Uint8Array(10), signature, stringToBytes('x')),
    ).toThrow(
      'Invalid public key length: Public key must be exactly 1952 bytes for ML-DSA-65.',
    );
  });

  it('throws if the signature length is wrong', () => {
    const { publicKey } = generateKeyPair({ seed: seedOf(32) });
    expect(() =>
      verify(publicKey, new Uint8Array(10), stringToBytes('x')),
    ).toThrow(
      'Invalid signature length: Signature must be exactly 3309 bytes for ML-DSA-65.',
    );
  });

  it('throws if the private key length is wrong when signing', () => {
    expect(() => sign(new Uint8Array(10), stringToBytes('x'))).toThrow(
      'Invalid private key length: Private key must be exactly 4032 bytes for ML-DSA-65.',
    );
  });
});
