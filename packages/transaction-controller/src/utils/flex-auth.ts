import { RLP } from '@ethereumjs/rlp';
import type { Input } from '@ethereumjs/rlp';
import { bytesToHex, concatBytes, hexToBytes } from '@metamask/utils';
import type { Hex } from '@metamask/utils';
import { keccak256 } from 'ethereum-cryptography/keccak';

import type { TransactionControllerMessenger } from '../TransactionController.js';
import type { TransactionMeta } from '../types.js';
import { getMonadSchemeId } from './pq-algorithm.js';

/** Monad flexible transaction type. */
export const FLEX_AUTH_TRANSACTION_TYPE = 0x40;

/** Feature IDs of Monad flexible transactions, encoded in ascending order. */
enum Feature {
  Nonce = 0x01,
  GasLimit = 0x02,
  Call = 0x03,
  AccessList = 0x04,
  Fees = 0x07,
  FlexAuth = 0x0b,
  Sender = 0x0c,
}

/** Field IDs of the CALL feature. */
enum CallField {
  To = 0x08,
  Value = 0x09,
  Data = 0x0a,
}

/** Monad flexible transaction, without its authentication. */
export type FlexAuthTransaction = {
  accessList?: { address: Hex; storageKeys: Hex[] }[];
  chainId: Hex;
  data?: Hex;
  gasLimit: bigint;
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
  nonce: bigint;
  /** Recipient, or undefined to create a contract. */
  to?: Hex;
  value: bigint;
};

/** FLEX_AUTH authentication of a Monad native post-quantum account. */
export type FlexAuth = {
  /** Signature, or undefined when signing. */
  authData?: Hex;
  /** Public key, the scheme's public parameters. */
  publicKey: Hex;
  /** FLEX_AUTH scheme ID, e.g. 1 for ML-DSA-65. */
  schemeId: number;
};

/**
 * Get the address of a Monad native post-quantum account,
 * `keccak256(scheme_id || pk)[12:]`.
 *
 * @param auth - Scheme and public key.
 * @param auth.publicKey - Public key.
 * @param auth.schemeId - FLEX_AUTH scheme ID.
 * @returns Address.
 */
export function getFlexAuthSender({
  publicKey,
  schemeId,
}: Pick<FlexAuth, 'publicKey' | 'schemeId'>): Hex {
  return bytesToHex(
    keccak256(
      concatBytes([new Uint8Array([schemeId]), hexToBytes(publicKey)]),
    ).slice(12),
  );
}

/**
 * Get the hash the FLEX_AUTH key of a Monad flexible transaction signs: the
 * keccak256 hash of the canonical encoding with empty `auth_data`.
 *
 * @param transaction - Transaction.
 * @param auth - Scheme and public key.
 * @returns Signature hash.
 */
export function getFlexAuthTransactionSigningHash(
  transaction: FlexAuthTransaction,
  auth: Omit<FlexAuth, 'authData'>,
): Hex {
  return bytesToHex(
    keccak256(
      hexToBytes(serializeFlexAuthTransaction(transaction, auth, false)),
    ),
  );
}

/**
 * Serialize a Monad flexible transaction,
 * `0x40 || rlp([chain_id, features])`, with an empty third list item in its
 * submission encoding.
 *
 * @param transaction - Transaction.
 * @param auth - FLEX_AUTH authentication.
 * @param submission - Whether to encode for submission, rather than the
 * canonical encoding the transaction hash is of.
 * @returns Encoded transaction.
 */
export function serializeFlexAuthTransaction(
  transaction: FlexAuthTransaction,
  auth: FlexAuth,
  submission = true,
): Hex {
  const fields: Input[] = [
    BigInt(transaction.chainId),
    getFeatures(transaction, auth),
  ];

  if (submission) {
    fields.push([]);
  }

  return bytesToHex(
    concatBytes([
      new Uint8Array([FLEX_AUTH_TRANSACTION_TYPE]),
      RLP.encode(fields),
    ]),
  );
}

