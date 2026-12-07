/**
 * Open orders reconciliation: exchange ACKs and the user-wide `orderUpdates`
 * stream correct the throttled per-DEX `openOrders` snapshots.
 * Uses the real adapter so HIP-3 symbols route to their own DEX.
 */
import type { Hex } from '@metamask/utils';
import type {
  ClearinghouseStateWsEvent,
  OpenOrdersWsEvent,
  OrderUpdatesWsEvent,
} from '@nktkas/hyperliquid';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';

import { ORDER_RECONCILIATION_TTL_MS } from '../../../src/constants/perpsConfig.js';
import type { HyperLiquidClientService } from '../../../src/services/HyperLiquidClientService.js';
import { HyperLiquidSubscriptionService } from '../../../src/services/HyperLiquidSubscriptionService.js';
import type { HyperLiquidWalletService } from '../../../src/services/HyperLiquidWalletService.js';
import type { FrontendOrder } from '../../../src/types/hyperliquid-types.js';
import type { Order } from '../../../src/types/index.js';
import { createMockInfrastructure } from '../../helpers/serviceMocks.js';

const USER = '0x00000000000000000000000000000000000000aa' as Hex;
const OTHER_USER = '0x00000000000000000000000000000000000000bb' as Hex;
const HIP3_DEX = 'xyz';

type LiveClient = NonNullable<
  ReturnType<HyperLiquidClientService['getSubscriptionClient']>
>;
type FakeClient = Pick<
  LiveClient,
  'webData3' | 'clearinghouseState' | 'openOrders' | 'orderUpdates'
>;
type OrderStatus = OrderUpdatesWsEvent[number]['status'];

/**
 * An `openOrders` row as the venue sends it.
 *
 * @param oid - Order id.
 * @param overrides - Fields to change.
 * @returns The row.
 */
function row(
  oid: number,
  overrides: Partial<FrontendOrder> = {},
): FrontendOrder {
  return {
    coin: 'BTC',
    side: 'B',
    limitPx: '40000',
    sz: '1',
    oid,
    timestamp: 1,
    origSz: '1',
    triggerCondition: 'N/A',
    isTrigger: false,
    triggerPx: '0',
    children: [],
    isPositionTpsl: false,
    reduceOnly: false,
    orderType: 'Limit',
    tif: 'Gtc',
    cloid: null,
    ...overrides,
  };
}

