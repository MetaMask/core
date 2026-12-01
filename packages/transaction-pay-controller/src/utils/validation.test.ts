import type { Hex } from '@metamask/utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getMessengerMock } from '../../tests/messenger-mock.js';
import { mockModuleExcept } from '../../tests/mock-module-except.js';
import { buildTransactionPayQuote } from '../../tests/quote-factories.js';
import type { TransactionPayQuote } from '../types.js';
import {
  simulateQuoteTransactions,
  TransactionPaySimulationError,
} from './simulation.js';
import type { QuoteSimulation } from './simulation.js';
import * as tokenModule from './token.js';
import {
  isQuoteError,
  QuoteError,
  validateQuoteExecution,
  validateQuotes,
} from './validation.js';

vi.mock(import('./simulation.js'), async (importOriginal) => ({
  ...(await importOriginal()),
  simulateQuoteTransactions: vi.fn(),
}));
vi.mock(import('./token.js'), async (importOriginal) =>
  mockModuleExcept(await importOriginal(), [
    'buildCaipAssetType',
    'getEvmQuoteSource',
  ]),
);

const CHAIN_ID_MOCK = '0x38' as Hex;
const FROM_MOCK = '0x1111111111111111111111111111111111111111' as Hex;
const TOKEN_ADDRESS_MOCK = '0x2222222222222222222222222222222222222222' as Hex;
const RECIPIENT_MOCK = '0x3333333333333333333333333333333333333333' as Hex;

// ERC-20 transfer(address,uint256) selector + padded args
// transfer(RECIPIENT_MOCK, 500)
const TRANSFER_DATA_MOCK = `0xa9059cbb${RECIPIENT_MOCK.slice(2).padStart(64, '0')}${BigInt(500).toString(16).padStart(64, '0')}`;

function buildQuote(
  overrides: Partial<TransactionPayQuote<unknown>['request']> = {},
  sourceAmountRaw = '500',
): TransactionPayQuote<unknown> {
  return {
    ...buildTransactionPayQuote(),
    request: {
      from: FROM_MOCK,
      sourceAccountId: `eip155:56:${FROM_MOCK}`,
      sourceAssetId: `eip155:56/erc20:${TOKEN_ADDRESS_MOCK}`,
      sourceBalanceRaw: '1000',
      sourceTokenAmount: sourceAmountRaw,
      targetAmountMinimum: '0',
      targetChainId: '0x1',
      targetTokenAddress: '0x4444444444444444444444444444444444444444',
      ...overrides,
    },
    sourceAmount: { fiat: '0', human: '0', raw: sourceAmountRaw, usd: '0' },
  };
}

function buildSimulation(
  overrides: Partial<QuoteSimulation> = {},
): QuoteSimulation {
  return {
    transactions: [
      {
        data: TRANSFER_DATA_MOCK as Hex,
        from: FROM_MOCK,
        to: TOKEN_ADDRESS_MOCK,
      },
    ],
    ...overrides,
  };
}

