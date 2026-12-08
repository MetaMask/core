import { describe, expect, it } from 'vitest';

import {
  addHexPrefix,
  bigIntAbs,
  fromTokenMinimalUnit,
  isBigInt,
  safeBigIntToHex,
  safeNumberToBigInt,
  toDecimalString,
  toGwei,
  toHexadecimal,
  toTokenMinimalUnit,
} from './bigint.js';

describe('bigint utilities', () => {
  describe('bigIntAbs', () => {
    it('returns the absolute value of a bigint', () => {
      expect(bigIntAbs(0n)).toBe(0n);
      expect(bigIntAbs(42n)).toBe(42n);
      expect(bigIntAbs(-42n)).toBe(42n);
      expect(bigIntAbs(-1000000000000000000000n)).toBe(1000000000000000000000n);
    });
  });

  describe('isBigInt', () => {
    it('returns true only for bigint values', () => {
      expect(isBigInt(0n)).toBe(true);
      expect(isBigInt(123n)).toBe(true);
      expect(isBigInt(123)).toBe(false);
      expect(isBigInt('123')).toBe(false);
      expect(isBigInt(null)).toBe(false);
      expect(isBigInt(undefined)).toBe(false);
    });
  });

  describe('addHexPrefix', () => {
    it('prefixes unprefixed hex strings', () => {
      expect(addHexPrefix('1a2b')).toBe('0x1a2b');
      expect(addHexPrefix('-1a2b')).toBe('-0x1a2b');
    });

    it('leaves already 0x-prefixed strings unchanged', () => {
      expect(addHexPrefix('0x1a2b')).toBe('0x1a2b');
      expect(addHexPrefix('-0x1a2b')).toBe('-0x1a2b');
    });

    it('normalizes uppercase 0X prefixes to lowercase', () => {
      expect(addHexPrefix('0X1A2B')).toBe('0x1A2B');
      expect(addHexPrefix('-0X1A2B')).toBe('-0x1A2B');
    });

    it('returns non-string inputs as-is', () => {
      expect(addHexPrefix(123 as unknown as string)).toBe(123);
    });
  });

  describe('safeBigIntToHex', () => {
    it('converts positive, zero, and negative bigints to signed hex', () => {
      expect(safeBigIntToHex(0n)).toBe('0x0');
      expect(safeBigIntToHex(1337n)).toBe('0x539');
      expect(safeBigIntToHex(-1n)).toBe('-0x1');
      expect(safeBigIntToHex(-255n)).toBe('-0xff');
    });

    it('passes null and undefined through unchanged', () => {
      expect(safeBigIntToHex(null)).toBeNull();
      expect(safeBigIntToHex(undefined)).toBeUndefined();
    });
  });

  describe('safeNumberToBigInt', () => {
    it('converts integers, decimals, hex strings, and bigints', () => {
      expect(safeNumberToBigInt(42n)).toBe(42n);
      expect(safeNumberToBigInt(42)).toBe(42n);
      expect(safeNumberToBigInt(42.99)).toBe(42n);
      expect(safeNumberToBigInt('123.45')).toBe(123n);
      expect(safeNumberToBigInt('0xff')).toBe(255n);
      expect(safeNumberToBigInt('-0xff')).toBe(-255n);
      expect(safeNumberToBigInt('-ff')).toBe(-255n);
      expect(safeNumberToBigInt('ff')).toBe(255n);
    });

    it('returns 0n for null, undefined, empty, or invalid inputs', () => {
      expect(safeNumberToBigInt(null)).toBe(0n);
      expect(safeNumberToBigInt(undefined)).toBe(0n);
      expect(safeNumberToBigInt('')).toBe(0n);
      expect(safeNumberToBigInt('not-a-number')).toBe(0n);
    });
  });

  describe('toHexadecimal', () => {
    it('converts decimals and bigints to unprefixed hex', () => {
      expect(toHexadecimal(255)).toBe('ff');
      expect(toHexadecimal('255')).toBe('ff');
      expect(toHexadecimal(255n)).toBe('ff');
      expect(toHexadecimal(0)).toBe('0');
    });

    it('passes already 0x-prefixed strings, null, and undefined through', () => {
      expect(toHexadecimal('0xff')).toBe('0xff');
      expect(toHexadecimal(null)).toBeNull();
      expect(toHexadecimal(undefined)).toBeUndefined();
    });
  });

  describe('toDecimalString', () => {
    it('expands positive scientific notation without float loss', () => {
      expect(toDecimalString('1e+21')).toBe('1000000000000000000000');
      expect(toDecimalString('1.5e+18')).toBe('1500000000000000000');
      expect(toDecimalString('2.5E2')).toBe('250');
    });

    it('leaves plain decimals and negative exponents unchanged', () => {
      expect(toDecimalString('12345')).toBe('12345');
      expect(toDecimalString('1e-6')).toBe('1e-6');
      expect(toDecimalString('1eabc')).toBe('1eabc');
    });
  });

  describe('fromTokenMinimalUnit', () => {
    it('converts minimal units to human-readable strings', () => {
      expect(fromTokenMinimalUnit('1500000', 6)).toBe('1.5');
      expect(fromTokenMinimalUnit('1000000000000000000', 18, false)).toBe('1');
      expect(fromTokenMinimalUnit('1500000000000000000', 18, false)).toBe(
        '1.5',
      );
      expect(fromTokenMinimalUnit('1', 18, false)).toBe('0.000000000000000001');
      expect(fromTokenMinimalUnit('100', 0, false)).toBe('100');
      expect(fromTokenMinimalUnit(0n, 18, false)).toBe('0');
      expect(fromTokenMinimalUnit(-1500000n, 6, false)).toBe('-1.5');
      expect(fromTokenMinimalUnit('0x10aa6d94e80', 18, false)).toBe(
        '0.00000114526056',
      );
    });

    it('preserves full precision for large values when isRounding is false', () => {
      expect(
        fromTokenMinimalUnit('123456789012345678901234567890', 18, false),
      ).toBe('123456789012.34567890123456789');
    });
  });

  describe('toTokenMinimalUnit', () => {
    it('converts human-readable amounts to minimal unit bigints', () => {
      expect(toTokenMinimalUnit('1.5', 6)).toBe(1500000n);
      expect(toTokenMinimalUnit('1', 18)).toBe(1000000000000000000n);
      expect(toTokenMinimalUnit('.5', 6)).toBe(500000n);
      expect(toTokenMinimalUnit('-1.5', 6)).toBe(-1500000n);
      expect(toTokenMinimalUnit(10, 0)).toBe(10n);
      expect(toTokenMinimalUnit(2n, 6)).toBe(2000000n);
    });

    it('throws on invalid values or too many decimal places', () => {
      expect(() => toTokenMinimalUnit('.', 6)).toThrow('invalid value');
      expect(() => toTokenMinimalUnit('1.2.3', 6)).toThrow(
        'too many decimal points',
      );
      expect(() => toTokenMinimalUnit('1.1234567', 6)).toThrow(
        'too many decimal places',
      );
    });
  });

  describe('toGwei', () => {
    it('converts wei values to Gwei bigint', () => {
      expect(toGwei('1000000000000000000')).toBe(1000000000n);
      expect(toGwei('1500000000000000000')).toBe(1500000000n);
      expect(toGwei('-1500000000000000000')).toBe(-1500000000n);
      expect(toGwei(0n)).toBe(0n);
    });
  });
});
