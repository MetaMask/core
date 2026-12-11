/* eslint-disable */
/**
 * PerpsController default-provider tests.
 *
 * Covers the save-default-provider scope:
 * - changing the default provider does not re-initialize or reconnect
 * - multi-venue aggregated writes without a venue are refused and never reach a
 *   provider
 * - leverage and margin mode are stored and read per provider and symbol,
 *   and legacy state migrates
 * - no behaviour change for clients that don't use aggregated mode
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock, Mocked, MockedClass } from 'vitest';

import {
  createMockHyperLiquidProvider,
  createMockOrder,
  createMockPosition,
} from '../helpers/providerMocks.js';
import {
  createDeferred,
  createMockInfrastructure,
  createMockMessenger,
} from '../helpers/serviceMocks.js';

vi.mock('@nktkas/hyperliquid', () => ({}));

import { OrderDiscoveryError } from '../../src/errors.js';
import {
  PerpsController,
  getDefaultPerpsControllerState,
  InitializationState,
} from '../../src/PerpsController.js';
import type { PerpsControllerState } from '../../src/PerpsController.js';
import { PERPS_ERROR_CODES } from '../../src/perpsErrorCodes.js';
import { AggregatedPerpsProvider } from '../../src/providers/AggregatedPerpsProvider.js';
import { HyperLiquidProvider } from '../../src/providers/HyperLiquidProvider.js';
import {
  selectTradeConfiguration,
  selectPendingTradeConfiguration,
  selectOrderBookGrouping,
  selectMarginMode,
} from '../../src/selectors.js';
import { WebSocketConnectionState } from '../../src/types/index.js';
import type {
  AccountState,
  PerpsProvider,
  PerpsProviderHealth,
  PerpsProviderType,
  SubscribeAvailableToTradeParams,
  SubscribeTwapOrdersParams,
} from '../../src/types/index.js';

vi.mock('../../src/providers/HyperLiquidProvider');

const mockAddTransaction = vi.fn();
vi.mock('../../../util/transaction-controller', () => ({
  addTransaction: (...args: unknown[]) => mockAddTransaction(...args),
}));

vi.mock('../../src/utils/wait', () => ({
  wait: vi.fn().mockResolvedValue(undefined),
}));

import { wait as mockWait } from '../../src/utils/wait.js';

const mockStreamManager = {
  positions: { pause: vi.fn(), resume: vi.fn() },
  account: { pause: vi.fn(), resume: vi.fn() },
  orders: { pause: vi.fn(), resume: vi.fn() },
  prices: { pause: vi.fn(), resume: vi.fn() },
  orderFills: { pause: vi.fn(), resume: vi.fn() },
};

vi.mock('../../../components/UI/Perps/providers/PerpsStreamManager', () => ({
  getStreamManagerInstance: vi.fn(() => mockStreamManager),
}));

vi.mock(import('@metamask/utils'), async (importOriginal) => ({
  ...(await importOriginal()),
  formatAccountToCaipAccountId: vi
    .fn()
    .mockReturnValue('eip155:1:0x1234567890123456789012345678901234567890'),
}));

const mockEligibilityServiceInstance = {
  checkEligibility: vi.fn().mockResolvedValue(true),
};
vi.mock('../../src/services/EligibilityService', () => ({
  EligibilityService: vi.fn().mockImplementation(function () {
    return mockEligibilityServiceInstance;
  }),
}));

const mockDepositServiceInstance = {
  prepareTransaction: vi.fn(),
};
vi.mock('../../src/services/DepositService', () => ({
  DepositService: vi.fn().mockImplementation(function () {
    return mockDepositServiceInstance;
  }),
}));

const mockMarketDataServiceInstance = {
  getPositions: vi.fn().mockResolvedValue([]),
  getAccountState: vi.fn().mockResolvedValue({
    spendableBalance: '10000',
    withdrawableBalance: '10000',
    totalBalance: '10000',
    marginUsed: '0',
    unrealizedPnl: '0',
    returnOnEquity: '0',
  }),
  getMarkets: vi.fn().mockResolvedValue([]),
  getWithdrawalRoutes: vi.fn().mockReturnValue([]),
  getOpenOrders: vi.fn().mockResolvedValue([]),
  validateClosePosition: vi.fn().mockResolvedValue({ isValid: true }),
  validateOrder: vi.fn(),
  calculateMaintenanceMargin: vi.fn().mockResolvedValue(0),
  calculateLiquidationPrice: vi.fn(),
  getMaxLeverage: vi.fn(),
  calculateFees: vi.fn().mockResolvedValue({ totalFee: 0 }),
  previewPositionModify: vi.fn(),
  getAvailableDexs: vi.fn().mockResolvedValue([]),
  getBlockExplorerUrl: vi.fn(),
  getOrderFills: vi.fn(),
  getOrders: vi.fn(),
  getFunding: vi.fn(),
};
vi.mock('../../src/services/MarketDataService', () => ({
  MarketDataService: vi.fn().mockImplementation(function () {
    return mockMarketDataServiceInstance;
  }),
}));

const mockTradingServiceInstance = {
  placeOrder: vi.fn().mockResolvedValue({ success: true }),
  editOrder: vi.fn(),
  cancelOrder: vi.fn(),
  cancelOrders: vi.fn(),
  closePosition: vi.fn(),
  closePositions: vi.fn(),
  updatePositionTPSL: vi.fn(),
  replacePositionTPSLLeg: vi.fn(),
  updateMargin: vi.fn(),
  flipPosition: vi.fn(),
  setControllerDependencies: vi.fn(),
};
vi.mock('../../src/services/TradingService', () => ({
  TradingService: vi.fn().mockImplementation(function () {
    return mockTradingServiceInstance;
  }),
}));

const mockAccountServiceInstance = {
  withdraw: vi.fn(),
  validateWithdrawal: vi.fn(),
};
vi.mock('../../src/services/AccountService', () => ({
  AccountService: vi.fn().mockImplementation(function () {
    return mockAccountServiceInstance;
  }),
}));

const mockDataLakeServiceInstance = {
  reportOrder: vi.fn(),
};
vi.mock('../../src/services/DataLakeService', () => ({
  DataLakeService: vi.fn().mockImplementation(function () {
    return mockDataLakeServiceInstance;
  }),
}));

const mockFeatureFlagConfigurationServiceInstance = {
  refreshEligibility: vi.fn((options: any) => {
    // Simulate the service's behavior: extract blocked regions from remote flags
    const remoteFlags =
      options.remoteFeatureFlagControllerState.remoteFeatureFlags;
    const perpsGeoBlockedRegionsFeatureFlag =
      remoteFlags?.perpsPerpTradingGeoBlockedCountriesV2;
    const remoteBlockedRegions =
      perpsGeoBlockedRegionsFeatureFlag?.blockedRegions;

    if (
      Array.isArray(remoteBlockedRegions) &&
      options.context.setBlockedRegionList
    ) {
      const currentList = options.context.getBlockedRegionList?.();
      // Never downgrade from remote to fallback
      if (!currentList || currentList.source !== 'remote') {
        options.context.setBlockedRegionList(remoteBlockedRegions, 'remote');
      }
    }

    // Call refreshEligibility callback if available
    if (options.context.refreshEligibility) {
      options.context.refreshEligibility().catch(() => {
        // Ignore errors in mock
      });
    }

    // Also refresh HIP-3 config if remote flags are available
    if (remoteFlags) {
      mockFeatureFlagConfigurationServiceInstance.refreshHip3Config(options);
    }
  }),
  refreshHip3Config: vi.fn(),
  setBlockedRegions: vi.fn((options: any) => {
    // Simulate setBlockedRegions behavior
    const { list, source, context } = options;
    if (context.setBlockedRegionList && context.getBlockedRegionList) {
      const currentList = context.getBlockedRegionList();
      // Never downgrade from remote to fallback
      if (source === 'fallback' && currentList.source === 'remote') {
        return;
      }
      if (Array.isArray(list)) {
        context.setBlockedRegionList(list, source);
      }
    }

    if (context.refreshEligibility) {
      context.refreshEligibility().catch(() => {
        // Ignore errors in mock
      });
    }
  }),
};
vi.mock('../../src/services/FeatureFlagConfigurationService', () => ({
  FeatureFlagConfigurationService: vi.fn().mockImplementation(function () {
    return mockFeatureFlagConfigurationServiceInstance;
  }),
}));

import * as accountServiceModule from '../../src/services/AccountService.js';
import * as dataLakeServiceModule from '../../src/services/DataLakeService.js';
import * as depositServiceModule from '../../src/services/DepositService.js';
import * as eligibilityServiceModule from '../../src/services/EligibilityService.js';
import * as featureFlagConfigurationServiceModule from '../../src/services/FeatureFlagConfigurationService.js';
import * as marketDataServiceModule from '../../src/services/MarketDataService.js';
import * as tradingServiceModule from '../../src/services/TradingService.js';

/**
 * Testable version of PerpsController that exposes protected members.
 */
class TestablePerpsController extends PerpsController {
  public testUpdate(callback: (state: PerpsControllerState) => void) {
    this.update(callback);
  }

  public testMarkInitialized() {
    this.isInitialized = true;
    this.update((state) => {
      state.initializationState = InitializationState.Initialized;
    });
  }

  public testSetProviders(providers: Map<PerpsProviderType, PerpsProvider>) {
    this.providers = providers;
  }

  public testSetActiveProvider(provider: PerpsProvider) {
    this.activeProviderInstance = provider;
  }
}

