import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';

import {
  LighterApiError,
  LighterClientService,
} from '../../../src/services/LighterClientService.js';
import { CAPTURED_MAINNET_50_TICK_TRADE_WIRE } from '../../fixtures/lighterMainnetSamples.js';
import { createMockInfrastructure } from '../../helpers/serviceMocks.js';

const ORDER_BOOK = {
  symbol: 'BTC',
  marketId: 1,
  marketType: 'perp',
  status: 'active',
  takerFee: '0.0000',
  makerFee: '0.0000',
  minBaseAmount: '0.00020',
  minQuoteAmount: '10.000000',
  supportedSizeDecimals: 5,
  supportedPriceDecimals: 1,
  supportedQuoteDecimals: 6,
};

const ORDER_BOOK_DETAIL = {
  ...ORDER_BOOK,
  lastTradePrice: 100000,
  defaultInitialMarginFraction: 100,
  minInitialMarginFraction: 100,
  maintenanceMarginFraction: 50,
  dailyTradesCount: 1,
  dailyBaseTokenVolume: 1,
  dailyQuoteTokenVolume: 1,
  dailyPriceLow: 1,
  dailyPriceHigh: 1,
  dailyPriceChange: 0,
  openInterest: 1,
  dailyChart: {},
};

const VALID_TRADE_WIRE = {
  trade_id: 1,
  tx_hash: '0xabc',
  type: 'trade',
  market_id: 1,
  size: '0.1',
  price: '90000',
  usd_amount: '9000',
  ask_id: 10,
  bid_id: 11,
  ask_account_id: 28,
  bid_account_id: 99,
  is_maker_ask: false,
  timestamp: 1700000000000,
  ask_account_pnl: '0',
  bid_account_pnl: '0',
  taker_position_size_before: '0.1',
  maker_position_size_before: '0',
  taker_position_sign_changed: true,
  maker_position_sign_changed: true,
};

