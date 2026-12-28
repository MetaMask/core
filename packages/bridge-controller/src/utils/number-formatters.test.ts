import type { CaipAssetType } from '@metamask/utils';
import { BigNumber } from 'bignumber.js';
import { describe, expect, it } from 'vitest';

import type { DeepPartial } from '../types.js';
import type { AmountsAndAsset } from '../validators/amount-and-asset.js';
import {
  calcAtomicTokenAmount,
  calcNormalizedTokenAmount,
  parseBigNumber,
  sumAmounts,
  sumAmountsByAssetId,
} from './number-formatters.js';

const ETH = 'eip155:1/slip44:60' as CaipAssetType;
const USDC =
  'eip155:1/erc20:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48' as CaipAssetType;
const USDC_MIXED_CASE =
  'eip155:1/erc20:0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48' as CaipAssetType;

const dest = ({
  assetId,
  amount,
  normalizedAmount,
  minAmount,
  minAmountNormalized,
  valueInCurrency,
  usd,
  minAmountValueInCurrency,
  minAmountUsd,
}: {
  assetId?: CaipAssetType;
  amount?: string;
  normalizedAmount?: string;
  minAmount?: string;
  minAmountNormalized?: string;
  valueInCurrency?: string;
  usd?: string;
  minAmountValueInCurrency?: string;
  minAmountUsd?: string;
}): DeepPartial<AmountsAndAsset> => ({
  ...(assetId && { asset: { assetId } }),
  ...(amount && { amount }),
  ...(normalizedAmount && { normalizedAmount }),
  ...(minAmount && { minAmount }),
  ...(minAmountNormalized && { minAmountNormalized }),
  ...(valueInCurrency && { valueInCurrency }),
  ...(usd && { usd }),
  ...(minAmountValueInCurrency && { minAmountValueInCurrency }),
  ...(minAmountUsd && { minAmountUsd }),
});

describe('parseBigNumber', () => {
  it('parses valid values', () => {
    expect(parseBigNumber('1.5').toFixed()).toBe('1.5');
    expect(parseBigNumber(2).toFixed()).toBe('2');
    expect(parseBigNumber('0x1a').toFixed()).toBe('26');
    expect(parseBigNumber(new BigNumber('3')).toFixed()).toBe('3');
  });

  it('parses values in the given base', () => {
    expect(parseBigNumber('ff', 16).toFixed()).toBe('255');
    expect(parseBigNumber(new BigNumber('11'), 2).toFixed()).toBe('3');
  });

  it.each(['abc', '', '1.2.3'])('returns NaN for invalid value %p', (value) => {
    expect(parseBigNumber(value).isNaN()).toBe(true);
  });

  it('returns NaN for a value that is invalid in the given base', () => {
    expect(parseBigNumber('xyz', 16).isNaN()).toBe(true);
  });
});

describe('calcNormalizedTokenAmount', () => {
  it('returns undefined when the value or decimals are missing', () => {
    expect(calcNormalizedTokenAmount(undefined, 18)).toBeUndefined();
    expect(calcNormalizedTokenAmount(null, 18)).toBeUndefined();
    expect(calcNormalizedTokenAmount('1', undefined)).toBeUndefined();
  });

  it('normalizes a string or BigNumber value', () => {
    expect(calcNormalizedTokenAmount('1500000', 6)).toBe('1.5');
    expect(calcNormalizedTokenAmount(new BigNumber('1500000'), 6)).toBe('1.5');
  });

  it('rounds the value to the configured decimal places', () => {
    expect(calcNormalizedTokenAmount('1.1234567890123456789012345', 0)).toBe(
      '1.1234567890123456789',
    );
  });

  it('normalizes a value in another base', () => {
    expect(calcNormalizedTokenAmount('100', 1, 16)).toBe('16');
  });

  it.each([
    ['0x1a', '26'],
    ['0X1A', '26'],
    ['1a', '26'],
    ['-0x1a', '-26'],
    ['0x1a.8', '26.5'],
    ['0x', 'NaN'],
    ['0x-1a', 'NaN'],
    ['0xzz', 'NaN'],
  ])('normalizes the hex value %p', (value, expected) => {
    expect(calcNormalizedTokenAmount(value, 0, 16)).toBe(expected);
  });

  it('returns NaN for an invalid value', () => {
    expect(calcNormalizedTokenAmount('abc', 18)).toBe('NaN');
  });
});

describe('calcAtomicTokenAmount', () => {
  it('returns undefined when the value or decimals are missing', () => {
    expect(calcAtomicTokenAmount(undefined, 18)).toBeUndefined();
    expect(calcAtomicTokenAmount('1', undefined)).toBeUndefined();
  });

  it('converts a string or BigNumber value to an atomic amount', () => {
    expect(calcAtomicTokenAmount('1.5', 6)).toBe('1500000');
    expect(calcAtomicTokenAmount(new BigNumber('1.5'), 6)).toBe('1500000');
  });

  it('returns NaN for an invalid value', () => {
    expect(calcAtomicTokenAmount('abc', 6)).toBe('NaN');
  });
});

