import { describe, expect, it } from 'vitest';

import { incrementHexInt, intToHex } from '../src/hexUtils.js';

describe('intToHex', () => {
  it.each([
    [0, '0x0'],
    [1, '0x1'],
    [10, '0xa'],
    [255, '0xff'],
    [0x1470640, '0x1470640'],
  ])(
    'encodes %i as the quantity %s, without leading zeros',
    (value, quantity) => {
      expect(intToHex(value)).toBe(quantity);
    },
  );

  it('returns null and undefined as they are', () => {
    expect(intToHex(null)).toBeNull();
    expect(intToHex(undefined)).toBeUndefined();
  });
});

describe('incrementHexInt', () => {
  it('returns the next number as a quantity, without leading zeros', () => {
    expect(incrementHexInt('0x9')).toBe('0xa');
    expect(incrementHexInt('0x147063f')).toBe('0x1470640');
  });
});
