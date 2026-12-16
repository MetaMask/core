import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock, Mocked } from 'vitest';

import type { CandlePeriod } from '../../../src/constants/chartConfig.js';
import { PERPS_ERROR_CODES } from '../../../src/perpsErrorCodes.js';
import { AggregatedPerpsProvider } from '../../../src/providers/AggregatedPerpsProvider.js';
import { MarketDataService } from '../../../src/services/MarketDataService.js';
import type {
  GlobalSnapshotContext,
  ServiceContext,
} from '../../../src/services/ServiceContext.js';
import type {
  PerpsProvider,
  Position,
  AccountState,
  Order,
  OrderFill,
  Funding,
  MarketInfo,
  FeeCalculationResult,
  PerpsFeeResolution,
  FeeCalculationParams,
  AssetRoute,
  PerpsPlatformDependencies,
  PerpsMarketData,
  PerpsGlobalSnapshotResult,
  PerpsProviderType,
  PerpsTerminalMarketService,
  TerminalAssetMetadata,
} from '../../../src/types/index.js';
import type { CandleData } from '../../../src/types/perps-types.js';
import { resetPerpsRestCacheForTests } from '../../../src/utils/coalescePerpsRestRequest.js';
import {
  getPerpsWatchlistReferences,
  groupMarketsByMarketKey,
  resolveSavedPerpsMarkets,
} from '../../../src/utils/marketUtils.js';
import { quantizeBuilderFeeTenthsBps } from '../../../src/utils/subscriptionFeeWaiver.js';
/* eslint-disable */
import {
  createMockHyperLiquidProvider,
  createMockPosition,
  createMockOrder,
} from '../../helpers/providerMocks.js';
import {
  createMockServiceContext,
  createMockInfrastructure,
} from '../../helpers/serviceMocks.js';

vi.mock('uuid', () => ({ v4: () => 'mock-trace-id' }));

/**
 * Direct rows come back tagged with the venue that served them.
 *
 * @param rows - Untagged venue rows.
 * @param providerId - The direct provider.
 * @returns The rows with `providerId` set.
 */
function withVenue(
  rows: PerpsMarketData[],
  providerId: PerpsProviderType,
): PerpsMarketData[] {
  return rows.map((row) => ({ ...row, providerId }));
}

