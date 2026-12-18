import type { Encapsulation, KeyPair } from '../types.js';
import * as shared from './shared.js';

const ALGORITHM = 'ML-KEM-1024';

/**
 * Generate a new random ML-KEM-1024 key pair.
 *
 * @returns The 64-byte ML-KEM-1024 seed (`d || z`) as the private key, and the
 * 1568-byte encapsulation key as the public key.
 */
export async function generateKeyPair(): Promise<KeyPair> {
  return await shared.generateKeyPair(ALGORITHM);
}

/**
 * Derive the ML-KEM-1024 encapsulation key corresponding to a seed.
 *
 * @param seed - The 64-byte ML-KEM-1024 seed (`d || z`).
 * @returns The 1568-byte ML-KEM-1024 encapsulation key.
 */
export async function getPublicKey(
  seed: BufferSource,
): Promise<Uint8Array<ArrayBuffer>> {
  return await shared.getPublicKey(ALGORITHM, seed);
}

/**
 * Generate a shared secret and a ciphertext that encapsulates it for the
 * holder of the seed matching the given public key.
 *
 * @param publicKey - The 1568-byte ML-KEM-1024 encapsulation key.
 * @returns The 1568-byte ciphertext and the 32-byte shared secret.
 */
export async function encapsulate(
  publicKey: BufferSource,
): Promise<Encapsulation> {
  return await shared.encapsulate(ALGORITHM, publicKey);
}

/**
 * Recover the shared secret from a ciphertext using the seed. A
 * well-formed ciphertext that was not produced for this seed yields a
 * pseudorandom secret rather than an error (implicit rejection, FIPS 203).
 *
 * @param seed - The 64-byte ML-KEM-1024 seed (`d || z`).
 * @param ciphertext - The 1568-byte ciphertext.
 * @returns The 32-byte shared secret.
 */
export async function decapsulate(
  seed: BufferSource,
  ciphertext: BufferSource,
): Promise<Uint8Array<ArrayBuffer>> {
  return await shared.decapsulate(ALGORITHM, seed, ciphertext);
}
