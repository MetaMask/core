import { BigNumber } from 'bignumber.js';
import { describe, expect, it } from 'vitest';

import { parseBigNumber } from '../../../src/internal/parseBigNumber.js';

describe('parseBigNumber', () => {
  it.each([
    ['12.5', '12.5'],
    [' 12 ', '12'],
    [-3, '-3'],
    ['1e5', '100000'],
    [new BigNumber('0.1'), '0.1'],
  ])('parses %p', (value, expected) => {
    expect(parseBigNumber(value).toFixed()).toBe(expected);
  });

  it.each(['abc', '', '--', '1.2.3', undefined, null, {}, Number.NaN, 'NaN'])(
    'gives NaN for %p',
    (value) => {
      expect(parseBigNumber(value).isNaN()).toBe(true);
    },
  );

  it('gives NaN when the constructor throws', () => {
    const value = {
      toString(): string {
        throw new Error('Not convertible');
      },
    };

    expect(parseBigNumber(value).isNaN()).toBe(true);
  });
});
