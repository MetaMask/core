import { describe, expect, it, vi } from 'vitest';

import { PERPS_ERROR_CODES } from '../../../src/perpsErrorCodes.js';
import {
  convertKeysToCamelCase,
  LighterApiError,
} from '../../../src/services/LighterClientService.js';
import {
  getLighterAccountTier,
  isLighterTradingAccountKind,
} from '../../../src/utils/lighterAccountTier.js';
import {
  CAPTURED_FEE_PAYING_ACCOUNT_WIRE,
  CAPTURED_FEE_TIER_NAMES,
  CAPTURED_LLP_POOL_WIRE,
  CAPTURED_PREMIUM_CLASS_ACCOUNT_WIRE,
  CAPTURED_STAKING_POOL_WIRE,
  DOCUMENTED_ACCOUNT_LIMITS_WIRE,
  DOCUMENTED_PUBLIC_POOL_WIRE,
} from '../../fixtures/lighterMainnetSamples.js';
import {
  buildProvider,
  fakeStreamCtor,
  StreamFakeWebSocket,
} from '../../helpers/lighterProvider.js';
import type { BuiltProvider } from '../../helpers/lighterProvider.js';
import { createDeferred } from '../../helpers/serviceMocks.js';

vi.mock(
  import('../../../src/services/LighterClientService'),
  async (importOriginal) => ({
    ...(await importOriginal()),
    LighterClientService: vi.fn(),
  }),
);
vi.mock('../../../src/services/LighterWalletService');

/**
 * Mint the session's auth token, the prerequisite for the authenticated
 * `accountLimits` read the tier resolution shares.
 *
 * @param built - Provider bundle under test.
 * @returns Resolves once a read has minted the session's auth token.
 */
const mintAuthToken = async (built: BuiltProvider): Promise<void> => {
  await built.provider.getOrders();
};

/**
 * Yield one macrotask so pending provider work progresses.
 *
 * @returns Resolves after one macrotask round.
 */
const tick = async (): Promise<void> =>
  await new Promise((resolve) => setImmediate(resolve));

