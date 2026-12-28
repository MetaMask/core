import { BigNumber } from 'bignumber.js';

type FormatOptions = {
  decimalPlaces?: number;
  shouldEllipse?: boolean;
};
const defaultFormatOptions = {
  decimalPlaces: 4,
};

/**
 * Creates a BigNumber from a value, returning NaN instead of throwing when the
 * value is not a valid number.
 *
 * @param value - The value to parse.
 * @returns The parsed BigNumber, or a NaN BigNumber if the value is invalid.
 */
function parseBigNumber(value: string): BigNumber {
  try {
    return new BigNumber(value);
  } catch {
    return new BigNumber(NaN);
  }
}

/**
 * Calculates the token amount based on the given value and decimals.
 *
 * @param value - The value to calculate the token amount from.
 * @param decimals - The number of decimals to use for the calculation.
 * @returns The calculated token amount.
 */
export function calcTokenAmount(value: string, decimals: number): BigNumber {
  const multiplier = Math.pow(10, Number(decimals || 0));
  return parseBigNumber(String(value)).div(multiplier);
}

/**
 * Calculates the number of leading zeros in the fractional part of a number.
 *
 * This function converts a number or a string representation of a number into
 * its decimal form and then counts the number of leading zeros present in the
 * fractional part of the number. This is useful for determining the precision
 * of very small numbers.
 *
 * @param numericValue - The number to analyze, which can be in the form
 * of a number or a string.
 * @returns The count of leading zeros in the fractional part of the number.
 */
export const getLeadingZeroCount = (numericValue: number | string): number => {
  const numToString = new BigNumber(numericValue).toString(10);
  const fractionalPart = numToString.split('.')[1] ?? '';
  return fractionalPart.match(/^0*/u)?.[0]?.length ?? 0;
};

/**
 * This formats a number using Intl
 * It abbreviates large numbers (using K, M, B, T)
 * And abbreviates small numbers in 2 ways:
 * - Will format to the given number of decimal places
 * - Will format up to 4 decimal places
 * - Will ellipse the number if longer than given decimal places
 *
 * @param numericAmount - The number to format
 * @param opts - The options to use when formatting
 * @returns The formatted number
 */
export const formatAmount = (
  numericAmount: number,
  opts?: FormatOptions,
): string => {
  // create options with defaults
  const options = { ...defaultFormatOptions, ...opts };

  const leadingZeros = getLeadingZeroCount(numericAmount);
  const isDecimal = numericAmount.toString().includes('.') || leadingZeros > 0;
  const isLargeNumber = numericAmount > 999;

  const handleShouldEllipse = (decimalPlaces: number): boolean =>
    Boolean(options?.shouldEllipse) && leadingZeros >= decimalPlaces;

  if (isLargeNumber) {
    return Intl.NumberFormat('en-US', {
      notation: 'compact',
      compactDisplay: 'short',
      maximumFractionDigits: 2,
    }).format(numericAmount);
  }

  if (isDecimal) {
    const ellipse = handleShouldEllipse(options.decimalPlaces);
    const formattedValue = Intl.NumberFormat('en-US', {
      minimumFractionDigits: ellipse ? options.decimalPlaces : undefined,
      maximumFractionDigits: options.decimalPlaces,
    }).format(numericAmount);

    return ellipse ? `${formattedValue}...` : formattedValue;
  }

  // Default to showing the raw amount
  return numericAmount.toString();
};

export const getAmount = (
  amount: string,
  decimals: string,
  options?: FormatOptions,
): string => {
  if (!amount || !decimals) {
    return '';
  }

  const numericAmount = calcTokenAmount(
    amount,
    parseFloat(decimals),
  ).toNumber();

  return formatAmount(numericAmount, options);
};
