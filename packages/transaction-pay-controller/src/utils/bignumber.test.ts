import { BigNumber } from 'bignumber.js';
import { afterEach, describe, expect, it } from 'vitest';

import { parseBigNumber } from './bignumber.js';

describe('Bignumber Utils', () => {
  describe('parseBigNumber', () => {
    afterEach(() => {
      BigNumber.DEBUG = false;
    });

    it.each([
      ['123', '123'],
      ['0x1a', '26'],
      [42, '42'],
      ['1.5', '1.5'],
    ])('parses %s', (value, expected) => {
      expect(parseBigNumber(value).toString(10)).toBe(expected);
    });

    it.each(['abc', '', '0x', undefined, null])(
      'returns NaN for invalid value %s',
      (value) => {
        expect(parseBigNumber(value).isNaN()).toBe(true);
      },
    );

    it('returns NaN if the constructor throws', () => {
      BigNumber.DEBUG = true;

      expect(parseBigNumber('abc').isNaN()).toBe(true);
    });
  });
});
