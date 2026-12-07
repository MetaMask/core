import { ml_dsa44 as mlDsa44 } from '@noble/post-quantum/ml-dsa.js';

/** Post-quantum signature algorithm used by the keyring. */
export type PQSignatureAlgorithm = {
  /**
   * Generate a key pair deterministically from a 32-byte seed.
   *
   * @param seed - 32-byte seed.
   * @returns Key pair.
   */
  keygen: (seed: Uint8Array) => {
    publicKey: Uint8Array;
    secretKey: Uint8Array;
  };

  /** Algorithm name, e.g. `ML-DSA-44`. */
  name: string;

  /**
   * Sign a message.
   *
   * @param message - Message bytes.
   * @param secretKey - Secret key.
   * @returns Signature bytes.
   */
  sign: (message: Uint8Array, secretKey: Uint8Array) => Uint8Array;
};

/** ML-DSA-44 (NIST FIPS 204, security category 2). */
export const ML_DSA_44: PQSignatureAlgorithm = {
  keygen: (seed) => mlDsa44.keygen(seed),
  name: 'ML-DSA-44',
  sign: (message, secretKey) => mlDsa44.sign(message, secretKey),
};
