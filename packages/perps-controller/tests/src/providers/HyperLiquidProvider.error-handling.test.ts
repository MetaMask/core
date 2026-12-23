/* eslint-disable */
vi.mock('@nktkas/hyperliquid', () => ({
  HyperliquidError: class MockHyperliquidError extends Error {},
}));

import type { Hex } from '@metamask/byte-utils';
import type { CaipAssetId } from '@metamask/utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock, Mocked, MockedClass, MockedFunction } from 'vitest';

import { CandlePeriod } from '../../../src/constants/chartConfig.js';
import {
  BUILDER_FEE_CONFIG,
  REFERRAL_CONFIG,
} from '../../../src/constants/hyperLiquidConfig.js';
import { PERPS_TRANSACTIONS_HISTORY_CONSTANTS } from '../../../src/constants/transactionsHistoryConfig.js';
import { PerpsControllerError } from '../../../src/errors.js';
import { PERPS_ERROR_CODES } from '../../../src/perpsErrorCodes.js';
import { AggregatedPerpsProvider } from '../../../src/providers/AggregatedPerpsProvider.js';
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
  PerpsProvider,
  PerpsProviderType,
} from '../../../src/types/index.js';
import {
  getProviderErrorCause,
  wasProviderErrorReported,
} from '../../../src/utils/errorContext.js';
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
import { createStandaloneInfoClient } from '../../../src/utils/standaloneInfoClient.js';
import {
  createDeferred,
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
  order: vi.fn().mockImplementation((request: { orders: unknown[] }) =>
    Promise.resolve({
      status: 'ok',
      response: {
        data: {
          statuses: request.orders.map((_order, index) => ({
            resting: { oid: 123 + index },
          })),
        },
      },
    }),
  ),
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

  const getMockUserFees = () =>
    vi.mocked(mockClientService.getInfoClient().userFees);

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
      getCachedPositions: vi.fn().mockReturnValue([]),
      getFreshPositionsForAllDexs: vi.fn().mockReturnValue(null),
      getCachedPositionsForDex: vi.fn().mockReturnValue(null),
      getCachedActiveAssetLeverage: vi.fn().mockReturnValue(null),
      getLiveActiveAssetLeverage: vi.fn().mockReturnValue(null),
      beginActiveAssetLeverageWrite: vi.fn().mockReturnValue(vi.fn()),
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
      getCachedAbstractionMode: vi.fn().mockReturnValue(null),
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
  describe('Additional Error Handling and Edge Cases', () => {
    describe('ensureReady and buildAssetMapping', () => {
      it('retries readiness after initialization rejects', async () => {
        mockClientService.initialize
          .mockRejectedValueOnce(new Error('Initialization failed'))
          .mockResolvedValueOnce(undefined);
        const orderParams: OrderParams = {
          symbol: 'BTC',
          isBuy: true,
          size: '0.1',
          orderType: 'market',
          currentPrice: 50000,
        };

        await expect(provider.placeOrder(orderParams)).resolves.toMatchObject({
          success: false,
          error: PERPS_ERROR_CODES.UNKNOWN_ERROR,
          errorCode: PERPS_ERROR_CODES.UNKNOWN_ERROR,
        });
        await expect(provider.placeOrder(orderParams)).resolves.toMatchObject({
          success: true,
        });
        expect(mockClientService.initialize).toHaveBeenCalledTimes(2);
      });

      it('handles meta fetch failure in buildAssetMapping', async () => {
        // Create a fresh provider to test buildAssetMapping
        const freshProvider = createTestProvider();

        // Mock failed meta fetch but keep other methods working
        mockClientService.getInfoClient = vi.fn().mockReturnValue(
          createMockInfoClient({
            meta: vi.fn().mockRejectedValue(new Error('Network timeout')),
            metaAndAssetCtxs: vi
              .fn()
              .mockRejectedValue(new Error('Network timeout')),
          }),
        );

        MockedHyperLiquidClientService.mockImplementation(function () {
          return mockClientService;
        });

        // Try to place an order which will trigger ensureReady -> buildAssetMapping
        const orderParams: OrderParams = {
          symbol: 'BTC',
          isBuy: true,
          size: '0.1',
          orderType: 'market',
          currentPrice: 50000, // Add price for validation
        };

        const result = await freshProvider.placeOrder(orderParams);

        expect(result.success).toBe(false);
        expect(result).toMatchObject({
          error: PERPS_ERROR_CODES.CONNECTION_TIMEOUT,
          errorCode: PERPS_ERROR_CODES.CONNECTION_TIMEOUT,
        });
      });

      it('handles string response from meta endpoint', async () => {
        // metaAndAssetCtxs returns no valid meta so cache is not populated; buildAssetMapping leaves map empty
        mockClientService.getInfoClient = vi.fn().mockReturnValue(
          createMockInfoClient({
            meta: vi.fn().mockResolvedValue('invalid string response' as any),
            metaAndAssetCtxs: vi.fn().mockResolvedValue([null, []]), // No valid meta -> no cache, no asset mapping
          }),
        );

        mockWalletService.getUserAddressWithDefault.mockResolvedValue('0x123');

        const updateParams = {
          symbol: 'BTC',
          takeProfitPrice: '55000',
        };

        const result = await provider.updatePositionTPSL(updateParams);

        expect(result).toMatchObject({
          success: false,
          error: PERPS_ERROR_CODES.UNKNOWN_ERROR,
          errorCode: PERPS_ERROR_CODES.UNKNOWN_ERROR,
          errorDetails: {
            code: PERPS_ERROR_CODES.UNKNOWN_ERROR,
            provider: 'hyperliquid',
          },
        });
        expect(result.error).not.toContain('Asset ID not found');
        expect(result.error).not.toContain('Invalid meta response');
      });

      it('handles meta response without universe property', async () => {
        // metaAndAssetCtxs returns no valid meta so cache is not populated; buildAssetMapping leaves map empty
        mockClientService.getInfoClient = vi.fn().mockReturnValue(
          createMockInfoClient({
            meta: vi.fn().mockResolvedValue({}), // Empty object without universe
            metaAndAssetCtxs: vi.fn().mockResolvedValue([null, []]), // No valid meta -> no cache, no asset mapping
          }),
        );

        const updateParams = {
          symbol: 'BTC',
          takeProfitPrice: '55000',
        };

        const result = await provider.updatePositionTPSL(updateParams);

        expect(result).toMatchObject({
          success: false,
          error: PERPS_ERROR_CODES.UNKNOWN_ERROR,
          errorCode: PERPS_ERROR_CODES.UNKNOWN_ERROR,
          errorDetails: {
            code: PERPS_ERROR_CODES.UNKNOWN_ERROR,
            provider: 'hyperliquid',
          },
        });
        expect(result.error).not.toContain('Asset ID not found');
        expect(result.error).not.toContain('Invalid meta response');
      });
    });

    describe('Order placement edge cases', () => {
      it('handles leverage update failure', async () => {
        mockClientService.getExchangeClient = vi.fn().mockReturnValue(
          createMockExchangeClient({
            updateLeverage: vi.fn().mockResolvedValue({
              status: 'error',
              response: { message: 'Leverage update failed' },
            }),
          }),
        );

        const orderParams: OrderParams = {
          symbol: 'BTC',
          isBuy: true,
          size: '0.1',
          orderType: 'market',
          leverage: 10,
          currentPrice: 50000,
        };

        const result = await provider.placeOrder(orderParams);

        expect(result.success).toBe(false);
        expect(result).toMatchObject({
          error: PERPS_ERROR_CODES.UNKNOWN_ERROR,
          errorCode: PERPS_ERROR_CODES.UNKNOWN_ERROR,
        });
      });

      // TAT-3343: wallets with no Hyperliquid account (accounts are created
      // server-side on the first USDC credit) get "User or API Wallet 0x... does
      // not exist." from every exchange write. The order path used to leak that
      // raw string to the UI and to failed-trade analytics, leaving users with
      // no idea they simply need to fund the account.
      it.each([
        [
          'updateLeverage',
          () =>
            createMockExchangeClient({
              updateLeverage: vi
                .fn()
                .mockRejectedValue(
                  new Error(
                    'User or API Wallet 0x1234567890123456789012345678901234567890 does not exist.',
                  ),
                ),
            }),
        ],
        [
          'order',
          () =>
            createMockExchangeClient({
              order: vi
                .fn()
                .mockRejectedValue(
                  new Error(
                    'User or API Wallet 0x1234567890123456789012345678901234567890 does not exist.',
                  ),
                ),
            }),
        ],
      ])(
        'maps the Hyperliquid "wallet does not exist" rejection from %s to EXCHANGE_ACCOUNT_NOT_FOUND',
        async (_action, buildExchangeClient) => {
          mockClientService.getExchangeClient = vi
            .fn()
            .mockReturnValue(buildExchangeClient());

          const orderParams: OrderParams = {
            symbol: 'BTC',
            isBuy: true,
            size: '0.1',
            orderType: 'market',
            leverage: 10,
            currentPrice: 50000,
          };

          const result = await provider.placeOrder(orderParams);

          expect(result.success).toBe(false);
          expect(result.error).toBe(
            PERPS_ERROR_CODES.EXCHANGE_ACCOUNT_NOT_FOUND,
          );
          // Raw exchange internals must never reach the UI or analytics.
          expect(result.error).not.toContain('0x1234567890');
        },
      );

      it('does not report the "wallet does not exist" rejection to Sentry', async () => {
        mockClientService.getExchangeClient = vi.fn().mockReturnValue(
          createMockExchangeClient({
            order: vi
              .fn()
              .mockRejectedValue(
                new Error(
                  'User or API Wallet 0x1234567890123456789012345678901234567890 does not exist.',
                ),
              ),
          }),
        );

        const result = await provider.placeOrder({
          symbol: 'BTC',
          isBuy: true,
          size: '0.1',
          orderType: 'market',
          currentPrice: 50000,
        });

        expect(result.success).toBe(false);
        expect(mockPlatformDependencies.logger.error).not.toHaveBeenCalled();
      });

      // HyperLiquid more often returns a non-`ok` status than a thrown
      // rejection. #submitOrderWithRollback wraps that as
      // `Order failed: ${JSON.stringify(result)}`, so the classifier must still
      // match through the JSON wrapper.
      it('maps the rejection when it arrives as a non-ok order status rather than a throw', async () => {
        mockClientService.getExchangeClient = vi.fn().mockReturnValue(
          createMockExchangeClient({
            order: vi.fn().mockResolvedValue({
              status: 'err',
              response:
                'User or API Wallet 0x1234567890123456789012345678901234567890 does not exist.',
            }),
          }),
        );

        const result = await provider.placeOrder({
          symbol: 'BTC',
          isBuy: true,
          size: '0.1',
          orderType: 'market',
          currentPrice: 50000,
        });

        expect(result.success).toBe(false);
        expect(result.error).toBe(PERPS_ERROR_CODES.EXCHANGE_ACCOUNT_NOT_FOUND);
        expect(mockPlatformDependencies.logger.error).not.toHaveBeenCalled();
      });

      it('returns a generic result for an unknown venue error while reporting its raw cause', async () => {
        const rawError = new Error('Asset BTC does not exist on this DEX');
        mockClientService.getExchangeClient = vi.fn().mockReturnValue(
          createMockExchangeClient({
            order: vi.fn().mockRejectedValue(rawError),
          }),
        );

        const result = await provider.placeOrder({
          symbol: 'BTC',
          isBuy: true,
          size: '0.1',
          orderType: 'market',
          currentPrice: 50000,
        });

        expect(result.success).toBe(false);
        expect(result).toMatchObject({
          error: PERPS_ERROR_CODES.UNKNOWN_ERROR,
          errorCode: PERPS_ERROR_CODES.UNKNOWN_ERROR,
          errorDetails: {
            code: PERPS_ERROR_CODES.UNKNOWN_ERROR,
            provider: 'hyperliquid',
          },
        });
        expect(result.error).not.toContain(rawError.message);
        expect(mockPlatformDependencies.logger.error).toHaveBeenCalledTimes(1);
        expect(mockPlatformDependencies.logger.error).toHaveBeenCalledWith(
          expect.objectContaining({
            message: PERPS_ERROR_CODES.UNKNOWN_ERROR,
            cause: rawError,
          }),
          expect.anything(),
        );
      });

      it('normalizes known order failures and retains their raw telemetry cause', async () => {
        const rawError = new Error('Insufficient margin to place order');
        mockClientService.getExchangeClient = vi.fn().mockReturnValue(
          createMockExchangeClient({
            order: vi.fn().mockRejectedValue(rawError),
          }),
        );

        const result = await provider.placeOrder({
          symbol: 'BTC',
          isBuy: true,
          size: '0.1',
          orderType: 'market',
          currentPrice: 50000,
        });

        expect(result.success).toBe(false);
        expect(result).toMatchObject({
          error: PERPS_ERROR_CODES.INSUFFICIENT_MARGIN,
          errorCode: PERPS_ERROR_CODES.INSUFFICIENT_MARGIN,
          errorDetails: {
            code: PERPS_ERROR_CODES.INSUFFICIENT_MARGIN,
            provider: 'hyperliquid',
          },
        });
        expect(mockPlatformDependencies.logger.error).toHaveBeenCalledTimes(1);
        expect(mockPlatformDependencies.logger.error).toHaveBeenCalledWith(
          expect.objectContaining({
            message: PERPS_ERROR_CODES.INSUFFICIENT_MARGIN,
            cause: rawError,
          }),
          expect.objectContaining({
            tags: expect.objectContaining({
              operation: 'order_management',
              action: 'place_order',
            }),
          }),
        );
      });

      it('defers a flip order failure to the caller without mutating its params', async () => {
        mockClientService.getExchangeClient = vi.fn().mockReturnValue(
          createMockExchangeClient({
            order: vi
              .fn()
              .mockRejectedValue(new Error('Flip venue unavailable')),
          }),
        );
        const orderParams: OrderParams = {
          symbol: 'BTC',
          isBuy: false,
          size: '1',
          orderType: 'market',
          leverage: 10,
          deferProviderErrorReport: true,
        };

        const result = await provider.placeOrder(orderParams);

        expect(result).toMatchObject({
          success: false,
          error: PERPS_ERROR_CODES.UNKNOWN_ERROR,
          errorCode: PERPS_ERROR_CODES.UNKNOWN_ERROR,
        });
        expect(wasProviderErrorReported(result)).toBe(false);
        expect(mockPlatformDependencies.logger.error).not.toHaveBeenCalled();
        expect(orderParams.deferProviderErrorReport).toBe(true);
      });

      it('defers reporting a minimum-order rejection without resubmitting', async () => {
        const order = vi
          .fn()
          .mockRejectedValueOnce(
            new Error('Order must have minimum value of $10'),
          )
          .mockRejectedValueOnce(new Error('Flip retry venue unavailable'));
        mockClientService.getExchangeClient = vi
          .fn()
          .mockReturnValue(createMockExchangeClient({ order }));

        const result = await provider.placeOrder({
          symbol: 'BTC',
          isBuy: false,
          size: '0.1',
          orderType: 'market',
          deferProviderErrorReport: true,
        });

        expect(order).toHaveBeenCalledTimes(1);
        expect(result).toMatchObject({
          success: false,
          error: PERPS_ERROR_CODES.ORDER_SIZE_MIN,
        });
        expect(wasProviderErrorReported(result)).toBe(false);
        expect(mockPlatformDependencies.logger.error).not.toHaveBeenCalled();
      });

      it('defers the nested place-order failure for closePosition', async () => {
        mockClientService.getExchangeClient = vi.fn().mockReturnValue(
          createMockExchangeClient({
            order: vi
              .fn()
              .mockRejectedValue(new Error('Close venue unavailable')),
          }),
        );

        const result = await provider.closePosition({
          symbol: 'BTC',
          orderType: 'market',
        });

        expect(result).toMatchObject({
          success: false,
          error: PERPS_ERROR_CODES.UNKNOWN_ERROR,
          errorCode: PERPS_ERROR_CODES.UNKNOWN_ERROR,
        });
        expect(wasProviderErrorReported(result)).toBe(false);
        expect(mockPlatformDependencies.logger.error).not.toHaveBeenCalled();
      });

      it('defers a close setup failure to the service boundary', async () => {
        const result = await provider.closePosition({
          symbol: 'BTC',
          orderType: 'market',
          size: '0',
        });

        expect(result).toMatchObject({
          success: false,
          error: PERPS_ERROR_CODES.ORDER_SIZE_POSITIVE,
        });
        expect(wasProviderErrorReported(result)).toBe(false);
        expect(mockPlatformDependencies.logger.error).not.toHaveBeenCalled();
      });

      it('succeeds with market order without current price or usdAmount (uses fetched price)', async () => {
        // The provider now fetches the live price before validation so callers
        // that intentionally omit currentPrice (e.g. flipPosition) work correctly.
        const orderParams: OrderParams = {
          symbol: 'BTC',
          isBuy: true,
          size: '0.1',
          orderType: 'market',
          // No currentPrice or usdAmount: provider fetches live price (50000)
        };

        const result = await provider.placeOrder(orderParams);

        expect(result.success).toBe(true);
        expect(mockClientService.getExchangeClient().order).toHaveBeenCalled();
      });

      it('placeOrder validates against fetched price when params omit currentPrice (flipPosition path)', async () => {
        // Simulate the exact OrderParams shape that TradingService.flipPosition
        // builds: symbol + isBuy + size + orderType + leverage, no price fields.
        const flipOrderParams: OrderParams = {
          symbol: 'BTC',
          isBuy: false, // flipping long → short
          size: '1', // 2× the 0.5 BTC position
          orderType: 'market',
          leverage: 10,
          // currentPrice, usdAmount, price intentionally absent
        };

        const result = await provider.placeOrder(flipOrderParams);

        // Live price (50000) is fetched from allMids → validation passes
        // (0.1 BTC × $50 000 = $5 000 >> $10 minimum) → order executes.
        expect(result.success).toBe(true);
        expect(
          mockClientService.getExchangeClient().order,
        ).toHaveBeenCalledWith(
          expect.objectContaining({ orders: expect.any(Array) }),
        );
      });

      it('handles order with custom slippage', async () => {
        const orderParams: OrderParams = {
          symbol: 'BTC',
          isBuy: true,
          size: '0.1',
          orderType: 'market',
          currentPrice: 50000,
          slippage: 0.02, // 2% slippage
        };

        const result = await provider.placeOrder(orderParams);

        expect(result.success).toBe(true);
        // Should use 2% slippage instead of default 1%
      });

      it('handles filled order response', async () => {
        mockClientService.getExchangeClient = vi.fn().mockReturnValue(
          createMockExchangeClient({
            order: vi.fn().mockResolvedValue({
              status: 'ok',
              response: {
                data: {
                  statuses: [
                    {
                      filled: {
                        oid: '456',
                        totalSz: '0.1',
                        avgPx: '50100',
                      },
                    },
                  ],
                },
              },
            }),
          }),
        );

        const orderParams: OrderParams = {
          symbol: 'BTC',
          isBuy: true,
          size: '0.1',
          orderType: 'market',
          currentPrice: 50000,
        };

        const result = await provider.placeOrder(orderParams);

        expect(result.success).toBe(true);
        expect(result.orderId).toBe('456');
        expect(result.filledSize).toBe('0.1');
        expect(result.averagePrice).toBe('50100');
      });

      it('handles order with clientOrderId', async () => {
        const orderParams: OrderParams = {
          symbol: 'BTC',
          isBuy: true,
          size: '0.1',
          orderType: 'market',
          currentPrice: 50000,
          clientOrderId: '0x123abc',
        };

        const result = await provider.placeOrder(orderParams);

        expect(result.success).toBe(true);
      });

      it('handles order with TP/SL and custom grouping', async () => {
        const orderParams: OrderParams = {
          symbol: 'BTC',
          isBuy: true,
          size: '0.1',
          orderType: 'limit',
          price: '51000',
          takeProfitPrice: '55000',
          stopLossPrice: '48000',
          grouping: 'positionTpsl',
        };

        const result = await provider.placeOrder(orderParams);

        expect(result.success).toBe(true);
      });
    });

    describe('updatePositionTPSL error scenarios', () => {
      it('maps a failed target-DEX position read to provider unavailable', async () => {
        MockedHyperLiquidClientService.mockImplementation(function () {
          return mockClientService;
        });
        const freshProvider = createTestProvider();
        mockSubscriptionService.getCachedPositionsForDex = vi
          .fn()
          .mockReturnValue(null);
        mockClientService.getInfoClient = vi.fn().mockReturnValue(
          createMockInfoClient({
            clearinghouseState: vi
              .fn()
              .mockRejectedValue(new Error('WebSocket connection failed')),
          }),
        );

        const updateParams = {
          symbol: 'BTC',
          takeProfitPrice: '55000',
        };

        const result = await freshProvider.updatePositionTPSL(updateParams);

        expect(result.success).toBe(false);
        expect(result.error).toBe(PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE);
      });

      it('handles canceling existing TP/SL orders', async () => {
        // Create provider with BTC in the asset mapping
        provider = createTestProvider({
          initialAssetMapping: [['BTC', 0]],
        });

        // Mock position exists with existing TP/SL orders
        mockClientService.getInfoClient = vi.fn().mockReturnValue(
          createMockInfoClient({
            frontendOpenOrders: vi.fn().mockResolvedValue([
              {
                coin: 'BTC',
                oid: 123,
                reduceOnly: true,
                isTrigger: true,
                isPositionTpsl: true,
                orderType: 'Take Profit',
              },
              {
                coin: 'BTC',
                oid: 124,
                reduceOnly: true,
                isTrigger: true,
                isPositionTpsl: true,
                orderType: 'Stop Loss',
              },
            ]),
          }),
        );

        mockClientService.getExchangeClient = vi.fn().mockReturnValue(
          createMockExchangeClient({
            cancel: vi.fn().mockResolvedValue({
              status: 'ok',
              response: { data: { statuses: ['success', 'success'] } },
            }),
            order: vi.fn().mockResolvedValue({
              status: 'ok',
              response: { data: { statuses: [{ resting: { oid: 999 } }] } },
            }),
          }),
        );

        mockWalletService.getUserAddressWithDefault.mockResolvedValue('0x123');

        const updateParams = {
          symbol: 'BTC',
          takeProfitPrice: '55000',
        };

        const result = await provider.updatePositionTPSL(updateParams);

        expect(result.success).toBe(true);
        expect(
          mockClientService.getExchangeClient().cancel,
        ).toHaveBeenCalledWith({
          cancels: [
            { a: 0, o: 123 },
            { a: 0, o: 124 },
          ],
        });
      });

      it('falls back to REST when the cache shows standalone-looking triggers, cancelling only positionTpsl orders', async () => {
        provider = createTestProvider({
          initialAssetMapping: [['BTC', 0]],
        });

        // Simulate WS cache with mixed orders: normalTpsl children (isPositionTpsl: false)
        // from a pending limit order AND positionTpsl orders (isPositionTpsl: true)
        const cachedOrders: Order[] = [
          {
            orderId: '500',
            symbol: 'BTC',
            side: 'buy',
            orderType: 'limit',
            size: '0.01',
            originalSize: '0.01',
            price: '50000',
            filledSize: '0',
            remainingSize: '0.01',
            status: 'open',
            timestamp: 1000,
            isTrigger: false,
            reduceOnly: false,
            isPositionTpsl: false,
          },
          {
            orderId: '501',
            symbol: 'BTC',
            side: 'sell',
            orderType: 'limit',
            size: '0.01',
            originalSize: '0.01',
            price: '60000',
            filledSize: '0',
            remainingSize: '0.01',
            status: 'open',
            timestamp: 1001,
            isTrigger: true,
            reduceOnly: true,
            isPositionTpsl: false,
            detailedOrderType: 'Take Profit Limit',
          },
          {
            orderId: '502',
            symbol: 'BTC',
            side: 'sell',
            orderType: 'market',
            size: '0.01',
            originalSize: '0.01',
            price: '40000',
            filledSize: '0',
            remainingSize: '0.01',
            status: 'open',
            timestamp: 1002,
            isTrigger: true,
            reduceOnly: true,
            isPositionTpsl: false,
            detailedOrderType: 'Stop Market',
          },
          {
            orderId: '503',
            symbol: 'BTC',
            side: 'sell',
            orderType: 'limit',
            size: '0',
            originalSize: '0',
            price: '58000',
            filledSize: '0',
            remainingSize: '0',
            status: 'open',
            timestamp: 1003,
            isTrigger: true,
            reduceOnly: true,
            isPositionTpsl: true,
            detailedOrderType: 'Take Profit Limit',
          },
          {
            orderId: '504',
            symbol: 'BTC',
            side: 'sell',
            orderType: 'market',
            size: '0',
            originalSize: '0',
            price: '42000',
            filledSize: '0',
            remainingSize: '0',
            status: 'open',
            timestamp: 1004,
            isTrigger: true,
            reduceOnly: true,
            isPositionTpsl: true,
            detailedOrderType: 'Stop Market',
          },
        ];

        mockSubscriptionService.getOrdersCacheIfInitialized = vi
          .fn()
          .mockReturnValue(cachedOrders);

        // The cache cannot tell a standalone trigger apart from another order's
        // normalTpsl child, so the update falls back to the REST payload, which
        // carries the parent/child links.
        const restTrigger = (
          oid: number,
          orderType: string,
          isPositionTpsl: boolean,
        ) => ({
          coin: 'BTC',
          oid,
          orderType,
          isPositionTpsl,
          reduceOnly: true,
          isTrigger: true,
        });
        const normalTpslChildren = [
          restTrigger(501, 'Take Profit Limit', false),
          restTrigger(502, 'Stop Market', false),
        ];
        const restOrders = [
          {
            coin: 'BTC',
            oid: 500,
            orderType: 'Limit',
            isPositionTpsl: false,
            reduceOnly: false,
            isTrigger: false,
            children: normalTpslChildren,
          },
          ...normalTpslChildren,
          restTrigger(503, 'Take Profit Limit', true),
          restTrigger(504, 'Stop Market', true),
        ];

        mockClientService.getInfoClient = vi.fn().mockReturnValue(
          createMockInfoClient({
            frontendOpenOrders: vi.fn().mockResolvedValue(restOrders),
          }),
        );

        const mockCancel = vi.fn().mockResolvedValue({
          status: 'ok',
          response: { data: { statuses: ['success', 'success'] } },
        });
        mockClientService.getExchangeClient = vi.fn().mockReturnValue(
          createMockExchangeClient({
            cancel: mockCancel,
            order: vi.fn().mockResolvedValue({
              status: 'ok',
              response: {
                data: {
                  statuses: [
                    { resting: { oid: 999 } },
                    { resting: { oid: 1000 } },
                  ],
                },
              },
            }),
          }),
        );

        mockWalletService.getUserAddressWithDefault.mockResolvedValue('0x123');

        const result = await provider.updatePositionTPSL({
          symbol: 'BTC',
          takeProfitPrice: '60000',
          stopLossPrice: '40000',
        });

        expect(result.success).toBe(true);
        // Must cancel positionTpsl orders (503, 504) only — not normalTpsl children (501, 502)
        expect(mockCancel).toHaveBeenCalledWith({
          cancels: [
            { a: 0, o: 503 },
            { a: 0, o: 504 },
          ],
        });
      });
    });

    describe('getAccountState error handling', () => {
      it('re-throws errors instead of returning zeros', async () => {
        mockClientService.getInfoClient = vi.fn().mockReturnValue(
          createMockInfoClient({
            clearinghouseState: vi
              .fn()
              .mockRejectedValue(new Error('Account state fetch failed')),
            spotClearinghouseState: vi.fn().mockResolvedValue({
              balances: [{ coin: 'USDC', hold: '1000', total: '10000' }],
            }),
          }),
        );

        mockWalletService.getUserAddressWithDefault.mockResolvedValue('0x123');

        await expect(provider.getAccountState()).rejects.toThrow(
          'Failed to fetch account state (failedDexs=[main], spotError=none)',
        );
      });

      it('leaves a failed DEX out of the market list, and rejects when the list must be complete', async () => {
        const hip3Provider = createTestProvider({
          hip3Enabled: true,
          allowlistMarkets: ['xyz:*'],
        });
        const { meta: baseMeta } = createMockInfoClient();
        const mockInfoClient = createMockInfoClient({
          perpDexs: vi
            .fn()
            .mockResolvedValue([null, { name: 'xyz', url: 'https://xyz.com' }]),
          meta: vi.fn(async (params?: { dex?: string }) => {
            if (params?.dex === 'xyz') {
              throw new Error('xyz DEX unavailable');
            }
            return await baseMeta(params);
          }),
        });
        mockClientService.getInfoClient = vi
          .fn()
          .mockReturnValue(mockInfoClient);

        const markets = await hip3Provider.getMarkets({ skipCache: true });
        expect(markets.map(({ name }) => name)).toContain('BTC');

        await expect(
          hip3Provider.getMarkets({ skipCache: true, requireComplete: true }),
        ).rejects.toThrow('xyz DEX unavailable');
      });

      it('rejects a list that must be complete when the DEX list cannot be read', async () => {
        const hip3Provider = createTestProvider({
          hip3Enabled: true,
          allowlistMarkets: ['xyz:*'],
        });
        mockClientService.getInfoClient = vi.fn().mockReturnValue(
          createMockInfoClient({
            perpDexs: vi.fn().mockRejectedValue(new Error('no DEX list')),
          }),
        );

        await expect(
          hip3Provider.getMarkets({ skipCache: true, requireComplete: true }),
        ).rejects.toThrow('PROVIDER_NOT_AVAILABLE');
      });

      it('reports partial balances and rejects incomplete position reads when a DEX fails', async () => {
        const hip3Provider = createTestProvider({
          hip3Enabled: true,
          allowlistMarkets: ['xyz:*'],
        });
        const mockInfoClient = createMockInfoClient({
          perpDexs: vi
            .fn()
            .mockResolvedValue([null, { name: 'xyz', url: 'https://xyz.com' }]),
          clearinghouseState: vi
            .fn()
            .mockImplementation((params?: { dex?: string }) => {
              if (params?.dex === 'xyz') {
                return Promise.reject(new Error('xyz DEX unavailable'));
              }

              return Promise.resolve({
                marginSummary: {
                  totalMarginUsed: '500',
                  accountValue: '10500',
                },
                withdrawable: '9500',
                assetPositions: [],
                crossMarginSummary: {
                  accountValue: '10500',
                  totalMarginUsed: '500',
                },
              });
            }),
          spotClearinghouseState: vi.fn().mockResolvedValue({
            balances: [{ coin: 'USDC', hold: '1000', total: '10000' }],
          }),
        });

        mockClientService.getInfoClient = vi
          .fn()
          .mockReturnValue(mockInfoClient);
        mockWalletService.getUserAddressWithDefault.mockResolvedValue('0x123');

        const accountState = await hip3Provider.getAccountState();

        // Unified: the spot ledger total already covers every DEX.
        expect(parseFloat(accountState.totalBalance)).toBe(10000);
        expect(parseFloat(accountState.marginUsed)).toBe(500);
        // The totals exclude xyz, and the state says so.
        expect(accountState.unavailableSubAccounts).toStrictEqual(['xyz']);
        expect(mockInfoClient.clearinghouseState).toHaveBeenCalledWith({
          user: '0x123',
          dex: 'xyz',
        });

        const positions = hip3Provider.getPositions({ skipCache: true });
        await expect(positions).rejects.toThrow(
          PERPS_ERROR_CODES.POSITIONS_FAILED,
        );
        await expect(positions).rejects.toHaveProperty(
          'cause.message',
          'xyz DEX unavailable',
        );
      });

      // HIP-3 enabled with an `xyz` DEX whose clearinghouse read fails while
      // the main DEX and spot reads succeed.
      const createHip3ProviderWithFailingXyzDex = (): HyperLiquidProvider => {
        const hip3Provider = createTestProvider({
          hip3Enabled: true,
          allowlistMarkets: ['xyz:*'],
        });
        mockClientService.getInfoClient = vi.fn().mockReturnValue(
          createMockInfoClient({
            perpDexs: vi
              .fn()
              .mockResolvedValue([
                null,
                { name: 'xyz', url: 'https://xyz.com' },
              ]),
            clearinghouseState: vi
              .fn()
              .mockImplementation((params?: { dex?: string }) => {
                if (params?.dex === 'xyz') {
                  return Promise.reject(new Error('xyz DEX unavailable'));
                }

                return Promise.resolve({
                  marginSummary: {
                    totalMarginUsed: '500',
                    accountValue: '10500',
                  },
                  withdrawable: '9500',
                  assetPositions: [],
                  crossMarginSummary: {
                    accountValue: '10500',
                    totalMarginUsed: '500',
                  },
                });
              }),
            spotClearinghouseState: vi.fn().mockResolvedValue({
              balances: [{ coin: 'USDC', hold: '1000', total: '10000' }],
            }),
          }),
        );
        mockWalletService.getUserAddressWithDefault.mockResolvedValue('0x123');
        return hip3Provider;
      };

      it('rejects a partial HIP-3 account read when throwOnUnavailable is set', async () => {
        const hip3Provider = createHip3ProviderWithFailingXyzDex();

        await expect(
          hip3Provider.getAccountState({ throwOnUnavailable: true }),
        ).rejects.toThrow(
          'Failed to fetch account state (failedDexs=[xyz], spotError=none)',
        );
      });

      it('reports the aggregate as partial when one HyperLiquid DEX read fails', async () => {
        const lighterProvider = {
          protocolId: 'lighter',
          getAccountState: vi.fn().mockResolvedValue({
            totalBalance: '250',
            spendableBalance: '250',
            withdrawableBalance: '250',
            marginUsed: '0',
            unrealizedPnl: '0',
            returnOnEquity: '0',
          }),
        } as unknown as PerpsProvider;
        const aggregatedProvider = new AggregatedPerpsProvider({
          providers: new Map<PerpsProviderType, PerpsProvider>([
            ['hyperliquid', createHip3ProviderWithFailingXyzDex()],
            ['lighter', lighterProvider],
          ]),
          defaultProvider: 'hyperliquid',
          infrastructure: mockPlatformDependencies,
        });

        const account = await aggregatedProvider.getAccountState();

        // The reachable DEXs alone must not count as HyperLiquid's balance.
        expect(account.aggregate).toStrictEqual({
          status: 'partial',
          availableProviders: ['lighter'],
          unavailableProviders: ['hyperliquid'],
        });
        expect(account.providerStates?.hyperliquid?.status).toBe('unavailable');
        expect(account.totalBalance).toBe('250');
      });

      it('keeps a perps-only total when the spot read fails', async () => {
        mockClientService.getInfoClient = vi.fn().mockReturnValue(
          createMockInfoClient({
            clearinghouseState: vi.fn().mockResolvedValue({
              marginSummary: {
                totalMarginUsed: '500',
                accountValue: '10500',
              },
              withdrawable: '9500',
              assetPositions: [],
              crossMarginSummary: {
                accountValue: '10500',
                totalMarginUsed: '500',
              },
            }),
            spotClearinghouseState: vi
              .fn()
              .mockRejectedValue(new Error('spot clearinghouse down')),
          }),
        );
        mockWalletService.getUserAddressWithDefault.mockResolvedValue('0x123');

        const accountState = await provider.getAccountState();

        expect(accountState.totalBalance).toBe('10500');
      });

      it('rejects a failed spot read when throwOnUnavailable is set', async () => {
        mockClientService.getInfoClient = vi.fn().mockReturnValue(
          createMockInfoClient({
            clearinghouseState: vi.fn().mockResolvedValue({
              marginSummary: {
                totalMarginUsed: '500',
                accountValue: '10500',
              },
              withdrawable: '9500',
              assetPositions: [],
              crossMarginSummary: {
                accountValue: '10500',
                totalMarginUsed: '500',
              },
            }),
            spotClearinghouseState: vi
              .fn()
              .mockRejectedValue(new Error('spot clearinghouse down')),
          }),
        );
        mockWalletService.getUserAddressWithDefault.mockResolvedValue('0x123');

        await expect(
          provider.getAccountState({ throwOnUnavailable: true }),
        ).rejects.toThrow(
          'Failed to fetch account state (failedDexs=[], spotError=spot clearinghouse down)',
        );
      });
    });

    describe('getMarketDataWithPrices error scenarios', () => {
      it('handles missing perpsMeta', async () => {
        mockClientService.getInfoClient = vi.fn().mockReturnValue(
          createMockInfoClient({
            meta: vi.fn().mockResolvedValue(null),
            allMids: vi.fn().mockResolvedValue({ BTC: '50000' }),
            predictedFundings: vi.fn().mockResolvedValue([]),
            metaAndAssetCtxs: vi.fn().mockResolvedValue([null, []]),
          }),
        );

        await expect(provider.getMarketDataWithPrices()).rejects.toThrow(
          /Failed to fetch market data - no markets available/,
        );
      });

      it('uses HTTP InfoClient for market data fetches', async () => {
        mockClientService.getInfoClient = vi.fn().mockReturnValue(
          createMockInfoClient({
            meta: vi.fn().mockResolvedValue({
              universe: [{ name: 'BTC', szDecimals: 3, maxLeverage: 50 }],
            }),
            allMids: vi.fn().mockResolvedValue({ BTC: '50000' }),
            predictedFundings: vi.fn().mockResolvedValue([]),
            metaAndAssetCtxs: vi.fn().mockResolvedValue([
              { universe: [{ name: 'BTC', szDecimals: 3, maxLeverage: 50 }] },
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
              ],
            ]),
          }),
        );

        const freshProvider = createTestProvider();
        await freshProvider.getMarketDataWithPrices();

        expect(mockClientService.getInfoClient).toHaveBeenCalledWith({
          useHttp: true,
        });
      });

      it('prefers the last WebSocket allMids snapshot over REST when available', async () => {
        const mockInfoClient = createMockInfoClient({
          metaAndAssetCtxs: vi.fn().mockResolvedValue([
            { universe: [{ name: 'BTC', szDecimals: 3, maxLeverage: 50 }] },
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
            ],
          ]),
          allMids: vi.fn().mockResolvedValue({ BTC: '49999' }),
        });

        mockClientService.getInfoClient = vi
          .fn()
          .mockReturnValue(mockInfoClient);
        mockSubscriptionService.getLastAllMidsSnapshot.mockReturnValue({
          BTC: '51000',
        });

        const freshProvider = createTestProvider();
        const result = await freshProvider.getMarketDataWithPrices();

        expect(result[0].price).toBe('$51000.00');
        expect(mockInfoClient.allMids).not.toHaveBeenCalled();
      });

      it('includes diagnostic context in error when all DEX fetches fail', async () => {
        mockClientService.getInfoClient = vi.fn().mockReturnValue(
          createMockInfoClient({
            metaAndAssetCtxs: vi
              .fn()
              .mockRejectedValue(new Error('WebSocket timeout')),
            allMids: vi.fn().mockRejectedValue(new Error('WebSocket timeout')),
          }),
        );

        await expect(provider.getMarketDataWithPrices()).rejects.toThrow(
          /enabledDexs=.*failed=.*wsState=/,
        );
      });

      it('handles missing allMids', async () => {
        // Set up mock BEFORE creating fresh provider
        mockClientService.getInfoClient = vi.fn().mockReturnValue(
          createMockInfoClient({
            meta: vi.fn().mockResolvedValue({
              universe: [{ name: 'BTC', szDecimals: 3, maxLeverage: 50 }],
            }),
            allMids: vi.fn().mockResolvedValue(null),
            predictedFundings: vi.fn().mockResolvedValue([]),
            metaAndAssetCtxs: vi.fn().mockResolvedValue([
              { universe: [{ name: 'BTC', szDecimals: 3, maxLeverage: 50 }] },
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
              ],
            ]),
          }),
        );

        // Create fresh provider to avoid cached state from other tests
        const freshProvider = createTestProvider();

        // Should gracefully handle missing price data with fallback
        const result = await freshProvider.getMarketDataWithPrices();
        expect(Array.isArray(result)).toBe(true);
        expect(result[0].price).toBe('$---'); // Fallback when allMids is null
      });

      it('handles meta and predictedFundings calls successfully', async () => {
        // Set up mock BEFORE creating fresh provider
        mockClientService.getInfoClient = vi.fn().mockReturnValue(
          createMockInfoClient({
            meta: vi.fn().mockResolvedValue({
              universe: [{ name: 'BTC', szDecimals: 3, maxLeverage: 50 }],
            }),
            allMids: vi.fn().mockResolvedValue({ BTC: '50000' }),
            predictedFundings: vi.fn().mockResolvedValue([]),
            metaAndAssetCtxs: vi.fn().mockResolvedValue([
              { universe: [{ name: 'BTC', szDecimals: 3, maxLeverage: 50 }] },
              [
                {
                  funding: '0.001',
                  openInterest: '1000000',
                  prevDayPx: '49000',
                  dayNtlVlm: '1000000',
                  markPx: '50000',
                  midPx: '50000',
                  oraclePx: '50000',
                },
              ],
            ]),
          }),
        );

        // Create fresh provider to avoid cached state from other tests
        const freshProvider = createTestProvider();

        const result = await freshProvider.getMarketDataWithPrices();

        // Verify successful call with proper data structure
        expect(Array.isArray(result)).toBe(true);
        expect(result.length).toBeGreaterThan(0);
        expect(result[0]).toHaveProperty('name');
        expect(result[0]).toHaveProperty('price');
        expect(result[0]).toHaveProperty('fundingRate');
      });

      it('returns stale cached market data after retry failure', async () => {
        vi.useFakeTimers();

        try {
          mockClientService.getInfoClient = vi.fn().mockReturnValue(
            createMockInfoClient({
              meta: vi.fn().mockResolvedValue({
                universe: [{ name: 'BTC', szDecimals: 3, maxLeverage: 50 }],
              }),
              allMids: vi.fn().mockResolvedValue({ BTC: '50000' }),
              metaAndAssetCtxs: vi.fn().mockResolvedValue([
                { universe: [{ name: 'BTC', szDecimals: 3, maxLeverage: 50 }] },
                [
                  {
                    funding: '0.001',
                    openInterest: '1000000',
                    prevDayPx: '49000',
                    dayNtlVlm: '1000000',
                    markPx: '50000',
                    midPx: '50000',
                    oraclePx: '50000',
                  },
                ],
              ]),
            }),
          );

          const freshProvider = createTestProvider();
          const freshMarketData = await freshProvider.getMarketDataWithPrices();

          expect(freshMarketData[0].isStale).toBe(false);

          await freshProvider.disconnect();

          mockClientService.getInfoClient = vi.fn().mockReturnValue(
            createMockInfoClient({
              metaAndAssetCtxs: vi
                .fn()
                .mockRejectedValue(new Error('market data unavailable')),
              allMids: vi
                .fn()
                .mockRejectedValue(new Error('market data unavailable')),
            }),
          );

          const staleMarketDataPromise =
            freshProvider.getMarketDataWithPrices();
          await vi.advanceTimersByTimeAsync(2000);
          const staleMarketData = await staleMarketDataPromise;

          expect(staleMarketData[0].symbol).toBe(freshMarketData[0].symbol);
          expect(staleMarketData[0].isStale).toBe(true);
        } finally {
          vi.useRealTimers();
        }
      });

      it('recovers on retry when cached meta refresh initially returns mismatched asset contexts', async () => {
        vi.useFakeTimers();

        try {
          const mainMeta = {
            universe: [{ name: 'BTC', szDecimals: 3, maxLeverage: 50 }],
          };
          const mainAssetCtx = {
            funding: '0.001',
            openInterest: '1000000',
            prevDayPx: '49000',
            dayNtlVlm: '1000000',
            markPx: '50000',
            midPx: '50000',
            oraclePx: '50000',
          };
          let metaAndAssetCtxsCallCount = 0;

          const mockInfoClient = createMockInfoClient({
            metaAndAssetCtxs: vi.fn().mockImplementation(() => {
              metaAndAssetCtxsCallCount += 1;

              if (metaAndAssetCtxsCallCount === 1) {
                return Promise.resolve([mainMeta, [mainAssetCtx]]);
              }

              if (metaAndAssetCtxsCallCount === 2) {
                return Promise.resolve([mainMeta, []]);
              }

              return Promise.resolve([mainMeta, [mainAssetCtx]]);
            }),
            allMids: vi.fn().mockResolvedValue({ BTC: '50000' }),
          });

          mockClientService.getInfoClient = vi
            .fn()
            .mockReturnValue(mockInfoClient);
          mockSubscriptionService.getDexAssetCtxsCache.mockReturnValue([]);

          const freshProvider = createTestProvider();
          const resultPromise = freshProvider.getMarketDataWithPrices();

          await vi.advanceTimersByTimeAsync(2000);

          const result = await resultPromise;

          expect(result).toEqual([
            expect.objectContaining({
              symbol: 'BTC',
              price: '$50000.00',
              isStale: false,
            }),
          ]);
          expect(metaAndAssetCtxsCallCount).toBe(3);
          expect(mockInfoClient.allMids).toHaveBeenCalledTimes(1);
          expect(mockPlatformDependencies.debugLogger.log).toHaveBeenCalledWith(
            '[getMarketDataWithPrices] Retry succeeded',
            expect.objectContaining({
              marketCount: 1,
            }),
          );
        } finally {
          vi.useRealTimers();
        }
      });

      it('excludes a cached-meta DEX when assetCtx refresh fails and no aligned ctx cache exists', async () => {
        const xyzMeta = {
          universe: [{ name: 'xyz:XYZ100', szDecimals: 2, maxLeverage: 20 }],
        };
        const xyzAssetCtx = {
          funding: '0.0002',
          openInterest: '250',
          prevDayPx: '40',
          dayNtlVlm: '20000',
          markPx: '42',
          midPx: '42',
          oraclePx: '42',
        };
        const mainMeta = {
          universe: [{ name: 'BTC', szDecimals: 3, maxLeverage: 50 }],
        };
        const mainAssetCtx = {
          funding: '0.001',
          openInterest: '1000000',
          prevDayPx: '49000',
          dayNtlVlm: '1000000',
          markPx: '50000',
          midPx: '50000',
          oraclePx: '50000',
        };

        const xyzMetaFetches = { count: 0 };
        const mockInfoClient = createMockInfoClient({
          perpDexs: vi
            .fn()
            .mockResolvedValue([null, { name: 'xyz', url: 'https://xyz.com' }]),
          metaAndAssetCtxs: vi
            .fn()
            .mockImplementation((params?: { dex?: string }) => {
              if (params?.dex === 'xyz') {
                xyzMetaFetches.count += 1;
                if (xyzMetaFetches.count === 1) {
                  return Promise.resolve([xyzMeta, [xyzAssetCtx]]);
                }

                return Promise.reject(
                  new Error('xyz assetCtxs refresh unavailable'),
                );
              }

              return Promise.resolve([mainMeta, [mainAssetCtx]]);
            }),
          allMids: vi.fn().mockImplementation((params?: { dex?: string }) => {
            if (params?.dex === 'xyz') {
              return Promise.resolve({ 'xyz:XYZ100': '42' });
            }

            return Promise.resolve({ BTC: '50000' });
          }),
        });

        mockClientService.getInfoClient = vi
          .fn()
          .mockReturnValue(mockInfoClient);

        const hip3Provider = createTestProvider({
          hip3Enabled: true,
          allowlistMarkets: ['xyz:*'],
        });

        const result = await hip3Provider.getMarketDataWithPrices();

        expect(result.map((market) => market.symbol)).toEqual(['BTC']);
        expect(mockInfoClient.metaAndAssetCtxs).toHaveBeenCalledWith({
          dex: 'xyz',
        });
      });

      it('excludes a non-USDC-collateral HIP-3 DEX from fresh market data results (TAT-3304)', async () => {
        const mainMeta = {
          universe: [{ name: 'BTC', szDecimals: 3, maxLeverage: 50 }],
        };
        const mainAssetCtx = {
          funding: '0.001',
          openInterest: '1000000',
          prevDayPx: '49000',
          dayNtlVlm: '1000000',
          markPx: '50000',
          midPx: '50000',
          oraclePx: '50000',
        };
        // collateralToken: 5 resolves to USDH (not USDC) in the spotMeta below
        const xyzMeta = {
          universe: [{ name: 'xyz:XYZ100', szDecimals: 2, maxLeverage: 20 }],
          collateralToken: 5,
        };
        const xyzAssetCtx = {
          funding: '0.0002',
          openInterest: '250',
          prevDayPx: '40',
          dayNtlVlm: '20000',
          markPx: '42',
          midPx: '42',
          oraclePx: '42',
        };

        const mockInfoClient = createMockInfoClient({
          perpDexs: vi
            .fn()
            .mockResolvedValue([null, { name: 'xyz', url: 'https://xyz.com' }]),
          metaAndAssetCtxs: vi
            .fn()
            .mockImplementation((params?: { dex?: string }) =>
              params?.dex === 'xyz'
                ? Promise.resolve([xyzMeta, [xyzAssetCtx]])
                : Promise.resolve([mainMeta, [mainAssetCtx]]),
            ),
          allMids: vi.fn().mockImplementation(function (params?: {
            dex?: string;
          }) {
            if (params?.dex === 'xyz') {
              return Promise.resolve({ 'xyz:XYZ100': '42' });
            }

            return Promise.resolve({ BTC: '50000' });
          }),
          spotMeta: vi.fn().mockResolvedValue({
            tokens: [
              { name: 'USDC', tokenId: '0xdef456', index: 0 },
              { name: 'USDH', tokenId: '0xabc123', index: 5 },
            ],
            universe: [],
          }),
        });

        mockClientService.getInfoClient = vi
          .fn()
          .mockReturnValue(mockInfoClient);

        const hip3Provider = createTestProvider({
          hip3Enabled: true,
          allowlistMarkets: ['xyz:*'],
        });

        const result = await hip3Provider.getMarketDataWithPrices();

        expect(result.map((market) => market.symbol)).toEqual(['BTC']);
      });

      it('does not exclude a USDC-collateral HIP-3 DEX from fresh market data results', async () => {
        const mainMeta = {
          universe: [{ name: 'BTC', szDecimals: 3, maxLeverage: 50 }],
        };
        const mainAssetCtx = {
          funding: '0.001',
          openInterest: '1000000',
          prevDayPx: '49000',
          dayNtlVlm: '1000000',
          markPx: '50000',
          midPx: '50000',
          oraclePx: '50000',
        };
        const xyzMeta = {
          universe: [{ name: 'xyz:XYZ100', szDecimals: 2, maxLeverage: 20 }],
          collateralToken: 0,
        };
        const xyzAssetCtx = {
          funding: '0.0002',
          openInterest: '250',
          prevDayPx: '40',
          dayNtlVlm: '20000',
          markPx: '42',
          midPx: '42',
          oraclePx: '42',
        };

        const mockInfoClient = createMockInfoClient({
          perpDexs: vi
            .fn()
            .mockResolvedValue([null, { name: 'xyz', url: 'https://xyz.com' }]),
          metaAndAssetCtxs: vi
            .fn()
            .mockImplementation((params?: { dex?: string }) =>
              params?.dex === 'xyz'
                ? Promise.resolve([xyzMeta, [xyzAssetCtx]])
                : Promise.resolve([mainMeta, [mainAssetCtx]]),
            ),
          allMids: vi.fn().mockImplementation(function (params?: {
            dex?: string;
          }) {
            if (params?.dex === 'xyz') {
              return Promise.resolve({ 'xyz:XYZ100': '42' });
            }

            return Promise.resolve({ BTC: '50000' });
          }),
          spotMeta: vi.fn().mockResolvedValue({
            tokens: [{ name: 'USDC', tokenId: '0xdef456', index: 0 }],
            universe: [],
          }),
        });

        mockClientService.getInfoClient = vi
          .fn()
          .mockReturnValue(mockInfoClient);

        const hip3Provider = createTestProvider({
          hip3Enabled: true,
          allowlistMarkets: ['xyz:*'],
        });

        const result = await hip3Provider.getMarketDataWithPrices();

        expect(result.map((market) => market.symbol).sort()).toEqual([
          'BTC',
          'xyz:XYZ100',
        ]);
      });

      it('excludes a non-USDC-collateral HIP-3 DEX from the stale cached market data snapshot (TAT-3304)', async () => {
        vi.useFakeTimers();

        try {
          const mainMeta = {
            universe: [{ name: 'BTC', szDecimals: 3, maxLeverage: 50 }],
          };
          const mainAssetCtx = {
            funding: '0.001',
            openInterest: '1000000',
            prevDayPx: '49000',
            dayNtlVlm: '1000000',
            markPx: '50000',
            midPx: '50000',
            oraclePx: '50000',
          };
          // collateralToken: 5 resolves to USDH (not USDC) in the spotMeta below
          const xyzMeta = {
            universe: [{ name: 'xyz:XYZ100', szDecimals: 2, maxLeverage: 20 }],
            collateralToken: 5,
          };
          const xyzAssetCtx = {
            funding: '0.0002',
            openInterest: '250',
            prevDayPx: '40',
            dayNtlVlm: '20000',
            markPx: '42',
            midPx: '42',
            oraclePx: '42',
          };

          mockClientService.getInfoClient = vi.fn().mockReturnValue(
            createMockInfoClient({
              perpDexs: vi
                .fn()
                .mockResolvedValue([
                  null,
                  { name: 'xyz', url: 'https://xyz.com' },
                ]),
              metaAndAssetCtxs: vi
                .fn()
                .mockImplementation((params?: { dex?: string }) =>
                  params?.dex === 'xyz'
                    ? Promise.resolve([xyzMeta, [xyzAssetCtx]])
                    : Promise.resolve([mainMeta, [mainAssetCtx]]),
                ),
              allMids: vi.fn().mockImplementation(function (params?: {
                dex?: string;
              }) {
                if (params?.dex === 'xyz') {
                  return Promise.resolve({ 'xyz:XYZ100': '42' });
                }

                return Promise.resolve({ BTC: '50000' });
              }),
              spotMeta: vi.fn().mockResolvedValue({
                tokens: [
                  { name: 'USDC', tokenId: '0xdef456', index: 0 },
                  { name: 'USDH', tokenId: '0xabc123', index: 5 },
                ],
                universe: [],
              }),
            }),
          );

          const hip3Provider = createTestProvider({
            hip3Enabled: true,
            allowlistMarkets: ['xyz:*'],
          });

          // Prime the cache: xyz is already excluded from the fresh snapshot,
          // so #cachedMarketDataWithPrices never contains the non-USDC market.
          const freshMarketData = await hip3Provider.getMarketDataWithPrices();
          expect(freshMarketData.map((market) => market.symbol)).toEqual([
            'BTC',
          ]);

          await hip3Provider.disconnect();

          mockClientService.getInfoClient = vi.fn().mockReturnValue(
            createMockInfoClient({
              perpDexs: vi
                .fn()
                .mockResolvedValue([
                  null,
                  { name: 'xyz', url: 'https://xyz.com' },
                ]),
              metaAndAssetCtxs: vi
                .fn()
                .mockRejectedValue(new Error('market data unavailable')),
              allMids: vi
                .fn()
                .mockRejectedValue(new Error('market data unavailable')),
            }),
          );

          const staleMarketDataPromise = hip3Provider.getMarketDataWithPrices();
          await vi.advanceTimersByTimeAsync(2000);
          const staleMarketData = await staleMarketDataPromise;

          expect(staleMarketData.map((market) => market.symbol)).toEqual([
            'BTC',
          ]);
          expect(staleMarketData[0].isStale).toBe(true);
        } finally {
          vi.useRealTimers();
        }
      });
    });

    describe('withdrawal edge cases', () => {
      it('handles withdrawal without destination (use current user)', async () => {
        mockWalletService.getUserAddressWithDefault.mockResolvedValue(
          '0xdefaultaddress',
        );

        mockClientService.getExchangeClient = vi.fn().mockReturnValue({
          withdraw3: vi.fn().mockResolvedValue({ status: 'ok' }),
        });

        // Mock account state for balance validation
        Object.defineProperty(provider, 'getAccountState', {
          value: vi.fn().mockResolvedValue({
            spendableBalance: '5000',
            withdrawableBalance: '5000',
          }),
          writable: true,
        });

        const withdrawParams = {
          amount: '1000',
          // No destination provided - should use current user address
          assetId:
            'eip155:42161/erc20:0xaf88d065e77c8cC2239327C5EDb3A432268e5831/default' as CaipAssetId,
        };

        const result = await provider.withdraw(withdrawParams);

        expect(result.success).toBe(true);
        expect(
          mockClientService.getExchangeClient().withdraw3,
        ).toHaveBeenCalledWith({
          destination: '0xdefaultaddress',
          amount: '1000',
        });
      });

      it('validates withdrawal against withdrawableBalance populated by spot fold for Unified Account', async () => {
        const exchangeClient = createMockExchangeClient();
        mockClientService.getExchangeClient = vi
          .fn()
          .mockReturnValue(exchangeClient);

        Object.defineProperty(provider, 'getAccountState', {
          value: vi.fn().mockResolvedValue({
            spendableBalance: '2500',
            withdrawableBalance: '2500',
            totalBalance: '2500',
            marginUsed: '0',
            unrealizedPnl: '0',
            returnOnEquity: '0',
          }),
          writable: true,
        });

        const withdrawParams = {
          amount: '1000',
          destination: '0x1234567890123456789012345678901234567890' as Hex,
          assetId:
            'eip155:42161/erc20:0xaf88d065e77c8cC2239327C5EDb3A432268e5831/default' as CaipAssetId,
        };

        const result = await provider.withdraw(withdrawParams);

        expect(result.success).toBe(true);
        expect(mockValidateBalance).toHaveBeenCalledWith(1000, 2500);
        expect(exchangeClient.withdraw3).toHaveBeenCalledWith({
          destination: '0x1234567890123456789012345678901234567890',
          amount: '1000',
        });
      });

      it.each([
        ['Not enough balance', PERPS_ERROR_CODES.INSUFFICIENT_BALANCE],
        [
          'Must deposit before performing actions',
          PERPS_ERROR_CODES.EXCHANGE_ACCOUNT_NOT_FOUND,
        ],
        ['Unclassified venue rejection', PERPS_ERROR_CODES.UNKNOWN_ERROR],
      ])(
        'keeps withdrawal status rejection "%s" debug-only',
        async (message, code) => {
          const response = { status: 'err', message };
          mockClientService.getExchangeClient = vi.fn().mockReturnValue({
            withdraw3: vi.fn().mockResolvedValue(response),
          });

          // Mock account state for balance validation
          Object.defineProperty(provider, 'getAccountState', {
            value: vi.fn().mockResolvedValue({
              spendableBalance: '5000',
              withdrawableBalance: '5000',
            }),
            writable: true,
          });

          const withdrawParams = {
            amount: '1000',
            destination: '0x1234567890123456789012345678901234567890' as Hex,
            assetId:
              'eip155:42161/erc20:0xaf88d065e77c8cC2239327C5EDb3A432268e5831/default' as CaipAssetId,
          };

          const result = await provider.withdraw(withdrawParams);

          expect(result).toStrictEqual({
            success: false,
            error: code,
            errorCode: code,
            errorDetails: { code, provider: 'hyperliquid' },
          });
          const rejectionMessage = `Withdrawal failed: ${JSON.stringify(response)}`;
          expect(getProviderErrorCause(result)?.cause).toEqual(
            new Error(rejectionMessage),
          );
          expect(mockPlatformDependencies.debugLogger.log).toHaveBeenCalledWith(
            'HyperLiquidProvider: WITHDRAWAL FAILED',
            {
              error: rejectionMessage,
              status: response.status,
              response,
              params: withdrawParams,
            },
          );
          expect(mockPlatformDependencies.logger.error).not.toHaveBeenCalled();
        },
      );
    });

    describe('liquidation price edge cases', () => {
      it('handles denominator close to zero', async () => {
        // Create scenario where denominator approaches zero
        // For denominator = 1 - l * side to be close to 0 with long (side = 1):
        // We need l very close to 1, so maintenanceLeverage very close to 1
        // With maxLeverage = 0.50005, maintenanceLeverage = 1.0001, l = 0.9999
        // denominator = 1 - 0.9999 * 1 = 0.0001 (right at the threshold)
        // Need slightly larger to go below 0.0001: maxLeverage = 0.50001 → maintenanceLeverage = 1.00002
        // l = 0.99998, denominator = 0.00002 < 0.0001 ✓ triggers edge case
        const params = {
          entryPrice: 50000,
          leverage: 1, // Use 1x leverage
          direction: 'long' as const,
          asset: 'BTC',
        };

        mockClientService.getInfoClient = vi.fn().mockReturnValue(
          createMockInfoClient({
            meta: vi.fn().mockResolvedValue({
              universe: [{ name: 'BTC', szDecimals: 3, maxLeverage: 0.50001 }], // Very low to create denominator < 0.0001
            }),
          }),
        );

        const result = await provider.calculateLiquidationPrice(params);

        // Should return entry price when denominator is too small (< 0.0001 threshold)
        expect(parseFloat(result)).toBeCloseTo(50000, 0);
      });

      it('handles liquidation price calculation error', async () => {
        // Mock getMaxLeverage to throw an error but still use default
        const consoleSpy = vi
          .spyOn(console, 'log')
          .mockImplementation(() => undefined);

        mockClientService.getInfoClient = vi.fn().mockReturnValue({
          meta: vi.fn().mockRejectedValue(new Error('Network error')),
        });

        const params = {
          entryPrice: 50000,
          leverage: 2,
          direction: 'long' as const,
          asset: 'UNKNOWN_ASSET',
        };

        const result = await provider.calculateLiquidationPrice(params);

        // Should use default leverage and still calculate
        expect(parseFloat(result)).toBeGreaterThan(0);

        consoleSpy.mockRestore();
      });

      it('handles negative liquidation price', async () => {
        // Create scenario that might result in negative liquidation price
        const params = {
          entryPrice: 100,
          leverage: 2,
          direction: 'long' as const,
          asset: 'BTC',
        };

        mockClientService.getInfoClient = vi
          .fn()
          .mockReturnValue(createMockInfoClient());

        const result = await provider.calculateLiquidationPrice(params);

        // Should never return negative price
        expect(parseFloat(result)).toBeGreaterThanOrEqual(0);
      });
    });

    describe('isReadyToTrade edge cases', () => {
      it('handles getCurrentAccountId throwing error', async () => {
        mockWalletService.getCurrentAccountId.mockImplementation(() => {
          throw new Error('No account found');
        });

        const result = await provider.isReadyToTrade();

        expect(result.ready).toBe(false);
        expect(result.walletConnected).toBe(true); // Clients exist
        expect(result.networkSupported).toBe(true);
      });

      it('handles missing exchange or info client', async () => {
        mockClientService.getExchangeClient.mockReturnValue(null as any);

        const result = await provider.isReadyToTrade();

        expect(result.ready).toBe(false);
        expect(result.walletConnected).toBe(false);
      });

      it.each([
        ['Client error', PERPS_ERROR_CODES.UNKNOWN_ERROR],
        ['Request timed out', PERPS_ERROR_CODES.CONNECTION_TIMEOUT],
        [PERPS_ERROR_CODES.KEYRING_LOCKED, PERPS_ERROR_CODES.KEYRING_LOCKED],
      ])('normalizes readiness failure "%s" to %s', async (message, code) => {
        mockClientService.getExchangeClient.mockImplementation(() => {
          throw new Error(message);
        });

        const result = await provider.isReadyToTrade();

        expect(result).toStrictEqual({
          ready: false,
          walletConnected: false,
          networkSupported: false,
          error: code,
          errorCode: code,
          errorDetails: {
            code,
            provider: 'hyperliquid',
          },
        });
      });

      it.each([true, false])(
        'preserves PRICE_MOVED in readiness failures with details: %s',
        async (withDetails) => {
          const errorDetails = withDetails
            ? {
                code: PERPS_ERROR_CODES.PRICE_MOVED,
                priceDeltaBps: 150,
                maxSlippageBps: 100,
                expectedPrice: 100,
                currentPrice: 101.5,
              }
            : undefined;
          mockClientService.getExchangeClient.mockImplementation(() => {
            throw new PerpsControllerError(
              PERPS_ERROR_CODES.PRICE_MOVED,
              PERPS_ERROR_CODES.PRICE_MOVED,
              errorDetails,
            );
          });

          const result = await provider.isReadyToTrade();

          expect(result).toStrictEqual({
            ready: false,
            walletConnected: false,
            networkSupported: false,
            error: PERPS_ERROR_CODES.PRICE_MOVED,
            errorCode: PERPS_ERROR_CODES.PRICE_MOVED,
            ...(errorDetails === undefined ? {} : { errorDetails }),
          });
        },
      );
    });

    describe('editOrder error scenarios', () => {
      it('handles edit order API failure', async () => {
        mockClientService.getExchangeClient = vi.fn().mockReturnValue({
          modify: vi.fn().mockResolvedValue({
            status: 'error',
            response: { message: 'Order not found' },
          }),
        });

        const editParams = {
          orderId: '999',
          newOrder: {
            symbol: 'BTC',
            isBuy: true,
            size: '0.2',
            price: '52000',
            orderType: 'limit',
          } as OrderParams,
        };

        const result = await provider.editOrder(editParams);

        expect(result.success).toBe(false);
      });
    });

    describe('cancelOrder error scenarios', () => {
      it('handles cancel order API returning non-success status', async () => {
        mockClientService.getExchangeClient = vi.fn().mockReturnValue({
          cancel: vi.fn().mockResolvedValue({
            status: 'ok',
            response: { data: { statuses: ['failed'] } },
          }),
        });

        const cancelParams = {
          orderId: '123',
          symbol: 'BTC',
        };

        const result = await provider.cancelOrder(cancelParams);

        expect(result.success).toBe(false);
        expect(result).toMatchObject({
          error: PERPS_ERROR_CODES.UNKNOWN_ERROR,
          errorCode: PERPS_ERROR_CODES.UNKNOWN_ERROR,
        });
      });

      it.each([
        ['multi-sig required', PERPS_ERROR_CODES.EXCHANGE_MULTI_SIG_REQUIRED],
        ['invalid nonce', PERPS_ERROR_CODES.EXCHANGE_INVALID_NONCE],
      ])(
        'maps HyperLiquid "%s" cancel rejection to %s with abstraction-mode context',
        async (exchangeMessage, expectedCode) => {
          mockClientService.getExchangeClient = vi.fn().mockReturnValue(
            createMockExchangeClient({
              cancel: vi.fn().mockRejectedValue(new Error(exchangeMessage)),
            }),
          );
          mockSubscriptionService.getCachedAbstractionMode.mockReturnValue(
            'disabled',
          );

          const result = await provider.cancelOrder({
            orderId: '123',
            symbol: 'BTC',
          });

          expect(result.success).toBe(false);
          expect(result.error).toBe(expectedCode);
          expect(mockPlatformDependencies.logger.error).toHaveBeenCalledWith(
            expect.objectContaining({ message: expectedCode }),
            expect.objectContaining({
              tags: expect.objectContaining({
                operation: 'order_management',
                action: 'cancel_order',
              }),
              context: expect.objectContaining({
                data: expect.objectContaining({
                  abstraction_mode: 'disabled',
                }),
              }),
            }),
          );
        },
      );

      it.each([
        ['multi-sig required', PERPS_ERROR_CODES.EXCHANGE_MULTI_SIG_REQUIRED],
        ['invalid nonce', PERPS_ERROR_CODES.EXCHANGE_INVALID_NONCE],
      ])(
        'maps a non-thrown "%s" cancel status rejection to %s',
        async (exchangeMessage, expectedCode) => {
          // HyperLiquid usually rejects a cancel by resolving with a status
          // object rather than throwing, so this is the common failure shape.
          mockClientService.getExchangeClient = vi.fn().mockReturnValue(
            createMockExchangeClient({
              cancel: vi.fn().mockResolvedValue({
                status: 'ok',
                response: {
                  data: { statuses: [{ error: exchangeMessage }] },
                },
              }),
            }),
          );

          const result = await provider.cancelOrder({
            orderId: '123',
            symbol: 'BTC',
          });

          expect(result.success).toBe(false);
          expect(result.orderId).toBe('123');
          expect(result.error).toBe(expectedCode);
        },
      );

      describe.each(['status', 'throw'])('%s rejections', (responseType) => {
        it.each([
          [
            'cancel 0: Order was never placed, already canceled, or filled. asset=4',
            'ORDER_NO_LONGER_OPEN',
          ],
          ['Order was never placed', 'ORDER_NO_LONGER_OPEN'],
          ['Order already canceled', 'ORDER_NO_LONGER_OPEN'],
          ['Order already cancelled', 'ORDER_NO_LONGER_OPEN'],
          ['Order not found', 'ORDER_NO_LONGER_OPEN'],
          ['TWAP not found', 'ORDER_NO_LONGER_OPEN'],
          [
            'Unclassified cancel rejection asset=4',
            PERPS_ERROR_CODES.UNKNOWN_ERROR,
          ],
          ['Order partially filled', PERPS_ERROR_CODES.UNKNOWN_ERROR],
          ['Network error', PERPS_ERROR_CODES.NETWORK_ERROR],
          ['Rate limit exceeded', PERPS_ERROR_CODES.RATE_LIMIT_EXCEEDED],
        ])('maps "%s" to %s', async (exchangeMessage, expectedCode) => {
          const cause = new Error(exchangeMessage);
          const cancel = vi.fn();
          if (responseType === 'throw') {
            cancel.mockRejectedValue(cause);
          } else {
            cancel.mockResolvedValue({
              status: 'ok',
              response: {
                data: { statuses: [{ error: exchangeMessage }] },
              },
            });
          }
          mockClientService.getExchangeClient = vi
            .fn()
            .mockReturnValue(createMockExchangeClient({ cancel }));

          const result = await provider.cancelOrder({
            orderId: '123',
            symbol: 'BTC',
          });

          // Already gone is distinguishable, not a claim we cancelled it.
          expect(result).toMatchObject({
            success: false,
            orderId: '123',
            error: expectedCode,
            errorCode: expectedCode,
            errorDetails: { code: expectedCode, provider: 'hyperliquid' },
          });
          expect(JSON.stringify(result)).not.toContain(exchangeMessage);
          const attachedError = getProviderErrorCause(result);
          expect(attachedError?.cause).toMatchObject({
            message: exchangeMessage,
          });
          if (responseType === 'throw') {
            expect(attachedError?.cause).toBe(cause);
          }
        });
      });
    });

    describe('account-mode exchange error mapping', () => {
      it.each([
        ['multi-sig required', PERPS_ERROR_CODES.EXCHANGE_MULTI_SIG_REQUIRED],
        ['invalid nonce', PERPS_ERROR_CODES.EXCHANGE_INVALID_NONCE],
      ])(
        'maps HyperLiquid "%s" order rejection to %s with abstraction-mode context',
        async (exchangeMessage, expectedCode) => {
          mockClientService.getExchangeClient = vi.fn().mockReturnValue(
            createMockExchangeClient({
              order: vi.fn().mockRejectedValue(new Error(exchangeMessage)),
            }),
          );
          mockSubscriptionService.getCachedAbstractionMode.mockReturnValue(
            'unifiedAccount',
          );

          const result = await provider.placeOrder({
            symbol: 'BTC',
            isBuy: true,
            size: '0.1',
            orderType: 'market',
            currentPrice: 50000,
          });

          expect(result.success).toBe(false);
          expect(result.error).toBe(expectedCode);
          expect(mockPlatformDependencies.logger.error).toHaveBeenCalledWith(
            expect.objectContaining({ message: expectedCode }),
            expect.objectContaining({
              context: expect.objectContaining({
                data: expect.objectContaining({
                  abstraction_mode: 'unifiedAccount',
                }),
              }),
            }),
          );
        },
      );
    });

    describe('calculateFees', () => {
      beforeEach(() => {
        // Reset userFees mock for each test
        getMockUserFees().mockClear();
        // Default to throw error (will use base rates)
        mockWalletService.getUserAddressWithDefault.mockRejectedValue(
          new Error('No wallet connected'),
        );
      });

      it('calculates fees for market orders', async () => {
        const result = await provider.calculateFees({
          orderType: 'market',
          isMaker: false,
          amount: '100000',
          symbol: 'BTC',
        });

        expect(result.feeRate).toBe(0.00145); // 0.045% taker + 0.1% MetaMask fee
        expect(result.feeAmount).toBe(145); // 100000 * 0.00145
      });

      it('calculates fees for limit orders as taker', async () => {
        const result = await provider.calculateFees({
          orderType: 'limit',
          isMaker: false,
          amount: '100000',
          symbol: 'BTC',
        });

        expect(result.feeRate).toBe(0.00145); // 0.045% taker + 0.1% MetaMask fee
        expect(result.feeAmount).toBe(145); // Includes MetaMask fee
      });

      it('calculates fees for limit orders as maker', async () => {
        const result = await provider.calculateFees({
          orderType: 'limit',
          isMaker: true,
          amount: '100000',
          symbol: 'BTC',
        });

        expect(result.feeRate).toBe(0.00115); // 0.015% maker + 0.1% MetaMask fee
        expect(result.feeAmount).toBeCloseTo(115, 10); // Includes MetaMask fee
      });

      it('handles undefined amount', async () => {
        const result = await provider.calculateFees({
          orderType: 'market',
          isMaker: false,
          symbol: 'BTC',
        });

        expect(result.feeRate).toBe(0.00145); // Includes 0.1% MetaMask fee
        expect(result.feeAmount).toBeUndefined();
      });

      it('uses cached user-specific fee rates when available', async () => {
        // Reset mock and set user address to trigger user fee fetching
        getMockUserFees().mockClear();
        getMockUserFees().mockResolvedValue({
          userCrossRate: '0.00045', // 0.045% base taker rate
          userAddRate: '0.00015', // 0.015% base maker rate
          userSpotCrossRate: '0.00070', // 0.070% spot taker rate
          userSpotAddRate: '0.00040', // 0.040% spot maker rate
          activeReferralDiscount: '0.04', // 4% referral discount
          activeStakingDiscount: { discount: '0.05' }, // 5% staking discount
          dailyUserVlm: [],
        });
        mockWalletService.getUserAddressWithDefault.mockResolvedValue('0x123');

        // First call should fetch from API
        const result1 = await provider.calculateFees({
          orderType: 'market',
          isMaker: false,
          amount: '100000',
          symbol: 'BTC',
        });

        // Should use dynamically calculated rate: 0.045% * (1 - 0.04 - 0.05) = 0.045% * 0.91 = 0.04095%
        expect(result1.feeRate).toBeCloseTo(0.0014095, 6); // Dynamic rate + 0.1% MetaMask
        expect(result1.feeAmount).toBeCloseTo(140.95, 2); // 100000 * 0.0014095
        expect(
          mockClientService.getInfoClient().userFees,
        ).toHaveBeenCalledTimes(1);

        // Second call should use cache
        const result2 = await provider.calculateFees({
          orderType: 'market',
          isMaker: false,
          amount: '100000',
          symbol: 'BTC',
        });

        expect(result2.feeRate).toBeCloseTo(0.0014095, 6); // Includes MetaMask fee
        expect(result2.feeAmount).toBeCloseTo(140.95, 2); // Includes MetaMask fee
        // Should not call API again (cached)
        expect(
          mockClientService.getInfoClient().userFees,
        ).toHaveBeenCalledTimes(1);
      });

      it('does not cache user fee rates after the selected account changes', async () => {
        const userFees = getMockUserFees();
        userFees
          .mockResolvedValueOnce({
            userCrossRate: '0.0002',
            userAddRate: '0.0001',
            userSpotCrossRate: '0.0004',
            userSpotAddRate: '0.0002',
            activeReferralDiscount: '0',
            activeStakingDiscount: null,
          })
          .mockResolvedValueOnce({
            userCrossRate: '0.0003',
            userAddRate: '0.0001',
            userSpotCrossRate: '0.0004',
            userSpotAddRate: '0.0002',
            activeReferralDiscount: '0',
            activeStakingDiscount: null,
          });
        mockWalletService.getUserAddressWithDefault
          .mockResolvedValueOnce('0x123')
          .mockResolvedValue('0x456');

        await provider.calculateFees({
          orderType: 'market',
          amount: '100000',
          symbol: 'BTC',
        });
        const currentFees = await provider.calculateFees({
          orderType: 'market',
          amount: '100000',
          symbol: 'BTC',
        });
        const cachedCurrentFees = await provider.calculateFees({
          orderType: 'market',
          amount: '100000',
          symbol: 'BTC',
        });

        expect(currentFees.protocolFeeRate).toBe(0.0003);
        expect(cachedCurrentFees.protocolFeeRate).toBe(0.0003);
        expect(userFees).toHaveBeenCalledTimes(2);
      });

      it('rejects user fee results that resolve after disconnect', async () => {
        const userFeesRequestStarted = createDeferred<void>();
        const pendingUserFees = createDeferred<{
          userCrossRate: string;
          userAddRate: string;
          userSpotCrossRate: string;
          userSpotAddRate: string;
          activeReferralDiscount: string;
          activeStakingDiscount: null;
        }>();
        const userFees = getMockUserFees()
          .mockImplementationOnce(() => {
            userFeesRequestStarted.resolve();
            return pendingUserFees.promise;
          })
          .mockResolvedValue({
            userCrossRate: '0.0002',
            userAddRate: '0.0001',
            userSpotCrossRate: '0.0004',
            userSpotAddRate: '0.0002',
            activeReferralDiscount: '0',
            activeStakingDiscount: null,
          });
        mockWalletService.getUserAddressWithDefault.mockResolvedValue('0x123');

        const staleFees = provider.calculateFees({
          orderType: 'market',
          amount: '100000',
          symbol: 'BTC',
        });
        await userFeesRequestStarted.promise;
        const disconnectPromise = provider.disconnect();
        await Promise.resolve();
        pendingUserFees.resolve({
          userCrossRate: '0.0003',
          userAddRate: '0.0001',
          userSpotCrossRate: '0.0004',
          userSpotAddRate: '0.0002',
          activeReferralDiscount: '0',
          activeStakingDiscount: null,
        });

        await expect(staleFees).rejects.toThrow(
          PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE,
        );
        await expect(disconnectPromise).resolves.toStrictEqual({
          success: true,
        });

        await expect(provider.initialize()).resolves.toMatchObject({
          success: true,
        });
        await expect(
          provider.calculateFees({
            orderType: 'market',
            amount: '100000',
            symbol: 'BTC',
          }),
        ).resolves.toMatchObject({ protocolFeeRate: 0.0002 });
        expect(userFees).toHaveBeenCalledTimes(2);
      });

      it('falls back to base rates on API failure', async () => {
        // Reset and mock user address
        getMockUserFees().mockClear();
        mockWalletService.getUserAddressWithDefault.mockResolvedValue('0x123');

        // Mock API failure
        getMockUserFees().mockRejectedValue(new Error('API Error'));

        const result = await provider.calculateFees({
          orderType: 'market',
          isMaker: false,
          amount: '100000',
          symbol: 'BTC',
        });

        // Should use base rates on failure
        expect(result.feeRate).toBe(0.00145); // Includes 0.1% MetaMask fee // Base taker rate
        expect(result.feeAmount).toBe(145); // Includes MetaMask fee
      });

      it.each([
        ['', 0],
        ['.5', 0.5],
        ['1e2', 100],
        ['  100 ', 100],
      ])('quotes compatible fee amount %p', async (amount, expectedAmount) => {
        const result = await provider.calculateFees({
          orderType: 'market',
          isMaker: false,
          amount,
          symbol: 'BTC',
        });

        expect(result.feeAmount).toBeCloseTo(expectedAmount * 0.00145, 10);
      });

      it.each(['invalid', '-1', 'Infinity', '0x10'])(
        'returns a zero quote for unusable fee amount %p',
        async (amount) => {
          const result = await provider.calculateFees({
            orderType: 'market',
            isMaker: false,
            amount,
            symbol: 'BTC',
          });

          expect(result).toMatchObject({
            feeAmount: 0,
            protocolFeeAmount: 0,
            metamaskFeeAmount: 0,
          });
        },
      );

      it('returns FeeCalculationResult with correct structure', async () => {
        const result = await provider.calculateFees({
          orderType: 'market',
          isMaker: false,
          amount: '100000',
          symbol: 'BTC',
        });

        expect(result).toHaveProperty('feeRate');
        expect(result).toHaveProperty('feeAmount');
        expect(typeof result.feeRate).toBe('number');
        expect(typeof result.feeAmount).toBe('number');
      });

      it('is async and return a Promise', () => {
        const result = provider.calculateFees({
          orderType: 'market',
          isMaker: false,
          symbol: 'BTC',
        });

        expect(result).toBeInstanceOf(Promise);
      });

      it('fetches user-specific fee rates when wallet is connected', async () => {
        const testAddress = '0xTestAddress123';
        mockWalletService.getUserAddressWithDefault.mockResolvedValue(
          testAddress,
        );

        // Mock user fees API response with base rates and discounts
        getMockUserFees().mockResolvedValue({
          userCrossRate: '0.00045', // 0.045% base taker rate
          userAddRate: '0.00015', // 0.015% base maker rate
          userSpotCrossRate: '0.00070', // 0.070% spot taker rate
          userSpotAddRate: '0.00040', // 0.040% spot maker rate
          activeReferralDiscount: '0.04', // 4% referral discount
          activeStakingDiscount: null, // No staking discount
        });

        const result = await provider.calculateFees({
          orderType: 'market',
          isMaker: false,
          amount: '100000',
          symbol: 'BTC',
        });

        expect(result.feeRate).toBeCloseTo(0.001432, 6); // 0.045% * (1 - 0.04) + 0.1% MetaMask
        expect(result.feeAmount).toBeCloseTo(143.2, 2); // Includes MetaMask fee
      });

      it('falls back to base rates when API returns invalid fee rates', async () => {
        const testAddress = '0xTestAddress123';
        mockWalletService.getUserAddressWithDefault.mockResolvedValue(
          testAddress,
        );

        // Mock user fees API response with invalid rates that will produce NaN
        getMockUserFees().mockResolvedValue({
          userCrossRate: 'invalid', // Will cause parseFloat to return NaN
          userAddRate: 'invalid',
          activeReferralDiscount: 'invalid',
          activeStakingDiscount: null,
        });

        const result = await provider.calculateFees({
          orderType: 'market',
          isMaker: false,
          amount: '100000',
          symbol: 'BTC',
        });

        // Should fall back to base rates due to validation failure
        expect(result.feeRate).toBe(0.00145); // Includes 0.1% MetaMask fee // Base taker rate
        expect(result.feeAmount).toBe(145); // Includes MetaMask fee
      });

      it.each([
        ['partial rate', { userCrossRate: '0.0003junk' }],
        ['non-finite rate', { userCrossRate: 'Infinity' }],
        ['out-of-range rate', { userCrossRate: '1.1' }],
        ['out-of-range discount', { activeReferralDiscount: '1.1' }],
        ['negative discount', { activeReferralDiscount: '-0.1' }],
        [
          'out-of-range staking discount',
          { activeStakingDiscount: { discount: '1.1' } },
        ],
        [
          'negative staking discount',
          { activeStakingDiscount: { discount: '-0.1' } },
        ],
      ])('falls back to base rates for %s', async (_label, override) => {
        mockWalletService.getUserAddressWithDefault.mockResolvedValue(
          '0xTestAddress123',
        );
        getMockUserFees().mockResolvedValue({
          userCrossRate: '0.00030',
          userAddRate: '0.00010',
          userSpotCrossRate: '0.00050',
          userSpotAddRate: '0.00020',
          activeReferralDiscount: '0',
          activeStakingDiscount: null,
          ...override,
        });

        const result = await provider.calculateFees({
          orderType: 'market',
          isMaker: false,
          amount: '100000',
          symbol: 'BTC',
        });

        expect(result.protocolFeeRate).toBe(0.00045);
        expect(result.feeAmount).toBe(145);
        expect(mockPlatformDependencies.debugLogger.log).toHaveBeenCalledWith(
          'Fee API Call Failed - Falling Back to Base Rates',
          expect.objectContaining({
            error: 'Invalid fee rates received from API',
          }),
        );
      });

      it('falls back to base rates when API returns negative fee rates', async () => {
        const testAddress = '0xTestAddress123';
        mockWalletService.getUserAddressWithDefault.mockResolvedValue(
          testAddress,
        );

        // Mock user fees API response with negative rates
        getMockUserFees().mockResolvedValue({
          userCrossRate: '-0.0003', // Negative rate - invalid
          userAddRate: '0.0001',
          activeReferralDiscount: '0.00',
          activeStakingDiscount: null,
        });

        const result = await provider.calculateFees({
          orderType: 'market',
          isMaker: false,
          amount: '100000',
          symbol: 'BTC',
        });

        // Should fall back to base rates due to validation failure
        expect(result.feeRate).toBe(0.00145); // Includes 0.1% MetaMask fee // Base taker rate
        expect(result.feeAmount).toBe(145); // Includes MetaMask fee
      });

      it('always uses taker rate for market orders regardless of isMaker', async () => {
        const testAddress = '0xTestAddress123';
        mockWalletService.getUserAddressWithDefault.mockResolvedValue(
          testAddress,
        );

        getMockUserFees().mockResolvedValue({
          userCrossRate: '0.00035', // Taker rate
          userAddRate: '0.00008', // Maker rate (lower)
          userSpotCrossRate: '0.00070',
          userSpotAddRate: '0.00040',
          activeReferralDiscount: '0.04', // 4% referral discount
          activeStakingDiscount: null,
        });

        // Test market order with isMaker=true (should still use taker rate)
        const result = await provider.calculateFees({
          orderType: 'market',
          isMaker: true, // This should be ignored for market orders
          amount: '100000',
          symbol: 'BTC',
        });

        // Should use taker rate even though isMaker is true
        expect(result.feeRate).toBeCloseTo(0.001336, 6); // 0.035% * (1 - 0.04) + 0.1% MetaMask
        expect(result.feeAmount).toBeCloseTo(133.6, 2); // Includes MetaMask fee
      });

      it('applies referral discount only when no staking discount', async () => {
        const testAddress = '0xTestAddress123';
        mockWalletService.getUserAddressWithDefault.mockResolvedValue(
          testAddress,
        );

        getMockUserFees().mockResolvedValue({
          userCrossRate: '0.00045', // 0.045% base taker rate
          userAddRate: '0.00015', // 0.015% base maker rate
          userSpotCrossRate: '0.00070', // 0.070% spot taker rate
          userSpotAddRate: '0.00040', // 0.040% spot maker rate
          activeReferralDiscount: '0.04', // 4% referral discount
          activeStakingDiscount: null,
        });

        const result = await provider.calculateFees({
          orderType: 'market',
          isMaker: false,
          amount: '100000',
          symbol: 'BTC',
        });

        // Should apply only referral discount: 0.045% * (1 - 0.04) = 0.0432%
        expect(result.feeRate).toBeCloseTo(0.001432, 6); // 0.0432% + 0.1% MetaMask
        expect(result.feeAmount).toBeCloseTo(143.2, 2);
      });

      it('applies staking discount only when no referral discount', async () => {
        const testAddress = '0xTestAddress123';
        mockWalletService.getUserAddressWithDefault.mockResolvedValue(
          testAddress,
        );

        getMockUserFees().mockResolvedValue({
          userCrossRate: '0.00045', // 0.045% base taker rate
          userAddRate: '0.00015', // 0.015% base maker rate
          userSpotCrossRate: '0.00070', // 0.070% spot taker rate
          userSpotAddRate: '0.00040', // 0.040% spot maker rate
          activeReferralDiscount: null,
          activeStakingDiscount: { discount: '0.10' }, // 10% staking discount
        });

        const result = await provider.calculateFees({
          orderType: 'market',
          isMaker: false,
          amount: '100000',
          symbol: 'BTC',
        });

        // Should apply only staking discount: 0.045% * (1 - 0.10) = 0.0405%
        expect(result.feeRate).toBeCloseTo(0.001405, 6); // 0.0405% + 0.1% MetaMask
        expect(result.feeAmount).toBeCloseTo(140.5, 2);
      });

      it('caps combined discounts at 40%', async () => {
        const testAddress = '0xTestAddress123';
        mockWalletService.getUserAddressWithDefault.mockResolvedValue(
          testAddress,
        );

        getMockUserFees().mockResolvedValue({
          userCrossRate: '0.00045', // 0.045% base taker rate
          userAddRate: '0.00015', // 0.015% base maker rate
          userSpotCrossRate: '0.00070', // 0.070% spot taker rate
          userSpotAddRate: '0.00040', // 0.040% spot maker rate
          activeReferralDiscount: '0.30', // 30% referral discount
          activeStakingDiscount: { discount: '0.25' }, // 25% staking discount
        });

        const result = await provider.calculateFees({
          orderType: 'market',
          isMaker: false,
          amount: '100000',
          symbol: 'BTC',
        });

        // Combined discounts would be 55%, but capped at 40%
        // 0.045% * (1 - 0.40) = 0.027%
        expect(result.feeRate).toBeCloseTo(0.00127, 6); // 0.027% + 0.1% MetaMask
        expect(result.feeAmount).toBeCloseTo(127.0, 2);
      });

      it('handles maker rates with discounts correctly', async () => {
        const testAddress = '0xTestAddress123';
        mockWalletService.getUserAddressWithDefault.mockResolvedValue(
          testAddress,
        );

        getMockUserFees().mockResolvedValue({
          userCrossRate: '0.00045', // 0.045% base taker rate
          userAddRate: '0.00015', // 0.015% base maker rate
          userSpotCrossRate: '0.00070', // 0.070% spot taker rate
          userSpotAddRate: '0.00040', // 0.040% spot maker rate
          activeReferralDiscount: '0.04', // 4% referral discount
          activeStakingDiscount: { discount: '0.05' }, // 5% staking discount
        });

        const result = await provider.calculateFees({
          orderType: 'limit',
          isMaker: true,
          amount: '100000',
          symbol: 'BTC',
        });

        // Should apply discounts to maker rate: 0.015% * (1 - 0.04 - 0.05) = 0.01365%
        expect(result.feeRate).toBeCloseTo(0.0011365, 6); // 0.01365% + 0.1% MetaMask
        expect(result.feeAmount).toBeCloseTo(113.65, 2);
      });

      it('treats empty optional discounts as zero', async () => {
        const testAddress = '0xTestAddress123';
        mockWalletService.getUserAddressWithDefault.mockResolvedValue(
          testAddress,
        );

        getMockUserFees().mockResolvedValue({
          userCrossRate: '0.00030', // 0.030% base taker rate
          userAddRate: '0.00010', // 0.010% base maker rate
          userSpotCrossRate: '0.00070', // 0.070% spot taker rate
          userSpotAddRate: '0.00040', // 0.040% spot maker rate
          activeReferralDiscount: '',
          activeStakingDiscount: { discount: '' },
        });

        const result = await provider.calculateFees({
          orderType: 'market',
          isMaker: false,
          amount: '100000',
          symbol: 'BTC',
        });

        expect(result.feeRate).toBe(0.0013); // 0.030% + 0.1% MetaMask
        expect(result.feeAmount).toBe(130);
      });

      it('applies 2× fee multiplier for HIP-3 assets', async () => {
        // HIP-3 asset (dex:SYMBOL format)
        const result = await provider.calculateFees({
          orderType: 'market',
          isMaker: false,
          amount: '100000',
          symbol: 'xyz:TSLA', // HIP-3 asset
        });

        // HIP-3 should have 2× base fees: 0.045% * 2 = 0.09% + 0.1% MetaMask = 0.19%
        expect(result.feeRate).toBe(0.0019); // 0.09% taker + 0.1% MetaMask fee
        expect(result.feeAmount).toBe(190); // 100000 * 0.0019
      });

      it('applies 2× fee multiplier for HIP-3 maker orders', async () => {
        // HIP-3 asset (dex:SYMBOL format)
        const result = await provider.calculateFees({
          orderType: 'limit',
          isMaker: true,
          amount: '100000',
          symbol: 'abc:SPX', // HIP-3 asset
        });

        // HIP-3 should have 2× base fees: 0.015% * 2 = 0.03% + 0.1% MetaMask = 0.13%
        expect(result.feeRate).toBe(0.0013); // 0.03% maker + 0.1% MetaMask fee
        expect(result.feeAmount).toBe(130); // 100000 * 0.0013
      });
    });

    describe('fee discount functionality', () => {
      describe('setUserFeeDiscount', () => {
        it('logs discount context updates', () => {
          // Arrange
          const discountBips = 3000; // 30% in basis points
          (mockPlatformDependencies.debugLogger.log as Mock).mockClear();

          // Act
          provider.setUserFeeDiscount(discountBips);

          // Assert
          expect(mockPlatformDependencies.debugLogger.log).toHaveBeenCalledWith(
            'HyperLiquid: Fee discount context updated',
            {
              discountBips,
              discountPercentage: 30,
              isActive: true,
            },
          );
        });

        it('logs when clearing discount context', () => {
          // Arrange
          (mockPlatformDependencies.debugLogger.log as Mock).mockClear();

          // Act
          provider.setUserFeeDiscount(undefined);

          // Assert
          expect(mockPlatformDependencies.debugLogger.log).toHaveBeenCalledWith(
            'HyperLiquid: Fee discount context updated',
            {
              discountBips: undefined,
              discountPercentage: undefined,
              isActive: false,
            },
          );
        });
      });

      describe('discount applied to orders', () => {
        it('applies discount to builder fee in placeOrder', async () => {
          // Arrange: Set 65% discount (6500 basis points)
          provider.setUserFeeDiscount(6500);

          // Act
          await provider.placeOrder({
            symbol: 'BTC',
            isBuy: true,
            size: '0.001',
            orderType: 'market',
            currentPrice: 50000, // Add price for validation
          });

          // Assert: Verify exchangeClient.order called with discounted fee
          // 100 * (1 - 0.65) = 35
          expect(
            mockClientService.getExchangeClient().order,
          ).toHaveBeenCalledWith(
            expect.objectContaining({
              builder: expect.objectContaining({
                f: 35,
              }),
            }),
          );
        });

        it('applies discount to builder fee in updatePositionTPSL', async () => {
          // Arrange: Set 65% discount
          provider.setUserFeeDiscount(6500);

          // Act
          await provider.updatePositionTPSL({
            symbol: 'BTC',
            takeProfitPrice: '50000',
          });

          // Assert: Verify discounted fee (35 instead of 100)
          expect(
            mockClientService.getExchangeClient().order,
          ).toHaveBeenCalledWith(
            expect.objectContaining({
              builder: expect.objectContaining({
                f: 35,
              }),
            }),
          );
        });
      });

      describe('calculateFees with fee discount', () => {
        beforeEach(() => {
          // Reset mocks for fee discount tests
          getMockUserFees().mockClear();
          mockWalletService.getUserAddressWithDefault.mockRejectedValue(
            new Error('No wallet connected'),
          );
        });

        it('applies discount to MetaMask fees when active', async () => {
          // Arrange
          const discountBips = 2000; // 20% discount in basis points
          provider.setUserFeeDiscount(discountBips);

          // Act
          const result = await provider.calculateFees({
            orderType: 'market',
            isMaker: false,
            amount: '100000',
            symbol: 'BTC',
          });

          // Assert
          // Base: 0.045% protocol + 0.1% MetaMask = 0.145%
          // With 20% discount on MetaMask fee: 0.045% + (0.1% * 0.8) = 0.045% + 0.08% = 0.125%
          expect(result.feeRate).toBe(0.00125);
          expect(result.feeAmount).toBe(125);
        });

        it('applies discount to maker fees correctly', async () => {
          // Arrange
          const discountBips = 5000; // 50% discount in basis points
          provider.setUserFeeDiscount(discountBips);

          // Act
          const result = await provider.calculateFees({
            orderType: 'limit',
            isMaker: true,
            amount: '100000',
            symbol: 'BTC',
          });

          // Assert
          // Base: 0.015% protocol + 0.1% MetaMask = 0.115%
          // With 50% discount on MetaMask fee: 0.015% + (0.1% * 0.5) = 0.015% + 0.05% = 0.065%
          expect(result.feeRate).toBe(0.00065);
          expect(result.feeAmount).toBe(65);
        });

        it('preserves protocol fees unchanged', async () => {
          // Arrange
          const discountBips = 10000; // 100% discount on MetaMask fees (in basis points)
          provider.setUserFeeDiscount(discountBips);

          // Act
          const result = await provider.calculateFees({
            orderType: 'market',
            isMaker: false,
            amount: '100000',
            symbol: 'BTC',
          });

          // Assert
          // Should only have protocol fees: 0.045%
          // MetaMask fee should be 0 with 100% discount
          expect(result.feeRate).toBe(0.00045);
          expect(result.feeAmount).toBe(45);
        });

        it('works without discount - backward compatibility', async () => {
          // Arrange - no discount set
          // provider.setUserFeeDiscount() not called

          // Act
          const result = await provider.calculateFees({
            orderType: 'market',
            isMaker: false,
            amount: '100000',
            symbol: 'BTC',
          });

          // Assert
          // Should have full fees: 0.045% + 0.1% = 0.145%
          expect(result.feeRate).toBe(0.00145);
          expect(result.feeAmount).toBe(145);
        });

        it('handles 0% discount edge case', async () => {
          // Arrange
          provider.setUserFeeDiscount(0);

          // Act
          const result = await provider.calculateFees({
            orderType: 'limit',
            isMaker: true,
            amount: '100000',
            symbol: 'BTC',
          });

          // Assert
          // 0% discount means full MetaMask fee: 0.015% + 0.1% = 0.115%
          expect(result.feeRate).toBe(0.00115);
          expect(result.feeAmount).toBeCloseTo(115, 10);
        });

        it('rejects a non-finite fee discount result', async () => {
          provider.setUserFeeDiscount(Number.POSITIVE_INFINITY);

          await expect(
            provider.calculateFees({
              orderType: 'market',
              amount: '100000',
              symbol: 'BTC',
            }),
          ).rejects.toThrow('Invalid fee calculation result');
        });

        it('combines discount with user staking discount', async () => {
          // Arrange
          const rewardsDiscountBips = 2000; // 20% MetaMask rewards discount in basis points
          provider.setUserFeeDiscount(rewardsDiscountBips);

          // Clear fee cache to ensure fresh API call
          provider.clearFeeCache();

          // Reset and mock staking discount (override beforeEach)
          mockWalletService.getUserAddressWithDefault.mockClear();
          mockWalletService.getUserAddressWithDefault.mockResolvedValue(
            '0x123',
          );
          getMockUserFees().mockResolvedValue({
            feeSchedule: {
              fee: '0.03', // 0.03% protocol fee (better than base)
            },
            activeStakingDiscount: { discount: '0.10' }, // 10% staking discount
          });

          // Act
          const result = await provider.calculateFees({
            orderType: 'market',
            isMaker: false,
            amount: '100000',
            symbol: 'BTC',
          });

          // Assert
          // Note: If staking discount is not applied properly in test, it falls back to base rates
          // Base protocol fee: 0.045% + MetaMask fee with rewards discount: 0.08% = 0.125%
          // This test validates that the rewards discount is properly applied even when staking API is mocked
          expect(result.feeRate).toBeCloseTo(0.00125, 5);
          expect(result.feeAmount).toBeCloseTo(125, 0);
        });

        it('clears discount context after undefined is set', async () => {
          // Arrange - first set a discount
          provider.setUserFeeDiscount(2500); // 25% discount in basis points

          // Verify discount is applied
          let result = await provider.calculateFees({
            orderType: 'market',
            isMaker: false,
            amount: '100000',
            symbol: 'BTC',
          });
          expect(result.feeRate).toBeCloseTo(0.0012, 5); // 0.045% + (0.1% * 0.75)

          // Act - clear discount
          provider.setUserFeeDiscount(undefined);

          // Assert - should return to full fees
          result = await provider.calculateFees({
            orderType: 'market',
            isMaker: false,
            amount: '100000',
            symbol: 'BTC',
          });
          expect(result.feeRate).toBe(0.00145); // Back to full fees
        });
      });
    });

    describe('getBlockExplorerUrl', () => {
      it('returns mainnet explorer URL with address', () => {
        const address = '0x1234567890abcdef1234567890abcdef12345678';
        const result = provider.getBlockExplorerUrl(address);

        expect(result).toBe(
          `https://app.hyperliquid.xyz/explorer/address/${address}`,
        );
      });

      it('returns mainnet base explorer URL without address', () => {
        const result = provider.getBlockExplorerUrl();

        expect(result).toBe('https://app.hyperliquid.xyz/explorer');
      });

      it('returns testnet explorer URL with address when in testnet mode', () => {
        // Mock testnet mode
        (mockClientService.isTestnetMode as Mock).mockReturnValue(true);

        const address = '0xabcdef1234567890abcdef1234567890abcdef12';
        const result = provider.getBlockExplorerUrl(address);

        expect(result).toBe(
          `https://app.hyperliquid-testnet.xyz/explorer/address/${address}`,
        );
      });

      it('returns testnet base explorer URL without address when in testnet mode', () => {
        // Mock testnet mode
        (mockClientService.isTestnetMode as Mock).mockReturnValue(true);

        const result = provider.getBlockExplorerUrl();

        expect(result).toBe('https://app.hyperliquid-testnet.xyz/explorer');
      });

      it('handles empty string address', () => {
        const result = provider.getBlockExplorerUrl('');

        expect(result).toBe('https://app.hyperliquid.xyz/explorer');
      });
    });
  });
});
