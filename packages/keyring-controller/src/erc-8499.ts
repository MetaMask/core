import { expand, extract } from '@noble/hashes/hkdf';
import { sha512 } from '@noble/hashes/sha2';

/** Salt of the root secret. */
const ROOT_SALT = new TextEncoder().encode('HBKD/v1');

/** Purpose of a stateless key seed. */
const STATELESS_KEY_PURPOSE = 0x01;

/** Maximum output of HKDF-SHA512, in bytes. */
const MAX_SEED_LENGTH = 255 * 64;

/** Maximum account, as it is encoded in 4 bytes. */
const MAX_ACCOUNT = 0xffffffff;

/** Maximum key type length, as it is encoded in 1 byte. */
const MAX_KEY_TYPE_LENGTH = 0xff;

/** Options to derive a stateless key seed. */
export type Erc8499KeySeedOptions = {
  /** Account, so each account has independent keys. */
  account: number;

  /** Key type, naming its definer, algorithm and parameters. */
  keyType: string;

  /** Seed length, in bytes. */
  length: number;

  /** Root secret, from {@link deriveErc8499Root}. */
  root: Uint8Array;
};

/**
 * Derive the ERC-8499 root secret of an SRP, as
 * `HKDF-Extract(salt = "HBKD/v1", ikm = bip39Seed)` with SHA-512.
 *
 * @param bip39Seed - BIP-39 seed of the SRP, including any passphrase.
 * @returns 64-byte root secret.
 */
export function deriveErc8499Root(bip39Seed: Uint8Array): Uint8Array {
  return extract(sha512, bip39Seed, ROOT_SALT);
}

/**
 * Derive an ERC-8499 stateless key seed, as
 * `HKDF-Expand(root, 0x01 || be32(account) || be16(length) || len8(keyType) || keyType, length)`
 * with SHA-512.
 *
 * @param options - Options.
 * @param options.account - Account, from 0 to 2^32 - 1.
 * @param options.keyType - Key type, from 1 to 255 bytes in UTF-8.
 * @param options.length - Seed length, from 1 to 16320 bytes.
 * @param options.root - Root secret.
 * @returns Key seed.
 */
export function deriveErc8499KeySeed({
  account,
  keyType,
  length,
  root,
}: Erc8499KeySeedOptions): Uint8Array {
  const name = new TextEncoder().encode(keyType);

  if (!Number.isInteger(account) || account < 0 || account > MAX_ACCOUNT) {
    throw new Error(`Invalid ERC-8499 account: ${account}`);
  }

  if (name.length === 0 || name.length > MAX_KEY_TYPE_LENGTH) {
    throw new Error(`Invalid ERC-8499 key type: ${keyType}`);
  }

  if (!Number.isInteger(length) || length < 1 || length > MAX_SEED_LENGTH) {
    throw new Error(`Invalid ERC-8499 seed length: ${length}`);
  }

  const info = new Uint8Array(8 + name.length);
  const view = new DataView(info.buffer);

  view.setUint8(0, STATELESS_KEY_PURPOSE);
  view.setUint32(1, account);
  view.setUint16(5, length);
  view.setUint8(7, name.length);
  info.set(name, 8);

  return expand(sha512, root, info, length);
}
