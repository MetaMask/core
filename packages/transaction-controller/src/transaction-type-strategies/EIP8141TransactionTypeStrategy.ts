import type {
  TransactionMeta,
  TransactionSigner,
  TransactionTypeStrategy,
  TransactionTypeStrategyRequest,
  TransactionTypeStrategyResult,
} from '../types.js';
import { signFrameTransaction } from '../utils/eip8141.js';
import { getPQ7702Account } from '../utils/metamask-sca.js';
import { getPQAccount } from '../utils/pq-account.js';
import { isPQKeyringType } from '../utils/pq-algorithm.js';
import { PQTransactionType, getPQTransactionType } from '../utils/pq-chain.js';

/**
 * Signs EIP-8141 frame transactions of post-quantum frame accounts, and of
 * EOAs whose EIP-8130 Keystore actor is a post-quantum key, on frame chains.
 */
export class EIP8141TransactionTypeStrategy implements TransactionTypeStrategy {
  matchesTransaction({
    signer,
    transactionMeta,
  }: {
    signer: TransactionSigner;
    transactionMeta: TransactionMeta;
  }): boolean {
    return (
      getPQTransactionType(transactionMeta.chainId) ===
        PQTransactionType.EIP8141 && isPQKeyringType(signer.keyringType ?? '')
    );
  }

  async signTransaction({
    messenger,
    signer,
    transactionMeta,
  }: TransactionTypeStrategyRequest): Promise<TransactionTypeStrategyResult> {
    const { chainId } = transactionMeta;
    const keyringType = signer.keyringType as string;

    const account = signer.isEOA
      ? getPQ7702Account(keyringType, chainId)
      : getPQAccount(keyringType, chainId);

    const { rawTx } = await signFrameTransaction({
      account,
      keyringType,
      messenger,
      transactionMeta,
    });

    return { rawTx };
  }
}
