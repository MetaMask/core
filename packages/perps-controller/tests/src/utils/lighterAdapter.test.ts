import { describe, expect, it } from 'vitest';

import { PERPS_CONSTANTS } from '../../../src/constants/perpsConfig.js';
import { convertKeysToCamelCase } from '../../../src/services/LighterClientService.js';
import type {
  CrossMarginSummary,
  MarketDataFormatters,
  Order,
  Position,
} from '../../../src/types/index.js';
import type {
  LighterApiOrder,
  LighterApiPosition,
  LighterOrderBookDetail,
  LighterOrderBookMeta,
  LighterRestTrade,
  LighterSubAccount,
  LighterWsMarketStat,
  LighterWsUserStats,
} from '../../../src/types/lighter-types.js';
import {
  adaptFillFromLighterTrade,
  adaptAccountStateFromLighter,
  adaptAccountStateFromLighterUserStats,
  adaptCrossMarginSummaryFromLighter,
  adaptMarketDataFromLighter,
  adaptMarketFromLighter,
  adaptOrderFromLighter,
  adaptPositionFromLighter,
  adaptPriceUpdateFromLighter,
  adaptPriceUpdateFromLighterWsStat,
  attachLighterPositionTriggers,
  dropFilledParentLinks,
} from '../../../src/utils/lighterAdapter.js';
import { CAPTURED_MAINNET_50_TICK_TRADE_WIRE } from '../../fixtures/lighterMainnetSamples.js';

// Built per-test (jest resetMocks wipes module-scope vi.fn implementations).
const buildFormatters = (): MarketDataFormatters => ({
  formatPerpsFiat: (value: number) => `$${value.toFixed(2)}`,
  formatVolume: (value: number) => `$${value}`,
  formatPercentage: (percent: number) => `${percent.toFixed(2)}%`,
  priceRangesUniversal: [],
});

