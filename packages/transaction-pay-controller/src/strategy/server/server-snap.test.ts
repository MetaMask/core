import type { TransactionMeta } from '@metamask/transaction-controller';
import type { CaipAssetType } from '@metamask/utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type {
  QuoteRequest,
  TransactionPayControllerMessenger,
  TransactionPayQuote,
} from '../../types.js';
import {
  computeSnapFee,
  getSnapReserveRaw,
  getSnapSource,
  signAndSendSnapTransaction,
  waitForSnapTransactionConfirmed,
} from '../../utils/snap-transaction.js';
import type { SnapSource } from '../../utils/snap-transaction.js';
import {
  getAssetBalance,
  getAssetFiatRate,
  getAssetInfo,
} from '../../utils/token.js';
import { updateTransaction } from '../../utils/transaction.js';
import {
  getServerSnapNetworkCost,
  getServerSnapSender,
  requoteServerSnapMax,
  submitServerSnapTransaction,
  validateServerSnapBalance,
} from './server-snap.js';
import type { ServerQuote, ServerSnapTransactionStep } from './types.js';

vi.mock(import('../../utils/snap-transaction.js'));
vi.mock(import('../../utils/token.js'));
vi.mock(import('../../utils/transaction.js'));

const SCOPE = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
const SOURCE_ADDRESS = '7Ec4QeG8wF3RnTjHDrTuYP8hVV7WYuPFyM4hZUodkG6Z';
const NATIVE_ASSET = `${SCOPE}/slip44:501` as CaipAssetType;
const USDC_ASSET =
  `${SCOPE}/token:EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` as CaipAssetType;

const SOURCE: SnapSource = {
  accountId: 'wallet-account-uuid',
  address: SOURCE_ADDRESS,
  scope: SCOPE,
  snapId: 'npm:@metamask/solana-wallet-snap' as SnapSource['snapId'],
};

const SNAP_STEP: ServerSnapTransactionStep = {
  chainId: SCOPE,
  transaction: 'base64',
  type: 'snapTransaction',
};

const QUOTE_REQUEST: QuoteRequest = {
  from: '0x1234567890123456789012345678901234567891',
  sourceAccountId: `${SCOPE}:${SOURCE_ADDRESS}`,
  sourceAssetId: NATIVE_ASSET,
  sourceBalanceRaw: '1000000000',
  sourceTokenAmount: '1000000000',
  targetAmountMinimum: '0',
  targetChainId: '0xa4b1',
  targetTokenAddress: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831',
};

const ASSET_INFO: Record<string, { decimals: number; symbol: string }> = {
  [NATIVE_ASSET]: { decimals: 9, symbol: 'SOL' },
  [USDC_ASSET]: { decimals: 6, symbol: 'USDC' },
};

/**
 * Build a non-EVM source server quote.
 *
 * @param options - Quote overrides.
 * @param options.feeRaw - Network fee in atomic units of the native asset.
 * @param options.request - Quote request overrides.
 * @param options.sourceAmountRaw - Source amount in atomic units.
 * @returns The quote.
 */
function getQuote({
  feeRaw = '5000',
  request = {},
  sourceAmountRaw = '500000000',
}: {
  feeRaw?: string;
  request?: Partial<QuoteRequest>;
  sourceAmountRaw?: string;
} = {}): TransactionPayQuote<ServerQuote> {
  return {
    original: {
      provider: 'relay',
      snap: { feeRaw, nativeAssetId: NATIVE_ASSET, reserveRaw: '890880' },
      steps: [SNAP_STEP],
    },
    request: { ...QUOTE_REQUEST, ...request },
    sourceAmount: { raw: sourceAmountRaw },
  } as TransactionPayQuote<ServerQuote>;
}

