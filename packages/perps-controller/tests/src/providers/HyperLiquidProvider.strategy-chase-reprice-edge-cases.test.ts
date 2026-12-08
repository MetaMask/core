import {
  afterEach,
  assert,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { HYPERLIQUID_ACCOUNT_SUPPORT_RECHECK_MS } from '../../../src/constants/hyperLiquidConfig.js';
import { CHASE_ORDER_STATUS } from '../../../src/constants/perpsConfig.js';
import type { HyperLiquidProvider } from '../../../src/providers/HyperLiquidProvider.js';
import type {
  CancelOrderResult,
  ChaseOrder,
} from '../../../src/types/index.js';
import {
  baseOrder,
  createTestProvider,
  setUpStrategyProvider,
  useStrategyClients,
} from '../../helpers/hyperLiquidStrategyOrders.js';
import { ownershipController } from '../../helpers/lighterProvider.js';
import { createMockOrder } from '../../helpers/providerMocks.js';
import type { Deferred } from '../../helpers/serviceMocks.js';
import { createDeferred } from '../../helpers/serviceMocks.js';

vi.mock('../../../src/services/HyperLiquidClientService');
vi.mock('../../../src/services/HyperLiquidWalletService');
vi.mock('../../../src/services/HyperLiquidSubscriptionService');

vi.mock('../../../src/utils/hyperLiquidValidation', () => ({
  validateOrderParams: vi.fn(),
  validateWithdrawalParams: vi.fn(),
  validateDepositParams: vi.fn(),
  validateCoinExists: vi.fn(),
  validateAssetSupport: vi.fn(),
  validateBalance: vi.fn(),
  getSupportedPaths: vi.fn().mockReturnValue([]),
  getBridgeInfo: vi.fn().mockReturnValue({
    chainId: 'eip155:42161',
    contractAddress: '0x1234567890123456789012345678901234567890',
  }),
  createErrorResult: vi.fn(
    (error: unknown, defaultResponse: Record<string, unknown>) => ({
      ...defaultResponse,
      success: false,
      error: error instanceof Error ? error.message : String(error),
    }),
  ),
}));

// `setUpStrategyProvider` installs an implementation on this adapter mock.
vi.mock('../../../src/utils/hyperLiquidAdapter', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../../src/utils/hyperLiquidAdapter.js')
  >()),
  adaptHyperLiquidLedgerUpdateToUserHistoryItem: vi.fn(),
}));

vi.mock('../../../src/services/TradingReadinessCache');

/**
 * A successful single-order response resting the given exchange ID.
 *
 * @param oid - Exchange order ID to report as resting.
 * @returns The exchange response.
 */
const restedAs = (oid: number): Record<string, unknown> => ({
  status: 'ok',
  response: { data: { statuses: [{ resting: { oid } }] } },
});

/**
 * An ETH book with one bid level per entry and a fixed ask.
 *
 * @param bids - Bid levels, best-first.
 * @returns The l2Book response.
 */
const ethBook = (
  bids: { px: string; sz: string }[],
): Record<string, unknown> => ({
  coin: 'ETH',
  levels: [
    bids.map((bid) => ({ ...bid, n: 1 })),
    [{ px: '3001', sz: '10', n: 1 }],
  ],
});

/**
 * An orderStatus response for the chase's first child (oid 55).
 *
 * @param status - Venue status of the order.
 * @param sz - Size the order has left unfilled.
 * @returns The orderStatus response.
 */
const childStatus = (status: string, sz: string): Record<string, unknown> => ({
  status: 'order',
  order: {
    status,
    order: {
      coin: 'ETH',
      side: 'B',
      limitPx: '2999.1',
      sz,
      origSz: '1',
      oid: 55,
      timestamp: 1_700_000_000_000,
      isTrigger: false,
      triggerCondition: 'N/A',
      triggerPx: '0',
      children: [],
      isPositionTpsl: false,
      reduceOnly: false,
      orderType: 'Limit',
    },
  },
});

