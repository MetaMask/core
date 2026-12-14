import type { TypedTxData } from '@ethereumjs/tx';

import type {
  TransactionTypeStrategy,
  TransactionTypeStrategyRequest,
  TransactionTypeStrategyResult,
} from '../types.js';
import { prepareTransaction, serializeTransaction } from '../utils/prepare.js';

/**
 * Signs standard transactions, such as EIP-1559 and legacy transactions,
 * with the sender's keyring. Matches every transaction, so must be last.
 */
export class StandardTransactionTypeStrategy implements TransactionTypeStrategy {
  matchesTransaction(): boolean {
    return true;
  }

  async signTransaction({
    messenger,
    transactionMeta,
  }: TransactionTypeStrategyRequest): Promise<TransactionTypeStrategyResult> {
    const { chainId, txParams } = transactionMeta;
    const unsignedEthTx = prepareTransaction(chainId, txParams);

    const signedTxData: TypedTxData = await messenger.call(
      'KeyringController:signTransaction',
      unsignedEthTx,
      txParams.from,
    );

    return {
      rawTx: serializeTransaction(chainId, signedTxData),
      signedTxData,
    };
  }
}
