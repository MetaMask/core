import { describe, expect, it, vi } from 'vitest';

import {
  ACCOUNT,
  buildProvider,
  finishPendingTimersAfterEach,
} from '../../helpers/lighterProvider.js';

vi.mock(
  import('../../../src/services/LighterClientService'),
  async (importOriginal) => ({
    ...(await importOriginal()),
    // Only the service class is doubled; convertKeysToCamelCase stays real so
    // the WebSocket message router operates on faithfully camelized payloads.
    LighterClientService: vi.fn(),
  }),
);
vi.mock('../../../src/services/LighterWalletService');

describe('LighterProvider history', () => {
  finishPendingTimersAfterEach();
  it('getOrders merges open orders with the historical lifecycle', async () => {
    const { provider, clientInstance } = buildProvider();
    const orders = await provider.getOrders();
    expect(clientInstance.getInactiveOrders).toHaveBeenCalled();
    expect(orders.map((order) => order.status)).toStrictEqual([
      'open',
      'filled',
    ]);
  });

  it('getUserHistory maps deposits and withdrawals with venue statuses', async () => {
    const { provider } = buildProvider();
    const history = await provider.getUserHistory();
    expect(history).toHaveLength(2);
    expect(history[0]).toMatchObject({
      type: 'withdrawal',
      amount: '1.000000',
      status: 'pending',
      asset: 'USDC',
    });
    expect(history[1]).toMatchObject({
      type: 'deposit',
      amount: '10000.000000',
      status: 'completed',
    });
  });

  it('getUserNonFundingLedgerUpdates merges signed flows newest first', async () => {
    const { provider } = buildProvider();
    const updates = await provider.getUserNonFundingLedgerUpdates();
    expect(updates.map((update) => update.delta.type)).toStrictEqual([
      'transferOut',
      'withdraw',
      'deposit',
    ]);
    expect(updates[0].delta.usdc).toBe('-100.000000');
    expect(updates[1].delta.usdc).toBe('-1.000000');
    expect(updates[2].delta.usdc).toBe('10000.000000');
  });

  it('rejects unknown transfer types through the public ledger path', async () => {
    const { provider, clientInstance } = buildProvider();
    clientInstance.getTransferHistory.mockResolvedValue({
      code: 200,
      transfers: [
        {
          id: 'bad-transfer',
          assetId: 3,
          amount: '100.000000',
          fee: '0.000000',
          timestamp: 1700000004000,
          type: 'L2TransferRebate',
          fromL1Address: ACCOUNT.l1Address,
          toL1Address: ACCOUNT.l1Address,
          fromAccountIndex: 28,
          toAccountIndex: 999,
          txHash: '0xbad',
        },
      ],
    });

    await expect(provider.getUserNonFundingLedgerUpdates()).rejects.toThrow(
      'Invalid Lighter venue data',
    );
  });

  it('rethrows venue integrity failures from every financial-history API', async () => {
    const integrityError = new Error(
      'Invalid Lighter venue data: malformed financial history',
    );

    const funding = buildProvider();
    funding.clientInstance.getPositionFundings.mockRejectedValue(
      integrityError,
    );
    await expect(funding.provider.getFunding()).rejects.toThrow(
      'Invalid Lighter venue data',
    );

    const ledger = buildProvider();
    ledger.clientInstance.getDepositHistory.mockRejectedValue(integrityError);
    await expect(
      ledger.provider.getUserNonFundingLedgerUpdates(),
    ).rejects.toThrow('Invalid Lighter venue data');

    const history = buildProvider();
    history.clientInstance.getWithdrawHistory.mockRejectedValue(integrityError);
    await expect(history.provider.getUserHistory()).rejects.toThrow(
      'Invalid Lighter venue data',
    );
  });

  describe.each([
    ['getFunding', 'getPositionFundings'],
    ['getUserNonFundingLedgerUpdates', 'getDepositHistory'],
    ['getUserHistory', 'getDepositHistory'],
    ['getOrderFills', 'getTrades'],
    ['getOrFetchFills', 'getTrades'],
  ] as const)('%s strict account lookup', (method, endpoint) => {
    it('returns empty history for a confirmed unregistered wallet', async () => {
      const { provider, clientInstance } = buildProvider({
        configuredAccountIndex: null,
      });
      clientInstance.getAccountsByL1Address.mockResolvedValue({
        code: 200,
        subAccounts: [],
      });

      expect(
        await provider[method]({ throwOnUnavailable: true }),
      ).toStrictEqual([]);
      expect(clientInstance[endpoint]).not.toHaveBeenCalled();
    });

    it('surfaces an account lookup timeout as a retryable failure', async () => {
      const { provider, clientInstance } = buildProvider({
        configuredAccountIndex: null,
      });
      const timeout = new Error('account lookup timed out');
      clientInstance.getAccountsByL1Address.mockRejectedValue(timeout);

      await expect(
        provider[method]({ throwOnUnavailable: true }),
      ).rejects.toMatchObject({ errorCode: 'HISTORY_FAILED', cause: timeout });
      expect(clientInstance[endpoint]).not.toHaveBeenCalled();
    });
  });

  it.each([
    ['getFunding', 'getPositionFundings'],
    ['getUserNonFundingLedgerUpdates', 'getDepositHistory'],
    ['getUserHistory', 'getWithdrawHistory'],
  ] as const)(
    'rejects a failed %s only when strict',
    async (method, clientMethod) => {
      const { provider, clientInstance } = buildProvider();
      const error = new Error('venue unavailable');
      clientInstance[clientMethod].mockRejectedValue(error);

      await expect(
        provider[method]({ throwOnUnavailable: true }),
      ).rejects.toMatchObject({
        errorCode: 'HISTORY_FAILED',
        message: 'HISTORY_FAILED',
        cause: error,
      });
      expect(await provider[method]()).toStrictEqual([]);
    },
  );

  it.each([
    'getFunding',
    'getUserNonFundingLedgerUpdates',
    'getUserHistory',
  ] as const)(
    '%s never returns the selected wallet’s history for a different account',
    async (method) => {
      const { provider } = buildProvider();
      const accountId = 'eip155:1:0x0000000000000000000000000000000000000001';

      await expect(
        provider[method]({ accountId, throwOnUnavailable: true }),
      ).rejects.toMatchObject({ errorCode: 'HISTORY_INVALID_REQUEST' });
      await expect(provider[method]({ accountId })).rejects.toMatchObject({
        errorCode: 'HISTORY_INVALID_REQUEST',
      });
    },
  );

  it.each(['getOrderFills', 'getOrFetchFills'] as const)(
    '%s still rejects trade endpoint failures even when lenient',
    async (method) => {
      const { provider, clientInstance } = buildProvider();
      const error = new Error('venue unavailable');
      clientInstance.getTrades.mockRejectedValue(error);

      await expect(
        provider[method]({ throwOnUnavailable: true }),
      ).rejects.toMatchObject({
        errorCode: 'HISTORY_FAILED',
        message: 'HISTORY_FAILED',
        cause: error,
      });
      await expect(provider[method]()).rejects.toBe(error);
    },
  );

  describe.each([
    ['getOrderFills', 'getTrades', { trades: [] }],
    ['getOrFetchFills', 'getTrades', { trades: [] }],
    ['getFunding', 'getPositionFundings', { positionFundings: [] }],
    ['getUserNonFundingLedgerUpdates', 'getDepositHistory', { deposits: [] }],
    ['getUserHistory', 'getDepositHistory', { deposits: [] }],
  ] as const)(
    '%s strict capability and lifecycle failures',
    (method, endpoint, response) => {
      it('distinguishes an unsupported account from a retryable read failure', async () => {
        const { provider, clientInstance } = buildProvider();
        clientInstance.getAccountByIndex.mockResolvedValue({
          code: 200,
          accounts: [{ ...ACCOUNT, accountType: 1 }],
        });

        await expect(
          provider[method]({ throwOnUnavailable: true }),
        ).rejects.toMatchObject({
          errorCode: 'HISTORY_UNSUPPORTED',
          message: 'HISTORY_UNSUPPORTED',
          cause: expect.objectContaining({
            message: expect.stringContaining('not a regular trading account'),
          }),
        });
        await expect(provider[method]()).rejects.toThrow(
          'not a regular trading account',
        );
        expect(clientInstance[endpoint]).not.toHaveBeenCalled();
      });

      it('classifies an in-flight account switch as stale', async () => {
        const { provider, clientInstance, getUserAddressMock } =
          buildProvider();
        clientInstance[endpoint].mockImplementationOnce(async () => {
          getUserAddressMock.mockReturnValue('0xbbbb');
          return { code: 200, ...response };
        });

        await expect(
          provider[method]({ throwOnUnavailable: true }),
        ).rejects.toMatchObject({
          errorCode: 'PROVIDER_LIFECYCLE_STALE',
          message: 'PROVIDER_LIFECYCLE_STALE',
          cause: expect.objectContaining({
            name: 'LighterSessionCancelledError',
          }),
        });
      });
    },
  );

  const fundingEntry = {
    marketId: 1,
    fundingId: 1,
    change: '-0.1',
    rate: '0.01',
    positionSize: '1',
    positionSide: 'long',
  };

  it('pages past newer funding and stops after crossing the inclusive start boundary', async () => {
    const { provider, clientInstance } = buildProvider();
    clientInstance.getPositionFundings
      .mockResolvedValueOnce({
        code: 200,
        nextCursor: 'page-2',
        positionFundings: [5, 4, 3].map((timestamp) => ({
          ...fundingEntry,
          timestamp,
        })),
      })
      .mockResolvedValueOnce({
        code: 200,
        nextCursor: 'past-start',
        positionFundings: [3, 2].map((timestamp) => ({
          ...fundingEntry,
          timestamp,
        })),
      })
      .mockRejectedValue(new Error('queried past start boundary'));

    const rows = await provider.getFunding({
      startTime: 2999,
      endTime: 4001,
      throwOnUnavailable: true,
    });
    expect(rows).toStrictEqual(
      [4000, 3000, 3000].map((timestamp) => ({
        timestamp,
        symbol: 'BTC',
        amountUsd: '-0.1',
        rate: '0.01',
      })),
    );
    expect(clientInstance.getPositionFundings).toHaveBeenCalledWith(
      28,
      expect.any(String),
      { limit: 100, cursor: 'page-2', startTimestamp: 3, endTimestamp: 4 },
    );
  });

  it('sends the old funding window on the first request', async () => {
    const { provider, clientInstance } = buildProvider();
    const startTimestamp = 1796605200;
    const endTimestamp = 1796608800;
    clientInstance.getPositionFundings.mockResolvedValueOnce({
      code: 200,
      positionFundings: [{ ...fundingEntry, timestamp: startTimestamp }],
    });

    const rows = await provider.getFunding({
      startTime: startTimestamp * 1000,
      endTime: endTimestamp * 1000,
      throwOnUnavailable: true,
    });
    expect(rows.map(({ timestamp }) => timestamp)).toStrictEqual([
      startTimestamp * 1000,
    ]);
    expect(clientInstance.getPositionFundings).toHaveBeenNthCalledWith(
      1,
      28,
      expect.any(String),
      {
        limit: 100,
        startTimestamp,
        endTimestamp,
      },
    );
  });

  it.each([0, 3500, 4000])(
    'can include funding at the end bound with startTime %s',
    async (startTime) => {
      const { provider, clientInstance } = buildProvider();
      clientInstance.getPositionFundings.mockResolvedValueOnce({
        code: 200,
        positionFundings: [{ ...fundingEntry, timestamp: 4 }],
      });

      const rows = await provider.getFunding({
        startTime,
        endTime: 4200,
        throwOnUnavailable: true,
      });
      expect(rows.map(({ timestamp }) => timestamp)).toStrictEqual([4000]);
      expect(clientInstance.getPositionFundings).toHaveBeenCalledWith(
        28,
        expect.any(String),
        {
          limit: 100,
          endTimestamp: 4,
        },
      );
    },
  );

  it.each([{ startTime: 4001, endTime: 4999 }, { endTime: 0 }])(
    'returns empty when no venue timestamps can match $startTime–$endTime',
    async (params) => {
      const { provider, clientInstance } = buildProvider();
      clientInstance.getPositionFundings.mockRejectedValue(
        new Error('fetched an empty interval'),
      );

      expect(
        await provider.getFunding({ ...params, throwOnUnavailable: true }),
      ).toStrictEqual([]);
    },
  );

  it('returns only the requested count of matching rows and stops at the limit', async () => {
    const { provider, clientInstance } = buildProvider();
    clientInstance.getPositionFundings
      .mockResolvedValueOnce({
        code: 200,
        nextCursor: 'unused',
        positionFundings: [5, 4, 3].map((timestamp) => ({
          ...fundingEntry,
          timestamp,
        })),
      })
      .mockRejectedValue(new Error('queried past result limit'));

    const rows = await provider.getFunding({
      endTime: 4000,
      limit: 1,
      throwOnUnavailable: true,
    });
    expect(rows.map(({ timestamp }) => timestamp)).toStrictEqual([4000]);
    expect(rows[0]).not.toHaveProperty('historyTruncated');
  });

  it.each([
    { nextCursor: undefined, markedTimestamps: [] },
    { nextCursor: 'next-page', markedTimestamps: [51000] },
  ])(
    'reads only the default funding page (next cursor: $nextCursor)',
    async ({ nextCursor, markedTimestamps }) => {
      const { provider, clientInstance } = buildProvider();
      clientInstance.getPositionFundings.mockResolvedValueOnce({
        code: 200,
        nextCursor,
        positionFundings: Array.from({ length: 50 }, (_, index) => ({
          ...fundingEntry,
          timestamp: 100 - index,
        })),
      });

      const rows = await provider.getFunding();

      expect(rows.map(({ timestamp }) => timestamp)).toStrictEqual(
        Array.from({ length: 50 }, (_, index) => (100 - index) * 1000),
      );
      expect(
        rows
          .filter(({ historyTruncated }) => historyTruncated)
          .map(({ timestamp }) => timestamp),
      ).toStrictEqual(markedTimestamps);
      expect(clientInstance.getPositionFundings).toHaveBeenCalledTimes(1);
    },
  );

  it('stops on an empty page even if it has a cursor', async () => {
    const { provider, clientInstance } = buildProvider();
    clientInstance.getPositionFundings
      .mockResolvedValueOnce({
        code: 200,
        nextCursor: 'unused',
        positionFundings: [],
      })
      .mockRejectedValue(new Error('queried past empty page'));

    expect(
      await provider.getFunding({
        startTime: 1000,
        throwOnUnavailable: true,
      }),
    ).toStrictEqual([]);
  });

  it('returns available funding if the venue exhausts its cursor before the limit', async () => {
    const { provider, clientInstance } = buildProvider();
    clientInstance.getPositionFundings
      .mockResolvedValueOnce({
        code: 200,
        positionFundings: [{ ...fundingEntry, timestamp: 4 }],
      })
      .mockRejectedValue(new Error('queried with no cursor'));

    const rows = await provider.getFunding({
      limit: 2,
      throwOnUnavailable: true,
    });
    expect(rows.map(({ timestamp }) => timestamp)).toStrictEqual([4000]);
    expect(rows[0]).not.toHaveProperty('historyTruncated');
  });

  it.each([false, true])(
    'rejects an inverted funding range (strict=%s)',
    async (throwOnUnavailable) => {
      const { provider, clientInstance } = buildProvider();

      await expect(
        provider.getFunding({
          startTime: 1501,
          endTime: 1500,
          throwOnUnavailable,
        }),
      ).rejects.toMatchObject({ errorCode: 'HISTORY_INVALID_REQUEST' });
      expect(clientInstance.getPositionFundings).not.toHaveBeenCalled();
    },
  );

  it('validates the funding account even when no rows are requested', async () => {
    const { provider, clientInstance } = buildProvider();
    const accountId = 'eip155:1:0x0000000000000000000000000000000000000001';

    await expect(provider.getFunding({ accountId, limit: 0 })).rejects.toThrow(
      'selected wallet account',
    );
    expect(clientInstance.getPositionFundings).not.toHaveBeenCalled();
  });

  it('rejects a misordered funding page before trusting its limit or start boundary', async () => {
    const { provider, clientInstance } = buildProvider();
    clientInstance.getPositionFundings.mockResolvedValue({
      code: 200,
      positionFundings: [2, 4].map((timestamp) => ({
        ...fundingEntry,
        timestamp,
      })),
    });

    await expect(
      provider.getFunding({ startTime: 3000, limit: 1 }),
    ).rejects.toThrow('funding history is not ordered newest first');
  });

  it('rejects funding that goes back to newer rows on the next cursor page', async () => {
    const { provider, clientInstance } = buildProvider();
    clientInstance.getPositionFundings
      .mockResolvedValueOnce({
        code: 200,
        nextCursor: 'next',
        positionFundings: [{ ...fundingEntry, timestamp: 4 }],
      })
      .mockResolvedValueOnce({
        code: 200,
        positionFundings: [{ ...fundingEntry, timestamp: 5 }],
      });

    await expect(
      provider.getFunding({ startTime: 3000, throwOnUnavailable: true }),
    ).rejects.toMatchObject({
      errorCode: 'HISTORY_FAILED',
      cause: expect.objectContaining({
        message: expect.stringContaining(
          'funding history is not ordered newest first',
        ),
      }),
    });
  });

  it('rejects a malformed fill account even if its last segment matches the wallet', async () => {
    const { provider, clientInstance } = buildProvider();

    await expect(
      provider.getOrderFills({
        accountId: `eip155:1:extra:${ACCOUNT.l1Address}`,
      }),
    ).rejects.toThrow('selected wallet account');
    expect(clientInstance.getTrades).not.toHaveBeenCalled();
  });

  it('returns no funding for an explicit zero limit', async () => {
    const { provider } = buildProvider();
    expect(await provider.getFunding({ limit: 0 })).toStrictEqual([]);
  });

  it.each([false, true])(
    'marks the last payment when the fifth page splits a funding hour (strict=%s)',
    async (throwOnUnavailable) => {
      const { provider, clientInstance } = buildProvider();
      const endTime = 365 * 24 * 3600 * 1000;
      // Three markets pay each hour. Only two payments from hour 167 fit.
      const payments = Array.from({ length: 501 }, (_, index) => ({
        ...fundingEntry,
        marketId: (index % 3) + 1,
        timestamp: endTime / 1000 - Math.floor(index / 3) * 3600,
      }));
      let offset = 0;
      clientInstance.getPositionFundings.mockImplementation(async () => {
        const positionFundings = payments.slice(offset, offset + 100);
        offset += positionFundings.length;
        return {
          code: 200,
          positionFundings,
          nextCursor: String(offset),
        };
      });
      const rows = await provider.getFunding({
        startTime: 0,
        endTime,
        throwOnUnavailable,
      });
      expect(rows).toHaveLength(500);
      const boundary = endTime - 166 * 3600 * 1000;
      expect(
        rows.filter(({ timestamp }) => timestamp === boundary),
      ).toHaveLength(2);
      expect(rows.filter((row) => row.historyTruncated)).toStrictEqual([
        rows.at(-1),
      ]);
      expect(clientInstance.getPositionFundings).toHaveBeenCalledTimes(5);
    },
  );

  it('surfaces integrity failure when every budgeted page is newer than the requested end', async () => {
    const { provider, clientInstance } = buildProvider();
    clientInstance.getPositionFundings.mockResolvedValue({
      code: 200,
      positionFundings: [{ ...fundingEntry, timestamp: 10 }],
      nextCursor: 'next',
    });
    await expect(provider.getFunding({ endTime: 9000 })).rejects.toThrow(
      'Invalid Lighter venue data:',
    );
    expect(clientInstance.getPositionFundings).toHaveBeenCalledTimes(5);
  });

  it('honors fill limit, time range, symbol, and selected-account contracts', async () => {
    const { provider, clientInstance } = buildProvider();
    const matchingTrade = {
      tradeId: 1,
      txHash: '0xtrade',
      type: 'trade',
      marketId: 1,
      size: '0.1',
      price: '90000',
      usdAmount: '9000',
      askId: 10,
      bidId: 11,
      askAccountId: 99,
      bidAccountId: 28,
      isMakerAsk: false,
      timestamp: 1700000000000,
      askAccountPnl: '0',
      bidAccountPnl: '0',
      takerPositionSizeBefore: '0',
      makerPositionSizeBefore: '0',
      takerPositionSignChanged: true,
      makerPositionSignChanged: true,
    };
    clientInstance.getTrades
      .mockResolvedValueOnce({
        code: 200,
        nextCursor: 'page-2',
        trades: [{ ...matchingTrade, tradeId: 2, timestamp: 1700000001000 }],
      })
      .mockResolvedValue({ code: 200, trades: [matchingTrade] });

    expect(
      await provider.getOrderFills({
        startTime: 1699999999999,
        endTime: 1700000000001,
        limit: 7,
      }),
    ).toHaveLength(1);
    expect(clientInstance.getTrades).toHaveBeenCalledWith(
      28,
      expect.any(String),
      { limit: 100, cursor: 'page-2', marketId: undefined },
    );
    expect(
      await provider.getOrderFills({ startTime: 1700000000001 }),
    ).toStrictEqual([]);
    expect(await provider.getOrFetchFills({ symbol: 'ETH' })).toStrictEqual([]);

    await expect(
      provider.getOrderFills({
        user: '0x0000000000000000000000000000000000000001',
      }),
    ).rejects.toMatchObject({ errorCode: 'HISTORY_INVALID_REQUEST' });
    await expect(
      provider.getOrderFills({
        startTime: 2,
        endTime: 1,
        throwOnUnavailable: true,
      }),
    ).rejects.toMatchObject({ errorCode: 'HISTORY_INVALID_REQUEST' });
    clientInstance.getTrades.mockResolvedValueOnce({
      code: 200,
      trades: [matchingTrade, { ...matchingTrade, tradeId: 2 }],
    });
    const executions = await provider.getOrderFills({
      aggregateByTime: true,
    });
    expect(executions.map(({ orderId }) => orderId)).toStrictEqual([
      '11',
      '11',
    ]);
    expect(
      executions.map(({ isUnaggregated }) => isUnaggregated),
    ).toStrictEqual([true, true]);
    expect(executions[0]?.fillId).toBeDefined();
    expect(executions[1]?.fillId).not.toBe(executions[0]?.fillId);
  });

  it('continues fill pagination across pages sharing the start-time boundary', async () => {
    const { provider, clientInstance } = buildProvider();
    const boundaryTrade = {
      tradeId: 1,
      txHash: '0xtrade',
      type: 'trade',
      marketId: 1,
      size: '0.1',
      price: '90000',
      usdAmount: '9000',
      askId: 10,
      bidId: 11,
      askAccountId: 99,
      bidAccountId: 28,
      isMakerAsk: false,
      timestamp: 1700000000000,
      askAccountPnl: '0',
      bidAccountPnl: '0',
      takerPositionSizeBefore: '0',
      makerPositionSizeBefore: '0',
      takerPositionSignChanged: true,
      makerPositionSignChanged: true,
    };
    clientInstance.getTrades
      .mockResolvedValueOnce({
        code: 200,
        nextCursor: 'same-timestamp',
        trades: [boundaryTrade],
      })
      .mockResolvedValueOnce({
        code: 200,
        trades: [{ ...boundaryTrade, tradeId: 2 }],
      });

    const fills = await provider.getOrderFills({
      startTime: boundaryTrade.timestamp,
    });
    expect(fills.map((fill) => fill.orderId)).toStrictEqual(['11', '11']);
    expect(clientInstance.getTrades).toHaveBeenCalledTimes(2);
  });

  it('surfaces fill-history transport and authentication failures', async () => {
    const { provider, clientInstance } = buildProvider();
    clientInstance.getTrades.mockRejectedValue(new Error('auth expired'));
    await expect(provider.getOrderFills()).rejects.toThrow('auth expired');
    await expect(provider.getOrFetchFills()).rejects.toThrow('auth expired');
  });

  it.each([
    [false, 'https://app.lighter.xyz/explorer'],
    [true, 'https://testnet.app.lighter.xyz/explorer'],
  ])(
    'returns the explorer and account page (testnet: %s)',
    (isTestnet, baseUrl) => {
      const { provider } = buildProvider({ isTestnet });
      expect(provider.getBlockExplorerUrl('0xabc')).toBe(
        `${baseUrl}/accounts/0xabc`,
      );
      expect(provider.getBlockExplorerUrl()).toBe(baseUrl);
    },
  );
});