describe('validateQuoteExecution', () => {
  let messengerMock: ReturnType<typeof getMessengerMock>;
  const simulateQuoteTransactionsMock = vi.mocked(simulateQuoteTransactions);
  const getLiveTokenBalanceMock = vi.mocked(
    tokenModule.getLiveTokenBalanceOrUndefined,
  );
  const getNativeTokenMock = vi.mocked(tokenModule.getNativeToken);
  const getTokenInfoMock = vi.mocked(tokenModule.getTokenInfo);
  const normalizeTokenAddressMock = vi.mocked(
    tokenModule.normalizeTokenAddress,
  );

  beforeEach(() => {
    vi.resetAllMocks();
    messengerMock = getMessengerMock();

    // Default: balance is sufficient
    getLiveTokenBalanceMock.mockResolvedValue('1000');
    // Default: simulation passes
    simulateQuoteTransactionsMock.mockResolvedValue(undefined);
    // Default: native token is ETH (not the source token)
    getNativeTokenMock.mockReturnValue(
      '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
    );
    // Default: normalizeTokenAddress returns the address unchanged
    normalizeTokenAddressMock.mockImplementation((addr) => addr);
    // Default: no token info
    getTokenInfoMock.mockReturnValue(undefined);
  });

  describe('balance check', () => {
    it('passes when live balance equals required amount', async () => {
      getLiveTokenBalanceMock.mockResolvedValue('500');

      expect(
        await validateQuoteExecution({
          messenger: messengerMock.messenger,
          quote: buildQuote({}, '500'),
          simulation: buildSimulation(),
        }),
      ).toBeUndefined();
    });

    it('reads the source balance at the quote from address', async () => {
      const overrideAddress =
        '0x1111111111111111111111111111111111111111' as Hex;
      getLiveTokenBalanceMock.mockResolvedValue('500');

      await validateQuoteExecution({
        messenger: messengerMock.messenger,
        quote: buildQuote({}, '500'),
        simulation: buildSimulation({
          transactions: [
            {
              data: TRANSFER_DATA_MOCK as Hex,
              from: overrideAddress,
              to: TOKEN_ADDRESS_MOCK,
            },
          ],
        }),
      });

      expect(getLiveTokenBalanceMock).toHaveBeenCalledWith(
        expect.anything(),
        FROM_MOCK,
        CHAIN_ID_MOCK,
        TOKEN_ADDRESS_MOCK,
      );
    });

    it('passes when live balance exceeds required amount', async () => {
      getLiveTokenBalanceMock.mockResolvedValue('9999');

      expect(
        await validateQuoteExecution({
          messenger: messengerMock.messenger,
          quote: buildQuote({}, '500'),
          simulation: buildSimulation(),
        }),
      ).toBeUndefined();
    });

    it('throws insufficient-source-balance when live balance is too low', async () => {
      getLiveTokenBalanceMock.mockResolvedValue('100');

      await expect(
        validateQuoteExecution({
          messenger: messengerMock.messenger,
          quote: buildQuote({}, '500'),
          simulation: buildSimulation(),
        }),
      ).rejects.toMatchObject({
        info: {
          reason: 'insufficient-source-balance',
          message: 'Insufficient source balance for quote',
        },
      });
    });

    it('includes formatted shortfall detail rows when token info is available', async () => {
      getLiveTokenBalanceMock.mockResolvedValue('100');
      getTokenInfoMock.mockReturnValue({ decimals: 6, symbol: 'USDC' });

      await expect(
        validateQuoteExecution({
          messenger: messengerMock.messenger,
          quote: buildQuote({}, '500'),
          simulation: buildSimulation(),
        }),
      ).rejects.toMatchObject({
        info: {
          reason: 'insufficient-source-balance',
          detail: [
            'Required: 0.0005 USDC',
            'Current: 0.0001 USDC',
            'Missing: 0.0004 USDC',
          ],
        },
      });
    });

    it('includes raw shortfall detail rows when token info is unavailable', async () => {
      getLiveTokenBalanceMock.mockResolvedValue('100');
      getTokenInfoMock.mockReturnValue(undefined);

      await expect(
        validateQuoteExecution({
          messenger: messengerMock.messenger,
          quote: buildQuote({}, '500'),
          simulation: buildSimulation(),
        }),
      ).rejects.toMatchObject({
        info: {
          reason: 'insufficient-source-balance',
          detail: ['Required: 500', 'Current: 100', 'Missing: 400'],
        },
      });
    });

    it('skips balance check when isPostQuote is true', async () => {
      getLiveTokenBalanceMock.mockResolvedValue('0');

      expect(
        await validateQuoteExecution({
          messenger: messengerMock.messenger,
          quote: buildQuote({ isPostQuote: true }, '500'),
          simulation: buildSimulation({ transactions: [] }),
        }),
      ).toBeUndefined();
    });

    it('skips balance check when paymentOverride is set', async () => {
      getLiveTokenBalanceMock.mockResolvedValue('0');

      expect(
        await validateQuoteExecution({
          messenger: messengerMock.messenger,
          quote: buildQuote(
            { paymentOverride: { amount: '0', token: {} as never } },
            '500',
          ),
          simulation: buildSimulation({ transactions: [] }),
        }),
      ).toBeUndefined();
    });

    it('skips the balance check when the live balance is unavailable', async () => {
      // An unreadable balance is unknown, not insufficient, so validation
      // falls through to simulation rather than blocking the quote.
      getLiveTokenBalanceMock.mockResolvedValue(undefined);

      expect(
        await validateQuoteExecution({
          messenger: messengerMock.messenger,
          quote: buildQuote(),
          simulation: buildSimulation(),
        }),
      ).toBeUndefined();

      expect(simulateQuoteTransactionsMock).toHaveBeenCalledTimes(1);
    });

    it('still fails when the live balance is unavailable and simulation reverts', async () => {
      getLiveTokenBalanceMock.mockResolvedValue(undefined);
      simulateQuoteTransactionsMock.mockRejectedValue(
        new TransactionPaySimulationError(
          'ERC20: transfer amount exceeds balance',
        ),
      );

      await expect(
        validateQuoteExecution({
          messenger: messengerMock.messenger,
          quote: buildQuote(),
          simulation: buildSimulation(),
        }),
      ).rejects.toMatchObject({
        info: {
          reason: 'simulation-failed',
          detail: ['ERC20: transfer amount exceeds balance'],
        },
      });
    });
  });

  describe('decoded transfer check', () => {
    it('throws insufficient-transfer-balance when decoded transfer exceeds live balance', async () => {
      getLiveTokenBalanceMock.mockResolvedValue('100');

      // Build a simulation with a transfer of 500 to the source token address
      const simulation = buildSimulation({
        transactions: [
          {
            data: TRANSFER_DATA_MOCK as Hex,
            from: FROM_MOCK,
            to: TOKEN_ADDRESS_MOCK,
          },
        ],
      });

      // Make balance check pass but decoded transfer check fail
      // by making the required source amount small but the decoded transfer large
      await expect(
        validateQuoteExecution({
          messenger: messengerMock.messenger,
          quote: buildQuote({}, '50'), // source amount 50 < balance 100 → passes
          simulation,
        }),
      ).rejects.toMatchObject({
        info: {
          reason: 'insufficient-transfer-balance',
          message: 'Insufficient source balance for decoded transfer',
        },
      });
    });

    it('skips decoded transfer check for native source token', async () => {
      const nativeAddress = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
      getNativeTokenMock.mockReturnValue(nativeAddress);

      expect(
        await validateQuoteExecution({
          messenger: messengerMock.messenger,
          quote: buildQuote(
            { sourceAssetId: `eip155:56/erc20:${nativeAddress}` },
            '50',
          ),
          simulation: buildSimulation({
            transactions: [
              {
                data: TRANSFER_DATA_MOCK as Hex,
                from: FROM_MOCK,
                to: nativeAddress,
              },
            ],
          }),
        }),
      ).toBeUndefined();
    });

    it('ignores transactions with no data when decoding transfers', async () => {
      getLiveTokenBalanceMock.mockResolvedValue('1000');

      expect(
        await validateQuoteExecution({
          messenger: messengerMock.messenger,
          quote: buildQuote({}, '50'),
          simulation: buildSimulation({
            transactions: [
              { from: FROM_MOCK, to: TOKEN_ADDRESS_MOCK }, // no data
            ],
          }),
        }),
      ).toBeUndefined();
    });

    it('ignores transactions with non-transfer data', async () => {
      getLiveTokenBalanceMock.mockResolvedValue('1000');

      expect(
        await validateQuoteExecution({
          messenger: messengerMock.messenger,
          quote: buildQuote({}, '50'),
          simulation: buildSimulation({
            transactions: [
              {
                data: '0xdeadbeef', // not a transfer selector
                from: FROM_MOCK,
                to: TOKEN_ADDRESS_MOCK,
              },
            ],
          }),
        }),
      ).toBeUndefined();
    });

    it('skips the check when the first transaction is not a source-token transfer, even if a later transfer exceeds the starting balance', async () => {
      // The Safe starts with 0 source token; the first call produces it (e.g.
      // unwrapping legacy USDC) before a later transfer spends it. The starting
      // balance must not be treated as the constraint.
      getLiveTokenBalanceMock.mockResolvedValue('0');

      expect(
        await validateQuoteExecution({
          messenger: messengerMock.messenger,
          // Post-quote (like a Safe withdraw) so the up-front required-amount
          // check is skipped and the decoded-transfer check is what matters.
          quote: buildQuote({ isPostQuote: true }, '50'),
          simulation: buildSimulation({
            transactions: [
              {
                // Unwrap on some other contract, not a source-token transfer.
                data: '0xdeadbeef',
                from: FROM_MOCK,
                to: '0x9999999999999999999999999999999999999999',
              },
              {
                // Transfer of 500 source token that only exists post-unwrap.
                data: TRANSFER_DATA_MOCK as Hex,
                from: FROM_MOCK,
                to: TOKEN_ADDRESS_MOCK,
              },
            ],
          }),
        }),
      ).toBeUndefined();
    });

    it('skips the check when there is more than one transaction, even if the first is a source-token transfer that exceeds the balance', async () => {
      // A multi-step batch (e.g. Safe withdraw: transfer + a follow-up call)
      // produces or transforms the source-token balance mid-batch, so the
      // single-transfer balance heuristic does not apply.
      getLiveTokenBalanceMock.mockResolvedValue('0');

      expect(
        await validateQuoteExecution({
          messenger: messengerMock.messenger,
          quote: buildQuote({ isPostQuote: true }, '50'),
          simulation: buildSimulation({
            transactions: [
              {
                data: TRANSFER_DATA_MOCK as Hex,
                from: FROM_MOCK,
                to: TOKEN_ADDRESS_MOCK,
              },
              {
                data: '0xdeadbeef',
                from: FROM_MOCK,
                to: '0x9999999999999999999999999999999999999999',
              },
            ],
          }),
        }),
      ).toBeUndefined();
    });

    it('skips the check for a single transfer that targets a non-source token', async () => {
      getLiveTokenBalanceMock.mockResolvedValue('0');

      expect(
        await validateQuoteExecution({
          messenger: messengerMock.messenger,
          quote: buildQuote({ isPostQuote: true }, '50'),
          simulation: buildSimulation({
            transactions: [
              {
                data: TRANSFER_DATA_MOCK as Hex,
                from: FROM_MOCK,
                // Transfer on a different token, not the quote's source token.
                to: '0x9999999999999999999999999999999999999999',
              },
            ],
          }),
        }),
      ).toBeUndefined();
    });

    it('runs the check for a single source-token transfer that exceeds the live balance', async () => {
      getLiveTokenBalanceMock.mockResolvedValue('100');

      await expect(
        validateQuoteExecution({
          messenger: messengerMock.messenger,
          quote: buildQuote({}, '50'),
          simulation: buildSimulation({
            transactions: [
              {
                data: TRANSFER_DATA_MOCK as Hex,
                from: FROM_MOCK,
                to: TOKEN_ADDRESS_MOCK,
              },
            ],
          }),
        }),
      ).rejects.toMatchObject({
        info: { reason: 'insufficient-transfer-balance' },
      });
    });
  });

  describe('simulation', () => {
    it('passes when simulation succeeds', async () => {
      simulateQuoteTransactionsMock.mockResolvedValue(undefined);

      expect(
        await validateQuoteExecution({
          messenger: messengerMock.messenger,
          quote: buildQuote(),
          simulation: buildSimulation(),
        }),
      ).toBeUndefined();
    });

    it('throws simulation-failed QuoteError when simulation throws TransactionPaySimulationError', async () => {
      simulateQuoteTransactionsMock.mockRejectedValue(
        new TransactionPaySimulationError('execution reverted'),
      );

      await expect(
        validateQuoteExecution({
          messenger: messengerMock.messenger,
          quote: buildQuote(),
          simulation: buildSimulation(),
        }),
      ).rejects.toMatchObject({
        info: {
          reason: 'simulation-failed',
          message: 'Quote simulation failed',
          detail: ['execution reverted'],
        },
      });
    });

    it('re-throws non-simulation errors from simulation step', async () => {
      const unexpectedError = new Error('unexpected');
      simulateQuoteTransactionsMock.mockRejectedValue(unexpectedError);

      await expect(
        validateQuoteExecution({
          messenger: messengerMock.messenger,
          quote: buildQuote(),
          simulation: buildSimulation(),
        }),
      ).rejects.toThrow('unexpected');
    });
  });

  describe('abort signal', () => {
    it('throws when signal is already aborted before validation starts', async () => {
      const controller = new AbortController();
      controller.abort();

      await expect(
        validateQuoteExecution({
          messenger: messengerMock.messenger,
          quote: buildQuote(),
          signal: controller.signal,
          simulation: buildSimulation(),
        }),
      ).rejects.toThrow('Quote validation aborted');
    });

    it('throws when signal is aborted after simulation throws', async () => {
      const controller = new AbortController();

      simulateQuoteTransactionsMock.mockImplementation(async () => {
        controller.abort();
        throw new TransactionPaySimulationError('sim error');
      });

      await expect(
        validateQuoteExecution({
          messenger: messengerMock.messenger,
          quote: buildQuote(),
          signal: controller.signal,
          simulation: buildSimulation(),
        }),
      ).rejects.toThrow('Quote validation aborted');
    });
  });
});

