import { describe, expect, it } from 'vitest';

import { shouldIncludeNativeToken } from './constants.js';

describe('shouldIncludeNativeToken', () => {
  it('returns false for a hex chain ID without a native token', () => {
    expect(shouldIncludeNativeToken('0xa5bf')).toBe(false);
  });

  it('returns true for a hex chain ID with a native token', () => {
    expect(shouldIncludeNativeToken('0x1')).toBe(true);
  });

  it('returns false for a CAIP-2 chain ID without a native token', () => {
    expect(shouldIncludeNativeToken('eip155:4217')).toBe(false);
  });

  it('returns true for a CAIP-2 chain ID with a native token', () => {
    expect(shouldIncludeNativeToken('eip155:1')).toBe(true);
  });
});
