import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock, Mocked } from 'vitest';

import {
  PERPS_EVENT_PROPERTY,
  PERPS_EVENT_VALUE,
} from '../../../src/constants/eventNames.js';
import { PerpsControllerError } from '../../../src/errors.js';
import { PERPS_ERROR_CODES } from '../../../src/perpsErrorCodes.js';
import { AggregatedPerpsProvider } from '../../../src/providers/AggregatedPerpsProvider.js';
import type { ServiceContext } from '../../../src/services/ServiceContext.js';
import { TradingService } from '../../../src/services/TradingService.js';
import { PerpsAnalyticsEvent } from '../../../src/types/index.js';
import type {
  PerpsProvider,
  OrderParams,
  OrderResult,
  EditOrderParams,
  CancelOrderParams,
  CancelOrdersParams,
  ClosePositionParams,
  ClosePositionsParams,
  Position,
  Order,
  UpdatePositionTPSLParams,
  PerpsPlatformDependencies,
  PerpsFeeResolution,
  PerpsProviderType,
} from '../../../src/types/index.js';
import {
  attachErrorLogData,
  attachProviderErrorCause,
  getProviderErrorCause,
} from '../../../src/utils/errorContext.js';
import { createErrorResult } from '../../../src/utils/hyperLiquidValidation.js';
import { resolveSubscriptionWaiverRate } from '../../../src/utils/subscriptionFeeWaiver.js';
/* eslint-disable */
import { createMockHyperLiquidProvider } from '../../helpers/providerMocks.js';
import {
  createDeferred,
  createMockServiceContext,
  createMockPerpsControllerState,
  createMockInfrastructure,
} from '../../helpers/serviceMocks.js';

vi.mock('uuid', () => ({ v4: () => 'mock-trace-id' }));

