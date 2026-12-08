import { expand, extract } from '@noble/hashes/hkdf';
import { sha512 } from '@noble/hashes/sha2';

import type { PQKeyPair, PQSignatureAlgorithm } from './algorithm.js';

/** ERC-8499 salt of the root secret. */
const ROOT_SALT = 'HBKD/v1';

/** ERC-8499 purpose of a stateless key. */
const STATELESS_KEY_PURPOSE = 0x01;

/** Length of the seed of every key type defined here. */
const SEED_LENGTH = 32;

/** Definer prefix of the key types defined here, as ERC-8499 requires. */
const KEY_TYPE_DEFINER = 'metamask.io';

/**
 * Use of a key, so the keys of PQ accounts and of linked HD accounts are
 * independent and cannot be linked on-chain.
 */
export type PQKeyRole = 'account' | 'linked';

/**
 * Derive the ERC-8499 root secret from an SRP's BIP-39 seed.
 *
 * @param bip39Seed - BIP-39 seed of the SRP.
 * @returns 64-byte root secret.
 */
export function derivePQRoot(bip39Seed: Uint8Array): Uint8Array {
  return extract(sha512, bip39Seed, new TextEncoder().encode(ROOT_SALT));
}

/**
 * Get the ERC-8499 key type of a key, which names the definer, the algorithm
 * and its parameter set, the role and the key version.
 *
 * @param algorithm - Signature algorithm.
 * @param role - Role of the key.
 * @param version - Key version, incremented to rotate the key of an account.
 * @returns Key type.
 */
export function getPQKeyType(
  algorithm: PQSignatureAlgorithm,
  role: PQKeyRole,
  version: number,
): string {
  return `${KEY_TYPE_DEFINER}/${algorithm.keyType}/${role}/v${version}`;
}

/**
 * Derive the key pair of an account with the ERC-8499 stateless key seed
 * `HKDF-Expand(root, 0x01 || be32(account) || be16(L) || len8(type) || type, L)`.
 *
 * @param algorithm - Signature algorithm.
 * @param root - ERC-8499 root secret.
 * @param account - ERC-8499 account.
 * @param keyType - ERC-8499 key type, from {@link getPQKeyType}.
 * @returns Key pair.
 */
export async function derivePQKeyPair(
  algorithm: PQSignatureAlgorithm,
  root: Uint8Array,
  account: number,
  keyType: string,
): Promise<PQKeyPair> {
  const name = new TextEncoder().encode(keyType);
  const info = new Uint8Array(8 + name.length);
  const view = new DataView(info.buffer);

  view.setUint8(0, STATELESS_KEY_PURPOSE);
  view.setUint32(1, account);
  view.setUint16(5, SEED_LENGTH);
  view.setUint8(7, name.length);
  info.set(name, 8);

  return await algorithm.keygen(expand(sha512, root, info, SEED_LENGTH));
}
