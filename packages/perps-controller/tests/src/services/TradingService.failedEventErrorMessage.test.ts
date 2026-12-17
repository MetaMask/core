import { describe, expect, it, vi } from 'vitest';
import type { Mock, Mocked } from 'vitest';

import { PERPS_EVENT_PROPERTY } from '../../../src/constants/eventNames.js';
import {
  OrderDiscoveryError,
  PerpsControllerError,
} from '../../../src/errors.js';
import { PERPS_ERROR_CODES } from '../../../src/perpsErrorCodes.js';
import type { ServiceContext } from '../../../src/services/ServiceContext.js';
import { TradingService } from '../../../src/services/TradingService.js';
import { PerpsAnalyticsEvent } from '../../../src/types/index.js';
import type {
  PerpsPlatformDependencies,
  PerpsProvider,
  Position,
} from '../../../src/types/index.js';
import { createMockHyperLiquidProvider } from '../../helpers/providerMocks.js';
import {
  createMockInfrastructure,
  createMockServiceContext,
} from '../../helpers/serviceMocks.js';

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

type Setup = {
  service: TradingService;
  provider: Mocked<PerpsProvider>;
  context: ServiceContext;
  deps: Mocked<PerpsPlatformDependencies>;
};

/**
 * Build a TradingService with a mocked venue provider.
 *
 * @param options - Setup options.
 * @param options.positions - Positions the context reports.
 * @param options.hasOpenOrder - Whether the context reports one open order.
 * @returns The service and its collaborators.
 */
function setup({
  positions = [position],
  hasOpenOrder = true,
}: { positions?: Position[]; hasOpenOrder?: boolean } = {}): Setup {
  const deps = createMockInfrastructure();
  const service = new TradingService(deps);
  service.setControllerDependencies({
    rewardsIntegrationService: {
      resolveFee: vi.fn().mockResolvedValue({
        feeBips: 10,
        discountBips: undefined,
        source: 'default',
        subscription: { eligible: false, reason: 'no-source' },
      }),
    } as never,
  });
  const provider = {
    ...createMockHyperLiquidProvider(),
    updateMargin: vi.fn(),
  } as unknown as Mocked<PerpsProvider>;
  const context = createMockServiceContext({
    getPositions: vi.fn().mockResolvedValue(positions),
    getOpenOrders: vi
      .fn()
      .mockResolvedValue(
        hasOpenOrder
          ? [{ symbol: 'BTC', orderId: '1', detailedOrderType: 'Limit' }]
          : [],
      ),
  });
  return { service, provider, context, deps };
}

/**
 * The properties of every failed event of one type.
 *
 * @param deps - The mocked platform dependencies.
 * @param event - The analytics event.
 * @returns The event properties, in emission order.
 */
function failedEvents(
  deps: Mocked<PerpsPlatformDependencies>,
  event: PerpsAnalyticsEvent,
): Record<string, unknown>[] {
  return (
    deps.metrics.trackPerpsEvent as Mock<
      (...args: [PerpsAnalyticsEvent, Record<string, unknown>]) => void
    >
  ).mock.calls
    .filter(
      ([name, props]) =>
        name === event && props[PERPS_EVENT_PROPERTY.STATUS] === 'failed',
    )
    .map(([, props]) => props);
}

/**
 * The `error_message` of every failed event of one type.
 *
 * @param deps - The mocked platform dependencies.
 * @param event - The analytics event.
 * @returns The `error_message` values, in emission order.
 */
function failedErrorMessages(
  deps: Mocked<PerpsPlatformDependencies>,
  event: PerpsAnalyticsEvent,
): unknown[] {
  return failedEvents(deps, event).map(
    (props) => props[PERPS_EVENT_PROPERTY.ERROR_MESSAGE],
  );
}

const withStreamPause = async <TResult>(
  operation: () => Promise<TResult>,
): Promise<TResult> => await operation();
const reportOrderToDataLake = vi.fn().mockResolvedValue({ success: true });

