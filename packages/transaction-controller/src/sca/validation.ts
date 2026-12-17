import {
  KEY_MANAGEMENT_METHODS,
  LEAN_ACCOUNT_DOMAIN_NAME,
  decodeBatch,
  getSelector,
} from './abi.js';

/** EIP-712 domain names of messages managing the account's keys. */
const KEY_MANAGEMENT_DOMAIN_NAMES = [LEAN_ACCOUNT_DOMAIN_NAME, 'Bootloader'];

/** EIP-712 primary types of messages managing the account's keys. */
const KEY_MANAGEMENT_PRIMARY_TYPES = [
  'Initialize4337',
  'Migrate',
  'SetSigners',
  'ValidationUpdate',
];

/**
 * Whether EIP-712 typed data requested by a dApp would manage the keys of the
 * signing account, such as replacing its signers or migrating it, so must be
 * rejected.
 *
 * @param request - Request.
 * @param request.account - Signing account.
 * @param request.data - Typed data.
 * @returns True if the typed data manages the account's keys.
 */
export function isPQKeyManagementTypedData({
  account,
  data,
}: {
  account: string;
  data: unknown;
}): boolean {
  const { domain, primaryType } = (data ?? {}) as {
    domain?: { name?: unknown; verifyingContract?: unknown };
    primaryType?: unknown;
  };

  const verifyingContract = domain?.verifyingContract;

  if (
    typeof verifyingContract !== 'string' ||
    verifyingContract.toLowerCase() !== account.toLowerCase()
  ) {
    return false;
  }

  return (
    KEY_MANAGEMENT_DOMAIN_NAMES.includes(String(domain?.name)) ||
    KEY_MANAGEMENT_PRIMARY_TYPES.includes(String(primaryType))
  );
}

/**
 * Whether a transaction requested by a dApp calls a key management method of
 * the sending account on itself, such as replacing its signers, disabling
 * ECDSA or migrating it, directly or in a batch, so must be rejected.
 *
 * @param request - Request.
 * @param request.data - Transaction data.
 * @param request.from - Sender.
 * @param request.to - Recipient.
 * @returns True if the transaction manages the account's keys.
 */
export function isPQKeyManagementTransaction({
  data,
  from,
  to,
}: {
  data?: string;
  from: string;
  to?: string;
}): boolean {
  if (!to || !data || to.toLowerCase() !== from.toLowerCase()) {
    return false;
  }

  const batch = decodeBatch(data);

  if (batch) {
    return batch.some((call) =>
      isPQKeyManagementTransaction({ data: call.data, from, to: call.to }),
    );
  }

  const selector = data.slice(0, 10).toLowerCase();

  return KEY_MANAGEMENT_METHODS.some(
    (method) => getSelector(method) === selector,
  );
}
