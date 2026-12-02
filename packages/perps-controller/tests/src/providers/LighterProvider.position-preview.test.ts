import { describe, expect, it, vi } from 'vitest';

import type { LighterProvider } from '../../../src/providers/LighterProvider.js';
import type {
  PositionModifyPreviewParams,
  PositionModifyPreviewResult,
  PositionModifyPreviewSource,
} from '../../../src/types/index.js';
import type {
  LighterApiPosition,
  LighterSubAccount,
} from '../../../src/types/lighter-types.js';
import {
  ACCOUNT,
  BTC_MARKET,
  buildProvider,
  finishPendingTimersAfterEach,
} from '../../helpers/lighterProvider.js';

vi.mock(
  import('../../../src/services/LighterClientService'),
  async (importOriginal) => ({
    ...(await importOriginal()),
    // Only the service class is doubled; the rest of the module stays real.
    LighterClientService: vi.fn(),
  }),
);
vi.mock('../../../src/services/LighterWalletService');

finishPendingTimersAfterEach();

// Recorded-fixture shapes: rows as the venue's REST payloads read (after the
// client's snake→camel conversion), with values from a live-shaped BTC/ETH
// account. Mark prices, fractions and margins are the inputs the settled
// Lighter margin formulas (docs/lighter-actions.md, "Margin formula") consume.
const BTC_DETAILS = {
  ...BTC_MARKET,
  lastTradePrice: 99950,
  // `mark_price` from orderBookDetails: the mark the margin formulas use.
  markPrice: 100000,
  minInitialMarginFraction: 200, // 50x max leverage
  maintenanceMarginFraction: 120, // 1.2%
};

const ETH_DETAILS = {
  ...BTC_MARKET,
  symbol: 'ETH',
  marketId: 2,
  lastTradePrice: 2805,
  markPrice: 2800,
  minInitialMarginFraction: 250, // 40x max leverage
  maintenanceMarginFraction: 150, // 1.5%
};

/**
 * A long 0.1 BTC Cross position entered at 98000 (mark 100000, +200 uPnL)
 * next to a short 2 ETH Cross position entered at 3000 (mark 2800, +400
 * uPnL). Cross collateral 5000, so the Cross account value is
 * 5000 + 200 + 400 = 5600 and its maintenance margin is
 * 10000 * 1.2% + 5600 * 1.5% = 204.
 */
const CROSS_ACCOUNT: LighterSubAccount = {
  ...ACCOUNT,
  pendingOrderCount: 0,
  collateral: '5000',
  availableBalance: '3940', // collateral − cross margin used (500 + 560)
  positions: [
    {
      marketId: 1,
      symbol: 'BTC',
      initialMarginFraction: '5',
      openOrderCount: 0,
      pendingOrderCount: 0,
      sign: 1,
      position: '0.1',
      avgEntryPrice: '98000',
      positionValue: '10000',
      unrealizedPnl: '200',
      realizedPnl: '0',
      liquidationPrice: '60000',
      marginMode: 0,
    },
    {
      marketId: 2,
      symbol: 'ETH',
      initialMarginFraction: '10',
      openOrderCount: 0,
      pendingOrderCount: 0,
      sign: -1,
      position: '2',
      avgEntryPrice: '3000',
      positionValue: '5600',
      unrealizedPnl: '400',
      realizedPnl: '0',
      liquidationPrice: '0',
      marginMode: 0,
    },
  ] satisfies LighterApiPosition[],
};

/**
 * A long 0.05 BTC isolated position entered at 98000 (mark 100000) with 500
 * USDC of allocated margin.
 */
const ISOLATED_ACCOUNT: LighterSubAccount = {
  ...ACCOUNT,
  pendingOrderCount: 0,
  collateral: '10000',
  availableBalance: '9500', // collateral − allocated margin (500)
  positions: [
    {
      marketId: 1,
      symbol: 'BTC',
      initialMarginFraction: '10',
      openOrderCount: 0,
      pendingOrderCount: 0,
      allocatedMargin: '500',
      sign: 1,
      position: '0.05',
      avgEntryPrice: '98000',
      positionValue: '5000',
      unrealizedPnl: '100',
      realizedPnl: '0',
      liquidationPrice: '78000',
      marginMode: 1,
    },
  ] satisfies LighterApiPosition[],
};

const crossPosition: PositionModifyPreviewSource = {
  symbol: 'BTC',
  size: '0.1',
  entryPrice: '98000',
  positionValue: '10000',
  marginUsed: '500',
  liquidationPrice: '60000',
  leverage: { type: 'cross', value: 20 },
  maxLeverage: 50,
  providerId: 'lighter',
};

