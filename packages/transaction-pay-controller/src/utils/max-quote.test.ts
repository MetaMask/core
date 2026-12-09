import type { TransactionMeta } from '@metamask/transaction-controller';
import type { Hex } from '@metamask/utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { mockModuleExcept } from '../../tests/mock-module-except.js';
import { buildStrategyRequest } from '../../tests/strategy-request.js';
import type {
  GetAmountDataRequest,
  PayStrategyGetQuotesRequest,
  QuoteRequest,
  TransactionPayControllerMessenger,
  TransactionPayQuote,
} from '../types.js';
import { accountRequiresMfa } from './account.js';
import {
  getMaxBalanceRefreshInterval,
  isAtomicMaxEnabled,
} from './feature-flags.js';
import { getMaxGasStationQuote } from './max-gas-station.js';
import {
  getMaxAmountRefreshInterval,
  getMaxQuotes,
  isAtomicMaxSupported,
} from './max-quote.js';
import type { MaxQuoteDetails, MaxQuotesRequest } from './max-quote.js';
import type { QuoteAmounts } from './quote-request.js';
import { getTokenInfo } from './token.js';
import { getTransaction } from './transaction.js';
import { QuoteError } from './validation.js';

vi.mock(import('./account.js'));
vi.mock(import('./feature-flags.js'));
vi.mock(import('./max-gas-station.js'));
vi.mock(import('./token.js'), async (importOriginal) =>
  mockModuleExcept(await importOriginal(), ['getEvmQuoteSource']),
);
vi.mock(import('./transaction.js'));

type OriginalQuoteMock = {
  id: string;
  isSubsidized: boolean;
  targetAmountRaw: string;
};

type QuoteMock = TransactionPayQuote<OriginalQuoteMock>;

const AMOUNT_DATA_MOCK = '0xabcdef' as Hex;

const REQUEST_MOCK: QuoteRequest = {
  from: '0x1234567890123456789012345678901234567891',
  isMaxAmount: true,
  sourceAccountId: 'eip155:1:0x1234567890123456789012345678901234567891',
  sourceAssetId: 'eip155:1/erc20:0xabc',
  sourceBalanceRaw: '1000000',
  sourceTokenAmount: '1000000',
  targetAmountMinimum: '0',
  targetChainId: '0x2',
  targetTokenAddress: '0xdef',
};

const AMOUNTS_MOCK: QuoteAmounts = {
  sourceAmountRaw: '1000000',
  targetAmountMinimum: '0',
};

const TRANSACTION_MOCK = {
  id: 'tx-1',
  nestedTransactions: [{ data: '0x01' as Hex }, { data: '0x02' as Hex }],
  requiredAssets: [{ address: '0xdef', amount: '0x1', standard: 'erc20' }],
  txParams: { from: '0x1234567890123456789012345678901234567892' },
} as unknown as TransactionMeta;

function makeQuote(
  id: string,
  {
    isSubsidized = false,
    request = REQUEST_MOCK,
    requiresSecondLeg,
    targetAmountRaw = '900',
  }: {
    isSubsidized?: boolean;
    request?: QuoteRequest;
    requiresSecondLeg?: boolean;
    targetAmountRaw?: string;
  } = {},
): QuoteMock {
  return {
    original: { id, isSubsidized, targetAmountRaw },
    request,
    requiresSecondLeg,
  } as QuoteMock;
}

function getQuoteDetails({ original }: QuoteMock): MaxQuoteDetails {
  return {
    gasLimits: [],
    isGasless: false,
    isSubsidized: original.isSubsidized,
    targetAmountRaw: original.targetAmountRaw,
  };
}

