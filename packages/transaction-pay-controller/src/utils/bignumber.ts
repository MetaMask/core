import { BigNumber } from 'bignumber.js';

/**
 * Parse a value that may not be a valid number into a BigNumber.
 *
 * Returns a NaN BigNumber instead of throwing when the value cannot be parsed,
 * so callers can keep checking the result with `isNaN()` or `isFinite()`.
 *
 * @param value - Value to parse.
 * @returns The parsed BigNumber, or a NaN BigNumber if the value is invalid.
 */
export function parseBigNumber(value: unknown): BigNumber {
  try {
    return new BigNumber(value as BigNumber.Value);
  } catch {
    return new BigNumber(NaN);
  }
}
