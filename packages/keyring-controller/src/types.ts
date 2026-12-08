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
 * algorithm - The account's post-quantum signature algorithm, e.g. `ML-DSA-44`
 * hash - The 32-byte frame transaction signature hash
 */
export type FrameTransactionHashParams = {
  algorithm?: string;
  hash: Hex;
} & AbstractMessageParams;

/**
 * Optional keyring methods to sign EIP-8141 frame transactions.
 *
 * The keyring only signs the frame transaction signature hash; building and
 * encoding the transaction is the responsibility of the caller.
 */
export type FrameTransactionKeyring = {
  /**
   * Get the public key that verifies the account's frame transaction signatures.
   *
   * @param address - Account address.
   * @param algorithm - The account's signature algorithm, if known. Keyrings
   * that record each account's algorithm reject a mismatch.
   * @returns Public key.
   */
  getFramePublicKey?(address: Hex, algorithm?: string): Promise<Hex>;

  /**
   * Sign an EIP-8141 frame transaction signature hash.
   *
   * @param address - Account address.
   * @param hash - 32-byte signature hash.
   * @param algorithm - The account's signature algorithm, if known. Keyrings
   * that record each account's algorithm reject a mismatch.
   * @returns Signature.
   */
  signFrameTransactionHash?(
    address: Hex,
    hash: Hex,
    algorithm?: string,
  ): Promise<Hex>;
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
