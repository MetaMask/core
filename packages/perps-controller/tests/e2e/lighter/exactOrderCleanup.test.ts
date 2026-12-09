import { describe, expect, it, vi } from 'vitest';

import { cancelExactOrder } from './exactOrderCleanup.js';

describe('cancelExactOrder', () => {
  it('still cancels when the exact-order read fails', async () => {
    const cancel = vi.fn().mockResolvedValue({ success: true });

    const result = await cancelExactOrder(
      async () => await Promise.reject(new Error('read unavailable')),
      cancel,
    );

    expect(cancel).toHaveBeenCalledTimes(1);
    expect(result).toStrictEqual({
      readError: 'read unavailable',
      canceled: { success: true },
    });
  });

  it('cancels when the read returns no row for the order', async () => {
    const cancel = vi.fn().mockResolvedValue({ success: true });

    const result = await cancelExactOrder(async () => undefined, cancel);

    expect(cancel).toHaveBeenCalledTimes(1);
    expect(result).toStrictEqual({ canceled: { success: true } });
  });

  it.each(['pending', 'in-progress', 'open'])(
    'cancels an order with active status %s',
    async (status) => {
      const cancel = vi.fn().mockResolvedValue({ success: false, error: 'x' });

      const result = await cancelExactOrder(async () => status, cancel);

      expect(cancel).toHaveBeenCalledTimes(1);
      expect(result).toStrictEqual({
        status,
        canceled: { success: false, error: 'x' },
      });
    },
  );

  it('does not cancel an order the read shows has ended', async () => {
    const cancel = vi.fn();

    const result = await cancelExactOrder(async () => 'canceled', cancel);

    expect(cancel).not.toHaveBeenCalled();
    expect(result).toStrictEqual({ status: 'canceled' });
  });
});
