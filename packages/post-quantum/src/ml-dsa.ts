import { ml_dsa44, ml_dsa65, ml_dsa87 } from '@noble/post-quantum/ml-dsa.js';
import type { DSA } from '@noble/post-quantum/ml-dsa.js';

import type { PqKeyPair } from './types.js';
import { assertByteLength, toUint8Array } from './utils.js';

// FIPS 204 Module-Lattice-Based Digital Signature Standard (ML-DSA).
// https://csrc.nist.gov/pubs/fips/204/final

/**
 * The supported ML-DSA security levels. Higher numbers denote larger
 * parameters and a higher security category.
 */
export type MlDsaLevel = 44 | 65 | 87;

/**
 * Options accepted by the ML-DSA signing and verification functions.
 */
export type MlDsaOptions = {
  /** The ML-DSA security level to use. Defaults to 65. */
  level?: MlDsaLevel;
  /** An optional context string bound into the signature. */
  context?: BufferSource;
};

/**
 * Options accepted by the ML-DSA key generation function.
 */
export type MlDsaKeyPairOptions = {
  /** The ML-DSA security level to use. Defaults to 65. */
  level?: MlDsaLevel;
  /** An optional 32-byte seed for deterministic key generation. */
  seed?: BufferSource;
};

type Parameters = {
  algorithm: DSA;
  scheme: string;
  lengths: {
    seed: number;
    privateKey: number;
    publicKey: number;
    signature: number;
  };
};

// Byte lengths are fixed by FIPS 204. They are declared here rather than read
// from the library so the values are explicit and type-checked, and the tests
// exercise them against the real key material the library produces.
const PARAMETERS: Record<MlDsaLevel, Parameters> = {
  44: {
    algorithm: ml_dsa44,
    scheme: 'ML-DSA-44',
    lengths: { seed: 32, privateKey: 2560, publicKey: 1312, signature: 2420 },
  },
  65: {
    algorithm: ml_dsa65,
    scheme: 'ML-DSA-65',
    lengths: { seed: 32, privateKey: 4032, publicKey: 1952, signature: 3309 },
  },
  87: {
    algorithm: ml_dsa87,
    scheme: 'ML-DSA-87',
    lengths: { seed: 32, privateKey: 4896, publicKey: 2592, signature: 4627 },
  },
};

const DEFAULT_LEVEL: MlDsaLevel = 65;

/**
 * Resolve the implementation, scheme label, and byte lengths for a level.
 *
 * @param level - The requested ML-DSA security level.
 * @returns The matching parameters.
 * @throws If `level` is not one of the supported ML-DSA levels.
 */
function getParameters(level: MlDsaLevel): Parameters {
  const parameters = PARAMETERS[level];
  if (!parameters) {
    throw new Error(
      'Invalid ML-DSA level: Level must be one of 44, 65, or 87.',
    );
  }
  return parameters;
}

/**
 * Generate an ML-DSA key pair, optionally from a deterministic seed.
 *
 * @param options - Key generation options.
 * @returns The ML-DSA private key and public key.
 * @throws If a seed is provided with the wrong length.
 */
export function generateKeyPair(options?: MlDsaKeyPairOptions): PqKeyPair {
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
 * Derive the ML-DSA public key corresponding to a private key.
 *
 * @param privateKey - The ML-DSA private key.
 * @param options - Options selecting the ML-DSA level.
 * @returns The ML-DSA public key.
 * @throws If the private key has the wrong length for the level.
 */
export function getPublicKey(
  privateKey: BufferSource,
  options?: Pick<MlDsaOptions, 'level'>,
): Uint8Array<ArrayBuffer> {
  const { algorithm, scheme, lengths } = getParameters(
    options?.level ?? DEFAULT_LEVEL,
  );
  const secretKey = toUint8Array(privateKey);
  assertByteLength('private key', secretKey, lengths.privateKey, scheme);
  return toUint8Array(algorithm.getPublicKey(secretKey));
}

/**
 * Sign a message with an ML-DSA private key.
 *
 * @param privateKey - The ML-DSA private key.
 * @param message - The message to sign.
 * @param options - Signing options.
 * @returns The ML-DSA signature.
 * @throws If the private key has the wrong length for the level.
 */
export function sign(
  privateKey: BufferSource,
  message: BufferSource,
  options?: MlDsaOptions,
): Uint8Array<ArrayBuffer> {
  const { algorithm, scheme, lengths } = getParameters(
    options?.level ?? DEFAULT_LEVEL,
  );
  const secretKey = toUint8Array(privateKey);
  assertByteLength('private key', secretKey, lengths.privateKey, scheme);
  const data = toUint8Array(message);

  if (options?.context !== undefined) {
    return toUint8Array(
      algorithm.sign(data, secretKey, {
        context: toUint8Array(options.context),
      }),
    );
  }
  return toUint8Array(algorithm.sign(data, secretKey));
}

/**
 * Verify an ML-DSA signature over a message.
 *
 * @param publicKey - The ML-DSA public key.
 * @param signature - The ML-DSA signature to verify.
 * @param message - The message the signature covers.
 * @param options - Verification options.
 * @returns `true` when the signature is valid, otherwise `false`.
 * @throws If the public key or signature has the wrong length for the level.
 */
export function verify(
  publicKey: BufferSource,
  signature: BufferSource,
  message: BufferSource,
  options?: MlDsaOptions,
): boolean {
  const { algorithm, scheme, lengths } = getParameters(
    options?.level ?? DEFAULT_LEVEL,
  );
  const key = toUint8Array(publicKey);
  assertByteLength('public key', key, lengths.publicKey, scheme);
  const signatureBytes = toUint8Array(signature);
  assertByteLength('signature', signatureBytes, lengths.signature, scheme);
  const data = toUint8Array(message);

  if (options?.context !== undefined) {
    return algorithm.verify(signatureBytes, data, key, {
      context: toUint8Array(options.context),
    });
  }
  return algorithm.verify(signatureBytes, data, key);
}
