import { BigNumber } from 'bignumber.js';
import { describe, expect, it } from 'vitest';

import { parseBigNumber } from './bignumber.js';

describe('parseBigNumber', () => {
  it.each([
    ['1000', '1000'],
    ['0x1a', '26'],
    [123, '123'],
    [new BigNumber('1.5'), '1.5'],
  ])('parses %p', (value, expected) => {
    expect(parseBigNumber(value).toString(10)).toBe(expected);
  });

  it.each(['abc', '', '500000000000000000s'])(
    'returns NaN for the invalid value %p',
    (value) => {
      expect(parseBigNumber(value).isNaN()).toBe(true);
    },
  );

  it('returns NaN when the BigNumber constructor throws', () => {
    // bignumber.js v9 returns NaN for invalid input; newer versions throw.
    // Force a throw so the fallback is covered on every version.
    const value = {
      toString: () => {
        throw new Error('boom');
      },
    } as unknown as string;

    expect(parseBigNumber(value).isNaN()).toBe(true);
  });
});
