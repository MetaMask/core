import type { TransactionMeta } from '@metamask/transaction-controller';
import { TransactionType } from '@metamask/transaction-controller';
import type { CaipAssetType, Hex } from '@metamask/utils';
import { describe, expect, it } from 'vitest';

import {
  buildStrategyRequest,
  STRATEGY_REQUEST_PAYMENT_TOKEN_MOCK,
  STRATEGY_REQUEST_REQUIRED_TOKEN_MOCK,
} from '../../../tests/strategy-request.js';
import type { PayStrategyGetQuotesRequest } from '../../types.js';
import { getPostQuoteDestinationToken } from '../../utils/token.js';
import {
  DEFAULT_SERVER_ENABLED_TRANSACTION_TYPES,
  getServerUnsupportedReason,
  ServerUnsupportedReason,
} from './server-support.js';

const LIGHTER_ASSET_ID_MOCK = 'lighter:mainnet/perps:usdc' as CaipAssetType;
const EVM_ASSET_ID_MOCK = 'eip155:1/slip44:60' as CaipAssetType;

const TRANSACTION_MOCK = {
  type: TransactionType.perpsDeposit,
} as TransactionMeta;

/**
 * Build a true exact output strategy quote request.
 *
 * @returns The strategy quote request.
 */
function buildTrueExactOutputRequest(): PayStrategyGetQuotesRequest {
  return buildStrategyRequest({ transactionData: { isTrueExactOutput: true } });
}

/**
 * Build a post-quote strategy quote request whose destination is an asset.
 *
 * @param destinationAssetId - CAIP-19 asset type of the destination.
 * @returns The strategy quote request.
 */
function buildPostQuoteRequest(
  destinationAssetId: CaipAssetType,
): PayStrategyGetQuotesRequest {
  const paymentToken = {
    ...STRATEGY_REQUEST_PAYMENT_TOKEN_MOCK,
    assetId: destinationAssetId,
  };

  return buildStrategyRequest({
    transactionData: {
      isPostQuote: true,
      paymentToken,
      sourceAmounts: [
        {
          sourceAmountHuman: '1',
          sourceAmountRaw: '1000000',
          sourceBalanceRaw: '1000000',
          sourceChainId: '0x89',
          sourceTokenAddress: '0x3c499c542cef5e3811e1192ce70d8cc03d5c3359',
          targetTokenAddress: getPostQuoteDestinationToken(paymentToken)
            ?.address as Hex,
        },
      ],
      tokens: [],
    },
  });
}

/**
 * Build a standard strategy quote request paid from an asset.
 *
 * @param paymentAssetId - CAIP-19 asset type of the payment token.
 * @returns The strategy quote request.
 */
function buildPaymentRequest(
  paymentAssetId: CaipAssetType,
): PayStrategyGetQuotesRequest {
  return buildStrategyRequest({
    transactionData: {
      paymentToken: {
        ...STRATEGY_REQUEST_PAYMENT_TOKEN_MOCK,
        assetId: paymentAssetId,
      },
    },
  });
}

/**
 * Invoke the util with sensible defaults for a supported perps deposit.
 *
 * @param overrides - Values to override on the default arguments.
 * @param overrides.enabledTransactionTypes - Allowlisted transaction types.
 * @param overrides.request - Strategy quote request.
 * @param overrides.transaction - Parent transaction.
 * @returns The unsupported reason, if any.
 */
function getReason({
  enabledTransactionTypes = [TransactionType.perpsDeposit],
  request,
  transaction = TRANSACTION_MOCK,
}: {
  enabledTransactionTypes?: TransactionType[];
  request?: PayStrategyGetQuotesRequest;
  transaction?: TransactionMeta;
} = {}): ServerUnsupportedReason | undefined {
  return getServerUnsupportedReason({
    enabledTransactionTypes,
    request,
    transaction,
  });
}

