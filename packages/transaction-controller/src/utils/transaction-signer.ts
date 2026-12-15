import type { Hex } from '@metamask/utils';

import type { TransactionControllerMessenger } from '../TransactionController.js';
import type { TransactionMeta, TransactionSigner } from '../types.js';
import {
  isECDSADisabledDelegation,
  parseDelegationAddress,
} from './eip7702.js';
import {
  getPQ7702AuthenticatorAddress,
  getPQ7702KeyAuthenticator,
  getPQ7702KeystoreAddress,
  isPQ7702Delegator,
} from './metamask-sca.js';
import { isMonadPQKeyringType, isPQKeyringType } from './pq-algorithm.js';
import {
  PQTransactionType,
  getPQChain,
  getPQTransactionType,
} from './pq-chain.js';
import { rpcRequest } from './provider.js';

/**
 * Get the key signing a transaction.
 *
 * Accounts of post-quantum keyrings are signed by their keyring, if their
 * accounts exist on the chain: frame keyring accounts on frame chains, and
 * Monad keyring accounts on Monad chains.
 *
 * For EOAs on chains with an EIP-8130 Keystore, the Keystore is the source of
 * truth for the algorithm: the EOA is signed by the post-quantum keyring
 * whose key for it is its Keystore actor, with the authenticator of the
 * keyring's algorithm. It is checked on every transaction, so each chain can
 * use a different key and a replaced key is followed. On frame chains the
 * EOA must also be delegated to the PQ EIP-7702 DeleGator. EOAs with no
 * Keystore actor, transactions with an authorization list, and transactions
 * that force ECDSA signing are signed by the EOA's own keyring.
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

  const keystoreKey = await getKeystoreKey({
    from,
    keyringTypes: keyrings.map(({ type }) => type),
    messenger,
    transactionMeta,
  });

  const isECDSARequired =
    Boolean(transactionMeta.isECDSAForced) ||
    Boolean(txParams.authorizationList?.length);

  if (isECDSARequired || !keystoreKey) {
    return { isEOA: true, keyringType: ownerType };
  }

  return { isEOA: true, ...keystoreKey };
}

/**
 * Get the post-quantum keyring key of an EOA that is its EIP-8130 Keystore
 * actor.
 *
 * @param request - Request.
 * @param request.from - The EOA.
 * @param request.keyringTypes - Types of the wallet's keyrings.
 * @param request.messenger - Controller messenger.
 * @param request.transactionMeta - Transaction.
 * @returns Key, or undefined if none.
 */
async function getKeystoreKey({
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
        'authenticator' | 'isECDSADisabled' | 'keyringType' | 'publicKey'
      >
    >
  | undefined
> {
  const { chainId, networkClientId } = transactionMeta;

  const chain = getPQChain(chainId);

  if (!chain || !getPQ7702KeystoreAddress(chainId)) {
    return undefined;
  }

  const code = (await rpcRequest({
    messenger,
    networkClientId,
    method: 'eth_getCode',
    params: [from, 'latest'],
  })) as Hex;

  if (chain.transactionType === PQTransactionType.EIP8141) {
    const delegationAddress = parseDelegationAddress(code);

    if (!delegationAddress || !isPQ7702Delegator(chainId, delegationAddress)) {
      return undefined;
    }
  }

  const candidates = Object.keys(chain.authenticators).filter((type) =>
    keyringTypes.includes(type),
  );

  for (const keyringType of candidates) {
    let publicKey: Hex;

    try {
      publicKey = await messenger.call(
        'KeyringController:getSigningPublicKey',
        { from, keyringType },
      );
    } catch {
      // The keyring has no key for the EOA, such as if not of an SRP.
      continue;
    }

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

    const expectedAuthenticator = getPQ7702AuthenticatorAddress(
      keyringType,
      chainId,
    );

    if (authenticator?.toLowerCase() === expectedAuthenticator.toLowerCase()) {
      return {
        authenticator: expectedAuthenticator,
        isECDSADisabled: isECDSADisabledDelegation(code),
        keyringType,
        publicKey,
      };
    }
  }

  return undefined;
}
