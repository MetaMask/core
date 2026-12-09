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
import {
  buildQuoteRequest,
  getQuoteAtomic,
  getQuoteFrom,
  getQuoteRequiredToken,
  getQuoteSourceAccountId,
  getQuoteSourceAmount,
  getQuoteSourceAssetId,
  getQuoteSourceBalanceRaw,
  getQuoteTarget,
  isDirectEvmQuote,
  MULTIPLE_REQUIRED_TOKENS_ERROR,
} from './quote-request.js';
import { HYPERLIQUID_USDC_STAND_IN_ASSET_ID } from './token.js';

vi.mock(import('./account.js'), async (importOriginal) =>
  mockModuleExcept(await importOriginal(), [
    'accountRequiresMfa',
    'getCaipAccountId',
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

describe('Quote Request Utils', () => {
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

  describe('buildQuoteRequest from transaction data', () => {
    it('builds standard requests from the transaction data', () => {
      expect(buildQuoteRequest(buildRequest())).toStrictEqual({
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
      });
    });

    it('uses the required token matching the source amount', () => {
      const quoteRequest = buildQuoteRequest(
        buildRequest({
          tokens: [
            { ...TARGET_TOKEN_MOCK, address: '0x789', chainId: '0x1' },
            TARGET_TOKEN_MOCK,
          ],
        }),
      );

      expect(quoteRequest).toStrictEqual(
        expect.objectContaining({
          targetChainId: TARGET_TOKEN_MOCK.chainId,
          targetTokenAddress: TARGET_TOKEN_MOCK.address,
        }),
      );
    });

    it('uses the source amounts from the transaction data', () => {
      const quoteRequest = buildQuoteRequest(
        buildRequest({
          sourceAmounts: [{ ...SOURCE_AMOUNT_MOCK, sourceAmountRaw: '123' }],
        }),
      );

      expect(quoteRequest).toStrictEqual(
        expect.objectContaining({ sourceTokenAmount: '123' }),
      );
    });

    it('returns no source amount if no payment token', () => {
      expect(
        getQuoteSourceAmount(buildRequest({ paymentToken: undefined })),
      ).toBeUndefined();
    });

    it('returns no source amount if source amounts are missing', () => {
      expect(
        getQuoteSourceAmount(buildRequest({ sourceAmounts: undefined })),
      ).toBeUndefined();
    });

    it('sets no minimum if allowUnderMinimum is true', () => {
      const quoteRequest = buildQuoteRequest(
        buildRequest({
          tokens: [{ ...TARGET_TOKEN_MOCK, allowUnderMinimum: true }],
        }),
      );

      expect(quoteRequest.targetAmountMinimum).toBe('0');
    });

    it('passes transaction data properties through', () => {
      const quoteRequest = buildQuoteRequest(
        buildRequest({
          atomic: true,
          isMaxAmount: true,
          isTrueExactOutput: true,
          refundTo: REFUND_TO_MOCK,
        }),
      );

      expect(quoteRequest).toStrictEqual(
        expect.objectContaining({
          atomic: true,
          isMaxAmount: true,
          isTrueExactOutput: true,
          refundTo: REFUND_TO_MOCK,
        }),
      );
    });

    it('omits isTrueExactOutput when not set', () => {
      const quoteRequest = buildQuoteRequest(buildRequest());

      expect(quoteRequest).not.toHaveProperty('isTrueExactOutput');
    });

    it('uses the EVM account override as from', () => {
      getEvmAccountAddressMock.mockReturnValue(OVERRIDE_ADDRESS_MOCK);

      const quoteRequest = buildQuoteRequest(
        buildRequest({ accountOverride: 'override-account-id' }),
      );

      expect(getEvmAccountAddressMock).toHaveBeenCalledWith(
        messenger,
        'override-account-id',
        FROM_MOCK,
      );

      expect(quoteRequest).toStrictEqual(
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

      const quoteRequest = buildQuoteRequest(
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

      expect(quoteRequest).toStrictEqual(
        expect.objectContaining({
          sourceAccountId: `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp:${SOLANA_ADDRESS_MOCK}`,
          sourceAssetId: SOLANA_ASSET_ID_MOCK,
          sourceBalanceRaw: NON_EVM_PAYMENT_TOKEN_MOCK.balanceRaw,
        }),
      );
    });

    describe('post-quote', () => {
      it('builds a request with the payment token as target', () => {
        const quoteRequest = buildQuoteRequest(
          buildRequest(POST_QUOTE_TRANSACTION_DATA_MOCK),
        );

        expect(quoteRequest).toStrictEqual({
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
        });
      });

      it('uses the transaction account as from and the EVM account override as recipient', () => {
        getEvmAccountOverrideMock.mockReturnValue(OVERRIDE_ADDRESS_MOCK);

        const quoteRequest = buildQuoteRequest(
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

        expect(quoteRequest).toStrictEqual(
          expect.objectContaining({
            accountOverride: OVERRIDE_ADDRESS_MOCK,
            from: FROM_MOCK,
            isHyperliquidSource: true,
            refundTo: REFUND_TO_MOCK,
          }),
        );
      });

      it('returns no source amount for a non-EVM payment token', () => {
        expect(
          getQuoteSourceAmount(
            buildRequest({
              ...POST_QUOTE_TRANSACTION_DATA_MOCK,
              paymentToken: NON_EVM_PAYMENT_TOKEN_MOCK,
            }),
          ),
        ).toBeUndefined();
      });

      it('returns no source amount if source amount is missing required fields', () => {
        expect(
          getQuoteSourceAmount(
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
        ).toBeUndefined();
      });

      it('returns no source amount if no matching source amount', () => {
        expect(
          getQuoteSourceAmount(
            buildRequest({
              ...POST_QUOTE_TRANSACTION_DATA_MOCK,
              sourceAmounts: undefined,
            }),
          ),
        ).toBeUndefined();
      });
    });
  });

  describe('buildQuoteRequest atomic', () => {
    it('forces non-atomic requests when the signing keyring requires MFA', () => {
      mockSigningKeyringType('MPC Money Keyring');

      const quoteRequest = buildQuoteRequest(buildRequest({ atomic: true }));

      expect(quoteRequest).toStrictEqual(
        expect.objectContaining({ atomic: false }),
      );
    });

    it('keeps the atomic hint when the signing keyring does not require MFA', () => {
      const quoteRequest = buildQuoteRequest(buildRequest({ atomic: true }));

      expect(quoteRequest).toStrictEqual(
        expect.objectContaining({ atomic: true }),
      );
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

      const quoteRequest = buildQuoteRequest(
        buildRequest({ accountOverride: 'override-account-id', atomic: true }),
      );

      expect(quoteRequest).toStrictEqual(
        expect.objectContaining({ atomic: false, from: OVERRIDE_ADDRESS_MOCK }),
      );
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

  describe('buildQuoteRequest', () => {
    it('builds the standard quote request', () => {
      expect(buildQuoteRequest(buildRequest())).toStrictEqual({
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
      });
    });

    it('builds the post-quote quote request', () => {
      getEvmAccountOverrideMock.mockReturnValue(OVERRIDE_ADDRESS_MOCK);

      expect(
        buildQuoteRequest(
          buildRequest({
            ...POST_QUOTE_TRANSACTION_DATA_MOCK,
            accountOverride: 'override-account-id',
            atomic: true,
            isHyperliquidSource: true,
            isMaxAmount: true,
            isPolymarketDepositWallet: true,
            refundTo: REFUND_TO_MOCK,
          }),
        ),
      ).toStrictEqual({
        accountOverride: OVERRIDE_ADDRESS_MOCK,
        atomic: true,
        from: FROM_MOCK,
        isHyperliquidSource: true,
        isMaxAmount: true,
        isPolymarketDepositWallet: true,
        isPostQuote: true,
        paymentOverride: undefined,
        refundTo: REFUND_TO_MOCK,
        sourceAccountId: `eip155:137:${FROM_MOCK}`,
        sourceAssetId: 'eip155:137/erc20:0x456',
        sourceBalanceRaw: POST_QUOTE_SOURCE_AMOUNT_MOCK.sourceBalanceRaw,
        sourceTokenAmount: POST_QUOTE_SOURCE_AMOUNT_MOCK.sourceAmountRaw,
        targetAmountMinimum: '0',
        targetChainId: '0x38',
        targetTokenAddress: DESTINATION_TOKEN_ADDRESS_MOCK,
      });
    });

    it('builds a non-atomic quote request when the signing keyring requires MFA', () => {
      mockSigningKeyringType('MPC Money Keyring');

      expect(
        buildQuoteRequest(
          buildRequest({
            atomic: true,
            isMaxAmount: true,
            isTrueExactOutput: true,
            refundTo: REFUND_TO_MOCK,
          }),
        ),
      ).toStrictEqual({
        atomic: false,
        from: FROM_MOCK,
        isMaxAmount: true,
        isTrueExactOutput: true,
        paymentOverride: undefined,
        refundTo: REFUND_TO_MOCK,
        sourceAccountId: `eip155:291:${FROM_MOCK}`,
        sourceAssetId: PAYMENT_TOKEN_MOCK.assetId,
        sourceBalanceRaw: PAYMENT_TOKEN_MOCK.balanceRaw,
        sourceTokenAmount: SOURCE_AMOUNT_MOCK.sourceAmountRaw,
        targetAmountMinimum: TARGET_TOKEN_MOCK.amountRaw,
        targetChainId: TARGET_TOKEN_MOCK.chainId,
        targetTokenAddress: TARGET_TOKEN_MOCK.address,
      });
    });

    it('applies overrides', () => {
      expect(
        buildQuoteRequest(buildRequest(), {
          recipient: REFUND_TO_MOCK,
          sourceTokenAmount: '123',
        }),
      ).toStrictEqual(
        expect.objectContaining({
          recipient: REFUND_TO_MOCK,
          sourceTokenAmount: '123',
        }),
      );
    });

    it('applies overrides to post-quote requests', () => {
      expect(
        buildQuoteRequest(buildRequest(POST_QUOTE_TRANSACTION_DATA_MOCK), {
          targetAmountMinimum: '123',
        }),
      ).toStrictEqual(
        expect.objectContaining({
          isPostQuote: true,
          targetAmountMinimum: '123',
        }),
      );
    });

    it('throws if there are multiple source amounts', () => {
      expect(() =>
        buildQuoteRequest(
          buildRequest({
            sourceAmounts: [SOURCE_AMOUNT_MOCK, SOURCE_AMOUNT_MOCK],
          }),
        ),
      ).toThrow(MULTIPLE_REQUIRED_TOKENS_ERROR);
    });
  });

  describe('buildQuoteRequest sources', () => {
    it('throws if there is no source amount', () => {
      expect(() =>
        buildQuoteRequest(buildRequest({ sourceAmounts: [] })),
      ).toThrow('No source amount to quote');
    });

    it('sets the Hyperliquid source for a Hyperliquid payment token', () => {
      expect(
        buildQuoteRequest(
          buildRequest({
            paymentToken: {
              ...PAYMENT_TOKEN_MOCK,
              assetId: 'hyperliq:mainnet/perps:usdc',
            },
          }),
        ),
      ).toStrictEqual(
        expect.objectContaining({
          isHyperliquidSource: true,
          sourceAssetId: HYPERLIQUID_USDC_STAND_IN_ASSET_ID,
        }),
      );
    });
  });

  describe('getQuoteAtomic', () => {
    it('returns the atomic flag of the transaction data', () => {
      expect(getQuoteAtomic(buildRequest({ atomic: true }))).toBe(true);
    });

    it('returns undefined if the atomic flag is not set', () => {
      expect(getQuoteAtomic(buildRequest())).toBeUndefined();
    });

    it('returns false when the signing keyring requires MFA', () => {
      mockSigningKeyringType('MPC Money Keyring');

      expect(getQuoteAtomic(buildRequest())).toBe(false);
    });

    it('returns false if the atomic flag is false', () => {
      mockSigningKeyringType('MPC Money Keyring');

      expect(getQuoteAtomic(buildRequest({ atomic: false }))).toBe(false);
    });
  });

  describe('getQuoteRequiredToken', () => {
    it('returns the required token matching the source amount', () => {
      expect(getQuoteRequiredToken(buildRequest())).toBe(TARGET_TOKEN_MOCK);
    });

    it('returns undefined if there is no source amount', () => {
      expect(
        getQuoteRequiredToken(buildRequest({ sourceAmounts: [] })),
      ).toBeUndefined();
    });

    it('returns undefined for post-quote flows', () => {
      expect(
        getQuoteRequiredToken(buildRequest(POST_QUOTE_TRANSACTION_DATA_MOCK)),
      ).toBeUndefined();
    });
  });

  describe('getQuoteSourceAccountId', () => {
    it('returns the sender account for standard flows', () => {
      expect(getQuoteSourceAccountId(buildRequest())).toBe(
        `eip155:291:${FROM_MOCK}`,
      );
    });

    it('returns the asset account for non-EVM payment tokens', () => {
      getAssetAccountMock.mockReturnValue({
        address: SOLANA_ADDRESS_MOCK,
      } as AssetAccount);

      expect(
        getQuoteSourceAccountId(
          buildRequest({ paymentToken: NON_EVM_PAYMENT_TOKEN_MOCK }),
        ),
      ).toBe(`solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp:${SOLANA_ADDRESS_MOCK}`);
    });

    it('returns the sender account on the source chain for post-quote flows', () => {
      expect(
        getQuoteSourceAccountId(buildRequest(POST_QUOTE_TRANSACTION_DATA_MOCK)),
      ).toBe(`eip155:137:${FROM_MOCK}`);
    });
  });

  describe('getQuoteSourceAmount', () => {
    it('returns the source amount for standard flows', () => {
      expect(getQuoteSourceAmount(buildRequest())).toBe(SOURCE_AMOUNT_MOCK);
    });

    it('returns undefined if there are no source amounts', () => {
      expect(
        getQuoteSourceAmount(buildRequest({ sourceAmounts: undefined })),
      ).toBeUndefined();
    });

    it('returns undefined if there is no payment token', () => {
      expect(
        getQuoteSourceAmount(buildRequest({ paymentToken: undefined })),
      ).toBeUndefined();
    });

    it('throws if there are multiple source amounts', () => {
      expect(() =>
        getQuoteSourceAmount(
          buildRequest({
            sourceAmounts: [SOURCE_AMOUNT_MOCK, SOURCE_AMOUNT_MOCK],
          }),
        ),
      ).toThrow(MULTIPLE_REQUIRED_TOKENS_ERROR);
    });

    describe('post-quote', () => {
      it('returns the source amount targeting the payment token', () => {
        expect(
          getQuoteSourceAmount(
            buildRequest({
              ...POST_QUOTE_TRANSACTION_DATA_MOCK,
              sourceAmounts: [
                { ...POST_QUOTE_SOURCE_AMOUNT_MOCK, targetTokenAddress: '0x1' },
                POST_QUOTE_SOURCE_AMOUNT_MOCK,
              ],
            }),
          ),
        ).toBe(POST_QUOTE_SOURCE_AMOUNT_MOCK);
      });

      it('matches the payment token address case-insensitively', () => {
        const sourceAmount = {
          ...POST_QUOTE_SOURCE_AMOUNT_MOCK,
          targetTokenAddress: '0xDEF' as Hex,
        };

        expect(
          getQuoteSourceAmount(
            buildRequest({
              ...POST_QUOTE_TRANSACTION_DATA_MOCK,
              sourceAmounts: [sourceAmount],
            }),
          ),
        ).toBe(sourceAmount);
      });

      it('returns undefined if the source amount is missing required fields', () => {
        expect(
          getQuoteSourceAmount(
            buildRequest({
              ...POST_QUOTE_TRANSACTION_DATA_MOCK,
              sourceAmounts: [
                { ...POST_QUOTE_SOURCE_AMOUNT_MOCK, sourceChainId: undefined },
              ],
            }),
          ),
        ).toBeUndefined();
      });

      it('returns undefined for a non-EVM payment token', () => {
        expect(
          getQuoteSourceAmount(
            buildRequest({
              ...POST_QUOTE_TRANSACTION_DATA_MOCK,
              paymentToken: NON_EVM_PAYMENT_TOKEN_MOCK,
            }),
          ),
        ).toBeUndefined();
      });

      it('throws if multiple source amounts target the payment token', () => {
        expect(() =>
          getQuoteSourceAmount(
            buildRequest({
              ...POST_QUOTE_TRANSACTION_DATA_MOCK,
              sourceAmounts: [
                POST_QUOTE_SOURCE_AMOUNT_MOCK,
                POST_QUOTE_SOURCE_AMOUNT_MOCK,
              ],
            }),
          ),
        ).toThrow(MULTIPLE_REQUIRED_TOKENS_ERROR);
      });
    });
  });

  describe('getQuoteSourceAssetId', () => {
    it('returns the payment token asset for standard flows', () => {
      expect(getQuoteSourceAssetId(buildRequest())).toBe(
        PAYMENT_TOKEN_MOCK.assetId,
      );
    });

    it('returns the source token asset for post-quote flows', () => {
      expect(
        getQuoteSourceAssetId(buildRequest(POST_QUOTE_TRANSACTION_DATA_MOCK)),
      ).toBe('eip155:137/erc20:0x456');
    });
  });

  describe('getQuoteSourceBalanceRaw', () => {
    it('returns the payment token balance for standard flows', () => {
      expect(getQuoteSourceBalanceRaw(buildRequest())).toBe(
        PAYMENT_TOKEN_MOCK.balanceRaw,
      );
    });

    it('returns the source balance for post-quote flows', () => {
      expect(
        getQuoteSourceBalanceRaw(
          buildRequest(POST_QUOTE_TRANSACTION_DATA_MOCK),
        ),
      ).toBe(POST_QUOTE_SOURCE_AMOUNT_MOCK.sourceBalanceRaw);
    });
  });

  describe('getQuoteTarget', () => {
    it('returns the required token for standard flows', () => {
      expect(getQuoteTarget(buildRequest())).toStrictEqual({
        targetAmountMinimum: TARGET_TOKEN_MOCK.amountRaw,
        targetChainId: TARGET_TOKEN_MOCK.chainId,
        targetTokenAddress: TARGET_TOKEN_MOCK.address,
      });
    });

    it('returns no minimum if the required token allows under minimum', () => {
      expect(
        getQuoteTarget(
          buildRequest({
            tokens: [{ ...TARGET_TOKEN_MOCK, allowUnderMinimum: true }],
          }),
        ),
      ).toStrictEqual(expect.objectContaining({ targetAmountMinimum: '0' }));
    });

    it('returns the payment token with no minimum for post-quote flows', () => {
      expect(
        getQuoteTarget(buildRequest(POST_QUOTE_TRANSACTION_DATA_MOCK)),
      ).toStrictEqual({
        targetAmountMinimum: '0',
        targetChainId: '0x38',
        targetTokenAddress: DESTINATION_TOKEN_ADDRESS_MOCK,
      });
    });

    it('throws if there is no required token for standard flows', () => {
      expect(() => getQuoteTarget(buildRequest({ tokens: [] }))).toThrow(
        'No required token to quote',
      );
    });

    it('throws if there is no destination token for post-quote flows', () => {
      expect(() =>
        getQuoteTarget(
          buildRequest({
            ...POST_QUOTE_TRANSACTION_DATA_MOCK,
            paymentToken: NON_EVM_PAYMENT_TOKEN_MOCK,
          }),
        ),
      ).toThrow('No destination token to quote');
    });
  });

  describe('isDirectEvmQuote', () => {
    it('returns true if there is nothing to quote', () => {
      expect(isDirectEvmQuote(buildRequest({ sourceAmounts: [] }))).toBe(true);
    });

    it('returns true for an EVM source and target', () => {
      expect(isDirectEvmQuote(buildRequest())).toBe(true);
    });

    it('returns false for a non-EVM source', () => {
      expect(
        isDirectEvmQuote(
          buildRequest({ paymentToken: NON_EVM_PAYMENT_TOKEN_MOCK }),
        ),
      ).toBe(false);
    });
  });
});
