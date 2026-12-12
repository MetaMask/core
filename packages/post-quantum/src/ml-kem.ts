import {
  ml_kem512,
  ml_kem768,
  ml_kem1024,
} from '@noble/post-quantum/ml-kem.js';
import type { KEM } from '@noble/post-quantum/utils.js';

import type { PqKeyPair } from './types.js';
import { assertByteLength, toUint8Array } from './utils.js';

// FIPS 203 Module-Lattice-Based Key-Encapsulation Mechanism Standard (ML-KEM).
// https://csrc.nist.gov/pubs/fips/203/final

/**
 * The supported ML-KEM security levels. Higher numbers denote larger
 * parameters and a higher security category.
 */
export type MlKemLevel = 512 | 768 | 1024;

/**
 * Options accepted by the ML-KEM key generation function.
 */
export type MlKemKeyPairOptions = {
  /** The ML-KEM security level to use. Defaults to 768. */
  level?: MlKemLevel;
  /** An optional 64-byte seed for deterministic key generation. */
  seed?: BufferSource;
};

/**
 * The output of an ML-KEM encapsulation.
 */
export type MlKemEncapsulation = {
  /** The ciphertext to send to the holder of the private key. */
  cipherText: Uint8Array<ArrayBuffer>;
  /** The shared secret derived by the encapsulating party. */
  sharedSecret: Uint8Array<ArrayBuffer>;
};

type Parameters = {
  algorithm: KEM;
  scheme: string;
  lengths: {
    seed: number;
    privateKey: number;
    publicKey: number;
    cipherText: number;
  };
};

// Byte lengths are fixed by FIPS 203. They are declared here rather than read
// from the library so the values are explicit and type-checked, and the tests
// exercise them against the real key material the library produces.
const PARAMETERS: Record<MlKemLevel, Parameters> = {
  512: {
    algorithm: ml_kem512,
    scheme: 'ML-KEM-512',
    lengths: { seed: 64, privateKey: 1632, publicKey: 800, cipherText: 768 },
  },
  768: {
    algorithm: ml_kem768,
    scheme: 'ML-KEM-768',
    lengths: { seed: 64, privateKey: 2400, publicKey: 1184, cipherText: 1088 },
  },
  1024: {
    algorithm: ml_kem1024,
    scheme: 'ML-KEM-1024',
    lengths: { seed: 64, privateKey: 3168, publicKey: 1568, cipherText: 1568 },
  },
};

const DEFAULT_LEVEL: MlKemLevel = 768;

/**
 * Resolve the implementation, scheme label, and byte lengths for a level.
 *
 * @param level - The requested ML-KEM security level.
 * @returns The matching parameters.
 * @throws If `level` is not one of the supported ML-KEM levels.
 */
function getParameters(level: MlKemLevel): Parameters {
  const parameters = PARAMETERS[level];
  if (!parameters) {
    throw new Error(
      'Invalid ML-KEM level: Level must be one of 512, 768, or 1024.',
    );
  }
  return parameters;
}

/**
 * Generate an ML-KEM key pair, optionally from a deterministic seed.
 *
 * @param options - Key generation options.
 * @returns The ML-KEM private key and public key.
 * @throws If a seed is provided with the wrong length.
 */
export function generateKeyPair(options?: MlKemKeyPairOptions): PqKeyPair {
  const { algorithm, scheme, lengths } = getParameters(
    options?.level ?? DEFAULT_LEVEL,
  );

  if (options?.seed !== undefined) {
    const seed = toUint8Array(options.seed);
    assertByteLength('seed', seed, lengths.seed, scheme);
    const keyPair = algorithm.keygen(seed);
    return {
      privateKey: toUint8Array(keyPair.secretKey),
      publicKey: toUint8Array(keyPair.publicKey),
    };
  }

  const keyPair = algorithm.keygen();
  return {
    privateKey: toUint8Array(keyPair.secretKey),
    publicKey: toUint8Array(keyPair.publicKey),
  };
}

/**
 * Encapsulate a fresh shared secret to an ML-KEM public key.
 *
 * @param publicKey - The recipient ML-KEM public key.
 * @param options - Options selecting the ML-KEM level.
 * @returns The ciphertext and the shared secret.
 * @throws If the public key has the wrong length for the level.
 */
export function encapsulate(
  publicKey: BufferSource,
  options?: Pick<MlKemKeyPairOptions, 'level'>,
): MlKemEncapsulation {
  const { algorithm, scheme, lengths } = getParameters(
    options?.level ?? DEFAULT_LEVEL,
  );
  const key = toUint8Array(publicKey);
  assertByteLength('public key', key, lengths.publicKey, scheme);
  const { cipherText, sharedSecret } = algorithm.encapsulate(key);
  return {
    cipherText: toUint8Array(cipherText),
    sharedSecret: toUint8Array(sharedSecret),
  };
}

/**
 * Decapsulate a shared secret from an ML-KEM ciphertext.
 *
 * @param privateKey - The ML-KEM private key.
 * @param cipherText - The ciphertext produced by the encapsulating party.
 * @param options - Options selecting the ML-KEM level.
 * @returns The shared secret.
 * @throws If the private key or ciphertext has the wrong length for the level.
 */
export function decapsulate(
  privateKey: BufferSource,
  cipherText: BufferSource,
  options?: Pick<MlKemKeyPairOptions, 'level'>,
): Uint8Array<ArrayBuffer> {
  const { algorithm, scheme, lengths } = getParameters(
    options?.level ?? DEFAULT_LEVEL,
  );
  const secretKey = toUint8Array(privateKey);
  assertByteLength('private key', secretKey, lengths.privateKey, scheme);
  const encapsulated = toUint8Array(cipherText);
  assertByteLength('cipher text', encapsulated, lengths.cipherText, scheme);
  return toUint8Array(algorithm.decapsulate(encapsulated, secretKey));
}