describe('PerpsController default provider', () => {
  let controller: TestablePerpsController;
  let mockProvider: Mocked<HyperLiquidProvider>;
  let mockInfrastructure: ReturnType<typeof createMockInfrastructure>;
  let mockMessenger: ReturnType<typeof createMockMessenger>;
  let lighterProvider: PerpsProvider;
  let aggregatedProvider: AggregatedPerpsProvider;
  let loadLighterProvider: Mock;

  const remoteFeatureFlags: Record<string, unknown> = {
    perpsPerpTradingGeoBlockedCountriesV2: { blockedRegions: [] },
  };

  /**
   * Put the controller into initialized aggregated mode with both venues
   * registered and the aggregated wrapper as the active provider instance.
   */
  const setupAggregatedMode = (defaultProvider: PerpsProviderType) => {
    aggregatedProvider = new AggregatedPerpsProvider({
      providers: new Map<PerpsProviderType, PerpsProvider>([
        ['hyperliquid', mockProvider],
        ['lighter', lighterProvider],
      ]),
      defaultProvider,
      infrastructure: mockInfrastructure as any,
    });
    controller.testMarkInitialized();
    controller.testUpdate((state) => {
      state.activeProvider = 'aggregated';
      state.defaultProvider = defaultProvider;
      state.effectiveProvider = defaultProvider;
    });
    controller.testSetProviders(
      new Map<PerpsProviderType, PerpsProvider>([
        ['hyperliquid', mockProvider],
        ['lighter', lighterProvider],
      ]),
    );
    controller.testSetActiveProvider(aggregatedProvider);
  };

  let selectedAddress: string;
  const createController = (
    state: Partial<PerpsControllerState> = {},
    withLighter = false,
  ) => {
    selectedAddress = '0x1234567890123456789012345678901234567890';
    const mockCall = vi.fn().mockImplementation((action: string) => {
      if (action === 'RemoteFeatureFlagController:getState') {
        return { remoteFeatureFlags };
      }
      if (
        action === 'AccountTreeController:getAccountsFromSelectedAccountGroup'
      ) {
        return [
          {
            address: selectedAddress,
            type: 'eip155:eoa',
            id: 'account-1',
            options: {},
            scopes: ['eip155:1'],
            methods: [],
            metadata: {
              name: 'Test',
              importTime: 0,
              keyring: { type: 'HD Key Tree' },
            },
          },
        ];
      }
      return undefined;
    });

    mockMessenger = createMockMessenger({ call: mockCall });
    loadLighterProvider = vi.fn(async () => ({
      LighterProvider: function () {
        return lighterProvider;
      } as any,
    }));
    controller = new TestablePerpsController({
      messenger: mockMessenger,
      state,
      clientConfig: withLighter
        ? {
            providerCredentials: {
              lighter: {
                enabled: true,
                loadProvider: loadLighterProvider,
              },
            },
          }
        : {},
      infrastructure: mockInfrastructure,
    });
  };

  beforeEach(() => {
    vi.clearAllMocks();
    delete remoteFeatureFlags.perpsMultiProviderModeEnabled;

    // The shared vitest config resets all mocks before each test, so the
    // service constructor mocks must be re-applied here.
    (
      (eligibilityServiceModule as unknown as Record<string, Mock>)
        .EligibilityService as Mock
    ).mockImplementation(function () {
      return mockEligibilityServiceInstance;
    });
    (
      (depositServiceModule as unknown as Record<string, Mock>)
        .DepositService as Mock
    ).mockImplementation(function () {
      return mockDepositServiceInstance;
    });
    (
      (marketDataServiceModule as unknown as Record<string, Mock>)
        .MarketDataService as Mock
    ).mockImplementation(function () {
      return mockMarketDataServiceInstance;
    });
    (
      (tradingServiceModule as unknown as Record<string, Mock>)
        .TradingService as Mock
    ).mockImplementation(function () {
      return mockTradingServiceInstance;
    });
    (
      (accountServiceModule as unknown as Record<string, Mock>)
        .AccountService as Mock
    ).mockImplementation(function () {
      return mockAccountServiceInstance;
    });
    (
      (dataLakeServiceModule as unknown as Record<string, Mock>)
        .DataLakeService as Mock
    ).mockImplementation(function () {
      return mockDataLakeServiceInstance;
    });
    (
      (featureFlagConfigurationServiceModule as unknown as Record<string, Mock>)
        .FeatureFlagConfigurationService as Mock
    ).mockImplementation(function () {
      return mockFeatureFlagConfigurationServiceInstance;
    });

    mockEligibilityServiceInstance.checkEligibility.mockResolvedValue(true);
    mockTradingServiceInstance.placeOrder.mockResolvedValue({
      success: true,
    });
    mockProvider = createMockHyperLiquidProvider();
    mockProvider.getPositions.mockResolvedValue([]);
    mockProvider.getAccountState.mockResolvedValue({
      spendableBalance: '10000',
      withdrawableBalance: '10000',
      totalBalance: '10000',
      marginUsed: '0',
      unrealizedPnl: '0',
      returnOnEquity: '0',
    });
    mockProvider.getMarkets.mockResolvedValue([]);
    mockProvider.getOpenOrders.mockResolvedValue([]);
    mockProvider.getWithdrawalRoutes.mockReturnValue([]);
    mockProvider.getOrderCapabilities.mockResolvedValue({
      status: 'ready',
      providerId: 'hyperliquid',
      supportedStrategies: ['twap', 'scale', 'chase'],
    });

    (
      HyperLiquidProvider as MockedClass<typeof HyperLiquidProvider>
    ).mockImplementation(function () {
      return mockProvider;
    });

    lighterProvider = {
      ...createMockHyperLiquidProvider(),
      protocolId: 'lighter',
    } as unknown as PerpsProvider;
    (lighterProvider as any).getOrderCapabilities = vi.fn().mockResolvedValue({
      status: 'ready',
      providerId: 'lighter',
      supportedStrategies: [],
    });
    (lighterProvider as any).placeOrder = vi.fn().mockResolvedValue({
      success: true,
      orderId: 'lighter-1',
    });
    (lighterProvider as any).updateMargin = vi.fn().mockResolvedValue({
      success: true,
    });

    mockInfrastructure = createMockInfrastructure();
    createController();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('setDefaultProvider', () => {
    it('defaults to hyperliquid in the default state', () => {
      expect(getDefaultPerpsControllerState().defaultProvider).toBe(
        'hyperliquid',
      );
      expect(controller.state.defaultProvider).toBe('hyperliquid');
      expect(controller.state.hasExplicitDefaultProviderSelection).toBe(false);
      expect(
        controller.metadata.hasExplicitDefaultProviderSelection.persist,
      ).toBe(true);
    });

    it('does not restore an effective venue from a snapshot before providers are assigned', () => {
      createController({
        activeProvider: 'aggregated',
        defaultProvider: 'lighter',
        effectiveProvider: 'hyperliquid',
      });

      expect(controller.state.effectiveProvider).toBeNull();
      expect(controller.metadata.effectiveProvider.persist).toBe(false);
      controller.saveOrderBookGrouping('BTC', 1, 'lighter');
      expect(controller.getOrderBookGrouping('BTC')).toBe(1);
      expect(selectOrderBookGrouping(controller.state, 'BTC')).toBe(1);
    });

    it.each(['hyperliquid', 'lighter'] as const)(
      'keeps the effective direct %s venue when only the saved default changes',
      async (activeProvider) => {
        createController({ activeProvider }, true);
        await controller.init();
        controller.saveOrderBookGrouping('BTC', 10, 'hyperliquid');
        controller.saveOrderBookGrouping('BTC', 1, 'lighter');

        controller.setDefaultProvider(
          activeProvider === 'lighter' ? 'hyperliquid' : 'lighter',
        );

        expect(controller.state.effectiveProvider).toBe(activeProvider);
        const grouping = activeProvider === 'lighter' ? 1 : 10;
        expect(controller.getOrderBookGrouping('BTC')).toBe(grouping);
        expect(selectOrderBookGrouping(controller.state, 'BTC')).toBe(grouping);
      },
    );

    it('publishes the effective default for configuration selectors when the live route changes', () => {
      setupAggregatedMode('hyperliquid');
      controller.saveOrderBookGrouping('BTC', 10, 'hyperliquid');
      controller.saveOrderBookGrouping('BTC', 1, 'lighter');

      controller.setDefaultProvider('lighter');

      expect(controller.state.effectiveProvider).toBe('lighter');
      expect(controller.getOrderBookGrouping('BTC')).toBe(1);
      expect(selectOrderBookGrouping(controller.state, 'BTC')).toBe(1);

      controller.setDefaultProvider('hyperliquid');

      expect(controller.state.effectiveProvider).toBe('hyperliquid');
      expect(controller.getOrderBookGrouping('BTC')).toBe(10);
      expect(selectOrderBookGrouping(controller.state, 'BTC')).toBe(10);
    });

    it('updates the aggregated default without re-initializing or reconnecting', () => {
      setupAggregatedMode('hyperliquid');
      const constructorCallsBefore = (HyperLiquidProvider as Mock).mock.calls
        .length;

      const result = controller.setDefaultProvider('lighter');

      expect(result).toStrictEqual({
        success: true,
        defaultProvider: 'lighter',
      });
      expect(controller.state.defaultProvider).toBe('lighter');
      // No re-initialization: no new provider construction, no disconnect,
      // no reinit state transitions.
      expect((HyperLiquidProvider as Mock).mock.calls.length).toBe(
        constructorCallsBefore,
      );
      expect(mockProvider.disconnect).not.toHaveBeenCalled();
      expect(controller.state.initializationState).toBe(
        InitializationState.Initialized,
      );
      expect(controller.isCurrentlyReinitializing()).toBe(false);
      // The live aggregated wrapper's routing default moved with the state.
      expect(aggregatedProvider.getWriteProviderId()).toBe('lighter');
    });

    it('routes default reads to the new default venue', async () => {
      setupAggregatedMode('hyperliquid');

      controller.setDefaultProvider('lighter');

      const capabilities = await controller.getOrderCapabilities({
        symbol: 'BTC',
      });
      expect(capabilities).toStrictEqual({
        status: 'ready',
        providerId: 'lighter',
        supportedStrategies: [],
      });
      expect((lighterProvider as any).getOrderCapabilities).toHaveBeenCalled();
      expect(mockProvider.getOrderCapabilities).not.toHaveBeenCalled();
    });

    it('keeps both venue subscriptions and the all-venue snapshot when the default changes', () => {
      setupAggregatedMode('hyperliquid');
      const hlCleanup = vi.fn();
      const lighterCleanup = vi.fn();
      mockProvider.subscribeToAccount.mockReturnValue(hlCleanup);
      (lighterProvider as any).subscribeToAccount.mockReturnValue(
        lighterCleanup,
      );
      const callback = vi.fn();
      const accountState = (totalBalance: string) => ({
        spendableBalance: totalBalance,
        withdrawableBalance: totalBalance,
        totalBalance,
        marginUsed: '0',
        unrealizedPnl: '0',
        returnOnEquity: '0',
      });

      controller.subscribeToAccount({ callback });
      // Both venues are subscribed through the multiplexer fan-out.
      const hlCallback =
        mockProvider.subscribeToAccount.mock.calls[0][0].callback;
      const lighterCallback = (lighterProvider as any).subscribeToAccount.mock
        .calls[0][0].callback;
      hlCallback(accountState('100'));
      lighterCallback(accountState('200'));
      // The cached snapshot is the combined all-venue total.
      expect(controller.state.accountState?.totalBalance).toBe('300');
      expect(controller.state.accountState?.aggregate?.status).toBe('complete');

      controller.setDefaultProvider('lighter');

      // The default change neither drops the other venue's subscription nor
      // erases the still-valid all-venue total.
      expect(hlCleanup).not.toHaveBeenCalled();
      expect(lighterCleanup).not.toHaveBeenCalled();
      expect(mockProvider.subscribeToAccount).toHaveBeenCalledTimes(1);
      expect((lighterProvider as any).subscribeToAccount).toHaveBeenCalledTimes(
        1,
      );
      expect(controller.state.accountState?.totalBalance).toBe('300');
    });

    it('persists the choice before initialization when no provider is registered yet', () => {
      // Providers map is empty before init.
      const result = controller.setDefaultProvider('lighter');

      expect(result).toStrictEqual({
        success: true,
        defaultProvider: 'lighter',
      });
      expect(controller.state.defaultProvider).toBe('lighter');
    });

    it('clears a fallback snapshot when the saved default becomes routable again', () => {
      setupAggregatedMode('hyperliquid');
      controller.testUpdate((state) => {
        // The live route fell back while the saved Lighter venue was unavailable.
        state.defaultProvider = 'lighter';
        state.accountState = {
          providerId: 'hyperliquid',
          spendableBalance: '100',
          withdrawableBalance: '100',
          totalBalance: '100',
          marginUsed: '0',
          unrealizedPnl: '0',
          returnOnEquity: '0',
        };
      });

      controller.setDefaultProvider('lighter');

      expect(aggregatedProvider.getWriteProviderId()).toBe('lighter');
      expect(controller.state.accountState).toBeNull();
    });

    it('rejects a provider that is not registered', () => {
      setupAggregatedMode('hyperliquid');
      // Unregister lighter, then try to make it the default.
      controller.testSetProviders(
        new Map<PerpsProviderType, PerpsProvider>([
          ['hyperliquid', mockProvider],
        ]),
      );

      const rejected = controller.setDefaultProvider('lighter');

      expect(rejected).toStrictEqual({
        success: false,
        defaultProvider: 'hyperliquid',
        error: PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE,
      });
      expect(controller.state.defaultProvider).toBe('hyperliquid');
      expect(controller.state.hasExplicitDefaultProviderSelection).toBe(false);
    });
  });

  describe('unavailable saved default', () => {
    it.each([false, true])(
      'uses the live venue for implicit configuration reads, writes and selectors through fallback and recovery (testnet: %s)',
      async (isTestnet) => {
        createController(
          {
            activeProvider: 'aggregated',
            defaultProvider: 'lighter',
            isTestnet,
          },
          true,
        );
        for (const [providerId, leverage, grouping, marginMode, amount] of [
          ['hyperliquid', 10, 10, 'cross', '100'],
          ['lighter', 20, 1, 'isolated', '200'],
        ] as const) {
          controller.saveTradeConfiguration('BTC', leverage, providerId);
          controller.saveOrderBookGrouping('BTC', grouping, providerId);
          controller.saveMarginMode('BTC', marginMode, providerId);
          controller.savePendingTradeConfiguration(
            'BTC',
            { amount },
            providerId,
          );
        }
        loadLighterProvider.mockRejectedValueOnce(
          new Error('Temporary chunk load failure'),
        );
        await controller.init();

        expect(controller.getTradeConfiguration('BTC')).toStrictEqual({
          leverage: 10,
        });
        expect(controller.getOrderBookGrouping('BTC')).toBe(10);
        expect(controller.getMarginMode('BTC')).toBe('cross');
        expect(controller.getPendingTradeConfiguration('BTC')).toStrictEqual({
          amount: '100',
        });
        expect(selectTradeConfiguration(controller.state, 'BTC')).toStrictEqual(
          { leverage: 10 },
        );
        expect(selectOrderBookGrouping(controller.state, 'BTC')).toBe(10);
        expect(selectMarginMode(controller.state, 'BTC')).toBe('cross');
        expect(
          selectPendingTradeConfiguration(controller.state, 'BTC'),
        ).toStrictEqual({ amount: '100' });
        expect(
          selectTradeConfiguration(controller.state, 'BTC', 'lighter'),
        ).toStrictEqual({ leverage: 20 });
        expect(
          selectOrderBookGrouping(controller.state, 'BTC', 'lighter'),
        ).toBe(1);
        expect(selectMarginMode(controller.state, 'BTC', 'lighter')).toBe(
          'isolated',
        );
        expect(
          selectPendingTradeConfiguration(controller.state, 'BTC', 'lighter'),
        ).toStrictEqual({ amount: '200' });
        expect(controller.state.effectiveProvider).toBe('hyperliquid');
        expect(controller.state.defaultProvider).toBe('lighter');

        controller.saveTradeConfiguration('BTC', 11);
        controller.saveOrderBookGrouping('BTC', 11);
        controller.saveMarginMode('BTC', 'isolated');
        controller.savePendingTradeConfiguration('BTC', { amount: '110' });
        expect(
          controller.getTradeConfiguration('BTC', 'hyperliquid'),
        ).toStrictEqual({ leverage: 11 });
        expect(controller.getOrderBookGrouping('BTC', 'hyperliquid')).toBe(11);
        expect(controller.getMarginMode('BTC', 'hyperliquid')).toBe('isolated');
        expect(
          controller.getPendingTradeConfiguration('BTC', 'hyperliquid'),
        ).toStrictEqual({ amount: '110' });
        expect(
          controller.getTradeConfiguration('BTC', 'lighter'),
        ).toStrictEqual({ leverage: 20 });
        expect(controller.getOrderBookGrouping('BTC', 'lighter')).toBe(1);
        expect(controller.getMarginMode('BTC', 'lighter')).toBe('isolated');
        expect(
          controller.getPendingTradeConfiguration('BTC', 'lighter'),
        ).toStrictEqual({ amount: '200' });
        controller.clearPendingTradeConfiguration('BTC');
        expect(
          controller.getPendingTradeConfiguration('BTC', 'hyperliquid'),
        ).toBeUndefined();
        expect(
          controller.getPendingTradeConfiguration('BTC', 'lighter'),
        ).toStrictEqual({ amount: '200' });
        controller.savePendingTradeConfiguration('BTC', { amount: '111' });

        await controller.disconnect();
        expect(controller.state.effectiveProvider).toBeNull();
        await controller.init();

        expect(controller.state.effectiveProvider).toBe('lighter');
        expect(controller.state.defaultProvider).toBe('lighter');
        expect(controller.getTradeConfiguration('BTC')).toStrictEqual({
          leverage: 20,
        });
        expect(controller.getOrderBookGrouping('BTC')).toBe(1);
        expect(controller.getMarginMode('BTC')).toBe('isolated');
        expect(controller.getPendingTradeConfiguration('BTC')).toStrictEqual({
          amount: '200',
        });
        expect(selectTradeConfiguration(controller.state, 'BTC')).toStrictEqual(
          { leverage: 20 },
        );
        expect(selectOrderBookGrouping(controller.state, 'BTC')).toBe(1);
        expect(selectMarginMode(controller.state, 'BTC')).toBe('isolated');
        expect(
          selectPendingTradeConfiguration(controller.state, 'BTC'),
        ).toStrictEqual({ amount: '200' });
        expect(
          selectTradeConfiguration(controller.state, 'BTC', 'hyperliquid'),
        ).toStrictEqual({ leverage: 11 });

        controller.saveTradeConfiguration('BTC', 21);
        controller.saveOrderBookGrouping('BTC', 2);
        controller.saveMarginMode('BTC', 'cross');
        controller.savePendingTradeConfiguration('BTC', { amount: '210' });
        expect(
          controller.getTradeConfiguration('BTC', 'lighter'),
        ).toStrictEqual({ leverage: 21 });
        expect(controller.getOrderBookGrouping('BTC', 'lighter')).toBe(2);
        expect(controller.getMarginMode('BTC', 'lighter')).toBe('cross');
        expect(
          controller.getPendingTradeConfiguration('BTC', 'lighter'),
        ).toStrictEqual({ amount: '210' });
        expect(
          controller.getTradeConfiguration('BTC', 'hyperliquid'),
        ).toStrictEqual({ leverage: 11 });
        expect(controller.getOrderBookGrouping('BTC', 'hyperliquid')).toBe(11);
        expect(controller.getMarginMode('BTC', 'hyperliquid')).toBe('isolated');
        controller.clearPendingTradeConfiguration('BTC');
        expect(
          controller.getPendingTradeConfiguration('BTC', 'lighter'),
        ).toBeUndefined();
        expect(
          controller.getPendingTradeConfiguration('BTC', 'hyperliquid'),
        ).toStrictEqual({ amount: '111' });
      },
    );

    it('preserves the preference through a temporary Lighter load failure and restores its route on reinitialization', async () => {
      createController(
        { activeProvider: 'aggregated', defaultProvider: 'lighter' },
        true,
      );
      loadLighterProvider.mockRejectedValueOnce(
        new Error('Temporary chunk load failure'),
      );

      await controller.init();

      expect(controller.state.defaultProvider).toBe('lighter');
      expect(
        (
          controller.getActiveProviderOrNull() as AggregatedPerpsProvider
        ).getWriteProviderId(),
      ).toBe('hyperliquid');
      // The failed load is retried during ordinary reinitialization.
      await controller.disconnect();
      await controller.init();

      expect(loadLighterProvider).toHaveBeenCalledTimes(2);
      expect(controller.state.defaultProvider).toBe('lighter');
      expect(
        (
          controller.getActiveProviderOrNull() as AggregatedPerpsProvider
        ).getWriteProviderId(),
      ).toBe('lighter');
    });
  });

  it('routes explorer URLs to the named venue without switching the default', () => {
    setupAggregatedMode('hyperliquid');
    mockProvider.getBlockExplorerUrl.mockReturnValue(
      'https://hl.example/account',
    );
    lighterProvider.getBlockExplorerUrl = vi.fn(
      (address) => `https://lighter.example/address/${address}`,
    );
    mockMarketDataServiceInstance.getBlockExplorerUrl.mockImplementation(
      ({ provider, address }: { provider: PerpsProvider; address?: string }) =>
        provider.getBlockExplorerUrl(address),
    );

    expect(
      controller.getBlockExplorerUrl({
        address: selectedAddress,
        providerId: 'lighter',
      }),
    ).toBe(`https://lighter.example/address/${selectedAddress}`);
    expect(controller.getBlockExplorerUrl(selectedAddress)).toBe(
      'https://hl.example/account',
    );
  });

  it('rejects explorer requests for an unregistered venue', () => {
    controller.testMarkInitialized();
    controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));
    expect(() =>
      controller.getBlockExplorerUrl({ providerId: 'lighter' }),
    ).toThrow(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND);
  });

  describe('getExchangeAccountStatus', () => {
    it('routes an aggregated read to the named venue instead of the default', async () => {
      const status = { registered: true, accountIndex: 28 };
      lighterProvider.getExchangeAccountStatus = vi
        .fn()
        .mockResolvedValue(status);
      setupAggregatedMode('hyperliquid');

      await expect(
        controller.getExchangeAccountStatus({ providerId: 'lighter' }),
      ).resolves.toStrictEqual(status);
      expect(
        lighterProvider.getExchangeAccountStatus,
      ).toHaveBeenCalledExactlyOnceWith({ providerId: 'lighter' });
    });

    it('defaults to registered only for the active direct venue', async () => {
      controller.testMarkInitialized();
      controller.testSetProviders(
        new Map<PerpsProviderType, PerpsProvider>([
          ['hyperliquid', mockProvider],
        ]),
      );
      controller.testSetActiveProvider(mockProvider);
      await expect(
        controller.getExchangeAccountStatus({ providerId: 'hyperliquid' }),
      ).resolves.toStrictEqual({ registered: true });
      await expect(
        controller.getExchangeAccountStatus({
          address: '0x1234567890abcdef1234567890abcdef12345678',
          providerId: 'hyperliquid',
        }),
      ).resolves.toStrictEqual({ registered: true });
      await expect(
        controller.getExchangeAccountStatus({ providerId: 'lighter' }),
      ).rejects.toThrow(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND);
    });

    it('forwards an explicit address to the named venue', async () => {
      const address = '0x1234567890abcdef1234567890abcdef12345678';
      const status = { registered: true, accountIndex: 42 };
      lighterProvider.getExchangeAccountStatus = vi
        .fn()
        .mockResolvedValue(status);
      setupAggregatedMode('hyperliquid');

      await expect(
        controller.getExchangeAccountStatus({
          address,
          providerId: 'lighter',
        }),
      ).resolves.toStrictEqual(status);
      expect(
        lighterProvider.getExchangeAccountStatus,
      ).toHaveBeenCalledExactlyOnceWith({
        address,
        providerId: 'lighter',
      });
    });

    it('rejects an empty explicit address before querying any venue', async () => {
      const statusSpy = vi.fn();
      lighterProvider.getExchangeAccountStatus = statusSpy;
      setupAggregatedMode('hyperliquid');

      await expect(
        controller.getExchangeAccountStatus({
          address: '   ',
          providerId: 'lighter',
        }),
      ).rejects.toThrow('non-empty address');
      await expect(
        controller.getExchangeAccountStatus({
          address: '',
          providerId: 'hyperliquid',
        }),
      ).rejects.toThrow('non-empty address');
      expect(statusSpy).not.toHaveBeenCalled();
    });
  });

  describe('cross-venue account reads', () => {
    // The real MarketDataService owns the snapshot write, so these tests swap
    // it in for the account-state path and assert committed controller state.
    const useRealMarketDataService = async () => {
      const { MarketDataService: RealMarketDataService } =
        await vi.importActual<
          typeof import('../../src/services/MarketDataService.js')
        >('../../src/services/MarketDataService.js');
      const realService = new RealMarketDataService(
        mockInfrastructure as never,
      );
      mockMarketDataServiceInstance.getAccountState.mockImplementation(
        (options: never) => realService.getAccountState(options),
      );
    };

    const accountWith = (providerId: PerpsProviderType, total: string) => ({
      providerId,
      spendableBalance: total,
      withdrawableBalance: total,
      totalBalance: total,
      marginUsed: '0',
      unrealizedPnl: '0',
      returnOnEquity: '0',
    });

    beforeEach(() => {
      mockProvider.getAccountState.mockResolvedValue(
        accountWith('hyperliquid', '100'),
      );
      (lighterProvider.getAccountState as Mock).mockResolvedValue(
        accountWith('lighter', '200'),
      );
    });

    it.each(['hyperliquid', 'lighter', 'aggregated'] as const)(
      'routes each balance read to the named venue and keeps the home snapshot intact (active: %s)',
      async (activeProvider) => {
        await useRealMarketDataService();
        if (activeProvider === 'aggregated') {
          setupAggregatedMode('hyperliquid');
        } else {
          controller.testMarkInitialized();
          controller.testSetProviders(
            new Map<PerpsProviderType, PerpsProvider>([
              ['hyperliquid', mockProvider],
              ['lighter', lighterProvider],
            ]),
          );
          controller.testSetActiveProvider(
            activeProvider === 'lighter' ? lighterProvider : mockProvider,
          );
          controller.testUpdate((state) => {
            state.activeProvider = activeProvider;
          });
        }

        // The home snapshot comes from the unrouted read.
        await controller.getAccountState();
        const homeBalance = controller.state.accountState?.totalBalance;
        expect(homeBalance).toBeDefined();

        await expect(
          controller.getAccountState({ providerId: 'lighter' }),
        ).resolves.toStrictEqual(accountWith('lighter', '200'));
        await expect(
          controller.getAccountState({ providerId: 'hyperliquid' }),
        ).resolves.toStrictEqual(accountWith('hyperliquid', '100'));

        // The route is consumed at the controller boundary: providers see
        // venue-local read options only, never the route.
        expect(lighterProvider.getAccountState).toHaveBeenCalledWith({});
        expect(mockProvider.getAccountState).toHaveBeenCalledWith({});

        // Neither off-venue read replaced the active or combined snapshot.
        expect(controller.state.accountState?.totalBalance).toBe(homeBalance);
        expect(controller.state.activeProvider).toBe(activeProvider);
      },
    );

    it.each(['aggregated', 'hyperliquid'] as const)(
      'returns the named venue registration without changing the selection (active: %s)',
      async (activeProvider) => {
        if (activeProvider === 'aggregated') {
          setupAggregatedMode('hyperliquid');
        } else {
          controller.testMarkInitialized();
          controller.testSetProviders(
            new Map<PerpsProviderType, PerpsProvider>([
              ['hyperliquid', mockProvider],
              ['lighter', lighterProvider],
            ]),
          );
          controller.testSetActiveProvider(mockProvider);
        }
        lighterProvider.getExchangeAccountStatus = vi
          .fn()
          .mockResolvedValue({ registered: true, accountIndex: 28 });

        await expect(
          controller.getExchangeAccountStatus({ providerId: 'lighter' }),
        ).resolves.toStrictEqual({ registered: true, accountIndex: 28 });

        lighterProvider.getExchangeAccountStatus = vi
          .fn()
          .mockResolvedValue({ registered: false });
        await expect(
          controller.getExchangeAccountStatus({ providerId: 'lighter' }),
        ).resolves.toStrictEqual({ registered: false });

        expect(controller.state.activeProvider).toBe(activeProvider);
        if (activeProvider === 'aggregated') {
          expect(controller.state.defaultProvider).toBe('hyperliquid');
        }
      },
    );

    it('keeps unrouted reads on the active provider and standalone discovery intact', async () => {
      await useRealMarketDataService();
      setupAggregatedMode('hyperliquid');

      // Unrouted: the aggregated wrapper reads every venue and combines them.
      await expect(controller.getAccountState()).resolves.toStrictEqual(
        expect.objectContaining({ totalBalance: '300' }),
      );

      // Standalone discovery without a venue keeps its existing route: the
      // active instance serves it with no initialization requirement.
      await expect(
        controller.getAccountState({
          standalone: true,
          userAddress: '0x1234567890123456789012345678901234567890',
        }),
      ).resolves.toStrictEqual(
        expect.objectContaining({ totalBalance: '300' }),
      );
    });

    it('honors an explicit route over standalone discovery on a ready controller', async () => {
      await useRealMarketDataService();
      controller.testMarkInitialized();
      controller.testSetProviders(
        new Map<PerpsProviderType, PerpsProvider>([
          ['hyperliquid', mockProvider],
          ['lighter', lighterProvider],
        ]),
      );
      controller.testSetActiveProvider(mockProvider);

      await expect(
        controller.getAccountState({
          providerId: 'lighter',
          standalone: true,
          userAddress: '0x1234567890123456789012345678901234567890',
        }),
      ).resolves.toStrictEqual(accountWith('lighter', '200'));
      expect(lighterProvider.getAccountState).toHaveBeenCalledWith({
        standalone: true,
        userAddress: '0x1234567890123456789012345678901234567890',
      });
      expect(mockProvider.getAccountState).not.toHaveBeenCalled();
    });

    it('reports a cold routed read to the caller without touching home state', async () => {
      controller.testUpdate((state) => {
        state.lastError = 'seed-error';
        state.lastUpdateTimestamp = 123;
      });

      await expect(
        controller.getAccountState({
          providerId: 'lighter',
          standalone: true,
          userAddress: '0x1234567890123456789012345678901234567890',
        }),
      ).rejects.toThrow(PERPS_ERROR_CODES.CLIENT_NOT_INITIALIZED);

      await expect(
        controller.getExchangeAccountStatus({ providerId: 'lighter' }),
      ).rejects.toThrow(PERPS_ERROR_CODES.CLIENT_NOT_INITIALIZED);
      expect(controller.state.lastError).toBe('seed-error');
      expect(controller.state.lastUpdateTimestamp).toBe(123);
      expect(lighterProvider.getAccountState).not.toHaveBeenCalled();
      expect(mockProvider.getAccountState).not.toHaveBeenCalled();
    });

    it('propagates a registered provider rejection without touching home state', async () => {
      await useRealMarketDataService();
      setupAggregatedMode('hyperliquid');

      // The home snapshot comes from the unrouted read.
      await controller.getAccountState();
      controller.testUpdate((state) => {
        state.lastError = 'seed-error';
        state.lastUpdateTimestamp = 123;
      });

      const rejection = new Error(PERPS_ERROR_CODES.ACCOUNT_STATE_FAILED);
      (lighterProvider.getAccountState as Mock).mockRejectedValue(rejection);

      await expect(
        controller.getAccountState({ providerId: 'lighter' }),
      ).rejects.toThrow(rejection);

      // The off-venue failure is the caller's problem only: the home
      // snapshot, error and timestamp stay as the unrouted read left them.
      expect(controller.state.accountState?.totalBalance).toBe('300');
      expect(controller.state.lastError).toBe('seed-error');
      expect(controller.state.lastUpdateTimestamp).toBe(123);
    });

    it('rejects a routed read across a network change', async () => {
      await useRealMarketDataService();
      createController({}, true);
      await controller.init();
      const read = controller.getAccountState({ providerId: 'lighter' });
      await Promise.all([
        expect(read).rejects.toThrow(
          PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE,
        ),
        controller.toggleTestnet(),
      ]);
    });

    it('rejects a HyperLiquid balance when the selected account changes during the venue read', async () => {
      await useRealMarketDataService();
      createController({ activeProvider: 'lighter' });
      controller.testMarkInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));
      controller.testSetActiveProvider(lighterProvider);
      let release!: () => void;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      let started!: () => void;
      const reading = new Promise<void>((resolve) => {
        started = resolve;
      });
      mockProvider.getAccountState.mockImplementationOnce(async () => {
        started();
        await held;
        return accountWith('hyperliquid', '100');
      });
      const read = controller.getAccountState({ providerId: 'hyperliquid' });
      await reading;
      selectedAddress = '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd';
      release();
      await expect(read).rejects.toThrow(
        PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE,
      );
    });

    it('rejects missing providers on both reads without answering from another venue', async () => {
      setupAggregatedMode('hyperliquid');
      controller.testUpdate((state) => {
        state.lastError = 'seed-error';
        state.lastUpdateTimestamp = 123;
      });

      // Unknown runtime ID.
      await expect(
        controller.getAccountState({ providerId: 'solo' as PerpsProviderType }),
      ).rejects.toThrow(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND);
      await expect(
        controller.getExchangeAccountStatus({
          providerId: 'solo' as PerpsProviderType,
        }),
      ).rejects.toThrow(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND);

      // Known venue that is not registered.
      controller.testSetProviders(
        new Map<PerpsProviderType, PerpsProvider>([
          ['hyperliquid', mockProvider],
        ]),
      );
      await expect(
        controller.getAccountState({ providerId: 'lighter' }),
      ).rejects.toThrow(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND);
      await expect(
        controller.getExchangeAccountStatus({ providerId: 'lighter' }),
      ).rejects.toThrow(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND);

      expect(mockProvider.getAccountState).not.toHaveBeenCalled();
      expect(lighterProvider.getAccountState).not.toHaveBeenCalled();
      expect(controller.state.accountState).toBeNull();
      expect(controller.state.lastError).toBe('seed-error');
      expect(controller.state.lastUpdateTimestamp).toBe(123);
    });
  });

  describe('account-state venue guard', () => {
    // The mocked MarketDataService does not write controller state, so this
    // block swaps in the real service for the write path under test.
    afterEach(() => {
      mockMarketDataServiceInstance.getAccountState
        .mockReset()
        .mockResolvedValue({
          spendableBalance: '10000',
          withdrawableBalance: '10000',
          totalBalance: '10000',
          marginUsed: '0',
          unrealizedPnl: '0',
          returnOnEquity: '0',
        });
    });

    it.each([false, true])(
      'commits direct Lighter responses with a HyperLiquid default (explicit selection: %s)',
      async (hasExplicitProviderSelection) => {
        if (hasExplicitProviderSelection) {
          remoteFeatureFlags.perpsMultiProviderModeEnabled = {
            enabled: true,
            minimumVersion: '1.0.0',
          };
          vi.mocked(
            mockInfrastructure.featureFlags.validateVersionGated,
          ).mockReturnValue(true);
        }
        createController({
          activeProvider: 'lighter',
          hasExplicitProviderSelection,
        });
        controller.testMarkInitialized();
        controller.testSetActiveProvider(lighterProvider);
        const { MarketDataService: RealMarketDataService } =
          await vi.importActual<
            typeof import('../../src/services/MarketDataService.js')
          >('../../src/services/MarketDataService.js');
        const service = new RealMarketDataService(mockInfrastructure as never);
        mockMarketDataServiceInstance.getAccountState.mockImplementation(
          (options: never) => service.getAccountState(options),
        );
        const account: AccountState = {
          providerId: 'lighter',
          spendableBalance: '200',
          withdrawableBalance: '200',
          totalBalance: '200',
          marginUsed: '0',
          unrealizedPnl: '0',
          returnOnEquity: '0',
        };
        (lighterProvider.getAccountState as Mock).mockResolvedValue(account);

        await controller.getAccountState();

        expect(controller.state.defaultProvider).toBe('hyperliquid');
        expect(controller.state.accountState).toStrictEqual(account);
      },
    );

    it('commits combined balances after recovery and stays consistent when a stale venue response settles', async () => {
      createController(
        { activeProvider: 'aggregated', defaultProvider: 'lighter' },
        true,
      );
      loadLighterProvider.mockRejectedValueOnce(
        new Error('Temporary chunk load failure'),
      );
      await controller.init();
      const { MarketDataService: RealMarketDataService } =
        await vi.importActual<
          typeof import('../../src/services/MarketDataService.js')
        >('../../src/services/MarketDataService.js');
      const service = new RealMarketDataService(mockInfrastructure as never);
      mockMarketDataServiceInstance.getAccountState.mockImplementation(
        (options: never) => service.getAccountState(options),
      );
      const account: AccountState = {
        providerId: 'hyperliquid',
        spendableBalance: '100',
        withdrawableBalance: '100',
        totalBalance: '100',
        marginUsed: '0',
        unrealizedPnl: '0',
        returnOnEquity: '0',
      };
      mockProvider.getAccountState.mockResolvedValue(account);

      // One-venue fallback: the single registered venue's read passes through.
      await controller.getAccountState();
      expect(controller.state.accountState?.totalBalance).toBe('100');
      expect(controller.state.defaultProvider).toBe('lighter');

      // Recovery: both venues are live again; the snapshot is the combined
      // total across them.
      const pendingFallback = createDeferred<AccountState>();
      mockProvider.getAccountState.mockReturnValueOnce(pendingFallback.promise);
      const oldRequest = controller.getAccountState();
      await controller.disconnect();
      await controller.init();
      (lighterProvider.getAccountState as Mock).mockResolvedValue({
        ...account,
        providerId: 'lighter',
        totalBalance: '200',
      });
      await controller.getAccountState();
      expect(controller.state.accountState?.totalBalance).toBe('300');

      // The stale in-flight HyperLiquid response settles late; the combined
      // total stays consistent because both venues' current data is summed.
      pendingFallback.resolve(account);
      await oldRequest;
      expect(controller.state.accountState?.totalBalance).toBe('300');
    });

    it('keeps the combined balance when a stale fallback names the routing default', async () => {
      createController(
        { activeProvider: 'aggregated', defaultProvider: 'hyperliquid' },
        true,
      );
      loadLighterProvider.mockRejectedValueOnce(
        new Error('Temporary chunk load failure'),
      );
      await controller.init();
      const { MarketDataService: RealMarketDataService } =
        await vi.importActual<
          typeof import('../../src/services/MarketDataService.js')
        >('../../src/services/MarketDataService.js');
      const service = new RealMarketDataService(mockInfrastructure as never);
      mockMarketDataServiceInstance.getAccountState.mockImplementation(
        (options: never) => service.getAccountState(options),
      );
      const account: AccountState = {
        providerId: 'hyperliquid',
        spendableBalance: '100',
        withdrawableBalance: '100',
        totalBalance: '100',
        marginUsed: '0',
        unrealizedPnl: '0',
        returnOnEquity: '0',
      };
      mockProvider.getAccountState.mockResolvedValue(account);

      // The loaded venue is the routing default, so provider id alone cannot
      // tell this one-venue fallback from a later single-venue read.
      await controller.getAccountState();
      expect(controller.state.accountState?.totalBalance).toBe('100');

      const pendingFallback = createDeferred<AccountState>();
      mockProvider.getAccountState.mockReturnValueOnce(pendingFallback.promise);
      const oldRequest = controller.getAccountState();
      await controller.disconnect();
      await controller.init();
      (lighterProvider.getAccountState as Mock).mockResolvedValue({
        ...account,
        providerId: 'lighter',
        totalBalance: '200',
      });
      await controller.getAccountState();
      expect(controller.state.accountState?.totalBalance).toBe('300');
      expect(controller.state.accountState?.providerStates).toBeDefined();

      // The in-flight fallback settles after both venues are live. It names
      // the routing default and has no per-venue breakdown, and must not
      // replace the combined snapshot.
      pendingFallback.resolve(account);
      await oldRequest;
      expect(controller.state.accountState?.totalBalance).toBe('300');
      expect(controller.state.accountState?.providerStates).toBeDefined();
    });

    it('combines a late venue response instead of letting it overwrite the other venue', async () => {
      setupAggregatedMode('hyperliquid');
      const { MarketDataService: RealMarketDataService } =
        await vi.importActual<
          typeof import('../../src/services/MarketDataService.js')
        >('../../src/services/MarketDataService.js');
      const realMarketDataService = new RealMarketDataService(
        mockInfrastructure as never,
      );
      mockMarketDataServiceInstance.getAccountState.mockImplementation(
        (options: never) => realMarketDataService.getAccountState(options),
      );

      const accountState = (totalBalance: string): AccountState => ({
        spendableBalance: totalBalance,
        withdrawableBalance: totalBalance,
        totalBalance,
        marginUsed: '0',
        unrealizedPnl: '0',
        returnOnEquity: '0',
      });
      const pendingHyperLiquid = createDeferred<AccountState>();
      mockProvider.getAccountState.mockReturnValueOnce(
        pendingHyperLiquid.promise,
      );
      (lighterProvider as any).getAccountState.mockResolvedValue(
        accountState('200'),
      );

      const oldRequest = controller.getAccountState();
      controller.setDefaultProvider('lighter');

      // The late HyperLiquid response is attributed to HyperLiquid and
      // combined with the live Lighter value — it never replaces it.
      pendingHyperLiquid.resolve(accountState('100'));
      await oldRequest;
      expect(controller.state.accountState?.totalBalance).toBe('300');
      expect(controller.state.accountState?.aggregate?.status).toBe('complete');
      expect(
        controller.state.accountState?.providerStates?.lighter?.status,
      ).toBe('available');
      expect(
        controller.state.accountState?.providerStates?.hyperliquid?.status,
      ).toBe('available');
    });

    it('rejects a stale aggregate response after the active provider stops being aggregated', async () => {
      setupAggregatedMode('hyperliquid');
      const { MarketDataService: RealMarketDataService } =
        await vi.importActual<
          typeof import('../../src/services/MarketDataService.js')
        >('../../src/services/MarketDataService.js');
      const realMarketDataService = new RealMarketDataService(
        mockInfrastructure as never,
      );
      mockMarketDataServiceInstance.getAccountState.mockImplementation(
        (options: never) => realMarketDataService.getAccountState(options),
      );

      const accountState = (totalBalance: string): AccountState => ({
        spendableBalance: totalBalance,
        withdrawableBalance: totalBalance,
        totalBalance,
        marginUsed: '0',
        unrealizedPnl: '0',
        returnOnEquity: '0',
      });
      (lighterProvider as any).getAccountState.mockResolvedValue(
        accountState('200'),
      );
      const pendingAggregate = createDeferred<AccountState>();
      // The next aggregated read hangs until we resolve it below.
      mockProvider.getAccountState.mockReturnValueOnce(
        pendingAggregate.promise,
      );
      const staleRequest = controller.getAccountState();

      // The controller switches to direct Lighter mode while the request is
      // in flight: the aggregate is no longer the live account context.
      controller.testSetActiveProvider(lighterProvider as PerpsProvider);
      pendingAggregate.resolve({
        ...accountState('100'),
        providerStates: {
          hyperliquid: {
            status: 'available',
            providerId: 'hyperliquid',
            state: { ...accountState('100'), providerId: 'hyperliquid' },
          },
        },
        aggregate: {
          status: 'complete',
          availableProviders: ['hyperliquid'],
          unavailableProviders: [],
        },
      });
      await staleRequest;

      // The stale aggregate must not become the direct venue's snapshot.
      expect(controller.state.accountState).toBeNull();
    });
  });

  describe('aggregated-mode writes without a venue', () => {
    beforeEach(() => {
      setupAggregatedMode('hyperliquid');
    });

    it.each([
      [
        'placeOrder',
        () =>
          controller.placeOrder({
            symbol: 'BTC',
            isBuy: true,
            size: '1',
            orderType: 'market',
          }),
        'placeOrder',
      ],
      [
        'editOrder',
        () =>
          controller.editOrder({
            orderId: '1',
            newOrder: {
              symbol: 'BTC',
              isBuy: true,
              size: '1',
              orderType: 'market',
            },
          }),
        'editOrder',
      ],
      [
        'cancelOrder',
        () => controller.cancelOrder({ orderId: '1', symbol: 'BTC' }),
        'cancelOrder',
      ],
      [
        'closePosition',
        () => controller.closePosition({ symbol: 'BTC' }),
        'closePosition',
      ],
      [
        'updatePositionTPSL',
        () =>
          controller.updatePositionTPSL({
            symbol: 'BTC',
            takeProfitPrice: '50000',
          }),
        'updatePositionTPSL',
      ],
      [
        'replacePositionTPSLLeg',
        () =>
          controller.replacePositionTPSLLeg({
            symbol: 'BTC',
            leg: 'tp',
            triggerPrice: '50000',
          }),
        'replacePositionTPSLLeg',
      ],
      [
        'updateMargin',
        () => controller.updateMargin({ symbol: 'BTC', amount: '10' }),
        'updateMargin',
      ],
      [
        'flipPosition',
        () =>
          controller.flipPosition({
            symbol: 'BTC',
            position: {
              symbol: 'BTC',
              size: '1',
              entryPrice: '100',
              positionValue: '100',
              unrealizedPnl: '0',
              marginUsed: '10',
              leverage: { type: 'cross', value: 10 },
              liquidationPrice: null,
              maxLeverage: 50,
              returnOnEquity: '0',
              cumulativeFunding: {
                allTime: '0',
                sinceOpen: '0',
                sinceChange: '0',
              },
              takeProfitCount: 0,
              stopLossCount: 0,
              // providerId deliberately omitted
            },
          }),
        'flipPosition',
      ],
    ])(
      'requires a venue for %s only while multiple providers are registered',
      async (_name, invoke, serviceMethod) => {
        const result = await invoke();

        expect(result).toStrictEqual({
          success: false,
          error: PERPS_ERROR_CODES.PROVIDER_ROUTE_REQUIRED,
        });
        // Never reached the trading service or any venue.
        expect(
          (mockTradingServiceInstance as any)[serviceMethod],
        ).not.toHaveBeenCalled();
        expect(mockProvider.placeOrder).not.toHaveBeenCalled();
        expect((lighterProvider as any).placeOrder).not.toHaveBeenCalled();

        // The aggregator's membership, not the controller registry or saved
        // default, determines whether an implicit write is ambiguous.
        aggregatedProvider.removeProvider('lighter');
        const service = (mockTradingServiceInstance as any)[serviceMethod];
        service.mockResolvedValue({ success: true });

        await expect(invoke()).resolves.toEqual({ success: true });

        expect(service).toHaveBeenCalledTimes(1);
        expect(service.mock.calls[0][0].provider).toBe(aggregatedProvider);
      },
    );

    it.each([
      [
        'withdraw',
        () => controller.withdraw({ amount: '10' }),
        () => mockAccountServiceInstance.withdraw,
        { success: false, error: PERPS_ERROR_CODES.PROVIDER_ROUTE_REQUIRED },
        { success: true },
        { success: true },
      ],
    ])(
      'refuses an unrouted %s only while multiple providers are registered',
      async (
        _name,
        invoke,
        getService,
        expectedRefusal,
        serviceResult,
        expectedResult,
      ) => {
        const service = getService();

        await expect(invoke()).resolves.toStrictEqual(expectedRefusal);
        // Must not reach the default venue.
        expect(service).not.toHaveBeenCalled();

        aggregatedProvider.removeProvider('lighter');
        service.mockResolvedValue(serviceResult);

        await expect(invoke()).resolves.toEqual(expectedResult);

        expect(service).toHaveBeenCalledTimes(1);
        expect(service.mock.calls[0][0].provider).toBe(aggregatedProvider);
      },
    );

    it('withdraws from the venue a multi-venue withdrawal names', async () => {
      mockAccountServiceInstance.withdraw.mockResolvedValue({ success: true });

      await expect(
        controller.withdraw({ amount: '10', providerId: 'lighter' }),
      ).resolves.toEqual({ success: true });

      expect(mockAccountServiceInstance.withdraw).toHaveBeenCalledTimes(1);
      const [{ provider, params }] =
        mockAccountServiceInstance.withdraw.mock.calls[0];
      expect(provider).toBe(aggregatedProvider);
      expect(params.providerId).toBe('lighter');
    });

    it.each([
      { cancelAll: true },
      { symbols: ['BTC'] },
      { orderIds: ['colliding-id'] },
    ])('refuses ambiguous multi-venue cancel filters %j', async (params) => {
      await expect(controller.cancelOrders(params)).resolves.toStrictEqual({
        success: false,
        successCount: 0,
        failureCount: 0,
        results: [],
        error: PERPS_ERROR_CODES.PROVIDER_ROUTE_REQUIRED,
        status: 'none',
      });
      expect(mockTradingServiceInstance.cancelOrders).not.toHaveBeenCalled();
      aggregatedProvider.removeProvider('lighter');
      const result = {
        success: true,
        successCount: 1,
        failureCount: 0,
        results: [],
      };
      mockTradingServiceInstance.cancelOrders.mockResolvedValue(result);
      await expect(controller.cancelOrders(params)).resolves.toEqual({
        ...result,
        status: 'all',
      });
    });

    it.each([
      {
        params: { cancelAll: true, providerId: 'hyperliquid' as const },
        expectedIds: ['ordinary', 'waiting'],
      },
      {
        params: {
          orders: [{ orderId: 'waiting', providerId: 'hyperliquid' as const }],
        },
        expectedIds: ['waiting'],
      },
    ])(
      'includes a waiting Chase in public batch cancellation: $params',
      async ({ params, expectedIds }) => {
        const { TradingService } = await vi.importActual<
          typeof import('../../src/services/TradingService.js')
        >('../../src/services/TradingService.js');
        const service = new TradingService(mockInfrastructure);
        mockTradingServiceInstance.cancelOrders.mockImplementation((options) =>
          service.cancelOrders(options),
        );
        mockMarketDataServiceInstance.getOpenOrders.mockResolvedValue([
          createMockOrder({
            orderId: 'ordinary',
            symbol: 'BTC',
            providerId: 'hyperliquid',
          }),
          createMockOrder({
            orderId: 'other-venue',
            symbol: 'ETH',
            providerId: 'lighter',
          }),
        ]);
        mockProvider.getChaseOrdersForBatchCancel = vi.fn().mockResolvedValue([
          { handle: 'waiting', symbol: 'ETH', restingOrderId: null },
          // Already represented by its venue child, not a third target.
          { handle: 'rested', symbol: 'BTC', restingOrderId: 'ordinary' },
        ]);
        mockProvider.cancelOrders.mockImplementation(async (targets) => ({
          success: true,
          successCount: targets.length,
          failureCount: 0,
          results: targets.map((target) => ({ ...target, success: true })),
        }));
        const result = await controller.cancelOrders(params);
        expect(result.status).toBe('all');
        expect(result.results.map(({ orderId }) => orderId)).toStrictEqual(
          expectedIds,
        );
        expect(mockProvider.cancelOrders).toHaveBeenCalledWith(
          expectedIds.map((orderId) => ({
            orderId,
            symbol: orderId === 'waiting' ? 'ETH' : 'BTC',
            providerId: 'hyperliquid',
          })),
        );
      },
    );

    it('sends a mixed-venue cancel batch to each venue that holds its orders', async () => {
      // Real aggregation and real trading service; venue boundaries are fakes.
      const { TradingService: RealTradingService } = await vi.importActual<
        typeof import('../../src/services/TradingService.js')
      >('../../src/services/TradingService.js');
      const realTradingService = new RealTradingService(
        mockInfrastructure as never,
      );
      mockTradingServiceInstance.cancelOrders.mockImplementation(
        (options: never) => realTradingService.cancelOrders(options),
      );
      const taggedOrders = [
        { orderId: 'hl-1', symbol: 'BTC', providerId: 'hyperliquid' },
        { orderId: 'lt-1', symbol: 'BTC', providerId: 'lighter' },
      ];
      mockMarketDataServiceInstance.getOpenOrders.mockResolvedValue(
        taggedOrders,
      );
      mockProvider.cancelOrders.mockResolvedValue({
        success: true,
        successCount: 1,
        failureCount: 0,
        results: [
          {
            orderId: 'hl-1',
            symbol: 'BTC',
            success: true,
            providerId: 'hyperliquid',
          },
        ],
      });
      (lighterProvider as any).cancelOrders = vi.fn().mockResolvedValue({
        success: true,
        successCount: 1,
        failureCount: 0,
        results: [
          {
            orderId: 'lt-1',
            symbol: 'BTC',
            success: true,
            providerId: 'lighter',
          },
        ],
      });

      const result = await controller.cancelOrders({
        orders: [
          { orderId: 'hl-1', providerId: 'hyperliquid' },
          { orderId: 'lt-1', providerId: 'lighter' },
        ],
      });

      // Each venue received only its own order, same symbol on both venues.
      expect(mockProvider.cancelOrders).toHaveBeenCalledWith([
        { orderId: 'hl-1', symbol: 'BTC', providerId: 'hyperliquid' },
      ]);
      expect((lighterProvider as any).cancelOrders).toHaveBeenCalledWith([
        { orderId: 'lt-1', symbol: 'BTC', providerId: 'lighter' },
      ]);
      expect(result.status).toBe('all');
      expect(result.successCount).toBe(2);
      expect(result.results).toEqual([
        {
          orderId: 'hl-1',
          symbol: 'BTC',
          success: true,
          providerId: 'hyperliquid',
        },
        {
          orderId: 'lt-1',
          symbol: 'BTC',
          success: true,
          providerId: 'lighter',
        },
      ]);
    });

    it('keeps discovery failures when other venues cancel successfully', async () => {
      const { TradingService: RealTradingService } = await vi.importActual<
        typeof import('../../src/services/TradingService.js')
      >('../../src/services/TradingService.js');
      const realTradingService = new RealTradingService(
        mockInfrastructure as never,
      );
      mockTradingServiceInstance.cancelOrders.mockImplementation(
        (options: never) => realTradingService.cancelOrders(options),
      );
      const discoveryFailures = [
        { providerId: 'lighter' as const, error: 'Venue unavailable' },
      ];
      mockMarketDataServiceInstance.getOpenOrders.mockRejectedValue(
        new OrderDiscoveryError({
          orders: [
            createMockOrder({ orderId: 'hl-1', providerId: 'hyperliquid' }),
          ],
          failures: discoveryFailures,
        }),
      );
      mockProvider.cancelOrders.mockResolvedValue({
        success: true,
        successCount: 1,
        failureCount: 0,
        results: [
          {
            orderId: 'hl-1',
            symbol: 'BTC',
            success: true,
            providerId: 'hyperliquid',
          },
        ],
      });

      await expect(
        controller.cancelOrders({
          orders: [
            { orderId: 'hl-1', providerId: 'hyperliquid' },
            { orderId: 'lt-1', providerId: 'lighter' },
          ],
        }),
      ).resolves.toMatchObject({
        status: 'partial',
        successCount: 1,
        failureCount: 1,
        discoveryFailures: [{ ...discoveryFailures[0], orderIds: ['lt-1'] }],
        error: PERPS_ERROR_CODES.BATCH_INCOMPLETE,
      });
    });

    it('fans a mixed-venue close out through explicit provider-tagged targets', async () => {
      const { TradingService: RealTradingService } = await vi.importActual<
        typeof import('../../src/services/TradingService.js')
      >('../../src/services/TradingService.js');
      const realTradingService = new RealTradingService(
        mockInfrastructure as never,
      );
      mockTradingServiceInstance.closePositions.mockImplementation(
        (options: never) => realTradingService.closePositions(options),
      );
      mockProvider.getPositions.mockResolvedValue([]);
      mockProvider.closePositions.mockResolvedValue({
        success: true,
        successCount: 1,
        failureCount: 0,
        results: [{ symbol: 'BTC', success: true, providerId: 'hyperliquid' }],
      });
      (lighterProvider as any).getPositions = vi.fn().mockResolvedValue([]);
      (lighterProvider as any).closePositions = vi.fn().mockResolvedValue({
        success: true,
        successCount: 1,
        failureCount: 0,
        results: [{ symbol: 'BTC', success: true, providerId: 'lighter' }],
      });

      const result = await controller.closePositions({
        targets: [
          { symbol: 'BTC', providerId: 'hyperliquid' },
          { symbol: 'BTC', providerId: 'lighter' },
        ],
      });

      expect(mockProvider.closePositions).toHaveBeenCalledWith({
        symbols: ['BTC'],
      });
      expect((lighterProvider as any).closePositions).toHaveBeenCalledWith({
        symbols: ['BTC'],
      });
      expect(result.status).toBe('all');
      expect(result.successCount).toBe(2);
    });

    it('routes a write that names a venue through the aggregator', async () => {
      await controller.placeOrder({
        symbol: 'BTC',
        isBuy: true,
        size: '1',
        orderType: 'market',
        providerId: 'lighter',
      });

      expect(mockTradingServiceInstance.placeOrder).toHaveBeenCalledTimes(1);
      expect(
        mockTradingServiceInstance.placeOrder.mock.calls[0][0].provider,
      ).toBe(aggregatedProvider);
    });
  });

  describe('one-venue aggregated fallback', () => {
    it.each([false, true])(
      'allows unrouted orders and closes with only HyperLiquid registered (Lighter load fails: %s)',
      async (loadFails) => {
        remoteFeatureFlags.perpsMultiProviderModeEnabled = {
          enabled: true,
          minimumVersion: '1.0.0',
        };
        vi.mocked(
          mockInfrastructure.featureFlags.validateVersionGated,
        ).mockReturnValue(true);
        createController({ activeProvider: 'hyperliquid' }, loadFails);
        if (loadFails) {
          loadLighterProvider.mockRejectedValue(
            new Error('Lighter unavailable'),
          );
        }
        await controller.init();
        const provider =
          controller.getActiveProviderOrNull() as AggregatedPerpsProvider;
        expect(controller.state.activeProvider).toBe('aggregated');
        expect(provider.getProviderIds()).toEqual(['hyperliquid']);
        mockTradingServiceInstance.closePosition.mockResolvedValue({
          success: true,
        });

        await expect(
          controller.placeOrder({
            symbol: 'BTC',
            isBuy: true,
            size: '1',
            orderType: 'market',
          }),
        ).resolves.toEqual({ success: true });
        await expect(
          controller.closePosition({ symbol: 'BTC' }),
        ).resolves.toEqual({ success: true });

        expect(mockTradingServiceInstance.placeOrder).toHaveBeenCalledTimes(1);
        expect(mockTradingServiceInstance.closePosition).toHaveBeenCalledTimes(
          1,
        );
        expect(
          mockTradingServiceInstance.placeOrder.mock.calls[0][0].provider,
        ).toBe(provider);
        expect(
          mockTradingServiceInstance.closePosition.mock.calls[0][0].provider,
        ).toBe(provider);
      },
    );
  });

  describe('direct-mode writes are unchanged', () => {
    it('still routes writes without a providerId to the active direct provider', async () => {
      controller.testMarkInitialized();
      controller.testSetProviders(
        new Map<PerpsProviderType, PerpsProvider>([
          ['hyperliquid', mockProvider],
        ]),
      );
      controller.testSetActiveProvider(mockProvider);

      await controller.placeOrder({
        symbol: 'BTC',
        isBuy: true,
        size: '1',
        orderType: 'market',
      });

      expect(mockTradingServiceInstance.placeOrder).toHaveBeenCalledTimes(1);
      expect(
        mockTradingServiceInstance.placeOrder.mock.calls[0][0].provider,
      ).toBe(mockProvider);
    });
  });

  describe('configuration routing during reinitialization', () => {
    it.each([
      ['hyperliquid', 'lighter', 'lighter'],
      ['lighter', 'hyperliquid', 'hyperliquid'],
      ['aggregated', 'lighter', 'lighter'],
      ['lighter', 'aggregated', 'hyperliquid'],
    ] as const)(
      'uses the destination configuration while switching from %s to %s',
      async (from, to, destination) => {
        createController(
          { activeProvider: from, defaultProvider: 'hyperliquid' },
          true,
        );
        await controller.init();
        for (const providerId of ['hyperliquid', 'lighter'] as const) {
          const leverage = providerId === 'lighter' ? 20 : 10;
          controller.saveTradeConfiguration('BTC', leverage, providerId);
          controller.saveOrderBookGrouping('BTC', leverage, providerId);
          controller.saveMarginMode(
            'BTC',
            providerId === 'lighter' ? 'isolated' : 'cross',
            providerId,
          );
          controller.savePendingTradeConfiguration(
            'BTC',
            { amount: String(leverage) },
            providerId,
          );
        }
        const disconnectStarted = createDeferred<void>();
        const resumeDisconnect = createDeferred<void>();
        mockProvider.disconnect.mockImplementationOnce(() => {
          disconnectStarted.resolve();
          return resumeDisconnect.promise.then(() => ({ success: true }));
        });
        mockMessenger.publish.mockClear();
        const switching = controller.switchProvider(to);
        await disconnectStarted.promise;

        try {
          const firstDestinationState = mockMessenger.publish.mock.calls.find(
            ([event, state]) =>
              event === 'PerpsController:stateChanged' &&
              (state as PerpsControllerState).activeProvider === to,
          )?.[1] as PerpsControllerState;
          expect(firstDestinationState.effectiveProvider).toBeNull();
          expect(controller.state.activeProvider).toBe(to);
          expect(controller.state.effectiveProvider).toBeNull();
          const leverage = destination === 'lighter' ? 20 : 10;
          const marginMode = destination === 'lighter' ? 'isolated' : 'cross';
          expect(controller.getTradeConfiguration('BTC')).toStrictEqual({
            leverage,
          });
          expect(
            selectTradeConfiguration(controller.state, 'BTC'),
          ).toStrictEqual({ leverage });
          expect(controller.getOrderBookGrouping('BTC')).toBe(leverage);
          expect(selectOrderBookGrouping(firstDestinationState, 'BTC')).toBe(
            leverage,
          );
          expect(controller.getMarginMode('BTC')).toBe(marginMode);
          expect(selectMarginMode(controller.state, 'BTC')).toBe(marginMode);
          expect(controller.getPendingTradeConfiguration('BTC')).toStrictEqual({
            amount: String(leverage),
          });
          expect(
            selectPendingTradeConfiguration(controller.state, 'BTC'),
          ).toStrictEqual({ amount: String(leverage) });

          controller.saveTradeConfiguration('BTC', 30);
          controller.saveOrderBookGrouping('BTC', 30);
          controller.saveMarginMode(
            'BTC',
            marginMode === 'cross' ? 'isolated' : 'cross',
          );
          controller.savePendingTradeConfiguration('BTC', { amount: '30' });
          expect(
            controller.getTradeConfiguration('BTC', destination),
          ).toStrictEqual({ leverage: 30 });
          expect(controller.getOrderBookGrouping('BTC', destination)).toBe(30);
          expect(controller.getMarginMode('BTC', destination)).toBe(
            marginMode === 'cross' ? 'isolated' : 'cross',
          );
          expect(
            controller.getPendingTradeConfiguration('BTC', destination),
          ).toStrictEqual({ amount: '30' });
          controller.clearPendingTradeConfiguration('BTC');
          expect(
            controller.getPendingTradeConfiguration('BTC', destination),
          ).toBeUndefined();
          const previous =
            destination === 'lighter' ? 'hyperliquid' : 'lighter';
          expect(
            controller.getTradeConfiguration('BTC', previous),
          ).toStrictEqual({ leverage: previous === 'lighter' ? 20 : 10 });
          expect(
            controller.getPendingTradeConfiguration('BTC', previous),
          ).toStrictEqual({ amount: previous === 'lighter' ? '20' : '10' });
        } finally {
          resumeDisconnect.resolve();
          await switching;
        }
        expect(controller.state.effectiveProvider).toBe(destination);
        expect(controller.getOrderBookGrouping('BTC')).toBe(30);
      },
    );

    it('uses the rollback destination while a failed switch reconnects the previous provider', async () => {
      createController({}, true);
      await controller.init();
      controller.saveOrderBookGrouping('BTC', 10, 'hyperliquid');
      controller.saveOrderBookGrouping('BTC', 1, 'lighter');
      const rollbackStarted = createDeferred<void>();
      const resumeRollback = createDeferred<void>();
      mockProvider.disconnect
        .mockRejectedValueOnce(new Error('Disconnect failed'))
        .mockRejectedValueOnce(new Error('Disconnect failed'))
        .mockRejectedValueOnce(new Error('Disconnect failed'))
        .mockImplementationOnce(() => {
          rollbackStarted.resolve();
          return resumeRollback.promise.then(() => ({ success: true }));
        });
      const switching = controller.switchProvider('lighter');
      await rollbackStarted.promise;
      try {
        expect(controller.state.activeProvider).toBe('hyperliquid');
        expect(controller.state.effectiveProvider).toBeNull();
        expect(controller.getOrderBookGrouping('BTC')).toBe(10);
        expect(selectOrderBookGrouping(controller.state, 'BTC')).toBe(10);
        controller.saveOrderBookGrouping('BTC', 20);
        expect(controller.getOrderBookGrouping('BTC', 'hyperliquid')).toBe(20);
        expect(controller.getOrderBookGrouping('BTC', 'lighter')).toBe(1);
      } finally {
        resumeRollback.resolve();
        await switching;
      }
      await expect(switching).resolves.toMatchObject({ success: false });
      expect(controller.state.effectiveProvider).toBe('hyperliquid');
    });

    it('leaves no effective route after a failed network reinitialization', async () => {
      createController({}, true);
      await controller.init();
      mockProvider.disconnect.mockRejectedValue(new Error('Disconnect failed'));

      const result = await controller.toggleTestnet();

      expect(result.success).toBe(false);
      expect(controller.state.initializationState).toBe(
        InitializationState.Failed,
      );
      expect(controller.state.effectiveProvider).toBeNull();
    });

    it('does not republish the old aggregated route when a default is saved during a direct switch', async () => {
      createController(
        { activeProvider: 'aggregated', defaultProvider: 'hyperliquid' },
        true,
      );
      await controller.init();
      const oldWrapper =
        controller.getActiveProviderOrNull() as AggregatedPerpsProvider;
      const disconnectStarted = createDeferred<void>();
      const resumeDisconnect = createDeferred<void>();
      mockProvider.disconnect.mockImplementationOnce(() => {
        disconnectStarted.resolve();
        return resumeDisconnect.promise.then(() => ({ success: true }));
      });
      const switching = controller.switchProvider('lighter');
      await disconnectStarted.promise;
      try {
        expect(controller.setDefaultProvider('hyperliquid').success).toBe(true);
        expect(controller.state.effectiveProvider).toBeNull();
        expect(controller.state.defaultProvider).toBe('hyperliquid');
        expect(oldWrapper.getWriteProviderId()).toBe('hyperliquid');
      } finally {
        resumeDisconnect.resolve();
        await switching;
      }
      expect(controller.state.effectiveProvider).toBe('lighter');
    });

    it('clears a fallback route as soon as a network toggle starts and restores the resolved venue afterward', async () => {
      createController(
        { activeProvider: 'aggregated', defaultProvider: 'lighter' },
        true,
      );
      loadLighterProvider.mockRejectedValueOnce(
        new Error('Temporary chunk load failure'),
      );
      await controller.init();
      expect(controller.state.effectiveProvider).toBe('hyperliquid');
      controller.testUpdate((state) => {
        state.tradeConfigurations.testnet = {
          hyperliquid: { BTC: { orderBookGrouping: 10 } },
          lighter: { BTC: { orderBookGrouping: 1 } },
        };
      });
      const disconnectStarted = createDeferred<void>();
      const resumeDisconnect = createDeferred<void>();
      mockProvider.disconnect.mockImplementationOnce(() => {
        disconnectStarted.resolve();
        return resumeDisconnect.promise.then(() => ({ success: true }));
      });
      mockMessenger.publish.mockClear();
      const toggling = controller.toggleTestnet();
      await disconnectStarted.promise;

      try {
        const firstTestnetState = mockMessenger.publish.mock.calls.find(
          ([event, state]) =>
            event === 'PerpsController:stateChanged' &&
            (state as PerpsControllerState).isTestnet,
        )?.[1] as PerpsControllerState;
        expect(firstTestnetState.effectiveProvider).toBeNull();
        expect(controller.state.effectiveProvider).toBeNull();
        expect(selectOrderBookGrouping(firstTestnetState, 'BTC')).toBe(1);
        expect(controller.getOrderBookGrouping('BTC')).toBe(1);
        controller.saveOrderBookGrouping('BTC', 2);
        expect(controller.getOrderBookGrouping('BTC', 'lighter')).toBe(2);
        expect(controller.getOrderBookGrouping('BTC', 'hyperliquid')).toBe(10);
      } finally {
        resumeDisconnect.resolve();
        await toggling;
      }
      expect(controller.state.effectiveProvider).toBe('lighter');
      expect(controller.getOrderBookGrouping('BTC')).toBe(2);
    });
  });

  describe('explicit provider switches with multi-provider mode enabled', () => {
    beforeEach(() => {
      remoteFeatureFlags.perpsMultiProviderModeEnabled = {
        enabled: true,
        minimumVersion: '1.0.0',
      };
      vi.mocked(
        mockInfrastructure.featureFlags.validateVersionGated,
      ).mockReturnValue(true);
    });

    it('keeps an explicit direct switch across later initialization', async () => {
      createController({ activeProvider: 'aggregated' });

      await controller.init();
      expect(controller.state.activeProvider).toBe('aggregated');

      const result = await controller.switchProvider('hyperliquid');

      expect(result).toStrictEqual({
        success: true,
        providerId: 'hyperliquid',
      });
      expect(controller.state.activeProvider).toBe('hyperliquid');
      expect(controller.getActiveProviderOrNull()?.protocolId).toBe(
        'hyperliquid',
      );
      expect(controller.state.hasExplicitProviderSelection).toBe(true);

      // A network toggle must not reinterpret the explicit choice as legacy
      // state and migrate it back to aggregated.
      await controller.toggleTestnet();
      expect(controller.state.activeProvider).toBe('hyperliquid');
      expect(controller.getActiveProviderOrNull()?.protocolId).toBe(
        'hyperliquid',
      );

      // A later disconnect/init cycle must preserve it too.
      await controller.disconnect();
      await controller.init();
      expect(controller.state.activeProvider).toBe('hyperliquid');
      expect(controller.getActiveProviderOrNull()?.protocolId).toBe(
        'hyperliquid',
      );
    });

    it('records an explicit no-op direct switch as a selection', async () => {
      // Flag off so construction does not migrate the direct state away.
      remoteFeatureFlags.perpsMultiProviderModeEnabled = undefined;
      createController({
        activeProvider: 'hyperliquid',
        hasExplicitProviderSelection: false,
      });
      controller.testMarkInitialized();

      const result = await controller.switchProvider('hyperliquid');

      expect(result).toStrictEqual({
        success: true,
        providerId: 'hyperliquid',
      });
      expect(controller.state.hasExplicitProviderSelection).toBe(true);
    });
  });

  describe('multi-provider kill switch', () => {
    it.each([
      'subscribeToAccount',
      'subscribeToOrders',
      'subscribeToPositions',
      'subscribeToPrices',
      'subscribeToOrderFills',
      'subscribeToTwapOrders',
      'subscribeToOrderBook',
      'subscribeToAvailableToTrade',
      'subscribeToCandles',
      'subscribeToOICaps',
      'subscribeToConnectionState',
    ] as const)(
      'rebinds an existing %s subscription to the replacement and preserves its original cleanup',
      async (method) => {
        remoteFeatureFlags.perpsMultiProviderModeEnabled = {
          enabled: true,
          minimumVersion: '1.0.0',
        };
        vi.mocked(
          mockInfrastructure.featureFlags.validateVersionGated,
        ).mockReturnValue(true);
        createController({ activeProvider: 'hyperliquid' }, true);
        const replacement = createMockHyperLiquidProvider();
        const oldListeners = new Set<(...args: any[]) => void>();
        const newListeners = new Set<(...args: any[]) => void>();
        const oldCleanup = vi.fn();
        const newCleanup = vi.fn();
        const oldSubscribe = vi.fn((params) => {
          const callback =
            typeof params === 'function' ? params : params.callback;
          oldListeners.add(callback);
          return () => {
            oldListeners.delete(callback);
            oldCleanup();
          };
        });
        const newSubscribe = vi.fn((params) => {
          const callback =
            typeof params === 'function' ? params : params.callback;
          newListeners.add(callback);
          return () => {
            newListeners.delete(callback);
            newCleanup();
          };
        });
        (mockProvider as any)[method] = oldSubscribe;
        (replacement as any)[method] = newSubscribe;
        (lighterProvider as any)[method] = vi.fn().mockReturnValue(vi.fn());
        mockProvider.disconnect.mockImplementation(async () => {
          oldListeners.clear();
          return { success: true };
        });
        (HyperLiquidProvider as Mock)
          .mockImplementationOnce(function () {
            return mockProvider;
          })
          .mockImplementationOnce(function () {
            return replacement;
          });
        await controller.init();
        const callback = vi.fn();
        const params = {
          callback,
          symbols: ['BTC'],
          symbol: 'BTC',
          interval: '1h',
        };
        const cleanup = (
          controller[method] as (params: any) => () => void
        ).call(
          controller,
          method === 'subscribeToConnectionState' ? callback : params,
        );
        const updates: Record<string, unknown> = {
          subscribeToAccount: {
            totalBalance: '200',
            spendableBalance: '200',
            withdrawableBalance: '200',
            marginUsed: '0',
            unrealizedPnl: '0',
            returnOnEquity: '0',
          },
          subscribeToOrders: [createMockOrder()],
          subscribeToPositions: [createMockPosition()],
          subscribeToPrices: [
            { symbol: 'BTC', price: '100', timestamp: Date.now() },
          ],
          subscribeToConnectionState: WebSocketConnectionState.Connected,
          subscribeToAvailableToTrade: {
            providerId: 'hyperliquid',
            symbol: 'BTC',
            long: '10',
            short: '20',
          },
          subscribeToCandles: { symbol: 'BTC', interval: '1h', candles: [] },
          subscribeToOrderBook: {
            bids: [],
            asks: [],
            spread: '0',
            spreadPercentage: '0',
            midPrice: '100',
            lastUpdated: Date.now(),
            maxTotal: '0',
          },
        };
        const update = updates[method] ?? [];
        const args =
          method === 'subscribeToConnectionState' ? [update, 0] : [update];
        const emit = (listeners: Set<(...args: any[]) => void>) => {
          for (const listener of listeners) {
            listener(...args);
          }
        };
        emit(oldListeners);
        expect(callback).toHaveBeenCalled();
        remoteFeatureFlags.perpsMultiProviderModeEnabled = {
          enabled: false,
          minimumVersion: '1.0.0',
        };
        const onFlagsChanged = mockMessenger.subscribe.mock.calls.find(
          ([event]) => event === 'RemoteFeatureFlagController:stateChange',
        )?.[1] as (state: {
          remoteFeatureFlags: Record<string, unknown>;
        }) => void;
        onFlagsChanged({ remoteFeatureFlags });
        await controller.init();

        expect(controller.getActiveProviderOrNull()).toBe(replacement);
        expect(newSubscribe).toHaveBeenCalledTimes(1);
        const callsAfterRollback = callback.mock.calls.length;
        emit(newListeners);
        expect(callback).toHaveBeenCalledTimes(callsAfterRollback + 1);
        expect(callback).toHaveBeenLastCalledWith(...args);
        if (method === 'subscribeToAccount') {
          expect(controller.state.accountState?.totalBalance).toBe('200');
        }
        cleanup();
        cleanup();
        emit(newListeners);
        expect(callback).toHaveBeenCalledTimes(callsAfterRollback + 1);
        expect(newCleanup).toHaveBeenCalledTimes(1);
        expect(oldCleanup).toHaveBeenCalledTimes(1);
        expect(oldListeners.size).toBe(0);
      },
    );

    it('rebinds a provider health subscription to the replacement provider', async () => {
      remoteFeatureFlags.perpsMultiProviderModeEnabled = {
        enabled: true,
        minimumVersion: '1.0.0',
      };
      vi.mocked(
        mockInfrastructure.featureFlags.validateVersionGated,
      ).mockReturnValue(true);
      createController({ activeProvider: 'hyperliquid' }, true);
      const replacement = createMockHyperLiquidProvider();
      type ConnectionListener = (
        state: WebSocketConnectionState,
        attempt: number,
      ) => void;
      const listenersOf = (
        provider: Mocked<HyperLiquidProvider>,
      ): Set<ConnectionListener> => {
        const listeners = new Set<ConnectionListener>();
        provider.subscribeToConnectionState.mockImplementation((listener) => {
          listeners.add(listener);
          listener(WebSocketConnectionState.Connected, 0);
          return () => {
            listeners.delete(listener);
          };
        });
        return listeners;
      };
      const emit = (
        listeners: Set<ConnectionListener>,
        attempt: number,
      ): void => {
        for (const listener of listeners) {
          listener(WebSocketConnectionState.Connecting, attempt);
        }
      };
      const oldListeners = listenersOf(mockProvider);
      const newListeners = listenersOf(replacement);
      (HyperLiquidProvider as Mock)
        .mockImplementationOnce(function () {
          return mockProvider;
        })
        .mockImplementationOnce(function () {
          return replacement;
        });
      await controller.init();
      expect(controller.getActiveProviderOrNull()?.protocolId).toBe(
        'aggregated',
      );
      const callback = vi.fn<(health: PerpsProviderHealth) => void>();
      const cleanup = controller.subscribeToProviderHealth({
        providerId: 'hyperliquid',
        callback,
      });
      emit(oldListeners, 2);
      expect(callback).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: 'degraded', reconnectionAttempt: 2 }),
      );

      remoteFeatureFlags.perpsMultiProviderModeEnabled = {
        enabled: false,
        minimumVersion: '1.0.0',
      };
      const onFlagsChanged = mockMessenger.subscribe.mock.calls.find(
        ([event]) => event === 'RemoteFeatureFlagController:stateChange',
      )?.[1] as (state: {
        remoteFeatureFlags: Record<string, unknown>;
      }) => void;
      onFlagsChanged({ remoteFeatureFlags });
      await controller.init();

      expect(controller.getActiveProviderOrNull()).toBe(replacement);
      expect(oldListeners.size).toBe(0);
      expect(callback).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: 'healthy', reconnectionAttempt: 0 }),
      );
      emit(newListeners, 1);
      expect(callback).toHaveBeenLastCalledWith(
        expect.objectContaining({
          providerId: 'hyperliquid',
          status: 'degraded',
          reconnectionAttempt: 1,
        }),
      );
      cleanup();
      expect(newListeners.size).toBe(0);
    });

    describe('subscription restoration edge cases', () => {
      let replacement: ReturnType<typeof createMockHyperLiquidProvider>;
      let disableMultiProvider: () => void;

      beforeEach(async () => {
        remoteFeatureFlags.perpsMultiProviderModeEnabled = {
          enabled: true,
          minimumVersion: '1.0.0',
        };
        vi.mocked(
          mockInfrastructure.featureFlags.validateVersionGated,
        ).mockReturnValue(true);
        createController({ activeProvider: 'hyperliquid' }, true);
        replacement = createMockHyperLiquidProvider();
        (HyperLiquidProvider as Mock)
          .mockImplementationOnce(function () {
            return mockProvider;
          })
          .mockImplementationOnce(function () {
            return replacement;
          });
        for (const method of [
          'subscribeToPrices',
          'subscribeToPositions',
        ] as const) {
          mockProvider[method].mockReturnValue(vi.fn());
          replacement[method].mockReturnValue(vi.fn());
          (lighterProvider[method] as Mock).mockReturnValue(vi.fn());
        }
        mockProvider.subscribeToAccount.mockReturnValue(vi.fn());
        replacement.subscribeToAccount.mockReturnValue(vi.fn());
        await controller.init();
        const onFlagsChanged = mockMessenger.subscribe.mock.calls.find(
          ([event]) => event === 'RemoteFeatureFlagController:stateChange',
        )?.[1] as (state: {
          remoteFeatureFlags: Record<string, unknown>;
        }) => void;
        disableMultiProvider = () => {
          remoteFeatureFlags.perpsMultiProviderModeEnabled = {
            enabled: false,
            minimumVersion: '1.0.0',
          };
          onFlagsChanged({ remoteFeatureFlags });
        };
      });

      it.each([
        'retry',
        'retry-twice',
        'unsubscribe',
        'disconnect',
        'switch',
        'network',
      ] as const)(
        'keeps a reader through a failed initialization and reopens it until %s',
        async (recovery) => {
          const callback = vi.fn();
          const oldCleanup = vi.fn();
          mockProvider.subscribeToPositions.mockReturnValue(oldCleanup);
          const cleanup = controller.subscribeToPositions({ callback });
          const listeners = new Set<(positions: any[]) => void>();
          const newCleanup = vi.fn();
          replacement.subscribeToPositions.mockImplementation(
            ({ callback: onUpdate }) => {
              listeners.add(onUpdate);
              return () => {
                listeners.delete(onUpdate);
                newCleanup();
              };
            },
          );
          (HyperLiquidProvider as Mock)
            .mockReset()
            .mockImplementation(function () {
              throw new Error('Rollback initialization unavailable');
            });

          disableMultiProvider();
          await vi.waitFor(() =>
            expect(controller.isCurrentlyReinitializing()).toBe(false),
          );
          expect(controller.state.initializationState).toBe(
            InitializationState.Failed,
          );
          expect(controller.state.initializationAttempts).toBe(3);
          expect(HyperLiquidProvider).toHaveBeenCalledTimes(3);
          expect(oldCleanup).toHaveBeenCalledTimes(1);
          expect(replacement.subscribeToPositions).not.toHaveBeenCalled();

          if (recovery === 'retry-twice') {
            await controller.init();
            expect(controller.state.initializationState).toBe(
              InitializationState.Failed,
            );
            expect(HyperLiquidProvider).toHaveBeenCalledTimes(6);
          }
          // Readers survive every lifecycle change until they unsubscribe.
          const expectDelivery = recovery !== 'unsubscribe';
          (HyperLiquidProvider as Mock).mockImplementation(function () {
            return replacement;
          });
          if (recovery === 'unsubscribe') {
            cleanup();
          }
          if (recovery === 'disconnect') {
            await controller.disconnect();
          }
          if (recovery === 'switch') {
            await controller.switchProvider('hyperliquid');
          }
          if (recovery === 'network') {
            await controller.toggleTestnet();
          }
          await controller.init();

          expect(controller.state.initializationState).toBe(
            InitializationState.Initialized,
          );
          expect(controller.getActiveProviderOrNull()).toBe(replacement);
          const update = [createMockPosition({ size: '1.5' })];
          for (const listener of listeners) {
            listener(update);
          }
          if (expectDelivery) {
            expect(replacement.subscribeToPositions).toHaveBeenCalledTimes(1);
            expect(callback).toHaveBeenCalledExactlyOnceWith(update);
          } else {
            expect(replacement.subscribeToPositions).not.toHaveBeenCalled();
            expect(callback).not.toHaveBeenCalled();
          }

          cleanup();
          cleanup();
          for (const listener of listeners) {
            listener([createMockPosition({ size: '2' })]);
          }
          expect(listeners.size).toBe(0);
          expect(callback).toHaveBeenCalledTimes(expectDelivery ? 1 : 0);
          expect(newCleanup).toHaveBeenCalledTimes(expectDelivery ? 1 : 0);
          expect(oldCleanup).toHaveBeenCalledTimes(1);
        },
      );

      it('cleans up a new binding cancelled by its synchronous first update', async () => {
        const newCleanup = vi.fn();
        const callback = vi.fn();
        const cleanup = controller.subscribeToPositions({ callback });
        callback.mockImplementation(() => cleanup());
        replacement.subscribeToPositions.mockImplementation(
          ({ callback: onUpdate }) => {
            onUpdate([]);
            return newCleanup;
          },
        );

        disableMultiProvider();
        await controller.init();

        expect(callback).toHaveBeenCalledWith([]);
        expect(newCleanup).toHaveBeenCalledTimes(1);
        cleanup();
        expect(newCleanup).toHaveBeenCalledTimes(1);
      });

      it('does not reopen a sibling cancelled by a synchronous first update', async () => {
        controller.subscribeToPrices({
          symbols: ['BTC'],
          callback: () => cancelPositions(),
        });
        const cancelPositions = controller.subscribeToPositions({
          callback: vi.fn(),
        });
        replacement.subscribeToPrices.mockImplementation(({ callback }) => {
          callback([]);
          return vi.fn();
        });

        disableMultiProvider();
        await controller.init();

        expect(replacement.subscribeToPrices).toHaveBeenCalledTimes(1);
        expect(replacement.subscribeToPositions).not.toHaveBeenCalled();
      });

      it('isolates cleanup, reset and reopening failures from other streams', async () => {
        mockProvider.subscribeToPrices.mockImplementation(({ callback }) => {
          callback([]);
          return () => {
            throw new Error('cleanup failed');
          };
        });
        controller.subscribeToPrices({
          symbols: ['BTC'],
          callback: vi.fn(),
          onReset: () => {
            throw new Error('reset failed');
          },
        });
        controller.subscribeToAccount({ callback: vi.fn() });
        replacement.subscribeToAccount.mockImplementation(() => {
          throw new Error('reopen failed');
        });
        const positionsCallback = vi.fn();
        const cleanup = controller.subscribeToPositions({
          callback: positionsCallback,
        });

        disableMultiProvider();
        await controller.init();

        expect(replacement.subscribeToPositions).toHaveBeenCalledTimes(1);
        replacement.subscribeToPositions.mock.calls[0][0].callback([]);
        expect(positionsCallback).toHaveBeenCalledWith([]);
        for (const message of [
          'cleanup failed',
          'reset failed',
          'reopen failed',
        ]) {
          expect(mockInfrastructure.logger.error).toHaveBeenCalledWith(
            expect.objectContaining({ message }),
            expect.anything(),
          );
        }
        cleanup();
      });

      it('does not reinterpret an explicit available-to-trade route on the replacement venue', async () => {
        const oldCleanup = vi.fn();
        lighterProvider.subscribeToAvailableToTrade = vi.fn(
          ({ callback }: SubscribeAvailableToTradeParams) => {
            callback({
              providerId: 'lighter',
              symbol: 'BTC',
              long: '1',
              short: '1',
            });
            return oldCleanup;
          },
        );
        replacement.subscribeToAvailableToTrade = vi
          .fn()
          .mockReturnValue(vi.fn());
        const onReset = vi.fn();
        const cleanup = controller.subscribeToAvailableToTrade({
          symbol: 'BTC',
          providerId: 'lighter',
          callback: vi.fn(),
          onReset,
        });

        disableMultiProvider();
        await controller.init();

        expect(onReset).toHaveBeenCalledTimes(1);
        expect(oldCleanup).toHaveBeenCalledTimes(1);
        expect(replacement.subscribeToAvailableToTrade).not.toHaveBeenCalled();
        expect(() => cleanup()).not.toThrow();
      });

      it('reports the current connection state if the replacement cannot stream it', async () => {
        const listener = vi.fn();
        const cleanup = controller.subscribeToConnectionState(listener);
        delete (replacement as any).subscribeToConnectionState;
        replacement.getWebSocketConnectionState.mockReturnValue(
          WebSocketConnectionState.Connected,
        );
        listener.mockClear();

        disableMultiProvider();
        await controller.init();

        expect(listener).toHaveBeenLastCalledWith(
          WebSocketConnectionState.Connected,
          0,
        );
        expect(() => cleanup()).not.toThrow();
      });

      it('resets TWAP readers even when the replacement has no native stream', async () => {
        const oldCleanup = vi.fn();
        mockProvider.subscribeToTwapOrders = vi.fn(
          ({ callback }: SubscribeTwapOrdersParams) => {
            callback([]);
            return oldCleanup;
          },
        );
        const onReset = vi.fn();
        const cleanup = controller.subscribeToTwapOrders({
          callback: vi.fn(),
          onReset,
        });

        disableMultiProvider();
        await controller.init();

        expect(onReset).toHaveBeenCalledTimes(1);
        expect(oldCleanup).toHaveBeenCalledTimes(1);
        expect(() => cleanup()).not.toThrow();
      });

      it('stops a reader stream on a caller-initiated disconnect and reopens it on the next init', async () => {
        const oldCleanup = vi.fn();
        mockProvider.subscribeToAccount.mockReturnValue(oldCleanup);
        const newCleanup = vi.fn();
        replacement.subscribeToAccount.mockReturnValue(newCleanup);
        const cleanup = controller.subscribeToAccount({ callback: vi.fn() });
        await controller.disconnect();

        expect(oldCleanup).toHaveBeenCalledTimes(1);
        disableMultiProvider();
        await controller.init();

        expect(replacement.subscribeToAccount).toHaveBeenCalledTimes(1);
        cleanup();
        expect(newCleanup).toHaveBeenCalledTimes(1);
        expect(oldCleanup).toHaveBeenCalledTimes(1);
      });
    });

    it('does not restore a subscription cancelled while rollback is replacing providers', async () => {
      remoteFeatureFlags.perpsMultiProviderModeEnabled = {
        enabled: true,
        minimumVersion: '1.0.0',
      };
      vi.mocked(
        mockInfrastructure.featureFlags.validateVersionGated,
      ).mockReturnValue(true);
      createController({ activeProvider: 'hyperliquid' }, true);
      const replacement = createMockHyperLiquidProvider();
      replacement.subscribeToAccount.mockReturnValue(vi.fn());
      mockProvider.subscribeToAccount.mockReturnValue(vi.fn());
      (HyperLiquidProvider as Mock)
        .mockImplementationOnce(function () {
          return mockProvider;
        })
        .mockImplementationOnce(function () {
          return replacement;
        });
      await controller.init();
      const cleanup = controller.subscribeToAccount({ callback: vi.fn() });
      const resumeDisconnect = createDeferred<void>();
      mockProvider.disconnect.mockImplementationOnce(() =>
        resumeDisconnect.promise.then(() => ({ success: true })),
      );
      remoteFeatureFlags.perpsMultiProviderModeEnabled = {
        enabled: false,
        minimumVersion: '1.0.0',
      };
      const onFlagsChanged = mockMessenger.subscribe.mock.calls.find(
        ([event]) => event === 'RemoteFeatureFlagController:stateChange',
      )?.[1] as (state: {
        remoteFeatureFlags: Record<string, unknown>;
      }) => void;
      onFlagsChanged({ remoteFeatureFlags });
      cleanup();
      resumeDisconnect.resolve();
      await controller.init();

      expect(replacement.subscribeToAccount).not.toHaveBeenCalled();
    });

    it.each([false, true])(
      'preserves an automatically inferred default after rollback fallback and flag re-enablement (restart: %s)',
      async (restart) => {
        remoteFeatureFlags.perpsMultiProviderModeEnabled = {
          enabled: true,
          minimumVersion: '1.0.0',
        };
        vi.mocked(
          mockInfrastructure.featureFlags.validateVersionGated,
        ).mockReturnValue(true);
        createController({ activeProvider: 'lighter' }, true);
        await controller.init();
        expect(controller.state.activeProvider).toBe('aggregated');
        expect(controller.state.defaultProvider).toBe('lighter');
        expect(controller.state.hasExplicitDefaultProviderSelection).toBe(
          false,
        );

        await controller.disconnect();
        remoteFeatureFlags.perpsMultiProviderModeEnabled = {
          enabled: false,
          minimumVersion: '1.0.0',
        };
        loadLighterProvider.mockRejectedValueOnce(
          new Error('Temporary chunk load failure'),
        );
        await controller.init();
        expect(controller.state.activeProvider).toBe('hyperliquid');
        expect(controller.state.effectiveProvider).toBe('hyperliquid');
        expect(controller.state.defaultProvider).toBe('lighter');
        expect(controller.state.hasExplicitProviderSelection).toBe(false);

        await controller.disconnect();
        if (restart) {
          const persisted = JSON.parse(JSON.stringify(controller.state));
          createController(persisted, true);
        }
        remoteFeatureFlags.perpsMultiProviderModeEnabled = {
          enabled: true,
          minimumVersion: '1.0.0',
        };
        await controller.init();

        expect(controller.state.activeProvider).toBe('aggregated');
        expect(controller.state.defaultProvider).toBe('lighter');
        expect(controller.state.effectiveProvider).toBe('lighter');
        expect(
          (
            controller.getActiveProviderOrNull() as AggregatedPerpsProvider
          ).getWriteProviderId(),
        ).toBe('lighter');
        expect(controller.state.hasExplicitDefaultProviderSelection).toBe(
          false,
        );
        expect(controller.state.hasExplicitProviderSelection).toBe(false);
        expect(controller.state.hasMigratedToMultiProvider).toBe(true);
        expect(controller.metadata.hasMigratedToMultiProvider.persist).toBe(
          true,
        );
      },
    );

    it('records an existing aggregated snapshot before a disabled flag falls back to a different direct venue', async () => {
      remoteFeatureFlags.perpsMultiProviderModeEnabled = {
        enabled: false,
        minimumVersion: '1.0.0',
      };
      createController(
        { activeProvider: 'aggregated', defaultProvider: 'lighter' },
        true,
      );
      loadLighterProvider.mockRejectedValueOnce(
        new Error('Temporary chunk load failure'),
      );
      await controller.init();
      expect(controller.state.activeProvider).toBe('hyperliquid');
      const persisted = JSON.parse(JSON.stringify(controller.state));
      await controller.disconnect();
      remoteFeatureFlags.perpsMultiProviderModeEnabled = {
        enabled: true,
        minimumVersion: '1.0.0',
      };
      vi.mocked(
        mockInfrastructure.featureFlags.validateVersionGated,
      ).mockReturnValue(true);

      createController(persisted, true);
      await controller.init();

      expect(controller.state.defaultProvider).toBe('lighter');
      expect(controller.state.effectiveProvider).toBe('lighter');
      expect(controller.state.hasExplicitDefaultProviderSelection).toBe(false);
    });

    it.each(['hyperliquid', 'lighter'] as const)(
      'restores direct %s mode from a migrated snapshot after the flag is disabled',
      async (activeProvider) => {
        remoteFeatureFlags.perpsMultiProviderModeEnabled = {
          enabled: true,
          minimumVersion: '1.0.0',
        };
        vi.mocked(
          mockInfrastructure.featureFlags.validateVersionGated,
        ).mockReturnValue(true);
        createController({ activeProvider }, true);
        expect(controller.state.activeProvider).toBe('aggregated');
        const persisted = JSON.parse(JSON.stringify(controller.state));
        remoteFeatureFlags.perpsMultiProviderModeEnabled = {
          enabled: false,
          minimumVersion: '1.0.0',
        };
        vi.mocked(
          mockInfrastructure.featureFlags.validateVersionGated,
        ).mockReturnValue(false);

        createController(persisted, true);
        expect(controller.state.activeProvider).toBe(activeProvider);
        expect(controller.state.defaultProvider).toBe(activeProvider);
        expect(controller.state.effectiveProvider).toBeNull();
        expect(controller.state.hasExplicitProviderSelection).toBe(false);
        await controller.init();
        expect(controller.getActiveProviderOrNull()?.protocolId).toBe(
          activeProvider,
        );
        const result = await controller.placeOrder({
          symbol: 'BTC',
          isBuy: true,
          size: '1',
          orderType: 'market',
        });
        expect(result.success).toBe(true);
        expect(
          mockTradingServiceInstance.placeOrder.mock.calls[0][0].provider
            .protocolId,
        ).toBe(activeProvider);

        // An automatic rollback must not become an explicit direct selection.
        await controller.disconnect();
        remoteFeatureFlags.perpsMultiProviderModeEnabled = {
          enabled: true,
          minimumVersion: '1.0.0',
        };
        vi.mocked(
          mockInfrastructure.featureFlags.validateVersionGated,
        ).mockReturnValue(true);
        await controller.init();
        expect(controller.state.activeProvider).toBe('aggregated');
      },
    );

    it('applies a disabled flag arriving after construction, with a safe fallback for an unavailable saved venue', async () => {
      createController(
        { activeProvider: 'aggregated', defaultProvider: 'lighter' },
        true,
      );
      loadLighterProvider.mockRejectedValueOnce(
        new Error('Temporary chunk load failure'),
      );
      remoteFeatureFlags.perpsMultiProviderModeEnabled = {
        enabled: false,
        minimumVersion: '1.0.0',
      };
      // An explicit disable must not depend on version-validator availability.
      vi.mocked(
        mockInfrastructure.featureFlags.validateVersionGated,
      ).mockReturnValue(undefined);

      await controller.init();

      expect(controller.state.activeProvider).toBe('hyperliquid');
      expect(controller.state.effectiveProvider).toBe('hyperliquid');
      expect(controller.state.defaultProvider).toBe('lighter');
      expect(
        (
          await controller.placeOrder({
            symbol: 'BTC',
            isBuy: true,
            size: '1',
            orderType: 'market',
          })
        ).success,
      ).toBe(true);
    });

    it('does not mistake an unvalidated flag for an explicit disable', async () => {
      remoteFeatureFlags.perpsMultiProviderModeEnabled = {
        enabled: true,
        minimumVersion: '1.0.0',
      };
      vi.mocked(
        mockInfrastructure.featureFlags.validateVersionGated,
      ).mockReturnValue(undefined);
      createController(
        { activeProvider: 'aggregated', defaultProvider: 'lighter' },
        true,
      );

      await controller.init();

      expect(controller.state.activeProvider).toBe('aggregated');
      expect(controller.state.effectiveProvider).toBe('lighter');
    });

    it('uses a validated disabled result when the client does not meet the flag version gate', async () => {
      remoteFeatureFlags.perpsMultiProviderModeEnabled = {
        enabled: true,
        minimumVersion: '999.0.0',
      };
      vi.mocked(
        mockInfrastructure.featureFlags.validateVersionGated,
      ).mockReturnValue(false);
      createController({
        activeProvider: 'aggregated',
        defaultProvider: 'hyperliquid',
      });

      await controller.init();

      expect(controller.state.activeProvider).toBe('hyperliquid');
      expect(controller.getActiveProviderOrNull()?.protocolId).toBe(
        'hyperliquid',
      );
    });

    it.each(['hyperliquid', 'lighter'] as const)(
      'rolls back a live aggregated session to %s and lets unrouted writes wait',
      async (activeProvider) => {
        remoteFeatureFlags.perpsMultiProviderModeEnabled = {
          enabled: true,
          minimumVersion: '1.0.0',
        };
        vi.mocked(
          mockInfrastructure.featureFlags.validateVersionGated,
        ).mockReturnValue(true);
        createController({ activeProvider }, true);
        await controller.init();
        expect(controller.state.activeProvider).toBe('aggregated');
        const resumeDisconnect = createDeferred<void>();
        mockProvider.disconnect.mockImplementationOnce(() =>
          resumeDisconnect.promise.then(() => ({ success: true })),
        );
        remoteFeatureFlags.perpsMultiProviderModeEnabled = {
          enabled: false,
          minimumVersion: '1.0.0',
        };
        vi.mocked(
          mockInfrastructure.featureFlags.validateVersionGated,
        ).mockReturnValue(false);
        const onFlagsChanged = mockMessenger.subscribe.mock.calls.find(
          ([event]) => event === 'RemoteFeatureFlagController:stateChange',
        )?.[1] as (state: {
          remoteFeatureFlags: Record<string, unknown>;
        }) => void;
        onFlagsChanged({ remoteFeatureFlags });

        try {
          expect(controller.state.activeProvider).toBe(activeProvider);
          expect(controller.state.effectiveProvider).toBeNull();
          expect(controller.isCurrentlyReinitializing()).toBe(true);
          const write = controller.placeOrder({
            symbol: 'BTC',
            isBuy: true,
            size: '1',
            orderType: 'market',
          });
          resumeDisconnect.resolve();
          await controller.init();
          expect((await write).success).toBe(true);
          expect(
            mockTradingServiceInstance.placeOrder.mock.calls[0][0].provider
              .protocolId,
          ).toBe(activeProvider);
          expect(controller.state.hasExplicitProviderSelection).toBe(false);
          expect(controller.state.effectiveProvider).toBe(activeProvider);
        } finally {
          resumeDisconnect.resolve();
          await controller.init();
        }
      },
    );

    it('refuses an explicit switch back to aggregated mode while the kill switch is off', async () => {
      remoteFeatureFlags.perpsMultiProviderModeEnabled = {
        enabled: false,
        minimumVersion: '1.0.0',
      };
      createController({}, true);
      await controller.init();

      const result = await controller.switchProvider('aggregated');

      expect(result).toMatchObject({
        success: false,
        providerId: 'hyperliquid',
      });
      expect(controller.state.activeProvider).toBe('hyperliquid');
      expect(controller.getActiveProviderOrNull()?.protocolId).toBe(
        'hyperliquid',
      );
    });

    it('does not report an aggregated switch as successful if the flag is disabled during initialization', async () => {
      createController(
        {
          defaultProvider: 'lighter',
          hasExplicitDefaultProviderSelection: true,
        },
        true,
      );
      await controller.init();
      const waitStarted = createDeferred<void>();
      const resumeInitialization = createDeferred<void>();
      vi.mocked(mockWait).mockImplementationOnce(() => {
        waitStarted.resolve();
        return resumeInitialization.promise;
      });
      const switching = controller.switchProvider('aggregated');
      await waitStarted.promise;
      remoteFeatureFlags.perpsMultiProviderModeEnabled = {
        enabled: false,
        minimumVersion: '1.0.0',
      };
      const onFlagsChanged = mockMessenger.subscribe.mock.calls.find(
        ([event]) => event === 'RemoteFeatureFlagController:stateChange',
      )?.[1] as (state: {
        remoteFeatureFlags: Record<string, unknown>;
      }) => void;
      // The in-flight switch owns lifecycle reconciliation; don't start another.
      onFlagsChanged({ remoteFeatureFlags });
      resumeInitialization.resolve();

      const result = await switching;

      expect(result).toMatchObject({ success: false, providerId: 'lighter' });
      expect(controller.state.activeProvider).toBe('lighter');
      expect(controller.getActiveProviderOrNull()?.protocolId).toBe('lighter');
    });

    it('does not use an unsafe saved default as the direct rollback venue', () => {
      remoteFeatureFlags.perpsMultiProviderModeEnabled = {
        enabled: false,
        minimumVersion: '1.0.0',
      };
      createController({
        activeProvider: 'aggregated',
        defaultProvider: '__proto__' as never,
      });

      expect(controller.state.activeProvider).toBe('hyperliquid');
    });
  });

  describe('multi-provider flag arriving after construction', () => {
    it.each([false, true])(
      'infers the direct venue after an automatic default is persisted and reloaded (marker present: %s)',
      (withMarker) => {
        createController({ activeProvider: 'lighter' });
        const persisted = JSON.parse(JSON.stringify(controller.state));
        if (!withMarker) {
          delete persisted.hasExplicitDefaultProviderSelection;
        }
        expect(persisted.defaultProvider).toBe('hyperliquid');
        remoteFeatureFlags.perpsMultiProviderModeEnabled = {
          enabled: true,
          minimumVersion: '1.0.0',
        };
        vi.mocked(
          mockInfrastructure.featureFlags.validateVersionGated,
        ).mockReturnValue(true);

        createController(persisted);

        expect(controller.state.activeProvider).toBe('aggregated');
        expect(controller.state.defaultProvider).toBe('lighter');
        expect(controller.state.hasExplicitDefaultProviderSelection).toBe(
          false,
        );
      },
    );

    it('infers the direct venue when the flag arrives after reloading an automatic default', async () => {
      createController({ activeProvider: 'lighter' });
      const persisted = JSON.parse(JSON.stringify(controller.state));
      createController(persisted, true);
      remoteFeatureFlags.perpsMultiProviderModeEnabled = {
        enabled: true,
        minimumVersion: '1.0.0',
      };
      vi.mocked(
        mockInfrastructure.featureFlags.validateVersionGated,
      ).mockReturnValue(true);

      await controller.init();

      expect(controller.state.activeProvider).toBe('aggregated');
      expect(controller.state.defaultProvider).toBe('lighter');
      expect(
        (
          controller.getActiveProviderOrNull() as AggregatedPerpsProvider
        ).getWriteProviderId(),
      ).toBe('lighter');
    });

    it.each(['hyperliquid', 'lighter'] as const)(
      'preserves an explicitly saved %s default after a restart before migration',
      (defaultProvider) => {
        createController({
          activeProvider:
            defaultProvider === 'lighter' ? 'hyperliquid' : 'lighter',
        });
        controller.setDefaultProvider(defaultProvider);
        const persisted = JSON.parse(JSON.stringify(controller.state));
        remoteFeatureFlags.perpsMultiProviderModeEnabled = {
          enabled: true,
          minimumVersion: '1.0.0',
        };
        vi.mocked(
          mockInfrastructure.featureFlags.validateVersionGated,
        ).mockReturnValue(true);

        createController(persisted);

        expect(controller.state.activeProvider).toBe('aggregated');
        expect(controller.state.defaultProvider).toBe(defaultProvider);
        expect(controller.state.hasExplicitDefaultProviderSelection).toBe(true);
      },
    );

    it.each(['hyperliquid', 'lighter'] as const)(
      'preserves a %s default saved before the flag arrives and initialization',
      async (defaultProvider) => {
        remoteFeatureFlags.perpsMultiProviderModeEnabled = undefined;
        createController(
          {
            activeProvider:
              defaultProvider === 'lighter' ? 'hyperliquid' : 'lighter',
          },
          true,
        );
        expect(controller.setDefaultProvider(defaultProvider).success).toBe(
          true,
        );
        remoteFeatureFlags.perpsMultiProviderModeEnabled = {
          enabled: true,
          minimumVersion: '1.0.0',
        };
        vi.mocked(
          mockInfrastructure.featureFlags.validateVersionGated,
        ).mockReturnValue(true);

        await controller.init();

        expect(controller.state.activeProvider).toBe('aggregated');
        expect(controller.state.defaultProvider).toBe(defaultProvider);
        expect(
          (
            controller.getActiveProviderOrNull() as AggregatedPerpsProvider
          ).getWriteProviderId(),
        ).toBe(defaultProvider);
      },
    );

    it.each([false, true])(
      'checks the actual venues for an unrouted write queued across migration (Lighter enabled: %s)',
      async (withLighter) => {
        // Flag off at construction: the persisted mode stays direct.
        remoteFeatureFlags.perpsMultiProviderModeEnabled = undefined;
        createController({ activeProvider: 'hyperliquid' }, withLighter);
        expect(controller.state.activeProvider).toBe('hyperliquid');

        // The flag arrives before initialization settles.
        remoteFeatureFlags.perpsMultiProviderModeEnabled = {
          enabled: true,
          minimumVersion: '1.0.0',
        };
        vi.mocked(
          mockInfrastructure.featureFlags.validateVersionGated,
        ).mockReturnValue(true);

        const pendingInitialization = createDeferred<void>();
        vi.mocked(mockWait).mockImplementationOnce(
          () => pendingInitialization.promise,
        );

        const initPromise = controller.init();
        await Promise.resolve();
        await Promise.resolve();
        expect(controller.state.initializationState).toBe(
          InitializationState.Initializing,
        );

        // Submitted while the mode is still direct, then carried across the
        // migration the initialization performs.
        const writePromise = controller.placeOrder({
          symbol: 'BTC',
          isBuy: true,
          size: '1',
          orderType: 'market',
        });

        pendingInitialization.resolve();
        await initPromise;
        expect(controller.state.activeProvider).toBe('aggregated');

        if (withLighter) {
          await expect(writePromise).resolves.toStrictEqual({
            success: false,
            error: PERPS_ERROR_CODES.PROVIDER_ROUTE_REQUIRED,
          });
          expect(mockTradingServiceInstance.placeOrder).not.toHaveBeenCalled();
          expect(mockProvider.placeOrder).not.toHaveBeenCalled();
        } else {
          await expect(writePromise).resolves.toStrictEqual({ success: true });
          expect(mockTradingServiceInstance.placeOrder).toHaveBeenCalledTimes(
            1,
          );
        }
      },
    );

    it('refuses a withdrawal route queued across migration only after the venues are known', async () => {
      // Flag off at construction: the persisted mode stays direct.
      remoteFeatureFlags.perpsMultiProviderModeEnabled = undefined;
      createController({ activeProvider: 'hyperliquid' }, true);

      // The flag arrives before initialization settles.
      remoteFeatureFlags.perpsMultiProviderModeEnabled = {
        enabled: true,
        minimumVersion: '1.0.0',
      };
      vi.mocked(
        mockInfrastructure.featureFlags.validateVersionGated,
      ).mockReturnValue(true);

      const pendingInitialization = createDeferred<void>();
      vi.mocked(mockWait).mockImplementationOnce(
        () => pendingInitialization.promise,
      );

      const initPromise = controller.init();
      await Promise.resolve();
      await Promise.resolve();
      expect(controller.state.initializationState).toBe(
        InitializationState.Initializing,
      );

      // Issued while the mode is still direct, then resolved against the
      // aggregated provider the migration produces.
      const routePromise = controller.resolveWithdrawalRoute();

      pendingInitialization.resolve();
      await initPromise;
      expect(controller.state.activeProvider).toBe('aggregated');

      await expect(routePromise).resolves.toStrictEqual({
        status: 'route_required',
        error: PERPS_ERROR_CODES.PROVIDER_ROUTE_REQUIRED,
      });
      // The query and withdraw share the refusal policy.
      await expect(
        controller.withdraw({ amount: '10' }),
      ).resolves.toStrictEqual({
        success: false,
        error: PERPS_ERROR_CODES.PROVIDER_ROUTE_REQUIRED,
      });
      expect(mockProvider.getAccountSupport).not.toHaveBeenCalled();
    });
  });

  describe('trade configurations are keyed per provider and symbol', () => {
    it.each(['', 'unknown', '__proto__', 'constructor', null, false, 42])(
      'rejects invalid explicit routes consistently in methods and selectors (%j)',
      (invalidProvider) => {
        controller.saveTradeConfiguration('BTC', 10, 'hyperliquid');
        controller.saveOrderBookGrouping('BTC', 10, 'hyperliquid');
        controller.saveMarginMode('BTC', 'cross', 'hyperliquid');
        controller.savePendingTradeConfiguration(
          'BTC',
          { amount: '100' },
          'hyperliquid',
        );
        controller.testUpdate((state) => {
          state.tradeConfigurations.mainnet.unknown = {
            BTC: {
              leverage: 999,
              orderBookGrouping: 999,
              marginMode: 'isolated',
              pendingConfig: { amount: '999', timestamp: Date.now() },
            },
          };
        });
        // @ts-expect-error Exercise invalid arguments from JavaScript callers.
        const providerId: PerpsProviderType = invalidProvider;
        expect(
          controller.getTradeConfiguration('BTC', providerId),
        ).toBeUndefined();
        expect(
          selectTradeConfiguration(controller.state, 'BTC', providerId),
        ).toBeUndefined();
        expect(
          controller.getOrderBookGrouping('BTC', providerId),
        ).toBeUndefined();
        expect(
          selectOrderBookGrouping(controller.state, 'BTC', providerId),
        ).toBeUndefined();
        expect(controller.getMarginMode('BTC', providerId)).toBeUndefined();
        expect(
          selectMarginMode(controller.state, 'BTC', providerId),
        ).toBeUndefined();
        expect(
          controller.getPendingTradeConfiguration('BTC', providerId),
        ).toBeUndefined();
        expect(
          selectPendingTradeConfiguration(controller.state, 'BTC', providerId),
        ).toBeUndefined();

        const configurations = controller.state.tradeConfigurations;
        controller.saveTradeConfiguration('BTC', 20, providerId);
        controller.saveOrderBookGrouping('BTC', 20, providerId);
        controller.saveMarginMode('BTC', 'isolated', providerId);
        controller.savePendingTradeConfiguration(
          'BTC',
          { amount: '200' },
          providerId,
        );
        controller.clearPendingTradeConfiguration('BTC', providerId);
        expect(controller.state.tradeConfigurations).toBe(configurations);
      },
    );

    it('stores and reads leverage per provider', () => {
      controller.saveTradeConfiguration('BTC', 10);
      controller.saveTradeConfiguration('BTC', 5, 'lighter');

      expect(controller.getTradeConfiguration('BTC')).toStrictEqual({
        leverage: 10,
      });
      expect(controller.getTradeConfiguration('BTC', 'lighter')).toStrictEqual({
        leverage: 5,
      });
      expect(
        controller.state.tradeConfigurations.mainnet.hyperliquid.BTC?.leverage,
      ).toBe(10);
      expect(
        controller.state.tradeConfigurations.mainnet.lighter.BTC?.leverage,
      ).toBe(5);
    });

    it('stores and reads margin mode per provider', () => {
      controller.saveMarginMode('BTC', 'cross');
      controller.saveMarginMode('BTC', 'isolated', 'lighter');

      expect(controller.getMarginMode('BTC')).toBe('cross');
      expect(controller.getMarginMode('BTC', 'lighter')).toBe('isolated');
    });

    it('stores and reads order book grouping per provider', () => {
      controller.saveOrderBookGrouping('BTC', 10);
      controller.saveOrderBookGrouping('BTC', 1, 'lighter');

      expect(controller.getOrderBookGrouping('BTC')).toBe(10);
      expect(controller.getOrderBookGrouping('BTC', 'lighter')).toBe(1);
    });

    it('keys pending trade configuration per provider', () => {
      controller.savePendingTradeConfiguration('BTC', { amount: '100' });
      controller.savePendingTradeConfiguration(
        'BTC',
        { amount: '200' },
        'lighter',
      );

      expect(controller.getPendingTradeConfiguration('BTC')).toStrictEqual({
        amount: '100',
      });
      expect(
        controller.getPendingTradeConfiguration('BTC', 'lighter'),
      ).toStrictEqual({ amount: '200' });

      controller.clearPendingTradeConfiguration('BTC');
      expect(controller.getPendingTradeConfiguration('BTC')).toBeUndefined();
      expect(
        controller.getPendingTradeConfiguration('BTC', 'lighter'),
      ).toStrictEqual({ amount: '200' });
    });

    it('reads and writes the default provider venue in aggregated mode', () => {
      setupAggregatedMode('lighter');

      // No explicit venue: the aggregated default (lighter) is used.
      controller.saveTradeConfiguration('BTC', 5);
      controller.saveMarginMode('BTC', 'isolated');

      expect(controller.getTradeConfiguration('BTC')).toStrictEqual({
        leverage: 5,
      });
      expect(controller.getMarginMode('BTC')).toBe('isolated');
      expect(
        controller.state.tradeConfigurations.mainnet.lighter.BTC,
      ).toStrictEqual({ leverage: 5, marginMode: 'isolated' });
    });
  });

  describe('record-key hardening', () => {
    it('never writes a trade configuration under an unsafe symbol key', () => {
      controller.saveTradeConfiguration('__proto__', 10);
      controller.saveMarginMode('constructor', 'cross');
      controller.saveOrderBookGrouping('prototype', 10);
      controller.savePendingTradeConfiguration('__proto__', { amount: '100' });

      expect(
        Object.keys(controller.state.tradeConfigurations.mainnet),
      ).toStrictEqual([]);
      // Object.prototype was not polluted through any of the writes.
      expect(({} as any).leverage).toBeUndefined();
      expect(({} as any).marginMode).toBeUndefined();
      expect(({} as any).orderBookGrouping).toBeUndefined();
      expect(({} as any).pendingConfig).toBeUndefined();
    });

    it('never writes a trade configuration under an unsafe provider key', () => {
      controller.saveTradeConfiguration('BTC', 10, '__proto__' as never);
      controller.saveMarginMode('BTC', 'cross', 'constructor' as never);
      controller.savePendingTradeConfiguration(
        'BTC',
        { amount: '100' },
        '__proto__' as never,
      );

      expect(controller.state.tradeConfigurations.mainnet).toStrictEqual({});
      expect(({} as any).leverage).toBeUndefined();
      expect(({} as any).marginMode).toBeUndefined();
    });

    it('reads and clears nothing for unsafe keys', () => {
      expect(controller.getTradeConfiguration('__proto__')).toBeUndefined();
      expect(controller.getMarginMode('constructor')).toBeUndefined();
      expect(controller.getOrderBookGrouping('prototype')).toBeUndefined();
      expect(
        controller.getPendingTradeConfiguration('__proto__'),
      ).toBeUndefined();

      controller.clearPendingTradeConfiguration('__proto__');
      expect(controller.state.tradeConfigurations.mainnet).toStrictEqual({});
    });

    it('rejects a setDefaultProvider value that is not a direct venue', () => {
      const result = controller.setDefaultProvider('__proto__' as never);

      expect(result).toStrictEqual({
        success: false,
        defaultProvider: 'hyperliquid',
        error: PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE,
      });
      expect(controller.state.defaultProvider).toBe('hyperliquid');
    });

    it('migrates legacy trade configurations to hyperliquid when the persisted venue ids are unsafe', () => {
      createController({
        activeProvider: '__proto__' as never,
        defaultProvider: 'constructor' as never,
        tradeConfigurations: {
          mainnet: { BTC: { leverage: 10 } },
          testnet: {},
        },
      } as Partial<PerpsControllerState>);

      expect(controller.state.tradeConfigurations.mainnet).toStrictEqual({
        hyperliquid: { BTC: { leverage: 10 } },
      });
      // The migrated record kept a plain prototype.
      expect(({} as any).BTC).toBeUndefined();
    });
  });

  describe('state migrations', () => {
    it('migrates legacy trade configurations under the active direct provider', () => {
      createController({
        activeProvider: 'hyperliquid',
        tradeConfigurations: {
          mainnet: {
            BTC: { leverage: 10, marginMode: 'cross' },
          },
          testnet: {
            ETH: { leverage: 5 },
          },
        },
      } as Partial<PerpsControllerState>);

      expect(controller.state.tradeConfigurations).toStrictEqual({
        mainnet: {
          hyperliquid: { BTC: { leverage: 10, marginMode: 'cross' } },
        },
        testnet: {
          hyperliquid: { ETH: { leverage: 5 } },
        },
      });
    });

    it('migrates legacy trade configurations under a lighter active provider', () => {
      createController({
        activeProvider: 'lighter',
        tradeConfigurations: {
          mainnet: { BTC: { leverage: 10 } },
          testnet: {},
        },
      } as Partial<PerpsControllerState>);

      expect(controller.state.tradeConfigurations.mainnet).toStrictEqual({
        lighter: { BTC: { leverage: 10 } },
      });
    });

    it('leaves provider-keyed configurations untouched', () => {
      const tradeConfigurations = {
        mainnet: { hyperliquid: { BTC: { leverage: 10 } } },
        testnet: {},
      };
      createController({
        tradeConfigurations,
      } as Partial<PerpsControllerState>);

      expect(controller.state.tradeConfigurations).toBe(tradeConfigurations);
    });

    it('migrates a persisted direct provider to aggregated mode when the multi-provider flag is on', () => {
      remoteFeatureFlags.perpsMultiProviderModeEnabled = {
        enabled: true,
        minimumVersion: '1.0.0',
      };
      vi.mocked(
        mockInfrastructure.featureFlags.validateVersionGated,
      ).mockReturnValue(true);

      createController({
        activeProvider: 'lighter',
        tradeConfigurations: {
          mainnet: { BTC: { leverage: 10 } },
          testnet: {},
        },
      } as Partial<PerpsControllerState>);

      expect(controller.state.activeProvider).toBe('aggregated');
      expect(controller.state.defaultProvider).toBe('lighter');
      // Trade configurations moved under the venue that became the default.
      expect(controller.state.tradeConfigurations.mainnet).toStrictEqual({
        lighter: { BTC: { leverage: 10 } },
      });
    });

    it.each(['hyperliquid', 'lighter'] as const)(
      'preserves an existing saved %s default during migration',
      (defaultProvider) => {
        remoteFeatureFlags.perpsMultiProviderModeEnabled = {
          enabled: true,
          minimumVersion: '1.0.0',
        };
        vi.mocked(
          mockInfrastructure.featureFlags.validateVersionGated,
        ).mockReturnValue(true);
        createController({
          activeProvider:
            defaultProvider === 'lighter' ? 'hyperliquid' : 'lighter',
          defaultProvider,
          hasExplicitDefaultProviderSelection: true,
        });

        expect(controller.state.activeProvider).toBe('aggregated');
        expect(controller.state.defaultProvider).toBe(defaultProvider);
      },
    );

    it('keeps a persisted direct provider when the multi-provider flag is off', () => {
      remoteFeatureFlags.perpsMultiProviderModeEnabled = undefined;

      createController({
        activeProvider: 'lighter',
      } as Partial<PerpsControllerState>);

      expect(controller.state.activeProvider).toBe('lighter');
      expect(controller.state.defaultProvider).toBe('hyperliquid');
    });

    it('is a no-op when already in aggregated mode', () => {
      remoteFeatureFlags.perpsMultiProviderModeEnabled = {
        enabled: true,
        minimumVersion: '1.0.0',
      };
      vi.mocked(
        mockInfrastructure.featureFlags.validateVersionGated,
      ).mockReturnValue(true);

      createController({
        activeProvider: 'aggregated',
        defaultProvider: 'lighter',
      } as Partial<PerpsControllerState>);

      expect(controller.state.activeProvider).toBe('aggregated');
      expect(controller.state.defaultProvider).toBe('lighter');
    });
  });
});
