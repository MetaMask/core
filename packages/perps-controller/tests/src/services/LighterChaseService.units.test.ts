import { describe, expect, it, vi } from 'vitest';

import {
  LighterChaseService,
  toLighterChaseOrder,
} from '../../../src/services/LighterChaseService.js';
import type {
  LighterChaseChild,
  LighterChaseIntent,
  LighterChaseIo,
  LighterChaseRecord,
} from '../../../src/services/LighterChaseService.js';
import { reconcileLighterChaseChild } from '../../../src/utils/lighterChase.js';
import type { LighterChaseChildObservation } from '../../../src/utils/lighterChase.js';

// Vary policy in this isolated module to prove conversion units are independent.
vi.mock('../../../src/constants/lighterConfig', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../../src/constants/lighterConfig.js')
  >()),
  LIGHTER_CHASE_MAX_DISTANCE_BPS: 5000,
}));

type UnitFixture = {
  intent: LighterChaseIntent;
  io: LighterChaseIo;
  service: LighterChaseService;
  setQuote: (value: string) => void;
  advance: () => void;
};
function fixture(isBuy: boolean): UnitFixture {
  const intent: LighterChaseIntent = {
    owner: {
      wallet: '0xabc',
      network: 'testnet',
      accountIndex: 28,
      apiKeyIndex: 7,
    },
    handle: 'lighter-chase:123',
    symbol: 'BTC',
    marketId: 1,
    isBuy,
    reduceOnly: false,
    originalSize: '0.019',
    arrivalPrice: '1000',
    sizeDecimals: 3,
    priceDecimals: 1,
    startedAt: 100000,
    intervalMs: 1000,
    maxDurationMs: 10000,
    maxRepricings: 3,
    maxDistanceBps: 10,
    maxNotional: '20',
    minBaseAmount: '0.001',
    minQuoteAmount: '1',
  };
  const disk = new Map<string, string>();
  const observed = new Map<string, LighterChaseChildObservation>();
  let now = intent.startedAt;
  let quote = intent.arrivalPrice;
  let id = 123;
  const readObservation = (clientId: string): LighterChaseChildObservation => {
    const row = observed.get(clientId);
    if (!row) {
      throw new Error('Missing owned child observation');
    }
    return { ...row };
  };
  const io: LighterChaseIo = {
    assertCurrent: () => undefined,
    now: () => now,
    allocateClientId: () => {
      id += 1;
      return String(id);
    },
    quote: async () => quote,
    place: vi.fn<LighterChaseIo['place']>(async (child, hooks) => {
      await hooks.signed({
        nonce: id,
        txHash: 'aabbccdd',
        expiresAt: now + 10000,
      });
      await hooks.beforeDispatch();
      observed.set(child.clientOrderId, {
        orderId: `9${child.clientOrderId}`,
        terminal: false,
        filledSize: '0',
        filledNotional: '0',
        remainingSize: child.size,
      });
    }),
    cancel: vi.fn<LighterChaseIo['cancel']>(async (child, hooks) => {
      id += 1;
      await hooks.signed({
        nonce: id,
        txHash: 'eeffccdd',
        expiresAt: now + 10000,
      });
      await hooks.beforeDispatch();
      observed.set(child.clientOrderId, {
        ...readObservation(child.clientOrderId),
        terminal: true,
      });
    }),
    observe: async (child) => readObservation(child.clientOrderId),
  };
  const service = new LighterChaseService({
    storage: {
      getItem: async (key): Promise<string | null> => disk.get(key) ?? null,
      setItem: async (key, value): Promise<void> => {
        disk.set(key, value);
      },
    },
  });
  return {
    intent,
    io,
    service,
    setQuote: (value: string): void => {
      quote = value;
    },
    advance: (): void => {
      now += 1000;
    },
  };
}

