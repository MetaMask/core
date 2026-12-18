import { describe, expect, it, vi } from 'vitest';

import {
  LIGHTER_FEE_TICK_SCALE,
  LIGHTER_FEE_TICKS_PER_BIP,
  LIGHTER_INTEGRATOR_APPROVAL_EXPIRY_MS,
  LIGHTER_INTEGRATOR_DEFAULT_FEE_TICKS,
  LIGHTER_INTEGRATOR_FEE_FLOORS,
  LIGHTER_INTEGRATOR_FEE_RECORD_LIMIT,
  LIGHTER_INTEGRATOR_MIN_MM_TIER_FEE_TICKS,
  LIGHTER_METAMASK_TIER_FEES,
  LIGHTER_PREMIUM_MAKER_FEE_TICKS,
  LIGHTER_PREMIUM_TAKER_FEE_TICKS,
  LIGHTER_TX_TYPE_APPROVE_INTEGRATOR,
  LIGHTER_TX_TYPE_CANCEL_ORDER,
  LIGHTER_TX_TYPE_CREATE_ORDER,
} from '../../../src/constants/lighterConfig.js';
import { PERPS_ERROR_CODES } from '../../../src/perpsErrorCodes.js';
import { LighterApiError } from '../../../src/services/LighterClientService.js';
import type { LighterApiOrder } from '../../../src/types/lighter-types.js';
import type { LighterEditableOrder } from '../../../src/types/lighter-types.js';
import {
  ACCOUNT,
  BTC_MARKET,
  buildProvider,
  finishPendingTimersAfterEach,
  getLoggerErrorMock,
  setupTriggerVenue,
} from '../../helpers/lighterProvider.js';
import type { BuiltProvider } from '../../helpers/lighterProvider.js';
import { createMockInfrastructure } from '../../helpers/serviceMocks.js';

vi.mock(
  import('../../../src/services/LighterClientService'),
  async (importOriginal) => ({
    ...(await importOriginal()),
    LighterClientService: vi.fn(),
  }),
);
vi.mock('../../../src/services/LighterWalletService');

/**
 * MetaMask's collector account index the tests configure.
 */
const COLLECTOR_INDEX = 768706;
const ACCOUNT_INDEX = 28;
/** The platform cap mainnet reports for perps integrator fees (10 bps). */
const CAP_TICKS = 1000;
const APPROVAL_EXPIRY = Date.now() + 365 * 24 * 60 * 60 * 1000;

/**
 * The accountLimits payload the MetaMask Base tier reports.
 */
const METAMASK_LIMITS = {
  code: 200,
  userTier: 'mm-base',
  userTierName: 'mm-base',
  currentMakerFeeTick: LIGHTER_METAMASK_TIER_FEES.metamask_base.makerFeeTicks,
  currentTakerFeeTick: LIGHTER_METAMASK_TIER_FEES.metamask_base.takerFeeTicks,
};

/**
 * The accountLimits payload the Standard tier reports.
 */
const STANDARD_LIMITS = {
  code: 200,
  userTier: 'std',
  userTierName: 'standard',
  currentMakerFeeTick: 0,
  currentTakerFeeTick: 0,
};

/**
 * The account row carrying integrator approval rows.
 *
 * @param integrators - Approval rows to report.
 * @returns The mocked response payload.
 */
const accountWithApproval = (
  integrators: unknown[],
): { code: number; accounts: Record<string, unknown>[] } => ({
  code: 200,
  accounts: [
    {
      ...ACCOUNT,
      index: ACCOUNT_INDEX,
      ...(integrators.length === 0 ? {} : { approvedIntegrators: integrators }),
    },
  ],
});

const OUR_APPROVAL = {
  accountIndex: COLLECTOR_INDEX,
  name: 'MetaMask',
  maxPerpsTakerFee: CAP_TICKS,
  maxPerpsMakerFee: CAP_TICKS,
  maxSpotTakerFee: 0,
  maxSpotMakerFee: 0,
  approvalExpiry: APPROVAL_EXPIRY,
};

/**
 * Yield one macrotask so detached provider work progresses.
 *
 * @returns Resolves after one macrotask round.
 */
/**
 * Build a provider whose integrator-fee gates are all satisfied: a
 * collector is configured, the account is on the MetaMask Base tier and
 * has approved it.
 *
 * @param options - Provider overrides (e.g. probe options for the native
 * strategy sites).
 * @returns The provider bundle and its collaborators.
 */
const buildFeeProvider = (
  options: Parameters<typeof buildProvider>[0] = {},
): BuiltProvider => {
  const built = buildProvider({
    integratorAccountIndex: COLLECTOR_INDEX,
    lighterEnabled: true,
    registeredKey: '9c'.repeat(40),
    ...options,
  });
  built.clientInstance.getAccountLimits.mockResolvedValue(METAMASK_LIMITS);
  built.clientInstance.getAccountByIndex.mockResolvedValue(
    accountWithApproval([OUR_APPROVAL]),
  );
  return built;
};

/**
 * Populate the tier and approval state the signing sites read, without
 * running the detached approval flow.
 *
 * @param built - Provider bundle under test.
 */
const populateFeeState = async (built: BuiltProvider): Promise<void> => {
  await built.provider.getOrders();
  await built.provider.getAccountState();
};

/**
 * Set the unified fee resolution the trading service would set around a
 * write.
 *
 * @param built - Provider bundle under test.
 * @param discountBips - Discount off the default fee, when one applies.
 */
const setFeeResolution = (
  built: BuiltProvider,
  discountBips?: number,
): void => {
  built.provider.setUserFeeResolution({
    feeBips: 10,
    discountBips,
    source: discountBips === undefined ? 'default' : 'rewards',
    subscription: { eligible: false, reason: 'no-source' },
  });
};

/**
 * Wait until the predicate holds, bounded across macrotask rounds.
 *
 * @param predicate - Completion check polled between rounds.
 */
