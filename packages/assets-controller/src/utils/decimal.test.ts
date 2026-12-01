import { describe, expect, it } from 'vitest';

import {
  addDecimal,
  formatDecimal,
  parseDecimal,
  setDecimalPlaces,
  shiftDecimal,
} from './decimal.js';

describe('decimal', () => {
  describe('parseDecimal', () => {
    it.each([
      ['0', { units: 0n, scale: 0 }],
      ['1', { units: 1n, scale: 0 }],
      ['-1', { units: -1n, scale: 0 }],
      ['+7', { units: 7n, scale: 0 }],
      ['1.5', { units: 15n, scale: 1 }],
      ['.5', { units: 5n, scale: 1 }],
      ['1.', { units: 1n, scale: 0 }],
      ['0.000000000000000001', { units: 1n, scale: 18 }],
      ['1e-18', { units: 1n, scale: 18 }],
      ['2.5E2', { units: 250n, scale: 0 }],
      ['1E+5', { units: 100000n, scale: 0 }],
      ['-1e-10', { units: -1n, scale: 10 }],
      ['0x1f', { units: 31n, scale: 0 }],
    ])('parses %s', (input, expected) => {
      expect(parseDecimal(input)).toStrictEqual(expected);
    });

    it.each(['', '.', '-', 'abc', 'NaN', 'Infinity', '1.2.3', ' 1', '1e'])(
      'returns undefined for %j',
      (input) => {
        expect(parseDecimal(input)).toBeUndefined();
      },
    );

    it('returns undefined for exponents beyond the supported range', () => {
      expect(parseDecimal('1e100000')).toBeUndefined();
    });
  });

  describe('formatDecimal', () => {
    it.each([
      [{ units: 0n, scale: 0 }, '0'],
      [{ units: 1n, scale: 18 }, '0.000000000000000001'],
      [{ units: 15n, scale: 1 }, '1.5'],
      [{ units: 1000n, scale: 3 }, '1'],
      [{ units: 1005n, scale: 3 }, '1.005'],
      [{ units: -1n, scale: 10 }, '-0.0000000001'],
      [{ units: 0n, scale: 5 }, '0'],
      [{ units: 100n, scale: 0 }, '100'],
    ])('formats case %# as %s', (value, expected) => {
      expect(formatDecimal(value)).toBe(expected);
    });

    it('never prints negative zero', () => {
      expect(formatDecimal({ units: -0n, scale: 2 })).toBe('0');
    });
  });

  describe('shiftDecimal', () => {
    it('divides by a power of ten when places is negative', () => {
      expect(shiftDecimal({ units: 1500n, scale: 0 }, -3)).toStrictEqual({
        units: 1500n,
        scale: 3,
      });
    });

    it('multiplies by a power of ten when places is positive', () => {
      expect(shiftDecimal({ units: 15n, scale: 1 }, 3)).toStrictEqual({
        units: 1500n,
        scale: 0,
      });
    });

    it('returns undefined for non-integer or out-of-range places', () => {
      expect(shiftDecimal({ units: 1n, scale: 0 }, 1.5)).toBeUndefined();
      expect(shiftDecimal({ units: 1n, scale: 0 }, Infinity)).toBeUndefined();
      expect(shiftDecimal({ units: 1n, scale: 0 }, -1001)).toBeUndefined();
    });
  });

  describe('addDecimal', () => {
    it('adds decimals with different scales exactly', () => {
      const sum = addDecimal(
        { units: 15n, scale: 1 },
        { units: 1n, scale: 18 },
      );
      expect(formatDecimal(sum)).toBe('1.500000000000000001');
    });

    it('adds decimals with the same scale', () => {
      const sum = addDecimal(
        { units: 15n, scale: 1 },
        { units: 25n, scale: 1 },
      );
      expect(formatDecimal(sum)).toBe('4');
    });

    it('keeps precision that floats would lose', () => {
      const sum = addDecimal({ units: 1n, scale: 0 }, { units: 1n, scale: 17 });
      expect(formatDecimal(sum)).toBe('1.00000000000000001');
    });
  });

  describe('setDecimalPlaces', () => {
    it('truncates toward zero when rounding is "down"', () => {
      expect(
        formatDecimal(setDecimalPlaces({ units: 12345n, scale: 4 }, 2, 'down')),
      ).toBe('1.23');
      expect(
        formatDecimal(
          setDecimalPlaces({ units: -12345n, scale: 4 }, 2, 'down'),
        ),
      ).toBe('-1.23');
    });

    it('rounds ties away from zero when rounding is "half-up"', () => {
      expect(
        formatDecimal(
          setDecimalPlaces({ units: 125n, scale: 2 }, 1, 'half-up'),
        ),
      ).toBe('1.3');
      expect(
        formatDecimal(
          setDecimalPlaces({ units: -125n, scale: 2 }, 1, 'half-up'),
        ),
      ).toBe('-1.3');
      expect(
        formatDecimal(
          setDecimalPlaces({ units: 124n, scale: 2 }, 1, 'half-up'),
        ),
      ).toBe('1.2');
    });

    it('returns the value unchanged when it already has fewer places', () => {
      const value = { units: 15n, scale: 1 };
      expect(setDecimalPlaces(value, 18, 'down')).toBe(value);
    });
  });
});