describe('sumAmounts', () => {
  it('returns undefined when there are no fees', () => {
    expect(sumAmounts()).toBeUndefined();
    expect(sumAmounts(undefined, [])).toBeUndefined();
  });

  it('returns the fee when there is only one', () => {
    const fee = dest({
      assetId: ETH,
      amount: '100',
      usd: '4',
    });

    expect(sumAmounts([fee])).toStrictEqual(fee);
  });

  it('adds amount and fiat keys when assetIds match', () => {
    expect(
      sumAmounts(
        [
          dest({
            assetId: ETH,
            amount: '1',
            normalizedAmount: '0.1',
            minAmount: '10',
            minAmountNormalized: '1',
            valueInCurrency: '2',
            usd: '3',
            minAmountValueInCurrency: '4',
            minAmountUsd: '5',
          }),
          dest({
            assetId: ETH,
            amount: '2',
            normalizedAmount: '0.2',
            minAmount: '20',
            minAmountNormalized: '2',
            valueInCurrency: '20',
            usd: '30',
            minAmountValueInCurrency: '40',
            minAmountUsd: '50',
          }),
        ],
        [
          dest({
            assetId: ETH,
            amount: '3',
            normalizedAmount: '0.3',
            minAmount: '30',
            minAmountNormalized: '3',
            valueInCurrency: '200',
            usd: '300',
            minAmountValueInCurrency: '400',
            minAmountUsd: '500',
          }),
        ],
      ),
    ).toStrictEqual({
      asset: { assetId: ETH },
      amount: '6',
      normalizedAmount: '0.6',
      minAmount: '60',
      minAmountNormalized: '6',
      valueInCurrency: '222',
      usd: '333',
      minAmountValueInCurrency: '444',
      minAmountUsd: '555',
    });
  });

  it('adds amount keys when EVM assetIds match case-insensitively', () => {
    expect(
      sumAmounts([
        dest({ assetId: USDC, amount: '10', usd: '10' }),
        dest({ assetId: USDC_MIXED_CASE, amount: '15', usd: '15' }),
      ]),
    ).toStrictEqual({
      asset: { assetId: USDC_MIXED_CASE },
      amount: '25',
      usd: '25',
    });
  });

  it('adds only fiat keys when assetIds do not match', () => {
    expect(
      sumAmounts([
        dest({ assetId: ETH, amount: '1', usd: '10', valueInCurrency: '11' }),
        dest({ assetId: USDC, amount: '2', usd: '20', valueInCurrency: '22' }),
      ]),
    ).toStrictEqual({
      usd: '30',
      valueInCurrency: '33',
    });
  });

  it('returns NaN for an invalid fiat value', () => {
    expect(
      sumAmounts([
        dest({ assetId: ETH, usd: '1' }),
        dest({ assetId: ETH, usd: 'abc' }),
      ])?.usd,
    ).toBe('NaN');
  });

  it('skips null and undefined fees', () => {
    expect(
      sumAmounts([
        null,
        dest({ assetId: ETH, amount: '4', usd: '8' }),
        undefined,
      ]),
    ).toStrictEqual(dest({ assetId: ETH, amount: '4', usd: '8' }));
  });
});

describe('sumAmountsByAssetId', () => {
  it('returns an empty array when there are no fees', () => {
    expect(sumAmountsByAssetId()).toStrictEqual([]);
    expect(sumAmountsByAssetId(undefined, [])).toStrictEqual([]);
  });

  it('returns the fee when there is only one', () => {
    const fee = dest({
      assetId: ETH,
      amount: '100',
      usd: '4',
    });

    expect(sumAmountsByAssetId([fee])).toStrictEqual([fee]);
  });

  it('adds amount and fiat keys when assetIds match', () => {
    expect(
      sumAmountsByAssetId([
        dest({ assetId: ETH, amount: '1', usd: '3' }),
        dest({ assetId: ETH, amount: '2', usd: '30' }),
        dest({ assetId: ETH, amount: '3', usd: '300' }),
      ]),
    ).toStrictEqual([
      {
        asset: { assetId: ETH },
        amount: '6',
        usd: '333',
      },
    ]);
  });

  it('returns NaN for an invalid fiat value', () => {
    expect(
      sumAmountsByAssetId([
        dest({ assetId: ETH, usd: 'abc' }),
        dest({ assetId: ETH, usd: '1' }),
      ])[0]?.usd,
    ).toBe('NaN');
  });

  it('keeps separate entries when assetIds do not match', () => {
    expect(
      sumAmountsByAssetId([
        dest({ assetId: ETH, amount: '1', usd: '10', valueInCurrency: '11' }),
        dest({ assetId: USDC, amount: '2', usd: '20', valueInCurrency: '22' }),
      ]),
    ).toStrictEqual([
      dest({ assetId: ETH, amount: '1', usd: '10', valueInCurrency: '11' }),
      dest({ assetId: USDC, amount: '2', usd: '20', valueInCurrency: '22' }),
    ]);
  });
});
