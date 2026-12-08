import { hmac } from '@noble/hashes/hmac';
import { sha256 } from '@noble/hashes/sha2';

import type { PQKeyPair, PQSignatureAlgorithm } from './algorithm.js';

/**
 * Derive a PQ derivation root from an SRP's BIP-39 seed.
 * Each domain gives independent keys from the same SRP.
 *
 * @param domain - Domain separation label.
 * @param bip39Seed - BIP-39 seed of the SRP.
 * @returns 32-byte root.
 */
export function derivePQRoot(
  domain: string,
  bip39Seed: Uint8Array,
): Uint8Array {
  return hmac(sha256, new TextEncoder().encode(domain), bip39Seed);
}

/**
 * Derive the key pair at an index, generated from `HMAC-SHA256(root, uint32be(index))`.
 *
 * @param algorithm - Signature algorithm.
 * @param root - Derivation root.
 * @param index - Account index.
 * @returns Key pair.
 */
export async function derivePQKeyPair(
  algorithm: PQSignatureAlgorithm,
  root: Uint8Array,
  index: number,
): Promise<PQKeyPair> {
  const indexBytes = new Uint8Array(4);
  new DataView(indexBytes.buffer).setUint32(0, index);

  return await algorithm.keygen(hmac(sha256, root, indexBytes));
}
