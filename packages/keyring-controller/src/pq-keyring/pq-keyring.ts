import type { Keyring } from '@metamask/keyring-utils';
import { bytesToHex, hexToBytes, isObject } from '@metamask/utils';
import type { Hex, Json } from '@metamask/utils';
import { hmac } from '@noble/hashes/hmac';
import { sha256 } from '@noble/hashes/sha2';

import type { FrameTransactionKeyring } from '../types.js';
import { ML_DSA_44 } from './algorithm.js';
import type { PQSignatureAlgorithm } from './algorithm.js';

/** Keyring type. */
export const PQ_KEYRING_TYPE = 'PQ Keyring';

const ROOT_DOMAIN = new TextEncoder().encode(
  'MetaMask PQ Keyring v1 ML-DSA-44',
);

export type PQKeyringOptions = {
  /** Signature algorithm. Defaults to ML-DSA-44. */
  algorithm?: PQSignatureAlgorithm;

  /**
   * Derive the account address controlled by a public key.
   *
   * @param publicKey - Public key.
   * @returns Account address.
   */
  getAddress: (publicKey: Hex) => Hex;
};

export type PQKeyringState = {
  /** Indices of the derived accounts. */
  indices: number[];

  /** Derivation root, from {@link getPQKeyringRoot}. */
  root: Hex;
};

type PQAccount = {
  address: Hex;
  index: number;
  publicKey: Hex;
  secretKey: Uint8Array;
};

/**
 * Experimental post-quantum keyring for EIP-8141 frame transaction accounts.
 *
 * Accounts are deterministic: account `i` uses the key pair generated from
 * `HMAC-SHA256(root, uint32be(i))`, where `root` is derived from the SRP's
 * BIP-39 seed by {@link getPQKeyringRoot}. Removed indices are reused, so
 * re-adding an account restores the same address.
 */
export class PQKeyring implements Keyring, Required<FrameTransactionKeyring> {
  static type = PQ_KEYRING_TYPE;

  type = PQ_KEYRING_TYPE;

  readonly #algorithm: PQSignatureAlgorithm;

  readonly #getAddress: (publicKey: Hex) => Hex;

  #accounts: PQAccount[] = [];

  #root?: Uint8Array;

  constructor({ algorithm = ML_DSA_44, getAddress }: PQKeyringOptions) {
    this.#algorithm = algorithm;
    this.#getAddress = getAddress;
  }

  async serialize(): Promise<Partial<PQKeyringState>> {
    if (!this.#root) {
      return {};
    }

    return {
      indices: this.#accounts.map((account) => account.index),
      root: bytesToHex(this.#root),
    };
  }

  async deserialize(state: Json = {}): Promise<void> {
    const { indices = [], root } = (
      isObject(state) ? state : {}
    ) as Partial<PQKeyringState>;

    this.#root = root ? hexToBytes(root) : undefined;
    this.#accounts = indices.map((index) => this.#createAccount(index));
  }

  async addAccounts(count: number): Promise<Hex[]> {
    const newAccounts: PQAccount[] = [];

    for (let i = 0; i < count; i++) {
      const account = this.#createAccount(this.#getNextIndex());
      this.#accounts.push(account);
      newAccounts.push(account);
    }

    return newAccounts.map((account) => account.address);
  }

  async getAccounts(): Promise<Hex[]> {
    return this.#accounts.map((account) => account.address);
  }

  removeAccount(address: Hex): void {
    this.#accounts = this.#accounts.filter(
      (account) => account.address !== address.toLowerCase(),
    );
  }

  /**
   * Get the public key of an account.
   *
   * @param address - Account address.
   * @returns Public key.
   */
  async getFramePublicKey(address: Hex): Promise<Hex> {
    return this.#getAccount(address).publicKey;
  }

  /**
   * Sign an EIP-8141 frame transaction signature hash.
   *
   * @param address - Account address.
   * @param hash - 32-byte signature hash.
   * @returns Signature.
   */
  async signFrameTransactionHash(address: Hex, hash: Hex): Promise<Hex> {
    const { secretKey } = this.#getAccount(address);
    return bytesToHex(this.#algorithm.sign(hexToBytes(hash), secretKey));
  }

  #createAccount(index: number): PQAccount {
    if (!this.#root) {
      throw new Error('PQ keyring has no root; create it from the SRP');
    }

    const indexBytes = new Uint8Array(4);
    new DataView(indexBytes.buffer).setUint32(0, index);

    const seed = hmac(sha256, this.#root, indexBytes);
    const { publicKey, secretKey } = this.#algorithm.keygen(seed);
    const publicKeyHex = bytesToHex(publicKey);

    return {
      address: this.#getAddress(publicKeyHex).toLowerCase() as Hex,
      index,
      publicKey: publicKeyHex,
      secretKey,
    };
  }

  #getNextIndex(): number {
    const used = new Set(this.#accounts.map((account) => account.index));
    let index = 0;

    while (used.has(index)) {
      index += 1;
    }

    return index;
  }

  #getAccount(address: string): PQAccount {
    const account = this.#accounts.find(
      (candidate) => candidate.address === address.toLowerCase(),
    );

    if (!account) {
      throw new Error(`PQ account not found: ${address}`);
    }

    return account;
  }
}

/**
 * Derive the PQ keyring root from an SRP's BIP-39 seed.
 *
 * @param bip39Seed - BIP-39 seed of the SRP.
 * @returns 32-byte root.
 */
export function getPQKeyringRoot(bip39Seed: Uint8Array): Hex {
  return bytesToHex(hmac(sha256, ROOT_DOMAIN, bip39Seed));
}
