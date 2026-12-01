import type { KeyringControllerGetStateAction } from '@metamask/keyring-controller';
import type { TransactionMeta } from '@metamask/transaction-controller';
import type { CaipAssetType, Hex } from '@metamask/utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockedFunction } from 'vitest';

import { getMessengerMock } from '../../tests/messenger-mock.js';
import { mockModuleExcept } from '../../tests/mock-module-except.js';
import type {
  PayStrategyGetQuotesRequest,
  TransactionData,
  TransactionPayControllerMessenger,
  TransactionPaymentToken,
  TransactionPayRequiredToken,
  TransactionPaySourceAmount,
} from '../types.js';
import {
  getAssetAccount,
  getEvmAccountAddress,
  getEvmAccountOverride,
} from './account.js';
import type { AssetAccount } from './account.js';
import { buildQuoteRequests, getQuoteFrom } from './quote-requests.js';

vi.mock(import('./account.js'), async (importOriginal) =>
  mockModuleExcept(await importOriginal(), [
    'accountRequiresMfa',
    'getCaipAccountId',
    'withNonAtomicRequests',
  ]),
);

const FROM_MOCK = '0xabc' as Hex;
const OVERRIDE_ADDRESS_MOCK = '0xb000000000000000000000000000000000000001';
const PAYMENT_TOKEN_ADDRESS_MOCK = '0x123' as Hex;
const DESTINATION_TOKEN_ADDRESS_MOCK = '0xdef' as Hex;
const REFUND_TO_MOCK = '0xsafe000000000000000000000000000000000001' as Hex;

const SOLANA_ADDRESS_MOCK = '7Ec4QeG8wF3RnTjHDrTuYP8hVV7WYuPFyM4hZUodkG6Z';
const SOLANA_ASSET_ID_MOCK: CaipAssetType =
  'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/slip44:501';

const PAYMENT_TOKEN_MOCK: TransactionPaymentToken = {
  assetId: `eip155:291/erc20:${PAYMENT_TOKEN_ADDRESS_MOCK}`,
  balanceFiat: '123.45',
  balanceHuman: '1.23',
  balanceRaw: '2000000000000000000',
  balanceUsd: '234.56',
  decimals: 6,
  symbol: 'ETH',
};

const NON_EVM_PAYMENT_TOKEN_MOCK: TransactionPaymentToken = {
  assetId: SOLANA_ASSET_ID_MOCK,
  balanceFiat: '170',
  balanceHuman: '2',
  balanceRaw: '2000000000',
  balanceUsd: '200',
  decimals: 9,
  symbol: 'SOL',
};

const DESTINATION_TOKEN_MOCK: TransactionPaymentToken = {
  assetId: `eip155:56/erc20:${DESTINATION_TOKEN_ADDRESS_MOCK}`,
  balanceFiat: '100.00',
  balanceHuman: '1.00',
  balanceRaw: '1000000000000000000',
  balanceUsd: '100.00',
  decimals: 18,
  symbol: 'BNB',
};

const TARGET_TOKEN_MOCK = {
  address: '0x456' as Hex,
  allowUnderMinimum: false,
  amountRaw: '10000000',
  chainId: '0x89' as Hex,
} as TransactionPayRequiredToken;

const SOURCE_AMOUNT_MOCK = {
  sourceAmountRaw: '500000000',
  targetTokenAddress: TARGET_TOKEN_MOCK.address,
} as TransactionPaySourceAmount;

const POST_QUOTE_SOURCE_AMOUNT_MOCK: TransactionPaySourceAmount = {
  sourceAmountHuman: '10',
  sourceAmountRaw: '10000000',
  sourceBalanceRaw: '50000000',
  sourceChainId: '0x89',
  sourceTokenAddress: '0x456',
  targetTokenAddress: DESTINATION_TOKEN_ADDRESS_MOCK,
};

const TRANSACTION_MOCK = {
  id: 'tx-1',
  txParams: { from: FROM_MOCK },
} as TransactionMeta;

const TRANSACTION_DATA_MOCK: TransactionData = {
  isLoading: false,
  paymentToken: PAYMENT_TOKEN_MOCK,
  sourceAmounts: [SOURCE_AMOUNT_MOCK],
  tokens: [TARGET_TOKEN_MOCK],
};

