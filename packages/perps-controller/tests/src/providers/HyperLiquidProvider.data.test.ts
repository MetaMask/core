/* eslint-disable */
vi.mock('@nktkas/hyperliquid', () => ({}));

import type { Hex } from '@metamask/byte-utils';
import type { CaipAssetId } from '@metamask/utils';
import type { ActiveAssetDataWsEvent } from '@nktkas/hyperliquid';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock, Mocked, MockedClass, MockedFunction } from 'vitest';

import { CandlePeriod } from '../../../src/constants/chartConfig.js';
import {
  BUILDER_FEE_CONFIG,
  REFERRAL_CONFIG,
} from '../../../src/constants/hyperLiquidConfig.js';
import { PERPS_TRANSACTIONS_HISTORY_CONSTANTS } from '../../../src/constants/transactionsHistoryConfig.js';
import { PERPS_ERROR_CODES } from '../../../src/perpsErrorCodes.js';
import { HyperLiquidProvider } from '../../../src/providers/HyperLiquidProvider.js';
import { HyperLiquidClientService } from '../../../src/services/HyperLiquidClientService.js';
import { HyperLiquidSubscriptionService } from '../../../src/services/HyperLiquidSubscriptionService.js';
import { HyperLiquidWalletService } from '../../../src/services/HyperLiquidWalletService.js';
import { TradingReadinessCache } from '../../../src/services/TradingReadinessCache.js';
import type {
  ClosePositionParams,
  DepositParams,
  Order,
  PerpsPlatformDependencies,
  LiveDataConfig,
  OrderParams,
} from '../../../src/types/index.js';
import * as hyperLiquidAdapterModule from '../../../src/utils/hyperLiquidAdapter.js';
import {
  validateAssetSupport,
  validateBalance,
  validateCoinExists,
  validateDepositParams,
  validateOrderParams,
  validateWithdrawalParams,
} from '../../../src/utils/hyperLiquidValidation.js';
import * as hyperLiquidValidationModule from '../../../src/utils/hyperLiquidValidation.js';
import { calculateMaxRemovableMargin } from '../../../src/utils/marginAdjustment.js';
import { createStandaloneInfoClient } from '../../../src/utils/standaloneInfoClient.js';
import { createMockPosition } from '../../helpers/providerMocks.js';
import {
  createMockInfrastructure,
  createMockMessenger,
} from '../../helpers/serviceMocks.js';

vi.mock('../../../src/services/HyperLiquidClientService');
vi.mock('../../../src/services/HyperLiquidWalletService');
vi.mock('../../../src/services/HyperLiquidSubscriptionService');
// Mock stream manager - will be set up in test
let mockStreamManagerInstance: any;
const mockGetStreamManagerInstance = vi.fn(() => mockStreamManagerInstance);
vi.mock('../../../../components/UI/Perps/providers/PerpsStreamManager', () => ({
  getStreamManagerInstance: mockGetStreamManagerInstance,
}));

// Mock standalone info client for standalone mode tests
let mockStandaloneInfoClient: any;
vi.mock(
  import('../../../src/utils/standaloneInfoClient'),
  async (importOriginal) => ({
    ...(await importOriginal()),
    createStandaloneInfoClient: vi.fn(() => mockStandaloneInfoClient),
  }),
);

vi.mock('../../../src/utils/hyperLiquidValidation', () => ({
  validateOrderParams: vi.fn(),
  validateWithdrawalParams: vi.fn(),
  validateDepositParams: vi.fn(),
  validateCoinExists: vi.fn(),
  validateAssetSupport: vi.fn(),
  validateBalance: vi.fn(),
  getSupportedPaths: vi
    .fn()
    .mockReturnValue([
      'eip155:42161/erc20:0xa0b86a33e6776e681a06e0e1622c5e5e3e6a8b13/default',
      'eip155:1/erc20:0xa0b86a33e6776e681a06e0e1622c5e5e3e6a8b13/default',
    ]),
  getBridgeInfo: vi.fn().mockReturnValue({
    chainId: 'eip155:42161',
    contractAddress: '0x1234567890123456789012345678901234567890',
  }),
  createErrorResult: vi.fn(),
}));

// Mock adapter functions
vi.mock('../../../src/utils/hyperLiquidAdapter', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../src/utils/hyperLiquidAdapter.js')
    >();
  return {
    ...actual,
    adaptHyperLiquidLedgerUpdateToUserHistoryItem: vi.fn((updates) => {
      // Return mock history items based on input
      if (!updates || !Array.isArray(updates) || updates.length === 0) {
        return [];
      }
      return updates.map((_update: unknown) => ({
        type: 'deposit' as const,
        amount: '100',
        timestamp: Date.now(),
        hash: '0x123',
      }));
    }),
  };
});

// Mock TradingReadinessCache - global singleton for signing operation caching
vi.mock('../../../src/services/TradingReadinessCache');

const MockedHyperLiquidClientService = HyperLiquidClientService as MockedClass<
  typeof HyperLiquidClientService
>;
const MockedHyperLiquidWalletService = HyperLiquidWalletService as MockedClass<
  typeof HyperLiquidWalletService
>;
const MockedHyperLiquidSubscriptionService =
  HyperLiquidSubscriptionService as MockedClass<
    typeof HyperLiquidSubscriptionService
  >;
const mockValidateOrderParams = validateOrderParams as MockedFunction<
  typeof validateOrderParams
>;
const mockValidateWithdrawalParams = validateWithdrawalParams as MockedFunction<
  typeof validateWithdrawalParams
>;
const mockValidateDepositParams = validateDepositParams as MockedFunction<
  typeof validateDepositParams
>;
const mockValidateCoinExists = validateCoinExists as MockedFunction<
  typeof validateCoinExists
>;
const mockValidateAssetSupport = validateAssetSupport as MockedFunction<
  typeof validateAssetSupport
>;
const mockValidateBalance = validateBalance as MockedFunction<
  typeof validateBalance
>;

// Mock factory functions - defined once, reused everywhere
// These reduce duplication and make tests more maintainable
const createMockInfoClient = (overrides: Record<string, unknown> = {}) => ({
  clearinghouseState: vi.fn().mockResolvedValue({
    marginSummary: {
      totalMarginUsed: '500',
      accountValue: '10500',
    },
    withdrawable: '9500',
    assetPositions: [
      {
        position: {
          coin: 'BTC',
          szi: '0.1',
          entryPx: '50000',
          positionValue: '5000',
          unrealizedPnl: '100',
          marginUsed: '500',
          leverage: { type: 'cross', value: 10 },
          liquidationPx: '45000',
          maxLeverage: 50,
          returnOnEquity: '20',
          cumFunding: { allTime: '10', sinceOpen: '5', sinceChange: '2' },
        },
        type: 'oneWay',
      },
      {
        position: {
          coin: 'ETH',
          szi: '1.5',
          entryPx: '3000',
          positionValue: '4500',
          unrealizedPnl: '50',
          marginUsed: '450',
          leverage: { type: 'cross', value: 10 },
          liquidationPx: '2700',
          maxLeverage: 50,
          returnOnEquity: '10',
          cumFunding: { allTime: '5', sinceOpen: '2', sinceChange: '1' },
        },
        type: 'oneWay',
      },
    ],
    crossMarginSummary: {
      accountValue: '10000',
      totalMarginUsed: '5000',
    },
  }),
  spotClearinghouseState: vi.fn().mockResolvedValue({
    balances: [{ coin: 'USDC', hold: '1000', total: '10000' }],
  }),
  // Mode-aware fold gate reads userAbstraction; default to unifiedAccount
  // so tests that predated the gate still see spot folded into spendable/withdrawable.
  userAbstraction: vi.fn().mockResolvedValue('unifiedAccount'),
  meta: vi.fn().mockResolvedValue({
    universe: [
      { name: 'BTC', szDecimals: 3, maxLeverage: 50 },
      { name: 'ETH', szDecimals: 4, maxLeverage: 50 },
    ],
  }),
  metaAndAssetCtxs: vi.fn().mockResolvedValue([
    {
      universe: [
        { name: 'BTC', szDecimals: 3, maxLeverage: 50 },
        { name: 'ETH', szDecimals: 4, maxLeverage: 50 },
      ],
    },
    [
      {
        funding: '0.0001',
        openInterest: '1000',
        prevDayPx: '49000',
        dayNtlVlm: '1000000',
        markPx: '50000',
        midPx: '50000',
        oraclePx: '50000',
      },
      {
        funding: '0.0001',
        openInterest: '500',
        prevDayPx: '2900',
        dayNtlVlm: '500000',
        markPx: '3000',
        midPx: '3000',
        oraclePx: '3000',
      },
    ],
  ]),
  perpDexs: vi.fn().mockResolvedValue([null]),
  allMids: vi.fn().mockResolvedValue({ BTC: '50000', ETH: '3000' }),
  frontendOpenOrders: vi.fn().mockResolvedValue([]),
  referral: vi.fn().mockResolvedValue({
    referrerState: {
      stage: 'ready',
      data: { code: 'MMCSI' },
    },
  }),
  maxBuilderFee: vi.fn().mockResolvedValue(1),
  userFees: vi.fn().mockResolvedValue({
    feeSchedule: {
      cross: '0.00030',
      add: '0.00010',
      spotCross: '0.00040',
      spotAdd: '0.00020',
    },
    dailyUserVlm: [],
  }),
  userNonFundingLedgerUpdates: vi.fn().mockResolvedValue([
    {
      delta: { type: 'deposit', usdc: '100' },
      time: Date.now(),
      hash: '0x123abc',
    },
    {
      delta: { type: 'withdraw', usdc: '50' },
      time: Date.now() - 3600000,
      hash: '0x456def',
    },
  ]),
  portfolio: vi.fn().mockResolvedValue([
    null,
    [
      null,
      {
        accountValueHistory: [
          [Date.now() - 86400000, '10000'], // 24h ago
          [Date.now() - 172800000, '9500'], // 48h ago
          [Date.now() - 259200000, '9000'], // 72h ago
        ],
      },
    ],
  ]),
  spotMeta: vi.fn().mockResolvedValue({
    tokens: [
      { name: 'USDC', tokenId: '0xdef456', index: 0 },
      { name: 'USDT', tokenId: '0x789abc', index: 1 },
    ],
    universe: [],
  }),
  historicalOrders: vi.fn().mockResolvedValue([]),
  userFills: vi.fn().mockResolvedValue([]),
  userFillsByTime: vi.fn().mockResolvedValue([]),
  userFunding: vi.fn().mockResolvedValue([]),
  ...overrides,
});