describe('Lighter account tiers (accountLimits)', () => {
  describe('tier resolution', () => {
    it('serves the resolved tier on account reads once the session has an auth token', async () => {
      const built = buildProvider();
      built.clientInstance.getAccountLimits.mockResolvedValue({
        code: 200,
        userTier: 'std',
        userTierName: 'standard',
        currentMakerFeeTick: 0,
        currentTakerFeeTick: 0,
      });
      await mintAuthToken(built);
      const state = await built.provider.getAccountState();
      expect(state.accountTier).toBe('standard');
    });

    it('falls back to the compact user_tier code when the name is missing', async () => {
      const built = buildProvider();
      built.clientInstance.getAccountLimits.mockResolvedValue({
        code: 200,
        userTier: 'plus',
      });
      await mintAuthToken(built);
      expect((await built.provider.getAccountState()).accountTier).toBe('plus');
    });

    it('classifies an unmapped tier name as unknown without blocking the account', async () => {
      // Whatever the venue reports that the mapping does not carry must
      // not gate the account or fabricate a label.
      const built = buildProvider();
      built.clientInstance.getAccountLimits.mockResolvedValue({
        code: 200,
        userTierName: 'metamask_private_base',
        currentMakerFeeTick: 50,
        currentTakerFeeTick: 50,
      });
      await mintAuthToken(built);
      const state = await built.provider.getAccountState();
      expect(state.accountTier).toBe('unknown');
      expect(state.totalBalance).toBe('10500');
    });

    it('classifies the confirmed MetaMask tier name Lighter reports', async () => {
      // `mm-base` is the tier MetaMask moves its Standard users to; the
      // account reads back under that name once it is on the tier.
      const built = buildProvider();
      built.clientInstance.getAccountLimits.mockResolvedValue({
        code: 200,
        userTier: 'mm-base',
        userTierName: 'mm-base',
        currentMakerFeeTick: 50,
        currentTakerFeeTick: 50,
      });
      await mintAuthToken(built);
      expect((await built.provider.getAccountState()).accountTier).toBe(
        'metamask_base',
      );
    });

    it('omits the tier instead of minting an auth token for enrichment', async () => {
      // The account read must not set up a signer just to label the tier:
      // a session without a minted token omits the field.
      const built = buildProvider();
      const state = await built.provider.getAccountState();
      expect(state.accountTier).toBeUndefined();
      expect(built.clientInstance.getAccountLimits).not.toHaveBeenCalled();
    });

    it('keeps serving the last resolved tier when a refresh fails', async () => {
      const built = buildProvider();
      built.clientInstance.getAccountLimits.mockResolvedValue({
        code: 200,
        userTierName: 'plus',
        currentMakerFeeTick: 50,
        currentTakerFeeTick: 50,
      });
      await mintAuthToken(built);
      expect((await built.provider.getAccountState()).accountTier).toBe('plus');
      built.clientInstance.getAccountLimits.mockRejectedValue(
        new Error('venue down'),
      );
      expect((await built.provider.getAccountState()).accountTier).toBe('plus');
    });

    it('reuses the cached snapshot within its TTL', async () => {
      const built = buildProvider();
      await mintAuthToken(built);
      await built.provider.getAccountState();
      await built.provider.getAccountState();
      expect(built.clientInstance.getAccountLimits).toHaveBeenCalledTimes(1);
    });
  });

  describe('calculateFees', () => {
    it('quotes the venue fee ticks of the account tier', async () => {
      // Fee ticks are the venue's unit everywhere (1e6 = 100%): 50 ticks
      // are 0.5 bps, the fee the MetaMask Base tier pays — quoted from the
      // account's own accountLimits regardless of whether its tier name is
      // mapped yet.
      const built = buildProvider();
      built.clientInstance.getAccountLimits.mockResolvedValue({
        code: 200,
        userTierName: 'metamask_private_base',
        currentMakerFeeTick: 50,
        currentTakerFeeTick: 50,
      });
      const fees = await built.provider.calculateFees({
        orderType: 'market',
        symbol: 'BTC',
        amount: '100',
      });
      expect(fees.feeRate).toBeCloseTo(0.00005, 12);
      expect(fees.feeAmount).toBeCloseTo(0.005, 12);
      expect(fees.protocolFeeRate).toBeCloseTo(0.00005, 12);
      expect(fees.metamaskFeeRate).toBe(0);
      expect(fees.chargesMetamaskBuilderFee).toBe(false);
    });

    it('prices maker and taker from their own ticks', async () => {
      const built = buildProvider();
      built.clientInstance.getAccountLimits.mockResolvedValue({
        code: 200,
        userTierName: 'metamask_private_vip',
        currentMakerFeeTick: 30,
        currentTakerFeeTick: 30,
      });
      const taker = await built.provider.calculateFees({
        orderType: 'market',
        symbol: 'BTC',
        amount: '200',
      });
      expect(taker.feeRate).toBeCloseTo(0.00003, 12);
      expect(taker.feeAmount).toBeCloseTo(0.006, 12);
      const maker = await built.provider.calculateFees({
        orderType: 'limit',
        symbol: 'BTC',
        amount: '200',
        isMaker: true,
      });
      expect(maker.feeRate).toBeCloseTo(0.00003, 12);
    });

    it('quotes the staking-adjusted premium ticks exactly', async () => {
      // premium_7 (500k LIT): maker 28 / taker 196 ticks — the effective
      // per-account rate, not a tier-level constant.
      const built = buildProvider();
      built.clientInstance.getAccountLimits.mockResolvedValue({
        code: 200,
        userTier: 'premium_7',
        userTierName: 'premium_7',
        currentMakerFeeTick: 28,
        currentTakerFeeTick: 196,
      });
      const taker = await built.provider.calculateFees({
        orderType: 'market',
        symbol: 'BTC',
        amount: '10000',
      });
      expect(taker.feeRate).toBeCloseTo(0.000196, 12);
      expect(taker.feeAmount).toBeCloseTo(1.96, 10);
      const maker = await built.provider.calculateFees({
        orderType: 'limit',
        symbol: 'BTC',
        amount: '10000',
        isMaker: true,
      });
      expect(maker.feeRate).toBeCloseTo(0.000028, 12);
    });

    it('quotes the standard tier as the venue reports it', async () => {
      const built = buildProvider();
      const fees = await built.provider.calculateFees({
        orderType: 'market',
        symbol: 'BTC',
        amount: '100',
      });
      expect(fees.feeRate).toBe(0);
      expect(fees.feeAmount).toBe(0);
    });

    it('fails closed when the tier limits are unreadable', async () => {
      const built = buildProvider();
      built.clientInstance.getAccountLimits.mockRejectedValue(
        new LighterApiError('auth required', 20001),
      );
      await expect(
        built.provider.calculateFees({
          orderType: 'market',
          symbol: 'BTC',
          amount: '100',
        }),
      ).rejects.toThrow('fee quote unavailable');
    });

    it('fails closed when the response omits the fee ticks', async () => {
      const built = buildProvider();
      built.clientInstance.getAccountLimits.mockResolvedValue({
        code: 200,
        userTierName: 'plus',
      });
      await expect(
        built.provider.calculateFees({
          orderType: 'market',
          symbol: 'BTC',
          amount: '100',
        }),
      ).rejects.toThrow('fee quote unavailable');
    });

    it('fails a forced quote whose fresh read failed instead of pricing the stale tier', async () => {
      // The backend moved the account's tier; the next fee-stream refresh
      // asks for fresh rates (skipCache) and the venue rate-limits the
      // read. The cached snapshot is the OLD tier's ticks — most visibly a
      // Standard account's zero — so the quote must fail, not serve it.
      const built = buildProvider();
      await built.provider.calculateFees({
        orderType: 'market',
        symbol: 'BTC',
        amount: '100',
      });
      built.clientInstance.getAccountLimits.mockRejectedValue(
        new LighterApiError('too many requests', 429),
      );
      await expect(
        built.provider.calculateFees({
          orderType: 'market',
          symbol: 'BTC',
          amount: '100',
          skipCache: true,
        }),
      ).rejects.toThrow('fee quote unavailable');
      // The stale snapshot stays the account's last KNOWN tier for display.
      await mintAuthToken(built);
      expect(
        (await built.provider.getAccountState()).accountTier,
      ).toBeDefined();
    });

    it('does not refetch the tier snapshot for back-to-back quotes', async () => {
      const built = buildProvider();
      await built.provider.calculateFees({
        orderType: 'market',
        symbol: 'BTC',
        amount: '100',
      });
      await built.provider.calculateFees({
        orderType: 'limit',
        symbol: 'BTC',
        amount: '100',
        isMaker: true,
      });
      expect(built.clientInstance.getAccountLimits).toHaveBeenCalledTimes(1);
    });

    it('re-reads the tier when the quote asks for fresh rates', async () => {
      // `skipCache` is the fee stream's contract after the account's own
      // fills and invalidations: the ticks can change under the cache.
      const built = buildProvider();
      await built.provider.calculateFees({
        orderType: 'market',
        symbol: 'BTC',
        amount: '100',
      });
      expect(built.clientInstance.getAccountLimits).toHaveBeenCalledTimes(1);
      await built.provider.calculateFees({
        orderType: 'market',
        symbol: 'BTC',
        amount: '100',
        skipCache: true,
      });
      expect(built.clientInstance.getAccountLimits).toHaveBeenCalledTimes(2);
    });

    it('refuses to quote a tier read under a wallet that has since switched', async () => {
      const built = buildProvider();
      const heldLimits = createDeferred<unknown>();
      built.clientInstance.getAccountLimits.mockImplementationOnce(
        () => heldLimits.promise as never,
      );
      const quote = built.provider.calculateFees({
        orderType: 'market',
        symbol: 'BTC',
        amount: '100',
      });
      await tick();
      // The quote is parked on the tier read with account A's identity
      // resolved. Switching wallets must invalidate it, not return A's
      // rate for account B.
      built.getUserAddressMock.mockReturnValue(
        '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      );
      const statusAfterSwitch = built.provider
        .getExchangeAccountStatus({ providerId: 'lighter' })
        .catch((error: unknown) => error);
      await tick();
      heldLimits.resolve({
        code: 200,
        userTierName: 'plus',
        currentMakerFeeTick: 50,
        currentTakerFeeTick: 50,
      });
      await expect(quote).rejects.toThrow('wallet switched accounts');
      await statusAfterSwitch;
    });
  });

  describe('tiered accounts trade', () => {
    const editTarget = (): {
      orderIndex: string;
      orderId: string;
      clientOrderIndex: number;
      marketIndex: number;
      ownerAccountIndex: number;
      initialBaseAmount: string;
      remainingBaseAmount: string;
      filledBaseAmount: string;
      price: string;
      isAsk: boolean;
      type: string;
      timeInForce: string;
      reduceOnly: number;
      status: string;
      orderExpiry: number;
      timestamp: number;
    } => ({
      orderIndex: '288230376151711745',
      orderId: '288230376151711745',
      clientOrderIndex: 1,
      marketIndex: 1,
      ownerAccountIndex: 28,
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
      timestamp: 1700000000,
    });

    it('places and cancels for a private-tier account the venue has not named yet', async () => {
      // Tier acceptance must not depend on the tier NAME mapping: a kind-0
      // account whose tier label is unknown still trades.
      const built = buildProvider();
      built.clientInstance.getAccountLimits.mockResolvedValue({
        code: 200,
        userTierName: 'metamask_private_base',
        currentMakerFeeTick: 50,
        currentTakerFeeTick: 50,
      });
      const placed = await built.provider.placeOrder({
        symbol: 'BTC',
        isBuy: true,
        size: '0.001',
        orderType: 'limit',
        price: '90000',
      });
      expect(placed.success).toBe(true);
      const cancelled = await built.provider.cancelOrder({
        symbol: 'BTC',
        orderId: '555',
        orderType: 'limit',
      });
      expect(cancelled).toMatchObject({ success: true });
    });

    it('edits a resting order for a private-tier account the venue has not named yet', async () => {
      vi.useFakeTimers();
      try {
        const built = buildProvider({
          registeredKey: '9c'.repeat(40),
        });
        built.clientInstance.getAccountLimits.mockResolvedValue({
          code: 200,
          userTierName: 'metamask_private_base',
          currentMakerFeeTick: 50,
          currentTakerFeeTick: 50,
        });
        let row = editTarget();
        built.clientInstance.getEditableOrders.mockImplementation(async () => ({
          code: 200,
          orders: [row],
        }));
        built.clientInstance.sendTx.mockImplementation(async () => {
          row = { ...row, price: '91000' };
          return { code: 200 };
        });
        built.clientInstance.getTx
          .mockResolvedValueOnce({
            code: 200,
            hash: 'dddd000000000001',
            accountIndex: 28,
            apiKeyIndex: 7,
            nonce: 42,
            status: 1,
          })
          .mockResolvedValue({
            code: 200,
            hash: 'dddd000000000001',
            accountIndex: 28,
            apiKeyIndex: 7,
            nonce: 42,
            status: 2,
          });

        const edited = built.provider.editOrder({
          orderId: '288230376151711745',
          newOrder: {
            symbol: 'BTC',
            orderType: 'limit',
            isBuy: true,
            size: '0.001',
            price: '91000',
          },
        });
        await vi.advanceTimersByTimeAsync(3000);
        expect(await edited).toMatchObject({ success: true });
      } finally {
        vi.useRealTimers();
      }
    });

    it('maps the tier trading cap rejection to a structured code on placement', async () => {
      const built = buildProvider();
      built.clientInstance.sendTx.mockRejectedValue(
        new LighterApiError(
          "You've reached the limit of Standard trading and can now only close or reduce positions.",
          52002,
        ),
      );
      const placed = await built.provider.placeOrder({
        symbol: 'BTC',
        isBuy: true,
        size: '0.001',
        orderType: 'limit',
        price: '90000',
      });
      expect(placed.success).toBe(false);
      expect(placed.errorCode).toBe(PERPS_ERROR_CODES.ACCOUNT_TIER_CAP_REACHED);
    });

    it('maps the tier trading cap rejection to a structured code on cancellation', async () => {
      const built = buildProvider();
      built.clientInstance.sendTx.mockRejectedValue(
        new LighterApiError('cap reached', 52002),
      );
      const cancelled = await built.provider.cancelOrder({
        symbol: 'BTC',
        orderId: '555',
        orderType: 'limit',
      });
      expect(cancelled.success).toBe(false);
      expect(cancelled.errorCode).toBe(
        PERPS_ERROR_CODES.ACCOUNT_TIER_CAP_REACHED,
      );
    });

    it('leaves other venue rejections unclassified', async () => {
      const built = buildProvider();
      built.clientInstance.sendTx.mockRejectedValue(
        new LighterApiError('insufficient margin', 21006),
      );
      const placed = await built.provider.placeOrder({
        symbol: 'BTC',
        isBuy: true,
        size: '0.001',
        orderType: 'limit',
        price: '90000',
      });
      expect(placed.success).toBe(false);
      expect(placed.errorCode).toBeUndefined();
    });
  });

  describe('capabilities and streams', () => {
    it('reports the resolved tier in order capabilities', async () => {
      const built = buildProvider();
      built.clientInstance.getAccountLimits.mockResolvedValue({
        code: 200,
        userTierName: 'plus',
        currentMakerFeeTick: 50,
        currentTakerFeeTick: 50,
      });
      await mintAuthToken(built);
      // Populate the session's tier snapshot; capabilities serve it from
      // the cache without resolving the account themselves.
      await built.provider.getAccountState();
      const capabilities = await built.provider.getOrderCapabilities({
        symbol: 'BTC',
      });
      expect(capabilities).toMatchObject({
        status: 'ready',
        accountTier: 'plus',
      });
    });

    it('omits the tier from capabilities until it resolved', async () => {
      const built = buildProvider();
      const capabilities = await built.provider.getOrderCapabilities({
        symbol: 'BTC',
      });
      expect(capabilities.status).toBe('ready');
      expect(capabilities).not.toHaveProperty('accountTier');
      expect(built.clientInstance.getAccountLimits).not.toHaveBeenCalled();
    });

    it('stamps stream account frames with the cached tier', async () => {
      const built = buildProvider({
        configuredAccountIndex: null,
        webSocketCtor: fakeStreamCtor,
      });
      built.clientInstance.getAccountLimits.mockResolvedValue({
        code: 200,
        userTierName: 'plus',
        currentMakerFeeTick: 50,
        currentTakerFeeTick: 50,
      });
      await mintAuthToken(built);
      // Populate the session's tier snapshot; the stream itself never reads
      // accountLimits.
      await built.provider.getAccountState();
      const callback = vi.fn();
      built.provider.subscribeToAccount({ callback });
      await new Promise((resolve) => setImmediate(resolve));
      const [socket] = StreamFakeWebSocket.instances;
      socket.open();
      await new Promise((resolve) => setImmediate(resolve));
      socket.onmessage?.({
        data: JSON.stringify({
          type: 'subscribed/user_stats',
          channel: 'user_stats:28',
          stats: {
            collateral: '100',
            portfolio_value: '110',
            leverage: '2',
            available_balance: '60',
            margin_usage: '40',
            buying_power: '0',
          },
        }),
      });
      await new Promise((resolve) => setImmediate(resolve));
      const frame = callback.mock.calls.at(-1)?.[0];
      expect(frame).toMatchObject({
        totalBalance: '110',
        accountTier: 'plus',
      });
      await built.provider.disconnect();
    });
  });

  describe('captured venue fixtures', () => {
    it('serves the captured fee-paying tier account as a regular account', async () => {
      // Recorded from GET /api/v1/account?by=index&value=739666, the
      // account behind a live 50-tick (0.5 bps) taker fill: a fee-bearing
      // tier account reports account kind 0, so the kind guard admits it.
      const camelized = convertKeysToCamelCase(
        CAPTURED_FEE_PAYING_ACCOUNT_WIRE,
      ) as typeof CAPTURED_FEE_PAYING_ACCOUNT_WIRE & {
        l1Address: string;
        positions: { unrealizedPnl: string }[];
      };
      const built = buildProvider({ configuredAccountIndex: null });
      // The captured row belongs to its own real wallet; bind the session
      // to it so the ownership assert matches the recorded address.
      built.getUserAddressMock.mockReturnValue(camelized.l1Address);
      const discovery = {
        code: 200,
        l1Address: camelized.l1Address,
        subAccounts: [camelized],
      };
      built.clientInstance.getAccountsByL1Address.mockResolvedValue(discovery);
      built.clientInstance.getAccountByIndex.mockResolvedValue({
        code: 200,
        accounts: [camelized],
      });
      built.clientInstance.getAccountLimits.mockResolvedValue(
        convertKeysToCamelCase(DOCUMENTED_ACCOUNT_LIMITS_WIRE),
      );
      await mintAuthToken(built);
      const state = await built.provider.getAccountState();
      expect(state.exchangeAccountStatus).toStrictEqual({
        registered: true,
        accountIndex: 739666,
      });
      expect(state.accountTier).toBe('standard');
      expect(state.totalBalance).toBe('76.991813');
      expect(state.spendableBalance).toBe('68.339447');
    });

    it('refuses the captured pool rows: pooled kinds are not regular accounts', () => {
      // Recorded live rows (staking pool 2, LLP 3) plus the venue's
      // documented public-pool example (1): none is a regular account.
      for (const pool of [
        DOCUMENTED_PUBLIC_POOL_WIRE,
        CAPTURED_STAKING_POOL_WIRE,
        CAPTURED_LLP_POOL_WIRE,
      ]) {
        expect(isLighterTradingAccountKind(pool.account_type)).toBe(false);
      }
      // Both captured fee-paying tier accounts — a 50-tick (Plus-class)
      // taker and a 28-tick (premium_7-class) maker — report the regular
      // kind, so fee-bearing tiers are never refused by the kind guard.
      expect(
        isLighterTradingAccountKind(
          CAPTURED_FEE_PAYING_ACCOUNT_WIRE.account_type,
        ),
      ).toBe(true);
      expect(
        isLighterTradingAccountKind(
          CAPTURED_PREMIUM_CLASS_ACCOUNT_WIRE.account_type,
        ),
      ).toBe(true);
    });

    it('refuses a captured staking pool across the account surface', async () => {
      // Recorded from GET /api/v1/publicPoolsMetadata (2026-12-09): the
      // venue's own rows type pools 2 and the LLP 3; discovery of one must
      // refuse the account surface, not trade against pooled funds.
      const camelized = convertKeysToCamelCase(
        CAPTURED_STAKING_POOL_WIRE,
      ) as typeof CAPTURED_STAKING_POOL_WIRE & { l1Address: string };
      const built = buildProvider({ configuredAccountIndex: null });
      built.getUserAddressMock.mockReturnValue(camelized.l1Address);
      built.clientInstance.getAccountsByL1Address.mockResolvedValue({
        code: 200,
        l1Address: camelized.l1Address,
        subAccounts: [camelized],
      });
      await expect(built.provider.getAccountState()).rejects.toThrow(
        'not a regular trading account',
      );
      await expect(
        built.provider.getExchangeAccountStatus({ providerId: 'lighter' }),
      ).rejects.toThrow('not a regular trading account');
    });

    it('maps every tier name the venue publishes', () => {
      // The captured feeTiers vocabulary with each name's expected MetaMask
      // tier: public tiers plus the staked-LIT premium levels sharing the
      // premium label. The private MetaMask tiers are absent from the
      // venue's list by design and classify as unknown until their names
      // are captured.
      const expectedTiers = {
        standard: 'standard',
        plus: 'plus',
        premium: 'premium',
        premium_1: 'premium',
        premium_2: 'premium',
        premium_3: 'premium',
        premium_4: 'premium',
        premium_5: 'premium',
        premium_6: 'premium',
        premium_7: 'premium',
      } as const;
      for (const name of CAPTURED_FEE_TIER_NAMES) {
        expect(getLighterAccountTier(name)).toBe(expectedTiers[name]);
      }
      expect(getLighterAccountTier('metamask_private_base')).toBe('unknown');
    });

    it('prices the documented accountLimits body: snake_case wire to a standard quote', async () => {
      // The raw documented body runs the real camelize step, then quotes:
      // the Standard tier's ticks are 0, and the quote is the venue's own
      // zero.
      const built = buildProvider();
      built.clientInstance.getAccountLimits.mockResolvedValue(
        convertKeysToCamelCase(DOCUMENTED_ACCOUNT_LIMITS_WIRE),
      );
      const fees = await built.provider.calculateFees({
        orderType: 'market',
        symbol: 'BTC',
        amount: '100',
      });
      expect(fees.feeRate).toBe(0);
      expect(fees.feeAmount).toBe(0);
    });
  });
});
