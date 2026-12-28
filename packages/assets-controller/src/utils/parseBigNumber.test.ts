import { BigNumber as BigNumberJS } from 'bignumber.js';
import { afterEach, describe, expect, it } from 'vitest';

import { parseBigNumber } from './parseBigNumber.js';

// `DEBUG` exists at runtime in bignumber.js v9 but is missing from the v11
// typings, so access it through a local type to type-check on both.
const BigNumberWithDebug = BigNumberJS as unknown as { DEBUG?: boolean };

describe('parseBigNumber', () => {
  afterEach(() => {
    BigNumberWithDebug.DEBUG = false;
  });

  it('parses valid numeric strings', () => {
    expect(parseBigNumber('1.5').toFixed()).toBe('1.5');
    expect(parseBigNumber('1e-18').toFixed()).toBe('0.000000000000000001');
  });

  it('parses numbers and 0x-prefixed hex strings', () => {
    expect(parseBigNumber(42).toFixed()).toBe('42');
    expect(parseBigNumber('0x1a').toFixed()).toBe('26');
  });

  it('returns NaN for non-numeric input', () => {
    expect(parseBigNumber('abc').isNaN()).toBe(true);
    expect(parseBigNumber('').isNaN()).toBe(true);
  });

  it('returns NaN when the constructor throws on invalid input', () => {
    // In DEBUG mode the constructor throws on invalid input, as it always
    // does in bignumber.js v10+.
    BigNumberWithDebug.DEBUG = true;

    const result = parseBigNumber('abc');

    expect(result.isNaN()).toBe(true);
  });
});
