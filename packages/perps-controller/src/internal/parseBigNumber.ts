import { BigNumber } from 'bignumber.js';

/**
 * Parse a value that may be missing or not numeric, such as a venue or state
 * field, into a `BigNumber`. Invalid input gives `NaN` instead of throwing, so
 * the caller's `isFinite()` / `isNaN()` checks decide what to do with it.
 * Internal: not exported from the package.
 *
 * @param value - The value to parse.
 * @returns The parsed value, or `NaN` when `value` is not a number.
 */
export function parseBigNumber(value: unknown): BigNumber {
  try {
    return new BigNumber(value as BigNumber.Value);
  } catch {
    return new BigNumber(Number.NaN);
  }
}
