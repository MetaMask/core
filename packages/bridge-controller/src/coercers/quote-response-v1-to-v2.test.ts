import { KnownCaipNamespace } from '@metamask/utils';
import { describe, expect, it } from 'vitest';

import { mockBridgeQuotesErc20Erc20V2Migration } from '../../tests/mock-quotes-erc20-erc20-migration-v2.js';
import { mockBridgeQuotesErc20Erc20V1 } from '../../tests/mock-quotes-erc20-erc20.js';
import { getSentAmountFeeCases } from '../../tests/mock-quotes-sent-amount-fees.js';
import { mergeQuoteMetadata } from '../utils/quote-metadata/merge.js';
import { toQuoteMetadataV1 } from '../utils/quote-metadata/to-quote-metadata-v1.js';
import type { QuoteMetadata } from '../utils/quote-metadata/types.js';
import { toQuoteResponseV2 } from './quote-response-v1-to-v2.js';

const TEST_METADATA: QuoteMetadata = {
  sentAmount: {
    amount: '14',
    usd: undefined,
    valueInCurrency: undefined,
  },
  toTokenAmount: {
    amount: '13.98428',
    usd: undefined,
    valueInCurrency: undefined,
  },
  minToTokenAmount: {
    amount: '13.7',
    usd: undefined,
    valueInCurrency: undefined,
  },
  relayerFee: {
    amount: '0.00001',
    usd: undefined,
    valueInCurrency: undefined,
  },
  totalNetworkFee: {
    amount: '0.001',
    usd: undefined,
    valueInCurrency: undefined,
  },
  gasFee: {
    total: { amount: '0.00099', usd: undefined, valueInCurrency: undefined },
  },
  swapRate: '0.99887714285714285714',
  priceImpact: {
    usd: '1.5',
    valueInCurrency: '1.5',
  },
};

const quoteResponseV1WithMetadata = {
  ...mockBridgeQuotesErc20Erc20V1[0],
  ...TEST_METADATA,
};

describe('quote-response-v2 migration', () => {
  describe('toQuoteResponseV2', () => {
    it('should return a validation error for an invalid quote response', () => {
      const quoteResponse = {
        quote: {
          requestId: '123',
        },
      };

      expect(() =>
        toQuoteResponseV2(quoteResponse),
      ).toThrowErrorMatchingInlineSnapshot(
        `[StructError: At path: quote.src -- Expected an object, but received: undefined]`,
      );
    });

    it('should return QuoteResponse with no normalized amounts and no metadata (V1 input)', () => {
      const quoteResponseV2 = toQuoteResponseV2(quoteResponseV1WithMetadata);

      const expectedQuoteResponseV2 = mockBridgeQuotesErc20Erc20V2Migration[0];
      delete expectedQuoteResponseV2.quote.feeData.network;
      expect(
        quoteResponseV2.quote.feeData?.network?.[0]?.amount,
      ).toBeUndefined();

      expect(quoteResponseV2).toStrictEqual({
        ...expectedQuoteResponseV2,
        ...TEST_METADATA,
        namespace: KnownCaipNamespace.Eip155,
        chainId: 'eip155:10',
        isCoercedToV2: true,
      });

      const extractedMetadata = toQuoteMetadataV1(quoteResponseV2);
      expect(extractedMetadata).toStrictEqual(TEST_METADATA);
    });

    it('should return QuoteResponse with no normalized amounts and preserve metadata (V1 input)', () => {
      const quoteResponseV2 = mergeQuoteMetadata(
        toQuoteResponseV2(quoteResponseV1WithMetadata),
        TEST_METADATA,
      );
      const expectedQuoteResponseV2 = mergeQuoteMetadata(
        mockBridgeQuotesErc20Erc20V2Migration[0],
        TEST_METADATA,
      );

      expect(expectedQuoteResponseV2.quote.feeData).toMatchInlineSnapshot(`
        {
          "metabridge": [
            {
              "amount": "0",
              "asset": {
                "assetId": "eip155:10/erc20:0x0b2c639c533813f4aa9d7837caf62653d097ff85",
                "decimals": 6,
                "name": "USD Coin",
                "symbol": "USDC",
              },
            },
          ],
          "network": [
            {
              "amount": "990000000000000",
              "asset": {
                "assetId": "eip155:10/slip44:60",
                "decimals": 18,
                "name": "Ether",
                "symbol": "ETH",
              },
              "normalizedAmount": "0.00099",
              "usd": undefined,
              "valueInCurrency": undefined,
            },
          ],
          "relayer": [
            {
              "amount": "10000000000000",
              "asset": {
                "assetId": "eip155:10/slip44:60",
                "decimals": 18,
                "name": "Ether",
                "symbol": "ETH",
              },
              "normalizedAmount": "0.00001",
              "usd": undefined,
              "valueInCurrency": undefined,
            },
          ],
          "txFee": undefined,
        }
      `);

      const extractedMetadata = toQuoteMetadataV1(quoteResponseV2);
      expect(quoteResponseV2).toStrictEqual({
        ...expectedQuoteResponseV2,
        ...TEST_METADATA,
        namespace: KnownCaipNamespace.Eip155,
        chainId: 'eip155:10',
        isCoercedToV2: true,
      });
      expect(extractedMetadata).toStrictEqual(TEST_METADATA);
    });

    it('should return QuoteResponse and preserve metadata (V2 input)', () => {
      const quoteResponse = {
        ...mockBridgeQuotesErc20Erc20V2Migration[0],
        ...TEST_METADATA,
      };
      const quoteResponseV2 = toQuoteResponseV2(quoteResponse);
      expect(quoteResponseV2).toStrictEqual({
        ...quoteResponse,
        namespace: KnownCaipNamespace.Eip155,
        chainId: 'eip155:10',
        isCoercedToV2: false,
      });
      expect(toQuoteMetadataV1(quoteResponseV2)).toStrictEqual(TEST_METADATA);
    });

    it('should throw an error for a null input', () => {
      expect(() => toQuoteResponseV2(null)).toThrow(
        'Expected an object, but received: null',
      );
    });

    describe('source amount fee placement', () => {
      const cases = getSentAmountFeeCases();

      it.each(cases.conventional)(
        'adds each fee charged in the source asset to the committed amount exactly once for conventional quotes: $name',
        ({ quoteResponse, expectedAtomicAmount }) => {
          expect(toQuoteResponseV2(quoteResponse).quote.src.amount).toBe(
            expectedAtomicAmount.toFixed(),
          );
        },
      );

      it.each(cases.chargedInOtherAssets)(
        'does not add fees charged in the destination asset or a third asset: $name',
        ({ quoteResponse, expectedAtomicAmount }) => {
          expect(toQuoteResponseV2(quoteResponse).quote.src.amount).toBe(
            expectedAtomicAmount.toFixed(),
          );
        },
      );

      it.each(cases.chargedInDifferentLetterCase)(
        'matches the fee asset to the source asset regardless of address letter case: $name',
        ({ quoteResponse, expectedAtomicAmount }) => {
          expect(toQuoteResponseV2(quoteResponse).quote.src.amount).toBe(
            expectedAtomicAmount.toFixed(),
          );
        },
      );

      it.each(cases.intent)(
        'keeps the committed amount unchanged for intent quotes whatever asset the fees are charged in: $name',
        ({ quoteResponse, expectedAtomicAmount }) => {
          expect(toQuoteResponseV2(quoteResponse).quote.src.amount).toBe(
            expectedAtomicAmount.toFixed(),
          );
        },
      );
    });
  });
});
