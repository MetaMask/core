import { bytesToHex, stringToBytes } from '@metamask/utils';
import { describe, expect, it } from 'vitest';

import type { SlhDsaParameterSet } from './slh-dsa.js';
import { generateKeyPair, sign, verify } from './slh-dsa.js';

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
  SlhDsaParameterSet,
  {
    seedLength: number;
    privateKeyLength: number;
    publicKeyLength: number;
    signatureLength: number;
    publicKeyPrefix: string;
  }
> = {
  'sha2-128s': {
    seedLength: 48,
    privateKeyLength: 64,
    publicKeyLength: 32,
    signatureLength: 7856,
    publicKeyPrefix: '0xe1e8eff6fd040b121920272e353c434a',
  },
  'sha2-128f': {
    seedLength: 48,
    privateKeyLength: 64,
    publicKeyLength: 32,
    signatureLength: 17088,
    publicKeyPrefix: '0xe1e8eff6fd040b121920272e353c434a',
  },
  'sha2-192f': {
    seedLength: 72,
    privateKeyLength: 96,
    publicKeyLength: 48,
    signatureLength: 35664,
    publicKeyPrefix: '0x51585f666d747b828990979ea5acb3ba',
  },
  'sha2-256f': {
    seedLength: 96,
    privateKeyLength: 128,
    publicKeyLength: 64,
    signatureLength: 49856,
    publicKeyPrefix: '0xc1c8cfd6dde4ebf2f900070e151c232a',
  },
};

const PARAMETER_SETS = Object.keys(VECTORS) as SlhDsaParameterSet[];

describe('generateKeyPair', () => {
  it('defaults to SLH-DSA-SHA2-128s', () => {
    const keyPair = generateKeyPair();
    expect(keyPair.privateKey).toHaveLength(
      VECTORS['sha2-128s'].privateKeyLength,
    );
    expect(keyPair.publicKey).toHaveLength(
      VECTORS['sha2-128s'].publicKeyLength,
    );
  });

  it('generates a different key pair each time without a seed', () => {
    const first = generateKeyPair();
    const second = generateKeyPair();
    expect(bytesToHex(first.publicKey)).not.toBe(bytesToHex(second.publicKey));
  });

  it.each(PARAMETER_SETS)(
    'generates deterministic known-answer keys from a seed for %s',
    (parameterSet) => {
      const vector = VECTORS[parameterSet];
      const keyPair = generateKeyPair({
        parameterSet,
        seed: seedOf(vector.seedLength),
      });

      expect(keyPair.privateKey).toHaveLength(vector.privateKeyLength);
      expect(keyPair.publicKey).toHaveLength(vector.publicKeyLength);
      expect(bytesToHex(keyPair.publicKey.slice(0, 16))).toBe(
        vector.publicKeyPrefix,
      );
    },
  );

  it('throws if the seed length is wrong', () => {
    expect(() => generateKeyPair({ seed: new Uint8Array(10) })).toThrow(
      'Invalid seed length: Seed must be exactly 48 bytes for SLH-DSA-SHA2-128s.',
    );
  });

  it('throws if the parameter set is unsupported', () => {
    expect(() =>
      generateKeyPair({
        parameterSet: 'sha2-512x' as unknown as SlhDsaParameterSet,
      }),
    ).toThrow(
      'Invalid SLH-DSA parameter set: Parameter set must be one of sha2-128s, sha2-128f, sha2-192f, or sha2-256f.',
    );
  });
});

describe('sign and verify', () => {
  const parameterSet: SlhDsaParameterSet = 'sha2-128f';

  it('signs and verifies a message', () => {
    const { privateKey, publicKey } = generateKeyPair({ parameterSet });
    const message = stringToBytes('quantova');
    const signature = sign(privateKey, message, { parameterSet });

    expect(signature).toHaveLength(VECTORS[parameterSet].signatureLength);
    expect(verify(publicKey, signature, message, { parameterSet })).toBe(true);
  });

  it('returns false for a tampered signature', () => {
    const { privateKey, publicKey } = generateKeyPair({ parameterSet });
    const message = stringToBytes('quantova');
    const signature = sign(privateKey, message, { parameterSet });
    signature[0] = (signature[0] + 1) % 256;
    expect(verify(publicKey, signature, message, { parameterSet })).toBe(false);
  });

  it('binds a context so a different context does not verify', () => {
    const { privateKey, publicKey } = generateKeyPair({ parameterSet });
    const message = stringToBytes('quantova');
    const context = stringToBytes('context-a');
    const signature = sign(privateKey, message, { parameterSet, context });

    expect(
      verify(publicKey, signature, message, { parameterSet, context }),
    ).toBe(true);
    expect(verify(publicKey, signature, message, { parameterSet })).toBe(false);
  });

  it('signs and verifies with the default parameter set', () => {
    const { privateKey, publicKey } = generateKeyPair();
    const message = stringToBytes('quantova');
    const signature = sign(privateKey, message);
    expect(verify(publicKey, signature, message)).toBe(true);
  }, 60000);

  it('throws if the private key length is wrong when signing', () => {
    expect(() =>
      sign(new Uint8Array(10), stringToBytes('x'), { parameterSet }),
    ).toThrow(
      'Invalid private key length: Private key must be exactly 64 bytes for SLH-DSA-SHA2-128f.',
    );
  });

  it('throws if the public key length is wrong when verifying', () => {
    const { privateKey } = generateKeyPair({ parameterSet });
    const signature = sign(privateKey, stringToBytes('quantova'), {
      parameterSet,
    });
    expect(() =>
      verify(new Uint8Array(10), signature, stringToBytes('x'), {
        parameterSet,
      }),
    ).toThrow(
      'Invalid public key length: Public key must be exactly 32 bytes for SLH-DSA-SHA2-128f.',
    );
  });

  it('throws if the signature length is wrong when verifying', () => {
    const { publicKey } = generateKeyPair({ parameterSet });
    expect(() =>
      verify(publicKey, new Uint8Array(10), stringToBytes('x'), {
        parameterSet,
      }),
    ).toThrow(
      'Invalid signature length: Signature must be exactly 17088 bytes for SLH-DSA-SHA2-128f.',
    );
  });
});
