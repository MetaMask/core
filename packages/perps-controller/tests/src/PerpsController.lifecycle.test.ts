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
  createMockInfrastructure,
  createMockMessenger,
  createPartiallyDelegatedMessenger,
} from '../helpers/serviceMocks.js';

vi.mock('@nktkas/hyperliquid', () => ({}));

import {
  PERPS_CONSTANTS,
  PERPS_DISK_CACHE_MARKETS,
} from '../../src/constants/perpsConfig.js';
import {
  PerpsController,
  getDefaultPerpsControllerState,
  InitializationState,
} from '../../src/PerpsController.js';
import type { PerpsControllerState } from '../../src/PerpsController.js';
import { PERPS_ERROR_CODES } from '../../src/perpsErrorCodes.js';
import { HyperLiquidProvider } from '../../src/providers/HyperLiquidProvider.js';
import type {
  AccountState,
  PerpsProvider,
  PerpsPlatformDependencies,
  PerpsProviderType,
} from '../../src/types/index.js';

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
  getMarketDataWithPrices: vi.fn(),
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
  ): Promise<any> {
    return this.reportOrderToDataLake(data, provider);
  }

  public testHasStandaloneProvider(): boolean {
    return this.hasStandaloneProvider();
  }
}

describe('PerpsController', () => {
  let controller: TestablePerpsController;
  let mockProvider: Mocked<HyperLiquidProvider>;
  let mockInfrastructure: Mocked<PerpsPlatformDependencies>;
  let mockMessenger: ReturnType<typeof createMockMessenger>;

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
      (featureFlagConfigurationServiceModule as unknown as Record<string, Mock>)
        .FeatureFlagConfigurationService as Mock
    ).mockImplementation(function () {
      return mockFeatureFlagConfigurationServiceInstance;
    });

    mockEligibilityServiceInstance.checkEligibility.mockResolvedValue(true);
    mockMarketDataServiceInstance.getMarketDataWithPrices.mockResolvedValue([]);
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
    mockMessenger = createMockMessenger({ call: mockCall });
    controller = new TestablePerpsController({
      messenger: mockMessenger,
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
  describe('constructor', () => {
    it('initializes with default state', () => {
      // Constructor no longer auto-starts initialization (moved to Engine.ts)
      expect(controller.state.activeProvider).toBe('hyperliquid');
      expect(controller.state.accountState).toBeNull();
      expect(controller.state.initializationState).toBe('uninitialized'); // Waits for explicit initialization
      expect(controller.state.initializationError).toBeNull();
      expect(controller.state.initializationAttempts).toBe(0); // Not started yet
      // isEligible is initially false, but refreshEligibility is called during construction
      // which updates it to true (defaulting to eligible when geo-location is unknown)
      expect(controller.state.isEligible).toBe(true);
      expect(controller.state.isTestnet).toBe(false); // Default to mainnet
    });

    it('reads current RemoteFeatureFlagController state during construction', () => {
      // Given: A messenger that returns remote feature flags state
      const testMockCall = vi.fn().mockImplementation((action: string) => {
        if (action === 'RemoteFeatureFlagController:getState') {
          return {
            remoteFeatureFlags: {
              perpsPerpTradingGeoBlockedCountriesV2: {
                blockedRegions: ['US', 'CA'],
              },
            },
          };
        }
        return undefined;
      });
      const testMessenger = createMockMessenger({ call: testMockCall });

      // When: Controller is constructed
      const testController = new TestablePerpsController({
        messenger: testMessenger,
        state: getDefaultPerpsControllerState(),
        infrastructure: createMockInfrastructure(),
      });

      // Then: Should have called to get RemoteFeatureFlagController state via messenger
      expect(testController).toBeDefined();
      expect(testMockCall).toHaveBeenCalledWith(
        'RemoteFeatureFlagController:getState',
      );
    });

    it('applies remote blocked regions when available during construction', () => {
      // Given: Messenger that returns remote feature flags with blocked regions
      const testMockCall = vi.fn().mockImplementation((action: string) => {
        if (action === 'RemoteFeatureFlagController:getState') {
          return {
            remoteFeatureFlags: {
              perpsPerpTradingGeoBlockedCountriesV2: {
                blockedRegions: ['US-NY', 'CA-ON'],
              },
            },
          };
        }
        return undefined;
      });

      // When: Controller is constructed
      const testController = new TestablePerpsController({
        messenger: createMockMessenger({ call: testMockCall }),
        state: getDefaultPerpsControllerState(),
        infrastructure: createMockInfrastructure(),
        clientConfig: {
          fallbackBlockedRegions: ['FALLBACK-REGION'],
        },
      });

      // Then: Should have used remote regions (not fallback)
      // Verify by checking the internal blockedRegionList
      const blockedRegionList = testController.testGetBlockedRegionList();
      expect(blockedRegionList.source).toBe('remote');
      expect(blockedRegionList.list).toEqual(['US-NY', 'CA-ON']);
    });

    it('uses fallback regions when remote flags are not available', () => {
      // Given: Remote feature flags without blocked regions
      const mockCall = vi.fn().mockImplementation((action: string) => {
        if (action === 'RemoteFeatureFlagController:getState') {
          return {
            remoteFeatureFlags: {},
          };
        }
        return undefined;
      });

      // When: Controller is constructed with fallback regions
      const testController = new TestablePerpsController({
        messenger: createMockMessenger({ call: mockCall }),
        state: getDefaultPerpsControllerState(),
        infrastructure: createMockInfrastructure(),
        clientConfig: {
          fallbackBlockedRegions: ['FALLBACK-US', 'FALLBACK-CA'],
        },
      });

      // Then: Should have used fallback regions
      const blockedRegionList = testController.testGetBlockedRegionList();
      expect(blockedRegionList.source).toBe('fallback');
      expect(blockedRegionList.list).toEqual(['FALLBACK-US', 'FALLBACK-CA']);
    });

    it('never downgrade from remote to fallback regions', () => {
      // Given: Messenger that returns remote feature flags with blocked regions
      const testMockCall = vi.fn().mockImplementation((action: string) => {
        if (action === 'RemoteFeatureFlagController:getState') {
          return {
            remoteFeatureFlags: {
              perpsPerpTradingGeoBlockedCountriesV2: {
                blockedRegions: ['REMOTE-US'],
              },
            },
          };
        }
        return undefined;
      });

      // When: Controller is constructed with both remote and fallback
      const testController = new TestablePerpsController({
        messenger: createMockMessenger({ call: testMockCall }),
        state: getDefaultPerpsControllerState(),
        infrastructure: createMockInfrastructure(),
        clientConfig: {
          fallbackBlockedRegions: ['FALLBACK-US'],
        },
      });

      // Then: Should use remote (set after fallback)
      let blockedRegionList = testController.testGetBlockedRegionList();
      expect(blockedRegionList.source).toBe('remote');
      expect(blockedRegionList.list).toEqual(['REMOTE-US']);

      // When: Attempt to set fallback again (simulating what setBlockedRegionList does)
      testController.testSetBlockedRegionList(['NEW-FALLBACK'], 'fallback');

      // Then: Should still use remote (no downgrade)
      blockedRegionList = testController.testGetBlockedRegionList();
      expect(blockedRegionList.source).toBe('remote');
      expect(blockedRegionList.list).toEqual(['REMOTE-US']);
    });

    it('continues initialization when RemoteFeatureFlagController state call throws error', () => {
      const testInfrastructure = createMockInfrastructure();
      const testMockCall = vi.fn().mockImplementation((action: string) => {
        if (action === 'RemoteFeatureFlagController:getState') {
          throw new Error('RemoteFeatureFlagController not ready');
        }
        return undefined;
      });

      const testController = new TestablePerpsController({
        messenger: createMockMessenger({ call: testMockCall }),
        state: getDefaultPerpsControllerState(),
        infrastructure: testInfrastructure,
        clientConfig: {
          fallbackBlockedRegions: ['FALLBACK-US', 'FALLBACK-CA'],
        },
      });

      expect(testController).toBeDefined();
      const blockedRegionList = testController.testGetBlockedRegionList();
      expect(blockedRegionList.source).toBe('fallback');
      expect(blockedRegionList.list).toEqual(['FALLBACK-US', 'FALLBACK-CA']);
      expect(testInfrastructure.logger.error).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          tags: expect.objectContaining({
            feature: 'perps',
          }),
          context: expect.objectContaining({
            name: 'PerpsController',
            data: expect.objectContaining({
              method: 'constructor',
              operation: 'readRemoteFeatureFlags',
            }),
          }),
        }),
      );
    });

    it('still reports device network errors outside connection-error reporting', () => {
      // The constructor's remote-feature-flag read carries no connection
      // tags, so the PerpsConnectionManager downgrade must not apply to it.
      const testInfrastructure = createMockInfrastructure();
      const networkError = new Error('Network request failed');
      const testMockCall = vi.fn().mockImplementation((action: string) => {
        if (action === 'RemoteFeatureFlagController:getState') {
          throw networkError;
        }
        return undefined;
      });

      const testController = new TestablePerpsController({
        messenger: createMockMessenger({ call: testMockCall }),
        state: getDefaultPerpsControllerState(),
        infrastructure: testInfrastructure,
        clientConfig: {
          fallbackBlockedRegions: ['FALLBACK-US'],
        },
      });

      expect(testController).toBeDefined();
      const blockedRegionList = testController.testGetBlockedRegionList();
      expect(blockedRegionList.source).toBe('fallback');
      expect(testInfrastructure.logger.error).toHaveBeenCalledWith(
        networkError,
        expect.anything(),
      );
      expect(testInfrastructure.debugLogger.log).not.toHaveBeenCalledWith(
        '[Perps suppressed connection error]',
        expect.anything(),
        expect.anything(),
      );
    });
  });

  describe('deferEligibilityCheck', () => {
    it('skips refreshEligibility when eligibility check is deferred', async () => {
      // Arrange
      const testMockCall = vi.fn().mockImplementation((action: string) => {
        if (action === 'RemoteFeatureFlagController:getState') {
          return { remoteFeatureFlags: {} };
        }
        if (action === 'GeolocationController:getGeolocation') {
          return 'US';
        }
        return undefined;
      });

      const deferredController = new TestablePerpsController({
        messenger: createMockMessenger({ call: testMockCall }),
        state: getDefaultPerpsControllerState(),
        infrastructure: createMockInfrastructure(),
        deferEligibilityCheck: true,
      });

      // Act
      await deferredController.refreshEligibility();

      // Assert — geolocation was never called because refreshEligibility returned early
      expect(testMockCall).not.toHaveBeenCalledWith(
        'GeolocationController:getGeolocation',
      );
    });

    it('resumes eligibility checks after startEligibilityMonitoring is called', () => {
      // Arrange
      const testMockCall = vi.fn().mockImplementation((action: string) => {
        if (action === 'RemoteFeatureFlagController:getState') {
          return {
            remoteFeatureFlags: {
              perpsPerpTradingGeoBlockedCountriesV2: {
                blockedRegions: ['US'],
              },
            },
          };
        }
        return undefined;
      });

      const deferredController = new TestablePerpsController({
        messenger: createMockMessenger({ call: testMockCall }),
        state: getDefaultPerpsControllerState(),
        infrastructure: createMockInfrastructure(),
        deferEligibilityCheck: true,
      });

      // Reset mocks after construction to isolate startEligibilityMonitoring behavior
      testMockCall.mockClear();
      mockFeatureFlagConfigurationServiceInstance.refreshEligibility.mockClear();

      // Re-wire the mock so it still returns flags when called again
      testMockCall.mockImplementation((action: string) => {
        if (action === 'RemoteFeatureFlagController:getState') {
          return {
            remoteFeatureFlags: {
              perpsPerpTradingGeoBlockedCountriesV2: {
                blockedRegions: ['US'],
              },
            },
          };
        }
        return undefined;
      });

      // Act
      deferredController.startEligibilityMonitoring();

      // Assert — startEligibilityMonitoring itself reads remote flags and triggers eligibility
      expect(testMockCall).toHaveBeenCalledWith(
        'RemoteFeatureFlagController:getState',
      );
      expect(
        mockFeatureFlagConfigurationServiceInstance.refreshEligibility,
      ).toHaveBeenCalled();
    });

    it('logs error when RemoteFeatureFlagController throws during startEligibilityMonitoring', () => {
      // Arrange
      const testInfrastructure = createMockInfrastructure();
      const testMockCall = vi.fn().mockImplementation((action: string) => {
        if (action === 'RemoteFeatureFlagController:getState') {
          throw new Error('Controller not ready');
        }
        return undefined;
      });

      const deferredController = new TestablePerpsController({
        messenger: createMockMessenger({ call: testMockCall }),
        state: getDefaultPerpsControllerState(),
        infrastructure: testInfrastructure,
        deferEligibilityCheck: true,
      });

      // Reset mock to isolate startEligibilityMonitoring errors from constructor errors
      (testInfrastructure.logger.error as Mock).mockClear();

      // Act — should not throw
      expect(() =>
        deferredController.startEligibilityMonitoring(),
      ).not.toThrow();

      // Assert — error was logged
      expect(testInfrastructure.logger.error).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          context: expect.objectContaining({
            data: expect.objectContaining({
              method: 'startEligibilityMonitoring',
              operation: 'readRemoteFeatureFlags',
            }),
          }),
        }),
      );
    });

    it('stopEligibilityMonitoring defers subsequent refreshEligibility calls', async () => {
      // Arrange — controller without deferral
      const testMockCall = vi.fn().mockImplementation((action: string) => {
        if (action === 'RemoteFeatureFlagController:getState') {
          return { remoteFeatureFlags: {} };
        }
        if (action === 'GeolocationController:getGeolocation') {
          return 'US';
        }
        return undefined;
      });

      const testController = new TestablePerpsController({
        messenger: createMockMessenger({ call: testMockCall }),
        state: getDefaultPerpsControllerState(),
        infrastructure: createMockInfrastructure(),
      });
      testMockCall.mockClear();

      // Act
      testController.stopEligibilityMonitoring();
      await testController.refreshEligibility();

      // Assert — geolocation was never called
      expect(testMockCall).not.toHaveBeenCalledWith(
        'GeolocationController:getGeolocation',
      );
    });
  });

  describe('required messenger actions', () => {
    it('logs an error when GeolocationController is not delegated', async () => {
      const testInfrastructure = createMockInfrastructure();
      const undelegated = createPartiallyDelegatedMessenger();
      const testMockCall = vi.fn().mockImplementation((action: string) => {
        if (action === 'RemoteFeatureFlagController:getState') {
          return { remoteFeatureFlags: {} };
        }
        if (action === 'GeolocationController:getGeolocation') {
          return undelegated.call(
            action as 'GeolocationController:getGeolocation',
          );
        }
        return undefined;
      });
      const testController = new TestablePerpsController({
        messenger: createMockMessenger({ call: testMockCall }),
        state: getDefaultPerpsControllerState(),
        infrastructure: testInfrastructure,
      });

      await testController.refreshEligibility();

      expect(testInfrastructure.logger.error).toHaveBeenCalledWith(
        expect.objectContaining({
          message:
            'A handler for GeolocationController:getGeolocation has not been delegated to PerpsController',
        }),
        expect.objectContaining({
          context: expect.objectContaining({
            data: expect.objectContaining({ method: 'refreshEligibility' }),
          }),
        }),
      );
    });
  });

  describe('HIP-3 Configuration Integration', () => {
    it('delegates HIP-3 config updates to FeatureFlagConfigurationService', () => {
      const remoteFlags = {
        remoteFeatureFlags: {
          perpsHip3AllowlistMarkets: 'BTC-USD,ETH-USD',
          perpsHip3BlocklistMarkets: 'SCAM-USD',
        },
      };

      controller.testRefreshEligibilityOnFeatureFlagChange(remoteFlags);

      expect(
        mockFeatureFlagConfigurationServiceInstance.refreshEligibility,
      ).toHaveBeenCalledWith({
        remoteFeatureFlagControllerState: remoteFlags,
        context: expect.objectContaining({
          getHip3Config: expect.any(Function),
          setHip3Config: expect.any(Function),
          incrementHip3ConfigVersion: expect.any(Function),
        }),
      });
    });

    it('does not crash on malformed remote flags', () => {
      const malformedFlags = {
        remoteFeatureFlags: {
          perpsHip3AllowlistMarkets: 123,
        },
      };

      expect(() =>
        controller.testRefreshEligibilityOnFeatureFlagChange(malformedFlags),
      ).not.toThrow();
    });
  });

  describe('getActiveProvider', () => {
    it('throws error when not initialized', () => {
      controller.testSetInitialized(false);

      expect(() => controller.getActiveProvider()).toThrow(
        'CLIENT_NOT_INITIALIZED',
      );
    });

    it('returns provider when initialized', () => {
      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));

      const provider = controller.getActiveProvider();
      expect(provider).toBe(mockProvider);
    });

    it('throws plain CLIENT_NOT_INITIALIZED on Failed state (not compound string)', () => {
      controller.testSetInitialized(false);
      controller.testUpdate((state) => {
        state.initializationState = InitializationState.Failed;
        state.initializationError = 'WebSocket transport failed';
      });

      expect(() => controller.getActiveProvider()).toThrow(
        PERPS_ERROR_CODES.CLIENT_NOT_INITIALIZED,
      );

      try {
        controller.getActiveProvider();
      } catch (e: any) {
        expect(e.message).toBe(PERPS_ERROR_CODES.CLIENT_NOT_INITIALIZED);
        expect(e.message).not.toContain(':');
      }
    });

    it('does not log to Sentry when state is Failed', () => {
      controller.testSetInitialized(false);
      controller.testUpdate((state) => {
        state.initializationState = InitializationState.Failed;
        state.initializationError = 'WebSocket transport failed';
      });

      expect(() => controller.getActiveProvider()).toThrow(
        PERPS_ERROR_CODES.CLIENT_NOT_INITIALIZED,
      );
      expect(mockInfrastructure.logger.error).not.toHaveBeenCalled();
    });

    it('does not log to Sentry when initializationError is null on Failed state', () => {
      controller.testSetInitialized(false);
      controller.testUpdate((state) => {
        state.initializationState = InitializationState.Failed;
        state.initializationError = null;
      });

      expect(() => controller.getActiveProvider()).toThrow(
        PERPS_ERROR_CODES.CLIENT_NOT_INITIALIZED,
      );
      expect(mockInfrastructure.logger.error).not.toHaveBeenCalled();
    });
  });

  describe('getActiveProviderOrNull', () => {
    it('returns null during reinitialization', () => {
      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));
      vi.spyOn(controller, 'isCurrentlyReinitializing').mockReturnValue(true);

      const result = controller.getActiveProviderOrNull();

      expect(result).toBeNull();
    });

    it('returns null when not initialized', () => {
      controller.testSetInitialized(false);

      const result = controller.getActiveProviderOrNull();

      expect(result).toBeNull();
    });

    it('returns provider when initialized and not reinitializing', () => {
      markControllerAsInitialized();
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));

      const result = controller.getActiveProviderOrNull();

      expect(result).toBe(mockProvider);
    });
  });

  describe('action calls during initialization', () => {
    it('discards an in-flight market preload after disconnect', async () => {
      await controller.init();
      const marketData = createDeferred<
        {
          symbol: string;
          name: string;
          price: string;
          maxLeverage: string;
          change24h: string;
          change24hPercent: string;
          volume: string;
        }[]
      >();
      mockMarketDataServiceInstance.getMarketDataWithPrices.mockReturnValueOnce(
        marketData.promise,
      );

      controller.startMarketDataPreload();
      await Promise.resolve();
      expect(
        mockMarketDataServiceInstance.getMarketDataWithPrices,
      ).toHaveBeenCalledTimes(1);

      await controller.disconnect();
      marketData.resolve([
        {
          symbol: 'BTC',
          name: 'Bitcoin',
          price: '50000',
          maxLeverage: '50x',
          change24h: '+100',
          change24hPercent: '+0.2%',
          volume: '$1B',
        },
      ]);
      await marketData.promise;
      await Promise.resolve();
      await Promise.resolve();

      expect(
        controller.state.cachedMarketDataByProvider['hyperliquid:mainnet'],
      ).toBeUndefined();
      expect(mockInfrastructure.diskCache.setItem).not.toHaveBeenCalledWith(
        PERPS_DISK_CACHE_MARKETS,
        expect.any(String),
      );
    });

    it('defers market preloading until an in-flight disconnect finishes', async () => {
      await controller.init();
      const disconnectStarted = createDeferred<void>();
      const pendingDisconnect = createDeferred<void>();
      mockProvider.disconnect.mockImplementationOnce(async () => {
        disconnectStarted.resolve();
        await pendingDisconnect.promise;
        return { success: true };
      });

      const disconnectPromise = controller.disconnect();
      await disconnectStarted.promise;
      controller.startMarketDataPreload();

      expect(mockInfrastructure.debugLogger.log).toHaveBeenCalledWith(
        'PerpsController: Disconnect in progress, deferring market data preload',
      );
      expect(
        mockMarketDataServiceInstance.getMarketDataWithPrices,
      ).not.toHaveBeenCalled();

      pendingDisconnect.resolve();
      await disconnectPromise;
      await Promise.resolve();

      expect(
        mockMarketDataServiceInstance.getMarketDataWithPrices,
      ).toHaveBeenCalledTimes(1);
      controller.stopMarketDataPreload();
    });

    it('lets an explicit stop cancel a deferred preload start', async () => {
      await controller.init();
      const disconnectStarted = createDeferred<void>();
      const pendingDisconnect = createDeferred<void>();
      mockProvider.disconnect.mockImplementationOnce(async () => {
        disconnectStarted.resolve();
        await pendingDisconnect.promise;
        return { success: true };
      });

      const disconnectPromise = controller.disconnect();
      await disconnectStarted.promise;
      controller.startMarketDataPreload();
      controller.stopMarketDataPreload();
      pendingDisconnect.resolve();
      await disconnectPromise;
      await Promise.resolve();

      expect(
        mockMarketDataServiceInstance.getMarketDataWithPrices,
      ).not.toHaveBeenCalled();
    });

    it('lets a later disconnect cancel a deferred preload start', async () => {
      await controller.init();
      const disconnectStarted = createDeferred<void>();
      const pendingDisconnect = createDeferred<void>();
      mockProvider.disconnect.mockImplementationOnce(async () => {
        disconnectStarted.resolve();
        await pendingDisconnect.promise;
        return { success: true };
      });

      const firstDisconnect = controller.disconnect();
      await disconnectStarted.promise;
      controller.startMarketDataPreload();
      const secondDisconnect = controller.disconnect();
      pendingDisconnect.resolve();
      await Promise.all([firstDisconnect, secondDisconnect]);
      await Promise.resolve();

      expect(
        mockMarketDataServiceInstance.getMarketDataWithPrices,
      ).not.toHaveBeenCalled();
    });

    it('initializes only after an in-flight disconnect finishes', async () => {
      await controller.init();
      const disconnectStarted = createDeferred<void>();
      const pendingDisconnect = createDeferred<void>();
      mockProvider.disconnect.mockImplementationOnce(() => {
        disconnectStarted.resolve();
        return pendingDisconnect.promise;
      });

      const disconnectPromise = controller.disconnect();
      await disconnectStarted.promise;
      let initSettled = false;
      const initPromise = controller.init().then(() => {
        initSettled = true;
      });
      await Promise.resolve();
      await Promise.resolve();

      expect(initSettled).toBe(false);
      pendingDisconnect.resolve();
      await disconnectPromise;
      await initPromise;

      expect(controller.testGetInitialized()).toBe(true);
      expect(mockProvider.disconnect).toHaveBeenCalledTimes(2);
    });

    it('lets a later disconnect win over init queued behind a disconnect', async () => {
      await controller.init();
      const disconnectStarted = createDeferred<void>();
      const pendingDisconnect = createDeferred<void>();
      const replacementProvider = createMockHyperLiquidProvider();
      mockProvider.disconnect.mockImplementationOnce(() => {
        disconnectStarted.resolve();
        return pendingDisconnect.promise;
      });
      vi.mocked(HyperLiquidProvider).mockImplementationOnce(function () {
        return replacementProvider;
      });

      const firstDisconnect = controller.disconnect();
      await disconnectStarted.promise;
      const initPromise = controller.init();
      const secondDisconnect = controller.disconnect();
      pendingDisconnect.resolve();
      await Promise.all([firstDisconnect, initPromise, secondDisconnect]);

      expect(replacementProvider.disconnect).toHaveBeenCalledTimes(1);
      expect(controller.testGetInitialized()).toBe(false);
      expect(controller.getActiveProviderOrNull()).toBeNull();
    });

    it.each([
      {
        label: 'network toggle',
        start: (current: TestablePerpsController) => current.toggleTestnet(),
        expected: { success: true, isTestnet: true },
      },
      {
        label: 'provider switch',
        start: (current: TestablePerpsController) =>
          current.switchProvider('aggregated'),
        expected: { success: true, providerId: 'aggregated' },
      },
    ])(
      'keeps a $label queued behind a second disconnect',
      async ({ start, expected }) => {
        await controller.init();
        const firstDisconnectStarted = createDeferred<void>();
        const releaseFirstDisconnect = createDeferred<void>();
        mockProvider.disconnect.mockImplementationOnce(async () => {
          firstDisconnectStarted.resolve();
          await releaseFirstDisconnect.promise;
          return { success: true };
        });

        const initializedProvider = createMockHyperLiquidProvider();
        const initializedProviderCreated = createDeferred<void>();
        const releaseInitialization = createDeferred<void>();
        const secondDisconnectStarted = createDeferred<void>();
        const releaseSecondDisconnect = createDeferred<void>();
        initializedProvider.disconnect.mockImplementationOnce(async () => {
          secondDisconnectStarted.resolve();
          await releaseSecondDisconnect.promise;
          return { success: true };
        });
        vi.mocked(mockWait).mockImplementationOnce(
          () => releaseInitialization.promise,
        );
        vi.mocked(HyperLiquidProvider)
          .mockImplementationOnce(function () {
            initializedProviderCreated.resolve();
            return initializedProvider;
          })
          .mockImplementation(function () {
            return createMockHyperLiquidProvider();
          });

        const firstDisconnect = controller.disconnect();
        await firstDisconnectStarted.promise;
        const queuedInitialization = controller.init();
        const secondDisconnect = controller.disconnect();
        let operationSettled = false;
        const operation = start(controller).then((result) => {
          operationSettled = true;
          return result;
        });

        releaseFirstDisconnect.resolve();
        await initializedProviderCreated.promise;
        releaseInitialization.resolve();
        await secondDisconnectStarted.promise;

        expect(controller.isCurrentlyReinitializing()).toBe(false);
        expect(operationSettled).toBe(false);

        releaseSecondDisconnect.resolve();
        await Promise.all([
          firstDisconnect,
          queuedInitialization,
          secondDisconnect,
        ]);
        await expect(operation).resolves.toStrictEqual(expected);
        expect(controller.testGetInitialized()).toBe(true);
        expect(controller.getActiveProviderOrNull()).not.toBeNull();
      },
    );

    it('does not route an action through a provider being disconnected', async () => {
      await controller.init();
      const disconnectStarted = createDeferred<void>();
      const pendingDisconnect = createDeferred<void>();
      mockProvider.disconnect.mockImplementationOnce(async () => {
        disconnectStarted.resolve();
        await pendingDisconnect.promise;
        return { success: true };
      });

      vi.useFakeTimers();
      try {
        const disconnectPromise = controller.disconnect();
        await disconnectStarted.promise;
        const orderPromise = controller.placeOrder({
          symbol: 'BTC',
          isBuy: true,
          size: '0.1',
          orderType: 'market',
        });
        const orderRejection = expect(orderPromise).rejects.toThrow(
          PERPS_ERROR_CODES.CLIENT_NOT_INITIALIZED,
        );
        await Promise.resolve();

        expect(mockTradingServiceInstance.placeOrder).not.toHaveBeenCalled();
        pendingDisconnect.resolve();
        await disconnectPromise;
        // No init follows this disconnect: the order fails once the bounded
        // wait for a reconnect runs out.
        await vi.advanceTimersByTimeAsync(PERPS_CONSTANTS.ConnectionTimeoutMs);
        await orderRejection;
        expect(mockTradingServiceInstance.placeOrder).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });

    describe('TAT-4041: order submitted during a client reconnect', () => {
      it('places an order submitted while a disconnect is followed by init', async () => {
        await controller.init();
        const disconnectStarted = createDeferred<void>();
        const pendingDisconnect = createDeferred<void>();
        mockProvider.disconnect.mockImplementationOnce(async () => {
          disconnectStarted.resolve();
          await pendingDisconnect.promise;
          return { success: true };
        });
        vi.spyOn(mockTradingServiceInstance, 'placeOrder').mockResolvedValue({
          success: true,
          orderId: '123',
        });

        // Clients reconnect with disconnect() then init(), with async work
        // (for example a cleanup delay) between the two calls.
        const reconnect = (async (): Promise<void> => {
          await controller.disconnect();
          await new Promise((resolve) => setTimeout(resolve, 50));
          await controller.init();
        })();
        await disconnectStarted.promise;
        const orderPromise = controller.placeOrder({
          symbol: 'BTC',
          isBuy: true,
          size: '0.1',
          orderType: 'market',
        });
        pendingDisconnect.resolve();
        await reconnect;

        await expect(orderPromise).resolves.toStrictEqual(
          expect.objectContaining({ success: true, orderId: '123' }),
        );
        expect(mockTradingServiceInstance.placeOrder).toHaveBeenCalledTimes(1);
      });

      it('bounds the wait for init after a disconnect', async () => {
        await controller.init();
        vi.useFakeTimers();
        try {
          const disconnectPromise = controller.disconnect();
          const orderPromise = controller.placeOrder({
            symbol: 'BTC',
            isBuy: true,
            size: '0.1',
            orderType: 'market',
          });
          let settled = false;
          orderPromise
            .catch(() => undefined)
            .finally(() => {
              settled = true;
            });
          await disconnectPromise;

          await vi.advanceTimersByTimeAsync(
            PERPS_CONSTANTS.ConnectionTimeoutMs - 1,
          );
          expect(settled).toBe(false);

          await vi.advanceTimersByTimeAsync(1);
          await expect(orderPromise).rejects.toThrow(
            PERPS_ERROR_CODES.CLIENT_NOT_INITIALIZED,
          );
          expect(mockTradingServiceInstance.placeOrder).not.toHaveBeenCalled();
        } finally {
          vi.useRealTimers();
        }
      });

      it.each([
        [
          'account',
          (): void => {
            const call = mockMessenger.call as unknown as Mock;
            const baseCall = call.getMockImplementation();
            call.mockImplementation((action: string, ...args: unknown[]) =>
              action ===
              'AccountTreeController:getAccountsFromSelectedAccountGroup'
                ? [
                    {
                      address: '0x9999999999999999999999999999999999999999',
                      type: 'eip155:eoa',
                      id: 'account-2',
                      options: {},
                      scopes: ['eip155:1'],
                      methods: [],
                      metadata: {
                        name: 'Other',
                        importTime: 0,
                        keyring: { type: 'HD Key Tree' },
                      },
                    },
                  ]
                : baseCall?.(action, ...args),
            );
          },
        ],
        [
          'network',
          (): void => {
            controller.testUpdate((state) => {
              state.isTestnet = !state.isTestnet;
            });
          },
        ],
      ])(
        'refuses an order parked across a reconnect that switched the %s',
        async (_context, switchContext) => {
          await controller.init();
          const disconnectStarted = createDeferred<void>();
          const pendingDisconnect = createDeferred<void>();
          mockProvider.disconnect.mockImplementationOnce(async () => {
            disconnectStarted.resolve();
            await pendingDisconnect.promise;
            return { success: true };
          });
          vi.spyOn(mockTradingServiceInstance, 'placeOrder').mockResolvedValue({
            success: true,
            orderId: '123',
          });

          const reconnect = (async (): Promise<void> => {
            await controller.disconnect();
            switchContext();
            await controller.init();
          })();
          await disconnectStarted.promise;
          const orderPromise = controller.placeOrder({
            symbol: 'BTC',
            isBuy: true,
            size: '0.1',
            orderType: 'market',
          });
          pendingDisconnect.resolve();
          await reconnect;

          await expect(orderPromise).rejects.toThrow(
            PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE,
          );
          expect(mockTradingServiceInstance.placeOrder).not.toHaveBeenCalled();
        },
      );
    });

    it('keeps init queued when disconnect starts during reinitialization', async () => {
      await controller.init();
      const replacementProvider = createMockHyperLiquidProvider();
      const disconnectStarted = createDeferred<void>();
      const pendingDisconnect = createDeferred<void>();
      replacementProvider.disconnect.mockImplementationOnce(async () => {
        disconnectStarted.resolve();
        await pendingDisconnect.promise;
        return { success: true };
      });
      vi.mocked(HyperLiquidProvider).mockImplementationOnce(function () {
        return replacementProvider;
      });
      const pendingReinitialization = createDeferred<void>();
      vi.mocked(mockWait).mockImplementationOnce(
        () => pendingReinitialization.promise,
      );

      const togglePromise = controller.toggleTestnet();
      await Promise.resolve();
      await Promise.resolve();
      let initSettled = false;
      const initPromise = controller.init().then(() => {
        initSettled = true;
      });
      const disconnectPromise = controller.disconnect();

      pendingReinitialization.resolve();
      await disconnectStarted.promise;

      expect(initSettled).toBe(false);
      pendingDisconnect.resolve();
      await disconnectPromise;
      await togglePromise;
      await initPromise;

      expect(controller.testGetInitialized()).toBe(true);
    });

    it('keeps init queued behind a network toggle released by disconnect', async () => {
      await controller.init();
      const disconnectStarted = createDeferred<void>();
      const pendingDisconnect = createDeferred<void>();
      mockProvider.disconnect.mockImplementationOnce(() => {
        disconnectStarted.resolve();
        return pendingDisconnect.promise;
      });
      const disconnectPromise = controller.disconnect();
      await disconnectStarted.promise;

      const replacementProvider = createMockHyperLiquidProvider();
      const reinitializationStarted = createDeferred<void>();
      vi.mocked(HyperLiquidProvider).mockImplementationOnce(function () {
        reinitializationStarted.resolve();
        return replacementProvider;
      });
      const pendingReinitialization = createDeferred<void>();
      vi.mocked(mockWait).mockImplementationOnce(
        () => pendingReinitialization.promise,
      );
      const togglePromise = controller.toggleTestnet();
      let initSettled = false;
      const initPromise = controller.init().then(() => {
        initSettled = true;
      });

      pendingDisconnect.resolve();
      await disconnectPromise;
      await reinitializationStarted.promise;

      expect(initSettled).toBe(false);
      expect(HyperLiquidProvider).toHaveBeenCalledTimes(2);
      pendingReinitialization.resolve();
      await expect(togglePromise).resolves.toStrictEqual({
        success: true,
        isTestnet: true,
      });
      await initPromise;

      expect(HyperLiquidProvider).toHaveBeenCalledTimes(2);
      expect(controller.testGetInitialized()).toBe(true);
    });

    it('keeps a provider switch queued behind init released by disconnect', async () => {
      await controller.init();
      const disconnectStarted = createDeferred<void>();
      const pendingDisconnect = createDeferred<void>();
      mockProvider.disconnect.mockImplementationOnce(() => {
        disconnectStarted.resolve();
        return pendingDisconnect.promise;
      });
      const disconnectPromise = controller.disconnect();
      await disconnectStarted.promise;

      const initializedProvider = createMockHyperLiquidProvider();
      const switchedProvider = createMockHyperLiquidProvider();
      const initializationStarted = createDeferred<void>();
      vi.mocked(HyperLiquidProvider)
        .mockImplementationOnce(function () {
          initializationStarted.resolve();
          return initializedProvider;
        })
        .mockImplementationOnce(function () {
          return switchedProvider;
        });
      const pendingInitialization = createDeferred<void>();
      vi.mocked(mockWait).mockImplementationOnce(
        () => pendingInitialization.promise,
      );
      const initPromise = controller.init();
      let switchSettled = false;
      const switchPromise = controller
        .switchProvider('aggregated')
        .then((result) => {
          switchSettled = true;
          return result;
        });

      pendingDisconnect.resolve();
      await disconnectPromise;
      await initializationStarted.promise;

      expect(switchSettled).toBe(false);
      expect(HyperLiquidProvider).toHaveBeenCalledTimes(2);
      pendingInitialization.resolve();
      await initPromise;
      await expect(switchPromise).resolves.toStrictEqual({
        success: true,
        providerId: 'aggregated',
      });

      expect(initializedProvider.disconnect).toHaveBeenCalledTimes(1);
      expect(HyperLiquidProvider).toHaveBeenCalledTimes(3);
      expect(controller.testGetInitialized()).toBe(true);
    });

    it('waits for pending initialization before resolving a same-provider switch', async () => {
      const pendingInitialization = createDeferred<void>();
      vi.mocked(HyperLiquidProvider).mockImplementationOnce(function () {
        throw new Error('Transient initialization failure');
      });
      vi.mocked(mockWait).mockImplementationOnce(
        () => pendingInitialization.promise,
      );

      const initPromise = controller.init();
      await Promise.resolve();
      await Promise.resolve();
      expect(controller.state.initializationState).toBe(
        InitializationState.Initializing,
      );

      let switchSettled = false;
      const switchPromise = controller
        .switchProvider('hyperliquid')
        .then((result) => {
          switchSettled = true;
          return result;
        });
      await Promise.resolve();
      await Promise.resolve();

      expect(switchSettled).toBe(false);
      pendingInitialization.resolve();
      await initPromise;
      await expect(switchPromise).resolves.toStrictEqual({
        success: true,
        providerId: 'hyperliquid',
      });
    });

    it('reinitializes before resolving a same-provider switch after disconnect', async () => {
      await controller.init();
      await controller.disconnect();
      const replacementProvider = createMockHyperLiquidProvider();
      vi.mocked(HyperLiquidProvider).mockImplementationOnce(function () {
        return replacementProvider;
      });

      await expect(
        controller.switchProvider('hyperliquid'),
      ).resolves.toStrictEqual({
        success: true,
        providerId: 'hyperliquid',
      });

      expect(controller.testGetInitialized()).toBe(true);
      expect(controller.getActiveProviderOrNull()).toBe(replacementProvider);
    });

    it('rejects a same-provider switch when reinitialization fails after disconnect', async () => {
      await controller.init();
      await controller.disconnect();
      vi.mocked(HyperLiquidProvider).mockImplementation(function () {
        throw new Error('Provider reinitialization failed');
      });

      await expect(
        controller.switchProvider('hyperliquid'),
      ).resolves.toStrictEqual({
        success: false,
        providerId: 'hyperliquid',
        error: 'Provider reinitialization failed',
      });

      expect(controller.testGetInitialized()).toBe(false);
      expect(controller.getActiveProviderOrNull()).toBeNull();
    });

    it.each([
      {
        label: 'network toggle',
        start: (current: TestablePerpsController) => current.toggleTestnet(),
      },
      {
        label: 'provider switch',
        start: (current: TestablePerpsController) =>
          current.switchProvider('aggregated'),
      },
    ])(
      'serializes disconnect behind a $label started during initialization',
      async ({ start }) => {
        const pendingInitialization = createDeferred<void>();
        vi.mocked(HyperLiquidProvider).mockImplementationOnce(function () {
          throw new Error('Transient initialization failure');
        });
        vi.mocked(mockWait).mockImplementationOnce(
          () => pendingInitialization.promise,
        );

        const initPromise = controller.init();
        await Promise.resolve();
        await Promise.resolve();
        expect(controller.state.initializationState).toBe(
          InitializationState.Initializing,
        );

        const reinitialization = start(controller);
        expect(controller.isCurrentlyReinitializing()).toBe(true);
        let disconnectSettled = false;
        const disconnectPromise = controller.disconnect().then(() => {
          disconnectSettled = true;
        });
        await Promise.resolve();
        await Promise.resolve();

        expect(disconnectSettled).toBe(false);
        pendingInitialization.resolve();
        await initPromise;
        await reinitialization;
        await disconnectPromise;

        expect(mockProvider.disconnect).toHaveBeenCalled();
        expect(controller.testGetInitialized()).toBe(false);
        expect(controller.getActiveProviderOrNull()).toBeNull();
      },
    );

    it('disconnects the provider created by an in-flight network toggle', async () => {
      await controller.init();
      const replacementProvider = createMockHyperLiquidProvider();
      vi.mocked(HyperLiquidProvider).mockImplementationOnce(function () {
        return replacementProvider;
      });
      const pendingReinitialization = createDeferred<void>();
      vi.mocked(mockWait).mockImplementationOnce(
        () => pendingReinitialization.promise,
      );

      const togglePromise = controller.toggleTestnet();
      await Promise.resolve();
      await Promise.resolve();
      let disconnectSettled = false;
      const disconnectPromise = controller.disconnect().then(() => {
        disconnectSettled = true;
      });
      await Promise.resolve();
      await Promise.resolve();

      expect(disconnectSettled).toBe(false);
      expect(replacementProvider.disconnect).not.toHaveBeenCalled();
      pendingReinitialization.resolve();
      await expect(togglePromise).resolves.toStrictEqual({
        success: true,
        isTestnet: true,
      });
      await disconnectPromise;

      expect(replacementProvider.disconnect).toHaveBeenCalledTimes(1);
      expect(controller.testGetInitialized()).toBe(false);
    });

    it('does not publish restored balances as initialized before confirming the wallet', async () => {
      const restoredController = new TestablePerpsController({
        messenger: mockMessenger,
        infrastructure: mockInfrastructure,
        state: {
          perpsBalances: {
            hyperliquid: {
              totalBalance: '100',
              withdrawableBalance: '95',
              unrealizedPnl: '5',
              lastUpdated: 1,
            },
          },
        },
      });
      const snapshot = createDeferred<AccountState>();
      mockMarketDataServiceInstance.getAccountState.mockReturnValueOnce(
        snapshot.promise,
      );

      await restoredController.init();

      const ready = mockMessenger.publish.mock.calls.flatMap(
        ([event, state]) =>
          event === 'PerpsController:stateChanged' &&
          'initializationState' in state &&
          state.initializationState === InitializationState.Initialized
            ? [state.perpsBalances]
            : [],
      );
      expect(ready.length).toBeGreaterThan(0);
      expect(ready).not.toContainEqual(
        expect.objectContaining({ hyperliquid: expect.anything() }),
      );
    });

    it('clears and repopulates the same wallet registration after a network toggle', async () => {
      await controller.init();
      await vi.waitFor(() =>
        expect(
          controller.state.exchangeAccountStatuses.hyperliquid,
        ).toMatchObject({ status: 'ready' }),
      );
      const oldAddress =
        controller.state.exchangeAccountStatuses.hyperliquid?.accountAddress;
      const newSnapshot = createDeferred<AccountState>();
      mockMarketDataServiceInstance.getAccountState.mockReturnValueOnce(
        newSnapshot.promise,
      );

      expect(await controller.toggleTestnet()).toMatchObject({ success: true });
      expect(controller.state.perpsBalances.hyperliquid).toBeUndefined();
      expect(
        controller.state.exchangeAccountStatuses.hyperliquid,
      ).toStrictEqual({ status: 'loading', accountAddress: oldAddress });

      newSnapshot.resolve({
        spendableBalance: '20',
        withdrawableBalance: '20',
        totalBalance: '20',
        marginUsed: '0',
        unrealizedPnl: '0',
        returnOnEquity: '0',
        exchangeAccountStatus: { registered: true, accountIndex: 8 },
      });
      await vi.waitFor(() =>
        expect(
          controller.state.exchangeAccountStatuses.hyperliquid,
        ).toMatchObject({
          status: 'ready',
          accountAddress: oldAddress,
          accountIndex: 8,
        }),
      );
      expect(
        controller.state.perpsBalances.hyperliquid.withdrawableBalance,
      ).toBe('20');
    });

    it('clears per-venue balances when the provider selection changes', async () => {
      await controller.init();
      await vi.waitFor(() =>
        expect(controller.state.perpsBalances.hyperliquid).toBeDefined(),
      );
      const switchedSnapshot = createDeferred<AccountState>();
      mockMarketDataServiceInstance.getAccountState.mockReturnValueOnce(
        switchedSnapshot.promise,
      );
      // Entries left by a previous aggregated session covering both venues.
      controller.testUpdate((state) => {
        state.perpsBalances.hyperliquid = {
          totalBalance: '100',
          unrealizedPnl: '1',
          lastUpdated: 1,
        };
        state.perpsBalances.lighter = {
          totalBalance: '200',
          unrealizedPnl: '2',
          lastUpdated: 1,
        };
      });

      await expect(
        controller.switchProvider('aggregated'),
      ).resolves.toStrictEqual({ success: true, providerId: 'aggregated' });

      expect(controller.state.perpsBalances).toStrictEqual({});
      switchedSnapshot.resolve({
        totalBalance: '45',
        spendableBalance: '40',
        withdrawableBalance: '40',
        unrealizedPnl: '5',
        marginUsed: '0',
        returnOnEquity: '0',
      });
      await vi.waitFor(() =>
        expect(controller.state.perpsBalances).toStrictEqual({
          hyperliquid: {
            totalBalance: '45',
            withdrawableBalance: '40',
            unrealizedPnl: '5',
            lastUpdated: expect.any(Number),
          },
        }),
      );
    });

    it('disconnects the provider created by an in-flight provider switch', async () => {
      await controller.init();
      const replacementProvider = createMockHyperLiquidProvider();
      vi.mocked(HyperLiquidProvider).mockImplementationOnce(function () {
        return replacementProvider;
      });
      const pendingReinitialization = createDeferred<void>();
      vi.mocked(mockWait).mockImplementationOnce(
        () => pendingReinitialization.promise,
      );

      const switchPromise = controller.switchProvider('aggregated');
      await Promise.resolve();
      await Promise.resolve();
      let disconnectSettled = false;
      const disconnectPromise = controller.disconnect().then(() => {
        disconnectSettled = true;
      });
      await Promise.resolve();
      await Promise.resolve();

      expect(disconnectSettled).toBe(false);
      expect(replacementProvider.disconnect).not.toHaveBeenCalled();
      pendingReinitialization.resolve();
      await expect(switchPromise).resolves.toStrictEqual({
        success: true,
        providerId: 'aggregated',
      });
      await disconnectPromise;

      expect(replacementProvider.disconnect).toHaveBeenCalledTimes(1);
      expect(controller.testGetInitialized()).toBe(false);
    });

    it('waits for initialization before disconnecting the created provider', async () => {
      let resolveBlock!: () => void;
      const blockingPromise = new Promise<void>((resolve) => {
        resolveBlock = resolve;
      });
      let attempt = 0;
      (
        HyperLiquidProvider as MockedClass<typeof HyperLiquidProvider>
      ).mockImplementation(function () {
        attempt++;
        if (attempt === 1) {
          throw new Error('Transient failure');
        }
        return mockProvider;
      });
      (mockWait as Mock).mockImplementationOnce(() => blockingPromise);

      const initPromise = controller.init();
      await Promise.resolve();
      await Promise.resolve();
      expect(controller.state.initializationState).toBe(
        InitializationState.Initializing,
      );

      let disconnectSettled = false;
      const disconnectPromise = controller.disconnect().then(() => {
        disconnectSettled = true;
      });
      await Promise.resolve();
      await Promise.resolve();

      expect(disconnectSettled).toBe(false);
      resolveBlock();
      await initPromise;
      await disconnectPromise;

      expect(mockProvider.disconnect).toHaveBeenCalledTimes(1);
      expect(controller.testGetInitialized()).toBe(false);
      expect(controller.getActiveProviderOrNull()).toBeNull();
    });

    it('tears down an active provider when initialization rejects', async () => {
      controller.testSetProviders(new Map([['hyperliquid', mockProvider]]));
      mockInfrastructure.debugLogger.log.mockImplementationOnce(() => {
        throw new Error('Initialization logging failed');
      });

      await expect(controller.init()).rejects.toThrow(
        'Initialization logging failed',
      );
      await expect(controller.disconnect()).resolves.toBeUndefined();

      expect(mockProvider.disconnect).toHaveBeenCalledTimes(1);
      expect(controller.testGetInitialized()).toBe(false);
      expect(controller.getActiveProviderOrNull()).toBeNull();
    });

    it('waits for init to complete before resolving when state is Initializing', async () => {
      let resolveBlock!: () => void;
      const blockingPromise = new Promise<void>((resolve) => {
        resolveBlock = resolve;
      });

      let attempt = 0;
      (
        HyperLiquidProvider as MockedClass<typeof HyperLiquidProvider>
      ).mockImplementation(function () {
        attempt++;
        if (attempt === 1) {
          throw new Error('Transient failure');
        }
        return mockProvider;
      });

      // Block the first retry delay so init stays in Initializing
      (mockWait as Mock).mockImplementationOnce(() => blockingPromise);

      const mockOrderResult = {
        success: true,
        orderId: '123',
        status: 'filled',
      };
      vi.spyOn(mockTradingServiceInstance, 'placeOrder').mockResolvedValue(
        mockOrderResult,
      );

      // Start init (will fail first attempt → block on retry wait)
      const initPromise = controller.init();

      // Yield so init reaches the blocking wait
      await Promise.resolve();
      await Promise.resolve();
      expect(controller.state.initializationState).toBe(
        InitializationState.Initializing,
      );

      // Call placeOrder while init is still in-flight — should not throw
      const orderPromise = controller.placeOrder({
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        orderType: 'market',
      } as any);

      // Unblock init retry so initialization completes
      resolveBlock();

      await initPromise;
      const result = await orderPromise;

      expect(result).toEqual(expect.objectContaining({ orderId: '123' }));
    });

    it('waits for init before validating an order', async () => {
      const pendingRetry = createDeferred<void>();
      let attempt = 0;
      vi.mocked(HyperLiquidProvider).mockImplementation(function () {
        attempt += 1;
        if (attempt === 1) {
          throw new Error('Transient failure');
        }
        return mockProvider;
      });
      vi.mocked(mockWait).mockImplementationOnce(() => pendingRetry.promise);
      mockMarketDataServiceInstance.validateOrder.mockResolvedValue({
        isValid: true,
      });

      const initPromise = controller.init();
      await Promise.resolve();
      await Promise.resolve();
      const validationPromise = controller.validateOrder({
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        orderType: 'market',
      });

      expect(
        mockMarketDataServiceInstance.validateOrder,
      ).not.toHaveBeenCalled();
      pendingRetry.resolve();
      await initPromise;
      await expect(validationPromise).resolves.toStrictEqual({ isValid: true });
      expect(mockMarketDataServiceInstance.validateOrder).toHaveBeenCalledWith(
        expect.objectContaining({ provider: mockProvider }),
      );
    });

    it('waits for network reinitialization before selecting the capability provider', async () => {
      await controller.init();
      const replacementProvider = createMockHyperLiquidProvider();
      replacementProvider.getOrderCapabilities = vi.fn().mockResolvedValue({
        status: 'ready',
        providerId: 'hyperliquid',
        supportedStrategies: ['twap', 'scale', 'chase'],
      });
      vi.mocked(HyperLiquidProvider).mockImplementationOnce(function () {
        return replacementProvider;
      });

      const togglePromise = controller.toggleTestnet();
      const capabilitiesPromise = controller.getOrderCapabilities({
        symbol: 'BTC',
      });
      expect(replacementProvider.getOrderCapabilities).not.toHaveBeenCalled();

      await expect(togglePromise).resolves.toStrictEqual({
        success: true,
        isTestnet: true,
      });
      await expect(capabilitiesPromise).resolves.toStrictEqual({
        status: 'ready',
        providerId: 'hyperliquid',
        supportedStrategies: ['twap', 'scale', 'chase'],
      });
      expect(replacementProvider.getOrderCapabilities).toHaveBeenCalledWith({
        symbol: 'BTC',
      });
    });

    it('waits for init before selecting the capability provider', async () => {
      let resolveBlock!: () => void;
      const blockingPromise = new Promise<void>((resolve) => {
        resolveBlock = resolve;
      });
      let attempt = 0;
      (
        HyperLiquidProvider as MockedClass<typeof HyperLiquidProvider>
      ).mockImplementation(function () {
        attempt++;
        if (attempt === 1) {
          throw new Error('Transient failure');
        }
        return mockProvider;
      });
      (mockWait as Mock).mockImplementationOnce(() => blockingPromise);
      mockProvider.getOrderCapabilities = vi.fn().mockResolvedValue({
        status: 'ready',
        providerId: 'hyperliquid',
        supportedStrategies: ['twap', 'scale', 'chase'],
      });

      const initPromise = controller.init();
      await Promise.resolve();
      await Promise.resolve();
      expect(controller.state.initializationState).toBe(
        InitializationState.Initializing,
      );

      const capabilities = controller.getOrderCapabilities({ symbol: 'BTC' });
      expect(mockProvider.getOrderCapabilities).not.toHaveBeenCalled();
      resolveBlock();

      await initPromise;
      await expect(capabilities).resolves.toStrictEqual({
        status: 'ready',
        providerId: 'hyperliquid',
        supportedStrategies: ['twap', 'scale', 'chase'],
      });
      expect(mockProvider.getOrderCapabilities).toHaveBeenCalledWith({
        symbol: 'BTC',
      });
    });

    it('waits for init before calculating a strategy fee quote', async () => {
      let resolveBlock!: () => void;
      const blockingPromise = new Promise<void>((resolve) => {
        resolveBlock = resolve;
      });

      let attempt = 0;
      (
        HyperLiquidProvider as MockedClass<typeof HyperLiquidProvider>
      ).mockImplementation(function () {
        attempt++;
        if (attempt === 1) {
          throw new Error('Transient failure');
        }
        return mockProvider;
      });
      (mockWait as Mock).mockImplementationOnce(() => blockingPromise);

      const initPromise = controller.init();
      await Promise.resolve();
      await Promise.resolve();
      expect(controller.state.initializationState).toBe(
        InitializationState.Initializing,
      );

      const feePromise = controller.calculateFees({
        orderType: 'twap',
        symbol: 'BTC',
        providerId: 'hyperliquid',
      });
      expect(
        mockMarketDataServiceInstance.calculateFees,
      ).not.toHaveBeenCalled();

      resolveBlock();

      await initPromise;
      await expect(feePromise).resolves.toEqual({ totalFee: 0 });
      expect(mockMarketDataServiceInstance.calculateFees).toHaveBeenCalledWith(
        expect.objectContaining({
          provider: mockProvider,
          params: {
            orderType: 'twap',
            symbol: 'BTC',
            providerId: 'hyperliquid',
          },
        }),
      );
    });

    it('waits for init before calculating an ordinary fee quote', async () => {
      let resolveBlock!: () => void;
      const blockingPromise = new Promise<void>((resolve) => {
        resolveBlock = resolve;
      });

      let attempt = 0;
      (
        HyperLiquidProvider as MockedClass<typeof HyperLiquidProvider>
      ).mockImplementation(function () {
        attempt++;
        if (attempt === 1) {
          throw new Error('Transient failure');
        }
        return mockProvider;
      });
      (mockWait as Mock).mockImplementationOnce(() => blockingPromise);

      const initPromise = controller.init();
      await Promise.resolve();
      await Promise.resolve();
      expect(controller.state.initializationState).toBe(
        InitializationState.Initializing,
      );

      const feePromise = controller.calculateFees({
        orderType: 'market',
        symbol: 'BTC',
      });
      expect(
        mockMarketDataServiceInstance.calculateFees,
      ).not.toHaveBeenCalled();

      resolveBlock();

      await initPromise;
      await expect(feePromise).resolves.toEqual({ totalFee: 0 });
      expect(mockMarketDataServiceInstance.calculateFees).toHaveBeenCalledWith(
        expect.objectContaining({
          provider: mockProvider,
          params: {
            orderType: 'market',
            symbol: 'BTC',
          },
        }),
      );
    });

    it('throws CLIENT_NOT_INITIALIZED immediately when state is Failed', async () => {
      controller.testSetInitialized(false);
      controller.testUpdate((state) => {
        state.initializationState = InitializationState.Failed;
        state.initializationError = 'Network error';
      });

      await expect(
        controller.placeOrder({
          symbol: 'BTC',
          isBuy: true,
          size: '0.1',
          orderType: 'market',
        } as any),
      ).rejects.toThrow(PERPS_ERROR_CODES.CLIENT_NOT_INITIALIZED);
    });
  });

  describe('init', () => {
    it('initializes providers successfully', async () => {
      await controller.init();

      expect(controller.testGetInitialized()).toBe(true);
      expect(controller.testGetProviders().has('hyperliquid')).toBe(true);
      expect(mockMessenger.registerMethodActionHandlers).toHaveBeenCalledWith(
        controller,
        expect.arrayContaining([
          'getOrderCapabilities',
          'getMarginModeLock',
          'replacePositionTPSLLeg',
        ]),
      );
    });

    it('handles initialization when already initialized', async () => {
      // First initialization
      await controller.init();
      expect(controller.testGetInitialized()).toBe(true);

      // Second initialization should not throw
      await controller.init();
      expect(controller.testGetInitialized()).toBe(true);
    });

    it('allows retry after all initialization attempts fail', async () => {
      // Set up mock to throw errors BEFORE creating controller
      const networkError = new Error('Network error');
      (
        HyperLiquidProvider as MockedClass<typeof HyperLiquidProvider>
      ).mockImplementation(function () {
        throw networkError;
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
        return undefined;
      });

      const testController = new TestablePerpsController({
        messenger: createMockMessenger({ call: mockCall }),
        state: getDefaultPerpsControllerState(),
        infrastructure: createMockInfrastructure(),
      });

      // Explicitly start initialization (no longer auto-starts in constructor)
      testController.init().catch(() => {
        // Expected to fail - error is stored in state
      });

      // Wait for initialization to complete (retries happen instantly due to mocked wait())
      // Small delay allows async promise chain to resolve
      await new Promise((resolve) => setTimeout(resolve, 50));

      // Verify failure state
      expect(testController.state.initializationState).toBe('failed');
      expect(testController.state.initializationError).toBe('Network error');
      expect(testController.testGetInitialized()).toBe(false);

      // Network recovers - provider succeeds on next attempt
      (
        HyperLiquidProvider as MockedClass<typeof HyperLiquidProvider>
      ).mockImplementation(function () {
        return mockProvider;
      });

      // User retries initialization (e.g., via network switch)
      await testController.init();

      // Verify initialization succeeds (not cached failure)
      expect(testController.state.initializationState).toBe('initialized');
      expect(testController.state.initializationError).toBeNull();
      expect(testController.testGetInitialized()).toBe(true);
    }); // Fast execution with mocked wait()
  });
});
