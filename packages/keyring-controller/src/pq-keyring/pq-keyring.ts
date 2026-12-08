import type { Keyring } from '@metamask/keyring-utils';
import { bytesToHex, hexToBytes, isObject } from '@metamask/utils';
import type { Hex, Json } from '@metamask/utils';

import type { FrameTransactionKeyring } from '../types.js';
import { ML_DSA_44, getPQSignatureAlgorithm } from './algorithm.js';
import type { PQSignatureAlgorithm } from './algorithm.js';
import { derivePQKeyPair, derivePQRoot } from './derivation.js';

/** Keyring type. */
export const PQ_KEYRING_TYPE = 'PQ Keyring';

const ROOT_DOMAIN = 'MetaMask PQ Keyring v1 ML-DSA-44';

export type PQKeyringOptions = {
  /** Supported signature algorithms. Defaults to ML-DSA-44. */
  algorithms?: PQSignatureAlgorithm[];

  /**
   * Derive the account address controlled by a public key.
   *
   * @param publicKey - Public key.
   * @param algorithm - Signature algorithm name.
   * @returns Account address.
   */
  getAddress: (publicKey: Hex, algorithm: string) => Hex;
};

/** A derived account: its algorithm and its index among that algorithm's keys. */
export type PQKeyringAccount = {
  algorithm: string;
  index: number;
};

export type PQKeyringState = {
  /** Derived accounts. */
  accounts: PQKeyringAccount[];

  /** Derivation root, from {@link getPQKeyringRoot}. */
  root: Hex;
};

type PQAccount = PQKeyringAccount & {
  address: Hex;
  publicKey: Hex;
  secretKey: Uint8Array;
};

/**
 * Experimental post-quantum keyring for EIP-8141 frame transaction accounts.
 *
 * Each account has one signature algorithm, chosen when it is added, which
 * also determines its address. Accounts are deterministic: account `i` of an
 * algorithm uses the key pair generated from
 * `HMAC-SHA256(HMAC-SHA256(root, name), uint32be(i))`, where `root` is derived
 * from the SRP's BIP-39 seed by {@link getPQKeyringRoot}. Removed indices are
 * reused, so re-adding an account restores the same address.
 */
export class PQKeyring implements Keyring, Required<FrameTransactionKeyring> {
  static type = PQ_KEYRING_TYPE;

  type = PQ_KEYRING_TYPE;

  readonly #algorithms: PQSignatureAlgorithm[];

  readonly #getAddress: (publicKey: Hex, algorithm: string) => Hex;

  #accounts: PQAccount[] = [];

  #root?: Uint8Array;

  constructor({ algorithms = [ML_DSA_44], getAddress }: PQKeyringOptions) {
    this.#algorithms = algorithms;
    this.#getAddress = getAddress;
  }

  async serialize(): Promise<Partial<PQKeyringState>> {
    if (!this.#root) {
      return {};
    }

    return {
      accounts: this.#accounts.map(({ algorithm, index }) => ({
        algorithm,
        index,
      })),
      root: bytesToHex(this.#root),
    };
  }

  async deserialize(state: Json = {}): Promise<void> {
    const {
      accounts = [],
      indices = [],
      root,
    } = (isObject(state) ? state : {}) as Partial<PQKeyringState> & {
      /** Indices of ML-DSA-44 accounts, in state from before `accounts`. */
      indices?: number[];
    };

    this.#root = root ? hexToBytes(root) : undefined;
    this.#accounts = await Promise.all(
      [
        ...indices.map((index) => ({ algorithm: ML_DSA_44.name, index })),
        ...accounts,
      ].map(
        async ({ algorithm, index }) =>
          await this.#createAccount(algorithm, index),
      ),
    );
  }

  /**
   * Add accounts.
   *
   * @param count - Number of accounts.
   * @param algorithm - Signature algorithm name. Defaults to ML-DSA-44.
   * @returns Addresses of the new accounts.
   */
  async addAccounts(
    count: number,
    algorithm: string = ML_DSA_44.name,
  ): Promise<Hex[]> {
    const newAccounts: PQAccount[] = [];

    for (let i = 0; i < count; i++) {
      const account = await this.#createAccount(
        algorithm,
        this.#getNextIndex(algorithm),
      );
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
   * Get the signature algorithm of an account.
   *
   * @param address - Account address.
   * @returns Algorithm name.
   */
  getAccountAlgorithm(address: Hex): string {
    return this.#getAccount(address).algorithm;
  }

  /**
   * Get the public key of an account.
   *
   * @param address - Account address.
   * @param algorithm - Expected algorithm name, if known.
   * @returns Public key.
   */
  async getFramePublicKey(address: Hex, algorithm?: string): Promise<Hex> {
    return this.#getAccount(address, algorithm).publicKey;
  }

  /**
   * Sign an EIP-8141 frame transaction signature hash.
   *
   * @param address - Account address.
   * @param hash - 32-byte signature hash.
   * @param algorithm - Expected algorithm name, if known.
   * @returns Signature.
   */
  async signFrameTransactionHash(
    address: Hex,
    hash: Hex,
    algorithm?: string,
  ): Promise<Hex> {
    const account = this.#getAccount(address, algorithm);

    return bytesToHex(
      await getPQSignatureAlgorithm(this.#algorithms, account.algorithm).sign(
        hexToBytes(hash),
        account.secretKey,
      ),
    );
  }

  async #createAccount(
    algorithmName: string,
    index: number,
  ): Promise<PQAccount> {
    if (!this.#root) {
      throw new Error('PQ keyring has no root; create it from the SRP');
    }

    const algorithm = getPQSignatureAlgorithm(this.#algorithms, algorithmName);
    const { publicKey, secretKey } = await derivePQKeyPair(
      algorithm,
      derivePQRoot(algorithm.name, this.#root),
      index,
    );
    const publicKeyHex = bytesToHex(publicKey);

    return {
      address: this.#getAddress(
        publicKeyHex,
        algorithm.name,
      ).toLowerCase() as Hex,
      algorithm: algorithm.name,
      index,
      publicKey: publicKeyHex,
      secretKey,
    };
  }

  #getNextIndex(algorithm: string): number {
    const used = new Set(
      this.#accounts
        .filter((account) => account.algorithm === algorithm)
        .map((account) => account.index),
    );
    let index = 0;

    while (used.has(index)) {
      index += 1;
    }

    return index;
  }

  #getAccount(address: string, algorithm?: string): PQAccount {
    const account = this.#accounts.find(
      (candidate) => candidate.address === address.toLowerCase(),
    );

    if (!account) {
      throw new Error(`PQ account not found: ${address}`);
    }

    if (algorithm && algorithm !== account.algorithm) {
      throw new Error(
        `PQ account ${address} uses ${account.algorithm}, not ${algorithm}`,
      );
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
  return bytesToHex(derivePQRoot(ROOT_DOMAIN, bip39Seed));
}
