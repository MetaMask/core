/* eslint-disable */
vi.mock('@nktkas/hyperliquid', () => ({}));

import type { Hex } from '@metamask/byte-utils';
import type { CaipAssetId } from '@metamask/utils';
import type { FrontendOpenOrdersResponse } from '@nktkas/hyperliquid';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock, Mocked, MockedClass, MockedFunction } from 'vitest';

import { CandlePeriod } from '../../../src/constants/chartConfig.js';
import {
  BUILDER_FEE_CONFIG,
  REFERRAL_CONFIG,
} from '../../../src/constants/hyperLiquidConfig.js';
import { PERPS_TRANSACTIONS_HISTORY_CONSTANTS } from '../../../src/constants/transactionsHistoryConfig.js';
import { OrderDiscoveryError } from '../../../src/errors.js';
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
      getCachedPositions: vi.fn().mockReturnValue([]),
      getFreshPositionsForAllDexs: vi.fn().mockReturnValue(null),
      getCachedPositionsForDex: vi.fn().mockReturnValue(null),
      getCachedOpenOrdersForDex: vi.fn().mockReturnValue(null),
      getCachedActiveTwapOrders: vi.fn().mockReturnValue(null),
      getCachedActiveAssetLeverage: vi.fn().mockReturnValue(null),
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
  describe('strict history reads', () => {
    it.each([
      ['getOrderFills', 'userFills'],
      ['getOrFetchFills', 'userFills'],
      ['getFunding', 'userFunding'],
      ['getUserNonFundingLedgerUpdates', 'userNonFundingLedgerUpdates'],
      ['getUserHistory', 'userNonFundingLedgerUpdates'],
    ] as const)(
      'rejects a failed %s only when strict',
      async (method, clientMethod) => {
        const error = new Error('venue unavailable');
        mockSubscriptionService.getFillsCacheIfInitialized = vi
          .fn()
          .mockReturnValue(null);
        mockClientService.getInfoClient = vi.fn().mockReturnValue({
          [clientMethod]: vi.fn().mockRejectedValue(error),
        });

        await expect(
          provider[method]({ throwOnUnavailable: true }),
        ).rejects.toMatchObject({
          errorCode: 'HISTORY_FAILED',
          message: 'HISTORY_FAILED',
          cause: error,
        });
        expect(await provider[method]()).toStrictEqual([]);
      },
    );
  });

  describe('Additional Coverage Tests', () => {
    it('handles getUserFills with empty response', async () => {
      mockClientService.getInfoClient = vi.fn().mockReturnValue({
        userFills: vi.fn().mockResolvedValue(null),
      });

      const result = await provider.getOrderFills();
      expect(result).toEqual([]);
    });

    it('handles getOrders with empty response', async () => {
      mockClientService.getInfoClient = vi.fn().mockReturnValue({
        historicalOrders: vi.fn().mockResolvedValue(null),
      });
      mockClientService.fetchHistoricalOrders = vi.fn().mockResolvedValue([]);

      const result = await provider.getOrders();
      expect(result).toEqual([]);
    });

    it('preserves history when an order is missing runtime-required fields', async () => {
      mockClientService.fetchHistoricalOrders = vi.fn().mockResolvedValue([
        {
          order: {
            oid: 123,
            coin: 'BTC',
            side: 'A',
            sz: '0.5',
            origSz: '1.0',
            limitPx: '50000',
            orderType: 'Limit',
            reduceOnly: false,
            isTrigger: false,
          },
          status: 'filled',
          statusTimestamp: 1640995200000,
        },
        {
          order: {
            oid: undefined,
            coin: 'ETH',
            side: 'B',
            sz: '0.1',
            origSz: '0.1',
            limitPx: '',
            orderType: undefined,
            reduceOnly: false,
            isTrigger: false,
          },
          status: 'open',
          statusTimestamp: 1640995300000,
        },
      ]);

      const result = await provider.getOrders();

      expect(result).toHaveLength(2);
      expect(result[0]).toMatchObject({
        orderId: '123',
        orderType: 'limit',
      });
      expect(result[1]).toMatchObject({
        orderId: '',
        orderType: 'market',
      });
    });

    it.each([
      ['Limit', 'limit'],
      ['Market', 'market'],
      ['Stop Limit', 'limit'],
      ['Stop Market', 'market'],
      ['Take Profit Limit', 'limit'],
      ['Take Profit Market', 'market'],
      ['Twap Slice', 'market'],
      ['Vault Close', 'market'],
      ['Spot Dust Conversion', 'market'],
      ['Unexpected Limit', 'market'],
    ])(
      'maps the exact historical order type %s to %s',
      async (orderType, expected) => {
        mockClientService.fetchHistoricalOrders = vi.fn().mockResolvedValue([
          {
            order: {
              oid: 123,
              coin: 'BTC',
              side: 'B',
              sz: '0.1',
              origSz: '0.1',
              limitPx: '50000',
              orderType,
              reduceOnly: false,
              isTrigger: false,
            },
            status: 'open',
            statusTimestamp: 1640995200000,
          },
        ]);

        const result = await provider.getOrders();

        expect(result[0].orderType).toBe(expected);
      },
    );

    it.each([
      ['open', 'open'],
      ['filled', 'filled'],
      ['triggered', 'triggered'],
      ['canceled', 'canceled'],
      ['marginCanceled', 'canceled'],
      ['outcomeSettledCanceled', 'canceled'],
      ['internalCancel', 'canceled'],
      ['scheduledCancel', 'canceled'],
      ['reduceOnlyRejected', 'canceled'],
      ['rejected', 'rejected'],
      ['minTradeNtlRejected', 'rejected'],
      ['perpMarginRejected', 'rejected'],
      ['iocCancelRejected', 'rejected'],
      ['tooManyOpenOrdersRejected', 'rejected'],
      ['unexpectedStatus', 'queued'],
    ])(
      'maps the historical order status %s to %s',
      async (status, expected) => {
        mockClientService.fetchHistoricalOrders = vi.fn().mockResolvedValue([
          {
            order: {
              oid: 123,
              coin: 'BTC',
              side: 'B',
              sz: '0.1',
              origSz: '0.1',
              limitPx: '50000',
              orderType: 'Limit',
              reduceOnly: false,
              isTrigger: false,
            },
            status,
            statusTimestamp: 1640995200000,
          },
        ]);

        const result = await provider.getOrders();

        expect(result[0].status).toBe(expected);
      },
    );

    it('properly transform getOrders with reduceOnly and isTrigger fields', async () => {
      const historicalOrdersData = [
        {
          order: {
            oid: 123,
            coin: 'BTC',
            side: 'A',
            sz: '0.5',
            origSz: '1.0',
            limitPx: '50000',
            orderType: 'Limit',
            reduceOnly: false,
            isTrigger: false,
          },
          status: 'filled',
          statusTimestamp: 1640995200000,
        },
        {
          order: {
            oid: 124,
            coin: 'ETH',
            side: 'A',
            sz: '0.0',
            origSz: '2.0',
            limitPx: '3500',
            triggerPx: '3450',
            orderType: 'Take Profit Limit',
            reduceOnly: true,
            isTrigger: true,
          },
          status: 'filled',
          statusTimestamp: 1640995300000,
        },
        {
          order: {
            oid: 125,
            coin: 'BTC',
            side: 'B',
            sz: '0.1',
            origSz: '0.1',
            limitPx: '45000',
            triggerPx: '45500',
            orderType: 'Stop Market',
            reduceOnly: true,
            isTrigger: true,
          },
          status: 'triggered',
          statusTimestamp: 1640995400000,
        },
        {
          order: {
            oid: 126,
            coin: 'ETH',
            side: 'B',
            sz: '0.0',
            origSz: '1.0',
            limitPx: '3600',
            triggerPx: '',
            orderType: 'Market',
            reduceOnly: false,
            isTrigger: false,
          },
          status: 'filled',
          statusTimestamp: 1640995500000,
        },
      ];
      mockClientService.getInfoClient = vi.fn().mockReturnValue({
        maxBuilderFee: vi.fn().mockResolvedValue(1),
        referral: vi.fn().mockResolvedValue({
          referrerState: { stage: 'ready', data: { code: 'MMCSI' } },
          referredBy: { code: 'MMCSI' },
        }),
        historicalOrders: vi.fn().mockResolvedValue(historicalOrdersData),
      });
      mockClientService.fetchHistoricalOrders = vi
        .fn()
        .mockResolvedValue(historicalOrdersData);

      const result = await provider.getOrders();

      expect(result).toHaveLength(4);

      // Check first order - regular limit order (not closing)
      expect(result[0]).toMatchObject({
        orderId: '123',
        symbol: 'BTC',
        side: 'sell',
        orderType: 'limit',
        size: '0.5',
        originalSize: '1.0',
        price: '50000',
        status: 'filled',
        detailedOrderType: 'Limit',
        reduceOnly: false,
        isTrigger: false,
      });

      // Check second order - Take Profit closing order
      expect(result[1]).toMatchObject({
        orderId: '124',
        symbol: 'ETH',
        side: 'sell',
        orderType: 'limit',
        size: '0.0',
        originalSize: '2.0',
        price: '3500',
        triggerPrice: '3450',
        triggerOrderType: 'take_profit_limit',
        filledSize: '2',
        remainingSize: '0',
        status: 'filled',
        timestamp: 1640995300000,
        lastUpdated: 1640995300000,
        detailedOrderType: 'Take Profit Limit',
        reduceOnly: true,
        isTrigger: true,
      });

      // Check third order - Stop Market closing order
      expect(result[2]).toMatchObject({
        orderId: '125',
        symbol: 'BTC',
        side: 'buy',
        orderType: 'market',
        size: '0.1',
        originalSize: '0.1',
        price: '45000',
        triggerPrice: '45500',
        triggerOrderType: 'stop_market',
        filledSize: '0',
        remainingSize: '0.1',
        status: 'triggered',
        timestamp: 1640995400000,
        lastUpdated: 1640995400000,
        detailedOrderType: 'Stop Market',
        reduceOnly: true,
        isTrigger: true,
      });

      // Check fourth order - regular market order with a slippage-cap price
      expect(result[3]).toMatchObject({
        orderId: '126',
        symbol: 'ETH',
        side: 'buy',
        orderType: 'market',
        size: '0.0',
        originalSize: '1.0',
        price: '3600',
        filledSize: '1',
        remainingSize: '0',
        status: 'filled',
        timestamp: 1640995500000,
        lastUpdated: 1640995500000,
        detailedOrderType: 'Market',
        reduceOnly: false,
        isTrigger: false,
      });
      expect(result[3].triggerPrice).toBeUndefined();
      expect(result[3].triggerOrderType).toBeUndefined();
    });

    it('properly transform getOpenOrders with reduceOnly and isTrigger fields', async () => {
      mockClientService.getInfoClient = vi.fn().mockReturnValue({
        maxBuilderFee: vi.fn().mockResolvedValue(1),
        referral: vi.fn().mockResolvedValue({
          referrerState: { stage: 'ready', data: { code: 'MMCSI' } },
          referredBy: { code: 'MMCSI' },
        }),
        clearinghouseState: vi.fn().mockResolvedValue({
          marginSummary: { totalMarginUsed: '500', accountValue: '10500' },
          withdrawable: '9500',
          assetPositions: [
            {
              position: {
                coin: 'BTC',
                szi: '1.0',
                entryPx: '50000',
                positionValue: '50000',
                unrealizedPnl: '1000',
                marginUsed: '5000',
                leverage: { type: 'cross', value: 10 },
                liquidationPx: '45000',
                maxLeverage: 50,
                returnOnEquity: '20',
                cumFunding: { allTime: '10', sinceOpen: '5', sinceChange: '2' },
              },
              type: 'oneWay',
            },
          ],
          crossMarginSummary: {
            accountValue: '10000',
            totalMarginUsed: '5000',
          },
        }),
        frontendOpenOrders: vi.fn().mockResolvedValue([
          {
            coin: 'BTC',
            side: 'B',
            limitPx: '49000',
            sz: '0.5',
            oid: 201,
            timestamp: 1640995500000,
            origSz: '0.5',
            triggerCondition: '',
            isTrigger: false,
            triggerPx: '',
            children: [],
            isPositionTpsl: false,
            reduceOnly: false,
            orderType: 'Limit',
            tif: 'Gtc',
            cloid: null,
          },
          {
            coin: 'BTC',
            side: 'A',
            limitPx: '55000',
            sz: '1.0',
            oid: 202,
            timestamp: 1640995600000,
            origSz: '1.0',
            triggerCondition: '',
            isTrigger: true,
            triggerPx: '55000',
            children: [],
            isPositionTpsl: true,
            reduceOnly: true,
            orderType: 'Take Profit Limit',
            tif: null,
            cloid: null,
          },
          {
            coin: 'BTC',
            side: 'A',
            limitPx: '',
            sz: '1.0',
            oid: 203,
            timestamp: 1640995700000,
            origSz: '1.0',
            triggerCondition: '',
            isTrigger: true,
            triggerPx: '45000',
            children: [],
            isPositionTpsl: true,
            reduceOnly: true,
            orderType: 'Stop Market',
            tif: null,
            cloid: null,
          },
        ]),
        meta: vi.fn().mockResolvedValue({
          universe: [{ name: 'BTC', szDecimals: 3, maxLeverage: 50 }],
        }),
        perpDexs: vi.fn().mockResolvedValue([null]),
      });

      const result = await provider.getOpenOrders({ skipCache: true });

      expect(result).toHaveLength(3);

      // Check first order - regular limit order (opening position)
      expect(result[0]).toMatchObject({
        orderId: '201',
        symbol: 'BTC',
        side: 'buy',
        orderType: 'limit',
        size: '0.5',
        originalSize: '0.5',
        price: '49000',
        status: 'open',
        detailedOrderType: 'Limit',
        reduceOnly: false,
        isTrigger: false,
      });

      // Check second order - Take Profit closing order
      expect(result[1]).toMatchObject({
        orderId: '202',
        symbol: 'BTC',
        side: 'sell',
        orderType: 'limit',
        size: '1.0',
        originalSize: '1.0',
        price: '55000',
        status: 'open',
        detailedOrderType: 'Take Profit Limit',
        reduceOnly: true,
        isTrigger: true,
      });

      // Check third order - Stop Market closing order
      expect(result[2]).toMatchObject({
        orderId: '203',
        symbol: 'BTC',
        side: 'sell',
        orderType: 'market',
        size: '1.0',
        originalSize: '1.0',
        price: '45000',
        status: 'open',
        detailedOrderType: 'Stop Market',
        reduceOnly: true,
        isTrigger: true,
      });
    });

    it('handles getFunding with empty response', async () => {
      mockClientService.getInfoClient = vi.fn().mockReturnValue({
        userFunding: vi.fn().mockResolvedValue(null),
      });

      const result = await provider.getFunding();
      expect(result).toEqual([]);
    });

    it('omits the shared zero hash but keeps a real funding transaction hash', async () => {
      const hash = `0x${'a'.repeat(64)}`;
      const delta = { coin: 'BTC', usdc: '1', fundingRate: '0.01' };
      mockClientService.getInfoClient = vi.fn().mockReturnValue({
        userFunding: vi.fn().mockResolvedValue([
          { time: 2, hash, delta },
          { time: 1, hash: `0x${'0'.repeat(64)}`, delta },
        ]),
      });

      const rows = await provider.getFunding({ startTime: 1, endTime: 2 });
      expect(rows[0]).not.toHaveProperty('transactionHash');
      expect(rows[1]?.transactionHash).toBe(hash);
    });

    it('fetches funding across multiple page windows to include latest records', async () => {
      const NOW = 1735689600000; // fixed timestamp for determinism
      const DAY_MS = 24 * 60 * 60 * 1000;

      const oldRecord = {
        time: NOW - 40 * DAY_MS,
        hash: '0x' + 'a'.repeat(64),
        delta: {
          type: 'funding',
          coin: 'BTC',
          usdc: '-1.0',
          szi: '0.1',
          fundingRate: '0.0001',
          nSamples: null,
        },
      };
      const recentRecord = {
        time: NOW - 5 * DAY_MS,
        hash: '0x' + 'b'.repeat(64),
        delta: {
          type: 'funding',
          coin: 'BTC',
          usdc: '-2.0',
          szi: '0.1',
          fundingRate: '0.0001',
          nSamples: null,
        },
      };

      const userFundingMock = vi
        .fn()
        .mockImplementation(
          (params: { startTime: number; endTime: number }) => {
            const records = [oldRecord, recentRecord].filter(
              (r) => r.time >= params.startTime && r.time <= params.endTime,
            );
            return Promise.resolve(records);
          },
        );

      mockClientService.getInfoClient = vi.fn().mockReturnValue({
        userFunding: userFundingMock,
      });

      // Time range spans 60 days → 2 page windows of 30 days each
      const result = await provider.getFunding({
        startTime: NOW - 60 * DAY_MS,
        endTime: NOW,
      });

      expect(userFundingMock).toHaveBeenCalledTimes(2);
      expect(result).toHaveLength(2);
      // Results sorted ascending: older first, recent last
      expect(result[0].amountUsd).toBe('-1.0');
      expect(result[1].amountUsd).toBe('-2.0');
      // Most recent record is present — this would fail with the old single-call approach
      // when total records exceeded the 500-record API cap
      expect(result[1].timestamp).toBe(recentRecord.time);
    });

    it('includes records from the most recent page window when history is long', async () => {
      const NOW = 1735689600000;
      const DAY_MS = 24 * 60 * 60 * 1000;
      const recentTs = NOW - 2 * DAY_MS;

      const userFundingMock = vi
        .fn()
        .mockImplementation(
          (params: { startTime: number; endTime: number }) => {
            if (params.endTime >= recentTs && params.startTime <= recentTs) {
              return Promise.resolve([
                {
                  time: recentTs,
                  hash: '0x' + 'f'.repeat(64),
                  delta: {
                    type: 'funding',
                    coin: 'ETH',
                    usdc: '-0.5',
                    szi: '1.0',
                    fundingRate: '0.00005',
                    nSamples: null,
                  },
                },
              ]);
            }
            return Promise.resolve([]);
          },
        );

      mockClientService.getInfoClient = vi.fn().mockReturnValue({
        userFunding: userFundingMock,
      });

      // Pass explicit 365-day range to trigger multi-page behavior.
      // The default is now 30 days (1 call); callers must pass startTime to paginate further.
      const result = await provider.getFunding({
        startTime: NOW - 365 * DAY_MS,
        endTime: NOW,
      });

      // Multiple page windows must be created for a 365-day explicit range
      expect(userFundingMock.mock.calls.length).toBeGreaterThan(1);
      // The most recent record is present — proves pagination reaches the latest window
      expect(result.some((r) => r.timestamp === recentTs)).toBe(true);
    });

    it('handles null response from one page window without losing other pages', async () => {
      const NOW = 1735689600000;
      const DAY_MS = 24 * 60 * 60 * 1000;
      const validRecord = {
        time: NOW - 10 * DAY_MS,
        hash: '0x' + 'c'.repeat(64),
        delta: {
          type: 'funding',
          coin: 'BTC',
          usdc: '-3.0',
          szi: '0.2',
          fundingRate: '0.0002',
          nSamples: null,
        },
      };

      let callCount = 0;
      const userFundingMock = vi.fn().mockImplementation(() => {
        callCount += 1;
        // First call returns null, subsequent calls return data
        return Promise.resolve(callCount === 1 ? null : [validRecord]);
      });

      mockClientService.getInfoClient = vi.fn().mockReturnValue({
        userFunding: userFundingMock,
      });

      const result = await provider.getFunding({
        startTime: NOW - 60 * DAY_MS,
        endTime: NOW,
      });

      // Null page is gracefully skipped; valid records from other pages survive
      expect(result.some((r) => r.amountUsd === '-3.0')).toBe(true);
    });

    it('handles validateWithdrawal returning true', async () => {
      const params = {
        amount: '100',
        destination: '0x123' as Hex,
        assetId: 'eip155:1/native' as CaipAssetId,
      };

      const result = await provider.validateWithdrawal(params);
      expect(result.isValid).toBe(true);
    });

    it('handles clearFeeCache with specific user', () => {
      const userAddress = '0x123';
      provider.clearFeeCache(userAddress);
      // Method should complete without error
    });

    // TODO: Refactor — #isFeeCacheValid is an ES # private method, can't be accessed via type cast
    it.skip('handles isFeeCacheValid with non-existent address', async () => {
      // Access private method for edge case testing
      interface ProviderWithPrivateMethods {
        isFeeCacheValid(userAddress: string): boolean;
      }
      const testableProvider =
        provider as unknown as ProviderWithPrivateMethods;
      const result = testableProvider.isFeeCacheValid('0xnonexistent');
      expect(result).toBe(false);
    });

    it('transforms fill data with liquidation information', async () => {
      // Mock fill with liquidation data
      mockClientService.getInfoClient = vi.fn().mockReturnValue(
        createMockInfoClient({
          userFills: vi.fn().mockResolvedValue([
            {
              oid: 123,
              coin: 'BTC',
              side: 'B',
              sz: '0.1',
              px: '45000',
              fee: '4.5',
              feeToken: 'USDC',
              time: Date.now(),
              closedPnl: '-500',
              dir: 'Close Long',
              liquidation: {
                liquidatedUser: '0x123',
                markPx: '44900',
                method: 'market',
              },
            },
          ]),
        }),
      );

      const fills = await provider.getOrderFills();

      expect(fills[0].liquidation).toEqual({
        liquidatedUser: '0x123',
        markPx: '44900',
        method: 'market',
      });
    });

    it('keeps liquidation data when HyperLiquid omits the liquidated user', async () => {
      mockClientService.getInfoClient = vi.fn().mockReturnValue(
        createMockInfoClient({
          userFills: vi.fn().mockResolvedValue([
            {
              oid: 123,
              coin: 'BTC',
              side: 'B',
              sz: '0.1',
              px: '45000',
              fee: '4.5',
              feeToken: 'USDC',
              time: Date.now(),
              closedPnl: '-500',
              dir: 'Close Long',
              liquidation: {
                markPx: '44900',
                method: 'backstop',
              },
            },
          ]),
        }),
      );

      const fills = await provider.getOrderFills();

      expect(fills[0].liquidation).toStrictEqual({
        liquidatedUser: undefined,
        markPx: '44900',
        method: 'backstop',
      });
    });

    it('handles fills without liquidation data', async () => {
      mockClientService.getInfoClient = vi.fn().mockReturnValue(
        createMockInfoClient({
          userFills: vi.fn().mockResolvedValue([
            {
              oid: 124,
              coin: 'ETH',
              side: 'B',
              sz: '1.0',
              px: '3000',
              fee: '3',
              feeToken: 'USDC',
              time: Date.now(),
              closedPnl: '100',
              dir: 'Open Long',
            },
          ]),
        }),
      );

      const fills = await provider.getOrderFills();
      expect(fills[0].liquidation).toBeUndefined();
    });

    it('uses userFillsByTime when startTime is provided', async () => {
      const mockUserFillsByTime = vi.fn().mockResolvedValue([
        {
          oid: 125,
          coin: 'BTC',
          side: 'B',
          sz: '0.5',
          px: '50000',
          fee: '5',
          feeToken: 'USDC',
          time: Date.now(),
          closedPnl: '200',
          dir: 'Open Long',
        },
      ]);

      mockClientService.getInfoClient = vi.fn().mockReturnValue(
        createMockInfoClient({
          userFillsByTime: mockUserFillsByTime,
        }),
      );

      const startTime = Date.now() - 90 * 24 * 60 * 60 * 1000; // 3 months ago
      const fills = await provider.getOrderFills({ startTime });

      expect(mockUserFillsByTime).toHaveBeenCalledWith({
        user: '0x1234567890123456789012345678901234567890',
        startTime,
        endTime: undefined,
        aggregateByTime: false,
      });
      expect(fills).toHaveLength(1);
      expect(fills[0].symbol).toBe('BTC');
    });

    it('uses userFills when startTime is not provided', async () => {
      const mockUserFills = vi.fn().mockResolvedValue([
        {
          oid: 126,
          coin: 'ETH',
          side: 'A',
          sz: '2.0',
          px: '3500',
          fee: '7',
          feeToken: 'USDC',
          time: Date.now(),
          closedPnl: '150',
          dir: 'Close Short',
        },
      ]);

      mockClientService.getInfoClient = vi.fn().mockReturnValue(
        createMockInfoClient({
          userFills: mockUserFills,
        }),
      );

      const fills = await provider.getOrderFills({ aggregateByTime: true });

      expect(mockUserFills).toHaveBeenCalledWith({
        user: '0x1234567890123456789012345678901234567890',
        aggregateByTime: true,
      });
      expect(fills).toHaveLength(1);
      expect(fills[0].symbol).toBe('ETH');
    });

    it('passes endTime to userFillsByTime when provided', async () => {
      const mockUserFillsByTime = vi.fn().mockResolvedValue([]);

      mockClientService.getInfoClient = vi.fn().mockReturnValue(
        createMockInfoClient({
          userFillsByTime: mockUserFillsByTime,
        }),
      );

      const startTime = Date.now() - 30 * 24 * 60 * 60 * 1000; // 30 days ago
      const endTime = Date.now();
      await provider.getOrderFills({
        startTime,
        endTime,
        aggregateByTime: true,
      });

      expect(mockUserFillsByTime).toHaveBeenCalledWith({
        user: '0x1234567890123456789012345678901234567890',
        startTime,
        endTime,
        aggregateByTime: true,
      });
    });
  });

  describe('getOrderFills enrichment with detailedOrderType', () => {
    it('enriches fills with detailedOrderType from historical orders', async () => {
      const mockUserFills = vi.fn().mockResolvedValue([
        {
          oid: 100,
          coin: 'BTC',
          side: 'A',
          sz: '0.5',
          px: '50000',
          fee: '5',
          feeToken: 'USDC',
          time: Date.now(),
          closedPnl: '-200',
          dir: 'Close Long',
          startPosition: '0.5',
        },
        {
          oid: 101,
          coin: 'ETH',
          side: 'B',
          sz: '1.0',
          px: '3000',
          fee: '3',
          feeToken: 'USDC',
          time: Date.now(),
          closedPnl: '100',
          dir: 'Close Short',
          startPosition: '-1.0',
        },
      ]);

      const historicalOrdersData = [
        {
          order: {
            oid: 100,
            coin: 'BTC',
            side: 'A',
            sz: '0',
            origSz: '0.5',
            limitPx: '50000',
            orderType: 'Stop Market',
            reduceOnly: true,
            isTrigger: true,
          },
          status: 'filled',
          statusTimestamp: Date.now(),
        },
        {
          order: {
            oid: 101,
            coin: 'ETH',
            side: 'B',
            sz: '0',
            origSz: '1.0',
            limitPx: '3000',
            orderType: 'Take Profit Limit',
            reduceOnly: true,
            isTrigger: true,
          },
          status: 'filled',
          statusTimestamp: Date.now(),
        },
      ];
      const mockHistoricalOrders = vi
        .fn()
        .mockResolvedValue(historicalOrdersData);

      mockClientService.getInfoClient = vi.fn().mockReturnValue(
        createMockInfoClient({
          userFills: mockUserFills,
          historicalOrders: mockHistoricalOrders,
        }),
      );
      mockClientService.fetchHistoricalOrders = vi
        .fn()
        .mockResolvedValue(historicalOrdersData);

      const fills = await provider.getOrderFills();

      expect(fills).toHaveLength(2);
      expect(fills[0].detailedOrderType).toBe('Stop Market');
      expect(fills[1].detailedOrderType).toBe('Take Profit Limit');
    });

    it('gracefully handles historicalOrders failure', async () => {
      const mockUserFills = vi.fn().mockResolvedValue([
        {
          oid: 200,
          coin: 'BTC',
          side: 'B',
          sz: '0.1',
          px: '60000',
          fee: '6',
          feeToken: 'USDC',
          time: Date.now(),
          closedPnl: '0',
          dir: 'Open Long',
          startPosition: '0',
        },
      ]);

      mockClientService.getInfoClient = vi.fn().mockReturnValue(
        createMockInfoClient({
          userFills: mockUserFills,
          historicalOrders: vi.fn().mockRejectedValue(new Error('API error')),
        }),
      );
      mockClientService.fetchHistoricalOrders = vi
        .fn()
        .mockRejectedValue(new Error('API error'));

      const fills = await provider.getOrderFills();

      expect(fills).toHaveLength(1);
      expect(fills[0].detailedOrderType).toBeUndefined();
    });
  });

  describe('getOrderFills execution identifier', () => {
    /**
     * Two partial executions of ONE order. HyperLiquid does not guarantee
     * that oid + time + sz + px identifies a single execution, so these
     * agree on all four and differ only by tid. A client deduplicating on
     * that four-field tuple silently drops one real trade.
     */
    const collidingRawFills = [
      {
        oid: 777,
        coin: 'BTC',
        side: 'B',
        sz: '0.5',
        px: '50000',
        fee: '1.25',
        feeToken: 'USDC',
        time: 1699999999999,
        closedPnl: '0',
        dir: 'Open Long',
        startPosition: '0',
        tid: 111111111111111,
      },
      {
        oid: 777,
        coin: 'BTC',
        side: 'B',
        sz: '0.5',
        px: '50000',
        fee: '1.25',
        feeToken: 'USDC',
        time: 1699999999999,
        closedPnl: '0',
        dir: 'Open Long',
        startPosition: '0',
        tid: 222222222222222,
      },
    ];

    it('builds fillId from coin, time and tid for each fill', async () => {
      mockClientService.getInfoClient = vi.fn().mockReturnValue(
        createMockInfoClient({
          userFills: vi.fn().mockResolvedValue(collidingRawFills),
        }),
      );

      const fills = await provider.getOrderFills();

      expect(fills).toHaveLength(2);
      expect(fills[0].fillId).toBe('BTC:1699999999999:111111111111111');
      expect(fills[1].fillId).toBe('BTC:1699999999999:222222222222222');
    });

    it('gives distinct fillIds to two executions sharing orderId, timestamp, size and price', async () => {
      mockClientService.getInfoClient = vi.fn().mockReturnValue(
        createMockInfoClient({
          userFills: vi.fn().mockResolvedValue(collidingRawFills),
        }),
      );

      const fills = await provider.getOrderFills();

      // Premise: the four fields a content-based dedupe key would use are
      // identical, so nothing but the execution id can separate these.
      const contentKey = (fill: (typeof fills)[number]) =>
        `${fill.orderId}-${fill.timestamp}-${fill.size}-${fill.price}`;
      expect(contentKey(fills[0])).toBe(contentKey(fills[1]));

      expect(fills[0].fillId).toBeDefined();
      expect(fills[1].fillId).toBeDefined();
      expect(fills[0].fillId).not.toBe(fills[1].fillId);
    });

    it('keeps both executions when deduplicated by fillId', async () => {
      mockClientService.getInfoClient = vi.fn().mockReturnValue(
        createMockInfoClient({
          userFills: vi.fn().mockResolvedValue(collidingRawFills),
        }),
      );

      const fills = await provider.getOrderFills();

      const byFillId = new Map(fills.map((fill) => [fill.fillId, fill]));
      expect(byFillId.size).toBe(2);
    });

    it('omits fillId when the venue payload carries no tid', async () => {
      const { tid, ...withoutTid } = collidingRawFills[0];
      mockClientService.getInfoClient = vi.fn().mockReturnValue(
        createMockInfoClient({
          userFills: vi.fn().mockResolvedValue([withoutTid]),
        }),
      );

      const fills = await provider.getOrderFills();

      expect(fills).toHaveLength(1);
      expect(fills[0].fillId).toBeUndefined();
      // Never the string 'undefined': an absent id must be detectable so a
      // client can fall back to content matching instead of keying on it.
      expect(Object.hasOwn(fills[0], 'fillId')).toBe(false);
    });

    it('leaves the rest of the fill content unchanged', async () => {
      mockClientService.getInfoClient = vi.fn().mockReturnValue(
        createMockInfoClient({
          userFills: vi.fn().mockResolvedValue([collidingRawFills[0]]),
        }),
      );

      const fills = await provider.getOrderFills();

      expect(fills[0]).toMatchObject({
        orderId: '777',
        symbol: 'BTC',
        side: 'buy',
        size: '0.5',
        price: '50000',
        fee: '1.25',
        feeToken: 'USDC',
        timestamp: 1699999999999,
        pnl: '0',
        direction: 'Open Long',
        startPosition: '0',
        success: true,
      });
    });
  });

  it('rejects a failed Hyperliquid order history fetch with its cause', async () => {
    const cause = new Error('history unavailable');
    mockClientService.fetchHistoricalOrders.mockRejectedValue(cause);

    const call = provider.getOrders();
    await expect(call).rejects.toThrow(PERPS_ERROR_CODES.ORDERS_FAILED);
    await expect(call).rejects.toHaveProperty('cause', cause);
  });

  describe('getOpenOrders additional coverage', () => {
    it('rejects strict position discovery instead of hiding failed account state reads', async () => {
      mockClientService.getInfoClient = vi.fn().mockReturnValue({
        clearinghouseState: vi
          .fn()
          .mockRejectedValue(new Error('state transport down')),
        frontendOpenOrders: vi.fn().mockResolvedValue([]),
        meta: vi.fn().mockResolvedValue({ universe: [] }),
        perpDexs: vi.fn().mockResolvedValue([null]),
      });
      await expect(
        provider.getPositions({ skipCache: true, throwOnUnavailable: true }),
      ).rejects.toThrow('main: state transport down');
    });

    it('preserves the stale lifecycle error when DEX discovery crosses a disconnect', async () => {
      provider = createTestProvider({
        hip3Enabled: true,
        allowlistMarkets: ['xyz:*'],
      });
      const started = createDeferred<void>();
      const response = createDeferred<[null, { name: string }]>();
      const info = createMockInfoClient();
      info.perpDexs.mockImplementation(() => {
        started.resolve();
        return response.promise;
      });
      mockClientService.getInfoClient = vi.fn().mockReturnValue(info);

      const read = provider.getPositions({ skipCache: true });
      const rejected = expect(read).rejects.toThrow(
        PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE,
      );
      await started.promise;
      await provider.disconnect();
      response.resolve([null, { name: 'xyz' }]);
      await rejected;
      expect(info.clearinghouseState).not.toHaveBeenCalled();
    });

    it('rejects strict discovery when the transport fails instead of reporting an empty venue', async () => {
      mockClientService.getInfoClient = vi.fn().mockReturnValue({
        frontendOpenOrders: vi.fn().mockRejectedValue(new Error('API Error')),
        meta: vi.fn().mockResolvedValue({
          universe: [{ name: 'BTC', szDecimals: 3, maxLeverage: 50 }],
        }),
        perpDexs: vi.fn().mockResolvedValue([null]),
      });

      await expect(
        provider.getOpenOrders({
          skipCache: true,
          throwOnUnavailable: true,
        }),
      ).rejects.toThrow('main: API Error');
    });

    it('rejects strict discovery when only one HyperLiquid DEX is unavailable', async () => {
      const hip3Provider = createTestProvider({
        hip3Enabled: true,
        allowlistMarkets: ['xyz:*'],
        initialAssetMapping: [
          ['BTC', 0],
          ['xyz:STOCK1', 1],
        ],
      });
      mockClientService.getInfoClient = vi.fn().mockReturnValue({
        frontendOpenOrders: vi
          .fn()
          .mockImplementation(({ dex }) =>
            dex === 'xyz'
              ? Promise.reject(new Error('xyz down'))
              : Promise.resolve([]),
          ),
        meta: vi.fn().mockResolvedValue({
          universe: [{ name: 'BTC', szDecimals: 3, maxLeverage: 50 }],
        }),
        perpDexs: vi.fn().mockResolvedValue([null, { name: 'xyz' }]),
      });

      await expect(
        hip3Provider.getOpenOrders({
          skipCache: true,
          throwOnUnavailable: true,
        }),
      ).rejects.toThrow('xyz: xyz down');
    });

    it.each([
      new Error('DEX discovery offline'),
      { invalid: true },
      [null, {}],
    ])(
      'refuses an incomplete HIP-3 snapshot with a healthy main DEX (%j)',
      async (failure) => {
        const hip3Provider = createTestProvider({ hip3Enabled: true });
        const frontendOpenOrders = vi.fn().mockResolvedValue([]);
        const perpDexs =
          failure instanceof Error
            ? vi.fn().mockRejectedValue(failure)
            : vi.fn().mockResolvedValue(failure);
        mockClientService.getInfoClient = vi.fn().mockReturnValue({
          ...mockClientService.getInfoClient(),
          perpDexs,
          frontendOpenOrders,
        });

        await expect(
          hip3Provider.getOpenOrders({ throwOnUnavailable: true }),
        ).rejects.toThrow(PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE);
        expect(frontendOpenOrders).not.toHaveBeenCalled();
      },
    );

    it.each([
      { orders: { orders: [] } },
      { row: { coin: '', oid: 112, orderType: 'Limit', isTrigger: false } },
      { row: { coin: 'BTC', oid: null, orderType: 'Limit', isTrigger: false } },
      { row: { coin: 'BTC', oid: 112, isTrigger: true, reduceOnly: true } },
      {
        row: {
          coin: 'BTC',
          oid: 112,
          orderType: 'Limit',
          isTrigger: true,
          reduceOnly: true,
        },
      },
    ])('rejects malformed strict open orders (%j)', async ({ orders, row }) => {
      vi.mocked(
        mockSubscriptionService.getOrdersCacheIfInitialized,
      ).mockReturnValue([]);
      mockClientService.getInfoClient = vi.fn().mockReturnValue(
        createMockInfoClient({
          frontendOpenOrders: vi.fn().mockResolvedValue(
            orders ?? [
              {
                coin: 'BTC',
                oid: 111,
                orderType: 'Limit',
                isTrigger: false,
                reduceOnly: false,
              },
              { reduceOnly: false, ...row },
            ],
          ),
        }),
      );

      await expect(
        provider.getOpenOrders({ throwOnUnavailable: true }),
      ).rejects.toThrow(PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE);
      expect(
        mockSubscriptionService.getOrdersCacheIfInitialized,
      ).not.toHaveBeenCalled();
      expect(mockClientService.getInfoClient).toHaveBeenCalledWith({
        useHttp: true,
      });
    });

    it('rejects open orders that arrive across a provider disconnect', async () => {
      const started = createDeferred<void>();
      const response = createDeferred<FrontendOpenOrdersResponse>();
      mockClientService.getInfoClient().frontendOpenOrders = vi.fn(() => {
        started.resolve();
        return response.promise;
      });

      const read = provider.getOpenOrders({ skipCache: true });
      const rejected = expect(read).rejects.toThrow(
        PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE,
      );
      await started.promise;
      response.resolve([
        {
          coin: 'BTC',
          side: 'B',
          limitPx: '50000',
          oid: 1,
          sz: '1',
          origSz: '1',
          isPositionTpsl: false,
          orderType: 'Limit',
          timestamp: Date.now(),
          triggerCondition: '',
          isTrigger: false,
          triggerPx: '',
          children: [],
          reduceOnly: false,
          tif: 'Gtc',
          cloid: null,
        },
      ]);
      await provider.disconnect();
      await rejected;
    });

    it('only requests position protection from DEXs with an open position', async () => {
      provider = createTestProvider({
        hip3Enabled: true,
        allowlistMarkets: ['xyz:*'],
      });
      const info = createMockInfoClient();
      info.perpDexs.mockResolvedValue([null, { name: 'xyz' }]);
      const mainState = await info.clearinghouseState();
      info.clearinghouseState.mockImplementation(async ({ dex }) => ({
        ...mainState,
        assetPositions:
          dex === 'xyz' ? [] : mainState.assetPositions.slice(0, 1),
      }));
      info.frontendOpenOrders.mockImplementation(async ({ dex }) => {
        if (dex === 'xyz') {
          throw new Error('flat DEX orders unavailable');
        }
        return [];
      });
      mockClientService.getInfoClient = vi.fn().mockReturnValue(info);

      expect(await provider.getPositions({ skipCache: true })).toHaveLength(1);
      expect(info.frontendOpenOrders).toHaveBeenCalledOnce();
      expect(info.frontendOpenOrders).toHaveBeenCalledWith(
        expect.not.objectContaining({ dex: 'xyz' }),
      );
    });

    it('rejects an unavailable open order read', async () => {
      // Arrange
      mockClientService.getInfoClient = vi.fn().mockReturnValue({
        frontendOpenOrders: vi.fn().mockRejectedValue(new Error('API Error')),
        meta: vi.fn().mockResolvedValue({
          universe: [{ name: 'BTC', szDecimals: 3, maxLeverage: 50 }],
        }),
        perpDexs: vi.fn().mockResolvedValue([null]),
      });

      // Act
      await expect(provider.getOpenOrders({ skipCache: true })).rejects.toThrow(
        PERPS_ERROR_CODES.ORDERS_FAILED,
      );
    });

    it('returns cached orders when cache is initialized', async () => {
      // Arrange
      const cachedOrders = [
        {
          orderId: '101',
          symbol: 'ETH',
          side: 'buy' as const,
          orderType: 'limit' as const,
          size: '1.0',
          originalSize: '1.0',
          filledSize: '0',
          remainingSize: '1.0',
          price: '2900',
          status: 'open' as const,
          timestamp: Date.now(),
          detailedOrderType: 'Limit',
          reduceOnly: false,
          isTrigger: false,
        },
      ];
      // Use the atomic getter mock
      mockSubscriptionService.getOrdersCacheIfInitialized = vi
        .fn()
        .mockReturnValue(cachedOrders);

      // Act
      const result = await provider.getOpenOrders();

      // Assert
      expect(result).toEqual(cachedOrders);
      expect(mockClientService.getInfoClient).not.toHaveBeenCalled();
      expect(
        mockSubscriptionService.getOrdersCacheIfInitialized,
      ).toHaveBeenCalledWith(true, {
        userAddress: await mockWalletService.getUserAddressWithDefault(),
        requirePositionSizes: true,
      });
    });

    it('reads REST open orders once when the cache is unavailable', async () => {
      // Arrange - atomic getter returns null (cache not initialized or race condition)
      mockSubscriptionService.getOrdersCacheIfInitialized = vi
        .fn()
        .mockReturnValue(null);

      const mockFrontendOpenOrders = vi
        .fn()
        .mockResolvedValueOnce([
          {
            coin: 'ETH',
            side: 'B',
            limitPx: '3000',
            sz: '1.0',
            oid: 501,
            timestamp: Date.now(),
            origSz: '1.0',
            triggerCondition: '',
            isTrigger: false,
            triggerPx: '',
            children: [],
            isPositionTpsl: false,
            reduceOnly: false,
            orderType: 'Limit',
            tif: 'Gtc',
            cloid: null,
          },
        ])
        .mockRejectedValueOnce(new Error('unexpected repeat request'));

      mockClientService.getInfoClient = vi.fn().mockReturnValue({
        maxBuilderFee: vi.fn().mockResolvedValue(1),
        referral: vi.fn().mockResolvedValue({
          referrerState: { stage: 'ready', data: { code: 'MMCSI' } },
          referredBy: { code: 'MMCSI' },
        }),
        frontendOpenOrders: mockFrontendOpenOrders,
        clearinghouseState: vi.fn().mockResolvedValue({
          marginSummary: { totalMarginUsed: '0', accountValue: '1000' },
          withdrawable: '1000',
          assetPositions: [],
          crossMarginSummary: { accountValue: '1000', totalMarginUsed: '0' },
        }),
        meta: vi.fn().mockResolvedValue({
          universe: [{ name: 'ETH', szDecimals: 4, maxLeverage: 25 }],
        }),
        perpDexs: vi.fn().mockResolvedValue([null]),
      });

      // Act
      const result = await provider.getOpenOrders();

      // Assert - should fall back to REST API
      expect(mockFrontendOpenOrders).toHaveBeenCalledOnce();
      expect(result.length).toBe(1);
      expect(result[0].orderId).toBe('501');
    });

    it('returns defensive copy of cached orders (not original array)', async () => {
      // Arrange - this tests that the atomic getter returns a copy
      const cachedOrders = [
        {
          orderId: '101',
          symbol: 'ETH',
          side: 'buy' as const,
          orderType: 'limit' as const,
          size: '1.0',
          originalSize: '1.0',
          filledSize: '0',
          remainingSize: '1.0',
          price: '2900',
          status: 'open' as const,
          timestamp: Date.now(),
          detailedOrderType: 'Limit',
          reduceOnly: false,
          isTrigger: false,
        },
      ];
      // Return a new array each time (simulating the defensive copy)
      mockSubscriptionService.getOrdersCacheIfInitialized = vi
        .fn()
        .mockImplementation(() => [...cachedOrders]);

      // Act
      const result1 = await provider.getOpenOrders();
      const result2 = await provider.getOpenOrders();

      // Assert - should be equal but not the same reference
      expect(result1).toEqual(result2);
      expect(result1).not.toBe(result2); // Different array instances
    });

    it('queries only main DEX when no additional DEXs enabled', async () => {
      // Arrange
      const mockFrontendOpenOrders = vi.fn().mockResolvedValue([
        {
          coin: 'ETH',
          side: 'B',
          limitPx: '3000',
          sz: '1.0',
          oid: 301,
          timestamp: Date.now(),
          origSz: '1.0',
          triggerCondition: '',
          isTrigger: false,
          triggerPx: '',
          children: [],
          isPositionTpsl: false,
          reduceOnly: false,
          orderType: 'Limit',
          tif: 'Gtc',
          cloid: null,
        },
      ]);
      mockClientService.getInfoClient = vi.fn().mockReturnValue({
        maxBuilderFee: vi.fn().mockResolvedValue(1),
        referral: vi.fn().mockResolvedValue({
          referrerState: { stage: 'ready', data: { code: 'MMCSI' } },
          referredBy: { code: 'MMCSI' },
        }),
        frontendOpenOrders: mockFrontendOpenOrders,
        clearinghouseState: vi.fn().mockResolvedValue({
          marginSummary: { totalMarginUsed: '0', accountValue: '1000' },
          withdrawable: '1000',
          assetPositions: [],
          crossMarginSummary: { accountValue: '1000', totalMarginUsed: '0' },
        }),
        meta: vi.fn().mockResolvedValue({
          universe: [{ name: 'ETH', szDecimals: 4, maxLeverage: 25 }],
        }),
        perpDexs: vi.fn().mockResolvedValue([null]),
      });

      // Act
      const result = await provider.getOpenOrders({ skipCache: true });

      // Assert
      expect(result).toHaveLength(1);
      expect(result[0].symbol).toBe('ETH');
      // Note: frontendOpenOrders is called twice - once for getOpenOrders and once for getPositions
      expect(mockFrontendOpenOrders).toHaveBeenCalled();
    });

    it('queries multiple DEXs when HIP-3 enabled', async () => {
      // Create provider with HIP-3 enabled and allowlist including 'xyz' DEX
      const hip3Provider = createTestProvider({
        hip3Enabled: true,
        allowlistMarkets: ['xyz:*'],
        initialAssetMapping: [
          ['BTC', 0],
          ['xyz:STOCK1', 1],
        ],
      });

      // Ensure cache is disabled for this test (atomic getter returns null)
      mockSubscriptionService.getOrdersCacheIfInitialized = vi
        .fn()
        .mockReturnValue(null);

      const mockFrontendOpenOrders = vi
        .fn()
        .mockImplementation((params: { user: string; dex?: string }) => {
          if (params.dex === 'xyz') {
            return Promise.resolve([
              {
                coin: 'xyz:STOCK1',
                side: 'B',
                limitPx: '100',
                sz: '10',
                oid: 401,
                timestamp: Date.now(),
                origSz: '10',
                triggerCondition: '',
                isTrigger: false,
                triggerPx: '',
                children: [],
                isPositionTpsl: false,
                reduceOnly: false,
                orderType: 'Limit',
                tif: 'Gtc',
                cloid: null,
              },
            ]);
          }
          // Main DEX
          return Promise.resolve([
            {
              coin: 'BTC',
              side: 'A',
              limitPx: '51000',
              sz: '0.5',
              oid: 402,
              timestamp: Date.now(),
              origSz: '0.5',
              triggerCondition: '',
              isTrigger: false,
              triggerPx: '',
              children: [],
              isPositionTpsl: false,
              reduceOnly: false,
              orderType: 'Limit',
              tif: 'Gtc',
              cloid: null,
            },
          ]);
        });
      mockClientService.getInfoClient = vi.fn().mockReturnValue({
        maxBuilderFee: vi.fn().mockResolvedValue(1),
        referral: vi.fn().mockResolvedValue({
          referrerState: { stage: 'ready', data: { code: 'MMCSI' } },
          referredBy: { code: 'MMCSI' },
        }),
        frontendOpenOrders: mockFrontendOpenOrders,
        clearinghouseState: vi.fn().mockResolvedValue({
          marginSummary: { totalMarginUsed: '0', accountValue: '1000' },
          withdrawable: '1000',
          assetPositions: [],
          crossMarginSummary: { accountValue: '1000', totalMarginUsed: '0' },
        }),
        meta: vi.fn().mockResolvedValue({
          universe: [
            { name: 'BTC', szDecimals: 3, maxLeverage: 50 },
            { name: 'xyz:STOCK1', szDecimals: 2, maxLeverage: 20 },
          ],
        }),
        perpDexs: vi
          .fn()
          .mockResolvedValue([null, { name: 'xyz', url: 'https://xyz.com' }]),
      });

      // Act
      const result = await hip3Provider.getOpenOrders({ skipCache: true });

      // Assert
      expect(result).toHaveLength(2);
      // Verify both orders are present (order may vary due to Promise.all)
      const symbols = result.map((r) => r.symbol);
      expect(symbols).toContain('xyz:STOCK1');
      expect(symbols).toContain('BTC');
      // Verify both DEXs were queried
      expect(mockFrontendOpenOrders).toHaveBeenCalled();
      expect(
        mockFrontendOpenOrders.mock.calls.some((call) => call[0].dex === 'xyz'),
      ).toBe(true);
    });

    it.each([
      { malformed: false, expectedError: 'xyz: xyz dex outage' },
      {
        malformed: true,
        expectedError: 'xyz: ' + PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE,
      },
    ])(
      'retains main-DEX orders on partial strict discovery (malformed=$malformed)',
      async ({ malformed, expectedError }) => {
        const hip3Provider = createTestProvider({
          hip3Enabled: true,
          allowlistMarkets: ['xyz:*'],
          initialAssetMapping: [
            ['BTC', 0],
            ['xyz:STOCK1', 1],
          ],
        });

        mockSubscriptionService.getOrdersCacheIfInitialized = vi
          .fn()
          .mockReturnValue(null);

        const mockFrontendOpenOrders = vi
          .fn()
          .mockImplementation((params: { user: string; dex?: string }) => {
            if (params.dex === 'xyz') {
              return malformed
                ? Promise.resolve([{ coin: '', oid: 999 }])
                : Promise.reject(new Error('xyz dex outage'));
            }
            // Main DEX stays healthy
            return Promise.resolve([
              {
                coin: 'BTC',
                side: 'A',
                limitPx: '51000',
                sz: '0.5',
                oid: 402,
                timestamp: Date.now(),
                origSz: '0.5',
                triggerCondition: '',
                isTrigger: false,
                triggerPx: '',
                children: [],
                isPositionTpsl: false,
                reduceOnly: false,
                orderType: 'Limit',
                tif: 'Gtc',
                cloid: null,
              },
            ]);
          });
        mockClientService.getInfoClient = vi.fn().mockReturnValue({
          maxBuilderFee: vi.fn().mockResolvedValue(1),
          referral: vi.fn().mockResolvedValue({
            referrerState: { stage: 'ready', data: { code: 'MMCSI' } },
            referredBy: { code: 'MMCSI' },
          }),
          frontendOpenOrders: mockFrontendOpenOrders,
          clearinghouseState: vi.fn().mockResolvedValue({
            marginSummary: { totalMarginUsed: '0', accountValue: '1000' },
            withdrawable: '1000',
            assetPositions: [],
            crossMarginSummary: { accountValue: '1000', totalMarginUsed: '0' },
          }),
          meta: vi.fn().mockResolvedValue({
            universe: [
              { name: 'BTC', szDecimals: 3, maxLeverage: 50 },
              { name: 'xyz:STOCK1', szDecimals: 2, maxLeverage: 20 },
            ],
          }),
          perpDexs: vi
            .fn()
            .mockResolvedValue([null, { name: 'xyz', url: 'https://xyz.com' }]),
        });

        const read = hip3Provider.getOpenOrders({
          skipCache: true,
          throwOnUnavailable: true,
        });

        await expect(read).rejects.toBeInstanceOf(OrderDiscoveryError);
        await expect(read).rejects.toMatchObject({
          orders: [expect.objectContaining({ orderId: '402', symbol: 'BTC' })],
          failures: [
            expect.objectContaining({
              providerId: 'hyperliquid',
              error: expect.stringContaining(expectedError),
            }),
          ],
        });
      },
    );

    it('retains discovered orders when whole-position sizing fails', async () => {
      const order: FrontendOpenOrdersResponse[number] = {
        coin: 'BTC',
        side: 'B',
        limitPx: '0',
        sz: '0',
        oid: 403,
        timestamp: Date.now(),
        origSz: '0',
        triggerCondition: 'Price above 60000',
        isTrigger: true,
        triggerPx: '60000',
        children: [],
        isPositionTpsl: true,
        reduceOnly: true,
        orderType: 'Take Profit Market',
        tif: null,
        cloid: null,
      };
      const infoClient = createMockInfoClient();
      vi.spyOn(infoClient, 'clearinghouseState').mockRejectedValue(
        new Error('position read failed'),
      );
      vi.spyOn(infoClient, 'frontendOpenOrders').mockResolvedValue([
        order,
        {
          ...order,
          oid: 404,
          sz: '0.5',
          origSz: '0.5',
          orderType: 'Limit',
          isTrigger: false,
          isPositionTpsl: false,
        },
      ]);
      mockClientService.getInfoClient = vi.fn().mockReturnValue(infoClient);

      const read = provider.getOpenOrders({
        skipCache: true,
        throwOnUnavailable: true,
      });

      await expect(read).resolves.toStrictEqual([
        expect.objectContaining({ orderId: '403', symbol: 'BTC', size: '0' }),
        expect.objectContaining({ orderId: '404', symbol: 'BTC', size: '0.5' }),
      ]);
      await expect(provider.getOpenOrders({ skipCache: true })).rejects.toThrow(
        PERPS_ERROR_CODES.ORDERS_FAILED,
      );
    });

    it('resolves a whole-position TP/SL size from positions under partial strict discovery', async () => {
      const hip3Provider = createTestProvider({
        hip3Enabled: true,
        allowlistMarkets: ['xyz:*'],
        initialAssetMapping: [
          ['BTC', 0],
          ['xyz:STOCK1', 1],
        ],
      });
      mockSubscriptionService.getOrdersCacheIfInitialized = vi
        .fn()
        .mockReturnValue(null);
      // HyperLiquid encodes "the whole position" as size 0 on a
      // position-bound TP/SL; the position supplies the real size.
      const { assetPositions, ...state } =
        await createMockInfoClient().clearinghouseState();
      const mainPosition = assetPositions[0];
      const clearinghouseState = vi.fn().mockImplementation(({ dex }) => {
        if (dex === 'xyz') {
          return Promise.reject(new Error('unrelated position read failed'));
        }
        return Promise.resolve({
          ...state,
          assetPositions: [
            {
              ...mainPosition,
              position: { ...mainPosition.position, szi: '-0.75' },
            },
          ],
        });
      });
      mockClientService.getInfoClient = vi.fn().mockReturnValue({
        clearinghouseState,
        frontendOpenOrders: vi
          .fn()
          .mockImplementation((params: { user: string; dex?: string }) =>
            params.dex === 'xyz'
              ? Promise.reject(new Error('xyz dex outage'))
              : Promise.resolve([
                  {
                    coin: 'BTC',
                    side: 'B',
                    limitPx: '0',
                    sz: '0',
                    oid: 403,
                    timestamp: Date.now(),
                    origSz: '0',
                    triggerCondition: 'Price above 60000',
                    isTrigger: true,
                    triggerPx: '60000',
                    children: [],
                    isPositionTpsl: true,
                    reduceOnly: true,
                    orderType: 'Take Profit Market',
                    tif: null,
                    cloid: null,
                  },
                ]),
          ),
        perpDexs: vi
          .fn()
          .mockResolvedValue([null, { name: 'xyz', url: 'https://xyz.com' }]),
      });

      mockSubscriptionService.getFreshPositionsForAllDexs.mockReturnValue([]);
      const read = hip3Provider.getOpenOrders({ throwOnUnavailable: true });

      await expect(read).rejects.toMatchObject({
        orders: [
          expect.objectContaining({
            orderId: '403',
            size: '0.75',
            originalSize: '0.75',
          }),
        ],
      });
      expect(clearinghouseState).toHaveBeenCalledOnce();
    });
  });

  describe('getUserHistory', () => {
    it('returns user history items successfully', async () => {
      // Arrange
      const mockLedgerUpdates = [
        {
          delta: { type: 'deposit', usdc: '100' },
          time: Date.now(),
          hash: '0x123',
        },
        {
          delta: { type: 'withdraw', usdc: '50' },
          time: Date.now() - 3600000,
          hash: '0x456',
        },
      ];
      mockClientService.getInfoClient = vi.fn().mockReturnValue(
        createMockInfoClient({
          userNonFundingLedgerUpdates: vi
            .fn()
            .mockResolvedValue(mockLedgerUpdates),
        }),
      );

      // Act
      const result = await provider.getUserHistory();

      // Assert
      expect(Array.isArray(result)).toBe(true);
      expect(result.length).toBeGreaterThan(0);
      expect(mockClientService.getInfoClient).toHaveBeenCalled();
    });

    it('returns empty array on API error', async () => {
      // Arrange
      mockClientService.getInfoClient = vi.fn().mockReturnValue(
        createMockInfoClient({
          userNonFundingLedgerUpdates: vi
            .fn()
            .mockRejectedValue(new Error('API Error')),
        }),
      );

      // Act
      const result = await provider.getUserHistory();

      // Assert
      expect(result).toEqual([]);
    });

    it('handles custom time range parameters', async () => {
      // Arrange
      const startTime = Date.now() - 86400000; // 24h ago
      const endTime = Date.now();
      const mockInfoClient = createMockInfoClient();

      mockClientService.getInfoClient = vi.fn().mockReturnValue(mockInfoClient);

      // Act
      await provider.getUserHistory({ startTime, endTime });

      // Assert
      expect(mockInfoClient.userNonFundingLedgerUpdates).toHaveBeenCalledWith(
        expect.objectContaining({
          startTime,
          endTime,
        }),
      );
    });

    it('uses default account when no accountId provided', async () => {
      // Arrange
      const mockInfoClient = createMockInfoClient();
      mockClientService.getInfoClient = vi.fn().mockReturnValue(mockInfoClient);

      // Act
      await provider.getUserHistory();

      // Assert
      expect(mockWalletService.getUserAddressWithDefault).toHaveBeenCalledWith(
        undefined,
      );
      expect(mockInfoClient.userNonFundingLedgerUpdates).toHaveBeenCalled();
    });
  });

  describe('getHistoricalPortfolio', () => {
    it('returns historical portfolio value from 24h ago', async () => {
      // Arrange
      const yesterday = Date.now() - 86400000;
      mockClientService.getInfoClient = vi.fn().mockReturnValue(
        createMockInfoClient({
          portfolio: vi.fn().mockResolvedValue([
            null,
            [
              null,
              {
                accountValueHistory: [
                  [yesterday, '10000'],
                  [yesterday - 86400000, '9500'],
                ],
              },
            ],
          ]),
        }),
      );

      // Act
      const result = await provider.getHistoricalPortfolio();

      // Assert
      expect(result.accountValue1dAgo).toBeDefined();
      expect(result.timestamp).toBeDefined();
    });

    it('finds closest entry before target timestamp', async () => {
      // Arrange
      const now = Date.now();
      const closestTime = now - 87000000; // Slightly older than 24h

      mockClientService.getInfoClient = vi.fn().mockReturnValue(
        createMockInfoClient({
          portfolio: vi.fn().mockResolvedValue([
            null,
            [
              null,
              {
                accountValueHistory: [
                  [closestTime, '10000'], // This should be selected
                  [now - 172800000, '9500'], // Too old
                ],
              },
            ],
          ]),
        }),
      );

      // Act
      const result = await provider.getHistoricalPortfolio();

      // Assert
      expect(result.accountValue1dAgo).toBe('10000');
      expect(result.timestamp).toBe(closestTime);
    });

    it('returns fallback when no historical data exists', async () => {
      // Arrange
      mockClientService.getInfoClient = vi.fn().mockReturnValue(
        createMockInfoClient({
          portfolio: vi.fn().mockResolvedValue([
            null,
            [
              null,
              {
                accountValueHistory: [],
              },
            ],
          ]),
        }),
      );

      // Act
      const result = await provider.getHistoricalPortfolio();

      // Assert
      expect(result.accountValue1dAgo).toBe('0');
      expect(result.timestamp).toBe(0);
    });

    it('handles empty portfolio data gracefully', async () => {
      // Arrange
      mockClientService.getInfoClient = vi.fn().mockReturnValue(
        createMockInfoClient({
          portfolio: vi.fn().mockResolvedValue(null),
        }),
      );

      // Act
      const result = await provider.getHistoricalPortfolio();

      // Assert
      expect(result.accountValue1dAgo).toBe('0');
      expect(result.timestamp).toBe(0);
    });

    it('returns zero values on error', async () => {
      // Arrange
      mockClientService.getInfoClient = vi.fn().mockReturnValue(
        createMockInfoClient({
          portfolio: vi
            .fn()
            .mockRejectedValue(new Error('Portfolio API error')),
        }),
      );

      // Act
      const result = await provider.getHistoricalPortfolio();

      // Assert
      expect(result.accountValue1dAgo).toBe('0');
      expect(result.timestamp).toBe(0);
    });
  });

  describe('getAvailableHip3Dexs', () => {
    it('returns HIP-3 DEX names when equity enabled', async () => {
      // Arrange - use existing provider with updated mock
      const mockInfoClientWithDexs = createMockInfoClient({
        perpDexs: vi
          .fn()
          .mockResolvedValue([
            null,
            { name: 'dex1', url: 'https://dex1.com' },
            { name: 'dex2', url: 'https://dex2.com' },
          ]),
      });

      mockClientService.getInfoClient = vi
        .fn()
        .mockReturnValue(mockInfoClientWithDexs);

      // Create a provider instance with equity enabled for this specific test
      const testProvider = createTestProvider({ hip3Enabled: true });

      // DEX discovery cache starts with null state on a fresh provider — no reset needed

      // Act
      const result = await testProvider.getAvailableHip3Dexs();

      // Assert
      expect(Array.isArray(result)).toBe(true);
      expect(mockInfoClientWithDexs.perpDexs).toHaveBeenCalled();
    });

    it('returns empty array when equity disabled', async () => {
      // Arrange
      const disabledProvider = createTestProvider({
        hip3Enabled: false,
      });

      // Act
      const result = await disabledProvider.getAvailableHip3Dexs();

      // Assert
      expect(result).toEqual([]);
    });

    it('returns empty array when perpDexs returns invalid data', async () => {
      // Arrange
      const hip3Provider = createTestProvider({ hip3Enabled: true });
      mockClientService.getInfoClient = vi.fn().mockReturnValue(
        createMockInfoClient({
          perpDexs: vi.fn().mockResolvedValue(null),
        }),
      );

      // Act
      const result = await hip3Provider.getAvailableHip3Dexs();

      // Assert
      expect(result).toEqual([]);
    });
  });

  describe('transferBetweenDexs', () => {
    beforeEach(() => {
      // Add spotMeta to mock for getUsdcTokenId
      mockClientService.getInfoClient = vi.fn().mockReturnValue(
        createMockInfoClient({
          spotMeta: vi.fn().mockResolvedValue({
            tokens: [{ name: 'USDC', tokenId: '0xabc123', index: 0 }],
            universe: [],
          }),
        }),
      );
    });

    it('transfers USDC between DEXs successfully', async () => {
      // Arrange
      const transferParams = {
        sourceDex: 'dex1',
        destinationDex: 'dex2',
        amount: '100',
      };

      // Act
      const result = await provider.transferBetweenDexs(transferParams);

      // Assert
      expect(result.success).toBe(true);
      expect(
        mockClientService.getExchangeClient().sendAsset,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          sourceDex: 'dex1',
          destinationDex: 'dex2',
          amount: '100',
          token: expect.any(String),
        }),
      );
    });

    it('rejects transfer with zero amount', async () => {
      // Arrange
      const transferParams = {
        sourceDex: 'dex1',
        destinationDex: 'dex2',
        amount: '0',
      };

      // Act
      const result = await provider.transferBetweenDexs(transferParams);

      // Assert
      expect(result).toMatchObject({
        success: false,
        error: PERPS_ERROR_CODES.UNKNOWN_ERROR,
        errorCode: PERPS_ERROR_CODES.UNKNOWN_ERROR,
        errorDetails: {
          code: PERPS_ERROR_CODES.UNKNOWN_ERROR,
          provider: 'hyperliquid',
        },
      });
      expect(result.error).not.toContain('must be greater than 0');
    });

    it('rejects transfer when source equals destination', async () => {
      // Arrange
      const transferParams = {
        sourceDex: 'dex1',
        destinationDex: 'dex1',
        amount: '100',
      };

      // Act
      const result = await provider.transferBetweenDexs(transferParams);

      // Assert
      expect(result).toMatchObject({
        success: false,
        error: PERPS_ERROR_CODES.UNKNOWN_ERROR,
        errorCode: PERPS_ERROR_CODES.UNKNOWN_ERROR,
      });
      expect(result.error).not.toContain('must be different');
    });

    it('handles sendAsset failure gracefully', async () => {
      // Arrange
      mockClientService.getExchangeClient = vi.fn().mockReturnValue(
        createMockExchangeClient({
          sendAsset: vi.fn().mockResolvedValue({
            status: 'error',
            message: 'Insufficient balance',
          }),
        }),
      );
      const transferParams = {
        sourceDex: 'dex1',
        destinationDex: 'dex2',
        amount: '100',
      };

      // Act
      const result = await provider.transferBetweenDexs(transferParams);

      // Assert
      expect(result.success).toBe(false);
      expect(result.error).toBeDefined();
    });

    it('calls getUsdcTokenId to get correct token', async () => {
      // Arrange
      const mockSpotMeta = vi.fn().mockResolvedValue({
        tokens: [{ name: 'USDC', tokenId: '0xspecific', index: 0 }],
        universe: [],
      });
      mockClientService.getInfoClient = vi
        .fn()
        .mockReturnValue(createMockInfoClient({ spotMeta: mockSpotMeta }));
      const transferParams = {
        sourceDex: '',
        destinationDex: 'dex1',
        amount: '100',
      };

      // Act
      await provider.transferBetweenDexs(transferParams);

      // Assert
      expect(mockSpotMeta).toHaveBeenCalled();
      expect(
        mockClientService.getExchangeClient().sendAsset,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          token: 'USDC:0xspecific',
        }),
      );
    });
  });
});
