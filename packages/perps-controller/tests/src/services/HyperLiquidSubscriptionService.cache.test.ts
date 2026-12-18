/* eslint-disable */
/**
 * Unit tests for HyperLiquidSubscriptionService
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

import type { Hex } from '@metamask/byte-utils';
import type { CaipAccountId } from '@metamask/utils';
import type { SpotClearinghouseStateResponse } from '@nktkas/hyperliquid';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock, Mocked } from 'vitest';

import { ABSTRACTION_MODE_REFRESH_THROTTLE_MS } from '../../../src/constants/perpsConfig.js';
import { AggregatedPerpsProvider } from '../../../src/providers/AggregatedPerpsProvider.js';
import type { HyperLiquidClientService } from '../../../src/services/HyperLiquidClientService.js';
import { HyperLiquidSubscriptionService } from '../../../src/services/HyperLiquidSubscriptionService.js';
import type { HyperLiquidWalletService } from '../../../src/services/HyperLiquidWalletService.js';
import type {
  PerpsProvider,
  PerpsProviderType,
  SubscribeAccountParams,
  SubscribeOrderBookParams,
  SubscribeOrderFillsParams,
  SubscribePositionsParams,
  SubscribePricesParams,
} from '../../../src/types/index.js';
import {
  adaptAccountStateFromSDK,
  parseAssetName,
} from '../../../src/utils/hyperLiquidAdapter.js';
import * as hyperLiquidAdapterModule from '../../../src/utils/hyperLiquidAdapter.js';
import { calculateOrderBookSpread } from '../../../src/utils/orderBookGrouping.js';
import { createMockHyperLiquidProvider } from '../../helpers/providerMocks.js';
import {
  createDeferred,
  createMockInfrastructure,
} from '../../helpers/serviceMocks.js';

const validPositionBalances = {
  unrealizedPnl: '100',
  marginUsed: '500',
  returnOnEquity: '0.2',
};

// Mock HyperLiquid SDK types
interface MockSubscription {
  unsubscribe: Mock;
}

// Mock adapter
vi.mock('../../../src/utils/hyperLiquidAdapter', async (importOriginal) => ({
  adaptPositionFromSDK: vi.fn((assetPos: any) => ({
    symbol: 'BTC',
    size: assetPos.position.szi,
    entryPrice: '50000',
    positionValue: '5000',
    unrealizedPnl: '100',
    marginUsed: '2500',
    leverage: { type: 'isolated', value: 2 },
    liquidationPrice: '40000',
    maxLeverage: 100,
    returnOnEquity: '4.0',
    cumulativeFunding: { allTime: '0', sinceOpen: '0', sinceChange: '0' },
    takeProfitCount: 0,
    stopLossCount: 0,
  })),
  adaptOrderFromSDK: vi.fn((order: any) => ({
    orderId: order.oid.toString(),
    symbol: order.coin,
    side: order.side === 'B' ? 'buy' : 'sell',
    orderType: 'limit',
    size: order.sz,
    originalSize: order.sz,
    price: order.limitPx || order.triggerPx || '0',
    filledSize: '0',
    remainingSize: order.sz,
    status: 'open',
    timestamp: Date.now(),
    detailedOrderType: order.orderType || 'Limit',
    isTrigger: order.isTrigger ?? false,
    reduceOnly: order.reduceOnly ?? false,
    triggerPrice: order.triggerPx,
    ...(typeof order.isPositionTpsl === 'boolean'
      ? { isPositionTpsl: order.isPositionTpsl }
      : {}),
  })),
  adaptAccountStateFromSDK: vi.fn(() => ({
    spendableBalance: '1000.00',
    withdrawableBalance: '1000.00',
    marginUsed: '500.00',
    unrealizedPnl: '100.00',
    returnOnEquity: '20.0',
    totalBalance: '10100.00',
  })),
  parseAssetName: vi.fn((symbol: string) => ({
    symbol,
    dex: null,
  })),
  buildHyperLiquidFillId: (
    await importOriginal<
      typeof import('../../../src/utils/hyperLiquidAdapter.js')
    >()
  ).buildHyperLiquidFillId,
}));

// Mock DevLogger
vi.mock('../../../../core/SDKConnect/utils/DevLogger', () => ({
  DevLogger: {
    log: vi.fn(),
  },
}));

// Mock trace utilities
vi.mock('../../../../util/trace', () => ({
  trace: vi.fn(),
  TraceName: {
    PerpsWebSocketConnected: 'Perps WebSocket Connected',
    PerpsWebSocketDisconnected: 'Perps WebSocket Disconnected',
  },
  TraceOperation: {
    PerpsMarketData: 'perps.market_data',
  },
}));

// Mock Sentry
vi.mock('@sentry/react-native', () => ({
  setMeasurement: vi.fn(),
}));

describe('HyperLiquidSubscriptionService', () => {
  let service: HyperLiquidSubscriptionService;
  let mockClientService: Mocked<HyperLiquidClientService>;
  let mockWalletService: Mocked<HyperLiquidWalletService>;
  let mockSubscriptionClient: any;
  let mockWalletAdapter: any;
  let mockDeps: ReturnType<typeof createMockInfrastructure>;
  let mockSpotClearinghouseState: Mock;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    mockDeps = createMockInfrastructure();
    vi.mocked(parseAssetName).mockImplementation((symbol: string) => ({
      symbol,
      dex: null,
    }));
    const hyperLiquidAdapter = hyperLiquidAdapterModule as unknown as Record<
      string,
      Mock
    >;
    hyperLiquidAdapter.adaptPositionFromSDK.mockImplementation(
      (assetPos: any) => ({
        symbol: 'BTC',
        size: assetPos.position.szi,
        entryPrice: '50000',
        positionValue: '5000',
        unrealizedPnl: '100',
        marginUsed: '2500',
        leverage: { type: 'isolated', value: 2 },
        liquidationPrice: '40000',
        maxLeverage: 100,
        returnOnEquity: '4.0',
        cumulativeFunding: { allTime: '0', sinceOpen: '0', sinceChange: '0' },
        takeProfitCount: 0,
        stopLossCount: 0,
      }),
    );
    hyperLiquidAdapter.adaptOrderFromSDK.mockImplementation((order: any) => ({
      orderId: order.oid.toString(),
      symbol: order.coin,
      side: order.side === 'B' ? 'buy' : 'sell',
      orderType: 'limit',
      size: order.sz,
      originalSize: order.sz,
      price: order.limitPx || order.triggerPx || '0',
      filledSize: '0',
      remainingSize: order.sz,
      status: 'open',
      timestamp: Date.now(),
      detailedOrderType: order.orderType || 'Limit',
      isTrigger: order.isTrigger ?? false,
      reduceOnly: order.reduceOnly ?? false,
      triggerPrice: order.triggerPx,
      ...(typeof order.isPositionTpsl === 'boolean'
        ? { isPositionTpsl: order.isPositionTpsl }
        : {}),
    }));
    hyperLiquidAdapter.adaptAccountStateFromSDK.mockImplementation(() => ({
      spendableBalance: '1000.00',
      withdrawableBalance: '1000.00',
      marginUsed: '500.00',
      unrealizedPnl: '100.00',
      returnOnEquity: '20.0',
      totalBalance: '10100.00',
    }));

    // Mock subscription client
    const mockSubscription: MockSubscription = {
      unsubscribe: vi.fn().mockResolvedValue(undefined),
    };

    mockSubscriptionClient = {
      allMids: vi.fn((paramsOrCallback: any, maybeCallback?: any) => {
        const callback =
          typeof paramsOrCallback === 'function'
            ? paramsOrCallback
            : maybeCallback;
        // Simulate allMids data
        setTimeout(() => {
          callback({
            mids: {
              BTC: 50000,
              ETH: 3000,
            },
          });
        }, 0);
        return Promise.resolve(mockSubscription);
      }),
      activeAssetCtx: vi.fn((params: any, callback: any) => {
        // Simulate activeAssetCtx data
        setTimeout(() => {
          callback({
            coin: params.coin,
            ctx: {
              prevDayPx: '49000',
              funding: '0.01',
              openInterest: '1000000', // Raw token units from API
              dayNtlVlm: '50000000',
              oraclePx: '50100',
              midPx: '50000', // Price used for openInterest USD conversion: 1M tokens * $50K = $50B
            },
          });
        }, 0);
        return Promise.resolve(mockSubscription);
      }),
      webData3: vi.fn((_params: any, callback: any) => {
        // Simulate webData3 data with perpDexStates structure
        // First callback immediately
        setTimeout(() => {
          callback({
            perpDexStates: [
              {
                clearinghouseState: {
                  assetPositions: [
                    {
                      position: { ...validPositionBalances, szi: '0.1' },
                      coin: 'BTC',
                    },
                  ],
                },
                openOrders: [
                  {
                    oid: 12345,
                    coin: 'BTC',
                    side: 'B',
                    sz: '0.5',
                    origSz: '1.0',
                    limitPx: '50000',
                    orderType: 'Limit',
                    timestamp: 1234567890000,
                    isTrigger: false,
                    reduceOnly: false,
                  },
                ],
                perpsAtOpenInterestCap: [],
              },
            ],
          });
        }, 0);

        // Second callback with changed data to ensure updates are triggered
        setTimeout(() => {
          callback({
            perpDexStates: [
              {
                clearinghouseState: {
                  assetPositions: [
                    {
                      position: { ...validPositionBalances, szi: '0.2' }, // Changed position size
                      coin: 'BTC',
                    },
                  ],
                },
                openOrders: [
                  {
                    oid: 12346, // Changed order ID
                    coin: 'BTC',
                    side: 'S',
                    sz: '0.3',
                    origSz: '0.5',
                    limitPx: '51000',
                    orderType: 'Limit',
                    timestamp: 1234567890001,
                    isTrigger: false,
                    reduceOnly: false,
                  },
                ],
                perpsAtOpenInterestCap: [],
              },
            ],
          });
        }, 10);

        return Promise.resolve(mockSubscription);
      }),
      webData2: vi.fn((_params: any, callback: any) => {
        // Simulate webData2 data with clearinghouseState (HIP-3 disabled)
        setTimeout(() => {
          callback({
            clearinghouseState: {
              assetPositions: [
                {
                  position: { ...validPositionBalances, szi: '0.1' },
                  coin: 'BTC',
                },
              ],
              marginSummary: {
                accountValue: '10000',
                totalMarginUsed: '500',
              },
              withdrawable: '9500',
            },
            openOrders: [
              {
                oid: 12345,
                coin: 'BTC',
                side: 'B',
                sz: '0.5',
                origSz: '1.0',
                limitPx: '50000',
                orderType: 'Limit',
                timestamp: 1234567890000,
                isTrigger: false,
                reduceOnly: false,
              },
            ],
            perpsAtOpenInterestCap: [],
          });
        }, 0);
        return Promise.resolve(mockSubscription);
      }),
      userFills: vi.fn((_params: any, callback: any) => {
        // Simulate initial userFills snapshot delivered on subscribe
        setTimeout(() => {
          callback({
            isSnapshot: true,
            fills: [
              {
                oid: 12345,
                coin: 'BTC',
                side: 'B',
                sz: '0.1',
                px: '50000',
                fee: '5',
                time: Date.now(),
              },
            ],
          });
        }, 0);
        return Promise.resolve(mockSubscription);
      }),
      l2Book: vi.fn((_params: any, callback: any) => {
        // Simulate l2Book data
        setTimeout(() => {
          callback({
            coin: _params.coin,
            levels: { bids: [], asks: [] },
          });
        }, 0);
        return Promise.resolve(mockSubscription);
      }),
      bbo: vi.fn((_params: any, callback: any) => {
        // Simulate BBO data
        setTimeout(() => {
          callback({
            coin: _params.coin,
            time: Date.now(),
            bbo: [
              { px: '49900', sz: '1.5', n: 1 },
              { px: '50100', sz: '2.0', n: 1 },
            ],
          });
        }, 0);
        return Promise.resolve(mockSubscription);
      }),
      activeAsset: vi.fn((params: any, callback: any) => {
        // Simulate activeAsset data (similar to activeAssetCtx)
        setTimeout(() => {
          callback({
            coin: params.coin,
            data: 'test',
          });
        }, 0);
        return Promise.resolve(mockSubscription);
      }),
      clearinghouseState: vi.fn((_params: any, callback: any) => {
        // Simulate clearinghouseState data for individual subscription
        setTimeout(() => {
          callback({
            dex: _params.dex || '',
            clearinghouseState: {
              assetPositions: [
                {
                  position: { ...validPositionBalances, szi: '0.1' },
                  coin: 'BTC',
                },
              ],
              marginSummary: {
                accountValue: '10000',
                totalMarginUsed: '500',
              },
              withdrawable: '9500',
            },
          });
        }, 0);
        return Promise.resolve(mockSubscription);
      }),
      openOrders: vi.fn((_params: any, callback: any) => {
        // Simulate openOrders data for individual subscription
        setTimeout(() => {
          callback({
            dex: _params.dex || '',
            orders: [
              {
                oid: 12345,
                coin: 'BTC',
                side: 'B',
                sz: '0.5',
                origSz: '1.0',
                limitPx: '50000',
                orderType: 'Limit',
                timestamp: 1234567890000,
                isTrigger: false,
                reduceOnly: false,
                triggerCondition: '',
                triggerPx: '',
                children: [],
                isPositionTpsl: false,
                tif: null,
                cloid: null,
              },
            ],
          });
        }, 0);
        return Promise.resolve(mockSubscription);
      }),
      assetCtxs: vi.fn(() => Promise.resolve(mockSubscription)),
      fastAssetCtxs: vi.fn((_callback: any) =>
        Promise.resolve(mockSubscription),
      ),
      spotState: vi.fn((_params: any, _callback: any) =>
        Promise.resolve(mockSubscription),
      ),
    };

    mockWalletAdapter = {
      request: vi.fn(),
    };

    // Mock client service
    mockSpotClearinghouseState = vi.fn().mockResolvedValue({
      balances: [{ coin: 'USDC', total: '100.76531791', hold: '0' }],
    });

    mockClientService = {
      ensureSubscriptionClient: vi.fn().mockResolvedValue(undefined),
      getSubscriptionClient: vi.fn(() => mockSubscriptionClient),
      getInfoClient: vi.fn(() => ({
        spotClearinghouseState: mockSpotClearinghouseState,
        // Mode-aware fold gate reads userAbstraction; default to unifiedAccount
        // so existing spot-fold assertions behave as before the gate was added.
        userAbstraction: vi.fn().mockResolvedValue('unifiedAccount'),
      })),
      isTestnetMode: vi.fn(() => false),
      ensureTransportReady: vi.fn().mockResolvedValue(undefined),
      getConnectionState: vi.fn(() => 'connected'),
      // Connection epoch: bumped by the client service on every raw socket
      // close, including SDK-internal automatic reconnects.
      getConnectionEpoch: vi.fn(() => 1),
    } as any;

    // Mock wallet service
    mockWalletService = {
      createWalletAdapter: vi.fn(() => mockWalletAdapter),
      getUserAddressWithDefault: vi.fn().mockResolvedValue('0x123' as Hex),
      getAccountStreamAddress: vi.fn(
        (accountId?: CaipAccountId) =>
          (accountId?.split(':').at(-1) ?? '0x123') as Hex,
      ),
    } as any;

    service = new HyperLiquidSubscriptionService(
      mockClientService,
      mockWalletService,
      mockDeps,
      true, // hip3Enabled - test expects webData3
      [],
      [],
      [],
      undefined,
      vi.fn().mockResolvedValue([]),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });
  describe('OI Cap Subscriptions', () => {
    it('subscribes to OI cap updates successfully', async () => {
      const mockCallback = vi.fn();

      const unsubscribe = service.subscribeToOICaps({
        callback: mockCallback,
      });

      await vi.runAllTimersAsync();

      expect(mockSubscriptionClient.webData3).toHaveBeenCalled();
      expect(typeof unsubscribe).toBe('function');
    });

    it('immediately provides cached OI caps if available', async () => {
      const mockCallback = vi.fn();

      // Mock webData3 to provide OI caps data
      mockSubscriptionClient.webData3.mockImplementation(
        (_params: any, callback: any) => {
          setTimeout(() => {
            callback({
              perpDexStates: [
                {
                  clearinghouseState: { assetPositions: [] },
                  openOrders: [],
                  perpsAtOpenInterestCap: ['BTC', 'ETH'],
                },
              ],
            });
          }, 0);
          return Promise.resolve({
            unsubscribe: vi.fn().mockResolvedValue(undefined),
          });
        },
      );

      // First subscription to populate cache
      const unsubscribe1 = service.subscribeToOICaps({ callback: vi.fn() });
      await vi.runAllTimersAsync();

      // Second subscription should get cached data immediately
      const unsubscribe2 = service.subscribeToOICaps({
        callback: mockCallback,
      });

      expect(mockCallback).toHaveBeenCalledWith(['BTC', 'ETH']);

      unsubscribe1();
      unsubscribe2();
    });
  });

  describe('Account Subscriptions', () => {
    it('review: reserves wallet before reentrant client initialization', async () => {
      const callback = vi.fn();
      const result: unknown[] = [];
      mockClientService.ensureSubscriptionClient.mockImplementationOnce(
        async () => {
          try {
            result.push(
              service.subscribeToAccount({
                accountId: 'eip155:1:0x456',
                callback: vi.fn(),
              }),
            );
          } catch (error) {
            result.push(error);
          }
        },
      );
      const stopA = service.subscribeToAccount({ callback });
      await vi.runAllTimersAsync();
      expect({
        rejected: result[0] instanceof Error,
        called: callback.mock.calls.length > 0,
      }).toEqual({ rejected: true, called: true });
      stopA();
    });
    it('review: allows a new wallet after replay disconnects the old stream', async () => {
      const stopA = service.subscribeToAccount({ callback: vi.fn() });
      await vi.runAllTimersAsync();
      const stopReplay = service.subscribeToAccount({
        callback: () => service.clearAll(),
      });

      const callback = vi.fn();
      const stopB = service.subscribeToAccount({
        accountId: 'eip155:1:0x456',
        callback,
      });
      stopA();
      stopReplay();
      await vi.runAllTimersAsync();

      expect(mockSubscriptionClient.webData3).toHaveBeenNthCalledWith(
        2,
        { user: '0x456' },
        expect.any(Function),
        { onError: expect.any(Function) },
      );
      expect(callback).toHaveBeenCalled();
      stopB();
      service.subscribeToAccount({ callback: vi.fn() })();
      await vi.runAllTimersAsync();
    });

    it('subscribes to account updates successfully', async () => {
      const mockCallback = vi.fn();

      const unsubscribe = service.subscribeToAccount({
        callback: mockCallback,
      });

      await vi.runAllTimersAsync();

      expect(mockSubscriptionClient.webData3).toHaveBeenCalled();
      expect(mockCallback).toHaveBeenCalled();
      expect(typeof unsubscribe).toBe('function');
    });

    it('immediately provides cached account state if available', async () => {
      const mockCallback = vi.fn();

      // First subscription to populate cache
      const unsubscribe1 = service.subscribeToAccount({
        callback: vi.fn(),
      });
      await vi.runAllTimersAsync();

      // Second subscription should get cached data immediately
      const unsubscribe2 = service.subscribeToAccount({
        callback: mockCallback,
      });

      expect(mockCallback).toHaveBeenCalled();

      unsubscribe1();
      unsubscribe2();
    });

    it('reserves the first wallet while the shared feed is opening', async () => {
      let selectedAddress: Hex = '0x123';
      mockWalletService.getAccountStreamAddress.mockImplementation(
        (id) => (id?.split(':').at(-1) ?? selectedAddress) as Hex,
      );
      mockWalletService.getUserAddressWithDefault.mockImplementation(
        async (id) => (id?.split(':').at(-1) ?? selectedAddress) as Hex,
      );
      const first = vi.fn();
      const stopFirst = service.subscribeToAccount({
        callback: first,
        requireCompleteAccount: true,
      });

      selectedAddress = '0x456';
      expect(() => service.subscribeToAccount({ callback: vi.fn() })).toThrow(
        'PROVIDER_NOT_AVAILABLE',
      );
      await vi.runAllTimersAsync();

      expect(first).toHaveBeenLastCalledWith(expect.any(Object));
      expect(mockSubscriptionClient.webData3).toHaveBeenCalledExactlyOnceWith(
        { user: '0x123' },
        expect.any(Function),
        { onError: expect.any(Function) },
      );
      expect(mockSpotClearinghouseState).toHaveBeenCalledExactlyOnceWith({
        user: '0x123',
      });
      stopFirst();
    });

    it('reports an incompatible HyperLiquid wallet as unavailable in aggregation', async () => {
      const stopOriginal = service.subscribeToAccount({ callback: vi.fn() });
      await vi.runAllTimersAsync();
      const aggregate = new AggregatedPerpsProvider({
        providers: new Map<PerpsProviderType, PerpsProvider>([
          [
            'hyperliquid',
            {
              ...createMockHyperLiquidProvider(),
              protocolId: 'hyperliquid',
              subscribeToAccount: service.subscribeToAccount.bind(service),
            },
          ],
          [
            'lighter',
            {
              ...createMockHyperLiquidProvider(),
              protocolId: 'lighter',
              subscribeToAccount: ({ callback }: SubscribeAccountParams) => {
                callback({
                  totalBalance: '250',
                  spendableBalance: '250',
                  withdrawableBalance: '250',
                  marginUsed: '0',
                  unrealizedPnl: '0',
                  returnOnEquity: '0',
                });
                return vi.fn();
              },
            },
          ],
        ]),
        defaultProvider: 'hyperliquid',
        infrastructure: mockDeps,
      });
      const callback = vi.fn();
      const stopAggregate = aggregate.subscribeToAccount({
        accountId: 'eip155:1:0x456',
        callback,
      });

      expect(callback).toHaveBeenLastCalledWith(
        expect.objectContaining({ totalBalance: '250' }),
        expect.objectContaining({ unavailableProviders: ['hyperliquid'] }),
        'lighter',
      );
      stopAggregate();
      stopOriginal();
    });

    it('keeps its bound wallet while refusing a replay for another wallet', async () => {
      let selectedAddress: Hex = '0x123';
      mockWalletService.getAccountStreamAddress.mockImplementation(
        (id) => (id?.split(':').at(-1) ?? selectedAddress) as Hex,
      );
      mockWalletService.getUserAddressWithDefault.mockImplementation(
        async () => selectedAddress,
      );
      const original = vi.fn();
      const stopOriginal = service.subscribeToAccount({
        callback: original,
        requireCompleteAccount: true,
      });
      await vi.runAllTimersAsync();
      const initialAccount = original.mock.lastCall?.[0];
      expect(initialAccount).toEqual(expect.any(Object));

      const sameWallet = vi.fn();
      const stopSame = service.subscribeToAccount({ callback: sameWallet });
      expect(sameWallet).toHaveBeenLastCalledWith(initialAccount);

      selectedAddress = '0x456';
      const otherWallet = vi.fn();
      expect(() =>
        service.subscribeToAccount({ callback: otherWallet }),
      ).toThrow('PROVIDER_NOT_AVAILABLE');
      expect(otherWallet).not.toHaveBeenCalled();
      await vi.runAllTimersAsync();
      expect(original).toHaveBeenLastCalledWith(initialAccount);
      expect(mockSubscriptionClient.webData3).toHaveBeenCalledExactlyOnceWith(
        { user: '0x123' },
        expect.any(Function),
        { onError: expect.any(Function) },
      );
      expect(mockSubscriptionClient.spotState).not.toHaveBeenCalledWith(
        { user: '0x456' },
        expect.any(Function),
      );
      const oldSpotFrame = mockSubscriptionClient.spotState.mock.calls[0][1];
      stopSame();
      stopOriginal();

      const reopened = vi.fn();
      const stopReopened = service.subscribeToAccount({ callback: reopened });
      await vi.runAllTimersAsync();
      expect(mockSubscriptionClient.webData3).toHaveBeenLastCalledWith(
        { user: '0x456' },
        expect.any(Function),
        { onError: expect.any(Function) },
      );
      const reopenedAccount = reopened.mock.lastCall?.[0];
      expect(reopenedAccount).toEqual(
        expect.objectContaining({ spendableBalance: '100.765317' }),
      );

      oldSpotFrame({
        user: '0x123',
        spotState: { balances: [{ coin: 'USDC', total: '500', hold: '0' }] },
      });
      expect(reopened).toHaveBeenLastCalledWith(reopenedAccount);
      stopReopened();
    });

    it('publishes scaled display margin on cross positions from clearinghouse updates', async () => {
      const frames = createDeferred<(payload: unknown) => void>();
      mockSubscriptionClient.clearinghouseState.mockImplementationOnce(
        (_params: unknown, callback: (payload: unknown) => void) => {
          frames.resolve(callback);
          return Promise.resolve({
            unsubscribe: vi.fn().mockResolvedValue(undefined),
          });
        },
      );
      const callback = vi.fn();
      const unsubscribe = service.subscribeToPositions({ callback });
      const publish = await frames.promise;
      const actualAdapter = await vi.importActual<
        typeof hyperLiquidAdapterModule
      >('../../../src/utils/hyperLiquidAdapter.js');
      vi.mocked(
        hyperLiquidAdapterModule.adaptPositionFromSDK,
      ).mockImplementationOnce(actualAdapter.adaptPositionFromSDK);

      publish({
        dex: '',
        clearinghouseState: {
          assetPositions: [
            {
              type: 'oneWay',
              position: {
                coin: 'BTC',
                szi: '0.1',
                entryPx: '50000',
                positionValue: '5000',
                unrealizedPnl: '0',
                returnOnEquity: '0',
                marginUsed: '30',
                leverage: { type: 'cross', value: 10 },
                liquidationPx: '40000',
                maxLeverage: 50,
                cumFunding: { allTime: '0', sinceOpen: '0', sinceChange: '0' },
              },
            },
          ],
          marginSummary: { accountValue: '50', totalMarginUsed: '120' },
          crossMarginSummary: {
            accountValue: '50',
            totalMarginUsed: '120',
            totalNtlPos: '5000',
            totalRawUsd: '0',
          },
          withdrawable: '0',
        },
      });
      expect(callback).toHaveBeenLastCalledWith([
        expect.objectContaining({
          symbol: 'BTC',
          marginUsed: '30',
          displayMarginUsed: '12.5',
        }),
      ]);
      unsubscribe();
    });

    it("reads a DEX's live open orders only for the bound wallet on the current connection", async () => {
      const orderFrames = createDeferred<(payload: unknown) => void>();
      mockSubscriptionClient.openOrders.mockImplementation(
        (_params: unknown, callback: (payload: unknown) => void) => {
          orderFrames.resolve(callback);
          return Promise.resolve({
            unsubscribe: vi.fn().mockResolvedValue(undefined),
          });
        },
      );
      const unsubscribe = service.subscribeToOrders({ callback: vi.fn() });
      const onOrders = await orderFrames.promise;
      expect(service.getCachedOpenOrdersForDex('', '0x123')).toBeNull();

      const order = {
        oid: 7,
        coin: 'ETH',
        side: 'B',
        orderType: 'Limit',
        isTrigger: false,
        isPositionTpsl: false,
        reduceOnly: false,
        sz: '1',
        origSz: '1',
        limitPx: '1000',
        triggerPx: '0',
      };
      onOrders({ dex: '', orders: [order] });

      expect(service.getCachedOpenOrdersForDex('', '0x123')).toStrictEqual([
        order,
      ]);
      expect(service.getCachedOpenOrdersForDex('', '0x456')).toBeNull();
      expect(service.getCachedOpenOrdersForDex('xyz', '0x123')).toBeNull();
      mockClientService.getConnectionEpoch.mockReturnValue(2);
      expect(service.getCachedOpenOrdersForDex('', '0x123')).toBeNull();
      unsubscribe();
    });

    it('clears unavailable balances without reporting positions as flat', async () => {
      const accountFrames = createDeferred<(payload: unknown) => void>();
      const orderFrames = createDeferred<(payload: unknown) => void>();
      mockSubscriptionClient.clearinghouseState.mockImplementation(
        (_params: unknown, callback: (payload: unknown) => void) => {
          accountFrames.resolve(callback);
          return Promise.resolve({
            unsubscribe: vi.fn().mockResolvedValue(undefined),
          });
        },
      );
      mockSubscriptionClient.openOrders.mockImplementation(
        (_params: unknown, callback: (payload: unknown) => void) => {
          orderFrames.resolve(callback);
          return Promise.resolve({
            unsubscribe: vi.fn().mockResolvedValue(undefined),
          });
        },
      );
      const account = vi.fn();
      const positions = vi.fn();
      const unsubscribeAccount = service.subscribeToAccount({
        callback: account,
      });
      let unsubscribePositions = service.subscribeToPositions({
        callback: positions,
      });
      const onAccount = await accountFrames.promise;
      const onOrders = await orderFrames.promise;
      const healthyAccount = vi.fn();
      const unsubscribeHealthyAccount = service.subscribeToAccount({
        callback: healthyAccount,
      });
      const failure = new Error('account listener failed');
      account.mockImplementationOnce(() => {
        throw failure;
      });

      onAccount({
        dex: '',
        clearinghouseState: {
          assetPositions: [
            { position: { ...validPositionBalances, szi: '0.1' } },
          ],
          marginSummary: { accountValue: '100', totalMarginUsed: '10' },
          withdrawable: '90',
        },
      });
      expect(account).toHaveBeenCalledWith(
        expect.objectContaining({ totalBalance: expect.any(String) }),
      );
      expect(positions).toHaveBeenLastCalledWith([
        expect.objectContaining({ size: '0.1' }),
      ]);
      expect(healthyAccount).toHaveBeenCalledOnce();
      expect(service.getCachedPositionsForDex('', '0x123')).toMatchObject([
        { size: '0.1' },
      ]);
      expect(service.getCachedPositionsForDex('', '0x456')).toBeNull();
      expect(service.getFreshPositionsForAllDexs(false, '0x456')).toBeNull();
      expect(mockDeps.logger.error).toHaveBeenCalledWith(
        failure,
        expect.anything(),
      );
      unsubscribeHealthyAccount();

      const order = {
        oid: 1,
        coin: 'BTC',
        side: 'A',
        orderType: 'Trigger',
        isTrigger: true,
        isPositionTpsl: true,
        reduceOnly: true,
        sz: '0',
        origSz: '0',
        limitPx: '40000',
        triggerPx: '40000',
      };
      onOrders({ dex: '', orders: [order] });
      expect(positions).toHaveBeenLastCalledWith([
        expect.objectContaining({ stopLossCount: 1 }),
      ]);

      const survivor = vi.fn();
      const unsubscribeSurvivor = service.subscribeToPositions({
        callback: survivor,
      });
      const callbackFailure = new Error('position listener failed');
      let callsAfterInvalidation = 0;
      positions.mockImplementation(() => {
        callsAfterInvalidation += 1;
        if (callsAfterInvalidation > 1) {
          throw callbackFailure;
        }
      });
      account.mockImplementationOnce(() => {
        unsubscribePositions();
        unsubscribePositions = service.subscribeToPositions({
          callback: positions,
        });
      });
      expect(() =>
        onAccount({ dex: '', clearinghouseState: {} }),
      ).not.toThrow();
      expect(account).toHaveBeenLastCalledWith(null);
      expect(callsAfterInvalidation).toBe(1);
      expect(survivor).toHaveBeenLastCalledWith([
        expect.objectContaining({
          stopLossOrders: [
            expect.objectContaining({ coverageUnavailable: true }),
          ],
        }),
      ]);
      unsubscribeSurvivor();
      positions.mockImplementation(() => undefined);
      expect(service.getFreshPositionsForAllDexs()).toBeNull();
      expect(positions).toHaveBeenLastCalledWith([
        expect.objectContaining({
          stopLossOrders: [
            expect.objectContaining({
              orderId: '1',
              triggerPrice: '40000',
              coverageUnavailable: true,
            }),
          ],
        }),
      ]);
      onOrders({ dex: '', orders: [order] });
      expect(hyperLiquidAdapterModule.adaptOrderFromSDK).toHaveBeenCalledWith(
        order,
        undefined,
      );
      expect(positions).toHaveBeenLastCalledWith([
        expect.objectContaining({ size: '0.1' }),
      ]);

      expect(positions).toHaveBeenLastCalledWith([
        expect.objectContaining({
          stopLossCount: 1,
          takeProfitCount: 0,
          stopLossOrders: [
            expect.objectContaining({
              size: '0',
              isPartial: false,
              coverageUnavailable: true,
            }),
          ],
        }),
      ]);
      const shortStop = {
        ...order,
        oid: 2,
        side: 'B',
        orderType: 'Stop Market',
      };
      onOrders({ dex: '', orders: [shortStop] });
      expect(
        service.getOrdersCacheIfInitialized(true, {
          userAddress: '0x123',
        }),
      ).toMatchObject([{ orderId: '2' }]);
      expect(
        service.getOrdersCacheIfInitialized(true, {
          userAddress: '0x456',
        }),
      ).toBeNull();
      expect(
        service.getOrdersCacheIfInitialized(true, {
          userAddress: '0x123',
          requirePositionSizes: true,
        }),
      ).toBeNull();
      expect(positions).toHaveBeenLastCalledWith([
        expect.objectContaining({ stopLossCount: 0, takeProfitCount: 0 }),
      ]);

      onOrders({ dex: '', orders: [] });
      expect(positions).toHaveBeenLastCalledWith([
        expect.objectContaining({
          size: '0.1',
          stopLossCount: 0,
          stopLossOrders: [],
        }),
      ]);

      onOrders({ dex: '', orders: [order] });
      const actualAdapter = await vi.importActual<
        typeof hyperLiquidAdapterModule
      >('../../../src/utils/hyperLiquidAdapter.js');
      vi.mocked(
        hyperLiquidAdapterModule.adaptOrderFromSDK,
      ).mockImplementationOnce(actualAdapter.adaptOrderFromSDK);
      onAccount({
        dex: '',
        clearinghouseState: {
          assetPositions: [
            { position: { ...validPositionBalances, szi: '0.25' } },
          ],
          marginSummary: { accountValue: '100', totalMarginUsed: '10' },
          withdrawable: '90',
        },
      });
      expect(
        service.getOrdersCacheIfInitialized(true, {
          userAddress: '0x123',
          requirePositionSizes: true,
        }),
      ).toMatchObject([{ orderId: '1', size: '0.25' }]);

      const recoveredProtection =
        positions.mock.lastCall?.[0][0].stopLossOrders[0];
      expect(recoveredProtection).toMatchObject({ size: '0.25' });
      expect(recoveredProtection).not.toHaveProperty('coverageUnavailable');

      const restoredFrames = createDeferred<(payload: unknown) => void>();
      mockSubscriptionClient.clearinghouseState.mockImplementationOnce(
        (_params: unknown, callback: (payload: unknown) => void) => {
          restoredFrames.resolve(callback);
          return Promise.resolve({
            unsubscribe: vi.fn().mockResolvedValue(undefined),
          });
        },
      );
      await service.restoreSubscriptions();
      const onRestoredAccount = await restoredFrames.promise;
      onRestoredAccount({ dex: '', clearinghouseState: {} });
      expect(positions).toHaveBeenLastCalledWith([
        expect.objectContaining({
          size: '0.25',
          stopLossOrders: [
            expect.objectContaining({ coverageUnavailable: true }),
          ],
        }),
      ]);

      unsubscribePositions();
      unsubscribeAccount();
    });

    it('removes a position registration if the cached replay throws', async () => {
      const accountFrames = createDeferred<(payload: unknown) => void>();
      mockSubscriptionClient.clearinghouseState.mockImplementation(
        (_params: unknown, callback: (payload: unknown) => void) => {
          accountFrames.resolve(callback);
          return Promise.resolve({
            unsubscribe: vi.fn().mockResolvedValue(undefined),
          });
        },
      );
      const livePositions = vi.fn();
      const survivor = vi.fn();
      const cleanup = service.subscribeToPositions({ callback: livePositions });
      const cleanupSurvivor = service.subscribeToPositions({
        callback: survivor,
      });
      const onAccount = await accountFrames.promise;
      const emit = (size: string) => {
        onAccount({
          dex: '',
          clearinghouseState: {
            assetPositions: [
              { position: { ...validPositionBalances, szi: size } },
            ],
            marginSummary: { accountValue: '100', totalMarginUsed: '10' },
            withdrawable: '90',
          },
        });
      };
      emit('0.1');
      expect(livePositions).toHaveBeenCalledOnce();

      const callbackFailure = new Error('cached positions callback failed');
      livePositions.mockImplementationOnce(() => {
        throw callbackFailure;
      });
      expect(() =>
        service.subscribeToPositions({ callback: livePositions }),
      ).toThrow(callbackFailure);
      cleanup();
      emit('0.25');
      expect(livePositions).toHaveBeenCalledTimes(2);
      expect(survivor).toHaveBeenLastCalledWith([
        expect.objectContaining({ size: '0.25' }),
      ]);
      cleanupSurvivor();
    });

    it('tears down the stream if cached replay removes its last other listener and throws', async () => {
      const accountFrames = createDeferred<(payload: unknown) => void>();
      const unsubscribeStream = vi.fn().mockResolvedValue(undefined);
      mockSubscriptionClient.clearinghouseState.mockImplementation(
        (_params: unknown, callback: (payload: unknown) => void) => {
          accountFrames.resolve(callback);
          return Promise.resolve({ unsubscribe: unsubscribeStream });
        },
      );
      const callback = vi.fn();
      const unsubscribe = service.subscribeToPositions({ callback });
      const onAccount = await accountFrames.promise;
      onAccount({
        dex: '',
        clearinghouseState: {
          assetPositions: [
            { position: { ...validPositionBalances, szi: '0.1' } },
          ],
          marginSummary: { accountValue: '100', totalMarginUsed: '10' },
          withdrawable: '90',
        },
      });
      await vi.runAllTimersAsync();

      const replayError = new Error('cached positions callback failed');
      callback.mockImplementationOnce(() => {
        unsubscribe();
        throw replayError;
      });
      expect(() => service.subscribeToPositions({ callback })).toThrow(
        replayError,
      );
      expect(unsubscribeStream).toHaveBeenCalledOnce();
      expect(service.getCachedPositions()).toBeNull();
    });

    it('does not republish a snapshot after a listener retires the stream', async () => {
      const accountFrames = createDeferred<(payload: unknown) => void>();
      const unsubscribeStream = vi.fn().mockResolvedValue(undefined);
      mockSubscriptionClient.clearinghouseState.mockImplementation(
        (_params: unknown, callback: (payload: unknown) => void) => {
          accountFrames.resolve(callback);
          return Promise.resolve({ unsubscribe: unsubscribeStream });
        },
      );
      const account = vi.fn();
      const unsubscribe = service.subscribeToAccount({ callback: account });
      const onAccount = await accountFrames.promise;
      await vi.runAllTimersAsync();
      const emit = () => {
        onAccount({
          dex: '',
          clearinghouseState: {
            assetPositions: [
              { position: { ...validPositionBalances, szi: '0.1' } },
            ],
            marginSummary: { accountValue: '100', totalMarginUsed: '10' },
            withdrawable: '90',
          },
        });
      };
      emit();

      const replayError = new Error('cached replay failed');
      account.mockImplementationOnce(() => {
        expect(() =>
          service.subscribeToPositions({
            callback: () => {
              unsubscribe();
              throw replayError;
            },
          }),
        ).toThrow(replayError);
      });
      vi.mocked(adaptAccountStateFromSDK).mockReturnValueOnce({
        spendableBalance: '1001.00',
        withdrawableBalance: '1001.00',
        marginUsed: '500.00',
        unrealizedPnl: '100.00',
        returnOnEquity: '20.0',
        totalBalance: '10101.00',
      });
      emit();
      expect(unsubscribeStream).toHaveBeenCalledOnce();
      const next = vi.fn();
      const unsubscribeNext = service.subscribeToPositions({ callback: next });
      expect(next).not.toHaveBeenCalled();
      unsubscribeNext();
    });

    it('does not replay orders after the position callback retires the stream', async () => {
      const accountFrames = createDeferred<(payload: unknown) => void>();
      mockSubscriptionClient.clearinghouseState.mockImplementation(
        (_params: unknown, callback: (payload: unknown) => void) => {
          accountFrames.resolve(callback);
          return Promise.resolve({
            unsubscribe: vi.fn().mockResolvedValue(undefined),
          });
        },
      );
      mockSubscriptionClient.openOrders.mockResolvedValue({
        unsubscribe: vi.fn().mockResolvedValue(undefined),
      });
      const unsubscribe = service.subscribeToPositions({
        callback: () => unsubscribe(),
      });
      const onAccount = await accountFrames.promise;
      await vi.runAllTimersAsync();
      onAccount({
        dex: '',
        clearinghouseState: {
          assetPositions: [
            { position: { ...validPositionBalances, szi: '0.1' } },
          ],
          marginSummary: { accountValue: '100', totalMarginUsed: '10' },
          withdrawable: '90',
        },
      });

      const orders = vi.fn();
      const unsubscribeOrders = service.subscribeToOrders({ callback: orders });
      expect(orders).not.toHaveBeenCalled();
      expect(service.getOrdersCacheIfInitialized()).toBeNull();
      unsubscribeOrders();
    });

    it('does not initialize the order stream from a malformed clearinghouse frame', async () => {
      const frames = createDeferred<(payload: unknown) => void>();
      mockSubscriptionClient.clearinghouseState.mockImplementation(
        (_params: unknown, callback: (payload: unknown) => void) => {
          frames.resolve(callback);
          return Promise.resolve({
            unsubscribe: vi.fn().mockResolvedValue(undefined),
          });
        },
      );
      mockSubscriptionClient.openOrders.mockResolvedValue({
        unsubscribe: vi.fn().mockResolvedValue(undefined),
      });
      const orders = vi.fn();
      const unsubscribe = service.subscribeToOrders({ callback: orders });
      const onAccount = await frames.promise;
      onAccount({
        dex: '',
        clearinghouseState: {
          assetPositions: [],
          marginSummary: { accountValue: '100', totalMarginUsed: '0' },
          withdrawable: '100',
        },
      });
      onAccount({ dex: '', clearinghouseState: {} });

      expect(orders).not.toHaveBeenCalled();
      expect(service.getOrdersCacheIfInitialized()).toBeNull();
      unsubscribe();
    });

    it('invalidates a balance replayed after an OI-only subscription warmed the cache', async () => {
      const frames = createDeferred<(payload: unknown) => void>();
      mockSubscriptionClient.clearinghouseState.mockImplementation(
        (_params: unknown, callback: (payload: unknown) => void) => {
          frames.resolve(callback);
          return Promise.resolve({
            unsubscribe: vi.fn().mockResolvedValue(undefined),
          });
        },
      );
      const unsubscribeOi = service.subscribeToOICaps({ callback: vi.fn() });
      const onAccount = await frames.promise;
      onAccount({
        dex: '',
        clearinghouseState: {
          assetPositions: [],
          marginSummary: { accountValue: '100', totalMarginUsed: '0' },
          withdrawable: '100',
        },
      });

      const callback = vi.fn();
      const unsubscribeAccount = service.subscribeToAccount({ callback });
      expect(callback).toHaveBeenCalledWith(
        expect.objectContaining({
          totalBalance: expect.any(String),
        }),
      );
      onAccount({ dex: '', clearinghouseState: {} });
      expect(callback).toHaveBeenLastCalledWith(null);

      unsubscribeAccount();
      unsubscribeOi();
    });

    it('reports DEX coverage for positions only once that DEX has published', async () => {
      // closePosition treats a cache miss as "position closed" only for a
      // covered DEX, so coverage must be false until data arrives
      expect(service.getCachedPositionsForDex('')).toBeNull();
      expect(service.getFreshPositionsForAllDexs()).toBeNull();

      const unsubscribe = service.subscribeToAccount({ callback: vi.fn() });
      await vi.runAllTimersAsync();

      expect(service.getCachedPositionsForDex('')).not.toBeNull();
      expect(service.getFreshPositionsForAllDexs()).not.toBeNull();
      // No HIP-3 DEX published, so a miss there proves nothing
      expect(service.getCachedPositionsForDex('xyz')).toBeNull();

      unsubscribe();
    });

    describe('requireCompleteAccount', () => {
      const publishAccount = (
        callbacks: Map<string, (payload: unknown) => void>,
        dex: string,
        accountValue: string,
      ): void => {
        callbacks.get(dex)?.({
          dex,
          clearinghouseState: {
            assetPositions: [],
            marginSummary: { accountValue, totalMarginUsed: '0' },
            withdrawable: accountValue,
          },
        });
      };

      const createHip3Service = async (
        failingDex?: string,
      ): Promise<{
        hip3Service: HyperLiquidSubscriptionService;
        callbacks: Map<string, (payload: unknown) => void>;
      }> => {
        const callbacks = new Map<string, (payload: unknown) => void>();
        mockSubscriptionClient.clearinghouseState.mockImplementation(
          (params: any, callback: (payload: unknown) => void) => {
            const dex = params.dex || '';
            if (dex === failingDex) {
              return Promise.reject(new Error(`${dex} unavailable`));
            }
            callbacks.set(dex, callback);
            return Promise.resolve({
              unsubscribe: vi.fn().mockResolvedValue(undefined),
            });
          },
        );
        const hip3Service = new HyperLiquidSubscriptionService(
          mockClientService,
          mockWalletService,
          mockDeps,
          true,
        );
        await hip3Service.updateFeatureFlags(true, ['xyz'], [], []);
        return { hip3Service, callbacks };
      };

      const crossSpotState = (
        total: string,
      ): SpotClearinghouseStateResponse => ({
        balances: [{ coin: 'USDC', token: 0, total, hold: '0', entryNtl: '0' }],
      });

      const mockCrossAccount = (): void => {
        vi.mocked(adaptAccountStateFromSDK).mockReturnValue({
          totalBalance: '400',
          spendableBalance: '370',
          withdrawableBalance: '370',
          marginUsed: '30',
          unrealizedPnl: '0',
          returnOnEquity: '0',
          crossMarginSummary: {
            accountValue: '400',
            maintenanceMargin: '10',
            marginUsed: '30',
            notional: '1200',
          },
        });
      };

      it.each([
        { scenario: 'uses current', newEpoch: false },
        { scenario: 'rejects old-connection', newEpoch: true },
      ])(
        '$scenario initial REST spot for Unified Cross',
        async ({ newEpoch }) => {
          const spot = createDeferred<SpotClearinghouseStateResponse>();
          mockSpotClearinghouseState.mockReturnValueOnce(spot.promise);
          mockClientService.getInfoClient.mockReturnValue({
            userAbstraction: vi.fn().mockResolvedValue('unifiedAccount'),
            spotClearinghouseState: mockSpotClearinghouseState,
          } as never);
          mockCrossAccount();
          const { hip3Service, callbacks } = await createHip3Service();
          const user = '0x123';
          const unsubscribe = hip3Service.subscribeToAccount({
            callback: vi.fn(),
          });
          await vi.runAllTimersAsync();
          expect(mockSpotClearinghouseState.mock.calls).toStrictEqual([
            [{ user }],
          ]);

          if (newEpoch) {
            mockClientService.getConnectionEpoch.mockReturnValue(2);
          }
          mockSubscriptionClient.webData3.mock.lastCall[1]({
            userState: { user, abstraction: 'unifiedAccount' },
            perpDexStates: [],
          });
          publishAccount(callbacks, '', '400');
          publishAccount(callbacks, 'xyz', '400');
          expect(
            hip3Service.getFreshCrossMarginContext(user, 'BTC'),
          ).toBeNull();

          spot.resolve(crossSpotState('175'));
          await vi.runAllTimersAsync();
          const context = hip3Service.getFreshCrossMarginContext(user, 'BTC');
          if (newEpoch) {
            expect(context).toBeNull();
          } else {
            expect(context).toMatchObject({ spotCollateral: '175' });
          }
          expect(mockSpotClearinghouseState).toHaveBeenCalledTimes(1);
          unsubscribe();
        },
      );

      const startStandardCrossStream = async () => {
        const refresh = createDeferred<SpotClearinghouseStateResponse>();
        mockSpotClearinghouseState
          .mockResolvedValueOnce(crossSpotState('100'))
          .mockReturnValueOnce(refresh.promise);
        const userAbstraction = vi.fn().mockResolvedValue('disabled');
        mockClientService.getInfoClient.mockReturnValue({
          userAbstraction,
          spotClearinghouseState: mockSpotClearinghouseState,
        } as never);
        mockCrossAccount();
        const { hip3Service, callbacks } = await createHip3Service();
        const user = '0x123';
        const unsubscribe = hip3Service.subscribeToAccount({
          callback: vi.fn(),
        });
        await vi.runAllTimersAsync();
        const publishMode = (abstraction: string, address = user) =>
          mockSubscriptionClient.webData3.mock.lastCall[1]({
            userState: { user: address, abstraction },
            perpDexStates: [],
          });
        const publishSpot = mockSubscriptionClient.spotState.mock.lastCall[1];
        publishMode('disabled');
        publishSpot({ user, spotState: crossSpotState('100') });
        publishAccount(callbacks, '', '400');
        publishAccount(callbacks, 'xyz', '400');
        await vi.runAllTimersAsync();
        expect(
          hip3Service.getFreshCrossMarginContext(user, 'BTC'),
        ).toMatchObject({
          spotCollateral: '0',
        });

        return {
          hip3Service,
          callbacks,
          user,
          userAbstraction,
          refresh,
          publishMode,
          publishSpot,
          unsubscribe,
        };
      };

      it('refreshes spot once when Unified account slices arrive without a spot tick', async () => {
        const {
          hip3Service,
          callbacks,
          user,
          userAbstraction,
          refresh,
          publishMode,
          unsubscribe,
        } = await startStandardCrossStream();
        const priorModeReads = userAbstraction.mock.calls.length;

        publishMode('unifiedAccount');
        publishMode('unifiedAccount');
        expect(hip3Service.getFreshCrossMarginContext(user, 'BTC')).toBeNull();
        publishAccount(callbacks, '', '400');
        refresh.resolve(crossSpotState('175'));
        await vi.runAllTimersAsync();
        expect(hip3Service.getFreshCrossMarginContext(user, 'BTC')).toBeNull();
        publishAccount(callbacks, 'xyz', '400');

        expect(
          hip3Service.getFreshCrossMarginContext(user, 'BTC'),
        ).toMatchObject({
          spotCollateral: '175',
        });
        expect(mockSpotClearinghouseState.mock.calls).toStrictEqual([
          [{ user }],
          [{ user }],
        ]);
        expect(userAbstraction).toHaveBeenCalledTimes(priorModeReads);
        unsubscribe();
      });

      it.each(['mode', 'wallet', 'connection', 'spot tick'] as const)(
        'rejects an overtaken mode-transition spot result after a %s change',
        async (change) => {
          const {
            hip3Service,
            callbacks,
            user,
            userAbstraction,
            refresh,
            publishMode,
            publishSpot,
            unsubscribe,
          } = await startStandardCrossStream();
          const nextRefresh = createDeferred<SpotClearinghouseStateResponse>();
          let currentUser = user;
          let stop = unsubscribe;
          publishMode('unifiedAccount');
          expect(mockSpotClearinghouseState).toHaveBeenCalledTimes(2);

          if (change === 'mode') {
            mockSpotClearinghouseState.mockReturnValueOnce(nextRefresh.promise);
            publishMode('disabled');
            publishMode('unifiedAccount');
          } else if (change === 'wallet') {
            unsubscribe();
            currentUser = '0x456';
            userAbstraction.mockResolvedValue('unifiedAccount');
            stop = hip3Service.subscribeToAccount({
              accountId: 'eip155:1:0x456',
              callback: vi.fn(),
            });
            await vi.runAllTimersAsync();
            publishMode('unifiedAccount', currentUser);
            mockSubscriptionClient.spotState.mock.lastCall[1]({
              user: currentUser,
              spotState: crossSpotState('230'),
            });
            publishSpot({ user, spotState: crossSpotState('999') });
          } else if (change === 'connection') {
            mockClientService.getConnectionEpoch.mockReturnValue(2);
            publishMode('unifiedAccount');
          } else {
            publishSpot({ user, spotState: crossSpotState('220') });
          }
          publishAccount(callbacks, '', '400');
          publishAccount(callbacks, 'xyz', '400');

          refresh.resolve(crossSpotState('175'));
          await vi.runAllTimersAsync();
          const current = hip3Service.getFreshCrossMarginContext(
            currentUser,
            'BTC',
          );
          if (change === 'spot tick') {
            expect(current).toMatchObject({ spotCollateral: '220' });
          } else if (change === 'wallet') {
            expect(current).toMatchObject({ spotCollateral: '230' });
          } else {
            expect(current).toBeNull();
          }
          if (change === 'mode') {
            nextRefresh.resolve(crossSpotState('250'));
            await vi.runAllTimersAsync();
            expect(
              hip3Service.getFreshCrossMarginContext(user, 'BTC'),
            ).toMatchObject({
              spotCollateral: '250',
            });
          }
          stop();
        },
      );

      it('uses only current, mode-compatible Cross inputs from the required DEXs', async () => {
        const staleMode = createDeferred<'disabled'>();
        const staleSpot = createDeferred<SpotClearinghouseStateResponse>();
        mockClientService.getInfoClient.mockReturnValue({
          userAbstraction: vi
            .fn()
            .mockReturnValueOnce(staleMode.promise)
            .mockResolvedValue('unifiedAccount'),
          spotClearinghouseState: vi.fn().mockReturnValue(staleSpot.promise),
        } as never);
        vi.mocked(parseAssetName).mockImplementation((symbol) => ({
          symbol,
          dex: symbol.split(':').length > 1 ? symbol.split(':')[0] : null,
        }));
        const crossSummary = {
          accountValue: '400',
          maintenanceMargin: '10',
          marginUsed: '30',
          notional: '1200',
        };
        vi.mocked(adaptAccountStateFromSDK).mockReturnValue({
          totalBalance: '400',
          spendableBalance: '370',
          withdrawableBalance: '370',
          marginUsed: '30',
          unrealizedPnl: '0',
          returnOnEquity: '0',
          crossMarginSummary: crossSummary,
        });

        const { hip3Service, callbacks } = await createHip3Service();
        const onAccount = vi.fn();
        const unsubscribe = hip3Service.subscribeToAccount({
          callback: onAccount,
        });
        await vi.runAllTimersAsync();
        const user = '0x123';
        const publishMode = mockSubscriptionClient.webData3.mock.calls[0][1];
        const publishSpot = mockSubscriptionClient.spotState.mock.calls[0][1];
        const spot = {
          user,
          spotState: {
            balances: [{ coin: 'USDC', token: 0, total: '150', hold: '50' }],
          },
        };
        publishMode({
          userState: { user, abstraction: 'unifiedAccount' },
          perpDexStates: [],
        });
        publishAccount(callbacks, '', '400');
        publishSpot(spot);
        expect(hip3Service.getFreshCrossMarginContext(user, 'BTC')).toBeNull();
        expect(
          hip3Service.getFreshCrossMarginContext(user, 'xyz:TSLA'),
        ).toBeNull();
        publishAccount(callbacks, 'xyz', '400');

        const unified = {
          summary: {
            accountValue: '800',
            maintenanceMargin: '20',
            marginUsed: '60',
            notional: '2400',
          },
          spotCollateral: '100',
          hasPosition: false,
        };
        expect(
          hip3Service.getFreshCrossMarginContext(user, 'xyz:TSLA'),
        ).toStrictEqual(unified);
        expect(
          hip3Service.getFreshCrossMarginContext(user, 'other:TSLA'),
        ).toBeNull();
        expect(
          hip3Service.getFreshCrossMarginContext('0x456', 'BTC'),
        ).toBeNull();

        staleMode.resolve('disabled');
        staleSpot.resolve({ balances: [] });
        await vi.runAllTimersAsync();
        expect(onAccount).toHaveBeenLastCalledWith(
          expect.objectContaining({
            accountMode: 'unifiedAccount',
            spotCollateral: '100',
          }),
        );
        expect(
          hip3Service.getFreshCrossMarginContext(user, 'BTC'),
        ).toStrictEqual(unified);

        publishMode({
          userState: { user, abstraction: 'default' },
          perpDexStates: [],
        });
        expect(hip3Service.getFreshCrossMarginContext(user, 'BTC')).toBeNull();
        publishAccount(callbacks, '', '400');
        expect(
          hip3Service.getFreshCrossMarginContext(user, 'BTC'),
        ).toStrictEqual({
          summary: crossSummary,
          spotCollateral: '0',
          hasPosition: false,
        });
        expect(
          hip3Service.getFreshCrossMarginContext(user, 'xyz:TSLA'),
        ).toBeNull();

        mockClientService.getConnectionEpoch.mockReturnValue(2);
        publishAccount(callbacks, '', '400');
        expect(hip3Service.getFreshCrossMarginContext(user, 'BTC')).toBeNull();
        publishMode({
          userState: { user, abstraction: 'unifiedAccount' },
          perpDexStates: [],
        });
        publishAccount(callbacks, '', '400');
        publishAccount(callbacks, 'xyz', '400');
        expect(hip3Service.getFreshCrossMarginContext(user, 'BTC')).toBeNull();
        publishSpot(spot);
        expect(
          hip3Service.getFreshCrossMarginContext(user, 'BTC'),
        ).toStrictEqual(unified);
        unsubscribe();
      });

      it('emits null while a configured DEX account subscription has failed', async () => {
        const { hip3Service, callbacks } = await createHip3Service('xyz');
        const strict = vi.fn();
        const lenient = vi.fn();
        const unsubscribeStrict = hip3Service.subscribeToAccount({
          callback: strict,
          requireCompleteAccount: true,
        });
        const unsubscribeLenient = hip3Service.subscribeToAccount({
          callback: lenient,
        });
        await vi.runAllTimersAsync();

        publishAccount(callbacks, '', '10000');
        await vi.runAllTimersAsync();

        // A lenient caller keeps the reachable DEX total; a strict caller
        // never sees it as the venue's balance.
        expect(
          Object.keys(lenient.mock.lastCall?.[0].subAccountBreakdown),
        ).toStrictEqual(['main']);
        expect(strict).toHaveBeenCalled();
        expect(strict.mock.calls.every(([account]) => account === null)).toBe(
          true,
        );

        unsubscribeStrict();
        unsubscribeLenient();
      });

      it('keeps an aggregate incomplete while one HyperLiquid DEX subscription has failed', async () => {
        const { hip3Service, callbacks } = await createHip3Service('xyz');
        const lighterAccount = {
          totalBalance: '250',
          spendableBalance: '250',
          withdrawableBalance: '250',
          marginUsed: '0',
          unrealizedPnl: '0',
          returnOnEquity: '0',
        };
        const aggregatedProvider = new AggregatedPerpsProvider({
          providers: new Map<PerpsProviderType, PerpsProvider>([
            [
              'hyperliquid',
              {
                protocolId: 'hyperliquid',
                subscribeToAccount: (params: SubscribeAccountParams) =>
                  hip3Service.subscribeToAccount(params),
              } as unknown as PerpsProvider,
            ],
            [
              'lighter',
              {
                protocolId: 'lighter',
                subscribeToAccount: ({ callback }: SubscribeAccountParams) => {
                  callback(lighterAccount);
                  return () => undefined;
                },
              } as unknown as PerpsProvider,
            ],
          ]),
          defaultProvider: 'hyperliquid',
          infrastructure: createMockInfrastructure(),
        });
        const callback = vi.fn();
        const unsubscribe = aggregatedProvider.subscribeToAccount({
          callback,
        });
        await vi.runAllTimersAsync();

        publishAccount(callbacks, '', '10000');
        await vi.runAllTimersAsync();

        // The main DEX alone is not HyperLiquid's balance, so the total is
        // Lighter's and the aggregate says it is not the whole portfolio.
        const [account, aggregate] = callback.mock.lastCall ?? [];
        expect(aggregate).toMatchObject({
          status: 'partial',
          availableProviders: ['lighter'],
        });
        expect(account?.providerStates?.hyperliquid?.status).not.toBe(
          'available',
        );
        expect(account?.totalBalance).toBe('250');

        unsubscribe();
      });

      it('emits the account once every configured DEX and the spot balance have loaded', async () => {
        const { hip3Service, callbacks } = await createHip3Service();
        const strict = vi.fn();
        const unsubscribe = hip3Service.subscribeToAccount({
          callback: strict,
          requireCompleteAccount: true,
        });
        await vi.runAllTimersAsync();

        publishAccount(callbacks, '', '10000');
        publishAccount(callbacks, 'xyz', '500');
        await vi.runAllTimersAsync();

        expect(strict).toHaveBeenLastCalledWith(
          expect.objectContaining({
            subAccountBreakdown: expect.objectContaining({
              main: expect.anything(),
              xyz: expect.anything(),
            }),
          }),
        );

        // A late subscriber replays the cached complete account.
        const late = vi.fn();
        const unsubscribeLate = hip3Service.subscribeToAccount({
          callback: late,
          requireCompleteAccount: true,
        });
        expect(late).toHaveBeenCalledWith(strict.mock.lastCall?.[0]);

        unsubscribe();
        unsubscribeLate();
      });

      it('does not replay a pre-reconnect account as complete until every DEX republishes', async () => {
        const { hip3Service, callbacks } = await createHip3Service();
        const strict = vi.fn();
        const unsubscribe = hip3Service.subscribeToAccount({
          callback: strict,
          requireCompleteAccount: true,
        });
        await vi.runAllTimersAsync();
        publishAccount(callbacks, '', '10000');
        publishAccount(callbacks, 'xyz', '500');
        await vi.runAllTimersAsync();
        expect(strict.mock.lastCall?.[0]).not.toBeNull();

        // A reconnect retires the epoch; the per-DEX caches survive it.
        mockClientService.getConnectionEpoch = vi.fn(() => 2);
        const late = vi.fn();
        const unsubscribeLate = hip3Service.subscribeToAccount({
          callback: late,
          requireCompleteAccount: true,
        });
        expect(late).toHaveBeenCalledWith(null);

        // Only the main DEX has published on the new connection.
        publishAccount(callbacks, '', '10001');
        await vi.runAllTimersAsync();
        expect(late.mock.calls.every(([account]) => account === null)).toBe(
          true,
        );

        publishAccount(callbacks, 'xyz', '501');
        await vi.runAllTimersAsync();
        expect(late).toHaveBeenLastCalledWith(
          expect.objectContaining({
            subAccountBreakdown: expect.objectContaining({
              main: expect.anything(),
              xyz: expect.anything(),
            }),
          }),
        );

        unsubscribe();
        unsubscribeLate();
      });

      it('emits null until the spot balance loads, then the account', async () => {
        mockSpotClearinghouseState.mockRejectedValue(new Error('spot down'));
        const { hip3Service, callbacks } = await createHip3Service();
        const strict = vi.fn();
        const lenient = vi.fn();
        const unsubscribeStrict = hip3Service.subscribeToAccount({
          callback: strict,
          requireCompleteAccount: true,
        });
        const unsubscribeLenient = hip3Service.subscribeToAccount({
          callback: lenient,
        });
        await vi.runAllTimersAsync();

        publishAccount(callbacks, '', '10000');
        publishAccount(callbacks, 'xyz', '500');
        await vi.runAllTimersAsync();

        expect(lenient).toHaveBeenLastCalledWith(expect.any(Object));
        expect(strict).toHaveBeenLastCalledWith(null);

        const spotListener = mockSubscriptionClient.spotState.mock.calls[0][1];
        spotListener({
          user: '0x123',
          spotState: { balances: [] },
        });
        await vi.runAllTimersAsync();

        // An empty spot balance changes no total, but the account is now
        // complete, so the strict subscriber still receives it.
        expect(strict).toHaveBeenLastCalledWith(
          expect.objectContaining({ withdrawableBalance: expect.any(String) }),
        );

        unsubscribeStrict();
        unsubscribeLenient();
      });
    });

    it('requires every configured position DEX even when an order subscription fails', async () => {
      const callbacks = new Map<string, (payload: unknown) => void>();
      mockSubscriptionClient.clearinghouseState.mockImplementation(
        (params: any, callback: (payload: unknown) => void) => {
          callbacks.set(params.dex || '', callback);
          return Promise.resolve({
            unsubscribe: vi.fn().mockResolvedValue(undefined),
          });
        },
      );
      mockSubscriptionClient.openOrders.mockImplementation(
        (params: any, _callback: (payload: unknown) => void) =>
          (params.dex || '') === 'xyz'
            ? Promise.reject(new Error('xyz orders unavailable'))
            : Promise.resolve({
                unsubscribe: vi.fn().mockResolvedValue(undefined),
              }),
      );
      const hip3Service = new HyperLiquidSubscriptionService(
        mockClientService,
        mockWalletService,
        mockDeps,
        true,
      );
      await hip3Service.updateFeatureFlags(true, ['xyz'], [], []);

      const unsubscribe = hip3Service.subscribeToAccount({
        callback: vi.fn(),
      });
      await vi.runAllTimersAsync();

      callbacks.get('')?.({
        dex: '',
        clearinghouseState: {
          assetPositions: [],
          marginSummary: { accountValue: '10000', totalMarginUsed: '0' },
          withdrawable: '10000',
        },
      });
      await vi.runAllTimersAsync();
      expect(hip3Service.getFreshPositionsForAllDexs()).toBeNull();

      callbacks.get('xyz')?.({
        dex: 'xyz',
        clearinghouseState: {
          assetPositions: [],
          marginSummary: { accountValue: '0', totalMarginUsed: '0' },
          withdrawable: '0',
        },
      });
      await vi.runAllTimersAsync();
      expect(hip3Service.getFreshPositionsForAllDexs()).toStrictEqual([]);

      unsubscribe();
    });

    it('marks the account partial until a DEX that only sent orders publishes its account state', async () => {
      const accountCallbacks = new Map<string, (payload: unknown) => void>();
      const orderCallbacks = new Map<string, (payload: unknown) => void>();
      mockSubscriptionClient.clearinghouseState.mockImplementation(
        (params: any, callback: (payload: unknown) => void) => {
          accountCallbacks.set(params.dex || '', callback);
          return Promise.resolve({
            unsubscribe: vi.fn().mockResolvedValue(undefined),
          });
        },
      );
      mockSubscriptionClient.openOrders.mockImplementation(
        (params: any, callback: (payload: unknown) => void) => {
          orderCallbacks.set(params.dex || '', callback);
          return Promise.resolve({
            unsubscribe: vi.fn().mockResolvedValue(undefined),
          });
        },
      );
      const hip3Service = new HyperLiquidSubscriptionService(
        mockClientService,
        mockWalletService,
        mockDeps,
        true,
      );
      await hip3Service.updateFeatureFlags(true, ['xyz'], [], []);
      const accountCallback = vi.fn();
      const unsubscribeAccount = hip3Service.subscribeToAccount({
        callback: accountCallback,
      });
      const unsubscribeOrders = hip3Service.subscribeToOrders({
        callback: vi.fn(),
      });
      await vi.runAllTimersAsync();
      const clearinghouseState = {
        assetPositions: [],
        marginSummary: { accountValue: '100', totalMarginUsed: '0' },
        withdrawable: '100',
      };

      accountCallbacks.get('')?.({ dex: '', clearinghouseState });
      await vi.runAllTimersAsync();
      expect(accountCallback.mock.calls.at(-1)?.[0]).toMatchObject({
        unavailableSubAccounts: ['xyz'],
      });

      orderCallbacks.get('xyz')?.({ dex: 'xyz', orders: [] });
      accountCallbacks.get('xyz')?.({
        dex: 'xyz',
        clearinghouseState: {
          ...clearinghouseState,
          marginSummary: { accountValue: 'bad', totalMarginUsed: '' },
        },
      });
      expect(accountCallback.mock.lastCall?.[0]).toMatchObject({
        unavailableSubAccounts: ['xyz'],
      });

      accountCallbacks.get('xyz')?.({ dex: 'xyz', clearinghouseState });
      await vi.runAllTimersAsync();
      expect(accountCallback.mock.calls.at(-1)?.[0]).not.toHaveProperty(
        'unavailableSubAccounts',
      );

      vi.mocked(adaptAccountStateFromSDK).mockImplementationOnce(() => ({
        spendableBalance: '1000.00',
        withdrawableBalance: '1000.00',
        marginUsed: '500.00',
        unrealizedPnl: '100.00',
        returnOnEquity: '40.0',
        totalBalance: '10100.00',
      }));
      accountCallbacks.get('xyz')?.({ dex: 'xyz', clearinghouseState });
      expect(accountCallback.mock.lastCall?.[0]).toMatchObject({
        returnOnEquity: '30',
      });

      expect(hip3Service.getOrdersCacheIfInitialized(true)).toBeNull();
      orderCallbacks.get('')?.({ dex: '', orders: [] });
      expect(hip3Service.getOrdersCacheIfInitialized(true)).toStrictEqual([]);

      mockClientService.getConnectionEpoch = vi.fn(() => 2);
      const newAccountCallback = vi.fn();
      const unsubscribeNew = hip3Service.subscribeToAccount({
        callback: newAccountCallback,
      });
      expect(newAccountCallback).not.toHaveBeenCalled();
      accountCallbacks.get('')?.({ dex: '', clearinghouseState });
      expect(accountCallback.mock.lastCall?.[0]).toMatchObject({
        unavailableSubAccounts: ['xyz'],
      });
      unsubscribeNew();
      orderCallbacks.get('')?.({ dex: '', orders: [] });
      expect(hip3Service.getOrdersCacheIfInitialized(true)).toBeNull();
      orderCallbacks.get('xyz')?.({ dex: 'xyz', orders: [] });
      expect(hip3Service.getOrdersCacheIfInitialized(true)).toStrictEqual([]);

      unsubscribeOrders();
      unsubscribeAccount();
    });

    it.each([
      ['delivers late', false],
      ['fails to subscribe', true],
    ])(
      'marks the account partial when a DEX enabled at runtime %s',
      async (_label, xyzFails) => {
        const accountCallbacks = new Map<string, (payload: unknown) => void>();
        mockSubscriptionClient.clearinghouseState.mockImplementation(
          (params: any, callback: (payload: unknown) => void) => {
            const dex = params.dex || '';
            if (xyzFails && dex === 'xyz') {
              return Promise.reject(new Error('xyz account unavailable'));
            }
            accountCallbacks.set(dex, callback);
            return Promise.resolve({
              unsubscribe: vi.fn().mockResolvedValue(undefined),
            });
          },
        );
        const hip3Service = new HyperLiquidSubscriptionService(
          mockClientService,
          mockWalletService,
          mockDeps,
          true,
        );
        await hip3Service.updateFeatureFlags(true, [], [], []);
        const accountCallback = vi.fn();
        const unsubscribe = hip3Service.subscribeToAccount({
          callback: accountCallback,
        });
        await vi.runAllTimersAsync();
        accountCallbacks.get('')?.({
          dex: '',
          clearinghouseState: {
            assetPositions: [],
            marginSummary: { accountValue: '100', totalMarginUsed: '0' },
            withdrawable: '100',
          },
        });
        await vi.runAllTimersAsync();
        expect(accountCallback.mock.calls.at(-1)?.[0]).not.toHaveProperty(
          'unavailableSubAccounts',
        );

        await hip3Service.updateFeatureFlags(true, ['xyz'], [], []);
        await vi.runAllTimersAsync();

        expect(accountCallback.mock.calls.at(-1)?.[0]).toMatchObject({
          unavailableSubAccounts: ['xyz'],
        });
        unsubscribe();
      },
    );

    it('clears a partial main DEX when its zero account arrives last', async () => {
      // Zero accounts on every DEX, so main arriving leaves the totals as
      // they were and only completeness changes.
      vi.mocked(adaptAccountStateFromSDK).mockImplementation(() => ({
        spendableBalance: '0',
        withdrawableBalance: '0',
        totalBalance: '0',
        marginUsed: '0',
        unrealizedPnl: '0',
        returnOnEquity: '0',
      }));
      const accountCallbacks = new Map<string, (payload: unknown) => void>();
      const orderCallbacks = new Map<string, (payload: unknown) => void>();
      mockSubscriptionClient.clearinghouseState.mockImplementation(
        (params: any, callback: (payload: unknown) => void) => {
          accountCallbacks.set(params.dex || '', callback);
          return Promise.resolve({
            unsubscribe: vi.fn().mockResolvedValue(undefined),
          });
        },
      );
      mockSubscriptionClient.openOrders.mockImplementation(
        (params: any, callback: (payload: unknown) => void) => {
          orderCallbacks.set(params.dex || '', callback);
          return Promise.resolve({
            unsubscribe: vi.fn().mockResolvedValue(undefined),
          });
        },
      );
      const hip3Service = new HyperLiquidSubscriptionService(
        mockClientService,
        mockWalletService,
        mockDeps,
        true,
      );
      await hip3Service.updateFeatureFlags(true, ['xyz'], [], []);
      const accountCallback = vi.fn();
      const unsubscribeAccount = hip3Service.subscribeToAccount({
        callback: accountCallback,
      });
      const unsubscribeOrders = hip3Service.subscribeToOrders({
        callback: vi.fn(),
      });
      await vi.runAllTimersAsync();
      const emptyAccount = {
        assetPositions: [],
        marginSummary: { accountValue: '0', totalMarginUsed: '0' },
        withdrawable: '0',
      };

      orderCallbacks.get('')?.({ dex: '', orders: [] });
      accountCallbacks.get('xyz')?.({
        dex: 'xyz',
        clearinghouseState: emptyAccount,
      });
      await vi.runAllTimersAsync();
      expect(accountCallback.mock.calls.at(-1)?.[0]).toMatchObject({
        unavailableSubAccounts: [''],
      });

      // Main's account adds nothing to the totals; only completeness changes.
      accountCallbacks.get('')?.({ dex: '', clearinghouseState: emptyAccount });
      await vi.runAllTimersAsync();
      expect(accountCallback.mock.calls.at(-1)?.[0]).not.toHaveProperty(
        'unavailableSubAccounts',
      );

      unsubscribeOrders();
      unsubscribeAccount();
    });

    it('marks the account partial when a DEX account subscription fails', async () => {
      const accountCallbacks = new Map<string, (payload: unknown) => void>();
      mockSubscriptionClient.clearinghouseState.mockImplementation(
        (params: any, callback: (payload: unknown) => void) => {
          if ((params.dex || '') === 'xyz') {
            return Promise.reject(new Error('xyz account unavailable'));
          }
          accountCallbacks.set(params.dex || '', callback);
          return Promise.resolve({
            unsubscribe: vi.fn().mockResolvedValue(undefined),
          });
        },
      );
      const hip3Service = new HyperLiquidSubscriptionService(
        mockClientService,
        mockWalletService,
        mockDeps,
        true,
      );
      await hip3Service.updateFeatureFlags(true, ['xyz'], [], []);
      const accountCallback = vi.fn();
      const unsubscribe = hip3Service.subscribeToAccount({
        callback: accountCallback,
      });
      await vi.runAllTimersAsync();

      accountCallbacks.get('')?.({
        dex: '',
        clearinghouseState: {
          assetPositions: [],
          marginSummary: { accountValue: '100', totalMarginUsed: '0' },
          withdrawable: '100',
        },
      });
      await vi.runAllTimersAsync();

      expect(accountCallback.mock.calls.at(-1)?.[0]).toMatchObject({
        unavailableSubAccounts: ['xyz'],
      });
      unsubscribe();
    });

    it.each(['clearinghouseState', 'openOrders'] as const)(
      'reopens %s when a DEX returns while the old subscription is retiring',
      async (channel) => {
        const oldOpen = createDeferred<MockSubscription>();
        const oldClose = createDeferred<void>();
        const unsubscribeOld = vi.fn(() => oldClose.promise);
        const openDexs: string[] = [];
        mockSubscriptionClient[channel].mockImplementation(
          ({ dex }: { dex?: string }) => {
            openDexs.push(dex ?? '');
            if (
              dex === 'xyz' &&
              openDexs.filter((name) => name === 'xyz').length === 1
            ) {
              return oldOpen.promise;
            }
            return Promise.resolve({
              unsubscribe: vi.fn().mockResolvedValue(undefined),
            });
          },
        );
        const hip3Service = new HyperLiquidSubscriptionService(
          mockClientService,
          mockWalletService,
          mockDeps,
          true,
          ['xyz'],
        );
        const unsubscribe = hip3Service.subscribeToAccount({
          callback: vi.fn(),
        });
        await vi.runAllTimersAsync();
        expect(openDexs).toContain('xyz');

        await hip3Service.updateFeatureFlags(false, ['xyz'], [], []);
        oldOpen.resolve({ unsubscribe: unsubscribeOld });
        await vi.runAllTimersAsync();
        expect(unsubscribeOld).toHaveBeenCalledOnce();
        const reenable = hip3Service.updateFeatureFlags(true, ['xyz'], [], []);
        await vi.runAllTimersAsync();
        oldClose.resolve();
        await reenable;

        expect(openDexs.filter((dex) => dex === 'xyz')).toHaveLength(2);
        unsubscribe();
      },
    );

    it('requires a newly enabled DEX before certifying a complete position snapshot', async () => {
      const callbacks = new Map<string, (payload: unknown) => void>();
      mockSubscriptionClient.clearinghouseState.mockImplementation(
        (params: any, callback: (payload: unknown) => void) => {
          callbacks.set(params.dex || '', callback);
          return Promise.resolve({
            unsubscribe: vi.fn().mockResolvedValue(undefined),
          });
        },
      );
      const orderCallbacks = new Map<string, (payload: unknown) => void>();
      mockSubscriptionClient.openOrders.mockImplementation(
        (params: { dex?: string }, callback: (payload: unknown) => void) => {
          orderCallbacks.set(params.dex ?? '', callback);
          return Promise.resolve({
            unsubscribe: vi.fn().mockResolvedValue(undefined),
          });
        },
      );
      const hip3Service = new HyperLiquidSubscriptionService(
        mockClientService,
        mockWalletService,
        mockDeps,
        true,
      );
      await hip3Service.updateFeatureFlags(true, ['xyz'], [], []);

      const accountCallback = vi.fn();
      const unsubscribe = hip3Service.subscribeToAccount({
        callback: accountCallback,
      });
      const positionCallback = vi.fn();
      const unsubscribePositions = hip3Service.subscribeToPositions({
        callback: positionCallback,
      });
      await vi.runAllTimersAsync();

      for (const dex of ['', 'xyz']) {
        callbacks.get(dex)?.({
          dex,
          clearinghouseState: {
            assetPositions: [],
            marginSummary: { accountValue: '0', totalMarginUsed: '0' },
            withdrawable: '0',
          },
        });
      }
      await vi.runAllTimersAsync();
      expect(hip3Service.getFreshPositionsForAllDexs()).toStrictEqual([]);

      await hip3Service.updateFeatureFlags(true, ['xyz', 'flx'], [], []);
      await vi.runAllTimersAsync();

      // The old main + xyz set is no longer complete once flx is enabled.
      expect(hip3Service.getFreshPositionsForAllDexs()).toBeNull();

      callbacks.get('flx')?.({
        dex: 'flx',
        clearinghouseState: {
          assetPositions: [
            {
              position: { ...validPositionBalances, szi: '1' },
              coin: 'flx:ABC',
            },
          ],
          marginSummary: { accountValue: '100', totalMarginUsed: '10' },
          withdrawable: '90',
        },
      });
      await vi.runAllTimersAsync();

      expect(hip3Service.getFreshPositionsForAllDexs()).toMatchObject([
        { size: '1' },
      ]);
      expect(hip3Service.getFreshPositionsForAllDexs(true)).toBeNull();
      orderCallbacks.get('flx')?.({ dex: 'flx', orders: [] });
      expect(hip3Service.getFreshPositionsForAllDexs(true)).toMatchObject([
        { size: '1' },
      ]);

      expect(positionCallback).toHaveBeenLastCalledWith([
        expect.objectContaining({ size: '1' }),
      ]);
      await hip3Service.updateFeatureFlags(true, ['xyz'], [], []);
      expect(hip3Service.getFreshPositionsForAllDexs()).toStrictEqual([]);
      expect(positionCallback).toHaveBeenLastCalledWith([]);
      callbacks.get('flx')?.({
        dex: 'flx',
        clearinghouseState: {
          assetPositions: [
            {
              position: { ...validPositionBalances, szi: '2' },
              coin: 'flx:ABC',
            },
          ],
          marginSummary: { accountValue: '100', totalMarginUsed: '10' },
          withdrawable: '90',
        },
      });
      expect(positionCallback).toHaveBeenLastCalledWith([]);
      expect(
        accountCallback.mock.lastCall?.[0].subAccountBreakdown,
      ).not.toHaveProperty('flx');

      await hip3Service.updateFeatureFlags(false, ['xyz'], [], []);
      expect(hip3Service.getFreshPositionsForAllDexs()).toStrictEqual([]);
      expect(
        accountCallback.mock.lastCall?.[0].subAccountBreakdown,
      ).not.toHaveProperty('xyz');

      // A retained stream can deliver another update after the DEX is disabled.
      callbacks.get('xyz')?.({
        dex: 'xyz',
        clearinghouseState: {
          assetPositions: [],
          marginSummary: { accountValue: '0', totalMarginUsed: '0' },
          withdrawable: '0',
        },
      });
      const opensBeforeReenable =
        mockSubscriptionClient.clearinghouseState.mock.calls.length;
      await hip3Service.updateFeatureFlags(true, ['xyz'], [], []);
      expect(mockSubscriptionClient.clearinghouseState).toHaveBeenCalledTimes(
        opensBeforeReenable + 1,
      );
      expect(accountCallback.mock.lastCall?.[0]).toMatchObject({
        unavailableSubAccounts: ['xyz'],
      });

      await hip3Service.updateFeatureFlags(true, [], [], [], false);
      expect(hip3Service.getFreshPositionsForAllDexs()).toBeNull();

      unsubscribePositions();
      unsubscribe();
    });

    it('does not certify a main-only snapshot after DEX discovery times out', async () => {
      const accountId = 'eip155:1:0x0000000000000000000000000000000000000001';
      const userAddress = '0x0000000000000000000000000000000000000001';
      mockWalletService.getUserAddressWithDefault.mockImplementation(
        async (id) =>
          id === accountId
            ? userAddress
            : '0x0000000000000000000000000000000000000002',
      );
      const discovery = createDeferred<string[]>();
      const rediscovery = createDeferred<string[]>();
      const discoverEnabledDexs = vi
        .fn<() => Promise<string[]>>()
        .mockReturnValueOnce(discovery.promise)
        .mockReturnValue(rediscovery.promise);
      const callbacks = new Map<string, (payload: unknown) => void>();
      mockSubscriptionClient.clearinghouseState.mockImplementation(
        (params: { dex?: string }, callback: (payload: unknown) => void) => {
          callbacks.set(params.dex ?? '', callback);
          return Promise.resolve({
            unsubscribe: vi.fn().mockResolvedValue(undefined),
          });
        },
      );
      const discoveryService = new HyperLiquidSubscriptionService(
        mockClientService,
        mockWalletService,
        mockDeps,
        true,
        [],
        [],
        [],
        undefined,
        discoverEnabledDexs,
      );

      const accountCallback = vi.fn();
      const unsubscribe = discoveryService.subscribeToAccount({
        callback: accountCallback,
        accountId,
      });
      await vi.advanceTimersByTimeAsync(5000);
      const clearinghouseState = {
        assetPositions: [],
        marginSummary: { accountValue: '100', totalMarginUsed: '0' },
        withdrawable: '100',
      };
      callbacks.get('')?.({ dex: '', clearinghouseState });
      expect(discoveryService.getFreshPositionsForAllDexs()).toBeNull();
      expect(accountCallback).not.toHaveBeenCalled();

      discovery.resolve(['xyz']);
      await vi.runAllTimersAsync();
      expect(
        mockSubscriptionClient.clearinghouseState,
      ).toHaveBeenLastCalledWith(
        { user: userAddress, dex: 'xyz' },
        expect.any(Function),
        { onError: expect.any(Function) },
      );
      expect(accountCallback.mock.lastCall?.[0]).toMatchObject({
        unavailableSubAccounts: ['xyz'],
      });
      callbacks.get('xyz')?.({ dex: 'xyz', clearinghouseState });
      expect(accountCallback.mock.lastCall?.[0]).not.toHaveProperty(
        'unavailableSubAccounts',
      );

      await discoveryService.updateFeatureFlags(true, [], [], [], false);
      const newAccountCallback = vi.fn();
      const unsubscribeNew = discoveryService.subscribeToAccount({
        accountId,
        callback: newAccountCallback,
      });
      expect(newAccountCallback).not.toHaveBeenCalled();
      await discoveryService.updateFeatureFlags(true, [], [], []);
      expect(newAccountCallback.mock.lastCall?.[0]).not.toHaveProperty(
        'unavailableSubAccounts',
      );

      unsubscribeNew();
      unsubscribe();
    });

    it('retries transient DEX discovery while the account is subscribed', async () => {
      const discoverEnabledDexs = vi
        .fn<() => Promise<string[]>>()
        .mockRejectedValueOnce(new Error('discovery unavailable'))
        .mockResolvedValueOnce(['xyz']);
      const discoveryService = new HyperLiquidSubscriptionService(
        mockClientService,
        mockWalletService,
        mockDeps,
        true,
        [],
        [],
        [],
        undefined,
        discoverEnabledDexs,
      );
      const unsubscribe = discoveryService.subscribeToAccount({
        callback: vi.fn(),
      });

      await vi.advanceTimersByTimeAsync(5000);
      expect(discoverEnabledDexs).toHaveBeenCalledTimes(2);
      expect(
        mockSubscriptionClient.clearinghouseState,
      ).toHaveBeenLastCalledWith(
        expect.objectContaining({ dex: 'xyz' }),
        expect.any(Function),
        { onError: expect.any(Function) },
      );

      unsubscribe();
    });

    it('disposes a DEX subscription that opens after its wallet unsubscribes', async () => {
      const firstAddress = '0x0000000000000000000000000000000000000001';
      const secondAddress = '0x0000000000000000000000000000000000000002';
      const discovery = createDeferred<string[]>();
      const lateDex = createDeferred<MockSubscription>();
      const unsubscribeLateDex = vi.fn().mockResolvedValue(undefined);
      const callbacks = new Map<string, (payload: unknown) => void>();
      mockSubscriptionClient.clearinghouseState.mockImplementation(
        (
          params: { user: string; dex?: string },
          callback: (payload: unknown) => void,
        ) => {
          callbacks.set(`${params.user}:${params.dex ?? ''}`, callback);
          if (params.user === firstAddress && params.dex === 'xyz') {
            return lateDex.promise;
          }
          return Promise.resolve({
            unsubscribe: vi.fn().mockResolvedValue(undefined),
          });
        },
      );
      mockWalletService.getUserAddressWithDefault.mockResolvedValue(
        firstAddress,
      );
      mockWalletService.getAccountStreamAddress.mockReturnValue(firstAddress);
      const discoveryService = new HyperLiquidSubscriptionService(
        mockClientService,
        mockWalletService,
        mockDeps,
        true,
        [],
        [],
        [],
        undefined,
        () => discovery.promise,
      );
      const unsubscribeFirst = discoveryService.subscribeToAccount({
        callback: vi.fn(),
      });
      await vi.advanceTimersByTimeAsync(5000);
      discovery.resolve(['xyz']);
      await vi.advanceTimersByTimeAsync(0);
      expect(callbacks.get(`${firstAddress}:xyz`)).toBeTypeOf('function');

      unsubscribeFirst();
      mockWalletService.getUserAddressWithDefault.mockResolvedValue(
        secondAddress,
      );
      mockWalletService.getAccountStreamAddress.mockReturnValue(secondAddress);
      const callback = vi.fn();
      const unsubscribeSecond = discoveryService.subscribeToAccount({
        callback,
      });
      await vi.advanceTimersByTimeAsync(0);
      const clearinghouseState = {
        assetPositions: [],
        marginSummary: { accountValue: '100', totalMarginUsed: '0' },
        withdrawable: '100',
      };

      lateDex.resolve({ unsubscribe: unsubscribeLateDex });
      await vi.advanceTimersByTimeAsync(0);
      callbacks.get(`${firstAddress}:xyz`)?.({
        dex: 'xyz',
        clearinghouseState,
      });
      expect(callback).not.toHaveBeenCalled();
      callbacks.get(`${secondAddress}:`)?.({ dex: '', clearinghouseState });
      expect(unsubscribeLateDex).toHaveBeenCalledOnce();
      expect(callback.mock.lastCall?.[0]).toMatchObject({
        unavailableSubAccounts: ['xyz'],
      });

      callbacks.get(`${secondAddress}:xyz`)?.({
        dex: 'xyz',
        clearinghouseState,
      });
      expect(callback).toHaveBeenCalledTimes(2);
      expect(callback.mock.lastCall?.[0]).not.toHaveProperty(
        'unavailableSubAccounts',
      );
      unsubscribeSecond();
    });

    it('restores DEX subscriptions without waiting for a retired transport', async () => {
      const pending = createDeferred<MockSubscription>();
      const replacement = {
        ...mockSubscriptionClient,
        clearinghouseState: vi.fn().mockResolvedValue({
          unsubscribe: vi.fn().mockResolvedValue(undefined),
        }),
      };
      mockSubscriptionClient.clearinghouseState.mockReturnValueOnce(
        pending.promise,
      );
      const unsubscribe = service.subscribeToPositions({ callback: vi.fn() });
      await vi.advanceTimersByTimeAsync(0);
      expect(mockSubscriptionClient.clearinghouseState).toHaveBeenCalledOnce();

      vi.mocked(mockClientService.getSubscriptionClient).mockReturnValue(
        replacement,
      );
      await service.restoreSubscriptions();
      expect(replacement.clearinghouseState).toHaveBeenCalledOnce();

      pending.reject(new Error('retired socket'));
      await vi.advanceTimersByTimeAsync(0);
      unsubscribe();
    });

    it('reopens the account stream after clearing the provider for reinitialization', async () => {
      const pending = createDeferred<MockSubscription>();
      mockSubscriptionClient.clearinghouseState.mockReturnValueOnce(
        pending.promise,
      );
      service.subscribeToAccount({
        callback: vi.fn(),
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(mockSubscriptionClient.clearinghouseState).toHaveBeenCalledTimes(
        1,
      );
      service.clearAll();

      const unsubscribeAfter = service.subscribeToAccount({
        callback: vi.fn(),
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(mockSubscriptionClient.clearinghouseState).toHaveBeenCalledTimes(
        2,
      );
      unsubscribeAfter();
    });

    it('stops treating a DEX slice as live after a reconnect until it republishes', async () => {
      // #dexPositionsCache is NOT cleared on resubscribe, so a slice cached
      // before a reconnect survives with pre-reconnect sizes. Serving it would
      // hand a reduce-only close a stale size — the failure the per-DEX read
      // exists to avoid. Each slice is stamped with the connection epoch that
      // produced it, so one from a previous connection stops matching.
      //
      // Publication is driven manually so the post-reconnect window
      // (reconnected, nothing republished yet) can be observed at all.
      let publish: ((payload: unknown) => void) | undefined;
      let ordersCallback: ((payload: unknown) => void) | undefined;
      mockSubscriptionClient.clearinghouseState.mockImplementation(
        (params: any, callback: any) => {
          if ((params.dex || '') === '') {
            publish = callback;
          }
          return Promise.resolve({
            unsubscribe: vi.fn().mockResolvedValue(undefined),
          });
        },
      );
      mockSubscriptionClient.openOrders.mockImplementation(
        (_params: any, callback: any) => {
          ordersCallback = callback;
          return Promise.resolve({
            unsubscribe: vi.fn().mockResolvedValue(undefined),
          });
        },
      );

      /**
       * Deliver an openOrders payload for a DEX, which writes the positions
       * cache without granting position freshness.
       * @param dex - DEX identifier to publish orders for.
       */
      const publishOrdersFor = (dex: string) => {
        ordersCallback?.({ dex, orders: [] });
      };

      const unsubscribe = service.subscribeToAccount({ callback: vi.fn() });
      await vi.runAllTimersAsync();

      // The pre-reconnect connection publishes a slice
      publish?.({
        dex: '',
        clearinghouseState: {
          assetPositions: [
            { position: { ...validPositionBalances, szi: '0.1' }, coin: 'BTC' },
          ],
          marginSummary: { accountValue: '10000', totalMarginUsed: '500' },
          withdrawable: '9500',
        },
      });
      await vi.runAllTimersAsync();

      expect(service.getCachedPositionsForDex('')).not.toBeNull();
      expect(service.getFreshPositionsForAllDexs()).not.toBeNull();

      // The socket closes and reopens: the client service retires the epoch.
      // #dexPositionsCache still holds the pre-reconnect slice — that is the
      // hazard — but its stamp no longer matches.
      mockClientService.getConnectionEpoch = vi.fn(() => 2);

      // The stale slice is still cached, but must not be served as live
      expect(service.getCachedPositionsForDex('')).toBeNull();
      expect(service.getFreshPositionsForAllDexs()).toBeNull();

      // An openOrders payload must NOT restore it: its handler writes the
      // positions cache but carries no sizes or sides
      publishOrdersFor('');
      await vi.runAllTimersAsync();
      expect(service.getCachedPositionsForDex('')).toBeNull();

      // Only clearinghouseState restores it, with the post-reconnect size
      publish?.({
        dex: '',
        clearinghouseState: {
          assetPositions: [
            {
              position: { ...validPositionBalances, szi: '0.04' },
              coin: 'BTC',
            },
          ],
          marginSummary: { accountValue: '10000', totalMarginUsed: '200' },
          withdrawable: '9800',
        },
      });
      await vi.runAllTimersAsync();

      expect(service.getCachedPositionsForDex('')).not.toBeNull();
      expect(service.getFreshPositionsForAllDexs()).not.toBeNull();

      unsubscribe();
    });

    it('does not treat a delayed payload from a replaced subscription client as current', async () => {
      let publish: ((payload: unknown) => void) | undefined;
      mockSubscriptionClient.clearinghouseState.mockImplementation(
        (params: any, callback: any) => {
          if ((params.dex || '') === '') {
            publish = callback;
          }
          return Promise.resolve({
            unsubscribe: vi.fn().mockResolvedValue(undefined),
          });
        },
      );

      const unsubscribe = service.subscribeToAccount({ callback: vi.fn() });
      await vi.runAllTimersAsync();

      publish?.({
        dex: '',
        clearinghouseState: {
          assetPositions: [
            { position: { ...validPositionBalances, szi: '0.1' }, coin: 'BTC' },
          ],
          marginSummary: { accountValue: '10000', totalMarginUsed: '500' },
          withdrawable: '9500',
        },
      });
      await vi.runAllTimersAsync();

      expect(service.getCachedPositionsForDex('')).not.toBeNull();

      mockClientService.getSubscriptionClient = vi.fn(() => ({
        clearinghouseState: vi.fn(),
      }));
      mockClientService.getConnectionEpoch = vi.fn(() => 2);

      expect(service.getCachedPositionsForDex('')).toBeNull();
      expect(service.getFreshPositionsForAllDexs()).toBeNull();

      publish?.({
        dex: '',
        clearinghouseState: {
          assetPositions: [
            { position: { ...validPositionBalances, szi: '0.1' }, coin: 'BTC' },
          ],
          marginSummary: { accountValue: '10000', totalMarginUsed: '500' },
          withdrawable: '9500',
        },
      });
      await vi.runAllTimersAsync();

      expect(service.getCachedPositionsForDex('')).toBeNull();
      expect(service.getFreshPositionsForAllDexs()).toBeNull();

      unsubscribe();
    });

    it('invalidates a slice on an SDK-internal automatic reconnect', async () => {
      // The SDK reopens the socket underneath us with no callback into this
      // service: no resubscribe runs, no connection-state transition is
      // observed here, and the per-DEX subscriptions are re-established by the
      // SDK itself. The only trace is the raw socket close, which the client
      // service turns into a new epoch. Without that, positions from before the
      // silent reconnect would keep reading as live indefinitely.
      const unsubscribe = service.subscribeToAccount({ callback: vi.fn() });
      await vi.runAllTimersAsync();

      expect(service.getCachedPositionsForDex('')).not.toBeNull();
      expect(service.getFreshPositionsForAllDexs()).not.toBeNull();

      // The SDK reconnects silently. Connection state never leaves 'connected'
      // from this service's point of view — only the epoch moves.
      expect(mockClientService.getConnectionState()).toBe('connected');
      mockClientService.getConnectionEpoch = vi.fn(() => 2);

      expect(service.getCachedPositionsForDex('')).toBeNull();
      expect(service.getFreshPositionsForAllDexs()).toBeNull();

      unsubscribe();
    });

    it('keeps freshness through a webData3-only retry that reuses live clearinghouse subscriptions', async () => {
      // #createUserDataSubscription also runs as a partial-setup retry: its
      // early return keys on #webData3Subscriptions alone, so it can run while
      // the per-DEX clearinghouseState subscriptions are still live. Those are
      // NOT re-established (#ensureClearinghouseStateSubscription returns early
      // when already subscribed), so they will never republish an initial
      // payload. Resetting freshness there erased it for subscriptions that are
      // still delivering, leaving a live slice permanently unreadable — the
      // close paths would fall back to the stale aggregate for the rest of the
      // session.
      // clearinghouseState publishes once per subscription, as in production.
      let clearinghouseCalls = 0;
      mockSubscriptionClient.clearinghouseState.mockImplementation(
        (_params: any, callback: any) => {
          clearinghouseCalls += 1;
          setTimeout(() => {
            callback({
              dex: '',
              clearinghouseState: {
                assetPositions: [
                  {
                    position: { ...validPositionBalances, szi: '0.1' },
                    coin: 'BTC',
                  },
                ],
                marginSummary: {
                  accountValue: '10000',
                  totalMarginUsed: '500',
                },
                withdrawable: '9500',
              },
            });
          }, 0);
          return Promise.resolve({
            unsubscribe: vi.fn().mockResolvedValue(undefined),
          });
        },
      );

      // webData3 fails the first time, so #webData3Subscriptions stays unset
      // while the per-DEX clearinghouseState subscriptions above are already
      // established. That is precisely the partial-setup state: the next
      // subscribe re-enters #createUserDataSubscription as a webData3-only
      // retry.
      let webData3Attempts = 0;
      mockSubscriptionClient.webData3.mockImplementation(
        (_params: any, _callback: any) => {
          webData3Attempts += 1;
          if (webData3Attempts === 1) {
            return Promise.reject(new Error('webData3 transport failure'));
          }
          return Promise.resolve({
            unsubscribe: vi.fn().mockResolvedValue(undefined),
          });
        },
      );

      const unsubscribe = service.subscribeToAccount({ callback: vi.fn() });
      await vi.runAllTimersAsync();

      // The clearinghouse subscription established and published despite the
      // webData3 failure, so its slice is live
      expect(clearinghouseCalls).toBeGreaterThan(0);
      expect(service.getCachedPositionsForDex('')).not.toBeNull();
      const callsAfterInitialSetup = clearinghouseCalls;

      // The webData3-only retry
      const retrying = service.subscribeToAccount({ callback: vi.fn() });
      await vi.runAllTimersAsync();

      expect(webData3Attempts).toBeGreaterThan(1);
      // The live clearinghouse subscriptions were reused, not re-established,
      // so they will not republish an initial payload...
      expect(clearinghouseCalls).toBe(callsAfterInitialSetup);
      // ...and their freshness must therefore survive the retry
      expect(service.getCachedPositionsForDex('')).not.toBeNull();
      expect(service.getFreshPositionsForAllDexs()).not.toBeNull();

      retrying();
      unsubscribe();
    });

    it('refreshes position slices while only order subscribers remain', async () => {
      let publish: ((payload: unknown) => void) | undefined;
      mockSubscriptionClient.clearinghouseState.mockImplementation(
        (_params: any, callback: (payload: unknown) => void) => {
          publish = callback;
          return Promise.resolve({
            unsubscribe: vi.fn().mockResolvedValue(undefined),
          });
        },
      );

      const unsubscribeAccount = service.subscribeToAccount({
        callback: vi.fn(),
      });
      const unsubscribeOrders = service.subscribeToOrders({
        callback: vi.fn(),
      });
      await vi.runAllTimersAsync();

      publish?.({
        dex: '',
        clearinghouseState: {
          assetPositions: [
            { position: { ...validPositionBalances, szi: '0.1' } },
          ],
          marginSummary: { accountValue: '10000', totalMarginUsed: '500' },
          withdrawable: '9500',
        },
      });
      await vi.runAllTimersAsync();
      unsubscribeAccount();

      publish?.({
        dex: '',
        clearinghouseState: {
          assetPositions: [
            { position: { ...validPositionBalances, szi: '0.04' } },
          ],
          marginSummary: { accountValue: '10000', totalMarginUsed: '200' },
          withdrawable: '9800',
        },
      });
      await vi.runAllTimersAsync();

      expect(service.getCachedPositionsForDex('')).toMatchObject([
        { size: '0.04' },
      ]);

      unsubscribeOrders();
    });
  });

  describe('spotState WebSocket Subscription', () => {
    it('establishes a spotState subscription on subscribeToAccount', async () => {
      const unsubscribe = service.subscribeToAccount({
        callback: vi.fn(),
      });
      await vi.runAllTimersAsync();

      expect(mockSubscriptionClient.spotState).toHaveBeenCalledWith(
        expect.objectContaining({ user: expect.stringMatching(/^0x/) }),
        expect.any(Function),
        { onError: expect.any(Function) },
      );
      expect(mockClientService.getInfoClient).toHaveBeenCalledWith({
        useHttp: true,
      });

      unsubscribe();
    });

    it('does not re-subscribe spotState for the same user', async () => {
      const unsubscribe1 = service.subscribeToAccount({
        callback: vi.fn(),
      });
      const unsubscribe2 = service.subscribeToAccount({
        callback: vi.fn(),
      });
      await vi.runAllTimersAsync();

      expect(mockSubscriptionClient.spotState).toHaveBeenCalledTimes(1);

      unsubscribe1();
      unsubscribe2();
    });

    it('re-notifies account subscribers when a spotState push arrives', async () => {
      const firstCallback = vi.fn();
      const firstUnsubscribe = service.subscribeToAccount({
        callback: firstCallback,
      });
      await vi.runAllTimersAsync();

      const notifyCallback = vi.fn();
      const unsubscribe = service.subscribeToAccount({
        callback: notifyCallback,
      });
      await vi.runAllTimersAsync();

      const callsBefore = notifyCallback.mock.calls.length;

      const spotListener = mockSubscriptionClient.spotState.mock.calls[0][1];
      spotListener({
        user: '0x123',
        spotState: {
          balances: [
            {
              coin: 'USDC',
              token: 0,
              hold: '0',
              total: '123.45',
              entryNtl: '123.45',
            },
          ],
        },
      });

      expect(notifyCallback.mock.calls.length).toBeGreaterThan(callsBefore);

      firstUnsubscribe();
      unsubscribe();
    });

    it('preserves the abstraction REST result when WS spot push arrives first, and re-aggregates with the correct fold', async () => {
      // Setup: first userAbstraction call hangs until we manually resolve it.
      // This simulates a slow REST response while the WS spot subscription
      // pushes a snapshot first, bumping #spotStateGeneration so the in-flight
      // refresh would otherwise discard the abstraction result.
      let resolveAbstraction: (mode: 'unifiedAccount') => void = vi.fn();
      const abstractionPromise = new Promise<'unifiedAccount'>((resolve) => {
        resolveAbstraction = resolve;
      });
      let resolveAbstractionStarted: () => void = vi.fn();
      const abstractionStarted = new Promise<void>((resolve) => {
        resolveAbstractionStarted = resolve;
      });
      const userAbstractionMock = vi.fn().mockImplementationOnce(() => {
        resolveAbstractionStarted();
        return abstractionPromise;
      });

      let spotListener: ((event: any) => void) | undefined;
      let resolveSpotStateSubscribed: () => void = vi.fn();
      const spotStateSubscribed = new Promise<void>((resolve) => {
        resolveSpotStateSubscribed = resolve;
      });
      mockSubscriptionClient.spotState.mockImplementationOnce(
        (_params: any, callback: any) => {
          spotListener = callback;
          resolveSpotStateSubscribed();
          return Promise.resolve({
            unsubscribe: vi.fn().mockResolvedValue(undefined),
          });
        },
      );

      mockClientService.getInfoClient = vi.fn(() => ({
        spotClearinghouseState: mockSpotClearinghouseState,
        userAbstraction: userAbstractionMock,
      })) as never;

      const accountCallback = vi.fn();
      const unsubscribe = service.subscribeToAccount({
        callback: accountCallback,
      });
      await Promise.all([abstractionStarted, spotStateSubscribed]);
      expect(userAbstractionMock).toHaveBeenCalledTimes(1);

      // Simulate the WS spot push arriving before REST userAbstraction
      // resolves. The WS callback bumps #spotStateGeneration so the
      // in-flight refresh's spot result would be discarded by the
      // generation guard.
      expect(spotListener).toBeDefined();
      spotListener?.({
        user: '0x123',
        spotState: {
          balances: [
            {
              coin: 'USDC',
              token: 0,
              hold: '0',
              total: '123.45',
              entryNtl: '123.45',
            },
          ],
        },
      });
      await vi.runAllTimersAsync();

      // Spot is known, but the abstraction mode is still in flight. The
      // collateral amount stays unset so the ratio is hidden rather than
      // computed as if this were a Standard account.
      expect(accountCallback).toHaveBeenCalled();
      expect(
        accountCallback.mock.calls.at(-1)?.[0]?.spotCollateral,
      ).toBeUndefined();

      // Resolve the REST userAbstraction. The refresh path must record the
      // mode (it's user-keyed, independent of spot generation) and trigger
      // a re-aggregation so the active subscriber sees folded balance —
      // not wait for another subscribe/action to repair the state.
      accountCallback.mockClear();
      resolveAbstraction('unifiedAccount');
      await vi.runAllTimersAsync();

      expect(accountCallback).toHaveBeenCalled();
      const recoveredCall = accountCallback.mock.calls.at(-1)?.[0];
      // unifiedAccount → fold=true → spendable/withdrawable are the free
      // spot USDC ($123.45), which already holds the perps account value.
      expect(parseFloat(recoveredCall?.spendableBalance)).toBeCloseTo(
        123.45,
        2,
      );
      expect(parseFloat(recoveredCall?.withdrawableBalance)).toBeCloseTo(
        123.45,
        2,
      );
      expect(recoveredCall?.spotCollateral).toBe('123.45');

      // A subsequent subscribe must take the fast path — the cache is now
      // sealed for this user, so no redundant userAbstraction REST round-trip.
      service.subscribeToAccount({ callback: vi.fn() });
      await vi.runAllTimersAsync();
      expect(userAbstractionMock).toHaveBeenCalledTimes(1);

      unsubscribe();
    });

    it('ignores spotState events for a different user', async () => {
      const unsubscribe = service.subscribeToAccount({
        callback: vi.fn(),
      });
      await vi.runAllTimersAsync();

      const observerCallback = vi.fn();
      const observerUnsubscribe = service.subscribeToAccount({
        callback: observerCallback,
      });
      await vi.runAllTimersAsync();

      const callsBefore = observerCallback.mock.calls.length;

      const spotListener = mockSubscriptionClient.spotState.mock.calls[0][1];
      spotListener({
        user: '0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef',
        spotState: { balances: [] },
      });

      expect(observerCallback.mock.calls.length).toBe(callsBefore);

      observerUnsubscribe();
      unsubscribe();
    });

    it('refreshes abstraction mode per user when spotState ticks overlap account switches', async () => {
      const userA = '0xaaa';
      const userB = '0xbbb';
      const accountA = 'eip155:42161:0xaaa' as CaipAccountId;
      const accountB = 'eip155:42161:0xbbb' as CaipAccountId;
      const spotState = {
        balances: [
          {
            coin: 'USDC',
            token: 0,
            hold: '0',
            total: '100',
            entryNtl: '100',
          },
        ],
      };
      const spotListeners = new Map<string, (event: any) => void>();
      let resolveUserARefresh: (mode: 'unifiedAccount') => void = () =>
        undefined;
      let userACalls = 0;
      let userBCalls = 0;
      const userAbstraction = vi.fn(({ user }: { user: string }) => {
        const normalizedUser = user.toLowerCase();

        if (normalizedUser === userA) {
          userACalls += 1;
          if (userACalls === 1) {
            return Promise.resolve('unifiedAccount');
          }
          return new Promise<'unifiedAccount'>((resolve) => {
            resolveUserARefresh = resolve;
          });
        }

        if (normalizedUser === userB) {
          userBCalls += 1;
          if (userBCalls === 1) {
            return Promise.reject(new Error('transient userAbstraction error'));
          }
          return Promise.resolve('disabled');
        }

        return Promise.resolve('unifiedAccount');
      });

      vi.mocked(adaptAccountStateFromSDK).mockImplementation(() => ({
        spendableBalance: '1000.00',
        withdrawableBalance: '1000.00',
        totalBalance: '10100.00',
        marginUsed: '500.00',
        unrealizedPnl: '100.00',
        returnOnEquity: '20.0',
      }));
      mockSpotClearinghouseState.mockResolvedValue(spotState);
      mockClientService.getInfoClient.mockReturnValue({
        spotClearinghouseState: mockSpotClearinghouseState,
        userAbstraction,
      } as any);
      mockWalletService.getUserAddressWithDefault.mockImplementation(
        async (accountId?: CaipAccountId) =>
          accountId === accountB ? (userB as Hex) : (userA as Hex),
      );
      mockSubscriptionClient.spotState.mockImplementation(
        (_params: any, callback: any) => {
          spotListeners.set(_params.user.toLowerCase(), callback);
          return Promise.resolve({
            unsubscribe: vi.fn().mockResolvedValue(undefined),
          });
        },
      );

      const unsubscribeA = service.subscribeToAccount({
        accountId: accountA,
        callback: vi.fn(),
      });
      await vi.runAllTimersAsync();

      vi.advanceTimersByTime(ABSTRACTION_MODE_REFRESH_THROTTLE_MS + 1);
      spotListeners.get(userA)?.({ user: userA, spotState });
      expect(userACalls).toBe(2);

      unsubscribeA();
      const callbackB = vi.fn();
      const unsubscribeB = service.subscribeToAccount({
        accountId: accountB,
        callback: callbackB,
      });
      await vi.runAllTimersAsync();

      const bCallsBeforeTick = userBCalls;
      spotListeners.get(userB)?.({ user: userB, spotState });
      await vi.runAllTimersAsync();

      expect(bCallsBeforeTick).toBe(1);
      expect(userBCalls).toBe(2);
      expect(userAbstraction).toHaveBeenLastCalledWith({ user: userB });
      expect(callbackB.mock.calls.at(-1)?.[0].spendableBalance).toBe('1000');
      expect(callbackB.mock.calls.at(-1)?.[0].withdrawableBalance).toBe('1000');

      resolveUserARefresh('unifiedAccount');
      await vi.runAllTimersAsync();

      unsubscribeB();
    });

    it('refreshes abstraction mode on the first spotState tick even inside the throttle window', async () => {
      const user = '0xaaa';
      const accountId = 'eip155:42161:0xaaa' as CaipAccountId;
      const callback = vi.fn();
      const spotState = {
        balances: [
          {
            coin: 'USDC',
            token: 0,
            hold: '0',
            total: '100',
            entryNtl: '100',
          },
        ],
      };
      const userAbstraction = vi
        .fn()
        .mockResolvedValueOnce('unifiedAccount')
        .mockResolvedValueOnce('disabled');

      vi.mocked(adaptAccountStateFromSDK).mockImplementation(() => ({
        spendableBalance: '1000.00',
        withdrawableBalance: '1000.00',
        totalBalance: '10100.00',
        marginUsed: '500.00',
        unrealizedPnl: '100.00',
        returnOnEquity: '20.0',
      }));
      mockSpotClearinghouseState.mockResolvedValue(spotState);
      mockClientService.getInfoClient.mockReturnValue({
        spotClearinghouseState: mockSpotClearinghouseState,
        userAbstraction,
      } as any);
      mockWalletService.getUserAddressWithDefault.mockResolvedValue(
        user as Hex,
      );

      service.subscribeToAccount({ accountId, callback });
      await vi.runAllTimersAsync();

      expect(userAbstraction).toHaveBeenCalledTimes(1);

      const spotListener = mockSubscriptionClient.spotState.mock.calls[0][1];
      spotListener({ user, spotState });
      await vi.runAllTimersAsync();

      expect(userAbstraction).toHaveBeenCalledTimes(2);
      expect(userAbstraction).toHaveBeenLastCalledWith({ user });
    });

    it.each(['disabled', 'default'] as const)(
      'republishes spotCollateral when a delayed abstraction resolve is %s',
      async (resolvedMode) => {
        // The subscribe-time userAbstraction fails, so the mode stays
        // unknown and spotCollateral is unset. A later spot tick resolves
        // it to Standard. Unknown and Standard both skip the spot fold, so
        // the stream must still notify: clients are waiting on '0'.
        const userAbstraction = vi
          .fn()
          .mockRejectedValueOnce(new Error('abstraction unavailable'))
          .mockResolvedValueOnce(resolvedMode);
        mockClientService.getInfoClient = vi.fn(() => ({
          spotClearinghouseState: mockSpotClearinghouseState,
          userAbstraction,
        })) as never;

        const accountCallback = vi.fn();
        const unsubscribe = service.subscribeToAccount({
          callback: accountCallback,
        });
        await vi.runAllTimersAsync();

        expect(userAbstraction).toHaveBeenCalledTimes(1);
        expect(accountCallback).toHaveBeenCalled();
        expect(
          accountCallback.mock.calls.at(-1)?.[0]?.spotCollateral,
        ).toBeUndefined();

        accountCallback.mockClear();
        const spotListener =
          mockSubscriptionClient.spotState.mock.calls.at(-1)?.[1];
        spotListener({
          user: '0x123',
          spotState: {
            balances: [
              {
                coin: 'USDC',
                token: 0,
                hold: '0',
                total: '100.76531791',
                entryNtl: '100.76531791',
              },
            ],
          },
        });
        await vi.runAllTimersAsync();

        expect(userAbstraction).toHaveBeenCalledTimes(2);
        expect(accountCallback).toHaveBeenCalled();
        const published = accountCallback.mock.calls.at(-1)?.[0];
        // Spot is present, but Standard does not count it as collateral.
        expect(published?.spotCollateral).toBe('0');
        expect(parseFloat(published?.spendableBalance)).toBe(1000);

        unsubscribe();
      },
    );

    it('unsubscribes spotState when the last account subscriber leaves', async () => {
      const unsubSpot = vi.fn().mockResolvedValue(undefined);
      mockSubscriptionClient.spotState.mockResolvedValueOnce({
        unsubscribe: unsubSpot,
      });

      const unsubscribe = service.subscribeToAccount({
        callback: vi.fn(),
      });
      await vi.runAllTimersAsync();

      unsubscribe();
      await vi.runAllTimersAsync();

      expect(unsubSpot).toHaveBeenCalled();
    });
  });

  describe('setUserAbstractionMode', () => {
    it('does not throw for an address with no prior cache entry', async () => {
      expect(() =>
        service.setUserAbstractionMode('0x123', 'unifiedAccount'),
      ).not.toThrow();
    });

    it('lowercases the key so checksummed addresses hit the cached entry', async () => {
      expect(() =>
        service.setUserAbstractionMode(
          '0xABCDEF1234567890ABCDEF1234567890ABCDEF12',
          'unifiedAccount',
        ),
      ).not.toThrow();
    });

    it('flips the fold state and notifies subscribers when the mode changes', async () => {
      // Start without a resolved mode — the spot WS push and REST fetch run
      // through the standard subscribeToAccount path. The default mock
      // resolves userAbstraction = 'unifiedAccount' so the initial subscribe
      // already records that mode and folds spot. Setting back to
      // disabled should flip the fold off and re-notify.
      mockClientService.getInfoClient = vi.fn(() => ({
        spotClearinghouseState: mockSpotClearinghouseState,
        userAbstraction: vi.fn().mockResolvedValue('unifiedAccount'),
      })) as never;

      const accountCallback = vi.fn();
      const unsubscribe = service.subscribeToAccount({
        callback: accountCallback,
      });
      await vi.runAllTimersAsync();

      expect(accountCallback).toHaveBeenCalled();
      accountCallback.mockClear();

      // Switch the recorded mode to disabled (no fold). Account state
      // hash flips because spendable/withdrawable drop the folded spot.
      service.setUserAbstractionMode('0x123', 'disabled');
      await vi.runAllTimersAsync();

      expect(accountCallback).toHaveBeenCalled();
      const lastCall = accountCallback.mock.calls.at(-1)?.[0];
      expect(lastCall?.spendableBalance).toBeDefined();
      expect(lastCall?.withdrawableBalance).toBeDefined();

      unsubscribe();
    });
  });

  describe('userAbstraction fetch failure handling', () => {
    it('does not seal the spot cache when userAbstraction fails, so the next refresh retries', async () => {
      // Without this guard, a transient userAbstraction failure leaves
      // #cachedSpotStateUserAddress set, the early-return in #ensureSpotState
      // takes the fast path forever, and Standard / default users
      // keep seeing spot folded into availableToTradeBalance via the
      // fail-open Unified default.
      const userAbstractionMock = vi
        .fn()
        .mockRejectedValueOnce(new Error('transient HL outage'))
        .mockResolvedValueOnce('disabled');

      mockClientService.getInfoClient = vi.fn(() => ({
        spotClearinghouseState: mockSpotClearinghouseState,
        userAbstraction: userAbstractionMock,
      })) as never;

      const unsub1 = service.subscribeToAccount({ callback: vi.fn() });
      await vi.runAllTimersAsync();
      expect(userAbstractionMock).toHaveBeenCalledTimes(1);

      // Second subscribe (same user) must trigger another refresh because
      // the prior failure left the cache unsealed.
      const unsub2 = service.subscribeToAccount({ callback: vi.fn() });
      await vi.runAllTimersAsync();
      expect(userAbstractionMock).toHaveBeenCalledTimes(2);

      unsub1();
      unsub2();
    });

    it('seals the cache normally once a prior abstraction mode has been resolved', async () => {
      // Sanity check: when userAbstraction has already resolved successfully,
      // a subsequent refresh failure must not force pointless retries.
      const userAbstractionMock = vi
        .fn()
        .mockResolvedValueOnce('disabled')
        .mockRejectedValueOnce(new Error('transient HL outage'));

      mockClientService.getInfoClient = vi.fn(() => ({
        spotClearinghouseState: mockSpotClearinghouseState,
        userAbstraction: userAbstractionMock,
      })) as never;

      const unsub1 = service.subscribeToAccount({ callback: vi.fn() });
      await vi.runAllTimersAsync();
      expect(userAbstractionMock).toHaveBeenCalledTimes(1);

      // Subsequent subscribe takes the early-return path; the second mock
      // entry (the rejection) is never consumed.
      const unsub2 = service.subscribeToAccount({ callback: vi.fn() });
      await vi.runAllTimersAsync();
      expect(userAbstractionMock).toHaveBeenCalledTimes(1);

      unsub1();
      unsub2();
    });
  });

  describe('spot-adjusted account balance parity', () => {
    it('includes spot balance exactly once in streamed totalBalance across multiple DEXs', async () => {
      vi.mocked(adaptAccountStateFromSDK).mockImplementation(() => ({
        spendableBalance: '0',
        withdrawableBalance: '0',
        totalBalance: '0',
        marginUsed: '0',
        unrealizedPnl: '0',
        returnOnEquity: '0',
      }));

      mockSubscriptionClient.clearinghouseState.mockImplementation(
        (_params: any, callback: any) => {
          setTimeout(() => {
            callback({
              dex: _params.dex || '',
              clearinghouseState: {
                assetPositions: [],
                marginSummary: {
                  accountValue: '0',
                  totalMarginUsed: '0',
                },
                withdrawable: '0',
              },
            });
          }, 0);
          return Promise.resolve({
            unsubscribe: vi.fn().mockResolvedValue(undefined),
          });
        },
      );
      mockSubscriptionClient.openOrders.mockImplementation(
        (_params: any, callback: any) => {
          setTimeout(() => callback({ dex: _params.dex || '', orders: [] }), 0);
          return Promise.resolve({
            unsubscribe: vi.fn().mockResolvedValue(undefined),
          });
        },
      );

      const hip3Service = new HyperLiquidSubscriptionService(
        mockClientService,
        mockWalletService,
        mockDeps,
        true,
      );

      await hip3Service.updateFeatureFlags(true, ['xyz'], [], []);

      const mockCallback = vi.fn();
      const unsubscribe = hip3Service.subscribeToAccount({
        callback: mockCallback,
      });

      await vi.runAllTimersAsync();

      expect(mockCallback).toHaveBeenCalled();
      const accountState = mockCallback.mock.calls.at(-1)?.[0];
      // Unified-mode default: spot USDC folds into total, spendable, and
      // withdrawable (all three carry the same value when perps balances
      // are zero). Per-DEX subAccountBreakdown entries stay perps-only —
      // the fold is applied once at the aggregation level, not per DEX.
      // Emitted USDC balances are canonicalized down to six decimals.
      expect(accountState.totalBalance).toBe('100.765317');
      expect(accountState.spendableBalance).toBe('100.765317');
      expect(accountState.withdrawableBalance).toBe('100.765317');
      expect(accountState.subAccountBreakdown).toEqual({
        main: {
          spendableBalance: '0',
          withdrawableBalance: '0',
          totalBalance: '0',
        },
        xyz: {
          spendableBalance: '0',
          withdrawableBalance: '0',
          totalBalance: '0',
        },
      });
      expect(mockSpotClearinghouseState).toHaveBeenCalledTimes(1);

      unsubscribe();
    });

    it('sums per-DEX cross margin summaries in the streamed account', async () => {
      vi.mocked(adaptAccountStateFromSDK).mockImplementation((state) => ({
        spendableBalance: '0',
        withdrawableBalance: '0',
        totalBalance: '0',
        marginUsed: '0',
        unrealizedPnl: '0',
        returnOnEquity: '0',
        crossMarginSummary: {
          accountValue: state.withdrawable,
          maintenanceMargin: state.crossMaintenanceMarginUsed,
          marginUsed: '2',
          notional: '3',
        },
      }));

      const clearinghouseCallbacks = new Map<string, (data: any) => void>();
      const emitClearinghouse = (dex: string, maintenance: string): void =>
        clearinghouseCallbacks.get(dex)?.({
          dex,
          clearinghouseState: {
            assetPositions: [],
            marginSummary: { accountValue: '0', totalMarginUsed: '0' },
            withdrawable: dex ? '20' : '100',
            crossMaintenanceMarginUsed: maintenance,
          },
        });
      mockSubscriptionClient.clearinghouseState.mockImplementation(
        (_params: any, callback: any) => {
          const dex = _params.dex || '';
          clearinghouseCallbacks.set(dex, callback);
          setTimeout(() => emitClearinghouse(dex, '1'), 0);
          return Promise.resolve({
            unsubscribe: vi.fn().mockResolvedValue(undefined),
          });
        },
      );
      mockSubscriptionClient.openOrders.mockImplementation(
        (_params: any, callback: any) => {
          setTimeout(() => callback({ dex: _params.dex || '', orders: [] }), 0);
          return Promise.resolve({
            unsubscribe: vi.fn().mockResolvedValue(undefined),
          });
        },
      );

      const hip3Service = new HyperLiquidSubscriptionService(
        mockClientService,
        mockWalletService,
        mockDeps,
        true,
      );
      await hip3Service.updateFeatureFlags(true, ['xyz'], [], []);

      const mockCallback = vi.fn();
      const unsubscribe = hip3Service.subscribeToAccount({
        callback: mockCallback,
      });
      await vi.runAllTimersAsync();

      expect(mockCallback.mock.calls.at(-1)?.[0].crossMarginSummary).toEqual({
        accountValue: '120',
        maintenanceMargin: '2',
        marginUsed: '4',
        notional: '6',
      });

      // A later event that changes only the summary still reaches subscribers.
      emitClearinghouse('', '5');
      await vi.runAllTimersAsync();

      expect(
        mockCallback.mock.calls.at(-1)?.[0].crossMarginSummary,
      ).toStrictEqual(expect.objectContaining({ maintenanceMargin: '6' }));

      unsubscribe();
    });

    it('does not use non-USDC spot coins in streamed spendable/withdrawable', async () => {
      vi.mocked(adaptAccountStateFromSDK).mockImplementation(() => ({
        spendableBalance: '0',
        withdrawableBalance: '0',
        totalBalance: '0',
        marginUsed: '0',
        unrealizedPnl: '0',
        returnOnEquity: '0',
      }));

      const infoClient = {
        spotClearinghouseState: vi.fn().mockResolvedValue({
          balances: [
            { coin: 'mUSD', hold: '10', total: '100' },
            { coin: 'HYPE', hold: '0', total: '999' },
          ],
        }),
        userAbstraction: vi.fn().mockResolvedValue('unifiedAccount'),
      };
      mockClientService.getInfoClient = vi.fn(() => infoClient) as never;

      mockSubscriptionClient.clearinghouseState.mockImplementation(
        (_params: any, callback: any) => {
          setTimeout(() => {
            callback({
              dex: _params.dex || '',
              clearinghouseState: {
                assetPositions: [],
                marginSummary: {
                  accountValue: '0',
                  totalMarginUsed: '0',
                },
                withdrawable: '0',
              },
            });
          }, 0);
          return Promise.resolve({
            unsubscribe: vi.fn().mockResolvedValue(undefined),
          });
        },
      );
      mockSubscriptionClient.openOrders.mockImplementation(
        (_params: any, callback: any) => {
          setTimeout(() => callback({ dex: _params.dex || '', orders: [] }), 0);
          return Promise.resolve({
            unsubscribe: vi.fn().mockResolvedValue(undefined),
          });
        },
      );

      const hip3Service = new HyperLiquidSubscriptionService(
        mockClientService,
        mockWalletService,
        mockDeps,
        true,
      );

      await hip3Service.updateFeatureFlags(true, ['xyz'], [], []);

      const mockCallback = vi.fn();
      const unsubscribe = hip3Service.subscribeToAccount({
        callback: mockCallback,
      });

      await vi.runAllTimersAsync();

      const accountState = mockCallback.mock.calls.at(-1)?.[0];
      expect(accountState.spendableBalance).toBe('0');
      expect(accountState.withdrawableBalance).toBe('0');
      expect(accountState.totalBalance).toBe('0');

      unsubscribe();
    });

    it('includes spot balance in single-DEX account updates without flickering', async () => {
      vi.mocked(adaptAccountStateFromSDK).mockImplementation(() => ({
        spendableBalance: '50',
        withdrawableBalance: '50',
        totalBalance: '200',
        marginUsed: '10',
        unrealizedPnl: '5',
        returnOnEquity: '0.05',
      }));

      // HIP-3 disabled now uses the per-DEX clearinghouseState subscription
      // (not the deprecated webData2 channel) for account updates.
      const clearinghouseData = {
        dex: '',
        clearinghouseState: {
          assetPositions: [],
          marginSummary: {
            accountValue: '200',
            totalMarginUsed: '10',
          },
          withdrawable: '50',
        },
      };

      let clearinghouseCallback: ((data: any) => void) | undefined;
      mockSubscriptionClient.clearinghouseState.mockImplementation(
        (_params: any, callback: any) => {
          clearinghouseCallback = callback;
          setTimeout(() => callback(clearinghouseData), 0);
          return Promise.resolve({
            unsubscribe: vi.fn().mockResolvedValue(undefined),
          });
        },
      );

      const singleDexService = new HyperLiquidSubscriptionService(
        mockClientService,
        mockWalletService,
        mockDeps,
        false,
      );

      const mockCallback = vi.fn();
      const unsubscribe = singleDexService.subscribeToAccount({
        callback: mockCallback,
      });

      await vi.runAllTimersAsync();

      expect(mockSubscriptionClient.webData2).not.toHaveBeenCalled();
      expect(mockCallback).toHaveBeenCalled();
      const firstUpdate = mockCallback.mock.calls.at(-1)?.[0];
      // Unified-mode default: the spot USDC ledger ($100.77, no hold)
      // already holds the perps account value, so it is all three balances.
      expect(firstUpdate.totalBalance).toBe('100.765317');
      expect(firstUpdate.spendableBalance).toBe('100.765317');
      expect(firstUpdate.withdrawableBalance).toBe('100.765317');

      // Simulate a second WebSocket tick — should still include spot balance,
      // not revert to perps-only 200.
      mockCallback.mockClear();
      expect(clearinghouseCallback).toBeDefined();

      clearinghouseCallback!(clearinghouseData);

      await vi.runAllTimersAsync();

      if (mockCallback.mock.calls.length > 0) {
        const secondUpdate = mockCallback.mock.calls.at(-1)?.[0];
        expect(secondUpdate.totalBalance).toBe('100.765317');
      }

      unsubscribe();
    });
  });

  describe('aggregateAccountStates - returnOnEquity calculation', () => {
    it('calculates positive ROE when unrealizedPnl is positive', async () => {
      // Override the adapter mock
      vi.mocked(adaptAccountStateFromSDK).mockImplementation(() => ({
        spendableBalance: '100',
        withdrawableBalance: '100',
        totalBalance: '1100',
        marginUsed: '1000',
        unrealizedPnl: '100',
        returnOnEquity: '10.0',
      }));

      const mockCallback = vi.fn();

      // Mock webData3
      mockSubscriptionClient.webData3.mockImplementation(
        (_params: any, callback: any) => {
          const mockData = {
            perpDexStates: [
              {
                clearinghouseState: { assetPositions: [] },
                openOrders: [],
                perpsAtOpenInterestCap: [],
              },
            ],
          };

          setTimeout(() => callback(mockData), 10);
          return { unsubscribe: vi.fn() };
        },
      );

      const unsubscribe = service.subscribeToAccount({
        callback: mockCallback,
      });

      await vi.runAllTimersAsync();

      expect(mockCallback).toHaveBeenCalled();
      const accountState = mockCallback.mock.calls[0][0];
      expect(accountState.marginUsed).toBe('1000');
      expect(accountState.unrealizedPnl).toBe('100');
      expect(accountState.returnOnEquity).toBe('10');

      unsubscribe();
    });

    it('calculates negative ROE when unrealizedPnl is negative', async () => {
      // Override the adapter mock
      vi.mocked(adaptAccountStateFromSDK).mockImplementation(() => ({
        spendableBalance: '0',
        withdrawableBalance: '0',
        totalBalance: '950',
        marginUsed: '1000',
        unrealizedPnl: '-50',
        returnOnEquity: '-5.0',
      }));

      const mockCallback = vi.fn();

      // Mock webData3
      mockSubscriptionClient.webData3.mockImplementation(
        (_params: any, callback: any) => {
          const mockData = {
            perpDexStates: [
              {
                clearinghouseState: { assetPositions: [] },
                openOrders: [],
                perpsAtOpenInterestCap: [],
              },
            ],
          };

          setTimeout(() => callback(mockData), 10);
          return { unsubscribe: vi.fn() };
        },
      );

      const unsubscribe = service.subscribeToAccount({
        callback: mockCallback,
      });

      await vi.runAllTimersAsync();

      expect(mockCallback).toHaveBeenCalled();
      const accountState = mockCallback.mock.calls[0][0];
      expect(accountState.marginUsed).toBe('1000');
      expect(accountState.unrealizedPnl).toBe('-50');
      expect(accountState.returnOnEquity).toBe('-5');

      unsubscribe();
    });

    it('returns zero ROE when marginUsed is zero', async () => {
      // Override the adapter mock
      vi.mocked(adaptAccountStateFromSDK).mockImplementation(() => ({
        spendableBalance: '1000',
        withdrawableBalance: '1000',
        totalBalance: '1000',
        marginUsed: '0',
        unrealizedPnl: '0',
        returnOnEquity: '0',
      }));

      const mockCallback = vi.fn();

      // Mock webData3
      mockSubscriptionClient.webData3.mockImplementation(
        (_params: any, callback: any) => {
          const mockData = {
            perpDexStates: [
              {
                clearinghouseState: { assetPositions: [] },
                openOrders: [],
                perpsAtOpenInterestCap: [],
              },
            ],
          };

          setTimeout(() => callback(mockData), 10);
          return { unsubscribe: vi.fn() };
        },
      );

      const unsubscribe = service.subscribeToAccount({
        callback: mockCallback,
      });

      await vi.runAllTimersAsync();

      expect(mockCallback).toHaveBeenCalled();
      const accountState = mockCallback.mock.calls[0][0];
      expect(accountState.marginUsed).toBe('0');
      expect(accountState.unrealizedPnl).toBe('0');
      expect(accountState.returnOnEquity).toBe('0');

      unsubscribe();
    });

    it('calculates correct ROE with mixed profit and loss positions', async () => {
      // Override the adapter mock
      vi.mocked(adaptAccountStateFromSDK).mockImplementation(() => ({
        spendableBalance: '75',
        withdrawableBalance: '75',
        totalBalance: '1575',
        marginUsed: '1500',
        unrealizedPnl: '75',
        returnOnEquity: '5.0',
      }));

      const mockCallback = vi.fn();

      // Mock webData3 - simulates account with multiple positions
      // marginUsed=1500, unrealizedPnl=75 → ROE=5.0%
      mockSubscriptionClient.webData3.mockImplementation(
        (_params: any, callback: any) => {
          const mockData = {
            perpDexStates: [
              {
                clearinghouseState: { assetPositions: [] },
                openOrders: [],
                perpsAtOpenInterestCap: [],
              },
            ],
          };

          setTimeout(() => callback(mockData), 10);
          return { unsubscribe: vi.fn() };
        },
      );

      const unsubscribe = service.subscribeToAccount({
        callback: mockCallback,
      });

      await vi.runAllTimersAsync();

      expect(mockCallback).toHaveBeenCalled();
      const accountState = mockCallback.mock.calls[0][0];
      expect(accountState.marginUsed).toBe('1500');
      expect(accountState.unrealizedPnl).toBe('75');
      expect(accountState.returnOnEquity).toBe('5');

      unsubscribe();
    });

    it('calculates high ROE with large percentage gains', async () => {
      // Override the adapter mock
      vi.mocked(adaptAccountStateFromSDK).mockImplementation(() => ({
        spendableBalance: '200',
        withdrawableBalance: '200',
        totalBalance: '300',
        marginUsed: '100',
        unrealizedPnl: '200',
        returnOnEquity: '200.0',
      }));

      const mockCallback = vi.fn();

      // Mock webData3
      mockSubscriptionClient.webData3.mockImplementation(
        (_params: any, callback: any) => {
          const mockData = {
            perpDexStates: [
              {
                clearinghouseState: { assetPositions: [] },
                openOrders: [],
                perpsAtOpenInterestCap: [],
              },
            ],
          };

          setTimeout(() => callback(mockData), 10);
          return { unsubscribe: vi.fn() };
        },
      );

      const unsubscribe = service.subscribeToAccount({
        callback: mockCallback,
      });

      await vi.runAllTimersAsync();

      expect(mockCallback).toHaveBeenCalled();
      const accountState = mockCallback.mock.calls[0][0];
      expect(accountState.marginUsed).toBe('100');
      expect(accountState.unrealizedPnl).toBe('200');
      expect(accountState.returnOnEquity).toBe('200');

      unsubscribe();
    });

    it('stores raw ROE without rounding', async () => {
      // Override the adapter mock
      vi.mocked(adaptAccountStateFromSDK).mockImplementation(() => ({
        spendableBalance: '100',
        withdrawableBalance: '100',
        totalBalance: '433',
        marginUsed: '333',
        unrealizedPnl: '100',
        returnOnEquity: '30.0',
      }));

      const mockCallback = vi.fn();

      // Mock webData3
      mockSubscriptionClient.webData3.mockImplementation(
        (_params: any, callback: any) => {
          const mockData = {
            perpDexStates: [
              {
                clearinghouseState: { assetPositions: [] },
                openOrders: [],
                perpsAtOpenInterestCap: [],
              },
            ],
          };

          setTimeout(() => callback(mockData), 10);
          return { unsubscribe: vi.fn() };
        },
      );

      const unsubscribe = service.subscribeToAccount({
        callback: mockCallback,
      });

      await vi.runAllTimersAsync();

      expect(mockCallback).toHaveBeenCalled();
      const accountState = mockCallback.mock.calls[0][0];
      expect(accountState.marginUsed).toBe('333');
      expect(accountState.unrealizedPnl).toBe('100');
      expect(accountState.returnOnEquity).toBe('30');

      unsubscribe();
    });
  });

  describe('restoreSubscriptions', () => {
    it('restores allMids subscription when price subscribers exist', async () => {
      const callback = vi.fn();
      const mockUnsubscribe = vi.fn();
      const mockSubscription = { unsubscribe: mockUnsubscribe };

      // Subscribe to prices first
      mockSubscriptionClient.allMids.mockImplementation((cb: any) => {
        setTimeout(() => {
          cb({ mids: { BTC: '50000' } });
        }, 10);
        return Promise.resolve(mockSubscription);
      });

      const unsubscribe = await service.subscribeToPrices({
        symbols: ['BTC'],
        callback,
      });

      await vi.runAllTimersAsync();

      // Clear the subscription reference to simulate reconnection
      (service as any).globalAllMidsSubscription = undefined;
      (service as any).globalAllMidsPromise = undefined;

      // Restore subscriptions
      await service.restoreSubscriptions();

      // Verify allMids subscription was re-established
      expect(mockSubscriptionClient.allMids).toHaveBeenCalledTimes(2);

      unsubscribe();
    });

    it('does not restore allMids subscription when no price subscribers exist', async () => {
      // No subscriptions created

      await service.restoreSubscriptions();

      // Verify allMids was not called
      expect(mockSubscriptionClient.allMids).not.toHaveBeenCalled();
    });

    it('restores fastAssetCtxs subscription when price subscribers exist (TAT-3387)', async () => {
      const callback = vi.fn();

      const unsubscribe = await service.subscribeToPrices({
        symbols: ['BTC'],
        callback,
      });

      await vi.runAllTimersAsync();

      expect(mockSubscriptionClient.fastAssetCtxs).toHaveBeenCalledTimes(1);

      // Restore subscriptions (simulates reconnection)
      await service.restoreSubscriptions();

      // Verify fastAssetCtxs subscription was re-established alongside allMids
      expect(mockSubscriptionClient.fastAssetCtxs).toHaveBeenCalledTimes(2);

      unsubscribe();
    });

    it('does not restore fastAssetCtxs subscription when no price subscribers exist', async () => {
      // No subscriptions created

      await service.restoreSubscriptions();

      expect(mockSubscriptionClient.fastAssetCtxs).not.toHaveBeenCalled();
    });

    // TODO: Refactor to test restoreSubscriptions through public disconnect/reconnect API

    it.skip('restores webData3 subscription when user data subscribers exist', async () => {
      const positionCallback = vi.fn();
      const mockUnsubscribe = vi.fn().mockResolvedValue(undefined);

      // Simulate DEX discovery to skip the wait
      await service.updateFeatureFlags(true, [''], [], []);

      mockSubscriptionClient.webData3.mockImplementation(
        (_params: any, callback: any) => {
          setTimeout(() => {
            callback({
              perpDexStates: [
                {
                  clearinghouseState: { assetPositions: [] },
                  openOrders: [],
                  perpDexStates: [],
                },
              ],
            });
          }, 10);
          return Promise.resolve({ unsubscribe: mockUnsubscribe });
        },
      );

      const unsubscribe = await service.subscribeToPositions({
        callback: positionCallback,
      });

      await vi.runAllTimersAsync();

      // Clear subscription references to simulate reconnection
      (service as any).webData3Subscriptions.clear();
      (service as any).webData3SubscriptionPromise = undefined;

      // Restore subscriptions
      await service.restoreSubscriptions();

      // Verify webData3 subscription was re-established
      expect(mockSubscriptionClient.webData3).toHaveBeenCalledTimes(2);

      // Cleanup
      unsubscribe();
    });

    // TODO: Refactor to test through public disconnect/reconnect API

    it.skip('restores activeAsset subscriptions for all market data subscribers', async () => {
      const marketDataCallback = vi.fn();
      const mockUnsubscribe = vi.fn();
      const mockSubscription = { unsubscribe: mockUnsubscribe };

      mockSubscriptionClient.activeAssetCtx.mockImplementation(
        (params: any, callback: any) => {
          setTimeout(() => {
            callback({
              coin: params.coin,
              ctx: {
                prevDayPx: '49000',
                funding: '0.01',
                openInterest: '1000000',
                dayNtlVlm: '50000000',
                oraclePx: '50100',
                midPx: '50000',
              },
            });
          }, 10);
          return Promise.resolve(mockSubscription);
        },
      );

      // Subscribe to market data for multiple symbols
      const unsubscribe1 = await service.subscribeToPrices({
        symbols: ['BTC'],
        callback: marketDataCallback,
        includeMarketData: true,
      });
      const unsubscribe2 = await service.subscribeToPrices({
        symbols: ['ETH'],
        callback: marketDataCallback,
        includeMarketData: true,
      });

      await vi.runAllTimersAsync();

      // Clear subscriptions to simulate reconnection
      (service as any).globalActiveAssetSubscriptions.clear();

      // Restore subscriptions
      await service.restoreSubscriptions();

      // Verify activeAssetCtx was called for each symbol (2 initial + 2 restored)
      expect(mockSubscriptionClient.activeAssetCtx).toHaveBeenCalledTimes(4);

      unsubscribe1();
      unsubscribe2();
    });

    // TODO: Refactor to test through public disconnect/reconnect API

    it.skip('clears BBO subscriptions during restoration', async () => {
      const mockUnsubscribe = vi.fn().mockResolvedValue(undefined);
      const mockSubscription = { unsubscribe: mockUnsubscribe };
      let subscriptionCallCount = 0;

      mockSubscriptionClient.bbo.mockImplementation(
        (_params: any, bboCallback: any) => {
          subscriptionCallCount++;
          setTimeout(() => {
            bboCallback({
              coin: _params.coin,
              time: Date.now(),
              bbo: [
                { px: '49900', sz: '1.5', n: 1 },
                { px: '50100', sz: '2.0', n: 1 },
              ],
            });
          }, 10);
          return Promise.resolve(mockSubscription);
        },
      );

      const unsubscribe = await service.subscribeToPrices({
        symbols: ['BTC'],
        callback: vi.fn(),
        includeOrderBook: true,
      });

      await vi.runAllTimersAsync();

      // Verify initial subscription was created
      expect((service as any).globalBboSubscriptions.size).toBe(1);
      const initialCallCount = subscriptionCallCount;

      // Set up a different subscription reference to verify it's cleared
      const oldSubscription = { unsubscribe: vi.fn() };
      (service as any).globalBboSubscriptions.set('BTC', oldSubscription);

      // Restore subscriptions
      await service.restoreSubscriptions();

      await vi.runAllTimersAsync();

      // Verify old subscription was cleared and new one was re-established
      // The map should have the new subscription, not the old one
      const currentSubscription = (service as any).globalBboSubscriptions.get(
        'BTC',
      );
      expect(currentSubscription).toBeDefined();
      expect(currentSubscription).not.toBe(oldSubscription);
      // Verify bbo was called again to re-establish the subscription
      expect(subscriptionCallCount).toBeGreaterThan(initialCallCount);

      unsubscribe();
    });

    it('schedules retry when assetCtxs restoration fails', async () => {
      vi.mocked(parseAssetName).mockImplementation((symbol: string) => ({
        symbol,
        dex: symbol === 'BTC:UNISWAP' ? 'UNISWAP' : null,
      }));

      mockClientService.getInfoClient = vi.fn(
        () =>
          ({
            meta: vi.fn().mockResolvedValue({
              universe: [{ name: 'BTC:UNISWAP' }],
            }),
          }) as any,
      );

      mockSubscriptionClient.assetCtxs = vi
        .fn()
        .mockResolvedValueOnce({
          unsubscribe: vi.fn().mockResolvedValue(undefined),
        })
        .mockRejectedValueOnce(new Error('Subscription failed'))
        .mockResolvedValueOnce({
          unsubscribe: vi.fn().mockResolvedValue(undefined),
        });

      const unsubscribe = await service.subscribeToPrices({
        symbols: ['BTC:UNISWAP'],
        callback: vi.fn(),
        includeMarketData: true,
      });

      await vi.runAllTimersAsync();

      await expect(service.restoreSubscriptions()).resolves.not.toThrow();
      expect(mockSubscriptionClient.assetCtxs).toHaveBeenCalledTimes(2);

      await vi.advanceTimersByTimeAsync(1000);

      expect(mockSubscriptionClient.assetCtxs).toHaveBeenCalledTimes(3);
      expect(mockDeps.logger.error).toHaveBeenCalled();

      unsubscribe();
    });

    // TODO: Refactor to test through public disconnect/reconnect API

    it.skip('restores all subscription types when multiple subscriber types exist', async () => {
      const priceCallback = vi.fn();
      const positionCallback = vi.fn();
      const allTypesMarketDataCallback = vi.fn();
      const mockUnsubscribe = vi.fn().mockResolvedValue(undefined);
      const mockSubscription = { unsubscribe: mockUnsubscribe };

      // Simulate DEX discovery to skip the wait
      await service.updateFeatureFlags(true, [''], [], []);

      mockSubscriptionClient.allMids.mockImplementation((cb: any) => {
        setTimeout(() => {
          cb({ mids: { BTC: '50000' } });
        }, 10);
        return Promise.resolve(mockSubscription);
      });

      mockSubscriptionClient.webData3.mockImplementation(
        (_params: any, callback: any) => {
          setTimeout(() => {
            callback({
              perpDexStates: [
                {
                  clearinghouseState: { assetPositions: [] },
                  openOrders: [],
                  perpDexStates: [],
                },
              ],
            });
          }, 10);
          return Promise.resolve(mockSubscription);
        },
      );

      mockSubscriptionClient.activeAssetCtx.mockImplementation(
        (params: any, callback: any) => {
          setTimeout(() => {
            callback({
              coin: params.coin,
              ctx: {
                prevDayPx: '49000',
                funding: '0.01',
                openInterest: '1000000',
                dayNtlVlm: '50000000',
                oraclePx: '50100',
                midPx: '50000',
              },
            });
          }, 10);
          return Promise.resolve(mockSubscription);
        },
      );

      // Create subscriptions for all types
      const unsubscribe1 = await service.subscribeToPrices({
        symbols: ['BTC'],
        callback: priceCallback,
      });
      const unsubscribe2 = await service.subscribeToPositions({
        callback: positionCallback,
      });
      const unsubscribe3 = await service.subscribeToPrices({
        symbols: ['ETH'],
        callback: allTypesMarketDataCallback,
        includeMarketData: true,
      });

      await vi.runAllTimersAsync();

      // Clear all subscription references
      (service as any).globalAllMidsSubscription = undefined;
      (service as any).globalAllMidsPromise = undefined;
      (service as any).webData3Subscriptions.clear();
      (service as any).webData3SubscriptionPromise = undefined;
      (service as any).globalActiveAssetSubscriptions.clear();

      // Restore all subscriptions
      await service.restoreSubscriptions();

      // Verify all subscription types were restored
      expect(mockSubscriptionClient.allMids).toHaveBeenCalledTimes(2);
      expect(mockSubscriptionClient.webData3).toHaveBeenCalledTimes(2);
      expect(mockSubscriptionClient.activeAssetCtx).toHaveBeenCalledTimes(2);

      unsubscribe1();
      unsubscribe2();
      unsubscribe3();
    });
  });

  describe('subscribeToOrderBook (L2Book)', () => {
    it('should subscribe to L2Book with correct params', async () => {
      const mockCallback = vi.fn();
      const mockL2BookSubscription = {
        unsubscribe: vi.fn().mockResolvedValue(undefined),
      };

      mockSubscriptionClient.l2Book.mockImplementation(
        (_params: any, callback: any) => {
          setTimeout(() => {
            callback({
              coin: 'BTC',
              levels: [
                [{ px: '49900', sz: '1.5', n: 3 }],
                [{ px: '50100', sz: '2.0', n: 5 }],
              ],
            });
          }, 0);
          return Promise.resolve(mockL2BookSubscription);
        },
      );

      const params: SubscribeOrderBookParams = {
        symbol: 'BTC',
        levels: 10,
        nSigFigs: 5,
        callback: mockCallback,
      };

      const unsubscribe = service.subscribeToOrderBook(params);

      await vi.runAllTimersAsync();

      expect(mockSubscriptionClient.l2Book).toHaveBeenCalledWith(
        { coin: 'BTC', nSigFigs: 5, mantissa: undefined, fast: undefined },
        expect.any(Function),
        { onError: expect.any(Function) },
      );

      expect(typeof unsubscribe).toBe('function');
    });

    it('should process L2Book data and call callback with OrderBookData', async () => {
      const mockCallback = vi.fn();
      const mockL2BookSubscription = {
        unsubscribe: vi.fn().mockResolvedValue(undefined),
      };

      mockSubscriptionClient.l2Book.mockImplementation(
        (_params: any, callback: any) => {
          setTimeout(() => {
            callback({
              coin: 'BTC',
              levels: [
                [
                  { px: '49900', sz: '1.0', n: 2 },
                  { px: '49800', sz: '2.0', n: 3 },
                ],
                [
                  { px: '50100', sz: '1.5', n: 4 },
                  { px: '50200', sz: '2.5', n: 5 },
                ],
              ],
            });
          }, 0);
          return Promise.resolve(mockL2BookSubscription);
        },
      );

      service.subscribeToOrderBook({
        symbol: 'BTC',
        levels: 10,
        callback: mockCallback,
      });

      await vi.runAllTimersAsync();

      expect(mockCallback).toHaveBeenCalledWith(
        expect.objectContaining({
          bids: expect.arrayContaining([
            expect.objectContaining({
              price: '49900',
              size: '1.0',
            }),
          ]),
          asks: expect.arrayContaining([
            expect.objectContaining({
              price: '50100',
              size: '1.5',
            }),
          ]),
          // The shared helper's numbers in the stream's string format.
          spread: '200.00000',
          spreadPercentage: calculateOrderBookSpread({
            bestBid: '49900',
            bestAsk: '50100',
          })?.spreadPercentage.toFixed(4),
          midPrice: '50000.00000',
          lastUpdated: expect.any(Number),
          maxTotal: expect.any(String),
        }),
      );
    });

    it('should unsubscribe when cleanup function is called', async () => {
      const mockCallback = vi.fn();
      const mockUnsubscribe = vi.fn().mockResolvedValue(undefined);

      mockSubscriptionClient.l2Book.mockImplementation(
        (_params: any, callback: any) => {
          setTimeout(() => {
            callback({
              coin: 'BTC',
              levels: [
                [{ px: '49900', sz: '1.5', n: 3 }],
                [{ px: '50100', sz: '2.0', n: 5 }],
              ],
            });
          }, 0);
          return Promise.resolve({ unsubscribe: mockUnsubscribe });
        },
      );

      const unsubscribe = service.subscribeToOrderBook({
        symbol: 'BTC',
        callback: mockCallback,
      });

      await vi.runAllTimersAsync();

      // Unsubscribe
      unsubscribe();

      await vi.runAllTimersAsync();

      expect(mockUnsubscribe).toHaveBeenCalled();
    });

    it('should call onError callback when subscription fails', async () => {
      const mockCallback = vi.fn();
      const mockOnError = vi.fn();

      mockSubscriptionClient.l2Book.mockRejectedValue(
        new Error('L2Book subscription failed'),
      );

      service.subscribeToOrderBook({
        symbol: 'BTC',
        callback: mockCallback,
        onError: mockOnError,
      });

      await vi.runAllTimersAsync();

      expect(mockOnError).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'L2Book subscription failed',
        }),
      );
    });

    it('should handle subscription client not available', async () => {
      mockClientService.getSubscriptionClient.mockReturnValue(undefined);

      const mockCallback = vi.fn();
      const mockOnError = vi.fn();

      const unsubscribe = service.subscribeToOrderBook({
        symbol: 'BTC',
        callback: mockCallback,
        onError: mockOnError,
      });

      await vi.runAllTimersAsync();

      // Should call onError with appropriate message
      expect(mockOnError).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'Subscription client not available',
        }),
      );

      // Should return a no-op unsubscribe function
      expect(typeof unsubscribe).toBe('function');
      expect(mockSubscriptionClient.l2Book).not.toHaveBeenCalled();
    });

    it('should handle missing levels gracefully', async () => {
      const mockCallback = vi.fn();

      mockSubscriptionClient.l2Book.mockImplementation(
        (_params: any, callback: any) => {
          setTimeout(() => {
            callback({
              coin: 'BTC',
              levels: undefined,
            });
          }, 0);
          return Promise.resolve({
            unsubscribe: vi.fn().mockResolvedValue(undefined),
          });
        },
      );

      service.subscribeToOrderBook({
        symbol: 'BTC',
        callback: mockCallback,
      });

      await vi.runAllTimersAsync();

      // Should not crash - callback should not be called for invalid data
      // (the implementation checks for data?.levels being truthy)
      expect(mockCallback).not.toHaveBeenCalled();
    });

    it('should ignore data for different coins', async () => {
      const mockCallback = vi.fn();

      mockSubscriptionClient.l2Book.mockImplementation(
        (_params: any, callback: any) => {
          // First send data for wrong coin
          setTimeout(() => {
            callback({
              coin: 'ETH',
              levels: [
                [{ px: '2900', sz: '10', n: 1 }],
                [{ px: '3000', sz: '20', n: 1 }],
              ],
            });
          }, 0);
          // Then send data for correct coin
          setTimeout(() => {
            callback({
              coin: 'BTC',
              levels: [
                [{ px: '49900', sz: '1.5', n: 3 }],
                [{ px: '50100', sz: '2.0', n: 5 }],
              ],
            });
          }, 10);
          return Promise.resolve({
            unsubscribe: vi.fn().mockResolvedValue(undefined),
          });
        },
      );

      service.subscribeToOrderBook({
        symbol: 'BTC',
        callback: mockCallback,
      });

      await vi.runAllTimersAsync();

      // Should only receive data for BTC, not ETH
      expect(mockCallback).toHaveBeenCalledTimes(1);
      expect(mockCallback).toHaveBeenCalledWith(
        expect.objectContaining({
          bids: expect.arrayContaining([
            expect.objectContaining({ price: '49900' }),
          ]),
        }),
      );
    });

    it('should pass mantissa parameter when provided', async () => {
      const mockCallback = vi.fn();

      mockSubscriptionClient.l2Book.mockImplementation(
        (_params: any, callback: any) => {
          setTimeout(() => {
            callback({
              coin: 'BTC',
              levels: [
                [{ px: '49900', sz: '1.5', n: 3 }],
                [{ px: '50100', sz: '2.0', n: 5 }],
              ],
            });
          }, 0);
          return Promise.resolve({
            unsubscribe: vi.fn().mockResolvedValue(undefined),
          });
        },
      );

      service.subscribeToOrderBook({
        symbol: 'BTC',
        nSigFigs: 5,
        mantissa: 2,
        callback: mockCallback,
      });

      await vi.runAllTimersAsync();

      expect(mockSubscriptionClient.l2Book).toHaveBeenCalledWith(
        { coin: 'BTC', nSigFigs: 5, mantissa: 2 },
        expect.any(Function),
        { onError: expect.any(Function) },
      );
    });

    it('should calculate cumulative totals correctly', async () => {
      const mockCallback = vi.fn();

      mockSubscriptionClient.l2Book.mockImplementation(
        (_params: any, callback: any) => {
          setTimeout(() => {
            callback({
              coin: 'BTC',
              levels: [
                [
                  { px: '50000', sz: '1.0', n: 1 },
                  { px: '49900', sz: '2.0', n: 1 },
                  { px: '49800', sz: '3.0', n: 1 },
                ],
                [
                  { px: '50100', sz: '0.5', n: 1 },
                  { px: '50200', sz: '1.5', n: 1 },
                ],
              ],
            });
          }, 0);
          return Promise.resolve({
            unsubscribe: vi.fn().mockResolvedValue(undefined),
          });
        },
      );

      service.subscribeToOrderBook({
        symbol: 'BTC',
        levels: 10,
        callback: mockCallback,
      });

      await vi.runAllTimersAsync();

      const orderBookData = mockCallback.mock.calls[0][0];

      // Verify cumulative bid totals: 1.0, 3.0, 6.0
      expect(parseFloat(orderBookData.bids[0].total)).toBe(1);
      expect(parseFloat(orderBookData.bids[1].total)).toBe(3);
      expect(parseFloat(orderBookData.bids[2].total)).toBe(6);

      // Verify cumulative ask totals: 0.5, 2.0
      expect(parseFloat(orderBookData.asks[0].total)).toBe(0.5);
      expect(parseFloat(orderBookData.asks[1].total)).toBe(2);

      // Verify maxTotal is the larger of bid/ask cumulative totals
      expect(parseFloat(orderBookData.maxTotal)).toBe(6);
    });

    it('should limit levels based on the levels parameter', async () => {
      const mockCallback = vi.fn();

      mockSubscriptionClient.l2Book.mockImplementation(
        (_params: any, callback: any) => {
          setTimeout(() => {
            callback({
              coin: 'BTC',
              levels: [
                [
                  { px: '50000', sz: '1.0', n: 1 },
                  { px: '49900', sz: '2.0', n: 1 },
                  { px: '49800', sz: '3.0', n: 1 },
                  { px: '49700', sz: '4.0', n: 1 },
                  { px: '49600', sz: '5.0', n: 1 },
                ],
                [
                  { px: '50100', sz: '0.5', n: 1 },
                  { px: '50200', sz: '1.5', n: 1 },
                  { px: '50300', sz: '2.5', n: 1 },
                  { px: '50400', sz: '3.5', n: 1 },
                  { px: '50500', sz: '4.5', n: 1 },
                ],
              ],
            });
          }, 0);
          return Promise.resolve({
            unsubscribe: vi.fn().mockResolvedValue(undefined),
          });
        },
      );

      service.subscribeToOrderBook({
        symbol: 'BTC',
        levels: 3,
        callback: mockCallback,
      });

      await vi.runAllTimersAsync();

      const orderBookData = mockCallback.mock.calls[0][0];

      // Should only have 3 levels on each side
      expect(orderBookData.bids.length).toBe(3);
      expect(orderBookData.asks.length).toBe(3);
    });

    it('forwards fast: true to the SDK l2Book call', async () => {
      const mockCallback = vi.fn();
      mockSubscriptionClient.l2Book.mockImplementation(
        (_params: any, callback: any) => {
          setTimeout(() => {
            callback({
              coin: 'BTC',
              levels: [
                [{ px: '49900', sz: '1.0', n: 1 }],
                [{ px: '50100', sz: '1.0', n: 1 }],
              ],
            });
          }, 0);
          return Promise.resolve({
            unsubscribe: vi.fn().mockResolvedValue(undefined),
          });
        },
      );

      service.subscribeToOrderBook({
        symbol: 'BTC',
        fast: true,
        callback: mockCallback,
      });

      await vi.runAllTimersAsync();

      expect(mockSubscriptionClient.l2Book).toHaveBeenCalledWith(
        expect.objectContaining({ coin: 'BTC', fast: true }),
        expect.any(Function),
        { onError: expect.any(Function) },
      );
    });

    it('does not send fast flag when fast is omitted', async () => {
      const mockCallback = vi.fn();
      mockSubscriptionClient.l2Book.mockImplementation(
        (_params: any, callback: any) => {
          setTimeout(() => {
            callback({
              coin: 'BTC',
              levels: [
                [{ px: '49900', sz: '1.0', n: 1 }],
                [{ px: '50100', sz: '1.0', n: 1 }],
              ],
            });
          }, 0);
          return Promise.resolve({
            unsubscribe: vi.fn().mockResolvedValue(undefined),
          });
        },
      );

      service.subscribeToOrderBook({
        symbol: 'BTC',
        callback: mockCallback,
      });

      await vi.runAllTimersAsync();

      const calledWith = mockSubscriptionClient.l2Book.mock.calls[0][0];
      expect(calledWith.fast).toBeUndefined();
    });
  });

  describe('Subscription Race Guards (#28141)', () => {
    it('closes a webData3 subscription that opens after its last subscriber unsubscribes', async () => {
      const late = createDeferred<MockSubscription>();
      const lateSub: MockSubscription = {
        unsubscribe: vi.fn().mockResolvedValue(undefined),
      };
      const nextSub: MockSubscription = {
        unsubscribe: vi.fn().mockResolvedValue(undefined),
      };
      mockSubscriptionClient.webData3
        .mockImplementationOnce(() => late.promise)
        .mockImplementationOnce(() => Promise.resolve(nextSub));

      const unsubscribe = service.subscribeToOICaps({ callback: vi.fn() });
      await vi.advanceTimersByTimeAsync(0);
      expect(mockSubscriptionClient.webData3).toHaveBeenCalledOnce();
      unsubscribe();

      late.resolve(lateSub);
      await vi.advanceTimersByTimeAsync(0);
      expect(lateSub.unsubscribe).toHaveBeenCalledOnce();

      // The late handle was not stored: the next subscriber opens its own,
      // and its cleanup closes only that one.
      const unsubscribeNext = service.subscribeToOICaps({ callback: vi.fn() });
      await vi.advanceTimersByTimeAsync(0);
      expect(mockSubscriptionClient.webData3).toHaveBeenCalledTimes(2);
      unsubscribeNext();
      await vi.advanceTimersByTimeAsync(0);
      expect(nextSub.unsubscribe).toHaveBeenCalledOnce();
      expect(lateSub.unsubscribe).toHaveBeenCalledOnce();
    });

    it('unsubscribes stale assetCtxs when a newer pending promise exists', async () => {
      vi.mocked(parseAssetName).mockImplementation((symbol: string) => ({
        symbol,
        dex: symbol === 'BTC:UNISWAP' ? 'UNISWAP' : null,
      }));
      service.setDexMetaCache('UNISWAP', {
        universe: [{ name: 'BTC:UNISWAP' }],
      } as any);

      let resolveFirst: (sub: MockSubscription) => void = () => undefined;
      const firstMockSub: MockSubscription = {
        unsubscribe: vi.fn().mockResolvedValue(undefined),
      };
      const secondMockSub: MockSubscription = {
        unsubscribe: vi.fn().mockResolvedValue(undefined),
      };
      mockSubscriptionClient.allMids.mockResolvedValue({
        unsubscribe: vi.fn().mockResolvedValue(undefined),
      });

      let callCount = 0;
      mockSubscriptionClient.assetCtxs.mockImplementation(() => {
        callCount += 1;
        if (callCount === 1) {
          return new Promise<MockSubscription>((resolve) => {
            resolveFirst = resolve;
          });
        }
        return Promise.resolve(secondMockSub);
      });

      const unsubscribe = await service.subscribeToPrices({
        symbols: ['BTC:UNISWAP'],
        callback: vi.fn(),
        includeMarketData: true,
      });
      await vi.runAllTimersAsync();

      unsubscribe();

      await service.subscribeToPrices({
        symbols: ['BTC:UNISWAP'],
        callback: vi.fn(),
        includeMarketData: true,
      });
      await vi.runAllTimersAsync();

      resolveFirst(firstMockSub);
      await vi.runAllTimersAsync();

      expect(firstMockSub.unsubscribe).toHaveBeenCalled();
      expect(secondMockSub.unsubscribe).not.toHaveBeenCalled();
    });

    it('unsubscribes stale BBO when a newer pending promise exists', async () => {
      let resolveFirst: (sub: MockSubscription) => void = () => undefined;
      const firstMockSub: MockSubscription = {
        unsubscribe: vi.fn().mockResolvedValue(undefined),
      };
      const secondMockSub: MockSubscription = {
        unsubscribe: vi.fn().mockResolvedValue(undefined),
      };

      let callCount = 0;
      mockSubscriptionClient.bbo.mockImplementation(() => {
        callCount += 1;
        if (callCount === 1) {
          return new Promise<MockSubscription>((resolve) => {
            resolveFirst = resolve;
          });
        }

        return Promise.resolve(secondMockSub);
      });

      const unsubscribe1 = await service.subscribeToPrices({
        symbols: ['BTC'],
        callback: vi.fn(),
        includeOrderBook: true,
      });
      await vi.runAllTimersAsync();

      unsubscribe1();

      await service.subscribeToPrices({
        symbols: ['BTC'],
        callback: vi.fn(),
        includeOrderBook: true,
      });
      await vi.runAllTimersAsync();

      resolveFirst(firstMockSub);
      await vi.runAllTimersAsync();

      expect(firstMockSub.unsubscribe).toHaveBeenCalled();
      expect(secondMockSub.unsubscribe).not.toHaveBeenCalled();
    });

    it('unsubscribes stale activeAssetCtx when a newer pending promise exists', async () => {
      // Arrange: make first activeAssetCtx return a deferred promise
      let resolveFirst: (sub: MockSubscription) => void = () => undefined;
      const firstMockSub: MockSubscription = {
        unsubscribe: vi.fn().mockResolvedValue(undefined),
      };
      const secondMockSub: MockSubscription = {
        unsubscribe: vi.fn().mockResolvedValue(undefined),
      };

      let callCount = 0;
      mockSubscriptionClient.activeAssetCtx.mockImplementation(() => {
        callCount += 1;
        if (callCount === 1) {
          // First call: deferred promise (simulates slow network)
          return new Promise<MockSubscription>((resolve) => {
            resolveFirst = resolve;
          });
        }
        // Second call: resolves immediately
        return Promise.resolve(secondMockSub);
      });

      // Act: first subscription
      const unsubscribe1 = await service.subscribeToPrices({
        symbols: ['BTC'],
        callback: vi.fn(),
        includeMarketData: true,
      });
      await vi.runAllTimersAsync();

      // Cleanup first subscription (decrements count, clears pending)
      unsubscribe1();

      // Second subscription for same symbol (creates new pending promise)
      await service.subscribeToPrices({
        symbols: ['BTC'],
        callback: vi.fn(),
        includeMarketData: true,
      });
      await vi.runAllTimersAsync();

      // Now resolve the first (stale) promise
      resolveFirst(firstMockSub);
      await vi.runAllTimersAsync();

      // Assert: stale subscription was unsubscribed
      expect(firstMockSub.unsubscribe).toHaveBeenCalled();
      // Fresh subscription was NOT unsubscribed
      expect(secondMockSub.unsubscribe).not.toHaveBeenCalled();
    });

    it('handles activeAssetCtx subscription error gracefully', async () => {
      // Arrange: make activeAssetCtx reject
      mockSubscriptionClient.activeAssetCtx.mockRejectedValue(
        new Error('WebSocket connection failed'),
      );

      // Act: subscribe with market data — should not throw
      const unsubscribe = await service.subscribeToPrices({
        symbols: ['BTC'],
        callback: vi.fn(),
        includeMarketData: true,
      });
      await vi.runAllTimersAsync();

      // Assert: error was logged, service still functional
      expect(mockDeps.logger.error).toHaveBeenCalled();
      expect(typeof unsubscribe).toBe('function');
    });

    it('logs method name (not class name) for transient SDK errors', async () => {
      // Arrange: make activeAssetCtx reject with a WebSocketRequestError
      const transientError = new Error(
        'Unknown error while making a WebSocket request',
      );
      transientError.name = 'WebSocketRequestError';
      mockSubscriptionClient.activeAssetCtx.mockRejectedValue(transientError);

      // Act
      await service.subscribeToPrices({
        symbols: ['BTC'],
        callback: vi.fn(),
        includeMarketData: true,
      });
      await vi.runAllTimersAsync();

      // Assert: debugLogger received method context, not the class name
      expect(mockDeps.debugLogger.log).toHaveBeenCalledWith(
        expect.stringContaining('ensureActiveAssetSubscription'),
      );
      expect(mockDeps.debugLogger.log).not.toHaveBeenCalledWith(
        expect.stringContaining('HyperLiquidSubscriptionService:'),
      );
      // Sentry logger should NOT have been called with the transient error
      expect(mockDeps.logger.error).not.toHaveBeenCalledWith(
        transientError,
        expect.anything(),
      );
    });

    describe('device network error reporting', () => {
      /**
       * Build an error shaped like the Hyperliquid SDK's `HttpRequestError`
       * for a fetch that failed before a response existed: the message
       * embeds the cause and the original failure rides along as `cause`.
       *
       * @param cause - The transport-level failure the SDK wrapped.
       * @returns An HttpRequestError-shaped error wrapping the cause.
       */
      const httpTransportFailure = (cause: unknown): Error =>
        Object.assign(
          new Error(
            `Unknown HTTP request error: ${
              cause instanceof Error ? cause.message : String(cause)
            }`,
          ),
          { name: 'HttpRequestError', cause },
        );

      it.each([
        [
          'an iOS DNS failure',
          'Error Domain=NSURLErrorDomain Code=-1003 "A server with the specified hostname could not be found."',
        ],
        [
          'an iOS offline failure',
          'Error Domain=NSURLErrorDomain Code=-1009 "The Internet connection appears to be offline."',
        ],
        [
          'a Cronet name-resolution failure',
          'Cronet failed: Exception in CronetUrlRequest: net::ERR_NAME_NOT_RESOLVED',
        ],
        [
          'a Cronet connection-reset failure',
          'Cronet failed: Exception in CronetUrlRequest: net::ERR_CONNECTION_RESET',
        ],
      ])(
        'downgrades %s to debug logging instead of Sentry',
        async (_label, causeMessage) => {
          const transportError = httpTransportFailure(new Error(causeMessage));
          mockSubscriptionClient.activeAssetCtx.mockRejectedValue(
            transportError,
          );

          await service.subscribeToPrices({
            symbols: ['BTC'],
            callback: vi.fn(),
            includeMarketData: true,
          });
          await vi.runAllTimersAsync();

          expect(mockDeps.debugLogger.log).toHaveBeenCalledWith(
            expect.stringContaining('[Perps suppressed connection error]'),
          );
          expect(mockDeps.logger.error).not.toHaveBeenCalledWith(
            transportError,
            expect.anything(),
          );
        },
      );

      it('downgrades an abort error to debug logging instead of Sentry', async () => {
        const abortError = new Error('The operation was aborted.');
        abortError.name = 'AbortError';
        mockSubscriptionClient.activeAssetCtx.mockRejectedValue(abortError);

        await service.subscribeToPrices({
          symbols: ['BTC'],
          callback: vi.fn(),
          includeMarketData: true,
        });
        await vi.runAllTimersAsync();

        expect(mockDeps.debugLogger.log).toHaveBeenCalledWith(
          expect.stringContaining('[Perps suppressed connection error]'),
        );
        expect(mockDeps.logger.error).not.toHaveBeenCalledWith(
          abortError,
          expect.anything(),
        );
      });

      it('still reports a TLS certificate failure to Sentry', async () => {
        const transportError = httpTransportFailure(
          new Error(
            'Cronet failed: Exception in CronetUrlRequest: net::ERR_CERT_AUTHORITY_INVALID',
          ),
        );
        mockSubscriptionClient.activeAssetCtx.mockRejectedValue(transportError);

        await service.subscribeToPrices({
          symbols: ['BTC'],
          callback: vi.fn(),
          includeMarketData: true,
        });
        await vi.runAllTimersAsync();

        expect(mockDeps.logger.error).toHaveBeenCalledWith(
          transportError,
          expect.anything(),
        );
        expect(mockDeps.debugLogger.log).not.toHaveBeenCalledWith(
          expect.stringContaining('[Perps suppressed connection error]'),
        );
      });

      it('still reports genuine Hyperliquid API errors to Sentry', async () => {
        const apiError = new Error('Insufficient margin available');
        mockSubscriptionClient.activeAssetCtx.mockRejectedValue(apiError);

        await service.subscribeToPrices({
          symbols: ['BTC'],
          callback: vi.fn(),
          includeMarketData: true,
        });
        await vi.runAllTimersAsync();

        expect(mockDeps.logger.error).toHaveBeenCalledWith(
          apiError,
          expect.anything(),
        );
        expect(mockDeps.debugLogger.log).not.toHaveBeenCalledWith(
          expect.stringContaining('[Perps suppressed connection error]'),
        );
      });
    });
  });
});