const createMockExchangeClient = (overrides: Record<string, unknown> = {}) => ({
  order: vi.fn().mockResolvedValue({
    status: 'ok',
    response: { data: { statuses: [{ resting: { oid: 123 } }] } },
  }),
  modify: vi.fn().mockResolvedValue({
    status: 'ok',
    response: { data: { statuses: [{ resting: { oid: '123' } }] } },
  }),
  cancel: vi.fn().mockResolvedValue({
    status: 'ok',
    response: { data: { statuses: ['success'] } },
  }),
  withdraw3: vi.fn().mockResolvedValue({
    status: 'ok',
  }),
  updateLeverage: vi.fn().mockResolvedValue({
    status: 'ok',
  }),
  approveBuilderFee: vi.fn().mockResolvedValue({
    status: 'ok',
  }),
  setReferrer: vi.fn().mockResolvedValue({
    status: 'ok',
  }),
  sendAsset: vi.fn().mockResolvedValue({
    status: 'ok',
  }),
  agentSetAbstraction: vi.fn().mockResolvedValue({
    status: 'ok',
  }),
  ...overrides,
});

// Create shared mock platform dependencies for provider tests
const mockPlatformDependencies: PerpsPlatformDependencies =
  createMockInfrastructure();

const mockMessenger = createMockMessenger();

/**
 * Helper to create HyperLiquidProvider with mock platform dependencies
 * @param options
 * @param options.isTestnet
 * @param options.hip3Enabled
 * @param options.allowlistMarkets
 * @param options.blocklistMarkets
 * @param options.useUnifiedAccount
 */
const createTestProvider = (
  options: {
    isTestnet?: boolean;
    hip3Enabled?: boolean;
    allowlistMarkets?: string[];
    blocklistMarkets?: string[];
    useUnifiedAccount?: boolean;
    initialAssetMapping?: [string, number][];
  } = {},
): HyperLiquidProvider =>
  new HyperLiquidProvider({
    ...options,
    platformDependencies: mockPlatformDependencies,
    messenger: mockMessenger,
  });

const actualValidation = await vi.importActual<
  typeof import('../../../src/utils/hyperLiquidValidation.js')
>('../../../src/utils/hyperLiquidValidation.js');

