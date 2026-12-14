import type {
  TransactionMeta,
  TransactionTypeStrategy,
  TransactionTypeStrategyRequest,
  TransactionTypeStrategyResult,
} from '../types.js';
import { signAuthorizationList } from '../utils/eip7702.js';
import { StandardTransactionTypeStrategy } from './StandardTransactionTypeStrategy.js';

/**
 * Signs EIP-7702 transactions: signs their authorization list, then the
 * transaction with the sender's keyring.
 */
export class EIP7702TransactionTypeStrategy implements TransactionTypeStrategy {
  readonly #standard = new StandardTransactionTypeStrategy();

  matchesTransaction({
    transactionMeta,
  }: {
    transactionMeta: TransactionMeta;
  }): boolean {
    return Boolean(transactionMeta.txParams.authorizationList?.length);
  }

  async signTransaction(
    request: TransactionTypeStrategyRequest,
  ): Promise<TransactionTypeStrategyResult> {
    const { messenger, transactionMeta } = request;
    const { authorizationList } = transactionMeta.txParams;

    const signedAuthorizationList = await signAuthorizationList({
      authorizationList,
      messenger,
      transactionMeta,
    });

    const txParams = {
      ...transactionMeta.txParams,
      authorizationList: signedAuthorizationList ?? authorizationList,
    };

    const result = await this.#standard.signTransaction({
      ...request,
      transactionMeta: { ...transactionMeta, txParams },
    });

    return { ...result, txParams };
  }
}
