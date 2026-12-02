/**
 * Tests for stream channels following the controller context: re-init,
 * subscriptions made before init, account switches, snapshots,
 * resubscription and shared price channels.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock, Mocked } from 'vitest';

import { STREAM_RETRY_CONFIG } from '../../src/constants/perpsConfig.js';
import {
  PerpsController,
  getDefaultPerpsControllerState,
} from '../../src/PerpsController.js';
import { PERPS_ERROR_CODES } from '../../src/perpsErrorCodes.js';
import { HyperLiquidProvider } from '../../src/providers/HyperLiquidProvider.js';
import { WebSocketConnectionState } from '../../src/types/index.js';
import type {
  PerpsAvailableToTrade,
  Position,
  PriceUpdate,
  SubscribeAvailableToTradeParams,
  SubscribePositionsParams,
  SubscribePricesParams,
} from '../../src/types/index.js';
import {
  createMockHyperLiquidProvider,
  createMockPosition,
} from '../helpers/providerMocks.js';
import {
  createMockInfrastructure,
  createMockMessenger,
} from '../helpers/serviceMocks.js';

vi.mock('@nktkas/hyperliquid', () => ({}));
vi.mock('../../src/providers/HyperLiquidProvider');
vi.mock('../../src/utils/wait', () => ({
  wait: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../../src/services/EligibilityService', () => ({
  EligibilityService: vi.fn().mockImplementation(function () {
    return {
      checkAndUpdateEligibility: vi
        .fn()
        .mockResolvedValue({ isEligible: true }),
      isCurrentlyEligible: vi.fn().mockReturnValue(true),
      subscribeToEligibilityChanges: vi.fn().mockReturnValue(() => undefined),
    };
  }),
}));

type StreamProvider = Mocked<HyperLiquidProvider> & {
  positions: SubscribePositionsParams[];
  prices: SubscribePricesParams[];
  stops: ReturnType<typeof vi.fn>[];
};

/**
 * A provider mock that records each stream it opens.
 *
 * @returns The provider and its open streams.
 */
function createStreamProvider(): StreamProvider {
  const provider = Object.assign(createMockHyperLiquidProvider(), {
    positions: [] as SubscribePositionsParams[],
    prices: [] as SubscribePricesParams[],
    stops: [] as Mock<() => void>[],
  });
  const stop = (): Mock<() => void> => {
    const fn = vi.fn<() => void>();
    provider.stops.push(fn);
    return fn;
  };
  provider.subscribeToPositions.mockImplementation((params) => {
    provider.positions.push(params);
    return stop();
  });
  provider.subscribeToPrices.mockImplementation((params) => {
    provider.prices.push(params);
    return stop();
  });
  provider.disconnect.mockResolvedValue({ success: true });
  return provider;
}

/**
 * Mimic HyperLiquid's wallet binding for positions.
 *
 * @param selectedAddress - The selected wallet address.
 * @param positions - The positions delivered after binding.
 * @returns A mock subscription that admits one wallet at a time.
 */
function bindSingleWalletPositions(
  selectedAddress: string,
  positions: Position[],
): HyperLiquidProvider['subscribeToPositions'] {
  let boundAddress: string | undefined;
  return ({ accountId, callback }) => {
    const address = accountId?.split(':')[2] ?? selectedAddress;
    if (boundAddress && boundAddress !== address) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE);
    }
    boundAddress = address;
    callback(positions);
    return () => {
      boundAddress = undefined;
    };
  };
}

const flush = async (): Promise<void> =>
  await new Promise((resolve) => setImmediate(resolve));

const price = (symbol: string, value: string): PriceUpdate => ({
  symbol,
  price: value,
  timestamp: 0,
  isTradable: true,
});