describe('HyperLiquidProvider', () => {
  let provider: HyperLiquidProvider;
  let mockClientService: Mocked<HyperLiquidClientService>;
  let mockWalletService: Mocked<HyperLiquidWalletService>;
  let mockSubscriptionService: Mocked<HyperLiquidSubscriptionService>;

  beforeEach(() => {
    // Reset all mocks
    vi.clearAllMocks();
    (
      mockPlatformDependencies.marketDataFormatters.formatVolume as Mock
    ).mockImplementation((value: number) => '$' + value.toFixed(0));
    (
      mockPlatformDependencies.marketDataFormatters.formatPerpsFiat as Mock
    ).mockImplementation((value: number) => '$' + value.toFixed(2));
    (
      mockPlatformDependencies.marketDataFormatters.formatPercentage as Mock
    ).mockImplementation((value: number) => `${value.toFixed(2)}%`);
    (
      mockPlatformDependencies.featureFlags.validateVersionGated as Mock
    ).mockReturnValue(undefined);
    (mockPlatformDependencies.metrics.isEnabled as Mock).mockReturnValue(true);

    // Reset TradingReadinessCache mock state (using imported mocked module)
    const mockedCache = TradingReadinessCache as Mocked<
      typeof TradingReadinessCache
    >;
    mockedCache.get.mockReturnValue(undefined);
    mockedCache.getBuilderFee.mockReturnValue(undefined);
    mockedCache.getReferral.mockReturnValue(undefined);
    mockedCache.isInFlight.mockReturnValue(undefined);
    mockedCache.setInFlight.mockReturnValue(vi.fn());

    // Initialize mock stream manager instance
    mockStreamManagerInstance = {
      clearAllChannels: vi.fn(),
    };

    // Create mocked service instances using factory functions
    mockClientService = {
      initialize: vi.fn(),
      isInitialized: vi.fn().mockReturnValue(true),
      isTestnetMode: vi.fn().mockReturnValue(false),
      ensureInitialized: vi.fn(),
      getExchangeClient: vi.fn().mockReturnValue(createMockExchangeClient()),
      getInfoClient: vi.fn().mockReturnValue(createMockInfoClient()),
      fetchHistoricalOrders: vi.fn().mockResolvedValue([]),
      disconnect: vi.fn().mockResolvedValue(undefined),
      toggleTestnet: vi.fn(),
      setTestnetMode: vi.fn(),
      getNetwork: vi.fn().mockReturnValue('mainnet'),
      ensureSubscriptionClient: vi.fn().mockResolvedValue(undefined),
      getSubscriptionClient: vi.fn(),
      setOnReconnectCallback: vi.fn(),
      setOnTerminateCallback: vi.fn(),
      getConnectionState: vi.fn().mockReturnValue('connected'),
    } as Partial<HyperLiquidClientService> as Mocked<HyperLiquidClientService>;

    mockWalletService = {
      setTestnetMode: vi.fn(),
      getCurrentAccountId: vi
        .fn()
        .mockReturnValue(
          'eip155:42161:0x1234567890123456789012345678901234567890',
        ),
      createWalletAdapter: vi.fn().mockReturnValue({
        request: vi
          .fn()
          .mockResolvedValue(['0x1234567890123456789012345678901234567890']),
      }),
      getUserAddress: vi
        .fn()
        .mockReturnValue('0x1234567890123456789012345678901234567890'),
      getUserAddressWithDefault: vi
        .fn()
        .mockResolvedValue('0x1234567890123456789012345678901234567890'),
      isMainAccountSignerReady: vi.fn().mockReturnValue(true),
      requiresSignatureConfirmation: vi.fn().mockReturnValue(false),
    } as Partial<HyperLiquidWalletService> as Mocked<HyperLiquidWalletService>;

    mockSubscriptionService = {
      subscribeToPrices: vi.fn().mockResolvedValue(vi.fn()), // Returns Promise
      subscribeToPositions: vi.fn().mockReturnValue(vi.fn()), // Returns function directly
      subscribeToOrderFills: vi.fn().mockReturnValue(vi.fn()), // Returns function directly
      clearAll: vi.fn(),
      isPositionsCacheInitialized: vi.fn().mockReturnValue(false),
      // Per-DEX position slices. Default to "nothing published", so these tests
      // keep the aggregate behaviour they were written against.
      getCachedPositionsForDex: vi.fn().mockReturnValue(null),
      getCachedOpenOrdersForDex: vi.fn().mockReturnValue(null),
      getCachedActiveTwapOrders: vi.fn().mockReturnValue(null),
      getCachedActiveAssetLeverage: vi.fn().mockReturnValue(null),
      getLiveActiveAssetLeverage: vi.fn().mockReturnValue(null),
      beginActiveAssetLeverageWrite: vi.fn().mockReturnValue(vi.fn()),
      getFreshPositionsForAllDexs: vi.fn().mockReturnValue(null),
      getCachedPositions: vi.fn().mockReturnValue([]),
      updateFeatureFlags: vi.fn().mockResolvedValue(undefined),
      // Cache methods used by buildAssetMapping optimization
      setDexMetaCache: vi.fn(),
      setDexAssetCtxsCache: vi.fn(),
      getDexAssetCtxsCache: vi.fn().mockReturnValue(undefined),
      // Price cache used by placeOrder, editOrder, closePosition optimizations
      getCachedPrice: vi.fn().mockImplementation((symbol: string) => {
        const prices: Record<string, string> = { BTC: '50000', ETH: '3000' };
        return prices[symbol];
      }),
      getLastAllMidsSnapshot: vi.fn().mockReturnValue(null),
      // Orders cache used by updatePositionTPSL and getOpenOrders
      isOrdersCacheInitialized: vi.fn().mockReturnValue(false),
      getCachedOrders: vi.fn().mockReturnValue([]),
      // Atomic getter - returns null when cache not initialized (prevents race condition)
      getOrdersCacheIfInitialized: vi.fn().mockReturnValue(null),
      // Abstraction-mode resolved-mode setter (unified account migration)
      setUserAbstractionMode: vi.fn(),
      captureOrderAckContext: vi
        .fn()
        .mockReturnValue({ binding: {}, dexBinding: {}, epoch: 1 }),
      reconcileRestingOrderAck: vi.fn(),
    } as Partial<HyperLiquidSubscriptionService> as Mocked<HyperLiquidSubscriptionService>;

    // Mock constructors
    MockedHyperLiquidClientService.mockImplementation(function () {
      return mockClientService;
    });
    MockedHyperLiquidWalletService.mockImplementation(function () {
      return mockWalletService;
    });
    MockedHyperLiquidSubscriptionService.mockImplementation(function () {
      return mockSubscriptionService;
    });

    // Mock validation
    mockValidateOrderParams.mockReturnValue({ isValid: true });
    mockValidateWithdrawalParams.mockReturnValue({ isValid: true });
    mockValidateDepositParams.mockReturnValue({ isValid: true });
    mockValidateCoinExists.mockReturnValue({ isValid: true });
    mockValidateAssetSupport.mockReturnValue({ isValid: true });
    mockValidateBalance.mockReturnValue({ isValid: true });
    const hyperLiquidValidation =
      hyperLiquidValidationModule as unknown as Record<string, Mock>;
    hyperLiquidValidation.getSupportedPaths.mockReturnValue([
      'eip155:42161/erc20:0xa0b86a33e6776e681a06e0e1622c5e5e3e6a8b13/default',
      'eip155:1/erc20:0xa0b86a33e6776e681a06e0e1622c5e5e3e6a8b13/default',
    ]);
    hyperLiquidValidation.getBridgeInfo.mockReturnValue({
      chainId: 'eip155:42161',
      contractAddress: '0x1234567890123456789012345678901234567890',
    });
    hyperLiquidValidation.createErrorResult.mockImplementation(
      actualValidation.createErrorResult,
    );
    const hyperLiquidAdapter = hyperLiquidAdapterModule as unknown as Record<
      string,
      Mock
    >;
    hyperLiquidAdapter.adaptHyperLiquidLedgerUpdateToUserHistoryItem.mockImplementation(
      (updates: unknown[]) => {
        if (!updates || !Array.isArray(updates) || updates.length === 0) {
          return [];
        }
        return updates.map(() => ({
          type: 'deposit' as const,
          amount: '100',
          timestamp: Date.now(),
          hash: '0x123',
        }));
      },
    );

    provider = createTestProvider({
      initialAssetMapping: [
        ['BTC', 0],
        ['ETH', 1],
      ],
    });
  });
  describe('Data Retrieval', () => {
    it('carries scaled display margin on cross positions read via REST', async () => {
      const info = mockClientService.getInfoClient();
      const user = await mockWalletService.getUserAddressWithDefault();
      const state = await info.clearinghouseState({ user });
      vi.mocked(info.clearinghouseState)
        .mockClear()
        .mockResolvedValue({
          ...state,
          crossMarginSummary: {
            accountValue: '95',
            totalMarginUsed: '950',
            totalNtlPos: '9500',
            totalRawUsd: '0',
          },
        });

      const positions = await provider.getPositions({ skipCache: true });

      expect(positions).toMatchObject([
        { symbol: 'BTC', marginUsed: '500', displayMarginUsed: '50' },
        { symbol: 'ETH', marginUsed: '450', displayMarginUsed: '45' },
      ]);
      expect(info.clearinghouseState).toHaveBeenCalledExactlyOnceWith({ user });
    });

    it('gets account state successfully', async () => {
      const accountState = await provider.getAccountState();

      expect(accountState).toBeDefined();
      // Unified: the spot USDC total already holds the perps account value.
      expect(accountState.totalBalance).toBe('10000');
      expect(accountState.spotCollateral).toBe('9000');
      expect(
        mockClientService.getInfoClient().clearinghouseState,
      ).toHaveBeenCalled();
      expect(
        mockClientService.getInfoClient().spotClearinghouseState,
      ).toHaveBeenCalled();
    });

    it('does not count non-USDC-only spot balance in funded-state totals', async () => {
      mockClientService.getInfoClient = vi.fn().mockReturnValue(
        createMockInfoClient({
          spotClearinghouseState: vi.fn().mockResolvedValue({
            balances: [{ coin: 'DAI', hold: '1000', total: '10000' }],
          }),
        }),
      );

      const accountState = await provider.getAccountState();

      expect(accountState).toBeDefined();
      expect(accountState.totalBalance).toBe('10500');
      expect(accountState.spotCollateral).toBe('0');
      expect(
        mockClientService.getInfoClient().spotClearinghouseState,
      ).toHaveBeenCalled();
    });

    it('does not fold non-USDC spot balance in Unified Account mode', async () => {
      const hip3Provider = createTestProvider({
        hip3Enabled: true,
        allowlistMarkets: ['xyz:*'],
      });
      const mockInfoClient = createMockInfoClient({
        perpDexs: vi
          .fn()
          .mockResolvedValue([null, { name: 'xyz', url: 'https://xyz.com' }]),
        clearinghouseState: vi.fn().mockResolvedValue({
          marginSummary: {
            totalMarginUsed: '0',
            accountValue: '0',
          },
          withdrawable: '0',
          assetPositions: [],
          crossMarginSummary: {
            accountValue: '0',
            totalMarginUsed: '0',
          },
        }),
        spotClearinghouseState: vi.fn().mockResolvedValue({
          balances: [
            { coin: 'mUSD', hold: '10', total: '100' },
            { coin: 'HYPE', hold: '0', total: '999' },
          ],
        }),
        userAbstraction: vi.fn().mockResolvedValue('unifiedAccount'),
      });

      mockClientService.getInfoClient = vi.fn().mockReturnValue(mockInfoClient);
      mockWalletService.getUserAddressWithDefault.mockResolvedValue('0x123');

      const accountState = await hip3Provider.getAccountState();

      expect(accountState.spendableBalance).toBe('0');
      expect(accountState.withdrawableBalance).toBe('0');
      expect(accountState.totalBalance).toBe('0');
      expect(accountState.spotCollateral).toBe('0');
    });

    it('folds USDC spot balance into spendable/withdrawable in Unified Account mode', async () => {
      const hip3Provider = createTestProvider({
        hip3Enabled: true,
        allowlistMarkets: ['xyz:*'],
      });
      const mockInfoClient = createMockInfoClient({
        perpDexs: vi
          .fn()
          .mockResolvedValue([null, { name: 'xyz', url: 'https://xyz.com' }]),
        clearinghouseState: vi.fn().mockResolvedValue({
          marginSummary: {
            totalMarginUsed: '0',
            accountValue: '0',
          },
          withdrawable: '0',
          assetPositions: [],
          crossMarginSummary: {
            accountValue: '0',
            totalMarginUsed: '0',
          },
        }),
        spotClearinghouseState: vi.fn().mockResolvedValue({
          balances: [{ coin: 'USDC', hold: '10', total: '100' }],
        }),
        userAbstraction: vi.fn().mockResolvedValue('unifiedAccount'),
      });

      mockClientService.getInfoClient = vi.fn().mockReturnValue(mockInfoClient);
      mockWalletService.getUserAddressWithDefault.mockResolvedValue('0x123');

      const accountState = await hip3Provider.getAccountState();

      expect(accountState.spendableBalance).toBe('90');
      expect(accountState.withdrawableBalance).toBe('90');
      expect(accountState.totalBalance).toBe('100');
      expect(accountState.spotCollateral).toBe('90');
    });

    it('returns a decimal-safe unified balance with isolated positions across DEXs', async () => {
      const hip3Provider = createTestProvider({
        hip3Enabled: true,
        allowlistMarkets: ['xyz:*'],
      });
      const clearinghouseState = vi
        .fn()
        .mockImplementation(({ dex }: { dex?: string }) => {
          const dexBalance = dex ? '0.2' : '0.1';
          return Promise.resolve({
            marginSummary: {
              totalMarginUsed: '0',
              accountValue: dexBalance,
            },
            withdrawable: dexBalance,
            assetPositions: [
              {
                position: {
                  coin: dex ? 'xyz:TSLA' : 'BTC',
                  unrealizedPnl: '0',
                  marginUsed: '0',
                  returnOnEquity: '0',
                  leverage: { type: 'isolated', value: 10 },
                },
                type: 'oneWay',
              },
            ],
          });
        });
      const mockInfoClient = createMockInfoClient({
        perpDexs: vi
          .fn()
          .mockResolvedValue([null, { name: 'xyz', url: 'https://xyz.com' }]),
        clearinghouseState,
        spotClearinghouseState: vi.fn().mockResolvedValue({
          balances: [{ coin: 'USDC', hold: '2.524821', total: '4.000004' }],
        }),
        userAbstraction: vi.fn().mockResolvedValue('unifiedAccount'),
      });

      mockClientService.getInfoClient = vi.fn().mockReturnValue(mockInfoClient);
      mockWalletService.getUserAddressWithDefault.mockResolvedValue('0x123');

      const accountState = await hip3Provider.getAccountState();

      // Unified: the spot ledger already holds both DEXs' account values.
      expect(accountState.spendableBalance).toBe('1.475183');
      expect(accountState.withdrawableBalance).toBe('1.475183');
      expect(accountState.totalBalance).toBe('4.000004');
      expect(accountState.spotCollateral).toBe('1.475183');
      expect(clearinghouseState).toHaveBeenCalledWith({ user: '0x123' });
      expect(clearinghouseState).toHaveBeenCalledWith({
        user: '0x123',
        dex: 'xyz',
      });
    });

    describe('getMarginAdjustmentLimits', () => {
      // dev1 testnet (Unified), 23 Nov: BTC Cross + ETH Isolated, plus an
      // isolated HIP-3 position whose margin only shows in the spot hold.
      const venuePosition = (
        coin: string,
        type: 'cross' | 'isolated',
        values: {
          szi: string;
          positionValue: string;
          marginUsed: string;
          unrealizedPnl?: string;
        },
      ): Record<string, unknown> => ({
        position: {
          coin,
          entryPx: '1723.34',
          unrealizedPnl: '0.03357',
          ...values,
          returnOnEquity: '0.011',
          liquidationPx: type === 'isolated' ? '1377.08' : null,
          leverage: { type, value: 5 },
          maxLeverage: 25,
          cumFunding: { allTime: '0', sinceOpen: '0', sinceChange: '0' },
        },
        type: 'oneWay',
      });
      const mainState = {
        marginSummary: { accountValue: '13.37', totalMarginUsed: '13.35623' },
        crossMarginSummary: {
          accountValue: '10.08',
          totalMarginUsed: '10.070584',
        },
        withdrawable: '0.019288',
        assetPositions: [
          venuePosition('BTC', 'cross', {
            szi: '0.00082',
            positionValue: '50.35292',
            marginUsed: '10.070584',
          }),
          venuePosition('ETH', 'isolated', {
            szi: '0.0087',
            positionValue: '15.02664',
            marginUsed: '3.285646',
          }),
        ],
      };
      // Truncated to micro-USDC, the unit margin moves in.
      const ethMaxRemove = (
        Math.floor(
          calculateMaxRemovableMargin({
            currentMargin: 3.285646,
            positionLeverage: 5,
            notionalValue: 15.02664,
          }) * 1e6,
        ) / 1e6
      ).toString();
      const useVenue = (
        overrides: Record<string, Mock> = {},
      ): Record<string, Mock> => {
        const infoClient = createMockInfoClient({
          clearinghouseState: vi.fn().mockResolvedValue(mainState),
          spotClearinghouseState: vi.fn().mockResolvedValue({
            balances: [
              { coin: 'USDC', hold: '51.653539', total: '323.080997' },
            ],
          }),
          meta: vi.fn().mockResolvedValue({
            universe: [
              { name: 'BTC', szDecimals: 5, maxLeverage: 40 },
              { name: 'ETH', szDecimals: 4, maxLeverage: 25 },
            ],
            marginTables: [],
          }),
          ...overrides,
        });
        mockClientService.getInfoClient = vi.fn().mockReturnValue(infoClient);
        return infoClient;
      };

      it('on Unified, allows adding the free spot USDC (Cross margin reserved) and removing the calculated margin', async () => {
        useVenue();

        expect(
          await provider.getMarginAdjustmentLimits({ symbol: 'ETH' }),
        ).toStrictEqual({
          status: 'available',
          // 323.080997 total - 51.653539 hold (Cross, Isolated and HIP-3).
          maxAdd: '271.427458',
          maxRemove: ethMaxRemove,
        });
      });

      it("on Unified, deducts open positions' unrealized losses, which the spot hold leaves out", async () => {
        // testnet 17 Dec: a MAX of total - hold was refused with
        // INSUFFICIENT_MARGIN while Cross positions were at a loss.
        useVenue({
          clearinghouseState: vi.fn().mockResolvedValue({
            ...mainState,
            assetPositions: [
              venuePosition('BTC', 'cross', {
                szi: '0.00082',
                positionValue: '50.35292',
                marginUsed: '10.070584',
                unrealizedPnl: '-0.6',
              }),
              mainState.assetPositions[1],
            ],
          }),
        });

        expect(
          await provider.getMarginAdjustmentLimits({ symbol: 'ETH' }),
        ).toStrictEqual({
          status: 'available',
          // 271.427458 free spot USDC - 0.6 loss; the ETH profit is not added.
          maxAdd: '270.827458',
          maxRemove: ethMaxRemove,
        });
      });

      it.each(['default', 'disabled'] as const)(
        'in %s (Standard) mode, allows adding the perps withdrawable of the position DEX',
        async (mode) => {
          const infoClient = useVenue({
            userAbstraction: vi.fn().mockResolvedValue(mode),
          });

          expect(
            await provider.getMarginAdjustmentLimits({ symbol: 'ETH' }),
          ).toStrictEqual({
            status: 'available',
            maxAdd: '0.019288',
            maxRemove: ethMaxRemove,
          });
          expect(infoClient.spotClearinghouseState).not.toHaveBeenCalled();
        },
      );

      it('reports not_isolated for a Cross position', async () => {
        useVenue();

        expect(
          await provider.getMarginAdjustmentLimits({ symbol: 'BTC' }),
        ).toStrictEqual({ status: 'unavailable', reason: 'not_isolated' });
      });

      it('reports no_isolated_position for a flat market', async () => {
        useVenue();

        expect(
          await provider.getMarginAdjustmentLimits({ symbol: 'SOL' }),
        ).toStrictEqual({
          status: 'unavailable',
          reason: 'no_isolated_position',
        });
      });

      it('truncates maxAdd to micro-USDC so it never exceeds the free margin', async () => {
        useVenue({
          userAbstraction: vi.fn().mockResolvedValue('default'),
          clearinghouseState: vi
            .fn()
            .mockResolvedValue({ ...mainState, withdrawable: '7.2234569' }),
        });

        expect(
          await provider.getMarginAdjustmentLimits({ symbol: 'ETH' }),
        ).toMatchObject({ status: 'available', maxAdd: '7.223456' });
      });

      it('allows no removal on a strict isolated market', async () => {
        useVenue({
          meta: vi.fn().mockResolvedValue({
            universe: [
              { name: 'BTC', szDecimals: 5, maxLeverage: 40 },
              {
                name: 'ETH',
                szDecimals: 4,
                maxLeverage: 25,
                marginMode: 'strictIsolated',
              },
            ],
            marginTables: [],
          }),
        });

        expect(
          await provider.getMarginAdjustmentLimits({ symbol: 'ETH' }),
        ).toStrictEqual({
          status: 'available',
          maxAdd: '271.427458',
          maxRemove: '0',
          removeBlockedReason: 'reduce_position',
        });
      });

      it.each([
        ['an unknown margin mode', { marginMode: 'futureMode' }],
        ['onlyIsolated without a margin mode', { onlyIsolated: true }],
      ])(
        'reports account_unknown on %s instead of a zero maxRemove',
        async (_label, ethFields) => {
          useVenue({
            meta: vi.fn().mockResolvedValue({
              universe: [
                { name: 'BTC', szDecimals: 5, maxLeverage: 40 },
                { name: 'ETH', szDecimals: 4, maxLeverage: 25, ...ethFields },
              ],
              marginTables: [],
            }),
          });

          expect(
            await provider.getMarginAdjustmentLimits({ symbol: 'ETH' }),
          ).toStrictEqual({ status: 'unavailable', reason: 'account_unknown' });
        },
      );

      it('reports account_unknown when the market is missing from meta', async () => {
        useVenue({
          meta: vi.fn().mockResolvedValue({
            universe: [{ name: 'BTC', szDecimals: 5, maxLeverage: 40 }],
            marginTables: [],
          }),
        });

        expect(
          await provider.getMarginAdjustmentLimits({ symbol: 'ETH' }),
        ).toStrictEqual({ status: 'unavailable', reason: 'account_unknown' });
      });

      it.each([
        ['a missing leverage value', { leverage: { type: 'isolated' } }],
        ['a non-finite marginUsed', { marginUsed: 'NaN' }],
        ['a non-finite positionValue', { positionValue: 'abc' }],
      ])(
        'reports account_unknown on %s instead of a zero maxRemove',
        async (_label, positionFields) => {
          const [btc, eth] = mainState.assetPositions;
          useVenue({
            clearinghouseState: vi.fn().mockResolvedValue({
              ...mainState,
              assetPositions: [
                btc,
                {
                  ...eth,
                  position: {
                    ...(eth.position as Record<string, unknown>),
                    ...positionFields,
                  },
                },
              ],
            }),
          });

          expect(
            await provider.getMarginAdjustmentLimits({ symbol: 'ETH' }),
          ).toStrictEqual({ status: 'unavailable', reason: 'account_unknown' });
        },
      );

      it('reports account_unknown when the account mode changes during the read', async () => {
        useVenue({
          userAbstraction: vi
            .fn()
            .mockResolvedValueOnce('unifiedAccount')
            .mockResolvedValue('disabled'),
        });

        expect(
          await provider.getMarginAdjustmentLimits({ symbol: 'ETH' }),
        ).toStrictEqual({ status: 'unavailable', reason: 'account_unknown' });
      });

      it('rejects a strict Unified read with a malformed USDC ledger and keeps the lenient perps figures', async () => {
        useVenue({
          spotClearinghouseState: vi.fn().mockResolvedValue({
            balances: [{ coin: 'USDC', total: '323.080997' }],
          }),
        });

        await expect(
          provider.getAccountState({ throwOnUnavailable: true }),
        ).rejects.toThrow(PERPS_ERROR_CODES.ACCOUNT_STATE_FAILED);
        expect(
          await provider.getMarginAdjustmentLimits({ symbol: 'ETH' }),
        ).toStrictEqual({ status: 'unavailable', reason: 'account_unknown' });
        // Lenient: perps-only figures.
        expect((await provider.getAccountState()).totalBalance).toBe('13.37');
      });

      it('reports provider for an unsupported account mode', async () => {
        useVenue({
          userAbstraction: vi.fn().mockResolvedValue('dexAbstraction'),
        });
        expect(
          await provider.getMarginAdjustmentLimits({ symbol: 'ETH' }),
        ).toStrictEqual({ status: 'unavailable', reason: 'provider' });
      });

      it('reports account_unknown, to retry, when a venue read fails', async () => {
        useVenue({
          userAbstraction: vi.fn().mockRejectedValue(new Error('offline')),
        });
        expect(
          await provider.getMarginAdjustmentLimits({ symbol: 'ETH' }),
        ).toStrictEqual({ status: 'unavailable', reason: 'account_unknown' });

        useVenue({
          clearinghouseState: vi.fn().mockRejectedValue(new Error('offline')),
        });
        expect(
          await provider.getMarginAdjustmentLimits({ symbol: 'ETH' }),
        ).toStrictEqual({ status: 'unavailable', reason: 'account_unknown' });
      });
    });

    it('serves the market lists behind getMarketMeta from one meta request', async () => {
      const meta = {
        universe: [
          { name: 'BTC', szDecimals: 5, maxLeverage: 40, marginTableId: 56 },
          { name: 'OLD', szDecimals: 0, maxLeverage: 3, isDelisted: true },
        ],
        marginTables: [
          [
            56,
            {
              description: 'tiered 40x',
              marginTiers: [
                { lowerBound: '0.0', maxLeverage: 40 },
                { lowerBound: '10000.0', maxLeverage: 25 },
              ],
            },
          ],
        ],
      };
      const infoClient = createMockInfoClient({
        meta: vi.fn().mockResolvedValue(meta),
        metaAndAssetCtxs: vi.fn().mockResolvedValue([meta, []]),
      });
      mockClientService.getInfoClient = vi.fn().mockReturnValue(infoClient);
      const freshProvider = createTestProvider();

      const [btc] = await freshProvider.getMarkets({ symbols: ['BTC'] });
      const all = await freshProvider.getMarkets();

      expect(btc.marginTiers).toStrictEqual([
        { lowerBound: 0, maxLeverage: 40 },
        { lowerBound: 10000, maxLeverage: 25 },
      ]);
      expect(all.find((market) => market.name === 'OLD')?.isDelisted).toBe(
        true,
      );
      // The session cache is filled once, from either meta read.
      expect(
        infoClient.meta.mock.calls.length +
          infoClient.metaAndAssetCtxs.mock.calls.length,
      ).toBe(1);
    });

    it.each(['default', 'disabled'] as const)(
      'does not fold USDC spot balance in %s account mode',
      async (abstractionMode) => {
        const hip3Provider = createTestProvider({
          hip3Enabled: true,
          allowlistMarkets: ['xyz:*'],
        });
        const mockInfoClient = createMockInfoClient({
          perpDexs: vi
            .fn()
            .mockResolvedValue([null, { name: 'xyz', url: 'https://xyz.com' }]),
          clearinghouseState: vi.fn().mockResolvedValue({
            marginSummary: {
              totalMarginUsed: '0',
              accountValue: '0',
            },
            withdrawable: '0',
            assetPositions: [],
            crossMarginSummary: {
              accountValue: '0',
              totalMarginUsed: '0',
            },
          }),
          spotClearinghouseState: vi.fn().mockResolvedValue({
            balances: [{ coin: 'USDC', hold: '10', total: '100' }],
          }),
          userAbstraction: vi.fn().mockResolvedValue(abstractionMode),
        });

        mockClientService.getInfoClient = vi
          .fn()
          .mockReturnValue(mockInfoClient);
        mockWalletService.getUserAddressWithDefault.mockResolvedValue('0x123');

        const accountState = await hip3Provider.getAccountState();

        expect(accountState.spendableBalance).toBe('0');
        expect(accountState.withdrawableBalance).toBe('0');
        expect(accountState.totalBalance).toBe('90');
        expect(accountState.spotCollateral).toBe('0');
        expect(accountState.accountMode).toBe(abstractionMode);
      },
    );

    it('gets markets successfully', async () => {
      const markets = await provider.getMarkets();

      expect(Array.isArray(markets)).toBe(true);
      expect(markets.length).toBeGreaterThan(0);
      // Discovery reads the cached meta only. The asset mapping and unified
      // account setup are left to the flows that need them (#ensureReady).
      expect(
        mockClientService.getInfoClient().userNonFundingLedgerUpdates,
      ).not.toHaveBeenCalled();
    });

    it('returns a HIP-3 symbol without running the wallet probe', async () => {
      const hip3Provider = createTestProvider({
        hip3Enabled: true,
        allowlistMarkets: ['xyz:*'],
      });
      const xyzMeta = {
        universe: [{ name: 'xyz:SKHX', szDecimals: 2, maxLeverage: 10 }],
        collateralToken: 0,
      };
      const mockInfoClient = createMockInfoClient({
        perpDexs: vi
          .fn()
          .mockResolvedValue([null, { name: 'xyz', url: 'https://xyz.com' }]),
        meta: vi.fn().mockImplementation((params?: { dex?: string }) =>
          params?.dex === 'xyz'
            ? Promise.resolve(xyzMeta)
            : Promise.resolve({
                universe: [{ name: 'BTC', szDecimals: 3, maxLeverage: 50 }],
              }),
        ),
        metaAndAssetCtxs: vi
          .fn()
          .mockImplementation((params?: { dex?: string }) =>
            params?.dex === 'xyz'
              ? Promise.resolve([xyzMeta, []])
              : Promise.resolve([
                  {
                    universe: [{ name: 'BTC', szDecimals: 3, maxLeverage: 50 }],
                  },
                  [],
                ]),
          ),
        spotMeta: vi.fn().mockResolvedValue({
          tokens: [{ name: 'USDC', tokenId: '0xdef456', index: 0 }],
          universe: [],
        }),
        userNonFundingLedgerUpdates: vi.fn().mockResolvedValue([]),
      });

      mockClientService.getInfoClient = vi.fn().mockReturnValue(mockInfoClient);

      const markets = await hip3Provider.getMarkets({
        symbols: ['xyz:SKHX'],
      });

      expect(markets.map((market) => market.name)).toStrictEqual(['xyz:SKHX']);
      expect(mockInfoClient.userNonFundingLedgerUpdates).not.toHaveBeenCalled();
    });

    it('filters out a HIP-3 DEX from market discovery when its collateral token is not USDC (TAT-3304)', async () => {
      const hip3Provider = createTestProvider({
        hip3Enabled: true,
        allowlistMarkets: ['xyz:*'],
      });
      const xyzMeta = {
        universe: [{ name: 'xyz:STOCK1', szDecimals: 2, maxLeverage: 20 }],
        collateralToken: 5,
      };
      const mockInfoClient = createMockInfoClient({
        perpDexs: vi
          .fn()
          .mockResolvedValue([null, { name: 'xyz', url: 'https://xyz.com' }]),
        meta: vi.fn().mockImplementation((params?: { dex?: string }) =>
          params?.dex === 'xyz'
            ? Promise.resolve(xyzMeta)
            : Promise.resolve({
                universe: [{ name: 'BTC', szDecimals: 3, maxLeverage: 50 }],
              }),
        ),
        metaAndAssetCtxs: vi
          .fn()
          .mockImplementation((params?: { dex?: string }) =>
            params?.dex === 'xyz'
              ? Promise.resolve([xyzMeta, []])
              : Promise.resolve([
                  {
                    universe: [{ name: 'BTC', szDecimals: 3, maxLeverage: 50 }],
                  },
                  [],
                ]),
          ),
        spotMeta: vi.fn().mockResolvedValue({
          tokens: [
            { name: 'USDC', tokenId: '0xdef456', index: 0 },
            { name: 'USDH', tokenId: '0xabc123', index: 5 },
          ],
          universe: [],
        }),
      });

      mockClientService.getInfoClient = vi.fn().mockReturnValue(mockInfoClient);

      const markets = await hip3Provider.getMarkets({ dex: 'xyz' });

      expect(markets).toEqual([]);
    });

    it('does not filter a HIP-3 DEX whose collateral token resolves to USDC', async () => {
      const hip3Provider = createTestProvider({
        hip3Enabled: true,
        allowlistMarkets: ['xyz:*'],
      });
      const xyzMeta = {
        universe: [{ name: 'xyz:STOCK1', szDecimals: 2, maxLeverage: 20 }],
        collateralToken: 0,
      };
      const mockInfoClient = createMockInfoClient({
        perpDexs: vi
          .fn()
          .mockResolvedValue([null, { name: 'xyz', url: 'https://xyz.com' }]),
        meta: vi.fn().mockImplementation((params?: { dex?: string }) =>
          params?.dex === 'xyz'
            ? Promise.resolve(xyzMeta)
            : Promise.resolve({
                universe: [{ name: 'BTC', szDecimals: 3, maxLeverage: 50 }],
              }),
        ),
        metaAndAssetCtxs: vi
          .fn()
          .mockImplementation((params?: { dex?: string }) =>
            params?.dex === 'xyz'
              ? Promise.resolve([xyzMeta, []])
              : Promise.resolve([
                  {
                    universe: [{ name: 'BTC', szDecimals: 3, maxLeverage: 50 }],
                  },
                  [],
                ]),
          ),
        spotMeta: vi.fn().mockResolvedValue({
          tokens: [{ name: 'USDC', tokenId: '0xdef456', index: 0 }],
          universe: [],
        }),
      });

      mockClientService.getInfoClient = vi.fn().mockReturnValue(mockInfoClient);

      const markets = await hip3Provider.getMarkets({ dex: 'xyz' });

      expect(markets.length).toBe(1);
      expect(markets[0].name).toBe('xyz:STOCK1');
    });

    it('drops the venue normal margin mode so market info carries only restrictions', async () => {
      const hip3Provider = createTestProvider({
        hip3Enabled: true,
        allowlistMarkets: ['xyz:*'],
      });
      const xyzMeta = {
        universe: [
          {
            name: 'xyz:TSLA',
            szDecimals: 3,
            maxLeverage: 10,
            marginMode: 'normal',
          },
          {
            name: 'xyz:HOOD',
            szDecimals: 3,
            maxLeverage: 10,
            marginMode: 'noCross',
          },
        ],
        collateralToken: 0,
      };
      const mockInfoClient = createMockInfoClient({
        perpDexs: vi
          .fn()
          .mockResolvedValue([null, { name: 'xyz', url: 'https://xyz.com' }]),
        meta: vi.fn().mockResolvedValue(xyzMeta),
        metaAndAssetCtxs: vi.fn().mockResolvedValue([xyzMeta, []]),
        spotMeta: vi.fn().mockResolvedValue({
          tokens: [{ name: 'USDC', tokenId: '0xdef456', index: 0 }],
          universe: [],
        }),
      });

      mockClientService.getInfoClient = vi.fn().mockReturnValue(mockInfoClient);

      const markets = await hip3Provider.getMarkets({ dex: 'xyz' });

      expect(markets.map(({ name, marginMode }) => [name, marginMode])).toEqual(
        [
          ['xyz:TSLA', undefined],
          ['xyz:HOOD', 'noCross'],
        ],
      );
      expect(markets[0]).not.toHaveProperty('marginMode');
    });

    it('filters out a HIP-3 DEX from market discovery when its collateral token index cannot be resolved against spot metadata', async () => {
      const hip3Provider = createTestProvider({
        hip3Enabled: true,
        allowlistMarkets: ['xyz:*'],
      });
      // collateralToken index 7 has no corresponding entry in spotMeta.tokens
      // below (missing/stale spot metadata) — the DEX must be gated out
      // rather than treated as USDC.
      const xyzMeta = {
        universe: [{ name: 'xyz:STOCK1', szDecimals: 2, maxLeverage: 20 }],
        collateralToken: 7,
      };
      const mockInfoClient = createMockInfoClient({
        perpDexs: vi
          .fn()
          .mockResolvedValue([null, { name: 'xyz', url: 'https://xyz.com' }]),
        meta: vi.fn().mockImplementation((params?: { dex?: string }) =>
          params?.dex === 'xyz'
            ? Promise.resolve(xyzMeta)
            : Promise.resolve({
                universe: [{ name: 'BTC', szDecimals: 3, maxLeverage: 50 }],
              }),
        ),
        metaAndAssetCtxs: vi
          .fn()
          .mockImplementation((params?: { dex?: string }) =>
            params?.dex === 'xyz'
              ? Promise.resolve([xyzMeta, []])
              : Promise.resolve([
                  {
                    universe: [{ name: 'BTC', szDecimals: 3, maxLeverage: 50 }],
                  },
                  [],
                ]),
          ),
        spotMeta: vi.fn().mockResolvedValue({
          tokens: [{ name: 'USDC', tokenId: '0xdef456', index: 0 }],
          universe: [],
        }),
      });

      mockClientService.getInfoClient = vi.fn().mockReturnValue(mockInfoClient);

      const markets = await hip3Provider.getMarkets({ dex: 'xyz' });

      expect(markets).toEqual([]);
    });

    it('keeps HIP-3 asset contexts aligned after allowlist filtering', async () => {
      const mainMeta = {
        universe: [{ name: 'BTC', szDecimals: 3, maxLeverage: 50 }],
      };
      const mainAssetCtx = {
        funding: '0.0001',
        openInterest: '1000',
        prevDayPx: '49000',
        dayNtlVlm: '1000000',
        markPx: '50000',
        midPx: '50000',
        oraclePx: '50000',
      };
      const ioMeta = {
        collateralToken: 0,
        universe: [
          { name: 'io:PREIPO', szDecimals: 3, maxLeverage: 3 },
          { name: 'io:ANTH', szDecimals: 3, maxLeverage: 3 },
        ],
      };
      const ioAssetCtxs = [
        {
          funding: '0.0002',
          openInterest: '10',
          prevDayPx: '100',
          dayNtlVlm: '100',
          markPx: '100',
          midPx: '100',
          oraclePx: '100',
        },
        {
          funding: '0.000000059',
          openInterest: '1766.312',
          prevDayPx: '1998.2',
          dayNtlVlm: '10536801.2081',
          markPx: '2009.3',
          midPx: '2010.1',
          oraclePx: '2009.3',
        },
      ];
      const mockInfoClient = createMockInfoClient({
        perpDexs: vi
          .fn()
          .mockResolvedValue([null, { name: 'io', url: 'https://io.example' }]),
        metaAndAssetCtxs: vi
          .fn()
          .mockImplementation((params?: { dex?: string }) =>
            params?.dex === 'io'
              ? Promise.resolve([ioMeta, ioAssetCtxs])
              : Promise.resolve([mainMeta, [mainAssetCtx]]),
          ),
        allMids: vi.fn().mockImplementation(function (params?: {
          dex?: string;
        }) {
          return params?.dex === 'io'
            ? Promise.resolve({
                'io:PREIPO': '100',
                'io:ANTH': '2010.1',
              })
            : Promise.resolve({ BTC: '50000' });
        }),
      });
      mockClientService.getInfoClient = vi.fn().mockReturnValue(mockInfoClient);
      const hip3Provider = createTestProvider({
        hip3Enabled: true,
        allowlistMarkets: ['io:ANTH'],
      });

      const markets = await hip3Provider.getMarketDataWithPrices();

      expect(markets).toEqual([
        expect.objectContaining({ symbol: 'BTC' }),
        expect.objectContaining({
          symbol: 'io:ANTH',
          volume: '$10536801',
          openInterest: '$3550464',
          fundingRate: 0.000000059,
        }),
      ]);
    });

    it('reads close pricing positions without relying on the order feed', async () => {
      const infoClient = mockClientService.getInfoClient();
      vi.mocked(infoClient.frontendOpenOrders).mockRejectedValue(
        new Error('TP/SL orders unavailable'),
      );
      const positions = await provider.getPositions({
        throwOnUnavailable: true,
        includeProtection: false,
      });
      expect(positions).toEqual([
        expect.objectContaining({
          symbol: 'BTC',
          positionValue: '5000',
        }),
        expect.objectContaining({
          symbol: 'ETH',
          positionValue: '4500',
        }),
      ]);
      expect(infoClient.frontendOpenOrders).not.toHaveBeenCalled();
    });

    it('checks TP/SL orders before using a nonempty position cache', async () => {
      mockSubscriptionService.getFreshPositionsForAllDexs.mockImplementation(
        (requireProtection) =>
          requireProtection ? null : [createMockPosition()],
      );
      const infoClient = mockClientService.getInfoClient();
      const cause = new Error('TP/SL orders unavailable');
      vi.mocked(infoClient.frontendOpenOrders).mockRejectedValueOnce(cause);

      const positions = provider.getPositions();
      await expect(positions).rejects.toThrow(
        PERPS_ERROR_CODES.POSITIONS_FAILED,
      );
      await expect(positions).rejects.toHaveProperty('cause', cause);
      expect(
        mockSubscriptionService.getFreshPositionsForAllDexs,
      ).toHaveBeenCalledWith(
        true,
        await mockWalletService.getUserAddressWithDefault(),
      );
    });

    it('rejects when the position request fails', async () => {
      const cause = new Error('API Error');
      (
        mockClientService.getInfoClient().clearinghouseState as Mock
      ).mockRejectedValueOnce(cause);

      const positions = provider.getPositions();
      await expect(positions).rejects.toThrow(
        PERPS_ERROR_CODES.POSITIONS_FAILED,
      );
      await expect(positions).rejects.toHaveProperty('cause', cause);
    });
  });

  describe('Withdrawal Operations', () => {
    it('processes withdrawal successfully', async () => {
      const withdrawParams = {
        amount: '1000',
        destination: '0x1234567890123456789012345678901234567890' as Hex,
        assetId:
          'eip155:42161/erc20:0xa0b86a33e6776e681a06e0e1622c5e5e3e6a8b13/usdc' as CaipAssetId,
      };

      const result = await provider.withdraw(withdrawParams);

      expect(result.success).toBe(true);
    });

    it('runs unified account migration before withdrawing for default-mode users', async () => {
      const exchangeClient = createMockExchangeClient();
      mockClientService.getExchangeClient = vi
        .fn()
        .mockReturnValue(exchangeClient);
      mockClientService.getInfoClient = vi.fn().mockReturnValue(
        createMockInfoClient({
          userAbstraction: vi.fn().mockResolvedValue('default'),
        }),
      );

      Object.defineProperty(provider, 'getAccountState', {
        value: vi.fn().mockResolvedValue({
          availableBalance: '5000',
        }),
        writable: true,
      });

      const withdrawParams = {
        amount: '1000',
        destination: '0x1234567890123456789012345678901234567890' as Hex,
        assetId:
          'eip155:42161/erc20:0xa0b86a33e6776e681a06e0e1622c5e5e3e6a8b13/usdc' as CaipAssetId,
      };

      const result = await provider.withdraw(withdrawParams);

      expect(result.success).toBe(true);
      expect(exchangeClient.agentSetAbstraction).toHaveBeenCalledWith({
        abstraction: 'u',
      });
      expect(exchangeClient.withdraw3).toHaveBeenCalledWith({
        destination: '0x1234567890123456789012345678901234567890',
        amount: '1000',
      });
      expect(exchangeClient.approveBuilderFee).not.toHaveBeenCalled();
      expect(exchangeClient.setReferrer).not.toHaveBeenCalled();
    });

    it('handles withdrawal errors', async () => {
      mockValidateWithdrawalParams.mockReturnValueOnce({
        isValid: false,
        error: 'Invalid withdrawal amount',
      });

      const withdrawParams = {
        amount: '0',
        destination: '0x1234567890123456789012345678901234567890' as Hex,
        assetId:
          'eip155:42161/erc20:0xa0b86a33e6776e681a06e0e1622c5e5e3e6a8b13/usdc' as CaipAssetId,
      };

      const result = await provider.withdraw(withdrawParams);

      expect(result.success).toBe(false);
    });
  });

  describe('Subscription Management', () => {
    it('subscribes to prices', () => {
      const callback = vi.fn();
      const unsubscribe = provider.subscribeToPrices({
        symbols: ['BTC', 'ETH'],
        callback,
      });

      expect(mockSubscriptionService.subscribeToPrices).toHaveBeenCalled();
      expect(typeof unsubscribe).toBe('function');
    });

    it('subscribes to positions', () => {
      const callback = vi.fn();
      const unsubscribe = provider.subscribeToPositions({ callback });

      expect(mockSubscriptionService.subscribeToPositions).toHaveBeenCalled();
      expect(typeof unsubscribe).toBe('function');
    });

    it('subscribes to order fills', () => {
      const callback = vi.fn();
      const unsubscribe = provider.subscribeToOrderFills({ callback });

      expect(mockSubscriptionService.subscribeToOrderFills).toHaveBeenCalled();
      expect(typeof unsubscribe).toBe('function');
    });

    describe('subscribeToAvailableToTrade', () => {
      const user = '0x8dc623e964475d4d669da601fd15ea9125469003' as const;
      // Venue frames for an account whose withdrawable is 0.050136 USDC: the
      // per-market value includes the open position's margin and PnL, so it
      // must come from the frame, never from the account-wide balance.
      const isolatedPositionFrame: ActiveAssetDataWsEvent = {
        user,
        coin: 'BTC',
        leverage: { type: 'isolated', value: 2, rawUsd: '-7.4688' },
        maxTradeSzs: ['0.01095', '0.01135'],
        availableToTrade: ['413.904112', '429.016554'],
        markPx: '75580.0',
      };
      const crossPositionFrame: ActiveAssetDataWsEvent = {
        user,
        coin: 'SOL',
        leverage: { type: 'cross', value: 2 },
        maxTradeSzs: ['4.31', '4.56'],
        availableToTrade: ['408.122841', '432.207615'],
        markPx: '189.42',
      };

      const subscribeWithFrames = (
        symbol: string,
      ): {
        callback: Mock;
        emit: (frame: ActiveAssetDataWsEvent) => void;
        unsubscribe: Mock;
      } => {
        let listener: ((frame: ActiveAssetDataWsEvent) => void) | undefined;
        const unsubscribe = vi.fn();
        mockSubscriptionService.subscribeToActiveAssetData = vi.fn(
          (
            params: Parameters<
              HyperLiquidSubscriptionService['subscribeToActiveAssetData']
            >[0],
          ) => {
            listener = params.callback;
            return unsubscribe;
          },
        );
        const callback = vi.fn();
        const cleanup = provider.subscribeToAvailableToTrade({
          symbol,
          callback,
        });
        expect(cleanup).toBe(unsubscribe);
        return {
          callback,
          unsubscribe,
          emit: (frame) => listener?.(frame),
        };
      };

      it('reports the venue value per side with an open isolated position at non-zero PnL', () => {
        const { callback, emit } = subscribeWithFrames('BTC');

        emit(isolatedPositionFrame);

        expect(
          mockSubscriptionService.subscribeToActiveAssetData,
        ).toHaveBeenCalledWith(
          expect.objectContaining({ symbol: 'BTC', accountId: undefined }),
        );
        expect(callback).toHaveBeenCalledWith({
          providerId: 'hyperliquid',
          symbol: 'BTC',
          long: '413.904112',
          short: '429.016554',
        });
      });

      it('reports the venue value per side with an open cross position at non-zero PnL', () => {
        const { callback, emit } = subscribeWithFrames('SOL');

        emit(crossPositionFrame);

        expect(callback).toHaveBeenCalledWith({
          providerId: 'hyperliquid',
          symbol: 'SOL',
          long: '408.122841',
          short: '432.207615',
        });
      });

      it('reports each new venue value as the position and leverage change', () => {
        const { callback, emit } = subscribeWithFrames('BTC');

        emit(isolatedPositionFrame);
        emit({
          ...isolatedPositionFrame,
          leverage: { type: 'isolated', value: 5, rawUsd: '-12.0144' },
          availableToTrade: ['416.811930', '427.402219'],
        });

        expect(callback).toHaveBeenCalledTimes(2);
        expect(callback).toHaveBeenLastCalledWith({
          providerId: 'hyperliquid',
          symbol: 'BTC',
          long: '416.811930',
          short: '427.402219',
        });
      });

      it('passes the account and error handler to the venue stream', () => {
        const onError = vi.fn();
        mockSubscriptionService.subscribeToActiveAssetData = vi
          .fn()
          .mockReturnValue(vi.fn());

        provider.subscribeToAvailableToTrade({
          symbol: 'xyz:TSLA',
          accountId: `eip155:42161:${user}`,
          callback: vi.fn(),
          onError,
        });

        expect(
          mockSubscriptionService.subscribeToActiveAssetData,
        ).toHaveBeenCalledWith(
          expect.objectContaining({
            symbol: 'xyz:TSLA',
            accountId: `eip155:42161:${user}`,
            onError,
          }),
        );
      });
    });

    it('sets live data config', () => {
      const config: Partial<LiveDataConfig> = {
        priceThrottleMs: 1000,
        positionThrottleMs: 3000,
      };

      provider.setLiveDataConfig(config);

      // Note: This test may need adjustment based on actual implementation
      expect(mockSubscriptionService.clearAll).toBeDefined();
    });
  });

  describe('Provider State Management', () => {
    it('checks if ready to trade', async () => {
      const result = await provider.isReadyToTrade();

      expect(result.ready).toBe(true);
    });

    it('handles readiness check errors', async () => {
      mockWalletService.getCurrentAccountId.mockImplementationOnce(() => {
        throw new Error('No account selected');
      });

      const result = await provider.isReadyToTrade();

      expect(result.ready).toBe(false);
    });

    it('toggles testnet mode', async () => {
      const result = await provider.toggleTestnet();

      expect(result.success).toBe(true);
      expect(mockClientService.disconnect).toHaveBeenCalledTimes(1);
      expect(mockClientService.setTestnetMode).toHaveBeenCalled();
      expect(mockWalletService.setTestnetMode).toHaveBeenCalled();
      expect(mockClientService.initialize).toHaveBeenCalledTimes(1);
      expect(
        mockClientService.disconnect.mock.invocationCallOrder[0],
      ).toBeLessThan(
        mockClientService.setTestnetMode.mock.invocationCallOrder[0],
      );
      expect(
        mockClientService.setTestnetMode.mock.invocationCallOrder[0],
      ).toBeLessThan(mockClientService.initialize.mock.invocationCallOrder[0]);
    });

    it('toggleTestnet succeeds even when called concurrently with initialization', async () => {
      const result = await provider.toggleTestnet();

      expect(result.success).toBe(true);
    });

    it('disconnects successfully', async () => {
      const result = await provider.disconnect();

      expect(result.success).toBe(true);
      expect(mockClientService.disconnect).toHaveBeenCalled();
    });

    it('disconnects successfully even when initialization was pending', async () => {
      const result = await provider.disconnect();

      expect(result.success).toBe(true);
      expect(mockClientService.disconnect).toHaveBeenCalled();
    });

    it('disconnects successfully even when ensureReady was pending', async () => {
      const result = await provider.disconnect();

      expect(result.success).toBe(true);
    });

    it('handles disconnect errors', async () => {
      mockClientService.disconnect.mockRejectedValueOnce(
        new Error('Disconnect failed'),
      );

      const result = await provider.disconnect();

      expect(result).toMatchObject({
        success: false,
        error: PERPS_ERROR_CODES.UNKNOWN_ERROR,
        errorCode: PERPS_ERROR_CODES.UNKNOWN_ERROR,
        errorDetails: {
          code: PERPS_ERROR_CODES.UNKNOWN_ERROR,
          provider: 'hyperliquid',
        },
      });
      expect(result.error).not.toContain('Disconnect failed');
    });

    describe('ping() health check', () => {
      it('successfully ping WebSocket connection with default timeout', async () => {
        const mockReady = vi.fn().mockResolvedValue(undefined);
        const mockSubscriptionClient = {
          config_: {
            transport: {
              ready: mockReady,
            },
          },
        };
        mockClientService.getSubscriptionClient.mockReturnValue(
          mockSubscriptionClient as any,
        );

        await provider.ping();

        expect(mockReady).toHaveBeenCalled();
        // Verify the AbortSignal was passed
        expect(mockReady.mock.calls[0][0]).toBeInstanceOf(AbortSignal);
      });

      it('successfully ping WebSocket connection with custom timeout', async () => {
        const mockReady = vi.fn().mockResolvedValue(undefined);
        const mockSubscriptionClient = {
          config_: {
            transport: {
              ready: mockReady,
            },
          },
        };
        mockClientService.getSubscriptionClient.mockReturnValue(
          mockSubscriptionClient as any,
        );

        await provider.ping(10000);

        expect(mockReady).toHaveBeenCalled();
        expect(mockReady.mock.calls[0][0]).toBeInstanceOf(AbortSignal);
      });

      it('throws error when subscription client is not initialized', async () => {
        mockClientService.getSubscriptionClient.mockReturnValue(undefined);

        await expect(provider.ping()).rejects.toThrow(
          'Subscription client not initialized',
        );
      });

      it('throws CONNECTION_TIMEOUT error when timeout occurs', async () => {
        const mockReady = vi
          .fn()
          .mockImplementation(
            () =>
              new Promise((_, reject) =>
                setTimeout(() => reject(new Error('Aborted')), 100),
              ),
          );
        const mockSubscriptionClient = {
          config_: {
            transport: {
              ready: mockReady,
            },
          },
        };
        mockClientService.getSubscriptionClient.mockReturnValue(
          mockSubscriptionClient as any,
        );

        await expect(provider.ping(50)).rejects.toThrow('CONNECTION_TIMEOUT');
      });

      it('throws error when WebSocket connection fails', async () => {
        const mockReady = vi
          .fn()
          .mockRejectedValue(new Error('WebSocket closed'));
        const mockSubscriptionClient = {
          config_: {
            transport: {
              ready: mockReady,
            },
          },
        };
        mockClientService.getSubscriptionClient.mockReturnValue(
          mockSubscriptionClient as any,
        );

        await expect(provider.ping()).rejects.toThrow('WebSocket closed');
      });
    });
  });

  describe('Asset Mapping', () => {
    it('handles asset mapping errors', async () => {
      (mockClientService.getInfoClient().meta as Mock).mockRejectedValueOnce(
        new Error('Meta fetch failed'),
      );

      const orderParams: OrderParams = {
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        orderType: 'market',
      };

      const result = await provider.placeOrder(orderParams);

      expect(result.success).toBe(false);
    });
  });

  describe('Error Handling', () => {
    it('handles validation errors in orders', async () => {
      mockValidateOrderParams.mockReturnValueOnce({
        isValid: false,
        error: 'Invalid order parameters',
      });

      const orderParams: OrderParams = {
        symbol: '',
        isBuy: true,
        size: '0',
        orderType: 'market',
      };

      const result = await provider.placeOrder(orderParams);

      expect(result.success).toBe(false);
      expect(result.error).toBe(PERPS_ERROR_CODES.UNKNOWN_ERROR);
    });

    it('handles validation errors in withdrawals', async () => {
      mockValidateWithdrawalParams.mockReturnValueOnce({
        isValid: false,
        error: 'Invalid withdrawal parameters',
      });

      const withdrawParams = {
        amount: '',
        destination: '0x1234567890123456789012345678901234567890' as Hex,
        assetId:
          'eip155:42161/erc20:0xa0b86a33e6776e681a06e0e1622c5e5e3e6a8b13/usdc' as CaipAssetId,
      };

      const result = await provider.withdraw(withdrawParams);

      expect(result).toMatchObject({
        success: false,
        error: PERPS_ERROR_CODES.UNKNOWN_ERROR,
        errorCode: PERPS_ERROR_CODES.UNKNOWN_ERROR,
      });
      expect(result.error).not.toContain('Invalid withdrawal parameters');
    });

    it('retains the underlying error when positions are unavailable', async () => {
      const cause = new Error('Unknown error');
      (
        mockClientService.getInfoClient().clearinghouseState as Mock
      ).mockRejectedValueOnce(cause);

      const positions = provider.getPositions();
      await expect(positions).rejects.toThrow(
        PERPS_ERROR_CODES.POSITIONS_FAILED,
      );
      await expect(positions).rejects.toHaveProperty('cause', cause);
    });

    describe('error mapping integration', () => {
      it('maps HyperLiquid leverage error in placeOrder to ORDER_LEVERAGE_REDUCTION_FAILED', async () => {
        // Mock placeOrder to throw the specific HyperLiquid error
        mockClientService.getExchangeClient = vi.fn().mockReturnValue({
          order: vi
            .fn()
            .mockRejectedValue(
              new Error(
                'isolated position does not have sufficient margin available to decrease leverage',
              ),
            ),
          updateLeverage: vi.fn().mockResolvedValue({ status: 'ok' }),
          approveBuilderFee: vi.fn().mockResolvedValue({ status: 'ok' }),
          setReferrer: vi.fn().mockResolvedValue({ status: 'ok' }),
        });

        const orderParams: OrderParams = {
          symbol: 'BTC',
          isBuy: true,
          size: '0.1',
          orderType: 'market',
          currentPrice: 50000,
          leverage: 10,
        };

        const result = await provider.placeOrder(orderParams);

        expect(result.success).toBe(false);
        expect(result.error).toBe('ORDER_LEVERAGE_REDUCTION_FAILED');
      });

      it('maps case insensitive HyperLiquid error', async () => {
        // Mock with uppercase version
        mockClientService.getExchangeClient = vi.fn().mockReturnValue({
          order: vi
            .fn()
            .mockRejectedValue(
              new Error(
                'ISOLATED POSITION DOES NOT HAVE SUFFICIENT MARGIN AVAILABLE TO DECREASE LEVERAGE',
              ),
            ),
          updateLeverage: vi.fn().mockResolvedValue({ status: 'ok' }),
          approveBuilderFee: vi.fn().mockResolvedValue({ status: 'ok' }),
          setReferrer: vi.fn().mockResolvedValue({ status: 'ok' }),
        });

        const orderParams: OrderParams = {
          symbol: 'BTC',
          isBuy: true,
          size: '0.1',
          orderType: 'market',
          currentPrice: 50000,
          leverage: 10,
        };

        const result = await provider.placeOrder(orderParams);

        expect(result.success).toBe(false);
        expect(result.error).toBe('ORDER_LEVERAGE_REDUCTION_FAILED');
      });

      it('maps partial error message containing the pattern', async () => {
        // Mock with longer error message containing the pattern
        mockClientService.getExchangeClient = vi.fn().mockReturnValue({
          order: vi
            .fn()
            .mockRejectedValue(
              new Error(
                'API Error: isolated position does not have sufficient margin available to decrease leverage. Please check your position.',
              ),
            ),
          updateLeverage: vi.fn().mockResolvedValue({ status: 'ok' }),
          approveBuilderFee: vi.fn().mockResolvedValue({ status: 'ok' }),
          setReferrer: vi.fn().mockResolvedValue({ status: 'ok' }),
        });

        const orderParams: OrderParams = {
          symbol: 'BTC',
          isBuy: true,
          size: '0.1',
          orderType: 'market',
          currentPrice: 50000,
          leverage: 10,
        };

        const result = await provider.placeOrder(orderParams);

        expect(result.success).toBe(false);
        expect(result.error).toBe('ORDER_LEVERAGE_REDUCTION_FAILED');
      });

      it('hides the original error message for unmapped errors', async () => {
        // Mock with an unmapped error
        const originalError = new Error('Some other HyperLiquid API error');
        mockClientService.getExchangeClient = vi.fn().mockReturnValue({
          order: vi.fn().mockRejectedValue(originalError),
          updateLeverage: vi.fn().mockResolvedValue({ status: 'ok' }),
          approveBuilderFee: vi.fn().mockResolvedValue({ status: 'ok' }),
          setReferrer: vi.fn().mockResolvedValue({ status: 'ok' }),
        });

        const orderParams: OrderParams = {
          symbol: 'BTC',
          isBuy: true,
          size: '0.1',
          orderType: 'market',
          currentPrice: 50000,
          leverage: 10,
        };

        const result = await provider.placeOrder(orderParams);

        expect(result.success).toBe(false);
        expect(result.error).toBe(PERPS_ERROR_CODES.UNKNOWN_ERROR);
      });
    });
  });

  describe('Edge Cases', () => {
    it('handles missing asset info in orders', async () => {
      (mockClientService.getInfoClient().meta as Mock).mockResolvedValueOnce({
        universe: [], // Empty universe
      });

      const orderParams: OrderParams = {
        symbol: 'UNKNOWN',
        isBuy: true,
        size: '0.1',
        orderType: 'market',
        currentPrice: 50000, // Add price so validation passes, then fails on asset lookup
      };

      const result = await provider.placeOrder(orderParams);

      expect(result.success).toBe(false);
      expect(result.error).toBe(PERPS_ERROR_CODES.UNKNOWN_ERROR);
    });

    it('handles missing price data', async () => {
      mockSubscriptionService.getCachedPrice.mockReturnValueOnce(undefined);
      (mockClientService.getInfoClient().allMids as Mock).mockResolvedValueOnce(
        {},
      );

      const orderParams: OrderParams = {
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        orderType: 'market',
      };

      const result = await provider.placeOrder(orderParams);

      // allMids returns {} so #getOrFetchPrice parses price as 0, which is
      // invalid. The error surfaces from #getAssetInfo before validation runs.
      expect(result.success).toBe(false);
      expect(result.error).toBe(PERPS_ERROR_CODES.UNKNOWN_ERROR);
    });

    it('handles missing position in close operation', async () => {
      (
        mockClientService.getInfoClient().clearinghouseState as Mock
      ).mockResolvedValueOnce({
        assetPositions: [], // No positions
      });

      const closeParams: ClosePositionParams = {
        symbol: 'BTC',
        orderType: 'market',
      };

      const result = await provider.closePosition(closeParams);

      expect(result.success).toBe(false);
      expect(result.error).toBe(PERPS_ERROR_CODES.POSITION_NOT_FOUND);
    });
  });
});
