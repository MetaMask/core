import type { Keyring } from '@metamask/keyring-utils';
import { bytesToHex, hexToBytes, isObject } from '@metamask/utils';
import type { Hex, Json } from '@metamask/utils';

import type {
  FrameLinkedAccountKey,
  FrameTransactionKeyring,
} from '../types.js';
import { getPQAccountAddress } from './account-address.js';
import type { PQKeyPair, PQSignatureAlgorithm } from './algorithm.js';
import { derivePQKeyPair, derivePQRoot, getPQKeyType } from './derivation.js';
import type { PQKeyRole } from './derivation.js';

/** Version of new keys. A later version rotates the key of an account. */
const KEY_VERSION = 0;

export type PQKeyringOptions = {
  /** Signature algorithm. */
  algorithm: PQSignatureAlgorithm;

  /** On-chain ID of the algorithm, committed to by account addresses. */
  algorithmId: number;

  /** Keyring type. */
  type: string;
};

/** Reference to a derived key. */
export type PQKeyringKey = {
  /** ID of the SRP (entropy source) the key is derived from. */
  entropySource: string;

  /**
   * ERC-8499 account. For a linked account, its BIP-44 address index in the
   * SRP's HD keyring.
   */
  index: number;

  /** Key version, incremented to rotate the key of an account. */
  version: number;
};

/** An account of another keyring whose frame transactions the keyring signs. */
export type PQKeyringLinkedAccount = PQKeyringKey & {
  /** Account address. */
  address: Hex;
};

/** ERC-8499 root secret of an SRP. */
export type PQKeyringRoot = {
  /** ID of the SRP (entropy source). */
  entropySource: string;

  /** Root secret, from its BIP-39 seed. */
  root: Hex;
};

export type PQKeyringState = {
  /** Keys of the derived accounts. */
  accounts: PQKeyringKey[];

  /** Linked accounts. */
  linkedAccounts: PQKeyringLinkedAccount[];

  /** Root secrets. New accounts are derived from the first. */
  roots: PQKeyringRoot[];
};

type PQAccount = PQKeyPair &
  PQKeyringKey & {
    address: Hex;
  };

/**
 * Experimental post-quantum keyring for EIP-8141 frame transaction accounts,
 * using one signature algorithm.
 *
 * Keys are derived from the SRP's BIP-39 seed with ERC-8499: each SRP has a
 * root secret, and each key is an ERC-8499 stateless key of an account and a
 * key type, which names the algorithm, the key role and the key version.
 *
 * PQ accounts are deterministic, so re-adding a removed account restores the
 * same address. Removed indices are reused.
 *
 * The keyring also signs the frame transactions of linked accounts, such as
 * HD accounts upgraded with EIP-7702 to an account validating post-quantum
 * signatures. An HD account uses the key of its BIP-44 address index, under a
 * key type separate from PQ accounts. Linked accounts are not returned by
 * `getAccounts`.
 */
export class PQKeyring implements Keyring, Required<FrameTransactionKeyring> {
  readonly type: string;

  readonly #algorithm: PQSignatureAlgorithm;

  readonly #algorithmId: number;

  #accounts: PQAccount[] = [];

  #linkedAccounts: PQKeyringLinkedAccount[] = [];

  #roots: PQKeyringRoot[] = [];

  constructor({ algorithm, algorithmId, type }: PQKeyringOptions) {
    this.#algorithm = algorithm;
    this.#algorithmId = algorithmId;
    this.type = type;
  }

