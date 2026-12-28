import { BigNumber as BigNumberJS } from 'bignumber.js';

/**
 * Parse a value into a BigNumber, returning a NaN BigNumber when the value
 * cannot be parsed.
 *
 * bignumber.js v9 returns NaN for invalid input (e.g. `'abc'`, `''`), while
 * later versions throw. Use this for values from external sources (state,
 * RPC, APIs) so callers can keep checking `isNaN()` / `isFinite()`.
 *
 * @param value - The value to parse.
 * @returns The parsed BigNumber, or a NaN BigNumber if the value is invalid.
 */
export function parseBigNumber(value: BigNumberJS.Value): BigNumberJS {
  try {
    return new BigNumberJS(value);
  } catch {
    return new BigNumberJS(NaN);
  }
}