describe('server-snap', () => {
  const messenger = {} as TransactionPayControllerMessenger;

  const computeSnapFeeMock = vi.mocked(computeSnapFee);
  const getAssetBalanceMock = vi.mocked(getAssetBalance);
  const getAssetFiatRateMock = vi.mocked(getAssetFiatRate);
  const getAssetInfoMock = vi.mocked(getAssetInfo);
  const getSnapReserveRawMock = vi.mocked(getSnapReserveRaw);
  const getSnapSourceMock = vi.mocked(getSnapSource);
  const signAndSendSnapTransactionMock = vi.mocked(signAndSendSnapTransaction);
  const updateTransactionMock = vi.mocked(updateTransaction);
  const waitForSnapTransactionConfirmedMock = vi.mocked(
    waitForSnapTransactionConfirmed,
  );

  beforeEach(() => {
    vi.resetAllMocks();

    getSnapSourceMock.mockReturnValue(SOURCE);
    computeSnapFeeMock.mockResolvedValue({
      assetId: NATIVE_ASSET,
      raw: '5000',
    });
    getSnapReserveRawMock.mockResolvedValue('890880');
    getAssetFiatRateMock.mockReturnValue({ fiatRate: '180', usdRate: '200' });
    getAssetInfoMock.mockImplementation(
      (_messenger, assetId) => ASSET_INFO[assetId],
    );
  });

  describe('getServerSnapSender', () => {
    it('returns the address of the source account', () => {
      expect(getServerSnapSender(messenger, QUOTE_REQUEST)).toBe(
        SOURCE_ADDRESS,
      );
      expect(getSnapSourceMock).toHaveBeenCalledWith(messenger, QUOTE_REQUEST);
    });
  });

  describe('getServerSnapNetworkCost', () => {
    it('prices the Snap fee of the server-built transaction in fiat', async () => {
      expect(
        await getServerSnapNetworkCost({
          messenger,
          quoteRequest: QUOTE_REQUEST,
          steps: [SNAP_STEP],
        }),
      ).toStrictEqual({
        fee: {
          fiat: '0.0009',
          human: '0.000005',
          raw: '5000',
          usd: '0.001',
        },
        snap: {
          feeRaw: '5000',
          nativeAssetId: NATIVE_ASSET,
          reserveRaw: '890880',
        },
      });
      expect(computeSnapFeeMock).toHaveBeenCalledWith(
        messenger,
        SOURCE,
        'base64',
      );
      expect(getSnapReserveRawMock).toHaveBeenCalledWith(messenger, SOURCE);
      expect(getAssetFiatRateMock).toHaveBeenCalledWith(
        messenger,
        NATIVE_ASSET,
      );
    });

    it('throws if the native fiat rate is missing', async () => {
      getAssetFiatRateMock.mockReturnValue(undefined);

      await expect(
        getServerSnapNetworkCost({
          messenger,
          quoteRequest: QUOTE_REQUEST,
          steps: [SNAP_STEP],
        }),
      ).rejects.toThrow('Native fiat rate not found');
    });

    it('throws if the native asset info is missing', async () => {
      getAssetInfoMock.mockReturnValue(undefined);

      await expect(
        getServerSnapNetworkCost({
          messenger,
          quoteRequest: QUOTE_REQUEST,
          steps: [SNAP_STEP],
        }),
      ).rejects.toThrow('Native fiat rate not found');
    });

    it.each([
      ['no Snap step', []],
      ['multiple Snap steps', [SNAP_STEP, SNAP_STEP]],
      [
        'an EVM step alongside the Snap step',
        [SNAP_STEP, { type: 'transaction' }],
      ],
    ])('throws for a quote with %s', async (_label, steps) => {
      await expect(
        getServerSnapNetworkCost({
          messenger,
          quoteRequest: QUOTE_REQUEST,
          steps: steps as ServerQuote['steps'],
        }),
      ).rejects.toThrow(
        'Server quote must have a single Snap transaction step',
      );
    });
  });

  describe('requoteServerSnapMax', () => {
    it('re-quotes a native max with the fee and reserve withheld', async () => {
      const maxQuote = getQuote();
      const requote = vi.fn().mockResolvedValue(maxQuote);

      expect(await requoteServerSnapMax(getQuote(), requote)).toBe(maxQuote);
      expect(requote).toHaveBeenCalledTimes(1);
      expect(requote).toHaveBeenCalledWith('999104120');
    });

    it('does not re-quote a quote without Snap fee data', async () => {
      const quote = getQuote();
      delete quote.original.snap;
      const requote = vi.fn();

      expect(await requoteServerSnapMax(quote, requote)).toBe(quote);
      expect(requote).not.toHaveBeenCalled();
    });

    it('does not re-quote a token max', async () => {
      const quote = getQuote({ request: { sourceAssetId: USDC_ASSET } });
      const requote = vi.fn();

      expect(await requoteServerSnapMax(quote, requote)).toBe(quote);
      expect(requote).not.toHaveBeenCalled();
    });

    it('re-quotes once more with a higher fee', async () => {
      const finalQuote = getQuote({ feeRaw: '10000' });
      const requote = vi
        .fn()
        .mockResolvedValueOnce(getQuote({ feeRaw: '10000' }))
        .mockResolvedValueOnce(finalQuote);

      expect(await requoteServerSnapMax(getQuote(), requote)).toBe(finalQuote);
      expect(requote).toHaveBeenNthCalledWith(2, '999099120');
    });

    it('returns the original quote when the balance cannot cover the fee and reserve', async () => {
      const quote = getQuote({ request: { sourceBalanceRaw: '895880' } });
      const requote = vi.fn();

      expect(await requoteServerSnapMax(quote, requote)).toBe(quote);
      expect(requote).not.toHaveBeenCalled();
    });

    it('keeps the first max quote when the higher fee leaves no balance', async () => {
      const maxQuote = getQuote({
        feeRaw: '1000000000',
        request: { sourceBalanceRaw: '1000000000' },
      });
      const requote = vi.fn().mockResolvedValue(maxQuote);

      expect(await requoteServerSnapMax(getQuote(), requote)).toBe(maxQuote);
      expect(requote).toHaveBeenCalledTimes(1);
    });
  });

  describe('validateServerSnapBalance', () => {
    it('does not check a quote without Snap fee data', () => {
      const quote = getQuote({ sourceAmountRaw: '999500000' });
      delete quote.original.snap;

      expect(() => validateServerSnapBalance(messenger, [quote])).not.toThrow();
    });

    it('does not throw when the balance covers the amount, fee and reserve', () => {
      expect(() =>
        validateServerSnapBalance(messenger, [getQuote()]),
      ).not.toThrow();
    });

    it('throws a native source shortfall with every quote', () => {
      const quotes = [getQuote({ sourceAmountRaw: '999500000' })];

      expect(() => validateServerSnapBalance(messenger, quotes)).toThrow(
        expect.objectContaining({
          info: {
            detail: [
              'Network fee: 0.000005 SOL',
              'Reserve: 0.00089088 SOL',
              'Missing source: 0.00039588 SOL',
            ],
            message: 'Insufficient source balance for quote',
            reason: 'insufficient-source-balance',
          },
          quotes,
        }),
      );
    });

    it('throws token and native shortfalls', () => {
      getAssetBalanceMock.mockReturnValue('5000');

      expect(() =>
        validateServerSnapBalance(messenger, [
          getQuote({
            request: { sourceAssetId: USDC_ASSET, sourceBalanceRaw: '1000000' },
            sourceAmountRaw: '1500000',
          }),
        ]),
      ).toThrow(
        expect.objectContaining({
          info: expect.objectContaining({
            detail: [
              'Network fee: 0.000005 SOL',
              'Reserve: 0.00089088 SOL',
              'Missing native: 0.00089088 SOL',
              'Missing source: 0.5 USDC',
            ],
          }),
        }),
      );
      expect(getAssetBalanceMock).toHaveBeenCalledWith(
        messenger,
        SOURCE.accountId,
        NATIVE_ASSET,
      );
    });

    it('reports raw amounts when the assets are unknown', () => {
      getAssetBalanceMock.mockReturnValue('890880');
      getAssetInfoMock.mockReturnValue(undefined);

      expect(() =>
        validateServerSnapBalance(messenger, [
          getQuote({
            request: { sourceAssetId: USDC_ASSET, sourceBalanceRaw: '1000000' },
            sourceAmountRaw: '1500000',
          }),
        ]),
      ).toThrow(
        expect.objectContaining({
          info: expect.objectContaining({
            detail: [
              'Network fee: 5000',
              'Reserve: 890880',
              'Missing native: 5000',
              'Missing source: 500000',
            ],
          }),
        }),
      );
    });

    it('does not throw for an affordable token quote', () => {
      getAssetBalanceMock.mockReturnValue('895880');

      expect(() =>
        validateServerSnapBalance(messenger, [
          getQuote({
            request: { sourceAssetId: USDC_ASSET, sourceBalanceRaw: '1000000' },
            sourceAmountRaw: '1000000',
          }),
        ]),
      ).not.toThrow();
    });
  });

  describe('submitServerSnapTransaction', () => {
    const TRANSACTION = { id: 'tx-1' } as TransactionMeta;

    it('signs the server-built transaction once, records the source hash and waits for confirmation', async () => {
      signAndSendSnapTransactionMock.mockResolvedValue('signature');
      waitForSnapTransactionConfirmedMock.mockResolvedValue(true);

      await submitServerSnapTransaction(getQuote(), messenger, TRANSACTION);

      expect(signAndSendSnapTransactionMock).toHaveBeenCalledTimes(1);
      expect(signAndSendSnapTransactionMock).toHaveBeenCalledWith(
        messenger,
        SOURCE,
        'base64',
      );
      expect(waitForSnapTransactionConfirmedMock).toHaveBeenCalledWith({
        messenger,
        source: SOURCE,
        transactionId: 'signature',
      });

      const transactionMeta = {} as TransactionMeta;
      updateTransactionMock.mock.calls[0][1](transactionMeta);

      expect(transactionMeta.metamaskPay?.sourceHash).toBe('signature');
    });

    it('defers to the server status if the transaction is not reported in time', async () => {
      signAndSendSnapTransactionMock.mockResolvedValue('signature');
      waitForSnapTransactionConfirmedMock.mockResolvedValue(false);

      expect(
        await submitServerSnapTransaction(getQuote(), messenger, TRANSACTION),
      ).toBeUndefined();
    });

    it('throws if the transaction failed', async () => {
      signAndSendSnapTransactionMock.mockResolvedValue('signature');
      waitForSnapTransactionConfirmedMock.mockRejectedValue(
        new Error('Snap transaction failed'),
      );

      await expect(
        submitServerSnapTransaction(getQuote(), messenger, TRANSACTION),
      ).rejects.toThrow('Snap transaction failed');
    });
  });
});
