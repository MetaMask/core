import { base64ToBytes, hexToBytes, stringToBytes } from '@metamask/byte-utils';
import { describe, expect, it } from 'vitest';

import wptVectors from '../../tests/ml-dsa-wpt-vectors.json';
import * as mlDsa44 from './ml-dsa-44.js';
import * as mlDsa65 from './ml-dsa-65.js';
import * as mlDsa87 from './ml-dsa-87.js';

// Test vectors from the Web Platform Tests WebCrypto ML-DSA suite, which is
// also used by Node.js. See https://github.com/web-platform-tests/wpt/blob/master/WebCryptoAPI/modern-algos/sign_verify/mldsa_vectors.js.
const message = stringToBytes(
  'ML-DSA test message for signing and verification. This is a test of ML-DSA implementation.',
);
const { vectors } = wptVectors as {
  vectors: {
    algorithm: keyof typeof VARIANTS;
    seed: string;
    publicKey: string;
    signature: string;
  }[];
};

const VARIANTS = {
  'ML-DSA-44': {
    implementation: mlDsa44,
    publicKeyLength: 1312,
    signatureLength: 2420,
  },
  'ML-DSA-65': {
    implementation: mlDsa65,
    publicKeyLength: 1952,
    signatureLength: 3309,
  },
  'ML-DSA-87': {
    implementation: mlDsa87,
    publicKeyLength: 2592,
    signatureLength: 4627,
  },
};

describe.each(vectors)('$algorithm', (vector) => {
  const { algorithm } = vector;
  const { implementation, publicKeyLength, signatureLength } =
    VARIANTS[algorithm];
  const seed = hexToBytes(vector.seed);
  const publicKey = base64ToBytes(vector.publicKey);
  const signature = base64ToBytes(vector.signature);

  describe('generateKeyPair', () => {
    it('generates a key pair with the expected lengths', async () => {
      const keyPair = await implementation.generateKeyPair();

      expect(keyPair.privateKey).toHaveLength(32);
      expect(keyPair.publicKey).toHaveLength(publicKeyLength);
    });

    it('generates a key pair that can sign and verify', async () => {
      const keyPair = await implementation.generateKeyPair();
      const result = await implementation.sign(keyPair.privateKey, message);

      expect(
        await implementation.verify(keyPair.publicKey, result, message),
      ).toBe(true);
    });

    it('generates a different key pair each time', async () => {
      const first = await implementation.generateKeyPair();
      const second = await implementation.generateKeyPair();

      expect(first.privateKey).not.toStrictEqual(second.privateKey);
      expect(first.publicKey).not.toStrictEqual(second.publicKey);
    });
  });

  describe('getPublicKey', () => {
    it('derives the WPT public key from the WPT seed', async () => {
      expect(await implementation.getPublicKey(seed)).toStrictEqual(publicKey);
    });

    it('throws if the seed is not 32 bytes', async () => {
      await expect(
        implementation.getPublicKey(new Uint8Array(31)),
      ).rejects.toThrow(
        'Invalid seed length: Seed must be exactly 32 bytes for ML-DSA.',
      );
    });
  });

  describe('sign', () => {
    it('produces a signature that verifies against the WPT public key', async () => {
      const result = await implementation.sign(seed, message);

      expect(result).toHaveLength(signatureLength);
      expect(await implementation.verify(publicKey, result, message)).toBe(
        true,
      );
    });

    it('throws if the seed is not 32 bytes', async () => {
      await expect(
        implementation.sign(new Uint8Array(31), message),
      ).rejects.toThrow(
        'Invalid seed length: Seed must be exactly 32 bytes for ML-DSA.',
      );
    });
  });

  describe('verify', () => {
    it('verifies the WPT signature', async () => {
      expect(await implementation.verify(publicKey, signature, message)).toBe(
        true,
      );
    });

    it('returns false if the data was modified', async () => {
      expect(
        await implementation.verify(
          publicKey,
          signature,
          stringToBytes('a different message'),
        ),
      ).toBe(false);
    });

    it('returns false if the signature was modified', async () => {
      expect(
        await implementation.verify(
          publicKey,
          new Uint8Array(signatureLength),
          message,
        ),
      ).toBe(false);
    });

    it(`throws if the public key is not ${publicKeyLength} bytes`, async () => {
      await expect(
        implementation.verify(publicKey.slice(1), signature, message),
      ).rejects.toThrow(
        `Invalid public key length: Public key must be exactly ${publicKeyLength} bytes for ${algorithm}.`,
      );
    });

    it(`throws if the signature is not ${signatureLength} bytes`, async () => {
      await expect(
        implementation.verify(
          publicKey,
          new Uint8Array([1, 2, 3, 4, 5]),
          message,
        ),
      ).rejects.toThrow(
        `Invalid signature length: Signature must be exactly ${signatureLength} bytes for ${algorithm}.`,
      );
    });
  });
});
