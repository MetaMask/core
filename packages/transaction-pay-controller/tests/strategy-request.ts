import type { TransactionMeta } from '@metamask/transaction-controller';
import type { Hex } from '@metamask/utils';

import type {
  PayStrategyGetQuotesRequest,
  TransactionData,
  TransactionPayControllerMessenger,
  TransactionPaymentToken,
  TransactionPayRequiredToken,
  TransactionPaySourceAmount,
} from '../src/types.js';
import { getMessengerMock } from './messenger-mock.js';

export const STRATEGY_REQUEST_FROM_MOCK =
  '0x1234567890123456789012345678901234567891' as Hex;

export const STRATEGY_REQUEST_PAYMENT_TOKEN_MOCK: TransactionPaymentToken = {
  assetId: 'eip155:1/erc20:0xabcdef1234567890abcdef1234567890abcdef12',
  balanceFiat: '2.00',
  balanceHuman: '2',
  balanceRaw: '2000000',
  balanceUsd: '2.00',
  decimals: 6,
  symbol: 'USDC',
};

export const STRATEGY_REQUEST_REQUIRED_TOKEN_MOCK: TransactionPayRequiredToken =
  {
    address: '0xfedcb57890123456789012345678901234567890',
    allowUnderMinimum: false,
    amountFiat: '1.00',
    amountHuman: '1',
    amountRaw: '1000000',
    amountUsd: '1.00',
    balanceFiat: '0',
    balanceHuman: '0',
    balanceRaw: '0',
    balanceUsd: '0',
    chainId: '0x2',
    decimals: 6,
    skipIfBalance: false,
    symbol: 'USDT',
  };

export const STRATEGY_REQUEST_SOURCE_AMOUNT_MOCK: TransactionPaySourceAmount = {
  sourceAmountHuman: '1',
  sourceAmountRaw: '1000000',
  targetTokenAddress: STRATEGY_REQUEST_REQUIRED_TOKEN_MOCK.address,
};

/**
 * Build a strategy quote request for a standard single-token EVM flow.
 *
 * @param overrides - Values that replace the defaults.
 * @param overrides.messenger - Controller messenger.
 * @param overrides.signal - Abort signal.
 * @param overrides.transaction - Transaction metadata overrides.
 * @param overrides.transactionData - Transaction pay data overrides.
 * @returns The strategy quote request.
 */
export function buildStrategyRequest({
  messenger,
  signal,
  transaction,
  transactionData,
}: {
  messenger?: TransactionPayControllerMessenger;
  signal?: AbortSignal;
  transaction?: Partial<TransactionMeta>;
  transactionData?: Partial<TransactionData>;
} = {}): PayStrategyGetQuotesRequest {
  return {
    messenger:
      messenger ??
      (getMessengerMock() as { messenger: TransactionPayControllerMessenger })
        .messenger,
    signal,
    transaction: {
      id: 'tx-1',
      txParams: { from: STRATEGY_REQUEST_FROM_MOCK },
      ...transaction,
    } as TransactionMeta,
    transactionData: {
      isLoading: false,
      paymentToken: STRATEGY_REQUEST_PAYMENT_TOKEN_MOCK,
      sourceAmounts: [STRATEGY_REQUEST_SOURCE_AMOUNT_MOCK],
      tokens: [STRATEGY_REQUEST_REQUIRED_TOKEN_MOCK],
      ...transactionData,
    },
  };
}
