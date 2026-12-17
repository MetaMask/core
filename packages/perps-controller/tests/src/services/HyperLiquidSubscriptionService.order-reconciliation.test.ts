/**
 * Open orders reconciliation: exchange ACKs and the user-wide `orderUpdates`
 * stream correct the throttled per-DEX `openOrders` snapshots.
 * Uses the real adapter so HIP-3 symbols route to their own DEX.
 */
import type { Hex } from '@metamask/byte-utils';
import type {
  ClearinghouseStateWsEvent,
  OpenOrdersWsEvent,
  OrderUpdatesWsEvent,
  UserFillsWsEvent,
} from '@nktkas/hyperliquid';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';

import { ORDER_RECONCILIATION_TTL_MS } from '../../../src/constants/perpsConfig.js';
import type { HyperLiquidClientService } from '../../../src/services/HyperLiquidClientService.js';
import { HyperLiquidSubscriptionService } from '../../../src/services/HyperLiquidSubscriptionService.js';
import type { HyperLiquidWalletService } from '../../../src/services/HyperLiquidWalletService.js';
import type { FrontendOrder } from '../../../src/types/hyperliquid-types.js';
import type { Order, Position } from '../../../src/types/index.js';
import { createMockInfrastructure } from '../../helpers/serviceMocks.js';

const USER = '0x00000000000000000000000000000000000000aa' as Hex;
const OTHER_USER = '0x00000000000000000000000000000000000000bb' as Hex;
const HIP3_DEX = 'xyz';

type LiveClient = NonNullable<
  ReturnType<HyperLiquidClientService['getSubscriptionClient']>