describe('HyperLiquidSubscriptionService open orders reconciliation', () => {
  let service: HyperLiquidSubscriptionService;
  let deps: ReturnType<typeof createMockInfrastructure>;
  let client: { [Method in keyof FakeClient]: Mock<FakeClient[Method]> };
  let epoch: number;
  let streamUser: Hex;
  let getInfoClient: Mock<HyperLiquidClientService['getInfoClient']>;
  let openOrdersListeners: Map<string, (data: OpenOrdersWsEvent) => void>;
  let clearinghouseListeners: Map<
    string,
    (data: ClearinghouseStateWsEvent) => void
  >;
  let orderUpdatesListeners: ((data: OrderUpdatesWsEvent) => void)[];
  let orderUpdatesSubscriptions: { unsubscribe: Mock<() => Promise<void>> }[];
  let published: Order[][];

  const subscription = (): { unsubscribe: Mock<() => Promise<void>> } => ({
    unsubscribe: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
  });

  const flush = async (): Promise<void> => {
    await vi.advanceTimersByTimeAsync(0);
  };

  const snapshot = (dex: string, orders: FrontendOrder[]): void => {
    openOrdersListeners.get(dex)?.({ dex, user: USER, orders });
  };

  const frames = (
    statuses: {
      order: FrontendOrder;
      status: OrderStatus;
      statusTimestamp: number;
    }[],
  ): OrderUpdatesWsEvent =>
    statuses.map(({ order, status, statusTimestamp }) => ({
      order: {
        coin: order.coin,
        side: order.side,
        limitPx: order.limitPx,
        sz: order.sz,
        oid: order.oid,
        timestamp: order.timestamp,
        origSz: order.origSz,
      },
      status,
      statusTimestamp,
    }));

  const updates = (statuses: Parameters<typeof frames>[0]): void => {
    orderUpdatesListeners.at(-1)?.(frames(statuses));
  };

  const listed = (): { id: string; symbol: string; size: string }[] =>
    (published.at(-1) ?? []).map((order) => ({
      id: order.orderId,
      symbol: order.symbol,
      size: order.size,
    }));

  const listedIds = (): string[] => listed().map((order) => order.id);

  const flatAccount = (dex: string): void => {
    const summary = {
      accountValue: '100',
      totalNtlPos: '0',
      totalRawUsd: '100',
      totalMarginUsed: '0',
    };
    clearinghouseListeners.get(dex)?.({
      dex,
      user: USER,
      clearinghouseState: {
        marginSummary: summary,
        crossMarginSummary: summary,
        crossMaintenanceMarginUsed: '0',
        withdrawable: '100',
        assetPositions: [],
        time: 1,
      },
    });
  };

  /**
   * Subscribe to orders and deliver an initial snapshot for both DEXs.
   *
   * @param initial - Main-DEX rows of the first snapshot.
   * @returns The unsubscribe function.
   */
  const subscribeOrders = async (
    initial: FrontendOrder[] = [],
  ): Promise<() => void> => {
    const unsubscribe = service.subscribeToOrders({
      callback: (orders) => published.push(orders),
    });
    await flush();
    snapshot('', initial);
    snapshot(HIP3_DEX, []);
    return unsubscribe;
  };

  /**
   * A fake subscription client that records its listeners and handles.
   *
   * @returns The client.
   */
  const createClient = (): typeof client => ({
    webData3: vi.fn<FakeClient['webData3']>(async () => subscription()),
    clearinghouseState: vi.fn<FakeClient['clearinghouseState']>(
      async (params, listener) => {
        clearinghouseListeners.set(params.dex ?? '', listener);
        return subscription();
      },
    ),
    openOrders: vi.fn<FakeClient['openOrders']>(async (params, listener) => {
      openOrdersListeners.set(params.dex ?? '', listener);
      return subscription();
    }),
    orderUpdates: vi.fn<FakeClient['orderUpdates']>(
      async (_params, listener) => {
        orderUpdatesListeners.push(listener);
        const sub = subscription();
        orderUpdatesSubscriptions.push(sub);
        return sub;
      },
    ),
  });

  /**
   * A service on the current fake client, epoch and wallet.
   *
   * @returns The service.
   */
  const createService = (): HyperLiquidSubscriptionService => {
    const clientService: Partial<HyperLiquidClientService> = {
      ensureSubscriptionClient: async () => undefined,
      getSubscriptionClient: () => {
        const live: FakeClient = client;
        return live as LiveClient;
      },
      ensureTransportReady: async () => undefined,
      getConnectionEpoch: () => epoch,
      getInfoClient,
      isConnectionTerminated: () => false,
      isTestnetMode: () => false,
    };
    const walletService: Partial<HyperLiquidWalletService> = {
      createWalletAdapter: vi.fn().mockReturnValue({}),
      getUserAddressWithDefault: async () => streamUser,
      getAccountStreamAddress: () => streamUser,
    };
    return new HyperLiquidSubscriptionService(
      clientService as HyperLiquidClientService,
      walletService as HyperLiquidWalletService,
      deps,
      true,
      [HIP3_DEX],
    );
  };

  beforeEach(() => {
    vi.useFakeTimers();
    deps = createMockInfrastructure();
    epoch = 1;
    streamUser = USER;
    getInfoClient = vi.fn<HyperLiquidClientService['getInfoClient']>();
    openOrdersListeners = new Map();
    clearinghouseListeners = new Map();
    orderUpdatesListeners = [];
    orderUpdatesSubscriptions = [];
    published = [];
    client = createClient();
    service = createService();
  });

  afterEach(() => {
    service.clearAll();
    vi.useRealTimers();
  });

  it('opens one user-wide orderUpdates subscription on the shared client for every DEX', async () => {
    await subscribeOrders();
    const second = service.subscribeToOrders({ callback: vi.fn() });
    await flush();

    expect(client.orderUpdates).toHaveBeenCalledTimes(1);
    expect(client.orderUpdates).toHaveBeenCalledWith(
      { user: USER },
      expect.any(Function),
      expect.any(Object),
    );
    expect(client.openOrders).toHaveBeenCalledTimes(2);
    second();
  });

  it('lists an acknowledged resting order before the snapshot and once after it catches up', async () => {
    await subscribeOrders();

    service.reconcileRestingOrderAck(USER, row(1));
    expect(listedIds()).toStrictEqual(['1']);

    // A throttled snapshot from before the order rested.
    snapshot('', []);
    expect(listedIds()).toStrictEqual(['1']);

    snapshot('', [row(1)]);
    expect(listedIds()).toStrictEqual(['1']);

    // Once confirmed, the snapshot is the authority again.
    snapshot('', []);
    expect(listedIds()).toStrictEqual([]);
  });

  it('does not duplicate an order listed by both the ACK and the snapshot', async () => {
    await subscribeOrders([row(1)]);

    service.reconcileRestingOrderAck(USER, row(1));
    snapshot('', [row(1), row(1)]);

    expect(listedIds()).toStrictEqual(['1']);
  });

  it('removes a final order at once and a late snapshot cannot resurrect it', async () => {
    await subscribeOrders([row(2)]);
    expect(listedIds()).toStrictEqual(['2']);

    updates([{ order: row(2), status: 'canceled', statusTimestamp: 100 }]);
    expect(listedIds()).toStrictEqual([]);

    snapshot('', [row(2)]);
    expect(listedIds()).toStrictEqual([]);
  });

  it('applies statuses in statusTimestamp order and never after a final one', async () => {
    await subscribeOrders([row(3)]);

    updates([
      { order: row(3, { sz: '0.4' }), status: 'open', statusTimestamp: 200 },
    ]);
    expect(listed()).toStrictEqual([{ id: '3', symbol: 'BTC', size: '0.4' }]);

    // Out of order: older than the partial fill above.
    updates([
      { order: row(3, { sz: '0.7' }), status: 'open', statusTimestamp: 100 },
    ]);
    expect(listed()).toStrictEqual([{ id: '3', symbol: 'BTC', size: '0.4' }]);

    updates([{ order: row(3), status: 'filled', statusTimestamp: 300 }]);
    updates([{ order: row(3), status: 'open', statusTimestamp: 400 }]);
    snapshot('', [row(3)]);
    expect(listedIds()).toStrictEqual([]);
  });

  it('keeps a streamed partial-fill size over a stale snapshot', async () => {
    await subscribeOrders([row(3)]);

    updates([
      { order: row(3, { sz: '0.4' }), status: 'open', statusTimestamp: 200 },
    ]);
    snapshot('', [row(3)]);

    expect(listed()).toStrictEqual([{ id: '3', symbol: 'BTC', size: '0.4' }]);
  });

  it('applies a partial fill streamed before the resting ACK', async () => {
    await subscribeOrders();

    updates([
      { order: row(31, { sz: '0.4' }), status: 'open', statusTimestamp: 100 },
    ]);
    service.reconcileRestingOrderAck(USER, row(31));

    expect(listed()).toStrictEqual([{ id: '31', symbol: 'BTC', size: '0.4' }]);
  });

  it('keeps a final order out of a stale snapshot after ORDER_RECONCILIATION_TTL_MS', async () => {
    await subscribeOrders([row(2), row(20)]);
    updates([{ order: row(2), status: 'canceled', statusTimestamp: 100 }]);

    vi.setSystemTime(Date.now() + ORDER_RECONCILIATION_TTL_MS + 1);
    snapshot('', [row(2), row(20)]);

    expect(listedIds()).toStrictEqual(['20']);
  });

  it('drops an expired ACK on the next stream update while snapshots are withheld', async () => {
    await subscribeOrders([row(81)]);
    service.reconcileRestingOrderAck(USER, row(8));
    expect(listedIds()).toStrictEqual(['81', '8']);

    vi.setSystemTime(Date.now() + ORDER_RECONCILIATION_TTL_MS + 1);
    updates([
      { order: row(81, { sz: '0.5' }), status: 'open', statusTimestamp: 100 },
    ]);

    expect(listed()).toStrictEqual([{ id: '81', symbol: 'BTC', size: '0.5' }]);
  });

  it('publishes the venue row that confirms an otherwise identical ACK row', async () => {
    await subscribeOrders();
    service.reconcileRestingOrderAck(USER, row(1, { timestamp: 5 }));
    const deliveries = published.length;

    snapshot('', [row(1, { timestamp: 9 })]);

    expect(published).toHaveLength(deliveries + 1);
    expect(published.at(-1)).toStrictEqual([
      expect.objectContaining({ orderId: '1', timestamp: 9 }),
    ]);
  });

  it('lets a snapshot with a smaller remaining size win over an older streamed size', async () => {
    await subscribeOrders([row(3)]);

    updates([{ order: row(3), status: 'open', statusTimestamp: 100 }]);
    snapshot('', [row(3, { sz: '0.4' })]);
    expect(listed()).toStrictEqual([{ id: '3', symbol: 'BTC', size: '0.4' }]);

    // A modified order (new original size) takes the venue row.
    snapshot('', [row(3, { sz: '2', origSz: '2' })]);
    expect(listed()).toStrictEqual([{ id: '3', symbol: 'BTC', size: '2' }]);
  });

  it('keeps the smallest size of an order version when a delayed snapshot repeats a larger one', async () => {
    await subscribeOrders([row(3)]);

    updates([{ order: row(3), status: 'open', statusTimestamp: 100 }]);
    snapshot('', [row(3, { sz: '0.4' })]);
    snapshot('', [row(3)]);

    expect(listed()).toStrictEqual([{ id: '3', symbol: 'BTC', size: '0.4' }]);
    expect(
      service.getCachedOpenOrdersForDex('', USER)?.map((order) => order.sz),
    ).toStrictEqual(['0.4']);
  });

  it('keeps a final order out of a delayed snapshot that follows an empty one', async () => {
    await subscribeOrders([row(2)]);
    updates([{ order: row(2), status: 'canceled', statusTimestamp: 100 }]);

    vi.setSystemTime(Date.now() + ORDER_RECONCILIATION_TTL_MS + 1);
    snapshot('', []);
    snapshot('', [row(2)]);

    expect(listedIds()).toStrictEqual([]);
  });

  it('expires an ACK on a clearinghouse frame for both the list and the raw cache', async () => {
    await subscribeOrders();
    service.reconcileRestingOrderAck(USER, row(8));
    expect(
      service.getCachedOpenOrdersForDex('', USER)?.map((order) => order.oid),
    ).toStrictEqual([8]);

    vi.setSystemTime(Date.now() + ORDER_RECONCILIATION_TTL_MS + 1);
    flatAccount('');

    expect(service.getCachedOpenOrdersForDex('', USER)).toStrictEqual([]);
    expect(listedIds()).toStrictEqual([]);
  });

  it('keeps an order cancelled before its DEX was disabled out of a stale snapshot after re-enable', async () => {
    await subscribeOrders();
    const tsla = row(5, { coin: `${HIP3_DEX}:TSLA` });
    snapshot(HIP3_DEX, [tsla]);
    updates([{ order: tsla, status: 'canceled', statusTimestamp: 100 }]);
    expect(listedIds()).toStrictEqual([]);

    await service.updateFeatureFlags(true, [], [], []);
    await service.updateFeatureFlags(true, [HIP3_DEX], [], []);
    await flush();
    snapshot(HIP3_DEX, [tsla]);

    expect(listedIds()).toStrictEqual([]);
  });

  it('keeps an order reported final while its DEX was disabled out of a stale snapshot after re-enable', async () => {
    await subscribeOrders();
    const tsla = row(5, { coin: `${HIP3_DEX}:TSLA` });
    snapshot(HIP3_DEX, [tsla]);
    expect(listedIds()).toStrictEqual(['5']);

    await service.updateFeatureFlags(true, [], [], []);
    updates([{ order: tsla, status: 'filled', statusTimestamp: 100 }]);
    await service.updateFeatureFlags(true, [HIP3_DEX], [], []);
    await flush();
    snapshot(HIP3_DEX, [tsla]);

    expect(listedIds()).toStrictEqual([]);
    expect(service.getCachedOpenOrdersForDex(HIP3_DEX, USER)).toStrictEqual([]);
    service.reconcileRestingOrderAck(USER, tsla);
    expect(listedIds()).toStrictEqual([]);
  });

  it('shows the first snapshot size of a re-enabled DEX over a size streamed before it was disabled', async () => {
    await subscribeOrders();
    const tsla = row(5, { coin: `${HIP3_DEX}:TSLA` });
    snapshot(HIP3_DEX, [tsla]);
    updates([
      { order: { ...tsla, sz: '0.4' }, status: 'open', statusTimestamp: 100 },
    ]);
    expect(listed()).toStrictEqual([
      { id: '5', symbol: `${HIP3_DEX}:TSLA`, size: '0.4' },
    ]);

    await service.updateFeatureFlags(true, [], [], []);
    await service.updateFeatureFlags(true, [HIP3_DEX], [], []);
    await flush();
    snapshot(HIP3_DEX, [{ ...tsla, sz: '0.6' }]);

    expect(listed()).toStrictEqual([
      { id: '5', symbol: `${HIP3_DEX}:TSLA`, size: '0.6' },
    ]);
  });

  it('ignores an ACK for an order already reported filled', async () => {
    await subscribeOrders();

    updates([{ order: row(4), status: 'filled', statusTimestamp: 100 }]);
    service.reconcileRestingOrderAck(USER, row(4));
    service.reconcileRestingOrderAck(USER, row(40));

    expect(listedIds()).toStrictEqual(['40']);
  });

  it('routes HIP-3 orders to their DEX', async () => {
    await subscribeOrders();
    const tsla = row(5, { coin: `${HIP3_DEX}:TSLA` });

    service.reconcileRestingOrderAck(USER, tsla);
    service.reconcileRestingOrderAck(USER, row(6, { coin: 'abc:FOO' }));
    snapshot('', []);
    expect(listed()).toStrictEqual([
      { id: '5', symbol: `${HIP3_DEX}:TSLA`, size: '1' },
    ]);

    updates([{ order: tsla, status: 'canceled', statusTimestamp: 100 }]);
    expect(listedIds()).toStrictEqual([]);
  });

  it('ignores an ACK for another wallet', async () => {
    await subscribeOrders();

    service.reconcileRestingOrderAck(OTHER_USER, row(7));
    service.reconcileRestingOrderAck(USER, row(70));

    expect(listedIds()).toStrictEqual(['70']);
  });

  it('releases an unconfirmed ACK once ORDER_RECONCILIATION_TTL_MS has passed', async () => {
    await subscribeOrders();
    service.reconcileRestingOrderAck(USER, row(8));
    snapshot('', []);
    expect(listedIds()).toStrictEqual(['8']);

    vi.setSystemTime(Date.now() + ORDER_RECONCILIATION_TTL_MS + 1);
    snapshot('', []);

    expect(listedIds()).toStrictEqual([]);
  });

  it('drops an ACK from a previous connection', async () => {
    await subscribeOrders();
    service.reconcileRestingOrderAck(USER, row(9));
    snapshot('', []);
    expect(listedIds()).toStrictEqual(['9']);

    epoch = 2;
    snapshot('', []);

    expect(listedIds()).toStrictEqual([]);
  });

  it('reopens orderUpdates once after a reconnect', async () => {
    await subscribeOrders();

    await service.restoreSubscriptions();
    await flush();

    expect(client.orderUpdates).toHaveBeenCalledTimes(2);
  });

  it('unsubscribes orderUpdates with the last user-data subscriber and ignores its late frames', async () => {
    const unsubscribe = await subscribeOrders([row(10)]);
    service.reconcileRestingOrderAck(USER, row(11));
    const retiredListener = orderUpdatesListeners[0];

    unsubscribe();
    expect(orderUpdatesSubscriptions[0].unsubscribe).toHaveBeenCalledTimes(1);

    published = [];
    retiredListener(
      frames([{ order: row(10), status: 'canceled', statusTimestamp: 100 }]),
    );
    expect(published).toStrictEqual([]);

    // A new session starts without the previous one's reconciled orders.
    await subscribeOrders([row(10)]);
    expect(client.orderUpdates).toHaveBeenCalledTimes(2);
    expect(listedIds()).toStrictEqual(['10']);
  });

  it('unsubscribes an orderUpdates subscription that opens after the last subscriber left', async () => {
    const late = subscription();
    late.unsubscribe.mockRejectedValue(new Error('late unsubscribe failed'));
    let finishOpen = (): void => undefined;
    client.orderUpdates.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => {
        finishOpen = resolve;
      });
      return late;
    });
    const unsubscribe = service.subscribeToOrders({
      callback: (orders) => published.push(orders),
    });
    await flush();
    expect(client.orderUpdates).toHaveBeenCalledTimes(1);

    unsubscribe();
    finishOpen();
    await flush();

    expect(late.unsubscribe).toHaveBeenCalledTimes(1);
    expect(deps.logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'late unsubscribe failed' }),
      expect.anything(),
    );
    await subscribeOrders();
    expect(client.orderUpdates).toHaveBeenCalledTimes(2);
  });

  it('moves the single orderUpdates subscription to the new wallet on an account switch', async () => {
    const unsubscribe = await subscribeOrders([row(1)]);
    service.reconcileRestingOrderAck(USER, row(2));
    const previousListener = orderUpdatesListeners[0];

    unsubscribe();
    streamUser = OTHER_USER;
    published = [];
    await subscribeOrders([row(9)]);
    previousListener(
      frames([{ order: row(9), status: 'canceled', statusTimestamp: 100 }]),
    );
    service.reconcileRestingOrderAck(USER, row(3));

    expect(orderUpdatesSubscriptions[0].unsubscribe).toHaveBeenCalledTimes(1);
    expect(client.orderUpdates).toHaveBeenCalledTimes(2);
    expect(client.orderUpdates).toHaveBeenLastCalledWith(
      { user: OTHER_USER },
      expect.any(Function),
      expect.any(Object),
    );
    expect(listedIds()).toStrictEqual(['9']);
  });

  it('ignores data from the previous wallet streams after an account switch', async () => {
    const unsubscribe = await subscribeOrders([row(1)]);
    const retiredSnapshot = openOrdersListeners.get('');
    const retiredUpdates = orderUpdatesListeners[0];

    unsubscribe();
    streamUser = OTHER_USER;
    await subscribeOrders([row(9)]);
    const deliveries = published.length;
    retiredSnapshot?.({ dex: '', user: USER, orders: [row(1), row(2)] });
    retiredUpdates(
      frames([{ order: row(9), status: 'canceled', statusTimestamp: 100 }]),
    );

    expect(retiredSnapshot).toBeDefined();
    expect(published).toHaveLength(deliveries);
    expect(listedIds()).toStrictEqual(['9']);
    expect(
      service.getCachedOpenOrdersForDex('', OTHER_USER)?.map(({ oid }) => oid),
    ).toStrictEqual([9]);
    expect(
      orderUpdatesSubscriptions.map(
        ({ unsubscribe: close }) => close.mock.calls.length,
      ),
    ).toStrictEqual([1, 0]);
  });

  it('ignores data from the replaced transport after a reconnect', async () => {
    await subscribeOrders([row(1)]);
    service.reconcileRestingOrderAck(USER, row(2));
    const retiredSnapshot = openOrdersListeners.get('');
    const retiredUpdates = orderUpdatesListeners[0];
    const retiredClient = client;

    client = createClient();
    epoch = 2;
    await service.restoreSubscriptions();
    await flush();
    snapshot('', [row(3)]);
    snapshot(HIP3_DEX, []);
    const deliveries = published.length;
    retiredSnapshot?.({ dex: '', user: USER, orders: [row(1)] });
    retiredUpdates(
      frames([{ order: row(3), status: 'canceled', statusTimestamp: 100 }]),
    );

    expect(retiredSnapshot).toBeDefined();
    expect(published).toHaveLength(deliveries);
    expect(listedIds()).toStrictEqual(['3']);
    expect(
      service.getCachedOpenOrdersForDex('', USER)?.map(({ oid }) => oid),
    ).toStrictEqual([3]);
    expect(retiredClient.orderUpdates).toHaveBeenCalledTimes(1);
    expect(client.orderUpdates).toHaveBeenCalledTimes(1);
    expect(client.orderUpdates).toHaveBeenCalledWith(
      { user: USER },
      expect.any(Function),
      expect.any(Object),
    );
  });

  it('ignores data from the previous network after a same-wallet network change', async () => {
    await subscribeOrders([row(1)]);
    service.reconcileRestingOrderAck(USER, row(2));
    const retiredSnapshot = openOrdersListeners.get('');
    const retiredUpdates = orderUpdatesListeners[0];
    const retiredService = service;
    const retiredClient = client;

    // The provider disconnects and is rebuilt for the other network.
    retiredService.clearAll();
    client = createClient();
    service = createService();
    await subscribeOrders([row(5)]);
    const deliveries = published.length;
    retiredSnapshot?.({ dex: '', user: USER, orders: [row(1)] });
    retiredUpdates(
      frames([{ order: row(5), status: 'canceled', statusTimestamp: 100 }]),
    );

    expect(retiredSnapshot).toBeDefined();
    expect(published).toHaveLength(deliveries);
    expect(listedIds()).toStrictEqual(['5']);
    expect(retiredService.getCachedOpenOrdersForDex('', USER)).toBeNull();
    expect(
      service.getCachedOpenOrdersForDex('', USER)?.map(({ oid }) => oid),
    ).toStrictEqual([5]);
    expect(orderUpdatesSubscriptions[0].unsubscribe).toHaveBeenCalledTimes(1);
    expect(retiredClient.orderUpdates).toHaveBeenCalledTimes(1);
    expect(client.orderUpdates).toHaveBeenCalledTimes(1);
  });

  it('makes no HTTP request for a single order, a burst, cancels or an account switch', async () => {
    const unsubscribe = await subscribeOrders();
    service.reconcileRestingOrderAck(USER, row(1));
    for (const oid of [2, 3, 4, 5, 6]) {
      service.reconcileRestingOrderAck(USER, row(oid));
    }
    expect(listedIds()).toStrictEqual(['1', '2', '3', '4', '5', '6']);
    updates(
      [1, 2, 3, 4, 5, 6].map((oid) => ({
        order: row(oid),
        status: 'canceled' as const,
        statusTimestamp: 100,
      })),
    );
    expect(listedIds()).toStrictEqual([]);

    unsubscribe();
    streamUser = OTHER_USER;
    await subscribeOrders([row(7)]);

    expect(getInfoClient).not.toHaveBeenCalled();
    expect(client.openOrders).toHaveBeenCalledTimes(4);
    expect(client.orderUpdates).toHaveBeenCalledTimes(2);
  });

  it('keeps publishing snapshots when orderUpdates cannot be opened', async () => {
    client.orderUpdates.mockRejectedValue(new Error('subscribe refused'));
    const onError = vi.fn();
    service.subscribeToOrders({
      callback: (orders) => published.push(orders),
      onError,
    });
    await flush();

    snapshot('', [row(12)]);
    snapshot(HIP3_DEX, []);

    expect(listedIds()).toStrictEqual(['12']);
    expect(onError).not.toHaveBeenCalled();
    expect(deps.logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'subscribe refused' }),
      expect.anything(),
    );
  });
});
