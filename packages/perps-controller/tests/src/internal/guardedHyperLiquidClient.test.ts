import { ExchangeClient } from '@nktkas/hyperliquid';
import { describe, expect, it, vi } from 'vitest';

import {
  createInternalGuardedHyperLiquidClient,
  isTransportDispatchTracked,
} from '../../../src/internal/guardedHyperLiquidClient.js';

const order = {
  orders: [
    {
      a: 1,
      b: true,
      p: '3000',
      s: '1',
      r: true,
      t: { limit: { tif: 'Gtc' as const } },
    },
  ],
  grouping: 'na' as const,
};

describe('createInternalGuardedHyperLiquidClient', () => {
  it('re-runs beforeDispatch when a microtask invalidates state before transport.request and dispatches synchronously once beforeRequestSync passes', async () => {
    const events: string[] = [];
    let isValid = false;
    let dispatchAttempt = 0;

    const request = vi.fn().mockImplementation(async () => {
      events.push(`dispatch:${isValid}`);
      expect(isValid).toBe(true);
      return { status: 'ok' };
    });
    const client = new ExchangeClient({
      wallet: {
        address: '0x1111111111111111111111111111111111111111',
        signTypedData: vi.fn(),
      },
      transport: { isTestnet: false, request },
    });
    const onDispatchRefused = vi.fn();
    const beforeDispatch = vi
      .fn()
      .mockImplementationOnce(async () => {
        dispatchAttempt += 1;
        events.push(`beforeDispatch:${dispatchAttempt}`);
        isValid = true;
        queueMicrotask(() => {
          events.push('microtask:invalidate');
          isValid = false;
        });
      })
      .mockImplementationOnce(async () => {
        dispatchAttempt += 1;
        events.push(`beforeDispatch:${dispatchAttempt}`);
        isValid = true;
      });
    const beforeRequestSync = vi.fn(() => {
      events.push(`beforeRequestSync:${isValid}`);
      return isValid;
    });

    const guarded = createInternalGuardedHyperLiquidClient(
      client,
      beforeDispatch,
      onDispatchRefused,
      { beforeRequestSync },
    );
    const payload = { action: { type: 'order' } };

    const response = await guarded.config_.transport.request(
      'exchange',
      payload,
    );
    expect(response).toStrictEqual({ status: 'ok' });

    expect(events).toStrictEqual([
      'beforeDispatch:1',
      'microtask:invalidate',
      'beforeRequestSync:false',
      'beforeDispatch:2',
      'beforeRequestSync:true',
      'dispatch:true',
    ]);
    expect(beforeDispatch).toHaveBeenCalledTimes(2);
    expect(beforeRequestSync).toHaveBeenCalledTimes(2);
    expect(request).toHaveBeenCalledTimes(1);
    expect(onDispatchRefused).not.toHaveBeenCalled();
    expect(isTransportDispatchTracked(guarded)).toBe(false);
  });

  it('refuses exchange dispatch and reports the refused payload when beforeRequestSync stays false across retries', async () => {
    const request = vi.fn();
    const client = new ExchangeClient({
      wallet: {
        address: '0x1111111111111111111111111111111111111111',
        signTypedData: vi.fn(),
      },
      transport: { isTestnet: false, request },
    });
    const beforeDispatch = vi.fn().mockResolvedValue(undefined);
    const beforeRequestSync = vi.fn().mockReturnValue(false);
    const onDispatchRefused = vi.fn();
    const onBeforeTransportDispatch = vi.fn();
    const guarded = createInternalGuardedHyperLiquidClient(
      client,
      beforeDispatch,
      onDispatchRefused,
      { beforeRequestSync, onBeforeTransportDispatch },
    );
    const payload = { action: { type: 'order' } };

    await expect(
      guarded.config_.transport.request('exchange', payload),
    ).rejects.toThrow(
      'Exchange request precondition invalidated before transport dispatch',
    );

    expect(beforeDispatch).toHaveBeenCalledTimes(4);
    expect(beforeRequestSync).toHaveBeenCalledTimes(4);
    expect(onDispatchRefused).toHaveBeenCalledTimes(1);
    expect(onDispatchRefused).toHaveBeenCalledWith(payload);
    expect(onBeforeTransportDispatch).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
    expect(isTransportDispatchTracked(guarded)).toBe(true);
  });

  it('invokes onBeforeTransportDispatch only when an exchange request reaches transport', async () => {
    const events: string[] = [];
    const request = vi.fn().mockImplementation(async (endpoint: string) => {
      events.push(`transport:${endpoint}`);
      return { status: 'ok' };
    });
    const client = new ExchangeClient({
      wallet: {
        address: '0x1111111111111111111111111111111111111111',
        signTypedData: vi.fn(),
      },
      transport: { isTestnet: false, request },
    });
    const onBeforeTransportDispatch = vi.fn(() => {
      events.push('onBeforeTransportDispatch');
    });
    const guarded = createInternalGuardedHyperLiquidClient(
      client,
      async () => {
        events.push('beforeDispatch');
      },
      undefined,
      { onBeforeTransportDispatch },
    );

    expect(isTransportDispatchTracked(client)).toBe(false);
    expect(isTransportDispatchTracked(guarded)).toBe(true);

    await guarded.config_.transport.request('info', { type: 'meta' });
    await guarded.config_.transport.request('exchange', {
      action: { type: 'updateLeverage' },
    });

    expect(events).toStrictEqual([
      'beforeDispatch',
      'transport:info',
      'beforeDispatch',
      'onBeforeTransportDispatch',
      'transport:exchange',
    ]);
    expect(onBeforeTransportDispatch).toHaveBeenCalledTimes(1);
  });

  it('does not invoke onBeforeTransportDispatch when signing fails before transport', async () => {
    const request = vi.fn();
    const client = new ExchangeClient({
      wallet: {
        address: '0x1111111111111111111111111111111111111111',
        signTypedData: vi.fn(async (_payload: unknown) => {
          throw new Error('user rejected signature');
        }),
      },
      transport: { isTestnet: true, request },
    });
    const onBeforeTransportDispatch = vi.fn();
    const guarded = createInternalGuardedHyperLiquidClient(
      client,
      vi.fn().mockResolvedValue(undefined),
      undefined,
      {
        beforeSign: vi.fn().mockResolvedValue(undefined),
        onBeforeTransportDispatch,
      },
    );

    await expect(guarded.order(order)).rejects.toHaveProperty(
      'cause.message',
      'user rejected signature',
    );
    expect(isTransportDispatchTracked(guarded)).toBe(true);
    expect(onBeforeTransportDispatch).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });
});
