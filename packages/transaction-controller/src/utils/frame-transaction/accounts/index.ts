import type { Hex } from '@metamask/utils';

import type { TransactionControllerMessenger } from '../../../TransactionController.js';
import type { TransactionMeta } from '../../../types.js';
import { parseDelegationAddress } from '../../eip7702.js';
import { rpcRequest } from '../../provider.js';
import type { FrameAccount } from '../types.js';
import {
  PQ_7702_ACCOUNT,
  getPQ7702DelegatorAddress,
  getPQ7702Key,
  isPQ7702AdoptedCode,
  isPQ7702Delegator,
} from './pq-7702-account/pq-7702-account.js';
import { getPQAccount } from './pq-account/pq-account.js';
import { isPQKeyringType } from './pq-algorithm.js';

/**
 * Get the frame account implementation of a transaction's sender, if the
 * transaction must be sent as a frame transaction.
 *
 * Accounts of post-quantum keyrings always are. EOAs are when delegated to
 * the PQ EIP-7702 DeleGator with a registered key, or when they adopted its
 * code to disable ECDSA, except for transactions with an authorization list,
 * which frame transactions cannot carry, or that force ECDSA signing.
 *
 * @param request - Request.
 * @param request.messenger - Controller messenger.
 * @param request.transactionMeta - Transaction.
 * @returns Frame account, or undefined for standard transactions.
 * @throws If the EOA's registered key is not linked to a keyring of its
 * algorithm.
 */
export async function getFrameAccount({
  messenger,
  transactionMeta,
}: {
  messenger: TransactionControllerMessenger;
  transactionMeta: TransactionMeta;
}): Promise<FrameAccount | undefined> {
  const { chainId, isECDSAForced, networkClientId, txParams } = transactionMeta;
  const from = (txParams.from as Hex).toLowerCase() as Hex;
  const { keyrings } = messenger.call('KeyringController:getState');

  const ownerKeyring = keyrings.find((keyring) =>
    keyring.accounts.some((account) => account.toLowerCase() === from),
  );

  if (ownerKeyring && isPQKeyringType(ownerKeyring.type)) {
    return getPQAccount(ownerKeyring.type);
  }

  if (
    isECDSAForced ||
    !getPQ7702DelegatorAddress(chainId) ||
    txParams.authorizationList?.length
  ) {
    return undefined;
  }

  const getCode = async (address: Hex): Promise<Hex> =>
    (await rpcRequest({
      messenger,
      networkClientId,
      method: 'eth_getCode',
      params: [address, 'latest'],
    })) as Hex;

  const code = await getCode(from);
  const delegationAddress = parseDelegationAddress(code);

  const hasDelegatorCode = delegationAddress
    ? isPQ7702Delegator(chainId, delegationAddress)
    : await isPQ7702AdoptedCode({ chainId, code, getCode });

  if (!hasDelegatorCode) {
    return undefined;
  }

  const key = await getPQ7702Key(
    async (data) =>
      (await rpcRequest({
        messenger,
        networkClientId,
        method: 'eth_call',
        params: [{ data, to: from }, 'latest'],
      })) as Hex,
  );

  if (!key) {
    return undefined;
  }

  const linkedKeyring = keyrings.find((keyring) =>
    keyring.frameAccounts?.some((account) => account.toLowerCase() === from),
  );

  if (!linkedKeyring) {
    throw new Error(
      `Account ${from} has a post-quantum key but is not linked to a keyring`,
    );
  }

  if (linkedKeyring.type !== key.keyringType) {
    throw new Error(
      `Account ${from} is linked to a ${linkedKeyring.type} but its registered key requires ${key.keyringType ?? 'an unsupported algorithm'}`,
    );
  }

  return PQ_7702_ACCOUNT;
}

export { getPQAccount } from './pq-account/pq-account.js';
export {
  PQ_7702_ACCOUNT,
  getPQ7702DelegatorAddress,
  getPQ7702Key,
  getPQ7702KeyRegistrationHash,
  getPQ7702MigratorAddress,
  getPQ7702RegisterKeyData,
  getPQ7702RegisterKeyKeyringType,
  isPQ7702AdoptedCode,
  isPQ7702Delegator,
  isPQ7702DisableECDSAData,
  isPQ7702RegisterKeyData,
} from './pq-7702-account/pq-7702-account.js';
export { getPQAlgorithmId, getPQKeyringType } from './pq-algorithm.js';
