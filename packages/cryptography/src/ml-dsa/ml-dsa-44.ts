import * as shared from './shared.js';

const ALGORITHM = 'ML-DSA-44';

/**
 * Sign the given data using the ML-DSA-44 private key expanded from the given
 * seed.
 *
 * @param seed - The 32-byte ML-DSA seed.
 * @param data - The data to sign.
 * @returns The 2420-byte ML-DSA-44 signature.
 */
export async function sign(
  seed: BufferSource,
  data: BufferSource,
): Promise<Uint8Array<ArrayBuffer>> {
  return await shared.sign(seed, data, ALGORITHM);
}

/**
 * Verify an ML-DSA-44 signature.
 *
 * @param publicKey - The 1312-byte ML-DSA-44 public key.
 * @param signature - The 2420-byte signature to verify.
 * @param data - The signed data.
 * @returns `true` if the signature is valid, `false` otherwise.
 */
export async function verify(
  publicKey: BufferSource,
  signature: BufferSource,
  data: BufferSource,
): Promise<boolean> {
  return await shared.verify(publicKey, signature, data, ALGORITHM);
}