const isolatedPosition: PositionModifyPreviewSource = {
  symbol: 'BTC',
  size: '0.05',
  entryPrice: '98000',
  positionValue: '5000',
  marginUsed: '500',
  liquidationPrice: '78000',
  leverage: { type: 'isolated', value: 10 },
  maxLeverage: 50,
  providerId: 'lighter',
};

const buildPreviewProvider = (
  account: LighterSubAccount,
): ReturnType<typeof buildProvider> => {
  const built = buildProvider();
  built.clientInstance.getOrderBookDetails.mockResolvedValue({
    code: 200,
    orderBookDetails: [BTC_DETAILS, ETH_DETAILS],
  });
  built.clientInstance.getAccountByIndex.mockResolvedValue({
    code: 200,
    accounts: [account],
  });
  return built;
};

const preview = async (
  provider: LighterProvider,
  params: Omit<PositionModifyPreviewParams, 'position'> & {
    position: PositionModifyPreviewSource;
  },
): Promise<PositionModifyPreviewResult> =>
  // eslint-disable-next-line @typescript-eslint/return-await -- oxlint requires the await
  await provider.previewPositionModify(params);

describe('LighterProvider.previewPositionModify', () => {
  describe('isolated positions', () => {
    it('projects an add against the allocated margin', async () => {
      const { provider } = buildPreviewProvider(ISOLATED_ACCOUNT);

      const result = await preview(provider, {
        position: isolatedPosition,
        direction: 'long',
        size: '0.05',
        price: '100000',
        leverage: 10,
      });

      // The added notional is margined at I = max(1/10, 200/10000) = 10%:
      // 500 allocated + 0.05 * 100000 * 0.1 = 1000. Liquidation:
      // (0.1 * 99000 − 1000) / (0.1 * (1 − 0.012)).
      expect(result).toStrictEqual({
        status: 'open',
        kind: 'increase',
        current: {
          margin: { available: true, value: 500 },
          liquidationPrice: { available: true, value: 78000 },
        },
        resulting: {
          direction: 'long',
          size: 0.1,
          entryPrice: 99000,
          leverage: 10,
          margin: { available: true, value: 1000 },
          liquidationPrice: {
            available: true,
            value: expect.closeTo(
              (0.1 * 99000 - 1000) / (0.1 * (1 - 0.012)),
              6,
            ),
          },
        },
      });
    });

    it('withholds the resulting margin of a reduce: the venue’s release rules are unverified', async () => {
      const { provider } = buildPreviewProvider(ISOLATED_ACCOUNT);

      const result = await preview(provider, {
        position: isolatedPosition,
        direction: 'short',
        size: '0.02',
        price: '95000',
        leverage: 10,
      });

      expect(result).toStrictEqual({
        status: 'open',
        kind: 'decrease',
        current: {
          margin: { available: true, value: 500 },
          liquidationPrice: { available: true, value: 78000 },
        },
        resulting: {
          direction: 'long',
          size: expect.closeTo(0.03, 10),
          entryPrice: 98000,
          leverage: 10,
          margin: { available: false, reason: 'missing_inputs' },
          liquidationPrice: { available: false, reason: 'missing_inputs' },
        },
      });
    });

    it('withholds the resulting margin of a flip', async () => {
      const { provider } = buildPreviewProvider(ISOLATED_ACCOUNT);

      const result = await preview(provider, {
        position: isolatedPosition,
        direction: 'short',
        size: '0.06',
        price: '100000',
        leverage: 10,
      });

      expect(result).toMatchObject({
        status: 'open',
        kind: 'flip',
        resulting: {
          direction: 'short',
          size: expect.closeTo(0.01, 10),
          entryPrice: 100000,
          leverage: 10,
          margin: { available: false, reason: 'missing_inputs' },
          liquidationPrice: { available: false, reason: 'missing_inputs' },
        },
      });
    });

    it('reports a full close without a resulting position', async () => {
      const { provider } = buildPreviewProvider(ISOLATED_ACCOUNT);

      const result = await preview(provider, {
        position: isolatedPosition,
        direction: 'short',
        size: '0.05',
        price: '100000',
        leverage: 10,
      });

      expect(result).toStrictEqual({
        status: 'full_close',
        current: {
          margin: { available: true, value: 500 },
          liquidationPrice: { available: true, value: 78000 },
        },
        resultingDirection: 'long',
      });
    });

    it('withholds margin and liquidation when the row carries no allocated margin', async () => {
      const built = buildPreviewProvider({
        ...ISOLATED_ACCOUNT,
        positions: [
          // Legacy capture shape: allocated_margin absent.
          {
            marketId: 1,
            symbol: 'BTC',
            initialMarginFraction: '10',
            openOrderCount: 0,
            pendingOrderCount: 0,
            sign: 1,
            position: '0.05',
            avgEntryPrice: '98000',
            positionValue: '5000',
            unrealizedPnl: '100',
            realizedPnl: '0',
            liquidationPrice: '78000',
            marginMode: 1,
          },
        ],
      });

      const result = await preview(built.provider, {
        position: isolatedPosition,
        direction: 'long',
        size: '0.05',
        price: '100000',
        leverage: 10,
      });

      expect(result).toMatchObject({
        current: { margin: { available: false } },
        resulting: {
          margin: { available: false, reason: 'missing_inputs' },
          liquidationPrice: { available: false, reason: 'missing_inputs' },
        },
      });
    });

    it('returns none for a reduce-only order in the position’s own direction', async () => {
      const { provider } = buildPreviewProvider(ISOLATED_ACCOUNT);

      const result = await preview(provider, {
        position: isolatedPosition,
        direction: 'long',
        size: '0.02',
        price: '100000',
        leverage: 10,
        reduceOnly: true,
      });

      expect(result).toStrictEqual({ status: 'none' });
    });
  });

  describe('cross positions', () => {
    it('projects an add against the Cross account value and maintenance', async () => {
      const { provider } = buildPreviewProvider(CROSS_ACCOUNT);

      const result = await preview(provider, {
        position: crossPosition,
        direction: 'long',
        size: '0.1',
        price: '100000',
        leverage: 10,
      });

      // TAV' = 5600 + 0.1 * (100000 − 100000) = 5600 (the whole position
      // revalued at the fill price, the add realizing nothing).
      // MMR' = 204 − 10000 * 0.012 + 20000 * 0.012 = 324. Liquidation:
      // 100000 − (5600 − 324) / (0.2 * (1 − 0.012)).
      expect(result).toStrictEqual({
        status: 'open',
        kind: 'increase',
        current: {
          margin: { available: true, value: 500 },
          liquidationPrice: { available: true, value: 60000 },
        },
        resulting: {
          direction: 'long',
          size: expect.closeTo(0.2, 10),
          entryPrice: expect.closeTo(99000, 6),
          leverage: 10,
          margin: { available: true, value: 2000 },
          liquidationPrice: {
            available: true,
            value: expect.closeTo(
              100000 - (5600 - 324) / (0.2 * (1 - 0.012)),
              6,
            ),
          },
        },
      });
    });

    it('realizes the closed part at the fill price on a reduce', async () => {
      const { provider } = buildPreviewProvider(CROSS_ACCOUNT);

      const result = await preview(provider, {
        position: crossPosition,
        direction: 'short',
        size: '0.04',
        price: '95000',
        leverage: 10,
      });

      // TAV' = 5600 + 0.1 * (95000 − 100000) = 5100: the whole current
      // position is revalued at the fill price, realizing the closed part
      // there. The other Cross position's maintenance is untouched:
      // MMR' = 204 − 120 + 0.06 * 95000 * 0.012 = 152.4. Liquidation:
      // 95000 − (5100 − 152.4) / (0.06 * (1 − 0.012)).
      expect(result).toMatchObject({
        status: 'open',
        kind: 'decrease',
        resulting: {
          direction: 'long',
          size: expect.closeTo(0.06, 10),
          entryPrice: 98000,
          leverage: 10,
          margin: { available: true, value: expect.closeTo(570, 6) },
          liquidationPrice: {
            available: true,
            value: expect.closeTo(
              95000 - (5100 - 152.4) / (0.06 * (1 - 0.012)),
              6,
            ),
          },
        },
      });
    });

    it('reports covered_by_account when no positive price liquidates a long', async () => {
      const built = buildPreviewProvider({
        ...CROSS_ACCOUNT,
        collateral: '1000000',
        availableBalance: '998940',
      });

      const result = await preview(built.provider, {
        position: crossPosition,
        direction: 'long',
        size: '0.1',
        price: '100000',
        leverage: 10,
      });

      expect(result).toMatchObject({
        resulting: {
          liquidationPrice: {
            available: false,
            reason: 'covered_by_account',
          },
        },
      });
    });

    it('surfaces an unreadable positions payload like every account-bound read', async () => {
      const built = buildPreviewProvider({
        ...CROSS_ACCOUNT,
        positions: undefined,
      });

      // Core treats an account payload without positions as venue-data
      // corruption, not an empty account; the preview does not soften it.
      await expect(
        preview(built.provider, {
          position: crossPosition,
          direction: 'long',
          size: '0.1',
          price: '100000',
          leverage: 10,
        }),
      ).rejects.toThrow('Invalid Lighter venue data');
    });

    it('surfaces the Standard-account gate for a unified (non-Standard) account', async () => {
      const built = buildPreviewProvider({
        ...CROSS_ACCOUNT,
        accountType: 1,
      });

      // A non-Standard account is refused at account resolution, before any
      // preview input is read — the same gate every account-bound read uses.
      await expect(
        preview(built.provider, {
          position: crossPosition,
          direction: 'long',
          size: '0.1',
          price: '100000',
          leverage: 10,
        }),
      ).rejects.toThrow('Unsupported Lighter capability');
    });

    it('withholds Cross liquidation when the market has no maintenance fraction', async () => {
      const built = buildPreviewProvider(CROSS_ACCOUNT);
      built.clientInstance.getOrderBookDetails.mockResolvedValue({
        code: 200,
        orderBookDetails: [
          { ...BTC_DETAILS, maintenanceMarginFraction: undefined },
          ETH_DETAILS,
        ],
      });

      const result = await preview(built.provider, {
        position: crossPosition,
        direction: 'long',
        size: '0.1',
        price: '100000',
        leverage: 10,
      });

      expect(result).toMatchObject({
        resulting: {
          margin: { available: true, value: 2000 },
          liquidationPrice: { available: false, reason: 'missing_inputs' },
        },
      });
    });

    it('prices the projected mark from orderBookDetails when the position value is unusable', async () => {
      const built = buildPreviewProvider({
        ...CROSS_ACCOUNT,
        collateral: '600',
        availableBalance: '0',
      });

      const result = await preview(built.provider, {
        position: { ...crossPosition, positionValue: '0' },
        direction: 'short',
        size: '0.04',
        price: '',
        leverage: 10,
      });

      // A reduce needs no fill price: the projected mark falls back to the
      // venue's mark_price (100000), not lastTradePrice (99950).
      // TAV' = 1200 + 0.1 * (100000 − 100000) = 1200, MMR' =
      // 204 − 120 + 0.06 * 100000 * 0.012 = 156. Liquidation:
      // 100000 − (1200 − 156) / (0.06 * (1 − 0.012)).
      expect(result).toMatchObject({
        resulting: {
          margin: { available: true, value: expect.closeTo(600, 6) },
          liquidationPrice: {
            available: true,
            value: expect.closeTo(
              100000 - (1200 - 156) / (0.06 * (1 - 0.012)),
              6,
            ),
          },
        },
      });
    });

    it('withholds Cross margin when the projected mark is unknown', async () => {
      const built = buildPreviewProvider(CROSS_ACCOUNT);
      built.clientInstance.getOrderBookDetails.mockResolvedValue({
        code: 200,
        orderBookDetails: [
          // No mark_price on the wire, and the position value is unusable.
          { ...BTC_DETAILS, markPrice: undefined },
          ETH_DETAILS,
        ],
      });

      const result = await preview(built.provider, {
        position: { ...crossPosition, positionValue: '0' },
        direction: 'short',
        size: '0.04',
        price: '',
        leverage: 10,
      });

      expect(result).toMatchObject({
        resulting: {
          margin: { available: false, reason: 'missing_inputs' },
          liquidationPrice: { available: false, reason: 'missing_inputs' },
        },
      });
    });
  });

  describe('unusable inputs', () => {
    it('returns none for a flat position', async () => {
      const { provider } = buildPreviewProvider(CROSS_ACCOUNT);

      const result = await preview(provider, {
        position: { ...crossPosition, size: '0' },
        direction: 'long',
        size: '0.1',
        price: '100000',
        leverage: 10,
      });

      expect(result).toStrictEqual({ status: 'none' });
    });

    it('returns none without a usable price on an increase', async () => {
      const { provider } = buildPreviewProvider(CROSS_ACCOUNT);

      const result = await preview(provider, {
        position: crossPosition,
        direction: 'long',
        size: '0.1',
        price: '',
        leverage: 10,
      });

      expect(result).toStrictEqual({ status: 'none' });
    });

    it('keeps the current snapshot when the account read fails', async () => {
      const built = buildPreviewProvider(CROSS_ACCOUNT);
      built.clientInstance.getAccountByIndex.mockRejectedValue(
        new Error('transport down'),
      );

      const result = await preview(built.provider, {
        position: crossPosition,
        direction: 'long',
        size: '0.1',
        price: '100000',
        leverage: 10,
      });

      expect(result).toMatchObject({
        current: {
          margin: { available: true, value: 500 },
          liquidationPrice: { available: true, value: 60000 },
        },
        resulting: {
          margin: { available: true, value: 2000 },
          liquidationPrice: { available: false, reason: 'missing_inputs' },
        },
      });
    });

    it('surfaces venue-data integrity failures instead of degrading', async () => {
      const built = buildPreviewProvider(CROSS_ACCOUNT);
      built.clientInstance.getAccountByIndex.mockRejectedValue(
        new Error('Invalid Lighter venue data: malformed position'),
      );

      await expect(
        preview(built.provider, {
          position: crossPosition,
          direction: 'long',
          size: '0.1',
          price: '100000',
          leverage: 10,
        }),
      ).rejects.toThrow('Invalid Lighter venue data');
    });
  });
});