describe('TradingService', () => {
  let mockProvider: Mocked<PerpsProvider>;
  let mockContext: ServiceContext;
  let mockDeps: Mocked<PerpsPlatformDependencies>;
  let tradingService: TradingService;
  let mockReportOrderToDataLake: Mock;
  let mockWithStreamPause: Mock;
  let mockGetPositions: Mock;
  let mockGetOpenOrders: Mock;
  let mockSaveTradeConfiguration: Mock;
  let mockRewardsIntegrationService: {
    calculateUserFeeDiscount: Mock;
    resolveFee: Mock;
  };

  /**
   * Statuses of every trade-transaction event emitted so far.
   *
   * @returns The `status` property of each event, in emission order.
   */
  const tradeTransactionStatuses = (): unknown[] =>
    (
      mockDeps.metrics.trackPerpsEvent as Mock<
        (...args: [PerpsAnalyticsEvent, Record<string, unknown>]) => void
      >
    ).mock.calls
      .filter((call) => call[0] === PerpsAnalyticsEvent.TradeTransaction)
      .map((call) => call[1][PERPS_EVENT_PROPERTY.STATUS]);

  const defaultFeeResolution: PerpsFeeResolution = {
    feeBips: 10,
    discountBips: undefined,
    source: 'default',
    subscription: { eligible: false, reason: 'no-source' },
  };
  const hyperliquidMainnetScope = {
    providerId: 'hyperliquid',
    isTestnet: false,
  } as const;

  const createContextWithRewards = (): ServiceContext =>
    createMockServiceContext({
      errorContext: { controller: 'TradingService', method: 'test' },
      stateManager: {
        update: vi.fn(),
        getState: vi.fn(() => createMockPerpsControllerState()),
      },
    });

  beforeEach(() => {
    mockDeps = createMockInfrastructure();
    tradingService = new TradingService(mockDeps);
    mockRewardsIntegrationService = {
      calculateUserFeeDiscount: vi.fn().mockResolvedValue(undefined),
      resolveFee: vi.fn(async () => {
        const discountBips =
          await mockRewardsIntegrationService.calculateUserFeeDiscount();
        return discountBips === undefined
          ? defaultFeeResolution
          : {
              ...defaultFeeResolution,
              discountBips,
              source: 'rewards' as const,
            };
      }),
    };
    // Set controller dependencies for fee discount calculation
    tradingService.setControllerDependencies({
      rewardsIntegrationService: mockRewardsIntegrationService as never,
    });
    mockProvider =
      createMockHyperLiquidProvider() as unknown as Mocked<PerpsProvider>;
    mockSaveTradeConfiguration = vi.fn();
    mockContext = createMockServiceContext({
      errorContext: { controller: 'TradingService', method: 'test' },
      stateManager: {
        update: vi.fn(),
        getState: vi.fn(() => createMockPerpsControllerState()),
      },
      saveTradeConfiguration: mockSaveTradeConfiguration,
    });
    mockReportOrderToDataLake = vi.fn().mockResolvedValue(undefined);
    mockWithStreamPause = vi.fn(async (callback) => await callback());
    mockGetPositions = vi.fn().mockResolvedValue([]);
    mockGetOpenOrders = vi.fn().mockResolvedValue([]);

    vi.clearAllMocks();
  });

  describe('placeOrder', () => {
    it('owns bound Scale intent across a held fee resolution', async () => {
      const release = createDeferred<PerpsFeeResolution>();
      mockRewardsIntegrationService.resolveFee.mockReturnValue(release.promise);
      mockProvider.placeOrder.mockResolvedValue({ success: true });
      const expectation = {
        prices: ['100', '200'],
        sizes: ['1', '1'],
        totalSize: '2',
        totalNotional: '300',
        minimumBaseSize: '0.1',
        minimumQuoteAmount: '1',
        sizeDecimals: 1,
      };
      const request: OrderParams = {
        symbol: 'BTC',
        orderType: 'scale',
        isBuy: true,
        size: '2',
        expectedScaleLadder: expectation,
      };
      const original = JSON.parse(JSON.stringify(request)) as OrderParams;
      const pending = tradingService.placeOrder({
        provider: mockProvider,
        params: request,
        context: mockContext,
        reportOrderToDataLake: mockReportOrderToDataLake,
      });
      request.size = '200';
      expectation.prices[0] = '1';
      expectation.sizes[0] = '100';
      request.expectedScaleLadder = { ...expectation, totalSize: '200' };
      delete request.expectedScaleLadder;
      release.resolve(defaultFeeResolution);
      await pending;
      expect(mockProvider.placeOrder).toHaveBeenCalledWith(
        expect.objectContaining(original),
      );
    });

    it('resolves a grant for the aggregated provider write route, passes it, then clears it', async () => {
      const resolution: PerpsFeeResolution = {
        feeBips: 2,
        discountBips: 8000,
        source: 'grant',
        subscription: { eligible: false, reason: 'no-source' },
      };
      const params: OrderParams = {
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        orderType: 'market',
        providerId: 'hyperliquid',
      };
      const aggregatedProvider = {
        ...mockProvider,
        protocolId: 'aggregated',
        getWriteProviderId: vi.fn(() => 'hyperliquid' as const),
        setUserFeeResolution: vi.fn(),
      } as unknown as Mocked<PerpsProvider>;
      mockRewardsIntegrationService.resolveFee.mockResolvedValue(resolution);
      aggregatedProvider.placeOrder.mockImplementation(async () => {
        expect(
          aggregatedProvider.setUserFeeResolution,
        ).toHaveBeenLastCalledWith(resolution);
        expect(aggregatedProvider.setUserFeeDiscount).not.toHaveBeenCalled();
        return { success: true };
      });

      await tradingService.placeOrder({
        provider: aggregatedProvider,
        params,
        context: mockContext,
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledTimes(1);
      expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledWith(
        undefined,
        { providerId: 'hyperliquid', isTestnet: false },
        0,
      );
      expect(aggregatedProvider.getWriteProviderId).toHaveBeenCalledWith(
        'hyperliquid',
      );
      expect(aggregatedProvider.placeOrder).toHaveBeenCalledWith(params);
      expect(aggregatedProvider.setUserFeeResolution).toHaveBeenLastCalledWith(
        undefined,
      );
      expect(aggregatedProvider.setUserFeeDiscount).not.toHaveBeenCalled();
    });

    it('preserves the subscription source through order construction', async () => {
      mockProvider.setUserFeeResolution = vi.fn();
      const subscriptionResolution: PerpsFeeResolution = {
        feeBips: 0,
        discountBips: 10000,
        source: 'subscription',
        subscription: {
          eligible: true,
          reason: 'eligible',
          remainingNotionalUsd: 1500,
        },
      };
      const orderParams: OrderParams = {
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        orderType: 'market',
      };
      mockRewardsIntegrationService.resolveFee.mockResolvedValue(
        subscriptionResolution,
      );
      mockProvider.placeOrder.mockResolvedValue({ success: true });

      await tradingService.placeOrder({
        provider: mockProvider,
        params: orderParams,
        context: mockContext,
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      expect(mockProvider.setUserFeeResolution).toHaveBeenCalledWith(
        subscriptionResolution,
      );
      expect(mockProvider.setUserFeeResolution).toHaveBeenLastCalledWith(
        undefined,
      );
    });

    it('resolves the submit fee against the order notional, not a bare rate', async () => {
      const orderParams: OrderParams = {
        symbol: 'BTC',
        isBuy: true,
        size: '0.02',
        orderType: 'limit',
        price: '50000',
      };
      mockProvider.placeOrder.mockResolvedValue({ success: true });

      await tradingService.placeOrder({
        provider: mockProvider,
        params: orderParams,
        context: mockContext,
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      // 0.02 BTC at 50000 = 1000 USD. Without this the resolver would take its
      // "no notional to blend against" branch and charge a full waiver.
      expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledWith(
        1000,
        hyperliquidMainnetScope,
        0,
      );
    });

    it('prefers the caller-supplied USD amount over size times price', async () => {
      mockProvider.placeOrder.mockResolvedValue({ success: true });

      await tradingService.placeOrder({
        provider: mockProvider,
        params: {
          symbol: 'BTC',
          isBuy: true,
          size: '0.02',
          orderType: 'limit',
          price: '50000',
          // usdAmount is the hybrid model's source of truth; the provider
          // recalculates size from it, so the fee must follow the same number.
          usdAmount: '900',
        },
        context: mockContext,
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledWith(
        900,
        hyperliquidMainnetScope,
        0,
      );
    });

    it('charges a partial blend at submit when the allowance is bounded', async () => {
      // The real resolver, so this proves the submit path produces the same
      // blend the preview quotes rather than re-asserting a mock.
      mockRewardsIntegrationService.resolveFee.mockImplementation(
        async (orderNotionalUsd?: number) => {
          const waiver = resolveSubscriptionWaiverRate({
            status: {
              eligible: true,
              reason: 'eligible',
              remainingNotionalUsd: 250,
            },
            maxFeeBips: 10,
            orderNotionalUsd,
          });
          return {
            feeBips: waiver.feeBips,
            discountBips: Math.round((1 - waiver.feeBips / 10) * 10000),
            source: 'subscription' as const,
            subscription: {
              eligible: true,
              reason: 'eligible' as const,
              remainingNotionalUsd: 250,
            },
            subscriptionWaiverKind:
              waiver.kind === 'partial'
                ? ('partial' as const)
                : ('full' as const),
            subscriptionCoveredNotionalUsd: waiver.coveredNotionalUsd,
          };
        },
      );
      mockProvider.setUserFeeResolution = vi.fn();
      mockProvider.placeOrder.mockResolvedValue({ success: true });

      await tradingService.placeOrder({
        provider: mockProvider,
        params: {
          symbol: 'BTC',
          isBuy: true,
          size: '0.02',
          orderType: 'limit',
          price: '50000',
        },
        context: mockContext,
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      // A 250 USD allowance against a 1000 USD order: 10 * (1 - 250/1000) = 7.5
      // bips, the same rate calculateFees quotes for this order.
      expect(mockProvider.setUserFeeResolution).toHaveBeenCalledWith(
        expect.objectContaining({
          feeBips: 7.5,
          subscriptionWaiverKind: 'partial',
          subscriptionCoveredNotionalUsd: 250,
        }),
      );
    });

    it('prices a trigger placement from its trigger price', async () => {
      // A stop/take-profit placement carries no limit price; the level it
      // activates at is the only price it states, and without it a bounded
      // waiver is withheld on an order the provider can price later.
      mockProvider.placeOrder.mockResolvedValue({ success: true });

      await tradingService.placeOrder({
        provider: mockProvider,
        params: {
          symbol: 'BTC',
          isBuy: true,
          size: '0.02',
          orderType: 'stop_market',
          triggerPrice: '50000',
        },
        context: mockContext,
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledWith(
        1000,
        hyperliquidMainnetScope,
        0,
      );
    });

    it('prices a Scale ladder from the midpoint of its bounds', async () => {
      // A Scale placement states no single price — its rungs span
      // scaleMinPrice to scaleMaxPrice. Without pricing from those bounds a
      // bounded waiver is withheld at submit after a preview quoted one.
      mockProvider.placeOrder.mockResolvedValue({ success: true });

      await tradingService.placeOrder({
        provider: mockProvider,
        params: {
          symbol: 'BTC',
          isBuy: true,
          size: '0.02',
          orderType: 'scale',
          scaleMinPrice: '40000',
          scaleMaxPrice: '60000',
        },
        context: mockContext,
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      // 0.02 BTC at the 50000 midpoint of the ladder.
      expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledWith(
        1000,
        hyperliquidMainnetScope,
        0,
      );
    });

    it('prices a skewed Scale ladder from its weighted rung prices', async () => {
      mockProvider.placeOrder.mockResolvedValue({ success: true });

      await tradingService.placeOrder({
        provider: mockProvider,
        params: {
          symbol: 'BTC',
          isBuy: true,
          size: '0.02',
          orderType: 'scale',
          scaleMinPrice: '40000',
          scaleMaxPrice: '60000',
          scaleNumOrders: 3,
          scaleSkew: 2,
        },
        context: mockContext,
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      // The provider's sizes are weighted 1 : 1.5 : 2 across 40000, 50000,
      // and 60000. The resulting weighted average is 51111.11 USD.
      expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledTimes(1);
      expect(
        mockRewardsIntegrationService.resolveFee.mock.calls[0][0],
      ).toBeCloseTo((40000 + 50000 * 1.5 + 60000 * 2) * (0.02 / 4.5), 10);
    });

    it('prefers a stated USD amount over the Scale ladder bounds', async () => {
      mockProvider.placeOrder.mockResolvedValue({ success: true });

      await tradingService.placeOrder({
        provider: mockProvider,
        params: {
          symbol: 'BTC',
          isBuy: true,
          size: '0.02',
          usdAmount: '2500',
          orderType: 'scale',
          scaleMinPrice: '40000',
          scaleMaxPrice: '60000',
        },
        context: mockContext,
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledWith(
        2500,
        hyperliquidMainnetScope,
        0,
      );
    });

    it('still resolves a fee when the order cannot be priced', async () => {
      mockProvider.placeOrder.mockResolvedValue({ success: true });

      await tradingService.placeOrder({
        provider: mockProvider,
        params: {
          symbol: 'BTC',
          isBuy: true,
          size: '0.02',
          orderType: 'market',
        },
        context: mockContext,
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      // No price anywhere, so the notional is undefined rather than guessed —
      // the resolver's pre-existing "no notional" behavior.
      expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledWith(
        undefined,
        hyperliquidMainnetScope,
        0,
      );
    });

    it('isolates fee resolutions between concurrent orders', async () => {
      const subscriptionResolution: PerpsFeeResolution = {
        feeBips: 0,
        discountBips: 10000,
        source: 'subscription',
        subscription: { eligible: true, reason: 'eligible' },
      };
      const rewardsResolution: PerpsFeeResolution = {
        feeBips: 5,
        discountBips: 5000,
        source: 'rewards',
        subscription: { eligible: false, reason: 'not-entitled' },
      };
      mockRewardsIntegrationService.resolveFee
        .mockResolvedValueOnce(subscriptionResolution)
        .mockResolvedValueOnce(rewardsResolution);

      let activeResolution: PerpsFeeResolution | undefined;
      mockProvider.setUserFeeResolution = vi.fn((resolution) => {
        activeResolution = resolution;
      });
      let releaseFirst: () => void = () => undefined;
      const firstPending = new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });
      let markFirstStarted: () => void = () => undefined;
      const firstStarted = new Promise<void>((resolve) => {
        markFirstStarted = resolve;
      });
      const observed: Array<PerpsFeeResolution | undefined> = [];
      mockProvider.placeOrder.mockImplementation(async (params) => {
        observed.push(activeResolution);
        if (params.symbol === 'BTC') {
          markFirstStarted();
          await firstPending;
        }
        return { success: true };
      });

      const first = tradingService.placeOrder({
        provider: mockProvider,
        params: {
          symbol: 'BTC',
          isBuy: true,
          size: '0.1',
          orderType: 'market',
        },
        context: mockContext,
        reportOrderToDataLake: mockReportOrderToDataLake,
      });
      const second = tradingService.placeOrder({
        provider: mockProvider,
        params: {
          symbol: 'ETH',
          isBuy: true,
          size: '1',
          orderType: 'market',
        },
        context: mockContext,
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      await firstStarted;
      expect(mockProvider.placeOrder).toHaveBeenCalledTimes(1);
      releaseFirst();
      await Promise.all([first, second]);

      expect(observed).toStrictEqual([
        subscriptionResolution,
        rewardsResolution,
      ]);
    });

    it('resolves a queued order fee only after an earlier order releases the fee context', async () => {
      vi.useFakeTimers();
      const now = new Date('2026-10-21T12:00:00.000Z');
      vi.setSystemTime(now);
      const grantExpiresAt = now.getTime() + 1_000;
      const defaultResolution = defaultFeeResolution;
      const grantResolution: PerpsFeeResolution = {
        feeBips: 0,
        discountBips: 10000,
        source: 'grant',
        subscription: { eligible: false, reason: 'not-entitled' },
      };
      const rewardsResolution: PerpsFeeResolution = {
        feeBips: 5,
        discountBips: 5000,
        source: 'rewards',
        subscription: { eligible: false, reason: 'not-entitled' },
      };
      mockRewardsIntegrationService.resolveFee
        .mockResolvedValueOnce(defaultResolution)
        .mockImplementation(async () =>
          Date.now() < grantExpiresAt ? grantResolution : rewardsResolution,
        );

      let activeResolution: PerpsFeeResolution | undefined;
      mockProvider.setUserFeeResolution = vi.fn((resolution) => {
        activeResolution = resolution;
      });
      const releaseFirst = createDeferred<void>();
      const firstStarted = createDeferred<void>();
      const observed: Array<PerpsFeeResolution | undefined> = [];
      mockProvider.placeOrder.mockImplementation(async (params) => {
        observed.push(activeResolution);
        if (params.symbol === 'BTC') {
          firstStarted.resolve();
          await releaseFirst.promise;
        }
        return { success: true };
      });

      try {
        const first = tradingService.placeOrder({
          provider: mockProvider,
          params: {
            symbol: 'BTC',
            isBuy: true,
            size: '0.1',
            orderType: 'market',
          },
          context: mockContext,
          reportOrderToDataLake: mockReportOrderToDataLake,
        });
        await firstStarted.promise;

        const second = tradingService.placeOrder({
          provider: mockProvider,
          params: {
            symbol: 'ETH',
            isBuy: true,
            size: '1',
            orderType: 'market',
          },
          context: mockContext,
          reportOrderToDataLake: mockReportOrderToDataLake,
        });

        vi.setSystemTime(grantExpiresAt);
        releaseFirst.resolve();
        await Promise.all([first, second]);

        expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledTimes(
          2,
        );
        expect(observed).toStrictEqual([defaultResolution, rewardsResolution]);
      } finally {
        vi.useRealTimers();
      }
    });

    it('places order successfully without fee discount', async () => {
      const orderParams: OrderParams = {
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        orderType: 'market',
      };
      const mockOrderResult: OrderResult = {
        success: true,
        orderId: 'order-123',
        filledSize: '0.1',
        averagePrice: '50000',
      };

      mockProvider.placeOrder.mockResolvedValue(mockOrderResult);
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      const result = await tradingService.placeOrder({
        provider: mockProvider,
        params: orderParams,
        context: mockContext,
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      expect(result).toEqual(mockOrderResult);
      expect(mockProvider.placeOrder).toHaveBeenCalledWith(orderParams);
      expect(mockProvider.setUserFeeDiscount).toHaveBeenCalledWith(undefined);
    });

    it('places order successfully with fee discount applied and cleared', async () => {
      const orderParams: OrderParams = {
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        orderType: 'market',
        leverage: 10,
      };
      const mockOrderResult: OrderResult = {
        success: true,
        orderId: 'order-123',
        filledSize: '0.1',
        averagePrice: '50000',
      };
      const contextWithRewards = createContextWithRewards();

      mockProvider.placeOrder.mockResolvedValue(mockOrderResult);
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        6500,
      );

      const result = await tradingService.placeOrder({
        provider: mockProvider,
        params: orderParams,
        context: contextWithRewards,
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      expect(result).toEqual(mockOrderResult);
      expect(mockProvider.setUserFeeDiscount).toHaveBeenCalledWith(6500);
      expect(mockProvider.placeOrder).toHaveBeenCalledWith(orderParams);
      expect(mockProvider.setUserFeeDiscount).toHaveBeenLastCalledWith(
        undefined,
      );
    });

    it('clears fee discount when order placement fails', async () => {
      const orderParams: OrderParams = {
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        orderType: 'market',
      };
      const contextWithRewards = createContextWithRewards();

      mockProvider.placeOrder.mockRejectedValue(
        new Error('Order placement failed'),
      );
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        6500,
      );

      await expect(
        tradingService.placeOrder({
          provider: mockProvider,
          params: orderParams,
          context: contextWithRewards,
          reportOrderToDataLake: mockReportOrderToDataLake,
        }),
      ).rejects.toThrow('Order placement failed');

      expect(mockProvider.setUserFeeDiscount).toHaveBeenCalledWith(6500);
      expect(mockProvider.setUserFeeDiscount).toHaveBeenLastCalledWith(
        undefined,
      );
    });

    it('adds and removes order from pending state optimistically', async () => {
      const orderParams: OrderParams = {
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        orderType: 'market',
      };
      const mockOrderResult: OrderResult = {
        success: true,
        orderId: 'order-123',
      };

      mockProvider.placeOrder.mockResolvedValue(mockOrderResult);
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      await tradingService.placeOrder({
        provider: mockProvider,
        params: orderParams,
        context: mockContext,
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      expect(mockContext.stateManager?.update).toHaveBeenCalled();
    });

    it('saves trade configuration when leverage is provided', async () => {
      const orderParams: OrderParams = {
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        orderType: 'market',
        leverage: 10,
      };
      const mockOrderResult: OrderResult = {
        success: true,
        orderId: 'order-123',
      };

      mockProvider.placeOrder.mockResolvedValue(mockOrderResult);
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      await tradingService.placeOrder({
        provider: mockProvider,
        params: orderParams,
        context: mockContext,
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      expect(mockSaveTradeConfiguration).toHaveBeenCalledWith(
        'BTC',
        10,
        undefined,
      );
    });

    it('tracks analytics event when order succeeds', async () => {
      const orderParams: OrderParams = {
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        orderType: 'market',
        leverage: 10,
        trackingData: {
          totalFee: 5,
          marketPrice: 50000,
          marginUsed: 5000,
          metamaskFee: 5,
          metamaskFeeRate: 0.001,
          feeDiscountPercentage: 0.65,
          estimatedPoints: 100,
        },
      };
      const mockOrderResult: OrderResult = {
        success: true,
        orderId: 'order-123',
        filledSize: '0.1',
        averagePrice: '50000',
      };

      mockProvider.placeOrder.mockResolvedValue(mockOrderResult);
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      await tradingService.placeOrder({
        provider: mockProvider,
        params: orderParams,
        context: mockContext,
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenCalledWith(
        PerpsAnalyticsEvent.TradeTransaction,
        expect.objectContaining({
          status: 'executed',
        }),
      );
    });

    it('includes environment_type when trackingData.environmentType is set', async () => {
      const orderParams: OrderParams = {
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        orderType: 'market',
        leverage: 10,
        trackingData: {
          totalFee: 5,
          marketPrice: 50000,
          environmentType: 'sidepanel',
        },
      };
      mockProvider.placeOrder.mockResolvedValue({
        success: true,
        orderId: 'order-123',
        filledSize: '0.1',
        averagePrice: '50000',
      });
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      await tradingService.placeOrder({
        provider: mockProvider,
        params: orderParams,
        context: mockContext,
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      const tradeCalls = (
        mockDeps.metrics.trackPerpsEvent as Mock<
          (...args: [PerpsAnalyticsEvent, Record<string, unknown>]) => void
        >
      ).mock.calls.filter(
        (call) => call[0] === PerpsAnalyticsEvent.TradeTransaction,
      );
      expect(tradeCalls.length).toBeGreaterThan(0);
      for (const call of tradeCalls) {
        expect(call[1]).toEqual(
          expect.objectContaining({ environment_type: 'sidepanel' }),
        );
      }
    });

    it('omits environment_type when trackingData has no environmentType', async () => {
      const orderParams: OrderParams = {
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        orderType: 'market',
        leverage: 10,
        trackingData: {
          totalFee: 5,
          marketPrice: 50000,
        },
      };
      mockProvider.placeOrder.mockResolvedValue({
        success: true,
        orderId: 'order-123',
        filledSize: '0.1',
        averagePrice: '50000',
      });
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      await tradingService.placeOrder({
        provider: mockProvider,
        params: orderParams,
        context: mockContext,
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      const tradeCalls = (
        mockDeps.metrics.trackPerpsEvent as Mock<
          (...args: [PerpsAnalyticsEvent, Record<string, unknown>]) => void
        >
      ).mock.calls.filter(
        (call) => call[0] === PerpsAnalyticsEvent.TradeTransaction,
      );
      expect(tradeCalls.length).toBeGreaterThan(0);
      for (const call of tradeCalls) {
        expect(call[1]).not.toHaveProperty('environment_type');
      }
    });

    it('tracks trackingData without a fee or market price', async () => {
      const orderParams: OrderParams = {
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        orderType: 'market',
        leverage: 10,
        trackingData: { source: 'trending' },
      };
      mockProvider.placeOrder.mockResolvedValue({
        success: true,
        orderId: 'order-123',
        filledSize: '0.1',
      });
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      await tradingService.placeOrder({
        provider: mockProvider,
        params: orderParams,
        context: mockContext,
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      const executedCall = (
        mockDeps.metrics.trackPerpsEvent as Mock<
          (...args: [PerpsAnalyticsEvent, Record<string, unknown>]) => void
        >
      ).mock.calls.find(
        (call) =>
          call[0] === PerpsAnalyticsEvent.TradeTransaction &&
          call[1][PERPS_EVENT_PROPERTY.STATUS] ===
            PERPS_EVENT_VALUE.STATUS.EXECUTED,
      );
      expect(executedCall?.[1]).toStrictEqual(
        expect.objectContaining({
          [PERPS_EVENT_PROPERTY.SOURCE]: 'trending',
        }),
      );
      expect(executedCall?.[1]).not.toHaveProperty(PERPS_EVENT_PROPERTY.FEES);
      expect(executedCall?.[1]).not.toHaveProperty(
        PERPS_EVENT_PROPERTY.ASSET_PRICE,
      );
    });

    it('emits no result event for a waiting Chase and reports its first rest exactly once', async () => {
      const orderParams: OrderParams = {
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        orderType: 'chase',
        leverage: 10,
        trackingData: { source: 'trending', tradeWithToken: false },
      };
      mockProvider.placeOrder.mockResolvedValue({
        success: true,
        orderId: 'chase-handle',
        childOrderIds: [],
        placement: 'waiting',
        submittedSize: '0.1',
      });
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      await tradingService.placeOrder({
        provider: mockProvider,
        params: orderParams,
        context: mockContext,
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      // Only the pre-call submission event: no duplicate submitted, and no
      // executed for a handle the venue has not accepted anything for. The
      // data-lake "open" report waits for the first rest too.
      expect(tradeTransactionStatuses()).toStrictEqual([
        PERPS_EVENT_VALUE.STATUS.SUBMITTED,
      ]);
      expect(mockReportOrderToDataLake).not.toHaveBeenCalled();

      // The session's first child rests: the boundary fires exactly once,
      // with the full result property set, a completion duration, and the
      // deferred "open" report.
      tradingService.handleWaitingChaseSettled({
        handle: 'chase-handle',
        outcome: 'rested',
        restingOrderId: '55',
        restingPrice: '50000',
        timestamp: Date.now(),
        providerId: 'hyperliquid',
      });
      expect(tradeTransactionStatuses()).toStrictEqual([
        PERPS_EVENT_VALUE.STATUS.SUBMITTED,
        PERPS_EVENT_VALUE.STATUS.EXECUTED,
      ]);
      expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenCalledWith(
        PerpsAnalyticsEvent.TradeTransaction,
        expect.objectContaining({
          [PERPS_EVENT_PROPERTY.STATUS]: PERPS_EVENT_VALUE.STATUS.EXECUTED,
          [PERPS_EVENT_PROPERTY.ASSET]: 'BTC',
          [PERPS_EVENT_PROPERTY.DIRECTION]: PERPS_EVENT_VALUE.DIRECTION.LONG,
          [PERPS_EVENT_PROPERTY.ORDER_TYPE]: 'chase',
          [PERPS_EVENT_PROPERTY.LEVERAGE]: 10,
          [PERPS_EVENT_PROPERTY.ORDER_SIZE]: 0.1,
          [PERPS_EVENT_PROPERTY.SOURCE]: 'trending',
          [PERPS_EVENT_PROPERTY.TRADE_WITH_TOKEN]: false,
          [PERPS_EVENT_PROPERTY.COMPLETION_DURATION]: expect.any(Number),
        }),
      );
      expect(mockReportOrderToDataLake).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'open', symbol: 'BTC' }),
      );

      // The entry is dropped: a second push emits nothing more.
      tradingService.handleWaitingChaseSettled({
        handle: 'chase-handle',
        outcome: 'rested',
        restingOrderId: '55',
        restingPrice: '50000',
        timestamp: Date.now(),
        providerId: 'hyperliquid',
      });
      expect(tradeTransactionStatuses()).toStrictEqual([
        PERPS_EVENT_VALUE.STATUS.SUBMITTED,
        PERPS_EVENT_VALUE.STATUS.EXECUTED,
      ]);
    });

    it.each(['ended', 'unconfirmed'] as const)(
      'drops a waiting Chase without a result event for %s',
      async (outcome) => {
        const orderParams: OrderParams = {
          symbol: 'BTC',
          isBuy: true,
          size: '0.1',
          orderType: 'chase',
          leverage: 10,
        };
        mockProvider.placeOrder.mockResolvedValue({
          success: true,
          orderId: 'chase-handle',
          childOrderIds: [],
          placement: 'waiting',
          submittedSize: '0.1',
        });
        mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
          undefined,
        );

        await tradingService.placeOrder({
          provider: mockProvider,
          params: orderParams,
          context: mockContext,
          reportOrderToDataLake: mockReportOrderToDataLake,
        });

        tradingService.handleWaitingChaseSettled({
          handle: 'chase-handle',
          outcome,
          timestamp: Date.now(),
          providerId: 'hyperliquid',
        });
        expect(tradeTransactionStatuses()).toStrictEqual([
          PERPS_EVENT_VALUE.STATUS.SUBMITTED,
        ]);
        expect(mockReportOrderToDataLake).not.toHaveBeenCalled();

        // The entry is dropped, so a later rest cannot revive it.
        tradingService.handleWaitingChaseSettled({
          handle: 'chase-handle',
          outcome: 'rested',
          restingOrderId: '55',
          restingPrice: '50000',
          timestamp: Date.now(),
          providerId: 'hyperliquid',
        });
        expect(tradeTransactionStatuses()).toStrictEqual([
          PERPS_EVENT_VALUE.STATUS.SUBMITTED,
        ]);
      },
    );

    it('consumes a settlement that arrives before the watch registers', async () => {
      // Suspension during initial placement releases the placement waiter
      // before the result finishes propagating, so the provider's `ended`
      // push can arrive while `placeOrder` is still running. The early
      // settlement is retained, and registration consumes it: no watch is
      // left behind that can never settle.
      const orderParams: OrderParams = {
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        orderType: 'chase',
        leverage: 10,
      };
      mockProvider.placeOrder.mockImplementation(async () => {
        tradingService.handleWaitingChaseSettled({
          handle: 'chase-handle',
          outcome: 'ended',
          timestamp: Date.now(),
          providerId: 'hyperliquid',
        });
        return {
          success: true,
          orderId: 'chase-handle',
          childOrderIds: [],
          placement: 'waiting',
          submittedSize: '0.1',
        } as OrderResult;
      });
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      await tradingService.placeOrder({
        provider: mockProvider,
        params: orderParams,
        context: mockContext,
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      expect(tradeTransactionStatuses()).toStrictEqual([
        PERPS_EVENT_VALUE.STATUS.SUBMITTED,
      ]);

      // A later push finds no watch: the early settlement already settled it.
      tradingService.handleWaitingChaseSettled({
        handle: 'chase-handle',
        outcome: 'rested',
        restingOrderId: '55',
        restingPrice: '50000',
        timestamp: Date.now(),
        providerId: 'hyperliquid',
      });
      expect(tradeTransactionStatuses()).toStrictEqual([
        PERPS_EVENT_VALUE.STATUS.SUBMITTED,
      ]);
      expect(mockReportOrderToDataLake).not.toHaveBeenCalled();
    });

    it('tracks a filled Chase without remaining children as executed', async () => {
      // Lighter reports a filled Chase with an empty `childOrderIds` and no
      // `placement`: an empty array is not a waiting handle, so the result
      // keeps its executed boundary.
      const orderParams: OrderParams = {
        symbol: 'ETH',
        isBuy: true,
        size: '1',
        orderType: 'chase',
        leverage: 5,
      };
      mockProvider.placeOrder.mockResolvedValue({
        success: true,
        orderId: 'lighter-chase',
        childOrderIds: [],
      });
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      await tradingService.placeOrder({
        provider: mockProvider,
        params: orderParams,
        context: mockContext,
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      expect(tradeTransactionStatuses()).toStrictEqual([
        PERPS_EVENT_VALUE.STATUS.SUBMITTED,
        PERPS_EVENT_VALUE.STATUS.EXECUTED,
      ]);
    });

    it('tracks accepted Scale size and weighted limit price separately from execution price', async () => {
      const orderParams: OrderParams = {
        symbol: 'ETH',
        isBuy: true,
        size: '1',
        orderType: 'scale',
        scaleMinPrice: '2000',
        scaleMaxPrice: '3000',
        scaleNumOrders: 3,
        trackingData: { marketPrice: 3000 },
      };
      mockProvider.placeOrder.mockResolvedValue({
        success: true,
        orderId: 'scale:group',
        submittedSize: '1',
        acceptedSize: '0.6667',
        weightedAverageLimitPrice: '2499.9250037498123',
      });

      await tradingService.placeOrder({
        provider: mockProvider,
        params: orderParams,
        context: mockContext,
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenCalledWith(
        PerpsAnalyticsEvent.TradeTransaction,
        expect.objectContaining({
          order_size: 0.6667,
          asset_price: 3000,
          limit_price: 2499.9250037498123,
        }),
      );
      const resultProperties =
        mockDeps.metrics.trackPerpsEvent.mock.calls[1][1];
      expect(resultProperties.order_value).toBeCloseTo(1666.7);
    });

    it('keeps mixed Scale executed and partial analytics on separate size and notional meanings', async () => {
      mockProvider.placeOrder.mockResolvedValue({
        success: true,
        orderId: 'scale:group',
        submittedSize: '1',
        acceptedSize: '0.8334',
        filledSize: '0.15',
        averagePrice: '2533.33333333333333333333',
        weightedAverageLimitPrice: '2399.80801535877129829614',
      });

      await tradingService.placeOrder({
        provider: mockProvider,
        params: {
          symbol: 'ETH',
          isBuy: true,
          size: '1',
          orderType: 'scale',
          scaleMinPrice: '2000',
          scaleMaxPrice: '3000',
          scaleNumOrders: 6,
          trackingData: { marketPrice: 3000 },
        },
        context: mockContext,
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      const resultProperties =
        mockDeps.metrics.trackPerpsEvent.mock.calls[2][1];
      expect(resultProperties).toEqual(
        expect.objectContaining({
          order_size: 0.15,
          asset_price: 2533.3333333333335,
        }),
      );
      expect(resultProperties.limit_price).toBeCloseTo(2399.8080153587714);
      expect(resultProperties.order_value).toBeCloseTo(380);

      const partialProperties =
        mockDeps.metrics.trackPerpsEvent.mock.calls[1][1];
      expect(partialProperties).toEqual(
        expect.objectContaining({
          order_size: 0.8334,
          amount_filled: 0.15,
          remaining_amount: 0.6834,
        }),
      );
      expect(partialProperties.order_value).toBeCloseTo(2000);
    });

    it('includes trade_with_token and mm_pay fields when trackingData has tradeWithToken and pay token/network', async () => {
      const orderParams: OrderParams = {
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        orderType: 'market',
        leverage: 10,
        trackingData: {
          totalFee: 0,
          marketPrice: 50000,
          tradeWithToken: true,
          mmPayTokenSelected: 'USDC',
          mmPayNetworkSelected: 'ethereum',
        },
      };
      const mockOrderResult: OrderResult = {
        success: true,
        orderId: 'order-123',
        filledSize: '0.1',
        averagePrice: '50000',
      };

      mockProvider.placeOrder.mockResolvedValue(mockOrderResult);
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      await tradingService.placeOrder({
        provider: mockProvider,
        params: orderParams,
        context: mockContext,
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenCalledWith(
        PerpsAnalyticsEvent.TradeTransaction,
        expect.objectContaining({
          status: 'executed',
          trade_with_token: true,
          mm_pay_token_selected: 'USDC',
          mm_pay_network_selected: 'ethereum',
        }),
      );
    });

    it('includes chart_library when trackingData has chartLibrary', async () => {
      const orderParams: OrderParams = {
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        orderType: 'market',
        leverage: 10,
        trackingData: {
          totalFee: 0,
          marketPrice: 50000,
          chartLibrary: PERPS_EVENT_VALUE.CHART_LIBRARY.ADVANCED,
        },
      };
      const mockOrderResult: OrderResult = {
        success: true,
        orderId: 'order-123',
        filledSize: '0.1',
        averagePrice: '50000',
      };

      mockProvider.placeOrder.mockResolvedValue(mockOrderResult);
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      await tradingService.placeOrder({
        provider: mockProvider,
        params: orderParams,
        context: mockContext,
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenCalledWith(
        PerpsAnalyticsEvent.TradeTransaction,
        expect.objectContaining({
          status: 'executed',
          chart_library: 'advanced',
        }),
      );
    });

    it('includes mm_pay_token_selected "Perps Balance" when user uses perps balance', async () => {
      const orderParams: OrderParams = {
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        orderType: 'market',
        leverage: 10,
        trackingData: {
          totalFee: 0,
          marketPrice: 50000,
          tradeWithToken: false,
        },
      };
      const mockOrderResult: OrderResult = {
        success: true,
        orderId: 'order-123',
        filledSize: '0.1',
        averagePrice: '50000',
      };

      mockProvider.placeOrder.mockResolvedValue(mockOrderResult);
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      await tradingService.placeOrder({
        provider: mockProvider,
        params: orderParams,
        context: mockContext,
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenCalledWith(
        PerpsAnalyticsEvent.TradeTransaction,
        expect.objectContaining({
          status: 'executed',
          trade_with_token: false,
          mm_pay_token_selected: PERPS_EVENT_VALUE.MM_PAY_TOKEN.PERPS_BALANCE,
        }),
      );
    });

    it('tracks analytics event when order fails', async () => {
      const orderParams: OrderParams = {
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        orderType: 'market',
      };
      const mockOrderResult: OrderResult = {
        success: false,
        error: 'Insufficient margin',
      };

      mockProvider.placeOrder.mockResolvedValue(mockOrderResult);
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      await tradingService.placeOrder({
        provider: mockProvider,
        params: orderParams,
        context: mockContext,
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenCalledWith(
        PerpsAnalyticsEvent.TradeTransaction,
        expect.objectContaining({
          status: 'failed',
          reduce_only: false,
        }),
      );
    });

    it('preserves raw errors and adds normalized slippage analytics', async () => {
      const orderParams: OrderParams = {
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        orderType: 'market',
        trackingData: {
          totalFee: 0,
          marketPrice: 50_000,
          maxSlippageBps: 300,
          maxSlippageSource: 'user_configured',
          estimatedSlippageBps: 125,
        },
      };
      const mockOrderResult: OrderResult = {
        success: false,
        error: 'Price moved too much: 336 bps (max: 300 bps)',
        errorCode: PERPS_ERROR_CODES.PRICE_MOVED,
        errorDetails: {
          code: PERPS_ERROR_CODES.PRICE_MOVED,
          priceDeltaBps: 336,
          maxSlippageBps: 300,
          expectedPrice: 50_000,
          currentPrice: 51_680,
        },
      };

      mockProvider.placeOrder.mockResolvedValue(mockOrderResult);
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      await tradingService.placeOrder({
        provider: mockProvider,
        params: orderParams,
        context: mockContext,
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenCalledWith(
        PerpsAnalyticsEvent.TradeTransaction,
        expect.objectContaining({
          error_message: mockOrderResult.error,
          failure_reason: PERPS_ERROR_CODES.PRICE_MOVED,
          max_slippage_pct: 3,
          max_slippage_source: 'user_configured',
          estimated_slippage_pct: 1.25,
          price_delta_bps: 336,
        }),
      );
    });

    it('reports order to data lake on success (fire-and-forget)', async () => {
      const orderParams: OrderParams = {
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        orderType: 'market',
        takeProfitPrice: '55000',
        stopLossPrice: '45000',
      };
      const mockOrderResult: OrderResult = {
        success: true,
        orderId: 'order-123',
      };

      mockProvider.placeOrder.mockResolvedValue(mockOrderResult);
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      await tradingService.placeOrder({
        provider: mockProvider,
        params: orderParams,
        context: mockContext,
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      expect(mockReportOrderToDataLake).toHaveBeenCalledWith({
        action: 'open',
        symbol: 'BTC',
        providerId: 'hyperliquid',
        slPrice: 45000,
        tpPrice: 55000,
      });
    });

    it.each([
      [
        'the result venue',
        { providerId: 'lighter' as const },
        {},
        'aggregated',
      ],
      [
        'the requested venue',
        {},
        { providerId: 'lighter' as const },
        'aggregated',
      ],
      ['a direct provider', {}, {}, 'lighter'],
    ])(
      'passes the lighter venue to the report from %s',
      async (_case, resultExtra, paramsExtra, protocolId) => {
        mockProvider.placeOrder.mockResolvedValue({
          success: true,
          orderId: 'order-123',
          ...resultExtra,
        });
        mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
          undefined,
        );

        await tradingService.placeOrder({
          provider: { ...mockProvider, protocolId } as Mocked<PerpsProvider>,
          params: {
            symbol: 'BTC',
            isBuy: true,
            size: '0.1',
            orderType: 'market',
            ...paramsExtra,
          },
          context: mockContext,
          reportOrderToDataLake: mockReportOrderToDataLake,
        });

        expect(mockReportOrderToDataLake).toHaveBeenCalledWith(
          expect.objectContaining({ action: 'open', providerId: 'lighter' }),
        );
      },
    );

    it('does not throw when data lake reporting fails', async () => {
      const orderParams: OrderParams = {
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        orderType: 'market',
      };
      const mockOrderResult: OrderResult = {
        success: true,
        orderId: 'order-123',
      };

      mockProvider.placeOrder.mockResolvedValue(mockOrderResult);
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );
      mockReportOrderToDataLake.mockRejectedValue(new Error('Data lake error'));

      await expect(
        tradingService.placeOrder({
          provider: mockProvider,
          params: orderParams,
          context: mockContext,
          reportOrderToDataLake: mockReportOrderToDataLake,
        }),
      ).resolves.toBeDefined();
    });

    it('creates trace for order placement', async () => {
      const orderParams: OrderParams = {
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        orderType: 'market',
      };
      const mockOrderResult: OrderResult = {
        success: true,
        orderId: 'order-123',
      };

      mockProvider.placeOrder.mockResolvedValue(mockOrderResult);
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      await tradingService.placeOrder({
        provider: mockProvider,
        params: orderParams,
        context: mockContext,
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      expect(mockDeps.tracer.trace).toHaveBeenCalledWith(
        expect.objectContaining({
          name: expect.any(String),
          id: 'mock-trace-id',
          tags: expect.objectContaining({
            pay_token_symbol: 'perps_balance',
          }),
        }),
      );
      expect(mockDeps.tracer.endTrace).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'ok',
          data: expect.objectContaining({ success: true }),
        }),
      );
    });

    it('adds pay_token_symbol tag for order trace (perps_balance when not tradeWithToken)', async () => {
      const orderParams: OrderParams = {
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        orderType: 'market',
      };
      mockProvider.placeOrder.mockResolvedValue({
        success: true,
        orderId: 'order-123',
        filledSize: '0.1',
        averagePrice: '50000',
      });
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      await tradingService.placeOrder({
        provider: mockProvider,
        params: orderParams,
        context: mockContext,
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      expect(mockDeps.tracer.trace).toHaveBeenCalledWith(
        expect.objectContaining({
          tags: expect.objectContaining({
            pay_token_symbol: 'perps_balance',
          }),
        }),
      );
    });

    it('adds pay_token_symbol tag for order trace (token symbol when tradeWithToken)', async () => {
      const orderParams: OrderParams = {
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        orderType: 'market',
        trackingData: {
          totalFee: 0,
          marketPrice: 50000,
          tradeWithToken: true,
          mmPayTokenSelected: 'ETH',
          mmPayNetworkSelected: 'arbitrum',
        },
      };
      mockProvider.placeOrder.mockResolvedValue({
        success: true,
        orderId: 'order-123',
        filledSize: '0.1',
        averagePrice: '50000',
      });
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      await tradingService.placeOrder({
        provider: mockProvider,
        params: orderParams,
        context: mockContext,
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      expect(mockDeps.tracer.trace).toHaveBeenCalledWith(
        expect.objectContaining({
          tags: expect.objectContaining({
            pay_token_symbol: 'ETH',
          }),
        }),
      );
    });

    it('handles order placement failure', async () => {
      const orderParams: OrderParams = {
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        orderType: 'market',
      };
      mockProvider.placeOrder.mockResolvedValue({
        success: false,
        error: 'Insufficient margin',
      });
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      const result = await tradingService.placeOrder({
        provider: mockProvider,
        params: orderParams,
        context: mockContext,
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe('Insufficient margin');
      expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenCalled();
      expect(mockDeps.tracer.endTrace).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'error',
          data: expect.objectContaining({ success: false }),
        }),
      );
    });

    it('handles provider exception during order placement', async () => {
      const orderParams: OrderParams = {
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        orderType: 'market',
      };
      const error = new Error('Network timeout');
      mockProvider.placeOrder.mockRejectedValue(error);
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      await expect(
        tradingService.placeOrder({
          provider: mockProvider,
          params: orderParams,
          context: mockContext,
          reportOrderToDataLake: mockReportOrderToDataLake,
        }),
      ).rejects.toThrow('Network timeout');

      expect(mockDeps.logger.error).toHaveBeenCalledWith(
        error,
        expect.any(Object),
      );
      expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenCalled();
    });

    it('handles data lake reporting failure', async () => {
      const orderParams: OrderParams = {
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        orderType: 'market',
      };
      const mockOrderResult: OrderResult = {
        success: true,
        orderId: 'order-123',
        filledSize: '0.1',
        averagePrice: '50000',
      };
      mockProvider.placeOrder.mockResolvedValue(mockOrderResult);
      mockReportOrderToDataLake.mockRejectedValue(
        new Error('Data lake unavailable'),
      );
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      const result = await tradingService.placeOrder({
        provider: mockProvider,
        params: orderParams,
        context: mockContext,
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      expect(result.success).toBe(true);
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(mockDeps.logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'Data lake unavailable' }),
        expect.any(Object),
      );
    });
  });

  describe('editOrder', () => {
    it('edits order successfully without fee discount', async () => {
      const editParams: EditOrderParams = {
        orderId: 'order-123',
        newOrder: {
          symbol: 'BTC',
          isBuy: true,
          size: '0.2',
          orderType: 'limit',
          price: '51000',
        },
      };
      const mockOrderResult: OrderResult = {
        success: true,
        orderId: 'order-123',
      };

      mockProvider.editOrder.mockResolvedValue(mockOrderResult);
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      const result = await tradingService.editOrder({
        provider: mockProvider,
        params: editParams,
        context: mockContext,
      });

      expect(result).toEqual(mockOrderResult);
      expect(mockProvider.editOrder).toHaveBeenCalledWith(editParams);
      expect(mockProvider.setUserFeeDiscount).toHaveBeenCalledWith(undefined);
    });

    it('edits order successfully with fee discount applied and cleared', async () => {
      const editParams: EditOrderParams = {
        orderId: 'order-123',
        newOrder: {
          symbol: 'BTC',
          isBuy: true,
          size: '0.2',
          orderType: 'limit',
          price: '51000',
        },
      };
      const mockOrderResult: OrderResult = {
        success: true,
        orderId: 'order-123',
      };

      mockProvider.editOrder.mockResolvedValue(mockOrderResult);
      const contextWithRewards = createContextWithRewards();
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        6500,
      );

      const result = await tradingService.editOrder({
        provider: mockProvider,
        params: editParams,
        context: contextWithRewards,
      });

      expect(result).toEqual(mockOrderResult);
      expect(mockProvider.setUserFeeDiscount).toHaveBeenCalledWith(6500);
      expect(mockProvider.editOrder).toHaveBeenCalledWith(editParams);
      expect(mockProvider.setUserFeeDiscount).toHaveBeenLastCalledWith(
        undefined,
      );
    });

    it('tracks analytics event when edit succeeds', async () => {
      const editParams: EditOrderParams = {
        orderId: 'order-123',
        newOrder: {
          symbol: 'BTC',
          isBuy: true,
          size: '0.2',
          orderType: 'limit',
          price: '51000',
          reduceOnly: true,
        },
      };
      const mockOrderResult: OrderResult = {
        success: true,
        orderId: 'order-123',
      };

      mockProvider.editOrder.mockResolvedValue(mockOrderResult);
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      await tradingService.editOrder({
        provider: mockProvider,
        params: editParams,
        context: mockContext,
      });

      expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenCalledWith(
        PerpsAnalyticsEvent.TradeTransaction,
        expect.objectContaining({
          status: 'executed',
          reduce_only: true,
        }),
      );
    });

    it('tracks analytics event when edit fails', async () => {
      const editParams: EditOrderParams = {
        orderId: 'order-123',
        newOrder: {
          symbol: 'BTC',
          isBuy: true,
          size: '0.2',
          orderType: 'limit',
          price: '51000',
        },
      };
      const mockOrderResult: OrderResult = {
        success: false,
        error: 'Order not found',
      };

      mockProvider.editOrder.mockResolvedValue(mockOrderResult);
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      await tradingService.editOrder({
        provider: mockProvider,
        params: editParams,
        context: mockContext,
      });

      expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenCalledWith(
        PerpsAnalyticsEvent.TradeTransaction,
        expect.objectContaining({
          status: 'failed',
          reduce_only: false,
        }),
      );
    });

    it('includes environment_type when an edit sets newOrder.trackingData.environmentType', async () => {
      const editParams: EditOrderParams = {
        orderId: 'order-123',
        newOrder: {
          symbol: 'BTC',
          isBuy: true,
          size: '0.2',
          orderType: 'limit',
          price: '51000',
          trackingData: {
            totalFee: 5,
            marketPrice: 50000,
            environmentType: 'sidepanel',
            entryPoint: 'trending',
            discoverySource: 'home',
            perpDiscoverySource: 'search',
            hlFeeRate: 0.00045,
          },
        },
      };
      mockProvider.editOrder.mockResolvedValue({
        success: true,
        orderId: 'order-123',
      });
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      await tradingService.editOrder({
        provider: mockProvider,
        params: editParams,
        context: mockContext,
      });

      const tradeCalls = (
        mockDeps.metrics.trackPerpsEvent as Mock<
          (...args: [PerpsAnalyticsEvent, Record<string, unknown>]) => void
        >
      ).mock.calls.filter(
        (call) => call[0] === PerpsAnalyticsEvent.TradeTransaction,
      );
      expect(tradeCalls).toHaveLength(1);
      expect(tradeCalls[0][1]).toEqual(
        expect.objectContaining({
          status: 'executed',
          environment_type: 'sidepanel',
        }),
      );
      expect(tradeCalls[0][1]).not.toHaveProperty('entry_point');
      expect(tradeCalls[0][1]).not.toHaveProperty('discovery_source');
      expect(tradeCalls[0][1]).not.toHaveProperty('perp_discovery_source');
      expect(tradeCalls[0][1]).not.toHaveProperty('hl_fee_rate');
    });

    it('omits environment_type when an edit has no environmentType', async () => {
      const editParams: EditOrderParams = {
        orderId: 'order-123',
        newOrder: {
          symbol: 'BTC',
          isBuy: false,
          size: '0.2',
          orderType: 'limit',
          price: '51000',
          trackingData: {
            totalFee: 5,
            marketPrice: 50000,
            entryPoint: 'trending',
            hlFeeRate: 0.00045,
          },
        },
      };
      mockProvider.editOrder.mockResolvedValue({
        success: true,
        orderId: 'order-123',
      });
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      await tradingService.editOrder({
        provider: mockProvider,
        params: editParams,
        context: mockContext,
      });

      const tradeCalls = (
        mockDeps.metrics.trackPerpsEvent as Mock<
          (...args: [PerpsAnalyticsEvent, Record<string, unknown>]) => void
        >
      ).mock.calls.filter(
        (call) => call[0] === PerpsAnalyticsEvent.TradeTransaction,
      );
      expect(tradeCalls).toHaveLength(1);
      expect(tradeCalls[0][1]).not.toHaveProperty('environment_type');
      expect(tradeCalls[0][1]).not.toHaveProperty('entry_point');
      expect(tradeCalls[0][1]).not.toHaveProperty('hl_fee_rate');
    });

    it('includes environment_type when a failed edit result carries it', async () => {
      const editParams: EditOrderParams = {
        orderId: 'order-123',
        newOrder: {
          symbol: 'BTC',
          isBuy: true,
          size: '0.2',
          orderType: 'limit',
          price: '51000',
          trackingData: {
            totalFee: 5,
            marketPrice: 50000,
            environmentType: 'popup',
          },
        },
      };
      mockProvider.editOrder.mockResolvedValue({
        success: false,
        error: 'Order not found',
      });
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      await tradingService.editOrder({
        provider: mockProvider,
        params: editParams,
        context: mockContext,
      });

      const tradeCalls = (
        mockDeps.metrics.trackPerpsEvent as Mock<
          (...args: [PerpsAnalyticsEvent, Record<string, unknown>]) => void
        >
      ).mock.calls.filter(
        (call) => call[0] === PerpsAnalyticsEvent.TradeTransaction,
      );
      expect(tradeCalls).toHaveLength(1);
      expect(tradeCalls[0][1]).toEqual(
        expect.objectContaining({
          status: 'failed',
          environment_type: 'popup',
        }),
      );
    });

    it('includes environment_type when an edit throws', async () => {
      const editParams: EditOrderParams = {
        orderId: 'order-123',
        newOrder: {
          symbol: 'BTC',
          isBuy: true,
          size: '0.2',
          orderType: 'market',
          trackingData: {
            totalFee: 5,
            marketPrice: 50000,
            environmentType: 'notification',
          },
        },
      };
      mockProvider.editOrder.mockRejectedValue(new Error('Edit failed'));
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      await expect(
        tradingService.editOrder({
          provider: mockProvider,
          params: editParams,
          context: mockContext,
        }),
      ).rejects.toThrow('Edit failed');

      const tradeCalls = (
        mockDeps.metrics.trackPerpsEvent as Mock<
          (...args: [PerpsAnalyticsEvent, Record<string, unknown>]) => void
        >
      ).mock.calls.filter(
        (call) => call[0] === PerpsAnalyticsEvent.TradeTransaction,
      );
      expect(tradeCalls).toHaveLength(1);
      expect(tradeCalls[0][1]).toEqual(
        expect.objectContaining({
          status: 'failed',
          environment_type: 'notification',
        }),
      );
    });

    it('clears fee discount when edit throws exception', async () => {
      const editParams: EditOrderParams = {
        orderId: 'order-123',
        newOrder: {
          symbol: 'BTC',
          isBuy: true,
          size: '0.2',
          orderType: 'limit',
          price: '51000',
        },
      };

      mockProvider.editOrder.mockRejectedValue(new Error('Edit failed'));
      const contextWithRewards = createContextWithRewards();
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        6500,
      );

      await expect(
        tradingService.editOrder({
          provider: mockProvider,
          params: editParams,
          context: contextWithRewards,
        }),
      ).rejects.toThrow('Edit failed');

      expect(mockProvider.setUserFeeDiscount).toHaveBeenCalledWith(6500);
      expect(mockProvider.setUserFeeDiscount).toHaveBeenLastCalledWith(
        undefined,
      );
    });

    it('handles order edit failure', async () => {
      const editParams: EditOrderParams = {
        orderId: 'order-123',
        newOrder: {
          symbol: 'BTC',
          isBuy: true,
          size: '0.2',
          orderType: 'market',
        },
      };
      mockProvider.editOrder.mockResolvedValue({
        success: false,
        error: 'Order not found',
      });

      const result = await tradingService.editOrder({
        provider: mockProvider,
        params: editParams,
        context: mockContext,
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe('Order not found');
      expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenCalled();
    });

    it('handles provider exception during order edit', async () => {
      const editParams: EditOrderParams = {
        orderId: 'order-123',
        newOrder: {
          symbol: 'BTC',
          isBuy: true,
          size: '0.2',
          orderType: 'market',
        },
      };
      const error = new Error('Network timeout');
      mockProvider.editOrder.mockRejectedValue(error);

      await expect(
        tradingService.editOrder({
          provider: mockProvider,
          params: editParams,
          context: mockContext,
        }),
      ).rejects.toThrow('Network timeout');

      expect(mockDeps.logger.error).toHaveBeenCalledWith(
        error,
        expect.any(Object),
      );
      expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenCalled();
    });
  });

  describe('cancelOrder', () => {
    it('cancels order successfully', async () => {
      const cancelParams: CancelOrderParams = {
        orderId: 'order-123',
        symbol: 'BTC',
      };
      const mockResult = {
        success: true,
        orderId: 'order-123',
      };

      mockProvider.cancelOrder.mockResolvedValue(mockResult);

      const result = await tradingService.cancelOrder({
        provider: mockProvider,
        params: cancelParams,
        context: mockContext,
      });

      expect(result).toEqual(mockResult);
      expect(mockProvider.cancelOrder).toHaveBeenCalledWith(cancelParams);
    });

    it('tracks analytics event when cancellation succeeds', async () => {
      const cancelParams: CancelOrderParams = {
        orderId: 'order-123',
        symbol: 'BTC',
      };
      const mockResult = {
        success: true,
        orderId: 'order-123',
      };

      mockProvider.cancelOrder.mockResolvedValue(mockResult);

      await tradingService.cancelOrder({
        provider: mockProvider,
        params: cancelParams,
        context: mockContext,
      });

      expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenCalledWith(
        PerpsAnalyticsEvent.OrderCancelTransaction,
        expect.objectContaining({
          status: 'executed',
        }),
      );
    });

    it('tracks analytics event when cancellation fails', async () => {
      const cancelParams: CancelOrderParams = {
        orderId: 'order-123',
        symbol: 'BTC',
      };
      const mockResult = {
        success: false,
        error: 'Order not found',
      };

      mockProvider.cancelOrder.mockResolvedValue(mockResult);

      await tradingService.cancelOrder({
        provider: mockProvider,
        params: cancelParams,
        context: mockContext,
      });

      expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenCalledWith(
        PerpsAnalyticsEvent.OrderCancelTransaction,
        expect.objectContaining({
          status: 'failed',
        }),
      );
    });

    it('logs error when cancellation throws exception', async () => {
      const cancelParams: CancelOrderParams = {
        orderId: 'order-123',
        symbol: 'BTC',
      };

      mockProvider.cancelOrder.mockRejectedValue(new Error('Cancel failed'));

      await expect(
        tradingService.cancelOrder({
          provider: mockProvider,
          params: cancelParams,
          context: mockContext,
        }),
      ).rejects.toThrow('Cancel failed');

      expect(mockDeps.logger.error).toHaveBeenCalled();
    });

    it('handles order cancel failure', async () => {
      const cancelParams: CancelOrderParams = {
        orderId: 'order-123',
        symbol: 'BTC',
      };
      mockProvider.cancelOrder.mockResolvedValue({
        success: false,
        error: 'Order already filled',
      });

      const result = await tradingService.cancelOrder({
        provider: mockProvider,
        params: cancelParams,
        context: mockContext,
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe('Order already filled');
      expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenCalled();
    });

    it('logs error when provider returns a failure result without throwing', async () => {
      const cancelParams: CancelOrderParams = {
        orderId: 'order-123',
        symbol: 'BTC',
      };
      mockProvider.cancelOrder.mockResolvedValue({
        success: false,
        error: 'Order already filled',
      });

      const result = await tradingService.cancelOrder({
        provider: mockProvider,
        params: cancelParams,
        context: mockContext,
      });

      expect(result.success).toBe(false);
      expect(mockDeps.logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'Order already filled' }),
        expect.objectContaining({
          tags: expect.objectContaining({
            feature: 'perps',
            operation: 'order_management',
            action: 'cancel_order',
          }),
          context: {
            name: 'TradingService',
            data: expect.objectContaining({
              method: 'cancelOrder',
              symbol: 'BTC',
            }),
          },
        }),
      );
    });

    it('logs the provider-attached cause of a normalized cancel failure', async () => {
      const venueError = new Error('Unexpected cancel status: venue detail');
      const normalizedError = new PerpsControllerError(
        PERPS_ERROR_CODES.UNKNOWN_ERROR,
        PERPS_ERROR_CODES.UNKNOWN_ERROR,
        { code: PERPS_ERROR_CODES.UNKNOWN_ERROR, provider: 'hyperliquid' },
        { cause: venueError },
      );
      const providerResult = attachProviderErrorCause(
        {
          success: false,
          error: normalizedError.message,
          errorCode: normalizedError.errorCode,
          errorDetails: normalizedError.errorDetails,
        },
        normalizedError,
      );
      mockProvider.cancelOrder.mockResolvedValue(providerResult);

      const result = await tradingService.cancelOrder({
        provider: mockProvider,
        params: { orderId: 'order-123', symbol: 'BTC' },
        context: mockContext,
      });

      expect(result).toBe(providerResult);
      expect(mockDeps.logger.error).toHaveBeenCalledTimes(1);
      const [loggedError, loggedOptions] = (mockDeps.logger.error as Mock).mock
        .calls[0];
      expect(loggedError).toBe(normalizedError);
      expect(loggedError.cause).toBe(venueError);
      expect(loggedOptions.context.data).toMatchObject({
        method: 'cancelOrder',
        symbol: 'BTC',
        providerError: PERPS_ERROR_CODES.UNKNOWN_ERROR,
      });
      expect(JSON.stringify(result)).not.toContain(venueError.message);
      expect(JSON.stringify(loggedOptions)).not.toContain(venueError.message);
      expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenCalledWith(
        PerpsAnalyticsEvent.OrderCancelTransaction,
        expect.objectContaining({
          status: 'failed',
          error_message: PERPS_ERROR_CODES.UNKNOWN_ERROR,
        }),
      );
    });

    it('does not log a cancel the signer could not sign', async () => {
      mockProvider.cancelOrder.mockResolvedValue({
        success: false,
        error: PERPS_ERROR_CODES.KEYRING_LOCKED,
      });

      const result = await tradingService.cancelOrder({
        provider: mockProvider,
        params: { orderId: 'order-123', symbol: 'BTC' },
        context: mockContext,
      });

      expect(result).toStrictEqual({
        success: false,
        error: PERPS_ERROR_CODES.KEYRING_LOCKED,
      });
      expect(mockDeps.logger.error).not.toHaveBeenCalled();
    });

    it('handles provider exception during order cancel', async () => {
      const cancelParams: CancelOrderParams = {
        orderId: 'order-123',
        symbol: 'BTC',
      };
      const error = new Error('Network error');
      mockProvider.cancelOrder.mockRejectedValue(error);

      await expect(
        tradingService.cancelOrder({
          provider: mockProvider,
          params: cancelParams,
          context: mockContext,
        }),
      ).rejects.toThrow('Network error');

      expect(mockDeps.logger.error).toHaveBeenCalledWith(
        error,
        expect.any(Object),
      );
      expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenCalled();
    });
  });

  describe('cancelOrders', () => {
    const mockOrders: Order[] = [
      {
        orderId: 'order-1',
        symbol: 'BTC',
        side: 'buy',
        orderType: 'limit',
        price: '50000',
        size: '0.1',
        originalSize: '0.1',
        filledSize: '0',
        remainingSize: '0.1',
        status: 'open',
        timestamp: 1234567890,
      },
      {
        orderId: 'order-2',
        symbol: 'ETH',
        side: 'sell',
        orderType: 'market',
        detailedOrderType: 'Stop Market',
        isTrigger: true,
        reduceOnly: true,
        price: '3000',
        size: '1.0',
        originalSize: '1.0',
        filledSize: '0',
        remainingSize: '1.0',
        status: 'open',
        timestamp: 1234567891,
      },
      {
        orderId: 'order-3',
        symbol: 'BTC',
        side: 'buy',
        orderType: 'limit',
        detailedOrderType: 'Take Profit Limit',
        isTrigger: true,
        reduceOnly: true,
        price: '55000',
        size: '0.1',
        originalSize: '0.1',
        filledSize: '0',
        remainingSize: '0.1',
        status: 'open',
        timestamp: 1234567892,
      },
    ];

    const validSelection = {
      providerId: 'hyperliquid',
      symbol: 'BTC',
      orderId: 'order-1',
    };

    it.each([
      { orders: null },
      { orderIds: {} },
      { symbols: null },
      { orders: [validSelection, null] },
      {
        orders: [
          validSelection,
          { ...validSelection, providerId: 'aggregated' },
        ],
      },
      { orders: [validSelection, { ...validSelection, orderId: ' ' }] },
      { orders: [validSelection, { ...validSelection, orderId: 123 }] },
    ])(
      'rejects an invalid batch filter before reading orders: %j',
      async (params) => {
        const getOpenOrders = vi.fn().mockResolvedValue(mockOrders);

        await expect(
          tradingService.cancelOrders({
            provider: mockProvider,
            // @ts-expect-error Invalid runtime selector intentionally bypasses the typed caller.
            params,
            context: { ...mockContext, getOpenOrders },
            withStreamPause: async (operation) => operation(),
          }),
        ).rejects.toThrow(PERPS_ERROR_CODES.BATCH_CANCEL_FAILED);
        expect(getOpenOrders).not.toHaveBeenCalled();
        expect(mockProvider.cancelOrders).not.toHaveBeenCalled();
      },
    );

    it.each([
      { successCount: 2, failureCount: 0 },
      { successCount: 1, failureCount: 1 },
      { successCount: 0, failureCount: 2 },
    ])(
      'reports $successCount canceled orders in the batch summary',
      async ({ successCount, failureCount }) => {
        mockGetOpenOrders.mockResolvedValue(mockOrders);
        (mockProvider.cancelOrders as Mock).mockResolvedValue({
          success: successCount > 0,
          successCount,
          failureCount,
          results: [],
        });

        await tradingService.cancelOrders({
          provider: mockProvider,
          params: { cancelAll: true },
          context: { ...mockContext, getOpenOrders: mockGetOpenOrders },
          withStreamPause: mockWithStreamPause,
        });

        expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenCalledWith(
          PerpsAnalyticsEvent.OrderCancelTransaction,
          expect.objectContaining({ number_orders_canceled: successCount }),
        );
      },
    );

    it('passes each order venue to the batch cancel', async () => {
      mockGetOpenOrders.mockResolvedValue([
        { ...mockOrders[0], providerId: 'hyperliquid' },
        { ...mockOrders[0], orderId: 'order-4', providerId: 'lighter' },
        { ...mockOrders[0], orderId: 'order-5' },
      ]);
      (mockProvider.cancelOrders as Mock).mockResolvedValue({
        success: true,
        successCount: 3,
        failureCount: 0,
        results: [],
      });

      await tradingService.cancelOrders({
        provider: mockProvider,
        params: { cancelAll: true },
        context: { ...mockContext, getOpenOrders: mockGetOpenOrders },
        withStreamPause: mockWithStreamPause,
      });

      expect(mockProvider.cancelOrders).toHaveBeenCalledWith([
        { symbol: 'BTC', orderId: 'order-1', providerId: 'hyperliquid' },
        { symbol: 'BTC', orderId: 'order-4', providerId: 'lighter' },
        { symbol: 'BTC', orderId: 'order-5' },
      ]);
    });

    it('cancels only the named venue when the batch is scoped', async () => {
      mockGetOpenOrders.mockResolvedValue([
        { ...mockOrders[0], providerId: 'hyperliquid' },
        { ...mockOrders[0], providerId: 'lighter' },
      ]);
      (mockProvider.cancelOrders as Mock).mockResolvedValue({
        success: true,
        successCount: 1,
        failureCount: 0,
        results: [],
      });

      await tradingService.cancelOrders({
        provider: mockProvider,
        params: { orders: [{ orderId: 'order-1', providerId: 'lighter' }] },
        context: { ...mockContext, getOpenOrders: mockGetOpenOrders },
        withStreamPause: mockWithStreamPause,
      });

      expect(mockProvider.cancelOrders).toHaveBeenCalledWith([
        { symbol: 'BTC', orderId: 'order-1', providerId: 'lighter' },
      ]);
    });

    it('cancels all orders excluding TP/SL when cancelAll is true', async () => {
      const params: CancelOrdersParams = {
        cancelAll: true,
      };

      mockGetOpenOrders.mockResolvedValue(mockOrders);
      (mockProvider.cancelOrders as Mock).mockResolvedValue({
        success: true,
        results: [{ success: true, orderId: 'order-1' }],
      });

      const result = await tradingService.cancelOrders({
        provider: mockProvider,
        params,
        context: { ...mockContext, getOpenOrders: mockGetOpenOrders },
        withStreamPause: mockWithStreamPause,
      });

      expect(result.success).toBe(true);
      expect(mockProvider.cancelOrders).toHaveBeenCalledWith([
        { symbol: 'BTC', orderId: 'order-1' },
      ]);
    });

    it.each([true, false])(
      'matches scoped order IDs on both venue and ID (batch: %s)',
      async (batch) => {
        const orders: Order[] = [
          { ...mockOrders[0], providerId: 'hyperliquid' },
          { ...mockOrders[0], providerId: 'lighter' },
        ];
        mockGetOpenOrders.mockResolvedValue(orders);
        vi.mocked(mockProvider.cancelOrders)?.mockResolvedValue({
          success: true,
          successCount: 1,
          failureCount: 0,
          results: [],
        });
        if (!batch) {
          delete mockProvider.cancelOrders;
          mockProvider.cancelOrder.mockResolvedValue({
            success: true,
            orderId: 'order-1',
          });
        }
        await tradingService.cancelOrders({
          provider: mockProvider,
          params: { orders: [{ orderId: 'order-1', providerId: 'lighter' }] },
          context: { ...mockContext, getOpenOrders: mockGetOpenOrders },
          withStreamPause: mockWithStreamPause,
        });
        const target = {
          orderId: 'order-1',
          symbol: 'BTC',
          providerId: 'lighter',
        };
        if (batch) {
          expect(mockProvider.cancelOrders).toHaveBeenCalledExactlyOnceWith([
            target,
          ]);
        } else {
          expect(mockProvider.cancelOrder).toHaveBeenCalledExactlyOnceWith(
            target,
          );
        }
      },
    );

    it('matches a direct provider scoped target even when its orders are untagged', async () => {
      mockGetOpenOrders.mockResolvedValue([mockOrders[0]]);
      vi.mocked(mockProvider.cancelOrders)?.mockResolvedValue({
        success: true,
        successCount: 1,
        failureCount: 0,
        results: [],
      });
      await tradingService.cancelOrders({
        provider: mockProvider,
        params: { orders: [{ orderId: 'order-1', providerId: 'hyperliquid' }] },
        context: { ...mockContext, getOpenOrders: mockGetOpenOrders },
        withStreamPause: mockWithStreamPause,
      });
      expect(mockProvider.cancelOrders).toHaveBeenCalledExactlyOnceWith([
        { orderId: 'order-1', symbol: 'BTC' },
      ]);
    });

    it('refuses legacy bare order IDs on a multi-venue provider', async () => {
      const provider = {
        ...mockProvider,
        getProviderIds: () => ['hyperliquid', 'lighter'] as PerpsProviderType[],
      };
      const result = await tradingService.cancelOrders({
        provider,
        params: { orderIds: ['order-1'] },
        context: { ...mockContext, getOpenOrders: mockGetOpenOrders },
        withStreamPause: mockWithStreamPause,
      });
      expect(result).toMatchObject({
        success: false,
        error: PERPS_ERROR_CODES.PROVIDER_ROUTE_REQUIRED,
      });
      expect(mockGetOpenOrders).not.toHaveBeenCalled();
      expect(mockProvider.cancelOrders).not.toHaveBeenCalled();
    });

    it.each([
      { orders: [] },
      { orders: [{ orderId: 'absent', providerId: 'lighter' as const }] },
      { orderIds: [] },
      { symbols: [] },
    ])(
      'does not turn an empty or unmatched filter into a cancel-all: %j',
      async (params) => {
        vi.mocked(mockProvider.cancelOrders)?.mockResolvedValue({
          success: true,
          successCount: 1,
          failureCount: 0,
          results: [],
        });
        mockGetOpenOrders.mockResolvedValue(mockOrders);
        const result = await tradingService.cancelOrders({
          provider: mockProvider,
          params,
          context: { ...mockContext, getOpenOrders: mockGetOpenOrders },
          withStreamPause: mockWithStreamPause,
        });
        expect(result.results).toStrictEqual([]);
        expect(mockProvider.cancelOrders).not.toHaveBeenCalled();
        expect(mockProvider.cancelOrder).not.toHaveBeenCalled();
      },
    );

    it('limits cancel-all discovery and strategy execution to the chosen exchange', async () => {
      mockGetOpenOrders.mockResolvedValue([
        { ...mockOrders[0], providerId: 'lighter', orderType: 'chase' },
        { ...mockOrders[0], providerId: 'hyperliquid' },
      ]);
      (mockProvider.cancelOrders as Mock).mockResolvedValue({
        success: true,
        successCount: 1,
        failureCount: 0,
        results: [],
      });
      await tradingService.cancelOrders({
        provider: {
          ...mockProvider,
          protocolId: 'aggregated',
          getProviderIds: () => ['hyperliquid', 'lighter'],
        },
        params: { providerId: 'lighter', cancelAll: true },
        context: { ...mockContext, getOpenOrders: mockGetOpenOrders },
        withStreamPause: mockWithStreamPause,
      });
      expect(mockProvider.cancelOrders).toHaveBeenCalledExactlyOnceWith([
        {
          symbol: 'BTC',
          orderId: 'order-1',
          providerId: 'lighter',
          orderType: 'chase',
        },
      ]);
    });

    it('allows canceling TP/SL orders when specified by orderId', async () => {
      const params: CancelOrdersParams = {
        orderIds: ['order-2', 'order-3'],
      };

      mockGetOpenOrders.mockResolvedValue(mockOrders);
      (mockProvider.cancelOrders as Mock).mockResolvedValue({
        success: true,
        results: [
          { success: true, orderId: 'order-2' },
          { success: true, orderId: 'order-3' },
        ],
      });

      const result = await tradingService.cancelOrders({
        provider: mockProvider,
        params,
        context: { ...mockContext, getOpenOrders: mockGetOpenOrders },
        withStreamPause: mockWithStreamPause,
      });

      expect(result.success).toBe(true);
      expect(result.results).toHaveLength(2);
    });

    it('cancels orders for specific coins when provided', async () => {
      const params: CancelOrdersParams = {
        symbols: ['BTC'],
      };

      mockGetOpenOrders.mockResolvedValue(mockOrders);
      (mockProvider.cancelOrders as Mock).mockResolvedValue({
        success: true,
        results: [{ success: true, orderId: 'order-1' }],
      });

      const result = await tradingService.cancelOrders({
        provider: mockProvider,
        params,
        context: { ...mockContext, getOpenOrders: mockGetOpenOrders },
        withStreamPause: mockWithStreamPause,
      });

      expect(result.success).toBe(true);
      expect(mockProvider.cancelOrders).toHaveBeenCalledWith([
        { symbol: 'BTC', orderId: 'order-1' },
        { symbol: 'BTC', orderId: 'order-3' },
      ]);
    });

    it('returns empty results when no orders match filters', async () => {
      const params: CancelOrdersParams = {
        symbols: ['SOL'],
      };

      mockGetOpenOrders.mockResolvedValue(mockOrders);

      const result = await tradingService.cancelOrders({
        provider: mockProvider,
        params,
        context: { ...mockContext, getOpenOrders: mockGetOpenOrders },
        withStreamPause: mockWithStreamPause,
      });

      expect(result.success).toBe(false);
      expect(result.results).toEqual([]);
      expect(mockProvider.cancelOrders).not.toHaveBeenCalled();
      expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenCalledWith(
        PerpsAnalyticsEvent.OrderCancelTransaction,
        expect.objectContaining({ number_orders_canceled: 0 }),
      );
    });

    it('handles partial failures gracefully', async () => {
      const params: CancelOrdersParams = {
        cancelAll: true,
      };

      mockGetOpenOrders.mockResolvedValue(mockOrders);
      (mockProvider.cancelOrders as Mock).mockResolvedValue({
        success: false,
        results: [
          { success: true, orderId: 'order-1' },
          { success: false, orderId: 'order-2', error: 'Order not found' },
        ],
      });

      const result = await tradingService.cancelOrders({
        provider: mockProvider,
        params,
        context: { ...mockContext, getOpenOrders: mockGetOpenOrders },
        withStreamPause: mockWithStreamPause,
      });

      expect(result.success).toBe(false);
      expect(result.results).toHaveLength(2);
    });

    it('pauses and resumes streams during batch cancellation', async () => {
      const params: CancelOrdersParams = {
        cancelAll: true,
      };

      mockGetOpenOrders.mockResolvedValue(mockOrders);
      (mockProvider.cancelOrders as Mock).mockResolvedValue({
        success: true,
        results: [{ success: true, orderId: 'order-1' }],
      });

      await tradingService.cancelOrders({
        provider: mockProvider,
        params,
        context: { ...mockContext, getOpenOrders: mockGetOpenOrders },
        withStreamPause: mockWithStreamPause,
      });

      expect(mockWithStreamPause).toHaveBeenCalled();
    });

    it('resumes streams even when operation throws error', async () => {
      const params: CancelOrdersParams = {
        cancelAll: true,
      };

      mockGetOpenOrders.mockResolvedValue(mockOrders);
      mockWithStreamPause.mockImplementation(
        async (callback) => await callback(),
      );
      (mockProvider.cancelOrders as Mock).mockRejectedValue(
        new Error('Cancel failed'),
      );

      await expect(
        tradingService.cancelOrders({
          provider: mockProvider,
          params,
          context: { ...mockContext, getOpenOrders: mockGetOpenOrders },
          withStreamPause: mockWithStreamPause,
        }),
      ).rejects.toThrow('Cancel failed');

      expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenCalledWith(
        PerpsAnalyticsEvent.OrderCancelTransaction,
        expect.objectContaining({ number_orders_canceled: 0 }),
      );
      expect(mockWithStreamPause).toHaveBeenCalled();
    });

    it('uses fallback when provider does not support batch cancellation', async () => {
      const params: CancelOrdersParams = {
        orderIds: ['order-1', 'order-2'],
      };

      mockGetOpenOrders.mockResolvedValue(mockOrders);
      delete mockProvider.cancelOrders;
      mockProvider.cancelOrder.mockResolvedValue({ success: true });

      const result = await tradingService.cancelOrders({
        provider: mockProvider,
        params,
        context: { ...mockContext, getOpenOrders: mockGetOpenOrders },
        withStreamPause: mockWithStreamPause,
      });

      expect(result.results).toHaveLength(2);
      expect(mockProvider.cancelOrder).toHaveBeenCalledTimes(2);
      expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenLastCalledWith(
        PerpsAnalyticsEvent.OrderCancelTransaction,
        expect.objectContaining({ number_orders_canceled: 2 }),
      );
    });

    it('logs batch error when provider.cancelOrders returns partial/full failure', async () => {
      const params: CancelOrdersParams = { cancelAll: true };
      mockGetOpenOrders.mockResolvedValue(mockOrders);
      mockWithStreamPause.mockImplementation(
        async (callback) => await callback(),
      );
      (mockProvider.cancelOrders as Mock).mockResolvedValue({
        success: false,
        successCount: 0,
        failureCount: 2,
        results: [
          {
            orderId: 'order-1',
            symbol: 'BTC',
            success: false,
            error: 'rate limit',
          },
          {
            orderId: 'order-2',
            symbol: 'ETH',
            success: false,
            error: 'not found',
          },
        ],
      });

      const result = await tradingService.cancelOrders({
        provider: mockProvider,
        params,
        context: { ...mockContext, getOpenOrders: mockGetOpenOrders },
        withStreamPause: mockWithStreamPause,
      });

      expect(result.success).toBe(false);
      expect((mockDeps.logger.error as Mock).mock.calls).toStrictEqual([
        [
          new Error(
            'cancelOrders batch failure: 2/2 failed (2 reported) - BTC/order-1: rate limit; ETH/order-2: not found',
          ),
          expect.objectContaining({
            tags: expect.objectContaining({
              operation: 'order_management',
              action: 'cancel_order',
            }),
            context: {
              name: 'TradingService',
              data: expect.objectContaining({
                method: 'cancelOrders',
                successCount: 0,
                failureCount: 2,
                reportedFailureCount: 2,
                cancelAll: true,
              }),
            },
          }),
        ],
      ]);
    });

    it('does not log a batch cancel that failed only because the signer could not sign', async () => {
      mockGetOpenOrders.mockResolvedValue(mockOrders);
      mockWithStreamPause.mockImplementation(
        async (callback) => await callback(),
      );
      (mockProvider.cancelOrders as Mock).mockResolvedValue({
        success: false,
        successCount: 0,
        failureCount: 2,
        results: [
          {
            orderId: 'order-1',
            symbol: 'BTC',
            success: false,
            error: PERPS_ERROR_CODES.KEYRING_LOCKED,
          },
          {
            orderId: 'order-2',
            symbol: 'ETH',
            success: false,
            error: PERPS_ERROR_CODES.KEYRING_LOCKED,
          },
        ],
      });

      const result = await tradingService.cancelOrders({
        provider: mockProvider,
        params: { cancelAll: true },
        context: { ...mockContext, getOpenOrders: mockGetOpenOrders },
        withStreamPause: mockWithStreamPause,
      });

      expect(result).toStrictEqual({
        success: false,
        successCount: 0,
        failureCount: 2,
        results: [
          {
            orderId: 'order-1',
            symbol: 'BTC',
            success: false,
            error: PERPS_ERROR_CODES.KEYRING_LOCKED,
          },
          {
            orderId: 'order-2',
            symbol: 'ETH',
            success: false,
            error: PERPS_ERROR_CODES.KEYRING_LOCKED,
          },
        ],
      });
      expect(mockDeps.logger.error).not.toHaveBeenCalled();
    });

    it('counts and lists only the reported failures of a batch cancel', async () => {
      mockGetOpenOrders.mockResolvedValue(mockOrders);
      mockWithStreamPause.mockImplementation(
        async (callback) => await callback(),
      );
      (mockProvider.cancelOrders as Mock).mockResolvedValue({
        success: false,
        successCount: 0,
        failureCount: 2,
        results: [
          {
            orderId: 'order-1',
            symbol: 'BTC',
            success: false,
            error: PERPS_ERROR_CODES.KEYRING_LOCKED,
          },
          {
            orderId: 'order-2',
            symbol: 'ETH',
            success: false,
            error: 'rate limit',
          },
        ],
      });

      await tradingService.cancelOrders({
        provider: mockProvider,
        params: { cancelAll: true },
        context: { ...mockContext, getOpenOrders: mockGetOpenOrders },
        withStreamPause: mockWithStreamPause,
      });

      expect((mockDeps.logger.error as Mock).mock.calls).toStrictEqual([
        [
          new Error(
            'cancelOrders batch failure: 2/2 failed (1 reported) - ETH/order-2: rate limit',
          ),
          expect.objectContaining({
            tags: expect.objectContaining({
              operation: 'order_management',
              action: 'cancel_order',
            }),
            context: {
              name: 'TradingService',
              data: expect.objectContaining({
                method: 'cancelOrders',
                successCount: 0,
                failureCount: 2,
                reportedFailureCount: 1,
                cancelAll: true,
              }),
            },
          }),
        ],
      ]);
    });

    it('does NOT log batch error when using fallback path (provider.cancelOrders undefined)', async () => {
      const params: CancelOrdersParams = { cancelAll: true };
      mockGetOpenOrders.mockResolvedValue(mockOrders);
      mockWithStreamPause.mockImplementation(
        async (callback) => await callback(),
      );
      delete mockProvider.cancelOrders;
      mockProvider.cancelOrder.mockResolvedValue({ success: true });

      await tradingService.cancelOrders({
        provider: mockProvider,
        params,
        context: { ...mockContext, getOpenOrders: mockGetOpenOrders },
        withStreamPause: mockWithStreamPause,
      });

      // Batch-level log must not fire; individual leaf logs cover per-order failures
      const batchErrorCalls = (mockDeps.logger.error as Mock).mock.calls.filter(
        ([err]: Error[]) =>
          err instanceof Error &&
          err.message.includes('cancelOrders batch failure'),
      );
      expect(batchErrorCalls).toHaveLength(0);
    });
  });

  describe('closePosition', () => {
    const mockPosition: Position = {
      symbol: 'BTC',
      size: '0.5',
      entryPrice: '50000',
      liquidationPrice: '45000',
      leverage: { type: 'cross', value: 10 },
      marginUsed: '2500',
      maxLeverage: 20,
      positionValue: '25000',
      returnOnEquity: '0.2',
      unrealizedPnl: '5000',
      cumulativeFunding: { allTime: '0', sinceOpen: '0', sinceChange: '0' },
      takeProfitCount: 0,
      stopLossCount: 0,
    };

    it('prices a full close from the loaded position notional', async () => {
      // A full close carries only a symbol, so `params` alone prices it as
      // undefined and the resolver would quote a full waiver on an order the
      // preview blended. The loaded position is the authoritative notional.
      mockGetPositions.mockResolvedValue([mockPosition]);
      mockProvider.closePosition.mockResolvedValue({ success: true });

      await tradingService.closePosition({
        provider: mockProvider,
        params: { symbol: 'BTC' },
        context: { ...mockContext, getPositions: mockGetPositions },
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledWith(
        25000,
        hyperliquidMainnetScope,
        0,
      );
    });

    it('prices a partial close from the position unit price', async () => {
      // A partial close names a size but usually no price. 25000 USD over 0.5
      // BTC is 50000 per unit, so closing 0.1 is a 5000 USD notional.
      mockGetPositions.mockResolvedValue([mockPosition]);
      mockProvider.closePosition.mockResolvedValue({ success: true });

      await tradingService.closePosition({
        provider: mockProvider,
        params: { symbol: 'BTC', size: '0.1' },
        context: { ...mockContext, getPositions: mockGetPositions },
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledWith(
        5000,
        hyperliquidMainnetScope,
        0,
      );
    });

    it('prices a routed close from the routed provider position', async () => {
      // Two providers list BTC. Matching on symbol alone would price the close
      // from whichever appears first, which can be the provider the write does
      // not reach.
      mockGetPositions.mockResolvedValue([
        { ...mockPosition, positionValue: '99000', providerId: 'lighter' },
        { ...mockPosition, positionValue: '25000', providerId: 'hyperliquid' },
      ]);
      mockProvider.getWriteProviderId = vi.fn(
        (providerId?: string) => providerId ?? 'hyperliquid',
      ) as never;
      mockProvider.closePosition.mockResolvedValue({ success: true });

      await tradingService.closePosition({
        provider: mockProvider,
        params: { symbol: 'BTC', providerId: 'hyperliquid' as never },
        context: { ...mockContext, getPositions: mockGetPositions },
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledWith(
        25000,
        hyperliquidMainnetScope,
        0,
      );
    });

    it('prefers an explicit close USD amount over the position value', async () => {
      mockGetPositions.mockResolvedValue([mockPosition]);
      mockProvider.closePosition.mockResolvedValue({ success: true });

      await tradingService.closePosition({
        provider: mockProvider,
        params: { symbol: 'BTC', size: '0.1', usdAmount: '4800' },
        context: { ...mockContext, getPositions: mockGetPositions },
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledWith(
        4800,
        hyperliquidMainnetScope,
        0,
      );
    });

    it('closes position successfully without fee discount', async () => {
      const params: ClosePositionParams = {
        symbol: 'BTC',
      };
      const mockResult: OrderResult = {
        success: true,
        orderId: 'close-123',
        filledSize: '0.5',
        averagePrice: '55000',
      };

      mockGetPositions.mockResolvedValue([mockPosition]);
      mockProvider.closePosition.mockResolvedValue(mockResult);
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      const result = await tradingService.closePosition({
        provider: mockProvider,
        params,
        context: { ...mockContext, getPositions: mockGetPositions },
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      expect(result).toEqual(mockResult);
      expect(mockProvider.closePosition).toHaveBeenCalledWith(params);
      expect(mockProvider.setUserFeeDiscount).toHaveBeenCalledWith(undefined);
    });

    it('closes position successfully with fee discount applied and cleared', async () => {
      const params: ClosePositionParams = {
        symbol: 'BTC',
      };
      const mockResult: OrderResult = {
        success: true,
        orderId: 'close-123',
      };

      mockGetPositions.mockResolvedValue([mockPosition]);
      mockProvider.closePosition.mockResolvedValue(mockResult);
      const contextWithRewards = createContextWithRewards();
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        6500,
      );

      const result = await tradingService.closePosition({
        provider: mockProvider,
        params,
        context: { ...contextWithRewards, getPositions: mockGetPositions },
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      expect(result).toEqual(mockResult);
      expect(mockProvider.setUserFeeDiscount).toHaveBeenCalledWith(6500);
      expect(mockProvider.closePosition).toHaveBeenCalledWith(params);
      expect(mockProvider.setUserFeeDiscount).toHaveBeenLastCalledWith(
        undefined,
      );
    });

    it('tracks analytics with PNL calculation', async () => {
      const params: ClosePositionParams = {
        symbol: 'BTC',
      };
      const mockResult: OrderResult = {
        success: true,
        orderId: 'close-123',
        filledSize: '0.5',
        averagePrice: '55000',
      };

      mockGetPositions.mockResolvedValue([mockPosition]);
      mockProvider.closePosition.mockResolvedValue(mockResult);
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      await tradingService.closePosition({
        provider: mockProvider,
        params,
        context: { ...mockContext, getPositions: mockGetPositions },
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenCalledWith(
        PerpsAnalyticsEvent.PositionCloseTransaction,
        expect.objectContaining({
          status: 'executed',
        }),
      );
    });

    it('reports order to data lake on successful close', async () => {
      const params: ClosePositionParams = {
        symbol: 'BTC',
      };
      const mockResult: OrderResult = {
        success: true,
        orderId: 'close-123',
      };

      mockGetPositions.mockResolvedValue([mockPosition]);
      mockProvider.closePosition.mockResolvedValue(mockResult);
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      await tradingService.closePosition({
        provider: mockProvider,
        params,
        context: { ...mockContext, getPositions: mockGetPositions },
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      expect(mockReportOrderToDataLake).toHaveBeenCalledWith({
        action: 'close',
        symbol: 'BTC',
        providerId: 'hyperliquid',
      });
    });

    it('passes the lighter venue to the report on successful close', async () => {
      mockGetPositions.mockResolvedValue([mockPosition]);
      mockProvider.closePosition.mockResolvedValue({
        success: true,
        orderId: 'close-123',
        providerId: 'lighter',
      });
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      await tradingService.closePosition({
        provider: mockProvider,
        params: { symbol: 'BTC' },
        context: { ...mockContext, getPositions: mockGetPositions },
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      expect(mockReportOrderToDataLake).toHaveBeenCalledWith({
        action: 'close',
        symbol: 'BTC',
        providerId: 'lighter',
      });
    });

    it('detects direction from position size', async () => {
      const shortPosition: Position = {
        ...mockPosition,
        size: '-0.5',
      };
      const params: ClosePositionParams = {
        symbol: 'BTC',
      };
      const mockResult: OrderResult = {
        success: true,
        orderId: 'close-123',
      };

      mockGetPositions.mockResolvedValue([shortPosition]);
      mockProvider.closePosition.mockResolvedValue(mockResult);
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      await tradingService.closePosition({
        provider: mockProvider,
        params,
        context: { ...mockContext, getPositions: mockGetPositions },
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenCalledWith(
        PerpsAnalyticsEvent.PositionCloseTransaction,
        expect.objectContaining({
          direction: expect.any(String),
        }),
      );
    });

    it('tracks analytics on position close failure', async () => {
      const params: ClosePositionParams = {
        symbol: 'BTC',
      };
      const mockFailureResult: OrderResult = {
        success: false,
        error: 'Insufficient liquidity',
      };

      mockGetPositions.mockResolvedValue([mockPosition]);
      mockProvider.closePosition.mockResolvedValue(mockFailureResult);
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      const result = await tradingService.closePosition({
        provider: mockProvider,
        params,
        context: { ...mockContext, getPositions: mockGetPositions },
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      expect(result).toEqual(mockFailureResult);
      expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenCalledWith(
        PerpsAnalyticsEvent.PositionCloseTransaction,
        expect.objectContaining({
          status: 'failed',
          error_message: 'Insufficient liquidity',
        }),
      );
    });

    it('classifies a thrown partial close from the requested size', async () => {
      // A thrown close has no OrderResult, so close_type must come from the
      // requested size. Closing 0.25 of a 1-unit position is 25%, not a full close.
      mockGetPositions.mockResolvedValue([{ ...mockPosition, size: '1' }]);
      mockProvider.closePosition.mockRejectedValue(new Error('route removed'));
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      await expect(
        tradingService.closePosition({
          provider: mockProvider,
          params: { symbol: 'BTC', size: '0.25' },
          context: { ...mockContext, getPositions: mockGetPositions },
          reportOrderToDataLake: mockReportOrderToDataLake,
        }),
      ).rejects.toThrow('route removed');

      expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenCalledWith(
        PerpsAnalyticsEvent.PositionCloseTransaction,
        expect.objectContaining({
          status: 'failed',
          close_type: 'partial',
          percentage_closed: 25,
        }),
      );
    });

    it('logs error when provider returns a failure result without throwing', async () => {
      const params: ClosePositionParams = { symbol: 'BTC' };
      const mockFailureResult: OrderResult = {
        success: false,
        error: 'Insufficient liquidity',
      };

      mockGetPositions.mockResolvedValue([mockPosition]);
      mockProvider.closePosition.mockResolvedValue(mockFailureResult);
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      const result = await tradingService.closePosition({
        provider: mockProvider,
        params,
        context: { ...mockContext, getPositions: mockGetPositions },
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      expect(result).toEqual(mockFailureResult);
      expect(mockDeps.logger.error).toHaveBeenCalledTimes(1);
      expect(mockDeps.logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'Insufficient liquidity' }),
        expect.objectContaining({
          tags: expect.objectContaining({
            operation: 'position_management',
            action: 'close_position',
          }),
          context: {
            name: 'TradingService',
            data: expect.objectContaining({
              method: 'closePosition',
              symbol: 'BTC',
            }),
          },
        }),
      );
    });

    it('logs the provider-attached cause of a normalized close failure without exposing raw text', async () => {
      const rawSetupError = new Error('unexpected setup detail 0xdeadbeef');
      const providerResult: OrderResult = createErrorResult(rawSetupError, {
        success: false,
      });
      mockGetPositions.mockResolvedValue([mockPosition]);
      mockProvider.closePosition.mockResolvedValue(providerResult);
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      const result = await tradingService.closePosition({
        provider: mockProvider,
        params: { symbol: 'BTC' },
        context: { ...mockContext, getPositions: mockGetPositions },
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      expect(result).toStrictEqual({
        success: false,
        error: PERPS_ERROR_CODES.UNKNOWN_ERROR,
        errorCode: PERPS_ERROR_CODES.UNKNOWN_ERROR,
        errorDetails: {
          code: PERPS_ERROR_CODES.UNKNOWN_ERROR,
          provider: 'hyperliquid',
        },
      });
      expect(JSON.stringify(result)).not.toContain('0xdeadbeef');
      expect(mockDeps.logger.error).toHaveBeenCalledTimes(1);
      const [loggedError, loggedOptions] = (mockDeps.logger.error as Mock).mock
        .calls[0];
      expect(loggedError).toBe(getProviderErrorCause(providerResult));
      expect(loggedError).toBeInstanceOf(PerpsControllerError);
      expect(loggedError.message).toBe(PERPS_ERROR_CODES.UNKNOWN_ERROR);
      expect(loggedError.cause).toBe(rawSetupError);
      expect(loggedOptions.context.data.providerError).toBe(
        PERPS_ERROR_CODES.UNKNOWN_ERROR,
      );
      expect(JSON.stringify(loggedOptions)).not.toContain('0xdeadbeef');
    });

    it('logs the keyring type a signing failure carries', async () => {
      const providerResult: OrderResult = createErrorResult(
        attachErrorLogData(
          new PerpsControllerError(
            PERPS_ERROR_CODES.SIGNING_REJECTED,
            PERPS_ERROR_CODES.SIGNING_REJECTED,
            {
              code: PERPS_ERROR_CODES.SIGNING_REJECTED,
              provider: 'hyperliquid',
            },
          ),
          { keyringType: 'Ledger Hardware' },
        ),
        { success: false },
      );
      mockGetPositions.mockResolvedValue([mockPosition]);
      mockProvider.closePosition.mockResolvedValue(providerResult);
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      await tradingService.closePosition({
        provider: mockProvider,
        params: { symbol: 'BTC' },
        context: { ...mockContext, getPositions: mockGetPositions },
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      const [loggedError, loggedOptions] = (mockDeps.logger.error as Mock).mock
        .calls[0];
      expect(loggedError.message).toBe(PERPS_ERROR_CODES.SIGNING_REJECTED);
      expect(loggedOptions.context.data).toMatchObject({
        method: 'closePosition',
        providerError: PERPS_ERROR_CODES.SIGNING_REJECTED,
        keyringType: 'Ledger Hardware',
      });
    });

    it('does not log a close the signer could not sign', async () => {
      mockGetPositions.mockResolvedValue([mockPosition]);
      mockProvider.closePosition.mockResolvedValue({
        success: false,
        error: PERPS_ERROR_CODES.KEYRING_LOCKED,
      });
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      const result = await tradingService.closePosition({
        provider: mockProvider,
        params: { symbol: 'BTC' },
        context: { ...mockContext, getPositions: mockGetPositions },
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      expect(result).toStrictEqual({
        success: false,
        error: PERPS_ERROR_CODES.KEYRING_LOCKED,
      });
      expect(mockDeps.logger.error).not.toHaveBeenCalled();
    });
  });

  describe('closePositions', () => {
    describe('batch close fee pricing across venues', () => {
      const taggedPositions = [
        { symbol: 'BTC', providerId: 'hyperliquid' as const },
        { symbol: 'ETH', providerId: 'hyperliquid' as const },
        { symbol: 'BTC', providerId: 'lighter' as const },
      ];
      const lighterMainnetScope = {
        providerId: 'lighter',
        isTestnet: false,
      } as const;
      const hyperliquidResolution: PerpsFeeResolution = {
        feeBips: 0,
        discountBips: 10000,
        source: 'subscription',
        subscription: { eligible: true, reason: 'eligible' },
      };
      const lighterResolution: PerpsFeeResolution = {
        feeBips: 2,
        discountBips: 8000,
        source: 'grant',
        subscription: { eligible: false, reason: 'no-source' },
      };

      const createAggregatedBatchProvider = (
        defaultProviderId: PerpsProviderType = 'hyperliquid',
      ): Mocked<PerpsProvider> =>
        ({
          ...mockProvider,
          protocolId: 'aggregated',
          getWriteProviderId: vi.fn(
            (providerId?: PerpsProviderType) => providerId ?? defaultProviderId,
          ),
          getProviderIds: vi.fn(() => ['hyperliquid', 'lighter']),
          setUserFeeResolution: vi.fn(),
          getPositions: vi.fn().mockResolvedValue([
            {
              symbol: 'BTC',
              size: '0.5',
              positionValue: '25000',
              providerId: 'hyperliquid',
            },
            {
              symbol: 'ETH',
              size: '1',
              positionValue: '3000',
              providerId: 'hyperliquid',
            },
            {
              symbol: 'BTC',
              size: '2',
              positionValue: '99000',
              providerId: 'lighter',
            },
          ]),
          closePositions: vi.fn().mockResolvedValue({
            success: true,
            successCount: 1,
            failureCount: 0,
            results: [],
          }),
        }) as unknown as Mocked<PerpsProvider>;

      beforeEach(() => {
        mockRewardsIntegrationService.resolveFee.mockImplementation(
          async (_notional, scope) =>
            scope?.providerId === 'lighter'
              ? lighterResolution
              : hyperliquidResolution,
        );
      });

      it('skips fee lookups on venues that do not apply fee resolutions', async () => {
        const batchProvider = {
          ...createAggregatedBatchProvider(),
          supportsFeeResolution: (providerId?: PerpsProviderType) =>
            providerId === 'hyperliquid',
        };
        await tradingService.closePositions({
          provider: batchProvider,
          params: {
            targets: taggedPositions,
          },
          context: mockContext,
        });
        expect(
          mockRewardsIntegrationService.resolveFee,
        ).toHaveBeenCalledExactlyOnceWith(28000, hyperliquidMainnetScope, 0);
      });

      it('reserves subscription allowance before resolving the next venue', async () => {
        const batchProvider = createAggregatedBatchProvider();
        mockRewardsIntegrationService.resolveFee
          .mockResolvedValueOnce({
            ...hyperliquidResolution,
            subscriptionCoveredNotionalUsd: 600,
          })
          .mockResolvedValueOnce(lighterResolution);
        await tradingService.closePositions({
          provider: batchProvider,
          params: {
            targets: taggedPositions,
          },
          context: mockContext,
        });
        expect(
          mockRewardsIntegrationService.resolveFee,
        ).toHaveBeenNthCalledWith(2, 99000, lighterMainnetScope, 600);
      });

      it.each([{}, { closeAll: true }])(
        'does not price or dispatch an unscoped close %j',
        async (params) => {
          const batchProvider = createAggregatedBatchProvider();
          const result = await tradingService.closePositions({
            provider: batchProvider,
            params,
            context: mockContext,
          });
          expect(result.error).toBe(PERPS_ERROR_CODES.PROVIDER_ROUTE_REQUIRED);
          expect(batchProvider.closePositions).not.toHaveBeenCalled();
          expect(
            mockRewardsIntegrationService.resolveFee,
          ).not.toHaveBeenCalled();
        },
      );

      it('applies each venue resolution to that venue only and clears them all afterwards', async () => {
        const batchProvider = createAggregatedBatchProvider();
        batchProvider.closePositions = vi.fn(async () => {
          expect(batchProvider.setUserFeeResolution).toHaveBeenCalledWith(
            hyperliquidResolution,
            'hyperliquid',
          );
          expect(batchProvider.setUserFeeResolution).toHaveBeenCalledWith(
            lighterResolution,
            'lighter',
          );
          return {
            success: true,
            successCount: 3,
            failureCount: 0,
            results: [],
          };
        });

        await tradingService.closePositions({
          provider: batchProvider,
          params: {
            targets: taggedPositions,
          },
          context: mockContext,
        });

        expect(batchProvider.closePositions).toHaveBeenCalledTimes(1);
        expect(batchProvider.setUserFeeResolution).toHaveBeenLastCalledWith(
          undefined,
        );
      });

      it('prices a routed close-all against only the selected venue', async () => {
        const batchProvider = createAggregatedBatchProvider();
        await tradingService.closePositions({
          provider: batchProvider,
          params: { providerId: 'lighter', closeAll: true },
          context: mockContext,
        });
        expect(
          mockRewardsIntegrationService.resolveFee,
        ).toHaveBeenCalledExactlyOnceWith(99000, lighterMainnetScope, 0);
      });

      it('prices a target on a non-default venue against that venue', async () => {
        const batchProvider = createAggregatedBatchProvider();

        await tradingService.closePositions({
          provider: batchProvider,
          params: { targets: [{ symbol: 'BTC', providerId: 'lighter' }] },
          context: mockContext,
        });

        // The HyperLiquid BTC position shares the symbol but is not closed.
        expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledTimes(
          1,
        );
        expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledWith(
          99000,
          lighterMainnetScope,
          0,
        );
        expect(batchProvider.setUserFeeResolution).toHaveBeenCalledWith(
          lighterResolution,
          'lighter',
        );
      });

      it('prices mixed-venue targets per venue from the targeted positions only', async () => {
        const batchProvider = createAggregatedBatchProvider();

        await tradingService.closePositions({
          provider: batchProvider,
          params: {
            targets: [
              { symbol: 'ETH', providerId: 'hyperliquid' },
              { symbol: 'BTC', providerId: 'lighter' },
            ],
          },
          context: mockContext,
        });

        expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledTimes(
          2,
        );
        expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledWith(
          3000,
          hyperliquidMainnetScope,
          0,
        );
        expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledWith(
          99000,
          lighterMainnetScope,
          0,
        );
      });

      it('lets targets win over closeAll, matching execution', async () => {
        // The provider gives non-empty targets precedence over closeAll, so
        // pricing every position would bill against positions never closed.
        const batchProvider = createAggregatedBatchProvider();

        await tradingService.closePositions({
          provider: batchProvider,
          params: {
            closeAll: true,
            targets: [{ symbol: 'ETH', providerId: 'hyperliquid' }],
          },
          context: mockContext,
        });

        expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledTimes(
          1,
        );
        expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledWith(
          3000,
          hyperliquidMainnetScope,
          0,
        );
      });

      it('prices a symbol list only from the chosen write route', async () => {
        // A symbols-only close is a single write through the selected route,
        // so another venue's same-symbol position is not part of it.
        const batchProvider = createAggregatedBatchProvider();

        await tradingService.closePositions({
          provider: batchProvider,
          params: { symbols: ['BTC'], providerId: 'hyperliquid' },
          context: mockContext,
        });

        expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledTimes(
          1,
        );
        expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledWith(
          25000,
          hyperliquidMainnetScope,
          0,
        );
      });

      it('prices a target on a direct provider when it names that provider', async () => {
        const batchProvider = {
          ...mockProvider,
          protocolId: 'hyperliquid',
          setUserFeeResolution: vi.fn(),
          getPositions: vi.fn().mockResolvedValue([
            { symbol: 'BTC', size: '0.5', positionValue: '25000' },
            { symbol: 'ETH', size: '1', positionValue: '3000' },
          ]),
          closePositions: vi.fn().mockResolvedValue({
            success: true,
            successCount: 1,
            failureCount: 0,
            results: [],
          }),
        } as unknown as Mocked<PerpsProvider>;

        await tradingService.closePositions({
          provider: batchProvider,
          params: {
            targets: [
              { symbol: 'ETH', providerId: 'hyperliquid' },
              { symbol: 'BTC', providerId: 'lighter' },
            ],
          },
          context: mockContext,
        });

        expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledTimes(
          1,
        );
        expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledWith(
          3000,
          hyperliquidMainnetScope,
          0,
        );
        // A direct provider is the only venue, so the resolution is not scoped.
        expect(batchProvider.setUserFeeResolution).toHaveBeenCalledWith(
          hyperliquidResolution,
        );
      });

      it('executes an explicit HyperLiquid close with its own fee after an aggregated pricing read fails', async () => {
        const hyperliquid = {
          ...mockProvider,
          protocolId: 'hyperliquid',
          setUserFeeResolution: vi.fn(),
          getPositions: vi
            .fn()
            .mockRejectedValueOnce(new Error('pricing offline'))
            .mockResolvedValue([
              { symbol: 'BTC', size: '0.5', positionValue: '25000' },
            ]),
          closePosition: vi.fn(async () => {
            expect(await hyperliquid.getPositions()).toHaveLength(1);
            expect(hyperliquid.setUserFeeResolution).toHaveBeenLastCalledWith(
              hyperliquidResolution,
            );
            return { success: true };
          }),
        } as unknown as Mocked<PerpsProvider>;
        delete hyperliquid.closePositions;
        const lighter = {
          ...mockProvider,
          protocolId: 'lighter',
          setUserFeeResolution: vi.fn(),
          getPositions: vi
            .fn()
            .mockResolvedValue([
              { symbol: 'BTC', size: '2', positionValue: '99000' },
            ]),
        } as unknown as Mocked<PerpsProvider>;
        const aggregated = new AggregatedPerpsProvider({
          providers: new Map([
            ['hyperliquid', hyperliquid],
            ['lighter', lighter],
          ]),
          defaultProvider: 'lighter',
          infrastructure: mockDeps,
        });

        const result = await tradingService.closePositions({
          provider: aggregated,
          params: { targets: [{ symbol: 'BTC', providerId: 'hyperliquid' }] },
          context: mockContext,
        });

        expect(result.successCount).toBe(1);
        expect(result.failureCount).toBe(0);
        expect(
          mockRewardsIntegrationService.resolveFee,
        ).toHaveBeenCalledExactlyOnceWith(
          undefined,
          hyperliquidMainnetScope,
          0,
        );
        expect(hyperliquid.closePosition).toHaveBeenCalledExactlyOnceWith({
          symbol: 'BTC',
        });
        expect(lighter.closePosition).not.toHaveBeenCalled();
        expect(lighter.getPositions).not.toHaveBeenCalled();
        expect(lighter.setUserFeeResolution).toHaveBeenCalledExactlyOnceWith(
          undefined,
        );
        expect(hyperliquid.setUserFeeResolution).toHaveBeenLastCalledWith(
          undefined,
        );
      });

      it('prices a healthy batch even when another venue cannot report positions', async () => {
        const hyperliquid = {
          ...mockProvider,
          protocolId: 'hyperliquid',
          setUserFeeResolution: vi.fn(),
          getPositions: vi
            .fn()
            .mockResolvedValue([
              { symbol: 'BTC', size: '0.5', positionValue: '25000' },
            ]),
          closePositions: vi.fn().mockResolvedValue({
            success: true,
            successCount: 1,
            failureCount: 0,
            results: [{ symbol: 'BTC', success: true }],
          }),
        } satisfies PerpsProvider;
        const lighter = {
          ...mockProvider,
          protocolId: 'lighter',
          getPositions: vi.fn().mockRejectedValue(new Error('Lighter offline')),
          closePositions: vi
            .fn()
            .mockRejectedValue(new Error('Lighter offline')),
        } satisfies PerpsProvider;
        const aggregated = new AggregatedPerpsProvider({
          providers: new Map<PerpsProviderType, PerpsProvider>([
            ['hyperliquid', hyperliquid],
            ['lighter', lighter],
          ]),
          defaultProvider: 'lighter',
          infrastructure: mockDeps,
        });

        await tradingService.closePositions({
          provider: aggregated,
          params: {
            targets: taggedPositions,
          },
          context: mockContext,
        });

        expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledWith(
          25000,
          hyperliquidMainnetScope,
          0,
        );
        expect(lighter.getPositions).toHaveBeenCalledExactlyOnceWith({
          throwOnUnavailable: true,
          includeProtection: false,
        });
        expect(hyperliquid.closePositions).toHaveBeenCalledWith({
          symbols: ['BTC', 'ETH'],
        });
      });

      it.each(['rejected', 'empty', 'other venue only'])(
        'retains the explicit venue when pricing positions are %s',
        async (readOutcome) => {
          const batchProvider = createAggregatedBatchProvider('lighter');
          if (readOutcome === 'rejected') {
            batchProvider.getPositions.mockRejectedValueOnce(
              new Error('offline'),
            );
          } else {
            batchProvider.getPositions.mockResolvedValueOnce(
              readOutcome === 'empty'
                ? []
                : [
                    {
                      symbol: 'BTC',
                      size: '2',
                      positionValue: '99000',
                      providerId: 'lighter',
                    } as Position,
                  ],
            );
          }
          // Execution can recover after the pricing read failed. Its fee must
          // already be scoped to HyperLiquid, not the default Lighter venue.
          batchProvider.closePositions = vi.fn(async () => {
            expect(await batchProvider.getPositions()).toHaveLength(3);
            expect(batchProvider.setUserFeeResolution).toHaveBeenCalledWith(
              hyperliquidResolution,
              'hyperliquid',
            );
            return {
              success: true,
              successCount: 1,
              failureCount: 0,
              results: [],
            };
          });

          await tradingService.closePositions({
            provider: batchProvider,
            params: { targets: [{ symbol: 'BTC', providerId: 'hyperliquid' }] },
            context: mockContext,
          });

          expect(
            mockRewardsIntegrationService.resolveFee,
          ).toHaveBeenCalledExactlyOnceWith(
            undefined,
            hyperliquidMainnetScope,
            0,
          );
          expect(batchProvider.closePositions).toHaveBeenCalledTimes(1);
          expect(batchProvider.setUserFeeResolution).not.toHaveBeenCalledWith(
            lighterResolution,
          );
        },
      );

      it('keeps every explicitly targeted venue when pricing fails', async () => {
        const params = {
          targets: taggedPositions,
        };
        const batchProvider = createAggregatedBatchProvider('lighter');
        batchProvider.getPositions.mockRejectedValueOnce(new Error('offline'));

        await tradingService.closePositions({
          provider: batchProvider,
          params,
          context: mockContext,
        });

        expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledTimes(
          2,
        );
        expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledWith(
          undefined,
          hyperliquidMainnetScope,
          0,
        );
        expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledWith(
          undefined,
          lighterMainnetScope,
          0,
        );
        expect(batchProvider.setUserFeeResolution).toHaveBeenCalledWith(
          hyperliquidResolution,
          'hyperliquid',
        );
        expect(batchProvider.setUserFeeResolution).toHaveBeenCalledWith(
          lighterResolution,
          'lighter',
        );
        expect(batchProvider.closePositions).toHaveBeenCalledTimes(1);
      });

      it('does not price a venue from a subtotal when one selected position value is non-finite', async () => {
        const batchProvider = createAggregatedBatchProvider();
        batchProvider.getPositions.mockResolvedValue([
          {
            symbol: 'BTC',
            positionValue: '600',
            providerId: 'hyperliquid',
          } as Position,
          {
            symbol: 'ETH',
            positionValue: 'Infinity',
            providerId: 'hyperliquid',
          } as Position,
          {
            symbol: 'BTC',
            positionValue: '600',
            providerId: 'lighter',
          } as Position,
        ]);
        await tradingService.closePositions({
          provider: batchProvider,
          params: {
            targets: taggedPositions,
          },
          context: mockContext,
        });
        expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledWith(
          undefined,
          hyperliquidMainnetScope,
          0,
        );
        expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledWith(
          600,
          lighterMainnetScope,
          0,
        );
      });

      it('keeps an unpriced venue alongside a priced venue in a partial fan-out read', async () => {
        const batchProvider = createAggregatedBatchProvider('lighter');
        batchProvider.getPositions.mockResolvedValue([
          {
            symbol: 'BTC',
            size: '2',
            positionValue: '99000',
            providerId: 'lighter',
          } as Position,
        ]);

        await tradingService.closePositions({
          provider: batchProvider,
          params: {
            targets: taggedPositions,
          },
          context: mockContext,
        });

        expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledTimes(
          2,
        );
        expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledWith(
          undefined,
          hyperliquidMainnetScope,
          0,
        );
        expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledWith(
          99000,
          lighterMainnetScope,
          0,
        );
        expect(batchProvider.setUserFeeResolution).toHaveBeenCalledWith(
          hyperliquidResolution,
          'hyperliquid',
        );
      });

      it('keeps unpriced target venues even when another target is priced', async () => {
        const batchProvider = createAggregatedBatchProvider('lighter');
        await tradingService.closePositions({
          provider: batchProvider,
          params: {
            targets: [
              { symbol: 'SOL', providerId: 'hyperliquid' },
              { symbol: 'BTC', providerId: 'lighter' },
            ],
          },
          context: mockContext,
        });
        expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledTimes(
          2,
        );
        expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledWith(
          undefined,
          hyperliquidMainnetScope,
          0,
        );
        expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledWith(
          99000,
          lighterMainnetScope,
          0,
        );
      });

      it.each([{ targets: [] }, { targets: [], closeAll: true }])(
        'closes nothing and resolves no fee for an empty target list %j',
        async (params) => {
          const batchProvider = createAggregatedBatchProvider();

          const result = await tradingService.closePositions({
            provider: batchProvider,
            params,
            context: mockContext,
          });

          expect(result).toEqual({
            success: false,
            successCount: 0,
            failureCount: 0,
            results: [],
          });
          expect(batchProvider.closePositions).not.toHaveBeenCalled();
          expect(batchProvider.getPositions).not.toHaveBeenCalled();
          expect(
            mockRewardsIntegrationService.resolveFee,
          ).not.toHaveBeenCalled();
        },
      );

      it('retains the requested venue when nothing matches', async () => {
        const batchProvider = createAggregatedBatchProvider();
        await tradingService.closePositions({
          provider: batchProvider,
          params: { targets: [{ symbol: 'SOL', providerId: 'lighter' }] },
          context: mockContext,
        });
        expect(
          mockRewardsIntegrationService.resolveFee,
        ).toHaveBeenCalledExactlyOnceWith(undefined, lighterMainnetScope, 0);
        expect(batchProvider.setUserFeeResolution).toHaveBeenCalledWith(
          lighterResolution,
          'lighter',
        );
      });
    });

    it('prices a batch close from every position when closeAll overrides a symbol list', async () => {
      // The provider gives `closeAll` precedence over `symbols`, so pricing the
      // filtered subset would resolve the fee against $1,000 while the batch
      // actually closes $10,000 — over-granting the waiver.
      const batchProvider = {
        ...mockProvider,
        getWriteProviderId: vi.fn(() => 'hyperliquid'),
        getPositions: vi.fn().mockResolvedValue([
          {
            symbol: 'BTC',
            size: '0.02',
            positionValue: '1000',
            providerId: 'hyperliquid',
          },
          {
            symbol: 'ETH',
            size: '3',
            positionValue: '9000',
            providerId: 'hyperliquid',
          },
        ]),
        closePositions: vi.fn().mockResolvedValue({
          success: true,
          successCount: 2,
          failureCount: 0,
          results: [],
        }),
      } as unknown as Mocked<PerpsProvider>;

      await tradingService.closePositions({
        provider: batchProvider,
        params: { closeAll: true, symbols: ['BTC'] },
        context: mockContext,
      });

      expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledWith(
        10000,
        hyperliquidMainnetScope,
        0,
      );
    });

    it('prices a batch close from the named symbols when closeAll is not set', async () => {
      const batchProvider = {
        ...mockProvider,
        getWriteProviderId: vi.fn(() => 'hyperliquid'),
        getPositions: vi.fn().mockResolvedValue([
          {
            symbol: 'BTC',
            size: '0.02',
            positionValue: '1000',
            providerId: 'hyperliquid',
          },
          {
            symbol: 'ETH',
            size: '3',
            positionValue: '9000',
            providerId: 'hyperliquid',
          },
        ]),
        closePositions: vi.fn().mockResolvedValue({
          success: true,
          successCount: 1,
          failureCount: 0,
          results: [],
        }),
      } as unknown as Mocked<PerpsProvider>;

      await tradingService.closePositions({
        provider: batchProvider,
        params: { symbols: ['BTC'] },
        context: mockContext,
      });

      expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledWith(
        1000,
        hyperliquidMainnetScope,
        0,
      );
    });

    const mockPositions: Position[] = [
      {
        symbol: 'BTC',
        size: '0.5',
        entryPrice: '50000',
        liquidationPrice: '45000',
        leverage: { type: 'cross', value: 10 },
        marginUsed: '2500',
        maxLeverage: 20,
        positionValue: '25000',
        returnOnEquity: '0.2',
        unrealizedPnl: '5000',
        cumulativeFunding: { allTime: '0', sinceOpen: '0', sinceChange: '0' },
        takeProfitCount: 0,
        stopLossCount: 0,
      },
      {
        symbol: 'ETH',
        size: '5.0',
        entryPrice: '3000',
        liquidationPrice: '2700',
        leverage: { type: 'cross', value: 10 },
        marginUsed: '1500',
        maxLeverage: 20,
        positionValue: '15000',
        returnOnEquity: '0.1',
        unrealizedPnl: '1500',
        cumulativeFunding: { allTime: '0', sinceOpen: '0', sinceChange: '0' },
        takeProfitCount: 0,
        stopLossCount: 0,
      },
    ];

    it('closes all positions when closeAll is true', async () => {
      const params: ClosePositionsParams = {
        closeAll: true,
      };

      mockGetPositions.mockResolvedValue(mockPositions);
      (mockProvider.closePositions as Mock).mockResolvedValue({
        success: true,
        results: [
          { success: true, orderId: 'close-1', symbol: 'BTC' },
          { success: true, orderId: 'close-2', symbol: 'ETH' },
        ],
      });
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      const result = await tradingService.closePositions({
        provider: mockProvider,
        params,
        context: { ...mockContext, getPositions: mockGetPositions },
      });

      expect(result.success).toBe(true);
      expect(result.results).toHaveLength(2);
    });

    it('closes specific coins when provided', async () => {
      const params: ClosePositionsParams = {
        symbols: ['BTC'],
      };

      mockGetPositions.mockResolvedValue(mockPositions);
      (mockProvider.closePositions as Mock).mockResolvedValue({
        success: true,
        results: [{ success: true, orderId: 'close-1', symbol: 'BTC' }],
      });
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      const result = await tradingService.closePositions({
        provider: mockProvider,
        params,
        context: { ...mockContext, getPositions: mockGetPositions },
      });

      expect(result.success).toBe(true);
      expect(result.results).toHaveLength(1);
    });

    it('returns empty results when no positions match', async () => {
      const params: ClosePositionsParams = {
        symbols: ['SOL'],
      };

      mockGetPositions.mockResolvedValue(mockPositions);
      (mockProvider.closePositions as Mock).mockResolvedValue({
        success: false,
        successCount: 0,
        failureCount: 0,
        results: [],
      });

      const result = await tradingService.closePositions({
        provider: mockProvider,
        params,
        context: { ...mockContext, getPositions: mockGetPositions },
      });

      expect(result.success).toBe(false);
      expect(result.results).toEqual([]);
    });

    it('handles partial failures gracefully', async () => {
      const params: ClosePositionsParams = {
        closeAll: true,
      };

      mockGetPositions.mockResolvedValue(mockPositions);
      (mockProvider.closePositions as Mock).mockResolvedValue({
        success: false,
        results: [
          { success: true, orderId: 'close-1', symbol: 'BTC' },
          { success: false, symbol: 'ETH', error: 'Insufficient liquidity' },
        ],
      });
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      const result = await tradingService.closePositions({
        provider: mockProvider,
        params,
        context: { ...mockContext, getPositions: mockGetPositions },
      });

      expect(result.success).toBe(false);
      expect(result.results).toHaveLength(2);
    });

    it('closes only tagged positions in the per-position fallback', async () => {
      mockGetPositions.mockResolvedValue(mockPositions);
      delete mockProvider.closePositions;
      mockProvider.closePosition.mockResolvedValue({
        success: true,
        orderId: 'close-1',
      });
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      const result = await tradingService.closePositions({
        provider: mockProvider,
        params: {
          targets: [{ symbol: 'BTC', providerId: 'hyperliquid' }],
        },
        context: { ...mockContext, getPositions: mockGetPositions },
      });

      expect(mockProvider.closePosition).toHaveBeenCalledTimes(1);
      expect(mockProvider.closePosition).toHaveBeenCalledWith(
        expect.objectContaining({ symbol: 'BTC' }),
      );
      expect(result.successCount).toBe(1);
      expect(result.failureCount).toBe(0);
    });

    it('closes nothing in the per-position fallback for an empty target list', async () => {
      mockGetPositions.mockResolvedValue(mockPositions);
      delete mockProvider.closePositions;

      const result = await tradingService.closePositions({
        provider: mockProvider,
        params: { targets: [], closeAll: true },
        context: { ...mockContext, getPositions: mockGetPositions },
      });

      expect(mockGetPositions).not.toHaveBeenCalled();
      expect(mockProvider.closePosition).not.toHaveBeenCalled();
      expect(result).toEqual({
        success: false,
        successCount: 0,
        failureCount: 0,
        results: [],
      });
    });

    it('does not close unlabeled positions for a different venue target', async () => {
      mockGetPositions.mockResolvedValue(mockPositions);
      delete mockProvider.closePositions;
      mockProvider.closePosition.mockResolvedValue({
        success: true,
        orderId: 'close-1',
      });

      const result = await tradingService.closePositions({
        provider: mockProvider,
        params: {
          targets: [{ symbol: 'BTC', providerId: 'lighter' }],
        },
        context: { ...mockContext, getPositions: mockGetPositions },
      });

      expect(mockProvider.closePosition).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        success: false,
        successCount: 0,
        failureCount: 0,
        results: [],
      });
    });

    it('uses fallback when provider does not support batch closing', async () => {
      const params: ClosePositionsParams = {
        symbols: ['BTC'],
      };

      mockGetPositions.mockResolvedValue(mockPositions);
      delete mockProvider.closePositions;
      mockProvider.closePosition.mockResolvedValue({
        success: true,
        orderId: 'close-1',
      });
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      const result = await tradingService.closePositions({
        provider: mockProvider,
        params,
        context: { ...mockContext, getPositions: mockGetPositions },
      });

      expect(result.results).toHaveLength(1);
      expect(mockProvider.closePosition).toHaveBeenCalledTimes(1);
    });

    it('logs the attached cause of a mixed batch close without putting venue text on the result', async () => {
      const venueError = new Error(
        'post only order would have immediately matched',
      );
      const normalized = new Error(
        PERPS_ERROR_CODES.ORDER_POST_ONLY_WOULD_CROSS,
      );
      normalized.cause = venueError;
      const failed = attachProviderErrorCause(
        {
          symbol: 'ETH',
          success: false,
          error: PERPS_ERROR_CODES.ORDER_POST_ONLY_WOULD_CROSS,
          errorCode: PERPS_ERROR_CODES.ORDER_POST_ONLY_WOULD_CROSS,
        },
        normalized,
      );
      (mockProvider.closePositions as Mock).mockResolvedValue({
        success: true,
        successCount: 1,
        failureCount: 1,
        results: [{ symbol: 'BTC', success: true }, failed],
      });
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      const result = await tradingService.closePositions({
        provider: mockProvider,
        params: { closeAll: true },
        context: { ...mockContext, getPositions: mockGetPositions },
      });

      expect(result.results[1]).toMatchObject({
        error: PERPS_ERROR_CODES.ORDER_POST_ONLY_WOULD_CROSS,
      });
      expect(JSON.stringify(result.results[1])).not.toContain(
        'immediately matched',
      );
      const [logged] = (mockDeps.logger.error as Mock).mock.calls[0] as [Error];
      expect(logged.message).toBe(
        `closePositions batch failure: 1/2 failed (1 reported) - ETH: ${PERPS_ERROR_CODES.ORDER_POST_ONLY_WOULD_CROSS}`,
      );
      expect(logged.cause).toBe(normalized);
      expect(getProviderErrorCause(result.results[1])).toBe(normalized);
    });

    it('logs every attached cause of a batch close with several failures', async () => {
      const ethNormalized = new Error(
        PERPS_ERROR_CODES.ORDER_POST_ONLY_WOULD_CROSS,
      );
      ethNormalized.cause = new Error(
        'post only order would have immediately matched',
      );
      const solNormalized = new Error(PERPS_ERROR_CODES.UNKNOWN_ERROR);
      solNormalized.cause = new Error('unclassified venue rejection');
      (mockProvider.closePositions as Mock).mockResolvedValue({
        success: true,
        successCount: 1,
        failureCount: 3,
        results: [
          { symbol: 'BTC', success: true },
          attachProviderErrorCause(
            {
              symbol: 'ETH',
              success: false,
              error: PERPS_ERROR_CODES.ORDER_POST_ONLY_WOULD_CROSS,
              errorCode: PERPS_ERROR_CODES.ORDER_POST_ONLY_WOULD_CROSS,
            },
            ethNormalized,
          ),
          attachProviderErrorCause(
            {
              symbol: 'SOL',
              success: false,
              error: PERPS_ERROR_CODES.UNKNOWN_ERROR,
              errorCode: PERPS_ERROR_CODES.UNKNOWN_ERROR,
            },
            solNormalized,
          ),
          {
            symbol: 'DOGE',
            success: false,
            error: PERPS_ERROR_CODES.UNKNOWN_ERROR,
            errorCode: PERPS_ERROR_CODES.UNKNOWN_ERROR,
          },
        ],
      });
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      await tradingService.closePositions({
        provider: mockProvider,
        params: { closeAll: true },
        context: { ...mockContext, getPositions: mockGetPositions },
      });

      expect(mockDeps.logger.error).toHaveBeenCalledTimes(1);
      const [logged] = (mockDeps.logger.error as Mock).mock.calls[0] as [Error];
      expect(logged.message).toBe(
        `closePositions batch failure: 3/4 failed (3 reported) - ETH: ${PERPS_ERROR_CODES.ORDER_POST_ONLY_WOULD_CROSS}; SOL: ${PERPS_ERROR_CODES.UNKNOWN_ERROR}; DOGE: ${PERPS_ERROR_CODES.UNKNOWN_ERROR}`,
      );
      expect(logged.cause).toBeInstanceOf(AggregateError);
      const aggregate = logged.cause as AggregateError;
      expect(aggregate.message).toBe('closePositions per-position failures');
      expect(aggregate.errors).toStrictEqual([ethNormalized, solNormalized]);
      expect(aggregate.errors[0]).toBe(ethNormalized);
      expect(aggregate.errors[1]).toBe(solNormalized);
    });

    it('logs batch error when provider.closePositions returns partial/full failure', async () => {
      const params: ClosePositionsParams = { closeAll: true };
      (mockProvider.closePositions as Mock).mockResolvedValue({
        success: false,
        successCount: 0,
        failureCount: 2,
        results: [
          { symbol: 'BTC', success: false, error: 'insufficient liquidity' },
          { symbol: 'ETH', success: false, error: 'min size' },
        ],
      });
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      const result = await tradingService.closePositions({
        provider: mockProvider,
        params,
        context: { ...mockContext, getPositions: mockGetPositions },
      });

      expect(result.success).toBe(false);
      expect((mockDeps.logger.error as Mock).mock.calls).toStrictEqual([
        [
          new Error(
            'closePositions batch failure: 2/2 failed (2 reported) - BTC: insufficient liquidity; ETH: min size',
          ),
          expect.objectContaining({
            tags: expect.objectContaining({
              operation: 'position_management',
              action: 'close_position',
            }),
            context: {
              name: 'TradingService',
              data: expect.objectContaining({
                method: 'closePositions',
                successCount: 0,
                failureCount: 2,
                reportedFailureCount: 2,
                symbols: 0,
                closeAll: true,
              }),
            },
          }),
        ],
      ]);
    });

    it('does not log a batch close that failed only because the signer could not sign', async () => {
      (mockProvider.closePositions as Mock).mockResolvedValue({
        success: false,
        successCount: 0,
        failureCount: 1,
        results: [
          {
            symbol: 'BTC',
            success: false,
            error: PERPS_ERROR_CODES.KEYRING_LOCKED,
          },
        ],
      });
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      const result = await tradingService.closePositions({
        provider: mockProvider,
        params: { closeAll: true },
        context: { ...mockContext, getPositions: mockGetPositions },
      });

      expect(result).toStrictEqual({
        success: false,
        successCount: 0,
        failureCount: 1,
        results: [
          {
            symbol: 'BTC',
            success: false,
            error: PERPS_ERROR_CODES.KEYRING_LOCKED,
          },
        ],
      });
      expect(mockDeps.logger.error).not.toHaveBeenCalled();
    });

    it('counts and lists only the reported failures of a batch close', async () => {
      (mockProvider.closePositions as Mock).mockResolvedValue({
        success: false,
        successCount: 0,
        failureCount: 2,
        results: [
          {
            symbol: 'BTC',
            success: false,
            error: PERPS_ERROR_CODES.KEYRING_LOCKED,
          },
          { symbol: 'ETH', success: false, error: 'min size' },
        ],
      });
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      await tradingService.closePositions({
        provider: mockProvider,
        params: { closeAll: true },
        context: { ...mockContext, getPositions: mockGetPositions },
      });

      expect((mockDeps.logger.error as Mock).mock.calls).toStrictEqual([
        [
          new Error(
            'closePositions batch failure: 2/2 failed (1 reported) - ETH: min size',
          ),
          expect.objectContaining({
            tags: expect.objectContaining({
              operation: 'position_management',
              action: 'close_position',
            }),
            context: {
              name: 'TradingService',
              data: expect.objectContaining({
                method: 'closePositions',
                successCount: 0,
                failureCount: 2,
                reportedFailureCount: 1,
                symbols: 0,
                closeAll: true,
              }),
            },
          }),
        ],
      ]);
    });

    it('does NOT log batch error when using fallback path (provider.closePositions undefined)', async () => {
      const params: ClosePositionsParams = { symbols: ['BTC'] };
      mockGetPositions.mockResolvedValue(mockPositions);
      delete mockProvider.closePositions;
      mockProvider.closePosition.mockResolvedValue({
        success: true,
        orderId: 'close-1',
      });
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      await tradingService.closePositions({
        provider: mockProvider,
        params,
        context: { ...mockContext, getPositions: mockGetPositions },
      });

      // Batch-level log must not fire; individual leaf logs cover per-position failures
      const batchErrorCalls = (mockDeps.logger.error as Mock).mock.calls.filter(
        ([err]: Error[]) =>
          err instanceof Error &&
          err.message.includes('closePositions batch failure'),
      );
      expect(batchErrorCalls).toHaveLength(0);
    });
  });

  describe('updatePositionTPSL', () => {
    const mockPosition: Position = {
      symbol: 'BTC',
      size: '0.5',
      entryPrice: '50000',
      liquidationPrice: '45000',
      leverage: { type: 'cross', value: 10 },
      marginUsed: '2500',
      maxLeverage: 20,
      positionValue: '25000',
      returnOnEquity: '0.2',
      unrealizedPnl: '5000',
      cumulativeFunding: { allTime: '0', sinceOpen: '0', sinceChange: '0' },
      takeProfitCount: 0,
      stopLossCount: 0,
    };

    it('prices a partial TP/SL update from the submitted trigger size', async () => {
      // The provider submits exactly `takeProfitSize` (`resolveTpslSize`), so
      // pricing this from the whole $25,000 position would resolve the fee
      // against ten times what is submitted and blend away a waiver that
      // should have been full.
      mockGetPositions.mockResolvedValue([mockPosition]);
      mockProvider.updatePositionTPSL.mockResolvedValue({ success: true });

      await tradingService.updatePositionTPSL({
        provider: mockProvider,
        params: {
          symbol: 'BTC',
          takeProfitPrice: '55000',
          takeProfitSize: '0.05',
          position: mockPosition,
        },
        context: { ...mockContext, getPositions: mockGetPositions },
      });

      // 0.05 BTC at the 55000 trigger, not the position's 25000.
      expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledWith(
        2750,
        hyperliquidMainnetScope,
        0,
      );
    });

    it('prices a partial TP/SL update from the larger of the two trigger sizes', async () => {
      // Both triggers go up under one builder context, so the action is priced
      // by whichever covers more of the position.
      mockGetPositions.mockResolvedValue([mockPosition]);
      mockProvider.updatePositionTPSL.mockResolvedValue({ success: true });

      await tradingService.updatePositionTPSL({
        provider: mockProvider,
        params: {
          symbol: 'BTC',
          takeProfitPrice: '55000',
          stopLossPrice: '45000',
          takeProfitSize: '0.05',
          stopLossSize: '0.1',
          position: mockPosition,
        },
        context: { ...mockContext, getPositions: mockGetPositions },
      });

      // 0.1 BTC at the 45000 stop-loss trigger.
      expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledWith(
        4500,
        hyperliquidMainnetScope,
        0,
      );
    });

    it('prices a mixed TP/SL update from the full-size trigger', async () => {
      // An omitted trigger size covers the whole position. The provider submits
      // that trigger alongside the explicit partial trigger, so the fee must be
      // resolved against the larger full-position notional.
      mockGetPositions.mockResolvedValue([mockPosition]);
      mockProvider.updatePositionTPSL.mockResolvedValue({ success: true });

      await tradingService.updatePositionTPSL({
        provider: mockProvider,
        params: {
          symbol: 'BTC',
          takeProfitPrice: '55000',
          stopLossPrice: '45000',
          takeProfitSize: '0.05',
          position: mockPosition,
        },
        context: { ...mockContext, getPositions: mockGetPositions },
      });

      expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledWith(
        22500,
        hyperliquidMainnetScope,
        0,
      );
    });

    it('prices a whole-position TP/SL update from its trigger price', async () => {
      // The whole position is valued at the trigger price, not the mark price.
      mockGetPositions.mockResolvedValue([mockPosition]);
      mockProvider.updatePositionTPSL.mockResolvedValue({ success: true });

      await tradingService.updatePositionTPSL({
        provider: mockProvider,
        params: {
          symbol: 'BTC',
          takeProfitPrice: '55000',
          position: mockPosition,
        },
        context: { ...mockContext, getPositions: mockGetPositions },
      });

      expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledWith(
        27500,
        hyperliquidMainnetScope,
        0,
      );
    });

    it.each(['0.5', '-0.5'])(
      'prices an omitted TP size from absolute position size %s',
      async (size) => {
        mockGetPositions.mockResolvedValue([{ ...mockPosition, size }]);
        mockProvider.updatePositionTPSL.mockResolvedValue({ success: true });

        await tradingService.updatePositionTPSL({
          provider: mockProvider,
          params: {
            symbol: 'BTC',
            takeProfitPrice: '60000',
            stopLossPrice: '45000',
            stopLossSize: '0.05',
          },
          context: { ...mockContext, getPositions: mockGetPositions },
        });

        expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledWith(
          30000,
          hyperliquidMainnetScope,
          0,
        );
        expect(mockGetPositions).toHaveBeenCalledTimes(1);
      },
    );

    it('withholds a bounded waiver when an omitted trigger size cannot be priced', async () => {
      mockGetPositions.mockResolvedValue([]);
      mockProvider.updatePositionTPSL.mockResolvedValue({ success: true });

      await tradingService.updatePositionTPSL({
        provider: mockProvider,
        params: {
          symbol: 'BTC',
          takeProfitPrice: '60000',
          stopLossPrice: '45000',
          stopLossSize: '0.05',
        },
        context: { ...mockContext, getPositions: mockGetPositions },
      });

      expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledWith(
        undefined,
        hyperliquidMainnetScope,
        0,
      );
    });

    it('updates TP/SL successfully without fee discount', async () => {
      const params: UpdatePositionTPSLParams = {
        symbol: 'BTC',
        takeProfitPrice: '55000',
        stopLossPrice: '45000',
      };
      const mockResult: OrderResult = {
        success: true,
      };

      mockGetPositions.mockResolvedValue([mockPosition]);
      mockProvider.updatePositionTPSL.mockResolvedValue(mockResult);
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      const result = await tradingService.updatePositionTPSL({
        provider: mockProvider,
        params,
        context: { ...mockContext, getPositions: mockGetPositions },
      });

      expect(result).toEqual(mockResult);
      expect(mockProvider.updatePositionTPSL).toHaveBeenCalledWith(params);
      expect(mockProvider.setUserFeeDiscount).toHaveBeenCalledWith(undefined);
    });

    it('updates TP/SL successfully with fee discount applied and cleared', async () => {
      const params: UpdatePositionTPSLParams = {
        symbol: 'BTC',
        takeProfitPrice: '55000',
      };
      const mockResult: OrderResult = {
        success: true,
      };

      mockGetPositions.mockResolvedValue([mockPosition]);
      mockProvider.updatePositionTPSL.mockResolvedValue(mockResult);
      const contextWithRewards = createContextWithRewards();
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        6500,
      );

      const result = await tradingService.updatePositionTPSL({
        provider: mockProvider,
        params,
        context: { ...contextWithRewards, getPositions: mockGetPositions },
      });

      expect(result).toEqual(mockResult);
      expect(mockProvider.setUserFeeDiscount).toHaveBeenCalledWith(6500);
      expect(mockProvider.updatePositionTPSL).toHaveBeenCalledWith(params);
      expect(mockProvider.setUserFeeDiscount).toHaveBeenLastCalledWith(
        undefined,
      );
    });

    it('tracks analytics event when update succeeds', async () => {
      const params: UpdatePositionTPSLParams = {
        symbol: 'BTC',
        takeProfitPrice: '55000',
        stopLossPrice: '45000',
      };
      const mockResult: OrderResult = {
        success: true,
      };

      mockGetPositions.mockResolvedValue([mockPosition]);
      mockProvider.updatePositionTPSL.mockResolvedValue(mockResult);
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      await tradingService.updatePositionTPSL({
        provider: mockProvider,
        params,
        context: { ...mockContext, getPositions: mockGetPositions },
      });

      expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenCalledWith(
        PerpsAnalyticsEvent.RiskManagement,
        expect.objectContaining({
          status: 'executed',
        }),
      );
    });

    it('tracks analytics event when update fails', async () => {
      const params: UpdatePositionTPSLParams = {
        symbol: 'BTC',
        takeProfitPrice: '55000',
      };
      const mockResult: OrderResult = {
        success: false,
        error: 'Invalid price',
      };

      mockGetPositions.mockResolvedValue([mockPosition]);
      mockProvider.updatePositionTPSL.mockResolvedValue(mockResult);
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      await tradingService.updatePositionTPSL({
        provider: mockProvider,
        params,
        context: { ...mockContext, getPositions: mockGetPositions },
      });

      expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenCalledWith(
        PerpsAnalyticsEvent.RiskManagement,
        expect.objectContaining({
          status: 'failed',
        }),
      );
    });

    it('includes direction and size in analytics', async () => {
      const params: UpdatePositionTPSLParams = {
        symbol: 'BTC',
        stopLossPrice: '45000',
        trackingData: {
          direction: 'long',
          positionSize: 0.5,
          source: 'tp_sl_view',
        },
      };
      const mockResult: OrderResult = {
        success: true,
      };

      mockGetPositions.mockResolvedValue([mockPosition]);
      mockProvider.updatePositionTPSL.mockResolvedValue(mockResult);
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      await tradingService.updatePositionTPSL({
        provider: mockProvider,
        params,
        context: { ...mockContext, getPositions: mockGetPositions },
      });

      expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenCalledWith(
        PerpsAnalyticsEvent.RiskManagement,
        expect.objectContaining({
          direction: expect.any(String),
          position_size: expect.any(Number),
        }),
      );
    });

    it('includes environment_type when TP/SL trackingData sets it', async () => {
      const params: UpdatePositionTPSLParams = {
        symbol: 'BTC',
        stopLossPrice: '45000',
        trackingData: {
          direction: 'long',
          positionSize: 0.5,
          source: 'tp_sl_view',
          environmentType: 'fullscreen',
        },
      };
      mockGetPositions.mockResolvedValue([mockPosition]);
      mockProvider.updatePositionTPSL.mockResolvedValue({ success: true });
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      await tradingService.updatePositionTPSL({
        provider: mockProvider,
        params,
        context: { ...mockContext, getPositions: mockGetPositions },
      });

      const riskCalls = (
        mockDeps.metrics.trackPerpsEvent as Mock<
          (...args: [PerpsAnalyticsEvent, Record<string, unknown>]) => void
        >
      ).mock.calls.filter(
        (call) => call[0] === PerpsAnalyticsEvent.RiskManagement,
      );
      expect(riskCalls.length).toBeGreaterThan(0);
      for (const call of riskCalls) {
        expect(call[1]).toEqual(
          expect.objectContaining({ environment_type: 'fullscreen' }),
        );
      }
    });

    it('omits environment_type when TP/SL trackingData omits it', async () => {
      const params: UpdatePositionTPSLParams = {
        symbol: 'BTC',
        stopLossPrice: '45000',
        trackingData: {
          direction: 'long',
          positionSize: 0.5,
          source: 'tp_sl_view',
        },
      };
      mockGetPositions.mockResolvedValue([mockPosition]);
      mockProvider.updatePositionTPSL.mockResolvedValue({ success: true });
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      await tradingService.updatePositionTPSL({
        provider: mockProvider,
        params,
        context: { ...mockContext, getPositions: mockGetPositions },
      });

      const riskCalls = (
        mockDeps.metrics.trackPerpsEvent as Mock<
          (...args: [PerpsAnalyticsEvent, Record<string, unknown>]) => void
        >
      ).mock.calls.filter(
        (call) => call[0] === PerpsAnalyticsEvent.RiskManagement,
      );
      expect(riskCalls.length).toBeGreaterThan(0);
      for (const call of riskCalls) {
        expect(call[1]).not.toHaveProperty('environment_type');
      }
    });

    it('clears fee discount when update throws exception', async () => {
      const params: UpdatePositionTPSLParams = {
        symbol: 'BTC',
        takeProfitPrice: '55000',
      };

      mockGetPositions.mockResolvedValue([mockPosition]);
      mockProvider.updatePositionTPSL.mockRejectedValue(
        new Error('Update failed'),
      );
      const contextWithRewards = createContextWithRewards();
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        6500,
      );

      await expect(
        tradingService.updatePositionTPSL({
          provider: mockProvider,
          params,
          context: { ...contextWithRewards, getPositions: mockGetPositions },
        }),
      ).rejects.toThrow('Update failed');

      expect(mockProvider.setUserFeeDiscount).toHaveBeenCalledWith(6500);
      expect(mockProvider.setUserFeeDiscount).toHaveBeenLastCalledWith(
        undefined,
      );
    });

    it('logs error with message and context when provider throws', async () => {
      const params: UpdatePositionTPSLParams = {
        symbol: 'BTC',
        takeProfitPrice: '55000',
        stopLossPrice: '45000',
      };

      mockGetPositions.mockResolvedValue([mockPosition]);
      mockProvider.updatePositionTPSL.mockRejectedValue(
        new Error('TPSL provider failure'),
      );
      mockRewardsIntegrationService.calculateUserFeeDiscount.mockResolvedValue(
        undefined,
      );

      await expect(
        tradingService.updatePositionTPSL({
          provider: mockProvider,
          params,
          context: { ...mockContext, getPositions: mockGetPositions },
        }),
      ).rejects.toThrow('TPSL provider failure');

      expect(mockDeps.logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'TPSL provider failure' }),
        expect.objectContaining({
          tags: expect.objectContaining({
            operation: 'position_management',
            action: 'position_tpsl_update',
          }),
          context: {
            name: 'TradingService',
            data: expect.objectContaining({
              method: 'updatePositionTPSL',
              symbol: 'BTC',
            }),
          },
        }),
      );
    });
  });

  describe('replacePositionTPSLLeg', () => {
    const legPosition: Position = {
      symbol: 'BTC',
      size: '0.5',
      entryPrice: '50000',
      liquidationPrice: '45000',
      leverage: { type: 'cross', value: 10 },
      marginUsed: '2500',
      maxLeverage: 20,
      positionValue: '25000',
      returnOnEquity: '0.2',
      unrealizedPnl: '5000',
      cumulativeFunding: { allTime: '0', sinceOpen: '0', sinceChange: '0' },
      takeProfitCount: 1,
      stopLossCount: 1,
    };

    it.each([
      {
        leg: 'tp' as const,
        triggerPrice: '60000',
        action: PERPS_EVENT_VALUE.ACTION.TP,
        priceProperty: { take_profit_price: 60000 },
      },
      {
        leg: 'sl' as const,
        triggerPrice: '45000',
        action: PERPS_EVENT_VALUE.ACTION.SL,
        priceProperty: { stop_loss_price: 45000 },
      },
    ])(
      'replaces the $leg leg, records state and reports only that leg',
      async ({ leg, triggerPrice, action, priceProperty }) => {
        const replacePositionTPSLLeg = vi
          .fn()
          .mockResolvedValue({ success: true });
        mockProvider.replacePositionTPSLLeg = replacePositionTPSLLeg;
        mockGetPositions.mockResolvedValue([legPosition]);
        const params = { symbol: 'BTC', leg, triggerPrice, limitPrice: '1' };

        const result = await tradingService.replacePositionTPSLLeg({
          provider: mockProvider,
          params,
          context: { ...mockContext, getPositions: mockGetPositions },
        });

        expect(result).toStrictEqual({ success: true });
        expect(replacePositionTPSLLeg).toHaveBeenCalledWith(params);
        expect(mockProvider.updatePositionTPSL).not.toHaveBeenCalled();
        expect(mockContext.stateManager?.update).toHaveBeenCalled();
        expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenLastCalledWith(
          PerpsAnalyticsEvent.RiskManagement,
          expect.objectContaining({
            status: 'executed',
            asset: 'BTC',
            has_take_profit: leg === 'tp',
            has_stop_loss: leg === 'sl',
            action,
            ...priceProperty,
          }),
        );
      },
    );

    it('stamps the live position margin type on the risk events, since no position is forwarded', async () => {
      mockProvider.replacePositionTPSLLeg = vi
        .fn()
        .mockResolvedValue({ success: true });
      mockGetPositions.mockResolvedValue([legPosition]);

      await tradingService.replacePositionTPSLLeg({
        provider: mockProvider,
        params: { symbol: 'BTC', leg: 'tp', triggerPrice: '60000' },
        context: { ...mockContext, getPositions: mockGetPositions },
      });

      const riskEvents = (
        mockDeps.metrics.trackPerpsEvent as Mock
      ).mock.calls.filter(
        ([event]) => event === PerpsAnalyticsEvent.RiskManagement,
      );
      expect(riskEvents.map(([, props]) => props.margin_type)).toStrictEqual([
        'cross',
        'cross',
      ]);
    });

    it('prices the fee from the replaced trigger over the whole position', async () => {
      mockProvider.replacePositionTPSLLeg = vi
        .fn()
        .mockResolvedValue({ success: true });
      mockGetPositions.mockResolvedValue([legPosition]);

      await tradingService.replacePositionTPSLLeg({
        provider: mockProvider,
        params: { symbol: 'BTC', leg: 'tp', triggerPrice: '60000' },
        context: { ...mockContext, getPositions: mockGetPositions },
      });

      // 0.5 BTC at the 60000 trigger.
      expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledWith(
        30000,
        hyperliquidMainnetScope,
        0,
      );
    });

    it('prices a limit leg at its fill price, not its trigger', async () => {
      mockProvider.replacePositionTPSLLeg = vi
        .fn()
        .mockResolvedValue({ success: true });
      mockGetPositions.mockResolvedValue([legPosition]);

      await tradingService.replacePositionTPSLLeg({
        provider: mockProvider,
        params: {
          symbol: 'BTC',
          leg: 'tp',
          triggerPrice: '60000',
          limitPrice: '62000',
        },
        context: { ...mockContext, getPositions: mockGetPositions },
      });

      // 0.5 BTC fills at 62000: 31000, past a 30000 allowance that the
      // trigger alone would fully cover.
      expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledWith(
        31000,
        hyperliquidMainnetScope,
        0,
      );
    });

    it('rejects with the typed unsupported error when the provider cannot replace a leg', async () => {
      mockProvider.replacePositionTPSLLeg = undefined;
      mockGetPositions.mockResolvedValue([legPosition]);

      await expect(
        tradingService.replacePositionTPSLLeg({
          provider: mockProvider,
          params: { symbol: 'BTC', leg: 'sl', triggerPrice: '45000' },
          context: { ...mockContext, getPositions: mockGetPositions },
        }),
      ).rejects.toMatchObject({
        errorCode: PERPS_ERROR_CODES.TPSL_LEG_REPLACE_UNSUPPORTED,
      });

      expect(mockProvider.updatePositionTPSL).not.toHaveBeenCalled();
      expect(mockDeps.logger.error).toHaveBeenCalledWith(
        expect.objectContaining({
          message: PERPS_ERROR_CODES.TPSL_LEG_REPLACE_UNSUPPORTED,
        }),
        expect.objectContaining({
          context: expect.objectContaining({
            data: expect.objectContaining({
              method: 'replacePositionTPSLLeg',
            }),
          }),
        }),
      );
      expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenLastCalledWith(
        PerpsAnalyticsEvent.RiskManagement,
        expect.objectContaining({ status: 'failed', has_stop_loss: true }),
      );
    });
  });

  describe('updateMargin', () => {
    it('updates margin successfully when adding margin', async () => {
      const mockResult = { success: true };
      mockProvider.updateMargin = vi.fn().mockResolvedValue(mockResult);

      const result = await tradingService.updateMargin({
        provider: mockProvider,
        symbol: 'BTC',
        amount: '100',
        context: mockContext,
      });

      expect(result).toEqual(mockResult);
      expect(mockProvider.updateMargin).toHaveBeenCalledWith({
        symbol: 'BTC',
        amount: '100',
      });
    });

    it('updates margin successfully when removing margin', async () => {
      const mockResult = { success: true };
      mockProvider.updateMargin = vi.fn().mockResolvedValue(mockResult);

      const result = await tradingService.updateMargin({
        provider: mockProvider,
        symbol: 'BTC',
        amount: '-50',
        context: mockContext,
      });

      expect(result).toEqual(mockResult);
      expect(mockProvider.updateMargin).toHaveBeenCalledWith({
        symbol: 'BTC',
        amount: '-50',
      });
    });

    it('throws error when provider does not support margin adjustment', async () => {
      mockProvider.updateMargin = undefined as never;

      await expect(
        tradingService.updateMargin({
          provider: mockProvider,
          symbol: 'BTC',
          amount: '100',
          context: mockContext,
        }),
      ).rejects.toThrow('Provider does not support margin adjustment');
    });

    it('returns error when margin update fails', async () => {
      const mockResult = { success: false, error: 'Insufficient balance' };
      mockProvider.updateMargin = vi.fn().mockResolvedValue(mockResult);

      const result = await tradingService.updateMargin({
        provider: mockProvider,
        symbol: 'BTC',
        amount: '100',
        context: mockContext,
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe('Insufficient balance');
    });

    it('tracks analytics on success', async () => {
      const mockResult = { success: true };
      mockProvider.updateMargin = vi.fn().mockResolvedValue(mockResult);

      await tradingService.updateMargin({
        provider: mockProvider,
        symbol: 'BTC',
        amount: '100',
        context: mockContext,
      });

      expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenCalledWith(
        PerpsAnalyticsEvent.RiskManagement,
        expect.objectContaining({
          status: 'executed',
        }),
      );
    });

    it('tracks analytics on failure with error message', async () => {
      mockProvider.updateMargin = vi
        .fn()
        .mockRejectedValue(new Error('Network error'));

      await expect(
        tradingService.updateMargin({
          provider: mockProvider,
          symbol: 'BTC',
          amount: '100',
          context: mockContext,
        }),
      ).rejects.toThrow('Network error');

      expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenCalledWith(
        PerpsAnalyticsEvent.RiskManagement,
        expect.objectContaining({
          status: 'failed',
        }),
      );
    });

    it('emits a failed Risk Management event on a non-throwing { success: false } result', async () => {
      const mockResult = { success: false, error: 'Insufficient balance' };
      mockProvider.updateMargin = vi.fn().mockResolvedValue(mockResult);

      const result = await tradingService.updateMargin({
        provider: mockProvider,
        symbol: 'BTC',
        amount: '100',
        context: mockContext,
      });

      expect(result.success).toBe(false);

      const riskCalls = (
        mockDeps.metrics.trackPerpsEvent as Mock
      ).mock.calls.filter(
        ([event]) => event === PerpsAnalyticsEvent.RiskManagement,
      );
      // Exactly one terminal Risk Management event, and it is the failure with
      // the error message carried from the provider result.
      expect(riskCalls).toHaveLength(1);
      expect(riskCalls[0][1]).toEqual(
        expect.objectContaining({
          status: 'failed',
          asset: 'BTC',
          action: 'add_margin',
          error_message: 'Insufficient balance',
        }),
      );
    });

    it('emits the failed Risk Management event exactly once on a thrown error', async () => {
      mockProvider.updateMargin = vi
        .fn()
        .mockRejectedValue(new Error('Network error'));

      await expect(
        tradingService.updateMargin({
          provider: mockProvider,
          symbol: 'BTC',
          amount: '100',
          context: mockContext,
        }),
      ).rejects.toThrow('Network error');

      const riskCalls = (
        mockDeps.metrics.trackPerpsEvent as Mock
      ).mock.calls.filter(
        ([event]) => event === PerpsAnalyticsEvent.RiskManagement,
      );
      expect(riskCalls).toHaveLength(1);
      expect(riskCalls[0][1]).toEqual(
        expect.objectContaining({ status: 'failed' }),
      );
    });

    it('emits the exact Risk Management payload on success, failure and throw', async () => {
      mockProvider.updateMargin = vi
        .fn()
        .mockResolvedValueOnce({ success: true })
        .mockResolvedValueOnce({
          success: false,
          error: 'Insufficient balance',
        })
        .mockRejectedValueOnce(new Error('Network error'));

      await tradingService.updateMargin({
        provider: mockProvider,
        symbol: 'BTC',
        amount: '-25.5',
        context: mockContext,
      });
      await tradingService.updateMargin({
        provider: mockProvider,
        symbol: 'ETH',
        amount: '100',
        context: mockContext,
      });
      await expect(
        tradingService.updateMargin({
          provider: mockProvider,
          symbol: 'SOL',
          amount: '7',
          context: mockContext,
        }),
      ).rejects.toThrow('Network error');

      const riskPayloads = (mockDeps.metrics.trackPerpsEvent as Mock).mock.calls
        .filter(([event]) => event === PerpsAnalyticsEvent.RiskManagement)
        .map(([, properties]) => properties);
      expect(riskPayloads).toStrictEqual([
        {
          status: 'executed',
          asset: 'BTC',
          margin_type: 'isolated',
          action: 'remove_margin',
          margin_used: 25.5,
          completion_duration: expect.any(Number),
        },
        {
          status: 'failed',
          asset: 'ETH',
          margin_type: 'isolated',
          action: 'add_margin',
          margin_used: 100,
          completion_duration: expect.any(Number),
          error_message: 'Insufficient balance',
        },
        {
          status: 'failed',
          asset: 'SOL',
          margin_type: 'isolated',
          action: 'add_margin',
          margin_used: 7,
          completion_duration: expect.any(Number),
          error_message: 'Network error',
        },
      ]);
    });

    it('emits the Risk Management event exactly once on success', async () => {
      const mockResult = { success: true };
      mockProvider.updateMargin = vi.fn().mockResolvedValue(mockResult);

      await tradingService.updateMargin({
        provider: mockProvider,
        symbol: 'BTC',
        amount: '100',
        context: mockContext,
      });

      const riskCalls = (
        mockDeps.metrics.trackPerpsEvent as Mock
      ).mock.calls.filter(
        ([event]) => event === PerpsAnalyticsEvent.RiskManagement,
      );
      expect(riskCalls).toHaveLength(1);
      expect(riskCalls[0][1]).toEqual(
        expect.objectContaining({ status: 'executed' }),
      );
    });

    it('updates state on success', async () => {
      const mockResult = { success: true };
      mockProvider.updateMargin = vi.fn().mockResolvedValue(mockResult);

      await tradingService.updateMargin({
        provider: mockProvider,
        symbol: 'BTC',
        amount: '100',
        context: mockContext,
      });

      expect(mockContext.stateManager?.update).toHaveBeenCalled();
    });

    it('creates trace for margin update', async () => {
      const mockResult = { success: true };
      mockProvider.updateMargin = vi.fn().mockResolvedValue(mockResult);

      await tradingService.updateMargin({
        provider: mockProvider,
        symbol: 'BTC',
        amount: '100',
        context: mockContext,
      });

      expect(mockDeps.tracer.trace).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Perps Update Margin',
          id: 'mock-trace-id',
        }),
      );
      expect(mockDeps.tracer.endTrace).toHaveBeenCalled();
    });
  });

  describe('flipPosition', () => {
    const mockPosition: Position = {
      symbol: 'BTC',
      size: '0.5',
      entryPrice: '50000',
      liquidationPrice: '45000',
      leverage: { type: 'cross', value: 10 },
      marginUsed: '2500',
      maxLeverage: 20,
      positionValue: '25000',
      returnOnEquity: '0.2',
      unrealizedPnl: '5000',
      cumulativeFunding: { allTime: '0', sinceOpen: '0', sinceChange: '0' },
      takeProfitCount: 0,
      stopLossCount: 0,
    };

    it('preserves the subscription source for flip orders', async () => {
      const resolution: PerpsFeeResolution = {
        feeBips: 0,
        discountBips: 10000,
        source: 'subscription',
        subscription: { eligible: true, reason: 'eligible' },
      };
      mockProvider.setUserFeeResolution = vi.fn();
      mockRewardsIntegrationService.resolveFee.mockResolvedValue(resolution);
      mockProvider.placeOrder.mockResolvedValue({ success: true });

      await tradingService.flipPosition({
        provider: mockProvider,
        position: mockPosition,
        context: mockContext,
      });

      expect(mockProvider.setUserFeeResolution).toHaveBeenCalledWith(
        resolution,
      );
      expect(mockProvider.setUserFeeResolution).toHaveBeenLastCalledWith(
        undefined,
      );
    });

    it('signs the flip at the saved max slippage', async () => {
      mockProvider.placeOrder.mockResolvedValue({ success: true });

      await tradingService.flipPosition({
        provider: mockProvider,
        position: mockPosition,
        maxSlippageBps: 100,
        context: mockContext,
      });

      expect(mockProvider.placeOrder).toHaveBeenCalledWith(
        expect.objectContaining({ maxSlippageBps: 100 }),
      );
    });

    it('uses Core’s 300 bps default for a Lighter flip when none is saved', async () => {
      mockProvider.placeOrder.mockResolvedValue({ success: true });

      await tradingService.flipPosition({
        provider: mockProvider,
        position: { ...mockPosition, providerId: 'lighter' },
        context: mockContext,
      });

      expect(mockProvider.placeOrder).toHaveBeenCalledWith(
        expect.objectContaining({ providerId: 'lighter', maxSlippageBps: 300 }),
      );
    });

    it('omits unknown leverage from flip position analytics', async () => {
      mockProvider.placeOrder.mockResolvedValue({ success: true });

      await tradingService.flipPosition({
        provider: mockProvider,
        position: { ...mockPosition, leverage: { type: 'cross' } },
        context: mockContext,
      });

      const flipEvents = vi
        .mocked(mockDeps.metrics.trackPerpsEvent)
        .mock.calls.filter(
          ([event]) => event === PerpsAnalyticsEvent.TradeTransaction,
        );
      expect(flipEvents).toHaveLength(2);
      for (const [, properties] of flipEvents) {
        expect(properties).not.toHaveProperty('leverage');
      }
    });

    it('places order with 2x position size to flip position', async () => {
      const mockResult: OrderResult = {
        success: true,
        orderId: 'flip-123',
        filledSize: '1.0',
        averagePrice: '50000',
      };
      mockProvider.placeOrder.mockResolvedValue(mockResult);

      await tradingService.flipPosition({
        provider: mockProvider,
        position: mockPosition,
        context: mockContext,
      });

      // Verify order placed with 2x position size (0.5 * 2 = 1.0)
      expect(mockProvider.placeOrder).toHaveBeenCalledWith(
        expect.objectContaining({
          symbol: 'BTC',
          size: '1',
        }),
      );
    });

    it('flips long position to short (isBuy=false)', async () => {
      const mockResult: OrderResult = { success: true, orderId: 'flip-123' };
      mockProvider.placeOrder.mockResolvedValue(mockResult);

      // Long position (positive size)
      await tradingService.flipPosition({
        provider: mockProvider,
        position: { ...mockPosition, size: '0.5' },
        context: mockContext,
      });

      expect(mockProvider.placeOrder).toHaveBeenCalledWith(
        expect.objectContaining({
          isBuy: false,
        }),
      );
    });

    it('flips short position to long (isBuy=true)', async () => {
      const mockResult: OrderResult = { success: true, orderId: 'flip-123' };
      mockProvider.placeOrder.mockResolvedValue(mockResult);

      // Short position (negative size)
      await tradingService.flipPosition({
        provider: mockProvider,
        position: { ...mockPosition, size: '-0.5' },
        context: mockContext,
      });

      expect(mockProvider.placeOrder).toHaveBeenCalledWith(
        expect.objectContaining({
          isBuy: true,
        }),
      );
    });

    it('does not pass entry price as currentPrice to the provider', async () => {
      mockProvider.placeOrder.mockResolvedValue({
        success: true,
        orderId: 'flip-balance-fixed',
        filledSize: '1.0',
        averagePrice: '50000',
      });

      const result = await tradingService.flipPosition({
        provider: mockProvider,
        position: mockPosition,
        context: mockContext,
      });

      expect(result.success).toBe(true);
      expect(mockProvider.placeOrder).toHaveBeenCalledWith({
        symbol: 'BTC',
        isBuy: false,
        size: '1',
        orderType: 'market',
        leverage: 10,
        maxSlippageBps: 300,
        deferProviderErrorReport: true,
      });
      expect(mockProvider.placeOrder).not.toHaveBeenCalledWith(
        expect.objectContaining({
          currentPrice: expect.any(Number),
        }),
      );
    });

    it('logs the provider-attached cause of a normalized flip failure', async () => {
      const venueError = new Error('Unexpected flip rejection: venue detail');
      const normalizedError = new PerpsControllerError(
        PERPS_ERROR_CODES.UNKNOWN_ERROR,
        PERPS_ERROR_CODES.UNKNOWN_ERROR,
        { code: PERPS_ERROR_CODES.UNKNOWN_ERROR, provider: 'hyperliquid' },
        { cause: venueError },
      );
      const providerResult = attachProviderErrorCause(
        {
          success: false,
          error: normalizedError.message,
          errorCode: normalizedError.errorCode,
          errorDetails: normalizedError.errorDetails,
        },
        normalizedError,
      );
      mockProvider.placeOrder.mockResolvedValue(providerResult);

      const result = await tradingService.flipPosition({
        provider: mockProvider,
        position: mockPosition,
        context: mockContext,
      });

      expect(result).toBe(providerResult);
      expect(mockDeps.logger.error).toHaveBeenCalledTimes(1);
      const [loggedError, loggedOptions] = (mockDeps.logger.error as Mock).mock
        .calls[0];
      expect(loggedError).toBe(normalizedError);
      expect(loggedError.cause).toBe(venueError);
      expect(loggedOptions.context.data).toMatchObject({
        method: 'flipPosition',
        symbol: 'BTC',
        providerError: PERPS_ERROR_CODES.UNKNOWN_ERROR,
      });
      expect(JSON.stringify(result)).not.toContain(venueError.message);
      expect(JSON.stringify(loggedOptions)).not.toContain(venueError.message);
      expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenCalledWith(
        PerpsAnalyticsEvent.TradeTransaction,
        expect.objectContaining({
          status: 'failed',
          error_message: PERPS_ERROR_CODES.UNKNOWN_ERROR,
        }),
      );
    });

    it('returns error when order placement fails', async () => {
      const mockResult: OrderResult = {
        success: false,
        error: 'Order rejected',
      };
      mockProvider.placeOrder.mockResolvedValue(mockResult);

      const result = await tradingService.flipPosition({
        provider: mockProvider,
        position: mockPosition,
        context: mockContext,
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe('Order rejected');
      expect(mockDeps.logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'Order rejected' }),
        expect.objectContaining({
          tags: expect.objectContaining({
            feature: 'perps',
            operation: 'position_management',
            action: 'flip_position',
          }),
          context: {
            name: 'TradingService',
            data: expect.objectContaining({
              method: 'flipPosition',
              symbol: 'BTC',
              providerError: 'Order rejected',
            }),
          },
        }),
      );
    });

    it.each([
      PERPS_ERROR_CODES.KEYRING_LOCKED,
      PERPS_ERROR_CODES.EXCHANGE_ACCOUNT_NOT_FOUND,
    ])('does not log a resolved flip failure for %s', async (errorCode) => {
      mockProvider.placeOrder.mockResolvedValue({
        success: false,
        error: errorCode,
      });

      const result = await tradingService.flipPosition({
        provider: mockProvider,
        position: mockPosition,
        context: mockContext,
      });

      expect(result).toStrictEqual({
        success: false,
        error: errorCode,
      });
      expect(mockDeps.logger.error).not.toHaveBeenCalled();
      expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenCalledWith(
        PerpsAnalyticsEvent.TradeTransaction,
        expect.objectContaining({
          status: 'failed',
          error_message: errorCode,
        }),
      );
    });

    it('tracks analytics on success', async () => {
      const mockResult: OrderResult = {
        success: true,
        orderId: 'flip-123',
        averagePrice: '60000',
      };
      mockProvider.placeOrder.mockResolvedValue(mockResult);

      await tradingService.flipPosition({
        provider: mockProvider,
        position: mockPosition,
        context: mockContext,
      });

      expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenCalledWith(
        PerpsAnalyticsEvent.TradeTransaction,
        expect.objectContaining({
          status: 'executed',
          order_value: 30000,
        }),
      );
    });

    it('tracks analytics on failure', async () => {
      mockProvider.placeOrder.mockRejectedValue(new Error('Network error'));

      await expect(
        tradingService.flipPosition({
          provider: mockProvider,
          position: mockPosition,
          context: mockContext,
        }),
      ).rejects.toThrow('Network error');

      expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenCalledWith(
        PerpsAnalyticsEvent.TradeTransaction,
        expect.objectContaining({
          status: 'failed',
        }),
      );
    });

    it('propagates attribution properties on failure', async () => {
      mockProvider.placeOrder.mockRejectedValue(new Error('Network error'));

      await expect(
        tradingService.flipPosition({
          provider: mockProvider,
          position: mockPosition,
          trackingData: {
            totalFee: 1,
            marketPrice: 50000,
            entryPoint: 'position_view',
            discoverySource: 'banner',
            hlFeeRate: 0.00045,
          },
          context: mockContext,
        }),
      ).rejects.toThrow('Network error');

      expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenCalledWith(
        PerpsAnalyticsEvent.TradeTransaction,
        expect.objectContaining({
          status: 'failed',
          entry_point: 'position_view',
          discovery_source: 'banner',
          hl_fee_rate: 0.00045,
        }),
      );
    });

    it('updates state on success', async () => {
      const mockResult: OrderResult = { success: true, orderId: 'flip-123' };
      mockProvider.placeOrder.mockResolvedValue(mockResult);

      await tradingService.flipPosition({
        provider: mockProvider,
        position: mockPosition,
        context: mockContext,
      });

      expect(mockContext.stateManager?.update).toHaveBeenCalled();
    });

    it('creates trace for flip position', async () => {
      const mockResult: OrderResult = { success: true, orderId: 'flip-123' };
      mockProvider.placeOrder.mockResolvedValue(mockResult);

      await tradingService.flipPosition({
        provider: mockProvider,
        position: mockPosition,
        context: mockContext,
      });

      expect(mockDeps.tracer.trace).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Perps Flip Position',
          id: 'mock-trace-id',
        }),
      );
      expect(mockDeps.tracer.endTrace).toHaveBeenCalled();
    });

    it('uses correct order params including leverage', async () => {
      const mockResult: OrderResult = { success: true, orderId: 'flip-123' };
      mockProvider.placeOrder.mockResolvedValue(mockResult);

      await tradingService.flipPosition({
        provider: mockProvider,
        position: mockPosition,
        context: mockContext,
      });

      expect(mockProvider.placeOrder).toHaveBeenCalledWith({
        symbol: 'BTC',
        isBuy: false,
        size: '1',
        orderType: 'market',
        leverage: 10,
        maxSlippageBps: 300,
        deferProviderErrorReport: true,
      });
    });

    it('places the flip on the same provider the fee grant is scoped to', async () => {
      // Aggregated writes fall back to the default provider when placeOrder
      // omits providerId. The grant is already scoped to the position venue,
      // so a non-default flip must carry that same route.
      mockProvider.getWriteProviderId = vi.fn(
        (providerId?: string) => providerId ?? 'hyperliquid',
      ) as never;
      mockProvider.placeOrder.mockResolvedValue({ success: true });

      await tradingService.flipPosition({
        provider: mockProvider,
        position: { ...mockPosition, providerId: 'lighter' },
        context: mockContext,
      });

      expect(mockRewardsIntegrationService.resolveFee).toHaveBeenCalledWith(
        50000,
        { providerId: 'lighter', isTestnet: false },
        0,
      );
      expect(mockProvider.placeOrder).toHaveBeenCalledWith(
        expect.objectContaining({
          symbol: 'BTC',
          isBuy: false,
          size: '1',
          orderType: 'market',
          leverage: 10,
          providerId: 'lighter',
          deferProviderErrorReport: true,
        }),
      );
    });
  });

  describe('consolidated analytics pipeline', () => {
    const mockClosePosition: Position = {
      symbol: 'BTC',
      size: '0.5',
      entryPrice: '50000',
      liquidationPrice: '45000',
      leverage: { type: 'cross', value: 10 },
      marginUsed: '2500',
      maxLeverage: 20,
      positionValue: '25000',
      returnOnEquity: '0.2',
      unrealizedPnl: '5000',
      cumulativeFunding: { allTime: '0', sinceOpen: '0', sinceChange: '0' },
      takeProfitCount: 0,
      stopLossCount: 0,
    };

    const findCall = (event: PerpsAnalyticsEvent, status: string) =>
      (mockDeps.metrics.trackPerpsEvent as Mock).mock.calls.find(
        ([calledEvent, props]) =>
          calledEvent === event && props.status === status,
      );

    describe('status=submitted before provider round-trip', () => {
      it('emits a submitted trade event before placeOrder', async () => {
        mockProvider.placeOrder.mockResolvedValue({
          success: true,
          orderId: 'order-1',
        });

        await tradingService.placeOrder({
          provider: mockProvider,
          params: {
            symbol: 'BTC',
            isBuy: true,
            size: '0.1',
            orderType: 'stop_market',
            reduceOnly: true,
          },
          context: mockContext,
          reportOrderToDataLake: mockReportOrderToDataLake,
        });

        expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenCalledWith(
          PerpsAnalyticsEvent.TradeTransaction,
          expect.objectContaining({
            status: 'submitted',
            asset: 'BTC',
            order_type: 'stop_market',
            reduce_only: true,
          }),
        );
        expect(
          findCall(PerpsAnalyticsEvent.TradeTransaction, 'executed')?.[1],
        ).toEqual(
          expect.objectContaining({
            order_type: 'stop_market',
            reduce_only: true,
          }),
        );
      });

      it('emits a submitted close event before closePosition', async () => {
        mockGetPositions.mockResolvedValue([mockClosePosition]);
        mockProvider.closePosition.mockResolvedValue({
          success: true,
          orderId: 'close-1',
        });

        await tradingService.closePosition({
          provider: mockProvider,
          params: { symbol: 'BTC' },
          context: { ...mockContext, getPositions: mockGetPositions },
          reportOrderToDataLake: mockReportOrderToDataLake,
        });

        expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenCalledWith(
          PerpsAnalyticsEvent.PositionCloseTransaction,
          expect.objectContaining({ status: 'submitted', asset: 'BTC' }),
        );
      });

      it('emits a submitted cancel event before cancelOrder', async () => {
        mockProvider.cancelOrder.mockResolvedValue({ success: true });

        await tradingService.cancelOrder({
          provider: mockProvider,
          params: { symbol: 'BTC', orderId: 'order-1' },
          context: mockContext,
        });

        expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenCalledWith(
          PerpsAnalyticsEvent.OrderCancelTransaction,
          expect.objectContaining({ status: 'submitted', asset: 'BTC' }),
        );
      });

      it('emits a submitted risk-management event before updatePositionTPSL', async () => {
        mockProvider.updatePositionTPSL.mockResolvedValue({ success: true });

        await tradingService.updatePositionTPSL({
          provider: mockProvider,
          params: {
            symbol: 'BTC',
            takeProfitPrice: '60000',
            trackingData: {
              direction: 'long',
              source: 'tp_sl_view',
              positionSize: 0.5,
            },
          },
          context: mockContext,
        });

        expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenCalledWith(
          PerpsAnalyticsEvent.RiskManagement,
          expect.objectContaining({ status: 'submitted', asset: 'BTC' }),
        );
      });

      it('emits a submitted trade event before flipPosition', async () => {
        mockProvider.placeOrder.mockResolvedValue({
          success: true,
          orderId: 'flip-1',
        });

        await tradingService.flipPosition({
          provider: mockProvider,
          position: mockClosePosition,
          context: mockContext,
        });

        expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenCalledWith(
          PerpsAnalyticsEvent.TradeTransaction,
          expect.objectContaining({
            status: 'submitted',
            asset: 'BTC',
            order_type: 'market',
            reduce_only: false,
          }),
        );
      });

      it('emits a terminal failed event when the flip is rejected without throwing', async () => {
        mockProvider.placeOrder.mockResolvedValue({
          success: false,
          error: 'insufficient margin',
        });

        await tradingService.flipPosition({
          provider: mockProvider,
          position: mockClosePosition,
          context: mockContext,
        });

        expect(
          findCall(PerpsAnalyticsEvent.TradeTransaction, 'failed')?.[1],
        ).toEqual(
          expect.objectContaining({
            status: 'failed',
            asset: 'BTC',
            error_message: 'insufficient margin',
            reduce_only: false,
          }),
        );
        expect(mockDeps.logger.error).toHaveBeenCalledWith(
          expect.objectContaining({ message: 'insufficient margin' }),
          expect.objectContaining({
            tags: expect.objectContaining({
              feature: 'perps',
              operation: 'position_management',
              action: 'flip_position',
            }),
            context: {
              name: 'TradingService',
              data: expect.objectContaining({
                method: 'flipPosition',
                symbol: 'BTC',
              }),
            },
          }),
        );
      });
    });

    it('emits a terminal close event when no local position is found', async () => {
      mockGetPositions.mockResolvedValue([]);
      mockProvider.closePosition.mockResolvedValue({
        success: true,
        orderId: 'close-1',
      });

      await tradingService.closePosition({
        provider: mockProvider,
        params: { symbol: 'BTC' },
        context: { ...mockContext, getPositions: mockGetPositions },
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      // Submitted event still fires, and a matching terminal event is emitted
      // even though no local position metrics are available.
      expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenCalledWith(
        PerpsAnalyticsEvent.PositionCloseTransaction,
        expect.objectContaining({ status: 'submitted', asset: 'BTC' }),
      );
      expect(
        findCall(PerpsAnalyticsEvent.PositionCloseTransaction, 'executed')?.[1],
      ).toEqual(expect.objectContaining({ asset: 'BTC', status: 'executed' }));
    });

    it('populates metamask_fee on flip success from trackingData', async () => {
      mockProvider.placeOrder.mockResolvedValue({
        success: true,
        orderId: 'flip-1',
        averagePrice: '50000',
      });

      await tradingService.flipPosition({
        provider: mockProvider,
        position: mockClosePosition,
        trackingData: { totalFee: 1, marketPrice: 50000, metamaskFee: 2.5 },
        context: mockContext,
      });

      expect(
        findCall(PerpsAnalyticsEvent.TradeTransaction, 'executed')?.[1],
      ).toEqual(expect.objectContaining({ metamask_fee: 2.5 }));
    });

    it('adds effective leverage (positionUSD / marginUSD, 1 dp) to the close event properties', async () => {
      // positionValue / marginUsed = 25000 / 2727 = 9.167… -> 9.2, which is the
      // effective leverage rather than the configured leverage.value of 10.
      mockGetPositions.mockResolvedValue([
        { ...mockClosePosition, positionValue: '25000', marginUsed: '2727' },
      ]);
      mockProvider.closePosition.mockResolvedValue({
        success: true,
        orderId: 'close-1',
        filledSize: '0.5',
        averagePrice: '55000',
      });

      await tradingService.closePosition({
        provider: mockProvider,
        params: { symbol: 'BTC' },
        context: { ...mockContext, getPositions: mockGetPositions },
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      expect(
        findCall(PerpsAnalyticsEvent.PositionCloseTransaction, 'executed')?.[1],
      ).toEqual(expect.objectContaining({ leverage: 9.2 }));
    });

    it('populates effective leverage even when configured leverage is missing (TP/SL close)', async () => {
      // TP/SL closes may carry no configured leverage.value; the effective
      // leverage is still derived from positionValue / marginUsed = 20000 / 4000 = 5.
      mockGetPositions.mockResolvedValue([
        {
          ...mockClosePosition,
          positionValue: '20000',
          marginUsed: '4000',
          leverage: undefined as unknown as Position['leverage'],
        },
      ]);
      mockProvider.closePosition.mockResolvedValue({
        success: true,
        orderId: 'close-2',
        filledSize: '0.5',
        averagePrice: '55000',
      });

      await tradingService.closePosition({
        provider: mockProvider,
        params: { symbol: 'BTC' },
        context: { ...mockContext, getPositions: mockGetPositions },
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      expect(
        findCall(PerpsAnalyticsEvent.PositionCloseTransaction, 'executed')?.[1],
      ).toEqual(expect.objectContaining({ leverage: 5 }));
    });

    it('omits leverage (never NaN) when marginUsed is zero or non-finite', async () => {
      // Guard against divide-by-zero / NaN: marginUsed '0' must not produce a
      // leverage property at all (rather than Infinity / NaN).
      mockGetPositions.mockResolvedValue([
        { ...mockClosePosition, positionValue: '25000', marginUsed: '0' },
      ]);
      mockProvider.closePosition.mockResolvedValue({
        success: true,
        orderId: 'close-3',
        filledSize: '0.5',
        averagePrice: '55000',
      });

      await tradingService.closePosition({
        provider: mockProvider,
        params: { symbol: 'BTC' },
        context: { ...mockContext, getPositions: mockGetPositions },
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      const closeProps = findCall(
        PerpsAnalyticsEvent.PositionCloseTransaction,
        'executed',
      )?.[1];
      expect(closeProps).not.toHaveProperty('leverage');
      expect(closeProps?.leverage).toBeUndefined();
    });

    describe('hl_fee_rate on trade + close', () => {
      it('includes hl_fee_rate when present in trackingData', async () => {
        mockProvider.placeOrder.mockResolvedValue({
          success: true,
          orderId: 'order-1',
          filledSize: '0.1',
          averagePrice: '50000',
        });

        await tradingService.placeOrder({
          provider: mockProvider,
          params: {
            symbol: 'BTC',
            isBuy: true,
            size: '0.1',
            orderType: 'market',
            trackingData: {
              totalFee: 1,
              marketPrice: 50000,
              hlFeeRate: 0.00045,
            },
          },
          context: mockContext,
          reportOrderToDataLake: mockReportOrderToDataLake,
        });

        expect(
          findCall(PerpsAnalyticsEvent.TradeTransaction, 'executed')?.[1],
        ).toEqual(expect.objectContaining({ hl_fee_rate: 0.00045 }));
      });

      it('omits hl_fee_rate when unavailable', async () => {
        mockProvider.placeOrder.mockResolvedValue({
          success: true,
          orderId: 'order-1',
          filledSize: '0.1',
          averagePrice: '50000',
        });

        await tradingService.placeOrder({
          provider: mockProvider,
          params: {
            symbol: 'BTC',
            isBuy: true,
            size: '0.1',
            orderType: 'market',
            trackingData: { totalFee: 1, marketPrice: 50000 },
          },
          context: mockContext,
          reportOrderToDataLake: mockReportOrderToDataLake,
        });

        expect(
          findCall(PerpsAnalyticsEvent.TradeTransaction, 'executed')?.[1],
        ).not.toHaveProperty('hl_fee_rate');
      });
    });

    describe('margin_type and cross margin context', () => {
      const isolatedClosePosition: Position = {
        ...mockClosePosition,
        leverage: { type: 'isolated', value: 10 },
      };

      const callsFor = (event: PerpsAnalyticsEvent) =>
        (mockDeps.metrics.trackPerpsEvent as Mock).mock.calls
          .filter(([calledEvent]) => calledEvent === event)
          .map(([, props]) => props);

      const lockedTo = (marginMode: 'cross' | 'isolated') => ({
        status: 'locked' as const,
        providerId: 'hyperliquid' as const,
        marginMode,
        reason: 'open_order' as const,
      });

      const restingOrder = (symbol: string, orderId: string): Order =>
        ({
          orderId,
          symbol,
          side: 'buy',
          orderType: 'limit',
          price: '50000',
          size: '0.1',
          originalSize: '0.1',
          filledSize: '0',
          remainingSize: '0.1',
          status: 'open',
          timestamp: 1,
        }) as Order;

      const placeBtcOrder = async (
        overrides: Partial<OrderParams> = {},
        context: ServiceContext = mockContext,
      ): Promise<void> => {
        mockProvider.placeOrder.mockResolvedValue({
          success: true,
          orderId: 'order-1',
          filledSize: '0.1',
          averagePrice: '50000',
        });
        await tradingService.placeOrder({
          provider: mockProvider,
          params: {
            symbol: 'BTC',
            isBuy: true,
            size: '0.1',
            orderType: 'market',
            ...overrides,
          },
          context,
          reportOrderToDataLake: mockReportOrderToDataLake,
        });
      };

      it('stamps the order margin mode on the submitted and executed trade events', async () => {
        await placeBtcOrder({ marginMode: 'cross' });

        expect(
          callsFor(PerpsAnalyticsEvent.TradeTransaction).map(
            (props) => props[PERPS_EVENT_PROPERTY.MARGIN_TYPE],
          ),
        ).toStrictEqual(['cross', 'cross']);
      });

      it('lets the order margin mode win over the tracking data fallback', async () => {
        await placeBtcOrder({
          marginMode: 'isolated',
          trackingData: { marginType: 'cross' },
        });

        expect(
          findCall(PerpsAnalyticsEvent.TradeTransaction, 'executed')?.[1],
        ).toEqual(expect.objectContaining({ margin_type: 'isolated' }));
      });

      it('falls back to the tracking data margin type when the order names none', async () => {
        await placeBtcOrder({ trackingData: { marginType: 'cross' } });

        expect(
          findCall(PerpsAnalyticsEvent.TradeTransaction, 'executed')?.[1],
        ).toEqual(expect.objectContaining({ margin_type: 'cross' }));
      });

      it('opens in isolated when the order names no mode and the market is flat', async () => {
        await placeBtcOrder();

        // The terminal event carries the resolved type; the submitted event
        // does not wait on the lookup.
        expect(
          findCall(PerpsAnalyticsEvent.TradeTransaction, 'executed')?.[1],
        ).toEqual(expect.objectContaining({ margin_type: 'isolated' }));
      });

      it("opens in the open position's mode when the order names none", async () => {
        mockGetPositions.mockResolvedValue([mockClosePosition]);

        await placeBtcOrder(
          {},
          { ...mockContext, getPositions: mockGetPositions },
        );

        expect(
          findCall(PerpsAnalyticsEvent.TradeTransaction, 'executed')?.[1],
        ).toEqual(expect.objectContaining({ margin_type: 'cross' }));
      });

      it('sends the order without waiting on a pending positions read', async () => {
        let releasePositions!: (positions: Position[]) => void;
        mockGetPositions.mockImplementation(
          () =>
            new Promise<Position[]>((resolve) => {
              releasePositions = resolve;
            }),
        );

        const placing = placeBtcOrder(
          {},
          { ...mockContext, getPositions: mockGetPositions },
        );

        // The order reaches the provider while the positions read is waiting.
        await vi.waitFor(() =>
          expect((mockProvider.placeOrder as Mock).mock.calls.length).toBe(1),
        );
        releasePositions([mockClosePosition]);
        await placing;

        expect(
          findCall(PerpsAnalyticsEvent.TradeTransaction, 'executed')?.[1],
        ).toEqual(expect.objectContaining({ margin_type: 'cross' }));
        expect(
          findCall(PerpsAnalyticsEvent.TradeTransaction, 'submitted')?.[1],
        ).not.toHaveProperty('margin_type');
      });

      it('falls back to isolated when the positions cannot be read', async () => {
        mockGetPositions.mockRejectedValue(new Error('positions unavailable'));

        await placeBtcOrder(
          {},
          { ...mockContext, getPositions: mockGetPositions },
        );

        expect(
          findCall(PerpsAnalyticsEvent.TradeTransaction, 'executed')?.[1],
        ).toEqual(expect.objectContaining({ margin_type: 'isolated' }));
      });

      it('omits the account context fields when tracking data carries none', async () => {
        await placeBtcOrder({ marginMode: 'cross' });

        for (const props of callsFor(PerpsAnalyticsEvent.TradeTransaction)) {
          expect(props).not.toHaveProperty('margin_ratio');
          expect(props).not.toHaveProperty('account_leverage');
          expect(props).not.toHaveProperty('cross_notional_usd');
          expect(props).not.toHaveProperty('isolated_notional_usd');
        }
      });

      it('passes the account context through from tracking data', async () => {
        await placeBtcOrder({
          marginMode: 'cross',
          trackingData: {
            marginRatio: 0.12,
            accountLeverage: 0.3,
            crossNotionalUsd: 5000,
            isolatedNotionalUsd: 1200,
          },
        });

        expect(
          findCall(PerpsAnalyticsEvent.TradeTransaction, 'executed')?.[1],
        ).toEqual(
          expect.objectContaining({
            margin_type: 'cross',
            margin_ratio: 0.12,
            account_leverage: 0.3,
            cross_notional_usd: 5000,
            isolated_notional_usd: 1200,
          }),
        );
      });

      it('stamps the order margin mode on the edit order events', async () => {
        mockProvider.editOrder.mockResolvedValue({
          success: true,
          orderId: 'order-123',
        });

        await tradingService.editOrder({
          provider: mockProvider,
          params: {
            orderId: 'order-123',
            newOrder: {
              symbol: 'BTC',
              isBuy: true,
              size: '0.2',
              orderType: 'limit',
              price: '51000',
              marginMode: 'cross',
            },
          },
          context: mockContext,
        });

        expect(
          findCall(PerpsAnalyticsEvent.TradeTransaction, 'executed')?.[1],
        ).toEqual(expect.objectContaining({ margin_type: 'cross' }));
      });

      it.each([
        ['cross', mockClosePosition],
        ['isolated', isolatedClosePosition],
      ] as const)(
        'stamps the live %s position margin type on the close events',
        async (marginType, position) => {
          mockGetPositions.mockResolvedValue([position]);
          mockProvider.closePosition.mockResolvedValue({
            success: true,
            orderId: 'close-1',
          });

          await tradingService.closePosition({
            provider: mockProvider,
            // The position is the venue's truth, so a conflicting fallback loses.
            params: {
              symbol: 'BTC',
              trackingData: {
                marginType: marginType === 'cross' ? 'isolated' : 'cross',
              },
            },
            context: { ...mockContext, getPositions: mockGetPositions },
            reportOrderToDataLake: mockReportOrderToDataLake,
          });

          expect(
            callsFor(PerpsAnalyticsEvent.PositionCloseTransaction).map(
              (props) => props[PERPS_EVENT_PROPERTY.MARGIN_TYPE],
            ),
          ).toStrictEqual([marginType, marginType]);
        },
      );

      it('stamps the tracking data margin type on the cancel events', async () => {
        mockProvider.cancelOrder.mockResolvedValue({
          success: true,
          orderId: 'order-123',
        });

        await tradingService.cancelOrder({
          provider: mockProvider,
          params: {
            orderId: 'order-123',
            symbol: 'BTC',
            trackingData: { marginType: 'cross' },
          },
          context: mockContext,
        });

        expect(
          callsFor(PerpsAnalyticsEvent.OrderCancelTransaction).map(
            (props) => props[PERPS_EVENT_PROPERTY.MARGIN_TYPE],
          ),
        ).toStrictEqual(['cross', 'cross']);
      });

      it('prefers the open position over the tracking data on the cancel events', async () => {
        mockGetPositions.mockResolvedValue([isolatedClosePosition]);
        mockProvider.cancelOrder.mockResolvedValue({
          success: true,
          orderId: 'order-123',
        });

        await tradingService.cancelOrder({
          provider: mockProvider,
          params: {
            orderId: 'order-123',
            symbol: 'BTC',
            trackingData: { marginType: 'cross' },
          },
          context: { ...mockContext, getPositions: mockGetPositions },
        });

        // The submitted event carries only caller-supplied types; the resolved
        // type lands on the terminal event.
        expect(
          findCall(PerpsAnalyticsEvent.OrderCancelTransaction, 'executed')?.[1],
        ).toEqual(expect.objectContaining({ margin_type: 'isolated' }));
      });

      it('sends the cancel without waiting on a pending margin lock', async () => {
        let releaseLock!: (lock: ReturnType<typeof lockedTo>) => void;
        mockProvider.getMarginModeLock = vi.fn(
          () =>
            new Promise<ReturnType<typeof lockedTo>>((resolve) => {
              releaseLock = resolve;
            }),
        );
        mockProvider.cancelOrder.mockResolvedValue({
          success: true,
          orderId: 'order-123',
        });

        const cancelling = tradingService.cancelOrder({
          provider: mockProvider,
          params: { orderId: 'order-123', symbol: 'BTC' },
          context: mockContext,
        });

        // The cancel reaches the provider while the lock read is still
        // waiting, so a reprice cannot swap the order ID in between.
        await vi.waitFor(() =>
          expect(mockProvider.cancelOrder).toHaveBeenCalledWith({
            orderId: 'order-123',
            symbol: 'BTC',
          }),
        );
        releaseLock(lockedTo('cross'));
        await cancelling;

        expect(
          findCall(PerpsAnalyticsEvent.OrderCancelTransaction, 'executed')?.[1],
        ).toEqual(expect.objectContaining({ margin_type: 'cross' }));
      });

      it('omits margin_type on the cancel events when nothing names the mode', async () => {
        mockProvider.getMarginModeLock = vi
          .fn()
          .mockResolvedValue({ status: 'unlocked', providerId: 'hyperliquid' });
        mockProvider.cancelOrder.mockResolvedValue({
          success: true,
          orderId: 'order-123',
        });

        await tradingService.cancelOrder({
          provider: mockProvider,
          params: { orderId: 'order-123', symbol: 'BTC' },
          context: mockContext,
        });

        for (const props of callsFor(
          PerpsAnalyticsEvent.OrderCancelTransaction,
        )) {
          expect(props).not.toHaveProperty('margin_type');
        }
      });

      it('survives an unreadable margin mode lock on the cancel events', async () => {
        mockProvider.getMarginModeLock = vi
          .fn()
          .mockRejectedValue(new Error('lock unavailable'));
        mockProvider.cancelOrder.mockResolvedValue({
          success: true,
          orderId: 'order-123',
        });

        const result = await tradingService.cancelOrder({
          provider: mockProvider,
          params: { orderId: 'order-123', symbol: 'BTC' },
          context: mockContext,
        });

        expect(result.success).toBe(true);
        for (const props of callsFor(
          PerpsAnalyticsEvent.OrderCancelTransaction,
        )) {
          expect(props).not.toHaveProperty('margin_type');
        }
      });

      it('reads the margin mode lock for an edited order that names no mode', async () => {
        mockProvider.getMarginModeLock = vi
          .fn()
          .mockResolvedValue(lockedTo('cross'));
        mockProvider.editOrder.mockResolvedValue({
          success: true,
          orderId: 'order-123',
        });

        await tradingService.editOrder({
          provider: mockProvider,
          params: {
            orderId: 'order-123',
            newOrder: {
              symbol: 'BTC',
              isBuy: true,
              size: '0.2',
              orderType: 'limit',
              price: '51000',
            },
          },
          context: mockContext,
        });

        expect(
          findCall(PerpsAnalyticsEvent.TradeTransaction, 'executed')?.[1],
        ).toEqual(expect.objectContaining({ margin_type: 'cross' }));
      });

      it('sends the edit without waiting on a pending margin lock', async () => {
        let releaseLock!: (lock: ReturnType<typeof lockedTo>) => void;
        mockProvider.getMarginModeLock = vi.fn(
          () =>
            new Promise<ReturnType<typeof lockedTo>>((resolve) => {
              releaseLock = resolve;
            }),
        );
        mockProvider.editOrder.mockResolvedValue({
          success: true,
          orderId: 'order-123',
        });

        const editing = tradingService.editOrder({
          provider: mockProvider,
          params: {
            orderId: 'order-123',
            newOrder: {
              symbol: 'BTC',
              isBuy: true,
              size: '0.2',
              orderType: 'limit',
              price: '51000',
            },
          },
          context: mockContext,
        });

        await vi.waitFor(() =>
          expect(mockProvider.editOrder).toHaveBeenCalled(),
        );
        releaseLock(lockedTo('cross'));
        await editing;

        expect(
          findCall(PerpsAnalyticsEvent.TradeTransaction, 'executed')?.[1],
        ).toEqual(expect.objectContaining({ margin_type: 'cross' }));
      });

      it('loads the position margin type for TP/SL writes that omit the position', async () => {
        mockGetPositions.mockResolvedValue([isolatedClosePosition]);
        mockProvider.updatePositionTPSL.mockResolvedValue({ success: true });

        await tradingService.updatePositionTPSL({
          provider: mockProvider,
          params: { symbol: 'BTC', takeProfitPrice: '55000' },
          context: { ...mockContext, getPositions: mockGetPositions },
        });

        expect(
          callsFor(PerpsAnalyticsEvent.RiskManagement).map(
            (props) => props[PERPS_EVENT_PROPERTY.MARGIN_TYPE],
          ),
        ).toStrictEqual(['isolated', 'isolated']);
      });

      describe('batch events', () => {
        const ethCross: Position = { ...mockClosePosition, symbol: 'ETH' };
        const ethIsolated: Position = {
          ...isolatedClosePosition,
          symbol: 'ETH',
        };
        const batchResult = (symbols: string[]) => ({
          success: true,
          successCount: symbols.length,
          failureCount: 0,
          results: symbols.map((symbol, index) => ({
            success: true,
            orderId: `order-${index}`,
            symbol,
          })),
        });

        const batchCloseSummary = () =>
          callsFor(PerpsAnalyticsEvent.PositionCloseTransaction).find(
            (props) => props[PERPS_EVENT_PROPERTY.NUMBER_POSITIONS_CLOSED],
          );
        const batchCancelSummary = () =>
          callsFor(PerpsAnalyticsEvent.OrderCancelTransaction).find(
            (props) => props[PERPS_EVENT_PROPERTY.NUMBER_ORDERS_CANCELED],
          );

        const closeAll = async (positions: Position[]): Promise<void> => {
          mockGetPositions.mockResolvedValue(positions);
          (mockProvider.closePositions as Mock).mockResolvedValue(
            batchResult(positions.map((position) => position.symbol)),
          );
          await tradingService.closePositions({
            provider: mockProvider,
            params: { closeAll: true },
            context: { ...mockContext, getPositions: mockGetPositions },
          });
        };

        const cancelAll = async (
          orders: Order[],
          positions: Position[],
        ): Promise<void> => {
          mockGetOpenOrders.mockResolvedValue(orders);
          mockGetPositions.mockResolvedValue(positions);
          (mockProvider.cancelOrders as Mock).mockResolvedValue(
            batchResult(orders.map((order) => order.symbol)),
          );
          await tradingService.cancelOrders({
            provider: mockProvider,
            params: { cancelAll: true },
            context: {
              ...mockContext,
              getOpenOrders: mockGetOpenOrders,
              getPositions: mockGetPositions,
            },
            withStreamPause: mockWithStreamPause,
          });
        };

        it('stamps the shared margin type on the batch close summary', async () => {
          await closeAll([mockClosePosition, ethCross]);

          expect(batchCloseSummary()).toStrictEqual(
            expect.objectContaining({ margin_type: 'cross' }),
          );
        });

        it('omits margin_type on a batch close summary that mixes margin types', async () => {
          await closeAll([mockClosePosition, ethIsolated]);

          expect(batchCloseSummary()).toBeDefined();
          expect(batchCloseSummary()).not.toHaveProperty('margin_type');
        });

        it('drops a market whose position types disagree across venues', async () => {
          await closeAll([
            mockClosePosition,
            { ...isolatedClosePosition, providerId: 'lighter' },
          ]);

          expect(batchCloseSummary()).not.toHaveProperty('margin_type');
        });

        it('stamps the shared margin type on the batch cancel summary', async () => {
          await cancelAll(
            [restingOrder('BTC', 'o-1'), restingOrder('ETH', 'o-2')],
            [mockClosePosition, ethCross],
          );

          expect(batchCancelSummary()).toStrictEqual(
            expect.objectContaining({ margin_type: 'cross' }),
          );
        });

        it('omits margin_type on a batch cancel summary that mixes margin types', async () => {
          await cancelAll(
            [restingOrder('BTC', 'o-1'), restingOrder('ETH', 'o-2')],
            [mockClosePosition, ethIsolated],
          );

          expect(batchCancelSummary()).toBeDefined();
          expect(batchCancelSummary()).not.toHaveProperty('margin_type');
        });

        it('sends the batch cancel without waiting on a pending margin lock', async () => {
          let releaseLock!: (lock: ReturnType<typeof lockedTo>) => void;
          mockProvider.getMarginModeLock = vi.fn(
            () =>
              new Promise<ReturnType<typeof lockedTo>>((resolve) => {
                releaseLock = resolve;
              }),
          );
          mockGetOpenOrders.mockResolvedValue([restingOrder('BTC', 'o-1')]);
          (mockProvider.cancelOrders as Mock).mockResolvedValue(
            batchResult(['BTC']),
          );

          const cancelling = tradingService.cancelOrders({
            provider: mockProvider,
            params: { cancelAll: true },
            context: { ...mockContext, getOpenOrders: mockGetOpenOrders },
            withStreamPause: mockWithStreamPause,
          });

          await vi.waitFor(() =>
            expect(mockProvider.cancelOrders).toHaveBeenCalled(),
          );
          releaseLock(lockedTo('isolated'));
          await cancelling;

          expect(batchCancelSummary()).toStrictEqual(
            expect.objectContaining({ margin_type: 'isolated' }),
          );
        });

        it('keeps the same symbol on two venues apart in a batch cancel', async () => {
          mockProvider.getMarginModeLock = vi.fn(
            async ({ providerId }: { providerId?: string }) =>
              lockedTo(providerId === 'lighter' ? 'isolated' : 'cross'),
          );
          mockGetOpenOrders.mockResolvedValue([
            { ...restingOrder('BTC', 'o-1'), providerId: 'hyperliquid' },
            { ...restingOrder('BTC', 'o-2'), providerId: 'lighter' },
          ]);
          (mockProvider.cancelOrders as Mock).mockResolvedValue({
            success: true,
            successCount: 2,
            failureCount: 0,
            results: [
              {
                success: true,
                orderId: 'o-1',
                symbol: 'BTC',
                providerId: 'hyperliquid',
              },
              {
                success: true,
                orderId: 'o-2',
                symbol: 'BTC',
                providerId: 'lighter',
              },
            ],
          });

          await tradingService.cancelOrders({
            provider: mockProvider,
            params: { cancelAll: true },
            context: { ...mockContext, getOpenOrders: mockGetOpenOrders },
            withStreamPause: mockWithStreamPause,
          });

          // Each venue is asked for its own lock, and the two modes disagree,
          // so the summary has no single margin_type.
          expect(mockProvider.getMarginModeLock).toHaveBeenCalledWith({
            symbol: 'BTC',
            providerId: 'lighter',
          });
          expect(batchCancelSummary()).toBeDefined();
          expect(batchCancelSummary()).not.toHaveProperty('margin_type');
        });
      });

      it('stamps the position margin type on the TP/SL risk events', async () => {
        mockGetPositions.mockResolvedValue([mockClosePosition]);
        mockProvider.updatePositionTPSL.mockResolvedValue({ success: true });

        await tradingService.updatePositionTPSL({
          provider: mockProvider,
          params: {
            symbol: 'BTC',
            takeProfitPrice: '55000',
            position: mockClosePosition,
          },
          context: { ...mockContext, getPositions: mockGetPositions },
        });

        expect(
          callsFor(PerpsAnalyticsEvent.RiskManagement).map(
            (props) => props[PERPS_EVENT_PROPERTY.MARGIN_TYPE],
          ),
        ).toStrictEqual(['cross', 'cross']);
      });

      it('stamps the position margin type on the flip events', async () => {
        mockProvider.placeOrder.mockResolvedValue({ success: true });

        await tradingService.flipPosition({
          provider: mockProvider,
          position: isolatedClosePosition,
          context: mockContext,
        });

        expect(
          callsFor(PerpsAnalyticsEvent.TradeTransaction).map(
            (props) => props[PERPS_EVENT_PROPERTY.MARGIN_TYPE],
          ),
        ).toStrictEqual(['isolated', 'isolated']);
      });
    });

    describe('partial fill on open trade', () => {
      it('emits an additional partially_filled trade event with order_size, amount_filled, and remaining_amount from the accepted size', async () => {
        mockProvider.placeOrder.mockResolvedValue({
          success: true,
          orderId: 'order-1',
          filledSize: '4',
          submittedSize: '10',
          averagePrice: '50000',
        });

        await tradingService.placeOrder({
          provider: mockProvider,
          params: {
            symbol: 'BTC',
            isBuy: true,
            size: '10',
            orderType: 'market',
            reduceOnly: true,
          },
          context: mockContext,
          reportOrderToDataLake: mockReportOrderToDataLake,
        });

        // Schema mirrors the close path: order_size = submitted size, the fill is
        // reported via amount_filled, and remaining_amount = submitted - filled.
        expect(
          findCall(
            PerpsAnalyticsEvent.TradeTransaction,
            'partially_filled',
          )?.[1],
        ).toEqual(
          expect.objectContaining({
            order_size: 10,
            amount_filled: 4,
            remaining_amount: 6,
            reduce_only: true,
          }),
        );
        // The terminal executed event still fires alongside it.
        expect(
          findCall(PerpsAnalyticsEvent.TradeTransaction, 'executed')?.[1],
        ).toEqual(expect.objectContaining({ reduce_only: true }));
      });

      it('does not count rejected Scale rungs as remaining fill exposure', async () => {
        mockProvider.placeOrder.mockResolvedValue({
          success: true,
          orderId: 'scale:group',
          filledSize: '4',
          submittedSize: '10',
          acceptedSize: '6',
          averagePrice: '50000',
        });

        await tradingService.placeOrder({
          provider: mockProvider,
          params: {
            symbol: 'BTC',
            isBuy: true,
            size: '10',
            orderType: 'scale',
            scaleMinPrice: '49000',
            scaleMaxPrice: '51000',
            scaleNumOrders: 3,
          },
          context: mockContext,
          reportOrderToDataLake: mockReportOrderToDataLake,
        });

        expect(
          findCall(
            PerpsAnalyticsEvent.TradeTransaction,
            'partially_filled',
          )?.[1],
        ).toEqual(
          expect.objectContaining({
            order_size: 6,
            amount_filled: 4,
            remaining_amount: 2,
          }),
        );
      });

      it('does not emit a partially_filled event on a complete fill of the normalized submitted size', async () => {
        // The provider rounds the requested size (params.size = 10) down to the
        // normalized size it actually submits (9.99) and that fills completely.
        // Classifying against params.size would spuriously flag this as partial;
        // classifying against submittedSize must not.
        mockProvider.placeOrder.mockResolvedValue({
          success: true,
          orderId: 'order-1',
          filledSize: '9.99',
          submittedSize: '9.99',
          averagePrice: '50000',
        });

        await tradingService.placeOrder({
          provider: mockProvider,
          params: {
            symbol: 'BTC',
            isBuy: true,
            size: '10',
            orderType: 'market',
          },
          context: mockContext,
          reportOrderToDataLake: mockReportOrderToDataLake,
        });

        expect(
          findCall(PerpsAnalyticsEvent.TradeTransaction, 'partially_filled'),
        ).toBeUndefined();
        expect(
          findCall(PerpsAnalyticsEvent.TradeTransaction, 'executed'),
        ).toBeDefined();
      });

      it('does not classify a partial fill when the provider omits submittedSize', async () => {
        // Without a submitted size we cannot know the real baseline, so we emit
        // no partially_filled event rather than guessing from params.size.
        mockProvider.placeOrder.mockResolvedValue({
          success: true,
          orderId: 'order-1',
          filledSize: '4',
          averagePrice: '50000',
        });

        await tradingService.placeOrder({
          provider: mockProvider,
          params: {
            symbol: 'BTC',
            isBuy: true,
            size: '10',
            orderType: 'market',
          },
          context: mockContext,
          reportOrderToDataLake: mockReportOrderToDataLake,
        });

        expect(
          findCall(PerpsAnalyticsEvent.TradeTransaction, 'partially_filled'),
        ).toBeUndefined();
        expect(
          findCall(PerpsAnalyticsEvent.TradeTransaction, 'executed'),
        ).toBeDefined();
      });

      it('does not leak amount_filled/remaining_amount onto the executed trade event', async () => {
        mockProvider.placeOrder.mockResolvedValue({
          success: true,
          orderId: 'order-1',
          filledSize: '4',
          submittedSize: '10',
          averagePrice: '50000',
        });

        await tradingService.placeOrder({
          provider: mockProvider,
          params: {
            symbol: 'BTC',
            isBuy: true,
            size: '10',
            orderType: 'market',
          },
          context: mockContext,
          reportOrderToDataLake: mockReportOrderToDataLake,
        });

        const executed = findCall(
          PerpsAnalyticsEvent.TradeTransaction,
          'executed',
        )?.[1];
        expect(executed).not.toHaveProperty('amount_filled');
        expect(executed).not.toHaveProperty('remaining_amount');
      });

      it('computes remaining_amount with exact decimal math (no binary-float dust)', async () => {
        // 10 - 9.7 evaluates to 0.30000000000000071 in binary floating point;
        // the decimal (BigNumber) subtraction must report exactly 0.3.
        mockProvider.placeOrder.mockResolvedValue({
          success: true,
          orderId: 'order-1',
          filledSize: '9.7',
          submittedSize: '10',
          averagePrice: '50000',
        });

        await tradingService.placeOrder({
          provider: mockProvider,
          params: {
            symbol: 'BTC',
            isBuy: true,
            size: '10',
            orderType: 'market',
          },
          context: mockContext,
          reportOrderToDataLake: mockReportOrderToDataLake,
        });

        expect(
          findCall(
            PerpsAnalyticsEvent.TradeTransaction,
            'partially_filled',
          )?.[1],
        ).toEqual(
          expect.objectContaining({
            order_size: 10,
            amount_filled: 9.7,
            remaining_amount: 0.3,
          }),
        );
      });

      it('classifies a partial fill when parseFloat would collapse the two sizes to equal', async () => {
        // parseFloat('0.10000000000000001') === parseFloat('0.1') === 0.1, so a
        // Number-based comparison would treat this as a full fill and skip the
        // event; decimal comparison sees filled < submitted and classifies it.
        mockProvider.placeOrder.mockResolvedValue({
          success: true,
          orderId: 'order-1',
          filledSize: '0.1',
          submittedSize: '0.10000000000000001',
          averagePrice: '50000',
        });

        await tradingService.placeOrder({
          provider: mockProvider,
          params: {
            symbol: 'BTC',
            isBuy: true,
            size: '0.10000000000000001',
            orderType: 'market',
          },
          context: mockContext,
          reportOrderToDataLake: mockReportOrderToDataLake,
        });

        expect(
          findCall(PerpsAnalyticsEvent.TradeTransaction, 'partially_filled'),
        ).toBeDefined();
      });

      it('does not classify a partial fill when filledSize is not a finite number', async () => {
        mockProvider.placeOrder.mockResolvedValue({
          success: true,
          orderId: 'order-1',
          filledSize: 'not-a-number',
          submittedSize: '10',
          averagePrice: '50000',
        });

        await tradingService.placeOrder({
          provider: mockProvider,
          params: {
            symbol: 'BTC',
            isBuy: true,
            size: '10',
            orderType: 'market',
          },
          context: mockContext,
          reportOrderToDataLake: mockReportOrderToDataLake,
        });

        expect(
          findCall(PerpsAnalyticsEvent.TradeTransaction, 'partially_filled'),
        ).toBeUndefined();
      });

      it('does not classify a partial fill or emit any NaN size when submittedSize is not finite', async () => {
        mockProvider.placeOrder.mockResolvedValue({
          success: true,
          orderId: 'order-1',
          filledSize: '4',
          submittedSize: 'not-a-number',
          averagePrice: '50000',
        });

        await tradingService.placeOrder({
          provider: mockProvider,
          params: {
            symbol: 'BTC',
            isBuy: true,
            size: '10',
            orderType: 'market',
          },
          context: mockContext,
          reportOrderToDataLake: mockReportOrderToDataLake,
        });

        expect(
          findCall(PerpsAnalyticsEvent.TradeTransaction, 'partially_filled'),
        ).toBeUndefined();
        // No emitted trade event carries a NaN size property.
        const tradeCalls = (
          mockDeps.metrics.trackPerpsEvent as Mock
        ).mock.calls.filter(
          ([event]) => event === PerpsAnalyticsEvent.TradeTransaction,
        );
        for (const [, props] of tradeCalls) {
          expect(Number.isNaN(props.order_size)).toBe(false);
          expect(Number.isNaN(props.amount_filled)).toBe(false);
          expect(Number.isNaN(props.remaining_amount)).toBe(false);
        }
      });

      it('does not emit a partially_filled event for a failed result even when it carries sizes', async () => {
        mockProvider.placeOrder.mockResolvedValue({
          success: false,
          error: 'boom',
          filledSize: '4',
          submittedSize: '10',
        });

        await tradingService.placeOrder({
          provider: mockProvider,
          params: {
            symbol: 'BTC',
            isBuy: true,
            size: '10',
            orderType: 'market',
          },
          context: mockContext,
          reportOrderToDataLake: mockReportOrderToDataLake,
        });

        // Classification is gated on success — a failed order never emits a
        // partial event, even if the provider echoed filled/submitted sizes.
        expect(
          findCall(PerpsAnalyticsEvent.TradeTransaction, 'partially_filled'),
        ).toBeUndefined();
        expect(
          findCall(PerpsAnalyticsEvent.TradeTransaction, 'failed'),
        ).toBeDefined();
      });
    });

    describe('number_positions_closed on batch close', () => {
      it('carries the successful-close count on the batch close summary event', async () => {
        mockGetPositions.mockResolvedValue([mockClosePosition]);
        (mockProvider.closePositions as Mock).mockResolvedValue({
          success: true,
          successCount: 2,
          failureCount: 1,
          results: [
            { success: true, orderId: 'close-1', symbol: 'BTC' },
            { success: true, orderId: 'close-2', symbol: 'ETH' },
            { success: false, symbol: 'SOL', error: 'Insufficient liquidity' },
          ],
        });

        await tradingService.closePositions({
          provider: mockProvider,
          params: { closeAll: true },
          context: { ...mockContext, getPositions: mockGetPositions },
        });

        expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenCalledWith(
          PerpsAnalyticsEvent.PositionCloseTransaction,
          expect.objectContaining({ number_positions_closed: 2 }),
        );
      });

      it('does not add number_positions_closed to a single-position close event', async () => {
        mockGetPositions.mockResolvedValue([mockClosePosition]);
        mockProvider.closePosition.mockResolvedValue({
          success: true,
          orderId: 'close-1',
          filledSize: '0.5',
          averagePrice: '55000',
        });

        await tradingService.closePosition({
          provider: mockProvider,
          params: { symbol: 'BTC' },
          context: { ...mockContext, getPositions: mockGetPositions },
          reportOrderToDataLake: mockReportOrderToDataLake,
        });

        expect(
          findCall(
            PerpsAnalyticsEvent.PositionCloseTransaction,
            'executed',
          )?.[1],
        ).not.toHaveProperty('number_positions_closed');
      });
    });

    describe('order_type on batch close', () => {
      const closeEventOrderTypes = (): unknown[] =>
        vi
          .mocked(mockDeps.metrics.trackPerpsEvent)
          .mock.calls.filter(
            ([event]) => event === PerpsAnalyticsEvent.PositionCloseTransaction,
          )
          .map(([, props]) => props.order_type);

      it('tags the batch close summary event as a market close', async () => {
        mockProvider.closePositions = vi.fn().mockResolvedValue({
          success: true,
          successCount: 1,
          failureCount: 0,
          results: [{ success: true, orderId: 'close-1', symbol: 'BTC' }],
        });

        await tradingService.closePositions({
          provider: mockProvider,
          params: { closeAll: true },
          context: { ...mockContext, getPositions: mockGetPositions },
        });

        expect(
          findCall(
            PerpsAnalyticsEvent.PositionCloseTransaction,
            'executed',
          )?.[1],
        ).toStrictEqual(
          expect.objectContaining({
            order_type: 'market',
            number_positions_closed: 1,
          }),
        );
        expect(closeEventOrderTypes()).toStrictEqual(['market']);
      });

      it('tags the summary event as a market close when the batch close throws', async () => {
        mockProvider.closePositions = vi
          .fn()
          .mockRejectedValue(new Error('Network error'));

        await expect(
          tradingService.closePositions({
            provider: mockProvider,
            params: { symbols: ['BTC'] },
            context: { ...mockContext, getPositions: mockGetPositions },
          }),
        ).rejects.toThrow('Network error');

        expect(
          findCall(PerpsAnalyticsEvent.PositionCloseTransaction, 'failed')?.[1],
        ).toStrictEqual(
          expect.objectContaining({
            order_type: 'market',
            error_message: 'Network error',
          }),
        );
        expect(closeEventOrderTypes()).toStrictEqual(['market']);
      });

      it('tags every per-item and summary event as a market close in the fallback path', async () => {
        delete mockProvider.closePositions;
        mockGetPositions.mockResolvedValue([mockClosePosition]);
        mockProvider.closePosition.mockResolvedValue({
          success: true,
          orderId: 'close-1',
          filledSize: '0.5',
          averagePrice: '55000',
        });

        await tradingService.closePositions({
          provider: mockProvider,
          params: { closeAll: true },
          context: { ...mockContext, getPositions: mockGetPositions },
        });

        // Per-item submitted and executed, then the batch summary.
        expect(closeEventOrderTypes()).toStrictEqual([
          'market',
          'market',
          'market',
        ]);
      });
    });

    describe('bulk_action_id on batch close/cancel', () => {
      it('attaches bulk_action_id to the batch close summary event', async () => {
        mockGetPositions.mockResolvedValue([mockClosePosition]);
        (mockProvider.closePositions as Mock).mockResolvedValue({
          success: true,
          successCount: 1,
          failureCount: 0,
          results: [{ success: true, orderId: 'close-1', symbol: 'BTC' }],
        });

        await tradingService.closePositions({
          provider: mockProvider,
          params: { closeAll: true },
          context: { ...mockContext, getPositions: mockGetPositions },
        });

        expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenCalledWith(
          PerpsAnalyticsEvent.PositionCloseTransaction,
          expect.objectContaining({ bulk_action_id: 'mock-trace-id' }),
        );
      });

      it('attaches bulk_action_id to per-item close events in the fallback path', async () => {
        (
          mockProvider as unknown as { closePositions?: unknown }
        ).closePositions = undefined;
        mockGetPositions.mockResolvedValue([mockClosePosition]);
        mockProvider.closePosition.mockResolvedValue({
          success: true,
          orderId: 'close-1',
          filledSize: '0.5',
          averagePrice: '55000',
        });

        await tradingService.closePositions({
          provider: mockProvider,
          params: { closeAll: true },
          context: { ...mockContext, getPositions: mockGetPositions },
        });

        expect(
          findCall(
            PerpsAnalyticsEvent.PositionCloseTransaction,
            'executed',
          )?.[1],
        ).toEqual(expect.objectContaining({ bulk_action_id: 'mock-trace-id' }));
      });

      it('attaches bulk_action_id to the batch cancel summary event', async () => {
        mockGetOpenOrders.mockResolvedValue([
          {
            orderId: 'order-1',
            symbol: 'BTC',
            side: 'buy',
            orderType: 'limit',
            price: '50000',
            size: '0.1',
            originalSize: '0.1',
            filledSize: '0',
            remainingSize: '0.1',
            status: 'open',
            timestamp: 1,
          } as Order,
        ]);
        (mockProvider.cancelOrders as Mock).mockResolvedValue({
          success: true,
          successCount: 1,
          failureCount: 0,
          results: [{ success: true, orderId: 'order-1', symbol: 'BTC' }],
        });

        await tradingService.cancelOrders({
          provider: mockProvider,
          params: { cancelAll: true },
          context: { ...mockContext, getOpenOrders: mockGetOpenOrders },
          withStreamPause: mockWithStreamPause,
        });

        expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenCalledWith(
          PerpsAnalyticsEvent.OrderCancelTransaction,
          expect.objectContaining({ bulk_action_id: 'mock-trace-id' }),
        );
      });
    });

    it('propagates entry_point/discovery_source/perp_discovery_source on trade events', async () => {
      mockProvider.placeOrder.mockResolvedValue({
        success: true,
        orderId: 'order-1',
        filledSize: '0.1',
        averagePrice: '50000',
      });

      await tradingService.placeOrder({
        provider: mockProvider,
        params: {
          symbol: 'BTC',
          isBuy: true,
          size: '0.1',
          orderType: 'market',
          trackingData: {
            totalFee: 1,
            marketPrice: 50000,
            entryPoint: 'perps_home',
            discoverySource: 'watchlist',
            perpDiscoverySource: 'top_movers',
          },
        },
        context: mockContext,
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      expect(
        findCall(PerpsAnalyticsEvent.TradeTransaction, 'executed')?.[1],
      ).toEqual(
        expect.objectContaining({
          entry_point: 'perps_home',
          discovery_source: 'watchlist',
          perp_discovery_source: 'top_movers',
        }),
      );
    });
  });

  describe('analytics consistency', () => {
    it('reads add_margin from PERPS_EVENT_VALUE.ACTION at emit time', async () => {
      mockProvider.updateMargin = vi.fn().mockResolvedValue({ success: true });
      const original = PERPS_EVENT_VALUE.ACTION.ADD_MARGIN;
      Reflect.set(
        PERPS_EVENT_VALUE.ACTION,
        'ADD_MARGIN',
        'sentinel_add_margin',
      );

      try {
        await tradingService.updateMargin({
          provider: mockProvider,
          symbol: 'BTC',
          amount: '100',
          context: mockContext,
        });

        expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenCalledWith(
          PerpsAnalyticsEvent.RiskManagement,
          expect.objectContaining({ action: 'sentinel_add_margin' }),
        );
      } finally {
        Reflect.set(PERPS_EVENT_VALUE.ACTION, 'ADD_MARGIN', original);
      }
    });

    it('reads remove_margin from PERPS_EVENT_VALUE.ACTION at emit time', async () => {
      mockProvider.updateMargin = vi.fn().mockResolvedValue({ success: true });
      const original = PERPS_EVENT_VALUE.ACTION.REMOVE_MARGIN;
      Reflect.set(
        PERPS_EVENT_VALUE.ACTION,
        'REMOVE_MARGIN',
        'sentinel_remove_margin',
      );

      try {
        await tradingService.updateMargin({
          provider: mockProvider,
          symbol: 'BTC',
          amount: '-100',
          context: mockContext,
        });

        expect(mockDeps.metrics.trackPerpsEvent).toHaveBeenCalledWith(
          PerpsAnalyticsEvent.RiskManagement,
          expect.objectContaining({ action: 'sentinel_remove_margin' }),
        );
      } finally {
        Reflect.set(PERPS_EVENT_VALUE.ACTION, 'REMOVE_MARGIN', original);
      }
    });

    it('reports the trade fee under the fees key', async () => {
      mockProvider.placeOrder.mockResolvedValue({
        success: true,
        orderId: 'order-1',
        filledSize: '0.1',
        averagePrice: '50000',
      });

      await tradingService.placeOrder({
        provider: mockProvider,
        params: {
          symbol: 'BTC',
          isBuy: true,
          size: '0.1',
          orderType: 'market',
          trackingData: { totalFee: 5, marketPrice: 50000 },
        },
        context: mockContext,
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      const executed = (
        mockDeps.metrics.trackPerpsEvent as Mock
      ).mock.calls.find(
        ([event, props]) =>
          event === PerpsAnalyticsEvent.TradeTransaction &&
          props.status === PERPS_EVENT_VALUE.STATUS.EXECUTED,
      )?.[1];
      expect(executed).toEqual(
        expect.objectContaining({ [PERPS_EVENT_PROPERTY.FEES]: 5 }),
      );
      expect(executed).not.toHaveProperty(PERPS_EVENT_PROPERTY.FEE);
    });

    it('reports the close fee under the fee key', async () => {
      const position: Position = {
        symbol: 'BTC',
        size: '0.5',
        entryPrice: '50000',
        liquidationPrice: '45000',
        leverage: { type: 'cross', value: 10 },
        marginUsed: '2500',
        maxLeverage: 20,
        positionValue: '25000',
        returnOnEquity: '0.2',
        unrealizedPnl: '5000',
        cumulativeFunding: { allTime: '0', sinceOpen: '0', sinceChange: '0' },
        takeProfitCount: 0,
        stopLossCount: 0,
      };
      mockGetPositions.mockResolvedValue([position]);
      mockProvider.closePosition.mockResolvedValue({
        success: true,
        orderId: 'close-1',
        filledSize: '0.5',
        averagePrice: '55000',
      });

      await tradingService.closePosition({
        provider: mockProvider,
        params: {
          symbol: 'BTC',
          trackingData: { totalFee: 7, marketPrice: 50000 },
        },
        context: { ...mockContext, getPositions: mockGetPositions },
        reportOrderToDataLake: mockReportOrderToDataLake,
      });

      const executed = (
        mockDeps.metrics.trackPerpsEvent as Mock
      ).mock.calls.find(
        ([event, props]) =>
          event === PerpsAnalyticsEvent.PositionCloseTransaction &&
          props.status === PERPS_EVENT_VALUE.STATUS.EXECUTED,
      )?.[1];
      expect(executed).toEqual(
        expect.objectContaining({ [PERPS_EVENT_PROPERTY.FEE]: 7 }),
      );
      expect(executed).not.toHaveProperty(PERPS_EVENT_PROPERTY.FEES);
    });
  });
});
