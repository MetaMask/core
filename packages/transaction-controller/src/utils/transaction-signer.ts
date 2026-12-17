import type { Hex } from '@metamask/utils';

import type { TransactionControllerMessenger } from '../TransactionController.js';
import type { TransactionMeta, TransactionSigner } from '../types.js';
import { getPQDelegatorAddress, getPQEOASigner } from '../sca/index.js';
import { isMonadPQKeyringType, isPQKeyringType } from './pq-algorithm.js';
import { PQTransactionType, getPQTransactionType } from './pq-chain.js';
import { rpcRequest } from './provider.js';

/**
 * Get the key signing a transaction.
 *
 * Accounts of post-quantum keyrings are signed by their keyring, if their
 * accounts exist on the chain: frame keyring accounts on frame chains, and
 * Monad keyring accounts on Monad chains.
 *
 * EOAs delegated to the PQ Lean DeleGator are signed by the post-quantum
 * keyring whose key for them is their only signer, on chain the source of
 * truth for the algorithm. It is checked on every transaction, so each chain
 * can use a different key and a replaced key is followed. EOAs with no such
 * signer, transactions with an authorization list, and transactions that
 * force ECDSA signing are signed by the EOA's own keyring.
 *
 * @param request - Request.
 * @param request.messenger - Controller messenger.
 * @param request.transactionMeta - Transaction.
 * @returns Signer.
 * @throws If the sender is an account of a post-quantum keyring whose
 * accounts do not exist on the chain.
 */
export async function getTransactionSigner({
  messenger,
  transactionMeta,
}: {
  messenger: TransactionControllerMessenger;
  transactionMeta: TransactionMeta;
}): Promise<TransactionSigner> {
  const { chainId, txParams } = transactionMeta;
  const from = (txParams.from as Hex).toLowerCase() as Hex;
  const transactionType = getPQTransactionType(chainId);
  const { keyrings } = messenger.call('KeyringController:getState');

  const ownerType = keyrings.find((keyring) =>
    keyring.accounts.some((account) => account.toLowerCase() === from),
  )?.type;

  if (
    ownerType &&
    (isPQKeyringType(ownerType) || isMonadPQKeyringType(ownerType))
  ) {
    const requiredTransactionType = isPQKeyringType(ownerType)
      ? PQTransactionType.EIP8141
      : PQTransactionType.FlexAuth;

    if (transactionType !== requiredTransactionType) {
      throw new Error(`${ownerType} accounts are not supported on ${chainId}`);
    }

    return { isEOA: false, keyringType: ownerType };
  }

  const pqSigner = await getPQSigner({
    from,
    keyringTypes: keyrings.map(({ type }) => type),
    messenger,
    transactionMeta,
  });

  const isECDSARequired =
    Boolean(transactionMeta.isECDSAForced) ||
    Boolean(txParams.authorizationList?.length);

  if (isECDSARequired || !pqSigner) {
    return { isEOA: true, keyringType: ownerType };
  }

  return { isEOA: true, ...pqSigner };
}

/**
 * Get the post-quantum signer of an EOA delegated to the PQ Lean DeleGator.
 *
 * @param request - Request.
 * @param request.from - The EOA.
 * @param request.keyringTypes - Types of the wallet's keyrings.
 * @param request.messenger - Controller messenger.
 * @param request.transactionMeta - Transaction.
 * @returns Signer, or undefined if none.
 */
async function getPQSigner({
  from,
  keyringTypes,
  messenger,
  transactionMeta,
}: {
  from: Hex;
  keyringTypes: string[];
  messenger: TransactionControllerMessenger;
  transactionMeta: TransactionMeta;
}): Promise<
  | Required<
      Pick<
        TransactionSigner,
        'isECDSADisabled' | 'keyringType' | 'publicKey' | 'verifier'
      >
    >
  | undefined
> {
  const { chainId, networkClientId } = transactionMeta;

  if (!getPQDelegatorAddress(chainId)) {
    return undefined;
  }

  const code = (await rpcRequest({
    messenger,
    networkClientId,
    method: 'eth_getCode',
    params: [from, 'latest'],
  })) as Hex;

  return await getPQEOASigner({
    call: async ({ data, to }) =>
      (await rpcRequest({
        messenger,
        networkClientId,
        method: 'eth_call',
        params: [{ data, to }, 'latest'],
      })) as Hex,
    chainId,
    code,
    from,
    getPublicKey: async (keyringType) =>
      await messenger.call('KeyringController:getSigningPublicKey', {
        from,
        keyringType,
      }),
    keyringTypes,
  });
}
