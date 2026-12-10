/* eslint-disable */
/**
 * PerpsController Tests
 * Clean, focused test suite for PerpsController
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock, Mocked, MockedClass } from 'vitest';

import { createMockHyperLiquidProvider } from '../helpers/providerMocks.js';
import {
  createDeferred,
  createKeyringlessMessenger,
  createMockEvmAccount,
  createMockInfrastructure,
  createMockMessenger,
} from '../helpers/serviceMocks.js';

vi.mock('@nktkas/hyperliquid', () => ({}));

import { CandlePeriod } from '../../src/constants/chartConfig.js';
import {
  PERPS_EVENT_PROPERTY,
  PERPS_EVENT_VALUE,
} from '../../src/constants/eventNames.js';
import {
  PerpsController,
  getDefaultPerpsControllerState,
  InitializationState,
} from '../../src/PerpsController.js';
import type { PerpsControllerState } from '../../src/PerpsController.js';
import { PERPS_ERROR_CODES } from '../../src/perpsErrorCodes.js';
import { AggregatedPerpsProvider } from '../../src/providers/AggregatedPerpsProvider.js';
import { HyperLiquidProvider } from '../../src/providers/HyperLiquidProvider.js';
import * as lighterNotificationEnrollmentServiceModule from '../../src/services/LighterNotificationEnrollmentService.js';
import { RewardsIntegrationService } from '../../src/services/RewardsIntegrationService.js';
import type {
  OrderParams,
  GetAvailableDexsParams,
  GetScalePriceLadderParams,
  MarketInfo,
  PerpsProvider,
  PerpsPlatformDependencies,
  PerpsProviderType,
} from '../../src/types/index.js';
import {
  PerpsAnalyticsEvent,
  PerpsTraceNames,
  PerpsTraceOperations,
} from '../../src/types/index.js';
import { STRATEGY_ORDER_TYPES } from '../../src/utils/orderTypes.js';

vi.mock('../../src/providers/HyperLiquidProvider');

// Mock transaction controller utility
const mockAddTransaction = vi.fn();
vi.mock('../../../util/transaction-controller', () => ({
  addTransaction: (...args: unknown[]) => mockAddTransaction(...args),
}));

// Mock wait utility to speed up retry tests
vi.mock('../../src/utils/wait', () => ({
  wait: vi.fn().mockResolvedValue(undefined),
}));

import * as accountServiceModule from '../../src/services/AccountService.js';
import * as dataLakeServiceModule from '../../src/services/DataLakeService.js';
import * as depositServiceModule from '../../src/services/DepositService.js';
import * as eligibilityServiceModule from '../../src/services/EligibilityService.js';
import * as featureFlagConfigurationServiceModule from '../../src/services/FeatureFlagConfigurationService.js';
import * as marketDataServiceModule from '../../src/services/MarketDataService.js';
import * as tradingServiceModule from '../../src/services/TradingService.js';
import { wait as mockWait } from '../../src/utils/wait';

// Mock stream manager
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

// Mock EligibilityService as a class with instance methods
const mockEligibilityServiceInstance = {
  checkEligibility: vi.fn().mockResolvedValue(true),
};
vi.mock('../../src/services/EligibilityService', () => ({
  EligibilityService: vi.fn().mockImplementation(function () {
    return mockEligibilityServiceInstance;
  }),
}));

// Mock DepositService as a class with instance methods
const mockDepositServiceInstance = {
  prepareTransaction: vi.fn(),
};
vi.mock('../../src/services/DepositService', () => ({
  DepositService: vi.fn().mockImplementation(function () {
    return mockDepositServiceInstance;
  }),
}));

// Mock MarketDataService as a class with instance methods
const mockMarketDataServiceInstance = {
  getPositions: vi.fn(),
  getAccountState: vi.fn(),
  getMarkets: vi.fn(),
  getWithdrawalRoutes: vi.fn().mockReturnValue([]),
  validateClosePosition: vi.fn().mockResolvedValue({ isValid: true }),
  validateOrder: vi.fn(),
  calculateMaintenanceMargin: vi.fn().mockResolvedValue(0),
  calculateLiquidationPrice: vi.fn(),
  getMaxLeverage: vi.fn(),
  calculateFees: vi.fn().mockResolvedValue({ totalFee: 0 }),
  previewPositionModify: vi.fn(),
  getAvailableDexs: vi.fn().mockResolvedValue([]),
  fetchHistoricalCandles: vi.fn(),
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

// Mock TradingService as a class with instance methods
const mockTradingServiceInstance = {
  placeOrder: vi.fn(),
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

// Mock AccountService as a class with instance methods
const mockAccountServiceInstance = {
  withdraw: vi.fn(),
  validateWithdrawal: vi.fn(),
};
vi.mock('../../src/services/AccountService', () => ({
  AccountService: vi.fn().mockImplementation(function () {
    return mockAccountServiceInstance;
  }),
}));

// Mock DataLakeService as a class with instance methods
const mockDataLakeServiceInstance = {
  reportOrder: vi.fn(),
};
vi.mock('../../src/services/DataLakeService', () => ({
  DataLakeService: vi.fn().mockImplementation(function () {
    return mockDataLakeServiceInstance;
  }),
}));

// Mock LighterNotificationEnrollmentService as a class with instance methods
const mockLighterNotificationEnrollmentServiceInstance = {
  enroll: vi.fn(),
};
vi.mock('../../src/services/LighterNotificationEnrollmentService', () => ({
  LighterNotificationEnrollmentService: vi.fn().mockImplementation(function () {
    return mockLighterNotificationEnrollmentServiceInstance;
  }),
}));

// Mock FeatureFlagConfigurationService as a class with instance methods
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

    // Also call refreshHip3Config if available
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

    // Call refreshEligibility callback if available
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

/**
 * Testable version of PerpsController that exposes protected methods for testing.
 * This follows the pattern used in RewardsController.test.ts
 */
class TestablePerpsController extends PerpsController {
  /**
   * Test-only method to update state directly.
   * Exposed for scenarios where state needs to be manipulated
   * outside the normal public API (e.g., testing error conditions).
   * @param callback
   */
  public testUpdate(callback: (state: PerpsControllerState) => void) {
    this.update(callback);
  }

  /**
   * Test-only method to mark controller as initialized.
   * Common test scenario that requires internal state changes.
   */
  public testMarkInitialized() {
    this.isInitialized = true;
    this.update((state) => {
      state.initializationState = InitializationState.Initialized;
    });
  }

  /**
   * Test-only method to set the providers map with complete providers.
   * Used in most tests to inject mock providers.
   * Also sets activeProviderInstance to the first provider (default provider).
   * @param providers
   */
  public testSetProviders(providers: Map<PerpsProviderType, PerpsProvider>) {
    this.providers = providers;
    // Set activeProviderInstance to the first provider (typically 'hyperliquid')
    const firstProvider = providers.values().next().value;
    if (firstProvider) {
      this.activeProviderInstance = firstProvider;
    }
  }

  /**
   * Set a routed provider independently from the direct-provider registry.
   *
   * @param provider - Active direct or routed provider.
   */
  public testSetActiveProvider(provider: PerpsProvider) {
    this.activeProviderInstance = provider;
  }

  /**
   * Test-only method to set the providers map with partial providers.
   * Used explicitly in tests that verify error handling with incomplete providers.
   * Type cast is intentional and necessary for testing graceful degradation.
   * @param providers
   */
  public testSetPartialProviders(
    providers: Map<PerpsProviderType, Partial<PerpsProvider>>,
  ) {
    this.providers = providers as Map<PerpsProviderType, PerpsProvider>;
  }

  /**
   * Test-only method to get the providers map.
   * Used to verify provider state in tests.
   */
  public testGetProviders(): Map<PerpsProviderType, PerpsProvider> {
    return this.providers;
  }

  /**
   * Test-only method to set initialization state.
   * Allows tests to simulate both initialized and uninitialized states.
   * @param value
   */
  public testSetInitialized(value: boolean) {
    this.isInitialized = value;
  }

  /**
   * Test-only method to get initialization state.
   * Used to verify initialization status in tests.
   */
  public testGetInitialized(): boolean {
    return this.isInitialized;
  }

  /**
   * Test-only method to get blocked region list.
   * Used to verify geo-blocking configuration in tests.
   */
  public testGetBlockedRegionList(): { source: string; list: string[] } {
    return this.blockedRegionList;
  }

  /**
   * Test-only method to set blocked region list.
   * Used to test priority logic (remote vs fallback).
   * @param list
   * @param source
   */
  public testSetBlockedRegionList(
    list: string[],
    source: 'remote' | 'fallback',
  ) {
    this.setBlockedRegionList(list, source);
  }

  /**
   * Test accessor for protected method refreshEligibilityOnFeatureFlagChange.
   * Wrapper is necessary because protected methods can't be called from test code.
   * @param remoteFlags
   */
  public testRefreshEligibilityOnFeatureFlagChange(remoteFlags: any) {
    this.refreshEligibilityOnFeatureFlagChange(remoteFlags);
  }

  /**
   * Test accessor for protected method reportOrderToDataLake.
   * Wrapper is necessary because protected methods can't be called from test code.
   * @param data
   * @param provider
   */
  public testReportOrderToDataLake(
    data: any,
    provider: PerpsProvider,
    ownership?: { isTestnet: boolean; userAddress?: string },
  ): Promise<any> {
    return this.reportOrderToDataLake(data, provider, ownership);
  }

  public testMessenger(): PerpsController['messenger'] {
    return this.messenger;
  }

  public testHasStandaloneProvider(): boolean {
    return this.hasStandaloneProvider();
  }
}

