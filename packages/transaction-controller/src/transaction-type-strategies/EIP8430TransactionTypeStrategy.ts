import type {
  TransactionMeta,
  TransactionSigner,
  TransactionTypeStrategy,
  TransactionTypeStrategyRequest,
  TransactionTypeStrategyResult,
} from '../types.js';
import { signEIP8430Transaction } from '../utils/eip8430.js';
import { isPQKeyringType } from '../utils/pq-algorithm.js';
import { PQTransactionType, getPQTransactionType } from '../utils/pq-chain.js';

/**
 * Signs EIP-8430 transactions (type 0x79, as on Base) of EOAs whose EIP-8130 Keystore actor is a
 * post-quantum key, on Base chains.
 */
export class EIP8430TransactionTypeStrategy implements TransactionTypeStrategy {
  matchesTransaction({
    signer,
    transactionMeta,
  }: {
    signer: TransactionSigner;
    transactionMeta: TransactionMeta;
  }): boolean {
    return (
      getPQTransactionType(transactionMeta.chainId) ===
        PQTransactionType.EIP8430 &&
      signer.isEOA &&
      isPQKeyringType(signer.keyringType ?? '')
    );
  }

  async signTransaction({
    messenger,
    signer,
    transactionMeta,
  }: TransactionTypeStrategyRequest): Promise<TransactionTypeStrategyResult> {
    const { rawTx } = await signEIP8430Transaction({
      keyringType: signer.keyringType as string,
      messenger,
      transactionMeta,
    });

    return { rawTx };
  }
}
