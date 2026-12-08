import type { Keyring } from '@metamask/keyring-utils';
import { bytesToHex, hexToBytes, isObject } from '@metamask/utils';
import type { Hex, Json } from '@metamask/utils';

import type { FrameTransactionKeyring } from '../types.js';
import { getPQAccountAddress } from './account-address.js';
import { ML_DSA_44, createLeanSPHINCSAlgorithm } from './algorithm.js';
import type { PQKeyPair, PQSignatureAlgorithm } from './algorithm.js';
import { derivePQKeyPair, derivePQRoot } from './derivation.js';

/** ML-DSA-44 keyring type. */
export const ML_DSA_44_KEYRING_TYPE = 'ML-DSA-44 Keyring';

/** leanSPHINCS keyring type. */
export const LEAN_SPHINCS_KEYRING_TYPE = 'leanSPHINCS Keyring';

/** On-chain ID of ML-DSA-44, in the PQ account factory and DeleGator. */
const ML_DSA_44_ALGORITHM_ID = 1;

/** On-chain ID of leanSPHINCS, in the PQ account factory and DeleGator. */
const LEAN_SPHINCS_ALGORITHM_ID = 2;

const ROOT_DOMAIN = 'MetaMask PQ Keyring v1 ML-DSA-44';

/**
 * Separate from the account keys, so the public key of a linked account
 * cannot be linked on-chain to a PQ account from the same SRP.
 */
const LINKED_DOMAIN_SUFFIX = 'linked';

export type PQKeyringOptions = {
  /** Signature algorithm. */
  algorithm: PQSignatureAlgorithm;

  /** On-chain ID of the algorithm, committed to by account addresses. */
  algorithmId: number;

  /** Keyring type. */
  type: string;
};

/** An account of another keyring whose frame transactions the keyring signs. */
export type PQKeyringLinkedAccount = {
  /** Account address. */
  address: Hex;

  /** Index of the account in the primary SRP's HD keyring. */
  hdIndex: number;
};

export type PQKeyringState = {
  /** Indices of the derived accounts. */
  accounts: number[];

  /** Linked accounts. */
  linkedAccounts: PQKeyringLinkedAccount[];

  /** Derivation root, from {@link getPQKeyringRoot}. */
  root: Hex;
};

type PQAccount = PQKeyPair & {
  address: Hex;
  index: number;
};

/**
 * Experimental post-quantum keyring for EIP-8141 frame transaction accounts,
 * using one signature algorithm.
 *
 * Accounts are deterministic: account `i` uses the key pair generated from
 * `HMAC-SHA256(HMAC-SHA256(root, name), uint32be(i))`, where `root` is derived
 * from the primary SRP's BIP-39 seed by {@link getPQKeyringRoot}. Removed
 * indices are reused, so re-adding an account restores the same address.
 *
 * The keyring also signs the frame transactions of linked accounts, such as
 * HD accounts of the primary SRP upgraded with EIP-7702 to an account
 * validating post-quantum signatures. HD account `i` uses the key pair at
 * index `i` of an independent root. Linked accounts are not returned by
 * `getAccounts`.
 */
export class PQKeyring implements Keyring, Required<FrameTransactionKeyring> {
  readonly type: string;

  readonly #algorithm: PQSignatureAlgorithm;

  readonly #algorithmId: number;

  #accounts: PQAccount[] = [];

  #linkedAccounts: PQKeyringLinkedAccount[] = [];

  #root?: Uint8Array;

  constructor({ algorithm, algorithmId, type }: PQKeyringOptions) {
    this.#algorithm = algorithm;
    this.#algorithmId = algorithmId;
    this.type = type;
  }

