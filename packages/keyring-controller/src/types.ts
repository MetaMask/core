import type { SIWEMessage } from '@metamask/controller-utils';
import type { Hex } from '@metamask/utils';

/**
 * AbstractMessageParams
 *
 * Represents the parameters to pass to the signing method once the signature request is approved.
 *
 * from - Address from which the message is processed
 * origin? - Added for request origin identification
 * requestId? - Original request id
 * deferSetAsSigned? - Whether to defer setting the message as signed immediately after the keyring is told to sign it
 */
export type AbstractMessageParams = {
  from: string;
  origin?: string;
  requestId?: number;
  deferSetAsSigned?: boolean;
};

/**
 * Eip7702AuthorizationParams
 *
 * Represents the parameters for EIP-7702 authorization signing requests.
 *
 * chainId - The chain ID
 * contractAddress - The contract address
 * nonce - The nonce
 */
export type Eip7702AuthorizationParams = {
  chainId: number;
  contractAddress: string;
  nonce: number;
} & AbstractMessageParams;

/**
 * FrameTransactionHashParams
 *
 * Represents the parameters for EIP-8141 frame transaction hash signing requests.
 *
 * hash - The 32-byte frame transaction signature hash
 * keyringType? - Sign with the key an SRP's HD account uses once linked
 * to a keyring of this type, whether or not it is linked
 */
export type FrameTransactionHashParams = {
  hash: Hex;
  keyringType?: string;
} & AbstractMessageParams;

/**
 * Optional keyring methods to sign EIP-8141 frame transactions.
 *
 * The keyring only signs the frame transaction signature hash; building and
 * encoding the transaction is the responsibility of the caller.
 */
/** HD account whose frame transactions a keyring can sign once linked. */
export type FrameLinkedAccountKey = {
  /** ID of the account's SRP (entropy source). */
  entropySource: string;

  /** BIP-44 address index of the account. */
  index: number;
};

export type FrameTransactionKeyring = {
  /**
   * Add the root secret of an SRP that linked accounts are derived from, if
   * missing.
   *
   * @param entropySource - ID of the SRP (entropy source).
   * @param bip39Seed - BIP-39 seed of the SRP.
   */
  addRoot?(entropySource: string, bip39Seed: Uint8Array): void;

  /**
   * Get the public key that verifies the account's frame transaction signatures.
   *
   * @param address - Account or linked account address.
   * @returns Public key.
   */
  getFramePublicKey?(address: Hex): Promise<Hex>;

  /**
   * Get the accounts of other keyrings linked to this keyring, whose frame
   * transactions it signs.
   *
   * @returns Linked account addresses.
   */
  getLinkedAccounts?(): Promise<Hex[]>;

  /**
   * Get the public key an HD account uses once linked.
   *
   * @param key - SRP and BIP-44 address index of the account.
   * @returns Public key.
   */
  getLinkedPublicKey?(key: FrameLinkedAccountKey): Promise<Hex>;

  /**
   * Check whether the keyring has the root secret of an SRP.
   *
   * @param entropySource - ID of the SRP (entropy source).
   * @returns Whether the keyring has the root secret.
   */
  hasRoot?(entropySource: string): boolean;

  /**
   * Link an HD account.
   *
   * @param address - Account address.
   * @param key - SRP and BIP-44 address index of the account.
   */
  linkAccount?(address: Hex, key: FrameLinkedAccountKey): Promise<void>;

  /**
   * Sign a hash with the key an HD account uses once linked.
   *
   * @param key - SRP and BIP-44 address index of the account.
   * @param hash - 32-byte hash.
   * @returns Signature.
   */
  signLinkedHash?(key: FrameLinkedAccountKey, hash: Hex): Promise<Hex>;

  /**
   * Sign an EIP-8141 frame transaction signature hash.
   *
   * @param address - Account or linked account address.
   * @param hash - 32-byte signature hash.
   * @returns Signature.
   */
  signFrameTransactionHash?(address: Hex, hash: Hex): Promise<Hex>;

  /**
   * Unlink an account, if linked.
   *
   * @param address - Account address.
   */
  unlinkAccount?(address: Hex): void;
};

/**
 * PersonalMessageParams
 *
 * Represents the parameters for personal signing messages.
 *
 * data - The data to sign
 * siwe? - The SIWE message
 */
export type PersonalMessageParams = {
  data: string;
  siwe?: SIWEMessage;
} & AbstractMessageParams;

/**
 * SignTypedDataMessageV3V4
 *
 * Represents the structure of a typed data message for EIP-712 signing requests.
 *
 * types - The types of the message
 * domain - The domain of the message
 * primaryType - The primary type of the message
 * message - The message
 */
export type SignTypedDataMessageV3V4 = {
  types: Record<string, unknown>;
  domain: Record<string, unknown>;
  primaryType: string;
  message: unknown;
};

/**
 * TypedMessageParams
 *
 * Represents the parameters for typed signing messages.
 *
 * data - The data to sign
 */
export type TypedMessageParams = {
  data: Record<string, unknown>[] | string | SignTypedDataMessageV3V4;
} & AbstractMessageParams;

/**
 * Credentials for re-authenticating the keyring during sensitive operations
 * such as `exportSeedPhrase` and `exportAccount`.
 */
export type Credentials =
  | { password: string }
  | { encryptionKey: string; encryptionSalt?: string };