const POST_QUOTE_TRANSACTION_DATA_MOCK: TransactionData = {
  isLoading: false,
  isPostQuote: true,
  paymentToken: DESTINATION_TOKEN_MOCK,
  sourceAmounts: [POST_QUOTE_SOURCE_AMOUNT_MOCK],
  tokens: [TARGET_TOKEN_MOCK],
};

describe('Quote Requests Utils', () => {
  const { messenger: messengerMock, getKeyringControllerStateMock } =
    getMessengerMock();

  // The destructure above widens the mocks to `any`.
  const messenger = messengerMock as TransactionPayControllerMessenger;
  const keyringStateMock = getKeyringControllerStateMock as MockedFunction<
    KeyringControllerGetStateAction['handler']
  >;

  const getAssetAccountMock = vi.mocked(getAssetAccount);
  const getEvmAccountAddressMock = vi.mocked(getEvmAccountAddress);
  const getEvmAccountOverrideMock = vi.mocked(getEvmAccountOverride);

  /**
   * Make `KeyringController:getState` report the transaction's `from` as
   * held by a keyring of the given type.
   *
   * @param type - Keyring type holding the account.
   */
  function mockSigningKeyringType(type: string): void {
    keyringStateMock.mockReturnValue({
      isUnlocked: true,
      keyrings: [
        {
          type,
          accounts: [FROM_MOCK],
          metadata: { id: 'keyring-id', name: type },
        },
      ],
    });
  }

  /**
   * Build a strategy quote request with the given transaction data.
   *
   * @param transactionData - Transaction data overrides.
   * @returns Strategy quote request.
   */
  function buildRequest(
    transactionData: Partial<TransactionData> = {},
  ): PayStrategyGetQuotesRequest {
    const data = { ...TRANSACTION_DATA_MOCK, ...transactionData };

    return {
      messenger,
      requiredTokens: data.tokens,
      transaction: TRANSACTION_MOCK,
      transactionData: data,
    };
  }

  beforeEach(() => {
    vi.resetAllMocks();

    getEvmAccountAddressMock.mockImplementation(
      (_messenger, _accountOverride, from) => from,
    );

    mockSigningKeyringType('HD Key Tree');
  });

  describe('requests', () => {
    it('builds standard requests from the transaction data', () => {
      expect(buildQuoteRequests(buildRequest())).toStrictEqual([
        {
          atomic: undefined,
          from: FROM_MOCK,
          isMaxAmount: false,
          paymentOverride: undefined,
          refundTo: undefined,
          sourceAccountId: `eip155:291:${FROM_MOCK}`,
          sourceAssetId: PAYMENT_TOKEN_MOCK.assetId,
          sourceBalanceRaw: PAYMENT_TOKEN_MOCK.balanceRaw,
          sourceTokenAmount: SOURCE_AMOUNT_MOCK.sourceAmountRaw,
          targetAmountMinimum: TARGET_TOKEN_MOCK.amountRaw,
          targetChainId: TARGET_TOKEN_MOCK.chainId,
          targetTokenAddress: TARGET_TOKEN_MOCK.address,
        },
      ]);
    });

    it('uses the required tokens from the request', () => {
      const request = buildRequest();

      const requests = buildQuoteRequests({
        ...request,
        requiredTokens: [{ ...TARGET_TOKEN_MOCK, allowUnderMinimum: true }],
      });

      expect(requests[0].targetAmountMinimum).toBe('0');
    });

    it('uses the source amounts from the transaction data', () => {
      const requests = buildQuoteRequests(
        buildRequest({
          sourceAmounts: [{ ...SOURCE_AMOUNT_MOCK, sourceAmountRaw: '123' }],
        }),
      );

      expect(requests).toStrictEqual([
        expect.objectContaining({ sourceTokenAmount: '123' }),
      ]);
    });

    it('returns no requests if no payment token', () => {
      expect(
        buildQuoteRequests(buildRequest({ paymentToken: undefined })),
      ).toStrictEqual([]);
    });

    it('returns no requests if source amounts are missing', () => {
      expect(
        buildQuoteRequests(buildRequest({ sourceAmounts: undefined })),
      ).toStrictEqual([]);
    });

    it('sets no minimum if allowUnderMinimum is true', () => {
      const requests = buildQuoteRequests(
        buildRequest({
          tokens: [{ ...TARGET_TOKEN_MOCK, allowUnderMinimum: true }],
        }),
      );

      expect(requests[0].targetAmountMinimum).toBe('0');
    });

    it('passes transaction data properties through', () => {
      const requests = buildQuoteRequests(
        buildRequest({
          atomic: true,
          isMaxAmount: true,
          isTrueExactOutput: true,
          refundTo: REFUND_TO_MOCK,
        }),
      );

      expect(requests[0]).toStrictEqual(
        expect.objectContaining({
          atomic: true,
          isMaxAmount: true,
          isTrueExactOutput: true,
          refundTo: REFUND_TO_MOCK,
        }),
      );
    });

    it('omits isTrueExactOutput when not set', () => {
      const requests = buildQuoteRequests(buildRequest());

      expect(requests[0]).not.toHaveProperty('isTrueExactOutput');
    });

    it('uses the EVM account override as from', () => {
      getEvmAccountAddressMock.mockReturnValue(OVERRIDE_ADDRESS_MOCK);

      const requests = buildQuoteRequests(
        buildRequest({ accountOverride: 'override-account-id' }),
      );

      expect(getEvmAccountAddressMock).toHaveBeenCalledWith(
        messenger,
        'override-account-id',
        FROM_MOCK,
      );

      expect(requests[0]).toStrictEqual(
        expect.objectContaining({
          from: OVERRIDE_ADDRESS_MOCK,
          sourceAccountId: `eip155:291:${OVERRIDE_ADDRESS_MOCK}`,
        }),
      );
    });

    it('builds requests with the source account of a non-EVM payment token', () => {
      getAssetAccountMock.mockReturnValue({
        address: SOLANA_ADDRESS_MOCK,
        id: 'solana-account-uuid',
      } as AssetAccount);

      const requests = buildQuoteRequests(
        buildRequest({
          accountOverride: 'solana-account-id',
          paymentToken: NON_EVM_PAYMENT_TOKEN_MOCK,
        }),
      );

      expect(getAssetAccountMock).toHaveBeenCalledWith(messenger, {
        accountOverride: 'solana-account-id',
        assetId: SOLANA_ASSET_ID_MOCK,
        from: FROM_MOCK,
      });

      expect(requests[0]).toStrictEqual(
        expect.objectContaining({
          sourceAccountId: `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp:${SOLANA_ADDRESS_MOCK}`,
          sourceAssetId: SOLANA_ASSET_ID_MOCK,
          sourceBalanceRaw: NON_EVM_PAYMENT_TOKEN_MOCK.balanceRaw,
        }),
      );
    });

    describe('post-quote', () => {
      it('builds request with payment token as target', () => {
        const requests = buildQuoteRequests(
          buildRequest(POST_QUOTE_TRANSACTION_DATA_MOCK),
        );

        expect(requests).toStrictEqual([
          {
            accountOverride: undefined,
            atomic: undefined,
            from: FROM_MOCK,
            isHyperliquidSource: undefined,
            isMaxAmount: false,
            isPolymarketDepositWallet: undefined,
            isPostQuote: true,
            paymentOverride: undefined,
            refundTo: undefined,
            sourceAccountId: `eip155:137:${FROM_MOCK}`,
            sourceAssetId: 'eip155:137/erc20:0x456',
            sourceBalanceRaw: POST_QUOTE_SOURCE_AMOUNT_MOCK.sourceBalanceRaw,
            sourceTokenAmount: '10000000',
            targetAmountMinimum: '0',
            targetChainId: '0x38',
            targetTokenAddress: DESTINATION_TOKEN_ADDRESS_MOCK,
          },
        ]);
      });

      it('uses the transaction account as from and the EVM account override as recipient', () => {
        getEvmAccountOverrideMock.mockReturnValue(OVERRIDE_ADDRESS_MOCK);

        const requests = buildQuoteRequests(
          buildRequest({
            ...POST_QUOTE_TRANSACTION_DATA_MOCK,
            accountOverride: 'override-account-id',
            isHyperliquidSource: true,
            refundTo: REFUND_TO_MOCK,
          }),
        );

        expect(getEvmAccountOverrideMock).toHaveBeenCalledWith(
          messenger,
          'override-account-id',
        );

        expect(requests[0]).toStrictEqual(
          expect.objectContaining({
            accountOverride: OVERRIDE_ADDRESS_MOCK,
            from: FROM_MOCK,
            isHyperliquidSource: true,
            refundTo: REFUND_TO_MOCK,
          }),
        );
      });

      it('returns no requests for a non-EVM payment token', () => {
        expect(
          buildQuoteRequests(
            buildRequest({
              ...POST_QUOTE_TRANSACTION_DATA_MOCK,
              paymentToken: NON_EVM_PAYMENT_TOKEN_MOCK,
            }),
          ),
        ).toStrictEqual([]);
      });

      it('returns no requests if source amount is missing required fields', () => {
        expect(
          buildQuoteRequests(
            buildRequest({
              ...POST_QUOTE_TRANSACTION_DATA_MOCK,
              sourceAmounts: [
                {
                  sourceAmountHuman: '10',
                  sourceAmountRaw: '10000000',
                  targetTokenAddress: DESTINATION_TOKEN_ADDRESS_MOCK,
                },
              ],
            }),
          ),
        ).toStrictEqual([]);
      });

      it('returns no requests if no matching source amount', () => {
        expect(
          buildQuoteRequests(
            buildRequest({
              ...POST_QUOTE_TRANSACTION_DATA_MOCK,
              sourceAmounts: undefined,
            }),
          ),
        ).toStrictEqual([]);
      });
    });
  });

  describe('buildQuoteRequests', () => {
    it('forces non-atomic requests when the signing keyring requires MFA', () => {
      mockSigningKeyringType('MPC Money Keyring');

      const requests = buildQuoteRequests(buildRequest({ atomic: true }));

      expect(requests).toStrictEqual([
        expect.objectContaining({ atomic: false }),
      ]);
    });

    it('keeps the atomic hint when the signing keyring does not require MFA', () => {
      const requests = buildQuoteRequests(buildRequest({ atomic: true }));

      expect(requests).toStrictEqual([
        expect.objectContaining({ atomic: true }),
      ]);
    });

    it('reads the keyring of the transaction account, not the account override', () => {
      // An atomic quote's delegation is signed by `txParams.from`, so an
      // `accountOverride` on a local keyring must not re-enable atomic.
      getEvmAccountAddressMock.mockReturnValue(OVERRIDE_ADDRESS_MOCK);

      keyringStateMock.mockReturnValue({
        isUnlocked: true,
        keyrings: [
          {
            type: 'MPC Money Keyring',
            accounts: [FROM_MOCK],
            metadata: { id: 'mpc-money-keyring', name: 'MPC Money Keyring' },
          },
          {
            type: 'HD Key Tree',
            accounts: [OVERRIDE_ADDRESS_MOCK],
            metadata: { id: 'hd-keyring', name: 'HD Key Tree' },
          },
        ],
      });

      const requests = buildQuoteRequests(
        buildRequest({ accountOverride: 'override-account-id', atomic: true }),
      );

      expect(requests).toStrictEqual([
        expect.objectContaining({ atomic: false, from: OVERRIDE_ADDRESS_MOCK }),
      ]);
    });
  });

  describe('getQuoteFrom', () => {
    it('uses the transaction account as from for post-quote flows', () => {
      expect(
        getQuoteFrom(
          buildRequest({
            ...POST_QUOTE_TRANSACTION_DATA_MOCK,
            accountOverride: 'override-account-id',
          }),
        ),
      ).toBe(FROM_MOCK);

      expect(getEvmAccountAddressMock).not.toHaveBeenCalled();
    });

    it('uses the EVM account override address as from for standard flows', () => {
      getEvmAccountAddressMock.mockReturnValue(OVERRIDE_ADDRESS_MOCK);

      expect(
        getQuoteFrom(buildRequest({ accountOverride: 'override-account-id' })),
      ).toBe(OVERRIDE_ADDRESS_MOCK);

      expect(getEvmAccountAddressMock).toHaveBeenCalledWith(
        messenger,
        'override-account-id',
        FROM_MOCK,
      );
    });
  });
});
