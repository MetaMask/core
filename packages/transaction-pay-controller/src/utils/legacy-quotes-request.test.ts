import type { TransactionMeta } from '@metamask/transaction-controller';
import type { Hex } from '@metamask/utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type {
  PayStrategyGetQuotesRequest,
  TransactionData,
  TransactionPayControllerMessenger,
  TransactionPayRequiredToken,
  TransactionPaySourceAmount,
} from '../types.js';
import {
  accountSupports7702,
  getEvmAccountAddress,
  withNonAtomicRequests,
} from './account.js';
import { toLegacyQuotesRequest } from './legacy-quotes-request.js';

vi.mock(import('./account.js'), async (importOriginal) => ({
  ...(await importOriginal()),
  accountSupports7702: vi.fn(),
  getEvmAccountAddress: vi.fn(),
  withNonAtomicRequests: vi.fn(),
}));

const FROM_MOCK = '0xabc' as Hex;
const MESSENGER_MOCK = {} as TransactionPayControllerMessenger;
const SIGNAL_MOCK = new AbortController().signal;
const TARGET_TOKEN_ADDRESS_MOCK = '0xdef' as Hex;

const TRANSACTION_MOCK = {
  id: '123-456',
  txParams: { from: FROM_MOCK },
} as TransactionMeta;

const TRANSACTION_DATA_MOCK = {
  fiatPayment: { selectedPaymentMethodId: 'card-123' },
  isLoading: false,
  paymentToken: {
    assetId: 'eip155:1/erc20:0x123',
    balanceFiat: '1',
    balanceHuman: '1',
    balanceRaw: '1000000',
    balanceUsd: '1',
    decimals: 6,
    symbol: 'USDC',
  },
  sourceAmounts: [
    {
      sourceAmountRaw: '500000',
      targetTokenAddress: TARGET_TOKEN_ADDRESS_MOCK,
    } as TransactionPaySourceAmount,
  ],
  tokens: [
    {
      address: TARGET_TOKEN_ADDRESS_MOCK,
      amountRaw: '400000',
      chainId: '0x2' as Hex,
    } as TransactionPayRequiredToken,
  ],
} as TransactionData;

describe('toLegacyQuotesRequest', () => {
  const accountSupports7702Mock = vi.mocked(accountSupports7702);
  const getEvmAccountAddressMock = vi.mocked(getEvmAccountAddress);
  const withNonAtomicRequestsMock = vi.mocked(withNonAtomicRequests);

  /**
   * Build a strategy quote request.
   *
   * @returns Strategy quote request.
   */
  function getRequest(): PayStrategyGetQuotesRequest {
    return {
      messenger: MESSENGER_MOCK,
      signal: SIGNAL_MOCK,
      transaction: TRANSACTION_MOCK,
      transactionData: TRANSACTION_DATA_MOCK,
    };
  }

  beforeEach(() => {
    vi.resetAllMocks();

    accountSupports7702Mock.mockReturnValue(true);
    getEvmAccountAddressMock.mockReturnValue(FROM_MOCK);
    withNonAtomicRequestsMock.mockImplementation((request) => request);
  });

  it('builds the legacy request from the transaction data', () => {
    expect(toLegacyQuotesRequest(getRequest())).toStrictEqual({
      accountSupports7702: true,
      fiatPaymentMethod: 'card-123',
      from: FROM_MOCK,
      messenger: MESSENGER_MOCK,
      requests: [
        expect.objectContaining({
          from: FROM_MOCK,
          sourceAssetId: 'eip155:1/erc20:0x123',
          sourceTokenAmount: '500000',
          targetAmountMinimum: '400000',
          targetChainId: '0x2',
          targetTokenAddress: TARGET_TOKEN_ADDRESS_MOCK,
        }),
      ],
      signal: SIGNAL_MOCK,
      transaction: TRANSACTION_MOCK,
    });
  });

  it('forces non-atomic requests', () => {
    const nonAtomicRequest = {
      requests: [],
    } as unknown as ReturnType<typeof withNonAtomicRequests>;

    withNonAtomicRequestsMock.mockReturnValue(nonAtomicRequest);

    expect(toLegacyQuotesRequest(getRequest())).toBe(nonAtomicRequest);
  });

  it('builds once per request object', () => {
    const request = getRequest();

    const first = toLegacyQuotesRequest(request);
    const second = toLegacyQuotesRequest(request);

    expect(second).toBe(first);
    expect(withNonAtomicRequestsMock).toHaveBeenCalledTimes(1);
  });

  it('builds again for a different request object', () => {
    toLegacyQuotesRequest(getRequest());
    toLegacyQuotesRequest(getRequest());

    expect(withNonAtomicRequestsMock).toHaveBeenCalledTimes(2);
  });
});
