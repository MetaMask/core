/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { BigNumber } from 'bignumber.js';

import type { DeepPartial } from '../types.js';
import type { QuoteResponse } from '../validators/quote-response.js';
import { assetIdsMatch } from './assets.js';

/**
 * Creates a BigNumber from a value that may not be a valid number, such as an
 * amount returned by the bridge API. Returns NaN for invalid input instead of
 * throwing, which keeps the behavior consistent across bignumber.js versions
 * (v9 returns NaN, newer versions throw).
 *
 * @param value - The value to parse.
 * @param base - The base of the value. When omitted, the value is parsed as a
 * decimal number (or a prefixed hex, octal or binary string).
 * @returns The parsed BigNumber, or a NaN BigNumber if the value is invalid.
 */
export const parseBigNumber = (
  value: string | number | BigNumber,
  base?: number,
): BigNumber => {
  try {
    return base === undefined
      ? new BigNumber(value)
      : new BigNumber(value.toString(), base);
  } catch {
    return new BigNumber(NaN);
  }
};

/**
 * Matches a `0x` or `0X` prefix (after an optional minus sign) followed by at
 * least one character, the same pattern bignumber.js v9 strips for base 16.
 */
const HEX_PREFIX_REGEX = /^(-?)0x(?=\w[\w.]*$)/iu;

/**
 * Parses a value in the given base the same way as `new BigNumber(value, base)`
 * in bignumber.js v9, which accepted non-string values, accepted a `0x` prefix
 * for base 16 and, for base 10, rounded the result to `DECIMAL_PLACES`.
 *
 * @param value - The value to parse.
 * @param base - The base of the value.
 * @returns The parsed BigNumber.
 */
const parseInBase = (value: string | BigNumber, base: number): BigNumber => {
  if (base === 10) {
    return parseBigNumber(value).decimalPlaces(
      BigNumber.config().DECIMAL_PLACES as number,
    );
  }
  if (base === 16 && typeof value === 'string') {
    return parseBigNumber(value.replace(HEX_PREFIX_REGEX, '$1'), base);
  }
  return parseBigNumber(value, base);
};

/**
 * 1500000 -> 1.5
 *
 * @param value - The value to convert to token amount
 * @param decimals - The number of decimals to convert to
 * @param base - The base of the number system to use
 * @returns The token amount in string format
 */
export const calcNormalizedTokenAmount = (
  value: string | BigNumber | undefined | null,
  decimals: number | undefined,
  base: number = 10,
) => {
  if (value === undefined || decimals === undefined || value === null) {
    return;
  }
  const divisor = new BigNumber(base).pow(decimals ?? 0);
  return parseInBase(value, base).div(divisor).toFixed();
};

/**
 * 1.5 -> 1500000
 *
 * @param value - The amount to convert to token value
 * @param decimals - The number of decimals to convert to
 * @param base - The base of the number system to use
 * @returns The token value in string format
 */
export const calcAtomicTokenAmount = (
  value: string | BigNumber | undefined | null,
  decimals: number | undefined,
  base: number = 10,
) => {
  if (value === undefined || decimals === undefined || value === null) {
    return;
  }
  const divisor = new BigNumber(base).pow(decimals);
  return parseInBase(value, base).times(divisor).toFixed();
};

/**
 * @deprecated No longer used
 * @param estimatedProcessingTimeInSeconds - The estimated processing time in seconds
 * @returns The estimated processing time in minutes
 */
export const formatEtaInMinutes = (
  estimatedProcessingTimeInSeconds: number,
) => {
  if (estimatedProcessingTimeInSeconds < 60) {
    return `< 1`;
  }
  return (estimatedProcessingTimeInSeconds / 60).toFixed();
};

/**
 * Keys that require the asset to be the same for all fees
 */
const AMOUNT_KEYS = [
  'amount' as const,
  'normalizedAmount' as const,
  'minAmount' as const,
  'minAmountNormalized' as const,
];

/**
 * Keys that can be aggregated across all fees
 */
const FIAT_OR_USD_KEYS = [
  'valueInCurrency' as const,
  'usd' as const,
  'minAmountValueInCurrency' as const,
  'minAmountUsd' as const,
];

const KEYS = [...AMOUNT_KEYS, ...FIAT_OR_USD_KEYS];

/**
 * Groups amounts by matching assetId and sums amount and fiat keys within each group.
 *
 * @param maybeFees - The list of fees to aggregate
 * @returns One dest object per unique asset, or undefined if no fees are provided
 */
export const sumAmountsByAssetId = (
  ...maybeFees: (
    | (DeepPartial<QuoteResponse['quote']['dest']> | undefined | null)[]
    | undefined
  )[]
): DeepPartial<QuoteResponse['quote']['dest']>[] => {
  const fees = maybeFees
    .flat()
    .flat()
    .filter(
      (value): value is Partial<QuoteResponse['quote']['dest']> =>
        value !== undefined && value !== null,
    );

  if (fees.length === 0) {
    return [];
  }

  return fees.reduce<DeepPartial<QuoteResponse['quote']['dest']>[]>(
    (acc, fee) => {
      const feeIndex = acc.findIndex(({ asset }) =>
        assetIdsMatch(asset?.assetId, fee.asset?.assetId),
      );

      if (feeIndex === -1) {
        return [...acc, { ...fee }];
      }

      const aggregatedFees = { ...acc[feeIndex] };
      KEYS.forEach((key) => {
        const value = fee[key];
        if (value) {
          aggregatedFees[key] = parseBigNumber(aggregatedFees[key] ?? 0)
            .plus(parseBigNumber(value))
            .toFixed();
        }
      });

      return [
        ...acc.slice(0, feeIndex),
        aggregatedFees,
        ...acc.slice(feeIndex + 1),
      ];
    },
    [],
  );
};

/**
 * Aggregates a list of amounts into a single fee object. If fees have different assets,
 * the returned object will only aggregate the usd and valueInCurrency values.
 *
 * @param maybeFees - The list of fees to aggregate
 * @returns The aggregated fee object, or null if no fees are provided
 */
export const sumAmounts = (
  ...maybeFees: (
    | (DeepPartial<QuoteResponse['quote']['dest']> | undefined | null)[]
    | undefined
  )[]
): DeepPartial<QuoteResponse['quote']['dest']> | undefined => {
  const fees = maybeFees
    .flat()
    .flat()
    .filter(
      (value): value is Partial<QuoteResponse['quote']['dest']> =>
        value !== undefined && value !== null,
    );

  if (!fees || fees.length === 0) {
    return undefined;
  }

  /**
   * Fees and prices can be denominated in different assets, so we need to check if all fees have the same units
   */
  const isSameAssetForAllFees = fees.reduce(
    (acc, fee) =>
      acc && assetIdsMatch(fee.asset?.assetId, fees[0]?.asset?.assetId),
    true,
  );

  return fees.reduce((acc, fee) => {
    const newAcc = { ...acc };
    if (isSameAssetForAllFees && fee.asset) {
      newAcc.asset = fee.asset;
    }

    AMOUNT_KEYS.forEach((key) => {
      const value = fee[key];
      if (value && isSameAssetForAllFees) {
        newAcc[key] = new BigNumber(acc[key] ?? 0)
          .plus(parseBigNumber(value))
          .toFixed();
      }
    });

    FIAT_OR_USD_KEYS.forEach((key) => {
      const value = fee[key];
      if (value) {
        newAcc[key] = new BigNumber(acc[key] ?? 0)
          .plus(parseBigNumber(value))
          .toFixed();
      }
    });

    return newAcc;
  }, {});
};
