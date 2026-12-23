import { describe, expect, it, vi } from 'vitest';

import { PERPS_ERROR_CODES } from '../../../src/perpsErrorCodes.js';
import {
  convertKeysToCamelCase,
  LighterApiError,
} from '../../../src/services/LighterClientService.js';
import type {
  PositionModifyPreviewParams,
  PositionModifyPreviewSource,
} from '../../../src/types/index.js';
import type {
  LighterAccountsByL1AddressResponse,
  LighterApiPosition,
  LighterOrderBookDetail,
  LighterSubAccount,
} from '../../../src/types/lighter-types.js';
import { LIGHTER_ACCOUNT_KIND } from '../../../src/utils/lighterAccountTier.js';
import {
  CAPTURED_FEE_PAYING_ACCOUNT_WIRE,
  CAPTURED_PREMIUM_CLASS_ACCOUNT_WIRE,
  CAPTURED_SOL_ORDER_BOOK_DETAIL_WIRE,
} from '../../fixtures/lighterMainnetSamples.js';
import {
  ACCOUNT,
  BTC_MARKET,
  buildProvider,
  finishPendingTimersAfterEach,
  fakeStreamCtor,
  StreamFakeWebSocket,
} from '../../helpers/lighterProvider.js';
import { createDeferred } from '../../helpers/serviceMocks.js';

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

// Worked examples for Lighter's “Liquidations & LLP (Insurance Fund)” model.
const BTC_DETAILS = {
  ...BTC_MARKET,
  lastTradePrice: 99950,
  minInitialMarginFraction: 200, // 50x max leverage
  maintenanceMarginFraction: 120, // 1.2%
};

