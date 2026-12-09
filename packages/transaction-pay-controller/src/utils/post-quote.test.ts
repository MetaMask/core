import type { CaipAssetType, Hex } from '@metamask/utils';
import { describe, expect, it, vi } from 'vitest';

import type { TransactionPayQuote } from '../types.js';
import { reservePostQuoteGas } from './post-quote.js';

const FROM_MOCK = '0x1111111111111111111111111111111111111111' as Hex;
const TOKEN_MOCK = '0x3333333333333333333333333333333333333333' as Hex;

const SOURCE_ASSET_ID_MOCK = `eip155:137/erc20:${TOKEN_MOCK}` as const;

describe('post-quote', () => {
  describe('reservePostQuoteGas', () => {
    function buildQuote({
      isSourceGasFeeToken = true,
      sourceNetworkMaxRaw = '100',
    }: {
      isSourceGasFeeToken?: boolean;
      sourceNetworkMaxRaw?: string;
    } = {}): TransactionPayQuote<string> {
      return {
        fees: {
          isSourceGasFeeToken,
          sourceNetwork: { max: { raw: sourceNetworkMaxRaw } },
        },
        original: 'phase1',
        request: { from: FROM_MOCK },
      } as TransactionPayQuote<string>;
    }

    function reserve({
      isPostQuote = true,
      quote,
      requote,
      sourceAssetId = SOURCE_ASSET_ID_MOCK,
      sourceBalanceRaw = '1000',
    }: {
      isPostQuote?: boolean;
      quote: TransactionPayQuote<string>;
      requote: (
        sourceAmountRaw: string,
      ) => Promise<TransactionPayQuote<string>>;
      sourceAssetId?: CaipAssetType;
      sourceBalanceRaw?: string;
    }): Promise<TransactionPayQuote<string>> {
      return reservePostQuoteGas({
        isPostQuote,
        quote,
        requote,
        sourceAmountRaw: '1000',
        sourceAssetId,
        sourceBalanceRaw,
      });
    }

    it('returns the quote when not post-quote', async () => {
      const quote = buildQuote();
      const requote = vi.fn();

      expect(await reserve({ isPostQuote: false, quote, requote })).toBe(quote);
      expect(requote).not.toHaveBeenCalled();
    });

    it('returns the quote when gas is paid in native tokens from a non-native source', async () => {
      const quote = buildQuote({ isSourceGasFeeToken: false });
      const requote = vi.fn();

      expect(await reserve({ quote, requote })).toBe(quote);
      expect(requote).not.toHaveBeenCalled();
    });

    it('returns the quote when the source is not an EVM asset', async () => {
      const quote = buildQuote({ isSourceGasFeeToken: false });
      const requote = vi.fn();

      expect(
        await reserve({
          quote,
          requote,
          sourceAssetId: 'lighter:mainnet/perps:usdc',
        }),
      ).toBe(quote);
      expect(requote).not.toHaveBeenCalled();
    });

    it('requotes with the buffered gas cost subtracted when gas is paid with the source token', async () => {
      const quote = buildQuote();
      const adjustedQuote = buildQuote();
      const requote = vi.fn().mockResolvedValue(adjustedQuote);

      expect(await reserve({ quote, requote })).toBe(adjustedQuote);
      expect(requote).toHaveBeenCalledWith('890');
    });

    it.each([
      ['the chain native token', '0x0000000000000000000000000000000000001010'],
      ['the zero address', '0x0000000000000000000000000000000000000000'],
    ])('requotes when the source is %s', async (_title, sourceTokenAddress) => {
      const quote = buildQuote({ isSourceGasFeeToken: false });
      const requote = vi.fn().mockResolvedValue(quote);

      await reserve({
        quote,
        requote,
        sourceAssetId: `eip155:137/erc20:${sourceTokenAddress}`,
      });

      expect(requote).toHaveBeenCalledTimes(1);
    });

    it('returns the quote when the existing balance already covers gas', async () => {
      const quote = buildQuote();
      const requote = vi.fn();

      expect(await reserve({ quote, requote, sourceBalanceRaw: '1110' })).toBe(
        quote,
      );
      expect(requote).not.toHaveBeenCalled();
    });

    it('returns the quote when gas exceeds the source amount', async () => {
      const quote = buildQuote({ sourceNetworkMaxRaw: '1000' });
      const requote = vi.fn();

      expect(await reserve({ quote, requote })).toBe(quote);
      expect(requote).not.toHaveBeenCalled();
    });

    it('returns the quote when the requote loses gas fee token eligibility', async () => {
      const quote = buildQuote();
      const requote = vi
        .fn()
        .mockResolvedValue(buildQuote({ isSourceGasFeeToken: false }));

      expect(await reserve({ quote, requote })).toBe(quote);
    });

    it('returns the quote when the requote fails', async () => {
      const quote = buildQuote();
      const requote = vi.fn().mockRejectedValue(new Error('requote failed'));

      expect(await reserve({ quote, requote })).toBe(quote);
    });
  });
});
