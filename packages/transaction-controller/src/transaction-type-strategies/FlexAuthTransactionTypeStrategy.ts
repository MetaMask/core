import type {
  TransactionMeta,
  TransactionSigner,
  TransactionTypeStrategy,
  TransactionTypeStrategyRequest,
  TransactionTypeStrategyResult,
} from '../types.js';
import { signFlexAuthTransaction } from '../utils/flex-auth.js';
import { isMonadPQKeyringType } from '../utils/pq-algorithm.js';
import { PQTransactionType, getPQTransactionType } from '../utils/pq-chain.js';

/**
 * Signs Monad type 0x40 FLEX_AUTH transactions of Monad native post-quantum
 * accounts, on Monad chains.
 */
export class FlexAuthTransactionTypeStrategy implements TransactionTypeStrategy {
  matchesTransaction({
    signer,
    transactionMeta,
  }: {
    signer: TransactionSigner;
    transactionMeta: TransactionMeta;
  }): boolean {
    return (
      getPQTransactionType(transactionMeta.chainId) ===
        PQTransactionType.FlexAuth &&
      isMonadPQKeyringType(signer.keyringType ?? '')
    );
  }

  async signTransaction({
    messenger,
    signer,
    transactionMeta,
  }: TransactionTypeStrategyRequest): Promise<TransactionTypeStrategyResult> {
    const { rawTx } = await signFlexAuthTransaction({
      keyringType: signer.keyringType as string,
      messenger,
      transactionMeta,
    });

    return { rawTx };
  }
}
