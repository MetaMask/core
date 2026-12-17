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
 * SignHashParams
 *
 * Represents the parameters for hash signing requests, such as transaction
 * signature hashes the caller builds, or message hashes.
 *
 * hash - The 32-byte hash
 * keyringType - Type of the keyring that signs
 */
export type SignHashParams = {
  hash: Hex;
  keyringType: string;
} & AbstractMessageParams;

/**
 * HD key of the BIP-44 account path of an SRP, which derives the SRP's HD
 * accounts by address index.
 */
export type SRPAccountsRoot = {
  deriveChild(index: number): { publicKey?: Uint8Array | null };
};

export type SignHashKeyring = {
  /**
   * Add an SRP the keyring derives keys from, including the keys of the
   * SRP's HD accounts, if missing.
   *
   * @param entropySource - ID of the SRP (entropy source).
   * @param bip39Seed - BIP-39 seed of the SRP.
   * @param accountsRoot - HD key of the SRP's BIP-44 account path, to find
   * its HD accounts.
   */
  addRoot?(
    entropySource: string,
    bip39Seed: Uint8Array,
    accountsRoot: SRPAccountsRoot,
  ): void;

  /**
   * Get the public key that verifies the transaction signatures of an
   * account, either one of the keyring's own or an HD account of its SRPs.
   *
   * @param address - Account address.
   * @returns Public key.
   */
  getSigningPublicKey?(address: Hex): Promise<Hex>;

  /**
   * Sign a 32-byte hash for an account, either one of the keyring's own or
   * an HD account of its SRPs, with the keyring's algorithm. Only for keyrings
   * whose keys sign raw hashes by design, such as post-quantum keyrings, as
   * signing raw hashes with ECDSA keys allows blind signing.
   *
   * @param address - Account address.
   * @param hash - 32-byte hash.
   * @returns Signature.
   */
  signHash?(address: Hex, hash: Hex): Promise<Hex>;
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
