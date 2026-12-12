import {
  slh_dsa_sha2_128s,
  slh_dsa_sha2_128f,
  slh_dsa_sha2_192f,
  slh_dsa_sha2_256f,
} from '@noble/post-quantum/slh-dsa.js';
import type { SphincsSigner } from '@noble/post-quantum/slh-dsa.js';

import type { PqKeyPair } from './types.js';
import { assertByteLength, toUint8Array } from './utils.js';

// FIPS 205 Stateless Hash-Based Digital Signature Standard (SLH-DSA).
// https://csrc.nist.gov/pubs/fips/205/final

/**
 * The supported SLH-DSA parameter sets.
 */
export type SlhDsaParameterSet =
  | 'sha2-128s'
  | 'sha2-128f'
  | 'sha2-192f'
  | 'sha2-256f';

/**
 * Options accepted by the SLH-DSA signing and verification functions.
 */
export type SlhDsaOptions = {
  /** The SLH-DSA parameter set to use. Defaults to `sha2-128s`. */
  parameterSet?: SlhDsaParameterSet;
  /** An optional context string bound into the signature. */
  context?: BufferSource;
};

/**
 * Options accepted by the SLH-DSA key generation function.
 */
export type SlhDsaKeyPairOptions = {
  /** The SLH-DSA parameter set to use. Defaults to `sha2-128s`. */
  parameterSet?: SlhDsaParameterSet;
  /** An optional seed for deterministic key generation. */
  seed?: BufferSource;
};

type Parameters = {
  algorithm: SphincsSigner;
  scheme: string;
  lengths: {
    seed: number;
    privateKey: number;
    publicKey: number;
    signature: number;
  };
};

// Byte lengths are fixed by FIPS 205. They are declared here rather than read
// from the library so the values are explicit and type-checked, and the tests
// exercise them against the real key material the library produces.
const PARAMETERS: Record<SlhDsaParameterSet, Parameters> = {
  'sha2-128s': {
    algorithm: slh_dsa_sha2_128s,
    scheme: 'SLH-DSA-SHA2-128s',
    lengths: { seed: 48, privateKey: 64, publicKey: 32, signature: 7856 },
  },
  'sha2-128f': {
    algorithm: slh_dsa_sha2_128f,
    scheme: 'SLH-DSA-SHA2-128f',
    lengths: { seed: 48, privateKey: 64, publicKey: 32, signature: 17088 },
  },
  'sha2-192f': {
    algorithm: slh_dsa_sha2_192f,
    scheme: 'SLH-DSA-SHA2-192f',
    lengths: { seed: 72, privateKey: 96, publicKey: 48, signature: 35664 },
  },
  'sha2-256f': {
    algorithm: slh_dsa_sha2_256f,
    scheme: 'SLH-DSA-SHA2-256f',
    lengths: { seed: 96, privateKey: 128, publicKey: 64, signature: 49856 },
  },
};

const DEFAULT_PARAMETER_SET: SlhDsaParameterSet = 'sha2-128s';

/**
 * Resolve the implementation, scheme label, and byte lengths for a set.
 *
 * @param parameterSet - The requested SLH-DSA parameter set.
 * @returns The matching parameters.
 * @throws If `parameterSet` is not one of the supported parameter sets.
 */
function getParameters(parameterSet: SlhDsaParameterSet): Parameters {
  const parameters = PARAMETERS[parameterSet];
  if (!parameters) {
    throw new Error(
      'Invalid SLH-DSA parameter set: Parameter set must be one of sha2-128s, sha2-128f, sha2-192f, or sha2-256f.',
    );
  }
  return parameters;
}

/**
 * Generate an SLH-DSA key pair, optionally from a deterministic seed.
 *
 * @param options - Key generation options.
 * @returns The SLH-DSA private key and public key.
 * @throws If a seed is provided with the wrong length.
 */
export function generateKeyPair(options?: SlhDsaKeyPairOptions): PqKeyPair {
  const { algorithm, scheme, lengths } = getParameters(
    options?.parameterSet ?? DEFAULT_PARAMETER_SET,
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
 * Sign a message with an SLH-DSA private key.
 *
 * @param privateKey - The SLH-DSA private key.
 * @param message - The message to sign.
 * @param options - Signing options.
 * @returns The SLH-DSA signature.
 * @throws If the private key has the wrong length for the parameter set.
 */
export function sign(
  privateKey: BufferSource,
  message: BufferSource,
  options?: SlhDsaOptions,
): Uint8Array<ArrayBuffer> {
  const { algorithm, scheme, lengths } = getParameters(
    options?.parameterSet ?? DEFAULT_PARAMETER_SET,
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
 * Verify an SLH-DSA signature over a message.
 *
 * @param publicKey - The SLH-DSA public key.
 * @param signature - The SLH-DSA signature to verify.
 * @param message - The message the signature covers.
 * @param options - Verification options.
 * @returns `true` when the signature is valid, otherwise `false`.
 * @throws If the public key or signature has the wrong length for the set.
 */
export function verify(
  publicKey: BufferSource,
  signature: BufferSource,
  message: BufferSource,
  options?: SlhDsaOptions,
): boolean {
  const { algorithm, scheme, lengths } = getParameters(
    options?.parameterSet ?? DEFAULT_PARAMETER_SET,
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
