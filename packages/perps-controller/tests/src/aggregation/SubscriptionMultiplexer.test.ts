import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock, Mocked } from 'vitest';

import { SubscriptionMultiplexer } from '../../../src/aggregation/SubscriptionMultiplexer.js';
/* eslint-disable */
import type {
  PerpsProvider,
  PerpsProviderType,
  PerpsLogger,
  PriceUpdate,
  Position,
  Order,
  OrderFill,
  AccountState,
} from '../../../src/types/index.js';

// Mock logger factory
const createMockLogger = (): Mocked<PerpsLogger> => ({
  error: vi.fn(),
});

// Mock provider with test helper methods
type MockProviderWithEmit = Mocked<Partial<PerpsProvider>> & {
  _emitPrices: (prices: PriceUpdate[]) => void;
  _emitPositions: (positions: Position[]) => void;
  _emitOrders: (orders: Order[]) => void;
  _emitFills: (fills: OrderFill[], isSnapshot?: boolean) => void;
  _emitAccount: (account: AccountState | null) => void;
};

// Mock provider factory
const createMockProvider = (providerId: string): MockProviderWithEmit => {
  const priceCallbacks: ((prices: PriceUpdate[]) => void)[] = [];
  const positionCallbacks: ((positions: Position[]) => void)[] = [];
  const orderCallbacks: ((orders: Order[]) => void)[] = [];
  const fillCallbacks: ((fills: OrderFill[], isSnapshot?: boolean) => void)[] =
    [];
  const accountCallbacks: ((account: AccountState | null) => void)[] = [];

  return {
    protocolId: providerId,
    subscribeToPrices: vi.fn((params) => {
      priceCallbacks.push(params.callback);
      return () => {
        const idx = priceCallbacks.indexOf(params.callback);
        if (idx > -1) {
          priceCallbacks.splice(idx, 1);
        }
      };
    }),
    subscribeToPositions: vi.fn((params) => {
      positionCallbacks.push(params.callback);
      return () => {
        const idx = positionCallbacks.indexOf(params.callback);
        if (idx > -1) {
          positionCallbacks.splice(idx, 1);
        }
      };
    }),
    subscribeToOrders: vi.fn((params) => {
      orderCallbacks.push(params.callback);
      return () => {
        const idx = orderCallbacks.indexOf(params.callback);
        if (idx > -1) {
          orderCallbacks.splice(idx, 1);
        }
      };
    }),
    subscribeToOrderFills: vi.fn((params) => {
      fillCallbacks.push(params.callback);
      return () => {
        const idx = fillCallbacks.indexOf(params.callback);
        if (idx > -1) {
          fillCallbacks.splice(idx, 1);
        }
      };
    }),
    subscribeToAccount: vi.fn((params) => {
      accountCallbacks.push(params.callback);
      return () => {
        const idx = accountCallbacks.indexOf(params.callback);
        if (idx > -1) {
          accountCallbacks.splice(idx, 1);
        }
      };
    }),
    // Helper to emit updates in tests
    _emitPrices: (prices: PriceUpdate[]) => {
      priceCallbacks.forEach((cb) => cb(prices));
    },
    _emitPositions: (positions: Position[]) => {
      positionCallbacks.forEach((cb) => cb(positions));
    },
    _emitOrders: (orders: Order[]) => {
      orderCallbacks.forEach((cb) => cb(orders));
    },
    _emitFills: (fills: OrderFill[], isSnapshot?: boolean) => {
      fillCallbacks.forEach((cb) => cb(fills, isSnapshot));
    },
    _emitAccount: (account: AccountState | null) => {
      accountCallbacks.forEach((cb) => cb(account));
    },
  } as MockProviderWithEmit;
};