describe('validateQuotes', () => {
  const { messenger } = getMessengerMock();
  const simulateQuoteTransactionsMock = vi.mocked(simulateQuoteTransactions);
  const getLiveTokenBalanceMock = vi.mocked(
    tokenModule.getLiveTokenBalanceOrUndefined,
  );
  const getNativeTokenMock = vi.mocked(tokenModule.getNativeToken);
  const normalizeTokenAddressMock = vi.mocked(
    tokenModule.normalizeTokenAddress,
  );

  beforeEach(() => {
    vi.resetAllMocks();

    getLiveTokenBalanceMock.mockResolvedValue('1000');
    simulateQuoteTransactionsMock.mockResolvedValue(undefined);
    getNativeTokenMock.mockReturnValue(
      '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
    );
    normalizeTokenAddressMock.mockImplementation((addr) => addr);
  });

  it('validates every quote', async () => {
    await validateQuotes({
      buildSimulation: async () => buildSimulation(),
      messenger,
      quotes: [buildQuote(), buildQuote()],
    });

    expect(simulateQuoteTransactionsMock).toHaveBeenCalledTimes(2);
  });

  it('skips quotes with no simulation', async () => {
    await validateQuotes({
      buildSimulation: vi
        .fn()
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce(buildSimulation()),
      messenger,
      quotes: [buildQuote(), buildQuote()],
    });

    expect(simulateQuoteTransactionsMock).toHaveBeenCalledTimes(1);
  });

  it('wraps simulation build errors as simulation failures', async () => {
    await expect(
      validateQuotes({
        buildSimulation: async () => {
          throw new Error('build failed');
        },
        messenger,
        quotes: [buildQuote()],
      }),
    ).rejects.toMatchObject({
      info: {
        detail: ['build failed'],
        message: 'Quote simulation failed',
        reason: 'simulation-failed',
      },
    });
  });

  it('attaches all quotes to insufficient source balance errors', async () => {
    getLiveTokenBalanceMock.mockResolvedValue('100');

    const quotes = [buildQuote(), buildQuote()];

    const error = await validateQuotes({
      buildSimulation: async () => buildSimulation(),
      messenger,
      quotes,
    }).catch((caughtError: unknown) => caughtError);

    expect(error).toMatchObject({
      info: { reason: 'insufficient-source-balance' },
    });
    expect((error as QuoteError).quotes).toStrictEqual(quotes);
  });

  it('throws other quote errors without quotes', async () => {
    simulateQuoteTransactionsMock.mockRejectedValue(
      new TransactionPaySimulationError('revert'),
    );

    const error = await validateQuotes({
      buildSimulation: async () => buildSimulation(),
      messenger,
      quotes: [buildQuote()],
    }).catch((caughtError: unknown) => caughtError);

    expect(error).toMatchObject({
      info: { detail: ['revert'], reason: 'simulation-failed' },
    });
    expect((error as QuoteError).quotes).toBeUndefined();
  });

  it('rethrows errors unchanged when aborted', async () => {
    const abortController = new AbortController();
    const abortError = new Error('aborted');

    await expect(
      validateQuotes({
        buildSimulation: async () => {
          abortController.abort();
          throw abortError;
        },
        messenger,
        quotes: [buildQuote()],
        signal: abortController.signal,
      }),
    ).rejects.toBe(abortError);
  });
});

