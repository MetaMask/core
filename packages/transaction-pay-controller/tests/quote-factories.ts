import type { TransactionMeta } from '@metamask/transaction-controller';

import { TransactionPayStrategy } from '../src/constants.js';
import type {
  PayStrategyGetQuoteRequest,
  QuoteRequest,
  TokenQuote,
  TransactionPayControllerMessenger,
  TransactionPayQuote,
} from '../src/types.js';

const FROM_MOCK = '0x1234567890123456789012345678901234567891';

const TOKEN_ADDRESS_MOCK = '0x1234567890123456789012345678901234567890';

const ZERO_AMOUNT = { fiat: '0', human: '0', raw: '0', usd: '0' };

const ZERO_FIAT = { fiat: '0', usd: '0' };

/**
 * Build a strategy quote request for tests.
 *
 * @param overrides - Properties to override.
 * @returns Strategy quote request.
 */
export function buildGetQuoteRequest(
  overrides: Partial<PayStrategyGetQuoteRequest> = {},
): PayStrategyGetQuoteRequest {
  return {
    messenger: {} as TransactionPayControllerMessenger,
    requiredTokens: [],
    transaction: {
      id: 'tx-1',
      txParams: { from: FROM_MOCK },
    } as TransactionMeta,
    transactionData: { isLoading: false, tokens: [] },
    ...overrides,
  };
}

/**
 * Build a per-token quote for tests, with zeroed fees and amounts.
 *
 * @param overrides - Properties to override.
 * @returns Per-token quote.
 */
export function buildTokenQuote<OriginalQuote>(
  overrides: Partial<TokenQuote<OriginalQuote>> = {},
): TokenQuote<OriginalQuote> {
  return {
    ...buildTransactionPayQuote<OriginalQuote>(),
    request: buildQuoteRequest(),
    ...overrides,
  };
}

/**
 * Build a transaction pay quote for tests, with zeroed fees and amounts.
 *
 * @param overrides - Properties to override.
 * @returns Transaction pay quote.
 */
export function buildTransactionPayQuote<OriginalQuote>(
  overrides: Partial<TransactionPayQuote<OriginalQuote>> = {},
): TransactionPayQuote<OriginalQuote> {
  return {
    dust: ZERO_FIAT,
    estimatedDuration: 0,
    fees: {
      metaMask: ZERO_FIAT,
      provider: ZERO_FIAT,
      sourceNetwork: { estimate: ZERO_AMOUNT, max: ZERO_AMOUNT },
      targetNetwork: ZERO_FIAT,
    },
    original: {} as OriginalQuote,
    sourceAmount: ZERO_AMOUNT,
    strategy: TransactionPayStrategy.Relay,
    targetAmount: ZERO_FIAT,
    ...overrides,
  };
}

/**
 * Build a minimal EVM quote request for tests.
 *
 * @returns Quote request.
 */
function buildQuoteRequest(): QuoteRequest {
  return {
    from: FROM_MOCK,
    sourceAccountId: `eip155:1:${FROM_MOCK}`,
    sourceAssetId: `eip155:1/erc20:${TOKEN_ADDRESS_MOCK}`,
    sourceBalanceRaw: '0',
    sourceTokenAmount: '0',
    targetAmountMinimum: '0',
    targetChainId: '0x1',
    targetTokenAddress: TOKEN_ADDRESS_MOCK,
  };
}