>;
type FakeClient = Pick<
  LiveClient,
  | 'webData3'
  | 'clearinghouseState'
  | 'openOrders'
  | 'orderUpdates'
  | 'userFills'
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
    triggerPx: '',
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
  let epochListeners: Set<(nextEpoch: number) => void>;
  let streamUser: Hex;
  let getInfoClient: Mock<HyperLiquidClientService['getInfoClient']>;
  let webData3Listeners: Parameters<FakeClient['webData3']>[1][];
  let webData3Subscriptions: { unsubscribe: Mock<() => Promise<void>> }[];
  let openOrdersListeners: Map<string, (data: OpenOrdersWsEvent) => void>;
  let clearinghouseListeners: Map<
    string,
    (data: ClearinghouseStateWsEvent) => void
  >;
  let orderUpdatesListeners: ((data: OrderUpdatesWsEvent) => void)[];
  let orderUpdatesErrorHandlers: (((error: Error) => void) | undefined)[];
  let orderUpdatesSubscriptions: { unsubscribe: Mock<() => Promise<void>> }[];
  let userFillsListeners: ((data: UserFillsWsEvent) => void)[];
  let userFillsErrorHandlers: (((error: Error) => void) | undefined)[];
  let userFillsSubscriptions: { unsubscribe: Mock<() => Promise<void>> }[];
  let published: Order[][];
  let publishedPositions: Position[][];

  const subscription = (): { unsubscribe: Mock<() => Promise<void>> } => ({
    unsubscribe: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
  });

  const flush = async (): Promise<void> => {
    await vi.advanceTimersByTimeAsync(0);
  };

  const snapshot = (dex: string, orders: FrontendOrder[]): void => {
    openOrdersListeners.get(dex)?.({ dex, user: USER, orders });
  };

  const emitRawOpenOrders = (dex: string, payload: unknown): void => {
    const listener = openOrdersListeners.get(dex);
    if (listener) {
      Reflect.apply(listener, undefined, [payload]);
    }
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

  const fillRow = (
    overrides: Partial<UserFillsWsEvent['fills'][number]> = {},
  ): UserFillsWsEvent['fills'][number] => ({
    coin: 'BTC',
    px: '40000',
    sz: '0.6',
    side: 'B',
    time: 200,
    startPosition: '0',
    dir: 'Open Long',
    closedPnl: '0',
    hash: '0x0000000000000000000000000000000000000000000000000000000000000001',
    oid: 100,
    crossed: false,
    fee: '1',
    tid: 1,
    feeToken: 'USDC',
    twapId: null,
    ...overrides,
  });

  const emitUserFills = (
    fills: UserFillsWsEvent['fills'],
    options: { isSnapshot?: true; user?: Hex; broadcastAll?: boolean } = {},
  ): void => {
    const payload: UserFillsWsEvent = {
      user: options.user ?? USER,
      fills,
      ...(options.isSnapshot === true ? { isSnapshot: true } : {}),
    };
    if (options.broadcastAll) {
      for (const listener of userFillsListeners) {
        listener(payload);
      }
      return;
    }
    userFillsListeners.at(-1)?.(payload);
  };

  const listed = (): { id: string; symbol: string; size: string }[] =>
    (published.at(-1) ?? []).map((order) => ({
      id: order.orderId,
      symbol: order.symbol,
      size: order.size,
    }));

  const listedIds = (): string[] => listed().map((order) => order.id);

  const flatAccount = (dex: string, time = 1): void => {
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
        time,
      },
    });
  };

  const openLongBtcPosition = (dex: string, time = 1): void => {
    const summary = {
      accountValue: '10000',
      totalNtlPos: '40000',
      totalRawUsd: '10000',
      totalMarginUsed: '4000',
    };
    clearinghouseListeners.get(dex)?.({
      dex,
      user: USER,
      clearinghouseState: {
        marginSummary: summary,
        crossMarginSummary: summary,
        crossMaintenanceMarginUsed: '2000',
        withdrawable: '6000',
        assetPositions: [
          {
            type: 'oneWay',
            position: {
              coin: 'BTC',
              szi: '1',
              leverage: { type: 'cross', value: 10 },
              entryPx: '40000',
              positionValue: '40000',
              unrealizedPnl: '0',
              returnOnEquity: '0',
              liquidationPx: '35000',
              marginUsed: '4000',
              maxLeverage: 50,
              cumFunding: { allTime: '0', sinceOpen: '0', sinceChange: '0' },
            },
          },
        ],
        time,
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
    webData3: vi.fn<FakeClient['webData3']>(async (_params, listener) => {
      webData3Listeners.push(listener);
      const sub = subscription();
      webData3Subscriptions.push(sub);
      return sub;
    }),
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
      async (_params, listener, options) => {
        orderUpdatesListeners.push(listener);
        orderUpdatesErrorHandlers.push(options?.onError);
        const sub = subscription();
        orderUpdatesSubscriptions.push(sub);
        return sub;
      },
    ),
    userFills: vi.fn<FakeClient['userFills']>(
      async (_params, listener, options) => {
        userFillsListeners.push(listener);
        userFillsErrorHandlers.push(options?.onError);
        const sub = subscription();
        userFillsSubscriptions.push(sub);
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
      subscribeToConnectionEpoch: (listener) => {
        epochListeners.add(listener);
        return () => {
          epochListeners.delete(listener);
        };
      },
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
    epochListeners = new Set();
    streamUser = USER;
    getInfoClient = vi.fn<HyperLiquidClientService['getInfoClient']>();
    webData3Listeners = [];
    webData3Subscriptions = [];
    openOrdersListeners = new Map();
    clearinghouseListeners = new Map();
    orderUpdatesListeners = [];
    orderUpdatesErrorHandlers = [];
    orderUpdatesSubscriptions = [];
    userFillsListeners = [];
    userFillsErrorHandlers = [];
    userFillsSubscriptions = [];
    published = [];
    publishedPositions = [];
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

  it('matches origSz numerically across pre-ACK partial fills, snapshots, and stream updates', async () => {
    await subscribeOrders();

    // Venue stream includes trailing fractional zeros while formatted ACK strips them.
    updates([
      {
        order: row(32, { origSz: '1.0', sz: '0.4' }),
        status: 'open',
        statusTimestamp: 100,
      },
    ]);
    service.reconcileRestingOrderAck(USER, row(32, { origSz: '1', sz: '1' }));

    expect(listed()).toStrictEqual([{ id: '32', symbol: 'BTC', size: '0.4' }]);
    expect(
      service
        .getOrdersCacheIfInitialized()
        ?.map(({ orderId, size }) => ({ orderId, size })),
    ).toStrictEqual([{ orderId: '32', size: '0.4' }]);
    expect(
      service
        .getCachedOpenOrdersForDex('', USER)
        ?.map(({ oid, sz }) => ({ oid, sz })),
    ).toStrictEqual([{ oid: 32, sz: '0.4' }]);

    // A stale snapshot and a larger stream update with different decimal spellings still keep 0.4.
    snapshot('', [row(32, { origSz: '1.00', sz: '1.00' })]);
    updates([
      {
        order: row(32, { origSz: '1', sz: '0.8' }),
        status: 'open',
        statusTimestamp: 200,
      },
    ]);

    expect(listed()).toStrictEqual([{ id: '32', symbol: 'BTC', size: '0.4' }]);
    expect(
      service
        .getCachedOpenOrdersForDex('', USER)
        ?.map(({ oid, sz }) => ({ oid, sz })),
    ).toStrictEqual([{ oid: 32, sz: '0.4' }]);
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

  it('publishes an ACK row immediately to legacy subscribers while complete subscribers wait for the confirming venue snapshot', async () => {
    const completePublished: [Order[], unknown, boolean | undefined][] = [];
    await subscribeOrders();
    const unsubComplete = service.subscribeToOrders({
      includeSnapshotStatus: true,
      callback: (orders, providerId, completeSnapshot) =>
        completePublished.push([orders, providerId, completeSnapshot]),
    });
    expect(completePublished).toHaveLength(1);
    expect(completePublished[0]).toStrictEqual([[], undefined, true]);

    // Pin ACK and confirming snapshot to the exact same timestamp and fields.
    service.reconcileRestingOrderAck(USER, row(1, { timestamp: 5 }));
    const legacyDeliveries = published.length;
    expect(published.at(-1)).toStrictEqual([
      expect.objectContaining({ orderId: '1', timestamp: 5 }),
    ]);
    // Complete-only subscribers exclude unconfirmed provisional ACK rows.
    expect(completePublished).toHaveLength(1);

    snapshot('', [row(1, { timestamp: 5 })]);

    expect(published).toHaveLength(legacyDeliveries + 1);
    expect(published.at(-1)).toStrictEqual([
      expect.objectContaining({ orderId: '1', timestamp: 5 }),
    ]);
    expect(completePublished).toHaveLength(2);
    expect(completePublished.at(-1)).toStrictEqual([
      [expect.objectContaining({ orderId: '1', timestamp: 5 })],
      undefined,
      true,
    ]);

    // A subsequent identical snapshot after confirmation is deduplicated.
    snapshot('', [row(1, { timestamp: 5 })]);
    expect(published).toHaveLength(legacyDeliveries + 1);
    expect(completePublished).toHaveLength(2);

    unsubComplete();
  });

  it('publishes a timestamp-only venue confirmation after an SDK automatic reconnect prunes the ACK entry', async () => {
    await subscribeOrders();
    service.reconcileRestingOrderAck(USER, row(1, { timestamp: 5 }));
    expect(service.getOrdersCacheIfInitialized()).toStrictEqual([
      expect.objectContaining({ orderId: '1', timestamp: 5 }),
    ]);
    const deliveries = published.length;

    // SDK auto-reconnect advances the epoch before the venue confirms OID 1,
    // so epoch pruning clears the ACK entry before the first epoch-2 snapshot.
    epoch = 2;
    snapshot('', [row(1, { timestamp: 9 })]);

    expect(published).toHaveLength(deliveries + 1);
    expect(published.at(-1)).toStrictEqual([
      expect.objectContaining({ orderId: '1', timestamp: 9 }),
    ]);
    expect(service.getOrdersCacheIfInitialized()).toStrictEqual([
      expect.objectContaining({ orderId: '1', timestamp: 9 }),
    ]);
    expect(
      service
        .getCachedOpenOrdersForDex('', USER)
        ?.map(({ oid, timestamp }) => ({ oid, timestamp })),
    ).toStrictEqual([{ oid: 1, timestamp: 9 }]);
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

  it('reopens orderUpdates on a later subscriber after an initial subscribe failure while webData3 stays up', async () => {
    client.orderUpdates.mockRejectedValueOnce(new Error('subscribe refused'));
    const first = service.subscribeToOrders({
      callback: (orders) => published.push(orders),
    });
    await flush();
    snapshot('', [row(12)]);
    snapshot(HIP3_DEX, []);
    expect(client.orderUpdates).toHaveBeenCalledTimes(1);
    expect(listedIds()).toStrictEqual(['12']);

    // webData3 stays up; a later subscriber retries the missing orderUpdates feed.
    const second = service.subscribeToOrders({ callback: vi.fn() });
    await flush();

    expect(client.orderUpdates).toHaveBeenCalledTimes(2);
    updates([{ order: row(12), status: 'canceled', statusTimestamp: 100 }]);
    expect(listedIds()).toStrictEqual([]);

    second();
    first();
  });

  it('reopens orderUpdates on a later subscriber after onError drops it while webData3 stays up', async () => {
    const onError = vi.fn();
    const first = service.subscribeToOrders({
      callback: (orders) => published.push(orders),
      onError,
    });
    await flush();
    snapshot('', [row(12)]);
    snapshot(HIP3_DEX, []);
    expect(client.orderUpdates).toHaveBeenCalledTimes(1);
    expect(listedIds()).toStrictEqual(['12']);

    // Simulate stream drop via onError while webData3 remains active.
    orderUpdatesErrorHandlers[0]?.(new Error('orderUpdates dropped'));

    expect(deps.logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'orderUpdates dropped' }),
      expect.anything(),
    );
    expect(onError).not.toHaveBeenCalled();

    // Snapshots keep publishing while orderUpdates is down.
    snapshot('', [row(12), row(13)]);
    expect(listedIds()).toStrictEqual(['12', '13']);

    const second = service.subscribeToOrders({ callback: vi.fn() });
    await flush();

    expect(client.orderUpdates).toHaveBeenCalledTimes(2);
    updates([{ order: row(12), status: 'canceled', statusTimestamp: 200 }]);
    expect(listedIds()).toStrictEqual(['13']);

    second();
    first();
  });

  it('skips a late ACK for an order already listed in the current-epoch snapshot so cancellation cannot resurrect it when orderUpdates is unavailable', async () => {
    client.orderUpdates.mockRejectedValue(new Error('subscribe refused'));
    await subscribeOrders([row(1)]);
    expect(listedIds()).toStrictEqual(['1']);

    // Exchange ACK arrives after the venue snapshot already listed OID 1.
    service.reconcileRestingOrderAck(USER, row(1));

    // Order is cancelled while orderUpdates is unavailable; next snapshot is empty.
    snapshot('', []);

    expect(listedIds()).toStrictEqual([]);
    expect(service.getCachedOpenOrdersForDex('', USER)).toStrictEqual([]);

    // Even a late ACK arriving after the empty snapshot within the same epoch
    // cannot resurrect an OID that a current-epoch snapshot already listed.
    service.reconcileRestingOrderAck(USER, row(1));
    expect(listedIds()).toStrictEqual([]);
    expect(service.getCachedOpenOrdersForDex('', USER)).toStrictEqual([]);
  });

  it('preserves parent-child linkage on parent-first terminal frames until the venue confirms a topology change', async () => {
    const tpChild = row(101, {
      coin: 'BTC',
      side: 'A',
      limitPx: '45000',
      triggerPx: '45000',
      isTrigger: true,
      reduceOnly: true,
      isPositionTpsl: false,
      orderType: 'Take Profit Market',
    });
    const slChild = row(102, {
      coin: 'BTC',
      side: 'A',
      limitPx: '38000',
      triggerPx: '38000',
      isTrigger: true,
      reduceOnly: true,
      isPositionTpsl: false,
      orderType: 'Stop Market',
    });
    const parent = row(100, {
      coin: 'BTC',
      side: 'B',
      limitPx: '39000',
      orderType: 'Limit',
      children: [tpChild, slChild],
    });

    const unsubOrders = service.subscribeToOrders({
      callback: (orders) => published.push(orders),
    });
    const unsubPositions = service.subscribeToPositions({
      callback: (positions) => publishedPositions.push(positions),
    });
    await flush();

    openLongBtcPosition('');
    flatAccount(HIP3_DEX);
    snapshot('', [parent, tpChild, slChild]);
    snapshot(HIP3_DEX, []);

    expect(publishedPositions.at(-1)?.[0]?.takeProfitOrders).toStrictEqual([]);
    expect(publishedPositions.at(-1)?.[0]?.stopLossOrders).toStrictEqual([]);

    // Parent turns final before its children's terminal frames or next snapshot.
    updates([{ order: parent, status: 'canceled', statusTimestamp: 100 }]);

    // Order list drops the parent while keeping parentOrderId on remaining children.
    expect(published.at(-1)).toStrictEqual([
      expect.objectContaining({ orderId: '101', parentOrderId: '100' }),
      expect.objectContaining({ orderId: '102', parentOrderId: '100' }),
    ]);
    // Raw cache drops the final parent and keeps the not-yet-final children.
    expect(
      service.getCachedOpenOrdersForDex('', USER)?.map((order) => order.oid),
    ).toStrictEqual([101, 102]);
    // Existing position must NOT misclassify the orphaned reduce-only children as protection.
    expect(publishedPositions.at(-1)?.[0]?.takeProfitOrders).toStrictEqual([]);
    expect(publishedPositions.at(-1)?.[0]?.stopLossOrders).toStrictEqual([]);

    // A subsequent clearinghouse frame before the next openOrders snapshot keeps them excluded.
    openLongBtcPosition('');
    expect(publishedPositions.at(-1)?.[0]?.takeProfitOrders).toStrictEqual([]);
    expect(publishedPositions.at(-1)?.[0]?.stopLossOrders).toStrictEqual([]);

    // Once the venue confirms a topology change (snapshot lists child without parent),
    // the surviving reduce-only trigger attaches as position protection.
    snapshot('', [tpChild]);
    expect(published.at(-1)).toStrictEqual([
      expect.objectContaining({ orderId: '101' }),
    ]);
    expect(published.at(-1)?.[0]?.parentOrderId).toBeUndefined();
    expect(
      service.getCachedOpenOrdersForDex('', USER)?.map((order) => order.oid),
    ).toStrictEqual([101]);
    expect(publishedPositions.at(-1)?.[0]?.takeProfitOrders).toStrictEqual([
      expect.objectContaining({ orderId: '101', triggerPrice: '45000' }),
    ]);

    unsubPositions();
    unsubOrders();
  });

  it('removes a terminal child from both top-level orders and parent nested children/metadata on child-first terminal frames', async () => {
    const tpChild = row(101, {
      coin: 'BTC',
      side: 'A',
      limitPx: '45000',
      triggerPx: '45000',
      isTrigger: true,
      reduceOnly: true,
      isPositionTpsl: false,
      orderType: 'Take Profit Market',
    });
    const slChild = row(102, {
      coin: 'BTC',
      side: 'A',
      limitPx: '38000',
      triggerPx: '38000',
      isTrigger: true,
      reduceOnly: true,
      isPositionTpsl: false,
      orderType: 'Stop Market',
    });
    const parent = {
      ...row(100, {
        coin: 'BTC',
        side: 'B',
        limitPx: '39000',
        orderType: 'Limit',
        children: [tpChild, slChild],
      }),
      takeProfitOrderId: '101',
      takeProfitPrice: '45000',
      stopLossOrderId: '102',
      stopLossPrice: '38000',
    } as FrontendOrder;

    const unsubOrders = service.subscribeToOrders({
      callback: (orders) => published.push(orders),
    });
    const unsubPositions = service.subscribeToPositions({
      callback: (positions) => publishedPositions.push(positions),
    });
    await flush();

    openLongBtcPosition('');
    flatAccount(HIP3_DEX);
    snapshot('', [parent, tpChild, slChild]);
    snapshot(HIP3_DEX, []);

    expect(published.at(-1)?.[0]).toMatchObject({
      orderId: '100',
      takeProfitOrderId: '101',
      takeProfitPrice: '45000',
      stopLossOrderId: '102',
      stopLossPrice: '38000',
    });

    // Child turns final while parent and sibling child remain open.
    updates([{ order: tpChild, status: 'canceled', statusTimestamp: 100 }]);

    // Order list drops child 101 and clears stale TP metadata from parent 100 while preserving SL 102.
    expect(published.at(-1)?.map((order) => order.orderId)).toStrictEqual([
      '100',
      '102',
    ]);
    expect(published.at(-1)?.[0]?.takeProfitOrderId).toBeUndefined();
    expect(published.at(-1)?.[0]?.takeProfitPrice).toBeUndefined();
    expect(published.at(-1)?.[0]).toMatchObject({
      orderId: '100',
      stopLossOrderId: '102',
      stopLossPrice: '38000',
    });
    expect(published.at(-1)?.[1]).toMatchObject({
      orderId: '102',
      parentOrderId: '100',
    });

    // Raw cache drops child 101 from both top-level list and parent.children (without mutating the snapshot input).
    const rawOrders = service.getCachedOpenOrdersForDex('', USER);
    expect(rawOrders?.map((order) => order.oid)).toStrictEqual([100, 102]);
    expect(rawOrders?.[0]?.children.map((child) => child.oid)).toStrictEqual([
      102,
    ]);
    expect(parent.children.map((child) => child.oid)).toStrictEqual([101, 102]);

    // Position still has no attached TP/SL protection from the parent's children.
    expect(publishedPositions.at(-1)?.[0]?.takeProfitOrders).toStrictEqual([]);
    expect(publishedPositions.at(-1)?.[0]?.stopLossOrders).toStrictEqual([]);

    unsubPositions();
    unsubOrders();
  });

  it('scopes final statuses and partial-size overlays to the connection epoch on transport replacement while keeping new-epoch pre-snapshot updates', async () => {
    await subscribeOrders([row(2), row(3, { sz: '1', origSz: '1' })]);
    updates([
      { order: row(2), status: 'canceled', statusTimestamp: 200 },
      {
        order: row(3, { sz: '0.4', origSz: '1' }),
        status: 'open',
        statusTimestamp: 200,
      },
    ]);
    expect(listed()).toStrictEqual([{ id: '3', symbol: 'BTC', size: '0.4' }]);

    // Replace the transport and advance connection epoch.
    client = createClient();
    epoch = 2;
    await service.restoreSubscriptions();
    await flush();

    // New-epoch updates arriving before the new epoch's first snapshot must be kept,
    // even if their size is larger or statusTimestamp is smaller than epoch 1's.
    updates([
      {
        order: row(3, { sz: '0.6', origSz: '1' }),
        status: 'open',
        statusTimestamp: 150,
      },
      { order: row(4), status: 'canceled', statusTimestamp: 160 },
    ]);

    // First epoch-2 snapshot arrives with OID 2, OID 3 (larger sz), and OID 4.
    snapshot('', [
      row(2, { sz: '1', origSz: '1' }),
      row(3, { sz: '0.8', origSz: '1' }),
      row(4, { sz: '1', origSz: '1' }),
    ]);
    snapshot(HIP3_DEX, []);

    expect(listed()).toStrictEqual([
      { id: '2', symbol: 'BTC', size: '1' },
      { id: '3', symbol: 'BTC', size: '0.6' },
    ]);
    expect(
      service
        .getCachedOpenOrdersForDex('', USER)
        ?.map(({ oid, sz }) => ({ oid, sz })),
    ).toStrictEqual([
      { oid: 2, sz: '1' },
      { oid: 3, sz: '0.6' },
    ]);
  });

  it('scopes final statuses and partial-size overlays to the connection epoch on SDK automatic reconnect while keeping new-epoch pre-snapshot updates', async () => {
    await subscribeOrders([row(2), row(3, { sz: '1', origSz: '1' })]);
    updates([
      { order: row(2), status: 'canceled', statusTimestamp: 200 },
      {
        order: row(3, { sz: '0.4', origSz: '1' }),
        status: 'open',
        statusTimestamp: 200,
      },
    ]);
    expect(listed()).toStrictEqual([{ id: '3', symbol: 'BTC', size: '0.4' }]);

    // SDK automatic reconnect keeps the same client/listeners and only advances the epoch.
    epoch = 2;

    // Pre-snapshot updates on epoch 2 are kept while epoch 1 records are dropped.
    updates([
      {
        order: row(3, { sz: '0.6', origSz: '1' }),
        status: 'open',
        statusTimestamp: 150,
      },
      { order: row(4), status: 'canceled', statusTimestamp: 160 },
    ]);

    snapshot('', [
      row(2, { sz: '1', origSz: '1' }),
      row(3, { sz: '0.8', origSz: '1' }),
      row(4, { sz: '1', origSz: '1' }),
    ]);

    expect(listed()).toStrictEqual([
      { id: '2', symbol: 'BTC', size: '1' },
      { id: '3', symbol: 'BTC', size: '0.6' },
    ]);

    // A subsequent automatic reconnect with no pre-snapshot updates lets the
    // new epoch's first snapshot establish sizes and statuses cleanly.
    epoch = 3;
    snapshot('', [
      row(3, { sz: '0.9', origSz: '1' }),
      row(4, { sz: '1', origSz: '1' }),
    ]);

    expect(listed()).toStrictEqual([
      { id: '3', symbol: 'BTC', size: '0.9' },
      { id: '4', symbol: 'BTC', size: '1' },
    ]);
    expect(
      service
        .getCachedOpenOrdersForDex('', USER)
        ?.map(({ oid, sz }) => ({ oid, sz })),
    ).toStrictEqual([
      { oid: 3, sz: '0.9' },
      { oid: 4, sz: '1' },
    ]);
  });

  it('notifies legacy subscribeToOrders subscribers and updates both caches when a replacement changes only orderId without orderUpdates', async () => {
    client.orderUpdates.mockRejectedValue(new Error('subscribe refused'));
    const unsubscribe = await subscribeOrders([
      row(100, { coin: 'BTC', side: 'B', sz: '1', limitPx: '50000' }),
    ]);

    expect(published).toHaveLength(1);
    expect(listedIds()).toStrictEqual(['100']);

    // Venue replaces order 100 with order 200 at identical price, size, side, and type.
    snapshot('', [
      row(200, { coin: 'BTC', side: 'B', sz: '1', limitPx: '50000' }),
    ]);

    expect(published).toHaveLength(2);
    expect(listedIds()).toStrictEqual(['200']);
    expect(service.getOrdersCacheIfInitialized()).toStrictEqual([
      expect.objectContaining({ orderId: '200' }),
    ]);
    expect(
      service.getCachedOpenOrdersForDex('', USER)?.map(({ oid }) => oid),
    ).toStrictEqual([200]);

    unsubscribe();
  });

  it('skips a deferred ACK whose pre-await context was retired by a reconnect or DEX reset', async () => {
    await subscribeOrders([]);

    // Capture context on epoch 1 before a transport-replacement reconnect.
    const preTransportReconnectContext = service.captureOrderAckContext('BTC');
    client = createClient();
    epoch = 2;
    await service.restoreSubscriptions();
    await flush();
    snapshot('', []);
    snapshot(HIP3_DEX, []);

    service.reconcileRestingOrderAck(
      USER,
      row(101),
      preTransportReconnectContext,
    );
    expect(listedIds()).toStrictEqual([]);
    expect(service.getCachedOpenOrdersForDex('', USER)).toStrictEqual([]);

    // Capture context on epoch 2 before an SDK automatic reconnect (same client, new epoch).
    const preAutoReconnectContext = service.captureOrderAckContext('BTC');
    epoch = 3;
    snapshot('', []);

    service.reconcileRestingOrderAck(USER, row(102), preAutoReconnectContext);
    expect(listedIds()).toStrictEqual([]);
    expect(service.getCachedOpenOrdersForDex('', USER)).toStrictEqual([]);

    // Capture context on a HIP-3 DEX, then disable and re-enable that DEX.
    const preHip3ResetContext = service.captureOrderAckContext(
      `${HIP3_DEX}:TSLA`,
    );
    await service.updateFeatureFlags(false, [], [], []);
    await service.updateFeatureFlags(true, [HIP3_DEX], [], []);
    await flush();
    snapshot(HIP3_DEX, []);

    service.reconcileRestingOrderAck(
      USER,
      row(103, { coin: `${HIP3_DEX}:TSLA` }),
      preHip3ResetContext,
    );
    expect(listedIds()).toStrictEqual([]);
    expect(service.getCachedOpenOrdersForDex(HIP3_DEX, USER)).toStrictEqual([]);

    // A fresh context captured on the current epoch and active binding still reconciles.
    const activeContext = service.captureOrderAckContext('BTC');
    service.reconcileRestingOrderAck(USER, row(104), activeContext);
    expect(listedIds()).toStrictEqual(['104']);
    expect(
      service.getCachedOpenOrdersForDex('', USER)?.map(({ oid }) => oid),
    ).toStrictEqual([104]);
  });

  it('skips a deferred ACK captured before any user-data stream binding existed', async () => {
    const unboundContext = service.captureOrderAckContext('BTC');
    await subscribeOrders([]);

    service.reconcileRestingOrderAck(USER, row(105), unboundContext);

    expect(listedIds()).toStrictEqual([]);
    expect(service.getCachedOpenOrdersForDex('', USER)).toStrictEqual([]);
  });

  it('rotates reconciliation state once per connection epoch without quadratic rescans and keeps new-epoch records across restoreSubscriptions', async () => {
    await subscribeOrders([]);

    // Send N separate terminal frames on epoch 1 with no open orders and count
    // Map iterations; without O(1) epoch gating this scales quadratically with N.
    const frameCount = 200;
    const originalIterator = Map.prototype[Symbol.iterator];
    let mapIteratedEntries = 0;
    const iteratorSpy = vi
      .spyOn(Map.prototype, Symbol.iterator)
      .mockImplementation(function (
        this: Map<unknown, unknown>,
      ): ReturnType<typeof originalIterator> {
        mapIteratedEntries += this.size;
        return originalIterator.call(this);
      });
    try {
      for (let oid = 1; oid <= frameCount; oid += 1) {
        updates([
          {
            order: row(oid),
            status: 'canceled',
            statusTimestamp: 100 + oid,
          },
        ]);
      }
    } finally {
      iteratorSpy.mockRestore();
    }

    // Quadratic scanning of #finalOrderIds would iterate >= N*(N+1)/2 (20,100+).
    expect(mapIteratedEntries).toBeLessThan(frameCount * 20);

    // Advance to epoch 2: a pre-restore orderUpdates frame triggers the single
    // epoch-2 rotation (dropping epoch-1 finals) and records OID 500 as final.
    epoch = 2;
    updates([{ order: row(500), status: 'canceled', statusTimestamp: 500 }]);

    // A subsequent restoreSubscriptions() on the same epoch 2 must keep OID 500
    // final while epoch-1 OIDs (like OID 1) remain cleared.
    client = createClient();
    await service.restoreSubscriptions();
    await flush();

    snapshot('', [row(1), row(500)]);
    snapshot(HIP3_DEX, []);

    expect(listedIds()).toStrictEqual(['1']);
    expect(
      service.getCachedOpenOrdersForDex('', USER)?.map(({ oid }) => oid),
    ).toStrictEqual([1]);
  });

  it('retires prior-epoch ACK-only rows from legacy replay before the first new snapshot after an SDK automatic reconnect', async () => {
    await subscribeOrders([row(10)]);
    service.reconcileRestingOrderAck(USER, row(11));
    expect(listedIds()).toStrictEqual(['10', '11']);
    expect(
      service.getCachedOpenOrdersForDex('', USER)?.map(({ oid }) => oid),
    ).toStrictEqual([10, 11]);

    // SDK automatic reconnect advances the epoch while the next openOrders
    // snapshot is still held.
    epoch = 2;

    expect(service.getCachedOpenOrdersForDex('', USER)).toBeNull();

    const replayed: Order[][] = [];
    const secondUnsub = service.subscribeToOrders({
      callback: (orders) => replayed.push(orders),
    });

    // Legacy replay must not deliver the prior-epoch ACK-only row (11),
    // while retaining the venue-confirmed row (10).
    expect(replayed).toHaveLength(1);
    expect(replayed[0]?.map(({ orderId }) => orderId)).toStrictEqual(['10']);
    expect(
      service.getCachedOrders()?.map(({ orderId }) => orderId),
    ).toStrictEqual(['10']);
    expect(
      service.getOrdersCacheIfInitialized()?.map(({ orderId }) => orderId),
    ).toStrictEqual(['10']);

    secondUnsub();
  });

  it('does not carry forward a prior-epoch ACK-only row during cross-DEX aggregation when another DEX publishes first after an SDK automatic reconnect', async () => {
    await subscribeOrders([]);
    service.reconcileRestingOrderAck(USER, row(11));
    expect(listedIds()).toStrictEqual(['11']);

    // SDK automatic reconnect advances the epoch; main DEX snapshot is held
    // while the HIP-3 DEX publishes its new-epoch snapshot first.
    epoch = 2;
    const tsla = row(20, { coin: `${HIP3_DEX}:TSLA` });
    snapshot(HIP3_DEX, [tsla]);

    expect(listedIds()).toStrictEqual(['20']);
    expect(
      service.getOrdersCacheIfInitialized()?.map(({ orderId }) => orderId),
    ).toStrictEqual(['20']);
    expect(service.getCachedOpenOrdersForDex('', USER)).toBeNull();
    expect(
      service.getCachedOpenOrdersForDex(HIP3_DEX, USER)?.map(({ oid }) => oid),
    ).toStrictEqual([20]);
  });

  it('expires an ACK in both display and raw caches on a skipped-only orderUpdates frame while snapshots are withheld', async () => {
    await subscribeOrders([row(81)]);
    updates([{ order: row(81), status: 'canceled', statusTimestamp: 100 }]);
    service.reconcileRestingOrderAck(USER, row(8));
    expect(listedIds()).toStrictEqual(['8']);
    expect(
      service.getCachedOpenOrdersForDex('', USER)?.map(({ oid }) => oid),
    ).toStrictEqual([8]);

    // Advance past the ACK TTL and send an orderUpdates frame containing only
    // a repeated final status for another order on the same DEX (skipped by
    // status filtering) while holding the next openOrders snapshot.
    vi.setSystemTime(Date.now() + ORDER_RECONCILIATION_TTL_MS + 1);
    updates([{ order: row(81), status: 'canceled', statusTimestamp: 200 }]);

    expect(listedIds()).toStrictEqual([]);
    expect(service.getOrdersCacheIfInitialized()).toStrictEqual([]);
    expect(service.getCachedOpenOrdersForDex('', USER)).toStrictEqual([]);
  });

  it('publishes a provisional plain limit ACK with no triggerPrice', async () => {
    await subscribeOrders();

    service.reconcileRestingOrderAck(USER, row(15));

    const latest = published.at(-1);
    expect(latest).toHaveLength(1);
    const [provisionalOrder] = latest as Order[];
    expect(provisionalOrder).toMatchObject({
      orderId: '15',
      symbol: 'BTC',
      orderType: 'limit',
      isTrigger: false,
    });
    expect(provisionalOrder.triggerPrice).toBeUndefined();
    expect(Object.hasOwn(provisionalOrder, 'triggerPrice')).toBe(false);
  });

  it('completes baseline user-data restore without waiting for a stalled optional orderUpdates subscribe', async () => {
    let resolveInitialOrderUpdates!: (sub: {
      unsubscribe: Mock<() => Promise<void>>;
    }) => void;
    let initialListener: ((data: OrderUpdatesWsEvent) => void) | undefined;
    client.orderUpdates.mockImplementationOnce(async (_params, listener) => {
      initialListener = listener;
      return await new Promise((resolve) => {
        resolveInitialOrderUpdates = resolve;
      });
    });

    service.subscribeToOrders({
      callback: (orders) => published.push(orders),
    });
    await flush();

    // Baseline feeds are established immediately while orderUpdates is still pending.
    expect(client.webData3).toHaveBeenCalledTimes(1);
    expect(client.clearinghouseState).toHaveBeenCalledTimes(2);
    expect(client.openOrders).toHaveBeenCalledTimes(2);
    expect(client.orderUpdates).toHaveBeenCalledTimes(1);

    snapshot('', [row(1)]);
    snapshot(HIP3_DEX, []);
    expect(listedIds()).toStrictEqual(['1']);

    // Resolving orderUpdates later on the same binding attaches it cleanly.
    const initialSub = subscription();
    resolveInitialOrderUpdates(initialSub);
    await flush();
    expect(initialSub.unsubscribe).not.toHaveBeenCalled();

    initialListener?.(
      frames([{ order: row(1), status: 'canceled', statusTimestamp: 100 }]),
    );
    expect(listedIds()).toStrictEqual([]);

    // On restoreSubscriptions(), a stalled orderUpdates subscribe must not
    // block the restore promise once baseline feeds are ready.
    let resolveRestoredOrderUpdates!: (sub: {
      unsubscribe: Mock<() => Promise<void>>;
    }) => void;
    client = createClient();
    client.orderUpdates.mockImplementationOnce(async () => {
      return await new Promise((resolve) => {
        resolveRestoredOrderUpdates = resolve;
      });
    });
    epoch = 2;

    let restoreFinished = false;
    const restorePromise = service.restoreSubscriptions().then(() => {
      restoreFinished = true;
    });
    await flush();

    expect(restoreFinished).toBe(true);
    await restorePromise;
    expect(client.webData3).toHaveBeenCalledTimes(1);
    expect(client.openOrders).toHaveBeenCalledTimes(2);
    expect(client.orderUpdates).toHaveBeenCalledTimes(1);

    // If torn down before the stalled orderUpdates resolves, it auto-unsubscribes.
    service.clearAll();
    const staleRestoredSub = subscription();
    resolveRestoredOrderUpdates(staleRestoredSub);
    await flush();
    expect(staleRestoredSub.unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('invalidates cached DEX positions on filled and partial-fill orderUpdates until clearinghouseState catches up', async () => {
    const unsubOrders = service.subscribeToOrders({
      callback: (orders) => published.push(orders),
    });
    const unsubPositions = service.subscribeToPositions({
      callback: (positions) => publishedPositions.push(positions),
    });
    await flush();

    flatAccount('');
    flatAccount(HIP3_DEX);
    snapshot('', [row(10)]);
    snapshot(HIP3_DEX, []);

    expect(service.getCachedPositionsForDex('', USER)).toStrictEqual([]);
    expect(
      service.getCachedOpenOrdersForDex('', USER)?.map(({ oid }) => oid),
    ).toStrictEqual([10]);

    // Full fill removes the resting order while clearinghouseState is held.
    updates([{ order: row(10), status: 'filled', statusTimestamp: 100 }]);

    expect(listedIds()).toStrictEqual([]);
    expect(service.getCachedOpenOrdersForDex('', USER)).toStrictEqual([]);
    expect(service.getCachedPositionsForDex('', USER)).toBeNull();
    // Unrelated DEX position cache remains live.
    expect(service.getCachedPositionsForDex(HIP3_DEX, USER)).toStrictEqual([]);

    // Catch-up clearinghouseState frame restores cached position reads.
    openLongBtcPosition('', 100);
    expect(service.getCachedPositionsForDex('', USER)).toHaveLength(1);
    expect(service.getCachedPositionsForDex('', USER)?.[0]?.symbol).toBe('BTC');

    // Partial fill followed by cancel also invalidates cached positions until
    // clearinghouseState catches up.
    snapshot('', [row(11, { sz: '1', origSz: '1' })]);
    updates([
      {
        order: row(11, { sz: '0.4', origSz: '1' }),
        status: 'open',
        statusTimestamp: 200,
      },
    ]);
    expect(service.getCachedPositionsForDex('', USER)).toBeNull();
    updates([
      {
        order: row(11, { sz: '0.4', origSz: '1' }),
        status: 'canceled',
        statusTimestamp: 210,
      },
    ]);
    expect(service.getCachedOpenOrdersForDex('', USER)).toStrictEqual([]);
    expect(service.getCachedPositionsForDex('', USER)).toBeNull();

    openLongBtcPosition('', 210);
    expect(service.getCachedPositionsForDex('', USER)).toHaveLength(1);

    unsubPositions();
    unsubOrders();
  });

  it('treats the next openOrders snapshot as authoritative for unconfirmed ACKs when orderUpdates fails to open or drops', async () => {
    // Case 1: orderUpdates fails to open.
    client.orderUpdates.mockRejectedValueOnce(new Error('subscribe refused'));
    const unsubFirst = await subscribeOrders([]);
    expect(listedIds()).toStrictEqual([]);

    // Place resting limit (ACK recorded) and cancel before confirming snapshot.
    service.reconcileRestingOrderAck(USER, row(21));
    expect(listedIds()).toStrictEqual(['21']);
    expect(
      service.getCachedOpenOrdersForDex('', USER)?.map(({ oid }) => oid),
    ).toStrictEqual([21]);

    // Next venue snapshot is empty: both caches must drop the cancelled ACK immediately.
    snapshot('', []);
    expect(listedIds()).toStrictEqual([]);
    expect(service.getOrdersCacheIfInitialized()).toStrictEqual([]);
    expect(service.getCachedOpenOrdersForDex('', USER)).toStrictEqual([]);

    unsubFirst();

    // Case 2: orderUpdates opens, ACK is recorded, then orderUpdates drops via onError.
    const unsubSecond = await subscribeOrders([]);
    service.reconcileRestingOrderAck(USER, row(22));
    expect(listedIds()).toStrictEqual(['22']);
    expect(
      service.getCachedOpenOrdersForDex('', USER)?.map(({ oid }) => oid),
    ).toStrictEqual([22]);

    orderUpdatesErrorHandlers.at(-1)?.(new Error('orderUpdates dropped'));

    // Cancelled while orderUpdates is down; next empty venue snapshot is authoritative.
    snapshot('', []);
    expect(listedIds()).toStrictEqual([]);
    expect(service.getOrdersCacheIfInitialized()).toStrictEqual([]);
    expect(service.getCachedOpenOrdersForDex('', USER)).toStrictEqual([]);

    unsubSecond();
  });

  it('invalidates cached DEX positions when a smaller partial-fill snapshot arrives before the cancellation while clearinghouseState is held', async () => {
    const unsubOrders = service.subscribeToOrders({
      callback: (orders) => published.push(orders),
    });
    const unsubPositions = service.subscribeToPositions({
      callback: (positions) => publishedPositions.push(positions),
    });
    await flush();

    flatAccount('');
    flatAccount(HIP3_DEX);
    snapshot('', [row(30, { sz: '1', origSz: '1' })]);
    snapshot(HIP3_DEX, []);
    expect(service.getCachedPositionsForDex('', USER)).toStrictEqual([]);

    // Snapshot delivers the partially filled remaining size (0.4 of 1) FIRST,
    // while clearinghouseState is still held at flat.
    snapshot('', [row(30, { sz: '0.4', origSz: '1' })]);
    expect(listed()).toStrictEqual([{ id: '30', symbol: 'BTC', size: '0.4' }]);

    // Cancellation arrives with the same 0.4 remaining size and removes the
    // last resting order before clearinghouseState delivers the opened position.
    updates([
      {
        order: row(30, { sz: '0.4', origSz: '1' }),
        status: 'canceled',
        statusTimestamp: 200,
      },
    ]);

    expect(listedIds()).toStrictEqual([]);
    expect(service.getCachedOpenOrdersForDex('', USER)).toStrictEqual([]);
    expect(service.getCachedPositionsForDex('', USER)).toBeNull();
    // Unrelated DEX stays live.
    expect(service.getCachedPositionsForDex(HIP3_DEX, USER)).toStrictEqual([]);

    // Catch-up clearinghouseState clears the pending sync gate.
    openLongBtcPosition('', 200);
    expect(service.getCachedPositionsForDex('', USER)).toHaveLength(1);

    // Also verify the smaller-snapshot -> open(0.4) -> canceled(0.4) sequence
    // with clearinghouseState held, and that canceling a previously-synced
    // partial fill after clearinghouseState catches up does not re-invalidate.
    flatAccount('', 250);
    snapshot('', [row(31, { sz: '0.4', origSz: '1' })]);
    updates([
      {
        order: row(31, { sz: '0.4', origSz: '1' }),
        status: 'open',
        statusTimestamp: 300,
      },
    ]);
    expect(service.getCachedPositionsForDex('', USER)).toBeNull();

    openLongBtcPosition('', 300);
    expect(service.getCachedPositionsForDex('', USER)).toHaveLength(1);

    // Canceling the already-synced remainder must not poison position cache.
    updates([
      {
        order: row(31, { sz: '0.4', origSz: '1' }),
        status: 'canceled',
        statusTimestamp: 310,
      },
    ]);
    expect(service.getCachedPositionsForDex('', USER)).toHaveLength(1);

    unsubPositions();
    unsubOrders();
  });

  it('pushes pruned orders to legacy subscribers immediately when an epoch change retires a prior-epoch ACK-only row', async () => {
    await subscribeOrders([row(10)]);
    service.reconcileRestingOrderAck(USER, row(11));
    expect(listedIds()).toStrictEqual(['10', '11']);
    const deliveriesBeforeClose = published.length;

    // Simulate raw socket close notifying epoch listeners (SDK automatic reconnect).
    epoch = 2;
    for (const listener of [...epochListeners]) {
      listener(epoch);
    }

    expect(published).toHaveLength(deliveriesBeforeClose + 1);
    expect(listedIds()).toStrictEqual(['10']);
    expect(
      service.getCachedOrders()?.map(({ orderId }) => orderId),
    ).toStrictEqual(['10']);

    // A second epoch change with no materialized ACK-only rows emits nothing.
    const deliveriesAfterFirstClose = published.length;
    epoch = 3;
    for (const listener of [...epochListeners]) {
      listener(epoch);
    }
    expect(published).toHaveLength(deliveriesAfterFirstClose);
  });

  it('enforces a per-DEX venue timestamp floor on clearinghouseState after a fill so delayed pre-fill or unverified frames cannot overwrite newer positions', async () => {
    const unsubOrders = service.subscribeToOrders({
      callback: (orders) => published.push(orders),
    });
    const unsubPositions = service.subscribeToPositions({
      callback: (positions) => publishedPositions.push(positions),
    });
    await flush();

    flatAccount('', 1000);
    flatAccount(HIP3_DEX, 1000);
    snapshot('', [row(50)]);
    snapshot(HIP3_DEX, []);
    expect(service.getCachedPositionsForDex('', USER)).toStrictEqual([]);

    // Order fills at venue time 2000.
    updates([{ order: row(50), status: 'filled', statusTimestamp: 2000 }]);
    expect(service.getCachedOpenOrdersForDex('', USER)).toStrictEqual([]);
    expect(service.getCachedPositionsForDex('', USER)).toBeNull();

    // Throttled pre-fill and unverified clearinghouseState frames arriving
    // before the post-fill snapshot must NOT clear the pending fill sync guard.
    flatAccount('', 1500);
    expect(service.getCachedPositionsForDex('', USER)).toBeNull();

    flatAccount('', 1999);
    expect(service.getCachedPositionsForDex('', USER)).toBeNull();

    flatAccount('', 0);
    expect(service.getCachedPositionsForDex('', USER)).toBeNull();

    // Once a positioned clearinghouseState frame at 2000 arrives, cached
    // position reads resume with the fresh snapshot.
    openLongBtcPosition('', 2000);
    expect(service.getCachedPositionsForDex('', USER)).toHaveLength(1);
    expect(service.getCachedPositionsForDex('', USER)?.[0]?.symbol).toBe('BTC');
    const positionDeliveriesAt2000 = publishedPositions.length;

    // Delayed pre-fill flat frame (1999 < floor 2000) arriving AFTER the
    // post-fill snapshot must be rejected before mutating cached positions.
    flatAccount('', 1999);
    expect(service.getCachedPositionsForDex('', USER)).toHaveLength(1);
    expect(service.getCachedPositionsForDex('', USER)?.[0]?.symbol).toBe('BTC');
    expect(publishedPositions).toHaveLength(positionDeliveriesAt2000);

    // An unverified flat frame (missing/non-positive venue time) after a
    // current-epoch floor is established must also be rejected.
    flatAccount('', 0);
    expect(service.getCachedPositionsForDex('', USER)).toHaveLength(1);
    expect(service.getCachedPositionsForDex('', USER)?.[0]?.symbol).toBe('BTC');
    expect(publishedPositions).toHaveLength(positionDeliveriesAt2000);

    // A later flat snapshot at or after 2000 (e.g. 2001) IS accepted.
    flatAccount('', 2001);
    expect(service.getCachedPositionsForDex('', USER)).toStrictEqual([]);

    unsubPositions();
    unsubOrders();
  });

  it('reattaches the connection epoch watch when reused after clearAll() so resting ACKs are pruned on automatic socket close', async () => {
    const staleUnsubA = await subscribeOrders([row(1)]);
    expect(epochListeners.size).toBe(1);

    // Simulate disconnect() during toggleTestnet() clearing the service.
    service.clearAll();
    expect(epochListeners.size).toBe(0);

    // Reusing the same service instance starts a fresh user-data session and
    // reattaches the connection epoch watch.
    const unsub = await subscribeOrders([row(10)]);
    expect(epochListeners.size).toBe(1);
    const liveOrderUpdatesSub = orderUpdatesSubscriptions.at(-1);

    // Disposing the pre-clearAll handle (even twice) must not decrement the
    // replacement session's count or tear down B's live feeds.
    staleUnsubA();
    staleUnsubA();
    expect(epochListeners.size).toBe(1);
    expect(liveOrderUpdatesSub?.unsubscribe).not.toHaveBeenCalled();

    // B still receives live frames after the stale handle runs.
    snapshot('', [row(10), row(12)]);
    expect(listedIds()).toStrictEqual(['10', '12']);
    snapshot('', [row(10)]);
    expect(listedIds()).toStrictEqual(['10']);

    service.reconcileRestingOrderAck(USER, row(11));
    expect(listedIds()).toStrictEqual(['10', '11']);
    const deliveriesBeforeClose = published.length;

    // Automatic socket close advances the epoch while the next snapshot is held.
    epoch = 2;
    for (const listener of [...epochListeners]) {
      listener(epoch);
    }

    expect(published).toHaveLength(deliveriesBeforeClose + 1);
    expect(listedIds()).toStrictEqual(['10']);
    expect(
      service.getCachedOrders()?.map(({ orderId }) => orderId),
    ).toStrictEqual(['10']);

    // A legacy reader joining during the gap must not see the retired ACK.
    const lateOrders: Order[][] = [];
    const unsubLate = service.subscribeToOrders({
      callback: (orders) => lateOrders.push(orders),
    });
    expect(lateOrders.at(-1)?.map(({ orderId }) => orderId)).toStrictEqual([
      '10',
    ]);

    unsubLate();
    unsub();
    expect(epochListeners.size).toBe(0);
  });

  it('excludes unconfirmed provisional ACK-only rows from includeSnapshotStatus complete subscribers live, on replay, and across epoch changes', async () => {
    const completePublished: [Order[], unknown, boolean | undefined][] = [];
    await subscribeOrders([row(10)]);
    const unsubComplete = service.subscribeToOrders({
      includeSnapshotStatus: true,
      callback: (orders, providerId, completeSnapshot) =>
        completePublished.push([orders, providerId, completeSnapshot]),
    });
    expect(completePublished).toHaveLength(1);
    expect(
      completePublished[0]?.[0].map(({ orderId }) => orderId),
    ).toStrictEqual(['10']);
    expect(completePublished[0]?.[2]).toBe(true);

    // Provisional ACK row appears on legacy stream/cache but NOT on complete stream.
    service.reconcileRestingOrderAck(USER, row(11));
    expect(listedIds()).toStrictEqual(['10', '11']);
    expect(completePublished).toHaveLength(1);

    // A second complete-only subscriber joining right now also excludes ACK row 11.
    const lateCompletePublished: [Order[], unknown, boolean | undefined][] = [];
    const unsubLateComplete = service.subscribeToOrders({
      includeSnapshotStatus: true,
      callback: (orders, providerId, completeSnapshot) =>
        lateCompletePublished.push([orders, providerId, completeSnapshot]),
    });
    expect(lateCompletePublished).toHaveLength(1);
    expect(
      lateCompletePublished[0]?.[0].map(({ orderId }) => orderId),
    ).toStrictEqual(['10']);
    expect(lateCompletePublished[0]?.[2]).toBe(true);

    // Live orderUpdates still apply to venue-confirmed orders on complete streams.
    updates([
      {
        order: row(10, { sz: '0.5', origSz: '1' }),
        status: 'open',
        statusTimestamp: 100,
      },
    ]);
    expect(completePublished).toHaveLength(2);
    expect(
      completePublished.at(-1)?.[0].map(({ orderId, size }) => ({
        orderId,
        size,
      })),
    ).toStrictEqual([{ orderId: '10', size: '0.5' }]);
    expect(completePublished.at(-1)?.[2]).toBe(true);
    const completeBeforeClose = completePublished.length;

    epoch = 2;
    for (const listener of [...epochListeners]) {
      listener(epoch);
    }

    // Complete-only callers never receive a completeSnapshot=false delivery.
    expect(completePublished).toHaveLength(completeBeforeClose);
    expect(completePublished.every(([, , complete]) => complete === true)).toBe(
      true,
    );

    // Fresh epoch-2 snapshots deliver the confirmed venue orders with completeSnapshot=true.
    snapshot('', [row(10)]);
    snapshot(HIP3_DEX, []);
    expect(completePublished).toHaveLength(completeBeforeClose + 1);
    expect(
      completePublished.at(-1)?.[0].map(({ orderId }) => orderId),
    ).toStrictEqual(['10']);
    expect(completePublished.at(-1)?.[2]).toBe(true);

    unsubLateComplete();
    unsubComplete();
  });

  it('ignores blank, signed-negative, and malformed orderUpdates remaining sizes while preserving valid sizes and actual zero', async () => {
    const unsubOrders = service.subscribeToOrders({
      callback: (orders) => published.push(orders),
    });
    const unsubPositions = service.subscribeToPositions({
      callback: (positions) => publishedPositions.push(positions),
    });
    await flush();

    flatAccount('', 10);
    flatAccount(HIP3_DEX, 10);
    snapshot('', [row(40, { sz: '1', origSz: '1' })]);
    snapshot(HIP3_DEX, []);
    expect(listed()).toStrictEqual([{ id: '40', symbol: 'BTC', size: '1' }]);
    expect(service.getCachedPositionsForDex('', USER)).toStrictEqual([]);

    // Blank, malformed, and signed-negative sizes must not overwrite the
    // existing valid size, arm pending fill sync, or poison the overlay for
    // future valid snapshots/updates.
    updates([
      {
        order: row(40, { sz: '', origSz: '1' }),
        status: 'open',
        statusTimestamp: 100,
      },
    ]);
    expect(listed()).toStrictEqual([{ id: '40', symbol: 'BTC', size: '1' }]);
    expect(
      service.getCachedOpenOrdersForDex('', USER)?.map(({ sz }) => sz),
    ).toStrictEqual(['1']);

    updates([
      {
        order: row(40, { sz: 'not-a-number', origSz: '1' }),
        status: 'open',
        statusTimestamp: 110,
      },
      {
        order: row(40, { sz: 'NaN', origSz: '1' }),
        status: 'open',
        statusTimestamp: 120,
      },
      {
        order: row(40, { sz: '-0.1', origSz: '1' }),
        status: 'open',
        statusTimestamp: 130,
      },
    ]);
    // Negative sz must NOT record a fill (cached positions stay fresh) and must
    // NOT become the retained minimum even after a valid snapshot repeats sz='1'.
    expect(service.getCachedPositionsForDex('', USER)).toStrictEqual([]);
    expect(service.getFreshPositionsForAllDexs(false, USER)).toStrictEqual([]);
    snapshot('', [row(40, { sz: '1', origSz: '1' })]);
    expect(listed()).toStrictEqual([{ id: '40', symbol: 'BTC', size: '1' }]);
    expect(
      service.getCachedOpenOrdersForDex('', USER)?.map(({ sz }) => sz),
    ).toStrictEqual(['1']);

    // A malformed negative snapshot size must not poison the retained overlay either.
    snapshot('', [row(40, { sz: '-0.1', origSz: '1' })]);
    expect(listed()).toStrictEqual([{ id: '40', symbol: 'BTC', size: '1' }]);
    expect(
      service.getCachedOpenOrdersForDex('', USER)?.map(({ sz }) => sz),
    ).toStrictEqual(['1']);

    // A later valid snapshot and partial fill still shrink cleanly.
    snapshot('', [row(40, { sz: '0.6', origSz: '1' })]);
    expect(listed()).toStrictEqual([{ id: '40', symbol: 'BTC', size: '0.6' }]);

    updates([
      {
        order: row(40, { sz: '0.4', origSz: '1' }),
        status: 'open',
        statusTimestamp: 200,
      },
    ]);
    expect(listed()).toStrictEqual([{ id: '40', symbol: 'BTC', size: '0.4' }]);

    // An actual '0' remaining size is valid and must be retained over a stale
    // larger snapshot.
    updates([
      {
        order: row(40, { sz: '0', origSz: '1' }),
        status: 'open',
        statusTimestamp: 300,
      },
    ]);
    snapshot('', [row(40, { sz: '0.4', origSz: '1' })]);
    expect(listed()).toStrictEqual([{ id: '40', symbol: 'BTC', size: '0' }]);
    expect(
      service.getCachedOpenOrdersForDex('', USER)?.map(({ sz }) => sz),
    ).toStrictEqual(['0']);

    unsubPositions();
    unsubOrders();
  });

  it('tracks streamed remaining size separately from snapshot display minimum so a cancel after an older stream update re-arms position sync', async () => {
    const unsubOrders = service.subscribeToOrders({
      callback: (orders) => published.push(orders),
    });
    const unsubPositions = service.subscribeToPositions({
      callback: (positions) => publishedPositions.push(positions),
    });
    await flush();

    // 1. openOrders snapshot arrives with origSz=1, sz=0.4 (display minimum = 0.4, streamSz = undefined).
    flatAccount('', 1);
    flatAccount(HIP3_DEX, 1);
    snapshot('', [row(60, { sz: '0.4', origSz: '1' })]);
    snapshot(HIP3_DEX, []);
    expect(listed()).toStrictEqual([{ id: '60', symbol: 'BTC', size: '0.4' }]);
    expect(service.getCachedPositionsForDex('', USER)).toStrictEqual([]);

    // 2. Older stream open update arrives with sz=0.8 at t=100:
    //    0.8 < 1 arms the position guard at t=100, stores streamSz='0.8',
    //    and preserves the smaller display minimum sz='0.4'.
    updates([
      {
        order: row(60, { sz: '0.8', origSz: '1' }),
        status: 'open',
        statusTimestamp: 100,
      },
    ]);
    expect(listed()).toStrictEqual([{ id: '60', symbol: 'BTC', size: '0.4' }]);
    expect(service.getCachedPositionsForDex('', USER)).toBeNull();

    // 3. clearinghouseState at t=100 clears the guard for t=100.
    flatAccount('', 100);
    expect(service.getCachedPositionsForDex('', USER)).toStrictEqual([]);

    // 4. Cancel arrives carrying sz=0.4 at t=200:
    //    0.4 < streamSz ('0.8') re-arms the position guard at t=200 until
    //    clearinghouseState at t>=200 arrives.
    updates([
      {
        order: row(60, { sz: '0.4', origSz: '1' }),
        status: 'canceled',
        statusTimestamp: 200,
      },
    ]);
    expect(listedIds()).toStrictEqual([]);
    expect(service.getCachedOpenOrdersForDex('', USER)).toStrictEqual([]);
    expect(service.getCachedPositionsForDex('', USER)).toBeNull();

    // A pre-200 clearinghouseState frame cannot clear the re-armed guard.
    flatAccount('', 150);
    expect(service.getCachedPositionsForDex('', USER)).toBeNull();

    // Catch-up clearinghouseState at t=200 clears the guard.
    openLongBtcPosition('', 200);
    expect(service.getCachedPositionsForDex('', USER)).toHaveLength(1);

    unsubPositions();
    unsubOrders();
  });

  it('scopes order, position, and OI cap disposers to their own registration and makes them idempotent across clearAll()', async () => {
    const sharedOrderCb = vi.fn<(orders: Order[]) => void>();
    const sharedPositionCb = vi.fn<(positions: Position[]) => void>();
    const sharedOiCapCb = vi.fn<(caps: string[]) => void>();
    const completeOrderCb = vi.fn();
    const completePositionCb = vi.fn();

    // Session A: subscribe with shared callback references.
    const unsubOrderA = service.subscribeToOrders({ callback: sharedOrderCb });
    const unsubCompleteOrderA = service.subscribeToOrders({
      includeSnapshotStatus: true,
      callback: completeOrderCb,
    });
    const unsubPosA = service.subscribeToPositions({
      callback: sharedPositionCb,
    });
    const unsubCompletePosA = service.subscribeToPositions({
      includeSnapshotStatus: true,
      callback: completePositionCb,
    });
    const unsubOiA = service.subscribeToOICaps({ callback: sharedOiCapCb });
    await flush();

    // Simulate disconnect() during toggleTestnet() clearing the service.
    service.clearAll();
    sharedOrderCb.mockClear();
    sharedPositionCb.mockClear();
    sharedOiCapCb.mockClear();
    completeOrderCb.mockClear();
    completePositionCb.mockClear();

    // Session B: re-subscribe on the reused service (even with the exact same
    // callback function references).
    const unsubOrderB = service.subscribeToOrders({ callback: sharedOrderCb });
    const unsubCompleteOrderB = service.subscribeToOrders({
      includeSnapshotStatus: true,
      callback: completeOrderCb,
    });
    const unsubPosB = service.subscribeToPositions({
      callback: sharedPositionCb,
    });
    const unsubCompletePosB = service.subscribeToPositions({
      includeSnapshotStatus: true,
      callback: completePositionCb,
    });
    const unsubOiB = service.subscribeToOICaps({ callback: sharedOiCapCb });
    await flush();

    const liveWebData3Sub = webData3Subscriptions.at(-1);
    const liveOrderUpdatesSub = orderUpdatesSubscriptions.at(-1);

    // Running every stale session-A disposer twice must be a no-op for B.
    unsubOrderA();
    unsubOrderA();
    unsubCompleteOrderA();
    unsubCompleteOrderA();
    unsubPosA();
    unsubPosA();
    unsubCompletePosA();
    unsubCompletePosA();
    unsubOiA();
    unsubOiA();

    expect(liveWebData3Sub?.unsubscribe).not.toHaveBeenCalled();
    expect(liveOrderUpdatesSub?.unsubscribe).not.toHaveBeenCalled();

    // Session B still receives orders, positions, and OI cap frames.
    snapshot('', [row(70)]);
    snapshot(HIP3_DEX, []);
    openLongBtcPosition('', 100);
    flatAccount(HIP3_DEX, 100);
    webData3Listeners.at(-1)?.({
      userState: {
        agentAddress: null,
        agentValidUntil: null,
        serverTime: 100,
        cumLedger: '0',
        isVault: false,
        user: USER,
        dexAbstractionEnabled: false,
      },
      perpDexStates: [
        { totalVaultEquity: '0', perpsAtOpenInterestCap: ['BTC'] },
      ],
    });

    expect(sharedOrderCb).toHaveBeenLastCalledWith([
      expect.objectContaining({ orderId: '70' }),
    ]);
    expect(completeOrderCb).toHaveBeenLastCalledWith(
      [expect.objectContaining({ orderId: '70' })],
      undefined,
      true,
    );
    expect(sharedPositionCb).toHaveBeenLastCalledWith([
      expect.objectContaining({ symbol: 'BTC' }),
    ]);
    expect(completePositionCb).toHaveBeenLastCalledWith(
      [expect.objectContaining({ symbol: 'BTC' })],
      true,
    );
    expect(sharedOiCapCb).toHaveBeenCalledTimes(2);
    expect(sharedOiCapCb).toHaveBeenNthCalledWith(1, []);
    expect(sharedOiCapCb).toHaveBeenNthCalledWith(2, ['BTC']);

    // Double-disposing a live sibling subscriber must not underflow counts and
    // tear down the remaining subscriber's shared feeds.
    unsubCompleteOrderB();
    unsubCompleteOrderB();
    unsubCompletePosB();
    unsubCompletePosB();
    unsubPosB();
    unsubPosB();
    unsubOrderB();
    unsubOrderB();

    // Only unsubOiB remains active; shared webData3 must stay alive until it disposes.
    expect(liveWebData3Sub?.unsubscribe).not.toHaveBeenCalled();
    webData3Listeners.at(-1)?.({
      userState: {
        agentAddress: null,
        agentValidUntil: null,
        serverTime: 200,
        cumLedger: '0',
        isVault: false,
        user: USER,
        dexAbstractionEnabled: false,
      },
      perpDexStates: [
        { totalVaultEquity: '0', perpsAtOpenInterestCap: ['ETH'] },
      ],
    });
    expect(sharedOiCapCb).toHaveBeenLastCalledWith(['ETH']);

    // Disposing the last live subscriber cleans up the shared feed.
    unsubOiB();
    unsubOiB();
    expect(liveWebData3Sub?.unsubscribe).toHaveBeenCalledTimes(1);
    expect(liveOrderUpdatesSub?.unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('invalidates getFreshPositionsForAllDexs and blocks stale whole-position TP/SL sizing while a fill awaits clearinghouseState', async () => {
    const unsubOrders = service.subscribeToOrders({
      callback: (orders) => published.push(orders),
    });
    const unsubPositions = service.subscribeToPositions({
      callback: (positions) => publishedPositions.push(positions),
    });
    await flush();

    // Start with an open 1 BTC position + a pending order + a whole-position TP.
    openLongBtcPosition('', 1000);
    flatAccount(HIP3_DEX, 1000);
    const wholePositionTp = row(75, {
      coin: 'BTC',
      side: 'A',
      sz: '0',
      origSz: '0',
      limitPx: '45000',
      triggerPx: '45000',
      isTrigger: true,
      reduceOnly: true,
      isPositionTpsl: true,
      orderType: 'Take Profit Market',
    });
    snapshot('', [row(74, { sz: '1', origSz: '1' }), wholePositionTp]);
    snapshot(HIP3_DEX, []);

    expect(service.getFreshPositionsForAllDexs(false, USER)).toHaveLength(1);
    expect(
      published.at(-1)?.find((order) => order.orderId === '75')?.size,
    ).toBe('1');

    // Fill order 74 at venue time 2000 while clearinghouseState is held.
    updates([
      {
        order: row(74, { sz: '1', origSz: '1' }),
        status: 'filled',
        statusTimestamp: 2000,
      },
    ]);

    // Both per-DEX and all-DEX fresh position reads must return null so
    // closePositions({ closeAll: true }) fetches live positions instead of
    // using the pre-fill snapshot.
    expect(service.getCachedPositionsForDex('', USER)).toBeNull();
    expect(service.getFreshPositionsForAllDexs(false, USER)).toBeNull();
    // Whole-position TP must not be falsely sized with the stale pre-fill size.
    expect(
      published.at(-1)?.find((order) => order.orderId === '75')?.size,
    ).toBe('0');

    // Once clearinghouseState catches up at t=2000, all-DEX reads and TP sizing resume.
    openLongBtcPosition('', 2000);
    expect(service.getFreshPositionsForAllDexs(false, USER)).toHaveLength(1);
    expect(
      service.getCachedOrders()?.find((order) => order.orderId === '75')?.size,
    ).toBe('1');

    unsubPositions();
    unsubOrders();
  });

  it('does not arm pending fill sync when an accepted clearinghouseState snapshot already covers the fill timestamp', async () => {
    const unsubOrders = service.subscribeToOrders({
      callback: (orders) => published.push(orders),
    });
    const unsubPositions = service.subscribeToPositions({
      callback: (positions) => publishedPositions.push(positions),
    });
    await flush();

    // clearinghouseState at venue time 2100 arrives BEFORE the fill status at 2000.
    openLongBtcPosition('', 2100);
    flatAccount(HIP3_DEX, 2100);
    snapshot('', [row(80)]);
    snapshot(HIP3_DEX, []);
    expect(service.getCachedPositionsForDex('', USER)).toHaveLength(1);
    expect(service.getFreshPositionsForAllDexs(false, USER)).toHaveLength(1);

    // Delayed fill status at 2000 arrives after the 2100 snapshot already landed.
    updates([{ order: row(80), status: 'filled', statusTimestamp: 2000 }]);

    // Cached positions stay immediately usable without requiring another
    // clearinghouseState frame or extra venue REST read.
    expect(service.getCachedPositionsForDex('', USER)).toHaveLength(1);
    expect(service.getCachedPositionsForDex('', USER)?.[0]?.symbol).toBe('BTC');
    expect(service.getFreshPositionsForAllDexs(false, USER)).toHaveLength(1);
    expect(service.getCachedOpenOrdersForDex('', USER)).toStrictEqual([]);

    // A subsequent delayed pre-fill frame at 1999 is still rejected by the floor.
    flatAccount('', 1999);
    expect(service.getCachedPositionsForDex('', USER)).toHaveLength(1);
    expect(service.getCachedPositionsForDex('', USER)?.[0]?.symbol).toBe('BTC');
    expect(service.getFreshPositionsForAllDexs(false, USER)).toHaveLength(1);

    unsubPositions();
    unsubOrders();
  });

  it('ignores malformed openOrders payloads without overwriting venue orders or stamping the DEX current, while accepting empty and valid arrays', async () => {
    const completePublished: [Order[], unknown, boolean | undefined][] = [];
    const unsub = service.subscribeToOrders({
      callback: (orders) => published.push(orders),
    });
    const unsubComplete = service.subscribeToOrders({
      includeSnapshotStatus: true,
      callback: (orders, providerId, completeSnapshot) =>
        completePublished.push([orders, providerId, completeSnapshot]),
    });
    await flush();

    // 1. Unavailable / non-array orders payload before initialization must NOT
    //    stamp the DEX current or emit a complete empty snapshot.
    emitRawOpenOrders('', {
      dex: '',
      user: USER,
      orders: undefined,
    });
    emitRawOpenOrders(HIP3_DEX, {
      dex: HIP3_DEX,
      user: USER,
      orders: null,
    });
    expect(service.getCachedOpenOrdersForDex('', USER)).toBeNull();
    expect(service.getCachedOpenOrdersForDex(HIP3_DEX, USER)).toBeNull();
    expect(published).toHaveLength(0);
    expect(completePublished).toHaveLength(0);

    // 2. Actual empty arrays DO mark both DEXs current and publish [].
    snapshot('', []);
    snapshot(HIP3_DEX, []);
    expect(service.getCachedOpenOrdersForDex('', USER)).toStrictEqual([]);
    expect(service.getCachedOpenOrdersForDex(HIP3_DEX, USER)).toStrictEqual([]);
    expect(published.at(-1)).toStrictEqual([]);
    expect(completePublished).toHaveLength(1);
    expect(completePublished[0]?.[0]).toStrictEqual([]);
    expect(completePublished[0]?.[2]).toBe(true);

    // 3. Valid snapshot populates orders, and a subsequent malformed payload
    //    must NOT wipe prior orders or publish an empty list.
    snapshot('', [row(85)]);
    expect(listedIds()).toStrictEqual(['85']);
    expect(
      service.getCachedOpenOrdersForDex('', USER)?.map(({ oid }) => oid),
    ).toStrictEqual([85]);
    const publishedCount = published.length;
    const completeCount = completePublished.length;

    emitRawOpenOrders('', {
      dex: '',
      user: USER,
      orders: undefined,
    });
    expect(published).toHaveLength(publishedCount);
    expect(completePublished).toHaveLength(completeCount);
    expect(listedIds()).toStrictEqual(['85']);
    expect(
      service.getCachedOpenOrdersForDex('', USER)?.map(({ oid }) => oid),
    ).toStrictEqual([85]);

    // 4. A later valid snapshot still updates cleanly.
    snapshot('', [row(86)]);
    expect(listedIds()).toStrictEqual(['86']);
    expect(
      service.getCachedOpenOrdersForDex('', USER)?.map(({ oid }) => oid),
    ).toStrictEqual([86]);

    unsubComplete();
    unsub();
  });

  it('rejects openOrders arrays with malformed rows or nested children before replacing the cached snapshot so later updates and position frames reconcile cleanly', async () => {
    const unsubOrders = service.subscribeToOrders({
      callback: (orders) => published.push(orders),
    });
    const unsubPositions = service.subscribeToPositions({
      callback: (positions) => publishedPositions.push(positions),
    });
    await flush();

    flatAccount('', 100);
    flatAccount(HIP3_DEX, 100);
    snapshot('', [row(87), row(88)]);
    snapshot(HIP3_DEX, []);
    expect(listedIds()).toStrictEqual(['87', '88']);

    const publishedCount = published.length;

    // Malformed array elements and malformed nested children must be rejected
    // before replacing the last valid venue snapshot.
    emitRawOpenOrders('', {
      dex: '',
      user: USER,
      orders: [null],
    });
    emitRawOpenOrders('', {
      dex: '',
      user: USER,
      orders: [{ ...row(89), children: [null] }],
    });
    emitRawOpenOrders('', {
      dex: '',
      user: USER,
      orders: [{ ...row(89), oid: Number.NaN }],
    });
    emitRawOpenOrders('', {
      dex: '',
      user: USER,
      orders: [{ ...row(89), coin: 123 }],
    });

    expect(published).toHaveLength(publishedCount);
    expect(listedIds()).toStrictEqual(['87', '88']);
    expect(
      service.getCachedOpenOrdersForDex('', USER)?.map(({ oid }) => oid),
    ).toStrictEqual([87, 88]);

    // Without any intervening openOrders snapshot, a valid terminal orderUpdate
    // AND a valid clearinghouseState frame must both reconcile cleanly against
    // the preserved prior snapshot.
    updates([
      {
        order: row(87),
        status: 'filled',
        statusTimestamp: 200,
      },
    ]);
    expect(listedIds()).toStrictEqual(['88']);
    expect(
      service.getCachedOpenOrdersForDex('', USER)?.map(({ oid }) => oid),
    ).toStrictEqual([88]);

    openLongBtcPosition('', 200);
    expect(service.getCachedPositionsForDex('', USER)).toHaveLength(1);
    expect(service.getCachedPositionsForDex('', USER)?.[0]?.symbol).toBe('BTC');
    expect(listedIds()).toStrictEqual(['88']);
    expect(
      service.getCachedOpenOrdersForDex('', USER)?.map(({ oid }) => oid),
    ).toStrictEqual([88]);

    unsubPositions();
    unsubOrders();
  });

  it('retires overdue ACK-reconciled orders on a delayed clearinghouseState frame without overwriting newer positions', async () => {
    const unsubOrders = service.subscribeToOrders({
      callback: (orders) => published.push(orders),
    });
    const unsubPositions = service.subscribeToPositions({
      callback: (positions) => publishedPositions.push(positions),
    });
    await flush();

    openLongBtcPosition('', 2100);
    flatAccount(HIP3_DEX, 2100);
    snapshot('', [row(90)]);
    snapshot(HIP3_DEX, []);

    service.reconcileRestingOrderAck(USER, row(91));
    expect(listedIds()).toStrictEqual(['90', '91']);
    expect(
      service.getCachedOrders()?.map(({ orderId }) => orderId),
    ).toStrictEqual(['90', '91']);
    expect(
      service.getCachedOpenOrdersForDex('', USER)?.map(({ oid }) => oid),
    ).toStrictEqual([90, 91]);

    // Advance past ORDER_RECONCILIATION_TTL_MS with quiet order feeds.
    vi.advanceTimersByTime(ORDER_RECONCILIATION_TTL_MS + 1);

    // Delayed older clearinghouseState frame (2000 < floor 2100) arrives.
    flatAccount('', 2000);

    // Newer cached positions stay intact (not overwritten by flat 2000 frame).
    expect(service.getCachedPositionsForDex('', USER)).toHaveLength(1);
    expect(service.getCachedPositionsForDex('', USER)?.[0]?.symbol).toBe('BTC');
    expect(service.getFreshPositionsForAllDexs(false, USER)).toHaveLength(1);

    // Overdue ACK 91 is retired from both displayed and raw order caches.
    expect(listedIds()).toStrictEqual(['90']);
    expect(
      service.getCachedOrders()?.map(({ orderId }) => orderId),
    ).toStrictEqual(['90']);
    expect(
      service.getCachedOpenOrdersForDex('', USER)?.map(({ oid }) => oid),
    ).toStrictEqual([90]);

    unsubPositions();
    unsubOrders();
  });

  it('reconciles a 0.6 BTC partial fill delivered only on userFills while withholding both openOrders and clearinghouseState snapshots', async () => {
    const unsubOrders = service.subscribeToOrders({
      callback: (orders) => published.push(orders),
    });
    const unsubPositions = service.subscribeToPositions({
      callback: (positions) => publishedPositions.push(positions),
    });
    await flush();

    flatAccount('', 100);
    flatAccount(HIP3_DEX, 100);
    snapshot('', [row(100, { sz: '1', origSz: '1' })]);
    snapshot(HIP3_DEX, []);

    expect(listed()).toStrictEqual([{ id: '100', symbol: 'BTC', size: '1' }]);
    expect(service.getCachedPositionsForDex('', USER)).toStrictEqual([]);
    expect(service.getFreshPositionsForAllDexs(false, USER)).toStrictEqual([]);

    // Deliver ONLY a live userFills event for 0.6 BTC — no orderUpdates,
    // no openOrders snapshot, and no clearinghouseState snapshot.
    emitUserFills([
      fillRow({ oid: 100, coin: 'BTC', sz: '0.6', time: 200, tid: 1 }),
    ]);

    // Displayed remainder updates immediately with exact decimal math ('0.4'),
    // raw cached order preserves origSz, and the position-cache guard is armed.
    expect(listed()).toStrictEqual([{ id: '100', symbol: 'BTC', size: '0.4' }]);
    expect(service.getCachedOpenOrdersForDex('', USER)).toStrictEqual([
      expect.objectContaining({ oid: 100, sz: '0.4', origSz: '1' }),
    ]);
    expect(service.getCachedPositionsForDex('', USER)).toBeNull();
    expect(service.getFreshPositionsForAllDexs(false, USER)).toBeNull();
    // Unrelated HIP-3 DEX position cache remains live.
    expect(service.getCachedPositionsForDex(HIP3_DEX, USER)).toStrictEqual([]);

    // Delayed pre-fill clearinghouseState cannot clear the guard.
    flatAccount('', 150);
    expect(service.getCachedPositionsForDex('', USER)).toBeNull();

    // Catch-up clearinghouseState at t>=200 clears the guard.
    openLongBtcPosition('', 200);
    expect(service.getCachedPositionsForDex('', USER)).toHaveLength(1);
    expect(service.getFreshPositionsForAllDexs(false, USER)).toHaveLength(1);

    unsubPositions();
    unsubOrders();
  });

  it('deduplicates repeated live userFills by tid, fallback key, and concurrent subscribeToOrderFills listeners', async () => {
    const unsubOrders = service.subscribeToOrders({
      callback: (orders) => published.push(orders),
    });
    const unsubFills = service.subscribeToOrderFills({
      callback: vi.fn(),
    });
    await flush();

    snapshot('', [
      row(101, { sz: '1', origSz: '1' }),
      row(102, { sz: '1', origSz: '1' }),
    ]);
    snapshot(HIP3_DEX, []);

    // Same fill delivered across both userFills listeners (reconciliation +
    // subscribeToOrderFills) and then replayed a second time must only
    // decrement once.
    const dupWithTid = fillRow({
      oid: 101,
      coin: 'BTC',
      sz: '0.6',
      time: 200,
      tid: 42,
    });
    emitUserFills([dupWithTid], { broadcastAll: true });
    emitUserFills([dupWithTid], { broadcastAll: true });

    // Fill missing tid is deduplicated via composite fallback key.
    const dupWithoutTid = {
      ...fillRow({ oid: 102, coin: 'BTC', sz: '0.6', time: 210 }),
      tid: undefined as unknown as number,
    };
    emitUserFills([dupWithoutTid], { broadcastAll: true });
    emitUserFills([dupWithoutTid], { broadcastAll: true });

    expect(listed()).toStrictEqual([
      { id: '101', symbol: 'BTC', size: '0.4' },
      { id: '102', symbol: 'BTC', size: '0.4' },
    ]);

    unsubFills();
    unsubOrders();
  });

  it('ignores snapshot userFills payloads (isSnapshot: true) for order reconciliation and position invalidation', async () => {
    const unsubOrders = service.subscribeToOrders({
      callback: (orders) => published.push(orders),
    });
    const unsubPositions = service.subscribeToPositions({
      callback: (positions) => publishedPositions.push(positions),
    });
    await flush();

    flatAccount('', 100);
    flatAccount(HIP3_DEX, 100);
    snapshot('', [row(103, { sz: '1', origSz: '1' })]);
    snapshot(HIP3_DEX, []);

    emitUserFills(
      [fillRow({ oid: 103, coin: 'BTC', sz: '0.6', time: 200, tid: 77 })],
      { isSnapshot: true },
    );

    expect(listed()).toStrictEqual([{ id: '103', symbol: 'BTC', size: '1' }]);
    expect(service.getCachedOpenOrdersForDex('', USER)).toStrictEqual([
      expect.objectContaining({ oid: 103, sz: '1', origSz: '1' }),
    ]);
    expect(service.getCachedPositionsForDex('', USER)).toStrictEqual([]);

    unsubPositions();
    unsubOrders();
  });

  it('removes orders immediately on full fills via userFills (cumulative and single fill) and blocks stale snapshot resurrection', async () => {
    const unsubOrders = service.subscribeToOrders({
      callback: (orders) => published.push(orders),
    });
    const unsubPositions = service.subscribeToPositions({
      callback: (positions) => publishedPositions.push(positions),
    });
    await flush();

    flatAccount('', 100);
    flatAccount(HIP3_DEX, 100);
    snapshot('', [
      row(104, { sz: '1', origSz: '1' }),
      row(105, { sz: '1', origSz: '1' }),
    ]);
    snapshot(HIP3_DEX, []);

    // Order 104: two partial fills summing to 1.0 BTC (0.6 + 0.4).
    emitUserFills([
      fillRow({ oid: 104, coin: 'BTC', sz: '0.6', time: 200, tid: 10 }),
    ]);
    expect(listed()).toStrictEqual([
      { id: '104', symbol: 'BTC', size: '0.4' },
      { id: '105', symbol: 'BTC', size: '1' },
    ]);

    emitUserFills([
      fillRow({ oid: 104, coin: 'BTC', sz: '0.4', time: 250, tid: 11 }),
    ]);
    expect(listed()).toStrictEqual([{ id: '105', symbol: 'BTC', size: '1' }]);
    expect(service.getCachedPositionsForDex('', USER)).toBeNull();

    // Catch up positions, then fully fill order 105 in a single live fill.
    openLongBtcPosition('', 250);
    expect(service.getCachedPositionsForDex('', USER)).toHaveLength(1);

    emitUserFills([
      fillRow({ oid: 105, coin: 'BTC', sz: '1', time: 300, tid: 12 }),
    ]);
    expect(listed()).toStrictEqual([]);
    expect(service.getCachedOpenOrdersForDex('', USER)).toStrictEqual([]);
    expect(service.getCachedPositionsForDex('', USER)).toBeNull();

    // Delayed openOrders snapshot still listing 104 and 105 cannot resurrect them.
    snapshot('', [
      row(104, { sz: '1', origSz: '1' }),
      row(105, { sz: '1', origSz: '1' }),
    ]);
    expect(listed()).toStrictEqual([]);

    unsubPositions();
    unsubOrders();
  });

  it('does not double-decrement when both userFills and orderUpdates arrive in either order', async () => {
    const unsubOrders = service.subscribeToOrders({
      callback: (orders) => published.push(orders),
    });
    await flush();

    snapshot('', [
      row(106, { sz: '1', origSz: '1' }),
      row(107, { sz: '1', origSz: '1' }),
    ]);
    snapshot(HIP3_DEX, []);

    // Order 106: userFills arrives FIRST, then orderUpdates arrives SECOND.
    emitUserFills([
      fillRow({ oid: 106, coin: 'BTC', sz: '0.6', time: 200, tid: 20 }),
    ]);
    updates([
      {
        order: row(106, { sz: '0.4', origSz: '1' }),
        status: 'open',
        statusTimestamp: 200,
      },
    ]);

    // Order 107: orderUpdates arrives FIRST, then userFills arrives SECOND.
    updates([
      {
        order: row(107, { sz: '0.4', origSz: '1' }),
        status: 'open',
        statusTimestamp: 200,
      },
    ]);
    emitUserFills([
      fillRow({ oid: 107, coin: 'BTC', sz: '0.6', time: 200, tid: 21 }),
    ]);

    expect(listed()).toStrictEqual([
      { id: '106', symbol: 'BTC', size: '0.4' },
      { id: '107', symbol: 'BTC', size: '0.4' },
    ]);

    // A subsequent genuine partial fill of 0.2 BTC on order 107 decrements to 0.2.
    emitUserFills([
      fillRow({ oid: 107, coin: 'BTC', sz: '0.2', time: 300, tid: 22 }),
    ]);
    expect(listed()).toStrictEqual([
      { id: '106', symbol: 'BTC', size: '0.4' },
      { id: '107', symbol: 'BTC', size: '0.2' },
    ]);

    unsubOrders();
  });

  it('reconciles authoritative openOrders snapshots arriving before or after live userFills, including pre-existing partial orders', async () => {
    const unsubOrders = service.subscribeToOrders({
      callback: (orders) => published.push(orders),
    });
    await flush();

    // Order 108 starts full (1/1); order 109 is already partially filled (0.7/1)
    // in the initial snapshot of this epoch.
    snapshot('', [
      row(108, { sz: '1', origSz: '1' }),
      row(109, { sz: '0.7', origSz: '1' }),
    ]);
    snapshot(HIP3_DEX, []);

    // Live fill on 108 (0.6 BTC) and on pre-existing partial 109 (0.2 BTC).
    emitUserFills([
      fillRow({ oid: 108, coin: 'BTC', sz: '0.6', time: 200, tid: 30 }),
      fillRow({ oid: 109, coin: 'BTC', sz: '0.2', time: 200, tid: 31 }),
    ]);
    expect(listed()).toStrictEqual([
      { id: '108', symbol: 'BTC', size: '0.4' },
      { id: '109', symbol: 'BTC', size: '0.5' },
    ]);

    // Stale openOrders snapshot cannot raise remaining sizes back up.
    snapshot('', [
      row(108, { sz: '1', origSz: '1' }),
      row(109, { sz: '0.7', origSz: '1' }),
    ]);
    expect(listed()).toStrictEqual([
      { id: '108', symbol: 'BTC', size: '0.4' },
      { id: '109', symbol: 'BTC', size: '0.5' },
    ]);

    // Authoritative snapshot confirming 108 at 0.4 and introducing a new order
    // 110 already partially filled (0.4/1) before its userFills arrives.
    snapshot('', [
      row(108, { sz: '0.4', origSz: '1' }),
      row(109, { sz: '0.5', origSz: '1' }),
      row(110, { sz: '0.4', origSz: '1' }),
    ]);
    expect(listed()).toStrictEqual([
      { id: '108', symbol: 'BTC', size: '0.4' },
      { id: '109', symbol: 'BTC', size: '0.5' },
      { id: '110', symbol: 'BTC', size: '0.4' },
    ]);

    // Late live fill of 0.6 BTC for 110 must not double-decrement below 0.4,
    // while a new 0.1 BTC fill on 108 shrinks 108 from 0.4 to 0.3.
    emitUserFills([
      fillRow({ oid: 110, coin: 'BTC', sz: '0.6', time: 250, tid: 32 }),
      fillRow({ oid: 108, coin: 'BTC', sz: '0.1', time: 260, tid: 33 }),
    ]);
    expect(listed()).toStrictEqual([
      { id: '108', symbol: 'BTC', size: '0.3' },
      { id: '109', symbol: 'BTC', size: '0.5' },
      { id: '110', symbol: 'BTC', size: '0.4' },
    ]);

    unsubOrders();
  });

  it('arms position-cache invalidation on IOC/market userFills without creating phantom open orders, and applies pre-ACK fills to later ACKs', async () => {
    const unsubOrders = service.subscribeToOrders({
      callback: (orders) => published.push(orders),
    });
    const unsubPositions = service.subscribeToPositions({
      callback: (positions) => publishedPositions.push(positions),
    });
    await flush();

    flatAccount('', 100);
    flatAccount(HIP3_DEX, 100);
    snapshot('', []);
    snapshot(HIP3_DEX, []);

    // IOC/market fill for unknown oid 999 invalidates main DEX positions without
    // adding a phantom open order.
    emitUserFills([
      fillRow({ oid: 999, coin: 'BTC', sz: '0.5', time: 200, tid: 40 }),
    ]);
    expect(listed()).toStrictEqual([]);
    expect(service.getCachedPositionsForDex('', USER)).toBeNull();
    expect(service.getCachedPositionsForDex(HIP3_DEX, USER)).toStrictEqual([]);

    // Pre-ACK partial fill for oid 111 is applied as soon as its resting ACK lands.
    emitUserFills([
      fillRow({ oid: 111, coin: 'BTC', sz: '0.6', time: 210, tid: 41 }),
    ]);
    service.reconcileRestingOrderAck(USER, row(111, { sz: '1', origSz: '1' }));
    expect(listed()).toStrictEqual([{ id: '111', symbol: 'BTC', size: '0.4' }]);

    // Pre-ACK full fill for oid 112 suppresses the already-filled ACK.
    emitUserFills([
      fillRow({ oid: 112, coin: 'BTC', sz: '1', time: 220, tid: 42 }),
    ]);
    service.reconcileRestingOrderAck(USER, row(112, { sz: '1', origSz: '1' }));
    expect(listed()).toStrictEqual([{ id: '111', symbol: 'BTC', size: '0.4' }]);

    // HIP-3 fill updates only the HIP-3 order and invalidates only the HIP-3 DEX.
    openLongBtcPosition('', 220);
    snapshot(HIP3_DEX, [
      row(113, { coin: `${HIP3_DEX}:TSLA`, sz: '10', origSz: '10' }),
    ]);
    emitUserFills([
      fillRow({
        oid: 113,
        coin: `${HIP3_DEX}:TSLA`,
        sz: '4',
        time: 230,
        tid: 43,
      }),
    ]);
    expect(listed()).toStrictEqual([
      { id: '111', symbol: 'BTC', size: '0.4' },
      { id: '113', symbol: `${HIP3_DEX}:TSLA`, size: '6' },
    ]);
    expect(service.getCachedPositionsForDex('', USER)).toHaveLength(1);
    expect(service.getCachedPositionsForDex(HIP3_DEX, USER)).toBeNull();

    unsubPositions();
    unsubOrders();
  });

  it('clears fill deduplication state and unsubscribes reconciliation userFills on teardown and reconnect', async () => {
    const unsubOrders = service.subscribeToOrders({
      callback: (orders) => published.push(orders),
    });
    await flush();

    const firstFillsSub = userFillsSubscriptions.at(-1);
    expect(client.userFills).toHaveBeenCalledTimes(1);

    snapshot('', [row(114, { sz: '1', origSz: '1' })]);
    snapshot(HIP3_DEX, []);

    emitUserFills([
      fillRow({ oid: 114, coin: 'BTC', sz: '0.6', time: 200, tid: 50 }),
    ]);
    expect(listed()).toStrictEqual([{ id: '114', symbol: 'BTC', size: '0.4' }]);

    // Advance epoch + restore subscriptions: old epoch fill keys and overlays are
    // cleared so a fresh snapshot establishes the new epoch's remaining size.
    epoch += 1;
    await service.restoreSubscriptions();
    await flush();

    expect(client.userFills).toHaveBeenCalledTimes(2);
    snapshot('', [row(114, { sz: '0.4', origSz: '1' })]);
    snapshot(HIP3_DEX, []);

    // Same tid on a new epoch is no longer blocked by stale prior-epoch state,
    // and tearing down unsubscribes the live reconciliation userFills stream.
    const secondFillsSub = userFillsSubscriptions.at(-1);
    unsubOrders();
    await flush();

    expect(firstFillsSub).toBeDefined();
    expect(secondFillsSub?.unsubscribe).toHaveBeenCalledTimes(1);
  });
});