  async serialize(): Promise<Partial<PQKeyringState>> {
    if (!this.#root) {
      return {};
    }

    return {
      accounts: this.#accounts.map(({ index }) => index),
      linkedAccounts: this.#linkedAccounts.map((account) => ({ ...account })),
      root: bytesToHex(this.#root),
    };
  }

  async deserialize(state: Json = {}): Promise<void> {
    const {
      accounts = [],
      linkedAccounts = [],
      root,
    } = (isObject(state) ? state : {}) as Partial<PQKeyringState>;

    this.#root = root ? hexToBytes(root) : undefined;
    this.#linkedAccounts = linkedAccounts.map(({ address, hdIndex }) => ({
      address: address.toLowerCase() as Hex,
      hdIndex,
    }));
    this.#accounts = await Promise.all(
      accounts.map(async (index) => await this.#createAccount(index)),
    );
  }

  async addAccounts(count: number): Promise<Hex[]> {
    const newAccounts: PQAccount[] = [];

    for (let i = 0; i < count; i++) {
      const account = await this.#createAccount(this.#getNextIndex());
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
   * Get the public key a linked HD account uses, whether or not it is linked.
   *
   * @param hdIndex - Index of the account in the primary SRP's HD keyring.
   * @returns Public key.
   */
  async getLinkedPublicKey(hdIndex: number): Promise<Hex> {
    return bytesToHex((await this.#getLinkedKeyPair(hdIndex)).publicKey);
  }

  /**
   * Link an HD account of the primary SRP, so the keyring signs its frame
   * transactions.
   *
   * @param address - Account address.
   * @param hdIndex - Index of the account in the primary SRP's HD keyring.
   */
  async linkAccount(address: Hex, hdIndex: number): Promise<void> {
    this.unlinkAccount(address);
    this.#linkedAccounts.push({
      address: address.toLowerCase() as Hex,
      hdIndex,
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

  async #createAccount(index: number): Promise<PQAccount> {
    const keyPair = await derivePQKeyPair(
      this.#algorithm,
      derivePQRoot(this.#algorithm.name, this.#getRoot()),
      index,
    );

    return {
      ...keyPair,
      address: getPQAccountAddress(
        bytesToHex(keyPair.publicKey),
        this.#algorithmId,
      ),
      index,
    };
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

    return await this.#getLinkedKeyPair(linkedAccount.hdIndex);
  }

  async #getLinkedKeyPair(hdIndex: number): Promise<PQKeyPair> {
    return await derivePQKeyPair(
      this.#algorithm,
      derivePQRoot(
        `${this.#algorithm.name} ${LINKED_DOMAIN_SUFFIX}`,
        this.#getRoot(),
      ),
      hdIndex,
    );
  }

  #getNextIndex(): number {
    const used = new Set(this.#accounts.map((account) => account.index));
    let index = 0;

    while (used.has(index)) {
      index += 1;
    }

    return index;
  }

  #getRoot(): Uint8Array {
    if (!this.#root) {
      throw new Error('PQ keyring has no root; create it from the SRP');
    }

    return this.#root;
  }
}

/** Post-quantum keyring using ML-DSA-44. */
export class MLDSA44Keyring extends PQKeyring {
  static type = ML_DSA_44_KEYRING_TYPE;

  constructor() {
    super({
      algorithm: ML_DSA_44,
      algorithmId: ML_DSA_44_ALGORITHM_ID,
      type: ML_DSA_44_KEYRING_TYPE,
    });
  }
}

/** Post-quantum keyring using leanSPHINCS. */
export class LeanSPHINCSKeyring extends PQKeyring {
  static type = LEAN_SPHINCS_KEYRING_TYPE;

  constructor({
    loadWasm,
  }: {
    /** Load the leanSPHINCS WebAssembly module or its bytes. */
    loadWasm: () => Promise<BufferSource | WebAssembly.Module>;
  }) {
    super({
      algorithm: createLeanSPHINCSAlgorithm(loadWasm),
      algorithmId: LEAN_SPHINCS_ALGORITHM_ID,
      type: LEAN_SPHINCS_KEYRING_TYPE,
    });
  }
}

/**
 * Derive the PQ keyring root from the primary SRP's BIP-39 seed.
 *
 * @param bip39Seed - BIP-39 seed of the SRP.
 * @returns 32-byte root.
 */
export function getPQKeyringRoot(bip39Seed: Uint8Array): Hex {
  return bytesToHex(derivePQRoot(ROOT_DOMAIN, bip39Seed));
}
