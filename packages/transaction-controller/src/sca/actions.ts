import { generateAddress2 } from '@ethereumjs/util';
import { add0x, bytesToHex, hexToBytes, remove0x } from '@metamask/utils';
import type { Hex } from '@metamask/utils';

import type { TransactionMeta, TransactionParams } from '../types.js';
import {
  getMonadPQKeyringTypes,
  isPQKeyringType,
} from '../utils/pq-algorithm.js';
import { PQTransactionType, getPQTransactionType } from '../utils/pq-chain.js';
import { getMessageHash } from './abi.js';
import {
  DETERMINISTIC_DEPLOYER,
  PQ_DELEGATOR,
  PQ_SIGNER_VERIFIERS,
} from './config.js';
import { getPQDelegationSignaturePrefix } from './delegation.js';
import { encodePQAccountInitCode } from './frame-accounts.js';
import { getPQRegistration, getPQRegistrationInfo } from './registration.js';
import {
  getPQDelegatorAddress,
  getPQSignerKey,
  getPQSupportedKeyringTypes,
} from './signers.js';
import type { PQGetCode } from './signers.js';

const ZERO_SALT = new Uint8Array(32);

/** What a post-quantum key signs for typed data, and how. */
export type PQTypedMessageSigningRequest = {
  /** Hash for the key to sign. */
  hash: Hex;

  /** Type of the keyring holding the key. */
  keyringType: string;

  /** Prefix of the typed data signature, before the key's signature. */
  signaturePrefix: Hex;
};

/**
 * Get the address of the post-quantum account of a key: the CREATE2 address
 * of the deterministic deployer for the init code with the key as the only
 * signer. Identical on every chain.
 *
 * @param request - Request.
 * @param request.keyringType - Type of the keyring holding the key.
 * @param request.publicKey - Public key.
 * @returns Account address.
 */
export function getPQAccountAddress({
  keyringType,
  publicKey,
}: {
  keyringType: string;
  publicKey: Hex;
}): Hex {
  return bytesToHex(
    generateAddress2(
      hexToBytes(DETERMINISTIC_DEPLOYER),
      ZERO_SALT,
      hexToBytes(getInitCode(keyringType, publicKey)),
    ),
  );
}

/**
 * Get the parameters of a transaction deploying the post-quantum account of a
 * key from another account: a call of the deterministic deployer with salt 0
 * and the account's init code. Unlike the deploy frame of the account's first
 * transaction, it runs after the sender's validation, so it is not limited by
 * the mempool's validation gas caps.
 *
 * @param request - Request.
 * @param request.keyringType - Type of the keyring holding the key.
 * @param request.publicKey - Public key.
 * @returns Recipient and data of the deploy transaction.
 */
export function getPQAccountDeployParams({
  keyringType,
  publicKey,
}: {
  keyringType: string;
  publicKey: Hex;
}): { data: Hex; to: Hex } {
  return {
    data: add0x(
      remove0x(bytesToHex(ZERO_SALT)) +
        remove0x(getInitCode(keyringType, publicKey)),
    ),
    to: DETERMINISTIC_DEPLOYER,
  };
}

/**
 * Get the types of the post-quantum keyrings whose keys a chain supports.
 *
 * Keys registered by upgrades are supported on frame and Base chains, and
 * post-quantum accounts on frame chains, if the PQ Lean DeleGator and the
 * algorithm's verifier are deployed. Monad chains support Monad native
 * accounts only.
 *
 * @param request - Request.
 * @param request.chainId - Chain ID.
 * @param request.getCode - Get a contract's code on the chain.
 * @param request.isAccount - Whether to get the keyrings of post-quantum
 * accounts, rather than of keys registered by upgrades.
 * @returns Supported keyring types.
 */
export async function getPQKeyringTypes({
  chainId,
  getCode,
  isAccount,
}: {
  chainId: Hex;
  getCode: PQGetCode;
  isAccount: boolean;
}): Promise<string[]> {
  const transactionType = getPQTransactionType(chainId);

  if (transactionType === PQTransactionType.FlexAuth) {
    return isAccount ? getMonadPQKeyringTypes() : [];
  }

  if (transactionType === PQTransactionType.EIP8430 && isAccount) {
    return [];
  }

  return await getPQSupportedKeyringTypes({ chainId, getCode });
}

/**
 * Get the transaction parameters of an EIP-7702 upgrade to the PQ Lean
 * DeleGator that registers, or stops registering, a post-quantum key as the
 * account's only signer.
 *
 * @param request - Request.
 * @param request.disableECDSA - Whether the registration also disables the
 * account's ECDSA authority.
 * @param request.estimateGas - Estimate the gas of transaction parameters.
 * @param request.getCode - Get the code of an address.
 * @param request.getPublicKey - Get the public key of the account's key.
 * @param request.keyringType - Type of the keyring holding the key, or
 * undefined to not register a key.
 * @param request.signHash - Sign a hash with the account's key.
 * @param request.transactionMeta - Upgrade transaction.
 * @returns Updated transaction parameters, or undefined if unchanged.
 */