describe('server-support', () => {
  describe('DEFAULT_SERVER_ENABLED_TRANSACTION_TYPES', () => {
    it('is empty so enabling the strategy alone diverts no traffic', () => {
      expect(DEFAULT_SERVER_ENABLED_TRANSACTION_TYPES).toStrictEqual([]);
    });
  });

  describe('getServerUnsupportedReason', () => {
    it('returns undefined when the flow is allowlisted', () => {
      expect(getReason()).toBeUndefined();
    });

    it('supports a flow only once it is added to the allowlist', () => {
      expect(getReason({ enabledTransactionTypes: [] })).toBe(
        ServerUnsupportedReason.DisabledTransactionType,
      );

      expect(
        getReason({ enabledTransactionTypes: [TransactionType.perpsDeposit] }),
      ).toBeUndefined();
    });

    it('returns disabled transaction type when the flow is not allowlisted', () => {
      expect(
        getReason({
          enabledTransactionTypes: [TransactionType.predictDeposit],
        }),
      ).toBe(ServerUnsupportedReason.DisabledTransactionType);
    });

    it('returns disabled transaction type when the transaction has no type', () => {
      expect(getReason({ transaction: {} as TransactionMeta })).toBe(
        ServerUnsupportedReason.DisabledTransactionType,
      );
    });

    it('returns undefined when a nested transaction has an allowlisted type', () => {
      expect(
        getReason({
          transaction: {
            nestedTransactions: [{ type: TransactionType.perpsDeposit }],
            type: TransactionType.batch,
          } as TransactionMeta,
        }),
      ).toBeUndefined();
    });

    it('returns disabled transaction type for a true exact output request whose flow is not allowlisted', () => {
      expect(
        getReason({
          enabledTransactionTypes: [],
          request: buildTrueExactOutputRequest(),
        }),
      ).toBe(ServerUnsupportedReason.DisabledTransactionType);
    });

    it('returns undefined for a true exact output request whose flow is allowlisted', () => {
      expect(
        getReason({ request: buildTrueExactOutputRequest() }),
      ).toBeUndefined();
    });

    it.each([
      ['the maximum amount', { isMaxAmount: true }],
      ['a non-atomic execution', { atomic: false }],
    ])(
      'returns unsupported true exact output when a true exact output request uses %s',
      (_title, overrides) => {
        expect(
          getReason({
            request: buildStrategyRequest({
              transactionData: { isTrueExactOutput: true, ...overrides },
            }),
          }),
        ).toBe(ServerUnsupportedReason.UnsupportedTrueExactOutput);
      },
    );

    it.each([
      {
        type: TransactionType.perpsLighterDeposit,
      },
      {
        type: TransactionType.perpsLighterDepositAndOrder,
      },
      {
        type: TransactionType.batch,
        nestedTransactions: [{ type: TransactionType.perpsLighterWithdraw }],
      },
    ])(
      'does not support a Lighter transaction when only the Hyperliquid types are allowlisted: $type',
      (transaction) => {
        expect(
          getReason({
            enabledTransactionTypes: [
              TransactionType.perpsDeposit,
              TransactionType.perpsDepositAndOrder,
              TransactionType.perpsWithdraw,
            ],
            transaction: transaction as TransactionMeta,
          }),
        ).toBe(ServerUnsupportedReason.DisabledTransactionType);
      },
    );

    it.each(['lighter:mainnet/perps:usdc', 'hyperliq:mainnet/perps:usdc'])(
      'supports a Perps withdraw to the %s balance without the allowlist',
      (targetAssetIdOverride) => {
        expect(
          getServerUnsupportedReason({
            enabledTransactionTypes: [],
            request: buildPostQuoteRequest(
              targetAssetIdOverride as CaipAssetType,
            ),
            transaction: {
              nestedTransactions: [{ type: TransactionType.perpsWithdraw }],
              type: TransactionType.batch,
            } as TransactionMeta,
          }),
        ).toBeUndefined();
      },
    );

    it('does not support a Perps withdraw to an EVM token without the allowlist', () => {
      expect(
        getServerUnsupportedReason({
          enabledTransactionTypes: [],
          request: buildPostQuoteRequest(EVM_ASSET_ID_MOCK),
          transaction: {
            type: TransactionType.perpsWithdraw,
          } as TransactionMeta,
        }),
      ).toBe(ServerUnsupportedReason.DisabledTransactionType);
    });

    it('does not support a Perps balance destination outside a Perps withdraw', () => {
      expect(
        getServerUnsupportedReason({
          enabledTransactionTypes: [],
          request: buildPostQuoteRequest(LIGHTER_ASSET_ID_MOCK),
          transaction: {
            type: TransactionType.perpsDeposit,
          } as TransactionMeta,
        }),
      ).toBe(ServerUnsupportedReason.DisabledTransactionType);
    });

    it('supports a Perps deposit paid from the Lighter balance without the allowlist', () => {
      expect(
        getServerUnsupportedReason({
          enabledTransactionTypes: [],
          request: buildPaymentRequest(LIGHTER_ASSET_ID_MOCK),
          transaction: {
            type: TransactionType.perpsDeposit,
          } as TransactionMeta,
        }),
      ).toBeUndefined();
    });

    it('supports a Perps deposit paid from the Hyperliquid balance without the allowlist', () => {
      expect(
        getServerUnsupportedReason({
          enabledTransactionTypes: [],
          request: buildPaymentRequest('hyperliq:mainnet/perps:usdc'),
          transaction: {
            type: TransactionType.perpsDeposit,
          } as TransactionMeta,
        }),
      ).toBeUndefined();
    });

    it('does not support a Perps deposit paid from an EVM token without the allowlist', () => {
      expect(
        getServerUnsupportedReason({
          enabledTransactionTypes: [],
          request: buildPaymentRequest(EVM_ASSET_ID_MOCK),
          transaction: {
            type: TransactionType.perpsDeposit,
          } as TransactionMeta,
        }),
      ).toBe(ServerUnsupportedReason.DisabledTransactionType);
    });

    it('does not support a Perps withdraw that is not a post-quote transfer', () => {
      expect(
        getServerUnsupportedReason({
          enabledTransactionTypes: [],
          request: buildStrategyRequest({
            transactionData: {
              tokens: [
                {
                  ...STRATEGY_REQUEST_REQUIRED_TOKEN_MOCK,
                  assetId: LIGHTER_ASSET_ID_MOCK,
                },
              ],
            },
          }),
          transaction: {
            type: TransactionType.perpsWithdraw,
          } as TransactionMeta,
        }),
      ).toBe(ServerUnsupportedReason.DisabledTransactionType);
    });

    it('does not support a Perps deposit that is a post-quote transfer', () => {
      expect(
        getServerUnsupportedReason({
          enabledTransactionTypes: [],
          request: buildPostQuoteRequest(LIGHTER_ASSET_ID_MOCK),
          transaction: {
            type: TransactionType.perpsDeposit,
          } as TransactionMeta,
        }),
      ).toBe(ServerUnsupportedReason.DisabledTransactionType);
    });

    it('does not support a payment from a Perps balance outside a Perps deposit or withdraw', () => {
      expect(
        getServerUnsupportedReason({
          enabledTransactionTypes: [],
          request: buildPaymentRequest(LIGHTER_ASSET_ID_MOCK),
          transaction: {
            type: TransactionType.simpleSend,
          } as TransactionMeta,
        }),
      ).toBe(ServerUnsupportedReason.DisabledTransactionType);
    });

    it.each([
      TransactionType.perpsDepositAndOrder,
      TransactionType.predictDepositAndOrder,
    ])(
      'returns undefined for exact-output type %s once allowlisted',
      (transactionType) => {
        expect(
          getReason({
            enabledTransactionTypes: [transactionType],
            transaction: { type: transactionType } as TransactionMeta,
          }),
        ).toBeUndefined();
      },
    );
  });
});