describe('LighterClientService', () => {
  let fetchMock: Mock;

  const buildService = (isTestnet = true): LighterClientService =>
    new LighterClientService(createMockInfrastructure(), { isTestnet });

  const mockJsonResponse = (
    payload: unknown,
    ok = true,
    status = 200,
  ): { ok: boolean; status: number; headers: Headers; json: Mock } => ({
    ok,
    status,
    headers: new Headers(),
    json: vi.fn().mockResolvedValue(payload),
  });

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  describe('lossless native edit reads', () => {
    const raw =
      '{"code":200,"orders":[{"order_index":288230376151711745,"client_order_index":1,"market_index":1,"owner_account_index":28,"initial_base_amount":"0.001","remaining_base_amount":"0.001","filled_base_amount":"0","price":"90000","is_ask":false,"type":"limit","time_in_force":"good-till-time","reduce_only":0,"status":"open","order_expiry":0,"timestamp":1700000000}]}';
    it('preserves a raw unquoted int64 venue identity in active reads', async () => {
      fetchMock.mockResolvedValue({
        ok: true,
        status: 200,
        text: vi.fn().mockResolvedValue(raw),
      });
      const result = await buildService().getEditableOrders(28, 'auth');
      expect(result.orders[0].orderIndex).toBe('288230376151711745');
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/api/v1/accountActiveOrders?account_index=28'),
        expect.any(Object),
      );
    });
    it('reconciles with the documented client-order lookup rather than venue IDs', async () => {
      fetchMock.mockResolvedValue({
        ok: true,
        status: 200,
        text: vi.fn().mockResolvedValue(raw),
      });
      await buildService().getEditableOrders(28, 'auth', ['1']);
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining(
          '/api/v1/accountOrders?account_index=28&client_order_indexes=1',
        ),
        expect.any(Object),
      );
      await expect(
        buildService().getEditableOrders(28, 'auth', ['288230376151711745']),
      ).rejects.toThrow(Error);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
    it('refuses distinct wire keys that collapse to the same financial identity', async () => {
      fetchMock.mockResolvedValue({
        ok: true,
        status: 200,
        text: vi
          .fn()
          .mockResolvedValue(
            raw.replace(
              '"client_order_index":1',
              '"client_order_index":1,"clientOrderIndex":2',
            ),
          ),
      });
      await expect(
        buildService().getEditableOrders(28, 'auth'),
      ).rejects.toThrow('Ambiguous Lighter response keys');
    });
    it.each(['1.00000000000000001', '1152921504606846976'])(
      'rejects lossy or out-of-range order identity %s',
      async (id) => {
        fetchMock.mockResolvedValue({
          ok: true,
          status: 200,
          text: vi
            .fn()
            .mockResolvedValue(raw.replace('288230376151711745', id)),
        });
        await expect(
          buildService().getEditableOrders(28, 'auth'),
        ).rejects.toThrow(Error);
      },
    );
  });

  describe('post-only book reads', () => {
    it('requests a bounded fresh public book and validates its full order identities', async () => {
      const row = {
        order_index: 5,
        order_id: '5',
        owner_account_index: 28,
        initial_base_amount: '1',
        remaining_base_amount: '1',
        price: '100',
        order_expiry: 0,
        transaction_time: 1,
      };
      fetchMock.mockResolvedValue(
        mockJsonResponse({
          code: 200,
          total_bids: 1,
          total_asks: 0,
          bids: [row],
          asks: [],
        }),
      );
      expect(await buildService().getOrderBookOrders(1)).toMatchObject({
        totalBids: 1,
        bids: [{ orderId: '5', ownerAccountIndex: 28 }],
      });
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining(
          '/api/v1/orderBookOrders?market_id=1&limit=250',
        ),
        expect.anything(),
      );
    });
    it.each([-1, 32768, 1.5])(
      'refuses invalid market %s without transport',
      async (id) => {
        await expect(buildService().getOrderBookOrders(id)).rejects.toThrow(
          'market',
        );
        expect(fetchMock).not.toHaveBeenCalled();
      },
    );
    it('rejects malformed public book levels', async () => {
      fetchMock.mockResolvedValue(
        mockJsonResponse({
          code: 200,
          total_bids: 1,
          total_asks: 0,
          bids: [{ price: 'garbage' }],
          asks: [],
        }),
      );
      await expect(buildService().getOrderBookOrders(1)).rejects.toThrow(
        'Lighter',
      );
    });
  });

  describe('network resolution', () => {
    it('uses the testnet base URL in testnet mode', () => {
      expect(buildService(true).baseUrl).toBe(
        'https://api.testnet.lighter.xyz',
      );
      expect(buildService(true).network).toBe('testnet');
    });

    it('uses the mainnet base URL in mainnet mode', () => {
      expect(buildService(false).baseUrl).toBe(
        'https://mainnet.zklighter.elliot.ai',
      );
      expect(buildService(false).network).toBe('mainnet');
    });
  });

  describe('getOrderBooks', () => {
    it('fetches and caches market metadata', async () => {
      fetchMock.mockResolvedValue(
        mockJsonResponse({ code: 200, orderBooks: [ORDER_BOOK] }),
      );
      const service = buildService();

      const first = await service.getOrderBooks();
      const second = await service.getOrderBooks();

      expect(first).toStrictEqual([ORDER_BOOK]);
      expect(second).toStrictEqual([ORDER_BOOK]);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledWith(
        'https://api.testnet.lighter.xyz/api/v1/orderBooks',
        expect.objectContaining({ method: 'GET' }),
      );
    });

    it('refetches when forceRefresh is set', async () => {
      fetchMock.mockResolvedValue(
        mockJsonResponse({ code: 200, orderBooks: [ORDER_BOOK] }),
      );
      const service = buildService();
      await service.getOrderBooks();
      await service.getOrderBooks(true);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('accepts zero minimum amounts reported for inactive markets', async () => {
      const inactiveMarket = {
        ...ORDER_BOOK,
        status: 'inactive',
        minBaseAmount: '0.0000',
        minQuoteAmount: '0.000000',
      };
      fetchMock.mockResolvedValue(
        mockJsonResponse({ code: 200, orderBooks: [inactiveMarket] }),
      );

      const markets = await buildService(false).getOrderBooks();

      expect(markets).toStrictEqual([inactiveMarket]);
    });

    it.each(['minBaseAmount', 'minQuoteAmount'] as const)(
      'rejects a zero %s for an active market',
      async (field) => {
        fetchMock.mockResolvedValue(
          mockJsonResponse({
            code: 200,
            orderBooks: [{ ...ORDER_BOOK, [field]: '0.0000' }],
          }),
        );

        await expect(buildService().getOrderBooks()).rejects.toThrow(
          'Invalid Lighter venue data',
        );
      },
    );

    it('rejects negative minimum amounts for inactive markets', async () => {
      fetchMock.mockResolvedValue(
        mockJsonResponse({
          code: 200,
          orderBooks: [
            { ...ORDER_BOOK, status: 'inactive', minBaseAmount: '-0.0001' },
          ],
        }),
      );

      await expect(buildService().getOrderBooks()).rejects.toThrow(
        'Invalid Lighter venue data',
      );
    });
  });

  describe('getOrderBookDetails', () => {
    it('accepts zero margin fractions reported for inactive markets', async () => {
      const inactiveMarket = {
        ...ORDER_BOOK_DETAIL,
        status: 'inactive',
        minBaseAmount: '0.0000',
        minQuoteAmount: '0.000000',
        defaultInitialMarginFraction: 0,
        minInitialMarginFraction: 0,
        maintenanceMarginFraction: 0,
      };
      fetchMock.mockResolvedValue(
        mockJsonResponse({ code: 200, orderBookDetails: [inactiveMarket] }),
      );

      const response = await buildService(false).getOrderBookDetails();

      expect(response).toStrictEqual({
        code: 200,
        orderBookDetails: [inactiveMarket],
      });
    });

    it.each([
      'defaultInitialMarginFraction',
      'minInitialMarginFraction',
      'maintenanceMarginFraction',
    ] as const)('rejects a zero %s for an active market', async (field) => {
      fetchMock.mockResolvedValue(
        mockJsonResponse({
          code: 200,
          orderBookDetails: [{ ...ORDER_BOOK_DETAIL, [field]: 0 }],
        }),
      );

      await expect(buildService().getOrderBookDetails()).rejects.toThrow(
        'Invalid Lighter venue data',
      );
    });
  });

  describe('getTx', () => {
    it('returns the transaction payload on 200', async () => {
      fetchMock.mockResolvedValue(
        mockJsonResponse({
          code: 200,
          hash: 'aabbccdd',
          account_index: 28,
          api_key_index: 7,
          nonce: 42,
          status: 2,
        }),
      );
      const service = buildService();
      const tx = await service.getTx('aabbccdd');
      expect(tx).toMatchObject({
        code: 200,
        hash: 'aabbccdd',
        accountIndex: 28,
        apiKeyIndex: 7,
        nonce: 42,
      });
      expect(fetchMock).toHaveBeenCalledWith(
        'https://api.testnet.lighter.xyz/api/v1/tx?by=hash&value=aabbccdd',
        expect.objectContaining({ method: 'GET' }),
      );
    });

    it('resolves NULL only for the venue-confirmed not-found code 21500', async () => {
      fetchMock.mockResolvedValue(
        mockJsonResponse(
          { code: 21500, message: 'transaction not found' },
          false,
          400,
        ),
      );
      const service = buildService();
      expect(await service.getTx('aabbccdd')).toBeNull();
    });

    it('rethrows other API errors and transport failures (ambiguity, not non-acceptance)', async () => {
      fetchMock.mockResolvedValue(
        mockJsonResponse({ code: 21999, message: 'rate limited' }, false, 429),
      );
      const service = buildService();
      await expect(service.getTx('aabbccdd')).rejects.toThrow('rate limited');
      fetchMock.mockRejectedValue(new Error('socket hang up'));
      await expect(service.getTx('aabbccdd')).rejects.toThrow('socket hang up');
    });

    it('rejects malformed successful transaction payloads', async () => {
      fetchMock.mockResolvedValue(
        mockJsonResponse({
          code: 200,
          hash: 'aabbccdd',
          account_index: 28,
          api_key_index: 7,
          nonce: '42',
          status: 2,
        }),
      );

      await expect(buildService().getTx('aabbccdd')).rejects.toThrow(
        'Invalid Lighter venue data',
      );
    });
  });

  describe('getInactiveOrders pagination', () => {
    it('encodes limit, cursor and market_id query params', async () => {
      fetchMock.mockResolvedValue(mockJsonResponse({ code: 200, orders: [] }));
      const service = buildService();
      await service.getInactiveOrders(28, 'auth-token', 100, 'abc/def', 2);
      expect(fetchMock).toHaveBeenCalledWith(
        'https://api.testnet.lighter.xyz/api/v1/accountInactiveOrders?account_index=28&limit=100&cursor=abc%2Fdef&market_id=2',
        expect.objectContaining({ method: 'GET' }),
      );
    });
  });

  describe('order filled amounts', () => {
    const order = {
      order_index: 12345,
      client_order_index: 999,
      market_index: 1,
      owner_account_index: 28,
      initial_base_amount: '0.5',
      remaining_base_amount: '0',
      price: '90000',
      is_ask: false,
      type: 'limit',
      time_in_force: 'good-till-time',
      reduce_only: 0,
      status: 'canceled',
      order_expiry: 0,
      timestamp: 1700000000,
    };

    it.each(['getActiveOrders', 'getInactiveOrders'] as const)(
      'accepts zero native attached children with explicit parent linkage through %s',
      async (method) => {
        fetchMock.mockResolvedValue(
          mockJsonResponse({
            code: 200,
            orders: [
              {
                ...order,
                initial_base_amount: '0',
                remaining_base_amount: '0',
                type: 'stop-loss',
                reduce_only: 1,
                parent_order_index: 100,
                trigger_price: '80000',
                status: 'pending',
              },
            ],
          }),
        );
        const result = await buildService()[method](28, 'auth-token');
        expect(result.orders[0]).toMatchObject({
          initialBaseAmount: '0',
          parentOrderIndex: 100,
          status: 'pending',
        });
      },
    );

    it.each([
      { type: 'limit' },
      { reduce_only: 0 },
      { parent_order_index: undefined },
      { parent_order_index: 0 },
      { initial_base_amount: '-1' },
    ])('refuses an unproven zero-size child: %j', async (invalid) => {
      fetchMock.mockResolvedValue(
        mockJsonResponse({
          code: 200,
          orders: [
            {
              ...order,
              initial_base_amount: '0',
              remaining_base_amount: '0',
              type: 'stop-loss',
              reduce_only: 1,
              parent_order_index: 100,
              trigger_price: '80000',
              status: 'pending',
              ...invalid,
            },
          ],
        }),
      );
      await expect(
        buildService().getActiveOrders(28, 'auth-token'),
      ).rejects.toThrow('Invalid Lighter venue data');
    });

    it.each(['0', '0.2', undefined])(
      'accepts reported filled amount %s',
      async (filledBaseAmount) => {
        fetchMock.mockResolvedValue(
          mockJsonResponse({
            code: 200,
            orders: [{ ...order, filled_base_amount: filledBaseAmount }],
          }),
        );

        const result = await buildService().getInactiveOrders(28, 'auth-token');

        expect(result.orders).toHaveLength(1);
        expect(result.orders[0]).toMatchObject({
          remainingBaseAmount: '0',
          filledBaseAmount,
        });
      },
    );

    it.each(['-0.1', 'NaN', '0.1invalid', '', 0, null])(
      'rejects malformed reported filled amount %s',
      async (filledBaseAmount) => {
        fetchMock.mockResolvedValue(
          mockJsonResponse({
            code: 200,
            orders: [{ ...order, filled_base_amount: filledBaseAmount }],
          }),
        );

        await expect(
          buildService().getInactiveOrders(28, 'auth-token'),
        ).rejects.toThrow('Invalid Lighter venue data');
      },
    );
  });

  describe('native TWAP exact reads', () => {
    it('queries exact client IDs with explicit account and authorization', async () => {
      fetchMock.mockResolvedValue(mockJsonResponse({ code: 200, orders: [] }));
      await buildService().getOrdersByClientIds(28, 'auth-token', ['12', '34']);
      expect(fetchMock).toHaveBeenCalledWith(
        'https://api.testnet.lighter.xyz/api/v1/accountOrders?account_index=28&client_order_indexes=12%2C34',
        expect.objectContaining({ headers: { authorization: 'auth-token' } }),
      );
    });

    it.each(
      [
        [],
        ['1tail'],
        ['281474976710656'],
        ['01'],
        ['1', '1'],
        Array.from({ length: 21 }, (_, index) => String(index + 1)),
      ].map((ids) => [ids]),
    )(
      'rejects invalid exact client ID lists %j before transport',
      async (ids) => {
        await expect(
          buildService().getOrdersByClientIds(28, 'auth-token', ids),
        ).rejects.toThrow('client order');
        expect(fetchMock).not.toHaveBeenCalled();
      },
    );

    it('queries unaggregated trades by exact order ID', async () => {
      fetchMock.mockResolvedValue(mockJsonResponse({ code: 200, trades: [] }));
      await buildService().getTrades(28, 'auth-token', {
        limit: 100,
        marketId: 4097,
        orderIndex: '1152921504606846975',
        aggregate: false,
      });
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining(
          '&order_index=1152921504606846975&aggregate=false',
        ),
        expect.anything(),
      );
    });
  });

  describe('getRecentTrades', () => {
    const PUBLIC_TRADE_WIRE = {
      trade_id: 2154393,
      trade_id_str: '2154393',
      tx_hash: 'a713',
      type: 'trade',
      market_id: 1,
      size: '0.00020',
      price: '73504.0',
      is_maker_ask: false,
      timestamp: 1700000000000,
      // Account-specific fields the public feed does not read, in a shape
      // the account trade decoder would reject.
      taker_fee: 'not-a-number',
    };

    it('reads the market without auth and keeps only the fields it reads', async () => {
      fetchMock.mockResolvedValue(
        mockJsonResponse({ code: 200, trades: [PUBLIC_TRADE_WIRE] }),
      );

      const response = await buildService(false).getRecentTrades(1, 20);

      expect(fetchMock).toHaveBeenCalledWith(
        'https://mainnet.zklighter.elliot.ai/api/v1/recentTrades?market_id=1&limit=20',
        expect.objectContaining({ method: 'GET', headers: undefined }),
      );
      expect(response.trades[0]).toMatchObject({
        tradeId: 2154393,
        tradeIdStr: '2154393',
        txHash: 'a713',
        marketId: 1,
        size: '0.00020',
        price: '73504.0',
        isMakerAsk: false,
        timestamp: 1700000000000,
      });
    });

    it('rejects a malformed public trade', async () => {
      fetchMock.mockResolvedValue(
        mockJsonResponse({
          code: 200,
          trades: [{ ...PUBLIC_TRADE_WIRE, price: '-1' }],
        }),
      );

      await expect(buildService().getRecentTrades(1, 20)).rejects.toThrow(
        'Invalid Lighter venue data',
      );
    });

    it.each([0, 101, 1.5])(
      'rejects limit %s outside the venue range without a request',
      async (limit) => {
        await expect(buildService().getRecentTrades(1, limit)).rejects.toThrow(
          'Invalid Lighter recent trades limit',
        );
        expect(fetchMock).not.toHaveBeenCalled();
      },
    );
  });

  describe('getTrades', () => {
    it.each([
      { taker_position_sign_changed: undefined },
      { maker_position_sign_changed: undefined },
      {
        taker_position_sign_changed: undefined,
        maker_position_sign_changed: undefined,
        ask_account_pnl: undefined,
        bid_account_pnl: undefined,
      },
    ])('accepts omitted optional trade fields %j', async (omitted) => {
      fetchMock.mockResolvedValue(
        mockJsonResponse({
          code: 200,
          trades: [{ ...VALID_TRADE_WIRE, ...omitted }],
        }),
      );

      const response = await buildService().getTrades(28, 'auth-token', {
        limit: 50,
      });

      expect(response.trades).toHaveLength(1);
      expect(response.trades[0].tradeId).toBe(VALID_TRADE_WIRE.trade_id);
    });

    it('accepts a captured mainnet row whose order ids exceed the safe-integer range with their exact string forms', async () => {
      // Recorded verbatim from GET /api/v1/trades (2026-12-09): the ask id
      // (51228445837383122) parses to a rounded double, so the row is only
      // validable through its paired decimal-string identities.
      fetchMock.mockResolvedValue(
        mockJsonResponse({
          code: 200,
          trades: [CAPTURED_MAINNET_50_TICK_TRADE_WIRE],
        }),
      );

      const response = await buildService().getTrades(28, 'auth-token', {
        limit: 50,
      });

      expect(response.trades).toHaveLength(1);
      expect(response.trades[0].askIdStr).toBe('51228445837383122');
      expect(response.trades[0].bidIdStr).toBe('51509920659134609');
    });

    it('rejects an order id beyond the safe-integer range without its exact string form', async () => {
      fetchMock.mockResolvedValue(
        mockJsonResponse({
          code: 200,
          trades: [
            {
              ...CAPTURED_MAINNET_50_TICK_TRADE_WIRE,
              ask_id_str: undefined,
            },
          ],
        }),
      );

      await expect(
        buildService().getTrades(28, 'auth-token', { limit: 50 }),
      ).rejects.toThrow('Invalid Lighter venue data');
    });

    it.each([null, 'false', 0])(
      'rejects malformed supplied maker sign flag %s',
      async (flag) => {
        fetchMock.mockResolvedValue(
          mockJsonResponse({
            code: 200,
            trades: [
              { ...VALID_TRADE_WIRE, maker_position_sign_changed: flag },
            ],
          }),
        );

        await expect(
          buildService().getTrades(28, 'auth-token', { limit: 50 }),
        ).rejects.toThrow('Invalid Lighter venue data');
      },
    );

    it('encodes cursor, from, and market filters', async () => {
      fetchMock.mockResolvedValue(
        mockJsonResponse({ code: 200, next_cursor: 'next', trades: [] }),
      );
      const service = buildService();
      await service.getTrades(28, 'auth-token', {
        limit: 100,
        cursor: 'abc/def',
        from: 42,
        marketId: 3,
      });
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining(
          'limit=100&account_index=28&market_type=perp&cursor=abc%2Fdef&from=42&market_id=3',
        ),
        expect.objectContaining({ method: 'GET' }),
      );
    });

    it('rejects malformed financial fields in a successful trade payload', async () => {
      fetchMock.mockResolvedValue(
        mockJsonResponse({
          code: 200,
          trades: [
            {
              trade_id: 1,
              type: 'trade',
              market_id: 1,
              size: '1oops',
              price: '90000',
              ask_id: 10,
              bid_id: 11,
              ask_account_id: 28,
              bid_account_id: 99,
              timestamp: 1700000000000,
              ask_account_pnl: '0',
              bid_account_pnl: '0',
            },
          ],
        }),
      );

      await expect(
        buildService().getTrades(28, 'auth-token', { limit: 50 }),
      ).rejects.toThrow('Invalid Lighter venue data');
    });

    it.each([
      ['negative size', { size: '-0.1' }],
      ['zero price', { price: '0' }],
      ['missing maker role', { is_maker_ask: undefined }],
      [
        'malformed position sign context',
        { taker_position_sign_changed: 'false' },
      ],
      // A signed position-before is valid (live mainnet rows carry
      // negative shorts), so only a malformed VALUE rejects here.
      [
        'malformed position magnitude',
        { taker_position_size_before: '-0.1oops' },
      ],
    ])('rejects %s in a trade payload', async (_label, override) => {
      fetchMock.mockResolvedValue(
        mockJsonResponse({
          code: 200,
          trades: [{ ...VALID_TRADE_WIRE, ...override }],
        }),
      );

      await expect(
        buildService().getTrades(28, 'auth-token', { limit: 50 }),
      ).rejects.toThrow('Invalid Lighter venue data');
    });

    it('accepts omitted account pnl fields for later participant-side validation', async () => {
      const {
        ask_account_pnl: _askPnl,
        bid_account_pnl: _bidPnl,
        ...trade
      } = VALID_TRADE_WIRE;
      fetchMock.mockResolvedValue(
        mockJsonResponse({
          code: 200,
          trades: [trade],
        }),
      );

      const response = await buildService().getTrades(28, 'auth-token', {
        limit: 50,
      });

      expect(response.trades).toHaveLength(1);
      expect(response.trades[0]).not.toHaveProperty('askAccountPnl');
      expect(response.trades[0]).not.toHaveProperty('bidAccountPnl');
    });
  });

  describe('financial history decoders', () => {
    it('sends funding bounds and an encoded cursor, and decodes the next cursor', async () => {
      fetchMock.mockResolvedValueOnce(
        mockJsonResponse({
          code: 200,
          position_fundings: [],
          next_cursor: 'following-page=',
        }),
      );

      const result = await buildService().getPositionFundings(
        28,
        'auth-token',
        {
          limit: 100,
          cursor: 'current+/=',
          startTimestamp: 1796605200,
          endTimestamp: 1796608800,
        },
      );

      expect(result).toStrictEqual({
        code: 200,
        positionFundings: [],
        nextCursor: 'following-page=',
      });
      const requestUrl = fetchMock.mock.calls[0][0];
      expect(requestUrl).toContain('&start_timestamp=1796605200');
      expect(requestUrl).toContain('&end_timestamp=1796608800');
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('&cursor=current%2B%2F%3D'),
        expect.objectContaining({
          headers: expect.objectContaining({ authorization: 'auth-token' }),
        }),
      );
    });

    it('rejects malformed funding, deposit, withdrawal, and transfer amounts', async () => {
      const service = buildService();
      fetchMock.mockResolvedValueOnce(
        mockJsonResponse({
          code: 200,
          position_fundings: [
            {
              timestamp: 1,
              market_id: 1,
              funding_id: 1,
              change: '0.1',
              rate: '0.001',
              position_size: '-1',
              position_side: 'long',
            },
          ],
        }),
      );
      await expect(
        service.getPositionFundings(28, 'auth-token'),
      ).rejects.toThrow('Invalid Lighter venue data');

      fetchMock.mockResolvedValueOnce(
        mockJsonResponse({
          code: 200,
          deposits: [
            {
              id: '1',
              asset_id: 3,
              amount: '-1',
              timestamp: 1,
              status: 'completed',
              l1_tx_hash: '0xdep',
            },
          ],
        }),
      );
      await expect(
        service.getDepositHistory(28, '0xabc', 'auth-token'),
      ).rejects.toThrow('Invalid Lighter venue data');

      fetchMock.mockResolvedValueOnce(
        mockJsonResponse({
          code: 200,
          withdraws: [
            {
              id: '2',
              asset_id: 3,
              amount: '-1',
              timestamp: 1,
              status: 'completed',
              type: 'secure',
              l1_tx_hash: '0xwit',
            },
          ],
        }),
      );
      await expect(
        service.getWithdrawHistory(28, 'auth-token'),
      ).rejects.toThrow('Invalid Lighter venue data');

      fetchMock.mockResolvedValueOnce(
        mockJsonResponse({
          code: 200,
          transfers: [
            {
              id: '3',
              asset_id: 3,
              amount: '1',
              fee: '-0.1',
              timestamp: 1,
              type: 'L2TransferOutflow',
              from_l1_address: '0xabc',
              to_l1_address: '0xdef',
              from_account_index: 28,
              to_account_index: 29,
              tx_hash: '0xtransfer',
            },
          ],
        }),
      );
      await expect(
        service.getTransferHistory(28, 'auth-token'),
      ).rejects.toThrow('Invalid Lighter venue data');

      fetchMock.mockResolvedValueOnce(
        mockJsonResponse({
          code: 200,
          transfers: [
            {
              id: '4',
              asset_id: 3,
              amount: '1',
              fee: '0',
              timestamp: 1,
              type: 'L2TransferRebate',
              from_l1_address: '0xabc',
              to_l1_address: '0xdef',
              from_account_index: 28,
              to_account_index: 29,
              tx_hash: '0xunknown',
            },
          ],
        }),
      );
      await expect(
        service.getTransferHistory(28, 'auth-token'),
      ).rejects.toThrow('Invalid Lighter venue data');
    });

    it('rejects margin fractions above 10000', async () => {
      fetchMock.mockResolvedValueOnce(
        mockJsonResponse({
          code: 200,
          order_book_details: [
            {
              ...ORDER_BOOK,
              last_trade_price: 100000,
              default_initial_margin_fraction: 10001,
              min_initial_margin_fraction: 10001,
              maintenance_margin_fraction: 10001,
              daily_trades_count: 1,
              daily_base_token_volume: 1,
              daily_quote_token_volume: 1,
              daily_price_low: 1,
              daily_price_high: 1,
              daily_price_change: 0,
              open_interest: 1,
              daily_chart: {},
            },
          ],
        }),
      );
      const service = buildService();
      await expect(service.getOrderBookDetails()).rejects.toThrow(
        'Invalid Lighter venue data',
      );
    });

    it.each([Number.MIN_VALUE, 1.5])(
      'rejects non-integer margin fraction %p',
      async (marginFraction) => {
        fetchMock.mockResolvedValueOnce(
          mockJsonResponse({
            code: 200,
            order_book_details: [
              {
                ...ORDER_BOOK,
                last_trade_price: 100000,
                default_initial_margin_fraction: marginFraction,
                min_initial_margin_fraction: marginFraction,
                maintenance_margin_fraction: marginFraction,
                daily_trades_count: 1,
                daily_base_token_volume: 1,
                daily_quote_token_volume: 1,
                daily_price_low: 1,
                daily_price_high: 1,
                daily_price_change: 0,
                open_interest: 1,
                daily_chart: {},
              },
            ],
          }),
        );
        await expect(buildService().getOrderBookDetails()).rejects.toThrow(
          'Invalid Lighter venue data',
        );
      },
    );
  });

  describe('error handling', () => {
    it('throws LighterApiError on application-level error codes', async () => {
      fetchMock.mockResolvedValue(
        mockJsonResponse({ code: 21100, message: 'account not found' }),
      );
      const service = buildService();
      await expect(service.getAccountByIndex(999999)).rejects.toThrow(
        LighterApiError,
      );
      await expect(service.getAccountByIndex(999999)).rejects.toThrow(
        'account not found',
      );
    });

    it('throws LighterApiError on non-2xx HTTP responses', async () => {
      fetchMock.mockResolvedValue(
        mockJsonResponse({ code: 500, message: 'boom' }, false, 500),
      );
      const service = buildService();
      await expect(service.getOrderBookDetails()).rejects.toThrow('boom');
    });

    it('wraps network failures in LighterApiError', async () => {
      fetchMock.mockRejectedValue(new Error('socket hang up'));
      const service = buildService();
      await expect(service.getOrderBooks()).rejects.toThrow('socket hang up');
    });
  });

  describe('account endpoints', () => {
    it('queries accounts by L1 address', async () => {
      fetchMock.mockResolvedValue(
        mockJsonResponse({ code: 200, l1Address: '0xabc', subAccounts: [] }),
      );
      const service = buildService();
      await service.getAccountsByL1Address('0xabc');
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/api/v1/accountsByL1Address?l1_address=0xabc'),
        expect.anything(),
      );
    });

    it('accepts sparse account-discovery balances without weakening full account reads', async () => {
      const discoveryAccount = {
        code: 0,
        account_type: 0,
        index: 629696,
        l1_address: '0xabc',
        cancel_all_time: 0,
        total_order_count: 0,
        pending_order_count: 0,
        status: 0,
        collateral: '5.000000',
        available_balance: '',
      };
      fetchMock.mockResolvedValueOnce(
        mockJsonResponse({
          code: 200,
          l1_address: '0xabc',
          sub_accounts: [discoveryAccount],
        }),
      );
      const service = buildService(false);

      const discovered = await service.getAccountsByL1Address('0xabc');
      expect(discovered).toStrictEqual(
        expect.objectContaining({
          subAccounts: [
            expect.objectContaining({
              accountType: 0,
              index: 629696,
              l1Address: '0xabc',
            }),
          ],
        }),
      );

      fetchMock.mockResolvedValueOnce(
        mockJsonResponse({ code: 200, accounts: [discoveryAccount] }),
      );
      await expect(service.getAccountByIndex(629696)).rejects.toThrow(
        'Invalid Lighter venue data',
      );
    });

    it.each([
      { pending_order_count: -1 },
      { position_tied_order_count: 0.5 },
      { allocated_margin: '-1' },
      { allocated_margin: '5USDC' },
    ])(
      'rejects malformed collateral and pending inventory fields %j',
      async (change) => {
        fetchMock.mockResolvedValue(
          mockJsonResponse({
            code: 200,
            accounts: [
              {
                code: 200,
                account_type: 0,
                index: 28,
                l1_address: '0xabc',
                cancel_all_time: 0,
                total_order_count: 0,
                pending_order_count: 0,
                status: 1,
                collateral: '10000',
                available_balance: '9000',
                positions: [
                  {
                    market_id: 1,
                    symbol: 'BTC',
                    initial_margin_fraction: '20',
                    open_order_count: 0,
                    sign: 1,
                    position: '0.1',
                    avg_entry_price: '100000',
                    position_value: '10000',
                    unrealized_pnl: '0',
                    realized_pnl: '0',
                    liquidation_price: '80000',
                    margin_mode: 1,
                    ...change,
                  },
                ],
              },
            ],
          }),
        );
        await expect(buildService().getAccountByIndex(28)).rejects.toThrow(
          'Invalid Lighter venue data',
        );
      },
    );

    it('accepts a flat account row with no initial margin fraction', async () => {
      fetchMock.mockResolvedValue(
        mockJsonResponse({
          code: 200,
          accounts: [
            {
              code: 200,
              account_type: 0,
              index: 28,
              l1_address: '0xabc',
              cancel_all_time: 0,
              total_order_count: 0,
              pending_order_count: 0,
              status: 1,
              cross_asset_value: '9500.000000',
              collateral: '10000',
              available_balance: '10000',
              positions: [
                {
                  market_id: 1,
                  symbol: 'BTC',
                  open_order_count: 0,
                  sign: 1,
                  position: '0',
                  avg_entry_price: '0',
                  position_value: '0',
                  unrealized_pnl: '0',
                  realized_pnl: '0',
                  liquidation_price: '0',
                },
              ],
            },
          ],
        }),
      );
      const account = await buildService().getAccountByIndex(28);
      expect(account.accounts[0].crossAssetValue).toBe('9500.000000');
      expect(account.accounts[0].positions?.[0]).toMatchObject({
        position: '0',
      });
      expect(
        account.accounts[0].positions?.[0].initialMarginFraction,
      ).toBeUndefined();
    });

    it('decodes the account trading mode and margin assets', async () => {
      fetchMock.mockResolvedValue(
        mockJsonResponse({
          code: 200,
          accounts: [
            {
              code: 200,
              account_type: 0,
              index: 28,
              l1_address: '0xabc',
              cancel_all_time: 0,
              total_order_count: 0,
              pending_order_count: 0,
              status: 1,
              account_trading_mode: 1,
              collateral: '10000',
              available_balance: '10000',
              assets: [
                {
                  symbol: 'ETH',
                  asset_id: 1,
                  balance: '1.000000',
                  locked_balance: '0.000000',
                  margin_mode: 'enabled',
                  margin_balance: '1.000000',
                  multiplier: '0.800000',
                },
              ],
            },
          ],
        }),
      );
      const account = await buildService().getAccountByIndex(28);
      expect(account.accounts[0].accountTradingMode).toBe(1);
      expect(account.accounts[0].assets).toStrictEqual([
        expect.objectContaining({
          symbol: 'ETH',
          assetId: 1,
          marginMode: 'enabled',
        }),
      ]);
    });

    it('queries the account by index', async () => {
      fetchMock.mockResolvedValue(
        mockJsonResponse({ code: 200, accounts: [] }),
      );
      const service = buildService();
      await service.getAccountByIndex(28);
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/api/v1/account?by=index&value=28'),
        expect.anything(),
      );
    });

    it('queries api keys and next nonce', async () => {
      fetchMock.mockResolvedValue(
        mockJsonResponse({ code: 200, apiKeys: [], nonce: 5 }),
      );
      const service = buildService();
      await service.getApiKeys(28, 7);
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining(
          '/api/v1/apikeys?account_index=28&api_key_index=7',
        ),
        expect.anything(),
      );
      await service.getNextNonce(28, 7);
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining(
          '/api/v1/nextNonce?account_index=28&api_key_index=7',
        ),
        expect.anything(),
      );
    });

    it('rejects malformed successful nonce, account, market, and order payloads', async () => {
      const service = buildService();

      fetchMock.mockResolvedValueOnce(
        mockJsonResponse({ code: 200, nonce: '5' }),
      );
      await expect(service.getNextNonce(28, 7)).rejects.toThrow(
        'Invalid Lighter venue data',
      );

      fetchMock.mockResolvedValueOnce(
        mockJsonResponse({ code: 200, accounts: [{}] }),
      );
      await expect(service.getAccountByIndex(28)).rejects.toThrow(
        'Invalid Lighter venue data',
      );

      fetchMock.mockResolvedValueOnce(
        mockJsonResponse({ code: 200, order_books: [{}] }),
      );
      await expect(service.getOrderBooks(true)).rejects.toThrow(
        'Invalid Lighter venue data',
      );

      fetchMock.mockResolvedValueOnce(
        mockJsonResponse({ code: 200, orders: [{}] }),
      );
      await expect(
        service.getActiveOrders(28, 'auth-token-value'),
      ).rejects.toThrow('Invalid Lighter venue data');
    });

    it('rejects financial values outside their endpoint domains', async () => {
      const service = buildService();
      fetchMock.mockResolvedValueOnce(
        mockJsonResponse({
          code: 200,
          accounts: [
            {
              code: 200,
              account_type: 0,
              index: 28,
              l1_address: '0xabc',
              cancel_all_time: 0,
              total_order_count: 0,
              pending_order_count: 0,
              status: 1,
              collateral: '-1',
              available_balance: '0',
            },
          ],
        }),
      );
      await expect(service.getAccountByIndex(28)).rejects.toThrow(
        'Invalid Lighter venue data',
      );

      fetchMock.mockResolvedValueOnce(
        mockJsonResponse({
          code: 200,
          order_books: [{ ...ORDER_BOOK, min_base_amount: '-0.0002' }],
        }),
      );
      await expect(service.getOrderBooks(true)).rejects.toThrow(
        'Invalid Lighter venue data',
      );
    });

    it('passes the auth token as authorization header for active orders', async () => {
      fetchMock.mockResolvedValue(mockJsonResponse({ code: 200, orders: [] }));
      const service = buildService();
      await service.getActiveOrders(28, 'auth-token-value');
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining(
          '/api/v1/accountActiveOrders?account_index=28&market_id=255',
        ),
        expect.objectContaining({
          headers: { authorization: 'auth-token-value' },
        }),
      );
    });
  });

  describe('wire-format conversion', () => {
    it('converts snake_case wire keys to camelCase at the fetch boundary', async () => {
      fetchMock.mockResolvedValue(
        mockJsonResponse({
          code: 200,
          // Raw zkLighter wire format (snake_case).
          order_books: [
            {
              symbol: 'BTC',
              market_id: 1,
              market_type: 'perp',
              status: 'active',
              taker_fee: '0.0000',
              maker_fee: '0.0000',
              min_base_amount: '0.00020',
              min_quote_amount: '10.000000',
              supported_size_decimals: 5,
              supported_price_decimals: 1,
              supported_quote_decimals: 6,
            },
          ],
        }),
      );
      const service = buildService();
      const markets = await service.getOrderBooks();
      expect(markets[0]).toMatchObject({
        symbol: 'BTC',
        marketId: 1,
        minBaseAmount: '0.00020',
        supportedSizeDecimals: 5,
      });
    });
  });

  describe('sendTxBatch', () => {
    it('posts parallel form-encoded arrays without altering signed payloads', async () => {
      fetchMock.mockResolvedValue(
        mockJsonResponse({ code: 200, tx_hash: ['a', 'b'] }),
      );
      const infos = ['{"sig":"+&="}', '{"Nonce":43}'];
      expect(await buildService().sendTxBatch([14, 15], infos)).toStrictEqual([
        'a',
        'b',
      ]);
      const [url, init] = fetchMock.mock.calls[0] as [
        string,
        { method: string; headers: Record<string, string>; body: string },
      ];
      expect(url).toBe('https://api.testnet.lighter.xyz/api/v1/sendTxBatch');
      expect(init.method).toBe('POST');
      expect(init.headers['content-type']).toBe(
        'application/x-www-form-urlencoded',
      );
      expect(Object.fromEntries(new URLSearchParams(init.body))).toStrictEqual({
        tx_types: '[14,15]',
        tx_infos: JSON.stringify(infos),
      });
    });

    it.each([
      {},
      { code: 200 },
      { code: 200, tx_hash: 'one' },
      { code: 200, tx_hash: [4] },
      { code: 400, message: 'rejected' },
    ])('rejects invalid success body %j', async (payload) => {
      fetchMock.mockResolvedValue(mockJsonResponse(payload));
      await expect(buildService().sendTxBatch([14], ['{}'])).rejects.toThrow(
        LighterApiError,
      );
    });

    it('rejects unpaired types and payloads before dispatch', async () => {
      await expect(buildService().sendTxBatch([14], [])).rejects.toThrow(
        'equal lengths',
      );
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('preserves the application code on a batch HTTP rejection', async () => {
      fetchMock.mockResolvedValue(
        mockJsonResponse({ code: 21100, message: 'Bad nonce' }, false, 400),
      );
      await expect(
        buildService().sendTxBatch([14], ['{}']),
      ).rejects.toMatchObject({
        code: 21100,
        message: 'Bad nonce',
      });
    });
  });

  describe('sendTx', () => {
    it('posts form-encoded tx_type and tx_info', async () => {
      fetchMock.mockResolvedValue(
        mockJsonResponse({ code: 200, txHash: '0xhash' }),
      );
      const service = buildService();
      const result = await service.sendTx(14, '{"foo":1}');

      expect(result.txHash).toBe('0xhash');
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe('https://api.testnet.lighter.xyz/api/v1/sendTx');
      expect(init.method).toBe('POST');
      expect(init.headers).toStrictEqual({
        'content-type': 'application/x-www-form-urlencoded',
      });
      expect(init.body).toBe(
        `tx_type=14&tx_info=${encodeURIComponent('{"foo":1}').replace(/%20/gu, '+')}`,
      );
    });
  });

  describe('changeAccountTier', () => {
    it('posts form-encoded account_index and new_tier with the account auth token', async () => {
      fetchMock.mockResolvedValue(mockJsonResponse({ code: 200 }));
      await buildService().changeAccountTier(
        768703,
        'auth-token',
        'metamask_base',
      );

      const [url, init] = fetchMock.mock.calls[0] as [
        string,
        { method: string; headers: Record<string, string>; body: string },
      ];
      expect(url).toBe(
        'https://api.testnet.lighter.xyz/api/v1/changeAccountTier',
      );
      expect(init.method).toBe('POST');
      expect(init.headers).toStrictEqual({
        'content-type': 'application/x-www-form-urlencoded',
        authorization: 'auth-token',
      });
      expect(Object.fromEntries(new URLSearchParams(init.body))).toStrictEqual({
        account_index: '768703',
        new_tier: 'metamask',
      });
    });

    it('accepts a bare success envelope', async () => {
      fetchMock.mockResolvedValue(
        mockJsonResponse({ code: 200, message: 'ok' }),
      );
      expect(
        await buildService().changeAccountTier(
          28,
          'auth-token',
          'metamask_base',
        ),
      ).toBeUndefined();
    });

    it('preserves the application code on a tier-change rejection', async () => {
      fetchMock.mockResolvedValue(
        mockJsonResponse(
          { code: 400, message: 'tier change not permitted' },
          false,
          400,
        ),
      );
      await expect(
        buildService().changeAccountTier(28, 'auth-token', 'metamask_base'),
      ).rejects.toMatchObject({
        name: 'LighterApiError',
        code: 400,
        message: 'tier change not permitted',
      });
    });

    it.each([
      'standard',
      'plus',
      'premium',
      'metamask_vip',
      'unknown',
    ] as const)(
      'refuses to dispatch a %p request without a confirmed new_tier value',
      async (tier) => {
        // The endpoint also moves accounts down: an unconfirmed value must
        // never reach the venue.
        await expect(
          buildService().changeAccountTier(28, 'auth-token', tier),
        ).rejects.toThrow('refusing to change the account tier');
        expect(fetchMock).not.toHaveBeenCalled();
      },
    );

    it.each([
      ['a negative account index', -1],
      ['a fractional account index', 1.5],
    ])('refuses %s before dispatch', async (_label, accountIndex) => {
      await expect(
        buildService().changeAccountTier(
          accountIndex,
          'auth-token',
          'metamask_base',
        ),
      ).rejects.toThrow('Invalid Lighter account index');
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('refuses an empty auth token before dispatch', async () => {
      await expect(
        buildService().changeAccountTier(28, '   ', 'metamask_base'),
      ).rejects.toThrow('Missing Lighter account auth token');
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('never logs the auth token when a request fails', async () => {
      const infrastructure = createMockInfrastructure();
      fetchMock.mockRejectedValue(new Error('network unreachable'));
      await expect(
        new LighterClientService(infrastructure, {
          isTestnet: true,
        }).changeAccountTier(28, 'auth-token', 'metamask_base'),
      ).rejects.toThrow('network unreachable');
      for (const call of (infrastructure.debugLogger.log as Mock).mock.calls) {
        expect(JSON.stringify(call)).not.toContain('auth-token');
      }
    });
  });
  describe('getSystemConfig', () => {
    it('reads the integrator fee caps from the public endpoint', async () => {
      fetchMock.mockResolvedValue(
        mockJsonResponse({
          code: 200,
          liquidity_pool_index: 281474976710654,
          max_integrator_spot_taker_fee: 10000,
          max_integrator_spot_maker_fee: 10000,
          max_integrator_perps_taker_fee: 1000,
          max_integrator_perps_maker_fee: 1000,
        }),
      );
      const config = await buildService().getSystemConfig();
      expect(fetchMock).toHaveBeenCalledWith(
        'https://api.testnet.lighter.xyz/api/v1/systemConfig',
        expect.objectContaining({ method: 'GET' }),
      );
      expect(config.maxIntegratorPerpsTakerFee).toBe(1000);
      expect(config.maxIntegratorPerpsMakerFee).toBe(1000);
      expect(config.maxIntegratorSpotTakerFee).toBe(10000);
      expect(config.maxIntegratorSpotMakerFee).toBe(10000);
    });

    it('treats absent caps as unavailable rather than zero', async () => {
      fetchMock.mockResolvedValue(mockJsonResponse({ code: 200 }));
      const config = await buildService().getSystemConfig();
      expect(config.maxIntegratorPerpsTakerFee).toBeUndefined();
      expect(config.maxIntegratorPerpsMakerFee).toBeUndefined();
    });

    it('rejects a malformed caps payload instead of parsing it loosely', async () => {
      fetchMock.mockResolvedValue(
        mockJsonResponse({
          code: 200,
          max_integrator_perps_taker_fee: '1000',
        }),
      );
      await expect(buildService().getSystemConfig()).rejects.toThrow(
        'Invalid Lighter venue data',
      );
    });
  });
  describe('approved integrators on the account read', () => {
    it('validates and passes through the account approval rows', async () => {
      fetchMock.mockResolvedValue(
        mockJsonResponse({
          code: 200,
          total: 1,
          accounts: [
            {
              code: 0,
              account_type: 0,
              index: 28,
              l1_address: '0xabc',
              cancel_all_time: 0,
              total_order_count: 0,
              pending_order_count: 0,
              status: 1,
              collateral: '10',
              available_balance: '10',
              approved_integrators: [
                {
                  account_index: 768706,
                  name: 'MetaMask',
                  max_perps_taker_fee: 1000,
                  max_perps_maker_fee: 1000,
                  max_spot_taker_fee: 0,
                  max_spot_maker_fee: 0,
                  approval_expiry: 4102444800000,
                },
              ],
            },
          ],
        }),
      );
      const response = await buildService().getAccountByIndex(28);
      const integrators = response.accounts[0]?.approvedIntegrators;
      expect(integrators).toHaveLength(1);
      expect(integrators?.[0]).toMatchObject({
        accountIndex: 768706,
        name: 'MetaMask',
        maxPerpsTakerFee: 1000,
        maxPerpsMakerFee: 1000,
        approvalExpiry: 4102444800000,
      });
    });

    it('rejects a malformed approval row as venue-data corruption', async () => {
      fetchMock.mockResolvedValue(
        mockJsonResponse({
          code: 200,
          total: 1,
          accounts: [
            {
              code: 0,
              account_type: 0,
              index: 28,
              l1_address: '0xabc',
              cancel_all_time: 0,
              total_order_count: 0,
              pending_order_count: 0,
              status: 1,
              collateral: '10',
              available_balance: '10',
              approved_integrators: [{ account_index: 'oops' }],
            },
          ],
        }),
      );
      await expect(buildService().getAccountByIndex(28)).rejects.toThrow(
        'Invalid Lighter venue data',
      );
    });
  });
  describe('rate limits and request budget', () => {
    const okDetails = (): ReturnType<typeof mockJsonResponse> =>
      mockJsonResponse({ code: 200, order_book_details: [] });
    const rateLimited = (
      status: number,
      retryAfter?: string,
    ): ReturnType<typeof mockJsonResponse> => ({
      ...mockJsonResponse(
        { code: status, message: 'too many requests' },
        false,
        status,
      ),
      headers: new Headers(
        retryAfter === undefined ? {} : { 'retry-after': retryAfter },
      ),
    });
    const sentPaths = (): string[] =>
      fetchMock.mock.calls.map(([url]) => new URL(String(url)).pathname);
    const cooldownMs = (service: LighterClientService): number => {
      const { cooldownUntil } = service.getRequestHealth();
      return cooldownUntil === null ? 0 : cooldownUntil - Date.now();
    };
    const respondByPath = async (
      url: string,
    ): Promise<ReturnType<typeof mockJsonResponse>> =>
      url.includes('sendTx')
        ? mockJsonResponse({ code: 200, tx_hash: '0xsent' })
        : okDetails();

    it('keeps the HTTP status of a non-JSON rate-limit page', async () => {
      vi.useFakeTimers();
      const service = new LighterClientService(createMockInfrastructure(), {
        isTestnet: true,
      });
      fetchMock.mockResolvedValueOnce({
        ok: false,
        status: 405,
        headers: new Headers({ 'retry-after': '3' }),
        json: vi.fn().mockRejectedValue(new SyntaxError('Unexpected token <')),
      });

      await expect(service.getOrderBookDetails()).rejects.toMatchObject({
        name: 'LighterApiError',
        message: 'Lighter API error (HTTP 405)',
        code: 405,
      });
      expect(service.getRequestHealth().cooldownUntil).toBe(Date.now() + 3_000);
    });

    it('holds reads during a 429 cooldown while trading requests go out at once', async () => {
      vi.useFakeTimers();
      const onRequestHealthChange = vi.fn();
      const service = new LighterClientService(createMockInfrastructure(), {
        isTestnet: true,
        onRequestHealthChange,
      });
      fetchMock.mockResolvedValueOnce(rateLimited(429, '2'));
      await expect(service.getOrderBookDetails()).rejects.toMatchObject({
        name: 'LighterApiError',
        code: 429,
      });
      expect(onRequestHealthChange).toHaveBeenCalledTimes(1);
      expect(service.getRequestHealth().cooldownUntil).toBe(Date.now() + 2_000);

      fetchMock.mockResolvedValue(okDetails());
      const heldRead = service.getOrderBookDetails();
      fetchMock.mockResolvedValueOnce(
        mockJsonResponse({ code: 200, tx_hash: '0xsent' }),
      );
      expect(await service.sendTx(14, '{}')).toMatchObject({
        txHash: '0xsent',
      });
      fetchMock.mockResolvedValueOnce(
        mockJsonResponse({ code: 200, nonce: 7 }),
      );
      expect(await service.getNextNonce(28, 7)).toMatchObject({ nonce: 7 });
      // Order and chase flows check these reads for freshness.
      fetchMock.mockResolvedValueOnce(
        mockJsonResponse({
          code: 200,
          total_bids: 0,
          total_asks: 0,
          bids: [],
          asks: [],
        }),
      );
      expect(await service.getOrderBookOrders(1)).toMatchObject({
        totalBids: 0,
      });
      fetchMock.mockResolvedValueOnce(
        mockJsonResponse({ code: 200, orders: [] }),
      );
      expect(
        await service.getOrdersByClientIds(28, 'auth-token', ['12']),
      ).toMatchObject({ orders: [] });
      // The read has not been sent yet: the trading calls overtook it.
      expect(sentPaths()).toStrictEqual([
        '/api/v1/orderBookDetails',
        '/api/v1/sendTx',
        '/api/v1/nextNonce',
        '/api/v1/orderBookOrders',
        '/api/v1/accountOrders',
      ]);

      await vi.advanceTimersByTimeAsync(2_000);
      expect(await heldRead).toMatchObject({ code: 200 });
      expect(sentPaths().at(-1)).toBe('/api/v1/orderBookDetails');
      expect(service.getRequestHealth().cooldownUntil).toBeNull();
    });

    it('doubles the cooldown on each consecutive 429 or 405 without Retry-After, capped at 60 s', async () => {
      vi.useFakeTimers();
      const service = buildService();
      const cooldowns: number[] = [];
      for (const status of [429, 405, 429, 429, 429, 429, 429, 429]) {
        fetchMock.mockResolvedValueOnce(rateLimited(status));
        await expect(service.getOrderBookDetails()).rejects.toMatchObject({
          code: status,
        });
        cooldowns.push(cooldownMs(service));
        // Let the cooldown pass before the next request.
        await vi.advanceTimersByTimeAsync(60_000);
      }
      expect(cooldowns).toStrictEqual([
        1_000, 2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000,
      ]);

      // Any other response resets the streak.
      fetchMock.mockResolvedValueOnce(okDetails());
      await service.getOrderBookDetails();
      fetchMock.mockResolvedValueOnce(rateLimited(429));
      await expect(service.getOrderBookDetails()).rejects.toMatchObject({
        code: 429,
      });
      expect(cooldownMs(service)).toBe(1_000);
    });

    it('lets reads inside a write section skip the cooldown, and holds them again after it', async () => {
      vi.useFakeTimers();
      const service = buildService();
      fetchMock.mockResolvedValueOnce(rateLimited(429, '5'));
      await expect(service.getOrderBookDetails()).rejects.toMatchObject({
        code: 429,
      });
      fetchMock.mockResolvedValue(mockJsonResponse({ code: 200, orders: [] }));

      const inSection = await service.runTradingSection(
        async () => await service.getActiveOrders(28, 'auth-token'),
      );
      expect(inSection).toMatchObject({ orders: [] });
      expect(sentPaths().at(-1)).toBe('/api/v1/accountActiveOrders');

      const held = service.getActiveOrders(28, 'auth-token');
      await vi.advanceTimersByTimeAsync(4_999);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1);
      expect(await held).toMatchObject({ orders: [] });
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it('ends reads held by a cooldown when they are cancelled, without sending them', async () => {
      vi.useFakeTimers();
      const service = buildService();
      fetchMock.mockResolvedValueOnce(rateLimited(429, '30'));
      await expect(service.getOrderBookDetails()).rejects.toMatchObject({
        code: 429,
      });
      fetchMock.mockResolvedValue(okDetails());
      const heldRead = service.getOrderBookDetails();

      service.cancelHeldRequests();

      await expect(heldRead).rejects.toMatchObject({
        name: 'LighterApiError',
        message: 'Lighter request cancelled while held',
      });
      expect(sentPaths()).toStrictEqual(['/api/v1/orderBookDetails']);
      // Reads made after the cancel wait for the cooldown as usual.
      const laterRead = service.getOrderBookDetails();
      await vi.advanceTimersByTimeAsync(30_000);
      expect(await laterRead).toMatchObject({ code: 200 });
      expect(sentPaths()).toHaveLength(2);
    });

    it('caps a long Retry-After at the maximum cooldown', async () => {
      vi.useFakeTimers();
      const service = buildService();
      fetchMock.mockResolvedValueOnce(rateLimited(429, '86400'));
      await expect(service.getOrderBookDetails()).rejects.toMatchObject({
        code: 429,
      });
      expect(cooldownMs(service)).toBe(60_000);
    });

    it('reads an HTTP-date Retry-After', async () => {
      vi.useFakeTimers();
      const service = buildService();
      fetchMock.mockResolvedValueOnce(
        rateLimited(429, new Date(Date.now() + 5_000).toUTCString()),
      );
      await expect(service.getOrderBookDetails()).rejects.toMatchObject({
        code: 429,
      });
      const remaining = cooldownMs(service);
      expect(remaining).toBeGreaterThan(4_000);
      expect(remaining).toBeLessThanOrEqual(5_000);
    });

    it('counts consecutive 5xx responses and resets the streak on a non-error response', async () => {
      const onRequestHealthChange = vi.fn();
      const service = new LighterClientService(createMockInfrastructure(), {
        isTestnet: true,
        onRequestHealthChange,
      });
      fetchMock.mockResolvedValue(
        mockJsonResponse({ code: 503, message: 'unavailable' }, false, 503),
      );
      for (let index = 0; index < 3; index++) {
        await expect(service.getOrderBookDetails()).rejects.toMatchObject({
          code: 503,
        });
      }
      expect(service.getRequestHealth().consecutiveServerErrors).toBe(3);
      expect(onRequestHealthChange).toHaveBeenCalledTimes(3);

      fetchMock.mockResolvedValue(okDetails());
      await service.getOrderBookDetails();
      await service.getOrderBookDetails();
      expect(service.getRequestHealth().consecutiveServerErrors).toBe(0);
      expect(onRequestHealthChange).toHaveBeenCalledTimes(4);
    });

    it('holds reads above the per-minute budget but never trading requests', async () => {
      vi.useFakeTimers();
      const service = new LighterClientService(createMockInfrastructure(), {
        isTestnet: true,
        requestsPerMinute: 2,
      });
      fetchMock.mockImplementation(respondByPath);
      await service.getOrderBookDetails();
      await vi.advanceTimersByTimeAsync(10_000);
      await service.getOrderBookDetails();
      const held = service.getOrderBookDetails();
      expect(await service.sendTx(14, '{}')).toMatchObject({
        txHash: '0xsent',
      });
      expect(fetchMock).toHaveBeenCalledTimes(3);

      // The trading request also took a slot: the read waits until two of
      // the three requests in the window have aged out (70 s after start).
      await vi.advanceTimersByTimeAsync(59_999);
      expect(fetchMock).toHaveBeenCalledTimes(3);
      await vi.advanceTimersByTimeAsync(1);
      await held;
      expect(fetchMock).toHaveBeenCalledTimes(4);
    });
  });
});
