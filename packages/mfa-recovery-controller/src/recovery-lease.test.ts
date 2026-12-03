import { describe, expect, it } from 'vitest';

import { checkLeaseDuration } from './recovery-lease.js';

describe('checkLeaseDuration', () => {
  it.each([
    [121.001, 120, true],
    [121, 120, false],
    [1, 120, false],
    [0, 120, false],
    [-1, 120, false],
  ])(
    'checks %s seconds remaining against %s seconds required idempotently',
    (remaining, required, coverage) => {
      expect(checkLeaseDuration(remaining, required)).toBe(coverage);
      expect(checkLeaseDuration(remaining, required)).toBe(coverage);
    },
  );

  it.each([
    [Infinity, 120],
    [360, 0],
    [360, 1.5],
  ])(
    'rejects unusable timing (%s seconds remaining, %s required)',
    (remaining, required) => {
      expect(() => checkLeaseDuration(remaining, required)).toThrow(
        expect.objectContaining({ code: 'recovery_lock_unavailable' }),
      );
    },
  );
});
