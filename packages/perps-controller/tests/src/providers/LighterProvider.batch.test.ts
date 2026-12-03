import { describe, expect, it, vi } from 'vitest';

import {
  LIGHTER_TX_TYPE_CANCEL_ORDER,
  LIGHTER_TX_TYPE_CREATE_ORDER,
} from '../../../src/constants/lighterConfig.js';
import { PERPS_ERROR_CODES } from '../../../src/perpsErrorCodes.js';
import { LighterApiError } from '../../../src/services/LighterClientService.js';
import {
  ACCOUNT,
  buildProvider,
  finishPendingTimersAfterEach,
} from '../../helpers/lighterProvider.js';

vi.mock(
  import('../../../src/services/LighterClientService'),
  async (original) => ({
    ...(await original()),
    LighterClientService: vi.fn(),
  }),
);
vi.mock('../../../src/services/LighterWalletService');

const build = (): ReturnType<typeof buildProvider> =>
  buildProvider({ registeredKey: '9c'.repeat(40) });
const orders = (count: number): { symbol: string; orderId: string }[] =>
  Array.from({ length: count }, (_, i) => ({
    symbol: 'BTC',
    orderId: String(i + 1),
  }));
const nonces = (infos: string[]): number[] =>
  infos.map((info) => (JSON.parse(info) as { Nonce: number }).Nonce);

function snapshot(
  client: ReturnType<typeof buildProvider>['clientInstance'],
  positions: { symbol: string; size: string }[],
): void {
  client.getAccountByIndex.mockResolvedValue({
    code: 200,
    accounts: [
      {
        ...ACCOUNT,
        positions: positions.map(({ symbol, size }, index) => ({
          ...ACCOUNT.positions[0],
          symbol,
          marketId: symbol === 'BTC' ? 1 : index + 1,
          position: size.replace(/^-/u, ''),
          sign: size.startsWith('-') ? -1 : 1,
        })),
      },
    ],
  });
}

