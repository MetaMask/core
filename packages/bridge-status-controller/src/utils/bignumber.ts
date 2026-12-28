import { BigNumber } from 'bignumber.js';

/**
 * Creates a BigNumber from a value that may not be a valid number, such as
 * an amount returned by the bridge API. Returns `NaN` instead of throwing
 * when the value cannot be parsed.
 *
 * @param value - The value to parse.
 * @returns The parsed BigNumber, or a `NaN` BigNumber if parsing fails.
 */
export const parseBigNumber = (value: BigNumber.Value): BigNumber => {
  try {
    return new BigNumber(value);
  } catch {
    return new BigNumber(NaN);
  }
};
