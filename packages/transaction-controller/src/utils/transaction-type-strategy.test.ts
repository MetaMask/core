import { describe, expect, it } from 'vitest';

import { EIP7702TransactionTypeStrategy } from '../transaction-type-strategies/EIP7702TransactionTypeStrategy.js';
import { EIP8141TransactionTypeStrategy } from '../transaction-type-strategies/EIP8141TransactionTypeStrategy.js';
import { EIP8430TransactionTypeStrategy } from '../transaction-type-strategies/EIP8430TransactionTypeStrategy.js';
import { FlexAuthTransactionTypeStrategy } from '../transaction-type-strategies/FlexAuthTransactionTypeStrategy.js';
import { StandardTransactionTypeStrategy } from '../transaction-type-strategies/StandardTransactionTypeStrategy.js';
import type { TransactionMeta } from '../types.js';
import { getTransactionTypeStrategy } from './transaction-type-strategy.js';

const FRAME_CHAIN_ID = '0x539';
const BASE_CHAIN_ID = '0x509d889';
const MONAD_CHAIN_ID = '0x4eaf';
const ML_DSA_65_KEYRING_TYPE = 'ML-DSA-65 Keyring';
const ML_DSA_65_MONAD_KEYRING_TYPE = 'ML-DSA-65 Monad Keyring';
const HD_KEYRING_TYPE = 'HD Key Tree';

/**
 * Create a transaction.
 *
 * @param chainId - Chain ID.
 * @param txParams - Transaction params overrides.
 * @returns Transaction.
 */
function createTransaction(
  chainId: string,
  txParams: Partial<TransactionMeta['txParams']> = {},
): TransactionMeta {
  return {
    chainId,
    txParams: { from: '0x1', ...txParams },
  } as TransactionMeta;
}

describe('getTransactionTypeStrategy', () => {
  it.each([
    [
      'frame accounts on frame chains',
      FRAME_CHAIN_ID,
      { isEOA: false, keyringType: ML_DSA_65_KEYRING_TYPE },
      EIP8141TransactionTypeStrategy,
    ],
    [
      'EOAs with a post-quantum actor on frame chains',
      FRAME_CHAIN_ID,
      { isEOA: true, keyringType: ML_DSA_65_KEYRING_TYPE },
      EIP8141TransactionTypeStrategy,
    ],
    [
      'EOAs with a post-quantum actor on Base chains',
      BASE_CHAIN_ID,
      { isEOA: true, keyringType: ML_DSA_65_KEYRING_TYPE },
      EIP8430TransactionTypeStrategy,
    ],
    [
      'Monad accounts on Monad chains',
      MONAD_CHAIN_ID,
      { isEOA: false, keyringType: ML_DSA_65_MONAD_KEYRING_TYPE },
      FlexAuthTransactionTypeStrategy,
    ],
    [
      'EOAs on frame chains',
      FRAME_CHAIN_ID,
      { isEOA: true, keyringType: HD_KEYRING_TYPE },
      StandardTransactionTypeStrategy,
    ],
    [
      'post-quantum keys on other chains',
      '0x1',
      { isEOA: true, keyringType: ML_DSA_65_KEYRING_TYPE },
      StandardTransactionTypeStrategy,
    ],
    [
      'Monad accounts on other chains',
      FRAME_CHAIN_ID,
      { isEOA: false, keyringType: ML_DSA_65_MONAD_KEYRING_TYPE },
      StandardTransactionTypeStrategy,
    ],
    [
      'EOAs without a keyring',
      '0x1',
      { isEOA: true },
      StandardTransactionTypeStrategy,
    ],
  ])('returns the strategy of %s', (_title, chainId, signer, expected) => {
    expect(
      getTransactionTypeStrategy({
        signer,
        transactionMeta: createTransaction(chainId),
      }),
    ).toBeInstanceOf(expected);
  });

  it('returns the EIP-7702 strategy for transactions with an authorization list', () => {
    expect(
      getTransactionTypeStrategy({
        signer: { isEOA: true, keyringType: HD_KEYRING_TYPE },
        transactionMeta: createTransaction(FRAME_CHAIN_ID, {
          authorizationList: [{ address: '0x2' }],
        }),
      }),
    ).toBeInstanceOf(EIP7702TransactionTypeStrategy);
  });
});