describe('Lighter batch writes', () => {
  finishPendingTimersAfterEach();

  it('submits ordered chunks with consecutive reserved nonces even if REST lags', async () => {
    const { provider, clientInstance } = build();
    const targets = orders(17);
    const result = await provider.cancelOrders(targets);
    expect(result.results).toStrictEqual(
      targets.map((order) => ({
        ...order,
        success: true,
        providerId: 'lighter',
      })),
    );
    const chunks = clientInstance.sendTxBatch.mock.calls;
    expect(chunks.map(([types]) => types)).toStrictEqual([
      Array(15).fill(LIGHTER_TX_TYPE_CANCEL_ORDER),
      Array(2).fill(LIGHTER_TX_TYPE_CANCEL_ORDER),
    ]);
    expect(chunks.flatMap(([, infos]) => nonces(infos))).toStrictEqual(
      targets.map((_, i) => 42 + i),
    );
    expect(
      chunks.flatMap(([, infos]) =>
        infos.map((info) => (JSON.parse(info) as { Index: string }).Index),
      ),
    ).toStrictEqual(targets.map((target) => target.orderId));
    expect(clientInstance.sendTx).not.toHaveBeenCalled();
    expect(await provider.getRecoveredDispatches()).toStrictEqual([]);
  });

  it('reuses the first rejected nonce for the next chunk only after a clean 400', async () => {
    const { provider, clientInstance } = build();
    clientInstance.sendTxBatch.mockRejectedValueOnce(
      new LighterApiError('Invalid transaction', 21100, 400),
    );
    const result = await provider.cancelOrders(orders(16));
    expect(result).toMatchObject({ successCount: 1, failureCount: 15 });
    expect(result.results.slice(0, 15)).toStrictEqual(
      orders(15).map((order) => ({
        ...order,
        providerId: 'lighter',
        success: false,
        error: 'Invalid transaction',
      })),
    );
    expect(nonces(clientInstance.sendTxBatch.mock.calls[1][1])).toStrictEqual([
      42,
    ]);
    expect(await provider.getRecoveredDispatches()).toStrictEqual([]);
  });

  it.each([
    [
      'timeout',
      0,
      async (): Promise<string[]> => {
        throw new Error('timeout');
      },
    ],
    [
      'ambiguous HTTP 500 with application code 400',
      0,
      async (): Promise<string[]> => {
        throw new LighterApiError('uncertain', 400, 500);
      },
    ],
    ['short response', 1, async (): Promise<string[]> => ['hash']],
    [
      'overlong response',
      0,
      async (): Promise<string[]> => Array<string>(16).fill('extra'),
    ],
  ] as const)(
    'retains unmatched intents and stops dispatch: %s',
    async (_case, matched, respond) => {
      const { provider, clientInstance } = build();
      clientInstance.sendTxBatch.mockImplementationOnce(respond);
      const targets = orders(16);
      const result = await provider.cancelOrders(targets);
      expect(result.successCount).toBe(matched);
      expect(result.results.slice(matched, 15)).toStrictEqual(
        targets.slice(matched, 15).map((order) => ({
          ...order,
          providerId: 'lighter',
          success: false,
          error: PERPS_ERROR_CODES.BATCH_SUBMISSION_UNCONFIRMED,
        })),
      );
      expect(result.results[15]).toMatchObject({
        success: false,
        error: expect.stringMatching(/not sent/iu),
      });
      expect(clientInstance.sendTxBatch).toHaveBeenCalledTimes(1);
      expect(
        (await provider.getRecoveredDispatches()).map((row) => row.intent),
      ).toStrictEqual(
        targets
          .slice(matched, 15)
          .map((order) => `cancelOrder:BTC:${order.orderId}`),
      );
    },
  );

  it('records every intent before dispatch and releases an expired absent batch for reuse', async () => {
    const { provider, clientInstance } = build();
    let pending: string[] = [];
    clientInstance.sendTxBatch.mockImplementationOnce(async () => {
      pending = (await provider.getRecoveredDispatches()).map(
        (entry) => entry.intent,
      );
      throw new Error('timeout');
    });
    await provider.cancelOrders(orders(2));
    expect(pending).toStrictEqual(['cancelOrder:BTC:1', 'cancelOrder:BTC:2']);
    vi.useFakeTimers();
    try {
      vi.setSystemTime(Date.now() + 700_000);
      expect(await provider.reconcileRecoveredDispatches()).toStrictEqual([]);
      expect((await provider.cancelOrders(orders(1))).success).toBe(true);
      expect(nonces(clientInstance.sendTxBatch.mock.calls[1][1])).toStrictEqual(
        [42],
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([{}, { symbols: [] }, { symbols: ['OTHER'], closeAll: true }])(
    'closes all positions in one batch for %j',
    async (params) => {
      const { provider, clientInstance } = build();
      const prices = (await clientInstance.getOrderBookDetails()) as {
        orderBookDetails: { symbol: string; marketId: number }[];
      };
      const [btc] = prices.orderBookDetails;
      clientInstance.getOrderBookDetails.mockResolvedValue({
        code: 200,
        orderBookDetails: [btc, { ...btc, symbol: 'ETH', marketId: 2 }],
      });
      snapshot(clientInstance, [
        { symbol: 'BTC', size: '0.23' },
        { symbol: 'ETH', size: '-0.5' },
      ]);
      clientInstance.sendTxBatch.mockResolvedValueOnce(['one']);
      const result = await provider.closePositions(params);
      expect(result.results).toStrictEqual([
        { symbol: 'BTC', success: true, providerId: 'lighter' },
        {
          symbol: 'ETH',
          providerId: 'lighter',
          success: false,
          error: PERPS_ERROR_CODES.BATCH_SUBMISSION_UNCONFIRMED,
        },
      ]);
      expect(clientInstance.sendTxBatch.mock.calls[0][0]).toStrictEqual([
        LIGHTER_TX_TYPE_CREATE_ORDER,
        LIGHTER_TX_TYPE_CREATE_ORDER,
      ]);
      expect(nonces(clientInstance.sendTxBatch.mock.calls[0][1])).toStrictEqual(
        [42, 43],
      );
      expect(await provider.getRecoveredDispatches()).toMatchObject([
        { intent: expect.stringContaining('closePosition:ETH:') },
      ]);
    },
  );

  it.each([
    { targets: [] },
    { targets: [{ symbol: 'BTC', providerId: 'hyperliquid' as const }] },
  ])(
    'does not turn an empty or other-venue target list into close-all',
    async ({ targets }) => {
      const { provider, clientInstance } = build();
      expect(
        await provider.closePositions({ closeAll: true, targets }),
      ).toMatchObject({ successCount: 0, results: [] });
      expect(clientInstance.sendTxBatch).not.toHaveBeenCalled();
    },
  );

  it('does not submit closes sized before a wallet switch', async () => {
    const { provider, clientInstance, getUserAddressMock } = build();
    snapshot(clientInstance, [{ symbol: 'BTC', size: '0.1' }]);
    clientInstance.getOrderBookDetails.mockImplementationOnce(async () => {
      getUserAddressMock.mockReturnValue(`0x${'f'.repeat(40)}`);
      return { code: 200, orderBookDetails: [] };
    });
    expect(await provider.closePositions({})).toMatchObject({
      success: false,
      results: [
        {
          symbol: 'BTC',
          success: false,
          error: expect.stringMatching(/switch|session/iu),
        },
      ],
    });
    expect(clientInstance.sendTxBatch).not.toHaveBeenCalled();
    expect(clientInstance.sendTx).not.toHaveBeenCalled();
  });

  it('keeps strategy outcomes in input order, outside the plain-order batch', async () => {
    const { provider, clientInstance } = build();
    const targets = [
      orders(1)[0],
      { symbol: 'BTC', orderId: 'lighter-attached:unknown' },
      { symbol: 'BTC', orderId: 'lighter-scale:unknown' },
      { symbol: 'BTC', orderId: 'lighter-chase:unknown' },
      { symbol: 'BTC', orderId: '22', orderType: 'twap' as const },
    ];
    const result = await provider.cancelOrders(targets);
    expect(result.results.map((row) => row.orderId)).toStrictEqual(
      targets.map((row) => row.orderId),
    );
    expect(result.results.map((row) => row.success)).toStrictEqual([
      true,
      false,
      false,
      false,
      false,
    ]);
    expect(result.results.slice(1, 4).map((row) => row.error)).toStrictEqual([
      (await provider.cancelOrder(targets[1])).error,
      (await provider.cancelOrder(targets[2])).error,
      (await provider.cancelOrder({ ...targets[3], orderType: 'chase' })).error,
    ]);
    expect(result.results[4].error).toMatch(/TWAP lifecycle is unavailable/u);
    expect(clientInstance.sendTxBatch.mock.calls[0][0]).toStrictEqual([
      LIGHTER_TX_TYPE_CANCEL_ORDER,
    ]);
  });

  it.each([
    ['0.00001', 1, '950000'],
    ['-0.00001', 0, '1050000'],
  ] as const)(
    'closes a full dust position of %s with a protected reduce-only IOC',
    async (size, isAsk, price) => {
      const { provider, clientInstance } = build();
      snapshot(clientInstance, [
        { symbol: 'SKIP', size: '0' },
        { symbol: 'BTC', size },
        { symbol: 'OTHER', size: '2' },
      ]);
      const result = await provider.closePositions({
        symbols: ['BTC', 'SKIP'],
      });
      expect(result.results).toStrictEqual([
        {
          symbol: 'SKIP',
          success: false,
          providerId: 'lighter',
          error: expect.any(String),
        },
        { symbol: 'BTC', success: true, providerId: 'lighter' },
      ]);
      expect(clientInstance.sendTxBatch.mock.calls[0][0]).toStrictEqual([
        LIGHTER_TX_TYPE_CREATE_ORDER,
      ]);
      expect(
        JSON.parse(clientInstance.sendTxBatch.mock.calls[0][1][0]),
      ).toMatchObject({
        MarketIndex: 1,
        BaseAmount: '1',
        Price: price,
        IsAsk: isAsk,
        Type: 1,
        TimeInForce: 0,
        ReduceOnly: 1,
        OrderExpiry: 0,
        Nonce: 42,
      });
      expect(clientInstance.sendTx).not.toHaveBeenCalled();
    },
  );
});