describe('TradingService failed event error_message', () => {
  describe('Perp Order Cancel Transaction', () => {
    it.each([
      ['returns failure without error', { success: false }],
      ['returns an empty error', { success: false, error: '' }],
    ])(
      'reports cancel_order:empty_result_error when the provider %s',
      async (_label, result) => {
        const { service, provider, context, deps } = setup();
        provider.cancelOrder.mockResolvedValue(result);

        const returned = await service.cancelOrder({
          provider,
          params: { symbol: 'BTC', orderId: '1' },
          context,
        });

        expect(returned).toStrictEqual(result);
        expect(
          failedErrorMessages(deps, PerpsAnalyticsEvent.OrderCancelTransaction),
        ).toStrictEqual(['cancel_order:empty_result_error']);
      },
    );

    it.each([
      ['undefined', undefined, 'cancel_order:nullish_thrown'],
      ['null', null, 'cancel_order:nullish_thrown'],
      ['a non-Error', { code: 42 }, 'cancel_order:non_error_thrown'],
      [
        'an empty-message Error',
        new Error(''),
        'cancel_order:empty_error_message',
      ],
    ])(
      'reports a code and rethrows when the provider rejects with %s',
      async (_label, thrown, expected) => {
        const { service, provider, context, deps } = setup();
        provider.cancelOrder.mockRejectedValue(thrown);

        await expect(
          service.cancelOrder({
            provider,
            params: { symbol: 'BTC', orderId: '1' },
            context,
          }),
        ).rejects.toBe(thrown);
        expect(
          failedErrorMessages(deps, PerpsAnalyticsEvent.OrderCancelTransaction),
        ).toStrictEqual([expected]);
      },
    );

    it('reports the first failed item error of a batch that returned failure', async () => {
      const { service, provider, context, deps } = setup();
      vi.spyOn(provider, 'cancelOrders').mockResolvedValue({
        success: false,
        successCount: 0,
        failureCount: 1,
        results: [
          {
            orderId: '1',
            symbol: 'BTC',
            success: false,
            error: 'Order not found',
          },
        ],
      });

      await service.cancelOrders({
        provider,
        params: { cancelAll: true },
        context,
        withStreamPause,
      });

      expect(
        failedErrorMessages(deps, PerpsAnalyticsEvent.OrderCancelTransaction),
      ).toStrictEqual(['Order not found']);
    });

    it('reports cancel_orders_batch:all_results_failed when no item has an error', async () => {
      const { service, provider, context, deps } = setup();
      vi.spyOn(provider, 'cancelOrders').mockResolvedValue({
        success: false,
        successCount: 0,
        failureCount: 1,
        results: [{ orderId: '1', symbol: 'BTC', success: false }],
      });

      await service.cancelOrders({
        provider,
        params: { cancelAll: true },
        context,
        withStreamPause,
      });

      expect(
        failedErrorMessages(deps, PerpsAnalyticsEvent.OrderCancelTransaction),
      ).toStrictEqual(['cancel_orders_batch:all_results_failed']);
    });

    it('keeps BATCH_INCOMPLETE over a generated item code on an item-by-item batch', async () => {
      const { service, provider, context, deps } = setup();
      const withoutBatch = { ...provider, cancelOrders: undefined };
      vi.spyOn(context, 'getOpenOrders').mockRejectedValue(
        new OrderDiscoveryError({
          orders: [
            { symbol: 'BTC', orderId: '1', detailedOrderType: 'Limit' },
          ] as never,
          failures: [{ providerId: 'lighter', error: 'Orders read timed out' }],
        }),
      );
      provider.cancelOrder.mockResolvedValue({ success: false });

      const result = await service.cancelOrders({
        provider: withoutBatch,
        params: { cancelAll: true },
        context,
        withStreamPause,
      });

      expect(result.error).toBe(PERPS_ERROR_CODES.BATCH_INCOMPLETE);
      expect(
        failedErrorMessages(deps, PerpsAnalyticsEvent.OrderCancelTransaction),
      ).toStrictEqual([
        'cancel_order:empty_result_error',
        PERPS_ERROR_CODES.BATCH_INCOMPLETE,
      ]);
    });

    it('classifies an item-by-item batch from the raw rejections and keeps the returned item error', async () => {
      const { service, provider, context, deps } = setup();
      const withoutBatch = { ...provider, cancelOrders: undefined };
      provider.cancelOrder.mockRejectedValue(undefined);

      const result = await service.cancelOrders({
        provider: withoutBatch,
        params: { cancelAll: true },
        context,
        withStreamPause,
      });

      expect(result.results).toStrictEqual([
        { orderId: '1', symbol: 'BTC', success: false, error: 'Unknown error' },
      ]);
      expect(
        failedErrorMessages(deps, PerpsAnalyticsEvent.OrderCancelTransaction),
      ).toStrictEqual([
        'cancel_order:nullish_thrown',
        'cancel_orders_batch:nullish_thrown',
      ]);
    });

    it('reports cancel_orders_batch:no_orders when there is nothing to cancel', async () => {
      const { service, provider, context, deps } = setup({
        hasOpenOrder: false,
      });

      const result = await service.cancelOrders({
        provider,
        params: { cancelAll: true },
        context,
        withStreamPause,
      });

      expect(result.results).toStrictEqual([]);
      expect(
        failedErrorMessages(deps, PerpsAnalyticsEvent.OrderCancelTransaction),
      ).toStrictEqual(['cancel_orders_batch:no_orders']);
    });

    it('classifies a batch that threw a non-Error', async () => {
      const { service, provider, context, deps } = setup();
      vi.spyOn(provider, 'cancelOrders').mockRejectedValue(undefined);

      await expect(
        service.cancelOrders({
          provider,
          params: { cancelAll: true },
          context,
          withStreamPause,
        }),
      ).rejects.toBeUndefined();
      expect(
        failedErrorMessages(deps, PerpsAnalyticsEvent.OrderCancelTransaction),
      ).toStrictEqual(['cancel_orders_batch:nullish_thrown']);
    });

    it('sets no error_message on an executed batch', async () => {
      const { service, provider, context, deps } = setup();
      vi.spyOn(provider, 'cancelOrders').mockResolvedValue({
        success: true,
        successCount: 1,
        failureCount: 0,
        results: [{ orderId: '1', symbol: 'BTC', success: true }],
      });

      await service.cancelOrders({
        provider,
        params: { cancelAll: true },
        context,
        withStreamPause,
      });

      const [, props] = (deps.metrics.trackPerpsEvent as Mock).mock.calls.at(
        -1,
      ) as [string, Record<string, unknown>];
      expect(props[PERPS_EVENT_PROPERTY.STATUS]).toBe('executed');
      expect(props).not.toHaveProperty(PERPS_EVENT_PROPERTY.ERROR_MESSAGE);
    });
  });

  describe('Perp Position Close Transaction', () => {
    it('reports close_position:empty_result_error without a local position', async () => {
      const { service, provider, context, deps } = setup({ positions: [] });
      provider.closePosition.mockResolvedValue({ success: false, error: '' });

      const result = await service.closePosition({
        provider,
        params: { symbol: 'BTC' },
        context,
        reportOrderToDataLake,
      });

      expect(result).toStrictEqual({ success: false, error: '' });
      expect(
        failedErrorMessages(deps, PerpsAnalyticsEvent.PositionCloseTransaction),
      ).toStrictEqual(['close_position:empty_result_error']);
    });

    it.each([
      [
        'an empty-message Error',
        new Error(''),
        'close_position:empty_error_message',
      ],
      ['a non-Error', { code: 42 }, 'close_position:non_error_thrown'],
      ['undefined', undefined, 'close_position:nullish_thrown'],
    ])(
      'reports a code and rethrows when the provider rejects with %s',
      async (_label, thrown, expected) => {
        const { service, provider, context, deps } = setup();
        provider.closePosition.mockRejectedValue(thrown);

        await expect(
          service.closePosition({
            provider,
            params: { symbol: 'BTC' },
            context,
            reportOrderToDataLake,
          }),
        ).rejects.toBe(thrown);
        expect(
          failedErrorMessages(
            deps,
            PerpsAnalyticsEvent.PositionCloseTransaction,
          ),
        ).toStrictEqual([expected]);
      },
    );

    it('keeps the provider error of a failed close', async () => {
      const { service, provider, context, deps } = setup();
      provider.closePosition.mockResolvedValue({
        success: false,
        error: 'Insufficient liquidity',
      });

      await service.closePosition({
        provider,
        params: { symbol: 'BTC' },
        context,
        reportOrderToDataLake,
      });

      expect(
        failedErrorMessages(deps, PerpsAnalyticsEvent.PositionCloseTransaction),
      ).toStrictEqual(['Insufficient liquidity']);
    });

    it('keeps failure_reason and price_delta_bps of a typed close rejection', async () => {
      const { service, provider, context, deps } = setup();
      const error = new PerpsControllerError(
        PERPS_ERROR_CODES.PRICE_MOVED,
        'Price moved too much',
        {
          code: PERPS_ERROR_CODES.PRICE_MOVED,
          priceDeltaBps: 336,
          maxSlippageBps: 300,
          expectedPrice: 50_000,
          currentPrice: 51_680,
        },
      );
      provider.closePosition.mockRejectedValue(error);

      await expect(
        service.closePosition({
          provider,
          params: { symbol: 'BTC' },
          context,
          reportOrderToDataLake,
        }),
      ).rejects.toBe(error);

      expect(
        failedEvents(deps, PerpsAnalyticsEvent.PositionCloseTransaction).at(-1),
      ).toStrictEqual(
        expect.objectContaining({
          [PERPS_EVENT_PROPERTY.ERROR_MESSAGE]: 'Price moved too much',
          [PERPS_EVENT_PROPERTY.FAILURE_REASON]: PERPS_ERROR_CODES.PRICE_MOVED,
          [PERPS_EVENT_PROPERTY.PRICE_DELTA_BPS]: 336,
        }),
      );
    });

    it('classifies an item-by-item batch close from the raw rejections and keeps the returned item error', async () => {
      const { service, provider, context, deps } = setup();
      const withoutBatch = { ...provider, closePositions: undefined };
      provider.closePosition.mockRejectedValue(undefined);

      const result = await service.closePositions({
        provider: withoutBatch,
        params: { closeAll: true },
        context,
      });

      expect(result.results).toStrictEqual([
        { symbol: 'BTC', success: false, error: 'Unknown error' },
      ]);
      expect(
        failedErrorMessages(deps, PerpsAnalyticsEvent.PositionCloseTransaction),
      ).toStrictEqual([
        'close_position:nullish_thrown',
        'close_positions_batch:nullish_thrown',
      ]);
    });

    it('reports close_positions_batch:all_results_failed when no item has an error', async () => {
      const { service, provider, context, deps } = setup();
      vi.spyOn(provider, 'closePositions').mockResolvedValue({
        success: false,
        successCount: 0,
        failureCount: 1,
        results: [{ symbol: 'BTC', success: false }],
      });

      await service.closePositions({
        provider,
        params: { closeAll: true },
        context,
      });

      expect(
        failedErrorMessages(deps, PerpsAnalyticsEvent.PositionCloseTransaction),
      ).toStrictEqual(['close_positions_batch:all_results_failed']);
    });

    it('reports close_positions_batch:no_positions when there is nothing to close', async () => {
      const { service, provider, context, deps } = setup({ positions: [] });
      vi.spyOn(provider, 'closePositions').mockResolvedValue({
        success: true,
        successCount: 0,
        failureCount: 0,
        results: [],
      });

      await service.closePositions({
        provider,
        params: { closeAll: true },
        context,
      });

      expect(
        failedErrorMessages(deps, PerpsAnalyticsEvent.PositionCloseTransaction),
      ).toStrictEqual(['close_positions_batch:no_positions']);
    });
  });

  describe('Perp Risk Management', () => {
    it('reports update_tpsl:empty_result_error for an empty provider error', async () => {
      const { service, provider, context, deps } = setup();
      provider.updatePositionTPSL.mockResolvedValue({
        success: false,
        error: '',
      });

      const result = await service.updatePositionTPSL({
        provider,
        params: { symbol: 'BTC', takeProfitPrice: '60000' },
        context,
      });

      expect(result).toStrictEqual({ success: false, error: '' });
      expect(
        failedErrorMessages(deps, PerpsAnalyticsEvent.RiskManagement),
      ).toStrictEqual(['update_tpsl:empty_result_error']);
    });

    it('reports update_tpsl:nullish_thrown and rethrows a null rejection', async () => {
      const { service, provider, context, deps } = setup();
      provider.updatePositionTPSL.mockRejectedValue(null);

      await expect(
        service.updatePositionTPSL({
          provider,
          params: { symbol: 'BTC', takeProfitPrice: '60000' },
          context,
        }),
      ).rejects.toBeNull();
      expect(
        failedErrorMessages(deps, PerpsAnalyticsEvent.RiskManagement),
      ).toStrictEqual(['update_tpsl:nullish_thrown']);
    });

    it('reports update_margin:empty_result_error for a failure without error', async () => {
      const { service, provider, context, deps } = setup();
      vi.spyOn(provider, 'updateMargin').mockResolvedValue({ success: false });

      await service.updateMargin({
        provider,
        symbol: 'BTC',
        amount: '10',
        context,
      });

      expect(
        failedErrorMessages(deps, PerpsAnalyticsEvent.RiskManagement),
      ).toStrictEqual(['update_margin:empty_result_error']);
    });

    it('reports update_margin:non_error_thrown for a non-Error rejection', async () => {
      const { service, provider, context, deps } = setup();
      vi.spyOn(provider, 'updateMargin').mockRejectedValue({ code: 42 });

      await expect(
        service.updateMargin({
          provider,
          symbol: 'BTC',
          amount: '10',
          context,
        }),
      ).rejects.toStrictEqual({ code: 42 });
      expect(
        failedErrorMessages(deps, PerpsAnalyticsEvent.RiskManagement),
      ).toStrictEqual(['update_margin:non_error_thrown']);
    });
  });

  describe('Perp Trade Transaction', () => {
    const orderParams = {
      symbol: 'BTC',
      isBuy: true,
      size: '0.1',
      orderType: 'market' as const,
    };

    it('reports place_order:empty_result_error for a failure without error', async () => {
      const { service, provider, context, deps } = setup();
      provider.placeOrder.mockResolvedValue({ success: false });

      const result = await service.placeOrder({
        provider,
        params: orderParams,
        context,
        reportOrderToDataLake,
      });

      expect(result).toStrictEqual({ success: false });
      expect(
        failedErrorMessages(deps, PerpsAnalyticsEvent.TradeTransaction),
      ).toStrictEqual(['place_order:empty_result_error']);
    });

    it.each([
      ['a non-Error', { code: 42 }, 'place_order:non_error_thrown'],
      ['undefined', undefined, 'place_order:nullish_thrown'],
      [
        'an empty-message Error',
        new Error(''),
        'place_order:empty_error_message',
      ],
    ])(
      'reports a code and rethrows when the provider rejects with %s',
      async (_label, thrown, expected) => {
        const { service, provider, context, deps } = setup();
        provider.placeOrder.mockRejectedValue(thrown);

        await expect(
          service.placeOrder({
            provider,
            params: orderParams,
            context,
            reportOrderToDataLake,
          }),
        ).rejects.toBe(thrown);
        expect(
          failedErrorMessages(deps, PerpsAnalyticsEvent.TradeTransaction),
        ).toStrictEqual([expected]);
      },
    );

    it('keeps the provider error of a failed placement', async () => {
      const { service, provider, context, deps } = setup();
      provider.placeOrder.mockResolvedValue({
        success: false,
        error: 'Insufficient margin',
      });

      await service.placeOrder({
        provider,
        params: orderParams,
        context,
        reportOrderToDataLake,
      });

      expect(
        failedErrorMessages(deps, PerpsAnalyticsEvent.TradeTransaction),
      ).toStrictEqual(['Insufficient margin']);
    });

    it('reports edit_order codes for a failure without error and an undefined rejection', async () => {
      const { service, provider, context, deps } = setup();
      const params = {
        orderId: '1',
        newOrder: {
          ...orderParams,
          orderType: 'limit' as const,
          price: '50000',
        },
      };
      provider.editOrder.mockResolvedValueOnce({ success: false });
      await service.editOrder({ provider, params, context });
      provider.editOrder.mockRejectedValueOnce(undefined);
      await expect(
        service.editOrder({ provider, params, context }),
      ).rejects.toBeUndefined();

      expect(
        failedErrorMessages(deps, PerpsAnalyticsEvent.TradeTransaction),
      ).toStrictEqual([
        'edit_order:empty_result_error',
        'edit_order:nullish_thrown',
      ]);
    });

    it('reports flip_position codes for a failure without error and a non-Error rejection', async () => {
      const { service, provider, context, deps } = setup();
      provider.placeOrder
        .mockResolvedValueOnce({ success: false })
        .mockRejectedValueOnce({ code: 42 });

      await service.flipPosition({ provider, position, context });
      await expect(
        service.flipPosition({ provider, position, context }),
      ).rejects.toStrictEqual({ code: 42 });

      expect(
        failedErrorMessages(deps, PerpsAnalyticsEvent.TradeTransaction),
      ).toStrictEqual([
        'flip_position:empty_result_error',
        'flip_position:non_error_thrown',
      ]);
    });
  });
});
