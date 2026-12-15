import { bytesToHex } from '@metamask/utils';
import { describe, expect, it } from 'vitest';

import {
  assertByteLength,
  encodeLengthPrefixed,
  toUint8Array,
} from './utils.js';

describe('toUint8Array', () => {
  it('wraps an ArrayBuffer', () => {
    const { buffer } = new Uint8Array([1, 2, 3]);
    expect(bytesToHex(toUint8Array(buffer))).toBe('0x010203');
  });

  it('views a typed array over the same bytes', () => {
    const source = new Uint8Array([1, 2, 3, 4]);
    expect(bytesToHex(toUint8Array(source))).toBe('0x01020304');
  });

  it('views a subarray without copying the surrounding bytes', () => {
    const source = new Uint8Array([1, 2, 3, 4]).subarray(1, 3);
    expect(bytesToHex(toUint8Array(source))).toBe('0x0203');
  });

  it('wraps a DataView', () => {
    const view = new DataView(new Uint8Array([5, 6, 7]).buffer);
    expect(bytesToHex(toUint8Array(view))).toBe('0x050607');
  });
});

describe('assertByteLength', () => {
  it('does not throw when the length matches', () => {
    expect(() =>
      assertByteLength('public key', new Uint8Array(3), 3, 'Example'),
    ).not.toThrow();
  });

  it('throws a capitalized, descriptive error when the length is wrong', () => {
    expect(() =>
      assertByteLength('cipher text', new Uint8Array(2), 3, 'Example'),
    ).toThrow(
      'Invalid cipher text length: Cipher text must be exactly 3 bytes for Example.',
    );
  });
});

describe('encodeLengthPrefixed', () => {
  it('encodes no chunks as an empty array', () => {
    expect(encodeLengthPrefixed([])).toHaveLength(0);
  });

  it('prefixes each chunk with its 4-byte big-endian length', () => {
    const encoded = encodeLengthPrefixed([
      new Uint8Array([1, 2, 3]),
      new Uint8Array([9]),
    ]);
    expect(bytesToHex(encoded)).toBe('0x000000030102030000000109');
  });

  it('separates chunks unambiguously', () => {
    const a = encodeLengthPrefixed([
      new Uint8Array([1, 2]),
      new Uint8Array([3]),
    ]);
    const b = encodeLengthPrefixed([
      new Uint8Array([1]),
      new Uint8Array([2, 3]),
    ]);
    expect(bytesToHex(a)).not.toBe(bytesToHex(b));
  });
});