describe('max-quote', () => {
  const accountRequiresMfaMock = vi.mocked(accountRequiresMfa);
  const getMaxGasStationQuoteMock = vi.mocked(getMaxGasStationQuote);
  const getTokenInfoMock = vi.mocked(getTokenInfo);
  const isAtomicMaxEnabledMock = vi.mocked(isAtomicMaxEnabled);
  const messengerCallMock = vi.fn();

  const messenger = {
    call: messengerCallMock,
  } as unknown as TransactionPayControllerMessenger;

  let getQuotesMock: ReturnType<
    typeof vi.fn<MaxQuotesRequest<OriginalQuoteMock>['getQuotes']>
  >;

  let requoteMock: ReturnType<
    typeof vi.fn<MaxQuotesRequest<OriginalQuoteMock>['requote']>
  >;

  let validateAtomicQuoteMock: ReturnType<
    typeof vi.fn<
      NonNullable<MaxQuotesRequest<OriginalQuoteMock>['validateAtomicQuote']>
    >
  >;

  function buildRequest({
    atomic,
    transaction = TRANSACTION_MOCK,
  }: {
    atomic?: boolean;
    transaction?: TransactionMeta;
  } = {}): PayStrategyGetQuotesRequest {
    return buildStrategyRequest({
      messenger,
      transaction,
      transactionData: { atomic },
    });
  }

  function withAtomic(
    request: PayStrategyGetQuotesRequest,
    atomic: boolean | undefined,
  ): PayStrategyGetQuotesRequest {
    return {
      ...request,
      transactionData: { ...request.transactionData, atomic },
    };
  }

  function run({
    request = buildRequest(),
    sourceAmountRaw = AMOUNTS_MOCK.sourceAmountRaw,
    validateAtomicQuote = validateAtomicQuoteMock,
  }: {
    request?: PayStrategyGetQuotesRequest;
    sourceAmountRaw?: string;
    validateAtomicQuote?: MaxQuotesRequest<OriginalQuoteMock>['validateAtomicQuote'];
  } = {}): Promise<QuoteMock[]> {
    return getMaxQuotes({
      getQuoteDetails,
      getQuotes: getQuotesMock,
      request,
      requote: requoteMock,
      sourceAmountRaw,
      sourceAssetId: REQUEST_MOCK.sourceAssetId,
      targetAmountMinimum: AMOUNTS_MOCK.targetAmountMinimum,
      targetChainId: REQUEST_MOCK.targetChainId,
      targetTokenAddress: REQUEST_MOCK.targetTokenAddress,
      validateAtomicQuote,
    });
  }

  beforeEach(() => {
    vi.resetAllMocks();

    getQuotesMock = vi.fn();
    requoteMock = vi.fn();
    validateAtomicQuoteMock = vi.fn();

    isAtomicMaxEnabledMock.mockReturnValue(true);

    getMaxGasStationQuoteMock.mockImplementation(async ({ quote }) => {
      const { original } = quote as QuoteMock;

      return {
        ...quote,
        original: { ...original, id: `${original.id}-gas-station` },
      };
    });

    // Source token first, then target token.
    getTokenInfoMock
      .mockReturnValueOnce({ decimals: 6, symbol: 'TST' })
      .mockReturnValueOnce({ decimals: 18, symbol: 'TST' });

    messengerCallMock.mockResolvedValue({
      updates: [{ data: AMOUNT_DATA_MOCK, nestedTransactionIndex: 1 }],
    });
  });

  describe('getMaxQuotes', () => {
    describe('if atomic max not supported', () => {
      beforeEach(() => {
        isAtomicMaxEnabledMock.mockReturnValue(false);
      });

      it('returns gas station quote for each quote', async () => {
        const request = buildRequest();

        getQuotesMock.mockResolvedValue([makeQuote('a'), makeQuote('b')]);

        const result = await run({ request });

        expect(result.map((quote) => quote.original.id)).toStrictEqual([
          'a-gas-station',
          'b-gas-station',
        ]);
        expect(getQuotesMock).toHaveBeenCalledWith(request, AMOUNTS_MOCK);
      });

      it('passes max values to gas station', async () => {
        const quote = makeQuote('a');

        getQuotesMock.mockResolvedValue([quote]);

        await run();

        expect(getMaxGasStationQuoteMock).toHaveBeenCalledWith({
          from: REQUEST_MOCK.from,
          getQuoteDetails,
          messenger,
          quote,
          requote: expect.any(Function),
          sourceAmountRaw: AMOUNTS_MOCK.sourceAmountRaw,
          sourceAssetId: REQUEST_MOCK.sourceAssetId,
        });
      });

      it('re-quotes same quote with adjusted source amount for gas station', async () => {
        const quote = makeQuote('a');
        const request = buildRequest();

        getQuotesMock.mockResolvedValue([quote]);

        await run({ request });

        const { requote } = getMaxGasStationQuoteMock.mock.calls[0][0];

        await requote('1');

        expect(requoteMock).toHaveBeenCalledWith(quote, request, {
          ...AMOUNTS_MOCK,
          sourceAmountRaw: '1',
        });
      });

      it('removes atomic hint if true', async () => {
        const request = buildRequest({ atomic: true });

        getQuotesMock.mockResolvedValue([makeQuote('a')]);

        await run({ request });

        expect(getQuotesMock).toHaveBeenCalledWith(
          withAtomic(request, undefined),
          AMOUNTS_MOCK,
        );
      });

      it('keeps atomic hint if false', async () => {
        const request = buildRequest({ atomic: false });

        getQuotesMock.mockResolvedValue([makeQuote('a')]);

        await run({ request });

        expect(getQuotesMock).toHaveBeenCalledWith(request, AMOUNTS_MOCK);
      });

      it('does not validate quotes', async () => {
        getQuotesMock.mockResolvedValue([makeQuote('a')]);

        await run();

        expect(validateAtomicQuoteMock).not.toHaveBeenCalled();
      });
    });

    describe('if atomic first', () => {
      it('quotes atomically with fixed rate target amount', async () => {
        const request = buildRequest();

        getQuotesMock.mockResolvedValue([
          makeQuote('a', { isSubsidized: true }),
        ]);

        const result = await run({ request });

        expect(result.map((quote) => quote.original.id)).toStrictEqual(['a']);
        expect(getMaxGasStationQuoteMock).not.toHaveBeenCalled();
        expect(getQuotesMock).toHaveBeenCalledWith(
          {
            ...withAtomic(request, true),
            transaction: expect.objectContaining({
              nestedTransactions: [
                { data: '0x01' },
                { data: AMOUNT_DATA_MOCK },
              ],
              requiredAssets: [
                expect.objectContaining({ amount: '0xde0b6b3a7640000' }),
              ],
            }),
          },
          {
            sourceAmountRaw: AMOUNTS_MOCK.sourceAmountRaw,
            targetAmountMinimum: '1000000000000000000',
          },
        );
      });

      it('validates subsidized atomic quote', async () => {
        const quote = makeQuote('a', { isSubsidized: true });
        getQuotesMock.mockResolvedValue([quote]);

        await run();

        expect(validateAtomicQuoteMock).toHaveBeenCalledWith(quote);
      });

      it('returns subsidized atomic quote if no validation', async () => {
        const quote = makeQuote('a', { isSubsidized: true });
        getQuotesMock.mockResolvedValue([quote]);

        expect(await run({ validateAtomicQuote: undefined })).toStrictEqual([
          quote,
        ]);
      });

      it('throws prefixed error if atomic quote validation fails', async () => {
        getQuotesMock.mockResolvedValue([
          makeQuote('a', { isSubsidized: true }),
        ]);

        validateAtomicQuoteMock.mockRejectedValue(new Error('Test error'));

        const error = await run().catch((caught: unknown) => caught);

        expect(error).toBeInstanceOf(QuoteError);
        expect((error as QuoteError).info).toStrictEqual({
          detail: ['Atomic promotion failed: Test error'],
          message: 'Atomic promotion failed: Test error',
          reason: 'no-quotes',
        });
      });

      it('rounds down fixed rate target amount', async () => {
        getTokenInfoMock
          .mockReset()
          .mockReturnValueOnce({ decimals: 18, symbol: 'TST' })
          .mockReturnValueOnce({ decimals: 6, symbol: 'TST' });

        getQuotesMock.mockResolvedValue([
          makeQuote('a', { isSubsidized: true }),
        ]);

        await run({ sourceAmountRaw: '1999999999999' });

        expect(getQuotesMock.mock.calls[0][1].targetAmountMinimum).toBe('1');
      });

      it('requests amount data with copy of transaction', async () => {
        getQuotesMock.mockResolvedValue([
          makeQuote('a', { isSubsidized: true }),
        ]);

        await run();

        const request = messengerCallMock.mock
          .calls[0][1] as GetAmountDataRequest;
        const { amount, transaction } = request;

        expect(request).not.toHaveProperty('secondLeg');
        expect(messengerCallMock).toHaveBeenCalledWith(
          'TransactionPayController:getAmountData',
          expect.anything(),
        );
        expect(amount).toBe('1000000000000000000');
        expect(transaction).toStrictEqual(TRANSACTION_MOCK);
        expect(transaction).not.toBe(TRANSACTION_MOCK);
      });

      it('does not mutate original transaction', async () => {
        getQuotesMock.mockResolvedValue([
          makeQuote('a', { isSubsidized: true }),
        ]);

        await run();

        expect(TRANSACTION_MOCK.nestedTransactions?.[1].data).toBe('0x02');
        expect(TRANSACTION_MOCK.requiredAssets?.[0].amount).toBe('0x1');
      });

      it('falls back to non-atomic gas station quote if not subsidized', async () => {
        const atomicQuote = makeQuote('atomic');
        const subsidizedQuote = makeQuote('subsidized', { isSubsidized: true });
        const request = buildRequest();

        getQuotesMock.mockResolvedValue([atomicQuote, subsidizedQuote]);
        requoteMock.mockResolvedValue(makeQuote('non-atomic'));

        const result = await run({ request });

        expect(result.map((quote) => quote.original.id)).toStrictEqual([
          'non-atomic-gas-station',
          'subsidized',
        ]);
        expect(requoteMock).toHaveBeenCalledTimes(1);
        expect(validateAtomicQuoteMock).toHaveBeenCalledTimes(1);
        expect(requoteMock).toHaveBeenCalledWith(
          atomicQuote,
          withAtomic(request, false),
          AMOUNTS_MOCK,
        );
      });

      it('returns gas station quote without re-quoting if calls deferred', async () => {
        getQuotesMock.mockResolvedValue([
          makeQuote('deferred', {
            isSubsidized: true,
            requiresSecondLeg: true,
          }),
        ]);

        const result = await run();

        expect(result.map((quote) => quote.original.id)).toStrictEqual([
          'deferred-gas-station',
        ]);
        expect(requoteMock).not.toHaveBeenCalled();
        expect(validateAtomicQuoteMock).not.toHaveBeenCalled();
      });

      it('re-quotes deferred quote non-atomically for gas station', async () => {
        const deferredQuote = makeQuote('deferred', {
          requiresSecondLeg: true,
        });

        getQuotesMock.mockResolvedValue([deferredQuote]);

        await run();

        const { requote } = getMaxGasStationQuoteMock.mock.calls[0][0];

        await requote({
          ...deferredQuote.request,
          atomic: true,
          sourceTokenAmount: '1',
          targetAmountMinimum: '2',
        });

        expect(requoteMock).toHaveBeenCalledWith(
          deferredQuote,
          { ...REQUEST_MOCK, atomic: false, sourceTokenAmount: '1' },
          TRANSACTION_MOCK,
        );
      });

      it('throws if token decimals not found', async () => {
        getTokenInfoMock.mockReset().mockReturnValue(undefined);

        await expect(run()).rejects.toThrow(
          'Token decimals not found for atomic max quote',
        );
      });

      it('throws if fixed rate target amount is zero', async () => {
        await expect(run({ sourceAmountRaw: '0' })).rejects.toThrow(
          'Invalid target amount: 0',
        );
      });

      it('throws if amount data has no updates', async () => {
        messengerCallMock.mockResolvedValue({ updates: [] });

        await expect(run()).rejects.toThrow(
          'getAmountData returned no updates for atomic promotion',
        );
      });

      it('throws if transaction has no nested transactions', async () => {
        await expect(
          run({
            request: buildRequest({
              transaction: {
                ...TRANSACTION_MOCK,
                nestedTransactions: undefined,
              },
            }),
          }),
        ).rejects.toThrow('Missing nested transactions for atomic promotion');
      });

      it('throws if amount data update has unknown index', async () => {
        messengerCallMock.mockResolvedValue({
          updates: [{ data: AMOUNT_DATA_MOCK, nestedTransactionIndex: 5 }],
        });

        await expect(run()).rejects.toThrow(
          'getAmountData returned an unusable nested transaction update',
        );
      });

      it('throws if transaction has no required assets', async () => {
        await expect(
          run({
            request: buildRequest({
              transaction: { ...TRANSACTION_MOCK, requiredAssets: [] },
            }),
          }),
        ).rejects.toThrow('Missing required assets for atomic promotion');
      });
    });

    describe('if not atomic', () => {
      it('returns gas station quote if not subsidized', async () => {
        const request = buildRequest({ atomic: false });

        getQuotesMock.mockResolvedValue([makeQuote('a')]);

        const result = await run({ request });

        expect(result.map((quote) => quote.original.id)).toStrictEqual([
          'a-gas-station',
        ]);
        expect(getQuotesMock).toHaveBeenCalledWith(request, AMOUNTS_MOCK);
        expect(requoteMock).not.toHaveBeenCalled();
      });

      it('promotes subsidized quote using its target amount', async () => {
        const request = buildRequest({ atomic: false });

        getQuotesMock.mockResolvedValue([
          makeQuote('a', { isSubsidized: true, targetAmountRaw: '950' }),
        ]);

        requoteMock.mockResolvedValue(
          makeQuote('promoted', { isSubsidized: true }),
        );

        const result = await run({ request });

        expect(result.map((quote) => quote.original.id)).toStrictEqual([
          'promoted',
        ]);
        expect(requoteMock).toHaveBeenCalledWith(
          expect.objectContaining({
            original: expect.objectContaining({
              id: 'a-gas-station',
            }) as unknown,
          }),
          {
            ...withAtomic(request, true),
            transaction: expect.objectContaining({
              nestedTransactions: [
                { data: '0x01' },
                { data: AMOUNT_DATA_MOCK },
              ],
              requiredAssets: [expect.objectContaining({ amount: '0x3b6' })],
            }),
          },
          {
            sourceAmountRaw: AMOUNTS_MOCK.sourceAmountRaw,
            targetAmountMinimum: '950',
          },
        );
      });

      it('returns non-atomic quote if promoted quote defers calls', async () => {
        getQuotesMock.mockResolvedValue([
          makeQuote('a', { isSubsidized: true }),
        ]);

        requoteMock.mockResolvedValue(
          makeQuote('promoted', {
            isSubsidized: true,
            requiresSecondLeg: true,
          }),
        );

        const result = await run(NON_ATOMIC_REQUEST_MOCK);

        expect(result.map((quote) => quote.original.id)).toStrictEqual([
          'a-gas-station',
        ]);
        expect(validateAtomicQuoteMock).not.toHaveBeenCalled();
      });

      it('does not promote subsidized quote if account requires MFA', async () => {
        const request = buildRequest({ atomic: false });

        accountRequiresMfaMock.mockReturnValue(true);

        getQuotesMock.mockResolvedValue([
          makeQuote('a', { isSubsidized: true }),
        ]);

        const result = await run({ request });

        expect(result.map((quote) => quote.original.id)).toStrictEqual([
          'a-gas-station',
        ]);
        expect(accountRequiresMfaMock).toHaveBeenCalledWith(
          messenger,
          TRANSACTION_MOCK.txParams.from,
        );
        expect(requoteMock).not.toHaveBeenCalled();
      });

      it('treats atomic request as not atomic if account requires MFA', async () => {
        const request = buildRequest({ atomic: true });

        accountRequiresMfaMock.mockReturnValue(true);

        getQuotesMock.mockResolvedValue([makeQuote('a')]);

        await run({ request });

        expect(getQuotesMock).toHaveBeenCalledWith(request, AMOUNTS_MOCK);
        expect(messengerCallMock).not.toHaveBeenCalled();
      });

      it('validates promoted quote', async () => {
        const promotedQuote = makeQuote('promoted', { isSubsidized: true });

        getQuotesMock.mockResolvedValue([
          makeQuote('a', { isSubsidized: true }),
        ]);

        requoteMock.mockResolvedValue(promotedQuote);

        await run({ request: buildRequest({ atomic: false }) });

        expect(validateAtomicQuoteMock).toHaveBeenCalledWith(promotedQuote);
      });

      it('returns promoted quote if no validation', async () => {
        const promotedQuote = makeQuote('promoted', { isSubsidized: true });

        getQuotesMock.mockResolvedValue([
          makeQuote('a', { isSubsidized: true }),
        ]);

        requoteMock.mockResolvedValue(promotedQuote);

        expect(
          await run({
            request: buildRequest({ atomic: false }),
            validateAtomicQuote: undefined,
          }),
        ).toStrictEqual([promotedQuote]);
      });

      it('throws prefixed error if promoted quote validation fails', async () => {
        getQuotesMock.mockResolvedValue([
          makeQuote('a', { isSubsidized: true }),
        ]);

        requoteMock.mockResolvedValue(
          makeQuote('promoted', { isSubsidized: true }),
        );

        validateAtomicQuoteMock.mockRejectedValue(new Error('Test error'));

        await expect(
          run({ request: buildRequest({ atomic: false }) }),
        ).rejects.toThrow('Atomic promotion failed: Test error');
      });

      it('does not validate quote if not subsidized', async () => {
        getQuotesMock.mockResolvedValue([makeQuote('a')]);

        await run({ request: buildRequest({ atomic: false }) });

        expect(validateAtomicQuoteMock).not.toHaveBeenCalled();
      });

      it('throws prefixed error if promoted quote lost subsidy', async () => {
        getQuotesMock.mockResolvedValue([
          makeQuote('a', { isSubsidized: true }),
        ]);

        requoteMock.mockResolvedValue(makeQuote('promoted'));

        await expect(
          run({ request: buildRequest({ atomic: false }) }),
        ).rejects.toThrow(
          'Atomic promotion failed: Promoted quote lost subsidy',
        );
      });

      it('throws prefixed error if promotion fails', async () => {
        getQuotesMock.mockResolvedValue([
          makeQuote('a', { isSubsidized: true, targetAmountRaw: '1.5' }),
        ]);

        const error = await run({
          request: buildRequest({ atomic: false }),
        }).catch((caught: unknown) => caught);

        expect(error).toBeInstanceOf(QuoteError);
        expect(error).toStrictEqual(
          expect.objectContaining({
            message: 'Atomic promotion failed: Invalid target amount: 1.5',
          }),
        );
      });
    });
  });

  describe('isAtomicMaxSupported', () => {
    it('returns true if enabled', () => {
      expect(
        isAtomicMaxSupported({
          messenger,
          transaction: TRANSACTION_MOCK,
        }),
      ).toBe(true);

      expect(isAtomicMaxEnabledMock).toHaveBeenCalledWith(
        messenger,
        TRANSACTION_MOCK,
      );
    });

    it('returns false if disabled', () => {
      isAtomicMaxEnabledMock.mockReturnValue(false);

      expect(
        isAtomicMaxSupported({
          messenger,
          transaction: TRANSACTION_MOCK,
        }),
      ).toBe(false);
    });

    it('returns false if post quote', () => {
      expect(
        isAtomicMaxSupported({
          isPostQuote: true,
          messenger,
          transaction: TRANSACTION_MOCK,
        }),
      ).toBe(false);
    });
  });

  describe('getMaxAmountRefreshInterval', () => {
    const getMaxBalanceRefreshIntervalMock = vi.mocked(
      getMaxBalanceRefreshInterval,
    );
    const getTransactionMock = vi.mocked(getTransaction);

    const refreshRequest = {
      chainId: 'eip155:1' as const,
      messenger,
      transactionId: 'tx-1',
    };

    beforeEach(() => {
      getTransactionMock.mockReturnValue(TRANSACTION_MOCK);
      messengerCallMock.mockReturnValue({
        transactionData: { 'tx-1': { isMaxAmount: true } },
      });
    });

    it('returns undefined when not max amount', () => {
      messengerCallMock.mockReturnValue({ transactionData: {} });

      expect(getMaxAmountRefreshInterval(refreshRequest)).toBeUndefined();
      expect(getTransactionMock).not.toHaveBeenCalled();
    });

    it('returns max balance refresh interval for max amount', () => {
      getMaxBalanceRefreshIntervalMock.mockReturnValue(5000);

      expect(getMaxAmountRefreshInterval(refreshRequest)).toBe(5000);
      expect(getTransactionMock).toHaveBeenCalledWith('tx-1', messenger);
      expect(getMaxBalanceRefreshIntervalMock).toHaveBeenCalledWith(
        messenger,
        TRANSACTION_MOCK,
      );
    });

    it('returns undefined when no interval is configured', () => {
      getMaxBalanceRefreshIntervalMock.mockReturnValue(undefined);

      expect(getMaxAmountRefreshInterval(refreshRequest)).toBeUndefined();
    });
  });
});
