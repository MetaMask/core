import type { Hex } from '@metamask/utils';

import type { TransactionControllerMessenger } from '../TransactionController.js';
import type { TransactionMeta } from '../types.js';
import { parseDelegationAddress } from './eip7702.js';
import type { FrameAccount } from './frame.js';
import {
  getPQ7702Account,
  getPQ7702AuthenticatorAddress,
  getPQ7702AuthenticatorKeyringType,
  getPQ7702DelegatorAddress,
  getPQ7702KeyAuthenticator,
  isPQ7702Delegator,
} from './pq-7702-account.js';
import { getPQAccount } from './pq-account.js';
import { isPQKeyringType } from './pq-algorithm.js';
import { rpcRequest } from './provider.js';

/**
 * Get the frame account implementation of a transaction's sender, if the
 * transaction must be sent as a frame transaction.
 *
 * Accounts of post-quantum keyrings always are. EOAs are when delegated to
 * the PQ EIP-7702 DeleGator, with or without ECDSA disabled, and the key of the keyring they are linked to is their actor in the
 * EIP-8130 Keystore records in their own storage, except for transactions with an authorization list,
 * which frame transactions cannot carry, or that force ECDSA signing.
 *
 * @param request - Request.
 * @param request.messenger - Controller messenger.
 * @param request.transactionMeta - Transaction.
 * @returns Frame account, or undefined for standard transactions.
 * @throws If the linked key is a Keystore actor with the authenticator of
 * another algorithm.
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

  const delegationAddress = parseDelegationAddress(await getCode(from));

  if (!delegationAddress || !isPQ7702Delegator(chainId, delegationAddress)) {
    return undefined;
  }

  const linkedKeyring = keyrings.find((keyring) =>
    keyring.frameAccounts?.some((account) => account.toLowerCase() === from),
  );

  if (!linkedKeyring) {
    return undefined;
  }

  const publicKey = await messenger.call(
    'KeyringController:getFramePublicKey',
    { from, keyringType: linkedKeyring.type },
  );

  const authenticator = await getPQ7702KeyAuthenticator({
    account: from,
    chainId,
    getStorageAt: async (address, slot) =>
      (await rpcRequest({
        messenger,
        networkClientId,
        method: 'eth_getStorageAt',
        params: [address, slot, 'latest'],
      })) as Hex,
    publicKey,
  });

  if (!authenticator) {
    return undefined;
  }

  if (
    authenticator.toLowerCase() !==
    getPQ7702AuthenticatorAddress(linkedKeyring.type).toLowerCase()
  ) {
    throw new Error(
      `Account ${from} is linked to a ${linkedKeyring.type} but its Keystore key requires ${getPQ7702AuthenticatorKeyringType(authenticator) ?? 'an unsupported authenticator'}`,
    );
  }

  return getPQ7702Account(linkedKeyring.type);
}