  async serialize(): Promise<Partial<PQKeyringState>> {
    if (this.#roots.length === 0) {
      return {};
    }

    return {
      accounts: this.#accounts.map(({ entropySource, index, version }) => ({
        entropySource,
        index,
        version,
      })),
      linkedAccounts: this.#linkedAccounts.map((account) => ({ ...account })),
      roots: this.#roots.map((root) => ({ ...root })),
    };
  }

  async deserialize(state: Json = {}): Promise<void> {
    const {
      accounts = [],
      linkedAccounts = [],
      roots = [],
    } = (isObject(state) ? state : {}) as Partial<PQKeyringState>;

    this.#roots = roots.map((root) => ({ ...root }));

    // Drops the keys of the pre-ERC-8499 state, which had no roots per SRP.
    const isKnownKey = (key: unknown): key is PQKeyringKey =>
      isObject(key) &&
      typeof key.entropySource === 'string' &&
      this.hasRoot(key.entropySource);

    this.#linkedAccounts = linkedAccounts.filter(isKnownKey).map((account) => ({
      ...account,
      address: account.address.toLowerCase() as Hex,
    }));
    this.#accounts = await Promise.all(
      accounts
        .filter(isKnownKey)
        .map(async (key) => await this.#createAccount(key)),
    );
  }

  /**
   * Add the root secret of an SRP, if missing.
   *
   * @param entropySource - ID of the SRP (entropy source).
   * @param bip39Seed - BIP-39 seed of the SRP.
   */
  addRoot(entropySource: string, bip39Seed: Uint8Array): void {
    if (this.hasRoot(entropySource)) {
      return;
    }

    this.#roots.push({
      entropySource,
      root: bytesToHex(derivePQRoot(bip39Seed)),
    });
  }

  /**
   * Check whether the keyring has the root secret of an SRP.
   *
   * @param entropySource - ID of the SRP (entropy source).
   * @returns Whether the keyring has the root secret.
   */
  hasRoot(entropySource: string): boolean {
    return this.#roots.some((root) => root.entropySource === entropySource);
  }

  async addAccounts(count: number): Promise<Hex[]> {
    const { entropySource } = this.#getPrimaryRoot();
    const newAccounts: PQAccount[] = [];

    for (let i = 0; i < count; i++) {
      const account = await this.#createAccount({
        entropySource,
        index: this.#getNextIndex(entropySource),
        version: KEY_VERSION,
      });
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
   * Get the linked accounts.
   *
   * @returns Addresses of the linked accounts.
   */
  async getLinkedAccounts(): Promise<Hex[]> {
    return this.#linkedAccounts.map((account) => account.address);
  }

  /**
   * Get the public key an HD account uses once linked, whether or not it is
   * linked.
   *
   * @param key - SRP and BIP-44 address index of the HD account.
   * @returns Public key.
   */
  async getLinkedPublicKey(key: FrameLinkedAccountKey): Promise<Hex> {
    return bytesToHex(
      (await this.#getLinkedKeyPair(this.#getLinkedKey(key))).publicKey,
    );
  }

  /**
   * Sign a hash with the key an HD account uses once linked, whether or not
   * it is linked, such as to prove possession of the key when registering it.
   *
   * @param key - SRP and BIP-44 address index of the HD account.
   * @param hash - 32-byte hash.
   * @returns Signature.
   */
  async signLinkedHash(key: FrameLinkedAccountKey, hash: Hex): Promise<Hex> {
    const { secretKey } = await this.#getLinkedKeyPair(this.#getLinkedKey(key));

    return bytesToHex(await this.#algorithm.sign(hexToBytes(hash), secretKey));
  }

  /**
   * Link an HD account, so the keyring signs its frame transactions.
   *
   * @param address - Account address.
   * @param key - SRP and BIP-44 address index of the HD account.
   */
  async linkAccount(address: Hex, key: FrameLinkedAccountKey): Promise<void> {
    this.unlinkAccount(address);
    this.#linkedAccounts.push({
      ...this.#getLinkedKey(key),
      address: address.toLowerCase() as Hex,
    });
  }

  /**
   * Unlink an account.
   *
   * @param address - Account address.
   */
  unlinkAccount(address: Hex): void {
    this.#linkedAccounts = this.#linkedAccounts.filter(
      (account) => account.address !== address.toLowerCase(),
    );
  }

  /**
   * Get the public key of an account or linked account.
   *
   * @param address - Account address.
   * @returns Public key.
   */
  async getFramePublicKey(address: Hex): Promise<Hex> {
    return bytesToHex((await this.#getKeyPair(address)).publicKey);
  }

  /**
   * Sign an EIP-8141 frame transaction signature hash.
   *
   * @param address - Account or linked account address.
   * @param hash - 32-byte signature hash.
   * @returns Signature.
   */
  async signFrameTransactionHash(address: Hex, hash: Hex): Promise<Hex> {
    const { secretKey } = await this.#getKeyPair(address);

    return bytesToHex(await this.#algorithm.sign(hexToBytes(hash), secretKey));
  }

  async #createAccount(key: PQKeyringKey): Promise<PQAccount> {
    const keyPair = await this.#deriveKeyPair(key, 'account');

    return {
      ...keyPair,
      ...key,
      address: getPQAccountAddress(
        bytesToHex(keyPair.publicKey),
        this.#algorithmId,
      ),
    };
  }

  async #deriveKeyPair(
    { entropySource, index, version }: PQKeyringKey,
    role: PQKeyRole,
  ): Promise<PQKeyPair> {
    return await derivePQKeyPair(
      this.#algorithm,
      this.#getRoot(entropySource),
      index,
      getPQKeyType(this.#algorithm, role, version),
    );
  }

  async #getKeyPair(address: Hex): Promise<PQKeyPair> {
    const normalizedAddress = address.toLowerCase();
    const account = this.#accounts.find(
      (candidate) => candidate.address === normalizedAddress,
    );

    if (account) {
      return account;
    }

    const linkedAccount = this.#linkedAccounts.find(
      (candidate) => candidate.address === normalizedAddress,
    );

    if (!linkedAccount) {
      throw new Error(`PQ account not found: ${address}`);
    }

    return await this.#getLinkedKeyPair(linkedAccount);
  }

  #getLinkedKey({ entropySource, index }: FrameLinkedAccountKey): PQKeyringKey {
    return { entropySource, index, version: KEY_VERSION };
  }

  async #getLinkedKeyPair(key: PQKeyringKey): Promise<PQKeyPair> {
    return await this.#deriveKeyPair(key, 'linked');
  }

  #getNextIndex(entropySource: string): number {
    const used = new Set(
      this.#accounts
        .filter((account) => account.entropySource === entropySource)
        .map((account) => account.index),
    );
    let index = 0;

    while (used.has(index)) {
      index += 1;
    }

    return index;
  }

  #getPrimaryRoot(): PQKeyringRoot {
    const [root] = this.#roots;

    if (!root) {
      throw new Error('PQ keyring has no root; add one from an SRP');
    }

    return root;
  }

  #getRoot(entropySource: string): Uint8Array {
    const root = this.#roots.find(
      (candidate) => candidate.entropySource === entropySource,
    );

    if (!root) {
      throw new Error(`PQ keyring has no root for SRP: ${entropySource}`);
    }

    return hexToBytes(root.root);
  }
}