describe('MarketDataService', () => {
  let mockProvider: Mocked<PerpsProvider>;
  let mockContext: ServiceContext;
  let mockDeps: Mocked<PerpsPlatformDependencies>;
  let marketDataService: MarketDataService;

  beforeEach(() => {
    mockProvider =
      createMockHyperLiquidProvider() as unknown as Mocked<PerpsProvider>;
    mockDeps = createMockInfrastructure();
    marketDataService = new MarketDataService(mockDeps);
    mockContext = createMockServiceContext({
      errorContext: { controller: 'MarketDataService', method: 'test' },
    });
    vi.clearAllMocks();
    // REST coalesce cache is module-scoped and persists across tests; reset
    // so each test starts from a clean slate.
    resetPerpsRestCacheForTests();
  });

  describe('getPositions', () => {
    it('fetches and returns positions successfully', async () => {
      const mockPositions: Position[] = [createMockPosition()];
      mockProvider.getPositions.mockResolvedValue(mockPositions);

      const result = await marketDataService.getPositions({
        provider: mockProvider,
        context: mockContext,
      });

      expect(result).toEqual(mockPositions);
      expect(mockDeps.tracer.trace).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Perps Get Positions' }),
      );
      expect(mockDeps.tracer.endTrace).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Perps Get Positions',
          data: { success: true },
        }),
      );
      expect(mockContext.stateManager?.update).toHaveBeenCalled();
    });

    it('updates state with lastUpdateTimestamp on success', async () => {
      const mockPositions: Position[] = [createMockPosition()];
      mockProvider.getPositions.mockResolvedValue(mockPositions);

      await marketDataService.getPositions({
        provider: mockProvider,
        context: mockContext,
      });

      expect(mockContext.stateManager?.update).toHaveBeenCalledWith(
        expect.any(Function),
      );
    });

    it('handles errors and updates state', async () => {
      const mockError = new Error('Network error');
      mockProvider.getPositions.mockRejectedValue(mockError);

      await expect(
        marketDataService.getPositions({
          provider: mockProvider,
          context: mockContext,
        }),
      ).rejects.toThrow('Network error');

      expect(mockDeps.tracer.endTrace).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ success: false }),
        }),
      );
      expect(mockContext.stateManager?.update).toHaveBeenCalled();
    });

    it('works without stateManager', async () => {
      const mockPositions: Position[] = [createMockPosition()];
      mockProvider.getPositions.mockResolvedValue(mockPositions);
      const contextWithoutState = createMockServiceContext({
        errorContext: { controller: 'MarketDataService', method: 'test' },
        stateManager: undefined,
      });

      const result = await marketDataService.getPositions({
        provider: mockProvider,
        context: contextWithoutState,
      });

      expect(result).toEqual(mockPositions);
    });

    it('passes params to provider', async () => {
      const mockPositions: Position[] = [];
      mockProvider.getPositions.mockResolvedValue(mockPositions);
      const params = { skipCache: true };

      await marketDataService.getPositions({
        provider: mockProvider,
        params,
        context: mockContext,
      });

      expect(mockProvider.getPositions).toHaveBeenCalledWith(params);
    });

    it('handles provider exception during getPositions', async () => {
      const error = new Error('Network timeout');
      mockProvider.getPositions.mockRejectedValue(error);

      await expect(
        marketDataService.getPositions({
          provider: mockProvider,
          context: mockContext,
        }),
      ).rejects.toThrow('Network timeout');

      expect(mockContext.stateManager?.update).toHaveBeenCalled();
    });
  });

  describe('getOrderFills', () => {
    it('fetches and returns order fills successfully', async () => {
      const mockOrderFills: OrderFill[] = [
        {
          orderId: 'fill-1',
          symbol: 'BTC',
          side: 'buy',
          price: '50000',
          size: '0.1',
          pnl: '100',
          direction: 'long',
          fee: '5',
          feeToken: 'USDC',
          timestamp: Date.now(),
        },
      ];
      mockProvider.getOrderFills.mockResolvedValue(mockOrderFills);

      const result = await marketDataService.getOrderFills({
        provider: mockProvider,
        context: mockContext,
      });

      expect(result).toEqual(mockOrderFills);
      expect(mockDeps.tracer.trace).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Perps Order Fills Fetch' }),
      );
      expect(mockDeps.tracer.endTrace).toHaveBeenCalledWith(
        expect.objectContaining({ data: { success: true } }),
      );
    });

    it('handles errors and logs them', async () => {
      const mockError = new Error('API error');
      mockProvider.getOrderFills.mockRejectedValue(mockError);

      await expect(
        marketDataService.getOrderFills({
          provider: mockProvider,
          context: mockContext,
        }),
      ).rejects.toThrow('API error');

      expect(mockDeps.logger.error).toHaveBeenCalledWith(
        mockError,
        expect.objectContaining({
          tags: expect.objectContaining({ feature: 'perps' }),
        }),
      );
    });

    it('passes params to provider', async () => {
      mockProvider.getOrderFills.mockResolvedValue([]);
      const params = { startTime: Date.now() - 86400000, limit: 50 };

      await marketDataService.getOrderFills({
        provider: mockProvider,
        params,
        context: mockContext,
      });

      expect(mockProvider.getOrderFills).toHaveBeenCalledWith(params, {
        forceRefresh: undefined,
      });
    });
  });

  describe('getOrders', () => {
    it('fetches and returns orders successfully', async () => {
      const mockOrders: Order[] = [createMockOrder()];
      mockProvider.getOrders.mockResolvedValue(mockOrders);

      const result = await marketDataService.getOrders({
        provider: mockProvider,
        context: mockContext,
      });

      expect(result).toEqual(mockOrders);
      expect(mockDeps.tracer.trace).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Perps Orders Fetch' }),
      );
      expect(mockDeps.tracer.endTrace).toHaveBeenCalledWith(
        expect.objectContaining({ data: { success: true } }),
      );
    });

    it('handles errors and logs them', async () => {
      const mockError = new Error('Failed to fetch orders');
      mockProvider.getOrders.mockRejectedValue(mockError);

      await expect(
        marketDataService.getOrders({
          provider: mockProvider,
          context: mockContext,
        }),
      ).rejects.toThrow('Failed to fetch orders');

      expect(mockDeps.logger.error).toHaveBeenCalled();
      expect(mockDeps.tracer.endTrace).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ success: false }),
        }),
      );
    });
  });

  describe('getOpenOrders', () => {
    it('fetches open orders successfully', async () => {
      const mockOrders: Order[] = [createMockOrder({ status: 'open' })];
      mockProvider.getOpenOrders.mockResolvedValue(mockOrders);

      const result = await marketDataService.getOpenOrders({
        provider: mockProvider,
        context: mockContext,
      });

      expect(result).toEqual(mockOrders);
      expect(mockDeps.tracer.trace).toHaveBeenCalled();
      expect(mockDeps.tracer.setMeasurement).toHaveBeenCalled();
    });

    it('handles errors in open orders fetch', async () => {
      const mockError = new Error('Connection timeout');
      mockProvider.getOpenOrders.mockRejectedValue(mockError);

      await expect(
        marketDataService.getOpenOrders({
          provider: mockProvider,
          context: mockContext,
        }),
      ).rejects.toThrow('Connection timeout');

      expect(mockDeps.logger.error).toHaveBeenCalled();
    });
  });

  describe('getFunding', () => {
    it('fetches funding rates successfully', async () => {
      const mockFunding: Funding[] = [
        {
          symbol: 'BTC',
          amountUsd: '10',
          rate: '0.0001',
          timestamp: Date.now(),
        },
      ];
      mockProvider.getFunding.mockResolvedValue(mockFunding);

      const result = await marketDataService.getFunding({
        provider: mockProvider,
        context: mockContext,
      });

      expect(result).toEqual(mockFunding);
      expect(mockDeps.tracer.trace).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Perps Funding Fetch' }),
      );
    });

    it('handles funding fetch errors', async () => {
      const mockError = new Error('Funding data unavailable');
      mockProvider.getFunding.mockRejectedValue(mockError);

      await expect(
        marketDataService.getFunding({
          provider: mockProvider,
          context: mockContext,
        }),
      ).rejects.toThrow('Funding data unavailable');

      expect(mockDeps.logger.error).toHaveBeenCalled();
    });
  });

  describe('REST request coalesce', () => {
    beforeEach(() => {
      vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
    });

    it.each(['getOrderFills', 'getFunding'] as const)(
      'does not share lenient %s results with a strict read for the same account',
      async (method) => {
        const error = new Error('venue unavailable');
        mockProvider[method].mockImplementation(async (params) => {
          if (params?.throwOnUnavailable) {
            throw error;
          }
          return [];
        });
        const options = { provider: mockProvider, context: mockContext };
        const lenient = marketDataService[method](options);

        await expect(
          marketDataService[method]({
            ...options,
            params: { throwOnUnavailable: true },
          }),
        ).rejects.toBe(error);
        expect(await lenient).toStrictEqual([]);
      },
    );

    it('dedupes concurrent getOrderFills calls with identical params', async () => {
      let resolveFetch: (value: OrderFill[]) => void = () => undefined;
      mockProvider.getOrderFills.mockImplementation(
        () =>
          new Promise<OrderFill[]>((resolve) => {
            resolveFetch = resolve;
          }),
      );

      const a = marketDataService.getOrderFills({
        provider: mockProvider,
        params: { aggregateByTime: false },
        context: mockContext,
      });
      const b = marketDataService.getOrderFills({
        provider: mockProvider,
        params: { aggregateByTime: false },
        context: mockContext,
      });

      // Flush microtasks so both calls reach coalescePerpsRestRequest and the
      // provider mock captures the real resolver. Without this, resolveFetch
      // still points at the initial stub and both pending fetches hang.
      await Promise.resolve();
      await Promise.resolve();
      resolveFetch([]);
      await Promise.all([a, b]);

      expect(mockProvider.getOrderFills).toHaveBeenCalledTimes(1);
    });

    it('returns cached result for second getOrders call within TTL', async () => {
      mockProvider.getOrders.mockResolvedValue([]);

      await marketDataService.getOrders({
        provider: mockProvider,
        context: mockContext,
      });
      await marketDataService.getOrders({
        provider: mockProvider,
        context: mockContext,
      });

      expect(mockProvider.getOrders).toHaveBeenCalledTimes(1);
    });

    it('bypasses cache when forceRefresh is true on getFunding', async () => {
      mockProvider.getFunding.mockResolvedValue([]);

      await marketDataService.getFunding({
        provider: mockProvider,
        context: mockContext,
      });
      await marketDataService.getFunding({
        provider: mockProvider,
        context: mockContext,
        forceRefresh: true,
      });

      expect(mockProvider.getFunding).toHaveBeenCalledTimes(2);
    });

    it('bypasses coalesce for paginated getOrderFills (limit/endTime)', async () => {
      mockProvider.getOrderFills.mockResolvedValue([]);

      await marketDataService.getOrderFills({
        provider: mockProvider,
        params: { limit: 50 },
        context: mockContext,
      });
      await marketDataService.getOrderFills({
        provider: mockProvider,
        params: { limit: 50 },
        context: mockContext,
      });

      expect(mockProvider.getOrderFills).toHaveBeenCalledTimes(2);
    });

    it('buckets getOrderFills by startTime day so 90d and all-history callers do not collide', async () => {
      mockProvider.getOrderFills
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);

      // Caller A — unbounded (no startTime)
      await marketDataService.getOrderFills({
        provider: mockProvider,
        params: { aggregateByTime: false },
        context: mockContext,
      });
      // Caller B — 90-day window (startTime set)
      await marketDataService.getOrderFills({
        provider: mockProvider,
        params: {
          aggregateByTime: false,
          startTime: Date.now() - 90 * 86_400_000,
        },
        context: mockContext,
      });

      expect(mockProvider.getOrderFills).toHaveBeenCalledTimes(2);
    });

    it('keys cache by resolved account so account switch does not serve stale data', async () => {
      mockProvider.getOrders.mockResolvedValue([]);

      // Caller A — resolved account 0x...001
      (mockProvider.getCurrentAccountId as Mock).mockResolvedValueOnce(
        'eip155:1:0x0000000000000000000000000000000000000001',
      );
      await marketDataService.getOrders({
        provider: mockProvider,
        context: mockContext,
      });

      // Caller B — resolved account 0x...002 (user switched accounts)
      (mockProvider.getCurrentAccountId as Mock).mockResolvedValueOnce(
        'eip155:1:0x0000000000000000000000000000000000000002',
      );
      await marketDataService.getOrders({
        provider: mockProvider,
        context: mockContext,
      });

      // Two distinct accounts must each trigger a real fetch rather than
      // sharing a single cached payload via a 'default' sentinel key.
      expect(mockProvider.getOrders).toHaveBeenCalledTimes(2);
    });
  });

  describe('getAccountState', () => {
    it('fetches account state and updates state', async () => {
      const mockAccountState: AccountState = {
        spendableBalance: '10000',
        withdrawableBalance: '10000',
        totalBalance: '15000',
        marginUsed: '5000',
        unrealizedPnl: '1000',
        returnOnEquity: '0.2',
      };
      mockProvider.getAccountState.mockResolvedValue(mockAccountState);

      const result = await marketDataService.getAccountState({
        provider: mockProvider,
        context: mockContext,
      });

      expect(result).toEqual(mockAccountState);
      expect(mockContext.stateManager?.update).toHaveBeenCalled();
      expect(mockDeps.tracer.trace).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Perps Get Account State' }),
      );
    });

    it('does not commit a response from a previous venue', async () => {
      const staleAccountState: AccountState = {
        spendableBalance: '10000',
        withdrawableBalance: '10000',
        totalBalance: '15000',
        marginUsed: '5000',
        unrealizedPnl: '1000',
        returnOnEquity: '0.2',
        providerId: 'hyperliquid',
      };
      mockProvider.getAccountState.mockResolvedValue(staleAccountState);
      const context: ServiceContext = {
        ...mockContext,
        accountDataContext: {
          isCurrent: (accountState) => accountState.providerId === 'lighter',
        },
      };

      const result = await marketDataService.getAccountState({
        provider: mockProvider,
        context,
      });

      // The caller still receives the response, but it must not overwrite the
      // current venue's snapshot.
      expect(result).toEqual(staleAccountState);
      expect(mockContext.stateManager?.update).not.toHaveBeenCalled();
    });

    it('throws error when account state is null', async () => {
      mockProvider.getAccountState.mockResolvedValue(null as never);

      await expect(
        marketDataService.getAccountState({
          provider: mockProvider,
          context: mockContext,
        }),
      ).rejects.toThrow(
        'Failed to get account state: received null/undefined response',
      );

      expect(mockDeps.logger.error).toHaveBeenCalled();
    });

    it('handles errors and updates error state', async () => {
      const mockError = new Error('Account fetch failed');
      mockProvider.getAccountState.mockRejectedValue(mockError);

      await expect(
        marketDataService.getAccountState({
          provider: mockProvider,
          context: mockContext,
        }),
      ).rejects.toThrow('Account fetch failed');

      expect(mockContext.stateManager?.update).toHaveBeenCalled();
      expect(mockDeps.tracer.endTrace).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            success: false,
            error: 'Account fetch failed',
          }),
        }),
      );
    });

    it('passes source param in trace tags', async () => {
      const mockAccountState: AccountState = {
        spendableBalance: '10000',
        withdrawableBalance: '10000',
        totalBalance: '15000',
        marginUsed: '5000',
        unrealizedPnl: '1000',
        returnOnEquity: '0.2',
      };
      mockProvider.getAccountState.mockResolvedValue(mockAccountState);

      await marketDataService.getAccountState({
        provider: mockProvider,
        params: { source: 'user-action' },
        context: mockContext,
      });

      expect(mockDeps.tracer.trace).toHaveBeenCalledWith(
        expect.objectContaining({
          tags: expect.objectContaining({ source: 'user-action' }),
        }),
      );
    });
  });

  describe('getHistoricalPortfolio', () => {
    it('fetches historical portfolio data successfully', async () => {
      const mockResult = {
        accountValue1dAgo: '9500',
        timestamp: Date.now(),
      };
      mockProvider.getHistoricalPortfolio.mockResolvedValue(mockResult);

      const result = await marketDataService.getHistoricalPortfolio({
        provider: mockProvider,
        context: mockContext,
      });

      expect(result).toEqual(mockResult);
      expect(mockDeps.tracer.trace).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Perps Get Historical Portfolio' }),
      );
    });

    it('throws error when provider does not support historical portfolio', async () => {
      const providerWithoutMethod = {
        ...mockProvider,
        getHistoricalPortfolio: undefined,
      };

      await expect(
        marketDataService.getHistoricalPortfolio({
          provider: providerWithoutMethod as never,
          context: mockContext,
        }),
      ).rejects.toThrow('Historical portfolio not supported by provider');
    });

    it('handles errors and updates error state', async () => {
      const mockError = new Error('Portfolio data error');
      mockProvider.getHistoricalPortfolio.mockRejectedValue(mockError);

      await expect(
        marketDataService.getHistoricalPortfolio({
          provider: mockProvider,
          context: mockContext,
        }),
      ).rejects.toThrow('Portfolio data error');

      expect(mockContext.stateManager?.update).toHaveBeenCalled();
      expect(mockDeps.logger.error).toHaveBeenCalled();
    });
  });

  describe('getMarkets', () => {
    it('fetches markets successfully', async () => {
      const mockMarkets: MarketInfo[] = [
        { name: 'BTC', szDecimals: 5, maxLeverage: 20, marginTableId: 1 },
        { name: 'ETH', szDecimals: 4, maxLeverage: 15, marginTableId: 2 },
      ];
      mockProvider.getMarkets.mockResolvedValue(mockMarkets);

      const result = await marketDataService.getMarkets({
        provider: mockProvider,
        context: mockContext,
      });

      expect(result).toEqual(mockMarkets);
      expect(mockContext.stateManager?.update).toHaveBeenCalled();
      expect(mockDeps.tracer.trace).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Perps Get Markets' }),
      );
    });

    it('includes symbol count in trace tags when symbols provided', async () => {
      mockProvider.getMarkets.mockResolvedValue([]);

      await marketDataService.getMarkets({
        provider: mockProvider,
        params: { symbols: ['BTC', 'ETH', 'SOL'] },
        context: mockContext,
      });

      expect(mockDeps.tracer.trace).toHaveBeenCalledWith(
        expect.objectContaining({
          tags: expect.objectContaining({ symbolCount: '3' }),
        }),
      );
    });

    it('handles market fetch errors and updates state', async () => {
      const mockError = new Error('Markets unavailable');
      mockProvider.getMarkets.mockRejectedValue(mockError);

      await expect(
        marketDataService.getMarkets({
          provider: mockProvider,
          context: mockContext,
        }),
      ).rejects.toThrow('Markets unavailable');

      expect(mockContext.stateManager?.update).toHaveBeenCalled();
      expect(mockDeps.logger.error).toHaveBeenCalled();
    });
  });

  describe('getAvailableDexs', () => {
    it('fetches available DEXs when supported', async () => {
      const mockDexs = ['hyperliquid', 'vertex'];
      const providerWithDexs = {
        ...mockProvider,
        getAvailableDexs: vi.fn().mockResolvedValue(mockDexs),
      };

      const result = await marketDataService.getAvailableDexs({
        provider: providerWithDexs as never,
        context: mockContext,
      });

      expect(result).toEqual(mockDexs);
    });

    it('throws error when provider does not support HIP-3 DEXs', async () => {
      const providerWithoutDexs = {
        ...mockProvider,
        getAvailableDexs: undefined,
      };

      await expect(
        marketDataService.getAvailableDexs({
          provider: providerWithoutDexs as never,
          context: mockContext,
        }),
      ).rejects.toThrow('Provider does not support HIP-3 DEXs');

      expect(mockDeps.logger.error).toHaveBeenCalled();
    });
  });

  describe('calculateLiquidationPrice', () => {
    it('calculates liquidation price successfully', async () => {
      const params = {
        entryPrice: 50000,
        leverage: 10,
        direction: 'long' as const,
        positionSize: 0.5,
      };
      mockProvider.calculateLiquidationPrice.mockResolvedValue('45000');

      const result = await marketDataService.calculateLiquidationPrice({
        provider: mockProvider,
        params,
        context: mockContext,
      });

      expect(result).toBe('45000');
      expect(mockProvider.calculateLiquidationPrice).toHaveBeenCalledWith(
        params,
      );
    });

    it('handles calculation errors', async () => {
      const params = {
        entryPrice: 50000,
        leverage: 10,
        direction: 'long' as const,
        positionSize: 0.5,
      };
      const mockError = new Error('Calculation failed');
      mockProvider.calculateLiquidationPrice.mockRejectedValue(mockError);

      await expect(
        marketDataService.calculateLiquidationPrice({
          provider: mockProvider,
          params,
          context: mockContext,
        }),
      ).rejects.toThrow('Calculation failed');

      expect(mockDeps.logger.error).toHaveBeenCalled();
    });
  });

  describe('previewPositionModify', () => {
    it('delegates to the provider', async () => {
      const params = {
        position: createMockPosition({
          leverage: { type: 'isolated' as const, value: 5 },
        }),
        direction: 'long' as const,
        size: '0.1',
        price: '50000',
        leverage: 10,
      };
      mockProvider.previewPositionModify.mockResolvedValue({
        status: 'none',
      });

      const result = await marketDataService.previewPositionModify({
        provider: mockProvider,
        params,
        context: mockContext,
      });

      expect(result).toEqual({ status: 'none' });
      expect(mockProvider.previewPositionModify).toHaveBeenCalledWith(params);
    });
  });

  describe('estimateCrossLiquidation', () => {
    const params = {
      symbol: 'BTC',
      direction: 'long' as const,
      size: '0.1',
      entryPrice: '50000',
      leverage: 10,
    };

    it('delegates to the provider', async () => {
      mockProvider.estimateCrossLiquidation = vi
        .fn()
        .mockResolvedValue({ status: 'price', price: '45000' });

      expect(
        await marketDataService.estimateCrossLiquidation({
          provider: mockProvider,
          params,
        }),
      ).toStrictEqual({ status: 'price', price: '45000' });
      expect(mockProvider.estimateCrossLiquidation).toHaveBeenCalledWith(
        params,
      );
    });

    it('is unavailable for a provider without the estimate', async () => {
      delete mockProvider.estimateCrossLiquidation;

      expect(
        await marketDataService.estimateCrossLiquidation({
          provider: mockProvider,
          params,
        }),
      ).toStrictEqual({ status: 'unavailable', reason: 'provider' });
    });

    it('logs and resolves unavailable when the provider rejects', async () => {
      mockProvider.estimateCrossLiquidation = vi
        .fn()
        .mockRejectedValue(new Error('venue down'));

      expect(
        await marketDataService.estimateCrossLiquidation({
          provider: mockProvider,
          params,
        }),
      ).toStrictEqual({ status: 'unavailable', reason: 'provider' });
      expect(mockDeps.logger.error).toHaveBeenCalled();
    });
  });

  describe('calculateMaintenanceMargin', () => {
    it('calculates maintenance margin successfully', async () => {
      const params = {
        asset: 'BTC',
        positionSize: 0.5,
      };
      mockProvider.calculateMaintenanceMargin.mockResolvedValue(500);

      const result = await marketDataService.calculateMaintenanceMargin({
        provider: mockProvider,
        params,
        context: mockContext,
      });

      expect(result).toBe(500);
    });

    it('handles maintenance margin errors', async () => {
      const params = {
        asset: 'BTC',
        positionSize: 0.5,
      };
      const mockError = new Error('Margin calculation error');
      mockProvider.calculateMaintenanceMargin.mockRejectedValue(mockError);

      await expect(
        marketDataService.calculateMaintenanceMargin({
          provider: mockProvider,
          params,
          context: mockContext,
        }),
      ).rejects.toThrow('Margin calculation error');

      expect(mockDeps.logger.error).toHaveBeenCalled();
    });
  });

  describe('getMaxLeverage', () => {
    it('fetches max leverage for asset', async () => {
      mockProvider.getMaxLeverage.mockResolvedValue(20);

      const result = await marketDataService.getMaxLeverage({
        provider: mockProvider,
        asset: 'BTC',
        context: mockContext,
      });

      expect(result).toBe(20);
      expect(mockProvider.getMaxLeverage).toHaveBeenCalledWith('BTC');
    });

    it('forwards an explicit provider route', async () => {
      mockProvider.getMaxLeverage.mockResolvedValue(17);

      const result = await marketDataService.getMaxLeverage({
        provider: mockProvider,
        asset: 'BTC',
        providerId: 'lighter',
        context: mockContext,
      });

      expect(result).toBe(17);
      expect(mockProvider.getMaxLeverage).toHaveBeenCalledWith(
        'BTC',
        'lighter',
      );
    });

    it('handles max leverage errors', async () => {
      const mockError = new Error('Asset not found');
      mockProvider.getMaxLeverage.mockRejectedValue(mockError);

      await expect(
        marketDataService.getMaxLeverage({
          provider: mockProvider,
          asset: 'INVALID',
          context: mockContext,
        }),
      ).rejects.toThrow('Asset not found');

      expect(mockDeps.logger.error).toHaveBeenCalled();
    });
  });

  describe('calculateFees', () => {
    it('calculates fees successfully', async () => {
      const params: FeeCalculationParams = {
        orderType: 'market',
        symbol: 'BTC',
        amount: '0.1',
        isMaker: false,
      };
      const mockFees: FeeCalculationResult = {
        feeRate: 0.0005,
        feeAmount: 2.5,
        protocolFeeRate: 0.0003,
        protocolFeeAmount: 1.5,
        metamaskFeeRate: 0.0002,
      };
      mockProvider.calculateFees.mockResolvedValue(mockFees);

      const result = await marketDataService.calculateFees({
        provider: mockProvider,
        params,
        context: mockContext,
      });

      expect(result).toEqual(mockFees);
    });

    it('returns only the winning source from the operation that reprices each preview', async () => {
      const resolutions: PerpsFeeResolution[] = [
        {
          source: 'rewards',
          feeBips: 3.5,
          discountBips: 6500,
          subscription: { eligible: false, reason: 'no-source' },
        },
        {
          source: 'grant',
          feeBips: 2,
          discountBips: 8000,
          subscription: { eligible: false, reason: 'no-source' },
        },
        {
          source: 'subscription',
          feeBips: 0,
          discountBips: 10000,
          subscription: { eligible: true, reason: 'eligible' },
        },
        {
          source: 'default',
          feeBips: 10,
          discountBips: undefined,
          subscription: { eligible: false, reason: 'no-source' },
        },
      ];
      mockProvider.calculateFees.mockResolvedValue({
        metamaskFeeRate: 0.001,
        protocolFeeRate: 0.00045,
      });
      for (const resolution of resolutions) {
        const result = await marketDataService.calculateFees({
          provider: mockProvider,
          params: {
            orderType: 'market',
            symbol: 'BTC',
            amount: '1000',
            isMaker: false,
          },
          context: { ...mockContext, feeResolution: resolution },
        });
        expect(result.feeSource).toBe(resolution.source);
        expect(result).not.toHaveProperty('feeResolution');
        const expectedMetamaskFeeRate =
          quantizeBuilderFeeTenthsBps(resolution.discountBips ?? 0) / 100000;
        expect(result.metamaskFeeRate).toBe(expectedMetamaskFeeRate);
        expect(result.feeRate).toBeCloseTo(expectedMetamaskFeeRate + 0.00045);
        expect(result.feeAmount).toBeCloseTo(
          (expectedMetamaskFeeRate + 0.00045) * 1000,
        );
      }
      expect(mockProvider.calculateFees).toHaveBeenCalledTimes(
        resolutions.length,
      );
    });

    it.each([
      { rate: undefined, policy: undefined, applies: false },
      { rate: undefined, policy: true, applies: false },
      { rate: 0, policy: undefined, applies: false },
      { rate: 0, policy: false, applies: false },
      { rate: 0, policy: true, applies: true },
      { rate: 0.001, policy: false, applies: false },
    ])(
      'only reprices and attributes applicable builder fee previews ($rate, $policy)',
      async ({ rate, policy, applies }) => {
        const resolution: PerpsFeeResolution = {
          source: 'rewards',
          feeBips: 3.5,
          discountBips: 6500,
          subscription: { eligible: false, reason: 'no-source' },
        };
        mockProvider.calculateFees.mockResolvedValue({
          metamaskFeeRate: rate,
          chargesMetamaskBuilderFee: policy,
        });
        const result = await marketDataService.calculateFees({
          provider: mockProvider,
          params: {
            orderType: 'market',
            symbol: 'BTC',
            amount: '1000',
            isMaker: false,
          },
          context: { ...mockContext, feeResolution: resolution },
        });
        if (applies) {
          expect(result.feeSource).toBe('rewards');
          expect(result.metamaskFeeRate).toBeCloseTo(0.00035);
        } else {
          expect(result).not.toHaveProperty('feeSource');
          expect(result.metamaskFeeRate).toBe(rate);
        }
        expect(result).not.toHaveProperty('feeResolution');
      },
    );

    it('surfaces subscription eligibility and remainingNotionalUsd on the fee preview', async () => {
      const params: FeeCalculationParams = {
        orderType: 'market',
        symbol: 'BTC',
        amount: '1000',
        isMaker: false,
      };
      const mockFees: FeeCalculationResult = {
        feeRate: 0.0015,
        feeAmount: 1.5,
        protocolFeeRate: 0.00045,
        metamaskFeeRate: 0.001,
      };
      mockProvider.calculateFees.mockResolvedValue(mockFees);

      const result = await marketDataService.calculateFees({
        provider: mockProvider,
        params,
        context: {
          ...mockContext,
          subscriptionFeeWaiver: {
            eligible: true,
            reason: 'eligible',
            remainingNotionalUsd: 2500,
          },
        },
      });

      expect(result).toStrictEqual({
        ...mockFees,
        subscription: {
          eligible: true,
          reason: 'eligible',
          remainingNotionalUsd: 2500,
        },
      });
    });

    it('reads the fee preview waiver status without any side effects', async () => {
      const params: FeeCalculationParams = {
        orderType: 'market',
        symbol: 'BTC',
        amount: '1000',
        isMaker: false,
      };
      const mockFees: FeeCalculationResult = {
        feeRate: 0.0015,
        feeAmount: 1.5,
        protocolFeeRate: 0.00045,
        metamaskFeeRate: 0.001,
      };
      mockProvider.calculateFees.mockResolvedValue(mockFees);
      const waiver = {
        eligible: true,
        reason: 'eligible' as const,
        remainingNotionalUsd: 2500,
      };

      const result = await marketDataService.calculateFees({
        provider: mockProvider,
        params,
        context: { ...mockContext, subscriptionFeeWaiver: waiver },
      });

      // The quoted rates are untouched, the cap is not mutated, and the
      // provider is asked exactly once for the same params.
      expect(result.feeRate).toBe(mockFees.feeRate);
      expect(result.metamaskFeeRate).toBe(mockFees.metamaskFeeRate);
      expect(result.protocolFeeRate).toBe(mockFees.protocolFeeRate);
      expect(waiver).toStrictEqual({
        eligible: true,
        reason: 'eligible',
        remainingNotionalUsd: 2500,
      });
      expect(mockProvider.calculateFees).toHaveBeenCalledTimes(1);
      expect(mockProvider.calculateFees).toHaveBeenCalledWith(params);
    });

    it('omits the subscription preview when no waiver status is provided', async () => {
      const params: FeeCalculationParams = {
        orderType: 'market',
        symbol: 'BTC',
        amount: '1000',
        isMaker: false,
      };
      const mockFees: FeeCalculationResult = { feeRate: 0.0015 };
      mockProvider.calculateFees.mockResolvedValue(mockFees);

      const result = await marketDataService.calculateFees({
        provider: mockProvider,
        params,
        context: mockContext,
      });

      expect(result).toStrictEqual(mockFees);
    });

    it('handles fee calculation errors', async () => {
      const params: FeeCalculationParams = {
        orderType: 'limit',
        symbol: 'BTC',
        amount: '0.1',
        isMaker: true,
      };
      const mockError = new Error('Fee calculation failed');
      mockProvider.calculateFees.mockRejectedValue(mockError);

      await expect(
        marketDataService.calculateFees({
          provider: mockProvider,
          params,
          context: mockContext,
        }),
      ).rejects.toThrow('Fee calculation failed');

      expect(mockDeps.logger.error).toHaveBeenCalled();
    });
  });

  describe('validateOrder', () => {
    it('validates order successfully', async () => {
      const params = {
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        orderType: 'market' as const,
      };
      const mockResult = { isValid: true };
      mockProvider.validateOrder.mockResolvedValue(mockResult);

      const result = await marketDataService.validateOrder({
        provider: mockProvider,
        params,
        context: mockContext,
      });

      expect(result).toEqual(mockResult);
    });

    it('returns validation error when order invalid', async () => {
      const params = {
        symbol: 'BTC',
        isBuy: true,
        size: '0.001',
        orderType: 'market' as const,
      };
      const mockResult = { isValid: false, error: 'Size too small' };
      mockProvider.validateOrder.mockResolvedValue(mockResult);

      const result = await marketDataService.validateOrder({
        provider: mockProvider,
        params,
        context: mockContext,
      });

      expect(result).toEqual(mockResult);
    });

    it('handles validation errors', async () => {
      const params = {
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        orderType: 'market' as const,
      };
      const mockError = new Error('Validation service unavailable');
      mockProvider.validateOrder.mockRejectedValue(mockError);

      await expect(
        marketDataService.validateOrder({
          provider: mockProvider,
          params,
          context: mockContext,
        }),
      ).rejects.toThrow('Validation service unavailable');

      expect(mockDeps.logger.error).toHaveBeenCalled();
    });
  });

  describe('validateClosePosition', () => {
    it('validates close position request', async () => {
      const params = {
        symbol: 'BTC',
        size: '0.5',
      };
      const mockResult = { isValid: true };
      mockProvider.validateClosePosition.mockResolvedValue(mockResult);

      const result = await marketDataService.validateClosePosition({
        provider: mockProvider,
        params,
        context: mockContext,
      });

      expect(result).toEqual(mockResult);
    });

    it('returns error when close position invalid', async () => {
      const params = {
        symbol: 'BTC',
        size: '10',
      };
      const mockResult = { isValid: false, error: 'Position size mismatch' };
      mockProvider.validateClosePosition.mockResolvedValue(mockResult);

      const result = await marketDataService.validateClosePosition({
        provider: mockProvider,
        params,
        context: mockContext,
      });

      expect(result).toEqual(mockResult);
    });
  });

  describe('getWithdrawalRoutes', () => {
    it('fetches withdrawal routes successfully', () => {
      const mockRoutes: AssetRoute[] = [
        {
          assetId:
            'eip155:42161/erc20:0xaf88d065e77c8cC2239327C5EDb3A432268e5831/default',
          chainId: 'eip155:42161',
          contractAddress: '0xBridgeAddress',
          constraints: { minAmount: '10' },
        },
      ];
      mockProvider.getWithdrawalRoutes.mockReturnValue(mockRoutes);

      const result = marketDataService.getWithdrawalRoutes({
        provider: mockProvider,
      });

      expect(result).toEqual(mockRoutes);
    });

    it('returns empty array on error', () => {
      mockProvider.getWithdrawalRoutes.mockImplementation(() => {
        throw new Error('Routes unavailable');
      });

      const result = marketDataService.getWithdrawalRoutes({
        provider: mockProvider,
      });

      // Silent fail - withdrawal routes are not critical
      expect(result).toEqual([]);
    });
  });

  describe('getBlockExplorerUrl', () => {
    it('returns block explorer URL without address', () => {
      mockProvider.getBlockExplorerUrl.mockReturnValue(
        'https://explorer.example.com',
      );

      const result = marketDataService.getBlockExplorerUrl({
        provider: mockProvider,
      });

      expect(result).toBe('https://explorer.example.com');
    });

    it('returns block explorer URL with address', () => {
      const address = '0x1234';
      mockProvider.getBlockExplorerUrl.mockReturnValue(
        `https://explorer.example.com/address/${address}`,
      );

      const result = marketDataService.getBlockExplorerUrl({
        provider: mockProvider,
        address,
      });

      expect(result).toBe(`https://explorer.example.com/address/${address}`);
      expect(mockProvider.getBlockExplorerUrl).toHaveBeenCalledWith(address);
    });
  });

  describe('fetchHistoricalCandles', () => {
    const mockCandleData: CandleData = {
      symbol: 'BTC',
      interval: '1h' as CandlePeriod,
      candles: [
        {
          time: 1700000000,
          open: '50000',
          high: '51000',
          low: '49500',
          close: '50500',
          volume: '1000',
        },
      ],
    };

    it('fetches historical candles successfully', async () => {
      mockProvider.fetchHistoricalCandles = vi
        .fn()
        .mockResolvedValue(mockCandleData);

      const result = await marketDataService.fetchHistoricalCandles({
        provider: mockProvider,
        symbol: 'BTC',
        interval: '1h' as CandlePeriod,
        limit: 100,
        context: mockContext,
      });

      expect(result).toEqual(mockCandleData);
      expect(mockProvider.fetchHistoricalCandles).toHaveBeenCalledWith({
        symbol: 'BTC',
        interval: '1h',
        limit: 100,
        endTime: undefined,
      });
      expect(mockDeps.tracer.trace).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Perps Fetch Historical Candles' }),
      );
      expect(mockDeps.tracer.endTrace).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Perps Fetch Historical Candles',
          data: { success: true },
        }),
      );
    });

    it('forwards providerId to the provider', async () => {
      mockProvider.fetchHistoricalCandles = vi
        .fn()
        .mockResolvedValue(mockCandleData);

      await marketDataService.fetchHistoricalCandles({
        provider: mockProvider,
        symbol: 'BTC',
        interval: '1h' as CandlePeriod,
        limit: 100,
        providerId: 'lighter',
        context: mockContext,
      });

      expect(mockProvider.fetchHistoricalCandles).toHaveBeenCalledWith({
        symbol: 'BTC',
        interval: '1h',
        limit: 100,
        endTime: undefined,
        providerId: 'lighter',
      });
    });

    it('throws error when provider lacks clientService support', async () => {
      const providerWithoutClient = { ...mockProvider };

      await expect(
        marketDataService.fetchHistoricalCandles({
          provider: providerWithoutClient,
          symbol: 'BTC',
          interval: '1h' as CandlePeriod,
          context: mockContext,
        }),
      ).rejects.toThrow('Historical candles not supported by provider');

      expect(mockDeps.logger.error).toHaveBeenCalled();
      expect(mockDeps.tracer.endTrace).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ success: false }),
        }),
      );
    });

    it('updates error state on failure', async () => {
      const mockError = new Error('Network timeout');
      mockProvider.fetchHistoricalCandles = vi
        .fn()
        .mockRejectedValue(mockError);

      await expect(
        marketDataService.fetchHistoricalCandles({
          provider: mockProvider,
          symbol: 'BTC',
          interval: '1h' as CandlePeriod,
          context: mockContext,
        }),
      ).rejects.toThrow('Network timeout');

      expect(mockContext.stateManager?.update).toHaveBeenCalled();
    });

    it('skips Sentry logging for abort errors', async () => {
      const abortError = new Error('The operation was aborted');
      abortError.name = 'AbortError';
      mockProvider.fetchHistoricalCandles = vi
        .fn()
        .mockRejectedValue(abortError);

      await expect(
        marketDataService.fetchHistoricalCandles({
          provider: mockProvider,
          symbol: 'BTC',
          interval: '1h' as CandlePeriod,
          context: mockContext,
        }),
      ).rejects.toThrow();

      expect(mockDeps.logger.error).not.toHaveBeenCalled();
      expect(mockContext.stateManager?.update).not.toHaveBeenCalled();
    });

    it('logs to Sentry for real fetch failures', async () => {
      const networkError = new Error('Network timeout');
      mockProvider.fetchHistoricalCandles = vi
        .fn()
        .mockRejectedValue(networkError);

      await expect(
        marketDataService.fetchHistoricalCandles({
          provider: mockProvider,
          symbol: 'BTC',
          interval: '1h' as CandlePeriod,
          context: mockContext,
        }),
      ).rejects.toThrow('Network timeout');

      expect(mockDeps.logger.error).toHaveBeenCalled();
    });
  });

  describe('Terminal API integration', () => {
    let mockTerminalService: Mocked<PerpsTerminalMarketService>;
    let serviceWithTerminal: MarketDataService;

    const terminalMarkets: MarketInfo[] = [
      { name: 'BTC', szDecimals: 5, maxLeverage: 50, marginTableId: 0 },
      { name: 'ETH', szDecimals: 4, maxLeverage: 25, marginTableId: 1 },
    ];

    const terminalMetadata = new Map<string, TerminalAssetMetadata>([
      [
        'BTC',
        {
          name: 'Bitcoin',
          description: 'The original cryptocurrency and largest by market cap.',
          keywords: ['crypto', 'layer-1'],
          tags: ['top-10'],
          categories: ['crypto'],
          marketType: 'crypto',
        },
      ],
      [
        'ETH',
        {
          name: 'Ethereum',
          keywords: ['defi'],
        },
      ],
    ]);

    beforeEach(() => {
      mockDeps.terminalApi = {
        marketDataUrl: 'https://terminal.test/v1/perpetuals',
      };
      mockTerminalService = {
        fetchMarkets: vi.fn(),
        fetchGlobalSnapshot: vi.fn(),
        clearCache: vi.fn(),
        logError: vi.fn(),
      };

      serviceWithTerminal = new MarketDataService({
        ...mockDeps,
        terminalMarketService: mockTerminalService,
      });
    });

    describe('getMarkets with useTerminalApi', () => {
      it('uses terminal API when flag is enabled and returns data', async () => {
        mockTerminalService.fetchMarkets.mockResolvedValue({
          markets: terminalMarkets,
          metadata: terminalMetadata,
        });

        const result = await serviceWithTerminal.getMarkets({
          provider: mockProvider,
          params: { useTerminalApi: true },
          context: mockContext,
        });

        expect(result).toEqual(terminalMarkets);
        expect(mockTerminalService.fetchMarkets).toHaveBeenCalled();
        expect(mockProvider.getMarkets).not.toHaveBeenCalled();
      });

      it('falls back to provider when terminal API fails', async () => {
        const providerMarkets: MarketInfo[] = [
          { name: 'BTC', szDecimals: 5, maxLeverage: 50, marginTableId: 0 },
        ];
        mockTerminalService.fetchMarkets.mockRejectedValue(
          new Error('Terminal API down'),
        );
        mockProvider.getMarkets.mockResolvedValue(providerMarkets);

        const result = await serviceWithTerminal.getMarkets({
          provider: mockProvider,
          params: { useTerminalApi: true },
          context: mockContext,
        });

        expect(result).toEqual(providerMarkets);
        expect(mockTerminalService.logError).toHaveBeenCalledWith(
          expect.any(Error),
          'getMarkets',
        );
      });

      it('falls back to provider when terminal API returns empty', async () => {
        const providerMarkets: MarketInfo[] = [
          { name: 'BTC', szDecimals: 5, maxLeverage: 50, marginTableId: 0 },
        ];
        mockTerminalService.fetchMarkets.mockResolvedValue({
          markets: [],
          metadata: new Map(),
        });
        mockProvider.getMarkets.mockResolvedValue(providerMarkets);

        const result = await serviceWithTerminal.getMarkets({
          provider: mockProvider,
          params: { useTerminalApi: true },
          context: mockContext,
        });

        expect(result).toEqual(providerMarkets);
      });

      it('uses provider when useTerminalApi is false', async () => {
        const providerMarkets: MarketInfo[] = [
          { name: 'BTC', szDecimals: 5, maxLeverage: 50, marginTableId: 0 },
        ];
        mockProvider.getMarkets.mockResolvedValue(providerMarkets);

        const result = await serviceWithTerminal.getMarkets({
          provider: mockProvider,
          params: { useTerminalApi: false },
          context: mockContext,
        });

        expect(result).toEqual(providerMarkets);
        expect(mockTerminalService.fetchMarkets).not.toHaveBeenCalled();
      });

      it('ignores useTerminalApi when the active provider is not HyperLiquid-backed', async () => {
        const providerMarkets: MarketInfo[] = [
          {
            name: 'ETH',
            szDecimals: 4,
            maxLeverage: 50,
            marginTableId: 0,
            minimumOrderSize: 10.16,
          },
        ];
        const lighterProvider = {
          ...mockProvider,
          protocolId: 'lighter',
          getMarkets: vi.fn().mockResolvedValue(providerMarkets),
        };

        const result = await serviceWithTerminal.getMarkets({
          provider: lighterProvider as unknown as typeof mockProvider,
          params: { useTerminalApi: true },
          context: mockContext,
        });

        expect(result).toEqual(providerMarkets);
        expect(mockTerminalService.fetchMarkets).not.toHaveBeenCalled();
        expect(lighterProvider.getMarkets).toHaveBeenCalled();
      });

      it('preserves aggregated provider markets instead of replacing them with HyperLiquid-only Terminal data', async () => {
        const providerMarkets: MarketInfo[] = [
          {
            name: 'BTC',
            szDecimals: 5,
            maxLeverage: 50,
            marginTableId: 0,
            providerId: 'hyperliquid',
          },
          {
            name: 'ETH',
            szDecimals: 4,
            maxLeverage: 25,
            marginTableId: 0,
            providerId: 'lighter',
          },
        ];
        const aggregatedProvider = {
          ...mockProvider,
          protocolId: 'aggregated',
          getMarkets: vi.fn().mockResolvedValue(providerMarkets),
        };

        const result = await serviceWithTerminal.getMarkets({
          provider: aggregatedProvider as unknown as typeof mockProvider,
          params: { useTerminalApi: true },
          context: mockContext,
        });

        expect(result).toEqual(providerMarkets);
        expect(mockTerminalService.fetchMarkets).not.toHaveBeenCalled();
        expect(aggregatedProvider.getMarkets).toHaveBeenCalled();
      });

      it('falls back to provider when symbol filter yields no terminal matches', async () => {
        mockTerminalService.fetchMarkets.mockResolvedValue({
          markets: terminalMarkets,
          metadata: terminalMetadata,
        });
        const providerMarkets: MarketInfo[] = [
          { name: 'DOGE', szDecimals: 2, maxLeverage: 10, marginTableId: 5 },
        ];
        mockProvider.getMarkets.mockResolvedValue(providerMarkets);

        const result = await serviceWithTerminal.getMarkets({
          provider: mockProvider,
          params: { useTerminalApi: true, symbols: ['DOGE'] },
          context: mockContext,
        });

        expect(result).toEqual(providerMarkets);
        expect(mockTerminalService.fetchMarkets).toHaveBeenCalled();
        expect(mockProvider.getMarkets).toHaveBeenCalled();
      });

      it('falls back to provider when dex filter yields no terminal matches', async () => {
        mockTerminalService.fetchMarkets.mockResolvedValue({
          markets: terminalMarkets,
          metadata: terminalMetadata,
        });
        const providerMarkets: MarketInfo[] = [
          {
            name: 'xyz:GOLD',
            szDecimals: 2,
            maxLeverage: 5,
            marginTableId: 10,
          },
        ];
        mockProvider.getMarkets.mockResolvedValue(providerMarkets);

        const result = await serviceWithTerminal.getMarkets({
          provider: mockProvider,
          params: { useTerminalApi: true, dex: 'xyz' },
          context: mockContext,
        });

        expect(result).toEqual(providerMarkets);
        expect(mockTerminalService.fetchMarkets).toHaveBeenCalled();
        expect(mockProvider.getMarkets).toHaveBeenCalled();
      });

      it('returns empty for broad unconstrained query when terminal has data', async () => {
        mockTerminalService.fetchMarkets.mockResolvedValue({
          markets: terminalMarkets,
          metadata: terminalMetadata,
        });

        const result = await serviceWithTerminal.getMarkets({
          provider: mockProvider,
          params: { useTerminalApi: true },
          context: mockContext,
        });

        expect(result).toEqual(terminalMarkets);
        expect(mockProvider.getMarkets).not.toHaveBeenCalled();
      });
    });

    describe('getMarkets with a configured global snapshot', () => {
      const snapshotInfos: MarketInfo[] = [
        { name: 'BTC', szDecimals: 5, maxLeverage: 50, marginTableId: 0 },
        { name: 'xyz:TSLA', szDecimals: 2, maxLeverage: 10, marginTableId: 0 },
      ];

      let fetchGlobalSnapshot: Mock;

      const snapshotContext = ({
        isCurrent = () => true,
        isMarketAllowed = () => true,
      }: {
        isCurrent?: () => boolean;
        isMarketAllowed?: (symbol: string) => boolean;
      } = {}): ServiceContext => ({
        ...mockContext,
        globalSnapshots: {
          hyperliquid: {
            request: {
              provider: 'hyperliquid',
              network: 'mainnet',
              enabledDexes: ['main', 'xyz'],
            },
            isCurrent,
            isMarketAllowed,
          },
        },
      });

      beforeEach(() => {
        if (mockDeps.terminalApi) {
          mockDeps.terminalApi.globalSnapshotUrl =
            'https://terminal.test/v4/perpetuals';
        }
        fetchGlobalSnapshot = vi.fn().mockResolvedValue({
          markets: [],
          marketInfos: snapshotInfos,
          expiresAt: Date.now() + 30_000,
        });
        mockTerminalService.fetchGlobalSnapshot = fetchGlobalSnapshot;
      });

      it('reads the snapshot cache and does not call /v1', async () => {
        const result = await serviceWithTerminal.getMarkets({
          provider: mockProvider,
          params: { useTerminalApi: true },
          context: snapshotContext(),
        });

        expect(result).toEqual(snapshotInfos);
        expect(fetchGlobalSnapshot).toHaveBeenCalledTimes(1);
        expect(mockTerminalService.fetchMarkets).not.toHaveBeenCalled();
        expect(mockProvider.getMarkets).not.toHaveBeenCalled();
      });

      it('applies the allowlist to the snapshot', async () => {
        const allowed = await serviceWithTerminal.getMarkets({
          provider: mockProvider,
          params: { useTerminalApi: true },
          context: snapshotContext(),
          isMarketAllowed: (symbol) => symbol === 'BTC',
        });

        expect(allowed).toEqual([snapshotInfos[0]]);
        expect(mockProvider.getMarkets).not.toHaveBeenCalled();
      });

      it.each([undefined, false, true])(
        'discovers markets outside snapshot DEXes with skipFilters and useTerminalApi=%s',
        async (useTerminalApi) => {
          const providerMarkets: MarketInfo[] = [
            ...snapshotInfos,
            {
              name: 'flx:TSLA',
              szDecimals: 2,
              maxLeverage: 10,
              marginTableId: 1,
            },
          ];
          mockProvider.getMarkets.mockResolvedValue(providerMarkets);
          const params = { skipFilters: true, useTerminalApi };

          const result = await serviceWithTerminal.getMarkets({
            provider: mockProvider,
            params,
            context: snapshotContext(),
            isMarketAllowed: (symbol) => symbol === 'BTC',
          });

          expect(result).toEqual(providerMarkets);
          expect(mockProvider.getMarkets).toHaveBeenCalledTimes(1);
          expect(mockProvider.getMarkets).toHaveBeenCalledWith(params);
          expect(fetchGlobalSnapshot).not.toHaveBeenCalled();
          expect(mockTerminalService.fetchMarkets).not.toHaveBeenCalled();
        },
      );

      it('applies dex and symbol filters to the snapshot list', async () => {
        const byDex = await serviceWithTerminal.getMarkets({
          provider: mockProvider,
          params: { dex: 'xyz' },
          context: snapshotContext(),
        });
        const bySymbol = await serviceWithTerminal.getMarkets({
          provider: mockProvider,
          params: { symbols: ['btc'] },
          context: snapshotContext(),
        });

        expect(byDex).toEqual([snapshotInfos[1]]);
        expect(bySymbol).toEqual([snapshotInfos[0]]);
        expect(mockProvider.getMarkets).not.toHaveBeenCalled();
      });

      it('returns an empty snapshot filter without calling the provider', async () => {
        const result = await serviceWithTerminal.getMarkets({
          provider: mockProvider,
          params: { symbols: ['DOGE'] },
          context: snapshotContext(),
        });

        expect(result).toEqual([]);
        expect(mockProvider.getMarkets).not.toHaveBeenCalled();
        expect(mockTerminalService.fetchMarkets).not.toHaveBeenCalled();
      });

      it('falls back to the provider when the snapshot is rejected', async () => {
        const providerMarkets: MarketInfo[] = [
          { name: 'BTC', szDecimals: 5, maxLeverage: 50, marginTableId: 0 },
        ];
        fetchGlobalSnapshot.mockRejectedValue(new Error('snapshot malformed'));
        mockProvider.getMarkets.mockResolvedValue(providerMarkets);

        const result = await serviceWithTerminal.getMarkets({
          provider: mockProvider,
          params: { useTerminalApi: true },
          context: snapshotContext(),
        });

        expect(result).toEqual(providerMarkets);
        expect(mockTerminalService.fetchMarkets).not.toHaveBeenCalled();
        expect(mockTerminalService.logError).toHaveBeenCalledWith(
          expect.any(Error),
          'getMarkets.globalSnapshot',
        );
      });

      it('uses the provider when a snapshot URL is set but the identity is not static', async () => {
        const providerMarkets: MarketInfo[] = [
          { name: 'BTC', szDecimals: 5, maxLeverage: 50, marginTableId: 0 },
        ];
        mockProvider.getMarkets.mockResolvedValue(providerMarkets);

        const result = await serviceWithTerminal.getMarkets({
          provider: mockProvider,
          params: { useTerminalApi: true },
          context: mockContext,
        });

        expect(result).toEqual(providerMarkets);
        expect(fetchGlobalSnapshot).not.toHaveBeenCalled();
        expect(mockTerminalService.fetchMarkets).not.toHaveBeenCalled();
      });

      it('reads the snapshot when useTerminalApi is omitted', async () => {
        const result = await serviceWithTerminal.getMarkets({
          provider: mockProvider,
          context: snapshotContext(),
        });

        expect(result).toEqual(snapshotInfos);
        expect(mockTerminalService.fetchMarkets).not.toHaveBeenCalled();
        expect(mockProvider.getMarkets).not.toHaveBeenCalled();
      });

      it('uses the legacy /v1 list when a snapshot service is injected without a URL', async () => {
        delete mockDeps.terminalApi?.globalSnapshotUrl;
        mockTerminalService.fetchMarkets.mockResolvedValue({
          markets: terminalMarkets,
          metadata: terminalMetadata,
        });

        const result = await serviceWithTerminal.getMarkets({
          provider: mockProvider,
          params: { useTerminalApi: true },
          context: snapshotContext(),
        });

        expect(result).toEqual(terminalMarkets);
        expect(mockTerminalService.fetchMarkets).toHaveBeenCalled();
        expect(fetchGlobalSnapshot).not.toHaveBeenCalled();
        expect(mockProvider.getMarkets).not.toHaveBeenCalled();
      });

      it('rejects when the snapshot context is already stale', async () => {
        const isCurrent = vi.fn((): boolean => false);

        await expect(
          serviceWithTerminal.getMarkets({
            provider: mockProvider,
            context: snapshotContext({ isCurrent }),
          }),
        ).rejects.toThrow('snapshot context changed');

        expect(fetchGlobalSnapshot).not.toHaveBeenCalled();
        expect(mockProvider.getMarkets).not.toHaveBeenCalled();
        expect(mockTerminalService.logError).not.toHaveBeenCalled();
      });

      it('rejects a snapshot context race without calling the provider', async () => {
        const isCurrent = vi
          .fn()
          .mockReturnValueOnce(true)
          .mockReturnValueOnce(false);

        await expect(
          serviceWithTerminal.getMarkets({
            provider: mockProvider,
            context: snapshotContext({ isCurrent }),
          }),
        ).rejects.toThrow('snapshot context changed');

        expect(mockProvider.getMarkets).not.toHaveBeenCalled();
        expect(mockTerminalService.fetchMarkets).not.toHaveBeenCalled();
      });

      it('rejects when a failed snapshot fetch also races with a context change', async () => {
        fetchGlobalSnapshot.mockRejectedValue(
          new Error('snapshot network failure'),
        );
        const isCurrent = vi
          .fn()
          .mockReturnValueOnce(true)
          .mockReturnValueOnce(false);

        await expect(
          serviceWithTerminal.getMarkets({
            provider: mockProvider,
            context: snapshotContext({ isCurrent }),
          }),
        ).rejects.toThrow('snapshot context changed');

        expect(mockProvider.getMarkets).not.toHaveBeenCalled();
        expect(mockTerminalService.logError).not.toHaveBeenCalled();
      });

      it('falls back to the provider when the snapshot expires', async () => {
        const providerMarkets: MarketInfo[] = [
          { name: 'BTC', szDecimals: 5, maxLeverage: 50, marginTableId: 0 },
        ];
        fetchGlobalSnapshot.mockResolvedValue({
          markets: [],
          marketInfos: snapshotInfos,
          expiresAt: Date.now() - 1,
        });
        mockProvider.getMarkets.mockResolvedValue(providerMarkets);

        const result = await serviceWithTerminal.getMarkets({
          provider: mockProvider,
          params: { useTerminalApi: true },
          context: snapshotContext(),
        });

        expect(result).toEqual(providerMarkets);
        expect(mockTerminalService.fetchMarkets).not.toHaveBeenCalled();
        expect(mockTerminalService.logError).toHaveBeenCalledWith(
          expect.objectContaining({
            message: 'Terminal global snapshot expired',
          }),
          'getMarkets.globalSnapshot',
        );
      });

      it('rejects a provider fallback when the snapshot context changes during the provider read', async () => {
        const providerMarkets: MarketInfo[] = [
          { name: 'BTC', szDecimals: 5, maxLeverage: 50, marginTableId: 0 },
        ];
        fetchGlobalSnapshot.mockRejectedValue(new Error('snapshot rejected'));
        let resolveProvider: ((markets: MarketInfo[]) => void) | undefined;
        const providerCalled = new Promise<void>((resolve) => {
          mockProvider.getMarkets.mockImplementation(
            () =>
              new Promise((resolveMarkets) => {
                resolveProvider = resolveMarkets;
                resolve();
              }),
          );
        });
        const isCurrent = vi
          .fn()
          .mockReturnValueOnce(true)
          .mockReturnValueOnce(true)
          .mockReturnValueOnce(false);

        const pending = serviceWithTerminal.getMarkets({
          provider: mockProvider,
          params: { useTerminalApi: true },
          context: snapshotContext({ isCurrent }),
        });
        await providerCalled;
        resolveProvider?.(providerMarkets);

        await expect(pending).rejects.toThrow('snapshot context changed');
        expect(mockProvider.getMarkets).toHaveBeenCalledTimes(1);
        expect(mockTerminalService.fetchMarkets).not.toHaveBeenCalled();
      });
    });

    describe('getMarketDataWithPrices with useTerminalApi', () => {
      const providerMarketData: PerpsMarketData[] = [
        {
          symbol: 'BTC',
          name: 'BTC',
          maxLeverage: '50x',
          price: '$50000.00',
          change24h: '+$500.00',
          change24hPercent: '+1.00%',
          volume: '$1000000',
        },
        {
          symbol: 'ETH',
          name: 'ETH',
          maxLeverage: '25x',
          price: '$3000.00',
          change24h: '+$30.00',
          change24hPercent: '+1.00%',
          volume: '$500000',
        },
      ];

      const createGlobalSnapshotContext = ({
        enabledDexes = ['main'],
        isCurrent = () => true,
        isMarketAllowed = () => true,
      }: {
        enabledDexes?: string[];
        isCurrent?: () => boolean;
        isMarketAllowed?: (symbol: string) => boolean;
      } = {}): ServiceContext => ({
        ...mockContext,
        globalSnapshots: {
          hyperliquid: {
            request: {
              provider: 'hyperliquid',
              network: 'mainnet',
              enabledDexes,
            },
            isCurrent,
            isMarketAllowed,
          },
        },
      });

      it('adopts a configured atomic snapshot independently of the legacy flag', async () => {
        const snapshotMarkets: PerpsMarketData[] = [
          {
            symbol: 'BTC',
            name: 'Bitcoin',
            maxLeverage: '50x',
            price: '$50001.00',
            change24h: '+$125.00',
            change24hPercent: '0.25%',
            volume: '$1000000',
          },
        ];
        mockTerminalService.fetchGlobalSnapshot?.mockResolvedValue({
          markets: snapshotMarkets,
          expiresAt: Date.now() + 30_000,
        });
        const isCurrent = vi.fn(() => true);

        const result = await serviceWithTerminal.getMarketDataWithPrices({
          provider: mockProvider,
          params: { useTerminalApi: false },
          context: createGlobalSnapshotContext({ isCurrent }),
        });

        expect(result).toStrictEqual(withVenue(snapshotMarkets, 'hyperliquid'));
        expect(mockTerminalService.fetchGlobalSnapshot).toHaveBeenCalledTimes(
          1,
        );
        expect(mockProvider.getMarketDataWithPrices).not.toHaveBeenCalled();
        expect(isCurrent).toHaveBeenCalledTimes(2);
      });

      it('falls back when a snapshot expires while being fetched', async () => {
        mockTerminalService.fetchGlobalSnapshot?.mockResolvedValue({
          markets: providerMarketData,
          expiresAt: Date.now() - 1,
        });
        mockProvider.getMarketDataWithPrices.mockResolvedValue(
          providerMarketData,
        );

        const result = await serviceWithTerminal.getMarketDataWithPrices({
          provider: mockProvider,
          context: createGlobalSnapshotContext(),
        });

        expect(result).toStrictEqual(
          withVenue(providerMarketData, 'hyperliquid'),
        );
        expect(mockProvider.getMarketDataWithPrices).toHaveBeenCalledTimes(1);
        expect(mockTerminalService.logError).toHaveBeenCalledWith(
          expect.objectContaining({
            message: 'Terminal global snapshot expired',
          }),
          'getMarketDataWithPrices.globalSnapshot',
        );
      });

      it.each([
        ['timeout', new Error('snapshot timeout')],
        ['malformed', new Error('snapshot malformed')],
        ['stale', new Error('snapshot stale')],
        ['context mismatch', new Error('snapshot identity mismatch')],
      ])(
        'falls back to the provider exactly once on %s',
        async (_name, error) => {
          mockTerminalService.fetchGlobalSnapshot?.mockRejectedValue(error);
          mockProvider.getMarketDataWithPrices.mockResolvedValue(
            providerMarketData,
          );

          const result = await serviceWithTerminal.getMarketDataWithPrices({
            provider: mockProvider,
            params: { useTerminalApi: true },
            context: createGlobalSnapshotContext(),
          });

          expect(result).toStrictEqual(
            withVenue(providerMarketData, 'hyperliquid'),
          );
          expect(mockProvider.getMarketDataWithPrices).toHaveBeenCalledTimes(1);
          expect(mockTerminalService.fetchMarkets).not.toHaveBeenCalled();
        },
      );

      it('rejects a snapshot context race without calling the captured provider', async () => {
        mockTerminalService.fetchGlobalSnapshot?.mockResolvedValue({
          markets: providerMarketData,
          expiresAt: Date.now() + 30_000,
        });
        mockProvider.getMarketDataWithPrices.mockResolvedValue(
          providerMarketData,
        );
        const isCurrent = vi
          .fn()
          .mockReturnValueOnce(true)
          .mockReturnValueOnce(false);

        await expect(
          serviceWithTerminal.getMarketDataWithPrices({
            provider: mockProvider,
            context: createGlobalSnapshotContext({ isCurrent }),
          }),
        ).rejects.toThrow('snapshot context changed');

        expect(mockProvider.getMarketDataWithPrices).not.toHaveBeenCalled();
        expect(mockTerminalService.fetchMarkets).not.toHaveBeenCalled();
      });

      it('rejects when a failed snapshot fetch also races with a context change', async () => {
        mockTerminalService.fetchGlobalSnapshot?.mockRejectedValue(
          new Error('snapshot network failure'),
        );
        const isCurrent = vi
          .fn()
          .mockReturnValueOnce(true)
          .mockReturnValueOnce(false);

        await expect(
          serviceWithTerminal.getMarketDataWithPrices({
            provider: mockProvider,
            context: createGlobalSnapshotContext({ isCurrent }),
          }),
        ).rejects.toThrow('snapshot context changed');
        expect(mockProvider.getMarketDataWithPrices).not.toHaveBeenCalled();
        expect(mockTerminalService.logError).not.toHaveBeenCalled();
      });

      it('applies the existing symbol and list filters before adopting a snapshot', async () => {
        const snapshotMarkets = [
          providerMarketData[0] as PerpsMarketData,
          {
            ...(providerMarketData[1] as PerpsMarketData),
            symbol: 'xyz:TSLA',
            marketSource: 'xyz',
            marketType: 'stock' as const,
            isHip3: true,
          },
        ];
        mockTerminalService.fetchGlobalSnapshot?.mockResolvedValue({
          markets: snapshotMarkets,
          expiresAt: Date.now() + 30_000,
        });

        const result = await serviceWithTerminal.getMarketDataWithPrices({
          provider: mockProvider,
          params: {
            useTerminalApi: true,
            categories: ['all'],
            excludeSymbols: ['ETH'],
            limit: 1,
          },
          context: createGlobalSnapshotContext({
            enabledDexes: ['main', 'xyz'],
            isMarketAllowed: (symbol) => symbol === 'BTC',
          }),
        });

        expect(result).toStrictEqual(
          withVenue([providerMarketData[0]], 'hyperliquid'),
        );
        expect(mockProvider.getMarketDataWithPrices).not.toHaveBeenCalled();
      });

      it('propagates provider failure without retry after snapshot rejection', async () => {
        mockTerminalService.fetchGlobalSnapshot?.mockRejectedValue(
          new Error('snapshot rejected'),
        );
        mockProvider.getMarketDataWithPrices.mockRejectedValue(
          new Error('provider failed'),
        );

        await expect(
          serviceWithTerminal.getMarketDataWithPrices({
            provider: mockProvider,
            params: { useTerminalApi: true },
            context: createGlobalSnapshotContext(),
          }),
        ).rejects.toThrow('provider failed');
        expect(mockProvider.getMarketDataWithPrices).toHaveBeenCalledTimes(1);
      });

      it('rejects a provider fallback result when snapshot context changes during provider await', async () => {
        mockTerminalService.fetchGlobalSnapshot?.mockRejectedValue(
          new Error('snapshot rejected'),
        );
        let resolveProvider: ((markets: PerpsMarketData[]) => void) | undefined;
        const providerCalled = new Promise<void>((resolve) => {
          mockProvider.getMarketDataWithPrices.mockImplementation(
            () =>
              new Promise((resolveMarkets) => {
                resolveProvider = resolveMarkets;
                resolve();
              }),
          );
        });
        const isCurrent = vi
          .fn()
          .mockReturnValueOnce(true)
          .mockReturnValueOnce(true)
          .mockReturnValueOnce(false);

        const pending = serviceWithTerminal.getMarketDataWithPrices({
          provider: mockProvider,
          context: createGlobalSnapshotContext({ isCurrent }),
        });
        await providerCalled;
        resolveProvider?.(providerMarketData);

        await expect(pending).rejects.toThrow('snapshot context changed');
        expect(mockProvider.getMarketDataWithPrices).toHaveBeenCalledTimes(1);
      });

      it('enriches provider data with terminal metadata when flag is enabled', async () => {
        mockTerminalService.fetchMarkets.mockResolvedValue({
          markets: terminalMarkets,
          metadata: terminalMetadata,
        });
        mockProvider.getMarketDataWithPrices.mockResolvedValue(
          providerMarketData,
        );

        const result = await serviceWithTerminal.getMarketDataWithPrices({
          provider: mockProvider,
          params: { useTerminalApi: true },
          context: mockContext,
        });

        expect(result[0]?.name).toBe('Bitcoin');
        expect(result[0]?.description).toBe(
          'The original cryptocurrency and largest by market cap.',
        );
        expect(result[0]?.keywords).toEqual(['crypto', 'layer-1']);
        expect(result[0]?.tags).toEqual(['top-10']);
        expect(result[0]?.categories).toEqual(['crypto']);
        expect(result[0]?.marketType).toBe('crypto');
        expect(result[1]?.name).toBe('Ethereum');
        expect(result[1]?.keywords).toEqual(['defi']);
        expect(result[1]?.description).toBeUndefined();
      });

      it('preserves provider name when terminal metadata omits name', async () => {
        const metadataWithoutName = new Map<string, TerminalAssetMetadata>([
          ['BTC', { keywords: ['crypto'] }],
          ['ETH', { name: 'Ethereum' }],
        ]);
        mockTerminalService.fetchMarkets.mockResolvedValue({
          markets: terminalMarkets,
          metadata: metadataWithoutName,
        });
        mockProvider.getMarketDataWithPrices.mockResolvedValue([
          {
            symbol: 'BTC',
            name: 'Bitcoin',
            maxLeverage: '50x',
            price: '$50000.00',
            change24h: '+$500.00',
            change24hPercent: '+1.00%',
            volume: '$1000000',
          },
          {
            symbol: 'ETH',
            name: 'ETH',
            maxLeverage: '25x',
            price: '$3000.00',
            change24h: '+$30.00',
            change24hPercent: '+1.00%',
            volume: '$500000',
          },
        ]);

        const result = await serviceWithTerminal.getMarketDataWithPrices({
          provider: mockProvider,
          params: { useTerminalApi: true },
          context: mockContext,
        });

        expect(result[0]?.name).toBe('Bitcoin');
        expect(result[0]?.keywords).toEqual(['crypto']);
        expect(result[1]?.name).toBe('Ethereum');
      });

      it('returns provider data unchanged when terminal API fails', async () => {
        mockTerminalService.fetchMarkets.mockRejectedValue(
          new Error('Network error'),
        );
        mockProvider.getMarketDataWithPrices.mockResolvedValue(
          providerMarketData,
        );

        const result = await serviceWithTerminal.getMarketDataWithPrices({
          provider: mockProvider,
          params: { useTerminalApi: true },
          context: mockContext,
        });

        expect(result[0]?.name).toBe('BTC');
        expect(result[0]?.keywords).toBeUndefined();
        expect(mockTerminalService.logError).toHaveBeenCalled();
      });

      it('returns provider data unchanged when flag is disabled', async () => {
        mockProvider.getMarketDataWithPrices.mockResolvedValue(
          providerMarketData,
        );

        const result = await serviceWithTerminal.getMarketDataWithPrices({
          provider: mockProvider,
          params: { useTerminalApi: false },
          context: mockContext,
        });

        expect(result[0]?.name).toBe('BTC');
        expect(mockTerminalService.fetchMarkets).not.toHaveBeenCalled();
      });

      it('does not enrich aggregated market data with HyperLiquid-only Terminal metadata', async () => {
        const aggregatedMarketData: PerpsMarketData[] = [
          ...providerMarketData,
          {
            symbol: 'SOL',
            name: 'SOL',
            maxLeverage: '20x',
            price: '$100.00',
            change24h: '+$1.00',
            change24hPercent: '+1.00%',
            volume: '$500000',
            providerId: 'lighter',
          },
        ];
        const aggregatedProvider = {
          ...mockProvider,
          protocolId: 'aggregated',
          getMarketDataWithPrices: vi
            .fn()
            .mockResolvedValue(aggregatedMarketData),
        };

        const result = await serviceWithTerminal.getMarketDataWithPrices({
          provider: aggregatedProvider as unknown as typeof mockProvider,
          params: { useTerminalApi: true },
          context: mockContext,
        });

        expect(result).toEqual(aggregatedMarketData);
        expect(mockTerminalService.fetchMarkets).not.toHaveBeenCalled();
        expect(aggregatedProvider.getMarketDataWithPrices).toHaveBeenCalled();
      });

      it('merges listedAt from terminal metadata onto market data', async () => {
        const listedAtMs = 1_700_000_000_000;
        const metadataWithListedAt = new Map<string, TerminalAssetMetadata>([
          ['BTC', { name: 'Bitcoin', listedAt: listedAtMs }],
          ['ETH', { name: 'Ethereum' }],
        ]);
        mockTerminalService.fetchMarkets.mockResolvedValue({
          markets: terminalMarkets,
          metadata: metadataWithListedAt,
        });
        mockProvider.getMarketDataWithPrices.mockResolvedValue(
          providerMarketData,
        );

        const result = await serviceWithTerminal.getMarketDataWithPrices({
          provider: mockProvider,
          params: { useTerminalApi: true },
          context: mockContext,
        });

        expect(result[0]?.listedAt).toBe(listedAtMs);
        expect(result[1]?.listedAt).toBeUndefined();
      });
      describe('per-provider snapshots', () => {
        const lighterRows: PerpsMarketData[] = [
          {
            symbol: 'BTC',
            name: 'BTC',
            maxLeverage: '20x',
            price: '$50010.00',
            change24h: '+$10.00',
            change24hPercent: '+0.02%',
            volume: '$1000',
            openInterest: '$2000',
            numericValues: {
              price: 50010,
              change24hPercent: 0.02,
              volume: 1000,
              openInterest: 2000,
            },
          },
          {
            symbol: 'NVDA',
            name: 'NVDA',
            maxLeverage: '10x',
            price: '$120.00',
            change24h: '$0.00',
            change24hPercent: '+0.00%',
            volume: '$3000',
          },
        ];
        const lighterSnapshotBtc: PerpsMarketData = {
          id: 'btc-lighter-testnet',
          symbol: 'BTC',
          name: 'Bitcoin',
          description: 'Digital gold',
          iconUrl: 'https://icons.test/BTC.svg',
          maxLeverage: '3x',
          price: '$1.00',
          change24h: '+$0.50',
          change24hPercent: '+50.00%',
          volume: '$777',
          openInterest: '$888',
          numericValues: {
            price: 1,
            change24hPercent: 50,
            volume: 777,
            openInterest: 888,
          },
          fundingRate: 0.5,
          marketType: 'crypto',
          categories: ['crypto'],
          keywords: ['btc'],
          tags: ['layer-1'],
          listedAt: 1_700_000_000_000,
          marketKey: 'BTC-USD',
          trend: [[1_700_000_000_000, '1']],
          dataSource: 'terminal-global-snapshot-mark',
          sourceExpiresAt: Date.now() + 30_000,
        };
        const lighterContext = (
          isCurrent: () => boolean = () => true,
        ): GlobalSnapshotContext => ({
          request: {
            provider: 'lighter',
            network: 'testnet',
            enabledDexes: ['main'],
          },
          isCurrent,
          isMarketAllowed: () => true,
        });
        const hyperLiquidContext = (
          isCurrent: () => boolean = () => true,
        ): GlobalSnapshotContext => ({
          request: {
            provider: 'hyperliquid',
            network: 'testnet',
            enabledDexes: ['main'],
          },
          isCurrent,
          isMarketAllowed: () => true,
        });
        const hyperLiquidSnapshotRows: PerpsMarketData[] = [
          {
            ...(providerMarketData[0] as PerpsMarketData),
            name: 'Bitcoin',
            marketKey: 'BTC-USD',
            dataSource: 'terminal-global-snapshot-mark',
          },
        ];
        const snapshotResult = (
          markets: PerpsMarketData[],
        ): PerpsGlobalSnapshotResult => ({
          markets,
          marketInfos: [],
          expiresAt: Date.now() + 30_000,
        });
        const expectedLighterBtc: PerpsMarketData = {
          ...(lighterRows[0] as PerpsMarketData),
          name: 'Bitcoin',
          description: 'Digital gold',
          iconUrl: 'https://icons.test/BTC.svg',
          volume: '$777',
          openInterest: '$888',
          // Sort values follow the displayed snapshot volume and open
          // interest; price and change stay with the venue.
          numericValues: {
            price: 50010,
            change24hPercent: 0.02,
            volume: 777,
            openInterest: 888,
          },
          marketType: 'crypto',
          categories: ['crypto'],
          keywords: ['btc'],
          tags: ['layer-1'],
          listedAt: 1_700_000_000_000,
          marketKey: 'BTC-USD',
        };

        let lighterProvider: Mocked<PerpsProvider>;
        let fetchGlobalSnapshot: Mock<
          NonNullable<PerpsTerminalMarketService['fetchGlobalSnapshot']>
        >;

        beforeEach(() => {
          fetchGlobalSnapshot =
            vi.fn<
              NonNullable<PerpsTerminalMarketService['fetchGlobalSnapshot']>
            >();
          mockTerminalService.fetchGlobalSnapshot = fetchGlobalSnapshot;
          lighterProvider = {
            ...mockProvider,
            protocolId: 'lighter',
            getMarkets: vi.fn<PerpsProvider['getMarkets']>(),
            getMarketDataWithPrices: vi
              .fn<PerpsProvider['getMarketDataWithPrices']>()
              .mockResolvedValue(lighterRows),
          };
          mockProvider.getMarketDataWithPrices.mockResolvedValue(
            providerMarketData,
          );
          fetchGlobalSnapshot.mockImplementation(async (request) =>
            snapshotResult(
              request.provider === 'lighter'
                ? [lighterSnapshotBtc]
                : hyperLiquidSnapshotRows,
            ),
          );
        });

        const createAggregatedProvider = (): AggregatedPerpsProvider =>
          new AggregatedPerpsProvider({
            providers: new Map<PerpsProviderType, PerpsProvider>([
              ['hyperliquid', mockProvider],
              ['lighter', lighterProvider],
            ]),
            defaultProvider: 'hyperliquid',
            infrastructure: mockDeps,
          });

        it('adds Lighter snapshot metadata to Lighter rows and keeps venue prices and leverage', async () => {
          const result = await serviceWithTerminal.getMarketDataWithPrices({
            provider: lighterProvider,
            context: {
              ...mockContext,
              globalSnapshots: { lighter: lighterContext() },
            },
          });

          expect(result).toStrictEqual(
            withVenue([expectedLighterBtc, lighterRows[1]], 'lighter'),
          );
          expect(fetchGlobalSnapshot).toHaveBeenCalledWith(
            lighterContext().request,
          );
        });

        it('keeps the venue open interest when the snapshot row has none', async () => {
          const { openInterest: _openInterest, ...snapshotWithoutOi } =
            lighterSnapshotBtc;
          fetchGlobalSnapshot.mockResolvedValue(
            snapshotResult([
              { ...snapshotWithoutOi, numericValues: { volume: 777 } },
            ]),
          );

          const [btc] = await serviceWithTerminal.getMarketDataWithPrices({
            provider: lighterProvider,
            context: {
              ...mockContext,
              globalSnapshots: { lighter: lighterContext() },
            },
          });

          expect(btc?.openInterest).toBe('$2000');
          expect(btc?.numericValues).toStrictEqual({
            price: 50010,
            change24hPercent: 0.02,
            volume: 777,
            openInterest: 2000,
          });
        });

        it('tags untagged direct Lighter rows so saved references keep their venue', async () => {
          fetchGlobalSnapshot.mockResolvedValue(
            snapshotResult([{ ...lighterSnapshotBtc, priceScale: 1 }]),
          );

          const rows = await serviceWithTerminal.getMarketDataWithPrices({
            provider: lighterProvider,
            context: {
              ...mockContext,
              globalSnapshots: { lighter: lighterContext() },
            },
          });
          const [keyed, unkeyed] = groupMarketsByMarketKey(rows, 'lighter');
          const hyperLiquidNvda: PerpsMarketData = {
            ...(lighterRows[1] as PerpsMarketData),
            providerId: 'hyperliquid',
          };

          expect(rows.map((row) => row.providerId)).toStrictEqual([
            'lighter',
            'lighter',
          ]);
          // A keyed row matches the bare symbol Lighter saved before keying.
          expect(
            getPerpsWatchlistReferences(
              keyed.symbol,
              keyed.marketKey,
              keyed.venues,
              'lighter',
            ),
          ).toStrictEqual(['market-key:BTC-USD', 'BTC']);
          // An unkeyed row never saves a bare symbol HyperLiquid also lists.
          const [nvdaReference] = getPerpsWatchlistReferences(
            unkeyed.symbol,
            unkeyed.marketKey,
            unkeyed.venues,
          );
          expect(nvdaReference).toBe('venue:lighter:NVDA');
          expect(
            resolveSavedPerpsMarkets(
              [nvdaReference],
              [hyperLiquidNvda, ...rows],
              'hyperliquid',
            ),
          ).toStrictEqual([rows[1]]);
        });

        it('keeps Lighter rows unchanged when the Lighter snapshot is rejected', async () => {
          fetchGlobalSnapshot.mockRejectedValue(
            new Error('Terminal global snapshot failed schema validation'),
          );

          const result = await serviceWithTerminal.getMarketDataWithPrices({
            provider: lighterProvider,
            context: {
              ...mockContext,
              globalSnapshots: { lighter: lighterContext() },
            },
          });

          expect(result).toStrictEqual(withVenue(lighterRows, 'lighter'));
          expect(mockTerminalService.logError).toHaveBeenCalledWith(
            expect.objectContaining({
              message: 'Terminal global snapshot failed schema validation',
            }),
            'getMarketDataWithPrices.globalSnapshot',
          );
        });

        it('rejects Lighter rows read across a context change', async () => {
          let current = true;
          lighterProvider.getMarketDataWithPrices.mockImplementation(
            async () => {
              current = false;
              return lighterRows;
            },
          );

          await expect(
            serviceWithTerminal.getMarketDataWithPrices({
              provider: lighterProvider,
              context: {
                ...mockContext,
                globalSnapshots: { lighter: lighterContext(() => current) },
              },
            }),
          ).rejects.toThrow(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE);
        });

        it('reads each venue from its own snapshot in aggregated mode', async () => {
          const result = await serviceWithTerminal.getMarketDataWithPrices({
            provider: createAggregatedProvider(),
            context: {
              ...mockContext,
              globalSnapshots: {
                hyperliquid: hyperLiquidContext(),
                lighter: lighterContext(),
              },
            },
          });

          expect(result).toStrictEqual([
            { ...hyperLiquidSnapshotRows[0], providerId: 'hyperliquid' },
            { ...expectedLighterBtc, providerId: 'lighter' },
            { ...lighterRows[1], providerId: 'lighter' },
          ]);
          expect(mockProvider.getMarketDataWithPrices).not.toHaveBeenCalled();
          expect(fetchGlobalSnapshot).toHaveBeenCalledTimes(2);
        });

        it.each([false, true])(
          'replaces snapshots that expire during the sibling read or fallback (Lighter expires: %s)',
          async (lighterExpires) => {
            vi.useFakeTimers();
            let finishLighter: (rows: PerpsMarketData[]) => void = () =>
              undefined;
            let finishHyperLiquid: (rows: PerpsMarketData[]) => void = () =>
              undefined;
            lighterProvider.getMarketDataWithPrices.mockReturnValueOnce(
              new Promise((resolve) => {
                finishLighter = resolve;
              }),
            );
            mockProvider.getMarketDataWithPrices.mockReturnValueOnce(
              new Promise((resolve) => {
                finishHyperLiquid = resolve;
              }),
            );
            const start = Date.now();
            fetchGlobalSnapshot.mockImplementation(async ({ provider }) =>
              provider === 'hyperliquid'
                ? {
                    ...snapshotResult(hyperLiquidSnapshotRows),
                    expiresAt: start + 1,
                  }
                : {
                    ...snapshotResult([lighterSnapshotBtc]),
                    expiresAt: start + 2,
                  },
            );

            try {
              const pending = serviceWithTerminal.getMarketDataWithPrices({
                provider: createAggregatedProvider(),
                context: {
                  ...mockContext,
                  globalSnapshots: {
                    hyperliquid: hyperLiquidContext(),
                    lighter: lighterContext(),
                  },
                },
              });
              await vi.advanceTimersByTimeAsync(0);
              expect(
                mockProvider.getMarketDataWithPrices,
              ).not.toHaveBeenCalled();

              vi.setSystemTime(start + 1);
              finishLighter(lighterRows);
              await vi.advanceTimersByTimeAsync(0);
              expect(
                mockProvider.getMarketDataWithPrices,
              ).toHaveBeenCalledTimes(1);
              if (lighterExpires) {
                vi.setSystemTime(start + 2);
              }
              finishHyperLiquid(providerMarketData);

              expect(await pending).toStrictEqual([
                ...providerMarketData.map((row) => ({
                  ...row,
                  providerId: 'hyperliquid',
                })),
                {
                  ...(lighterExpires ? lighterRows[0] : expectedLighterBtc),
                  providerId: 'lighter',
                },
                { ...lighterRows[1], providerId: 'lighter' },
              ]);
              expect(
                lighterProvider.getMarketDataWithPrices,
              ).toHaveBeenCalledTimes(1);
            } finally {
              finishLighter(lighterRows);
              finishHyperLiquid(providerMarketData);
              vi.useRealTimers();
            }
          },
        );

        it.each([
          [
            'malformed',
            new Error('Terminal global snapshot failed schema validation'),
          ],
          [
            'missing',
            new Error('Terminal global snapshot returned 404: Not Found'),
          ],
        ])(
          'falls back for Lighter alone when its snapshot is %s in aggregated mode',
          async (_name, lighterError) => {
            fetchGlobalSnapshot.mockImplementation(async (request) => {
              if (request.provider === 'lighter') {
                throw lighterError;
              }
              return snapshotResult(hyperLiquidSnapshotRows);
            });

            const result = await serviceWithTerminal.getMarketDataWithPrices({
              provider: createAggregatedProvider(),
              context: {
                ...mockContext,
                globalSnapshots: {
                  hyperliquid: hyperLiquidContext(),
                  lighter: lighterContext(),
                },
              },
            });

            expect(result).toStrictEqual([
              { ...hyperLiquidSnapshotRows[0], providerId: 'hyperliquid' },
              ...lighterRows.map((row) => ({ ...row, providerId: 'lighter' })),
            ]);
            expect(mockProvider.getMarketDataWithPrices).not.toHaveBeenCalled();
            expect(mockTerminalService.logError).toHaveBeenCalledTimes(1);
            expect(mockTerminalService.logError).toHaveBeenCalledWith(
              lighterError,
              'getMarketDataWithPrices.globalSnapshot',
            );
          },
        );

        it('rejects aggregated rows when a venue context changes during the fan-out', async () => {
          let current = true;
          lighterProvider.getMarketDataWithPrices.mockImplementation(
            async () => {
              current = false;
              return lighterRows;
            },
          );

          await expect(
            serviceWithTerminal.getMarketDataWithPrices({
              provider: createAggregatedProvider(),
              context: {
                ...mockContext,
                globalSnapshots: {
                  hyperliquid: hyperLiquidContext(() => current),
                  lighter: lighterContext(() => current),
                },
              },
            }),
          ).rejects.toThrow(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE);
        });

        it('keeps Lighter trading rules from the provider when a Lighter snapshot is configured', async () => {
          if (mockDeps.terminalApi) {
            mockDeps.terminalApi.globalSnapshotUrl =
              'https://terminal.test/v4/perpetuals';
          }
          const lighterMarkets: MarketInfo[] = [
            { name: 'BTC', szDecimals: 5, maxLeverage: 20, marginTableId: 0 },
          ];
          lighterProvider.getMarkets.mockResolvedValue(lighterMarkets);
          fetchGlobalSnapshot.mockResolvedValue({
            ...snapshotResult([lighterSnapshotBtc]),
            marketInfos: [
              {
                name: 'BTC',
                szDecimals: 1,
                maxLeverage: 5,
                marginTableId: 0,
                marketKey: 'BTC-USD',
                priceScale: 1,
              },
            ],
          });

          const result = await serviceWithTerminal.getMarkets({
            provider: lighterProvider,
            context: {
              ...mockContext,
              globalSnapshots: { lighter: lighterContext() },
            },
          });

          expect(result).toStrictEqual([
            { ...lighterMarkets[0], marketKey: 'BTC-USD', priceScale: 1 },
          ]);
        });

        it('joins each venue its own snapshot identity in aggregated getMarkets when both list one symbol', async () => {
          if (mockDeps.terminalApi) {
            mockDeps.terminalApi.globalSnapshotUrl =
              'https://terminal.test/v4/perpetuals';
          }
          const hyperLiquidBtc: MarketInfo = {
            name: 'BTC',
            szDecimals: 5,
            maxLeverage: 40,
            marginTableId: 0,
          };
          const lighterBtc: MarketInfo = {
            name: 'BTC',
            szDecimals: 4,
            maxLeverage: 20,
            marginTableId: 0,
          };
          mockProvider.getMarkets.mockResolvedValue([hyperLiquidBtc]);
          lighterProvider.getMarkets.mockResolvedValue([lighterBtc]);
          fetchGlobalSnapshot.mockImplementation(async (request) => ({
            ...snapshotResult([]),
            marketInfos: [
              {
                name: 'BTC',
                szDecimals: 1,
                maxLeverage: 3,
                marginTableId: 0,
                ...(request.provider === 'lighter'
                  ? { marketKey: 'BTC-LIGHTER', priceScale: 0.5 }
                  : { marketKey: 'BTC-USD', priceScale: 1 }),
              },
            ],
          }));

          const result = await serviceWithTerminal.getMarkets({
            provider: createAggregatedProvider(),
            context: {
              ...mockContext,
              globalSnapshots: {
                hyperliquid: hyperLiquidContext(),
                lighter: lighterContext(),
              },
            },
          });

          expect(result).toStrictEqual(
            expect.arrayContaining([
              {
                ...hyperLiquidBtc,
                providerId: 'hyperliquid',
                marketKey: 'BTC-USD',
                priceScale: 1,
              },
              {
                ...lighterBtc,
                providerId: 'lighter',
                marketKey: 'BTC-LIGHTER',
                priceScale: 0.5,
              },
            ]),
          );
          expect(result).toHaveLength(2);
        });

        it('reads the snapshot from the deprecated globalSnapshot context', async () => {
          const result = await serviceWithTerminal.getMarketDataWithPrices({
            provider: lighterProvider,
            context: { ...mockContext, globalSnapshot: lighterContext() },
          });

          expect(result).toStrictEqual(
            withVenue([expectedLighterBtc, lighterRows[1]], 'lighter'),
          );
        });

        it.each(['getMarketDataWithPrices', 'getMarkets'] as const)(
          'discards a snapshot that expires while the Lighter provider read is pending in %s',
          async (method) => {
            const lighterMarkets: MarketInfo[] = [
              { name: 'BTC', szDecimals: 5, maxLeverage: 20, marginTableId: 0 },
            ];
            let resolveProvider: () => void = () => undefined;
            const providerReady = new Promise<void>((resolve) => {
              resolveProvider = resolve;
            });
            lighterProvider.getMarketDataWithPrices.mockImplementation(
              async () => {
                await providerReady;
                return lighterRows;
              },
            );
            lighterProvider.getMarkets.mockImplementation(async () => {
              await providerReady;
              return lighterMarkets;
            });

            const now = Date.now();
            const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
            const expiresAt = now + 1;
            try {
              fetchGlobalSnapshot.mockResolvedValue({
                markets: [lighterSnapshotBtc],
                marketInfos: [
                  { ...lighterMarkets[0], marketKey: 'BTC-USD', priceScale: 1 },
                ],
                expiresAt,
              });
              const pending = serviceWithTerminal[method]({
                provider: lighterProvider,
                context: {
                  ...mockContext,
                  globalSnapshots: { lighter: lighterContext() },
                },
              });
              await Promise.resolve();
              expect(fetchGlobalSnapshot).toHaveBeenCalledTimes(1);
              clock.mockReturnValue(expiresAt);
              resolveProvider();

              await expect(pending).resolves.toStrictEqual(
                method === 'getMarkets'
                  ? lighterMarkets
                  : withVenue(lighterRows, 'lighter'),
              );
            } finally {
              resolveProvider();
              clock.mockRestore();
            }
          },
        );
      });
    });
  });
});