const waitFor = async (predicate: () => boolean): Promise<void> => {
  for (let index = 0; index < 200; index += 1) {
    if (predicate()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  throw new Error('condition not met within the wait budget');
};

/**
 * The create-order calls the bridge saw.
 *
 * @param built - Provider bundle under test.
 * @returns The create-order wire calls.
 */
const createCalls = (
  built: BuiltProvider,
): { function: string; params: unknown[] }[] =>
  built.calls.filter((call) => call.function === '_signCreateOrder');

/**
 * The trailing integrator args of one signing call.
 *
 * @param call - The signing call.
 * @returns The three trailing args, or null when none were appended.
 */
const integratorArgs = (
  call: { function: string; params: unknown[] } | undefined,
): number[] | null => {
  if (call === undefined) {
    return null;
  }
  const params: unknown[] = call.params;
  let baseLength: number;
  if (call.function === '_signModifyOrder') {
    baseLength = 7;
  } else if (call.function === '_signCreateGroupedOrders') {
    baseLength = 4 + Number(params[2]) * 10;
  } else {
    baseLength = 12;
  }
  if (params.length === baseLength) {
    return null;
  }
  return params.slice(-3).map(Number);
};

/**
 * The params of one signing call, failing loudly when it is absent.
 *
 * @param call - The signing call.
 * @returns The call's params.
 */
const paramsOf = (call: { params: unknown[] } | undefined): unknown[] => {
  if (call === undefined) {
    throw new Error('expected a signing call');
  }
  return call.params;
};

/**
 * Record one accepted create transaction as a venue order row, the way the
 * real venue books an accepted submission.
 *
 * @param params - Collector state the mock venue appends to.
 * @param params.accepted - The live rows the venue reports.
 * @param params.calls - The signing calls the bridge saw.
 * @param txInfo - The submitted transaction payload.
 */
const recordAcceptedCreate = (params: {
  accepted: LighterApiOrder[];
  calls: { function: string; params: unknown[] }[];
  txInfo: string;
}): void => {
  const wire = JSON.parse(params.txInfo) as { ClientOrderIndex?: number };
  const call = [...params.calls]
    .reverse()
    .find(
      (item) =>
        item.function === '_signCreateOrder' &&
        Number(item.params[2]) === wire.ClientOrderIndex,
    );
  if (call === undefined) {
    return;
  }
  const wireParams = paramsOf(call);
  params.accepted.push({
    orderIndex: 800 + params.accepted.length,
    clientOrderIndex: Number(wireParams[2]),
    marketIndex: Number(wireParams[1]),
    ownerAccountIndex: ACCOUNT_INDEX,
    initialBaseAmount: String(Number(wireParams[3]) / 100000),
    remainingBaseAmount: String(Number(wireParams[3]) / 100000),
    filledBaseAmount: '0',
    price: String(Number(wireParams[4]) / 10),
    isAsk: Number(wireParams[5]) === 1,
    type: 'limit',
    timeInForce: 'good-till-time',
    reduceOnly: Number(wireParams[8]),
    status: 'open',
    orderExpiry: 0,
    timestamp: Date.now(),
  });
};

/**
 * The venue row for one chase child the bridge already signed, so the
 * chase service can observe and reprice its own children. Unknown ids are
 * simply absent, the way an unlanded child is.
 *
 * @param params - The state the lookup reads.
 * @param params.calls - The bridge's signing calls.
 * @param params.ids - Client order ids requested by the service.
 * @returns The mocked response payload.
 */
const chaseChildLookup = (params: {
  calls: { function: string; params: unknown[] }[];
  ids: string[];
}): { code: number; orders: Record<string, unknown>[] } => {
  const creates = params.calls.filter(
    (call) => call.function === '_signCreateOrder',
  );
  const create = creates.find(
    (call) => String(call.params[2]) === params.ids[0],
  );
  if (create === undefined) {
    return { code: 200, orders: [] };
  }
  const index = creates.indexOf(create);
  const orderId = String(9001 + index);
  const canceled = params.calls.some(
    (call) =>
      call.function === '_signCancelOrder' &&
      String(call.params[2]) === orderId,
  );
  return {
    code: 200,
    orders: [
      {
        orderIndex: Number(orderId),
        orderId,
        clientOrderIndex: Number(params.ids[0]),
        clientOrderId: params.ids[0],
        marketIndex: 1,
        ownerAccountIndex: ACCOUNT_INDEX,
        initialBaseAmount: '0.0002',
        remainingBaseAmount: '0.0002',
        filledBaseAmount: '0',
        filledQuoteAmount: '0',
        price: String(Number(create.params[4]) / 10),
        isAsk: false,
        type: 'limit',
        timeInForce: 'post-only',
        reduceOnly: 0,
        status: canceled ? 'canceled' : 'open',
        orderExpiry: 9999999999999,
        timestamp: 1,
        nonce: 2075941,
      },
    ],
  };
};

/**
 * Wire a mock venue that books accepted creates, so flows that confirm
 * acceptance by reading the venue see their own children.
 *
 * @param built - Provider bundle under test.
 */
const wireAcceptingVenue = (built: BuiltProvider): void => {
  const accepted: LighterApiOrder[] = [];
  built.clientInstance.sendTx.mockImplementation(
    async (kind: number, txInfo: string) => {
      if (kind === LIGHTER_TX_TYPE_CREATE_ORDER) {
        recordAcceptedCreate({ accepted, calls: built.calls, txInfo });
      }
      return { code: 200, txHash: '0xsent' };
    },
  );
  built.clientInstance.getActiveOrders.mockImplementation(async () => ({
    code: 200,
    orders: [...accepted],
  }));
  built.clientInstance.getInactiveOrders.mockImplementation(async () => ({
    code: 200,
    orders: [],
  }));
  built.clientInstance.getOrdersByClientIds.mockImplementation(
    async (_account: number, _token: string, ids: string[]) => ({
      code: 200,
      orders: accepted.filter((row) =>
        ids.map(String).includes(String(row.clientOrderIndex)),
      ),
    }),
  );
};

describe('LighterProvider integrator fee', () => {
  finishPendingTimersAfterEach();

  describe('wire args at every signing site', () => {
    it('plain placement signs the collector and the resolved ticks', async () => {
      const built = buildFeeProvider();
      await populateFeeState(built);
      setFeeResolution(built);
      const result = await built.provider.placeOrder({
        symbol: 'BTC',
        isBuy: true,
        orderType: 'limit',
        size: '0.001',
        price: '90000',
        leverage: 1,
      });
      expect(result.success).toBe(true);
      const call = createCalls(built).at(-1);
      expect(integratorArgs(call)).toStrictEqual([
        COLLECTOR_INDEX,
        CAP_TICKS,
        CAP_TICKS,
      ]);
      expect(Number(paramsOf(call)[11])).toBeGreaterThan(0);
    });

    it('attached grouped placement signs the collector on the grouped tx', async () => {
      const built = buildFeeProvider();
      await populateFeeState(built);
      setFeeResolution(built);
      const result = await built.provider.placeOrder({
        symbol: 'BTC',
        isBuy: true,
        orderType: 'limit',
        size: '0.001',
        price: '90000',
        leverage: 1,
        takeProfitPrice: '110000',
        stopLossPrice: '80000',
      });
      expect(result.success).toBe(true);
      const grouped = built.calls.filter(
        (call) => call.function === '_signCreateGroupedOrders',
      );
      expect(grouped).toHaveLength(1);
      expect(integratorArgs(grouped[0])).toStrictEqual([
        COLLECTOR_INDEX,
        CAP_TICKS,
        CAP_TICKS,
      ]);
    });

    it('scale ladder rungs sign the collector', async () => {
      const built = buildFeeProvider();
      // A venue that records accepted creates, so the ladder's acceptance
      // visibility sees its own rungs.
      wireAcceptingVenue(built);
      await populateFeeState(built);
      setFeeResolution(built);
      const result = await built.provider.placeOrder({
        symbol: 'BTC',
        isBuy: true,
        orderType: 'scale',
        size: '0.002',
        leverage: 1,
        scaleMinPrice: '80000',
        scaleMaxPrice: '90000',
        scaleNumOrders: 2,
      });
      expect(result.success).toBe(true);
      const rungs = createCalls(built);
      expect(rungs.length).toBeGreaterThanOrEqual(2);
      for (const rung of rungs) {
        expect(integratorArgs(rung)).toStrictEqual([
          COLLECTOR_INDEX,
          CAP_TICKS,
          CAP_TICKS,
        ]);
      }
    });

    it('batch close signs the collector on every close', async () => {
      const built = buildFeeProvider();
      await populateFeeState(built);
      setFeeResolution(built);
      const result = await built.provider.closePositions({
        symbols: ['BTC'],
      });
      expect(result.results[0]?.success).toBe(true);
      const closes = createCalls(built);
      expect(closes.length).toBeGreaterThanOrEqual(1);
      for (const close of closes) {
        expect(integratorArgs(close)).toStrictEqual([
          COLLECTOR_INDEX,
          CAP_TICKS,
          CAP_TICKS,
        ]);
      }
    });

    it('position TP/SL replacement signs the collector', async () => {
      const built = buildFeeProvider();
      setupTriggerVenue(built.clientInstance, built.bridge);
      await populateFeeState(built);
      setFeeResolution(built);
      const result = await built.provider.updatePositionTPSL({
        symbol: 'BTC',
        stopLossPrice: '90000',
      });
      expect(result.error).toBeUndefined();
      const creates = createCalls(built);
      expect(creates).toHaveLength(1);
      expect(integratorArgs(creates[0])).toStrictEqual([
        COLLECTOR_INDEX,
        CAP_TICKS,
        CAP_TICKS,
      ]);
    });

    it('native edit re-signs the recorded attribution of the original order', async () => {
      const built = buildFeeProvider();
      await populateFeeState(built);
      setFeeResolution(built);
      const placed = await built.provider.placeOrder({
        symbol: 'BTC',
        isBuy: true,
        orderType: 'limit',
        size: '0.001',
        price: '90000',
        leverage: 1,
      });
      expect(placed.success).toBe(true);
      const placementArgs = integratorArgs(createCalls(built).at(-1));
      expect(placementArgs).toStrictEqual([
        COLLECTOR_INDEX,
        CAP_TICKS,
        CAP_TICKS,
      ]);
      const clientId = Number(paramsOf(createCalls(built).at(-1))[2]);
      let row: LighterEditableOrder = {
        orderIndex: '555',
        orderId: '555',
        clientOrderIndex: clientId,
        marketIndex: 1,
        ownerAccountIndex: ACCOUNT_INDEX,
        initialBaseAmount: '0.001',
        remainingBaseAmount: '0.001',
        filledBaseAmount: '0',
        price: '90000',
        isAsk: false,
        type: 'limit',
        timeInForce: 'good-till-time',
        reduceOnly: 0,
        status: 'open',
        orderExpiry: 0,
        timestamp: 1,
      };
      built.clientInstance.getEditableOrders.mockImplementation(async () => ({
        code: 200,
        orders: [row],
      }));
      built.clientInstance.sendTx.mockImplementation(async () => {
        row = { ...row, price: '91000' };
        return { code: 200 };
      });
      built.clientInstance.getTx.mockImplementation(async (hash: string) => {
        const modify = built.calls.find(
          (call) => call.function === '_signModifyOrder',
        );
        return {
          code: 200,
          hash,
          accountIndex: ACCOUNT_INDEX,
          apiKeyIndex: 7,
          nonce: Number(paramsOf(modify)[6]),
          status: 2,
        };
      });
      vi.useFakeTimers();
      try {
        const pending = built.provider.editOrder({
          orderId: '555',
          newOrder: {
            symbol: 'BTC',
            orderType: 'limit',
            price: '91000',
            size: '0.001',
            isBuy: true,
          },
        });
        await vi.advanceTimersByTimeAsync(3000);
        const edited = await pending;
        expect(edited.success).toBe(true);
        const modify = built.calls.find(
          (call) => call.function === '_signModifyOrder',
        );
        expect(integratorArgs(modify)).toStrictEqual(placementArgs);
      } finally {
        vi.useRealTimers();
      }
    });

    it('a native edit of an order placed without a record re-signs the current fee on a MetaMask tier', async () => {
      // The order predates any fee configuration (or another client placed
      // it): the venue refuses an integrator-less edit on a MetaMask tier
      // with 62012, so the edit carries the fee the account's CURRENT
      // resolution signs — within the approval and caps — instead of
      // inventing nothing.
      const built = buildFeeProvider();
      await populateFeeState(built);
      setFeeResolution(built);
      let row: LighterEditableOrder = {
        orderIndex: '555',
        orderId: '555',
        clientOrderIndex: 999,
        marketIndex: 1,
        ownerAccountIndex: ACCOUNT_INDEX,
        initialBaseAmount: '0.001',
        remainingBaseAmount: '0.001',
        filledBaseAmount: '0',
        price: '90000',
        isAsk: false,
        type: 'limit',
        timeInForce: 'good-till-time',
        reduceOnly: 0,
        status: 'open',
        orderExpiry: 0,
        timestamp: 1,
      };
      built.clientInstance.getEditableOrders.mockImplementation(async () => ({
        code: 200,
        orders: [row],
      }));
      built.clientInstance.sendTx.mockImplementation(async () => {
        row = { ...row, price: '91000' };
        return { code: 200 };
      });
      built.clientInstance.getTx.mockImplementation(async (hash: string) => {
        const modify = built.calls.find(
          (call) => call.function === '_signModifyOrder',
        );
        return {
          code: 200,
          hash,
          accountIndex: ACCOUNT_INDEX,
          apiKeyIndex: 7,
          nonce: Number(paramsOf(modify)[6]),
          status: 2,
        };
      });
      vi.useFakeTimers();
      try {
        const pending = built.provider.editOrder({
          orderId: '555',
          newOrder: {
            symbol: 'BTC',
            orderType: 'limit',
            price: '91000',
            size: '0.001',
            isBuy: true,
          },
        });
        await vi.advanceTimersByTimeAsync(3000);
        const edited = await pending;
        expect(edited.success).toBe(true);
        const modify = built.calls.find(
          (call) => call.function === '_signModifyOrder',
        );
        expect(integratorArgs(modify)).toStrictEqual([
          COLLECTOR_INDEX,
          LIGHTER_INTEGRATOR_DEFAULT_FEE_TICKS,
          LIGHTER_INTEGRATOR_DEFAULT_FEE_TICKS,
        ]);
      } finally {
        vi.useRealTimers();
      }
    });

    it('chase probe children sign the collector', async () => {
      vi.useFakeTimers();
      const built = buildFeeProvider({ chaseTestnetProbe: true });
      // The Chase probe trades only at confirmed 1x with a flat position.
      built.clientInstance.getAccountByIndex.mockResolvedValue({
        code: 200,
        accounts: [
          {
            ...ACCOUNT,
            index: ACCOUNT_INDEX,
            positions: [
              {
                ...ACCOUNT.positions[0],
                position: '0',
                positionValue: '0',
                initialMarginFraction: '100',
              },
            ],
            approvedIntegrators: [OUR_APPROVAL],
          },
        ],
      });
      await populateFeeState(built);
      setFeeResolution(built);
      built.clientInstance.getActiveOrders.mockResolvedValue({
        code: 200,
        orders: [],
      });
      built.clientInstance.getTrades.mockResolvedValue({
        code: 200,
        trades: [],
      });
      built.clientInstance.getOrderBookDetails.mockResolvedValue({
        code: 200,
        orderBookDetails: [
          {
            ...BTC_MARKET,
            lastTradePrice: 90000,
            defaultInitialMarginFraction: 100,
            minInitialMarginFraction: 100,
            maintenanceMarginFraction: 50,
          },
        ],
      });
      try {
        const result = await built.provider.placeOrder({
          symbol: 'BTC',
          isBuy: true,
          orderType: 'chase',
          size: '0.0002',
          leverage: 1,
          chaseIntervalMs: 1000,
          chaseMaxDurationMs: 60000,
          chaseMaxRepricings: 1,
          chaseMaxDistanceBps: 100,
        });
        expect(result.success).toBe(true);
        const creates = createCalls(built);
        expect(creates.length).toBeGreaterThanOrEqual(1);
        for (const create of creates) {
          expect(integratorArgs(create)).toStrictEqual([
            COLLECTOR_INDEX,
            CAP_TICKS,
            CAP_TICKS,
          ]);
        }
      } finally {
        await built.provider.disconnect();
        vi.useRealTimers();
      }
    });

    it('chase repricings keep the fee captured at placement, not a later resolution', async () => {
      vi.useFakeTimers();
      const built = buildFeeProvider({ chaseTestnetProbe: true });
      // The Chase probe trades only at confirmed 1x with a flat position.
      built.clientInstance.getAccountByIndex.mockResolvedValue({
        code: 200,
        accounts: [
          {
            ...ACCOUNT,
            index: ACCOUNT_INDEX,
            positions: [
              {
                ...ACCOUNT.positions[0],
                position: '0',
                positionValue: '0',
                initialMarginFraction: '100',
              },
            ],
            approvedIntegrators: [OUR_APPROVAL],
          },
        ],
      });
      await populateFeeState(built);
      setFeeResolution(built, 9500);
      built.clientInstance.getActiveOrders.mockResolvedValue({
        code: 200,
        orders: [],
      });
      built.clientInstance.getTrades.mockResolvedValue({
        code: 200,
        trades: [],
      });
      built.clientInstance.getOrderBookDetails.mockResolvedValue({
        code: 200,
        orderBookDetails: [
          {
            ...BTC_MARKET,
            lastTradePrice: 90000,
            defaultInitialMarginFraction: 100,
            minInitialMarginFraction: 100,
            maintenanceMarginFraction: 50,
          },
        ],
      });
      // The venue records the chase's own children so the service can
      // observe and reprice them.
      built.clientInstance.getOrdersByClientIds.mockImplementation(
        async (_account: number, _token: string, ids: string[]) =>
          chaseChildLookup({ calls: built.calls, ids }),
      );
      try {
        const result = await built.provider.placeOrder({
          symbol: 'BTC',
          isBuy: true,
          orderType: 'chase',
          size: '0.0002',
          leverage: 1,
          chaseIntervalMs: 1000,
          chaseMaxDurationMs: 60000,
          chaseMaxRepricings: 1,
          chaseMaxDistanceBps: 100,
        });
        expect(result.success).toBe(true);
        const firstArgs = integratorArgs(createCalls(built).at(-1));
        expect(firstArgs).toStrictEqual([
          COLLECTOR_INDEX,
          LIGHTER_INTEGRATOR_FEE_FLOORS.metamask_base.takerFeeTicks,
          LIGHTER_INTEGRATOR_MIN_MM_TIER_FEE_TICKS,
        ]);
        // The placement's resolution window is gone by the time a
        // repricing signs, and an unrelated concurrent order's resolution
        // must not leak into it either.
        built.provider.setUserFeeResolution(undefined);
        built.clientInstance.getOrderBookOrders.mockResolvedValue({
          code: 200,
          totalBids: 1,
          totalAsks: 1,
          bids: [
            {
              orderIndex: 10,
              orderId: '10',
              ownerAccountIndex: 99,
              initialBaseAmount: '1',
              remainingBaseAmount: '1',
              price: '99999.9',
              orderExpiry: 0,
              transactionTime: 1,
            },
          ],
          asks: [
            {
              orderIndex: 11,
              orderId: '11',
              ownerAccountIndex: 99,
              initialBaseAmount: '1',
              remainingBaseAmount: '1',
              price: '100001',
              orderExpiry: 0,
              transactionTime: 1,
            },
          ],
        });
        await vi.advanceTimersByTimeAsync(1000);
        const creates = createCalls(built);
        expect(creates).toHaveLength(2);
        // The repriced child carries the SAME fee the original was priced
        // at, captured while the placement's resolution was open.
        expect(integratorArgs(creates[1])).toStrictEqual(firstArgs);
      } finally {
        await built.provider.disconnect();
        vi.useRealTimers();
      }
    });
  });

  describe('no-fee cases', () => {
    it('charges nothing on a Standard tier', async () => {
      const built = buildFeeProvider();
      built.clientInstance.getAccountLimits.mockResolvedValue(STANDARD_LIMITS);
      await populateFeeState(built);
      setFeeResolution(built);
      await built.provider.placeOrder({
        symbol: 'BTC',
        isBuy: true,
        orderType: 'limit',
        size: '0.001',
        price: '90000',
        leverage: 1,
      });
      expect(integratorArgs(createCalls(built).at(-1))).toBeNull();
    });

    it('charges nothing without a configured collector', async () => {
      const built = buildProvider({
        lighterEnabled: true,
        registeredKey: '9c'.repeat(40),
      });
      await populateFeeState(built);
      setFeeResolution(built);
      await built.provider.placeOrder({
        symbol: 'BTC',
        isBuy: true,
        orderType: 'limit',
        size: '0.001',
        price: '90000',
        leverage: 1,
      });
      expect(createCalls(built)).toHaveLength(1);
      expect(integratorArgs(createCalls(built)[0])).toBeNull();
    });

    it('fails a MetaMask-tier order locally when the approval expired', async () => {
      // On a MetaMask tier there is no fee-free fallback: the venue refuses
      // an integrator-less order (62012), so an expired approval fails the
      // order before signing, with the approval code.
      const built = buildFeeProvider();
      built.clientInstance.getAccountByIndex.mockResolvedValue(
        accountWithApproval([
          { ...OUR_APPROVAL, approvalExpiry: Date.now() - 1000 },
        ]),
      );
      await populateFeeState(built);
      setFeeResolution(built);
      const result = await built.provider.placeOrder({
        symbol: 'BTC',
        isBuy: true,
        orderType: 'limit',
        size: '0.001',
        price: '90000',
        leverage: 1,
      });
      expect(result.success).toBe(false);
      expect(result.errorCode).toBe(
        PERPS_ERROR_CODES.INTEGRATOR_APPROVAL_REQUIRED,
      );
      expect(result.error).toContain('the integrator approval has expired');
      expect(createCalls(built)).toHaveLength(0);
      expect(built.clientInstance.sendTx).not.toHaveBeenCalled();
    });

    it('charges nothing when the account IS the collector', async () => {
      const built = buildFeeProvider({
        configuredAccountIndex: COLLECTOR_INDEX,
      });
      // The bound account is the collector itself; the venue reports its
      // own row so the session binds normally.
      built.clientInstance.getAccountByIndex.mockResolvedValue({
        code: 200,
        accounts: [{ ...ACCOUNT, index: COLLECTOR_INDEX }],
      });
      built.clientInstance.getAccountsByL1Address.mockResolvedValue({
        code: 200,
        l1Address: ACCOUNT.l1Address,
        subAccounts: [
          {
            accountType: 0,
            index: COLLECTOR_INDEX,
            l1Address: ACCOUNT.l1Address,
          },
        ],
      });
      await populateFeeState(built);
      setFeeResolution(built);
      await built.provider.placeOrder({
        symbol: 'BTC',
        isBuy: true,
        orderType: 'limit',
        size: '0.001',
        price: '90000',
        leverage: 1,
      });
      expect(integratorArgs(createCalls(built).at(-1))).toBeNull();
    });

    it('charges nothing when the tier is Standard and the approval state is unknown', async () => {
      const built = buildFeeProvider();
      // Sign without ever reading the approval state: no account read has
      // run in this session, and the Standard tier carries no fee anyway —
      // an unconfirmed tier must not gain one on a guess.
      built.clientInstance.getAccountLimits.mockResolvedValue(STANDARD_LIMITS);
      await built.provider.getOrders();
      setFeeResolution(built);
      await built.provider.placeOrder({
        symbol: 'BTC',
        isBuy: true,
        orderType: 'limit',
        size: '0.001',
        price: '90000',
        leverage: 1,
      });
      expect(integratorArgs(createCalls(built).at(-1))).toBeNull();
    });
  });

  describe('floor and cap clamping', () => {
    it('raises a discounted fee to the tier floor', async () => {
      const built = buildFeeProvider();
      await populateFeeState(built);
      // A deep discount prices below the MetaMask Base taker floor
      // (Premium taker 280 minus tier taker 50 = 230 ticks = 2.3 bps) and
      // below the maker side's venue minimum, so both sides carry their
      // floors: the venue refuses an attributed order below 1 bp per side
      // on the MetaMask tiers.
      setFeeResolution(built, 9500);
      const result = await built.provider.placeOrder({
        symbol: 'BTC',
        isBuy: true,
        orderType: 'limit',
        size: '0.001',
        price: '90000',
        leverage: 1,
      });
      expect(result.success).toBe(true);
      expect(integratorArgs(createCalls(built).at(-1))).toStrictEqual([
        COLLECTOR_INDEX,
        LIGHTER_INTEGRATOR_FEE_FLOORS.metamask_base.takerFeeTicks,
        LIGHTER_INTEGRATOR_MIN_MM_TIER_FEE_TICKS,
      ]);
    });

    it('caps at the approved maximum', async () => {
      const built = buildFeeProvider();
      built.clientInstance.getAccountByIndex.mockResolvedValue(
        accountWithApproval([
          {
            ...OUR_APPROVAL,
            maxPerpsTakerFee: 500,
            maxPerpsMakerFee: 500,
          },
        ]),
      );
      await populateFeeState(built);
      setFeeResolution(built);
      const result = await built.provider.placeOrder({
        symbol: 'BTC',
        isBuy: true,
        orderType: 'limit',
        size: '0.001',
        price: '90000',
        leverage: 1,
      });
      expect(result.success).toBe(true);
      expect(integratorArgs(createCalls(built).at(-1))).toStrictEqual([
        COLLECTOR_INDEX,
        500,
        500,
      ]);
    });

    it('fails an order when the platform cap is below the venue minimum', async () => {
      const built = buildFeeProvider();
      // The testnet cap is 10 ticks (0.1 bp): the venue's 1 bp per-side
      // minimum on the MetaMask tiers cannot be met under it, so the order
      // fails with the reason instead of signing an integrator-less order
      // the venue would reject with 62012.
      built.clientInstance.getSystemConfig.mockResolvedValue({
        code: 200,
        maxIntegratorPerpsTakerFee: 10,
        maxIntegratorPerpsMakerFee: 10,
        maxIntegratorSpotTakerFee: 10000,
        maxIntegratorSpotMakerFee: 10000,
      });
      await populateFeeState(built);
      setFeeResolution(built);
      const result = await built.provider.placeOrder({
        symbol: 'BTC',
        isBuy: true,
        orderType: 'limit',
        size: '0.001',
        price: '90000',
        leverage: 1,
      });
      expect(result.success).toBe(false);
      expect(result.error).toContain(
        'MetaMask tier order requires integrator attribution',
      );
      expect(createCalls(built)).toHaveLength(0);
    });

    it('derives the floors from the Premium fee minus the tier fee, raised to the venue minimum', () => {
      expect(LIGHTER_PREMIUM_TAKER_FEE_TICKS).toBe(280);
      expect(LIGHTER_PREMIUM_MAKER_FEE_TICKS).toBe(40);
      expect(LIGHTER_METAMASK_TIER_FEES.metamask_base).toStrictEqual({
        makerFeeTicks: 50,
        takerFeeTicks: 50,
      });
      expect(LIGHTER_METAMASK_TIER_FEES.metamask_vip).toStrictEqual({
        makerFeeTicks: 30,
        takerFeeTicks: 30,
      });
      // The venue refuses an attributed order below 1 bp per side on the
      // MetaMask tiers, so every floor carries at least that minimum — the
      // Base maker derivation (Premium 40 minus tier 50) is negative and
      // the VIP maker derivation is 10 ticks, and both rise to it.
      expect(LIGHTER_FEE_TICKS_PER_BIP).toBe(100);
      expect(LIGHTER_INTEGRATOR_MIN_MM_TIER_FEE_TICKS).toBe(
        LIGHTER_FEE_TICKS_PER_BIP,
      );
      expect(LIGHTER_INTEGRATOR_FEE_FLOORS.metamask_base).toStrictEqual({
        makerFeeTicks: 100,
        takerFeeTicks: 230,
      });
      expect(LIGHTER_INTEGRATOR_FEE_FLOORS.metamask_vip).toStrictEqual({
        makerFeeTicks: 100,
        takerFeeTicks: 250,
      });
      expect(LIGHTER_FEE_TICK_SCALE).toBe(1_000_000);
    });
  });

  describe('venue minimum integrator fee', () => {
    it('fails an order when an approval cap sits below the venue minimum', async () => {
      // The venue refuses an attributed order below 1 bp per side on the
      // MetaMask tiers, and an approval whose maker maximum is under it
      // cannot size a valid maker fee: the order fails here with the
      // reason instead of signing an integrator-less order the venue
      // would reject with 62012.
      const built = buildFeeProvider();
      built.clientInstance.getAccountByIndex.mockResolvedValue(
        accountWithApproval([{ ...OUR_APPROVAL, maxPerpsMakerFee: 50 }]),
      );
      await populateFeeState(built);
      setFeeResolution(built);
      const result = await built.provider.placeOrder({
        symbol: 'BTC',
        isBuy: true,
        orderType: 'market',
        size: '0.001',
        leverage: 1,
      });
      expect(result.success).toBe(false);
      expect(result.error).toContain(
        'MetaMask tier order requires integrator attribution',
      );
      expect(result.error).toContain('below the venue minimum');
      expect(result.errorCode).toBe(PERPS_ERROR_CODES.INTEGRATOR_FEE_REJECTED);
      expect(createCalls(built)).toHaveLength(0);
    });

    it('fails a cold-session tier order clearly instead of sending it integrator-less', async () => {
      // The reported incident: a MetaMask-tier account whose approval was
      // not yet confirmed in memory signed an integrator-less order and
      // the venue refused it with 62012. The placement warms the fee state
      // first, and an approval the account read does not confirm fails the
      // order here, with the reason — never an integrator-less order.
      const built = buildFeeProvider();
      built.clientInstance.getAccountByIndex.mockResolvedValue(
        accountWithApproval([]),
      );
      const result = await built.provider.placeOrder({
        symbol: 'BTC',
        isBuy: true,
        orderType: 'market',
        size: '0.001',
        leverage: 1,
      });
      expect(result.success).toBe(false);
      expect(result.error).toContain(
        'MetaMask tier order requires integrator attribution',
      );
      expect(result.error).toContain('not confirmed');
      expect(result.errorCode).toBe(
        PERPS_ERROR_CODES.INTEGRATOR_APPROVAL_REQUIRED,
      );
      // No order was signed, and none reached the venue.
      expect(createCalls(built)).toHaveLength(0);
    });

    it('maps a full approved-integrator list to the slots code before signing', async () => {
      const built = buildFeeProvider();
      built.clientInstance.getAccountByIndex.mockResolvedValue(
        accountWithApproval(
          [1, 2, 3, 4].map((index) => ({
            ...OUR_APPROVAL,
            accountIndex: 700000 + index,
            name: `Other${index}`,
          })),
        ),
      );
      const result = await built.provider.placeOrder({
        symbol: 'BTC',
        isBuy: true,
        orderType: 'market',
        size: '0.001',
        leverage: 1,
      });
      expect(result.success).toBe(false);
      expect(result.errorCode).toBe(
        PERPS_ERROR_CODES.INTEGRATOR_APPROVAL_SLOTS_FULL,
      );
      expect(createCalls(built)).toHaveLength(0);
    });

    it('warms the fee state at placement so a confirmed approval signs the fee', async () => {
      // No populateFeeState and no pre-trade preparation: the placement's
      // own pre-warm reads the tier and the account's approvals, and the
      // confirmed approval lets the order sign attributed at once — the
      // incident's failing shape, fixed.
      const built = buildFeeProvider();
      const result = await built.provider.placeOrder({
        symbol: 'BTC',
        isBuy: true,
        orderType: 'market',
        size: '0.001',
        leverage: 1,
      });
      expect(result.success).toBe(true);
      expect(integratorArgs(createCalls(built).at(-1))).toStrictEqual([
        COLLECTOR_INDEX,
        LIGHTER_INTEGRATOR_DEFAULT_FEE_TICKS,
        LIGHTER_INTEGRATOR_DEFAULT_FEE_TICKS,
      ]);
    });

    it('quotes no fee when a cap sits below the venue minimum', async () => {
      // The signing path refuses the fee when a cap is under the venue's
      // 1 bp per-side minimum, so the quote refuses it exactly there
      // instead of promising one the order would not carry.
      const built = buildFeeProvider();
      built.clientInstance.getAccountByIndex.mockResolvedValue(
        accountWithApproval([{ ...OUR_APPROVAL, maxPerpsMakerFee: 50 }]),
      );
      await populateFeeState(built);
      setFeeResolution(built);
      const quote = await built.provider.calculateFees({
        orderType: 'market',
        symbol: 'BTC',
        amount: '1000',
      });
      expect(quote.chargesMetamaskBuilderFee).toBe(false);
      expect(quote.metamaskFeeRate).toBe(0);
      expect(quote.metamaskFeeFloorRate).toBeUndefined();
      expect(quote.metamaskFeeCapRate).toBeUndefined();
    });

    it('an edit of an order recorded below the venue minimum re-signs the current fee', async () => {
      // A placement recorded under the floors this client signed with
      // before the venue's minimum can carry a maker fee of zero, and the
      // venue refuses an integrator-less edit on a MetaMask tier (62012):
      // the edit re-signs the fee the account's CURRENT resolution signs
      // — within the approval and caps — instead of the stale record.
      const infrastructure = createMockInfrastructure();
      const built = buildFeeProvider({ platformDependencies: infrastructure });
      await populateFeeState(built);
      setFeeResolution(built);
      await infrastructure.diskCache.setItem(
        `lighterIntegratorFee:testnet:${ACCOUNT_INDEX}`,
        JSON.stringify({
          version: 1,
          orders: [
            {
              clientOrderIndex: '999',
              integratorAccountIndex: COLLECTOR_INDEX,
              takerFeeTicks:
                LIGHTER_INTEGRATOR_FEE_FLOORS.metamask_base.takerFeeTicks,
              makerFeeTicks: 0,
            },
          ],
        }),
      );
      let row: LighterEditableOrder = {
        orderIndex: '555',
        orderId: '555',
        clientOrderIndex: 999,
        marketIndex: 1,
        ownerAccountIndex: ACCOUNT_INDEX,
        initialBaseAmount: '0.001',
        remainingBaseAmount: '0.001',
        filledBaseAmount: '0',
        price: '90000',
        isAsk: false,
        type: 'limit',
        timeInForce: 'good-till-time',
        reduceOnly: 0,
        status: 'open',
        orderExpiry: 0,
        timestamp: 1,
      };
      built.clientInstance.getEditableOrders.mockImplementation(async () => ({
        code: 200,
        orders: [row],
      }));
      built.clientInstance.sendTx.mockImplementation(async () => {
        row = { ...row, price: '91000' };
        return { code: 200 };
      });
      built.clientInstance.getTx.mockImplementation(async (hash: string) => {
        const modify = built.calls.find(
          (call) => call.function === '_signModifyOrder',
        );
        return {
          code: 200,
          hash,
          accountIndex: ACCOUNT_INDEX,
          apiKeyIndex: 7,
          nonce: Number(paramsOf(modify)[6]),
          status: 2,
        };
      });
      vi.useFakeTimers();
      try {
        const pending = built.provider.editOrder({
          orderId: '555',
          newOrder: {
            symbol: 'BTC',
            orderType: 'limit',
            price: '91000',
            size: '0.001',
            isBuy: true,
          },
        });
        await vi.advanceTimersByTimeAsync(3000);
        const edited = await pending;
        expect(edited.success).toBe(true);
        const modify = built.calls.find(
          (call) => call.function === '_signModifyOrder',
        );
        expect(integratorArgs(modify)).toStrictEqual([
          COLLECTOR_INDEX,
          LIGHTER_INTEGRATOR_DEFAULT_FEE_TICKS,
          LIGHTER_INTEGRATOR_DEFAULT_FEE_TICKS,
        ]);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('fee quote matches the signed fee', () => {
    it('quotes the fee the order signs, floor and cap included', async () => {
      const built = buildFeeProvider();
      await populateFeeState(built);
      setFeeResolution(built, 9500);
      const quote = await built.provider.calculateFees({
        orderType: 'market',
        symbol: 'BTC',
        amount: '1000',
      });
      expect(quote.chargesMetamaskBuilderFee).toBe(true);
      expect(quote.metamaskFeeRate).toBe(CAP_TICKS / LIGHTER_FEE_TICK_SCALE);
      expect(quote.metamaskFeeFloorRate).toBe(
        LIGHTER_INTEGRATOR_FEE_FLOORS.metamask_base.takerFeeTicks /
          LIGHTER_FEE_TICK_SCALE,
      );
      expect(quote.metamaskFeeCapRate).toBe(CAP_TICKS / LIGHTER_FEE_TICK_SCALE);
      const result = await built.provider.placeOrder({
        symbol: 'BTC',
        isBuy: true,
        orderType: 'market',
        size: '0.001',
        leverage: 1,
      });
      expect(result.success).toBe(true);
      // The quote's floor is the fee the order signed under the same
      // discount; the maker side rises to the venue's per-side minimum
      // because the discount would take it below it.
      expect(integratorArgs(createCalls(built).at(-1))).toStrictEqual([
        COLLECTOR_INDEX,
        LIGHTER_INTEGRATOR_FEE_FLOORS.metamask_base.takerFeeTicks,
        LIGHTER_INTEGRATOR_MIN_MM_TIER_FEE_TICKS,
      ]);
    });

    it('quotes no fee when the gate fails', async () => {
      const built = buildFeeProvider();
      // The account is on the Standard tier, so no fee may be attached.
      built.clientInstance.getAccountLimits.mockResolvedValue(STANDARD_LIMITS);
      await populateFeeState(built);
      setFeeResolution(built);
      const quote = await built.provider.calculateFees({
        orderType: 'market',
        symbol: 'BTC',
        amount: '1000',
      });
      expect(quote.chargesMetamaskBuilderFee).toBe(false);
      expect(quote.metamaskFeeRate).toBe(0);
      expect(quote.metamaskFeeFloorRate).toBeUndefined();
      expect(quote.metamaskFeeCapRate).toBeUndefined();
    });
  });

  describe('approval flow', () => {
    it('approves via the L1 flow when the account has not approved yet', async () => {
      const built = buildFeeProvider();
      built.clientInstance.getAccountByIndex.mockResolvedValue(
        accountWithApproval([]),
      );
      const ready = await built.provider.prepareTradingWallet();
      expect(ready.ready).toBe(true);
      // Flush every pending timer: the kick's zero-delay hop and every
      // poll inside the detached approval flow.
      await vi.runAllTimersAsync();
      const prepared = built.calls.find(
        (call) => call.function === '_getApproveIntegratorTransaction',
      );
      expect(prepared).toBeDefined();
      const preparedParams = prepared?.params as unknown[];
      expect(preparedParams?.[3]).toBe(COLLECTOR_INDEX);
      expect(preparedParams?.[4]).toBe(CAP_TICKS);
      expect(preparedParams?.[5]).toBe(CAP_TICKS);
      // Perps only: the spot maximums stay zero.
      expect(preparedParams?.[6]).toBe(0);
      expect(preparedParams?.[7]).toBe(0);
      expect(Number(preparedParams?.[8])).toBeGreaterThan(
        Date.now() + LIGHTER_INTEGRATOR_APPROVAL_EXPIRY_MS / 2,
      );
      const submitted = built.clientInstance.sendTx.mock.calls.find(
        ([txType]) => txType === LIGHTER_TX_TYPE_APPROVE_INTEGRATOR,
      );
      expect(submitted).toBeDefined();
    });

    it('does not sign when the account already approved the collector', async () => {
      const built = buildFeeProvider();
      // Deterministic state: the account read records the approval.
      await populateFeeState(built);
      const ready = await built.provider.prepareTradingWallet();
      expect(ready.ready).toBe(true);
      // Flush every pending timer so the detached kick settles.
      await vi.runAllTimersAsync();
      expect(
        built.calls.some(
          (call) => call.function === '_getApproveIntegratorTransaction',
        ),
      ).toBe(false);
      const approvedQuote = await built.provider.calculateFees({
        orderType: 'market',
        symbol: 'BTC',
        amount: '1000',
      });
      expect(approvedQuote.chargesMetamaskBuilderFee).toBe(true);
    });

    it('does not re-prompt a declined signature when a kick was remembered', async () => {
      // The tier move and the pre-trade session both kick the approval, so
      // a kick can arrive while a run is parked on its signature request;
      // the latch remembers it. A declined signature must not start the
      // remembered attempt: the user just said no, and the decline stays
      // retryable on the next kick instead. Fake timers drive every queued
      // kick to completion, so the assertion checks the settled work, not
      // elapsed time.
      vi.useFakeTimers();
      const built = buildFeeProvider();
      built.clientInstance.getAccountByIndex.mockResolvedValue(
        accountWithApproval([]),
      );
      let declineSignature: (() => void) | undefined;
      const signatureGate = new Promise<void>((resolve) => {
        declineSignature = resolve;
      });
      built.signPersonalMessageMock.mockImplementationOnce(() =>
        signatureGate.then(() => {
          throw new Error('user rejected the request');
        }),
      );
      const firstPreparation = built.provider.prepareTradingWallet();
      await vi.runAllTimersAsync();
      expect(await firstPreparation).toMatchObject({ ready: true });
      // The detached kick started the approval run, which parks on the
      // signature request.
      expect(built.signPersonalMessageMock).toHaveBeenCalledTimes(1);
      // A second kick arrives while the run is parked: the latch
      // remembers it.
      const secondPreparation = built.provider.prepareTradingWallet();
      await vi.runAllTimersAsync();
      await secondPreparation;
      declineSignature?.();
      // Settle the decline and every queued kick.
      await vi.runAllTimersAsync();
      // A decline re-prompts nothing: no remembered attempt, no second
      // signature request.
      expect(built.signPersonalMessageMock).toHaveBeenCalledTimes(1);
      expect(
        built.calls.filter(
          (call) => call.function === '_getApproveIntegratorTransaction',
        ),
      ).toHaveLength(1);

      // The decline stays retryable: the next pre-trade kick prompts
      // again.
      const thirdPreparation = built.provider.prepareTradingWallet();
      await vi.runAllTimersAsync();
      await thirdPreparation;
      expect(built.signPersonalMessageMock).toHaveBeenCalledTimes(2);
    });

    it('never holds a cancel behind a pending approval signature', async () => {
      // The approval's personal_sign waits on the user for as long as the
      // prompt stays open, so it must not sit inside the account's venue
      // write lock: a real cancel goes out while the prompt is pending.
      const infrastructure = createMockInfrastructure();
      const built = buildFeeProvider({ platformDependencies: infrastructure });
      built.clientInstance.getAccountByIndex.mockResolvedValue(
        accountWithApproval([]),
      );
      let releaseSignature: (() => void) | undefined;
      const signatureGate = new Promise<void>((resolve) => {
        releaseSignature = resolve;
      });
      built.signPersonalMessageMock.mockImplementationOnce(() =>
        signatureGate.then(() => `0x${'cd'.repeat(65)}`),
      );
      await built.provider.prepareTradingWallet();
      await waitFor(() => built.signPersonalMessageMock.mock.calls.length > 0);

      // The prompt is still open: the cancel completes regardless.
      const cancelled = await built.provider.cancelOrder({
        symbol: 'BTC',
        orderId: '555',
        orderType: 'limit',
      });
      expect(cancelled).toMatchObject({ success: true });
      expect(
        built.clientInstance.sendTx.mock.calls.filter(
          ([txType]) => txType === LIGHTER_TX_TYPE_CANCEL_ORDER,
        ),
      ).toHaveLength(1);

      // The user signs AFTER the cancel used the nonce the approval was
      // prepared with: the signed approval is superseded, nothing is
      // dispatched, and nothing is reported as a failure.
      releaseSignature?.();
      await waitFor(() =>
        (
          infrastructure.debugLogger.log as ReturnType<typeof vi.fn>
        ).mock.calls.some(([message]) =>
          String(message).includes('superseded'),
        ),
      );
      expect(
        built.calls.some((call) => call.function === '_signApproveIntegrator'),
      ).toBe(false);
      expect(
        built.clientInstance.sendTx.mock.calls.some(
          ([txType]) => txType === LIGHTER_TX_TYPE_APPROVE_INTEGRATOR,
        ),
      ).toBe(false);
      expect(getLoggerErrorMock(infrastructure)).not.toHaveBeenCalled();
    });

    it('never starts an approval from a venue refusal', async () => {
      // Refusal recovery invalidates the cached fee state only: the
      // approval's L1 signature must come from an explicit setup, never
      // from an order's failure path such as a rejected close.
      vi.useFakeTimers();
      const built = buildFeeProvider();
      await populateFeeState(built);
      setFeeResolution(built);
      let accountReadsAtRefusal = 0;
      built.clientInstance.sendTx.mockImplementationOnce(async () => {
        // From the refusal on, the account no longer reports the approval:
        // an approval kick would now prompt.
        built.clientInstance.getAccountByIndex.mockResolvedValue(
          accountWithApproval([]),
        );
        accountReadsAtRefusal =
          built.clientInstance.getAccountByIndex.mock.calls.length;
        throw new LighterApiError(
          'account tier requires orders to carry its integrator with at least the minimum fees',
          62012,
        );
      });
      const pending = built.provider.closePosition({ symbol: 'BTC' });
      await vi.runAllTimersAsync();
      const result = await pending;
      expect(result.success).toBe(false);
      expect(result.errorCode).toBe(PERPS_ERROR_CODES.INTEGRATOR_FEE_REJECTED);
      await vi.runAllTimersAsync();
      // No approval run started: it would have read the account's
      // approvals first, then asked for the signature.
      expect(built.clientInstance.getAccountByIndex.mock.calls).toHaveLength(
        accountReadsAtRefusal,
      );
      expect(built.signPersonalMessageMock).not.toHaveBeenCalled();
      expect(
        built.calls.some(
          (call) => call.function === '_getApproveIntegratorTransaction',
        ),
      ).toBe(false);
    });

    it('keeps the refusal while the approved-integrator slots stay full', async () => {
      const built = buildFeeProvider();
      const otherIntegrators = [1, 2, 3, 4].map((index) => ({
        ...OUR_APPROVAL,
        accountIndex: 700000 + index,
        name: `Other${index}`,
      }));
      built.clientInstance.getAccountByIndex.mockResolvedValue(
        accountWithApproval(otherIntegrators),
      );
      await populateFeeState(built);
      await built.provider.prepareTradingWallet();
      await vi.runAllTimersAsync();
      expect(
        built.calls.some(
          (call) => call.function === '_getApproveIntegratorTransaction',
        ),
      ).toBe(false);
      const quote = await built.provider.calculateFees({
        orderType: 'market',
        symbol: 'BTC',
        amount: '1000',
      });
      expect(quote.chargesMetamaskBuilderFee).toBe(false);
      await built.provider.placeOrder({
        symbol: 'BTC',
        isBuy: true,
        orderType: 'limit',
        size: '0.001',
        price: '90000',
        leverage: 1,
      });
      expect(
        built.calls.some(
          (call) => call.function === '_getApproveIntegratorTransaction',
        ),
      ).toBe(false);
    });

    it('stays silent on a declined signature and retries later', async () => {
      const infrastructure = createMockInfrastructure();
      const built = buildFeeProvider({ platformDependencies: infrastructure });
      built.clientInstance.getAccountByIndex.mockResolvedValue(
        accountWithApproval([]),
      );
      built.signPersonalMessageMock.mockRejectedValueOnce(
        new Error('User rejected the request'),
      );
      const loggerError = getLoggerErrorMock(infrastructure);
      await populateFeeState(built);
      await built.provider.prepareTradingWallet();
      await vi.runAllTimersAsync();
      expect(
        loggerError.mock.calls.some(([error]) =>
          String(error).includes('integrator'),
        ),
      ).toBe(false);
      // A decline is retryable, not a refusal: the next kick signs again.
      await built.provider.prepareTradingWallet();
      await vi.runAllTimersAsync();
      expect(
        built.calls.some((call) => call.function === '_signApproveIntegrator'),
      ).toBe(true);
    });

    it('reports failures to the error logger like the tier move does', async () => {
      const infrastructure = createMockInfrastructure();
      const built = buildFeeProvider({ platformDependencies: infrastructure });
      built.clientInstance.getAccountByIndex.mockResolvedValue(
        accountWithApproval([]),
      );
      built.signPersonalMessageMock.mockRejectedValueOnce(
        new Error('transport failure'),
      );
      const loggerError = getLoggerErrorMock(infrastructure);
      await populateFeeState(built);
      await built.provider.prepareTradingWallet();
      await vi.runAllTimersAsync();
      const logged = loggerError.mock.calls.at(-1);
      expect(logged).toBeDefined();
      expect(JSON.stringify(logged?.[1])).toContain('integrator_approval');
      // The signature never reaches any log.
      expect(JSON.stringify(logged)).not.toContain('0xcdcd');
    });

    it('does not approve for the collector account itself', async () => {
      const built = buildFeeProvider({
        configuredAccountIndex: COLLECTOR_INDEX,
      });
      // The bound account is the collector itself; the venue reports its
      // own row so the session binds normally.
      built.clientInstance.getAccountByIndex.mockResolvedValue({
        code: 200,
        accounts: [{ ...ACCOUNT, index: COLLECTOR_INDEX }],
      });
      built.clientInstance.getAccountsByL1Address.mockResolvedValue({
        code: 200,
        l1Address: ACCOUNT.l1Address,
        subAccounts: [
          {
            accountType: 0,
            index: COLLECTOR_INDEX,
            l1Address: ACCOUNT.l1Address,
          },
        ],
      });
      await populateFeeState(built);
      await built.provider.prepareTradingWallet();
      await vi.runAllTimersAsync();
      // The flow refused before its own account read: no new read, no sign.
      expect(built.clientInstance.getAccountByIndex.mock.calls).toHaveLength(2);
      expect(
        built.calls.some(
          (call) => call.function === '_getApproveIntegratorTransaction',
        ),
      ).toBe(false);
    });
  });

  describe('venue refusals on fee-bearing orders', () => {
    it('surfaces the structured code and clears the stale state', async () => {
      const built = buildFeeProvider();
      await populateFeeState(built);
      setFeeResolution(built);
      built.clientInstance.sendTx.mockRejectedValueOnce(
        new LighterApiError(
          'integrator fees cannot be charged to Standard accounts; upgrade or set integrator fees to zero',
          21520,
        ),
      );
      const result = await built.provider.placeOrder({
        symbol: 'BTC',
        isBuy: true,
        orderType: 'limit',
        size: '0.001',
        price: '90000',
        leverage: 1,
      });
      expect(result.success).toBe(false);
      expect(result.errorCode).toBe(PERPS_ERROR_CODES.INTEGRATOR_FEE_REJECTED);
      // The stale tier snapshot is gone: the next order prices nothing
      // until a fresh read re-approves the tier.
      const quote = await built.provider.calculateFees({
        orderType: 'market',
        symbol: 'BTC',
      });
      expect(quote.chargesMetamaskBuilderFee).toBe(false);
    });

    it('maps an expired-approval refusal to its own code', async () => {
      const built = buildFeeProvider();
      await populateFeeState(built);
      setFeeResolution(built);
      built.clientInstance.sendTx.mockRejectedValueOnce(
        new LighterApiError(
          'integrator not approved by this account or approval expired; send ApproveIntegrator first',
          21149,
        ),
      );
      const result = await built.provider.placeOrder({
        symbol: 'BTC',
        isBuy: true,
        orderType: 'limit',
        size: '0.001',
        price: '90000',
        leverage: 1,
      });
      expect(result.success).toBe(false);
      expect(result.errorCode).toBe(
        PERPS_ERROR_CODES.INTEGRATOR_APPROVAL_REQUIRED,
      );
    });
  });

  describe('placement record retention', () => {
    it('keeps only the newest orders in the record', async () => {
      const infrastructure = createMockInfrastructure();
      const built = buildFeeProvider({ platformDependencies: infrastructure });
      await populateFeeState(built);
      setFeeResolution(built);
      const clientIds: string[] = [];
      for (let i = 0; i < LIGHTER_INTEGRATOR_FEE_RECORD_LIMIT + 4; i += 1) {
        const result = await built.provider.placeOrder({
          symbol: 'BTC',
          isBuy: true,
          orderType: 'limit',
          size: '0.001',
          price: '90000',
          leverage: 1,
        });
        expect(result.success).toBe(true);
        const clientId = createCalls(built).at(-1)?.params[2];
        clientIds.push(String(clientId));
      }
      const raw = await infrastructure.diskCache.getItem(
        `lighterIntegratorFee:testnet:${ACCOUNT_INDEX}`,
      );
      expect(raw).not.toBeNull();
      // Entries are stored as an ordered list: a keyed map would order
      // integer-like client ids numerically and evict the wrong orders.
      const doc = JSON.parse(raw as string) as {
        orders: { clientOrderIndex: string }[];
      };
      const ids = doc.orders.map((entry) => entry.clientOrderIndex);
      expect(ids).toHaveLength(LIGHTER_INTEGRATOR_FEE_RECORD_LIMIT);
      // The newest orders survive; the oldest were evicted.
      for (const id of clientIds.slice(-LIGHTER_INTEGRATOR_FEE_RECORD_LIMIT)) {
        expect(ids).toContain(id);
      }
      expect(ids).not.toContain(clientIds[0]);
    });

    it('raises a fully waived maker fee to the venue minimum and keeps the record', async () => {
      const infrastructure = createMockInfrastructure();
      const built = buildFeeProvider({ platformDependencies: infrastructure });
      await populateFeeState(built);
      // A full waiver resolves to zero ticks; the venue refuses an
      // attributed order below its 1 bp per-side minimum on the MetaMask
      // tiers, so both sides carry their floors instead — and the edit
      // must still re-sign the attribution the order carried.
      built.provider.setUserFeeResolution({
        feeBips: 0,
        discountBips: 10000,
        source: 'subscription',
        subscription: { eligible: true, reason: 'eligible' },
        subscriptionWaiverKind: 'full',
      });
      const result = await built.provider.placeOrder({
        symbol: 'BTC',
        isBuy: true,
        orderType: 'limit',
        size: '0.001',
        price: '90000',
        leverage: 1,
      });
      expect(result.success).toBe(true);
      expect(integratorArgs(createCalls(built).at(-1))).toStrictEqual([
        COLLECTOR_INDEX,
        LIGHTER_INTEGRATOR_FEE_FLOORS.metamask_base.takerFeeTicks,
        LIGHTER_INTEGRATOR_MIN_MM_TIER_FEE_TICKS,
      ]);
      const raw = await infrastructure.diskCache.getItem(
        `lighterIntegratorFee:testnet:${ACCOUNT_INDEX}`,
      );
      const doc = JSON.parse(raw as string) as {
        orders: { clientOrderIndex: string; makerFeeTicks: number }[];
      };
      expect(doc.orders).toHaveLength(1);
      expect(doc.orders[0]?.makerFeeTicks).toBe(
        LIGHTER_INTEGRATOR_MIN_MM_TIER_FEE_TICKS,
      );
    });
  });

  describe('venue refusals across every signing site', () => {
    it('batch close refusals invalidate the stale fee state', async () => {
      const built = buildFeeProvider();
      await populateFeeState(built);
      setFeeResolution(built);
      built.clientInstance.sendTxBatch.mockRejectedValueOnce(
        new LighterApiError(
          'integrator fees cannot be charged to Standard accounts; upgrade or set integrator fees to zero',
          21520,
        ),
      );
      const result = await built.provider.closePositions({
        symbols: ['BTC'],
      });
      // The batch's ambiguity protocol still owns the outcome.
      expect(result.results[0]?.success).toBe(false);
      // But the stale tier snapshot is gone: the next order prices nothing.
      const quote = await built.provider.calculateFees({
        orderType: 'market',
        symbol: 'BTC',
      });
      expect(quote.chargesMetamaskBuilderFee).toBe(false);
    });

    it('a tier-attribution refusal surfaces the structured code and clears the stale state', async () => {
      // 62012: the venue refuses an order from a MetaMask-tier account
      // that does not carry its integrator with the minimum fees. The
      // refusal is an integrator condition, so the cached tier and
      // approval state are invalidated and the next order re-prices.
      const built = buildFeeProvider();
      await populateFeeState(built);
      setFeeResolution(built);
      built.clientInstance.sendTx.mockRejectedValueOnce(
        new LighterApiError(
          'account tier requires orders to carry its integrator with at least the minimum fees',
          62012,
        ),
      );
      const result = await built.provider.placeOrder({
        symbol: 'BTC',
        isBuy: true,
        orderType: 'market',
        size: '0.001',
        leverage: 1,
      });
      expect(result.success).toBe(false);
      expect(result.errorCode).toBe(PERPS_ERROR_CODES.INTEGRATOR_FEE_REJECTED);
      const quote = await built.provider.calculateFees({
        orderType: 'market',
        symbol: 'BTC',
      });
      expect(quote.chargesMetamaskBuilderFee).toBe(false);
    });

    it.each([
      [
        'an approval cap below the venue minimum',
        [{ ...OUR_APPROVAL, maxPerpsMakerFee: 50 }],
        PERPS_ERROR_CODES.INTEGRATOR_FEE_REJECTED,
      ],
      [
        'an unconfirmed approval',
        [],
        PERPS_ERROR_CODES.INTEGRATOR_APPROVAL_REQUIRED,
      ],
    ])(
      'refuses a fixed-size TP/SL replacement before cancelling the old protection on %s',
      async (_label, integrators, errorCode) => {
        // A fixed-size partial replacement cancels the old protection
        // FIRST. On a MetaMask tier an attribution that cannot resolve is
        // knowable before that cancel, so the update is refused while the
        // old protection is still in place.
        const built = buildFeeProvider();
        const venue = setupTriggerVenue(built.clientInstance, built.bridge);
        const prior = venue.seedTrigger('stop-loss', '90000');
        built.clientInstance.getAccountByIndex.mockResolvedValue(
          accountWithApproval(integrators),
        );
        setFeeResolution(built);
        const result = await built.provider.updatePositionTPSL({
          symbol: 'BTC',
          stopLossPrice: '85000',
          stopLossSize: '0.03',
        });
        expect(result.success).toBe(false);
        expect(result.errorCode).toBe(errorCode);
        expect(
          built.calls.some((call) => call.function === '_signCancelOrder'),
        ).toBe(false);
        expect(built.clientInstance.sendTx).not.toHaveBeenCalled();
        expect(venue.rawTriggers.map((row) => row.orderIndex)).toStrictEqual([
          prior,
        ]);
      },
    );

    it('position TP/SL refusals surface the structured code and clear the stale state', async () => {
      const built = buildFeeProvider();
      setupTriggerVenue(built.clientInstance, built.bridge);
      await populateFeeState(built);
      setFeeResolution(built);
      built.clientInstance.sendTx.mockRejectedValueOnce(
        new LighterApiError(
          'integrator not approved by this account or approval expired; send ApproveIntegrator first',
          21149,
        ),
      );
      const result = await built.provider.updatePositionTPSL({
        symbol: 'BTC',
        stopLossPrice: '90000',
      });
      expect(result.success).toBe(false);
      expect(result.errorCode).toBe(
        PERPS_ERROR_CODES.INTEGRATOR_APPROVAL_REQUIRED,
      );
      const quote = await built.provider.calculateFees({
        orderType: 'market',
        symbol: 'BTC',
      });
      expect(quote.chargesMetamaskBuilderFee).toBe(false);
    });
  });
});
