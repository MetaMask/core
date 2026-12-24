import { describe, expect, it } from 'vitest';

import {
  coerceAtomicValue,
  isInSignedIntegerRange,
  reallyStrangeAddressToBigInt,
} from './typed-data-coerce.js';

const MAX_ADDRESS_VALUE = BigInt(2) ** BigInt(160);

describe('coerceAtomicValue', () => {
  describe('address', () => {
    it.each([
      ['0x0', '0x0000000000000000000000000000000000000000'],
      ['0x10', '0x0000000000000000000000000000000000000010'],
      ['0xABC', '0x0000000000000000000000000000000000000abc'],
      [
        '0X5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
        '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
      ],
      [10, '0x000000000000000000000000000000000000000a'],
      ['', '0x0000000000000000000000000000000000000000'],
      ['10', '0x000000000000000000000000000000000000000a'],
      [
        (MAX_ADDRESS_VALUE - BigInt(1)).toString(10),
        '0xffffffffffffffffffffffffffffffffffffffff',
      ],
    ])('coerces %j to %s', (value, expected) => {
      expect(coerceAtomicValue('address', value)).toBe(expected);
    });

    it.each([
      [
        'a checksummed hex address',
        '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
      ],
      ['a hex string longer than 20 bytes', `0x${'a'.repeat(42)}`],
      ['a decimal string of 2^160', MAX_ADDRESS_VALUE.toString(10)],
      ['a negative value', ' 1'],
      ['a negative number', -1],
      ['an unsafe number', 2 ** 60],
      ['null', null],
    ])('does not change %s', (_, value) => {
      expect(coerceAtomicValue('address', value)).toBe(value);
    });
  });

  describe('integers', () => {
    it.each([
      ['uint256', '', '0'],
      ['uint256', ' 12 ', '12'],
      ['uint256', '007', '7'],
      ['uint256', '0b11', '3'],
      ['uint256', '0o17', '15'],
      ['uint256', '0X10', '16'],
      ['uint256', 1e21, '1000000000000000000000'],
      ['int256', '+5', '5'],
      ['int8', '-0', '0'],
      ['int8', true, '1'],
      ['int256', [5], '5'],
    ])('coerces the %s value %j to %j', (type, value, expected) => {
      expect(coerceAtomicValue(type, value)).toBe(expected);
    });

    it.each([
      ['uint256', 0],
      ['uint256', '4482689033'],
      ['uint256', '0x1'],
      ['int256', '-1'],
      ['uint8', 256],
      ['uint256', '-1'],
      ['uint8', true],
      ['int7', ' 1'],
      ['int264', ' 1'],
    ])('does not change the %s value %j', (type, value) => {
      expect(coerceAtomicValue(type, value)).toBe(value);
    });
  });

  describe('bytes', () => {
    it.each([
      ['bytes', 10, '0x0a'],
      ['bytes', '0x101', '0x0101'],
      ['bytes', '0XABCD', '0xabcd'],
      ['bytes1', 1, '0x01'],
      ['bytes1', -1, '0x00'],
      ['bytes32', '0x101', '0x0101'],
    ])('coerces the %s value %j to %j', (type, value, expected) => {
      expect(coerceAtomicValue(type, value)).toBe(expected);
    });

    it.each([
      ['bytes', '0x'],
      ['bytes', 'Hello'],
      ['bytes32', '0x10'],
      ['bytes32', `0x1${'f'.repeat(64)}`],
      ['bytes33', 1],
      ['bytes0', -1],
    ])('does not change the %s value %j', (type, value) => {
      expect(coerceAtomicValue(type, value)).toBe(value);
    });
  });

  describe('other types', () => {
    it('coerces a null string to an empty string', () => {
      expect(coerceAtomicValue('string', null)).toBe('');
    });

    it.each([
      ['string', 10],
      ['string', 'text'],
      ['bool', 'false'],
      ['Mail', { from: '0x0' }],
    ])('does not change the %s value %j', (type, value) => {
      expect(coerceAtomicValue(type, value)).toBe(value);
    });
  });
});

describe('reallyStrangeAddressToBigInt', () => {
  it.each([
    ['', BigInt(0)],
    ['10', BigInt(10)],
    ['a', BigInt(10)],
    ['A', BigInt(10)],
    ['/', BigInt(-1)],
  ])('parses %j to %s', (address, expected) => {
    expect(reallyStrangeAddressToBigInt(address)).toBe(expected);
  });

  it('returns undefined once the absolute value reaches the maximum value', () => {
    expect(
      reallyStrangeAddressToBigInt(
        MAX_ADDRESS_VALUE.toString(10),
        MAX_ADDRESS_VALUE,
      ),
    ).toBeUndefined();
    expect(
      reallyStrangeAddressToBigInt('/'.repeat(60), MAX_ADDRESS_VALUE),
    ).toBeUndefined();
  });

  it('returns the value below the maximum value', () => {
    const value = MAX_ADDRESS_VALUE - BigInt(1);

    expect(
      reallyStrangeAddressToBigInt(value.toString(10), MAX_ADDRESS_VALUE),
    ).toBe(value);
  });
});

describe('isInSignedIntegerRange', () => {
  it.each([
    [BigInt(255), 8, true],
    [BigInt(-255), 8, true],
    [BigInt(256), 8, false],
    [BigInt(-256), 8, false],
  ])(
    'returns whether %s is in the range of %i bits',
    (value, length, expected) => {
      expect(isInSignedIntegerRange(value, length)).toBe(expected);
    },
  );
});