describe('HyperLiquidProvider - Chase re-pricing edge cases', () => {
  let provider: HyperLiquidProvider;
  let mockClientService: ReturnType<
    typeof setUpStrategyProvider
  >['mockClientService'];

  beforeEach(() => {
    ({ provider, mockClientService } = setUpStrategyProvider());
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('rechecks account support before the first repricing write after expiry', async () => {
    const order = vi.fn().mockResolvedValue(restedAs(55));
    const userToMultiSigSigners = vi.fn().mockResolvedValue(null);
    const { exchangeClient } = useStrategyClients({
      exchange: { order },
      info: {
        userToMultiSigSigners,
        l2Book: vi
          .fn()
          .mockResolvedValueOnce(ethBook([{ px: '2998.9', sz: '10' }]))
          .mockResolvedValue(ethBook([{ px: '2999.5', sz: '10' }])),
      },
    });

    const placed = await provider.placeOrder({
      ...baseOrder,
      orderType: 'chase',
      chaseIntervalMs: 1000,
    });
    expect(placed).toMatchObject({ success: true });
    const initialProbeCount = userToMultiSigSigners.mock.calls.length;
    userToMultiSigSigners.mockResolvedValue({
      authorizedUsers: ['0x1234567890123456789012345678901234567890'],
      threshold: 1,
    });
    vi.setSystemTime(Date.now() + HYPERLIQUID_ACCOUNT_SUPPORT_RECHECK_MS);
    await vi.advanceTimersByTimeAsync(1000);

    expect(userToMultiSigSigners).toHaveBeenCalledTimes(initialProbeCount + 1);
    expect(exchangeClient.cancel).not.toHaveBeenCalled();
    expect(order).toHaveBeenCalledTimes(1);
  });

  it('nets its own order off a whole-number level the book prints with a decimal', async () => {
    const order = vi.fn().mockResolvedValue(restedAs(55));
    const l2Book = vi
      .fn()
      .mockResolvedValueOnce(ethBook([{ px: '2998.9', sz: '10' }]))
      // The chase now holds the touch alone. The venue prints the whole-number
      // price it rests at as "2999.0", not the "2999" it was submitted at.
      .mockResolvedValue(
        ethBook([
          { px: '2999.0', sz: '1' },
          { px: '2998.9', sz: '10' },
        ]),
      );
    const { exchangeClient } = useStrategyClients({
      exchange: { order },
      info: { l2Book },
    });

    await provider.placeOrder({
      ...baseOrder,
      orderType: 'chase',
      chaseIntervalMs: 1000,
    });
    expect(order).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        orders: [expect.objectContaining({ p: '2999' })],
      }),
    );

    await vi.advanceTimersByTimeAsync(3000);

    // The external touch never moved, so the chase must not improve on itself.
    expect(exchangeClient.cancel).not.toHaveBeenCalled();
    expect(order).toHaveBeenCalledTimes(1);
    expect(await provider.getChaseOrders()).toStrictEqual([
      expect.objectContaining({
        restingOrderId: '55',
        restingPrice: '2999',
        repricings: 0,
        status: CHASE_ORDER_STATUS.Active,
      }),
    ]);
  });

  it('retries a refused post-only replacement on the next tick', async () => {
    const order = vi
      .fn()
      .mockResolvedValueOnce(restedAs(55))
      .mockRejectedValueOnce(
        new Error('Post only order would have immediately matched'),
      )
      .mockResolvedValue(restedAs(77));
    const l2Book = vi
      .fn()
      .mockResolvedValueOnce(ethBook([{ px: '2999', sz: '10' }]))
      .mockResolvedValueOnce(ethBook([{ px: '2998', sz: '10' }]))
      .mockResolvedValue(ethBook([{ px: '2997', sz: '10' }]));
    const { exchangeClient } = useStrategyClients({
      exchange: { order },
      info: { l2Book },
    });

    const placed = await provider.placeOrder({
      ...baseOrder,
      orderType: 'chase',
      chaseIntervalMs: 1000,
    });

    // First tick: the child is cancelled, then the venue refuses its
    // replacement. Nothing rests, but the chase is still running — and it
    // has rested before, so its last chased price stays published.
    await vi.advanceTimersByTimeAsync(1000);
    expect(exchangeClient.cancel).toHaveBeenCalledTimes(1);
    expect(order).toHaveBeenCalledTimes(2);
    expect(await provider.getChaseOrders()).toStrictEqual([
      expect.objectContaining({
        handle: placed.orderId,
        restingOrderId: null,
        restingPrice: '2999.1',
        status: CHASE_ORDER_STATUS.Active,
      }),
    ]);

    // Next tick: the remainder rests at the fresh touch, with nothing to cancel.
    await vi.advanceTimersByTimeAsync(1000);
    expect(exchangeClient.cancel).toHaveBeenCalledTimes(1);
    expect(order).toHaveBeenCalledTimes(3);
    expect(order).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        orders: [
          expect.objectContaining({
            p: '2997.1',
            s: '1',
            t: { limit: { tif: 'Alo' } },
          }),
        ],
      }),
    );
    expect(await provider.getChaseOrders()).toStrictEqual([
      expect.objectContaining({
        handle: placed.orderId,
        restingOrderId: '77',
        restingPrice: '2997.1',
        repricings: 1,
        status: CHASE_ORDER_STATUS.Active,
      }),
    ]);

    // Once 77 rests, cancelling the old child 55 no longer reaches the chase.
    await provider.cancelOrder({ orderId: '55', symbol: 'ETH' });
    expect(exchangeClient.cancel).toHaveBeenLastCalledWith({
      cancels: [{ a: 1, o: 55 }],
    });
    expect(await provider.getChaseOrders()).toStrictEqual([
      expect.objectContaining({
        restingOrderId: '77',
        status: CHASE_ORDER_STATUS.Active,
      }),
    ]);
  });

  it('ends filled when a partial fill leaves less than the venue minimum', async () => {
    const order = vi
      .fn()
      .mockResolvedValueOnce(restedAs(55))
      .mockRejectedValue(new Error('Order must have minimum value of $10'));
    const l2Book = vi
      .fn()
      .mockResolvedValueOnce(ethBook([{ px: '2999', sz: '10' }]))
      .mockResolvedValue(ethBook([{ px: '2998', sz: '10' }]));
    const { exchangeClient, infoClient } = useStrategyClients({
      exchange: { order },
      info: { l2Book },
    });

    const placed = await provider.placeOrder({
      ...baseOrder,
      orderType: 'chase',
      chaseIntervalMs: 1000,
    });
    // The child fills down to 0.003 ETH, about $9 at the next touch, before the
    // tick cancels it.
    infoClient.orderStatus
      .mockResolvedValueOnce(childStatus('open', '0.003'))
      .mockResolvedValue(childStatus('canceled', '0.003'));

    await vi.advanceTimersByTimeAsync(3000);

    expect(exchangeClient.cancel).toHaveBeenCalledTimes(1);
    // The remainder is never submitted: the venue would refuse it.
    expect(order).toHaveBeenCalledTimes(1);
    expect(await provider.getChaseOrders()).toStrictEqual([
      expect.objectContaining({
        handle: placed.orderId,
        restingOrderId: null,
        remainingSize: '0.003',
        status: CHASE_ORDER_STATUS.Filled,
      }),
    ]);
  });
  it('ends failed when an unfilled chase drops under the venue minimum', async () => {
    const order = vi.fn().mockResolvedValue(restedAs(55));
    const l2Book = vi
      .fn()
      .mockResolvedValueOnce(ethBook([{ px: '2999', sz: '10' }]))
      // The bid falls, so the full 0.0034 ETH is worth $9.996 at the new touch.
      .mockResolvedValue(ethBook([{ px: '2940', sz: '10' }]));
    const { exchangeClient, infoClient } = useStrategyClients({
      exchange: { order },
      info: { l2Book },
    });

    const placed = await provider.placeOrder({
      ...baseOrder,
      size: '0.0034',
      usdAmount: '10.2',
      orderType: 'chase',
      chaseIntervalMs: 1000,
    });
    infoClient.orderStatus
      .mockResolvedValueOnce(childStatus('open', '0.0034'))
      .mockResolvedValue(childStatus('canceled', '0.0034'));

    await vi.advanceTimersByTimeAsync(3000);

    expect(exchangeClient.cancel).toHaveBeenCalledTimes(1);
    expect(order).toHaveBeenCalledTimes(1);
    expect(await provider.getChaseOrders()).toStrictEqual([
      expect.objectContaining({
        handle: placed.orderId,
        restingOrderId: null,
        originalSize: '0.0034',
        remainingSize: '0.0034',
        status: CHASE_ORDER_STATUS.Failed,
      }),
    ]);
  });

  it('keeps refusing replacements from failing the session', async () => {
    const order = vi
      .fn()
      .mockResolvedValueOnce(restedAs(55))
      .mockRejectedValue(
        new Error('Post only order would have immediately matched'),
      );
    const l2Book = vi
      .fn()
      .mockResolvedValueOnce(ethBook([{ px: '2999', sz: '10' }]))
      .mockResolvedValueOnce(ethBook([{ px: '2998', sz: '10' }]))
      .mockResolvedValue(ethBook([{ px: '2990', sz: '10' }]));
    useStrategyClients({ exchange: { order }, info: { l2Book } });

    const placed = await provider.placeOrder({
      ...baseOrder,
      orderType: 'chase',
      chaseIntervalMs: 1000,
    });

    // Three refusals in a row leave the session active, waiting for its next
    // cycle; nothing rests and nothing has failed.
    await vi.advanceTimersByTimeAsync(3000);
    expect(order).toHaveBeenCalledTimes(4);
    expect(await provider.getChaseOrders()).toStrictEqual([
      expect.objectContaining({
        handle: placed.orderId,
        restingOrderId: null,
        status: CHASE_ORDER_STATUS.Active,
      }),
    ]);

    // The next accepted attempt rests one child at the newly read touch.
    order.mockResolvedValueOnce(restedAs(77));
    await vi.advanceTimersByTimeAsync(1000);
    expect(order).toHaveBeenCalledTimes(5);
    expect(order).toHaveBeenNthCalledWith(
      5,
      expect.objectContaining({
        orders: [expect.objectContaining({ p: '2990.1', s: '1' })],
      }),
    );
    expect(await provider.getChaseOrders()).toStrictEqual([
      expect.objectContaining({
        handle: placed.orderId,
        restingOrderId: '77',
        restingPrice: '2990.1',
        status: CHASE_ORDER_STATUS.Active,
      }),
    ]);
  });

  it('keeps a refused replacement retrying when the next book read fails', async () => {
    const order = vi
      .fn()
      .mockResolvedValueOnce(restedAs(55))
      .mockRejectedValueOnce(
        new Error('Post only order would have immediately matched'),
      )
      .mockResolvedValue(restedAs(77));
    const l2Book = vi
      .fn()
      .mockResolvedValueOnce(ethBook([{ px: '2999', sz: '10' }]))
      .mockResolvedValueOnce(ethBook([{ px: '2998', sz: '10' }]))
      .mockRejectedValueOnce(new Error('Network request failed'))
      .mockResolvedValue(ethBook([{ px: '2997', sz: '10' }]));
    const { exchangeClient } = useStrategyClients({
      exchange: { order },
      info: { l2Book },
    });

    const placed = await provider.placeOrder({
      ...baseOrder,
      orderType: 'chase',
      chaseIntervalMs: 1000,
    });

    // The replacement is refused, then the retry tick cannot read the book.
    await vi.advanceTimersByTimeAsync(2000);
    expect(order).toHaveBeenCalledTimes(2);
    expect(await provider.getChaseOrders()).toStrictEqual([
      expect.objectContaining({
        handle: placed.orderId,
        restingOrderId: null,
        status: CHASE_ORDER_STATUS.Active,
      }),
    ]);

    // The following tick rests the remainder at the touch it reads.
    await vi.advanceTimersByTimeAsync(1000);
    expect(exchangeClient.cancel).toHaveBeenCalledTimes(1);
    expect(order).toHaveBeenCalledTimes(3);
    expect(await provider.getChaseOrders()).toStrictEqual([
      expect.objectContaining({
        handle: placed.orderId,
        restingOrderId: '77',
        restingPrice: '2997.1',
        status: CHASE_ORDER_STATUS.Active,
      }),
    ]);
  });

  it.each([
    {
      path: 'cancelOrder',
      cancelChild: async (
        target: HyperLiquidProvider,
      ): Promise<boolean | undefined> =>
        (await target.cancelOrder({ orderId: '55', symbol: 'ETH' })).success,
    },
    {
      path: 'cancelOrders',
      cancelChild: async (
        target: HyperLiquidProvider,
      ): Promise<boolean | undefined> =>
        (await target.cancelOrders([{ orderId: '55', symbol: 'ETH' }]))
          .results[0]?.success,
    },
  ])(
    'stops the chase when $path cancels its last child while a refused replacement waits',
    async ({ cancelChild }) => {
      const order = vi
        .fn()
        .mockResolvedValueOnce(restedAs(55))
        .mockRejectedValueOnce(
          new Error('Post only order would have immediately matched'),
        )
        .mockResolvedValue(restedAs(77));
      const l2Book = vi
        .fn()
        .mockResolvedValueOnce(ethBook([{ px: '2999', sz: '10' }]))
        .mockResolvedValue(ethBook([{ px: '2998', sz: '10' }]));
      const { exchangeClient } = useStrategyClients({
        exchange: { order },
        info: { l2Book },
      });

      await provider.placeOrder({
        ...baseOrder,
        orderType: 'chase',
        chaseIntervalMs: 1000,
      });
      // Child 55 is cancelled for a replacement the venue refuses, so 55 is the
      // last child the caller saw.
      await vi.advanceTimersByTimeAsync(1000);
      expect(order).toHaveBeenCalledTimes(2);

      expect(await cancelChild(provider)).toBe(true);
      await vi.advanceTimersByTimeAsync(3000);

      // The cancel reached the chase: no second cancel of the dead child, no
      // replacement, and the handle is released.
      expect(exchangeClient.cancel).toHaveBeenCalledTimes(1);
      expect(order).toHaveBeenCalledTimes(2);
      expect(await provider.getChaseOrders()).toStrictEqual([]);
    },
  );

  it('rests only the confirmed remainder after refused replacements', async () => {
    const order = vi
      .fn()
      .mockResolvedValueOnce(restedAs(55))
      .mockRejectedValue(
        new Error('Post only order would have immediately matched'),
      );
    const l2Book = vi
      .fn()
      .mockResolvedValueOnce(ethBook([{ px: '2999', sz: '10' }]))
      .mockResolvedValueOnce(ethBook([{ px: '2998', sz: '10' }]))
      .mockResolvedValue(ethBook([{ px: '2997', sz: '10' }]));
    const { exchangeClient, infoClient } = useStrategyClients({
      exchange: { order },
      info: { l2Book },
    });
    // Child 55 fills down to 0.4 before the tick cancels it; its confirmed
    // remainder is the only size a replacement may carry.
    const statusFor = (
      oid: number,
      status: string,
      sz: string,
    ): Record<string, unknown> => ({
      status: 'order',
      order: {
        status,
        order: {
          coin: 'ETH',
          side: 'B',
          limitPx: '2999.1',
          sz,
          origSz: '1',
          oid,
          timestamp: 1_700_000_000_000,
          isTrigger: false,
          triggerCondition: 'N/A',
          triggerPx: '0',
          children: [],
          isPositionTpsl: false,
          reduceOnly: false,
          orderType: 'Limit',
        },
      },
    });
    // Child 55 fills down to 0.4 before the tick cancels it; its confirmed
    // remainder is the only size a replacement may carry. The reads, in
    // order: the tick's own-order liveness check, the remainder after the
    // cancel, then the resting replacement.
    infoClient.orderStatus
      .mockResolvedValueOnce(statusFor(55, 'open', '0.4'))
      .mockResolvedValueOnce(statusFor(55, 'canceled', '0.4'))
      .mockResolvedValue(statusFor(66, 'open', '0.4'));

    const placed = await provider.placeOrder({
      ...baseOrder,
      orderType: 'chase',
      chaseIntervalMs: 1000,
    });

    // Tick 1: cancel 55, confirm the 0.4 remainder, refuse the replacement.
    await vi.advanceTimersByTimeAsync(1000);
    expect(exchangeClient.cancel).toHaveBeenCalledTimes(1);
    expect(order).toHaveBeenCalledTimes(2);
    expect(await provider.getChaseOrders()).toStrictEqual([
      expect.objectContaining({
        handle: placed.orderId,
        restingOrderId: null,
        remainingSize: '0.4',
        status: CHASE_ORDER_STATUS.Active,
      }),
    ]);

    // Two more refused replacements still leave the session active.
    await vi.advanceTimersByTimeAsync(2000);
    expect(order).toHaveBeenCalledTimes(4);
    expect(await provider.getChaseOrders()).toStrictEqual([
      expect.objectContaining({
        handle: placed.orderId,
        restingOrderId: null,
        status: CHASE_ORDER_STATUS.Active,
      }),
    ]);

    // The next accepted attempt rests exactly the confirmed remainder.
    order.mockResolvedValueOnce(restedAs(66));
    await vi.advanceTimersByTimeAsync(1000);
    expect(order).toHaveBeenCalledTimes(5);
    expect(order).toHaveBeenNthCalledWith(
      5,
      expect.objectContaining({
        orders: [expect.objectContaining({ p: '2997.1', s: '0.4' })],
      }),
    );
    expect(await provider.getChaseOrders()).toStrictEqual([
      expect.objectContaining({
        handle: placed.orderId,
        restingOrderId: '66',
        remainingSize: '0.4',
        status: CHASE_ORDER_STATUS.Active,
      }),
    ]);
  });

  it('ends backgrounded rather than failed when a waiting chase is suspended', async () => {
    const order = vi
      .fn()
      .mockResolvedValueOnce(restedAs(55))
      .mockRejectedValueOnce(
        new Error('Post only order would have immediately matched'),
      )
      .mockResolvedValue(restedAs(77));
    const l2Book = vi
      .fn()
      .mockResolvedValueOnce(ethBook([{ px: '2999', sz: '10' }]))
      .mockResolvedValueOnce(ethBook([{ px: '2998', sz: '10' }]))
      .mockResolvedValue(ethBook([{ px: '2997', sz: '10' }]));
    useStrategyClients({ exchange: { order }, info: { l2Book } });

    const placed = await provider.placeOrder({
      ...baseOrder,
      orderType: 'chase',
      chaseIntervalMs: 1000,
    });
    // The replacement is refused, so the client backgrounds a chase with no
    // child on the book.
    await vi.advanceTimersByTimeAsync(1000);

    const [suspended] = await provider.suspendChaseOrders();
    // Nothing rests, so the status must not read as a resting limit order;
    // the reason travels in stopReason. The chase rested once, so its last
    // chased price stays published.
    expect(suspended).toMatchObject({
      handle: placed.orderId,
      restingOrderId: null,
      restingPrice: '2999.1',
      status: CHASE_ORDER_STATUS.Canceled,
      stopReason: CHASE_ORDER_STATUS.Backgrounded,
    });
    await vi.advanceTimersByTimeAsync(3000);
    expect(order).toHaveBeenCalledTimes(2);
  });

  it('ends duration-reached rather than failed when the window closes on a waiting chase', async () => {
    const order = vi
      .fn()
      .mockResolvedValueOnce(restedAs(55))
      .mockRejectedValue(
        new Error('Post only order would have immediately matched'),
      );
    const l2Book = vi
      .fn()
      .mockResolvedValueOnce(ethBook([{ px: '2999', sz: '10' }]))
      .mockResolvedValueOnce(ethBook([{ px: '2998', sz: '10' }]))
      .mockResolvedValue(ethBook([{ px: '2997', sz: '10' }]));
    useStrategyClients({ exchange: { order }, info: { l2Book } });

    const placed = await provider.placeOrder({
      ...baseOrder,
      orderType: 'chase',
      chaseIntervalMs: 1000,
      chaseMaxDurationMs: 1500,
    });
    // The replacement is refused, and the window closes before the retry.
    await vi.advanceTimersByTimeAsync(2000);

    expect(order).toHaveBeenCalledTimes(2);
    const [snapshot] = await provider.getChaseOrders();
    expect(snapshot).toMatchObject({
      handle: placed.orderId,
      restingOrderId: null,
      restingPrice: '2999.1',
      status: CHASE_ORDER_STATUS.Canceled,
      stopReason: CHASE_ORDER_STATUS.DurationReached,
    });
  });

  it('stops a waiting chase at the distance bound without another retry', async () => {
    const order = vi
      .fn()
      .mockResolvedValueOnce(restedAs(55))
      .mockRejectedValue(
        new Error('Post only order would have immediately matched'),
      );
    const l2Book = vi
      .fn()
      .mockResolvedValueOnce(ethBook([{ px: '2999', sz: '10' }]))
      // More than 10 bps above arrival: past the session's configured
      // boundary for a buy chase.
      .mockResolvedValue(ethBook([{ px: '3010', sz: '10' }]));
    useStrategyClients({ exchange: { order }, info: { l2Book } });

    const placed = await provider.placeOrder({
      ...baseOrder,
      orderType: 'chase',
      chaseIntervalMs: 1000,
      chaseMaxDistanceBps: 10,
    });

    // The refused replacement's retry tick reads a touch at the boundary and
    // stops instead of resting another child.
    await vi.advanceTimersByTimeAsync(3000);
    expect(order).toHaveBeenCalledTimes(2);
    const [stopped] = await provider.getChaseOrders();
    expect(stopped).toMatchObject({
      handle: placed.orderId,
      restingOrderId: null,
      restingPrice: '2999.1',
      status: CHASE_ORDER_STATUS.Canceled,
      stopReason: CHASE_ORDER_STATUS.MaxDistanceReached,
    });
  });

  it('keeps a waiting session running when one replacement is refused for oracle distance', async () => {
    // Would-cross refusals do not consume the oracle cap: one oracle refusal
    // after refused replacements is still the session's first, so the cap of
    // three oracle refusals in a row is intact.
    const order = vi
      .fn()
      .mockResolvedValueOnce(restedAs(55))
      .mockRejectedValueOnce(
        new Error('Post only order would have immediately matched'),
      )
      .mockRejectedValueOnce(new Error('Price too far from oracle'))
      .mockResolvedValue(restedAs(66));
    const l2Book = vi
      .fn()
      .mockResolvedValueOnce(ethBook([{ px: '2999', sz: '10' }]))
      .mockResolvedValueOnce(ethBook([{ px: '2998', sz: '10' }]))
      .mockResolvedValue(ethBook([{ px: '2997', sz: '10' }]));
    useStrategyClients({ exchange: { order }, info: { l2Book } });

    const placed = await provider.placeOrder({
      ...baseOrder,
      orderType: 'chase',
      chaseIntervalMs: 1000,
    });

    // Tick 1: cancel 55, refuse the replacement with would-cross.
    await vi.advanceTimersByTimeAsync(1000);
    expect(order).toHaveBeenCalledTimes(2);
    expect(await provider.getChaseOrders()).toStrictEqual([
      expect.objectContaining({
        handle: placed.orderId,
        restingOrderId: null,
        status: CHASE_ORDER_STATUS.Active,
      }),
    ]);

    // Tick 2: the oracle refusal is the session's first retryable refusal
    // under the cap, so the session waits for the next cycle rather than
    // ending failed.
    await vi.advanceTimersByTimeAsync(1000);
    expect(order).toHaveBeenCalledTimes(3);
    expect(await provider.getChaseOrders()).toStrictEqual([
      expect.objectContaining({
        handle: placed.orderId,
        restingOrderId: null,
        status: CHASE_ORDER_STATUS.Active,
      }),
    ]);

    // Tick 3: the next attempt rests the remainder.
    await vi.advanceTimersByTimeAsync(1000);
    expect(order).toHaveBeenCalledTimes(4);
    expect(await provider.getChaseOrders()).toStrictEqual([
      expect.objectContaining({
        handle: placed.orderId,
        restingOrderId: '66',
        status: CHASE_ORDER_STATUS.Active,
      }),
    ]);
  });

  it('keeps the last chased price in the snapshot after the child fills', async () => {
    const order = vi.fn().mockResolvedValue(restedAs(55));
    const l2Book = vi
      .fn()
      .mockResolvedValueOnce(ethBook([{ px: '2999', sz: '10' }]))
      // The level holds no more than the chase could, so the tick reads the
      // child's live remainder and finds it filled.
      .mockResolvedValue(ethBook([{ px: '2999', sz: '1' }]));
    const { exchangeClient, infoClient } = useStrategyClients({
      exchange: { order },
      info: { l2Book },
    });
    infoClient.orderStatus.mockResolvedValue(childStatus('filled', '0'));

    await provider.placeOrder({
      ...baseOrder,
      orderType: 'chase',
      chaseIntervalMs: 1000,
    });

    await vi.advanceTimersByTimeAsync(1000);

    // The fill is observed without a cancel; the child rested at 2999.1, and
    // the filled Chase keeps that price in its history.
    expect(exchangeClient.cancel).not.toHaveBeenCalled();
    expect(await provider.getChaseOrders()).toStrictEqual([
      expect.objectContaining({
        restingOrderId: null,
        restingPrice: '2999.1',
        status: CHASE_ORDER_STATUS.Filled,
      }),
    ]);
  });

  it('pushes the first rest to the onWaitingChaseSettled callback', async () => {
    const onWaitingChaseSettled = vi.fn();
    provider = createTestProvider({ onWaitingChaseSettled });
    const order = vi
      .fn()
      .mockRejectedValueOnce(
        new Error('Post only order would have immediately matched'),
      )
      .mockRejectedValueOnce(
        new Error('Post only order would have immediately matched'),
      )
      .mockRejectedValueOnce(
        new Error('Post only order would have immediately matched'),
      )
      .mockResolvedValue(restedAs(55));
    useStrategyClients({ exchange: { order } });

    vi.useFakeTimers();
    await provider.placeOrder({ ...baseOrder, orderType: 'chase' });
    expect(onWaitingChaseSettled).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(15_000);

    expect(onWaitingChaseSettled).toHaveBeenCalledTimes(1);
    expect(onWaitingChaseSettled).toHaveBeenCalledWith({
      handle: expect.stringMatching(/^chase-/u),
      outcome: 'rested',
      restingOrderId: '55',
      restingPrice: '2999.1',
      timestamp: expect.any(Number),
      providerId: 'hyperliquid',
    });
    vi.useRealTimers();
  });

  it('pushes a settled waiting session to the callback when it stops without resting', async () => {
    const onWaitingChaseSettled = vi.fn();
    provider = createTestProvider({ onWaitingChaseSettled });
    const order = vi
      .fn()
      .mockRejectedValue(
        new Error('Post only order would have immediately matched'),
      );
    useStrategyClients({ exchange: { order } });

    const placed = await provider.placeOrder({
      ...baseOrder,
      orderType: 'chase',
    });
    expect(onWaitingChaseSettled).not.toHaveBeenCalled();

    await provider.cancelOrder({
      orderId: placed.orderId as string,
      symbol: 'ETH',
    });

    // The terminal outcome of a session that never rested: one push, with no
    // resting order, so the watch is dropped without an executed event.
    expect(onWaitingChaseSettled).toHaveBeenCalledTimes(1);
    expect(onWaitingChaseSettled).toHaveBeenCalledWith({
      handle: placed.orderId,
      outcome: 'ended',
      timestamp: expect.any(Number),
      providerId: 'hyperliquid',
    });
  });

  it.each([
    {
      stop: 'suspension',
      orderParams: {},
      run: async (target: HyperLiquidProvider): Promise<ChaseOrder[]> =>
        await target.suspendChaseOrders(),
      expected: {
        status: CHASE_ORDER_STATUS.Canceled,
        stopReason: CHASE_ORDER_STATUS.Backgrounded,
      },
    },
    {
      stop: 'deadline',
      orderParams: { chaseMaxDurationMs: 15_000 },
      run: async (target: HyperLiquidProvider): Promise<ChaseOrder[]> => {
        await vi.advanceTimersByTimeAsync(15_000);
        return await target.getChaseOrders();
      },
      expected: {
        status: CHASE_ORDER_STATUS.Canceled,
        stopReason: CHASE_ORDER_STATUS.DurationReached,
      },
    },
    {
      stop: 'distance bound',
      orderParams: {},
      run: async (target: HyperLiquidProvider): Promise<ChaseOrder[]> => {
        await vi.advanceTimersByTimeAsync(15_000);
        return await target.getChaseOrders();
      },
      expected: {
        status: CHASE_ORDER_STATUS.Canceled,
        stopReason: CHASE_ORDER_STATUS.MaxDistanceReached,
      },
    },
  ])(
    'keeps a never-rested chase priceless when it stops by $stop',
    async (meta) => {
      const { run, expected } = meta;
      const onWaitingChaseSettled = vi.fn();
      provider = createTestProvider({ onWaitingChaseSettled });
      const order = vi
        .fn()
        .mockRejectedValue(
          new Error('Post only order would have immediately matched'),
        );
      const levels = (bid: string): unknown => [
        [{ px: bid, sz: '10', n: 1 }],
        [{ px: '3001', sz: '10', n: 1 }],
      ];
      const l2Book = vi
        .fn()
        // The preflight read and the two inline refreshes see the old touch.
        .mockResolvedValueOnce({ coin: 'ETH', levels: levels('2999') })
        .mockResolvedValueOnce({ coin: 'ETH', levels: levels('2999') })
        .mockResolvedValueOnce({ coin: 'ETH', levels: levels('2999') })
        // The waiting tick reads a touch more than 10 bps above arrival.
        .mockResolvedValue({ coin: 'ETH', levels: levels('3010') });
      useStrategyClients({ exchange: { order }, info: { l2Book } });

      const placed = await provider.placeOrder({
        ...baseOrder,
        orderType: 'chase',
        chaseIntervalMs: 15_000,
        chaseMaxDistanceBps: 10,
        ...meta.orderParams,
      });

      const [snapshot] = await run(provider);
      expect(snapshot).toMatchObject({
        handle: placed.orderId,
        restingOrderId: null,
        ...expected,
      });
      // A Chase that never rested publishes no price at all — not the quote
      // a refused attempt used.
      expect(snapshot).not.toHaveProperty('restingPrice');
      expect(snapshot).not.toHaveProperty('distanceChasedBps');
      expect(onWaitingChaseSettled).toHaveBeenCalledTimes(1);
      expect(onWaitingChaseSettled).toHaveBeenCalledWith({
        handle: placed.orderId,
        outcome: 'ended',
        timestamp: expect.any(Number),
        providerId: 'hyperliquid',
      });
      expect(order).toHaveBeenCalledTimes(3);
    },
  );

  describe('user cancellation during a reprice', () => {
    let handle: string;
    let venueCancel: Deferred<Record<string, unknown>>;
    let remainder: Deferred<Record<string, unknown>>;
    const cancel = vi.fn();
    const order = vi.fn();
    const orderStatus = vi.fn();

    /** Advance to the repricing cancel without resolving either venue response. */
    async function startReprice(): Promise<void> {
      venueCancel = createDeferred();
      remainder = createDeferred();
      cancel.mockReturnValueOnce(venueCancel.promise);
      order.mockResolvedValueOnce(restedAs(55));
      orderStatus
        .mockResolvedValueOnce(childStatus('open', '1'))
        .mockReturnValueOnce(remainder.promise);
      const l2Book = vi
        .fn()
        .mockResolvedValueOnce(ethBook([{ px: '2999', sz: '10' }]))
        .mockResolvedValue(
          ethBook([
            { px: '2999.1', sz: '1' }, // Only our child is left at this level.
            { px: '2998', sz: '10' },
          ]),
        );
      useStrategyClients({
        exchange: { order, cancel },
        info: { l2Book, orderStatus },
      });
      ({ orderId: handle = '' } = await provider.placeOrder({
        ...baseOrder,
        orderType: 'chase',
        chaseIntervalMs: 1000,
      }));
      await vi.advanceTimersByTimeAsync(1000);
      expect(cancel).toHaveBeenCalledExactlyOnceWith({
        cancels: [{ a: 1, o: 55 }],
      });
      expect(orderStatus).toHaveBeenCalledTimes(1);
    }

    describe('when the repricing cancel reports the child gone', () => {
      let cancellation: Promise<CancelOrderResult>;

      /** Cancel while the venue cancel is pending, then hold the gone child’s status read. */
      async function cancelDuringReprice(): Promise<void> {
        await startReprice();
        cancellation = provider.cancelOrder({
          orderId: handle,
          symbol: 'ETH',
        });
        venueCancel.resolve({
          status: 'ok',
          response: {
            data: {
              statuses: [
                {
                  error: 'Order was never placed, already canceled, or filled.',
                },
              ],
            },
          },
        });
        await vi.advanceTimersByTimeAsync(0);
        expect(orderStatus).toHaveBeenCalledTimes(2);
        expect(
          await Promise.race([cancellation, Promise.resolve('pending')]),
        ).toBe('pending');
      }

      it('records a confirmed fill in the cancellation snapshot', async () => {
        await cancelDuringReprice();
        remainder.resolve(childStatus('filled', '0'));
        expect(await cancellation).toMatchObject({
          success: true,
          chaseOrder: {
            handle,
            restingOrderId: null,
            remainingSize: '0',
            status: CHASE_ORDER_STATUS.Filled,
          },
        });
        expect(order).toHaveBeenCalledTimes(1);
        expect(cancel).toHaveBeenCalledTimes(1);
        expect(await provider.getChaseOrders()).toStrictEqual([]);
      });

      it('keeps a gone child unresolved while status is open and records its later fill', async () => {
        await cancelDuringReprice();
        remainder.resolve(childStatus('open', '1'));
        expect(await cancellation).toStrictEqual({
          success: true,
          orderId: handle,
        });
        orderStatus.mockResolvedValueOnce(childStatus('open', '1'));
        expect(await provider.getChaseOrders()).toStrictEqual([
          expect.objectContaining({
            handle,
            restingOrderId: null,
            status: CHASE_ORDER_STATUS.TerminationPending,
          }),
        ]);
        orderStatus.mockResolvedValueOnce(childStatus('filled', '0'));
        expect(await provider.getChaseOrders()).toStrictEqual([
          expect.objectContaining({
            handle,
            restingOrderId: null,
            remainingSize: '0',
            status: CHASE_ORDER_STATUS.Filled,
          }),
        ]);
      });
    });

    it.each(['canceled', 'open'])(
      'waits for the partial-fill remainder on explicit strategy cancellation (venue status: %s)',
      async (status) => {
        await startReprice();
        venueCancel.resolve({
          status: 'ok',
          response: { data: { statuses: ['success'] } },
        });
        await vi.advanceTimersByTimeAsync(0);
        expect(orderStatus).toHaveBeenCalledTimes(2);
        const cancellation = provider.cancelOrder({
          orderId: handle,
          symbol: 'ETH',
          orderType: 'chase',
        });
        await vi.advanceTimersByTimeAsync(0);
        expect(
          await Promise.race([cancellation, Promise.resolve('pending')]),
        ).toBe('pending');
        remainder.resolve(childStatus(status, '0.4'));
        expect(await cancellation).toMatchObject({
          success: true,
          chaseOrder: {
            handle,
            restingOrderId: null,
            remainingSize: '0.4',
            status: CHASE_ORDER_STATUS.Canceled,
          },
        });
        expect(order).toHaveBeenCalledTimes(1);
        expect(cancel).toHaveBeenCalledTimes(1);
        expect(await provider.getChaseOrders()).toStrictEqual([]);
      },
    );
  });

  it('reports a first rest, never an end, when a cancel lands during the waiting submission', async () => {
    const onWaitingChaseSettled = vi.fn();
    provider = createTestProvider({ onWaitingChaseSettled });
    const wouldCross = new Error(
      'Post only order would have immediately matched',
    );
    let release!: (response: Record<string, unknown>) => void;
    const held = new Promise<Record<string, unknown>>((resolve) => {
      release = resolve;
    });
    const order = vi
      .fn()
      .mockRejectedValueOnce(wouldCross)
      .mockRejectedValueOnce(wouldCross)
      .mockRejectedValueOnce(wouldCross)
      .mockImplementationOnce(() => held);
    useStrategyClients({ exchange: { order } });

    vi.useFakeTimers();
    const placed = await provider.placeOrder({
      ...baseOrder,
      orderType: 'chase',
      chaseIntervalMs: 1000,
    });
    expect(placed.placement).toBe('waiting');

    // The waiting tick's first submission is in flight when the cancel lands.
    await vi.advanceTimersByTimeAsync(1000);
    expect(order).toHaveBeenCalledTimes(4);
    const cancelPromise = provider.cancelOrder({
      orderId: placed.orderId as string,
      symbol: 'ETH',
    });
    await vi.advanceTimersByTimeAsync(0);

    // The venue accepts: the settlement is a first rest, exactly once.
    release(restedAs(66));
    const cancelResult = await cancelPromise;
    expect(cancelResult.success).toBe(true);
    expect(onWaitingChaseSettled).toHaveBeenCalledTimes(1);
    expect(onWaitingChaseSettled).toHaveBeenCalledWith({
      handle: placed.orderId,
      outcome: 'rested',
      restingOrderId: '66',
      restingPrice: '2999.1',
      timestamp: expect.any(Number),
      providerId: 'hyperliquid',
    });
    vi.useRealTimers();
  });

  it('cancel all stops a waiting Chase before its first rest and cancels the ordinary order', async () => {
    const order = vi
      .fn()
      .mockRejectedValue(
        new Error('Post only order would have immediately matched'),
      );
    const { exchangeClient } = useStrategyClients({ exchange: { order } });
    const { orderId: handle, placement } = await provider.placeOrder({
      ...baseOrder,
      orderType: 'chase',
      chaseIntervalMs: 1000,
    });
    expect(placement).toBe('waiting');
    order.mockResolvedValue(restedAs(88));
    vi.spyOn(provider, 'getOpenOrders').mockResolvedValue([
      createMockOrder({ orderId: '55', symbol: 'ETH' }),
    ]);
    const { controller } = ownershipController(provider, 'hyperliquid');
    const result = await controller.cancelOrders({ cancelAll: true });
    expect(result).toMatchObject({
      status: 'all',
      successCount: 2,
      results: [
        { orderId: '55', success: true },
        { orderId: handle, success: true },
      ],
    });
    await vi.advanceTimersByTimeAsync(2000);
    expect(order).toHaveBeenCalledTimes(3);
    expect(exchangeClient.cancel).toHaveBeenCalledExactlyOnceWith({
      cancels: [{ a: 1, o: 55 }],
    });
    expect(await provider.getChaseOrders()).toStrictEqual([]);
  });

  it('keeps a timed-out waiting submission unresolved until its exact child is found', async () => {
    const onWaitingChaseSettled = vi.fn();
    provider = createTestProvider({ onWaitingChaseSettled });
    const held = createDeferred<Record<string, unknown>>();
    const order = vi
      .fn<
        (params: {
          orders: { c: string }[];
        }) => Promise<Record<string, unknown>>
      >()
      .mockRejectedValue(
        new Error('Post only order would have immediately matched'),
      );
    const orderStatus = vi.fn().mockResolvedValue({ status: 'unknownOid' });
    const { exchangeClient } = useStrategyClients({
      exchange: { order },
      info: { orderStatus },
    });
    const { orderId: handle = '' } = await provider.placeOrder({
      ...baseOrder,
      orderType: 'chase',
      chaseIntervalMs: 1000,
    });
    order.mockImplementationOnce(async () => {
      // The timeout is after the SDK's final dispatch fence, not a refused signature.
      const beforeDispatch =
        mockClientService.getExchangeClient.mock.lastCall?.[0];
      assert(beforeDispatch);
      await beforeDispatch();
      const guards = mockClientService.getExchangeClient.mock.lastCall?.[1];
      assert(guards?.onBeforeTransportDispatch);
      guards.beforeRequestSync?.();
      guards.onBeforeTransportDispatch();
      return await held.promise;
    });
    await vi.advanceTimersByTimeAsync(1000);
    expect(order).toHaveBeenCalledTimes(4);
    const cancellation = provider.cancelOrder({
      orderId: handle,
      symbol: 'ETH',
      orderType: 'chase',
    });
    held.reject(new Error('Transport timeout'));
    const result = await cancellation;
    expect(result.success).toBe(false);
    expect(result).not.toHaveProperty('chaseOrder');
    expect(onWaitingChaseSettled).not.toHaveBeenCalled();
    expect(await provider.getChaseOrders()).toMatchObject([
      { handle, status: CHASE_ORDER_STATUS.TerminationPending },
    ]);
    const cloid = order.mock.calls[3][0].orders[0].c;
    expect(cloid).toMatch(/^0x[0-9a-f]{32}$/u);
    expect(orderStatus).toHaveBeenCalledWith(
      expect.objectContaining({ oid: cloid }),
    );
    orderStatus.mockResolvedValueOnce({
      status: 'order',
      order: {
        status: 'open',
        order: { coin: 'ETH', oid: 55, cloid: null, sz: '1' },
      },
    });
    expect(await provider.getChaseOrders()).toMatchObject([
      {
        handle,
        restingOrderId: null,
        status: CHASE_ORDER_STATUS.TerminationPending,
      },
    ]);
    expect(onWaitingChaseSettled).not.toHaveBeenCalled();
    orderStatus.mockResolvedValue({
      status: 'order',
      order: {
        status: 'open',
        order: { coin: 'ETH', oid: 66, cloid, sz: '0.7' },
      },
    });
    expect(await provider.getChaseOrders()).toMatchObject([
      {
        handle,
        restingOrderId: '66',
        remainingSize: '0.7',
        status: CHASE_ORDER_STATUS.TerminationPending,
      },
    ]);
    expect(onWaitingChaseSettled).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        handle,
        outcome: 'rested',
        restingOrderId: '66',
      }),
    );
    orderStatus.mockResolvedValue(childStatus('canceled', '0.7'));
    expect(
      await provider.cancelOrder({
        orderId: handle,
        symbol: 'ETH',
        orderType: 'chase',
      }),
    ).toMatchObject({
      success: true,
      chaseOrder: { status: CHASE_ORDER_STATUS.Canceled, remainingSize: '0.7' },
    });
    expect(exchangeClient.cancel).toHaveBeenCalledExactlyOnceWith({
      cancels: [{ a: 1, o: 66 }],
    });
    expect(order).toHaveBeenCalledTimes(4);
  });

  it('reports an end when a cancel lands during a first submission the venue refuses', async () => {
    const onWaitingChaseSettled = vi.fn();
    provider = createTestProvider({ onWaitingChaseSettled });
    const wouldCross = new Error(
      'Post only order would have immediately matched',
    );
    let rejectHeld!: (error: Error) => void;
    const held = new Promise<Record<string, unknown>>((_resolve, reject) => {
      rejectHeld = reject;
    });
    const order = vi
      .fn()
      .mockRejectedValueOnce(wouldCross)
      .mockRejectedValueOnce(wouldCross)
      .mockRejectedValueOnce(wouldCross)
      .mockImplementationOnce(() => held);
    useStrategyClients({ exchange: { order } });

    vi.useFakeTimers();
    const placed = await provider.placeOrder({
      ...baseOrder,
      orderType: 'chase',
      chaseIntervalMs: 1000,
    });

    await vi.advanceTimersByTimeAsync(1000);
    const cancelPromise = provider.cancelOrder({
      orderId: placed.orderId as string,
      symbol: 'ETH',
    });
    await vi.advanceTimersByTimeAsync(0);

    // The venue refuses: the session owns nothing, so the settlement is the
    // ended outcome, and the cancel's snapshot carries the cancellation.
    rejectHeld(wouldCross);
    const cancelResult = await cancelPromise;
    expect(cancelResult.success).toBe(true);
    expect(cancelResult.chaseOrder).toMatchObject({
      handle: placed.orderId,
      restingOrderId: null,
      status: CHASE_ORDER_STATUS.Canceled,
    });
    expect(onWaitingChaseSettled).toHaveBeenCalledTimes(1);
    expect(onWaitingChaseSettled).toHaveBeenCalledWith({
      handle: placed.orderId,
      outcome: 'ended',
      timestamp: expect.any(Number),
      providerId: 'hyperliquid',
    });
    vi.useRealTimers();
  });

  it('releases the waiting watch on disconnect without claiming a timed-out child never rested', async () => {
    const onWaitingChaseSettled = vi.fn();
    provider = createTestProvider({ onWaitingChaseSettled });
    const order = vi
      .fn()
      .mockRejectedValue(
        new Error('Post only order would have immediately matched'),
      );
    useStrategyClients({ exchange: { order } });
    const { orderId: handle } = await provider.placeOrder({
      ...baseOrder,
      orderType: 'chase',
      chaseIntervalMs: 1000,
    });
    order.mockImplementationOnce(async () => {
      const beforeDispatch =
        mockClientService.getExchangeClient.mock.lastCall?.[0];
      assert(beforeDispatch);
      await beforeDispatch();
      const guards = mockClientService.getExchangeClient.mock.lastCall?.[1];
      assert(guards?.onBeforeTransportDispatch);
      guards.beforeRequestSync?.();
      guards.onBeforeTransportDispatch();
      throw new Error('Transport timeout');
    });
    await vi.advanceTimersByTimeAsync(1000);
    expect(onWaitingChaseSettled).not.toHaveBeenCalled();
    await provider.disconnect();
    expect(onWaitingChaseSettled).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ handle, outcome: 'unconfirmed' }),
    );
  });

  it('reports an end when the provider disconnects during a first submission', async () => {
    const onWaitingChaseSettled = vi.fn();
    provider = createTestProvider({ onWaitingChaseSettled });
    const wouldCross = new Error(
      'Post only order would have immediately matched',
    );
    let rejectHeld!: (error: Error) => void;
    const held = new Promise<Record<string, unknown>>((_resolve, reject) => {
      rejectHeld = reject;
    });
    const order = vi
      .fn()
      .mockRejectedValueOnce(wouldCross)
      .mockRejectedValueOnce(wouldCross)
      .mockRejectedValueOnce(wouldCross)
      .mockImplementationOnce(() => held);
    useStrategyClients({ exchange: { order } });

    vi.useFakeTimers();
    await provider.placeOrder({
      ...baseOrder,
      orderType: 'chase',
      chaseIntervalMs: 1000,
    });
    await vi.advanceTimersByTimeAsync(1000);

    const disconnectPromise = provider.disconnect();
    await vi.advanceTimersByTimeAsync(0);
    rejectHeld(wouldCross);
    await disconnectPromise;
    await vi.advanceTimersByTimeAsync(0);

    expect(onWaitingChaseSettled).toHaveBeenCalledTimes(1);
    expect(onWaitingChaseSettled).toHaveBeenCalledWith({
      handle: expect.stringMatching(/^chase-/u),
      outcome: 'ended',
      timestamp: expect.any(Number),
      providerId: 'hyperliquid',
    });
    vi.useRealTimers();
  });

  it('pushes a settled waiting session when three oracle refusals end it', async () => {
    const onWaitingChaseSettled = vi.fn();
    provider = createTestProvider({ onWaitingChaseSettled });
    // The initial placement is refused three times (would-cross), so the
    // session waits with nothing ever rested; its next three attempts are
    // refused for oracle distance, which exceeds the cap on the retry and
    // ends the childless session as failed.
    const wouldCross = new Error(
      'Post only order would have immediately matched',
    );
    const order = vi
      .fn()
      .mockRejectedValueOnce(wouldCross)
      .mockRejectedValueOnce(wouldCross)
      .mockRejectedValueOnce(wouldCross)
      .mockRejectedValue(new Error('Price too far from oracle'));
    useStrategyClients({ exchange: { order } });

    vi.useFakeTimers();
    const placed = await provider.placeOrder({
      ...baseOrder,
      orderType: 'chase',
      chaseIntervalMs: 1000,
    });
    expect(placed.placement).toBe('waiting');

    await vi.advanceTimersByTimeAsync(3000);
    expect(order).toHaveBeenCalledTimes(6);
    const [snapshot] = await provider.getChaseOrders();
    expect(snapshot).toMatchObject({
      handle: placed.orderId,
      restingOrderId: null,
      status: CHASE_ORDER_STATUS.Failed,
    });
    expect(snapshot).not.toHaveProperty('restingPrice');
    expect(snapshot).not.toHaveProperty('distanceChasedBps');

    expect(onWaitingChaseSettled).toHaveBeenCalledTimes(1);
    expect(onWaitingChaseSettled).toHaveBeenCalledWith({
      handle: placed.orderId,
      outcome: 'ended',
      timestamp: expect.any(Number),
      providerId: 'hyperliquid',
    });
    vi.useRealTimers();
  });

  it('pushes a settled waiting session when its remainder drops under the venue minimum', async () => {
    const onWaitingChaseSettled = vi.fn();
    provider = createTestProvider({ onWaitingChaseSettled });
    // The waiting session's first attempt is refused would-cross; its retry
    // reads a touch that puts the full size under the venue's per-order
    // minimum, so nothing can rest and the chase ends failed.
    const order = vi
      .fn()
      .mockRejectedValue(
        new Error('Post only order would have immediately matched'),
      );
    const l2Book = vi
      .fn()
      .mockResolvedValueOnce(ethBook([{ px: '2999', sz: '10' }]))
      .mockResolvedValue(ethBook([{ px: '2940', sz: '10' }]));
    useStrategyClients({ exchange: { order }, info: { l2Book } });

    const placed = await provider.placeOrder({
      ...baseOrder,
      size: '0.0034',
      usdAmount: '10.2',
      orderType: 'chase',
      chaseIntervalMs: 1000,
    });

    await vi.advanceTimersByTimeAsync(2000);
    expect(await provider.getChaseOrders()).toStrictEqual([
      expect.objectContaining({
        handle: placed.orderId,
        restingOrderId: null,
        status: CHASE_ORDER_STATUS.Failed,
      }),
    ]);

    expect(onWaitingChaseSettled).toHaveBeenCalledTimes(1);
    expect(onWaitingChaseSettled).toHaveBeenCalledWith({
      handle: placed.orderId,
      outcome: 'ended',
      timestamp: expect.any(Number),
      providerId: 'hyperliquid',
    });
  });
});