describe('SubscriptionMultiplexer', () => {
  let mux: SubscriptionMultiplexer;
  let mockHLProvider: ReturnType<typeof createMockProvider>;
  let mockLighterProvider: ReturnType<typeof createMockProvider>;

  beforeEach(() => {
    mux = new SubscriptionMultiplexer();
    mockHLProvider = createMockProvider('hyperliquid');
    mockLighterProvider = createMockProvider('lighter');
  });

  describe('subscribeToPrices', () => {
    it('subscribes to multiple providers', () => {
      const callback = vi.fn();

      mux.subscribeToPrices({
        symbols: ['BTC', 'ETH'],
        providers: [
          ['hyperliquid', mockHLProvider as unknown as PerpsProvider],
          ['lighter', mockLighterProvider as unknown as PerpsProvider],
        ],
        callback,
      });

      expect(mockHLProvider.subscribeToPrices).toHaveBeenCalledTimes(1);
      expect(mockLighterProvider.subscribeToPrices).toHaveBeenCalledTimes(1);
    });

    it('injects providerId into price updates', () => {
      const callback = vi.fn();

      mux.subscribeToPrices({
        symbols: ['BTC'],
        providers: [
          ['hyperliquid', mockHLProvider as unknown as PerpsProvider],
        ],
        callback,
      });

      // Emit price from provider
      mockHLProvider._emitPrices([
        { symbol: 'BTC', price: '50000', timestamp: Date.now() },
      ]);

      expect(callback).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({
            symbol: 'BTC',
            price: '50000',
            providerId: 'hyperliquid',
          }),
        ]),
      );
    });

    it('aggregates prices from multiple providers in merge mode', () => {
      const callback = vi.fn();

      mux.subscribeToPrices({
        symbols: ['BTC'],
        providers: [
          ['hyperliquid', mockHLProvider as unknown as PerpsProvider],
          ['lighter', mockLighterProvider as unknown as PerpsProvider],
        ],
        callback,
        aggregationMode: 'merge',
      });

      // Emit from both providers
      mockHLProvider._emitPrices([
        { symbol: 'BTC', price: '50000', timestamp: Date.now() },
      ]);
      mockLighterProvider._emitPrices([
        { symbol: 'BTC', price: '50100', timestamp: Date.now() },
      ]);

      // After second emission, should have both prices
      const lastCall = callback.mock.calls.at(-1)?.[0];
      expect(lastCall).toHaveLength(2);
      expect(lastCall).toContainEqual(
        expect.objectContaining({ providerId: 'hyperliquid', price: '50000' }),
      );
      expect(lastCall).toContainEqual(
        expect.objectContaining({ providerId: 'lighter', price: '50100' }),
      );
    });

    it('selects best price in best_price mode', () => {
      const callback = vi.fn();

      mux.subscribeToPrices({
        symbols: ['BTC'],
        providers: [
          ['hyperliquid', mockHLProvider as unknown as PerpsProvider],
          ['lighter', mockLighterProvider as unknown as PerpsProvider],
        ],
        callback,
        aggregationMode: 'best_price',
      });

      // Emit from both providers with different spreads
      mockHLProvider._emitPrices([
        { symbol: 'BTC', price: '50000', timestamp: Date.now(), spread: '10' },
      ]);
      mockLighterProvider._emitPrices([
        { symbol: 'BTC', price: '50100', timestamp: Date.now(), spread: '5' },
      ]);

      // Should return lighter price (smaller spread)
      const lastCall = callback.mock.calls.at(-1)?.[0];
      expect(lastCall).toHaveLength(1);
      expect(lastCall[0]).toMatchObject({
        providerId: 'lighter',
        spread: '5',
      });
    });

    it('unsubscribes from all providers', () => {
      const callback = vi.fn();

      const unsubscribe = mux.subscribeToPrices({
        symbols: ['BTC'],
        providers: [
          ['hyperliquid', mockHLProvider as unknown as PerpsProvider],
          ['lighter', mockLighterProvider as unknown as PerpsProvider],
        ],
        callback,
      });

      unsubscribe();

      // Emit after unsubscribe - callback should not be called
      callback.mockClear();
      mockHLProvider._emitPrices([
        { symbol: 'BTC', price: '50000', timestamp: Date.now() },
      ]);

      expect(callback).not.toHaveBeenCalled();
    });
  });

  describe('subscribeToPositions', () => {
    const createMockPosition = (symbol: string, size: string): Position =>
      ({
        symbol,
        size,
        entryPrice: '50000',
        positionValue: '5000',
        unrealizedPnl: '100',
        marginUsed: '500',
        leverage: { type: 'cross', value: 10 },
        liquidationPrice: '45000',
        maxLeverage: 50,
        returnOnEquity: '2%',
        cumulativeFunding: {
          allTime: '10',
          sinceOpen: '5',
          sinceChange: '2',
        },
        takeProfitCount: 0,
        stopLossCount: 0,
      }) as Position;

    it('injects providerId into position updates', () => {
      const callback = vi.fn();

      mux.subscribeToPositions({
        providers: [
          ['hyperliquid', mockHLProvider as unknown as PerpsProvider],
        ],
        callback,
      });

      mockHLProvider._emitPositions([createMockPosition('BTC', '0.1')]);

      expect(callback).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({
            symbol: 'BTC',
            providerId: 'hyperliquid',
          }),
        ]),
      );
    });

    it('aggregates positions from multiple providers', () => {
      const callback = vi.fn();

      mux.subscribeToPositions({
        providers: [
          ['hyperliquid', mockHLProvider as unknown as PerpsProvider],
          ['lighter', mockLighterProvider as unknown as PerpsProvider],
        ],
        callback,
      });

      mockHLProvider._emitPositions([createMockPosition('BTC', '0.1')]);
      mockLighterProvider._emitPositions([createMockPosition('ETH', '1.0')]);

      const lastCall = callback.mock.calls.at(-1)?.[0];
      expect(lastCall).toHaveLength(2);
      expect(lastCall).toContainEqual(
        expect.objectContaining({ symbol: 'BTC', providerId: 'hyperliquid' }),
      );
      expect(lastCall).toContainEqual(
        expect.objectContaining({ symbol: 'ETH', providerId: 'lighter' }),
      );
    });
  });

  describe('subscribeToOrders', () => {
    it.each(['subscribeToOrders', 'subscribeToOrderFills'] as const)(
      'forwards a provider authentication failure through %s',
      (method) => {
        const onError = vi.fn();
        const failure = new Error('Lighter authentication failed');
        const unsubscribe = mux[method]({
          providers: [
            ['lighter', mockLighterProvider as unknown as PerpsProvider],
          ],
          callback: vi.fn(),
          onError,
        });
        const subscribe = mockLighterProvider[method];
        if (!subscribe) {
          throw new Error('Missing mocked subscription');
        }
        vi.mocked(subscribe).mock.calls[0][0].onError?.(failure);

        expect(onError).toHaveBeenCalledWith(failure, 'lighter');
        unsubscribe();
      },
    );
    const createMockOrder = (orderId: string, symbol: string): Order =>
      ({
        orderId,
        symbol,
        side: 'buy',
        orderType: 'limit',
        size: '0.1',
        originalSize: '0.1',
        price: '50000',
        filledSize: '0',
        remainingSize: '0.1',
        status: 'open',
        timestamp: Date.now(),
      }) as Order;

    it('injects providerId into order updates', () => {
      const callback = vi.fn();

      mux.subscribeToOrders({
        providers: [
          ['hyperliquid', mockHLProvider as unknown as PerpsProvider],
        ],
        callback,
      });

      mockHLProvider._emitOrders([createMockOrder('order-1', 'BTC')]);

      expect(callback).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({
            orderId: 'order-1',
            providerId: 'hyperliquid',
          }),
        ]),
        'hyperliquid',
      );
    });

    it('aggregates orders from multiple providers', () => {
      const callback = vi.fn();

      mux.subscribeToOrders({
        providers: [
          ['hyperliquid', mockHLProvider as unknown as PerpsProvider],
          ['lighter', mockLighterProvider as unknown as PerpsProvider],
        ],
        callback,
      });

      mockHLProvider._emitOrders([createMockOrder('hl-order', 'BTC')]);
      mockLighterProvider._emitOrders([
        createMockOrder('lighter-order', 'ETH'),
      ]);

      const lastCall = callback.mock.calls.at(-1)?.[0];
      expect(lastCall).toHaveLength(2);
      expect(lastCall).toContainEqual(
        expect.objectContaining({
          orderId: 'hl-order',
          providerId: 'hyperliquid',
        }),
      );
      expect(lastCall).toContainEqual(
        expect.objectContaining({
          orderId: 'lighter-order',
          providerId: 'lighter',
        }),
      );
    });
  });

  describe('subscribeToOrderFills', () => {
    const createMockFill = (orderId: string, symbol: string): OrderFill =>
      ({
        orderId,
        symbol,
        side: 'buy',
        size: '0.1',
        price: '50000',
        pnl: '100',
        direction: 'long',
        fee: '0.5',
        feeToken: 'USDC',
        timestamp: Date.now(),
      }) as OrderFill;

    it('injects providerId into fill updates', () => {
      const callback = vi.fn();

      mux.subscribeToOrderFills({
        providers: [
          ['hyperliquid', mockHLProvider as unknown as PerpsProvider],
        ],
        callback,
      });

      mockHLProvider._emitFills([createMockFill('fill-1', 'BTC')], false);

      expect(callback).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({
            orderId: 'fill-1',
            providerId: 'hyperliquid',
          }),
        ]),
        false,
        'hyperliquid',
      );
    });

    it('passes through isSnapshot flag', () => {
      const callback = vi.fn();

      mux.subscribeToOrderFills({
        providers: [
          ['hyperliquid', mockHLProvider as unknown as PerpsProvider],
        ],
        callback,
      });

      mockHLProvider._emitFills([createMockFill('fill-1', 'BTC')], true);

      expect(callback).toHaveBeenCalledWith(
        expect.any(Array),
        true,
        'hyperliquid',
      );
    });
  });

  describe('subscribeToAccount', () => {
    const createMockAccount = (balance: string): AccountState =>
      ({
        spendableBalance: balance,
        withdrawableBalance: balance,
        totalBalance: balance,
        marginUsed: '0',
        unrealizedPnl: '0',
        returnOnEquity: '0',
      }) as AccountState;

    it('forwards requireCompleteAccount to every provider', () => {
      mux.subscribeToAccount({
        providers: [
          ['hyperliquid', mockHLProvider as unknown as PerpsProvider],
          ['lighter', mockLighterProvider as unknown as PerpsProvider],
        ],
        requireCompleteAccount: true,
        callback: vi.fn(),
      });

      for (const provider of [mockHLProvider, mockLighterProvider]) {
        expect(provider.subscribeToAccount).toHaveBeenCalledWith(
          expect.objectContaining({ requireCompleteAccount: true }),
        );
      }
    });

    it('injects providerId into account updates', () => {
      const callback = vi.fn();

      mux.subscribeToAccount({
        providers: [
          ['hyperliquid', mockHLProvider as unknown as PerpsProvider],
        ],
        callback,
      });

      mockHLProvider._emitAccount(createMockAccount('10000'));

      expect(callback).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({
            spendableBalance: '10000',
            withdrawableBalance: '10000',
            providerId: 'hyperliquid',
          }),
        ]),
        'hyperliquid',
      );
    });

    it('aggregates accounts from multiple providers', () => {
      const callback = vi.fn();

      mux.subscribeToAccount({
        providers: [
          ['hyperliquid', mockHLProvider as unknown as PerpsProvider],
          ['lighter', mockLighterProvider as unknown as PerpsProvider],
        ],
        callback,
      });

      mockHLProvider._emitAccount(createMockAccount('10000'));
      mockLighterProvider._emitAccount(createMockAccount('5000'));

      const lastCall = callback.mock.calls.at(-1)?.[0];
      expect(lastCall).toHaveLength(2);
      expect(lastCall).toContainEqual(
        expect.objectContaining({
          spendableBalance: '10000',
          withdrawableBalance: '10000',
          providerId: 'hyperliquid',
        }),
      );
      expect(lastCall).toContainEqual(
        expect.objectContaining({
          spendableBalance: '5000',
          withdrawableBalance: '5000',
          providerId: 'lighter',
        }),
      );
    });

    it('removes provider from cache and invokes callback when provider emits null', () => {
      const callback = vi.fn();

      mux.subscribeToAccount({
        providers: [
          ['hyperliquid', mockHLProvider as unknown as PerpsProvider],
        ],
        callback,
      });

      mockHLProvider._emitAccount(createMockAccount('10000'));
      expect(callback).toHaveBeenLastCalledWith(
        expect.arrayContaining([
          expect.objectContaining({ providerId: 'hyperliquid' }),
        ]),
        'hyperliquid',
      );

      mockHLProvider._emitAccount(null);

      expect(callback).toHaveBeenLastCalledWith([], 'hyperliquid');
    });
  });

  describe('cache operations', () => {
    it('caches prices', () => {
      const callback = vi.fn();

      mux.subscribeToPrices({
        symbols: ['BTC'],
        providers: [
          ['hyperliquid', mockHLProvider as unknown as PerpsProvider],
        ],
        callback,
      });

      mockHLProvider._emitPrices([
        { symbol: 'BTC', price: '50000', timestamp: Date.now() },
      ]);

      const cached = mux.getCachedPrice('BTC', 'hyperliquid');
      expect(cached).toMatchObject({
        symbol: 'BTC',
        price: '50000',
        providerId: 'hyperliquid',
      });
    });

    it('returns all cached prices for a symbol', () => {
      const callback = vi.fn();

      mux.subscribeToPrices({
        symbols: ['BTC'],
        providers: [
          ['hyperliquid', mockHLProvider as unknown as PerpsProvider],
          ['lighter', mockLighterProvider as unknown as PerpsProvider],
        ],
        callback,
      });

      mockHLProvider._emitPrices([
        { symbol: 'BTC', price: '50000', timestamp: Date.now() },
      ]);
      mockLighterProvider._emitPrices([
        { symbol: 'BTC', price: '50100', timestamp: Date.now() },
      ]);

      const allPrices = mux.getAllCachedPricesForSymbol('BTC');
      expect(allPrices?.size).toBe(2);
      expect(allPrices?.get('hyperliquid')?.price).toBe('50000');
      expect(allPrices?.get('lighter')?.price).toBe('50100');
    });

    it('clears cache', () => {
      const callback = vi.fn();

      mux.subscribeToPrices({
        symbols: ['BTC'],
        providers: [
          ['hyperliquid', mockHLProvider as unknown as PerpsProvider],
        ],
        callback,
      });

      mockHLProvider._emitPrices([
        { symbol: 'BTC', price: '50000', timestamp: Date.now() },
      ]);

      mux.clearCache();

      expect(mux.getCachedPrice('BTC', 'hyperliquid')).toBeUndefined();
    });
  });

  describe('subscription cleanup on partial failure', () => {
    let mockLogger: Mocked<PerpsLogger>;
    let muxWithLogger: SubscriptionMultiplexer;
    let successfulProvider: ReturnType<typeof createMockProvider>;
    let failingProvider: MockProviderWithEmit;

    beforeEach(() => {
      mockLogger = createMockLogger();
      muxWithLogger = new SubscriptionMultiplexer({ logger: mockLogger });
      successfulProvider = createMockProvider('hyperliquid');

      // Create a provider that throws on subscription
      failingProvider = {
        ...createMockProvider('lighter'),
        subscribeToPrices: vi.fn(() => {
          throw new Error('Provider 2 failed');
        }),
        subscribeToPositions: vi.fn(() => {
          throw new Error('Provider 2 failed');
        }),
        subscribeToOrders: vi.fn(() => {
          throw new Error('Provider 2 failed');
        }),
        subscribeToOrderFills: vi.fn(() => {
          throw new Error('Provider 2 failed');
        }),
        subscribeToAccount: vi.fn(() => {
          throw new Error('Provider 2 failed');
        }),
      } as MockProviderWithEmit;
    });

    const flush = async (): Promise<void> => {
      await Promise.resolve();
      await Promise.resolve();
    };

    type Method =
      | 'subscribeToPrices'
      | 'subscribeToPositions'
      | 'subscribeToOrders'
      | 'subscribeToOrderFills'
      | 'subscribeToAccount';

    const subscribe = (
      mux: SubscriptionMultiplexer,
      method: Method,
      onError?: Mock,
    ): (() => void) => {
      const params = {
        symbols: ['BTC'],
        providers: [
          ['hyperliquid', successfulProvider as unknown as PerpsProvider],
          ['lighter', failingProvider as unknown as PerpsProvider],
        ] as [PerpsProviderType, PerpsProvider][],
        callback: vi.fn(),
        onError,
      };
      return mux[method](params);
    };

    afterEach(() => {
      vi.useRealTimers();
    });

    it.each<Method>([
      'subscribeToPrices',
      'subscribeToPositions',
      'subscribeToOrders',
      'subscribeToOrderFills',
      'subscribeToAccount',
    ])(
      '%s keeps the other venue, reports the failed one and reopens only that one',
      async (method) => {
        vi.useFakeTimers();
        const stop = vi.fn();
        successfulProvider[method] = vi.fn(() => stop);
        const onError = vi.fn();

        const unsubscribe = subscribe(muxWithLogger, method, onError);
        await flush();

        expect(stop).not.toHaveBeenCalled();
        expect(onError.mock.calls).toStrictEqual([
          [
            expect.objectContaining({ message: 'Provider 2 failed' }),
            'lighter',
          ],
        ]);
        expect(mockLogger.error).toHaveBeenCalledWith(
          expect.any(Error),
          expect.objectContaining({
            tags: { feature: 'perps', provider: 'lighter', method },
            context: expect.objectContaining({
              name: 'SubscriptionMultiplexer',
            }),
          }),
        );

        const reopened = vi.fn();
        failingProvider[method] = vi.fn(() => reopened);
        await vi.advanceTimersByTimeAsync(1_000);
        expect(failingProvider[method]).toHaveBeenCalledTimes(1);
        expect(successfulProvider[method]).toHaveBeenCalledTimes(1);

        unsubscribe();
        expect(stop).toHaveBeenCalledTimes(1);
        expect(reopened).toHaveBeenCalledTimes(1);
        expect(vi.getTimerCount()).toBe(0);
      },
    );

    it('reopens a failed venue a bounded number of times, without touching the other', async () => {
      vi.useFakeTimers();
      successfulProvider.subscribeToOrders = vi.fn(() => vi.fn());
      subscribe(muxWithLogger, 'subscribeToOrders', vi.fn());

      await vi.advanceTimersByTimeAsync(3_600_000);

      expect(failingProvider.subscribeToOrders).toHaveBeenCalledTimes(6);
      expect(successfulProvider.subscribeToOrders).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
    });

    it("tags a reader's failure with its own stream, not the venue's first one", () => {
      const provider = createMockProvider('hyperliquid');
      const providers: [PerpsProviderType, PerpsProvider][] = [
        ['hyperliquid', provider as unknown as PerpsProvider],
      ];
      muxWithLogger.subscribeToPrices({
        symbols: ['BTC'],
        providers,
        callback: vi.fn(),
      });
      muxWithLogger.subscribeToPositions({
        providers,
        callback: () => {
          throw new Error('reader failed');
        },
      });

      provider._emitPositions([]);

      expect(mockLogger.error).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'reader failed' }),
        expect.objectContaining({
          tags: {
            feature: 'perps',
            provider: 'hyperliquid',
            method: 'subscribeToPositions',
          },
        }),
      );
    });

    it('works without a logger or an error handler', async () => {
      const stop = vi.fn();
      successfulProvider.subscribeToPrices = vi.fn(() => stop);

      const unsubscribe = subscribe(
        new SubscriptionMultiplexer(),
        'subscribeToPrices',
      );
      await flush();

      expect(stop).not.toHaveBeenCalled();
      unsubscribe();
      expect(stop).toHaveBeenCalledTimes(1);
    });
  });
});