describe('QuoteError', () => {
  it('stores quotes when provided', () => {
    const info = { message: 'test', reason: 'simulation-failed' as const };
    const quotes = [buildQuote()];
    const error = new QuoteError(info, { quotes });
    expect(error.quotes).toBe(quotes);
  });

  it('leaves quotes undefined when not provided', () => {
    const info = { message: 'test', reason: 'simulation-failed' as const };
    const error = new QuoteError(info);
    expect(error.quotes).toBeUndefined();
  });

  it('stores quote when provided', () => {
    const info = { message: 'test', reason: 'simulation-failed' as const };
    const quote = buildTransactionPayQuote();
    const error = new QuoteError(info, { quote });
    expect(error.quote).toBe(quote);
  });

  it('leaves quote and cause undefined when not provided', () => {
    const info = { message: 'test', reason: 'simulation-failed' as const };
    const error = new QuoteError(info, { quotes: [] });
    expect(error.quote).toBeUndefined();
    expect(error).not.toHaveProperty('cause');
  });

  it('stores cause when provided', () => {
    const info = { message: 'test', reason: 'simulation-failed' as const };
    const cause = new Error('original');
    const error = new QuoteError(info, { cause });
    expect(error.cause).toBe(cause);
  });
});

describe('isQuoteError', () => {
  it('returns true for a QuoteError instance', () => {
    const error = new QuoteError({
      message: 'test',
      reason: 'simulation-failed',
    });
    expect(isQuoteError(error)).toBe(true);
  });

  it('returns false for a plain Error', () => {
    expect(isQuoteError(new Error('plain'))).toBe(false);
  });

  it('returns false for a non-error value', () => {
    expect(isQuoteError('string error')).toBe(false);
    expect(isQuoteError(null)).toBe(false);
    expect(isQuoteError(undefined)).toBe(false);
  });
});
