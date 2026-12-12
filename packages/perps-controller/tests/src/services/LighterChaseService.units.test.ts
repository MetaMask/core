import { describe, expect, it, vi } from 'vitest';

import {
  LighterChaseService,
  toLighterChaseOrder,
} from '../../../src/services/LighterChaseService.js';
import type {
  LighterChaseIntent,
  LighterChaseIo,
  LighterChaseRecord,
} from '../../../src/services/LighterChaseService.js';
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
  it.each([
    { isBuy: true, price: '1002' },
    { isBuy: false, price: '998' },
  ])(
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
  describe('toLighterChaseOrder resting-price contract', () => {
    it('omits restingPrice and distanceChasedBps when the chase has never rested (no children)', () => {
      const env = fixture(true);
      const record: LighterChaseRecord = {
        intent: env.intent,
        status: 'termination_pending',
        repricings: 0,
        lastTickAt: env.intent.startedAt,
        executedSize: '0',
        executedNotional: '0',
        children: [],
        stopReason: 'failed',
        error: 'Lighter Chase placement failed before any child',
      };

      const result = toLighterChaseOrder(record);

      expect(result.restingPrice).toBeUndefined();
      expect(result.distanceChasedBps).toBeUndefined();
      expect(result.restingOrderId).toBeNull();
    });

    it('omits restingPrice and distanceChasedBps when a child exists but has not been observed yet', () => {
      const env = fixture(true);
      const record: LighterChaseRecord = {
        intent: env.intent,
        status: 'active',
        repricings: 0,
        lastTickAt: env.intent.startedAt,
        executedSize: '0',
        executedNotional: '0',
        children: [
          {
            clientOrderId: '124',
            size: env.intent.originalSize,
            price: '1000',
            quotedAt: env.intent.startedAt,
            placement: {
              phase: 'acknowledged',
              nonce: 2,
              txHash: 'bb',
              expiresAt: 99999,
            },
            cancellations: [],
            // No observation — submitted but venue has not confirmed
          },
        ],
      };

      const result = toLighterChaseOrder(record);

      expect(result.restingPrice).toBeUndefined();
      expect(result.distanceChasedBps).toBeUndefined();
      expect(result.restingOrderId).toBeNull();
    });

    it('includes restingPrice and distanceChasedBps when a child is currently resting (non-terminal observation)', () => {
      const env = fixture(true);
      const record: LighterChaseRecord = {
        intent: env.intent,
        status: 'active',
        repricings: 0,
        lastTickAt: env.intent.startedAt,
        executedSize: '0',
        executedNotional: '0',
        children: [
          {
            clientOrderId: '125',
            size: env.intent.originalSize,
            price: '1003',
            quotedAt: env.intent.startedAt,
            placement: {
              phase: 'acknowledged',
              nonce: 3,
              txHash: 'cc',
              expiresAt: 99999,
            },
            cancellations: [],
            observation: {
              orderId: '9125',
              terminal: false,
              filledSize: '0',
              filledNotional: '0',
              remainingSize: env.intent.originalSize,
            },
          },
        ],
      };

      const result = toLighterChaseOrder(record);

      expect(result.restingPrice).toBe('1003');
      expect(result.distanceChasedBps).toBe(30);
      expect(result.restingOrderId).toBe('9125');
    });

    it('preserves restingPrice from the last observed child when a previously rested child becomes terminal (fill/cancel)', () => {
      const env = fixture(true);
      const record: LighterChaseRecord = {
        intent: env.intent,
        status: 'filled',
        repricings: 1,
        lastTickAt: env.intent.startedAt + 2000,
        executedSize: '0.019',
        executedNotional: '19',
        stopReason: 'filled',
        // First child rested (non-terminal), second child is the terminal one
        children: [
          {
            clientOrderId: '126',
            size: '0.019',
            price: '1005',
            quotedAt: env.intent.startedAt,
            placement: {
              phase: 'acknowledged',
              nonce: 4,
              txHash: 'dd',
              expiresAt: 99999,
            },
            cancellations: [
              {
                phase: 'acknowledged',
                nonce: 5,
                txHash: 'de',
                expiresAt: 99999,
                acknowledged: true,
              },
            ],
            observation: {
              orderId: '9126',
              terminal: true,
              filledSize: '0.01',
              filledNotional: '10.05',
              remainingSize: '0.009',
            },
          },
          {
            clientOrderId: '128',
            size: '0.009',
            price: '1001',
            quotedAt: env.intent.startedAt + 1000,
            placement: {
              phase: 'acknowledged',
              nonce: 6,
              txHash: 'df',
              expiresAt: 99999,
            },
            cancellations: [],
            observation: {
              orderId: '9128',
              terminal: true,
              filledSize: '0.009',
              filledNotional: '9.09',
              remainingSize: '0',
            },
          },
        ],
      };

      const result = toLighterChaseOrder(record);

      // Previously rested — keep last chased price from the last observed child
      expect(result.restingPrice).toBe('1001');
      expect(result.distanceChasedBps).toBe(10);
      // Terminal child: no current resting order
      expect(result.restingOrderId).toBeNull();
    });

    it('reports a terminal child that was observed (even only terminal) as having rested', () => {
      const env = fixture(true);
      const record: LighterChaseRecord = {
        intent: env.intent,
        status: 'canceled',
        repricings: 0,
        lastTickAt: env.intent.startedAt,
        executedSize: '0',
        executedNotional: '0',
        children: [
          {
            clientOrderId: '127',
            size: '0.019',
            price: '1003',
            quotedAt: env.intent.startedAt,
            placement: {
              phase: 'acknowledged',
              nonce: 5,
              txHash: 'ee',
              expiresAt: 99999,
            },
            cancellations: [
              {
                phase: 'failed',
                rejected: true,
                nonce: 6,
                txHash: 'ff',
                expiresAt: 99999,
              },
            ],
            observation: {
              orderId: '9127',
              terminal: true,
              filledSize: '0',
              filledNotional: '0',
              remainingSize: '0.019',
            },
          },
        ],
      };

      const result = toLighterChaseOrder(record);

      // The child was observed on the venue (even as terminal), so it counts as rested.
      // Keep the last chased price per the contract.
      expect(result.restingPrice).toBe('1003');
      expect(result.distanceChasedBps).toBe(30);
      // Terminal child: no current resting order
      expect(result.restingOrderId).toBeNull();
    });

    it('reports restingPrice from the last observed child when the newest child is in-flight (prepared)', () => {
      const env = fixture(true);
      const record: LighterChaseRecord = {
        intent: env.intent,
        status: 'active',
        repricings: 1,
        lastTickAt: env.intent.startedAt + 1000,
        executedSize: '0',
        executedNotional: '0',
        children: [
          {
            clientOrderId: '129',
            size: env.intent.originalSize,
            price: '1003',
            quotedAt: env.intent.startedAt,
            placement: {
              phase: 'acknowledged',
              nonce: 7,
              txHash: 'egg',
              expiresAt: 99999,
            },
            cancellations: [
              {
                phase: 'acknowledged',
                nonce: 8,
                txHash: 'eh1',
                expiresAt: 99999,
                acknowledged: true,
              },
            ],
            observation: {
              orderId: '9129',
              terminal: false,
              filledSize: '0',
              filledNotional: '0',
              remainingSize: env.intent.originalSize,
            },
          },
          {
            clientOrderId: '130',
            size: env.intent.originalSize,
            price: '1005',
            quotedAt: env.intent.startedAt + 1000,
            placement: {
              phase: 'prepared',
              nonce: 9,
              txHash: 'eh2',
              expiresAt: 99999,
            },
            cancellations: [],
            // No observation — still being dispatched to the venue
          },
        ],
      };

      const result = toLighterChaseOrder(record);

      // Last observed child (price '1003') should be used, not the in-flight reprice
      expect(result.restingPrice).toBe('1003');
      expect(result.distanceChasedBps).toBe(30);
      // The in-flight child has no observation yet, so restingOrderId comes from the last child
      expect(result.restingOrderId).toBeNull();
    });

    it('reports restingPrice from the last observed child when the newest child was refused (failed/unsent placement)', () => {
      const env = fixture(true);
      const record: LighterChaseRecord = {
        intent: env.intent,
        status: 'active',
        repricings: 1,
        lastTickAt: env.intent.startedAt + 1000,
        executedSize: '0',
        executedNotional: '0',
        children: [
          {
            clientOrderId: '131',
            size: env.intent.originalSize,
            price: '1003',
            quotedAt: env.intent.startedAt,
            placement: {
              phase: 'acknowledged',
              nonce: 10,
              txHash: 'f1',
              expiresAt: 99999,
            },
            cancellations: [
              {
                phase: 'acknowledged',
                nonce: 11,
                txHash: 'f2',
                expiresAt: 99999,
                acknowledged: true,
              },
            ],
            observation: {
              orderId: '9131',
              terminal: false,
              filledSize: '0',
              filledNotional: '0',
              remainingSize: env.intent.originalSize,
            },
          },
          {
            clientOrderId: '132',
            size: env.intent.originalSize,
            price: '1005',
            quotedAt: env.intent.startedAt + 1000,
            placement: {
              phase: 'failed',
              unsent: true,
              nonce: 12,
              txHash: 'f3',
              expiresAt: 99999,
            },
            cancellations: [],
            // No observation — placement was refused by the venue
          },
        ],
      };

      const result = toLighterChaseOrder(record);

      expect(result.restingPrice).toBe('1003');
      expect(result.distanceChasedBps).toBe(30);
      // The refused child has no observation, so restingOrderId is from last child overall
      expect(result.restingOrderId).toBeNull();
    });
  });

  it.each([true, false])(
    'rejects a 20 bps initial quote beyond a 10 bps distance for buy=%s',
    async (isBuy) => {
      const env = fixture(isBuy);
      env.setQuote(isBuy ? '1002' : '998');

      const record = await env.service.start(env.intent, env.io);

      expect(record.status).toBe('failed');
      expect(record.error).toContain('maximum distance');
      expect(env.io.place).not.toHaveBeenCalled();
    },
  );
  it.each([true, false])(
    'terminates before replacement at 20 bps with a 10 bps distance for buy=%s',
    async (isBuy) => {
      const env = fixture(isBuy);
      await env.service.start(env.intent, env.io);
      env.setQuote(isBuy ? '1002' : '998');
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