describe('Lighter Chase basis-point units with a different policy ceiling', () => {
  const adverseMoves = [
    { isBuy: true, price: '1002' },
    { isBuy: false, price: '998' },
  ];

  it.each(adverseMoves)(
    'projects an adverse 0.2 percent move as 20 bps for buy=$isBuy',
    ({ isBuy, price }) => {
      const env = fixture(isBuy);
      const record: LighterChaseRecord = {
        intent: env.intent,
        status: 'active',
        repricings: 0,
        lastTickAt: env.intent.startedAt,
        executedSize: '0',
        executedNotional: '0',
        children: [
          {
            clientOrderId: '123',
            size: env.intent.originalSize,
            price,
            quotedAt: env.intent.startedAt,
            placement: {
              phase: 'acknowledged',
              nonce: 1,
              txHash: 'aa',
              expiresAt: 99999,
            },
            cancellations: [],
            observation: {
              orderId: '9123',
              terminal: false,
              filledSize: '0',
              filledNotional: '0',
              remainingSize: env.intent.originalSize,
            },
          },
        ],
      };

      const result = toLighterChaseOrder(record);

      expect(result.distanceChasedBps).toBe(20);
      expect(result.restingPrice).toBe(price);
      expect(result.restingOrderId).toBe('9123');
    },
  );
  it.each(adverseMoves)(
    'rejects a 20 bps initial quote beyond a 10 bps distance for buy=$isBuy',
    async ({ isBuy, price }) => {
      const env = fixture(isBuy);
      env.setQuote(price);

      const record = await env.service.start(env.intent, env.io);

      expect(record.status).toBe('failed');
      expect(record.error).toContain('maximum distance');
      expect(env.io.place).not.toHaveBeenCalled();
    },
  );
  it.each(adverseMoves)(
    'terminates before replacement at 20 bps with a 10 bps distance for buy=$isBuy',
    async ({ isBuy, price }) => {
      const env = fixture(isBuy);
      await env.service.start(env.intent, env.io);
      env.setQuote(price);
      env.advance();

      const record = await env.service.tick(
        env.intent.owner,
        env.intent.handle,
        env.io,
      );

      expect(record).toMatchObject({
        status: 'canceled',
        stopReason: 'max_distance_reached',
      });
      expect(env.io.place).toHaveBeenCalledTimes(1);
      expect(env.io.cancel).toHaveBeenCalledTimes(1);
    },
  );
});

/**
 * @param intent - Chase intent that owns the child.
 * @param child - Signed child associated with the venue row.
 * @param status - Venue status for the unfilled child.
 * @returns The observation produced by the real reconciler.
 */
function observeUnfilledChild(
  intent: LighterChaseIntent,
  child: LighterChaseChild,
  status: string,
): LighterChaseChildObservation {
  return reconcileLighterChaseChild(
    intent,
    { ...child, nonce: child.placement.nonce },
    {
      orderIndex: Number(`9${child.clientOrderId}`),
      orderId: `9${child.clientOrderId}`,
      clientOrderIndex: Number(child.clientOrderId),
      clientOrderId: child.clientOrderId,
      ownerAccountIndex: intent.owner.accountIndex,
      marketIndex: intent.marketId,
      initialBaseAmount: child.size,
      remainingBaseAmount: child.size,
      filledBaseAmount: '0',
      filledQuoteAmount: '0',
      price: child.price,
      isAsk: !intent.isBuy,
      type: 'limit',
      timeInForce: 'post-only',
      reduceOnly: Number(intent.reduceOnly),
      status,
      orderExpiry: 0,
      timestamp: child.quotedAt,
      nonce: 1,
    },
    [],
  );
}

/**
 * @param intent - Intent for the test record.
 * @param children - Children in placement order.
 * @returns A zero-fill record for testing snapshot projection.
 */
function unfilledRecord(
  intent: LighterChaseIntent,
  children: LighterChaseChild[],
): LighterChaseRecord {
  return {
    intent,
    children,
    status: 'active',
    repricings: Math.max(0, children.length - 1),
    lastTickAt: children.at(-1)?.quotedAt ?? intent.startedAt,
    executedSize: '0',
    executedNotional: '0',
  };
}

