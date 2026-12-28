import { describe, expect, it } from 'vitest';

import { parseBigNumber } from './bignumber.js';

describe('Bignumber Utils', () => {
  describe('parseBigNumber', () => {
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
      const value = {
        toString(): string {
          throw new Error('Cannot convert');
        },
      };

      expect(parseBigNumber(value).isNaN()).toBe(true);
    });
  });
});
