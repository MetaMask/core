import { deriveErc8499KeySeed } from '../erc-8499.js';
import type { PQKeyPair, PQSignatureAlgorithm } from './algorithm.js';

/** Default length of the key generation seed. */
const DEFAULT_SEED_LENGTH = 32;

/** Definer prefix of the key types defined here, as ERC-8499 requires. */
const KEY_TYPE_DEFINER = 'metamask.io';

/**
 * Use of a key, so the keys of PQ accounts and of HD accounts of an SRP are
 * independent and cannot be linked on-chain. `linked` is the role of HD
 * account keys, its name kept for derivation stability.
 */
export type PQKeyRole = 'account' | 'linked';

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
 * Derive the key pair of an account from its ERC-8499 stateless key seed.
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
  return await algorithm.keygen(
    deriveErc8499KeySeed({
      account,
      keyType,
      length: algorithm.seedLength ?? DEFAULT_SEED_LENGTH,
      root,
    }),
  );
}
