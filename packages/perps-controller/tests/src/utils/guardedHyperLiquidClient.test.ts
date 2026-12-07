import { ExchangeClient } from '@nktkas/hyperliquid';
import { describe, expect, it, vi } from 'vitest';

import { createGuardedHyperLiquidClient } from '../../../src/utils/guardedHyperLiquidClient.js';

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

describe('createGuardedHyperLiquidClient', () => {
  it.each([false, true])(
    'reports the exact refused exchange payload and preserves the guard error when reporting throws: %s',
    async (reportingThrows) => {
      const request = vi.fn();
      const client = new ExchangeClient({
        wallet: {
          address: '0x1111111111111111111111111111111111111111',
          signTypedData: vi.fn(),
        },
        transport: { isTestnet: false, request },
      });
      const refusal = new Error('scope changed');
      const payload = { signature: { r: `0x${'11'.repeat(32)}` } };
      const onDispatchRefused = vi.fn<(...args: [unknown]) => void>(() => {
        if (reportingThrows) {
          throw new Error('observer failed');
        }
      });
      const guarded = createGuardedHyperLiquidClient(
        client,
        async () => {
          throw refusal;
        },
        onDispatchRefused,
      );

      await expect(
        guarded.config_.transport.request('exchange', payload),
      ).rejects.toBe(refusal);

      expect(onDispatchRefused.mock.calls).toStrictEqual([[payload]]);
      expect(onDispatchRefused.mock.calls[0]?.[0]).toBe(payload);
      expect(request).not.toHaveBeenCalled();
    },
  );

  it('does not report a refused info request as an exchange request', async () => {
    const request = vi.fn();
    const client = new ExchangeClient({
      wallet: {
        address: '0x1111111111111111111111111111111111111111',
        signTypedData: vi.fn(),
      },
      transport: { isTestnet: false, request },
    });
    const refusal = new Error('scope changed');
    const onDispatchRefused = vi.fn();
    const guarded = createGuardedHyperLiquidClient(
      client,
      async () => {
        throw refusal;
      },
      onDispatchRefused,
    );

    await expect(
      guarded.config_.transport.request('info', { type: 'meta' }),
    ).rejects.toBe(refusal);

    expect(onDispatchRefused).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });

  it('leaves dispatched transport failures to the reporting transport', async () => {
    const failure = new Error('fetch failed');
    const request = vi.fn().mockRejectedValue(failure);
    const client = new ExchangeClient({
      wallet: {
        address: '0x1111111111111111111111111111111111111111',
        signTypedData: vi.fn(),
      },
      transport: { isTestnet: false, request },
    });
    const onDispatchRefused = vi.fn();
    const guarded = createGuardedHyperLiquidClient(
      client,
      vi.fn().mockResolvedValue(undefined),
      onDispatchRefused,
    );
    const payload = { action: { type: 'cancel' } };

    await expect(
      guarded.config_.transport.request('exchange', payload),
    ).rejects.toBe(failure);

    expect(request.mock.calls).toStrictEqual([
      ['exchange', payload, undefined],
    ]);
    expect(onDispatchRefused).not.toHaveBeenCalled();
  });

  it('refuses before the wallet signer and transport are called', async () => {
    const signTypedData = vi.fn((_payload: unknown) =>
      Promise.resolve(`0x${'11'.repeat(64)}1b` as const),
    );
    const request = vi.fn();
    const bare = new ExchangeClient({
      wallet: {
        address: '0x1111111111111111111111111111111111111111',
        signTypedData,
      },
      transport: { isTestnet: true, request },
    });
    const beforeDispatch = vi.fn();
    const guarded = createGuardedHyperLiquidClient(
      bare,
      beforeDispatch,
      undefined,
      {
        beforeSign: async () => {
          throw new Error('account is now multi-sig');
        },
      },
    );

    await expect(guarded.order(order)).rejects.toHaveProperty(
      'cause.message',
      'account is now multi-sig',
    );
    expect(signTypedData).not.toHaveBeenCalled();
    expect(beforeDispatch).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });

  it('preserves SDK signing configuration without changing the shared client or transport', async () => {
    const events: string[] = [];
    const wallet = {
      address: '0x1111111111111111111111111111111111111111' as const,
      signTypedData: async (_args: unknown): Promise<`0x${string}`> => {
        events.push('sign');
        return `0x${'11'.repeat(64)}1b`;
      },
    };
    const request = vi.fn().mockImplementation(async () => {
      events.push('dispatch');
      return {
        status: 'ok',
        response: {
          type: 'order',
          data: { statuses: [{ resting: { oid: 777 } }] },
        },
      };
    });
    const transport = { isTestnet: true, request };
    const nonceManager = vi.fn().mockResolvedValue(1234);
    const client = new ExchangeClient({
      wallet,
      transport,
      nonceManager,
      defaultExpiresAfter: 9999,
    });
    const config = client.config_;
    const guard = vi.fn().mockImplementation(async () => {
      events.push('guard');
    });
    const guarded = createGuardedHyperLiquidClient(client, guard);

    await guarded.order(order);

    expect(events).toStrictEqual(['sign', 'guard', 'dispatch']);
    expect(client.config_).toBe(config);
    expect(client.config_.transport).toBe(transport);
    expect(guarded.config_.wallet).toBe(wallet);
    expect(guarded.config_.nonceManager).toBe(nonceManager);
    expect(nonceManager).toHaveBeenCalledWith(wallet.address);
    expect(request).toHaveBeenCalledWith(
      'exchange',
      expect.objectContaining({ nonce: 1234, expiresAfter: 9999 }),
      undefined,
    );

    guard.mockRejectedValueOnce(new Error('scope changed'));
    await expect(guarded.order(order)).rejects.toThrow('scope changed');
    expect(request).toHaveBeenCalledTimes(1);
    await client.order(order);
    expect(request).toHaveBeenCalledTimes(2);
    expect(guard).toHaveBeenCalledTimes(2);
  });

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

    const guarded = createGuardedHyperLiquidClient(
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
    const guarded = createGuardedHyperLiquidClient(
      client,
      beforeDispatch,
      onDispatchRefused,
      { beforeRequestSync },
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
    expect(request).not.toHaveBeenCalled();
  });
});