export async function getPQRegistrationParams({
  disableECDSA,
  estimateGas,
  getCode,
  getPublicKey,
  keyringType,
  signHash,
  transactionMeta,
}: {
  disableECDSA: boolean;
  estimateGas: (txParams: TransactionParams) => Promise<Hex>;
  getCode: PQGetCode;
  getPublicKey: (keyringType: string) => Promise<Hex>;
  keyringType?: string;
  signHash: (hash: Hex, keyringType: string) => Promise<Hex>;
  transactionMeta: TransactionMeta;
}): Promise<TransactionParams | undefined> {
  const { chainId, txParams } = transactionMeta;
  const current = getPQRegistrationInfo(txParams.data);
  const shouldDisableECDSA = Boolean(keyringType) && disableECDSA;

  if (
    Boolean(keyringType) === Boolean(current) &&
    shouldDisableECDSA === Boolean(current?.disableECDSA) &&
    (!keyringType || current?.keyringType === keyringType)
  ) {
    return undefined;
  }

  const account = txParams.from as Hex;
  let data: Hex = '0x';
  let fixedGas: Hex | undefined;
  let to = account;

  if (keyringType) {
    const registration = await getPQRegistration({
      account,
      chainId,
      code: await getCode(account),
      disableECDSA: shouldDisableECDSA,
      keyringType,
      publicKey: await getPublicKey(keyringType),
      signHash: async (hash) => await signHash(hash, keyringType),
    });

    data = registration.data;
    fixedGas = registration.gas;
    to = registration.to;
  }

  const authorizationAddress = getPQDelegatorAddress(chainId);

  if (!authorizationAddress) {
    throw new Error(`Post-quantum upgrades are not supported on ${chainId}`);
  }

  const authorizationList = txParams.authorizationList?.map(
    (authorization, index) =>
      index === 0
        ? { ...authorization, address: authorizationAddress }
        : authorization,
  );

  const { gas: _gas, ...estimateParams } = txParams;

  const gas =
    fixedGas ??
    (await estimateGas({ ...estimateParams, authorizationList, data, to }));

  return { ...txParams, authorizationList, data, gas, to };
}

/**
 * Get what the post-quantum key of an EOA that disabled its ECDSA authority,
 * and whose signer is the key, signs for the EIP-712 hash of typed data, on
 * frame chains.
 *
 * The key signs the account's lean-account message hash of the hash. The
 * account only accepts the resulting claim signature in a frame transaction
 * with a PROOF frame of the key over the message hash, so the signature
 * carries the proof: the prefix returned followed by the key's signature. The
 * redeemer puts it in the delegation as is, and the wallet sending the
 * redemption crops it and moves the proof to a PROOF frame.
 *
 * @param request - Request.
 * @param request.account - The signing EOA.
 * @param request.chainId - Chain ID.
 * @param request.hash - EIP-712 hash of the typed data.
 * @param request.signer - Signer of the account.
 * @param request.signer.isECDSADisabled - Whether the EOA disabled ECDSA.
 * @param request.signer.isEOA - Whether the account is an EOA.
 * @param request.signer.keyringType - Type of the keyring holding the key.
 * @param request.signer.publicKey - Public key of the post-quantum key.
 * @returns The message hash for the key to sign, the type of the keyring
 * holding the key and the prefix of the signature, or undefined if the account
 * does not sign with a post-quantum key.
 */
export function getPQTypedMessageSigningRequest({
  account,
  chainId,
  hash,
  signer: { isECDSADisabled, isEOA, keyringType, publicKey },
}: {
  account: Hex;
  chainId: Hex;
  hash: Hex;
  signer: {
    isECDSADisabled?: boolean;
    isEOA: boolean;
    keyringType?: string;
    publicKey?: Hex;
  };
}): PQTypedMessageSigningRequest | undefined {
  if (
    getPQTransactionType(chainId) !== PQTransactionType.EIP8141 ||
    !isEOA ||
    !isECDSADisabled ||
    !publicKey ||
    !keyringType ||
    !isPQKeyringType(keyringType)
  ) {
    return undefined;
  }

  return {
    hash: getMessageHash({ account, chainId, hash }),
    keyringType,
    signaturePrefix: getPQDelegationSignaturePrefix({
      chainId,
      keyringType,
      publicKey,
    }),
  };
}

/**
 * Get the init code of the post-quantum account of a key, with the key as the
 * only signer.
 *
 * @param keyringType - Type of the keyring holding the key.
 * @param publicKey - Public key.
 * @returns Init code.
 */
function getInitCode(keyringType: string, publicKey: Hex): Hex {
  const verifier = PQ_SIGNER_VERIFIERS[keyringType];

  if (!verifier) {
    throw new Error(`Unsupported post-quantum keyring type: ${keyringType}`);
  }

  return encodePQAccountInitCode({
    delegator: PQ_DELEGATOR,
    key: getPQSignerKey(keyringType, publicKey),
    verifier,
  });
}