describe('toLighterChaseOrder resting-price contract', () => {
  const { intent } = fixture(true);
  const child: LighterChaseChild = {
    clientOrderId: '127',
    size: intent.originalSize,
    price: '1000.7',
    quotedAt: intent.startedAt,
    placement: {
      phase: 'acknowledged',
      nonce: 5,
      txHash: 'aabbccdd',
      expiresAt: intent.startedAt + 10000,
    },
    cancellations: [],
  };

  it.each([
    { label: 'no child', children: [] },
    { label: 'an unobserved child', children: [child] },
    ...['pending', 'canceled-post-only', 'canceled-margin-not-allowed'].map(
      (status) => ({
        label: status,
        children: [
          {
            ...child,
            observation: observeUnfilledChild(intent, child, status),
          },
        ],
      }),
    ),
  ])('omits both fields for $label', ({ children }) => {
    const order = toLighterChaseOrder(unfilledRecord(intent, children));

    expect(order).not.toHaveProperty('restingPrice');
    expect(order).not.toHaveProperty('distanceChasedBps');
  });

  it.each([
    { status: 'open', restingOrderId: '9127' },
    { status: 'in-progress', restingOrderId: '9127' },
    { status: 'canceled', restingOrderId: null },
    { status: 'canceled-expired', restingOrderId: null },
  ])('keeps the chased price for $status', ({ status, restingOrderId }) => {
    const observation = observeUnfilledChild(intent, child, status);
    const order = toLighterChaseOrder(
      unfilledRecord(intent, [{ ...child, observation }]),
    );

    expect(order).toMatchObject({
      restingPrice: child.price,
      distanceChasedBps: 7,
      restingOrderId,
    });
  });

  const replacement: LighterChaseChild = {
    ...child,
    clientOrderId: '128',
    price: '1000.9',
    quotedAt: child.quotedAt + intent.intervalMs,
    placement: { ...child.placement, nonce: 6, txHash: 'eeffccdd' },
  };

  it.each<{ label: string; nextChild: LighterChaseChild }>([
    {
      label: 'a prepared replacement',
      nextChild: { ...replacement, placement: { phase: 'prepared' } },
    },
    {
      label: 'an unsent replacement',
      nextChild: {
        ...replacement,
        placement: { ...replacement.placement, phase: 'failed', unsent: true },
      },
    },
    {
      label: 'a post-only refusal',
      nextChild: {
        ...replacement,
        observation: observeUnfilledChild(
          intent,
          replacement,
          'canceled-post-only',
        ),
      },
    },
  ])('keeps the last rested price with $label', ({ nextChild }) => {
    const order = toLighterChaseOrder(
      unfilledRecord(intent, [
        {
          ...child,
          observation: observeUnfilledChild(intent, child, 'canceled'),
        },
        nextChild,
      ]),
    );

    expect(order).toMatchObject({
      restingPrice: child.price,
      distanceChasedBps: 7,
      restingOrderId: null,
    });
  });

  it.each([
    {
      terminal: false,
      filledSize: '0',
      filledNotional: '0',
      remainingSize: child.size,
      expected: child.price,
    },
    {
      terminal: true,
      filledSize: '0.019',
      filledNotional: '19.0133',
      remainingSize: '0',
      expected: child.price,
    },
    {
      terminal: true,
      filledSize: '0',
      filledNotional: '0',
      remainingSize: child.size,
      expected: undefined,
    },
  ])(
    'projects legacy evidence with terminal=$terminal and filledSize=$filledSize',
    ({ expected, ...evidence }) => {
      const record = unfilledRecord(intent, [
        { ...child, observation: { orderId: '9127', ...evidence } },
      ]);
      record.executedSize = evidence.filledSize;
      record.executedNotional = evidence.filledNotional;

      expect(toLighterChaseOrder(record).restingPrice).toBe(expected);
    },
  );

  it('retains persisted rest evidence when a later terminal status supplies no new evidence', async () => {
    const env = fixture(true);
    vi.spyOn(env.io, 'observe')
      .mockImplementationOnce(async (current) =>
        observeUnfilledChild(env.intent, current, 'open'),
      )
      .mockImplementation(async (current) =>
        observeUnfilledChild(env.intent, current, 'canceled-self-trade'),
      );
    env.setQuote('1000.7');
    await env.service.start(env.intent, env.io);
    await env.service.stop(
      env.intent.owner,
      env.intent.handle,
      env.io,
      'canceled',
    );
    const [record] = await env.service.list(env.intent.owner, env.io);

    expect(toLighterChaseOrder(record)).toMatchObject({
      restingPrice: '1000.7',
      distanceChasedBps: 7,
      restingOrderId: null,
    });
  });
});