describe('PerpsController stream context', () => {
  let controller: PerpsController;
  let messenger: ReturnType<typeof createMockMessenger>;
  let providers: StreamProvider[];
  let selectedAddress: string;

  /**
   * Select another EVM account and announce the change.
   *
   * @param address - The newly selected address.
   */
  const switchAccount = (address: string): void => {
    selectedAddress = address;
    for (const [name, handler] of messenger.subscribe.mock.calls) {
      if (name === 'AccountsController:selectedAccountChange') {
        (handler as () => void)();
      }
    }
  };

  /**
   * Re-initialize the controller on a fresh provider.
   *
   * @returns The new provider.
   */
  const reinitialize = async (): Promise<StreamProvider> => {
    const next = createStreamProvider();
    providers.push(next);
    await controller.disconnect();
    await controller.init();
    return next;
  };

  beforeEach(() => {
    vi.clearAllMocks();
    providers = [createStreamProvider()];
    selectedAddress = '0x1111111111111111111111111111111111111111';
    vi.mocked(HyperLiquidProvider).mockImplementation(function () {
      return providers[providers.length - 1];
    });
    messenger = createMockMessenger();
    // The mock's selected account follows `selectedAddress`.
    const [account] = messenger.call(
      'AccountTreeController:getAccountsFromSelectedAccountGroup',
    );
    Object.defineProperty(account, 'address', { get: () => selectedAddress });
    controller = new PerpsController({
      messenger,
      state: getDefaultPerpsControllerState(),
      infrastructure: createMockInfrastructure(),
    });
  });

  afterEach(() => {
    controller.stopMarketDataPreload();
  });

  it('opens a subscription made before init once init succeeds', async () => {
    const [provider] = providers;
    const callback = vi.fn();

    controller.subscribeToPositions({ callback });
    expect(provider.subscribeToPositions).not.toHaveBeenCalled();

    await controller.init();
    expect(provider.positions).toHaveLength(1);
    const update = [createMockPosition({ symbol: 'BTC' })];
    provider.positions[0].callback(update);

    expect(callback).toHaveBeenCalledWith(update);
  });

  it('lets the selected wallet bind before a named wallet queued before init', async () => {
    const [provider] = providers;
    const namedAddress = '0x2222222222222222222222222222222222222222';
    const accountId = `eip155:1:${namedAddress}` as const;
    const selectedPositions = [createMockPosition({ symbol: 'BTC' })];
    provider.subscribeToPositions.mockImplementation(
      bindSingleWalletPositions(selectedAddress, selectedPositions),
    );
    const named = vi.fn();
    const namedError = vi.fn();
    const selected = vi.fn();
    const selectedError = vi.fn();

    const stopNamed = controller.subscribeToPositions({
      accountId,
      callback: named,
      onError: namedError,
    });
    const stopSelected = controller.subscribeToPositions({
      callback: selected,
      onError: selectedError,
    });

    try {
      expect(provider.subscribeToPositions).not.toHaveBeenCalled();
      await controller.init();

      expect(selectedError).not.toHaveBeenCalled();
      expect(selected).toHaveBeenCalledExactlyOnceWith(selectedPositions);
      expect(named).not.toHaveBeenCalled();
      expect(namedError).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          message: PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE,
        }),
      );
    } finally {
      stopSelected();
      stopNamed();
    }
  });

  it('moves readers to the new provider on re-init, keeping their cleanup', async () => {
    await controller.init();
    const [first] = providers;
    const callback = vi.fn();
    const onReset = vi.fn();
    const stop = controller.subscribeToPositions({ callback, onReset });
    first.positions[0].callback([createMockPosition({ symbol: 'BTC' })]);

    const second = await reinitialize();

    expect(first.stops[0]).toHaveBeenCalledTimes(1);
    expect(onReset).toHaveBeenCalledTimes(1);
    expect(second.positions).toHaveLength(1);
    const update: Position[] = [createMockPosition({ symbol: 'ETH' })];
    second.positions[0].callback(update);
    expect(callback).toHaveBeenLastCalledWith(update);
    expect(controller.getStreamSnapshot('positions', {})).toStrictEqual([
      update,
    ]);

    stop();
    expect(second.stops[0]).toHaveBeenCalledTimes(1);
  });

  it('moves account streams on an account switch and leaves market streams alone', async () => {
    await controller.init();
    const [provider] = providers;
    const positions = vi.fn();
    const onReset = vi.fn();
    const prices = vi.fn();
    controller.subscribeToPositions({ callback: positions, onReset });
    controller.subscribeToPrices({ symbols: ['BTC'], callback: prices });
    provider.positions[0].callback([createMockPosition({ symbol: 'BTC' })]);

    switchAccount('0x2222222222222222222222222222222222222222');

    expect(onReset).toHaveBeenCalledTimes(1);
    expect(provider.positions).toHaveLength(2);
    expect(provider.prices).toHaveLength(1);
    expect(controller.getStreamSnapshot('positions', {})).toBeUndefined();
    const update = [createMockPosition({ symbol: 'SOL' })];
    provider.positions[1].callback(update);
    expect(positions).toHaveBeenLastCalledWith(update);
    expect(onReset.mock.invocationCallOrder[0]).toBeLessThan(
      positions.mock.invocationCallOrder[1],
    );
    provider.prices[0].callback([price('BTC', '100')]);
    expect(prices).toHaveBeenCalledWith([price('BTC', '100')]);
  });

  it('returns the channel last value as the snapshot', async () => {
    await controller.init();
    const [provider] = providers;
    controller.subscribeToPrices({
      symbols: ['BTC', 'ETH'],
      callback: vi.fn(),
    });

    expect(
      controller.getStreamSnapshot('prices', { symbols: ['ETH', 'BTC'] }),
    ).toBeUndefined();
    provider.prices[0].callback([price('BTC', '100')]);

    expect(
      controller.getStreamSnapshot('prices', { symbols: ['ETH', 'BTC'] }),
    ).toStrictEqual([[price('BTC', '100')]]);
    expect(
      controller.getStreamSnapshot('prices', { symbols: ['BTC'] }),
    ).toBeUndefined();
  });

  it('keeps every symbol of separate price frames for a throttled reader, a late reader and the snapshot', async () => {
    await controller.init();
    const [provider] = providers;
    const throttled = vi.fn();
    const late = vi.fn();
    const symbols = ['BTC', 'ETH'];
    controller.subscribeToPrices({
      symbols,
      callback: throttled,
      throttleMs: 20,
    });
    provider.prices[0].callback([price('BTC', '1')]);
    provider.prices[0].callback([price('BTC', '2')]);
    provider.prices[0].callback([price('ETH', '10')]);
    await new Promise((resolve) => setTimeout(resolve, 40));
    controller.subscribeToPrices({ symbols, callback: late });
    await flush();

    const all = [price('BTC', '2'), price('ETH', '10')];
    expect(throttled.mock.calls).toStrictEqual([[[price('BTC', '1')]], [all]]);
    expect(late.mock.calls).toStrictEqual([[all]]);
    expect(controller.getStreamSnapshot('prices', { symbols })).toStrictEqual([
      all,
    ]);
  });

  it("restarts a named account's stream after the selected account's streams moved", async () => {
    await controller.init();
    const [provider] = providers;
    const accountId = 'eip155:1:0x1111111111111111111111111111111111111111';
    controller.subscribeToPositions({ accountId, callback: vi.fn() });
    controller.subscribeToPositions({ callback: vi.fn() });

    switchAccount('0x2222222222222222222222222222222222222222');

    expect(provider.positions.map((params) => params.accountId)).toStrictEqual([
      accountId,
      undefined,
      undefined,
      accountId,
    ]);
    const [namedStop, selectedStop] = provider.stops;
    expect(namedStop).toHaveBeenCalledTimes(1);
    expect(selectedStop).toHaveBeenCalledTimes(1);
  });

  it('reports a positions stream that cannot open or be seeded, and recovers by itself', async () => {
    await controller.init();
    const [provider] = providers;
    provider.getPositions.mockRejectedValue(new Error('seed failed'));
    // The socket is down, so the channel also reads once.
    Object.assign(provider, {
      subscribeToConnectionState: vi.fn(
        (
          listener: (state: WebSocketConnectionState, tries: number) => void,
        ) => {
          listener(WebSocketConnectionState.Disconnected, 0);
          return (): void => undefined;
        },
      ),
    });
    provider.subscribeToPositions.mockImplementationOnce(() => {
      throw new Error('PROVIDER_NOT_AVAILABLE');
    });
    const callback = vi.fn();
    const onError = vi.fn<(error: Error) => void>();

    controller.subscribeToPositions({ callback, onError });
    await flush();

    const messages = onError.mock.calls.map(([error]) => error.message);
    expect(messages).toContain('PROVIDER_NOT_AVAILABLE');
    expect(messages).toContain('seed failed');

    await new Promise((resolve) => setTimeout(resolve, 1_100));
    const update = [createMockPosition({ symbol: 'BTC' })];
    provider.positions[0].callback(update);
    expect(callback).toHaveBeenLastCalledWith(update);
  });

  it('shares one prices channel whatever the symbol order', async () => {
    await controller.init();
    const [provider] = providers;
    const first = vi.fn();
    const second = vi.fn();

    controller.subscribeToPrices({ symbols: ['BTC', 'ETH'], callback: first });
    controller.subscribeToPrices({ symbols: ['ETH', 'BTC'], callback: second });
    provider.prices[0].callback([price('ETH', '10')]);

    expect(provider.prices).toHaveLength(1);
    expect(second).toHaveBeenCalledWith([price('ETH', '10')]);
  });

  it('reopens every venue subscription on resubscribeStreams, keeping the last value', async () => {
    await controller.init();
    const [provider] = providers;
    const callback = vi.fn();
    controller.subscribeToPrices({ symbols: ['BTC'], callback });
    controller.subscribeToPositions({ callback: vi.fn() });
    provider.prices[0].callback([price('BTC', '100')]);

    controller.resubscribeStreams();
    await flush();

    expect(provider.stops[0]).toHaveBeenCalledTimes(1);
    expect(provider.stops[1]).toHaveBeenCalledTimes(1);
    expect(provider.prices).toHaveLength(2);
    expect(provider.positions).toHaveLength(2);
    expect(
      controller.getStreamSnapshot('prices', { symbols: ['BTC'] }),
    ).toStrictEqual([[price('BTC', '100')]]);
    provider.prices[1].callback([price('BTC', '101')]);
    expect(callback).toHaveBeenLastCalledWith([price('BTC', '101')]);
  });
  describe('available to trade', () => {
    const venueValue = (long: string): PerpsAvailableToTrade => ({
      providerId: 'hyperliquid',
      symbol: 'BTC',
      long,
      short: long,
    });

    /**
     * Give a provider a venue value stream that records each open.
     *
     * @param provider - The provider mock.
     * @returns The streams it opened.
     */
    const serveAvailableToTrade = (
      provider: StreamProvider,
    ): SubscribeAvailableToTradeParams[] => {
      const opened: SubscribeAvailableToTradeParams[] = [];
      // The method is optional on providers, so there may be nothing to spy on.
      Object.assign(provider, {
        subscribeToAvailableToTrade: vi.fn(
          (params: SubscribeAvailableToTradeParams) => {
            opened.push(params);
            return vi.fn();
          },
        ),
      });
      return opened;
    };

    beforeEach(() => {
      // An unavailable value reports through the channel's bounded retry.
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('delivers the venue value to a subscription made before init', async () => {
      const opened = serveAvailableToTrade(providers[0]);
      const callback = vi.fn();
      const onError = vi.fn();

      const stop = controller.subscribeToAvailableToTrade({
        symbol: 'BTC',
        callback,
        onError,
      });
      expect(opened).toHaveLength(0);
      await controller.init();
      opened[0].callback(venueValue('136.82'));
      stop();

      expect(callback).toHaveBeenCalledExactlyOnceWith(venueValue('136.82'));
      expect(onError).not.toHaveBeenCalled();
    });

    it('delivers the venue value to a subscription made while reinitializing', async () => {
      await controller.init();
      const next = createStreamProvider();
      providers.push(next);
      const opened = serveAvailableToTrade(next);
      const callback = vi.fn();

      const toggling = controller.toggleTestnet();
      expect(controller.isCurrentlyReinitializing()).toBe(true);
      const stop = controller.subscribeToAvailableToTrade({
        symbol: 'BTC',
        callback,
      });
      expect(opened).toHaveLength(0);
      await toggling;
      opened[0].callback(venueValue('42'));
      stop();

      expect(callback).toHaveBeenCalledExactlyOnceWith(venueValue('42'));
    });

    it('drops the retained value when the venue invalidates it', async () => {
      const opened = serveAvailableToTrade(providers[0]);
      await controller.init();
      const accountId =
        'eip155:1:0x1111111111111111111111111111111111111111' as const;
      const throttled = vi.fn();
      const onError = vi.fn();
      const stop = controller.subscribeToAvailableToTrade({
        symbol: 'BTC',
        accountId,
        callback: throttled,
        onError,
        throttleMs: 1_000,
      });
      opened[0].callback(venueValue('10'));
      // Held for the throttled reader when the reset arrives.
      opened[0].callback(venueValue('11'));

      // A wallet reset with the next frame held back.
      opened[0].onError?.(new Error('wallet changed'));
      await vi.advanceTimersByTimeAsync(1_000);
      const late = vi.fn();
      const stopLate = controller.subscribeToAvailableToTrade({
        symbol: 'BTC',
        accountId,
        callback: late,
      });
      // A replay to a late reader is queued; let it run before asserting.
      await vi.advanceTimersByTimeAsync(0);

      expect(throttled).toHaveBeenCalledExactlyOnceWith(venueValue('10'));
      expect(onError).toHaveBeenCalledWith(expect.any(Error));
      expect(late).not.toHaveBeenCalled();
      expect(
        controller.getStreamSnapshot('availableToTrade', {
          symbol: 'BTC',
          accountId,
        }),
      ).toBeUndefined();
      stopLate();
      stop();
    });

    it('follows a replacement provider that supports available to trade', async () => {
      serveAvailableToTrade(providers[0]);
      await controller.init();
      const callback = vi.fn();
      const onError = vi.fn();
      const stop = controller.subscribeToAvailableToTrade({
        symbol: 'BTC',
        callback,
        onError,
      });

      const next = createStreamProvider();
      const opened = serveAvailableToTrade(next);
      providers.push(next);
      await controller.disconnect();
      await controller.init();
      opened[0].callback(venueValue('7'));
      stop();

      expect(onError).not.toHaveBeenCalled();
      expect(callback).toHaveBeenLastCalledWith(venueValue('7'));
    });

    it('reports an unsupported replacement provider once without retrying', async () => {
      serveAvailableToTrade(providers[0]);
      await controller.init();
      const callback = vi.fn();
      const onError = vi.fn();
      const stop = controller.subscribeToAvailableToTrade({
        symbol: 'BTC',
        callback,
        onError,
      });

      await reinitialize();
      await vi.advanceTimersByTimeAsync(
        STREAM_RETRY_CONFIG.MaxDelayMs * STREAM_RETRY_CONFIG.MaxAttempts,
      );
      stop();

      expect(onError).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          message: 'Available to trade is unavailable from this provider',
        }),
      );
      expect(callback).not.toHaveBeenCalled();
    });
  });
});