describe('PerpsController', () => {
  let controller: TestablePerpsController;
  let mockProvider: Mocked<HyperLiquidProvider>;
  let mockInfrastructure: Mocked<PerpsPlatformDependencies>;

  // Helper to mark controller as initialized for tests
  const markControllerAsInitialized = () => {
    controller.testMarkInitialized();
  };

  beforeEach(() => {
    vi.clearAllMocks();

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
      (
        lighterNotificationEnrollmentServiceModule as unknown as Record<
          string,
          Mock
        >
      ).LighterNotificationEnrollmentService as Mock
    ).mockImplementation(function () {
      return mockLighterNotificationEnrollmentServiceInstance;
    });
    (
      (featureFlagConfigurationServiceModule as unknown as Record<string, Mock>)
        .FeatureFlagConfigurationService as Mock
    ).mockImplementation(function () {
      return mockFeatureFlagConfigurationServiceInstance;
    });

    mockEligibilityServiceInstance.checkEligibility.mockResolvedValue(true);
    mockMarketDataServiceInstance.getPositions.mockResolvedValue([]);
    mockMarketDataServiceInstance.getAccountState.mockResolvedValue({
      spendableBalance: '10000',
      withdrawableBalance: '10000',
      totalBalance: '10000',
      marginUsed: '0',
      unrealizedPnl: '0',
      returnOnEquity: '0',
    });
    mockMarketDataServiceInstance.getMarkets.mockResolvedValue([]);
    mockMarketDataServiceInstance.getWithdrawalRoutes.mockReturnValue([]);
    mockMarketDataServiceInstance.validateClosePosition.mockResolvedValue({
      isValid: true,
    });
    mockMarketDataServiceInstance.calculateMaintenanceMargin.mockResolvedValue(
      0,
    );
    mockMarketDataServiceInstance.calculateFees.mockResolvedValue({
      totalFee: 0,
    });
    mockMarketDataServiceInstance.getAvailableDexs.mockResolvedValue([]);

    mockFeatureFlagConfigurationServiceInstance.refreshEligibility.mockImplementation(
      (options: any) => {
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
          if (!currentList || currentList.source !== 'remote') {
            options.context.setBlockedRegionList(
              remoteBlockedRegions,
              'remote',
            );
          }
        }

        if (options.context.refreshEligibility) {
          options.context.refreshEligibility().catch(() => {
            // Ignore errors in mock
          });
        }

        if (remoteFlags) {
          mockFeatureFlagConfigurationServiceInstance.refreshHip3Config(
            options,
          );
        }
      },
    );
    mockFeatureFlagConfigurationServiceInstance.setBlockedRegions.mockImplementation(
      (options: any) => {
        const { list, source, context } = options;
        if (context.setBlockedRegionList && context.getBlockedRegionList) {
          const currentList = context.getBlockedRegionList();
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
      },
    );
    mockFeatureFlagConfigurationServiceInstance.refreshHip3Config.mockImplementation(
      () => undefined,
    );

    // Create a fresh mock provider for each test
    mockProvider = createMockHyperLiquidProvider();

    // Add default mock return values for all provider methods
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
    mockProvider.getFunding.mockResolvedValue([]);
    mockProvider.getOrderFills.mockResolvedValue([]);
    mockProvider.getOrders.mockResolvedValue([]);
    mockProvider.calculateLiquidationPrice.mockResolvedValue('0');
    mockProvider.getMaxLeverage.mockResolvedValue(50);
    mockProvider.calculateMaintenanceMargin.mockResolvedValue(0);
    mockProvider.calculateFees.mockResolvedValue({ feeAmount: 0 });
    mockProvider.getBlockExplorerUrl.mockReturnValue(
      'https://explorer.example.com',
    );
    mockProvider.getWithdrawalRoutes.mockReturnValue([]);

    (
      HyperLiquidProvider as MockedClass<typeof HyperLiquidProvider>
    ).mockImplementation(function () {
      return mockProvider;
    });

    const mockCall = vi.fn().mockImplementation((action: string) => {
      if (action === 'RemoteFeatureFlagController:getState') {
        return {
          remoteFeatureFlags: {
            perpsPerpTradingGeoBlockedCountriesV2: {
              blockedRegions: [],
            },
          },
        };
      }
      if (
        action === 'AccountTreeController:getAccountsFromSelectedAccountGroup'
      ) {
        return [
          {
            address: '0x1234567890123456789012345678901234567890',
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

    mockInfrastructure = createMockInfrastructure();
    controller = new TestablePerpsController({
      messenger: createMockMessenger({ call: mockCall }),
      state: getDefaultPerpsControllerState(),
      infrastructure: mockInfrastructure,
    });
  });

  afterEach(() => {
    // Clear only provider mocks, not Engine.context mocks
    // This prevents breaking Engine.context.RewardsController/NetworkController references
    if (mockProvider) {
      Object.values(mockProvider).forEach((value) => {
        if (
          typeof value === 'function' &&
          value !== null &&
          'mockClear' in value
        ) {
          (value as Mock).mockClear();
        }
      });
    }
    (mockInfrastructure.metrics.trackPerpsEvent as Mock).mockClear();
    (mockInfrastructure.logger.error as Mock).mockClear();
    (mockInfrastructure.debugLogger.log as Mock).mockClear();
  });

  describe('account support', () => {
    it('returns the active provider account support result', async () => {
      const accountSupport = {
        isSupported: false,
        reason: 'multi_sig_account',
      } as const;
      mockProvider.getAccountSupport.mockResolvedValue(accountSupport);
      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));

      const result = await controller.getAccountSupport();

      expect(result).toEqual(accountSupport);
      expect(mockProvider.getAccountSupport).toHaveBeenCalledWith(undefined);
    });

    it('exposes account support through the public messenger action', async () => {
      const host = createKeyringlessMessenger();
      host.rootMessenger.registerActionHandler(
        'RemoteFeatureFlagController:getState',
        () => ({ remoteFeatureFlags: {}, cacheTimestamp: 0 }),
      );
      host.rootMessenger.delegate({
        actions: ['RemoteFeatureFlagController:getState'],
        events: [
          'RemoteFeatureFlagController:stateChange',
          'AccountsController:selectedAccountChange',
          'AccountTreeController:selectedAccountGroupChange',
        ],
        messenger: host.messenger,
      });
      const messengerController = new TestablePerpsController({
        messenger: host.messenger,
        state: getDefaultPerpsControllerState(),
        infrastructure: createMockInfrastructure(),
        deferEligibilityCheck: true,
      });
      const accountSupport = {
        isSupported: false,
        reason: 'multi_sig_account',
      } as const;
      mockProvider.getAccountSupport.mockResolvedValue(accountSupport);
      await messengerController.init();
      messengerController.testSetProviders(
        new Map([['hyperliquid', mockProvider]]),
      );

      const result = await host.messenger.call(
        'PerpsController:getAccountSupport',
        { providerId: 'hyperliquid' },
      );

      expect(result).toStrictEqual(accountSupport);
      expect(mockProvider.getAccountSupport).toHaveBeenCalledWith({
        providerId: 'hyperliquid',
      });
    });

    it('treats providers without an account support hook as supported', async () => {
      const {
        getAccountSupport: _getAccountSupport,
        ...providerWithoutAccountSupport
      } = mockProvider;
      markControllerAsInitialized();
      controller.testSetProviders(
        new Map([['hyperliquid', providerWithoutAccountSupport]]),
      );

      const result = await controller.getAccountSupport();

      expect(result).toEqual({ isSupported: true });
    });
  });

  describe('submitLighterTransfer', () => {
    const TRANSFER = {
      accountIndex: 28,
      eoa: '0x8D7f03FdE1A626223364E592740a233b72395235',
      toAccountIndex: 723071,
      assetIndex: 3,
      fromRouteType: 0,
      toRouteType: 0,
      amount: 1000000,
      usdcFee: 3000000,
      memo: `0x${'ab'.repeat(32)}`,
    };

    const createLighterProvider = (): PerpsProvider & {
      submitTransfer: Mock;
    } =>
      ({
        ...createMockHyperLiquidProvider(),
        protocolId: 'lighter',
        submitTransfer: vi.fn().mockResolvedValue({ success: true }),
      }) as unknown as PerpsProvider & { submitTransfer: Mock };

    it('sends the transfer through the registered Lighter provider while another provider is active', async () => {
      const lighterProvider = createLighterProvider();
      markControllerAsInitialized();
      controller.testSetProviders(
        new Map<PerpsProviderType, PerpsProvider>([
          ['hyperliquid', mockProvider],
          ['lighter', lighterProvider],
        ]),
      );

      await expect(
        controller.submitLighterTransfer(TRANSFER),
      ).resolves.toStrictEqual({ success: true });

      expect(lighterProvider.submitTransfer).toHaveBeenCalledExactlyOnceWith(
        TRANSFER,
      );
    });

    it('sends the transfer through the active provider when it is Lighter and unregistered', async () => {
      const lighterProvider = createLighterProvider();
      markControllerAsInitialized();
      controller.testSetProviders(new Map());
      controller.testSetActiveProvider(lighterProvider);

      await controller.submitLighterTransfer(TRANSFER);

      expect(lighterProvider.submitTransfer).toHaveBeenCalledExactlyOnceWith(
        TRANSFER,
      );
    });

    it('exposes the transfer through the public messenger action', async () => {
      const host = createKeyringlessMessenger();
      host.rootMessenger.registerActionHandler(
        'RemoteFeatureFlagController:getState',
        () => ({ remoteFeatureFlags: {}, cacheTimestamp: 0 }),
      );
      host.rootMessenger.delegate({
        actions: ['RemoteFeatureFlagController:getState'],
        events: [
          'RemoteFeatureFlagController:stateChange',
          'AccountsController:selectedAccountChange',
          'AccountTreeController:selectedAccountGroupChange',
        ],
        messenger: host.messenger,
      });
      const messengerController = new TestablePerpsController({
        messenger: host.messenger,
        state: getDefaultPerpsControllerState(),
        infrastructure: createMockInfrastructure(),
        deferEligibilityCheck: true,
      });
      const lighterProvider = createLighterProvider();
      await messengerController.init();
      messengerController.testSetProviders(
        new Map<PerpsProviderType, PerpsProvider>([
          ['hyperliquid', mockProvider],
          ['lighter', lighterProvider],
        ]),
      );

      const result = await host.messenger.call(
        'PerpsController:submitLighterTransfer',
        TRANSFER,
      );

      expect(result).toStrictEqual({ success: true });
      expect(lighterProvider.submitTransfer).toHaveBeenCalledExactlyOnceWith(
        TRANSFER,
      );
    });

    it('throws when no provider can send Lighter transfers', async () => {
      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));

      await expect(controller.submitLighterTransfer(TRANSFER)).rejects.toThrow(
        PERPS_ERROR_CODES.PROVIDER_NOT_FOUND,
      );
    });

    it('never sends the transfer through a non-Lighter provider that has submitTransfer', async () => {
      const otherProvider = {
        ...createMockHyperLiquidProvider(),
        submitTransfer: vi.fn().mockResolvedValue({ success: true }),
      } as unknown as PerpsProvider & { submitTransfer: Mock };
      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', otherProvider]]));
      controller.testSetActiveProvider(otherProvider);

      await expect(controller.submitLighterTransfer(TRANSFER)).rejects.toThrow(
        PERPS_ERROR_CODES.PROVIDER_NOT_FOUND,
      );
      expect(otherProvider.submitTransfer).not.toHaveBeenCalled();
    });
  });

  describe('withdrawal route resolution', () => {
    beforeEach(() => {
      mockAccountServiceInstance.withdraw.mockImplementation(
        ({ provider, params }) => provider.withdraw(params),
      );
    });

    const createLighterProvider = (): PerpsProvider =>
      ({
        ...createMockHyperLiquidProvider(),
        protocolId: 'lighter',
      }) as unknown as PerpsProvider;

    const setDirectMode = (providerId: PerpsProviderType): PerpsProvider => {
      const provider =
        providerId === 'hyperliquid' ? mockProvider : createLighterProvider();
      markControllerAsInitialized();
      controller.testSetProviders(new Map([[providerId, provider]]));
      controller.testUpdate((state) => {
        state.activeProvider = providerId;
        state.effectiveProvider = providerId;
      });
      return provider;
    };

    const setAggregatedMode = (
      defaultProvider: PerpsProviderType,
      providers = new Map<PerpsProviderType, PerpsProvider>([
        ['hyperliquid', mockProvider],
        ['lighter', createLighterProvider()],
      ]),
    ): AggregatedPerpsProvider => {
      const aggregatedProvider = new AggregatedPerpsProvider({
        providers,
        defaultProvider,
        infrastructure: mockInfrastructure as never,
      });
      markControllerAsInitialized();
      controller.testUpdate((state) => {
        state.activeProvider = 'aggregated';
        state.defaultProvider = defaultProvider;
        state.effectiveProvider = defaultProvider;
      });
      controller.testSetProviders(providers);
      controller.testSetActiveProvider(aggregatedProvider);
      return aggregatedProvider;
    };

    it('resolves the direct hyperliquid venue and delegates withdrawal to that provider', async () => {
      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));

      await expect(controller.resolveWithdrawalRoute()).resolves.toStrictEqual({
        status: 'resolved',
        providerId: 'hyperliquid',
      });

      mockAccountServiceInstance.withdraw.mockResolvedValue({ success: true });
      await controller.withdraw({ amount: '10' });
      expect(
        mockAccountServiceInstance.withdraw.mock.calls[0][0].provider,
      ).toBe(mockProvider);
    });

    it('resolves the direct lighter venue and delegates withdrawal to that provider', async () => {
      const lighterProvider = createLighterProvider();
      markControllerAsInitialized();
      controller.testSetProviders(new Map([['lighter', lighterProvider]]));
      controller.testUpdate((state) => {
        state.activeProvider = 'lighter';
      });

      await expect(controller.resolveWithdrawalRoute()).resolves.toStrictEqual({
        status: 'resolved',
        providerId: 'lighter',
      });

      mockAccountServiceInstance.withdraw.mockResolvedValue({ success: true });
      await controller.withdraw({ amount: '10' });
      expect(
        mockAccountServiceInstance.withdraw.mock.calls[0][0].provider,
      ).toBe(lighterProvider);
    });

    it('uses the direct protocol identity when the provider is not in the registry', async () => {
      const provider = setDirectMode('lighter');
      controller.testSetProviders(new Map());
      vi.mocked(provider.withdraw).mockResolvedValue({ success: true });

      await expect(controller.resolveWithdrawalRoute()).resolves.toStrictEqual({
        status: 'resolved',
        providerId: 'lighter',
      });
      await expect(
        controller.withdraw({ amount: '10' }),
      ).resolves.toStrictEqual({
        success: true,
      });
      expect(provider.withdraw).toHaveBeenCalledExactlyOnceWith({
        amount: '10',
      });
    });

    it('rejects an unregistered direct provider whose protocol is not a venue', async () => {
      const provider = setDirectMode('lighter');
      Object.defineProperty(provider, 'protocolId', { value: 'unknown' });
      controller.testSetProviders(new Map());

      await expect(controller.resolveWithdrawalRoute()).rejects.toThrow(
        PERPS_ERROR_CODES.PROVIDER_NOT_FOUND,
      );
    });

    it.each(['hyperliquid', 'lighter'] as const)(
      'accepts an explicit matching route in direct %s mode',
      async (providerId) => {
        const provider = setDirectMode(providerId);
        const params = { amount: '10', providerId };
        mockAccountServiceInstance.withdraw.mockResolvedValue({
          success: true,
        });

        await expect(
          controller.resolveWithdrawalRoute({ providerId }),
        ).resolves.toStrictEqual({ status: 'resolved', providerId });
        await expect(controller.withdraw(params)).resolves.toStrictEqual({
          success: true,
        });
        expect(
          mockAccountServiceInstance.withdraw,
        ).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ provider, params }),
        );
      },
    );

    it.each(['hyperliquid', 'lighter'] as const)(
      'rejects a conflicting explicit route before withdrawal side effects in direct %s mode',
      async (providerId) => {
        setDirectMode(providerId);
        const conflictingProviderId =
          providerId === 'hyperliquid' ? 'lighter' : 'hyperliquid';
        const stateBefore = controller.state;

        await expect(
          controller.resolveWithdrawalRoute({
            providerId: conflictingProviderId,
          }),
        ).rejects.toThrow(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND);
        await expect(
          controller.withdraw({
            amount: '10',
            providerId: conflictingProviderId,
          }),
        ).rejects.toThrow(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND);
        expect(mockAccountServiceInstance.withdraw).not.toHaveBeenCalled();
        expect(controller.state).toBe(stateBefore);
      },
    );

    it.each(['hyperliquid', 'lighter'] as const)(
      'rejects an unknown explicit route before withdrawal side effects in direct %s mode',
      async (providerId) => {
        setDirectMode(providerId);
        const unknownProviderId = 'unknown' as never;
        const stateBefore = controller.state;

        await expect(
          controller.resolveWithdrawalRoute({ providerId: unknownProviderId }),
        ).rejects.toThrow(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND);
        await expect(
          controller.withdraw({ amount: '10', providerId: unknownProviderId }),
        ).rejects.toThrow(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND);
        expect(mockAccountServiceInstance.withdraw).not.toHaveBeenCalled();
        expect(controller.state).toBe(stateBefore);
      },
    );

    it.each(['hyperliquid', 'lighter'] as const)(
      'refuses a withdrawal checked for %s if direct mode changes to the other venue before submission',
      async (providerId) => {
        setAggregatedMode('hyperliquid');
        await expect(
          controller.resolveWithdrawalRoute({ providerId }),
        ).resolves.toStrictEqual({ status: 'resolved', providerId });

        setDirectMode(providerId === 'hyperliquid' ? 'lighter' : 'hyperliquid');
        const stateBefore = controller.state;

        await expect(
          controller.withdraw({ amount: '10', providerId }),
        ).rejects.toThrow(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND);
        expect(mockAccountServiceInstance.withdraw).not.toHaveBeenCalled();
        expect(controller.state).toBe(stateBefore);
      },
    );

    it.each(['hyperliquid', 'lighter'] as const)(
      'resolves the sole aggregated %s venue and delegates withdrawal through the wrapper',
      async (providerId) => {
        const provider =
          providerId === 'hyperliquid' ? mockProvider : createLighterProvider();
        const aggregatedProvider = setAggregatedMode(
          providerId,
          new Map([[providerId, provider]]),
        );
        const params = { amount: '10' };
        vi.mocked(provider.withdraw).mockResolvedValue({ success: true });

        await expect(
          controller.resolveWithdrawalRoute(),
        ).resolves.toStrictEqual({
          status: 'resolved',
          providerId,
        });
        await expect(controller.withdraw(params)).resolves.toStrictEqual({
          success: true,
        });
        expect(
          mockAccountServiceInstance.withdraw,
        ).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ provider: aggregatedProvider, params }),
        );
        expect(provider.withdraw).toHaveBeenCalledExactlyOnceWith(params);
      },
    );

    it('reports route-required for an unrouted withdrawal while both venues are registered, and withdraw refuses the same way', async () => {
      setAggregatedMode('hyperliquid');

      await expect(controller.resolveWithdrawalRoute()).resolves.toStrictEqual({
        status: 'route_required',
        error: PERPS_ERROR_CODES.PROVIDER_ROUTE_REQUIRED,
      });
      await expect(
        controller.withdraw({ amount: '10' }),
      ).resolves.toStrictEqual({
        success: false,
        error: PERPS_ERROR_CODES.PROVIDER_ROUTE_REQUIRED,
      });
      expect(mockProvider.getAccountSupport).not.toHaveBeenCalled();
      expect(mockAccountServiceInstance.withdraw).not.toHaveBeenCalled();
    });

    it.each(['hyperliquid', 'lighter'] as const)(
      'resolves an explicit %s venue and withdraws there rather than the aggregated default',
      async (providerId) => {
        const lighterProvider = createLighterProvider();
        const providers = new Map<PerpsProviderType, PerpsProvider>([
          ['hyperliquid', mockProvider],
          ['lighter', lighterProvider],
        ]);
        setAggregatedMode(
          providerId === 'hyperliquid' ? 'lighter' : 'hyperliquid',
          providers,
        );
        const provider = providers.get(providerId)!;
        const otherProvider = providers.get(
          providerId === 'hyperliquid' ? 'lighter' : 'hyperliquid',
        )!;
        const params = { amount: '10', providerId };
        vi.mocked(provider.withdraw).mockResolvedValue({ success: true });

        await expect(
          controller.resolveWithdrawalRoute({ providerId }),
        ).resolves.toStrictEqual({ status: 'resolved', providerId });
        await expect(controller.withdraw(params)).resolves.toStrictEqual({
          success: true,
        });
        expect(provider.withdraw).toHaveBeenCalledExactlyOnceWith(params);
        expect(otherProvider.withdraw).not.toHaveBeenCalled();
      },
    );

    it('keeps no-argument account support on the saved default even when withdrawal requires a route', async () => {
      const lighterProvider = createLighterProvider();
      const accountSupport = { isSupported: true } as const;
      vi.mocked(lighterProvider.getAccountSupport!).mockResolvedValue(
        accountSupport,
      );
      setAggregatedMode(
        'lighter',
        new Map<PerpsProviderType, PerpsProvider>([
          ['hyperliquid', mockProvider],
          ['lighter', lighterProvider],
        ]),
      );

      await expect(controller.resolveWithdrawalRoute()).resolves.toStrictEqual({
        status: 'route_required',
        error: PERPS_ERROR_CODES.PROVIDER_ROUTE_REQUIRED,
      });
      await expect(
        controller.withdraw({ amount: '10' }),
      ).resolves.toStrictEqual({
        success: false,
        error: PERPS_ERROR_CODES.PROVIDER_ROUTE_REQUIRED,
      });
      await expect(controller.getAccountSupport()).resolves.toStrictEqual(
        accountSupport,
      );
      expect(lighterProvider.getAccountSupport).toHaveBeenCalledExactlyOnceWith(
        undefined,
      );
      expect(mockProvider.getAccountSupport).not.toHaveBeenCalled();
    });

    it('rejects an unknown explicit venue in aggregated mode without signing', async () => {
      const { AccountService } = await vi.importActual<
        typeof accountServiceModule
      >('../../src/services/AccountService.js');
      const accountService = new AccountService(
        mockInfrastructure,
        createMockMessenger(),
      );
      mockAccountServiceInstance.withdraw.mockImplementation((options) =>
        accountService.withdraw(options),
      );
      setAggregatedMode('hyperliquid');
      const providerId = 'unknown' as never;

      await expect(
        controller.resolveWithdrawalRoute({ providerId }),
      ).rejects.toThrow(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND);
      // Unlike a direct-mode conflict, this error is caught by AccountService
      // and returned as a failed withdrawal; retain that existing contract.
      await expect(
        controller.withdraw({ amount: '10', providerId }),
      ).resolves.toStrictEqual({
        success: false,
        error: PERPS_ERROR_CODES.PROVIDER_NOT_FOUND,
      });
      expect(mockProvider.withdraw).not.toHaveBeenCalled();
    });
  });

  describe('validation methods', () => {
    it('validates close position', async () => {
      const closeParams = {
        symbol: 'BTC',
        orderType: 'market' as const,
        size: '0.5',
      };

      const mockValidationResult = {
        isValid: true,
        errors: [],
      };

      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));
      vi.spyOn(
        mockMarketDataServiceInstance,
        'validateClosePosition',
      ).mockResolvedValue(mockValidationResult);

      const result = await controller.validateClosePosition(closeParams);

      expect(result).toEqual(mockValidationResult);
      expect(
        mockMarketDataServiceInstance.validateClosePosition,
      ).toHaveBeenCalledWith({
        provider: mockProvider,
        params: closeParams,
        context: expect.any(Object),
      });
    });

    it('validates withdrawal', async () => {
      const withdrawParams = {
        amount: '100',
        destination:
          '0x1234567890123456789012345678901234567890' as `0x${string}`,
      };

      const mockValidationResult = {
        isValid: true,
        errors: [],
      };

      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));
      vi.spyOn(
        mockAccountServiceInstance,
        'validateWithdrawal',
      ).mockResolvedValue(mockValidationResult);

      const result = await controller.validateWithdrawal(withdrawParams);

      expect(result).toEqual(mockValidationResult);
      expect(
        mockAccountServiceInstance.validateWithdrawal,
      ).toHaveBeenCalledWith({
        provider: mockProvider,
        params: withdrawParams,
      });
    });
  });

  describe('position management', () => {
    it('updates position TP/SL', async () => {
      const updateParams = {
        symbol: 'BTC',
        takeProfitPrice: '55000',
        stopLossPrice: '45000',
      };

      const mockUpdateResult = {
        success: true,
        positionId: 'pos-123',
      };

      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));
      vi.spyOn(
        mockTradingServiceInstance,
        'updatePositionTPSL',
      ).mockResolvedValue(mockUpdateResult);

      const result = await controller.updatePositionTPSL(updateParams);

      expect(result).toEqual(mockUpdateResult);
      expect(
        mockTradingServiceInstance.updatePositionTPSL,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          provider: mockProvider,
          params: updateParams,
          context: expect.any(Object),
        }),
      );
    });

    it('replaces one position TP/SL leg through the trading service', async () => {
      const params = {
        symbol: 'BTC',
        leg: 'sl' as const,
        triggerPrice: '45000',
        limitPrice: '44900',
      };
      const replaceResult = { success: true, childOrderIds: ['702'] };

      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));
      mockTradingServiceInstance.replacePositionTPSLLeg.mockResolvedValue(
        replaceResult,
      );

      const result = await controller.replacePositionTPSLLeg(params);

      expect(result).toStrictEqual(replaceResult);
      expect(
        mockTradingServiceInstance.replacePositionTPSLLeg,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          provider: mockProvider,
          params,
          context: expect.any(Object),
        }),
      );
      expect(
        mockTradingServiceInstance.updatePositionTPSL,
      ).not.toHaveBeenCalled();
    });

    it.each([
      ['the saved preference when unset', undefined, 250],
      ['the caller tolerance over the saved one', 400, 400],
    ])(
      'replaces a market leg with %s',
      async (_label, maxSlippageBps, expectedBps) => {
        const params = {
          symbol: 'BTC',
          leg: 'tp' as const,
          triggerPrice: '61000',
          ...(maxSlippageBps !== undefined && { maxSlippageBps }),
        };
        markControllerAsInitialized();
        controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));
        controller.testUpdate((state) => {
          state.maxSlippageBps = 250;
        });
        mockTradingServiceInstance.replacePositionTPSLLeg.mockResolvedValue({
          success: true,
        });

        await controller.replacePositionTPSLLeg(params);

        expect(
          mockTradingServiceInstance.replacePositionTPSLLeg,
        ).toHaveBeenCalledWith(
          expect.objectContaining({
            params: { ...params, maxSlippageBps: expectedBps },
          }),
        );
      },
    );

    it('calculates maintenance margin', async () => {
      const marginParams = {
        symbol: 'BTC',
        size: '1.0',
        entryPrice: '50000',
        asset: 'BTC',
      };

      const mockMargin = 2500;

      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));
      vi.spyOn(
        mockMarketDataServiceInstance,
        'calculateMaintenanceMargin',
      ).mockResolvedValue(mockMargin);

      const result = await controller.calculateMaintenanceMargin(marginParams);

      expect(result).toBe(mockMargin);
      expect(
        mockMarketDataServiceInstance.calculateMaintenanceMargin,
      ).toHaveBeenCalledWith({
        provider: mockProvider,
        params: marginParams,
        context: expect.any(Object),
      });
    });

    it('updates margin successfully', async () => {
      const updateMarginParams = {
        symbol: 'BTC',
        amount: '100',
      };

      const mockUpdateResult = {
        success: true,
      };

      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));
      vi.spyOn(mockTradingServiceInstance, 'updateMargin').mockResolvedValue(
        mockUpdateResult,
      );

      const result = await controller.updateMargin(updateMarginParams);

      expect(result).toEqual(mockUpdateResult);
      expect(mockTradingServiceInstance.updateMargin).toHaveBeenCalledWith(
        expect.objectContaining({
          provider: mockProvider,
          symbol: updateMarginParams.symbol,
          amount: '100',
          context: expect.any(Object),
        }),
      );
    });

    it('handles updateMargin error', async () => {
      const updateMarginParams = {
        symbol: 'BTC',
        amount: '100',
      };

      const errorMessage = 'Insufficient balance';

      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));
      vi.spyOn(mockTradingServiceInstance, 'updateMargin').mockRejectedValue(
        new Error(errorMessage),
      );

      await expect(controller.updateMargin(updateMarginParams)).rejects.toThrow(
        errorMessage,
      );
      expect(mockTradingServiceInstance.updateMargin).toHaveBeenCalled();
    });

    it('flips position successfully', async () => {
      const mockPosition = {
        symbol: 'BTC',
        size: '0.5',
        entryPrice: '50000',
        positionValue: '25000',
        unrealizedPnl: '1000',
        returnOnEquity: '0.04',
        leverage: { type: 'cross' as const, value: 10 },
        liquidationPrice: '45000',
        marginUsed: '2500',
        maxLeverage: 100,
        cumulativeFunding: { allTime: '0', sinceOpen: '0', sinceChange: '0' },
        takeProfitCount: 0,
        stopLossCount: 0,
      };

      const flipPositionParams = {
        symbol: 'BTC',
        position: mockPosition,
      };

      const mockFlipResult = {
        success: true,
        orderId: 'flip-123',
        filledSize: '1.0',
        averagePrice: '50000',
      };

      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));
      vi.spyOn(mockTradingServiceInstance, 'flipPosition').mockResolvedValue(
        mockFlipResult,
      );

      const result = await controller.flipPosition(flipPositionParams);

      expect(result).toEqual(mockFlipResult);
      expect(mockTradingServiceInstance.flipPosition).toHaveBeenCalledWith(
        expect.objectContaining({
          provider: mockProvider,
          position: mockPosition,
          context: expect.any(Object),
        }),
      );
    });

    it.each([
      [100, 100],
      [undefined, undefined],
    ])(
      'forwards the saved max slippage (%s) to the flip',
      async (savedBps, expectedBps) => {
        const position = {
          symbol: 'BTC',
          size: '0.5',
          entryPrice: '50000',
          positionValue: '25000',
          unrealizedPnl: '1000',
          returnOnEquity: '0.04',
          leverage: { type: 'cross' as const, value: 10 },
          liquidationPrice: '45000',
          marginUsed: '2500',
          maxLeverage: 100,
          cumulativeFunding: {
            allTime: '0',
            sinceOpen: '0',
            sinceChange: '0',
          },
          takeProfitCount: 0,
          stopLossCount: 0,
        };
        markControllerAsInitialized();
        controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));
        if (savedBps !== undefined) {
          controller.setMaxSlippage(savedBps);
        }
        vi.spyOn(mockTradingServiceInstance, 'flipPosition').mockResolvedValue({
          success: true,
        });

        await controller.flipPosition({ symbol: 'BTC', position });

        expect(mockTradingServiceInstance.flipPosition).toHaveBeenCalledWith(
          expect.objectContaining({ maxSlippageBps: expectedBps }),
        );
      },
    );

    it.each([
      ['the per-call value', 200, 100, 200],
      ['the saved preference', undefined, 100, 100],
      ['nothing', undefined, undefined, undefined],
    ])(
      'prices whole-position TP/SL market legs with %s',
      async (_label, perCallBps, savedBps, expectedBps) => {
        markControllerAsInitialized();
        controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));
        if (savedBps !== undefined) {
          controller.setMaxSlippage(savedBps);
        }
        vi.spyOn(
          mockTradingServiceInstance,
          'updatePositionTPSL',
        ).mockResolvedValue({ success: true });

        await controller.updatePositionTPSL({
          symbol: 'BTC',
          stopLossPrice: '45000',
          ...(perCallBps === undefined ? {} : { maxSlippageBps: perCallBps }),
        });

        expect(
          vi.mocked(mockTradingServiceInstance.updatePositionTPSL).mock
            .calls[0][0].params.maxSlippageBps,
        ).toBe(expectedBps);
      },
    );

    it('handles flipPosition error', async () => {
      const mockPosition = {
        symbol: 'BTC',
        size: '0.5',
        entryPrice: '50000',
        positionValue: '25000',
        unrealizedPnl: '1000',
        returnOnEquity: '0.04',
        leverage: { type: 'cross' as const, value: 10 },
        liquidationPrice: '45000',
        marginUsed: '2500',
        maxLeverage: 100,
        cumulativeFunding: { allTime: '0', sinceOpen: '0', sinceChange: '0' },
        takeProfitCount: 0,
        stopLossCount: 0,
      };

      const flipPositionParams = {
        symbol: 'BTC',
        position: mockPosition,
      };

      const errorMessage = 'Insufficient balance for flip fees';

      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));
      vi.spyOn(mockTradingServiceInstance, 'flipPosition').mockRejectedValue(
        new Error(errorMessage),
      );

      await expect(controller.flipPosition(flipPositionParams)).rejects.toThrow(
        errorMessage,
      );
      expect(mockTradingServiceInstance.flipPosition).toHaveBeenCalled();
    });
  });

  describe('margin mode lock', () => {
    it('returns the lock from the active provider', async () => {
      mockProvider.getMarginModeLock = vi.fn().mockResolvedValue({
        status: 'locked',
        providerId: 'hyperliquid',
        marginMode: 'isolated',
        reason: 'open_order',
      });
      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));

      await expect(
        controller.getMarginModeLock({ symbol: 'BTC' }),
      ).resolves.toStrictEqual({
        status: 'locked',
        providerId: 'hyperliquid',
        marginMode: 'isolated',
        reason: 'open_order',
      });
      expect(mockProvider.getMarginModeLock).toHaveBeenCalledWith({
        symbol: 'BTC',
      });
    });

    it('reports not_implemented when the provider omits the optional hook', async () => {
      mockProvider.getMarginModeLock = undefined;
      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));

      await expect(
        controller.getMarginModeLock({ symbol: 'BTC' }),
      ).resolves.toStrictEqual({
        status: 'unavailable',
        providerId: 'hyperliquid',
        reason: 'not_implemented',
      });
    });

    it('reports provider_unavailable when the provider read throws', async () => {
      mockProvider.getMarginModeLock = vi
        .fn()
        .mockRejectedValue(new Error('offline'));
      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));

      await expect(
        controller.getMarginModeLock({ symbol: 'BTC' }),
      ).resolves.toStrictEqual({
        status: 'unavailable',
        providerId: 'hyperliquid',
        reason: 'provider_unavailable',
      });
    });

    it('reports provider_unavailable while no provider is ready', async () => {
      expect(controller.state.initializationState).toBe(
        InitializationState.Uninitialized,
      );

      await expect(
        controller.getMarginModeLock({ symbol: 'BTC' }),
      ).resolves.toStrictEqual({
        status: 'unavailable',
        reason: 'provider_unavailable',
      });
    });
  });

  describe('margin adjustment limits', () => {
    it('returns the limits from the active provider', async () => {
      mockProvider.getMarginAdjustmentLimits = vi.fn().mockResolvedValue({
        status: 'available',
        maxAdd: '271.427458',
        maxRemove: '0.31',
      });
      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));

      await expect(
        controller.getMarginAdjustmentLimits({ symbol: 'ETH' }),
      ).resolves.toStrictEqual({
        status: 'available',
        maxAdd: '271.427458',
        maxRemove: '0.31',
      });
      expect(mockProvider.getMarginAdjustmentLimits).toHaveBeenCalledWith({
        symbol: 'ETH',
      });
    });

    it('reports provider when the provider omits the hook, the route conflicts or the read throws', async () => {
      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));
      const unavailable = { status: 'unavailable', reason: 'provider' };

      // The shared provider mock has no limits hook.
      expect(
        await controller.getMarginAdjustmentLimits({ symbol: 'ETH' }),
      ).toStrictEqual(unavailable);

      mockProvider.getMarginAdjustmentLimits = vi
        .fn()
        .mockRejectedValue(new Error('offline'));
      expect(
        await controller.getMarginAdjustmentLimits({
          symbol: 'ETH',
          providerId: 'lighter',
        }),
      ).toStrictEqual(unavailable);
      expect(mockProvider.getMarginAdjustmentLimits).not.toHaveBeenCalled();
      expect(
        await controller.getMarginAdjustmentLimits({ symbol: 'ETH' }),
      ).toStrictEqual(unavailable);
    });

    it('reports provider while no provider is ready', async () => {
      await expect(
        controller.getMarginAdjustmentLimits({ symbol: 'ETH' }),
      ).resolves.toStrictEqual({ status: 'unavailable', reason: 'provider' });
    });
  });

  describe('market meta', () => {
    const tiers = [
      { lowerBound: 0, maxLeverage: 40 },
      { lowerBound: 10000, maxLeverage: 25 },
    ];
    const markets: MarketInfo[] = [
      {
        name: 'BTC',
        szDecimals: 5,
        maxLeverage: 40,
        marginTableId: 56,
        marginTiers: tiers,
      },
      {
        name: 'OLD',
        szDecimals: 0,
        maxLeverage: 3,
        marginTableId: 3,
        isDelisted: true,
        onlyIsolated: true,
      },
      {
        name: 'xyz:NVDA',
        szDecimals: 3,
        maxLeverage: 10,
        marginTableId: 10,
        marginMode: 'strictIsolated',
      },
    ];

    it("reads one market's venue meta from the provider's own market list", async () => {
      mockProvider.getMarkets = vi.fn().mockResolvedValue([markets[0]]);
      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));

      await expect(
        controller.getMarketMeta({ symbol: 'BTC' }),
      ).resolves.toStrictEqual({
        symbol: 'BTC',
        marginTiers: tiers,
        isDelisted: false,
        maxLeverage: 40,
        onlyIsolated: false,
      });
      expect(mockProvider.getMarkets).toHaveBeenCalledWith({
        symbols: ['BTC'],
      });
    });

    it('lists every market, with delisted and isolated-only markets flagged', async () => {
      mockProvider.getMarkets = vi.fn().mockResolvedValue(markets);
      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));

      await expect(controller.getMarketMeta()).resolves.toStrictEqual([
        {
          symbol: 'BTC',
          marginTiers: tiers,
          isDelisted: false,
          maxLeverage: 40,
          onlyIsolated: false,
        },
        {
          symbol: 'OLD',
          marginTiers: null,
          isDelisted: true,
          maxLeverage: 3,
          onlyIsolated: true,
        },
        {
          symbol: 'xyz:NVDA',
          marginTiers: null,
          isDelisted: false,
          maxLeverage: 10,
          onlyIsolated: true,
        },
      ]);
      expect(mockProvider.getMarkets).toHaveBeenCalledWith(undefined);
    });

    describe('in aggregated mode', () => {
      const lighterProvider: PerpsProvider = {
        ...createMockHyperLiquidProvider(),
        protocolId: 'lighter',
      };
      const setAggregated = (
        providers = new Map<PerpsProviderType, PerpsProvider>([
          ['hyperliquid', mockProvider],
          ['lighter', lighterProvider],
        ]),
      ): void => {
        markControllerAsInitialized();
        controller.testUpdate((state) => {
          state.activeProvider = 'aggregated';
        });
        controller.testSetProviders(providers);
        controller.testSetActiveProvider(
          new AggregatedPerpsProvider({
            providers,
            defaultProvider: 'hyperliquid',
            infrastructure: mockInfrastructure,
          }),
        );
      };

      it('reads only the routed venue, or the default one', async () => {
        mockProvider.getMarkets = vi.fn().mockResolvedValue([markets[0]]);
        lighterProvider.getMarkets = vi
          .fn()
          .mockResolvedValue([{ ...markets[0], marginTiers: undefined }]);
        setAggregated();

        await expect(
          controller.getMarketMeta({ symbol: 'BTC', providerId: 'lighter' }),
        ).resolves.toMatchObject({ symbol: 'BTC', marginTiers: null });
        await expect(
          controller.getMarketMeta({ symbol: 'BTC' }),
        ).resolves.toMatchObject({ symbol: 'BTC', marginTiers: tiers });
        expect(lighterProvider.getMarkets).toHaveBeenCalledTimes(1);
        expect(mockProvider.getMarkets).toHaveBeenCalledTimes(1);
      });

      it('rejects with the venue error when the routed venue read fails', async () => {
        mockProvider.getMarkets = vi
          .fn()
          .mockRejectedValue(new Error('venue offline'));
        setAggregated();

        await expect(
          controller.getMarketMeta({ symbol: 'BTC' }),
        ).rejects.toThrow('venue offline');
        await expect(controller.getMarketMeta()).rejects.toThrow(
          'venue offline',
        );
      });

      it('throws PROVIDER_NOT_FOUND for an unregistered venue', async () => {
        setAggregated(new Map([['hyperliquid', mockProvider]]));

        await expect(
          controller.getMarketMeta({ symbol: 'BTC', providerId: 'lighter' }),
        ).rejects.toThrow(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND);
      });
    });

    it('throws MARKET_NOT_FOUND for an unknown symbol and PROVIDER_NOT_FOUND for a conflicting route', async () => {
      mockProvider.getMarkets = vi.fn().mockResolvedValue([]);
      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));

      await expect(
        controller.getMarketMeta({ symbol: 'NOPE' }),
      ).rejects.toThrow(PERPS_ERROR_CODES.MARKET_NOT_FOUND);
      await expect(
        controller.getMarketMeta({ symbol: 'BTC', providerId: 'lighter' }),
      ).rejects.toThrow(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND);
    });
  });

  describe('order capabilities', () => {
    const setAggregatedProvider = (): AggregatedPerpsProvider => {
      const lighterProvider: PerpsProvider = {
        ...createMockHyperLiquidProvider(),
        protocolId: 'lighter',
      };
      const aggregatedProvider = new AggregatedPerpsProvider({
        providers: new Map([
          ['hyperliquid', mockProvider],
          ['lighter', lighterProvider],
        ]),
        defaultProvider: 'hyperliquid',
        infrastructure: mockInfrastructure,
      });
      markControllerAsInitialized();
      controller.testUpdate((state) => {
        state.activeProvider = 'aggregated';
      });
      controller.testSetProviders(
        new Map([
          ['hyperliquid', mockProvider],
          ['lighter', lighterProvider],
        ]),
      );
      controller.testSetActiveProvider(aggregatedProvider);
      return aggregatedProvider;
    };

    it('returns capabilities from the active routed provider', async () => {
      mockProvider.getOrderCapabilities = vi.fn().mockResolvedValue({
        status: 'ready',
        providerId: 'hyperliquid',
        supportedStrategies: ['twap', 'scale', 'chase'],
      });
      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));

      await expect(
        controller.getOrderCapabilities({ symbol: 'BTC' }),
      ).resolves.toStrictEqual({
        status: 'ready',
        providerId: 'hyperliquid',
        supportedStrategies: ['twap', 'scale', 'chase'],
      });
      expect(mockProvider.getOrderCapabilities).toHaveBeenCalledWith({
        symbol: 'BTC',
      });
    });

    it('reports unavailable while no provider can answer', async () => {
      expect(controller.state.initializationState).toBe(
        InitializationState.Uninitialized,
      );

      await expect(
        controller.getOrderCapabilities({ symbol: 'BTC' }),
      ).resolves.toStrictEqual({
        status: 'unavailable',
        reason: 'provider_unavailable',
      });
    });

    it('reports unavailable when the provider omits the optional hook', async () => {
      mockProvider.getOrderCapabilities = undefined;
      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));

      await expect(
        controller.getOrderCapabilities({ symbol: 'BTC' }),
      ).resolves.toStrictEqual({
        status: 'unavailable',
        providerId: 'hyperliquid',
        reason: 'not_implemented',
      });
    });

    it('preserves a direct unavailable reason when the provider omits its identity', async () => {
      mockProvider.getOrderCapabilities = vi.fn().mockResolvedValue({
        status: 'unavailable',
        reason: 'market_not_found',
      });
      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));

      await expect(
        controller.getOrderCapabilities({ symbol: 'UNKNOWN' }),
      ).resolves.toStrictEqual({
        status: 'unavailable',
        providerId: 'hyperliquid',
        reason: 'market_not_found',
      });
    });

    it('preserves the resolved Lighter provider when its hook is unavailable', async () => {
      const lighterProvider: PerpsProvider = {
        ...mockProvider,
        protocolId: 'lighter',
        getOrderCapabilities: undefined,
      };
      markControllerAsInitialized();
      controller.testUpdate((state) => {
        state.activeProvider = 'lighter';
      });
      controller.testSetProviders(new Map([['lighter', lighterProvider]]));

      await expect(
        controller.getOrderCapabilities({ symbol: 'RHEA' }),
      ).resolves.toStrictEqual({
        status: 'unavailable',
        providerId: 'lighter',
        reason: 'not_implemented',
      });
    });

    it('preserves the resolved provider when capability discovery fails', async () => {
      mockProvider.getOrderCapabilities = vi
        .fn()
        .mockRejectedValue(new Error('metadata unavailable'));
      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));

      await expect(
        controller.getOrderCapabilities({ symbol: 'BTC' }),
      ).resolves.toStrictEqual({
        status: 'unavailable',
        providerId: 'hyperliquid',
        reason: 'provider_unavailable',
      });
    });

    it('preserves the requested provider when provider resolution fails', async () => {
      await expect(
        controller.getOrderCapabilities({
          symbol: 'RHEA',
          providerId: 'lighter',
        }),
      ).resolves.toStrictEqual({
        status: 'unavailable',
        providerId: 'lighter',
        reason: 'provider_unavailable',
      });
    });

    it('routes an explicit provider through the active aggregator', async () => {
      const getLighterOrderCapabilities = vi.fn().mockResolvedValue({
        status: 'ready',
        providerId: 'lighter',
        supportedStrategies: [],
      });
      const lighterProvider: PerpsProvider = {
        ...createMockHyperLiquidProvider(),
        protocolId: 'lighter',
        getOrderCapabilities: getLighterOrderCapabilities,
      };
      const aggregatedProvider = new AggregatedPerpsProvider({
        providers: new Map([
          ['hyperliquid', mockProvider],
          ['lighter', lighterProvider],
        ]),
        defaultProvider: 'hyperliquid',
        infrastructure: mockInfrastructure,
      });
      markControllerAsInitialized();
      controller.testUpdate((state) => {
        state.activeProvider = 'aggregated';
      });
      controller.testSetProviders(
        new Map([
          ['hyperliquid', mockProvider],
          ['lighter', lighterProvider],
        ]),
      );
      controller.testSetActiveProvider(aggregatedProvider);

      await expect(
        controller.getOrderCapabilities({
          symbol: 'RHEA',
          providerId: 'lighter',
        }),
      ).resolves.toStrictEqual({
        status: 'ready',
        providerId: 'lighter',
        supportedStrategies: [],
      });
      expect(getLighterOrderCapabilities).toHaveBeenCalledWith({
        symbol: 'RHEA',
        providerId: 'lighter',
      });
    });

    it('rejects an explicit route that conflicts with the resolved provider', async () => {
      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));
      controller.testUpdate((state) => {
        state.activeProvider = 'lighter';
      });

      await expect(
        controller.getOrderCapabilities({
          symbol: 'RHEA',
          providerId: 'lighter',
        }),
      ).resolves.toStrictEqual({
        status: 'unavailable',
        providerId: 'lighter',
        reason: 'provider_not_routable',
      });
      expect(mockProvider.getOrderCapabilities).not.toHaveBeenCalled();
    });

    it('does not infer routing support from a provider protocol ID', async () => {
      const directProvider = {
        ...mockProvider,
        protocolId: 'aggregated',
      };
      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', directProvider]]));

      await expect(
        controller.getOrderCapabilities({
          symbol: 'RHEA',
          providerId: 'lighter',
        }),
      ).resolves.toStrictEqual({
        status: 'unavailable',
        providerId: 'lighter',
        reason: 'provider_not_routable',
      });
      expect(directProvider.getOrderCapabilities).not.toHaveBeenCalled();
    });

    it.each(STRATEGY_ORDER_TYPES)(
      'rejects %s placement that conflicts with the resolved provider',
      async (orderType) => {
        markControllerAsInitialized();
        controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));

        await expect(
          controller.placeOrder({
            symbol: 'RHEA',
            providerId: 'lighter',
            orderType,
            isBuy: true,
            size: '1',
          }),
        ).rejects.toThrow(PERPS_ERROR_CODES.ORDER_STRATEGY_ROUTE_UNAVAILABLE);
        expect(mockTradingServiceInstance.placeOrder).not.toHaveBeenCalled();
      },
    );

    it('keeps an accepted placement providerId in the service request', async () => {
      const aggregatedProvider = setAggregatedProvider();
      const params = {
        symbol: 'RHEA',
        providerId: 'lighter',
        orderType: 'twap',
        isBuy: true,
        size: '1',
        twapDuration: 30,
      } as const;
      mockTradingServiceInstance.placeOrder.mockResolvedValue({
        success: true,
        orderId: 'twap-123',
      });

      await controller.placeOrder(params);

      expect(mockTradingServiceInstance.placeOrder).toHaveBeenCalledWith(
        expect.objectContaining({ provider: aggregatedProvider, params }),
      );
    });

    it.each(STRATEGY_ORDER_TYPES)(
      'routes %s placement without providerId to the active provider',
      async (orderType) => {
        markControllerAsInitialized();
        controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));
        const params = {
          symbol: 'ETH',
          orderType,
          isBuy: true,
          size: '1',
        };
        mockTradingServiceInstance.placeOrder.mockResolvedValue({
          success: true,
        });

        await controller.placeOrder(params);

        expect(mockTradingServiceInstance.placeOrder).toHaveBeenCalledWith(
          expect.objectContaining({ provider: mockProvider, params }),
        );
      },
    );

    it('rejects a conflicting direct-provider route for an ordinary order', async () => {
      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));

      const params = {
        symbol: 'RHEA',
        providerId: 'lighter',
        orderType: 'market',
        isBuy: true,
        size: '1',
      } satisfies OrderParams;

      await expect(controller.placeOrder(params)).rejects.toThrow(
        PERPS_ERROR_CODES.PROVIDER_NOT_FOUND,
      );

      expect(mockTradingServiceInstance.placeOrder).not.toHaveBeenCalled();
    });

    it.each(STRATEGY_ORDER_TYPES)(
      'rejects %s cancellation that conflicts with the resolved provider',
      async (orderType) => {
        markControllerAsInitialized();
        controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));

        await expect(
          controller.cancelOrder({
            orderId: 'strategy-123',
            symbol: 'RHEA',
            providerId: 'lighter',
            orderType,
          }),
        ).rejects.toThrow(PERPS_ERROR_CODES.ORDER_STRATEGY_ROUTE_UNAVAILABLE);
        expect(mockTradingServiceInstance.cancelOrder).not.toHaveBeenCalled();
      },
    );

    it('keeps an accepted cancellation providerId in the service request', async () => {
      const aggregatedProvider = setAggregatedProvider();
      const params = {
        orderId: 'twap-123',
        symbol: 'RHEA',
        providerId: 'lighter',
        orderType: 'twap',
      } as const;
      mockTradingServiceInstance.cancelOrder.mockResolvedValue({
        success: true,
        orderId: 'twap-123',
      });

      await controller.cancelOrder(params);

      expect(mockTradingServiceInstance.cancelOrder).toHaveBeenCalledWith(
        expect.objectContaining({ provider: aggregatedProvider, params }),
      );
    });

    it.each(STRATEGY_ORDER_TYPES)(
      'routes %s cancellation without providerId to the active provider',
      async (orderType) => {
        markControllerAsInitialized();
        controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));
        const params = {
          orderId: 'strategy-123',
          symbol: 'ETH',
          orderType,
        };
        mockTradingServiceInstance.cancelOrder.mockResolvedValue({
          success: true,
        });

        await controller.cancelOrder(params);

        expect(mockTradingServiceInstance.cancelOrder).toHaveBeenCalledWith(
          expect.objectContaining({ provider: mockProvider, params }),
        );
      },
    );

    it.each(STRATEGY_ORDER_TYPES)(
      'rejects %s validation that conflicts with the resolved provider',
      async (orderType) => {
        markControllerAsInitialized();
        controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));

        await expect(
          controller.validateOrder({
            symbol: 'RHEA',
            providerId: 'lighter',
            orderType,
            isBuy: true,
            size: '1',
          }),
        ).rejects.toThrow(PERPS_ERROR_CODES.ORDER_STRATEGY_ROUTE_UNAVAILABLE);
        expect(
          mockMarketDataServiceInstance.validateOrder,
        ).not.toHaveBeenCalled();
      },
    );

    it('keeps an accepted validation providerId in the service request', async () => {
      const aggregatedProvider = setAggregatedProvider();
      const params = {
        symbol: 'RHEA',
        providerId: 'lighter',
        orderType: 'twap',
        isBuy: true,
        size: '1',
        twapDuration: 30,
      } as const;
      mockMarketDataServiceInstance.validateOrder.mockResolvedValue({
        isValid: true,
      });

      await controller.validateOrder(params);

      expect(mockMarketDataServiceInstance.validateOrder).toHaveBeenCalledWith(
        expect.objectContaining({ provider: aggregatedProvider, params }),
      );
    });

    it.each(STRATEGY_ORDER_TYPES)(
      'routes %s validation without providerId to the active provider',
      async (orderType) => {
        markControllerAsInitialized();
        controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));
        const params = {
          symbol: 'ETH',
          orderType,
          isBuy: true,
          size: '1',
        };
        mockMarketDataServiceInstance.validateOrder.mockResolvedValue({
          isValid: true,
        });

        await controller.validateOrder(params);

        expect(
          mockMarketDataServiceInstance.validateOrder,
        ).toHaveBeenCalledWith(
          expect.objectContaining({ provider: mockProvider, params }),
        );
      },
    );

    it('rejects a conflicting direct-provider route during ordinary validation', async () => {
      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));

      await expect(
        controller.validateOrder({
          symbol: 'RHEA',
          providerId: 'lighter',
          orderType: 'limit',
          isBuy: true,
          size: '1',
        }),
      ).rejects.toThrow(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND);
      expect(
        mockMarketDataServiceInstance.validateOrder,
      ).not.toHaveBeenCalled();
    });

    it('rejects a conflicting direct-provider route for an ordinary cancel', async () => {
      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));

      const params = {
        orderId: 'order-123',
        symbol: 'RHEA',
        providerId: 'lighter',
        orderType: 'limit',
      } satisfies CancelOrderParams;

      await expect(controller.cancelOrder(params)).rejects.toThrow(
        PERPS_ERROR_CODES.PROVIDER_NOT_FOUND,
      );

      expect(mockTradingServiceInstance.cancelOrder).not.toHaveBeenCalled();
    });

    it('rejects a conflicting direct-provider route for an edit', async () => {
      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));

      await expect(
        controller.editOrder({
          orderId: 'order-123',
          newOrder: {
            symbol: 'RHEA',
            providerId: 'lighter',
            orderType: 'limit',
            isBuy: true,
            size: '1',
            price: '10',
          },
        }),
      ).rejects.toThrow(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND);
      expect(mockTradingServiceInstance.editOrder).not.toHaveBeenCalled();
    });

    it.each(STRATEGY_ORDER_TYPES)(
      'returns the unsupported result for a %s edit without requiring a route',
      async (orderType) => {
        await expect(
          controller.editOrder({
            orderId: 'strategy-123',
            newOrder: {
              symbol: 'ETH',
              orderType,
              isBuy: true,
              size: '1',
            },
          }),
        ).resolves.toStrictEqual({
          success: false,
          error: PERPS_ERROR_CODES.ORDER_EDIT_STRATEGY_UNSUPPORTED,
        });
        expect(mockTradingServiceInstance.editOrder).not.toHaveBeenCalled();
      },
    );

    it('rejects a conflicting direct-provider route for a position close', async () => {
      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));

      await expect(
        controller.closePosition({ symbol: 'RHEA', providerId: 'lighter' }),
      ).rejects.toThrow(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND);
      expect(mockTradingServiceInstance.closePosition).not.toHaveBeenCalled();
    });

    it('rejects a conflicting direct-provider route for a TP/SL update', async () => {
      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));

      await expect(
        controller.updatePositionTPSL({
          symbol: 'RHEA',
          providerId: 'lighter',
          takeProfitPrice: '10',
        }),
      ).rejects.toThrow(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND);
      expect(
        mockTradingServiceInstance.updatePositionTPSL,
      ).not.toHaveBeenCalled();
    });

    it('rejects a conflicting direct-provider route for close validation', async () => {
      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));

      await expect(
        controller.validateClosePosition({
          symbol: 'RHEA',
          providerId: 'lighter',
        }),
      ).rejects.toThrow(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND);
      expect(
        mockMarketDataServiceInstance.validateClosePosition,
      ).not.toHaveBeenCalled();
    });
  });

  describe('Scale submission snapshots', () => {
    it.each(['placeOrder', 'validateOrder'] as const)(
      'returns a malformed preview refusal from %s without readiness',
      async (method) => {
        const result = await controller[method]({
          symbol: 'BTC',
          orderType: 'scale',
          isBuy: true,
          size: '2',
          expectedScaleLadder: {} as OrderParams['expectedScaleLadder'],
        });
        expect(result).toEqual({
          [method === 'placeOrder' ? 'success' : 'isValid']: false,
          error: 'ORDER_SCALE_PREVIEW_STALE',
        });
        expect(mockTradingServiceInstance.placeOrder).not.toHaveBeenCalled();
        expect(
          mockMarketDataServiceInstance.validateOrder,
        ).not.toHaveBeenCalled();
      },
    );

    it.each(['placeOrder', 'validateOrder'] as const)(
      'owns %s intent during readiness despite mutation, replacement and deletion',
      async (method) => {
        const release = createDeferred<void>();
        const started = createDeferred<void>();
        vi.mocked(HyperLiquidProvider).mockImplementationOnce(function () {
          throw new Error('Transient initialization failure');
        });
        vi.mocked(mockWait).mockImplementationOnce(() => {
          started.resolve();
          return release.promise;
        });
        const initialization = controller.init();
        await started.promise;
        const expectation = {
          prices: ['100', '200'],
          sizes: ['1', '1'],
          totalSize: '2',
          totalNotional: '300',
          minimumBaseSize: '0.1',
          minimumQuoteAmount: '1',
          sizeDecimals: 1,
        };
        const request: OrderParams = {
          symbol: 'BTC',
          orderType: 'scale',
          isBuy: true,
          size: '2',
          providerId: 'hyperliquid',
          expectedScaleLadder: expectation,
        };
        const original = JSON.parse(JSON.stringify(request)) as OrderParams;
        mockTradingServiceInstance.placeOrder.mockResolvedValue({
          success: true,
        });
        mockMarketDataServiceInstance.validateOrder.mockResolvedValue({
          isValid: true,
        });
        const pending = controller[method](request);
        request.size = '200';
        expectation.prices[0] = '1';
        expectation.sizes[0] = '100';
        request.expectedScaleLadder = { ...expectation, totalSize: '200' };
        delete request.expectedScaleLadder;
        release.resolve();
        await initialization;
        await pending;
        const service =
          method === 'placeOrder'
            ? mockTradingServiceInstance.placeOrder
            : mockMarketDataServiceInstance.validateOrder;
        expect(service).toHaveBeenCalledWith(
          expect.objectContaining({ params: original }),
        );
      },
    );
  });

  describe('Scale price ladder', () => {
    const params = {
      symbol: 'BTC',
      minPrice: 100,
      maxPrice: 200,
      count: 3,
    };

    it.each(['ready', 'initializing'] as const)(
      'captures outer and nested inputs before %s provider readiness',
      async (readiness) => {
        const release = createDeferred<void>();
        let initialization: Promise<void> | undefined;
        if (readiness === 'initializing') {
          const started = createDeferred<void>();
          vi.mocked(HyperLiquidProvider).mockImplementationOnce(function () {
            throw new Error('Transient initialization failure');
          });
          vi.mocked(mockWait).mockImplementationOnce(() => {
            started.resolve();
            return release.promise;
          });
          initialization = controller.init();
          await started.promise;
          expect(controller.state.initializationState).toBe(
            InitializationState.Initializing,
          );
        } else {
          markControllerAsInitialized();
          controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));
        }
        const sizing = { usdAmount: '60', skew: 1 };
        const request: GetScalePriceLadderParams = {
          ...params,
          providerId: 'hyperliquid',
          sizing,
        };
        const expected = { ...request, sizing: { ...sizing } };

        const pending = controller.getScalePriceLadder(request);
        request.symbol = 'SOL';
        request.minPrice = 1;
        request.maxPrice = 2;
        request.count = 2;
        request.providerId = 'lighter';
        sizing.usdAmount = '600';
        sizing.skew = 2;
        release.resolve();
        await initialization;

        await expect(pending).resolves.toMatchObject({
          status: 'ready',
          providerId: 'hyperliquid',
        });
        expect(mockProvider.getScalePriceLadder).toHaveBeenCalledWith(expected);
      },
    );

    it('uses the active provider when providerId is omitted', async () => {
      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));

      await expect(
        controller.getScalePriceLadder(params),
      ).resolves.toStrictEqual({
        status: 'ready',
        providerId: 'hyperliquid',
        prices: ['100', '150', '200'],
      });
      expect(mockProvider.getScalePriceLadder).toHaveBeenCalledWith(params);
    });

    it('routes an explicit provider through the active aggregator', async () => {
      const lighterProvider: PerpsProvider = {
        ...createMockHyperLiquidProvider(),
        protocolId: 'lighter',
        getScalePriceLadder: vi.fn().mockResolvedValue({
          status: 'ready',
          providerId: 'lighter',
          prices: ['100', '125', '150'],
        }),
      };
      const aggregatedProvider = new AggregatedPerpsProvider({
        providers: new Map([
          ['hyperliquid', mockProvider],
          ['lighter', lighterProvider],
        ]),
        defaultProvider: 'hyperliquid',
        infrastructure: mockInfrastructure,
      });
      markControllerAsInitialized();
      controller.testUpdate((state) => {
        state.activeProvider = 'aggregated';
      });
      controller.testSetProviders(
        new Map([
          ['hyperliquid', mockProvider],
          ['lighter', lighterProvider],
        ]),
      );
      controller.testSetActiveProvider(aggregatedProvider);

      await expect(
        controller.getScalePriceLadder({ ...params, providerId: 'lighter' }),
      ).resolves.toStrictEqual({
        status: 'ready',
        providerId: 'lighter',
        prices: ['100', '125', '150'],
      });
      expect(lighterProvider.getScalePriceLadder).toHaveBeenCalledWith({
        ...params,
        providerId: 'lighter',
      });
    });

    it('reports an unavailable active provider', async () => {
      await expect(
        controller.getScalePriceLadder(params),
      ).resolves.toStrictEqual({
        status: 'unavailable',
        reason: 'provider_unavailable',
      });
    });

    it('reports a provider that does not implement ladder normalization', async () => {
      mockProvider.getScalePriceLadder = undefined;
      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));

      await expect(
        controller.getScalePriceLadder(params),
      ).resolves.toStrictEqual({
        status: 'unavailable',
        providerId: 'hyperliquid',
        reason: 'not_implemented',
      });
    });

    it('rejects an explicit route that conflicts with the active provider', async () => {
      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));

      await expect(
        controller.getScalePriceLadder({ ...params, providerId: 'lighter' }),
      ).resolves.toStrictEqual({
        status: 'unavailable',
        providerId: 'lighter',
        reason: 'provider_not_routable',
      });
      expect(mockProvider.getScalePriceLadder).not.toHaveBeenCalled();
    });

    it('attaches the resolved provider when an unavailable result omits it', async () => {
      mockProvider.getScalePriceLadder.mockResolvedValueOnce({
        status: 'unavailable',
        reason: 'market_not_found',
      });
      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));

      await expect(
        controller.getScalePriceLadder(params),
      ).resolves.toStrictEqual({
        status: 'unavailable',
        providerId: 'hyperliquid',
        reason: 'market_not_found',
      });
    });

    it('preserves provider validation errors', async () => {
      mockProvider.getScalePriceLadder.mockRejectedValueOnce(
        new Error(PERPS_ERROR_CODES.ORDER_SCALE_RANGE_INVALID),
      );
      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));

      await expect(controller.getScalePriceLadder(params)).rejects.toThrow(
        PERPS_ERROR_CODES.ORDER_SCALE_RANGE_INVALID,
      );
    });
  });

  describe('fee calculations', () => {
    it('calculates fees', async () => {
      const feeParams = {
        orderType: 'market' as const,
        isMaker: false,
        amount: '1000',
        symbol: 'BTC',
      };

      const mockFees = {
        makerFee: '0.0001',
        takerFee: '0.0005',
        totalFee: '0.05',
        feeToken: 'USDC',
        feeAmount: 0.05,
        feeRate: 0.0005,
        protocolFeeRate: 0.0003,
        metamaskFeeRate: 0.0002,
      };

      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));
      vi.spyOn(
        mockMarketDataServiceInstance,
        'calculateFees',
      ).mockResolvedValue(mockFees);

      const result = await controller.calculateFees(feeParams);

      expect(result).toEqual(mockFees);
      expect(mockMarketDataServiceInstance.calculateFees).toHaveBeenCalledWith({
        provider: mockProvider,
        params: feeParams,
        context: expect.any(Object),
      });
    });

    it('rejects a conflicting direct-provider route for an ordinary fee quote', async () => {
      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));

      const params = {
        orderType: 'market',
        symbol: 'RHEA',
        providerId: 'lighter',
      } satisfies FeeCalculationParams;

      await expect(controller.calculateFees(params)).rejects.toThrow(
        PERPS_ERROR_CODES.PROVIDER_NOT_FOUND,
      );

      expect(
        mockMarketDataServiceInstance.calculateFees,
      ).not.toHaveBeenCalled();
    });

    it.each(STRATEGY_ORDER_TYPES)(
      'rejects a %s fee route that conflicts with the resolved provider',
      async (orderType) => {
        markControllerAsInitialized();
        controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));

        await expect(
          controller.calculateFees({
            orderType,
            symbol: 'RHEA',
            providerId: 'lighter',
          }),
        ).rejects.toThrow(PERPS_ERROR_CODES.ORDER_STRATEGY_ROUTE_UNAVAILABLE);
        expect(
          mockMarketDataServiceInstance.calculateFees,
        ).not.toHaveBeenCalled();
      },
    );

    it.each(STRATEGY_ORDER_TYPES)(
      'routes a %s fee quote without providerId to the active provider',
      async (orderType) => {
        markControllerAsInitialized();
        controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));
        const fees = { feeRate: 0.001 };
        const params = {
          orderType,
          symbol: 'ETH',
        };
        mockMarketDataServiceInstance.calculateFees.mockResolvedValue(fees);

        await expect(controller.calculateFees(params)).resolves.toEqual(fees);

        expect(
          mockMarketDataServiceInstance.calculateFees,
        ).toHaveBeenCalledWith(
          expect.objectContaining({ provider: mockProvider, params }),
        );
      },
    );

    it('passes the cached subscription waiver status to the fee preview', async () => {
      const feeParams = {
        orderType: 'market' as const,
        isMaker: false,
        amount: '100000',
        symbol: 'BTC',
      };
      const waiverStatus = {
        eligible: true,
        reason: 'eligible' as const,
        remainingNotionalUsd: 2500,
      };
      const getStatus = vi
        .spyOn(
          RewardsIntegrationService.prototype,
          'getSubscriptionFeeWaiverStatus',
        )
        .mockReturnValue(waiverStatus);
      const refresh = vi
        .spyOn(
          RewardsIntegrationService.prototype,
          'refreshSubscriptionBenefits',
        )
        .mockResolvedValue(undefined);

      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));

      await controller.calculateFees(feeParams);

      expect(refresh).toHaveBeenCalledTimes(1);
      expect(refresh.mock.invocationCallOrder[0]).toBeLessThan(
        getStatus.mock.invocationCallOrder[0],
      );
      expect(mockMarketDataServiceInstance.calculateFees).toHaveBeenCalledWith(
        expect.objectContaining({
          context: expect.objectContaining({
            subscriptionFeeWaiver: waiverStatus,
          }),
        }),
      );

      getStatus.mockRestore();
      refresh.mockRestore();
    });

    it('passes one scoped rewards resolution to the fee preview and returns its source', async () => {
      const params = {
        orderType: 'market' as const,
        symbol: 'BTC',
        amount: '1000',
      };
      const resolution = {
        feeBips: 3.5,
        discountBips: 6500,
        source: 'rewards' as const,
        subscription: {
          eligible: false,
          reason: 'no-source' as const,
        },
      };
      const resolveFee = vi
        .spyOn(RewardsIntegrationService.prototype, 'resolveFee')
        .mockResolvedValue(resolution);
      vi.spyOn(
        RewardsIntegrationService.prototype,
        'refreshSubscriptionBenefits',
      ).mockResolvedValue(undefined);
      const fees = { metamaskFeeRate: 0.00035, feeSource: 'rewards' as const };
      mockMarketDataServiceInstance.calculateFees.mockResolvedValue(fees);
      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));

      expect(await controller.calculateFees(params)).toBe(fees);
      expect(resolveFee).toHaveBeenCalledTimes(1);
      expect(resolveFee).toHaveBeenCalledWith(1000, {
        providerId: 'hyperliquid',
        isTestnet: false,
      });
      expect(mockMarketDataServiceInstance.calculateFees).toHaveBeenCalledWith(
        expect.objectContaining({
          context: expect.objectContaining({
            feeResolution: resolution,
          }),
        }),
      );
      vi.resetAllMocks();
    });

    it('scopes an aggregated fee preview to its concrete write provider', async () => {
      const resolveFee = vi
        .spyOn(RewardsIntegrationService.prototype, 'resolveFee')
        .mockResolvedValue({
          feeBips: 2,
          discountBips: 8000,
          source: 'grant',
          subscription: { eligible: false, reason: 'no-source' },
        });
      vi.spyOn(
        RewardsIntegrationService.prototype,
        'refreshSubscriptionBenefits',
      ).mockResolvedValue(undefined);
      const aggregatedProvider = new AggregatedPerpsProvider({
        providers: new Map([['hyperliquid', mockProvider]]),
        defaultProvider: 'hyperliquid',
        infrastructure: mockInfrastructure,
      });
      markControllerAsInitialized();
      controller.testUpdate((state) => {
        state.activeProvider = 'aggregated';
      });
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));
      controller.testSetActiveProvider(aggregatedProvider);

      await controller.calculateFees({
        orderType: 'market',
        symbol: 'BTC',
        amount: '1000',
      });

      expect(resolveFee).toHaveBeenCalledWith(1000, {
        providerId: 'hyperliquid',
        isTestnet: false,
      });

      vi.restoreAllMocks();
    });

    it('resolves the preview fee against the order notional', async () => {
      const feeParams = {
        orderType: 'market' as const,
        isMaker: false,
        // The order notional is what makes a blend possible at all.
        amount: '1000',
        symbol: 'BTC',
      };
      const resolution = {
        feeBips: 7.5,
        discountBips: 2500,
        source: 'subscription' as const,
        subscription: {
          eligible: true,
          reason: 'eligible' as const,
          remainingNotionalUsd: 250,
        },
        subscriptionWaiverKind: 'partial' as const,
        subscriptionCoveredNotionalUsd: 250,
      };
      const resolveFee = vi
        .spyOn(RewardsIntegrationService.prototype, 'resolveFee')
        .mockResolvedValue(resolution);
      vi.spyOn(
        RewardsIntegrationService.prototype,
        'refreshSubscriptionBenefits',
      ).mockResolvedValue(undefined);

      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));

      await controller.calculateFees(feeParams);

      // Preview-side only: this asserts the notional reaches the resolver and
      // the resolution reaches the preview context. The matching submit-path
      // assertion lives in TradingService.test.ts ('charges a partial blend at
      // submit when the allowance is bounded'), which is what makes the two
      // paths verifiably agree.
      expect(resolveFee).toHaveBeenCalledWith(1000, {
        providerId: 'hyperliquid',
        isTestnet: false,
      });
      const { context } = (
        mockMarketDataServiceInstance.calculateFees as Mock
      ).mock.calls.at(-1)?.[0];
      expect(context.feeResolution).toStrictEqual(resolution);

      vi.restoreAllMocks();
    });

    it('resolves without an order notional when the preview quotes a bare rate', async () => {
      const resolveFee = vi
        .spyOn(RewardsIntegrationService.prototype, 'resolveFee')
        .mockResolvedValue({
          feeBips: 10,
          discountBips: undefined,
          source: 'default',
          subscription: { eligible: false, reason: 'no-source' },
        });
      vi.spyOn(
        RewardsIntegrationService.prototype,
        'refreshSubscriptionBenefits',
      ).mockResolvedValue(undefined);

      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));

      await controller.calculateFees({
        orderType: 'market',
        isMaker: false,
        symbol: 'BTC',
      });

      expect(resolveFee).toHaveBeenCalledWith(undefined, {
        providerId: 'hyperliquid',
        isTestnet: false,
      });

      vi.restoreAllMocks();
    });

    it('registers the current HyperLiquid address at preview time', async () => {
      const register = vi
        .spyOn(RewardsIntegrationService.prototype, 'registerTradingAddress')
        .mockResolvedValue(undefined);
      vi.spyOn(
        RewardsIntegrationService.prototype,
        'refreshSubscriptionBenefits',
      ).mockResolvedValue(undefined);

      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));

      await controller.calculateFees({
        orderType: 'market',
        isMaker: false,
        amount: '1000',
        symbol: 'BTC',
      });

      // The controller supplies the HyperLiquid network, so the registration
      // names HyperLiquid's chain rather than the wallet's selected one.
      expect(register).toHaveBeenCalledWith(expect.stringMatching(/^0x/u), {
        isTestnet: controller.state.isTestnet,
      });

      vi.restoreAllMocks();
    });

    it('never fails a fee preview when address registration rejects', async () => {
      vi.spyOn(
        RewardsIntegrationService.prototype,
        'registerTradingAddress',
      ).mockRejectedValue(new Error('address index unavailable'));
      vi.spyOn(
        RewardsIntegrationService.prototype,
        'refreshSubscriptionBenefits',
      ).mockResolvedValue(undefined);

      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));

      await expect(
        controller.calculateFees({
          orderType: 'market',
          isMaker: false,
          amount: '1000',
          symbol: 'BTC',
        }),
      ).resolves.toBeDefined();

      vi.restoreAllMocks();
    });

    it('re-registers the trading address when the selected account changes', async () => {
      const reset = vi
        .spyOn(
          RewardsIntegrationService.prototype,
          'resetRegisteredTradingAddresses',
        )
        .mockImplementation(function () {
          return undefined;
        });
      const register = vi
        .spyOn(RewardsIntegrationService.prototype, 'registerTradingAddress')
        .mockResolvedValue(undefined);

      // A controller built with a messenger this test holds, so the
      // lifetime subscription registered in the constructor is observable.
      const messenger = createMockMessenger();
      const subscribed = new TestablePerpsController({
        messenger,
        state: getDefaultPerpsControllerState(),
        infrastructure: createMockInfrastructure(),
      });
      expect(subscribed).toBeDefined();

      const accountHandlers = (messenger.subscribe as Mock).mock.calls
        .filter(
          ([event]) => event === 'AccountsController:selectedAccountChange',
        )
        .map(([, handler]) => handler as () => void);
      expect(accountHandlers.length).toBeGreaterThan(0);

      accountHandlers.forEach((handler) => handler());

      // The session's registrations are dropped, and the new address announces
      // itself immediately — an order submitted straight after a switch, with
      // no preview in between, would otherwise go unattributed.
      expect(reset).toHaveBeenCalled();
      expect(register).toHaveBeenCalled();

      reset.mockRestore();
      register.mockRestore();
    });

    it('no longer approves a dedicated subscription builder', async () => {
      const approve = vi.fn().mockResolvedValue(true);
      mockProvider.approveSubscriptionBuilderFee = approve;
      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));

      // ADR 0064 replaced the dedicated builder with cloid marking, so this
      // stays a no-op rather than reaching the provider — even when the
      // provider still exposes the old approval method. It resolves `true`
      // because nothing needs approving; `false` would read as setup failure.
      await expect(controller.approveSubscriptionBuilderFee()).resolves.toBe(
        true,
      );
      expect(approve).not.toHaveBeenCalled();
    });

    it('exposes subscription benefits invalidation to clients', async () => {
      // The service is private to the controller, so a client detecting a
      // sign-out or profile switch can only reach it through this method.
      const invalidate = vi
        .spyOn(
          RewardsIntegrationService.prototype,
          'invalidateSubscriptionBenefits',
        )
        .mockImplementation(function () {
          return undefined;
        });

      controller.invalidateSubscriptionBenefits();

      expect(invalidate).toHaveBeenCalledTimes(1);

      invalidate.mockRestore();
    });

    it('omits the subscription waiver from the fee preview when no source is wired', async () => {
      const feeParams = {
        orderType: 'market' as const,
        isMaker: false,
        amount: '100000',
        symbol: 'BTC',
      };
      // The mocked infrastructure wires no `subscription` dependency, so the
      // real service reports `no-source` and the context field must be absent
      // rather than carrying a meaningless "not eligible".
      const getStatus = vi.spyOn(
        RewardsIntegrationService.prototype,
        'getSubscriptionFeeWaiverStatus',
      );

      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));

      await controller.calculateFees(feeParams);

      expect(getStatus).toHaveReturnedWith({
        eligible: false,
        reason: 'no-source',
      });
      const { context } = (
        mockMarketDataServiceInstance.calculateFees as Mock
      ).mock.calls.at(-1)?.[0];
      expect(context.subscriptionFeeWaiver).toBeUndefined();

      getStatus.mockRestore();
    });
  });

  describe('reportOrderToDataLake', () => {
    beforeEach(() => {
      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));
    });

    it('delegates to DataLakeService.reportOrder', async () => {
      const mockReportResult = {
        success: true,
        error: undefined,
      };

      vi.spyOn(mockDataLakeServiceInstance, 'reportOrder').mockResolvedValue(
        mockReportResult,
      );

      const orderParams = {
        action: 'open' as const,
        symbol: 'BTC',
        slPrice: 45000,
        tpPrice: 55000,
      };

      const result = await controller.testReportOrderToDataLake(
        orderParams,
        mockProvider,
      );

      expect(result).toEqual(mockReportResult);
      expect(mockDataLakeServiceInstance.reportOrder).toHaveBeenCalledWith({
        action: orderParams.action,
        symbol: orderParams.symbol,
        slPrice: orderParams.slPrice,
        tpPrice: orderParams.tpPrice,
        isTestnet: controller.state.isTestnet,
        context: expect.objectContaining({
          tracingContext: expect.any(Object),
          errorContext: expect.objectContaining({
            method: 'reportOrderToDataLake',
          }),
          stateManager: expect.any(Object),
        }),
        retryCount: undefined,
        _traceId: undefined,
      });
    });

    const selectMessengerAccount = (account: {
      address: `0x${string}`;
    }): void => {
      (controller.testMessenger().call as unknown as Mock).mockImplementation(
        (action: string) => {
          if (
            action ===
            'AccountTreeController:getAccountsFromSelectedAccountGroup'
          ) {
            return [account];
          }
          return undefined;
        },
      );
    };

    it('reports with the placement network and account when they still match', async () => {
      vi.spyOn(mockDataLakeServiceInstance, 'reportOrder').mockResolvedValue({
        success: true,
        error: undefined,
      });
      selectMessengerAccount(createMockEvmAccount());

      await controller.testReportOrderToDataLake(
        { action: 'open' as const, symbol: 'BTC' },
        mockProvider,
        {
          isTestnet: false,
          userAddress: createMockEvmAccount().address.toLowerCase(),
        },
      );

      expect(mockDataLakeServiceInstance.reportOrder).toHaveBeenCalledWith(
        expect.objectContaining({ isTestnet: false }),
      );
    });

    it('pins the deferred report to the placement network, not the current one', async () => {
      vi.spyOn(mockDataLakeServiceInstance, 'reportOrder').mockResolvedValue({
        success: true,
        error: undefined,
      });
      // The controller has since been toggled to testnet; the deferred
      // report must still carry the placement's mainnet flag.
      controller.testUpdate((state) => {
        state.isTestnet = true;
      });
      selectMessengerAccount(createMockEvmAccount());

      await controller.testReportOrderToDataLake(
        { action: 'open' as const, symbol: 'BTC' },
        mockProvider,
        {
          isTestnet: false,
          userAddress: createMockEvmAccount().address.toLowerCase(),
        },
      );

      expect(mockDataLakeServiceInstance.reportOrder).toHaveBeenCalledWith(
        expect.objectContaining({ isTestnet: false }),
      );
    });

    it('skips a deferred report when the selected account has changed', async () => {
      vi.spyOn(mockDataLakeServiceInstance, 'reportOrder');
      selectMessengerAccount({
        ...createMockEvmAccount(),
        address: '0x9999999999999999999999999999999999999999' as `0x${string}`,
      });

      const result = await controller.testReportOrderToDataLake(
        { action: 'open' as const, symbol: 'BTC' },
        mockProvider,
        {
          isTestnet: false,
          userAddress: createMockEvmAccount().address.toLowerCase(),
        },
      );

      expect(result).toEqual({
        success: false,
        error: 'Selected account changed since placement',
      });
      expect(mockDataLakeServiceInstance.reportOrder).not.toHaveBeenCalled();
    });

    describe('lighter', () => {
      const mockLighterProvider = {
        getNotificationAccountIndex: vi.fn().mockResolvedValue(9828),
      } as unknown as PerpsProvider;
      const lighterOrder = {
        action: 'open' as const,
        symbol: 'BTC',
        providerId: 'lighter' as const,
      };

      beforeEach(() => {
        (
          mockLighterProvider.getNotificationAccountIndex as Mock
        ).mockResolvedValue(9828);
        mockDataLakeServiceInstance.reportOrder.mockClear();
        mockLighterNotificationEnrollmentServiceInstance.enroll.mockReset();
        mockLighterNotificationEnrollmentServiceInstance.enroll.mockResolvedValue(
          {
            success: true,
          },
        );
      });

      it('enrolls the account instead of reporting to the orders endpoint', async () => {
        const result = await controller.testReportOrderToDataLake(
          lighterOrder,
          mockLighterProvider,
        );

        expect(result).toEqual({ success: true });
        expect(mockDataLakeServiceInstance.reportOrder).not.toHaveBeenCalled();
        const { isTestnet, getAccountIndex } =
          mockLighterNotificationEnrollmentServiceInstance.enroll.mock
            .calls[0][0];
        expect(isTestnet).toBe(controller.state.isTestnet);
        await expect(getAccountIndex()).resolves.toBe(9828);
      });

      it('enrolls the account of the provider that executed the order, not the active one', async () => {
        const activeProvider = {
          getNotificationAccountIndex: vi.fn().mockResolvedValue(1),
        } as unknown as PerpsProvider;
        controller.testSetProviders(new Map([['lighter', activeProvider]]));

        await controller.testReportOrderToDataLake(
          lighterOrder,
          mockLighterProvider,
        );

        const { getAccountIndex } =
          mockLighterNotificationEnrollmentServiceInstance.enroll.mock
            .calls[0][0];
        await expect(getAccountIndex()).resolves.toBe(9828);
        expect(
          activeProvider.getNotificationAccountIndex,
        ).not.toHaveBeenCalled();
      });

      it('keeps reporting hyperliquid orders to the orders endpoint', async () => {
        mockDataLakeServiceInstance.reportOrder.mockResolvedValue({
          success: true,
        });

        await controller.testReportOrderToDataLake(
          { ...lighterOrder, providerId: 'hyperliquid' },
          mockProvider,
        );

        expect(mockDataLakeServiceInstance.reportOrder).toHaveBeenCalledTimes(
          1,
        );
        expect(
          mockLighterNotificationEnrollmentServiceInstance.enroll,
        ).not.toHaveBeenCalled();
      });

      it('keeps reporting orders without a venue to the orders endpoint', async () => {
        mockDataLakeServiceInstance.reportOrder.mockResolvedValue({
          success: true,
        });

        await controller.testReportOrderToDataLake(
          { action: 'open', symbol: 'BTC' },
          mockProvider,
        );

        expect(mockDataLakeServiceInstance.reportOrder).toHaveBeenCalledTimes(
          1,
        );
        expect(
          mockLighterNotificationEnrollmentServiceInstance.enroll,
        ).not.toHaveBeenCalled();
      });

      it('fails the account index lookup when the executing provider cannot enroll', async () => {
        await controller.testReportOrderToDataLake(lighterOrder, mockProvider);

        const { getAccountIndex } =
          mockLighterNotificationEnrollmentServiceInstance.enroll.mock
            .calls[0][0];
        await expect(getAccountIndex()).rejects.toThrow(
          'Provider does not support notification enrollment',
        );
      });
    });
  });

  describe('durable-settlement surfacing (manual recoveries / recovered dispatches)', () => {
    it.each([
      ['review', 'account'],
      ['resolve', 'account'],
      ['acknowledge', 'account'],
      ['acknowledge', 'network'],
    ] as const)(
      'captures the issuing context before %s readiness across %s change',
      async (operation, drift) => {
        let selectedAccount = createMockEvmAccount();
        const call = vi.fn().mockImplementation((action: string) => {
          if (
            action ===
            'AccountTreeController:getAccountsFromSelectedAccountGroup'
          ) {
            return [selectedAccount];
          }
          if (action === 'RemoteFeatureFlagController:getState') {
            return { remoteFeatureFlags: {} };
          }
          return undefined;
        });
        controller = new TestablePerpsController({
          messenger: createMockMessenger({ call }),
          state: getDefaultPerpsControllerState(),
          infrastructure: createMockInfrastructure(),
        });
        const invoked = vi.fn().mockResolvedValue({
          status: 'unsupported',
          providerId: 'hyperliquid',
          success: false,
          error: 'unsupported',
          reason: 'unsupported',
        });
        const provider = Object.assign(mockProvider, {
          reviewRecoveryVenue: invoked,
          resolveRecoveryProtection: invoked,
          acknowledgeRecoveredDispatch: invoked,
        });
        vi.mocked(HyperLiquidProvider).mockImplementationOnce(function () {
          return provider;
        });
        const entered = createDeferred<void>();
        const release = createDeferred<void>();
        vi.mocked(mockWait).mockImplementationOnce(() => {
          entered.resolve();
          return release.promise;
        });
        const initialization = controller.init();
        await entered.promise;
        const pending =
          operation === 'acknowledge'
            ? controller.acknowledgeRecoveredDispatch('42:nohash')
            : operation === 'review'
              ? controller.reviewRecoveryVenue()
              : controller.resolveRecoveryProtection({
                  symbol: 'BTC',
                  recoveryId: 'opaque',
                });
        const observed = pending.catch((error: unknown) => error);
        if (drift === 'account') {
          selectedAccount = {
            ...selectedAccount,
            address: '0x9999999999999999999999999999999999999999',
          };
        } else {
          controller.testUpdate((state) => {
            state.isTestnet = !state.isTestnet;
          });
        }
        release.resolve();
        await initialization;
        expect(await observed).toBeInstanceOf(Error);
        expect(invoked).not.toHaveBeenCalled();
      },
    );

    it.each(['settled', 'unresolved', 'throw', 'stale'] as const)(
      'balances the explicit recovery trace for %s',
      async (outcome) => {
        markControllerAsInitialized();
        controller.testUpdate((state) => {
          state.lastUpdateTimestamp = 1;
        });
        const failure = new Error('Provider recovery failed');
        const invoked = vi.fn(async () => {
          if (outcome === 'throw') {
            throw failure;
          }
          if (outcome === 'stale') {
            controller.testUpdate((state) => {
              state.isTestnet = !state.isTestnet;
            });
          }
          return {
            status:
              outcome === 'unresolved'
                ? ('unresolved' as const)
                : ('settled' as const),
            providerId: 'hyperliquid' as const,
            success: outcome !== 'unresolved',
          };
        });
        controller.testSetProviders(
          new Map([
            [
              'hyperliquid',
              { ...mockProvider, resolveRecoveryProtection: invoked },
            ],
          ]),
        );
        const errors: unknown[] = [];
        for (let invocation = 0; invocation < 2; invocation += 1) {
          await controller
            .resolveRecoveryProtection({ symbol: 'BTC', recoveryId: 'opaque' })
            .catch((error: unknown) => {
              errors.push(error);
            });
        }
        const traces = vi
          .mocked(mockInfrastructure.tracer.trace)
          .mock.calls.filter(
            ([entry]) => entry.name === PerpsTraceNames.UpdateTpsl,
          );
        const ends = vi
          .mocked(mockInfrastructure.tracer.endTrace)
          .mock.calls.filter(
            ([entry]) => entry.name === PerpsTraceNames.UpdateTpsl,
          );
        expect(traces).toHaveLength(2);
        expect(traces[0]?.[0].op).toBe(PerpsTraceOperations.PositionManagement);
        expect(ends).toHaveLength(2);
        expect(traces[0]?.[0].id).not.toBe(traces[1]?.[0].id);
        expect(ends.map(([entry]) => entry.id)).toStrictEqual(
          traces.map(([entry]) => entry.id),
        );
        expect(controller.state.lastUpdateTimestamp === 1).toBe(
          outcome !== 'settled',
        );
        expect(errors).toHaveLength(
          outcome === 'throw' || outcome === 'stale' ? 2 : 0,
        );
        expect(errors[0]).toBe(outcome === 'throw' ? failure : errors[0]);
      },
    );

    it.each(['settled', 'unresolved', 'unsupported'] as const)(
      'refreshes state only for a successful settled recovery (%s)',
      async (status) => {
        markControllerAsInitialized();
        controller.testUpdate((state) => {
          state.lastUpdateTimestamp = 1;
        });
        const resolveRecoveryProtection = vi.fn().mockResolvedValue({
          status,
          providerId: 'hyperliquid',
          success: status === 'settled',
        });
        controller.testSetProviders(
          new Map([
            ['hyperliquid', { ...mockProvider, resolveRecoveryProtection }],
          ]),
        );
        await controller.resolveRecoveryProtection({
          symbol: 'BTC',
          recoveryId: 'opaque',
        });
        expect(controller.state.lastUpdateTimestamp === 1).toBe(
          status !== 'settled',
        );
      },
    );

    it.each(['getAttachedOrderGroups', 'reviewAttachedOrderGroups'] as const)(
      'fences attached %s results after the issuing network changes',
      async (method) => {
        markControllerAsInitialized();
        const entered = createDeferred<void>();
        const release = createDeferred<void>();
        const read = vi.fn(async () => {
          entered.resolve();
          await release.promise;
          return [];
        });
        controller.testSetProviders(
          new Map([['hyperliquid', { ...mockProvider, [method]: read }]]),
        );
        const pending = controller[method]();
        const rejected = expect(pending).rejects.toThrow(
          PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE,
        );
        await entered.promise;
        controller.testUpdate((state) => {
          state.isTestnet = !state.isTestnet;
        });
        release.resolve();
        await rejected;
        expect(read).toHaveBeenCalledTimes(1);
      },
    );

    it('reports unsupported strict review and selected recovery without calling ordinary trading reads', async () => {
      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));
      expect(await controller.reviewRecoveryVenue()).toMatchObject({
        status: 'unsupported',
        providerId: 'hyperliquid',
      });
      expect(
        await controller.resolveRecoveryProtection({
          symbol: 'BTC',
          recoveryId: 'opaque',
        }),
      ).toMatchObject({
        status: 'unsupported',
        providerId: 'hyperliquid',
        success: false,
      });
      expect(mockProvider.getPositions).not.toHaveBeenCalled();
      expect(mockProvider.updatePositionTPSL).not.toHaveBeenCalled();
    });

    it.each(['review', 'resolve', 'acknowledge'] as const)(
      'rejects %s results after the issuing network context changes',
      async (operation) => {
        markControllerAsInitialized();
        const entered = createDeferred<void>();
        const release = createDeferred<void>();
        const call = vi.fn(async () => {
          entered.resolve();
          await release.promise;
          return {
            status: 'unsupported' as const,
            providerId: 'hyperliquid' as const,
            success: false as const,
            error: 'unsupported',
            reason: 'unsupported',
          };
        });
        controller.testSetProviders(
          new Map([
            [
              'hyperliquid',
              {
                ...mockProvider,
                reviewRecoveryVenue: call,
                resolveRecoveryProtection: call,
                acknowledgeRecoveredDispatch: async () => {
                  await call();
                },
              },
            ],
          ]),
        );
        const pending =
          operation === 'acknowledge'
            ? controller.acknowledgeRecoveredDispatch('42:nohash')
            : operation === 'review'
              ? controller.reviewRecoveryVenue()
              : controller.resolveRecoveryProtection({
                  symbol: 'BTC',
                  recoveryId: 'opaque',
                });
        const rejected = expect(pending).rejects.toThrow(
          PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE,
        );
        await entered.promise;
        controller.testUpdate((state) => {
          state.isTestnet = !state.isTestnet;
        });
        release.resolve();
        await rejected;
      },
    );

    it.each(['reconcile', 'listing'] as const)(
      'rejects reconciliation issued during toggle cleanup before replacement %s work',
      async (capability) => {
        await controller.getMarkets({ standalone: true });
        markControllerAsInitialized();
        controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));
        expect(controller.testHasStandaloneProvider()).toBe(true);

        const cleanupStarted = createDeferred<void>();
        const releaseCleanup = createDeferred<void>();
        mockProvider.disconnect.mockImplementationOnce(async () => {
          cleanupStarted.resolve();
          await releaseCleanup.promise;
          return { success: true };
        });
        const reconcile = vi.fn().mockResolvedValue([]);
        const listing = vi.fn().mockResolvedValue([]);
        const replacement = Object.assign(createMockHyperLiquidProvider(), {
          getRecoveredDispatches: listing,
          ...(capability === 'reconcile'
            ? { reconcileRecoveredDispatches: reconcile }
            : {}),
        });
        vi.mocked(HyperLiquidProvider).mockImplementationOnce(function () {
          return replacement;
        });
        const initializationStarted = createDeferred<void>();
        const releaseInitialization = createDeferred<void>();
        vi.mocked(mockWait).mockImplementationOnce(() => {
          initializationStarted.resolve();
          return releaseInitialization.promise;
        });

        const toggle = controller.toggleTestnet();
        await cleanupStarted.promise;
        expect(controller.state.isTestnet).toBe(false);
        const pending = controller.reconcileRecoveredDispatches();
        const rejection = expect(pending).rejects.toThrow(
          PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE,
        );
        expect(reconcile).not.toHaveBeenCalled();
        expect(listing).not.toHaveBeenCalled();

        releaseCleanup.resolve();
        await initializationStarted.promise;
        expect(controller.state.isTestnet).toBe(true);
        expect(controller.state.initializationState).toBe(
          InitializationState.Initializing,
        );
        expect(reconcile).not.toHaveBeenCalled();
        expect(listing).not.toHaveBeenCalled();
        releaseInitialization.resolve();
        await expect(toggle).resolves.toStrictEqual({
          success: true,
          isTestnet: true,
        });
        await rejection;
        expect(reconcile).not.toHaveBeenCalled();
        expect(listing).not.toHaveBeenCalled();
      },
    );

    it.each(['reconcile', 'listing'] as const)(
      'rejects an account change during initialization before provider %s work',
      async (capability) => {
        let selectedAccount = createMockEvmAccount();
        const selectedAccountCall = vi.fn();
        selectedAccountCall.mockImplementation((action: string) => {
          if (
            action ===
            'AccountTreeController:getAccountsFromSelectedAccountGroup'
          ) {
            return [selectedAccount];
          }
          if (action === 'RemoteFeatureFlagController:getState') {
            return { remoteFeatureFlags: {} };
          }
          return undefined;
        });
        controller = new TestablePerpsController({
          messenger: createMockMessenger({
            call: selectedAccountCall,
          }),
          state: getDefaultPerpsControllerState(),
          infrastructure: mockInfrastructure,
        });
        const reconcile = vi.fn().mockResolvedValue([]);
        const listing = vi.fn().mockResolvedValue([]);
        const provider = Object.assign(mockProvider, {
          getRecoveredDispatches: listing,
          ...(capability === 'reconcile'
            ? { reconcileRecoveredDispatches: reconcile }
            : {}),
        });
        vi.mocked(HyperLiquidProvider).mockImplementationOnce(function () {
          return provider;
        });
        const initializationStarted = createDeferred<void>();
        const releaseInitialization = createDeferred<void>();
        vi.mocked(mockWait).mockImplementationOnce(() => {
          initializationStarted.resolve();
          return releaseInitialization.promise;
        });

        const initialization = controller.init();
        await initializationStarted.promise;
        const pending = controller.reconcileRecoveredDispatches();
        const rejection = expect(pending).rejects.toThrow(
          PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE,
        );
        selectedAccount = {
          ...selectedAccount,
          address: '0x9999999999999999999999999999999999999999',
        };
        expect(reconcile).not.toHaveBeenCalled();
        expect(listing).not.toHaveBeenCalled();
        releaseInitialization.resolve();
        await initialization;
        await rejection;
        expect(reconcile).not.toHaveBeenCalled();
        expect(listing).not.toHaveBeenCalled();
      },
    );

    it.each(['reconcile', 'listing', 'none'] as const)(
      'waits for same-context initialization before the %s recovery capability',
      async (capability) => {
        const rows = [
          {
            recoveryId: 'pending',
            kind: 13,
            intent: 'withdraw',
            txHash: null,
            outcome: 'unknown' as const,
            evidence: 'unresolved-dispatch',
            acknowledgeable: false,
          },
        ];
        const reconcile = vi.fn().mockResolvedValue(rows);
        const listing = vi.fn().mockResolvedValue(rows);
        const provider = Object.assign(mockProvider, {
          ...(capability !== 'none' ? { getRecoveredDispatches: listing } : {}),
          ...(capability === 'reconcile'
            ? { reconcileRecoveredDispatches: reconcile }
            : {}),
        });
        vi.mocked(HyperLiquidProvider).mockImplementationOnce(function () {
          return provider;
        });
        const initializationStarted = createDeferred<void>();
        const releaseInitialization = createDeferred<void>();
        vi.mocked(mockWait).mockImplementationOnce(() => {
          initializationStarted.resolve();
          return releaseInitialization.promise;
        });
        const initialization = controller.init();
        await initializationStarted.promise;
        let settled = false;
        const pending = controller
          .reconcileRecoveredDispatches()
          .then((result) => {
            settled = true;
            return result;
          });
        await Promise.resolve();
        expect(settled).toBe(false);
        expect(reconcile).not.toHaveBeenCalled();
        expect(listing).not.toHaveBeenCalled();
        releaseInitialization.resolve();
        await initialization;
        await expect(pending).resolves.toStrictEqual(
          capability === 'none' ? [] : rows,
        );
        expect(reconcile).toHaveBeenCalledTimes(
          capability === 'reconcile' ? 1 : 0,
        );
        expect(listing).toHaveBeenCalledTimes(capability === 'listing' ? 1 : 0);
      },
    );

    it('registers the reconciliation messenger action during initialization', async () => {
      const register = vi.fn();
      controller = new TestablePerpsController({
        messenger: createMockMessenger({
          registerMethodActionHandlers: register,
        }),
        state: getDefaultPerpsControllerState(),
        infrastructure: createMockInfrastructure(),
      });
      markControllerAsInitialized();
      await controller.init();
      expect(register).toHaveBeenCalledWith(
        controller,
        expect.arrayContaining(['reconcileRecoveredDispatches']),
      );
    });

    it('reconciles through the active provider, falls back to listing and propagates errors', async () => {
      markControllerAsInitialized();
      const rows = [
        {
          recoveryId: 'pending',
          kind: 13,
          intent: 'withdraw',
          txHash: null,
          outcome: 'unknown' as const,
          evidence: 'unresolved-dispatch',
          acknowledgeable: false,
        },
      ];
      const listing = vi.fn().mockResolvedValue(rows);
      const reconcile = vi.fn().mockResolvedValue(rows);
      controller.testSetProviders(
        new Map([
          [
            'hyperliquid',
            {
              ...mockProvider,
              getRecoveredDispatches: listing,
              reconcileRecoveredDispatches: reconcile,
            },
          ],
        ]),
      );
      expect(await controller.reconcileRecoveredDispatches()).toStrictEqual(
        rows,
      );
      expect(reconcile).toHaveBeenCalledTimes(1);
      expect(listing).not.toHaveBeenCalled();
      reconcile.mockRejectedValueOnce(new Error('recovery failed'));
      await expect(controller.reconcileRecoveredDispatches()).rejects.toThrow(
        'recovery failed',
      );
      controller.testSetProviders(
        new Map([
          ['hyperliquid', { ...mockProvider, getRecoveredDispatches: listing }],
        ]),
      );
      expect(await controller.reconcileRecoveredDispatches()).toStrictEqual(
        rows,
      );
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));
      expect(await controller.reconcileRecoveredDispatches()).toStrictEqual([]);
    });

    it('returns empty lists when the active provider has no durable settlement state', async () => {
      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));
      expect(await controller.getPendingManualRecoveries()).toStrictEqual([]);
      expect(await controller.getRecoveredDispatches()).toStrictEqual([]);
      await expect(
        controller.acknowledgeRecoveredDispatch('42:abcd'),
      ).rejects.toThrow('no recovered dispatches');
    });

    it('routes to the active provider when it implements the durable-settlement contract', async () => {
      const pending = [
        {
          symbol: 'BTC',
          settlementKey: '0xabc:28:7:BTC',
          recordedAt: 5,
          reason: 'why',
          priorIntent: 'replace' as const,
          survivingOrderIds: ['9'],
          actionNeeded: 'do the thing',
        },
      ];
      const outcomes = [
        {
          recoveryId: '42:abcd',
          kind: 13,
          intent: 'withdraw:25',
          txHash: 'abcd',
          outcome: 'succeeded' as const,
          evidence: 'tx-status:3',
        },
      ];
      const durableProvider = {
        ...mockProvider,
        getPendingManualRecoveries: vi.fn().mockResolvedValue(pending),
        getRecoveredDispatches: vi.fn().mockResolvedValue(outcomes),
        acknowledgeRecoveredDispatch: vi.fn().mockResolvedValue(undefined),
      } as unknown as PerpsProvider;
      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', durableProvider]]));
      expect(await controller.getPendingManualRecoveries()).toStrictEqual(
        pending,
      );
      expect(await controller.getRecoveredDispatches()).toStrictEqual(outcomes);
      await controller.acknowledgeRecoveredDispatch('42:abcd');
      expect(
        (
          durableProvider as unknown as {
            acknowledgeRecoveredDispatch: Mock;
          }
        ).acknowledgeRecoveredDispatch,
      ).toHaveBeenCalledWith('42:abcd');
    });
  });

  describe('fetchHistoricalCandles', () => {
    beforeEach(() => {
      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));
    });

    it('forwards providerId to the market data service', async () => {
      const candleData = { symbol: 'BTC', interval: '1h', candles: [] };
      mockMarketDataServiceInstance.fetchHistoricalCandles.mockResolvedValue(
        candleData,
      );

      const result = await controller.fetchHistoricalCandles({
        symbol: 'BTC',
        interval: CandlePeriod.OneHour,
        limit: 50,
        providerId: 'lighter',
      });

      expect(result).toBe(candleData);
      expect(
        mockMarketDataServiceInstance.fetchHistoricalCandles,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          provider: mockProvider,
          symbol: 'BTC',
          interval: '1h',
          limit: 50,
          providerId: 'lighter',
        }),
      );
    });
  });

  describe('getAvailableDexs', () => {
    beforeEach(() => {
      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));
    });

    it('returns available HIP-3 DEXs from provider', async () => {
      const mockDexs = ['dex1', 'dex2', 'dex3'];
      vi.spyOn(
        mockMarketDataServiceInstance,
        'getAvailableDexs',
      ).mockResolvedValue(mockDexs);

      const result = await controller.getAvailableDexs();

      expect(result).toEqual(mockDexs);
      expect(
        mockMarketDataServiceInstance.getAvailableDexs,
      ).toHaveBeenCalledWith({
        provider: mockProvider,
        params: undefined,
        context: expect.any(Object),
      });
    });

    it('passes filter parameters to provider', async () => {
      const mockDexs = ['dex1'];
      const filterParams = {} as GetAvailableDexsParams;
      vi.spyOn(
        mockMarketDataServiceInstance,
        'getAvailableDexs',
      ).mockResolvedValue(mockDexs);

      const result = await controller.getAvailableDexs(filterParams);

      expect(result).toEqual(mockDexs);
      expect(
        mockMarketDataServiceInstance.getAvailableDexs,
      ).toHaveBeenCalledWith({
        provider: mockProvider,
        params: filterParams,
        context: expect.any(Object),
      });
    });

    it('throws error when provider does not support HIP-3', async () => {
      vi.spyOn(
        mockMarketDataServiceInstance,
        'getAvailableDexs',
      ).mockRejectedValue(new Error('Provider does not support HIP-3 DEXs'));

      await expect(controller.getAvailableDexs()).rejects.toThrow(
        'Provider does not support HIP-3 DEXs',
      );
    });
  });

  describe('depositWithConfirmation', () => {
    const mockTransaction = {
      from: '0x1234567890123456789012345678901234567890',
      to: '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd',
      value: '0x0',
      data: '0x',
      gas: '0x186a0',
    };

    const mockDepositId = 'deposit-123';
    const mockAssetChainId = '0x1';
    const mockNetworkClientId = 'mainnet';
    const mockTransactionMeta = { id: 'tx-meta-123' };
    const mockTxHash = '0xhash123';

    let depositInfrastructure: Mocked<PerpsPlatformDependencies>;
    let depositController: TestablePerpsController;
    let depositMockCall: Mock;

    beforeEach(async () => {
      // Mock DepositService
      vi.spyOn(
        mockDepositServiceInstance,
        'prepareTransaction',
      ).mockResolvedValue({
        transaction: mockTransaction,
        assetChainId: mockAssetChainId,
        currentDepositId: mockDepositId,
        providerId: 'hyperliquid',
      });

      // Create infrastructure mock (controllers no longer on infra)
      depositInfrastructure = createMockInfrastructure();

      // Create messenger mock that handles network + transaction + account controller calls
      depositMockCall = vi
        .fn()
        .mockImplementation((action: string, ..._args: unknown[]) => {
          if (action === 'RemoteFeatureFlagController:getState') {
            return {
              remoteFeatureFlags: {
                perpsPerpTradingGeoBlockedCountriesV2: { blockedRegions: [] },
              },
            };
          }
          if (
            action ===
            'AccountTreeController:getAccountsFromSelectedAccountGroup'
          ) {
            return [
              {
                address: '0x1234567890123456789012345678901234567890',
                type: 'eip155:eoa',
              },
            ];
          }
          if (action === 'NetworkController:findNetworkClientIdByChainId') {
            return mockNetworkClientId;
          }
          if (action === 'TransactionController:addTransaction') {
            return Promise.resolve({
              result: Promise.resolve(mockTxHash),
              transactionMeta: mockTransactionMeta,
            });
          }
          return undefined;
        });

      // Create a controller with the custom infrastructure for this test suite
      depositController = new TestablePerpsController({
        messenger: createMockMessenger({ call: depositMockCall }),
        state: getDefaultPerpsControllerState(),
        infrastructure: depositInfrastructure,
      });

      // Drain the async eligibility chain started in the constructor
      // (RemoteFeatureFlagController:getState → refreshEligibility →
      // GeolocationController:getGeolocation) so its messenger calls do not
      // leak into per-test assertions on depositMockCall. Microtask ordering
      // differs between Node versions, so without this drain the chain can
      // bleed into the recorded call list on CI (Node 18) while passing
      // locally (Node 22).
      await new Promise((resolve) => setImmediate(resolve));
      depositMockCall.mockClear();
    });

    afterEach(() => {
      vi.clearAllMocks();
      mockAddTransaction.mockClear();
    });

    it('returns promise result', async () => {
      depositController.testMarkInitialized();
      depositController.testSetProviders(
        new Map([['hyperliquid', mockProvider]]),
      );

      const result = await depositController.depositWithConfirmation({
        amount: '100',
      });

      expect(result).toEqual({
        result: expect.any(Promise),
      });
    });

    it('delegates to DepositService.prepareTransaction', async () => {
      depositController.testMarkInitialized();
      depositController.testSetProviders(
        new Map([['hyperliquid', mockProvider]]),
      );

      await depositController.depositWithConfirmation({ amount: '100' });

      expect(
        mockDepositServiceInstance.prepareTransaction,
      ).toHaveBeenCalledWith({
        provider: mockProvider,
      });
    });

    it('forwards an explicit deposit venue to transaction preparation', async () => {
      depositController.testMarkInitialized();
      depositController.testSetProviders(
        new Map([['hyperliquid', mockProvider]]),
      );

      await depositController.depositWithConfirmation({
        amount: '100',
        providerId: 'lighter',
      });

      expect(
        mockDepositServiceInstance.prepareTransaction,
      ).toHaveBeenCalledWith({
        provider: mockProvider,
        providerId: 'lighter',
      });
    });

    it('calls NetworkController:findNetworkClientIdByChainId with correct chainId', async () => {
      depositController.testMarkInitialized();
      depositController.testSetProviders(
        new Map([['hyperliquid', mockProvider]]),
      );

      await depositController.depositWithConfirmation({ amount: '100' });

      expect(depositMockCall).toHaveBeenCalledWith(
        'NetworkController:findNetworkClientIdByChainId',
        mockAssetChainId,
      );
    });

    it('calls TransactionController:addTransaction with prepared transaction', async () => {
      depositController.testMarkInitialized();
      depositController.testSetProviders(
        new Map([['hyperliquid', mockProvider]]),
      );

      await depositController.depositWithConfirmation({ amount: '100' });

      expect(depositMockCall).toHaveBeenCalledWith(
        'TransactionController:addTransaction',
        mockTransaction,
        {
          networkClientId: mockNetworkClientId,
          origin: 'metamask',
          type: 'perpsDeposit',
          skipInitialGasEstimate: true,
          isInternal: true,
        },
      );
    });

    it('throws error when controller not initialized', async () => {
      depositController.testSetInitialized(false);

      await expect(
        depositController.depositWithConfirmation({ amount: '100' }),
      ).rejects.toThrow('CLIENT_NOT_INITIALIZED');
    });

    it('throws error when no active provider', async () => {
      depositController.testMarkInitialized();
      depositController.testSetProviders(new Map());

      await expect(
        depositController.depositWithConfirmation({ amount: '100' }),
      ).rejects.toThrow();
    });

    it('propagates DepositService errors', async () => {
      depositController.testMarkInitialized();
      depositController.testSetProviders(
        new Map([['hyperliquid', mockProvider]]),
      );
      const mockError = new Error('Deposit service failed');
      vi.spyOn(
        mockDepositServiceInstance,
        'prepareTransaction',
      ).mockRejectedValue(mockError);

      await expect(
        depositController.depositWithConfirmation({ amount: '100' }),
      ).rejects.toThrow('Deposit service failed');
      expect(depositInfrastructure.logger.error).toHaveBeenCalledWith(
        mockError,
        expect.objectContaining({
          tags: expect.objectContaining({
            feature: 'perps',
            operation: 'financial_operations',
            action: 'financial_deposit',
          }),
          context: {
            name: 'PerpsController',
            data: expect.objectContaining({
              method: 'depositWithConfirmation',
            }),
          },
        }),
      );
    });

    it('propagates NetworkController:findNetworkClientIdByChainId errors', async () => {
      depositController.testMarkInitialized();
      depositController.testSetProviders(
        new Map([['hyperliquid', mockProvider]]),
      );
      const mockError = new Error('Network client not found');
      depositMockCall.mockImplementation(
        (action: string, ..._args: unknown[]) => {
          if (
            action ===
            'AccountTreeController:getAccountsFromSelectedAccountGroup'
          ) {
            return [
              {
                address: '0x1234567890123456789012345678901234567890',
                type: 'eip155:eoa',
              },
            ];
          }
          if (action === 'NetworkController:findNetworkClientIdByChainId') {
            throw mockError;
          }
          if (action === 'RemoteFeatureFlagController:getState') {
            return { remoteFeatureFlags: {} };
          }
          return undefined;
        },
      );

      await expect(
        depositController.depositWithConfirmation({ amount: '100' }),
      ).rejects.toThrow('Network client not found');
    });

    it('marks deposit request as failed when networkClientId is not found', async () => {
      depositController.testMarkInitialized();
      depositController.testSetProviders(
        new Map([['hyperliquid', mockProvider]]),
      );
      depositMockCall.mockImplementation(
        (action: string, ..._args: unknown[]) => {
          if (
            action ===
            'AccountTreeController:getAccountsFromSelectedAccountGroup'
          ) {
            return [
              {
                address: '0x1234567890123456789012345678901234567890',
                type: 'eip155:eoa',
              },
            ];
          }
          if (action === 'NetworkController:findNetworkClientIdByChainId') {
            return undefined;
          }
          if (action === 'RemoteFeatureFlagController:getState') {
            return { remoteFeatureFlags: {} };
          }
          return undefined;
        },
      );

      await expect(
        depositController.depositWithConfirmation({ amount: '100' }),
      ).rejects.toThrow('No network client found for chain');

      // Verify the deposit request was marked as failed, not left as pending
      const depositRequest = depositController.state.depositRequests.find(
        (req) => req.id === mockDepositId,
      );
      expect(depositRequest).toBeDefined();
      expect(depositRequest?.status).toBe('failed');
      expect(depositRequest?.success).toBe(false);
    });

    it('propagates TransactionController:addTransaction errors', async () => {
      depositController.testMarkInitialized();
      depositController.testSetProviders(
        new Map([['hyperliquid', mockProvider]]),
      );
      const mockError = new Error('Transaction failed');
      depositMockCall.mockImplementation(
        (action: string, ..._args: unknown[]) => {
          if (
            action ===
            'AccountTreeController:getAccountsFromSelectedAccountGroup'
          ) {
            return [
              {
                address: '0x1234567890123456789012345678901234567890',
                type: 'eip155:eoa',
              },
            ];
          }
          if (action === 'TransactionController:addTransaction') {
            return Promise.reject(mockError);
          }
          if (action === 'NetworkController:findNetworkClientIdByChainId') {
            return mockNetworkClientId;
          }
          if (action === 'RemoteFeatureFlagController:getState') {
            return { remoteFeatureFlags: {} };
          }
          return undefined;
        },
      );

      await expect(
        depositController.depositWithConfirmation({ amount: '100' }),
      ).rejects.toThrow('Transaction failed');
    });

    it('clears transaction ID when error occurs and not user cancellation', async () => {
      depositController.testMarkInitialized();
      depositController.testSetProviders(
        new Map([['hyperliquid', mockProvider]]),
      );
      depositController.testUpdate((state) => {
        state.lastDepositTransactionId = 'old-tx-id';
      });
      const mockError = new Error('Network error');
      depositMockCall.mockImplementation(
        (action: string, ..._args: unknown[]) => {
          if (
            action ===
            'AccountTreeController:getAccountsFromSelectedAccountGroup'
          ) {
            return [
              {
                address: '0x1234567890123456789012345678901234567890',
                type: 'eip155:eoa',
              },
            ];
          }
          if (action === 'TransactionController:addTransaction') {
            return Promise.reject(mockError);
          }
          if (action === 'NetworkController:findNetworkClientIdByChainId') {
            return mockNetworkClientId;
          }
          if (action === 'RemoteFeatureFlagController:getState') {
            return { remoteFeatureFlags: {} };
          }
          return undefined;
        },
      );

      await expect(
        depositController.depositWithConfirmation({ amount: '100' }),
      ).rejects.toThrow('Network error');

      expect(depositController.state.lastDepositTransactionId).toBeNull();
    });

    it('preserves state when user cancels transaction', async () => {
      depositController.testMarkInitialized();
      depositController.testSetProviders(
        new Map([['hyperliquid', mockProvider]]),
      );
      depositController.testUpdate((state) => {
        state.lastDepositTransactionId = 'old-tx-id';
      });
      const mockError = new Error('User denied transaction signature');
      depositMockCall.mockImplementation(
        (action: string, ..._args: unknown[]) => {
          if (
            action ===
            'AccountTreeController:getAccountsFromSelectedAccountGroup'
          ) {
            return [
              {
                address: '0x1234567890123456789012345678901234567890',
                type: 'eip155:eoa',
              },
            ];
          }
          if (action === 'TransactionController:addTransaction') {
            return Promise.reject(mockError);
          }
          if (action === 'NetworkController:findNetworkClientIdByChainId') {
            return mockNetworkClientId;
          }
          if (action === 'RemoteFeatureFlagController:getState') {
            return { remoteFeatureFlags: {} };
          }
          return undefined;
        },
      );

      await expect(
        depositController.depositWithConfirmation({ amount: '100' }),
      ).rejects.toThrow('User denied');

      // When user cancels, transaction ID is not cleared
      expect(depositController.state.lastDepositTransactionId).toBe(
        'old-tx-id',
      );
    });

    it('clears stale deposit results before transaction', async () => {
      depositController.testMarkInitialized();
      depositController.testSetProviders(
        new Map([['hyperliquid', mockProvider]]),
      );
      depositController.testUpdate((state) => {
        state.lastDepositResult = {
          success: true,
          txHash: '0xold',
          amount: '50',
          asset: 'USDC',
          timestamp: Date.now() - 1000,
          error: '',
        };
      });

      const { result } = await depositController.depositWithConfirmation({
        amount: '100',
      });

      await result;

      // After promise resolves, lastDepositResult is set with new result
      expect(depositController.state.lastDepositResult).toBeTruthy();
      expect(depositController.state.lastDepositResult?.success).toBe(true);
    });

    it('updates state with transaction details', async () => {
      depositController.testMarkInitialized();
      depositController.testSetProviders(
        new Map([['hyperliquid', mockProvider]]),
      );

      await depositController.depositWithConfirmation({ amount: '100' });

      expect(depositController.state.lastDepositTransactionId).toBe(
        'tx-meta-123',
      );
    });

    it('stores depositId from service immediately', async () => {
      depositController.testMarkInitialized();
      depositController.testSetProviders(
        new Map([['hyperliquid', mockProvider]]),
      );

      await depositController.depositWithConfirmation({ amount: '100' });

      expect(depositController.state.depositRequests[0].id).toBe(mockDepositId);
    });

    it('attributes the deposit record to the venue whose route was chosen', async () => {
      depositController.testMarkInitialized();
      depositController.testSetProviders(
        new Map([['hyperliquid', mockProvider]]),
      );
      vi.mocked(
        mockDepositServiceInstance.prepareTransaction,
      ).mockResolvedValueOnce({
        transaction: mockTransaction,
        assetChainId: mockAssetChainId,
        currentDepositId: mockDepositId,
        providerId: 'lighter' as const,
      });

      await depositController.depositWithConfirmation({ amount: '100' });

      // The venue returned by preparation stays fixed through completion.
      expect(depositController.state.depositRequests[0].providerId).toBe(
        'lighter',
      );
    });

    it('keeps the executing direct venue when the active provider changes during preparation', async () => {
      depositController.testMarkInitialized();
      depositController.testSetProviders(
        new Map([['hyperliquid', mockProvider]]),
      );
      const started = createDeferred<void>();
      const release = createDeferred<void>();
      mockDepositServiceInstance.prepareTransaction.mockImplementationOnce(
        async () => {
          started.resolve();
          await release.promise;
          return {
            transaction: mockTransaction,
            assetChainId: mockAssetChainId,
            currentDepositId: mockDepositId,
            providerId: 'hyperliquid',
          };
        },
      );

      const deposit = depositController.depositWithConfirmation({
        amount: '100',
      });
      await started.promise;
      depositController.testUpdate((state) => {
        state.activeProvider = 'lighter';
      });
      release.resolve();
      await deposit;

      expect(depositController.state.activeProvider).toBe('lighter');
      expect(depositController.state.depositRequests[0].providerId).toBe(
        'hyperliquid',
      );
    });

    it('omits venue attribution when preparation cannot resolve a venue', async () => {
      depositController.testMarkInitialized();
      depositController.testSetProviders(
        new Map([['hyperliquid', mockProvider]]),
      );
      mockDepositServiceInstance.prepareTransaction.mockResolvedValueOnce({
        transaction: mockTransaction,
        assetChainId: mockAssetChainId,
        currentDepositId: mockDepositId,
      });

      await depositController.depositWithConfirmation({ amount: '100' });

      expect(depositController.state.depositRequests[0]).not.toHaveProperty(
        'providerId',
      );
    });

    it('delegates to DepositService with provider', async () => {
      depositController.testMarkInitialized();
      depositController.testSetProviders(
        new Map([['hyperliquid', mockProvider]]),
      );

      await depositController.depositWithConfirmation({ amount: '100' });

      expect(
        mockDepositServiceInstance.prepareTransaction,
      ).toHaveBeenCalledWith({
        provider: mockProvider,
      });
    });

    it('adds deposit request to tracking initially as pending', async () => {
      depositController.testMarkInitialized();
      depositController.testSetProviders(
        new Map([['hyperliquid', mockProvider]]),
      );

      await depositController.depositWithConfirmation({ amount: '100' });

      expect(depositController.state.depositRequests).toHaveLength(1);
      expect(depositController.state.depositRequests[0].id).toBe(mockDepositId);
      expect(depositController.state.depositRequests[0].amount).toBe('100');
      expect(depositController.state.depositRequests[0].asset).toBe('USDC');
    });

    it('uses default amount when not provided', async () => {
      depositController.testMarkInitialized();
      depositController.testSetProviders(
        new Map([['hyperliquid', mockProvider]]),
      );

      await depositController.depositWithConfirmation();

      expect(depositController.state.depositRequests[0].amount).toBe('0');
    });

    it('updates deposit request to completed when transaction succeeds', async () => {
      depositController.testMarkInitialized();
      depositController.testSetProviders(
        new Map([['hyperliquid', mockProvider]]),
      );

      const { result } = await depositController.depositWithConfirmation({
        amount: '100',
      });

      await result;

      // After promise resolves, deposit request is marked as completed
      expect(depositController.state.depositRequests[0].status).toBe(
        'completed',
      );
      expect(depositController.state.depositRequests[0].success).toBe(true);
      expect(depositController.state.depositRequests[0].txHash).toBe(
        mockTxHash,
      );
    });

    it('handles concurrent deposit operations without data corruption', async () => {
      depositController.testMarkInitialized();
      depositController.testSetProviders(
        new Map([['hyperliquid', mockProvider]]),
      );

      const deposit1 = depositController.depositWithConfirmation({
        amount: '100',
      });
      const deposit2 = depositController.depositWithConfirmation({
        amount: '200',
      });

      await Promise.all([deposit1, deposit2]);

      expect(depositController.state.depositRequests).toHaveLength(2);
      const amounts = depositController.state.depositRequests.map(
        (req) => req.amount,
      );
      expect(amounts).toContain('100');
      expect(amounts).toContain('200');
    });

    it('uses addTransaction when placeOrder is true', async () => {
      depositController.testMarkInitialized();
      depositController.testSetProviders(
        new Map([['hyperliquid', mockProvider]]),
      );

      await depositController.depositWithConfirmation({
        amount: '100',
        placeOrder: true,
      });

      // placeOrder uses messenger-based addTransaction with perpsDepositAndOrder type
      expect(depositMockCall).toHaveBeenCalledWith(
        'TransactionController:addTransaction',
        mockTransaction,
        {
          networkClientId: mockNetworkClientId,
          origin: 'metamask',
          type: 'perpsDepositAndOrder',
          skipInitialGasEstimate: true,
          isInternal: true,
        },
      );
      // Should NOT also call with perpsDeposit type
      expect(depositMockCall).not.toHaveBeenCalledWith(
        'TransactionController:addTransaction',
        expect.anything(),
        expect.objectContaining({ type: 'perpsDeposit' }),
      );
      expect(depositController.state.lastDepositTransactionId).toBe(
        'tx-meta-123',
      );
    });

    it('returns resolved promise with transaction ID when placeOrder is true', async () => {
      depositController.testMarkInitialized();
      depositController.testSetProviders(
        new Map([['hyperliquid', mockProvider]]),
      );

      const { result } = await depositController.depositWithConfirmation({
        amount: '100',
        placeOrder: true,
      });

      // This would hang indefinitely with the old never-resolving promise
      const txId = await result;
      expect(typeof txId).toBe('string');
      expect(txId).toBe('tx-meta-123');
    });

    it('clears depositInProgress after successful transaction', async () => {
      vi.useFakeTimers();
      depositController.testMarkInitialized();
      depositController.testSetProviders(
        new Map([['hyperliquid', mockProvider]]),
      );

      const { result } = await depositController.depositWithConfirmation({
        amount: '100',
      });

      // Transaction succeeds
      await result;

      // Initially depositInProgress should be true
      expect(depositController.state.depositInProgress).toBe(true);

      // Fast-forward the setTimeout
      vi.advanceTimersByTime(100);

      // After timeout, depositInProgress should be cleared
      expect(depositController.state.depositInProgress).toBe(false);
      expect(depositController.state.lastDepositTransactionId).toBeNull();

      vi.useRealTimers();
    });

    it('handles non-user-cancelled transaction errors after confirmation', async () => {
      vi.useFakeTimers();
      depositController.testMarkInitialized();
      depositController.testSetProviders(
        new Map([['hyperliquid', mockProvider]]),
      );

      // Mock messenger to succeed initially, but result promise rejects
      const mockError = new Error('Network error occurred');
      depositMockCall.mockImplementation(
        (action: string, ..._args: unknown[]) => {
          if (
            action ===
            'AccountTreeController:getAccountsFromSelectedAccountGroup'
          ) {
            return [
              {
                address: '0x1234567890123456789012345678901234567890',
                type: 'eip155:eoa',
              },
            ];
          }
          if (action === 'TransactionController:addTransaction') {
            return Promise.resolve({
              result: Promise.reject(mockError),
              transactionMeta: mockTransactionMeta,
            });
          }
          if (action === 'NetworkController:findNetworkClientIdByChainId') {
            return mockNetworkClientId;
          }
          if (action === 'RemoteFeatureFlagController:getState') {
            return { remoteFeatureFlags: {} };
          }
          return undefined;
        },
      );

      const { result } = await depositController.depositWithConfirmation({
        amount: '100',
      });

      // Wait for the result promise to reject
      await expect(result).rejects.toThrow('Network error occurred');

      // Should set error state
      expect(depositController.state.depositInProgress).toBe(false);
      expect(depositController.state.lastDepositTransactionId).toBeNull();
      expect(depositController.state.lastDepositResult).toEqual({
        success: false,
        error: 'Network error occurred',
        amount: '100',
        asset: 'USDC',
        timestamp: expect.any(Number),
        txHash: '',
      });

      // Should update deposit request status
      expect(depositController.state.depositRequests[0].status).toBe('failed');
      expect(depositController.state.depositRequests[0].success).toBe(false);
      expect(depositInfrastructure.logger.error).toHaveBeenCalledWith(
        mockError,
        expect.objectContaining({
          tags: expect.objectContaining({
            feature: 'perps',
            operation: 'financial_operations',
            action: 'financial_deposit',
          }),
          context: {
            name: 'PerpsController',
            data: expect.objectContaining({
              method: 'depositWithConfirmation',
              placeOrder: false,
            }),
          },
        }),
      );

      vi.useRealTimers();
    });

    it('logs post-confirmation deposit-and-order transaction failures', async () => {
      depositController.testMarkInitialized();
      depositController.testSetProviders(
        new Map([['hyperliquid', mockProvider]]),
      );

      const mockError = new Error('Network error occurred');
      depositMockCall.mockImplementation(
        (action: string, ..._args: unknown[]) => {
          if (
            action ===
            'AccountTreeController:getAccountsFromSelectedAccountGroup'
          ) {
            return [
              {
                address: '0x1234567890123456789012345678901234567890',
                type: 'eip155:eoa',
              },
            ];
          }
          if (action === 'TransactionController:addTransaction') {
            return Promise.resolve({
              result: Promise.reject(mockError),
              transactionMeta: mockTransactionMeta,
            });
          }
          if (action === 'NetworkController:findNetworkClientIdByChainId') {
            return mockNetworkClientId;
          }
          if (action === 'RemoteFeatureFlagController:getState') {
            return { remoteFeatureFlags: {} };
          }
          return undefined;
        },
      );

      const { result } = await depositController.depositWithConfirmation({
        amount: '100',
        placeOrder: true,
      });

      await expect(result).resolves.toBe(mockTransactionMeta.id);
      expect(depositController.state.depositRequests[0].status).toBe('failed');
      expect(depositController.state.depositRequests[0].success).toBe(false);
      expect(depositInfrastructure.logger.error).toHaveBeenCalledWith(
        mockError,
        expect.objectContaining({
          tags: expect.objectContaining({
            feature: 'perps',
            operation: 'financial_operations',
            action: 'financial_deposit',
          }),
          context: {
            name: 'PerpsController',
            data: expect.objectContaining({
              method: 'depositWithConfirmation',
              placeOrder: true,
            }),
          },
        }),
      );
    });

    it('handles user cancelled transaction with different error messages', async () => {
      depositController.testMarkInitialized();
      depositController.testSetProviders(
        new Map([['hyperliquid', mockProvider]]),
      );

      const cancellationMessages = [
        'User denied transaction signature',
        'User rejected transaction signature',
        'User cancelled transaction',
        'User canceled transaction',
      ];

      for (const message of cancellationMessages) {
        // Reset deposit controller state for each iteration
        depositController.testUpdate((state) => {
          state.depositRequests = [];
          state.lastDepositResult = null;
          state.depositInProgress = false;
        });
        vi.clearAllMocks();
        const mockError = new Error(message);
        // Mock messenger to succeed initially, but result promise rejects with user cancellation
        depositMockCall.mockImplementation(
          (action: string, ..._args: unknown[]) => {
            if (
              action ===
              'AccountTreeController:getAccountsFromSelectedAccountGroup'
            ) {
              return [
                {
                  address: '0x1234567890123456789012345678901234567890',
                  type: 'eip155:eoa',
                },
              ];
            }
            if (action === 'TransactionController:addTransaction') {
              return Promise.resolve({
                result: Promise.reject(mockError),
                transactionMeta: mockTransactionMeta,
              });
            }
            if (action === 'NetworkController:findNetworkClientIdByChainId') {
              return mockNetworkClientId;
            }
            if (action === 'RemoteFeatureFlagController:getState') {
              return { remoteFeatureFlags: {} };
            }
            return undefined;
          },
        );

        const { result } = await depositController.depositWithConfirmation({
          amount: '100',
        });

        await expect(result).rejects.toThrow(message);

        // Should clear state but not set error result
        expect(depositController.state.depositInProgress).toBe(false);
        expect(depositController.state.lastDepositTransactionId).toBeNull();
        expect(depositController.state.lastDepositResult).toBeNull();
        expect(depositInfrastructure.logger.error).not.toHaveBeenCalled();
      }
    });

    it('leaves user-cancelled deposit-and-order results unlogged', async () => {
      depositController.testMarkInitialized();
      depositController.testSetProviders(
        new Map([['hyperliquid', mockProvider]]),
      );

      const cancellationMessages = [
        'User denied transaction signature',
        'User rejected transaction signature',
        'User cancelled transaction',
        'User canceled transaction',
      ];

      for (const message of cancellationMessages) {
        depositController.testUpdate((state) => {
          state.depositRequests = [];
          state.lastDepositResult = null;
          state.depositInProgress = false;
        });
        vi.clearAllMocks();
        depositMockCall.mockImplementation(
          (action: string, ..._args: unknown[]) => {
            if (
              action ===
              'AccountTreeController:getAccountsFromSelectedAccountGroup'
            ) {
              return [
                {
                  address: '0x1234567890123456789012345678901234567890',
                  type: 'eip155:eoa',
                },
              ];
            }
            if (action === 'TransactionController:addTransaction') {
              return Promise.resolve({
                result: Promise.reject(new Error(message)),
                transactionMeta: mockTransactionMeta,
              });
            }
            if (action === 'NetworkController:findNetworkClientIdByChainId') {
              return mockNetworkClientId;
            }
            if (action === 'RemoteFeatureFlagController:getState') {
              return { remoteFeatureFlags: {} };
            }
            return undefined;
          },
        );

        const { result } = await depositController.depositWithConfirmation({
          amount: '100',
          placeOrder: true,
        });

        await expect(result).resolves.toBe(mockTransactionMeta.id);
        expect(depositController.state.depositRequests[0].status).toBe(
          'cancelled',
        );
        expect(depositInfrastructure.logger.error).not.toHaveBeenCalled();
      }
    });
  });

  describe('updateWithdrawalStatus', () => {
    const mockWithdrawalId = 'withdrawal-123';
    const mockTxHash = '0xhash456';

    beforeEach(() => {
      markControllerAsInitialized();
      controller.testUpdate((state) => {
        state.withdrawalRequests = [
          {
            id: mockWithdrawalId,
            timestamp: Date.now(),
            amount: '50',
            asset: 'USDC',
            accountAddress: '0x1234567890123456789012345678901234567890',
            success: false,
            status: 'pending',
            source: 'hyperliquid',
          },
        ];
      });
    });

    it('updates withdrawal status to completed with txHash', () => {
      controller.updateWithdrawalStatus(
        mockWithdrawalId,
        'completed',
        mockTxHash,
      );

      const withdrawal = controller.state.withdrawalRequests[0];
      expect(withdrawal.status).toBe('completed');
      expect(withdrawal.txHash).toBe(mockTxHash);
      expect(withdrawal.success).toBe(true);
    });

    it('removes withdrawal request when status is failed', () => {
      controller.updateWithdrawalStatus(mockWithdrawalId, 'failed');

      expect(
        controller.state.withdrawalRequests.some(
          (w) => w.id === mockWithdrawalId,
        ),
      ).toBe(false);
    });

    it('clears withdrawal progress when status completed', () => {
      controller.testUpdate((state) => {
        state.withdrawalProgress = {
          progress: 50,
          lastUpdated: Date.now() - 1000,
          activeWithdrawalId: mockWithdrawalId,
        };
      });

      controller.updateWithdrawalStatus(
        mockWithdrawalId,
        'completed',
        mockTxHash,
      );

      expect(controller.state.withdrawalProgress.progress).toBe(0);
      expect(controller.state.withdrawalProgress.activeWithdrawalId).toBeNull();
    });

    it('clears withdrawal progress when status failed', () => {
      controller.testUpdate((state) => {
        state.withdrawalProgress = {
          progress: 75,
          lastUpdated: Date.now() - 1000,
          activeWithdrawalId: mockWithdrawalId,
        };
      });

      controller.updateWithdrawalStatus(mockWithdrawalId, 'failed');

      expect(controller.state.withdrawalProgress.progress).toBe(0);
      expect(controller.state.withdrawalProgress.activeWithdrawalId).toBeNull();
      expect(
        controller.state.withdrawalRequests.some(
          (w) => w.id === mockWithdrawalId,
        ),
      ).toBe(false);
    });

    it('finds withdrawal by ID', () => {
      controller.testUpdate((state) => {
        state.withdrawalRequests.push({
          id: 'withdrawal-456',
          timestamp: Date.now(),
          amount: '75',
          asset: 'USDC',
          accountAddress: '0x1234567890123456789012345678901234567890',
          success: false,
          status: 'pending',
          source: 'hyperliquid',
        });
      });

      controller.updateWithdrawalStatus(
        'withdrawal-456',
        'completed',
        mockTxHash,
      );

      expect(controller.state.withdrawalRequests[1].status).toBe('completed');
      expect(controller.state.withdrawalRequests[0].status).toBe('pending');
    });

    it('does nothing when withdrawal ID not found', () => {
      const initialRequests = [...controller.state.withdrawalRequests];

      controller.updateWithdrawalStatus(
        'non-existent-id',
        'completed',
        mockTxHash,
      );

      expect(controller.state.withdrawalRequests).toEqual(initialRequests);
    });

    it('updates state correctly for multiple withdrawals', () => {
      controller.testUpdate((state) => {
        state.withdrawalRequests.push({
          id: 'withdrawal-789',
          timestamp: Date.now(),
          amount: '100',
          asset: 'USDC',
          accountAddress: '0x1234567890123456789012345678901234567890',
          success: false,
          status: 'pending',
          source: 'hyperliquid',
        });
      });

      controller.updateWithdrawalStatus(
        mockWithdrawalId,
        'completed',
        mockTxHash,
      );

      expect(controller.state.withdrawalRequests[0].status).toBe('completed');
      expect(controller.state.withdrawalRequests[1].status).toBe('pending');
    });

    it('handles undefined txHash gracefully', () => {
      controller.updateWithdrawalStatus(mockWithdrawalId, 'completed');

      const withdrawal = controller.state.withdrawalRequests[0];
      expect(withdrawal.status).toBe('completed');
      expect(withdrawal.txHash).toBeUndefined();
      expect(withdrawal.success).toBe(true);
    });
  });

  describe('completeWithdrawalFromHistory', () => {
    const pendingId = 'withdrawal-fifo-1';
    const txHash = '0xfifoabc';
    const completedPayload = {
      txHash,
      amount: '25',
      timestamp: 1_700_000_000_000,
      asset: 'USDC',
    };

    beforeEach(() => {
      markControllerAsInitialized();
      controller.testUpdate((state) => {
        state.withdrawalRequests = [
          {
            id: pendingId,
            timestamp: Date.now(),
            amount: '25',
            asset: 'USDC',
            accountAddress: '0x1234567890123456789012345678901234567890',
            success: false,
            status: 'pending',
            source: 'hyperliquid',
          },
        ];
        state.withdrawInProgress = true;
        state.lastCompletedWithdrawalTimestamp = 1_699_000_000_000;
        state.lastCompletedWithdrawalTxHashes = ['0xexisting'];
        state.lastUpdateTimestamp = 99_999;
      });
    });

    it('does not mutate FIFO guards or emit analytics when withdrawal id is unknown', () => {
      const snapshot = {
        withdrawalRequests: [...controller.state.withdrawalRequests],
        lastCompletedWithdrawalTimestamp:
          controller.state.lastCompletedWithdrawalTimestamp,
        lastCompletedWithdrawalTxHashes: [
          ...controller.state.lastCompletedWithdrawalTxHashes,
        ],
        withdrawInProgress: controller.state.withdrawInProgress,
        lastUpdateTimestamp: controller.state.lastUpdateTimestamp,
      };

      controller.completeWithdrawalFromHistory('unknown-withdrawal-id', {
        ...completedPayload,
        txHash: '0xstale',
      });

      expect(controller.state.withdrawalRequests).toEqual(
        snapshot.withdrawalRequests,
      );
      expect(controller.state.lastCompletedWithdrawalTimestamp).toBe(
        snapshot.lastCompletedWithdrawalTimestamp,
      );
      expect(controller.state.lastCompletedWithdrawalTxHashes).toEqual(
        snapshot.lastCompletedWithdrawalTxHashes,
      );
      expect(controller.state.withdrawInProgress).toBe(
        snapshot.withdrawInProgress,
      );
      expect(controller.state.lastUpdateTimestamp).toBe(
        snapshot.lastUpdateTimestamp,
      );
      expect(mockInfrastructure.metrics.trackPerpsEvent).not.toHaveBeenCalled();
    });

    it('removes the request, updates FIFO guards, and tracks completion when id matches', () => {
      controller.completeWithdrawalFromHistory(pendingId, completedPayload);

      expect(controller.state.withdrawalRequests).toHaveLength(0);
      expect(controller.state.lastCompletedWithdrawalTimestamp).toBe(
        completedPayload.timestamp,
      );
      expect(controller.state.lastCompletedWithdrawalTxHashes).toEqual([
        '0xexisting',
        txHash,
      ]);
      expect(controller.state.withdrawInProgress).toBe(false);
      expect(mockInfrastructure.metrics.trackPerpsEvent).toHaveBeenCalledWith(
        PerpsAnalyticsEvent.WithdrawalTransaction,
        expect.objectContaining({
          [PERPS_EVENT_PROPERTY.STATUS]: PERPS_EVENT_VALUE.STATUS.COMPLETED,
          [PERPS_EVENT_PROPERTY.WITHDRAWAL_AMOUNT]: 25,
        }),
      );
    });
  });

  describe('markFirstOrderCompleted', () => {
    beforeEach(() => {
      markControllerAsInitialized();
    });

    it('marks first order completed for mainnet', () => {
      controller.testUpdate((state) => {
        state.isTestnet = false;
      });

      controller.markFirstOrderCompleted();

      expect(controller.state.hasPlacedFirstOrder.mainnet).toBe(true);
    });

    it('marks first order completed for testnet', () => {
      controller.testUpdate((state) => {
        state.isTestnet = true;
      });

      controller.markFirstOrderCompleted();

      expect(controller.state.hasPlacedFirstOrder.testnet).toBe(true);
    });

    it('only updates status for current network', () => {
      controller.testUpdate((state) => {
        state.isTestnet = false;
        state.hasPlacedFirstOrder = {
          mainnet: false,
          testnet: false,
        };
      });

      controller.markFirstOrderCompleted();

      expect(controller.state.hasPlacedFirstOrder.mainnet).toBe(true);
      expect(controller.state.hasPlacedFirstOrder.testnet).toBe(false);
    });

    it('does not crash when called multiple times', () => {
      controller.testUpdate((state) => {
        state.isTestnet = false;
      });

      controller.markFirstOrderCompleted();
      expect(controller.state.hasPlacedFirstOrder.mainnet).toBe(true);

      controller.markFirstOrderCompleted();
      expect(controller.state.hasPlacedFirstOrder.mainnet).toBe(true);
    });

    it('logs completion without throwing', () => {
      controller.testUpdate((state) => {
        state.isTestnet = false;
      });

      expect(() => controller.markFirstOrderCompleted()).not.toThrow();
    });
  });

  describe('getWithdrawalRoutes error handling', () => {
    beforeEach(() => {
      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));
    });

    it('logs error in getWithdrawalRoutes when provider throws', () => {
      const mockError = new Error('Provider error');
      vi.spyOn(
        mockMarketDataServiceInstance,
        'getWithdrawalRoutes',
      ).mockImplementation(() => {
        throw mockError;
      });

      const result = controller.getWithdrawalRoutes();

      expect(result).toEqual([]);
      expect(mockInfrastructure.logger.error).toHaveBeenCalledWith(
        mockError,
        expect.objectContaining({
          context: expect.objectContaining({
            name: 'PerpsController',
            data: expect.objectContaining({
              method: 'getWithdrawalRoutes',
            }),
          }),
        }),
      );
    });

    it('returns empty array from getWithdrawalRoutes on error', () => {
      vi.spyOn(
        mockMarketDataServiceInstance,
        'getWithdrawalRoutes',
      ).mockImplementation(() => {
        throw new Error('Service failure');
      });

      const result = controller.getWithdrawalRoutes();

      expect(result).toEqual([]);
    });

    it('handles edge case with null provider gracefully', () => {
      controller.testSetProviders(new Map());

      expect(() => controller.getWithdrawalRoutes()).not.toThrow();
      expect(controller.getWithdrawalRoutes()).toEqual([]);
    });
  });
});
