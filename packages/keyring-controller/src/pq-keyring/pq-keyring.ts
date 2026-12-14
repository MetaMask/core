import { publicToAddress } from '@ethereumjs/util';
import type { Keyring } from '@metamask/keyring-utils';
import { bytesToHex, hexToBytes, isObject } from '@metamask/utils';
import type { Hex, Json } from '@metamask/utils';

import { deriveErc8499Root } from '../erc-8499.js';
import type { SRPAccountsRoot, TransactionHashKeyring } from '../types.js';
import { getPQAccountAddress } from './account-address.js';
import type { PQKeyPair, PQSignatureAlgorithm } from './algorithm.js';
import { derivePQKeyPair, getPQKeyType } from './derivation.js';
import type { PQKeyRole } from './derivation.js';

/** Version of new keys. A later version rotates the key of an account. */
const KEY_VERSION = 0;

/** Number of HD account indices of an SRP searched for an address. */
const HD_INDEX_SEARCH_LIMIT = 100;

export type PQKeyringOptions = {
  /** Signature algorithm. */
  algorithm: PQSignatureAlgorithm;

  /**
   * EIP-8130 Keystore authenticator of the algorithm, committed to by account
   * addresses derived with the default address derivation.
   */
  authenticator?: Hex;

  /**
   * Derive the address of an account from its public key. Defaults to the
   * address of the frame chain account created by the deterministic deployer
   * with the key as its only EIP-8130 Keystore actor.
   */
  getAddress?: (publicKey: Hex) => Hex;

  /** Keyring type. */
  type: string;
};

/** Reference to a derived key. */
export type PQKeyringKey = {
  /** ID of the SRP (entropy source) the key is derived from. */
  entropySource: string;

  /**
   * ERC-8499 account. For an HD account of an SRP, its BIP-44 address index
   * in the SRP's HD keyring.
   */
  index: number;

  /** Key version, incremented to rotate the key of an account. */
  version: number;
};

type PQKeyringRoot = {
  entropySource: string;

  /** HD key of the SRP's BIP-44 account path, to find its HD accounts. */
  accountsRoot: SRPAccountsRoot;

  root: Uint8Array;
};

export type PQKeyringState = {
  /** Keys of the derived accounts. */
  accounts: PQKeyringKey[];
};

type PQAccount = PQKeyPair &
  PQKeyringKey & {
    address: Hex;
  };

/**
 * Experimental post-quantum keyring for post-quantum accounts,
 * using one signature algorithm.
 *
 * Keys are derived from the SRP's BIP-39 seed with ERC-8499: each SRP has a
 * root secret, and each key is an ERC-8499 stateless key of an account and a
 * key type, which names the algorithm, the key role and the key version.
 *
 * PQ accounts are deterministic, so re-adding a removed account restores the
 * same address. Removed indices are reused.
 *
 * The keyring also signs for the HD accounts (EOAs) of its SRPs, such as an
 * EOA that registered the keyring's key as its EIP-8130 Keystore actor with
 * an EIP-7702 upgrade. It finds the BIP-44 address index of an EOA itself,
 * and uses the key of that index, under a key type separate from PQ
 * accounts. HD accounts are not returned by `getAccounts`.
 */
export class PQKeyring implements Keyring, Required<TransactionHashKeyring> {
  readonly type: string;

  readonly #algorithm: PQSignatureAlgorithm;

  readonly #getAddress: (publicKey: Hex) => Hex;

  #accounts: PQAccount[] = [];

  /** Keys of the HD accounts found, by address. */
  readonly #hdAccountKeys = new Map<Hex, PQKeyringKey>();

  readonly #roots: PQKeyringRoot[] = [];

  constructor({
    algorithm,
    authenticator,
    getAddress,
    type,
  }: PQKeyringOptions) {
    this.#algorithm = algorithm;
    this.#getAddress =
      getAddress ??
      ((publicKey): Hex => {
        if (!authenticator) {
          throw new Error('PQ keyring has no authenticator');
        }

        return getPQAccountAddress({ authenticator, publicKey });
      });
    this.type = type;
  }

  async serialize(): Promise<PQKeyringState> {
    return {
      accounts: this.#accounts.map(({ entropySource, index, version }) => ({
        entropySource,
        index,
        version,
      })),
    };
  }

  async deserialize(state: Json = {}): Promise<void> {
    // Ignores `linkedAccounts` of older state, as accounts are no longer linked.
    const { accounts = [] } = (
      isObject(state) ? state : {}
    ) as Partial<PQKeyringState>;

    // Drops the keys of the pre-ERC-8499 state, which had no SRP.
    const isKey = (key: unknown): key is PQKeyringKey =>
      isObject(key) && typeof key.entropySource === 'string';

    this.#accounts = await Promise.all(
      accounts.filter(isKey).map(async (key) => await this.#createAccount(key)),
    );
  }

  /**
   * Add the root secret of an SRP, if missing.
   *
   * @param entropySource - ID of the SRP (entropy source).
   * @param bip39Seed - BIP-39 seed of the SRP.
   * @param accountsRoot - HD key of the SRP's BIP-44 account path, to find
   * its HD accounts.
   */
  addRoot(
    entropySource: string,
    bip39Seed: Uint8Array,
    accountsRoot: SRPAccountsRoot,
  ): void {
    if (this.hasRoot(entropySource)) {
      return;
    }

    this.#roots.push({
      accountsRoot,
      entropySource,
      root: deriveErc8499Root(bip39Seed),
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
   * Get the public key of an account, either one of the keyring's own or an
   * HD account of one of its SRPs.
   *
   * @param address - Account address.
   * @returns Public key.
   */
  async getSigningPublicKey(address: Hex): Promise<Hex> {
    return bytesToHex((await this.#getKeyPair(address)).publicKey);
  }

  /**
   * Sign a transaction signature hash for an account, either one of the
   * keyring's own or an HD account of one of its SRPs.
   *
   * @param address - Account address.
   * @param hash - 32-byte signature hash.
   * @returns Signature.
   */
  async signTransactionHash(address: Hex, hash: Hex): Promise<Hex> {
    const { secretKey } = await this.#getKeyPair(address);

    return bytesToHex(await this.#algorithm.sign(hexToBytes(hash), secretKey));
  }

  async #createAccount(key: PQKeyringKey): Promise<PQAccount> {
    const keyPair = await this.#deriveKeyPair(key, 'account');

    return {
      ...keyPair,
      ...key,
      address: this.#getAddress(bytesToHex(keyPair.publicKey)),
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

    const hdAccountKey = this.#getHDAccountKey(normalizedAddress as Hex);

    if (!hdAccountKey) {
      throw new Error(`PQ account not found: ${address}`);
    }

    // The `linked` role name is kept for derivation stability, as changing it
    // would change the derived keys.
    return await this.#deriveKeyPair(hdAccountKey, 'linked');
  }

  #getHDAccountKey(address: Hex): PQKeyringKey | undefined {
    const cached = this.#hdAccountKeys.get(address);

    if (cached) {
      return cached;
    }

    for (const { accountsRoot, entropySource } of this.#roots) {
      for (let index = 0; index < HD_INDEX_SEARCH_LIMIT; index++) {
        const { publicKey } = accountsRoot.deriveChild(index);

        if (
          publicKey &&
          bytesToHex(publicToAddress(publicKey, true)) === address
        ) {
          const key = { entropySource, index, version: KEY_VERSION };
          this.#hdAccountKeys.set(address, key);
          return key;
        }
      }
    }

    return undefined;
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

    return root.root;
  }
}
