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
  it('catches microtask invalidation in beforeRequestSync, refuses dispatch, and reports the refused payload', async () => {
    const events: string[] = [];
    let isValid = false;

    const request = vi.fn().mockImplementation(async () => {
      events.push(`dispatch:${isValid}`);
      return { status: 'ok' };
    });
    const client = new ExchangeClient({
      wallet: {
        address: '0x1111111111111111111111111111111111111111',
        signTypedData: vi.fn(),
      },
      transport: { isTestnet: false, request },
    });
    const refusal = new Error('precondition invalidated in microtask');
    const onDispatchRefused = vi.fn();
    const onBeforeTransportDispatch = vi.fn();
    const beforeDispatch = vi.fn().mockImplementation(async () => {
      events.push('beforeDispatch');
      isValid = true;
      queueMicrotask(() => {
        events.push('microtask:invalidate');
        isValid = false;
      });
    });
    const beforeRequestSync = vi.fn(() => {
      events.push(`beforeRequestSync:${isValid}`);
      expect(isValid).toBe(false);
      throw refusal;
    });

    const guarded = createInternalGuardedHyperLiquidClient(
      client,
      beforeDispatch,
      onDispatchRefused,
      { beforeRequestSync, onBeforeTransportDispatch },
    );
    const payload = { action: { type: 'order' } };

    await expect(
      guarded.config_.transport.request('exchange', payload),
    ).rejects.toBe(refusal);

    expect(events).toStrictEqual([
      'beforeDispatch',
      'microtask:invalidate',
      'beforeRequestSync:false',
    ]);
    expect(beforeDispatch).toHaveBeenCalledTimes(1);
    expect(beforeRequestSync).toHaveBeenCalledTimes(1);
    expect(onDispatchRefused).toHaveBeenCalledTimes(1);
    expect(onDispatchRefused).toHaveBeenCalledWith(payload);
    expect(onBeforeTransportDispatch).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
    expect(isTransportDispatchTracked(guarded)).toBe(true);
  });

  it('dispatches synchronously after beforeRequestSync passes', async () => {
    const events: string[] = [];
    const request = vi.fn().mockImplementation(async () => {
      events.push('transport:exchange');
      return { status: 'ok' };
    });
    const client = new ExchangeClient({
      wallet: {
        address: '0x1111111111111111111111111111111111111111',
        signTypedData: vi.fn(),
      },
      transport: { isTestnet: false, request },
    });
    const beforeDispatch = vi.fn().mockImplementation(async () => {
      events.push('beforeDispatch');
    });
    const beforeRequestSync = vi.fn(() => {
      events.push('beforeRequestSync');
    });
    const onDispatchRefused = vi.fn();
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
      'beforeDispatch',
      'beforeRequestSync',
      'transport:exchange',
    ]);
    expect(onDispatchRefused).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledTimes(1);
    expect(isTransportDispatchTracked(guarded)).toBe(false);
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
