import type { TransactionControllerMessenger } from '../../../TransactionController.js';
import type { FrameAccount } from '../types.js';
import { PQ_ACCOUNT } from './pq-account/pq-account.js';

/** Frame account implementation of the accounts in each keyring type. */
const FRAME_ACCOUNTS_BY_KEYRING_TYPE: Record<string, FrameAccount> = {
  'PQ Keyring': PQ_ACCOUNT,
};

/**
 * Get the frame account implementation of an account, if its transactions
 * must be sent as frame transactions.
 *
 * @param messenger - Controller messenger.
 * @param address - Account address.
 * @returns Frame account, or undefined for standard accounts.
 */
export function getFrameAccount(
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