const btcMarket: LighterOrderBookMeta = {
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

describe('lighterAdapter', () => {
  describe('adaptMarketFromLighter', () => {
    it('maps market metadata onto MarketInfo', () => {
      const market = adaptMarketFromLighter(btcMarket, 25);
      expect(market).toStrictEqual({
        name: 'BTC',
        szDecimals: 5,
        priceDecimals: 1,
        maxLeverage: 25,
        marginTableId: 0,
        minimumOrderSize: 10,
        providerId: 'lighter',
      });
    });

    it('flags inactive markets as delisted', () => {
      const market = adaptMarketFromLighter(
        {
          ...btcMarket,
          status: 'inactive',
        },
        25,
      );
      expect(market.isDelisted).toBe(true);
    });
  });

  describe('adaptMarketDataFromLighter', () => {
    const detail: LighterOrderBookDetail = {
      ...btcMarket,
      lastTradePrice: 100000,
      dailyTradesCount: 1000,
      dailyBaseTokenVolume: 25,
      dailyQuoteTokenVolume: 2500000,
      dailyPriceLow: 95000,
      dailyPriceHigh: 101000,
      dailyPriceChange: 2.5,
      // Base units: 123.45 BTC, $12,345,000 at the last trade price.
      openInterest: 123.45,
      dailyChart: {},
      minInitialMarginFraction: 400,
    };

    it('maps market stats onto PerpsMarketData', () => {
      const data = adaptMarketDataFromLighter(detail, buildFormatters());
      expect(data.symbol).toBe('BTC');
      expect(data.price).toBe('$100000.00');
      expect(data.change24hPercent).toBe('+2.50%');
      expect(data.change24h.startsWith('+$')).toBe(true);
      expect(data.volume).toBe('$2500000');
      expect(data.openInterest).toBe('$12345000');
      expect(data.numericValues).toStrictEqual({
        price: 100000,
        change24hPercent: 2.5,
        volume: 2500000,
        openInterest: 12345000,
      });
    });

    it('leaves open interest out of numericValues without a price', () => {
      const data = adaptMarketDataFromLighter(
        { ...detail, lastTradePrice: 0 },
        buildFormatters(),
      );
      expect(data.openInterest).toBe(PERPS_CONSTANTS.FallbackPriceDisplay);
      expect(data.numericValues).not.toHaveProperty('openInterest');
    });

    it('formats negative change with a minus prefix', () => {
      const data = adaptMarketDataFromLighter(
        { ...detail, dailyPriceChange: -3 },
        buildFormatters(),
      );
      expect(data.change24hPercent).toBe('-3.00%');
      expect(data.change24h.startsWith('-$')).toBe(true);
    });

    it('reports zero change as $0.00', () => {
      const data = adaptMarketDataFromLighter(
        { ...detail, dailyPriceChange: 0 },
        buildFormatters(),
      );
      expect(data.change24h).toBe('$0.00');
    });

    it('rejects market data without authoritative leverage metadata', () => {
      expect(() =>
        adaptMarketDataFromLighter(
          { ...detail, minInitialMarginFraction: undefined },
          buildFormatters(),
        ),
      ).toThrow('Invalid Lighter venue data');
    });
  });

  describe('price update open interest', () => {
    const detail: LighterOrderBookDetail = {
      ...btcMarket,
      lastTradePrice: 100000,
      dailyTradesCount: 1000,
      dailyBaseTokenVolume: 25,
      dailyQuoteTokenVolume: 2500000,
      dailyPriceLow: 95000,
      dailyPriceHigh: 101000,
      dailyPriceChange: 2.5,
      // Base units: 123.45 BTC, $12,345,000 at the last trade price.
      openInterest: 123.45,
      dailyChart: {},
    };
    const stat: LighterWsMarketStat = {
      symbol: 'BTC',
      marketId: 1,
      indexPrice: '99990',
      markPrice: '100000',
      midPrice: '100005',
      bestAskPrice: '100010',
      bestBidPrice: '100000',
      lastTradePrice: '99000',
      // USD as the venue reports it: $12,345,000 (not base units).
      openInterest: '12345000',
      fundingRate: '0.0001',
      dailyQuoteTokenVolume: 2500000,
      dailyPriceChange: 2.5,
    };

    it('converts REST polling open interest to USD at the last trade price', () => {
      expect(adaptPriceUpdateFromLighter(detail, 1).openInterest).toBe(
        12345000,
      );
    });

    it('leaves REST polling open interest unset without a price', () => {
      expect(
        adaptPriceUpdateFromLighter({ ...detail, lastTradePrice: 0 }, 1),
      ).not.toHaveProperty('openInterest');
    });

    it('passes WebSocket open interest through as USD without converting it', () => {
      expect(adaptPriceUpdateFromLighterWsStat(stat, 1).openInterest).toBe(
        12345000,
      );
    });

    it('does not depend on a price to read WebSocket open interest', () => {
      expect(
        adaptPriceUpdateFromLighterWsStat(
          { ...stat, markPrice: '', lastTradePrice: '' },
          1,
        ).openInterest,
      ).toBe(12345000);
    });

    it('leaves WebSocket open interest unset when the venue omits it', () => {
      expect(
        adaptPriceUpdateFromLighterWsStat({ ...stat, openInterest: '' }, 1),
      ).not.toHaveProperty('openInterest');
    });
  });

  describe('adaptPositionFromLighter', () => {
    const position: LighterApiPosition = {
      marketId: 1,
      symbol: 'BTC',
      initialMarginFraction: '20',
      openOrderCount: 0,
      sign: 1,
      position: '0.5',
      avgEntryPrice: '100000',
      positionValue: '50000',
      unrealizedPnl: '1000',
      realizedPnl: '0',
      liquidationPrice: '80000',
    };

    it('rejects malformed numeric position sizes at the adaptation boundary', () => {
      // The REST layer type-casts JSON without runtime validation; a
      // prefix-parsed '0.1oops' would become a canonical '0.1' that TP/SL
      // cover-sizing then signs. Runtime-cast cases (undefined/null/number)
      // and overflow exponents must ALL surface the data-integrity prefix,
      // never a generic TypeError that reads swallow into false-empty.
      const badSizes: unknown[] = [
        '0.1oops',
        'oops',
        '',
        undefined,
        null,
        0.1,
        '1e999',
      ];
      for (const badSize of badSizes) {
        expect(() =>
          adaptPositionFromLighter({
            ...position,
            position: badSize as string,
          }),
        ).toThrow('Invalid Lighter venue data');
      }
    });

    it('rejects negative magnitudes and malformed signs at the adaptation boundary', () => {
      // Documented representation: NONNEGATIVE magnitude + sign exactly
      // ±1. '-0.1' with sign 1 would flip the canonical direction, so a
      // close/TPSL would act OPPOSITE the real position; sign 0/2/'1'
      // would be silently coerced by a > 0 ternary.
      expect(() =>
        adaptPositionFromLighter({ ...position, position: '-0.1', sign: 1 }),
      ).toThrow('Invalid Lighter venue data');
      for (const badSign of [0, 2, -2, '1', null, undefined]) {
        expect(() =>
          adaptPositionFromLighter({
            ...position,
            sign: badSign as number,
          }),
        ).toThrow('Invalid Lighter venue data');
      }
      // The documented contract holds for FLAT positions too: sign must
      // still be exactly ±1 (zero magnitudes are filtered downstream).
      expect(() =>
        adaptPositionFromLighter({
          ...position,
          position: '0',
          sign: 0,
        }),
      ).toThrow('Invalid Lighter venue data');
      expect(
        adaptPositionFromLighter({ ...position, position: '0', sign: 1 }).size,
      ).toBe('0');
    });

    it('maps a long position', () => {
      const adapted = adaptPositionFromLighter(position);
      expect(adapted.symbol).toBe('BTC');
      expect(adapted.size).toBe('0.5');
      expect(adapted.entryPrice).toBe('100000');
      expect(adapted.leverage.value).toBe(5);
      expect(adapted.marginUsed).toBe('10000');
      expect(adapted.liquidationPrice).toBe('80000');
      expect(adapted.providerId).toBe('lighter');
    });

    it('returns returnOnEquity as a fraction of margin used, like Hyperliquid', () => {
      // 20x ETH long: 161.4 notional at 5% initial margin = 8.07 margin.
      const adapted = adaptPositionFromLighter({
        ...position,
        symbol: 'ETH',
        initialMarginFraction: '5',
        positionValue: '161.4',
        unrealizedPnl: '-0.86',
      });
      expect(adapted.marginUsed).toBe('8.07');
      expect(Number(adapted.returnOnEquity)).toBeCloseTo(-0.10657, 5);
    });

    it('negates size for short positions', () => {
      const adapted = adaptPositionFromLighter({ ...position, sign: -1 });
      expect(adapted.size).toBe('-0.5');
    });

    it('maps the venue margin mode and defaults older captures to cross', () => {
      const isolated = adaptPositionFromLighter({
        ...position,
        marginMode: 1,
      });
      expect(isolated.leverage.type).toBe('isolated');

      const cross = adaptPositionFromLighter({ ...position, marginMode: 0 });
      expect(cross.leverage.type).toBe('cross');
      expect(adaptPositionFromLighter(position).leverage.type).toBe('cross');
    });

    it('carries the allocated margin of an isolated position without changing marginUsed or RoE', () => {
      const cross = adaptPositionFromLighter({
        ...position,
        allocatedMargin: '3.782604',
      });
      const isolated = adaptPositionFromLighter({
        ...position,
        marginMode: 1,
        allocatedMargin: '3.782604',
      });

      expect(isolated.allocatedMargin).toBe('3.782604');
      expect(isolated.marginUsed).toBe(cross.marginUsed);
      expect(isolated.returnOnEquity).toBe(cross.returnOnEquity);
      expect(cross.allocatedMargin).toBeUndefined();
    });

    it.each([undefined, '', 'oops', '-1'])(
      'keeps an isolated position with allocated margin %j, leaving the field unset',
      (allocatedMargin) => {
        const adapted = adaptPositionFromLighter({
          ...position,
          marginMode: 1,
          allocatedMargin,
        });

        expect(adapted.leverage.type).toBe('isolated');
        expect(adapted.allocatedMargin).toBeUndefined();
      },
    );

    it('returns null liquidation price when zero', () => {
      const adapted = adaptPositionFromLighter({
        ...position,
        liquidationPrice: '0',
      });
      expect(adapted.liquidationPrice).toBeNull();
    });

    it.each(['0', '', 'oops', '-5'])(
      'rejects an open position with initial margin fraction %j instead of inventing 1x margin',
      (initialMarginFraction) => {
        expect(() =>
          adaptPositionFromLighter({ ...position, initialMarginFraction }),
        ).toThrow('Invalid Lighter venue data: initial margin fraction');
      },
    );

    it('leaves leverage undefined on a flat row without a margin fraction', () => {
      const adapted = adaptPositionFromLighter({
        ...position,
        position: '0',
        positionValue: '0',
        unrealizedPnl: '0',
        initialMarginFraction: '0',
      });
      expect(adapted.leverage.value).toBeUndefined();
      expect(adapted.marginUsed).toBe('0');
      expect(adapted.returnOnEquity).toBe('0');
    });

    it('omits cumulative funding, which the account payload does not carry', () => {
      const adapted = adaptPositionFromLighter(position);
      expect(adapted).not.toHaveProperty('cumulativeFunding');
    });

    it.each([
      ['position value', { positionValue: '50000oops' }],
      ['unrealized PnL', { unrealizedPnl: 'NaN' }],
    ])(
      'rejects a malformed %s instead of producing NaN margin or RoE',
      (_label, overrides) => {
        expect(() =>
          adaptPositionFromLighter({ ...position, ...overrides }),
        ).toThrow('Invalid Lighter venue data');
      },
    );
  });

  describe('adaptAccountStateFromLighter', () => {
    const account: LighterSubAccount = {
      code: 0,
      accountType: 0,
      index: 28,
      l1Address: '0xabc',
      cancelAllTime: 0,
      totalOrderCount: 0,
      pendingOrderCount: 0,
      status: 1,
      collateral: '10000',
      availableBalance: '8000',
      positions: [
        {
          marketId: 1,
          symbol: 'BTC',
          initialMarginFraction: '20',
          openOrderCount: 0,
          sign: 1,
          position: '0.1',
          avgEntryPrice: '100000',
          positionValue: '10000',
          unrealizedPnl: '500',
          realizedPnl: '0',
          liquidationPrice: '80000',
        },
      ],
    };

    it('maps collateral and balances', () => {
      const state = adaptAccountStateFromLighter(account);
      expect(state.totalBalance).toBe('10500');
      expect(state.spendableBalance).toBe('8000');
      expect(state.withdrawableBalance).toBe('8000');
      expect(state.marginUsed).toBe('2000');
      expect(state.unrealizedPnl).toBe('500');
      expect(state.providerId).toBe('lighter');
      expect(state.spotCollateral).toBe('0');
    });

    it('returns account returnOnEquity in percent, like Hyperliquid account state', () => {
      // 500 PnL on 2000 margin used. Hyperliquid's AccountState reports 25.
      const state = adaptAccountStateFromLighter(account);
      expect(state.returnOnEquity).toBe('25');
    });

    it('reads an empty positions list as zero PnL', () => {
      const state = adaptAccountStateFromLighter({
        ...account,
        positions: [],
      });
      expect(state.unrealizedPnl).toBe('0');
      expect(state.totalBalance).toBe('10000');
    });

    it('rejects a payload without positions instead of reading zero PnL', () => {
      expect(() =>
        adaptAccountStateFromLighter({ ...account, positions: undefined }),
      ).toThrow('Invalid Lighter venue data: REST positions missing');
    });

    it.each([
      ['collateral', { collateral: '10000USD' }],
      ['available balance', { availableBalance: '8000oops' }],
      [
        'position unrealized PnL',
        {
          positions: [{ ...account.positions?.[0], unrealizedPnl: '500oops' }],
        },
      ],
    ])(
      'rejects malformed REST %s instead of prefix-parsing it',
      (_label, overrides) => {
        expect(() =>
          adaptAccountStateFromLighter({
            ...account,
            ...overrides,
          } as LighterSubAccount),
        ).toThrow('Invalid Lighter venue data');
      },
    );
  });

  describe('adaptCrossMarginSummaryFromLighter', () => {
    const row = (
      overrides: Partial<LighterApiPosition>,
    ): LighterApiPosition => ({
      marketId: 1,
      symbol: 'BTC',
      initialMarginFraction: '20',
      openOrderCount: 0,
      sign: 1,
      position: '0.1',
      avgEntryPrice: '100000',
      positionValue: '10000',
      unrealizedPnl: '0',
      realizedPnl: '0',
      liquidationPrice: '0',
      marginMode: 0,
      ...overrides,
    });
    const accountWith = (
      positions: LighterApiPosition[] | undefined,
    ): LighterSubAccount => ({
      code: 0,
      accountType: 0,
      index: 28,
      l1Address: '0xabc',
      cancelAllTime: 0,
      totalOrderCount: 0,
      pendingOrderCount: 0,
      status: 1,
      collateral: '10000',
      availableBalance: '8000',
      positions,
    });
    const fractions: Record<string, number> = { BTC: 0.012, ETH: 0.02 };
    const lookup = (symbol: string): number | undefined => fractions[symbol];
    const summarize = (
      positions: LighterApiPosition[] | undefined,
    ): CrossMarginSummary | undefined => {
      const account = accountWith(positions);
      return adaptCrossMarginSummaryFromLighter(
        account,
        adaptAccountStateFromLighter(account).totalBalance,
        lookup,
      );
    };

    it('sums cross positions and removes isolated PnL from account value', () => {
      // total balance = 10000 + 500 - 200 = 10300; isolated PnL is -200.
      expect(
        summarize([
          row({ unrealizedPnl: '500' }),
          row({
            marketId: 2,
            symbol: 'ETH',
            initialMarginFraction: '10',
            sign: -1,
            position: '1',
            positionValue: '3000',
            unrealizedPnl: '-200',
            marginMode: 1,
          }),
        ]),
      ).toStrictEqual({
        accountValue: '10500',
        maintenanceMargin: '120',
        marginUsed: '2000',
        notional: '10000',
      });
    });

    it('counts several cross positions in one market and skips its isolated one', () => {
      expect(
        summarize([
          row({ positionValue: '10000' }),
          row({ initialMarginFraction: '10', positionValue: '5000' }),
          row({ positionValue: '2000', unrealizedPnl: '50', marginMode: 1 }),
        ]),
      ).toStrictEqual({
        accountValue: '10000',
        maintenanceMargin: '180',
        marginUsed: '2500',
        notional: '15000',
      });
    });

    it('treats rows without a margin mode as cross', () => {
      const { marginMode: _marginMode, ...legacy } = row({});
      expect(summarize([legacy])?.notional).toBe('10000');
    });

    it('skips flat cross rows without needing their market metadata', () => {
      expect(
        summarize([
          row({ symbol: 'DELISTED', position: '0', positionValue: '0' }),
        ]),
      ).toStrictEqual({
        accountValue: '10000',
        maintenanceMargin: '0',
        marginUsed: '0',
        notional: '0',
      });
    });

    it('reports zeros and the total balance for an empty positions list', () => {
      expect(summarize([])).toStrictEqual({
        accountValue: '10000',
        maintenanceMargin: '0',
        marginUsed: '0',
        notional: '0',
      });
    });

    it('returns no summary when the response omits positions', () => {
      expect(
        adaptCrossMarginSummaryFromLighter(
          accountWith(undefined),
          '10000',
          lookup,
        ),
      ).toBeUndefined();
    });

    it('returns no summary when an open cross position has no initial margin fraction', () => {
      expect(summarize([row({ initialMarginFraction: '0' })])).toBeUndefined();
    });

    it('returns no summary when an open cross position has no maintenance fraction', () => {
      expect(
        summarize([row({}), row({ marketId: 3, symbol: 'SOL' })]),
      ).toBeUndefined();
    });

    it.each([
      ['position value', { positionValue: '1e999' }],
      ['position value', { positionValue: '10000oops' }],
      ['initial margin fraction', { initialMarginFraction: 'NaN' }],
      ['position size', { position: '0.1x' }],
      ['unrealized PnL', { unrealizedPnl: 'Infinity', marginMode: 1 }],
    ])('fails on a malformed %s', (_label, overrides) => {
      const account = accountWith([row(overrides)]);
      expect(() =>
        adaptCrossMarginSummaryFromLighter(account, '10000', lookup),
      ).toThrow('Invalid Lighter venue data');
    });

    it('fails on a non-finite total balance', () => {
      expect(() =>
        adaptCrossMarginSummaryFromLighter(accountWith([]), 'NaN', lookup),
      ).toThrow('Invalid Lighter venue data');
    });
  });

  describe('adaptAccountStateFromLighterUserStats', () => {
    const stats: LighterWsUserStats = {
      collateral: '10000',
      portfolioValue: '11000',
      leverage: '2',
      availableBalance: '6000',
      marginUsage: '40',
      buyingPower: '0',
    };

    it('reports no extra spot collateral for a known account', () => {
      expect(adaptAccountStateFromLighterUserStats(stats).spotCollateral).toBe(
        '0',
      );
    });

    it('returns returnOnEquity over margin used, like the REST account state', () => {
      // PnL 1000 over margin used 4000 (collateral 10000 - available 6000).
      expect(adaptAccountStateFromLighterUserStats(stats).returnOnEquity).toBe(
        '25',
      );
    });

    it('returns returnOnEquity 0 when no margin is used', () => {
      expect(
        adaptAccountStateFromLighterUserStats({
          ...stats,
          availableBalance: '10000',
        }).returnOnEquity,
      ).toBe('0');
    });

    it.each([
      ['collateral', { collateral: '10000USD' }],
      ['available balance', { availableBalance: '6000oops' }],
      ['portfolio value', { portfolioValue: '11000oops' }],
    ])('rejects malformed WebSocket %s', (_label, overrides) => {
      expect(() =>
        adaptAccountStateFromLighterUserStats({ ...stats, ...overrides }),
      ).toThrow('Invalid Lighter venue data');
    });
  });

  describe('adaptFillFromLighterTrade', () => {
    // Captured verbatim from GET /api/v1/trades on testnet account 28
    // (2026-08-16, camelized) — the fixture the REST and WebSocket fill
    // paths must both adapt identically.
    const REAL_TRADE = {
      tradeId: 9509524,
      txHash:
        '32e18fe51086d7496a29a8e6d5cf2e66056a1f6f1ee1c7e67214b8f5b607e35d720a7aa65850e9b1',
      type: 'trade',
      marketId: 2,
      size: '0.133',
      price: '75.180',
      usdAmount: '9.998940',
      askId: 844424944383120,
      bidId: 1125899892620735,
      askAccountId: 28,
      bidAccountId: 7,
      isMakerAsk: false,
      timestamp: 1786878754951,
      askAccountPnl: '-0.012901',
      bidAccountPnl: '0',
      takerPositionSizeBefore: '0.133',
      takerPositionSignChanged: true,
      makerPositionSizeBefore: '0.000',
      makerPositionSignChanged: true,
    };

    // The captured mainnet trade row lives in
    // tests/fixtures/lighterMainnetSamples.ts and is imported at the top
    // of this file as `CAPTURED_MAINNET_50_TICK_TRADE_WIRE` (still
    // snake_case).

    describe('omitted venue fill context', () => {
      it.each([true, false])(
        'normalizes omitted fields for maker=%s',
        (isMaker) => {
          for (const isAsk of [true, false]) {
            // The signed position-before makes every lifecycle definitive:
            // the sell side acts on a long, the buy side on a short, so a
            // reduce is a close and a bigger reduce is a flip. Each row's
            // magnitude is the account's position; the side supplies its
            // sign (a flat row stays flat). The counterparty's slot only
            // needs a valid value.
            for (const [magnitude, size, pnl, expected] of [
              ['0', '1', undefined, isAsk ? 'Open Short' : 'Open Long'],
              ['2', '1', undefined, isAsk ? 'Close Long' : 'Close Short'],
              ['2', '1', '0', isAsk ? 'Close Long' : 'Close Short'],
              ['2', '1', '-1', isAsk ? 'Close Long' : 'Close Short'],
              ['2', '2', '1', isAsk ? 'Close Long' : 'Close Short'],
              ['2', '3', '-1', isAsk ? 'Long > Short' : 'Short > Long'],
            ] as const) {
              // The side supplies the sign of the row's magnitude (+1
              // selling a long, −1 buying a short); a flat row stays flat.
              const sign = Number(isAsk) * 2 - 1;
              const accountBefore = String(sign * Number(magnitude));
              const trade = {
                ...REAL_TRADE,
                isMakerAsk: isAsk === isMaker,
                size,
                makerPositionSizeBefore: isMaker ? accountBefore : '9',
                takerPositionSizeBefore: isMaker ? '9' : accountBefore,
                makerPositionSignChanged: undefined,
                takerPositionSignChanged: undefined,
                askAccountPnl: isAsk ? pnl : '123',
                bidAccountPnl: isAsk ? '123' : pnl,
              };

              const fill = adaptFillFromLighterTrade(
                trade,
                'SOL',
                isAsk ? 28 : 7,
              );

              expect(fill.direction).toBe(expected);
              expect(fill.pnl).toBe(pnl);
              expect(Object.hasOwn(fill, 'pnl')).toBe(pnl !== undefined);
            }
          }
        },
      );

      it.each([null, 'false', 0])(
        'rejects malformed supplied sign flag %s',
        (flag) => {
          for (const isMaker of [true, false]) {
            const trade = {
              ...REAL_TRADE,
              isMakerAsk: isMaker,
              makerPositionSignChanged: flag,
              takerPositionSignChanged: flag,
            };

            expect(() =>
              adaptFillFromLighterTrade(
                trade as unknown as Parameters<
                  typeof adaptFillFromLighterTrade
                >[0],
                'SOL',
                28,
              ),
            ).toThrow('Invalid Lighter venue data');
          }
        },
      );
    });

    it('adapts the real venue payload: a taker sell of the full position is Close Long', () => {
      const fill = adaptFillFromLighterTrade(REAL_TRADE, 'SOL', 28);
      expect(fill).toMatchObject({
        orderId: '844424944383120',
        symbol: 'SOL',
        side: 'sell',
        // Position before 0.133, sold 0.133, sign changed → closed a long.
        direction: 'Close Long',
        size: '0.133',
        price: '75.180',
        pnl: '-0.012901',
        // No fee fields in the payload → venue-true zero.
        fee: '0',
        feeToken: 'USDC',
        timestamp: 1786878754951,
      });
    });

    it('carries the venue trade id as the execution identifier', () => {
      const fill = adaptFillFromLighterTrade(REAL_TRADE, 'SOL', 28);
      expect(fill.fillId).toBe('9509524');
    });

    it('gives distinct fillIds to two executions of one order sharing timestamp, size and price', () => {
      // One resting order matched twice. Order id, timestamp, size and price
      // are identical; only the venue trade id separates the executions.
      const first = adaptFillFromLighterTrade(REAL_TRADE, 'SOL', 28);
      const second = adaptFillFromLighterTrade(
        { ...REAL_TRADE, tradeId: REAL_TRADE.tradeId + 1 },
        'SOL',
        28,
      );

      expect(first.orderId).toBe(second.orderId);
      expect(first.timestamp).toBe(second.timestamp);
      expect(first.size).toBe(second.size);
      expect(first.price).toBe(second.price);
      expect(first.fillId).not.toBe(second.fillId);
      expect(
        new Map([first, second].map((fill) => [fill.fillId, fill])).size,
      ).toBe(2);
    });

    it('adapts the counterparty: a buy from a flat position is Open Long', () => {
      const fill = adaptFillFromLighterTrade(REAL_TRADE, 'SOL', 7);
      expect(fill.side).toBe('buy');
      expect(fill.direction).toBe('Open Long');
      expect(fill.orderId).toBe('1125899892620735');
      expect(fill.pnl).toBe('0');
    });

    it('derives buy-close, sell-open and flip lifecycles from the signed context', () => {
      // Buy that flattens a short: before −0.5, bought 0.5, sign changed.
      const buyClose = adaptFillFromLighterTrade(
        {
          ...REAL_TRADE,
          isMakerAsk: true,
          bidAccountId: 28,
          askAccountId: 7,
          takerPositionSizeBefore: '-0.5',
          takerPositionSignChanged: true,
          size: '0.5',
          bidAccountPnl: '1.25',
        },
        'SOL',
        28,
      );
      expect(buyClose.direction).toBe('Close Short');
      expect(buyClose.pnl).toBe('1.25');
      expect(buyClose.startPosition).toBe('-0.5');

      // Sell from flat opens a short even with zero pnl.
      const sellOpen = adaptFillFromLighterTrade(
        {
          ...REAL_TRADE,
          takerPositionSizeBefore: '0.000',
          takerPositionSignChanged: true,
          askAccountPnl: '0',
        },
        'SOL',
        28,
      );
      expect(sellOpen.direction).toBe('Open Short');

      // Selling more than the long flips it.
      const flip = adaptFillFromLighterTrade(
        {
          ...REAL_TRADE,
          size: '0.300',
          takerPositionSizeBefore: '0.133',
          takerPositionSignChanged: true,
        },
        'SOL',
        28,
      );
      expect(flip.direction).toBe('Long > Short');

      expect(() =>
        adaptFillFromLighterTrade(
          {
            ...REAL_TRADE,
            takerPositionSizeBefore: undefined,
            takerPositionSignChanged: undefined,
          },
          'SOL',
          28,
        ),
      ).toThrow('Invalid Lighter venue data');
    });

    it('a nonzero-pnl partial reduce without sign change is a close', () => {
      const partial = adaptFillFromLighterTrade(
        {
          ...REAL_TRADE,
          size: '0.050',
          takerPositionSizeBefore: '0.133',
          takerPositionSignChanged: false,
          askAccountPnl: '0.5',
        },
        'SOL',
        28,
      );
      expect(partial.direction).toBe('Close Long');
      expect(partial.startPosition).toBe('0.133');
    });

    it('a break-even partial reduce is a close under the signed convention', () => {
      // Zero pnl and no sign change used to be ambiguous under the
      // absolute encoding; the signed position-before makes the reduce
      // definitive, so the fill reports the close it is.
      const ambiguous = adaptFillFromLighterTrade(
        {
          ...REAL_TRADE,
          size: '0.050',
          takerPositionSizeBefore: '0.133',
          takerPositionSignChanged: false,
          askAccountPnl: '0',
        },
        'SOL',
        28,
      );
      expect(ambiguous.direction).toBe('Close Long');
      expect(ambiguous.startPosition).toBe('0.133');
    });

    it('flips carry a SIGNED startPosition for post-flip sizing', () => {
      // Long 0.133 flipped by selling 0.300 → Long > Short, start +0.133.
      const longToShort = adaptFillFromLighterTrade(
        {
          ...REAL_TRADE,
          size: '0.300',
          takerPositionSizeBefore: '0.133',
          takerPositionSignChanged: true,
        },
        'SOL',
        28,
      );
      expect(longToShort.direction).toBe('Long > Short');
      expect(longToShort.startPosition).toBe('0.133');

      // Short 0.133 flipped by buying 0.300 → Short > Long, start −0.133.
      const shortToLong = adaptFillFromLighterTrade(
        {
          ...REAL_TRADE,
          isMakerAsk: true,
          bidAccountId: 28,
          askAccountId: 7,
          size: '0.300',
          takerPositionSizeBefore: '-0.133',
          takerPositionSignChanged: true,
          bidAccountPnl: '0.7',
        },
        'SOL',
        28,
      );
      expect(shortToLong.direction).toBe('Short > Long');
      expect(shortToLong.startPosition).toBe('-0.133');
    });

    it('prices the fee from the venue row: usd amount × fee ticks / 1e6', () => {
      // The venue's documented formula (fee = trade_quote_value ×
      // fee_value / 1e6, paid in USDC), verified on live mainnet rows:
      // 50 ticks are 0.5 bps, the fee the MetaMask Base and Plus tiers pay.
      // 9.998940 × 50/1e6 = 0.000499947 → floored to the USDC ledger's
      // six decimals.
      expect(
        adaptFillFromLighterTrade({ ...REAL_TRADE, takerFee: 50 }, 'SOL', 28)
          .fee,
      ).toBe('0.000499');
      // Ticks also arrive as decimal strings.
      expect(
        adaptFillFromLighterTrade(
          { ...REAL_TRADE, takerFee: '45000' },
          'SOL',
          28,
        ).fee,
      ).toBe('0.449952');
      // Explicit zeros (any representation) are venue truth.
      expect(
        adaptFillFromLighterTrade(
          { ...REAL_TRADE, takerFee: 0, makerFee: '0.0000' },
          'SOL',
          28,
        ).fee,
      ).toBe('0');
    });

    it('prices a maker fill from the maker fee', () => {
      // Account 28 as the bid-side maker (isMakerAsk false puts the maker
      // on the bid): 9.998940 × 28/1e6 = 0.0002799703.
      const fill = adaptFillFromLighterTrade(
        {
          ...REAL_TRADE,
          isMakerAsk: false,
          bidAccountId: 28,
          askAccountId: 7,
          makerFee: 28,
        },
        'SOL',
        28,
      );
      expect(fill.fee).toBe('0.000279');
    });

    it('prices a WebSocket row without usd_amount from size × price', () => {
      // The account_all_trades channel may omit the quote value; size ×
      // price is exactly what the venue writes there for perps
      // (0.133 × 75.180 = 9.998940).
      const { usdAmount: _omitted, ...wsRow } = REAL_TRADE;
      expect(
        adaptFillFromLighterTrade({ ...wsRow, takerFee: 50 }, 'SOL', 28).fee,
      ).toBe('0.000499');
    });

    it('prices a captured mainnet 50-tick taker fill from its own row', () => {
      // Recorded verbatim from GET /api/v1/trades (2026-12-09): the BID
      // side (account 739666) is the taker and pays taker_fee 50 — 0.5
      // bps, the fee a Plus-class account pays. Its account row reports
      // account kind 0. The row also carries a live integrator fee (300
      // ticks to collector 755668) — a separate charge on top of the
      // venue's own rate, so the fill's fee is the sum the side paid
      // (158.161580 × 350/1e6 = 0.055356553 → floored to the ledger's six
      // decimals) and the MetaMask-style integrator portion is surfaced
      // beside it (158.161580 × 300/1e6 → 0.047448).
      const camelized = convertKeysToCamelCase(
        CAPTURED_MAINNET_50_TICK_TRADE_WIRE,
      ) as LighterRestTrade;
      const fill = adaptFillFromLighterTrade(camelized, 'US100', 739666);
      expect(fill.fee).toBe('0.055356');
      expect(fill.metamaskFee).toBe('0.047448');
      expect(fill.feeToken).toBe('USDC');
      expect(fill.side).toBe('buy');
      expect(fill.symbol).toBe('US100');
      // The ask id on this real row (51228445837383122) exceeds the
      // safe-integer range; the exact decimal-string identities are what
      // the fill carries.
      expect(fill.orderId).toBe('51509920659134609');
      expect(fill.fillId).toBe('43042065818');
      // The signed context: the taker was short 0.012425 and bought
      // 0.005956 back — a partial close, with the signed start position.
      expect(fill.direction).toBe('Close Short');
      expect(fill.startPosition).toBe('-0.012425');
    });

    it('takes the exact string identity for an order id the number rounds', () => {
      // A venue order id above 2^53: the numeric field is the rounded
      // double (the captured row's parsed ask_id reads ...120), the paired
      // string form is exact.
      const rounded = CAPTURED_MAINNET_50_TICK_TRADE_WIRE.ask_id;
      const fill = adaptFillFromLighterTrade(
        {
          ...REAL_TRADE,
          askId: rounded,
          askIdStr: '51228445837383122',
        },
        'SOL',
        28,
      );
      // Account 28 IS the ask side, so the ask id becomes the order id.
      expect(fill.orderId).toBe('51228445837383122');
    });

    it('rejects an order id beyond the safe range without its exact string form', () => {
      expect(() =>
        adaptFillFromLighterTrade(
          { ...REAL_TRADE, askId: CAPTURED_MAINNET_50_TICK_TRADE_WIRE.ask_id },
          'SOL',
          28,
        ),
      ).toThrow('Invalid Lighter venue data');
    });

    it('rejects a string form that disagrees with a safe numeric id', () => {
      expect(() =>
        adaptFillFromLighterTrade(
          { ...REAL_TRADE, askIdStr: '844424944383121' },
          'SOL',
          28,
        ),
      ).toThrow('Invalid Lighter venue data');
    });

    it('rejects a malformed usd amount only when a fee needs it', () => {
      expect(() =>
        adaptFillFromLighterTrade(
          { ...REAL_TRADE, takerFee: 50, usdAmount: 'oops' },
          'SOL',
          28,
        ),
      ).toThrow('Invalid Lighter venue data');
      // A zero-fee row never reads the quote value, so the venue's omitted
      // amount cannot break an otherwise valid fill.
      expect(
        adaptFillFromLighterTrade(
          { ...REAL_TRADE, usdAmount: 'oops' },
          'SOL',
          28,
        ).fee,
      ).toBe('0');
      // An integrator fee makes the row a fee row even when the venue's
      // own rate is zero (account 28 is the ask side, the taker here).
      expect(() =>
        adaptFillFromLighterTrade(
          {
            ...REAL_TRADE,
            usdAmount: 'oops',
            integratorTakerFee: 120,
          },
          'SOL',
          28,
        ),
      ).toThrow('Invalid Lighter venue data');
    });

    it('surfaces the integrator fee the maker side paid from its row', () => {
      // Account 7 is the bid side; with isMakerAsk false the bid side is
      // the maker, so the row's integrator maker fee is ours. The venue
      // charged no maker fee of its own, so the fill's fee is the
      // integrator charge alone (9.998940 × 120/1e6 → 0.001199).
      const fill = adaptFillFromLighterTrade(
        {
          ...REAL_TRADE,
          integratorMakerFee: 120,
          integratorMakerFeeCollectorIndex: 768705,
        },
        'SOL',
        7,
      );
      expect(fill.fee).toBe('0.001199');
      expect(fill.metamaskFee).toBe('0.001199');
    });

    it('rejects missing maker role instead of manufacturing neutral history', () => {
      const roleless = {
        ...REAL_TRADE,
        isMakerAsk: undefined,
      };
      expect(() => adaptFillFromLighterTrade(roleless, 'SOL', 28)).toThrow(
        'Invalid Lighter venue data',
      );
    });

    it.each([true, false])(
      'preserves missing reduction pnl as unknown for maker=%s',
      (isMaker) => {
        for (const isAsk of [true, false]) {
          for (const size of ['0.133', '0.2']) {
            // The sell side acts on a long (+0.133), the buy side on a
            // short (−0.133); the counterparty starts flat.
            const accountBefore = isAsk ? '0.133' : '-0.133';
            const trade = {
              ...REAL_TRADE,
              size,
              isMakerAsk: isAsk === isMaker,
              makerPositionSizeBefore: isMaker ? accountBefore : '0',
              takerPositionSizeBefore: isMaker ? '0' : accountBefore,
              makerPositionSignChanged: isMaker,
              takerPositionSignChanged: !isMaker,
              askAccountPnl: isAsk ? undefined : '123',
              bidAccountPnl: isAsk ? '123' : undefined,
            };

            const fill = adaptFillFromLighterTrade(
              trade,
              'SOL',
              isAsk ? 28 : 7,
            );

            const closeDirection = isAsk ? 'Close Long' : 'Close Short';
            const flipDirection = isAsk ? 'Long > Short' : 'Short > Long';
            expect(fill.direction).toBe(
              size === '0.133' ? closeDirection : flipDirection,
            );
            expect(fill.startPosition).toBe(accountBefore);
            expect(fill).not.toHaveProperty('pnl');
          }
        }
      },
    );

    it('preserves unknown pnl with a supplied unchanged-sign flag', () => {
      const fill = adaptFillFromLighterTrade(
        {
          ...REAL_TRADE,
          askAccountPnl: undefined,
          takerPositionSignChanged: false,
        },
        'SOL',
        28,
      );

      // A sell against a signed long is a reduce, pnl or not.
      expect(fill.direction).toBe('Close Long');
      expect(fill.startPosition).toBe('0.133');
      expect(fill).not.toHaveProperty('pnl');
    });

    it.each([
      [true, false, 'Open Short'],
      [true, true, 'Open Short'],
      [false, false, 'Open Long'],
      [false, true, 'Open Long'],
    ])(
      'accepts omitted opening pnl for ask=%s maker=%s',
      (isAsk, isMaker, direction) => {
        // Testnet trade 20887 omits both PnL fields; the account starts flat.
        const trade = {
          ...REAL_TRADE,
          askAccountPnl: undefined,
          bidAccountPnl: undefined,
          isMakerAsk: isAsk === isMaker,
          makerPositionSizeBefore: isMaker ? '0.00000' : '1',
          takerPositionSizeBefore: isMaker ? '1' : '0.00000',
        };

        const fill = adaptFillFromLighterTrade(trade, 'SOL', isAsk ? 28 : 7);

        expect(fill).toMatchObject({ direction, startPosition: '0' });
        expect(fill).not.toHaveProperty('pnl');
      },
    );

    it.each(['', 'invalid', '1e999', null])(
      'rejects supplied malformed opening pnl %s',
      (pnl) => {
        const trade = {
          ...REAL_TRADE,
          askAccountPnl: pnl,
          takerPositionSizeBefore: '0',
        };

        expect(() =>
          adaptFillFromLighterTrade(
            trade as unknown as Parameters<typeof adaptFillFromLighterTrade>[0],
            'SOL',
            28,
          ),
        ).toThrow('Invalid Lighter venue data');
      },
    );

    it('uses the selected participant pnl independently of the counterparty', () => {
      expect(
        adaptFillFromLighterTrade(
          { ...REAL_TRADE, bidAccountPnl: undefined },
          'SOL',
          28,
        ).pnl,
      ).toBe('-0.012901');
      expect(
        adaptFillFromLighterTrade(
          { ...REAL_TRADE, askAccountPnl: undefined },
          'SOL',
          7,
        ).pnl,
      ).toBe('0');
    });

    it('keeps a fill whose counterparty paid the fee', () => {
      // Account 28 is the taker; the MAKER (counterparty) fee being nonzero
      // must not drop or alter our zero-fee fill.
      const counterpartyFee = {
        ...REAL_TRADE,
        takerFee: 0,
        makerFee: 45000,
      };
      const fill = adaptFillFromLighterTrade(counterpartyFee, 'SOL', 28);
      expect(fill.fee).toBe('0');
      expect(fill.direction).toBe('Close Long');
    });

    it.each([null, false, 'not-a-fee', '1e999'])(
      'rejects malformed counterparty fee %p while preserving valid nonzero counterparty fees',
      (makerFee) => {
        expect(() =>
          adaptFillFromLighterTrade(
            { ...REAL_TRADE, takerFee: 0, makerFee },
            'SOL',
            28,
          ),
        ).toThrow('Invalid Lighter venue data');
      },
    );

    it.each([
      ['size', { size: '1e999' }],
      ['price', { price: '75oops' }],
      ['pnl', { askAccountPnl: '1e999' }],
      ['position context', { takerPositionSizeBefore: '1e999' }],
      ['fee', { takerFee: 'fee-free' }],
    ])('rejects malformed or non-finite %s', (_field, overrides) => {
      expect(() =>
        adaptFillFromLighterTrade({ ...REAL_TRADE, ...overrides }, 'SOL', 28),
      ).toThrow('Invalid Lighter venue data');
    });

    it('rejects an account that did not participate in the trade', () => {
      expect(() => adaptFillFromLighterTrade(REAL_TRADE, 'SOL', 999)).toThrow(
        'Invalid Lighter venue data',
      );
    });

    it.each([
      ['wrong maker role type', { isMakerAsk: 1 }],
      ['null fee', { takerFee: null }],
      ['unsafe trade id', { tradeId: Number.MAX_SAFE_INTEGER + 1 }],
      ['negative market id', { marketId: -1 }],
      ['negative ask id', { askId: -1 }],
      ['unsafe bid id', { bidId: Number.MAX_SAFE_INTEGER + 1 }],
    ])('rejects %s at the raw fill boundary', (_field, overrides) => {
      expect(() =>
        adaptFillFromLighterTrade({ ...REAL_TRADE, ...overrides }, 'SOL', 28),
      ).toThrow('Invalid Lighter venue data');
    });
  });

  describe('adaptOrderFromLighter', () => {
    const order: LighterApiOrder = {
      orderIndex: 12345,
      clientOrderIndex: 999,
      marketIndex: 1,
      ownerAccountIndex: 28,
      initialBaseAmount: '0.5',
      remainingBaseAmount: '0.3',
      price: '90000',
      isAsk: false,
      type: 'limit',
      timeInForce: 'good-till-time',
      reduceOnly: 0,
      status: 'open',
      orderExpiry: 0,
      timestamp: 1700000000000,
    };

    it.each([
      [1789088736, 1789088736000],
      [1789088736000, 1789088736000],
      [0, 0],
    ])(
      'normalizes order timestamp %s to milliseconds',
      (timestamp, expected) => {
        const adapted = adaptOrderFromLighter({ ...order, timestamp }, 'BTC');

        expect(adapted.timestamp).toBe(expected);
      },
    );

    it('preserves the TWAP parent type so batch cancel cannot sign a plain cancel for it', () => {
      expect(
        adaptOrderFromLighter({ ...order, type: 'twap' }, 'BTC').orderType,
      ).toBe('twap');
    });

    it('maps an open limit buy order', () => {
      const adapted = adaptOrderFromLighter(order, 'BTC');
      expect(adapted).toMatchObject({
        orderId: '12345',
        symbol: 'BTC',
        side: 'buy',
        orderType: 'limit',
        price: '90000',
        originalSize: '0.5',
        remainingSize: '0.3',
        status: 'open',
        providerId: 'lighter',
      });
      expect(parseFloat(adapted.filledSize)).toBeCloseTo(0.2, 10);
    });

    it.each(['0', '0.2'])(
      'preserves reported filled size %s when cancellation clears the remaining size',
      (filledBaseAmount) => {
        const canceledOrder = {
          ...order,
          status: 'canceled',
          remainingBaseAmount: '0',
          filledBaseAmount,
        };

        const adapted = adaptOrderFromLighter(canceledOrder, 'BTC');

        expect(adapted).toMatchObject({
          status: 'canceled',
          originalSize: '0.5',
          remainingSize: '0',
          filledSize: filledBaseAmount,
        });
      },
    );

    it('prefers the reported filled size for open orders', () => {
      const openOrder = { ...order, filledBaseAmount: '0.1' };

      const adapted = adaptOrderFromLighter(openOrder, 'BTC');

      expect(adapted.filledSize).toBe('0.1');
    });

    it('maps ask orders to sell side', () => {
      const adapted = adaptOrderFromLighter({ ...order, isAsk: true }, 'BTC');
      expect(adapted.side).toBe('sell');
    });

    it('maps the trigger LEVEL separately from the execution price on trigger orders', () => {
      // Live venue payload: `price` on a take-profit is the ±5% protection
      // EXECUTION price (107.265), while the user's TP level is
      // `triggerPrice` (112.911). Confusing them shows the wrong number in
      // every TP/SL surface.
      const adapted = adaptOrderFromLighter(
        {
          ...order,
          type: 'take-profit',
          isAsk: true,
          reduceOnly: 1,
          price: '107.265',
          triggerPrice: '112.911',
        },
        'SOL',
      );
      expect(adapted.isTrigger).toBe(true);
      expect(adapted.price).toBe('107.265');
      expect(adapted.triggerPrice).toBe('112.911');
    });

    it('maps semantic trigger order types instead of generic limit', () => {
      const cases = [
        {
          type: 'take-profit',
          orderType: 'market',
          triggerOrderType: 'take_profit_market',
          detailed: 'Take Profit Market',
        },
        {
          type: 'stop-loss',
          orderType: 'market',
          triggerOrderType: 'stop_market',
          detailed: 'Stop Market',
        },
        {
          type: 'take-profit-limit',
          orderType: 'limit',
          triggerOrderType: 'take_profit_limit',
          detailed: 'Take Profit Limit',
        },
        {
          type: 'stop-loss-limit',
          orderType: 'limit',
          triggerOrderType: 'stop_limit',
          detailed: 'Stop Limit',
        },
      ] as const;
      for (const testCase of cases) {
        const adapted = adaptOrderFromLighter(
          { ...order, type: testCase.type, triggerPrice: '110000' },
          'BTC',
        );
        expect(adapted.orderType).toBe(testCase.orderType);
        expect(adapted.triggerOrderType).toBe(testCase.triggerOrderType);
        expect(adapted.detailedOrderType).toBe(testCase.detailed);
      }
      // Plain orders stay untyped.
      const plain = adaptOrderFromLighter(order, 'BTC');
      expect(plain.triggerOrderType).toBeUndefined();
      expect(plain.detailedOrderType).toBeUndefined();
    });

    it('omits triggerPrice on non-trigger orders and zero venue values', () => {
      expect(adaptOrderFromLighter(order, 'BTC').triggerPrice).toBeUndefined();
      expect(
        adaptOrderFromLighter({ ...order, triggerPrice: '0' }, 'BTC')
          .triggerPrice,
      ).toBeUndefined();
    });

    it.each([
      'canceled',
      'cancelled',
      'canceled-post-only',
      'canceled-reduce-only',
      'canceled-position-not-allowed',
      'canceled-margin-not-allowed',
      'canceled-too-much-slippage',
      'canceled-not-enough-liquidity',
      'canceled-self-trade',
      'canceled-expired',
      'canceled-oco',
      'canceled-child',
      'canceled-liquidation',
      'canceled-invalid-balance',
    ])('normalizes terminal status %s', (status) => {
      expect(adaptOrderFromLighter({ ...order, status }, 'BTC').status).toBe(
        'canceled',
      );
    });

    it('normalizes filled status', () => {
      const adapted = adaptOrderFromLighter(
        { ...order, status: 'filled' },
        'BTC',
      );
      expect(adapted.status).toBe('filled');
    });

    it('fails closed for an unknown order status', () => {
      expect(() =>
        adaptOrderFromLighter({ ...order, status: 'venue-added-state' }, 'BTC'),
      ).toThrow('Invalid Lighter venue data');
    });

    it('maps a positive parent order index to parentOrderId', () => {
      expect(
        adaptOrderFromLighter({ ...order, parentOrderIndex: 500 }, 'BTC')
          .parentOrderId,
      ).toBe('500');
    });

    it('falls back to the parent order id string when there is no index', () => {
      expect(
        adaptOrderFromLighter({ ...order, parentOrderId: '777' }, 'BTC')
          .parentOrderId,
      ).toBe('777');
    });

    it('links an exact parent id above the safe integer range to the parent orderId', () => {
      const parent = adaptOrderFromLighter(
        { ...order, orderIndex: Number('9007199254740993') },
        'BTC',
      );
      const child = adaptOrderFromLighter(
        { ...order, parentOrderId: '9007199254740993' },
        'BTC',
      );

      expect(child.parentOrderId).toBe(parent.orderId);
    });

    it.each([
      ['an absent link', {}],
      ['index 0', { parentOrderIndex: 0 }],
      ["the '0' id sentinel", { parentOrderId: '0' }],
      [
        'index 0 with the sentinel',
        { parentOrderIndex: 0, parentOrderId: '0' },
      ],
    ])('omits parentOrderId for %s', (_label, link) => {
      const adapted = adaptOrderFromLighter({ ...order, ...link }, 'BTC');

      expect(adapted).not.toHaveProperty('parentOrderId');
    });
  });

  describe('attachLighterPositionTriggers', () => {
    const longPosition: Position = {
      symbol: 'ETH',
      size: '0.5',
      entryPrice: '2000',
      positionValue: '1000',
      unrealizedPnl: '0',
      marginUsed: '333',
      leverage: { type: 'cross', value: 3 },
      liquidationPrice: null,
      maxLeverage: 25,
      returnOnEquity: '0',
      takeProfitCount: 0,
      stopLossCount: 0,
      providerId: 'lighter',
    };
    const shortPosition: Position = { ...longPosition, size: '-0.5' };

    const trigger = (overrides: Partial<Order>): Order => ({
      orderId: '1',
      symbol: 'ETH',
      side: 'sell',
      orderType: 'market',
      triggerOrderType: 'take_profit_market',
      isTrigger: true,
      size: '0.5',
      originalSize: '0.5',
      price: '2376',
      triggerPrice: '2400',
      filledSize: '0',
      remainingSize: '0.5',
      status: 'open',
      timestamp: 1,
      reduceOnly: true,
      providerId: 'lighter',
      ...overrides,
    });
    const takeProfit = trigger({ orderId: 'tp' });
    const stopLoss = trigger({
      orderId: 'sl',
      triggerOrderType: 'stop_market',
      price: '1782',
      triggerPrice: '1800',
    });

    it('returns positions unchanged while orders are unknown', () => {
      const positions = [longPosition];

      expect(attachLighterPositionTriggers(positions, undefined)).toBe(
        positions,
      );
    });

    it('attaches a take profit and a stop loss to a long', () => {
      const [position] = attachLighterPositionTriggers(
        [longPosition],
        [takeProfit, stopLoss],
      );

      expect(position).toMatchObject({
        takeProfitPrice: '2400',
        stopLossPrice: '1800',
        takeProfitCount: 1,
        stopLossCount: 1,
        takeProfitOrders: [
          { orderId: 'tp', direction: 'take_profit', isPartial: false },
        ],
        stopLossOrders: [{ orderId: 'sl', direction: 'stop' }],
      });
    });

    it('attaches buy-side triggers to a short', () => {
      const [position] = attachLighterPositionTriggers(
        [shortPosition],
        [
          trigger({ orderId: 'tp', side: 'buy', triggerPrice: '1800' }),
          trigger({
            orderId: 'sl',
            side: 'buy',
            triggerOrderType: 'stop_market',
            triggerPrice: '2400',
          }),
        ],
      );

      expect(position).toMatchObject({
        takeProfitPrice: '1800',
        stopLossPrice: '2400',
        takeProfitCount: 1,
        stopLossCount: 1,
      });
    });

    it('sizes a zero-size trigger to the position', () => {
      const [position] = attachLighterPositionTriggers(
        [longPosition],
        [trigger({ size: '0.0000' })],
      );

      expect(position.takeProfitOrders).toStrictEqual([
        expect.objectContaining({ size: '0.5', isPartial: false }),
      ]);
    });

    it('marks a trigger smaller than the position as partial', () => {
      const [position] = attachLighterPositionTriggers(
        [longPosition],
        [trigger({ size: '0.2' })],
      );

      expect(position.takeProfitOrders?.[0].isPartial).toBe(true);
    });

    it('reports a count without a summary price for two take profits', () => {
      const [position] = attachLighterPositionTriggers(
        [longPosition],
        [takeProfit, trigger({ orderId: 'tp2', triggerPrice: '2600' })],
      );

      expect(position.takeProfitCount).toBe(2);
      expect(position.takeProfitPrice).toBeUndefined();
    });

    it.each([
      ['the opening side', { side: 'buy' as const }],
      ['a non-reduce-only order', { reduceOnly: false }],
      ['another market', { symbol: 'BTC' }],
      ['a non-trigger order', { isTrigger: false }],
    ])('ignores %s', (_label, overrides) => {
      const [position] = attachLighterPositionTriggers(
        [longPosition],
        [trigger(overrides)],
      );

      expect(position).toMatchObject({
        takeProfitCount: 0,
        stopLossCount: 0,
        takeProfitOrders: [],
        stopLossOrders: [],
      });
      expect(position.takeProfitPrice).toBeUndefined();
    });

    it('ignores the child of a still-open entry order', () => {
      const entry = trigger({
        orderId: 'entry',
        side: 'buy',
        orderType: 'limit',
        isTrigger: false,
        reduceOnly: false,
      });
      const child = trigger({ size: '0.0000', parentOrderId: 'entry' });

      const [position] = attachLighterPositionTriggers(
        [longPosition],
        [entry, child],
      );

      expect(position.takeProfitCount).toBe(0);
    });

    it('counts the child once its entry order is no longer open', () => {
      const child = trigger({ size: '0.0000', parentOrderId: 'entry' });

      const [position] = attachLighterPositionTriggers(
        [longPosition],
        dropFilledParentLinks([child]),
      );

      expect(position.takeProfitCount).toBe(1);
      expect(position.takeProfitPrice).toBe('2400');
    });
  });

  describe('dropFilledParentLinks', () => {
    const entry = {
      orderId: 'entry',
      symbol: 'ETH',
      side: 'buy',
      orderType: 'limit',
      size: '0.5',
      originalSize: '0.5',
      price: '2000',
      filledSize: '0',
      remainingSize: '0.5',
      status: 'open',
      timestamp: 1,
      providerId: 'lighter',
    } as Order;
    const child = {
      ...entry,
      orderId: 'child',
      side: 'sell',
      reduceOnly: true,
      parentOrderId: 'entry',
    } as Order;

    it('keeps the link while the parent is open', () => {
      expect(dropFilledParentLinks([entry, child])).toStrictEqual([
        entry,
        child,
      ]);
    });

    it('removes the link once the parent is no longer open, without mutating the input', () => {
      const [normalized] = dropFilledParentLinks([child]);

      expect(normalized).not.toHaveProperty('parentOrderId');
      expect(normalized.orderId).toBe('child');
      expect(child.parentOrderId).toBe('entry');
    });
  });
});
