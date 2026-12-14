import { RLP } from '@ethereumjs/rlp';
import type { Input } from '@ethereumjs/rlp';
import { bytesToHex, concatBytes, hexToBytes, remove0x } from '@metamask/utils';
import type { Hex } from '@metamask/utils';
import { keccak256 } from 'ethereum-cryptography/keccak';

import type { TransactionControllerMessenger } from '../TransactionController.js';
import type { TransactionMeta } from '../types.js';
import { getPQ7702AuthenticatorAddress } from './metamask-sca.js';
import { getPQSignatureLength, getPQVerifierGas } from './pq-algorithm.js';

/** EIP-8430 transaction type, as on Base. */
export const EIP8430_TRANSACTION_TYPE = 0x79;

/** Signing domain of the sender signature hash, `0x7900`. */
const SENDER_SIGNING_DOMAIN = new Uint8Array([EIP8430_TRANSACTION_TYPE, 0x00]);

/** Calldata gas per non-zero byte, charged on the sender authorization. */
const CALLDATA_GAS_PER_BYTE = 16;

/**
 * Margin over the estimate and the authorization calldata and verifier gas,
 * for the Keystore and authenticator calls authenticating the sender.
 */
const AUTHENTICATION_GAS_MARGIN = 100_000;

/** Call of a EIP-8430 transaction, from the sender. */
export type EIP8430Call = {
  data?: Hex;
  to: Hex;
  value?: bigint;
};

/**
 * Self-paid EIP-8430 transaction on the account nonce channel, without account
 * changes, validity window or metadata.
 */
export type EIP8430Transaction = {
  /** Phases of calls, each atomic. */
  calls: EIP8430Call[][];
  chainId: Hex;
  gasLimit: bigint;
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
  nonce: bigint;
  sender: Hex;
};

/**
 * Get the hash the sender of a EIP-8430 transaction signs:
 * `keccak256(0x7900 || rlp([chain_id, sender, nonce_key, nonce_sequence,
 * valid_after, valid_before, max_priority_fee_per_gas, max_fee_per_gas,
 * gas_limit, account_changes, calls, metadata, payer]))`.
 *
 * @param transaction - Transaction.
 * @returns Signature hash.
 */
export function getEIP8430TransactionSigningHash(
  transaction: EIP8430Transaction,
): Hex {
  return bytesToHex(
    keccak256(
      concatBytes([SENDER_SIGNING_DOMAIN, RLP.encode(getFields(transaction))]),
    ),
  );
}

/**
 * Serialize a signed EIP-8430 transaction,
 * `0x79 || rlp([...fields, sender_auth, payer_auth])`.
 *
 * @param transaction - Transaction.
 * @param senderAuth - Sender authorization, the 20-byte authenticator
 * followed by its data.
 * @returns Raw transaction.
 */
export function serializeEIP8430Transaction(
  transaction: EIP8430Transaction,
  senderAuth: Hex,
): Hex {
  return bytesToHex(
    concatBytes([
      new Uint8Array([EIP8430_TRANSACTION_TYPE]),
      RLP.encode([
        ...getFields(transaction),
        hexToBytes(senderAuth),
        new Uint8Array(),
      ]),
    ]),
  );
}

/**
 * Get the gas limit of a EIP-8430 transaction authenticated with a post-quantum
 * key: the estimate, plus the calldata gas of the sender authorization, the
 * algorithm's verifier gas and a margin for the Keystore and authenticator
 * calls.
 *
 * @param request - Request.
 * @param request.gas - Estimated gas of the call.
 * @param request.keyringType - Type of the keyring holding the key.
 * @param request.publicKey - Public key.
 * @returns Gas limit.
 */
export function getEIP8430TransactionGasLimit({
  gas,
  keyringType,
  publicKey,
}: {
  gas: bigint;
  keyringType: string;
  publicKey: Hex;
}): bigint {
  const authLength =
    20 + remove0x(publicKey).length / 2 + getPQSignatureLength(keyringType);

  return (
    gas +
    BigInt(
      CALLDATA_GAS_PER_BYTE * authLength +
        getPQVerifierGas(keyringType) +
        AUTHENTICATION_GAS_MARGIN,
    )
  );
}

/**
 * Build, sign and serialize the EIP-8430 transaction of an EOA that registered a
 * post-quantum key as its EIP-8130 Keystore actor. The node authenticates
 * the sender with the Keystore's `authenticateActor`, with the sender
 * authorization `authenticator || pk || signature`.
 *
 * @param request - Request.
 * @param request.keyringType - Type of the keyring holding the key.
 * @param request.messenger - Controller messenger.
 * @param request.transactionMeta - Transaction to sign.
 * @returns Raw transaction and its hash.
 */
export async function signEIP8430Transaction({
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

  if (!txParams.to) {
    throw new Error('EIP-8430 transactions cannot create contracts');
  }

  const authenticator = getPQ7702AuthenticatorAddress(keyringType, chainId);

  const publicKey = await messenger.call(
    'KeyringController:getSigningPublicKey',
    { from, keyringType },
  );

  const maxFeePerGas = BigInt(txParams.maxFeePerGas ?? txParams.gasPrice ?? 0);

  const transaction: EIP8430Transaction = {
    calls: [
      [
        {
          data: txParams.data as Hex | undefined,
          to: txParams.to as Hex,
          value: BigInt(txParams.value ?? 0),
        },
      ],
    ],
    chainId,
    gasLimit: getEIP8430TransactionGasLimit({
      gas: BigInt(txParams.gas ?? 0),
      keyringType,
      publicKey,
    }),
    maxFeePerGas,
    maxPriorityFeePerGas: BigInt(txParams.maxPriorityFeePerGas ?? maxFeePerGas),
    nonce: BigInt(txParams.nonce ?? 0),
    sender: from,
  };

  const signature = await messenger.call(
    'KeyringController:signTransactionHash',
    { from, hash: getEIP8430TransactionSigningHash(transaction), keyringType },
  );

  const rawTx = serializeEIP8430Transaction(
    transaction,
    bytesToHex(
      concatBytes([
        hexToBytes(authenticator),
        hexToBytes(publicKey),
        hexToBytes(signature),
      ]),
    ),
  );

  return { hash: bytesToHex(keccak256(hexToBytes(rawTx))), rawTx };
}

/**
 * Get the signed fields of a EIP-8430 transaction, through `payer`.
 *
 * @param transaction - Transaction.
 * @returns RLP fields.
 */
function getFields(transaction: EIP8430Transaction): Input[] {
  const empty = new Uint8Array();

  return [
    BigInt(transaction.chainId),
    hexToBytes(transaction.sender),
    0n,
    transaction.nonce,
    0n,
    0n,
    transaction.maxPriorityFeePerGas,
    transaction.maxFeePerGas,
    transaction.gasLimit,
    [],
    transaction.calls.map((phase) =>
      phase.map(({ data, to, value }) => [
        hexToBytes(to),
        value ?? 0n,
        hexToBytes(data ?? '0x'),
      ]),
    ),
    empty,
    empty,
  ];
}
