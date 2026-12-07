import type { Hex } from '@metamask/utils';

import type { TransactionControllerMessenger } from '../../TransactionController.js';
import type { TransactionMeta } from '../../types.js';
import { rpcRequest } from '../provider.js';
import { PQ_KEYRING_TYPE } from './constants.js';
import {
  getFrameTransactionHash,
  serializeFrameTransaction,
} from './encode.js';
import {
  buildPQFrameTransaction,
  signPQFrameTransaction,
} from './pq-account.js';

/** Keyring methods required to sign PQ frame transactions. */
export type PQKeyring = {
  getPublicKey: (address: Hex) => Promise<Hex>;
  signFrameTransactionHash: (address: Hex, hash: Uint8Array) => Promise<Hex>;
  type: string;
};

/**
 * Check if an account is managed by the PQ keyring.
 *
 * @param messenger - Controller messenger.
 * @param address - Account address.
 * @returns True if the account belongs to the PQ keyring.
 */
export function isPQAccount(
  messenger: TransactionControllerMessenger,
  address: string,
): boolean {
  const { keyrings } = messenger.call('KeyringController:getState');
  const normalizedAddress = address.toLowerCase();

  return keyrings.some(
    (keyring) =>
      keyring.type === PQ_KEYRING_TYPE &&
      keyring.accounts.some(
        (account) => account.toLowerCase() === normalizedAddress,
      ),
  );
}

/**
 * Build, sign and serialize an EIP-8141 frame transaction for a PQ account.
 *
 * @param request - Request.
 * @param request.messenger - Controller messenger.
 * @param request.transactionMeta - Transaction to sign.
 * @returns Raw transaction and its hash.
 */
export async function signPQTransaction({
  messenger,
  transactionMeta,
}: {
  messenger: TransactionControllerMessenger;
  transactionMeta: TransactionMeta;
}): Promise<{ hash: Hex; rawTx: Hex }> {
  const { chainId, networkClientId, txParams } = transactionMeta;
  const from = txParams.from as Hex;

  const code = (await rpcRequest({
    messenger,
    networkClientId,
    method: 'eth_getCode',
    params: [from, 'latest'],
  })) as string;

  const isDeployed = Boolean(code && code !== '0x');
  const maxFeePerGas = BigInt(txParams.maxFeePerGas ?? txParams.gasPrice ?? 0);
  const maxPriorityFeePerGas = BigInt(
    txParams.maxPriorityFeePerGas ?? maxFeePerGas,
  );

  return (await messenger.call(
    'KeyringController:withKeyring',
    { address: from },
    async ({ keyring }) => {
      const pqKeyring = keyring as unknown as PQKeyring;
      const publicKey = await pqKeyring.getPublicKey(from);

      const unsigned = buildPQFrameTransaction({
        calls: [
          {
            data: txParams.data as Hex | undefined,
            to: txParams.to as Hex,
            value: BigInt(txParams.value ?? 0),
          },
        ],
        chainId: BigInt(chainId),
        isDeployed,
        maxFeePerGas,
        maxPriorityFeePerGas,
        nonce: BigInt(txParams.nonce ?? 0),
        publicKey,
      });

      const signed = await signPQFrameTransaction(
        unsigned,
        publicKey,
        async (hash) => await pqKeyring.signFrameTransactionHash(from, hash),
      );

      return {
        hash: getFrameTransactionHash(signed),
        rawTx: serializeFrameTransaction(signed),
      };
    },
  )) as { hash: Hex; rawTx: Hex };
}
