import type { Mock } from 'vitest';
import { describe, expect, it, vi } from 'vitest';

import {
  LIGHTER_TX_TYPE_CANCEL_ORDER,
  LIGHTER_TX_TYPE_CREATE_ORDER,
} from '../../../src/constants/lighterConfig.js';
import { PERPS_ERROR_CODES } from '../../../src/perpsErrorCodes.js';
import { LighterApiError } from '../../../src/services/LighterClientService.js';
import type { LighterWasmCall } from '../../../src/types/lighter-types.js';
import {
  ACCOUNT,
  buildProvider,
  finishPendingTimersAfterEach,
} from '../../helpers/lighterProvider.js';
import { createMockInfrastructure } from '../../helpers/serviceMocks.js';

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

function onSecondCancelSignature(
  bridge: ReturnType<typeof buildProvider>['bridge'],
  action: () => Promise<void>,
): void {
  const execute = (bridge.execute as Mock).getMockImplementation() as (
    call: LighterWasmCall,
  ) => Promise<unknown>;
  (bridge.execute as Mock).mockImplementation(async (call: LighterWasmCall) => {
    if (call.function === '_signCancelOrder' && call.params[2] === '2') {
      await action();
    }
    return await execute(call);
  });
}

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

  it.each([
    [
      'HTTP 400 after dispatch',
      0,
      async (): Promise<string[]> => {
        throw new LighterApiError('invalid transaction', 21100);
      },
    ],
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
        throw new LighterApiError('uncertain', 400);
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
        error: PERPS_ERROR_CODES.BATCH_CANCEL_FAILED,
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

  it('recovers an executed prefix after the venue returns HTTP 400', async () => {
    const { provider, clientInstance } = build();
    clientInstance.sendTxBatch.mockImplementationOnce(async () => {
      const [queued] = await provider.getRecoveredDispatches();
      clientInstance.getTx.mockResolvedValueOnce({
        hash: queued.txHash,
        accountIndex: 28,
        apiKeyIndex: 7,
        nonce: 42,
        status: 2,
      });
      throw new LighterApiError('invalid suffix', 21100);
    });
    const result = await provider.cancelOrders(orders(16));
    expect(result.results[0].error).toBe(
      PERPS_ERROR_CODES.BATCH_SUBMISSION_UNCONFIRMED,
    );
    expect(result.results[15].error).toBe(
      PERPS_ERROR_CODES.BATCH_CANCEL_FAILED,
    );
    expect(await provider.reconcileRecoveredDispatches()).toContainEqual(
      expect.objectContaining({
        intent: 'cancelOrder:BTC:1',
        outcome: 'succeeded',
      }),
    );
    expect(clientInstance.sendTxBatch).toHaveBeenCalledTimes(1);
  });

  it('journals accepted transactions against the original session after a wallet switch', async () => {
    const { provider, clientInstance, getUserAddressMock } = build();
    clientInstance.sendTxBatch.mockImplementationOnce(async () => {
      getUserAddressMock.mockReturnValue('0xbbbb');
      return ['accepted'];
    });
    expect((await provider.cancelOrders(orders(1))).success).toBe(false);
    getUserAddressMock.mockReturnValue(ACCOUNT.l1Address);
    expect(await provider.getRecoveredDispatches()).toMatchObject([
      { intent: 'cancelOrder:BTC:1', outcome: 'succeeded' },
    ]);
  });

  it('preserves a signer error code on every affected row', async () => {
    const { provider, bridge } = build();
    onSecondCancelSignature(bridge, async () => {
      throw new Error(PERPS_ERROR_CODES.KEYRING_LOCKED);
    });
    expect(
      (await provider.cancelOrders(orders(2))).results.map((row) => row.error),
    ).toStrictEqual(Array(2).fill(PERPS_ERROR_CODES.KEYRING_LOCKED));
  });

  it('does not reserve any nonce when signing fails partway through a chunk', async () => {
    const { provider, clientInstance, bridge } = build();
    onSecondCancelSignature(bridge, async () => {
      throw new Error('signing failed');
    });
    expect((await provider.cancelOrders(orders(2))).error).toBe(
      PERPS_ERROR_CODES.BATCH_CANCEL_FAILED,
    );
    expect(clientInstance.sendTxBatch).not.toHaveBeenCalled();
    expect(await provider.getRecoveredDispatches()).toStrictEqual([]);
    expect((await provider.cancelOrders(orders(1))).success).toBe(true);
    expect(nonces(clientInstance.sendTxBatch.mock.calls[0][1])).toStrictEqual([
      42,
    ]);
  });

  it('does not overwrite a ledger entry observed between signing and dispatch', async () => {
    const infra = createMockInfrastructure();
    const { provider, clientInstance, bridge } = buildProvider({
      platformDependencies: infra,
      registeredKey: '9c'.repeat(40),
    });
    onSecondCancelSignature(bridge, async () => {
      await infra.diskCache.setItem(
        'lighterNonceLedger:testnet:28:7',
        JSON.stringify({
          version: 4,
          consumedFloor: 0,
          recovered: [],
          entries: [
            {
              nonce: 42,
              txHash: 'beef',
              expiresAt: Date.now() + 600000,
              kind: 13,
              intent: 'existing',
              owner: null,
            },
          ],
        }),
      );
    });
    expect((await provider.cancelOrders(orders(2))).error).toBe(
      PERPS_ERROR_CODES.BATCH_CANCEL_FAILED,
    );
    expect(clientInstance.sendTxBatch).not.toHaveBeenCalled();
    expect(await provider.getRecoveredDispatches()).toMatchObject([
      { intent: 'existing' },
    ]);
  });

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
      clientInstance.getTx
        .mockResolvedValueOnce(null)
        .mockRejectedValueOnce(new Error('lookup unavailable'));
      expect(await provider.reconcileRecoveredDispatches()).toMatchObject([
        { intent: 'cancelOrder:BTC:2' },
      ]);
      expect(await provider.reconcileRecoveredDispatches()).toStrictEqual([]);
      expect((await provider.cancelOrder(orders(1)[0])).success).toBe(true);
      expect(
        nonces([clientInstance.sendTx.mock.calls[0][1] as string]),
      ).toStrictEqual([42]);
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
          error: PERPS_ERROR_CODES.BATCH_CLOSE_FAILED,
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
    expect(result.results.slice(1).map((row) => row.error)).toStrictEqual([
      PERPS_ERROR_CODES.BATCH_CANCEL_FAILED,
      PERPS_ERROR_CODES.BATCH_CANCEL_FAILED,
      PERPS_ERROR_CODES.BATCH_CANCEL_FAILED,
      PERPS_ERROR_CODES.ORDER_STRATEGY_CANCEL_UNSUPPORTED,
    ]);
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
          error: PERPS_ERROR_CODES.BATCH_CLOSE_FAILED,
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
