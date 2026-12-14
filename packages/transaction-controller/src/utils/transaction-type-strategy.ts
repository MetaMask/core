import { EIP7702TransactionTypeStrategy } from '../transaction-type-strategies/EIP7702TransactionTypeStrategy.js';
import { EIP8141TransactionTypeStrategy } from '../transaction-type-strategies/EIP8141TransactionTypeStrategy.js';
import { EIP8430TransactionTypeStrategy } from '../transaction-type-strategies/EIP8430TransactionTypeStrategy.js';
import { FlexAuthTransactionTypeStrategy } from '../transaction-type-strategies/FlexAuthTransactionTypeStrategy.js';
import { StandardTransactionTypeStrategy } from '../transaction-type-strategies/StandardTransactionTypeStrategy.js';
import type {
  TransactionMeta,
  TransactionSigner,
  TransactionTypeStrategy,
} from '../types.js';

/** Transaction type strategies, in order of precedence. */
const TRANSACTION_TYPE_STRATEGIES: TransactionTypeStrategy[] = [
  new EIP8141TransactionTypeStrategy(),
  new EIP8430TransactionTypeStrategy(),
  new FlexAuthTransactionTypeStrategy(),
  new EIP7702TransactionTypeStrategy(),
  new StandardTransactionTypeStrategy(),
];

/**
 * Get the strategy encoding a transaction: the first that matches it.
 *
 * @param request - Request.
 * @param request.signer - Key signing the transaction.
 * @param request.transactionMeta - Transaction.
 * @returns Transaction type strategy.
 */
export function getTransactionTypeStrategy({
  signer,
  transactionMeta,
}: {
  signer: TransactionSigner;
  transactionMeta: TransactionMeta;
}): TransactionTypeStrategy {
  return TRANSACTION_TYPE_STRATEGIES.find((strategy) =>
    strategy.matchesTransaction({ signer, transactionMeta }),
  ) as TransactionTypeStrategy;
}
