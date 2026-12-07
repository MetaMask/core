import type { Hex } from '@metamask/utils';

import type { TransactionControllerMessenger } from '../../../TransactionController.js';
import type { TransactionMeta } from '../../../types.js';
import { parseDelegationAddress } from '../../eip7702.js';
import { rpcRequest } from '../../provider.js';
import type { FrameAccount } from '../types.js';
import {
  PQ_7702_ACCOUNT,
  PQ_KEY_HASH_SELECTOR,
  getPQ7702DelegatorAddress,
  isPQ7702Delegator,
} from './pq-7702-account/pq-7702-account.js';
import { PQ_ACCOUNT } from './pq-account/pq-account.js';

/** Frame account implementation of the accounts in each keyring type. */
const FRAME_ACCOUNTS_BY_KEYRING_TYPE: Record<string, FrameAccount> = {
  'PQ Keyring': PQ_ACCOUNT,
};

/**
 * Get the frame account implementation of a transaction's sender, if the
 * transaction must be sent as a frame transaction.
 *
 * Accounts of frame-only keyrings always are. EOAs are when delegated to the
 * PQ EIP-7702 DeleGator with a registered key, including EOAs that disabled
 * their ECDSA authority (EIP-7851), except for transactions with
 * an authorization list, which frame transactions cannot carry, or that force
 * ECDSA signing.
 *
 * @param request - Request.
 * @param request.messenger - Controller messenger.
 * @param request.transactionMeta - Transaction.
 * @returns Frame account, or undefined for standard transactions.
 */
export async function getFrameAccount({
  messenger,
  transactionMeta,
}: {
  messenger: TransactionControllerMessenger;
  transactionMeta: TransactionMeta;
}): Promise<FrameAccount | undefined> {
  const { chainId, isECDSAForced, networkClientId, txParams } =
    transactionMeta;
  const from = txParams.from as Hex;

  const keyringAccount = getKeyringFrameAccount(messenger, from);

  if (keyringAccount) {
    return keyringAccount;
  }

  if (
    isECDSAForced ||
    !getPQ7702DelegatorAddress(chainId) ||
    txParams.authorizationList?.length
  ) {
    return undefined;
  }

  const code = (await rpcRequest({
    messenger,
    networkClientId,
    method: 'eth_getCode',
    params: [from, 'latest'],
  })) as Hex;

  const delegationAddress = parseDelegationAddress(code);

  if (!delegationAddress || !isPQ7702Delegator(chainId, delegationAddress)) {
    return undefined;
  }

  const keyHash = (await rpcRequest({
    messenger,
    networkClientId,
    method: 'eth_call',
    params: [{ data: PQ_KEY_HASH_SELECTOR, to: from }, 'latest'],
  })) as Hex;

  return BigInt(keyHash || '0x0') === 0n ? undefined : PQ_7702_ACCOUNT;
}

/**
 * Get the frame account implementation of the keyring holding an account.
 *
 * @param messenger - Controller messenger.
 * @param address - Account address.
 * @returns Frame account, or undefined if the keyring has none.
 */
function getKeyringFrameAccount(
  messenger: TransactionControllerMessenger,
  address: string,
): FrameAccount | undefined {
  const { keyrings } = messenger.call('KeyringController:getState');
  const normalizedAddress = address.toLowerCase();

  const keyring = keyrings.find((candidate) =>
    candidate.accounts.some(
      (account) => account.toLowerCase() === normalizedAddress,
    ),
  );

  return keyring ? FRAME_ACCOUNTS_BY_KEYRING_TYPE[keyring.type] : undefined;
}

export { getPQAccountAddress } from './pq-account/pq-account.js';
export {
  getPQ7702DelegatorAddress,
  getPQ7702RegisterKeyData,
  isPQ7702Delegator,
  isPQ7702DisableECDSAData,
  isPQ7702RegisterKeyData,
} from './pq-7702-account/pq-7702-account.js';