const ETH_DETAILS = {
  ...BTC_MARKET,
  symbol: 'ETH',
  marketId: 2,
  lastTradePrice: 2805,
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
const CROSS_ACCOUNT = {
  ...ACCOUNT,
  pendingOrderCount: 0,
  collateral: '5000',
  crossAssetValue: '5600',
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
} satisfies LighterSubAccount;

/**
 * A long 0.05 BTC isolated position entered at 98000 (mark 100000) with 500
 * USDC of allocated margin.
 */
const ISOLATED_ACCOUNT = {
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
} satisfies LighterSubAccount;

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
  options?: Parameters<typeof buildProvider>[0],
): ReturnType<typeof buildProvider> => {
  const built = buildProvider(options);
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

const crossAdd: PositionModifyPreviewParams = {
  feeAmountUsd: 0,
  position: crossPosition,
  direction: 'long',
  size: '0.1',
  price: '100000',
  leverage: 10,
};

describe('LighterProvider.previewPositionModify', () => {
  it.each([
    { position: crossPosition, account: CROSS_ACCOUNT },
    { position: isolatedPosition, account: ISOLATED_ACCOUNT },
  ])(
    'withholds margin without risk metadata ($position.leverage.type)',
    async ({ position, account }) => {
      const { provider, clientInstance } = buildPreviewProvider(account);
      clientInstance.getOrderBookDetails.mockRejectedValue(
        new Error('transport down'),
      );
      expect(
        await provider.previewPositionModify({
          ...crossAdd,
          position,
          leverage: 3,
        }),
      ).toMatchObject({
        resulting: {
          margin: { available: false, reason: 'missing_inputs' },
          liquidationPrice: { available: false, reason: 'missing_inputs' },
        },
      });
    },
  );

  it('can price held Cross margin without market metadata', async () => {
    const { provider, clientInstance } = buildPreviewProvider(CROSS_ACCOUNT);
    clientInstance.getOrderBookDetails.mockRejectedValue(
      new Error('transport down'),
    );

    expect(
      await provider.previewPositionModify({ ...crossAdd, leverage: 20 }),
    ).toMatchObject({
      resulting: {
        margin: { available: true, value: 1000 },
        liquidationPrice: { available: false, reason: 'missing_inputs' },
      },
    });
  });

  it('uses cached risk fractions and surfaces invalid fractions on refresh', async () => {
    const { provider, clientInstance } = buildPreviewProvider(CROSS_ACCOUNT);
    clientInstance.getOrderBookDetails.mockResolvedValueOnce({
      code: 200,
      orderBookDetails: [{ ...BTC_DETAILS, maintenanceMarginFraction: 0 }],
    });
    await expect(provider.previewPositionModify(crossAdd)).rejects.toThrow(
      'Invalid Lighter venue data',
    );
    await provider.previewPositionModify(crossAdd);
    await provider.previewPositionModify(crossAdd);
    expect(clientInstance.getOrderBookDetails).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['absent', []],
    ['flat', CROSS_ACCOUNT.positions.map((row) => ({ ...row, position: '0' }))],
    ['isolated', ISOLATED_ACCOUNT.positions],
  ])(
    'returns none when the read shows a %s Cross BTC row',
    async (_label, positions) => {
      const { provider, clientInstance } = buildPreviewProvider({
        ...CROSS_ACCOUNT,
        positions,
      });
      // The live read succeeded, so the client's snapshot is stale: there
      // is no matching Cross position to project, and no market read.
      expect(await provider.previewPositionModify(crossAdd)).toStrictEqual({
        status: 'none',
      });
      expect(clientInstance.getOrderBookDetails).not.toHaveBeenCalled();
    },
  );

  it('returns none when the account row is in the other margin mode', async () => {
    const { provider } = buildPreviewProvider({
      ...CROSS_ACCOUNT,
      positions: CROSS_ACCOUNT.positions.map((row) => ({
        ...row,
        allocatedMargin: '1000',
      })),
    });
    // A Cross row cannot back an isolated projection: without a matching
    // isolated row the stale client snapshot is not used.
    expect(
      await provider.previewPositionModify({
        ...crossAdd,
        position: isolatedPosition,
      }),
    ).toStrictEqual({ status: 'none' });
  });

  it('reclassifies a client full close from the live size and entry', async () => {
    const { provider } = buildPreviewProvider(CROSS_ACCOUNT);
    expect(
      await provider.previewPositionModify({
        ...crossAdd,
        direction: 'short',
        size: '0.04',
        position: { ...crossPosition, size: '0.04', entryPrice: '1' },
      }),
    ).toMatchObject({
      status: 'open',
      kind: 'decrease',
      resulting: { size: expect.closeTo(0.06), entryPrice: 98000 },
    });
  });

  it('uses the Cross-only account value for a short alongside an isolated position', async () => {
    const { provider } = buildPreviewProvider({
      ...CROSS_ACCOUNT,
      crossAssetValue: '1200',
      positions: [
        ...ISOLATED_ACCOUNT.positions,
        ...CROSS_ACCOUNT.positions.filter((row) => row.symbol === 'ETH'),
      ],
    });
    // Four short ETH at 2800; equity 1200 and maintenance 168.
    expect(
      await provider.previewPositionModify({
        ...crossAdd,
        position: { ...crossPosition, symbol: 'ETH', size: '-2' },
        direction: 'short',
        size: '2',
        price: '2800',
      }),
    ).toMatchObject({
      resulting: {
        direction: 'short',
        liquidationPrice: {
          available: true,
          value: expect.closeTo(3054.18719212, 6),
        },
      },
    });
  });

  it('withholds mixed-account liquidation without Cross-only equity', async () => {
    const { provider } = buildPreviewProvider({
      ...CROSS_ACCOUNT,
      crossAssetValue: undefined,
      positions: [
        ...CROSS_ACCOUNT.positions,
        ...ISOLATED_ACCOUNT.positions.map((row) => ({
          ...row,
          symbol: 'SOL',
        })),
      ],
    });
    expect(await provider.previewPositionModify(crossAdd)).toMatchObject({
      resulting: {
        liquidationPrice: { available: false, reason: 'missing_inputs' },
      },
    });
  });

  it.each([
    {
      account: CROSS_ACCOUNT,
      position: crossPosition,
      margin: { available: true, value: 2000 },
    },
    {
      account: ISOLATED_ACCOUNT,
      position: isolatedPosition,
      margin: { available: false, reason: 'missing_inputs' },
    },
  ])(
    'withholds only fee-dependent values without a quote ($position.leverage.type)',
    async ({ account, position, margin }) => {
      const { provider } = buildPreviewProvider(account);
      expect(
        await provider.previewPositionModify({
          position,
          direction: 'long',
          size: '0.1',
          price: '100000',
          leverage: 10,
        }),
      ).toMatchObject({
        status: 'open',
        resulting: {
          margin,
          liquidationPrice: { available: false, reason: 'missing_inputs' },
        },
      });
    },
  );

  it('deducts an explicit fee from isolated collateral', async () => {
    const { provider } = buildPreviewProvider(ISOLATED_ACCOUNT);
    expect(
      await provider.previewPositionModify({
        ...crossAdd,
        position: isolatedPosition,
        size: '0.05',
        feeAmountUsd: 5,
      }),
    ).toMatchObject({ resulting: { margin: { available: true, value: 995 } } });
  });

  it.each([
    {
      name: 'empty response',
      lookup: (
        l1Address: string,
      ): Promise<LighterAccountsByL1AddressResponse> =>
        Promise.resolve({ code: 200, l1Address, subAccounts: [] }),
    },
    {
      name: '21100',
      lookup: (): Promise<never> =>
        Promise.reject(new LighterApiError('account not found', 21100)),
    },
  ])(
    'returns none after switching to a wallet with no account ($name)',
    async ({ lookup }) => {
      const { provider, clientInstance, getUserAddressMock } =
        buildPreviewProvider(CROSS_ACCOUNT, { configuredAccountIndex: null });
      await provider.getPositions({ includeProtection: false });
      clientInstance.getAccountByIndex.mockClear();
      const newAddress = `0x${'b'.repeat(40)}`;
      getUserAddressMock.mockReturnValue(newAddress);
      clientInstance.getAccountsByL1Address.mockImplementation(lookup);

      expect(await provider.previewPositionModify(crossAdd)).toStrictEqual({
        status: 'none',
      });
      expect(clientInstance.getAccountsByL1Address).toHaveBeenLastCalledWith(
        newAddress,
      );
      expect(clientInstance.getAccountByIndex).not.toHaveBeenCalled();
    },
  );

  it('rejects a wallet switch while the account read is pending', async () => {
    const { provider, clientInstance, getUserAddressMock } =
      buildPreviewProvider(CROSS_ACCOUNT);
    const started = createDeferred<void>();
    const release = createDeferred<void>();
    clientInstance.getAccountByIndex.mockImplementationOnce(async () => {
      started.resolve();
      await release.promise;
      return { code: 200, accounts: [CROSS_ACCOUNT] };
    });
    const result = provider.previewPositionModify(crossAdd);
    await started.promise;
    getUserAddressMock.mockReturnValue(`0x${'b'.repeat(40)}`);
    release.resolve();
    await expect(result).rejects.toThrow(
      PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE,
    );
  });

  describe('isolated positions', () => {
    it('projects an add against the allocated margin', async () => {
      const { provider } = buildPreviewProvider(ISOLATED_ACCOUNT);

      const result = await provider.previewPositionModify({
        position: isolatedPosition,
        direction: 'long',
        size: '0.05',
        price: '100000',
        feeAmountUsd: 0,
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
            value: expect.closeTo(90080.97165992, 6),
          },
        },
      });
    });

    it('uses the rounded venue fraction for added collateral and liquidation at 3×', async () => {
      const { provider } = buildPreviewProvider(ISOLATED_ACCOUNT);
      const result = await provider.previewPositionModify({
        ...crossAdd,
        position: isolatedPosition,
        size: '0.05',
        leverage: 3,
      });

      // The added $5,000 uses 3333/10000, so collateral is $500 + $1,666.50.
      expect(result).toMatchObject({
        status: 'open',
        kind: 'increase',
        resulting: {
          margin: { available: true, value: 2166.5 },
          liquidationPrice: {
            available: true,
            value: expect.closeTo((9900 - 2166.5) / (0.1 * (1 - 0.012)), 6),
          },
        },
      });
    });

    it('withholds the resulting margin of a reduce: the venue’s release rules are unverified', async () => {
      const { provider } = buildPreviewProvider(ISOLATED_ACCOUNT);

      const result = await provider.previewPositionModify({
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

      const result = await provider.previewPositionModify({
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
      const { provider, clientInstance } =
        buildPreviewProvider(ISOLATED_ACCOUNT);

      const result = await provider.previewPositionModify({
        position: isolatedPosition,
        direction: 'short',
        size: '0.05',
        price: '100000',
        leverage: 10,
      });

      expect(clientInstance.getOrderBookDetails).not.toHaveBeenCalled();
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

      const result = await built.provider.previewPositionModify({
        position: isolatedPosition,
        direction: 'long',
        size: '0.05',
        price: '100000',
        feeAmountUsd: 0,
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

      const result = await provider.previewPositionModify({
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
    it('prices a captured mainnet SOL position without assuming absent Cross equity', async () => {
      const account = convertKeysToCamelCase(
        CAPTURED_PREMIUM_CLASS_ACCOUNT_WIRE,
      ) as LighterSubAccount;
      const market = convertKeysToCamelCase(
        CAPTURED_SOL_ORDER_BOOK_DETAIL_WIRE,
      ) as LighterOrderBookDetail;
      const { provider, clientInstance } = buildPreviewProvider({
        ...account,
        index: ACCOUNT.index,
        l1Address: ACCOUNT.l1Address,
      });
      clientInstance.getOrderBookDetails.mockResolvedValue({
        code: 200,
        orderBookDetails: [market],
      });
      const [position] = await provider.getPositions({
        includeProtection: false,
      });

      // The short increases to 10.05 SOL; the account row implies a mark
      // of 62.392 and holds 33.33%. The market's last trade is not the mark.
      expect(
        await provider.previewPositionModify({
          position,
          direction: 'short',
          size: '1',
          price: '62',
          leverage: 3,
          feeAmountUsd: 0,
        }),
      ).toMatchObject({
        status: 'open',
        kind: 'increase',
        resulting: {
          margin: { available: true, value: expect.closeTo(208.99229868, 6) },
          liquidationPrice: { available: false, reason: 'missing_inputs' },
        },
      });
    });

    it('projects an add against the Cross account value and maintenance', async () => {
      const { provider } = buildPreviewProvider(CROSS_ACCOUNT);

      const result = await provider.previewPositionModify({
        position: crossPosition,
        direction: 'long',
        size: '0.1',
        price: '100000',
        feeAmountUsd: 0,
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
            value: expect.closeTo(73299.5951417, 6),
          },
        },
      });
    });

    it('uses the rounded venue fraction for $30,000 of resulting notional at 3×', async () => {
      const { provider } = buildPreviewProvider(CROSS_ACCOUNT);
      const result = await provider.previewPositionModify({
        ...crossAdd,
        size: '0.2',
        leverage: 3,
      });

      // The venue encodes 3× as 3333/10000, not exactly one third.
      expect(result).toMatchObject({
        status: 'open',
        kind: 'increase',
        resulting: {
          margin: { available: true, value: expect.closeTo(9999, 6) },
        },
      });
    });

    it.each([
      ['omitted', {}],
      ['explicit', { marginMode: 'cross' as const }],
    ] as const)(
      'retains the exact live fraction with %s matching mode at the same held leverage',
      async (_mode, marginModeParams) => {
        const { provider, calls } = buildPreviewProvider({
          ...CROSS_ACCOUNT,
          positions: [
            { ...CROSS_ACCOUNT.positions[0], initialMarginFraction: '30.00' },
            CROSS_ACCOUNT.positions[1],
          ],
        });
        const result = await provider.previewPositionModify({
          ...crossAdd,
          size: '0.2',
          leverage: 3,
        });

        // The account displays 3×, but the setting is 30.00%, not 33.33%.
        expect(result).toMatchObject({
          resulting: {
            margin: { available: true, value: expect.closeTo(9000, 6) },
          },
        });
        expect(
          await provider.placeOrder({
            symbol: 'BTC',
            isBuy: true,
            size: '0.2',
            price: '100000',
            orderType: 'limit',
            leverage: 3,
            ...marginModeParams,
          }),
        ).toMatchObject({ success: true });
        expect(calls.map((call) => call.function)).not.toContain(
          '_signUpdateLeverage',
        );
      },
    );

    it('withholds Cross liquidation for a captured Unified Trading Account', async () => {
      const unified = convertKeysToCamelCase(
        CAPTURED_FEE_PAYING_ACCOUNT_WIRE,
      ) as LighterSubAccount;
      const { provider } = buildPreviewProvider({
        ...CROSS_ACCOUNT,
        ...unified,
        index: ACCOUNT.index,
        l1Address: ACCOUNT.l1Address,
        crossAssetValue: '5600',
        positions: CROSS_ACCOUNT.positions,
      });

      // Unified accounts can back Cross with non-USDC multi-asset collateral,
      // so reported Cross equity does not prove the simple formula applies.
      expect(await provider.previewPositionModify(crossAdd)).toMatchObject({
        resulting: {
          margin: { available: true, value: 2000 },
          liquidationPrice: { available: false, reason: 'missing_inputs' },
        },
      });
    });

    it('withholds Cross liquidation when a non-USDC margin asset is enabled', async () => {
      const { provider } = buildPreviewProvider({
        ...CROSS_ACCOUNT,
        assets: [
          { symbol: 'ETH', assetId: 1, marginMode: 'enabled' },
          { symbol: 'USDC', assetId: 3, marginMode: 'enabled' },
        ],
      });

      expect(await provider.previewPositionModify(crossAdd)).toMatchObject({
        resulting: {
          margin: { available: true, value: 2000 },
          liquidationPrice: { available: false, reason: 'missing_inputs' },
        },
      });
    });

    it('realizes the closed part at the fill price but margins the remainder at the mark', async () => {
      const { provider } = buildPreviewProvider({
        ...CROSS_ACCOUNT,
        positions: CROSS_ACCOUNT.positions.map((row) => ({
          ...row,
          initialMarginFraction: '10.00',
        })),
      });

      const result = await provider.previewPositionModify({
        position: crossPosition,
        direction: 'short',
        size: '0.04',
        price: '95000',
        leverage: 10,
      });

      // Initial margin: 0.06 * 100000 * 0.1 = 600. At that same mark,
      // equity is 5600 + 0.04 * (95000 − 100000) = 5400, and maintenance
      // is 204 − 120 + 0.06 * 100000 * 0.012 = 156. Liquidation:
      // 100000 − (5400 − 156) / (0.06 * (1 − 0.012)).
      expect(result).toMatchObject({
        status: 'open',
        kind: 'decrease',
        resulting: {
          direction: 'long',
          size: expect.closeTo(0.06, 10),
          entryPrice: 98000,
          leverage: 10,
          margin: { available: true, value: expect.closeTo(600, 6) },
          liquidationPrice: {
            available: true,
            value: expect.closeTo(11538.46153846, 6),
          },
        },
      });
    });

    it('uses the fill for the flipped entry and the mark for Cross margin', async () => {
      const { provider } = buildPreviewProvider(CROSS_ACCOUNT);

      const result = await provider.previewPositionModify({
        position: crossPosition,
        direction: 'short',
        size: '0.15',
        price: '90000',
        feeAmountUsd: 0,
        leverage: 10,
      });

      // The fill closes 0.1 BTC and opens a 0.05 short, so marked equity
      // is 5600 − 0.15 * (100000 − 90000) = 4100. At the mark, initial
      // margin is 5000 * 0.1 = 500 and maintenance is 204 − 120 + 60 = 144.
      // Liquidation: 100000 + (4100 − 144) / (0.05 * (1 + 0.012)).
      expect(result).toStrictEqual({
        status: 'open',
        kind: 'flip',
        current: {
          margin: { available: true, value: 500 },
          liquidationPrice: { available: true, value: 60000 },
        },
        resulting: {
          direction: 'short',
          size: expect.closeTo(0.05, 10),
          entryPrice: 90000,
          leverage: 10,
          margin: { available: true, value: expect.closeTo(500, 6) },
          liquidationPrice: {
            available: true,
            value: expect.closeTo(178181.81818182, 6),
          },
        },
      });
    });

    it('reports covered_by_account when no positive price liquidates a long', async () => {
      const built = buildPreviewProvider({
        ...CROSS_ACCOUNT,
        collateral: '1000000',
        crossAssetValue: '1000600',
        availableBalance: '998940',
      });

      const result = await built.provider.previewPositionModify({
        position: crossPosition,
        direction: 'long',
        size: '0.1',
        price: '100000',
        feeAmountUsd: 0,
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
        built.provider.previewPositionModify({
          position: crossPosition,
          direction: 'long',
          size: '0.1',
          price: '100000',
          leverage: 10,
        }),
      ).rejects.toThrow('Invalid Lighter venue data');
    });

    it('refuses to preview a public pool position', async () => {
      const built = buildPreviewProvider({
        ...CROSS_ACCOUNT,
        accountType: LIGHTER_ACCOUNT_KIND.publicPool,
      });

      await expect(
        built.provider.previewPositionModify({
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

      const result = await built.provider.previewPositionModify({
        position: crossPosition,
        direction: 'long',
        size: '0.1',
        price: '100000',
        feeAmountUsd: 0,
        leverage: 10,
      });

      expect(result).toMatchObject({
        resulting: {
          margin: { available: true, value: 2000 },
          liquidationPrice: { available: false, reason: 'missing_inputs' },
        },
      });
    });

    it('uses the account row instead of a stale client mark', async () => {
      const built = buildPreviewProvider({
        ...CROSS_ACCOUNT,
        collateral: '600',
        crossAssetValue: '1200',
        availableBalance: '0',
      });

      const result = await built.provider.previewPositionModify({
        position: { ...crossPosition, positionValue: '0' },
        direction: 'short',
        size: '0.04',
        price: '',
        leverage: 10,
      });

      // A reduce needs no fill price: the account row implies a mark of 100000.
      // TAV' = 1200 + 0.1 * (100000 − 100000) = 1200, MMR' =
      // 204 − 120 + 0.06 * 100000 * 0.012 = 156. Liquidation:
      // 100000 − (1200 − 156) / (0.06 * (1 − 0.012)).
      expect(result).toMatchObject({
        resulting: {
          margin: { available: true, value: expect.closeTo(600, 6) },
          liquidationPrice: {
            available: true,
            value: expect.closeTo(82388.66396761, 6),
          },
        },
      });
    });

    it('uses the streamed mark for margin but not as a substitute for account maintenance', async () => {
      const { provider } = buildPreviewProvider(
        {
          ...CROSS_ACCOUNT,
          positions: [{ ...CROSS_ACCOUNT.positions[0], positionValue: '0' }],
        },
        { webSocketCtor: fakeStreamCtor },
      );
      const unsubscribe = provider.subscribeToPrices({
        symbols: ['BTC'],
        callback: vi.fn(),
      });
      try {
        const socket =
          StreamFakeWebSocket.instances[
            StreamFakeWebSocket.instances.length - 1
          ];
        socket.open();
        socket.onmessage?.({
          data: JSON.stringify({
            type: 'subscribed/market_stats',
            channel: 'market_stats:all',
            market_stats: {
              '1': {
                symbol: 'BTC',
                market_id: 1,
                mark_price: '90000',
                index_price: '89900',
                mid_price: '89950',
                best_ask_price: '90001',
                best_bid_price: '89999',
                last_trade_price: '89950',
                open_interest: '1000',
                open_interest_limit: '100000',
                funding_rate: '0.001',
                daily_quote_token_volume: 5,
                daily_price_change: 0.5,
              },
            },
          }),
        });
        expect(
          await provider.previewPositionModify({
            ...crossAdd,
            direction: 'short',
            size: '0.04',
            price: '',
          }),
        ).toMatchObject({
          resulting: {
            margin: { available: true, value: expect.closeTo(540) },
            liquidationPrice: { available: false, reason: 'missing_inputs' },
          },
        });
      } finally {
        unsubscribe();
        await provider.disconnect();
      }
    });

    it('keeps a fee out of the Cross margin requirement but subtracts it from equity', async () => {
      const { provider } = buildPreviewProvider(CROSS_ACCOUNT);
      expect(
        await provider.previewPositionModify({
          ...crossAdd,
          feeAmountUsd: 5,
          leverage: 100,
        }),
      ).toMatchObject({
        resulting: {
          margin: { available: true, value: 400 },
          liquidationPrice: {
            available: true,
            value: expect.closeTo(73324.89878543, 6),
          },
        },
      });
    });

    it('withholds Cross margin when the projected mark is unknown', async () => {
      const built = buildPreviewProvider({
        ...CROSS_ACCOUNT,
        positions: [
          { ...CROSS_ACCOUNT.positions[0], positionValue: '0' },
          CROSS_ACCOUNT.positions[1],
        ],
      });

      const result = await built.provider.previewPositionModify({
        position: { ...crossPosition, positionValue: '0' },
        direction: 'short',
        size: '0.04',
        price: '95000',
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
      const { provider, clientInstance } = buildPreviewProvider(CROSS_ACCOUNT);

      const result = await provider.previewPositionModify({
        position: { ...crossPosition, size: '0' },
        direction: 'long',
        size: '0.1',
        price: '100000',
        leverage: 10,
      });

      expect(clientInstance.getAccountByIndex).not.toHaveBeenCalled();
      expect(clientInstance.getOrderBookDetails).not.toHaveBeenCalled();
      expect(result).toStrictEqual({ status: 'none' });
    });

    it('returns none without a usable price on an increase', async () => {
      const { provider } = buildPreviewProvider(CROSS_ACCOUNT);

      const result = await provider.previewPositionModify({
        position: crossPosition,
        direction: 'long',
        size: '0.1',
        price: '',
        leverage: 10,
      });

      expect(result).toStrictEqual({ status: 'none' });
    });

    it('does not reuse the unbound client snapshot when the account read fails', async () => {
      const built = buildPreviewProvider(CROSS_ACCOUNT);
      built.clientInstance.getAccountByIndex.mockRejectedValue(
        new Error('transport down'),
      );

      await expect(
        built.provider.previewPositionModify(crossAdd),
      ).rejects.toThrow(PERPS_ERROR_CODES.ACCOUNT_STATE_FAILED);
      expect(built.clientInstance.getOrderBookDetails).not.toHaveBeenCalled();
    });

    it('surfaces venue-data integrity failures instead of degrading', async () => {
      const built = buildPreviewProvider(CROSS_ACCOUNT);
      built.clientInstance.getAccountByIndex.mockRejectedValue(
        new Error('Invalid Lighter venue data: malformed position'),
      );

      await expect(
        built.provider.previewPositionModify({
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