/**
 * Build, sign and serialize the FLEX_AUTH transaction of a Monad native
 * post-quantum account.
 *
 * @param request - Request.
 * @param request.keyringType - Type of the keyring holding the key.
 * @param request.messenger - Controller messenger.
 * @param request.transactionMeta - Transaction to sign.
 * @returns Raw transaction and its hash.
 */
export async function signFlexAuthTransaction({
  keyringType,
  messenger,
  transactionMeta,
}: {
  keyringType: string;
  messenger: TransactionControllerMessenger;
  transactionMeta: TransactionMeta;
}): Promise<{ hash: Hex; rawTx: Hex }> {
  const { chainId, txParams } = transactionMeta;
  const from = txParams.from as Hex;
  const schemeId = getMonadSchemeId(keyringType);

  if (!schemeId) {
    throw new Error(`Unsupported Monad keyring type: ${keyringType}`);
  }

  const publicKey = await messenger.call(
    'KeyringController:getSigningPublicKey',
    { from, keyringType },
  );

  if (
    getFlexAuthSender({ publicKey, schemeId }).toLowerCase() !==
    from.toLowerCase()
  ) {
    throw new Error(`Account ${from} is not the account of its Monad key`);
  }

  const maxFeePerGas = BigInt(txParams.maxFeePerGas ?? txParams.gasPrice ?? 0);

  const transaction: FlexAuthTransaction = {
    accessList: txParams.accessList?.length ? txParams.accessList : undefined,
    chainId,
    data: txParams.data as Hex | undefined,
    gasLimit: BigInt(txParams.gas ?? 0),
    maxFeePerGas,
    maxPriorityFeePerGas: BigInt(txParams.maxPriorityFeePerGas ?? maxFeePerGas),
    nonce: BigInt(txParams.nonce ?? 0),
    to: txParams.to as Hex | undefined,
    value: BigInt(txParams.value ?? 0),
  };

  const authData = await messenger.call(
    'KeyringController:signTransactionHash',
    {
      from,
      hash: getFlexAuthTransactionSigningHash(transaction, {
        publicKey,
        schemeId,
      }),
      keyringType,
    },
  );

  const auth = { authData, publicKey, schemeId };

  return {
    hash: bytesToHex(
      keccak256(
        hexToBytes(serializeFlexAuthTransaction(transaction, auth, false)),
      ),
    ),
    rawTx: serializeFlexAuthTransaction(transaction, auth),
  };
}

/**
 * Get the features of a Monad flexible transaction, in ascending order of
 * feature ID, each `[id, value]`.
 *
 * @param transaction - Transaction.
 * @param auth - FLEX_AUTH authentication.
 * @returns Features.
 */
function getFeatures(
  transaction: FlexAuthTransaction,
  auth: FlexAuth,
): Input[] {
  const features: Input[] = [
    [Feature.Nonce, transaction.nonce],
    [Feature.GasLimit, transaction.gasLimit],
    [
      Feature.Call,
      [
        [CallField.To, hexToBytes(transaction.to ?? '0x')],
        [CallField.Value, transaction.value],
        [CallField.Data, hexToBytes(transaction.data ?? '0x')],
      ],
    ],
  ];

  if (transaction.accessList) {
    features.push([
      Feature.AccessList,
      transaction.accessList.map(({ address, storageKeys }) => [
        hexToBytes(address),
        storageKeys.map((key) => hexToBytes(key)),
      ]),
    ]);
  }

  features.push(
    [
      Feature.Fees,
      [transaction.maxPriorityFeePerGas, transaction.maxFeePerGas],
    ],
    [
      Feature.FlexAuth,
      [
        auth.schemeId,
        hexToBytes(auth.publicKey),
        hexToBytes(auth.authData ?? '0x'),
      ],
    ],
    [Feature.Sender, hexToBytes(getFlexAuthSender(auth))],
  );

  return features;
}
