import type { Hex } from '@metamask/utils';

import type {
  TransactionMeta,
  TransactionSigner,
  TransactionTypeStrategy,
  TransactionTypeStrategyRequest,
  TransactionTypeStrategyResult,
} from '../types.js';
import {
  cropDelegationProofs,
  getECDSAFrameAccount,
  getPQDelegatedFrameAccount,
  getPQFrameAccount,
  getPQFrameRegistration,
  isPQFrameRegistration,
} from '../sca/index.js';
import { signFrameTransaction } from '../utils/eip8141.js';
import { isPQKeyringType } from '../utils/pq-algorithm.js';
import { PQTransactionType, getPQTransactionType } from '../utils/pq-chain.js';
import { rpcRequest } from '../utils/provider.js';

/**
 * Signs EIP-8141 frame transactions of post-quantum frame accounts, and of
 * EOAs whose signer is a post-quantum key, on frame chains. Also signs the
 * registration of an EOA's first post-quantum key with ECDSA disabled, and
 * delegation redemptions with post-quantum delegation signatures, with a
 * PROOF frame per signature, for other EOAs.
 */
export class EIP8141TransactionTypeStrategy implements TransactionTypeStrategy {
  matchesTransaction({
    signer,
    transactionMeta,
  }: {
    signer: TransactionSigner;
    transactionMeta: TransactionMeta;
  }): boolean {
    const { txParams } = transactionMeta;

    return (
      getPQTransactionType(transactionMeta.chainId) ===
        PQTransactionType.EIP8141 &&
      (isPQKeyringType(signer.keyringType ?? '') ||
        isPQFrameRegistration({
          data: txParams.data,
          from: txParams.from,
          to: txParams.to,
        }) ||
        Boolean(
          cropDelegationProofs({
            chainId: transactionMeta.chainId,
            data: transactionMeta.txParams.data,
            to: transactionMeta.txParams.to,
          }),
        ))
    );
  }

  async signTransaction({
    messenger,
    signer,
    transactionMeta,
  }: TransactionTypeStrategyRequest): Promise<TransactionTypeStrategyResult> {
    const { chainId, networkClientId, txParams } = transactionMeta;

    if (
      isPQFrameRegistration({
        data: txParams.data,
        from: txParams.from,
        to: txParams.to,
      })
    ) {
      const from = txParams.from as Hex;

      const code = (await rpcRequest({
        messenger,
        networkClientId,
        method: 'eth_getCode',
        params: [from, 'latest'],
      })) as Hex;

      const registration = await getPQFrameRegistration({
        call: async ({ data, to }) =>
          (await rpcRequest({
            messenger,
            networkClientId,
            method: 'eth_call',
            params: [{ data, to }, 'latest'],
          })) as Hex,
        chainId,
        code,
        data: txParams.data as Hex,
        from,
      });

      const { rawTx } = await signFrameTransaction({
        account: registration.account,
        calls: registration.calls,
        keyringType: registration.keyringType,
        messenger,
        transactionMeta,
      });

      return { rawTx };
    }

    const keyringType = isPQKeyringType(signer.keyringType ?? '')
      ? (signer.keyringType as string)
      : undefined;

    let account = getECDSAFrameAccount();

    if (keyringType) {
      account = signer.isEOA
        ? getPQDelegatedFrameAccount(keyringType, chainId)
        : getPQFrameAccount(keyringType, chainId);
    }

    const { rawTx } = await signFrameTransaction({
      account,
      keyringType,
      messenger,
      transactionMeta,
    });

    return { rawTx };
  }
}
