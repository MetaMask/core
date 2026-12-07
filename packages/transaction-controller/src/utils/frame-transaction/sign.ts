import { bytesToHex } from '@metamask/utils';
import type { Hex } from '@metamask/utils';

import type { TransactionControllerMessenger } from '../../TransactionController.js';
import type { TransactionMeta } from '../../types.js';
import { rpcRequest } from '../provider.js';
import { buildFrameTransaction } from './build.js';
import {
  getFrameTransactionHash,
  getFrameTransactionSigHash,
  serializeFrameTransaction,
} from './encode.js';
import type { FrameAccount } from './types.js';

/**
 * Build, sign and serialize an EIP-8141 frame transaction.
 * Keys never leave the keyring, which only signs the canonical signature hash.
 *
 * @param request - Request.
 * @param request.account - Frame account implementation of the sender.
 * @param request.messenger - Controller messenger.
 * @param request.transactionMeta - Transaction to sign.
 * @returns Raw transaction and its hash.
 */
export async function signFrameTransaction({
  account,
  messenger,
  transactionMeta,
}: {
  account: FrameAccount;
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

  const maxFeePerGas = BigInt(txParams.maxFeePerGas ?? txParams.gasPrice ?? 0);

  const publicKey = await messenger.call(
    'KeyringController:getFramePublicKey',
    { from },
  );

  const unsigned = buildFrameTransaction({
    account,
    calls: [
      {
        data: txParams.data as Hex | undefined,
        to: txParams.to as Hex,
        value: BigInt(txParams.value ?? 0),
      },
    ],
    chainId: BigInt(chainId),
    from,
    isDeployed: Boolean(code && code !== '0x'),
    maxFeePerGas,
    maxPriorityFeePerGas: BigInt(txParams.maxPriorityFeePerGas ?? maxFeePerGas),
    nonce: BigInt(txParams.nonce ?? 0),
    publicKey,
  });

  const signature = await messenger.call(
    'KeyringController:signFrameTransactionHash',
    { from, hash: bytesToHex(getFrameTransactionSigHash(unsigned)) },
  );

  const signed = {
    ...unsigned,
    signatures: account.getSignatures({ publicKey, signature }),
  };

  return {
    hash: getFrameTransactionHash(signed),
    rawTx: serializeFrameTransaction(signed),
  };
}
