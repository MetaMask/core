/* eslint-disable */
// The provider checks cancel errors against the SDK's error class.
vi.mock('@nktkas/hyperliquid', () => ({
  HyperliquidError: class MockHyperliquidError extends Error {},
}));

import type { Hex } from '@metamask/byte-utils';
import type { CaipAssetId } from '@metamask/utils';
import { HyperliquidError } from '@nktkas/hyperliquid';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock, Mocked, MockedClass, MockedFunction } from 'vitest';

import { CandlePeriod } from '../../../src/constants/chartConfig.js';
import {
  BUILDER_FEE_CONFIG,
  REFERRAL_CONFIG,
} from '../../../src/constants/hyperLiquidConfig.js';
import { PERPS_TRANSACTIONS_HISTORY_CONSTANTS } from '../../../src/constants/transactionsHistoryConfig.js';
import { PERPS_ERROR_CODES } from '../../../src/perpsErrorCodes.js';
import type { PerpsErrorCode } from '../../../src/perpsErrorCodes.js';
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
  Position,
} from '../../../src/types/index.js';
import { getProviderErrorCause } from '../../../src/utils/errorContext.js';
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
  hasFeeReductionAppliedFlag,
  isSubscriptionProgramCloid,
} from '../../../src/utils/subscriptionFeeWaiver.js';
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

vi.mock(
  import('../../../src/utils/hyperLiquidValidation'),
  async (importOriginal) => ({
    ...(await importOriginal()),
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
  }),
);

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
  // editOrder verifies the resting order's placement type before modifying it,
  // so the account lists the plain limit order the edit tests target.
  frontendOpenOrders: vi.fn().mockResolvedValue([
    {
      coin: 'BTC',
      side: 'B',
      limitPx: '50000',
      sz: '0.1',
      origSz: '0.1',
      oid: 123,
      timestamp: 1_700_000_000_000,
      isTrigger: false,
      triggerCondition: 'N/A',
      triggerPx: '0',
      children: [],
      isPositionTpsl: false,
      reduceOnly: false,
      orderType: 'Limit',
    },
  ]),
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
      getFreshPositionsForAllDexs: vi.fn().mockReturnValue(null),
      // Production starts with no aggregate. Use null here so tests that do not
      // opt into a cache fixture keep the real cold-start REST path.
      getCachedPositions: vi.fn().mockReturnValue(null),
      // Per-DEX position slices. Default to "nothing published", so a test that
      // does not opt in keeps the aggregate behaviour it was written against.
      getCachedPositionsForDex: vi.fn().mockReturnValue(null),
      getCachedOpenOrdersForDex: vi.fn().mockReturnValue(null),
      getCachedActiveTwapOrders: vi.fn().mockReturnValue(null),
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
  describe('Trading Operations', () => {
    it('brings the SDK clients up before reading asset metadata', async () => {
      // Reproduces the cold-start / post-disconnect failure: placeOrder resolves
      // asset info (an InfoClient read) before it ensures trading readiness, so
      // an order taken while the clients are still down used to fail with
      // CLIENT_NOT_INITIALIZED instead of waiting for them.
      let clientsUp = false;
      const infoClient = mockClientService.getInfoClient();
      mockClientService.initialize.mockImplementation(async () => {
        clientsUp = true;
      });
      mockClientService.getInfoClient.mockImplementation(() => {
        if (!clientsUp) {
          throw new Error(PERPS_ERROR_CODES.CLIENT_NOT_INITIALIZED);
        }
        return infoClient;
      });

      const orderParams: OrderParams = {
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        orderType: 'market',
        currentPrice: 50000,
      };

      const result = await provider.placeOrder(orderParams);

      expect(result.success).toBe(true);
      expect(mockClientService.initialize).toHaveBeenCalled();
    });

    it('places a market order successfully', async () => {
      const orderParams: OrderParams = {
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        orderType: 'market',
        currentPrice: 50000,
      };

      const result = await provider.placeOrder(orderParams);

      expect(result.success).toBe(true);
      expect(result.orderId).toBe('123');

      // Verify market orders use FrontendMarket (HyperLiquid standard for market execution)
      expect(mockClientService.getExchangeClient().order).toHaveBeenCalledWith(
        expect.objectContaining({
          orders: [
            expect.objectContaining({
              t: { limit: { tif: 'FrontendMarket' } },
            }),
          ],
        }),
      );

      // The result echoes back the final normalized size that was submitted to
      // the exchange (the main order's `s`), so callers can classify partial
      // fills against the real submitted size rather than the pre-normalization
      // request.
      const orderCall = (mockClientService.getExchangeClient().order as Mock)
        .mock.calls[0][0];
      expect(result.submittedSize).toBe(orderCall.orders[0].s);
    });

    it('places a limit order successfully', async () => {
      const orderParams: OrderParams = {
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        price: '51000',
        orderType: 'limit',
      };

      const result = await provider.placeOrder(orderParams);

      expect(result.success).toBe(true);

      // Verify limit orders use Gtc (standard limit order behavior)
      expect(mockClientService.getExchangeClient().order).toHaveBeenCalledWith(
        expect.objectContaining({
          orders: [
            expect.objectContaining({
              t: { limit: { tif: 'Gtc' } },
            }),
          ],
        }),
      );
    });

    it('hands a resting limit order ACK to the open-orders cache with pre-await context', async () => {
      const ackContext = { binding: {}, dexBinding: {}, epoch: 7 };
      mockSubscriptionService.captureOrderAckContext.mockReturnValue(
        ackContext,
      );

      const result = await provider.placeOrder({
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        price: '51000',
        orderType: 'limit',
      });

      expect(result.success).toBe(true);
      const orderMock = mockClientService.getExchangeClient().order as Mock;
      const submitted = orderMock.mock.calls[0][0].orders[0];
      expect(
        mockSubscriptionService.captureOrderAckContext,
      ).toHaveBeenCalledWith('BTC');
      expect(
        mockSubscriptionService.captureOrderAckContext.mock
          .invocationCallOrder[0],
      ).toBeLessThan(orderMock.mock.invocationCallOrder[0]);
      expect(
        mockSubscriptionService.reconcileRestingOrderAck,
      ).toHaveBeenCalledWith(
        '0x1234567890123456789012345678901234567890',
        {
          coin: 'BTC',
          side: 'B',
          limitPx: String(submitted.p),
          sz: String(submitted.s),
          oid: 123,
          timestamp: expect.any(Number),
          origSz: String(submitted.s),
          triggerCondition: 'N/A',
          isTrigger: false,
          triggerPx: '',
          children: [],
          isPositionTpsl: false,
          reduceOnly: false,
          orderType: 'Limit',
          tif: 'Gtc',
          cloid: null,
        },
        ackContext,
      );
    });

    it('publishes a provisional plain limit ACK to subscribers with no triggerPrice', async () => {
      const actualSubModule = await vi.importActual<
        typeof import('../../../src/services/HyperLiquidSubscriptionService.js')
      >('../../../src/services/HyperLiquidSubscriptionService.js');

      const userAddress = '0x1234567890123456789012345678901234567890' as Hex;
      let openOrdersListener:
        | ((data: { dex: string; user: string; orders: unknown[] }) => void)
        | undefined;
      const makeSub = () => ({
        unsubscribe: vi.fn().mockResolvedValue(undefined),
      });
      const subClient = {
        webData3: vi.fn().mockResolvedValue(makeSub()),
        clearinghouseState: vi.fn().mockResolvedValue(makeSub()),
        openOrders: vi.fn().mockImplementation(async (_params, listener) => {
          openOrdersListener = listener;
          return makeSub();
        }),
        orderUpdates: vi.fn().mockResolvedValue(makeSub()),
        spotState: vi.fn().mockResolvedValue(makeSub()),
      };
      const realSubscriptionService =
        new actualSubModule.HyperLiquidSubscriptionService(
          {
            ensureSubscriptionClient: vi.fn().mockResolvedValue(undefined),
            ensureTransportReady: vi.fn().mockResolvedValue(undefined),
            getSubscriptionClient: vi.fn(() => subClient),
            getInfoClient: vi.fn().mockReturnValue({
              clearinghouseState: vi.fn(),
              openOrders: vi.fn(),
            }),
            getConnectionEpoch: vi.fn(() => 1),
            getIsTestnet: vi.fn().mockReturnValue(false),
            getWebSocketTransport: vi.fn().mockReturnValue(null),
          } as any,
          {
            createWalletAdapter: vi.fn().mockReturnValue({}),
            getUserAddressWithDefault: vi.fn().mockReturnValue(userAddress),
            getAccountStreamAddress: vi.fn().mockReturnValue(userAddress),
          } as any,
          mockPlatformDependencies,
          false,
        );
      await realSubscriptionService.updateFeatureFlags(false, [], [], []);

      const publishedOrders: Order[][] = [];
      const unsubscribe = realSubscriptionService.subscribeToOrders({
        callback: (orders) => publishedOrders.push(orders),
      });
      await Promise.resolve();
      await Promise.resolve();
      openOrdersListener?.({ dex: '', user: userAddress, orders: [] });

      MockedHyperLiquidSubscriptionService.mockImplementationOnce(function () {
        return realSubscriptionService as any;
      });
      const providerWithRealSub = createTestProvider({
        initialAssetMapping: [
          ['BTC', 0],
          ['ETH', 1],
        ],
      });

      const result = await providerWithRealSub.placeOrder({
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        price: '51000',
        orderType: 'limit',
      });

      expect(result).toMatchObject({ success: true, orderId: '123' });
      const latest = publishedOrders.at(-1);
      expect(latest).toHaveLength(1);
      expect(latest?.[0]).toMatchObject({
        orderId: '123',
        symbol: 'BTC',
        orderType: 'limit',
        isTrigger: false,
      });
      expect(latest?.[0]?.triggerPrice).toBeUndefined();
      expect('triggerPrice' in (latest?.[0] ?? {})).toBe(false);

      unsubscribe();
      realSubscriptionService.clearAll();
    });

    it('keeps margin mode lock resolved via venue after a filled orderUpdates removes the last resting order while clearinghouseState is held', async () => {
      const actualSubModule = await vi.importActual<
        typeof import('../../../src/services/HyperLiquidSubscriptionService.js')
      >('../../../src/services/HyperLiquidSubscriptionService.js');

      const userAddress = '0x1234567890123456789012345678901234567890' as Hex;
      let openOrdersListener:
        | ((data: { dex: string; user: string; orders: unknown[] }) => void)
        | undefined;
      let clearinghouseListener:
        | ((data: {
            dex: string;
            user: string;
            clearinghouseState: unknown;
          }) => void)
        | undefined;
      let orderUpdatesListener: ((data: unknown[]) => void) | undefined;
      const makeSub = () => ({
        unsubscribe: vi.fn().mockResolvedValue(undefined),
      });
      const subClient = {
        webData3: vi.fn().mockResolvedValue(makeSub()),
        clearinghouseState: vi
          .fn()
          .mockImplementation(async (_params, listener) => {
            clearinghouseListener = listener;
            return makeSub();
          }),
        openOrders: vi.fn().mockImplementation(async (_params, listener) => {
          openOrdersListener = listener;
          return makeSub();
        }),
        orderUpdates: vi.fn().mockImplementation(async (_params, listener) => {
          orderUpdatesListener = listener;
          return makeSub();
        }),
        spotState: vi.fn().mockResolvedValue(makeSub()),
      };
      const realSubscriptionService =
        new actualSubModule.HyperLiquidSubscriptionService(
          {
            ensureSubscriptionClient: vi.fn().mockResolvedValue(undefined),
            ensureTransportReady: vi.fn().mockResolvedValue(undefined),
            getSubscriptionClient: vi.fn(() => subClient),
            getInfoClient: vi.fn().mockReturnValue({
              clearinghouseState: vi.fn(),
              openOrders: vi.fn(),
            }),
            getConnectionEpoch: vi.fn(() => 1),
            getIsTestnet: vi.fn().mockReturnValue(false),
            getWebSocketTransport: vi.fn().mockReturnValue(null),
          } as any,
          {
            createWalletAdapter: vi.fn().mockReturnValue({}),
            getUserAddressWithDefault: vi.fn().mockReturnValue(userAddress),
            getAccountStreamAddress: vi.fn().mockReturnValue(userAddress),
          } as any,
          mockPlatformDependencies,
          false,
        );
      await realSubscriptionService.updateFeatureFlags(false, [], [], []);

      const unsubOrders = realSubscriptionService.subscribeToOrders({
        callback: vi.fn(),
      });
      const unsubPositions = realSubscriptionService.subscribeToPositions({
        callback: vi.fn(),
      });
      await Promise.resolve();
      await Promise.resolve();

      const flatSummary = {
        accountValue: '10000',
        totalNtlPos: '0',
        totalRawUsd: '10000',
        totalMarginUsed: '0',
      };
      const filledPositionState = {
        marginSummary: {
          accountValue: '10000',
          totalNtlPos: '5000',
          totalRawUsd: '10000',
          totalMarginUsed: '1000',
        },
        crossMarginSummary: flatSummary,
        crossMaintenanceMarginUsed: '0',
        withdrawable: '9000',
        assetPositions: [
          {
            type: 'oneWay',
            position: {
              coin: 'BTC',
              szi: '0.1',
              leverage: { type: 'isolated', value: 5, rawUsd: '-4000' },
              entryPx: '50000',
              positionValue: '5000',
              unrealizedPnl: '0',
              returnOnEquity: '0',
              liquidationPx: '41000',
              marginUsed: '1000',
              maxLeverage: 50,
              cumFunding: { allTime: '0', sinceOpen: '0', sinceChange: '0' },
            },
          },
        ],
        time: 100,
      };
      const restingOrder = {
        coin: 'BTC',
        side: 'B',
        limitPx: '50000',
        sz: '0.1',
        oid: 777,
        timestamp: 1,
        origSz: '0.1',
        triggerCondition: 'N/A',
        isTrigger: false,
        triggerPx: '',
        children: [],
        isPositionTpsl: false,
        reduceOnly: false,
        orderType: 'Limit',
        tif: 'Gtc',
        cloid: null,
      };

      // Initial state: flat position stream + 1 resting BTC order.
      clearinghouseListener?.({
        dex: '',
        user: userAddress,
        clearinghouseState: {
          marginSummary: flatSummary,
          crossMarginSummary: flatSummary,
          crossMaintenanceMarginUsed: '0',
          withdrawable: '10000',
          assetPositions: [],
          time: 1,
        },
      });
      openOrdersListener?.({
        dex: '',
        user: userAddress,
        orders: [restingOrder],
      });

      const venueClearinghouseState = vi
        .fn()
        .mockResolvedValue(filledPositionState);
      const infoClient = {
        ...mockClientService.getInfoClient(),
        clearinghouseState: venueClearinghouseState,
        frontendOpenOrders: vi.fn().mockResolvedValue([]),
        twapHistory: vi.fn().mockResolvedValue([]),
        activeAssetData: vi.fn().mockResolvedValue({
          leverage: { type: 'isolated', value: 5 },
        }),
      };
      mockClientService.getInfoClient = vi.fn().mockReturnValue(infoClient);
      const exchangeClient = createMockExchangeClient();
      mockClientService.getExchangeClient = vi
        .fn()
        .mockReturnValue(exchangeClient);

      MockedHyperLiquidSubscriptionService.mockImplementationOnce(function () {
        return realSubscriptionService as any;
      });
      const providerWithRealSub = createTestProvider({
        initialAssetMapping: [
          ['BTC', 0],
          ['ETH', 1],
        ],
      });

      // Resting order fills via orderUpdates while the catch-up clearinghouseState
      // WS frame is still held.
      orderUpdatesListener?.([
        {
          order: {
            coin: 'BTC',
            side: 'B',
            limitPx: '50000',
            sz: '0.1',
            oid: 777,
            timestamp: 1,
            origSz: '0.1',
          },
          status: 'filled',
          statusTimestamp: 100,
        },
      ]);

      expect(
        realSubscriptionService.getCachedOpenOrdersForDex('', userAddress),
      ).toStrictEqual([]);
      expect(
        realSubscriptionService.getCachedPositionsForDex('', userAddress),
      ).toBeNull();

      // Reading the margin-mode lock must not return unlocked; it falls back to
      // live venue positions and sees the newly opened isolated position.
      const lock = await providerWithRealSub.getMarginModeLock({
        symbol: 'BTC',
      });
      expect(lock).toStrictEqual({
        status: 'locked',
        providerId: 'hyperliquid',
        marginMode: 'isolated',
        reason: 'position',
      });
      expect(venueClearinghouseState).toHaveBeenCalledTimes(1);

      // Submitting a conflicting cross margin-mode order while clearinghouseState
      // is still held must be rejected before updateLeverage or order dispatch.
      const conflictingResult = await providerWithRealSub.placeOrder({
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        price: '51000',
        orderType: 'limit',
        marginMode: 'cross',
        leverage: 5,
      });
      expect(conflictingResult.success).toBe(false);
      expect(conflictingResult.error).toBe(
        PERPS_ERROR_CODES.ORDER_MARGIN_MODE_POSITION_OPEN,
      );
      expect(exchangeClient.updateLeverage).not.toHaveBeenCalled();
      expect(exchangeClient.order).not.toHaveBeenCalled();

      // A throttled pre-fill clearinghouseState frame (time: 50 < fill statusTimestamp: 100)
      // must NOT clear the pending fill guard or unlock the margin mode.
      const callsBeforePreFillFrame = venueClearinghouseState.mock.calls.length;
      clearinghouseListener?.({
        dex: '',
        user: userAddress,
        clearinghouseState: {
          marginSummary: flatSummary,
          crossMarginSummary: flatSummary,
          crossMaintenanceMarginUsed: '0',
          withdrawable: '10000',
          assetPositions: [],
          time: 50,
        },
      });
      expect(
        realSubscriptionService.getCachedPositionsForDex('', userAddress),
      ).toBeNull();
      const lockAfterPreFillFrame = await providerWithRealSub.getMarginModeLock(
        {
          symbol: 'BTC',
        },
      );
      expect(lockAfterPreFillFrame).toStrictEqual({
        status: 'locked',
        providerId: 'hyperliquid',
        marginMode: 'isolated',
        reason: 'position',
      });
      expect(venueClearinghouseState).toHaveBeenCalledTimes(
        callsBeforePreFillFrame + 1,
      );

      // Once the post-fill catch-up clearinghouseState WS frame arrives (time >= 100),
      // lock reads use the refreshed live stream cache without another venue HTTP call.
      const callsBeforeCatchUp = venueClearinghouseState.mock.calls.length;
      clearinghouseListener?.({
        dex: '',
        user: userAddress,
        clearinghouseState: filledPositionState,
      });
      const cachedLock = await providerWithRealSub.getMarginModeLock({
        symbol: 'BTC',
      });
      expect(cachedLock).toStrictEqual({
        status: 'locked',
        providerId: 'hyperliquid',
        marginMode: 'isolated',
        reason: 'position',
      });
      expect(venueClearinghouseState).toHaveBeenCalledTimes(callsBeforeCatchUp);

      // A delayed pre-fill flat frame (time: 99 < floor 100) or an unverified
      // frame (time: 0) arriving AFTER the positioned snapshot must be ignored
      // so the margin-mode lock stays locked and never flips to unlocked.
      clearinghouseListener?.({
        dex: '',
        user: userAddress,
        clearinghouseState: {
          marginSummary: flatSummary,
          crossMarginSummary: flatSummary,
          crossMaintenanceMarginUsed: '0',
          withdrawable: '10000',
          assetPositions: [],
          time: 99,
        },
      });
      clearinghouseListener?.({
        dex: '',
        user: userAddress,
        clearinghouseState: {
          marginSummary: flatSummary,
          crossMarginSummary: flatSummary,
          crossMaintenanceMarginUsed: '0',
          withdrawable: '10000',
          assetPositions: [],
          time: 0,
        },
      });
      expect(
        realSubscriptionService.getCachedPositionsForDex('', userAddress),
      ).toHaveLength(1);
      const lockAfterDelayedFlatFrame =
        await providerWithRealSub.getMarginModeLock({
          symbol: 'BTC',
        });
      expect(lockAfterDelayedFlatFrame).toStrictEqual({
        status: 'locked',
        providerId: 'hyperliquid',
        marginMode: 'isolated',
        reason: 'position',
      });
      expect(venueClearinghouseState).toHaveBeenCalledTimes(callsBeforeCatchUp);

      unsubPositions();
      unsubOrders();
      realSubscriptionService.clearAll();
    });

    it('preserves an accepted response and skips the cache write when a deferred ACK settles after reconnect and an empty snapshot', async () => {
      const actualSubModule = await vi.importActual<
        typeof import('../../../src/services/HyperLiquidSubscriptionService.js')
      >('../../../src/services/HyperLiquidSubscriptionService.js');

      const userAddress = '0x1234567890123456789012345678901234567890' as Hex;
      let connectionEpoch = 1;
      let openOrdersListener:
        | ((data: { dex: string; user: string; orders: unknown[] }) => void)
        | undefined;
      const makeSubClient = () => {
        const makeSub = () => ({
          unsubscribe: vi.fn().mockResolvedValue(undefined),
        });
        return {
          webData3: vi.fn().mockResolvedValue(makeSub()),
          clearinghouseState: vi.fn().mockResolvedValue(makeSub()),
          openOrders: vi.fn().mockImplementation(async (_params, listener) => {
            openOrdersListener = listener;
            return makeSub();
          }),
          orderUpdates: vi.fn().mockResolvedValue(makeSub()),
          spotState: vi.fn().mockResolvedValue(makeSub()),
        };
      };
      let currentSubClient = makeSubClient();

      const realSubClientService = {
        ensureSubscriptionClient: vi.fn().mockResolvedValue(undefined),
        ensureTransportReady: vi.fn().mockResolvedValue(undefined),
        getSubscriptionClient: vi.fn(() => currentSubClient),
        getInfoClient: vi.fn().mockReturnValue({
          clearinghouseState: vi.fn(),
          openOrders: vi.fn(),
        }),
        getConnectionEpoch: vi.fn(() => connectionEpoch),
        getIsTestnet: vi.fn().mockReturnValue(false),
        getWebSocketTransport: vi.fn().mockReturnValue(null),
      };
      const realSubWalletService = {
        createWalletAdapter: vi.fn().mockReturnValue({}),
        getUserAddressWithDefault: vi.fn().mockReturnValue(userAddress),
        getAccountStreamAddress: vi.fn().mockReturnValue(userAddress),
      };
      const realSubscriptionService =
        new actualSubModule.HyperLiquidSubscriptionService(
          realSubClientService as any,
          realSubWalletService as any,
          mockPlatformDependencies,
          false,
        );
      await realSubscriptionService.updateFeatureFlags(false, [], [], []);

      const publishedOrders: Order[][] = [];
      const unsubscribe = realSubscriptionService.subscribeToOrders({
        callback: (orders) => publishedOrders.push(orders),
      });
      await Promise.resolve();
      await Promise.resolve();
      openOrdersListener?.({ dex: '', user: userAddress, orders: [] });
      expect(publishedOrders.at(-1)).toStrictEqual([]);

      // Wire the real subscription service into a fresh provider instance.
      let resolveOrder!: (value: unknown) => void;
      const deferredOrderPromise = new Promise((resolve) => {
        resolveOrder = resolve;
      });
      const deferredExchangeClient = createMockExchangeClient({
        order: vi.fn().mockReturnValue(deferredOrderPromise),
      });
      mockClientService.getExchangeClient = vi
        .fn()
        .mockReturnValue(deferredExchangeClient);
      MockedHyperLiquidSubscriptionService.mockImplementationOnce(function () {
        return realSubscriptionService as any;
      });

      const providerWithRealSub = createTestProvider({
        initialAssetMapping: [
          ['BTC', 0],
          ['ETH', 1],
        ],
      });

      const pendingResult = providerWithRealSub.placeOrder({
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        price: '51000',
        orderType: 'limit',
      });

      // Wait until the exchange request is in flight.
      await vi.waitFor(() => {
        expect(deferredExchangeClient.order).toHaveBeenCalledTimes(1);
      });

      // Same-wallet WebSocket reconnect occurs while the exchange call is pending,
      // and the new connection delivers its first empty snapshot.
      currentSubClient = makeSubClient();
      connectionEpoch = 2;
      await realSubscriptionService.restoreSubscriptions();
      await Promise.resolve();
      await Promise.resolve();
      openOrdersListener?.({ dex: '', user: userAddress, orders: [] });

      // Now the deferred exchange ACK resolves.
      resolveOrder({
        status: 'ok',
        response: {
          type: 'order',
          data: {
            statuses: [{ resting: { oid: 123 } }],
          },
        },
      });

      const result = await pendingResult;

      // Exchange response is preserved, while both caches skip the stale ACK.
      expect(result).toMatchObject({ success: true, orderId: '123' });
      expect(
        realSubscriptionService.getOrdersCacheIfInitialized(),
      ).toStrictEqual([]);
      expect(
        realSubscriptionService.getCachedOpenOrdersForDex('', userAddress),
      ).toStrictEqual([]);
      expect(publishedOrders.at(-1)).toStrictEqual([]);

      unsubscribe();
      realSubscriptionService.clearAll();
    });

    it('reattaches the connection epoch watch after toggleTestnet() so resting ACKs are pruned on automatic socket close', async () => {
      const actualSubModule = await vi.importActual<
        typeof import('../../../src/services/HyperLiquidSubscriptionService.js')
      >('../../../src/services/HyperLiquidSubscriptionService.js');

      const userAddress = '0x1234567890123456789012345678901234567890' as Hex;
      let connectionEpoch = 1;
      const epochListeners = new Set<(nextEpoch: number) => void>();
      let openOrdersListener:
        | ((data: { dex: string; user: string; orders: unknown[] }) => void)
        | undefined;
      const makeSub = () => ({
        unsubscribe: vi.fn().mockResolvedValue(undefined),
      });
      const subClient = {
        webData3: vi.fn().mockResolvedValue(makeSub()),
        clearinghouseState: vi.fn().mockResolvedValue(makeSub()),
        openOrders: vi.fn().mockImplementation(async (_params, listener) => {
          openOrdersListener = listener;
          return makeSub();
        }),
        orderUpdates: vi.fn().mockResolvedValue(makeSub()),
        spotState: vi.fn().mockResolvedValue(makeSub()),
      };
      const realSubscriptionService =
        new actualSubModule.HyperLiquidSubscriptionService(
          {
            ensureSubscriptionClient: vi.fn().mockResolvedValue(undefined),
            ensureTransportReady: vi.fn().mockResolvedValue(undefined),
            getSubscriptionClient: vi.fn(() => subClient),
            getInfoClient: vi.fn().mockReturnValue({
              clearinghouseState: vi.fn(),
              openOrders: vi.fn(),
            }),
            getConnectionEpoch: vi.fn(() => connectionEpoch),
            subscribeToConnectionEpoch: (
              listener: (nextEpoch: number) => void,
            ) => {
              epochListeners.add(listener);
              return () => {
                epochListeners.delete(listener);
              };
            },
            getIsTestnet: vi.fn().mockReturnValue(false),
            getWebSocketTransport: vi.fn().mockReturnValue(null),
          } as any,
          {
            createWalletAdapter: vi.fn().mockReturnValue({}),
            getUserAddressWithDefault: vi.fn().mockReturnValue(userAddress),
            getAccountStreamAddress: vi.fn().mockReturnValue(userAddress),
          } as any,
          mockPlatformDependencies,
          false,
        );
      await realSubscriptionService.updateFeatureFlags(false, [], [], []);

      mockClientService.getExchangeClient = vi.fn().mockReturnValue(
        createMockExchangeClient({
          order: vi.fn().mockResolvedValue({
            status: 'ok',
            response: {
              type: 'order',
              data: {
                statuses: [{ resting: { oid: 123 } }],
              },
            },
          }),
        }),
      );
      MockedHyperLiquidSubscriptionService.mockImplementationOnce(function () {
        return realSubscriptionService as any;
      });
      const providerWithRealSub = createTestProvider({
        initialAssetMapping: [
          ['BTC', 0],
          ['ETH', 1],
        ],
      });

      // Toggle testnet: disconnect() clears the subscription service and
      // initialize() reuses the same provider and subscription service.
      const toggleResult = await providerWithRealSub.toggleTestnet();
      expect(toggleResult).toStrictEqual({ success: true, isTestnet: true });
      expect(epochListeners.size).toBe(0);

      const publishedOrders: Order[][] = [];
      const unsubscribe = providerWithRealSub.subscribeToOrders({
        callback: (orders) => publishedOrders.push(orders),
      });
      await Promise.resolve();
      await Promise.resolve();
      expect(epochListeners.size).toBe(1);

      openOrdersListener?.({ dex: '', user: userAddress, orders: [] });
      expect(publishedOrders.at(-1)).toStrictEqual([]);

      const orderResult = await providerWithRealSub.placeOrder({
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        price: '51000',
        orderType: 'limit',
      });
      expect(orderResult).toMatchObject({ success: true, orderId: '123' });
      expect(
        publishedOrders.at(-1)?.map((order) => order.orderId),
      ).toStrictEqual(['123']);

      // Automatic socket close retires the epoch while the next snapshot is held.
      const deliveriesBeforeClose = publishedOrders.length;
      connectionEpoch = 2;
      for (const listener of [...epochListeners]) {
        listener(connectionEpoch);
      }

      expect(publishedOrders).toHaveLength(deliveriesBeforeClose + 1);
      expect(publishedOrders.at(-1)).toStrictEqual([]);
      expect(realSubscriptionService.getCachedOrders()).toStrictEqual([]);

      unsubscribe();
      expect(epochListeners.size).toBe(0);
      realSubscriptionService.clearAll();
    });

    it('leaves filled and trigger orders to the open-orders snapshot', async () => {
      mockClientService.getExchangeClient = vi.fn().mockReturnValue(
        createMockExchangeClient({
          order: vi.fn().mockResolvedValue({
            status: 'ok',
            response: {
              data: {
                statuses: [
                  { filled: { oid: 9, totalSz: '0.1', avgPx: '50000' } },
                ],
              },
            },
          }),
        }),
      );
      const filled = await provider.placeOrder({
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        price: '51000',
        orderType: 'limit',
      });

      const triggerClient = createMockExchangeClient();
      mockClientService.getExchangeClient = vi
        .fn()
        .mockReturnValue(triggerClient);
      const trigger = await provider.placeOrder({
        symbol: 'BTC',
        isBuy: false,
        size: '0.1',
        orderType: 'stop_market',
        triggerPrice: '45000',
        currentPrice: 50000,
      });

      expect(filled).toMatchObject({ success: true, orderId: '9' });
      expect(trigger).toMatchObject({ success: true, orderId: '123' });
      expect(triggerClient.order).toHaveBeenCalledWith(
        expect.objectContaining({
          orders: [
            expect.objectContaining({ t: { trigger: expect.anything() } }),
          ],
        }),
      );
      expect(
        mockSubscriptionService.reconcileRestingOrderAck,
      ).not.toHaveBeenCalled();
    });

    it('hands off no ACK for a rejected order', async () => {
      const limitOrder: OrderParams = {
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        price: '51000',
        orderType: 'limit',
      };
      mockClientService.getExchangeClient = vi.fn().mockReturnValue(
        createMockExchangeClient({
          order: vi.fn().mockRejectedValue(new Error('order refused')),
        }),
      );
      const thrown = await provider.placeOrder(limitOrder);

      mockClientService.getExchangeClient = vi.fn().mockReturnValue(
        createMockExchangeClient({
          order: vi.fn().mockResolvedValue({
            status: 'ok',
            response: {
              data: { statuses: [{ error: 'Insufficient margin' }] },
            },
          }),
        }),
      );
      const statusRejected = await provider.placeOrder(limitOrder);

      expect(thrown.success).toBe(false);
      expect(statusRejected.success).toBe(false);
      expect(
        mockSubscriptionService.reconcileRestingOrderAck,
      ).not.toHaveBeenCalled();
    });

    it('still reports an accepted order when the ACK hand-off throws', async () => {
      mockSubscriptionService.reconcileRestingOrderAck.mockImplementation(
        () => {
          throw new Error('cache failure');
        },
      );

      const result = await provider.placeOrder({
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        price: '51000',
        orderType: 'limit',
      });

      expect(result).toMatchObject({ success: true, orderId: '123' });
      expect(mockPlatformDependencies.logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'cache failure' }),
        expect.anything(),
      );
    });

    it('uses Gtc TIF for limit orders (regression test)', async () => {
      const orderParams: OrderParams = {
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        price: '51000',
        orderType: 'limit',
      };

      await provider.placeOrder(orderParams);

      // Verify that the order was called with Gtc TIF for limit orders
      expect(mockClientService.getExchangeClient().order).toHaveBeenCalledWith(
        expect.objectContaining({
          orders: [
            expect.objectContaining({
              a: 0, // BTC asset ID
              b: true, // isBuy
              t: { limit: { tif: 'Gtc' } }, // Limit orders use Gtc TIF
            }),
          ],
        }),
      );
    });

    it('tracks performance measurements when placing order', async () => {
      const orderParams: OrderParams = {
        symbol: 'ETH',
        isBuy: true,
        size: '1.0',
        orderType: 'market',
        leverage: 10,
        currentPrice: 3000, // ETH price for USD calculation
      };

      await provider.placeOrder(orderParams);
    });

    it('calculates USD position size correctly for market orders', async () => {
      const orderParams: OrderParams = {
        symbol: 'BTC',
        isBuy: true,
        size: '0.5', // 0.5 BTC
        orderType: 'market',
        currentPrice: 45000, // BTC at $45,000
      };

      await provider.placeOrder(orderParams);
    });

    it('calculates USD position size correctly for limit orders', async () => {
      const orderParams: OrderParams = {
        symbol: 'BTC',
        isBuy: true,
        size: '0.2', // 0.2 BTC
        orderType: 'limit',
        price: '44000', // Limit price at $44,000
        currentPrice: 45000, // Current price (not used for USD calculation in limit orders)
      };

      await provider.placeOrder(orderParams);
    });

    it('handles order placement errors', async () => {
      (
        mockClientService.getExchangeClient().order as Mock
      ).mockResolvedValueOnce({
        status: 'error',
        response: { message: 'Order failed' },
      });

      const orderParams: OrderParams = {
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        orderType: 'market',
      };

      const result = await provider.placeOrder(orderParams);

      expect(result.success).toBe(false);
    });

    it('maps an immediate-match rejection to IOC_CANCEL with a code', async () => {
      (
        mockClientService.getExchangeClient().order as Mock
      ).mockRejectedValueOnce(new Error('Order could not immediately match'));

      const result = await provider.placeOrder({
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        orderType: 'market',
      });

      expect(result).toMatchObject({
        success: false,
        error: PERPS_ERROR_CODES.IOC_CANCEL,
        errorCode: PERPS_ERROR_CODES.IOC_CANCEL,
      });
    });

    it('edits an order successfully', async () => {
      const editParams = {
        orderId: '123',
        newOrder: {
          symbol: 'BTC',
          isBuy: true,
          size: '0.2',
          price: '52000',
          orderType: 'limit',
        } as OrderParams,
      };

      const result = await provider.editOrder(editParams);

      expect(result.success).toBe(true);

      // Verify limit orders use Gtc TIF in edit operations
      expect(mockClientService.getExchangeClient().modify).toHaveBeenCalledWith(
        expect.objectContaining({
          order: expect.objectContaining({
            t: { limit: { tif: 'Gtc' } },
          }),
        }),
      );
    });

    it('edits a market order with slippage calculation', async () => {
      const editParams = {
        orderId: '123',
        newOrder: {
          symbol: 'BTC',
          isBuy: true,
          size: '0.1',
          orderType: 'market',
          slippage: 0.02, // 2% slippage
        } as OrderParams,
      };

      const result = await provider.editOrder(editParams);

      expect(result.success).toBe(true);
      // Price is fetched from WebSocket cache (getCachedPrice) or REST API (allMids) as fallback

      // Verify market orders use FrontendMarket TIF in edit operations
      expect(mockClientService.getExchangeClient().modify).toHaveBeenCalledWith(
        expect.objectContaining({
          order: expect.objectContaining({
            t: { limit: { tif: 'FrontendMarket' } },
          }),
        }),
      );
    });

    it('handles editOrder when asset is not found', async () => {
      (mockClientService.getInfoClient().meta as Mock).mockResolvedValueOnce({
        universe: [], // Empty universe - asset not found
      });

      const editParams = {
        orderId: '123',
        newOrder: {
          symbol: 'UNKNOWN',
          isBuy: true,
          size: '0.1',
          orderType: 'limit',
          price: '50000',
        } as OrderParams,
      };

      const result = await provider.editOrder(editParams);

      expect(result).toMatchObject({
        success: false,
        error: PERPS_ERROR_CODES.UNKNOWN_ERROR,
        errorCode: PERPS_ERROR_CODES.UNKNOWN_ERROR,
        errorDetails: {
          code: PERPS_ERROR_CODES.UNKNOWN_ERROR,
          provider: 'hyperliquid',
        },
      });
      expect(result.error).not.toContain('not found');
    });

    it('handles editOrder when no price is available', async () => {
      // Mock both WebSocket cache and REST API to return no price
      mockSubscriptionService.getCachedPrice.mockReturnValueOnce(undefined);
      (mockClientService.getInfoClient().allMids as Mock).mockResolvedValueOnce(
        {},
      ); // Empty price data

      const editParams = {
        orderId: '123',
        newOrder: {
          symbol: 'BTC',
          isBuy: true,
          size: '0.1',
          orderType: 'market',
        } as OrderParams,
      };

      const result = await provider.editOrder(editParams);

      expect(result.success).toBe(false);
      expect(result).toMatchObject({
        success: false,
        error: PERPS_ERROR_CODES.UNKNOWN_ERROR,
        errorCode: PERPS_ERROR_CODES.UNKNOWN_ERROR,
        errorDetails: {
          code: PERPS_ERROR_CODES.UNKNOWN_ERROR,
          provider: 'hyperliquid',
        },
      });
      expect(result.error).not.toContain('Invalid price');
    });

    it('falls back to REST API when cached price is zero', async () => {
      // Mock WebSocket cache to return "0" (invalid price)
      mockSubscriptionService.getCachedPrice.mockReturnValueOnce('0');
      // Mock REST API to return valid price
      (mockClientService.getInfoClient().allMids as Mock).mockResolvedValueOnce(
        { BTC: '50000' },
      );

      const editParams = {
        orderId: '123',
        newOrder: {
          symbol: 'BTC',
          isBuy: true,
          size: '0.1',
          orderType: 'market',
        } as OrderParams,
      };

      const result = await provider.editOrder(editParams);

      // Should succeed because it fell back to REST API
      expect(result.success).toBe(true);
      // Verify REST API was called as fallback
      expect(mockClientService.getInfoClient().allMids).toHaveBeenCalled();
    });

    it('falls back to REST API when cached price is NaN', async () => {
      // Mock WebSocket cache to return invalid string
      mockSubscriptionService.getCachedPrice.mockReturnValueOnce('invalid');
      // Mock REST API to return valid price
      (mockClientService.getInfoClient().allMids as Mock).mockResolvedValueOnce(
        { BTC: '50000' },
      );

      const editParams = {
        orderId: '123',
        newOrder: {
          symbol: 'BTC',
          isBuy: true,
          size: '0.1',
          orderType: 'market',
        } as OrderParams,
      };

      const result = await provider.editOrder(editParams);

      // Should succeed because it fell back to REST API
      expect(result.success).toBe(true);
      // Verify REST API was called as fallback
      expect(mockClientService.getInfoClient().allMids).toHaveBeenCalled();
    });

    it('falls back to REST API when cached price is negative', async () => {
      // Mock WebSocket cache to return negative price (invalid for crypto)
      mockSubscriptionService.getCachedPrice.mockReturnValueOnce('-100');
      // Mock REST API to return valid price
      (mockClientService.getInfoClient().allMids as Mock).mockResolvedValueOnce(
        { BTC: '50000' },
      );

      const editParams = {
        orderId: '123',
        newOrder: {
          symbol: 'BTC',
          isBuy: true,
          size: '0.1',
          orderType: 'market',
        } as OrderParams,
      };

      const result = await provider.editOrder(editParams);

      // Should succeed because it fell back to REST API
      expect(result.success).toBe(true);
      // Verify REST API was called as fallback
      expect(mockClientService.getInfoClient().allMids).toHaveBeenCalled();
    });

    it('falls back to REST API when cached price is Infinity', async () => {
      // Mock WebSocket cache to return Infinity (invalid price)
      mockSubscriptionService.getCachedPrice.mockReturnValueOnce('Infinity');
      // Mock REST API to return valid price
      (mockClientService.getInfoClient().allMids as Mock).mockResolvedValueOnce(
        { BTC: '50000' },
      );

      const editParams = {
        orderId: '123',
        newOrder: {
          symbol: 'BTC',
          isBuy: true,
          size: '0.1',
          orderType: 'market',
        } as OrderParams,
      };

      const result = await provider.editOrder(editParams);

      // Should succeed because it fell back to REST API
      expect(result.success).toBe(true);
      // Verify REST API was called as fallback
      expect(mockClientService.getInfoClient().allMids).toHaveBeenCalled();
    });

    it('throws error when REST price is negative', async () => {
      // Mock WebSocket cache miss
      mockSubscriptionService.getCachedPrice.mockReturnValueOnce(undefined);
      // Mock REST API to return negative price
      (mockClientService.getInfoClient().allMids as Mock).mockResolvedValueOnce(
        { BTC: '-50000' },
      );

      const editParams = {
        orderId: '123',
        newOrder: {
          symbol: 'BTC',
          isBuy: true,
          size: '0.1',
          orderType: 'market',
        } as OrderParams,
      };

      const result = await provider.editOrder(editParams);

      expect(result.success).toBe(false);
      expect(result).toMatchObject({
        success: false,
        error: PERPS_ERROR_CODES.UNKNOWN_ERROR,
        errorCode: PERPS_ERROR_CODES.UNKNOWN_ERROR,
        errorDetails: {
          code: PERPS_ERROR_CODES.UNKNOWN_ERROR,
          provider: 'hyperliquid',
        },
      });
      expect(result.error).not.toContain('Invalid price');
    });

    it('throws error when REST price is Infinity', async () => {
      // Mock WebSocket cache miss
      mockSubscriptionService.getCachedPrice.mockReturnValueOnce(undefined);
      // Mock REST API to return Infinity
      (mockClientService.getInfoClient().allMids as Mock).mockResolvedValueOnce(
        { BTC: 'Infinity' },
      );

      const editParams = {
        orderId: '123',
        newOrder: {
          symbol: 'BTC',
          isBuy: true,
          size: '0.1',
          orderType: 'market',
        } as OrderParams,
      };

      const result = await provider.editOrder(editParams);

      expect(result.success).toBe(false);
      expect(result).toMatchObject({
        success: false,
        error: PERPS_ERROR_CODES.UNKNOWN_ERROR,
        errorCode: PERPS_ERROR_CODES.UNKNOWN_ERROR,
        errorDetails: {
          code: PERPS_ERROR_CODES.UNKNOWN_ERROR,
          provider: 'hyperliquid',
        },
      });
      expect(result.error).not.toContain('Invalid price');
    });

    it.each([
      [
        'a post-only edit that would cross the spread',
        'Error placing new order during modify: Post only order would have immediately matched, bbo was 2503.1@2503.2.',
        PERPS_ERROR_CODES.ORDER_POST_ONLY_WOULD_CROSS,
      ],
      [
        'an edit during the post-only network-upgrade window',
        'order 0: Only post-only orders allowed immediately after network upgrade',
        PERPS_ERROR_CODES.ORDER_POST_ONLY_WINDOW,
      ],
    ])(
      'returns a stable post-only code without venue text for %s',
      async (_description, venueMessage, expectedCode) => {
        (
          mockClientService.getExchangeClient().modify as Mock
        ).mockRejectedValueOnce(new Error(venueMessage));

        const result = await provider.editOrder({
          orderId: '123',
          newOrder: {
            symbol: 'BTC',
            isBuy: true,
            size: '0.1',
            price: '52000',
            orderType: 'limit',
            timeInForce: 'ALO',
          } as OrderParams,
        });

        expect(result).toStrictEqual({
          success: false,
          error: expectedCode,
          errorCode: expectedCode,
          errorDetails: { code: expectedCode, provider: 'hyperliquid' },
        });
      },
    );

    it('handles editOrder when asset ID is not found', async () => {
      const editParams = {
        orderId: '123',
        newOrder: {
          symbol: 'UNKNOWN_ASSET',
          isBuy: true,
          size: '0.1',
          orderType: 'limit',
          price: '50000',
        } as OrderParams,
      };

      const result = await provider.editOrder(editParams);

      expect(result).toMatchObject({
        success: false,
        error: PERPS_ERROR_CODES.UNKNOWN_ERROR,
        errorCode: PERPS_ERROR_CODES.UNKNOWN_ERROR,
      });
      expect(result.error).not.toContain('UNKNOWN_ASSET');
    });

    it('cancels an order successfully', async () => {
      const cancelParams = {
        orderId: '123',
        symbol: 'BTC',
      };

      const result = await provider.cancelOrder(cancelParams);

      expect(result.success).toBe(true);
    });

    it('self-heals an empty prefetch asset map before validating the coin on cancel', async () => {
      const { validateCoinExists: realValidateCoinExists } =
        await vi.importActual<
          typeof import('../../../src/utils/hyperLiquidValidation.js')
        >('../../../src/utils/hyperLiquidValidation.js');
      mockValidateCoinExists.mockImplementation(realValidateCoinExists);

      provider = createTestProvider();

      const result = await provider.cancelOrder({
        orderId: '123',
        symbol: 'BTC',
      });

      expect(result.success).toBe(true);
      expect(mockClientService.getExchangeClient().cancel).toHaveBeenCalled();
    });

    it('still rejects a genuinely unknown coin after cancel hydration', async () => {
      const { validateCoinExists: realValidateCoinExists } =
        await vi.importActual<
          typeof import('../../../src/utils/hyperLiquidValidation.js')
        >('../../../src/utils/hyperLiquidValidation.js');
      mockValidateCoinExists.mockImplementation(realValidateCoinExists);

      provider = createTestProvider();

      const result = await provider.cancelOrder({
        orderId: '123',
        symbol: 'NOT_A_REAL_COIN',
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe(PERPS_ERROR_CODES.ORDER_UNKNOWN_COIN);
    });

    it('propagates unrelated cancel failures unchanged', async () => {
      mockClientService.getExchangeClient = vi.fn().mockReturnValue(
        createMockExchangeClient({
          cancel: vi
            .fn()
            .mockRejectedValue(new Error('Insufficient margin to cancel')),
        }),
      );

      const result = await provider.cancelOrder({
        orderId: '123',
        symbol: 'BTC',
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe(PERPS_ERROR_CODES.INSUFFICIENT_MARGIN);
    });

    it('returns ORDER_SIZE_MIN instead of resubmitting a USD-based order rejected for the $10 minimum', async () => {
      // Create provider with PUMP in the asset mapping
      provider = createTestProvider({
        initialAssetMapping: [
          ['BTC', 0],
          ['ETH', 1],
          ['PUMP', 2],
        ],
      });

      const pumpUniverse = [
        { name: 'BTC', szDecimals: 3, maxLeverage: 50 },
        { name: 'ETH', szDecimals: 4, maxLeverage: 50 },
        { name: 'PUMP', szDecimals: 2, maxLeverage: 20 },
      ];
      mockClientService.getInfoClient = vi.fn().mockReturnValue(
        createMockInfoClient({
          meta: vi.fn().mockResolvedValue({ universe: pumpUniverse }),
          metaAndAssetCtxs: vi.fn().mockResolvedValue([
            { universe: pumpUniverse },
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
              {
                funding: '0.0001',
                openInterest: '100',
                prevDayPx: '0.003',
                dayNtlVlm: '10000',
                markPx: '0.003918',
                midPx: '0.003918',
                oraclePx: '0.003918',
              },
            ],
          ]),
          allMids: vi
            .fn()
            .mockResolvedValue({ BTC: '50000', ETH: '3000', PUMP: '0.003918' }),
        }),
      );

      const orderParams: OrderParams = {
        symbol: 'PUMP',
        isBuy: true,
        size: '2553',
        orderType: 'market',
        usdAmount: '10.00',
        currentPrice: 0.003918,
      };

      const venueError = new Error('Order must have minimum value of $10');
      mockClientService.getExchangeClient = vi.fn().mockReturnValue({
        ...createMockExchangeClient(),
        order: vi
          .fn()
          .mockRejectedValueOnce(venueError)
          .mockResolvedValueOnce({
            status: 'ok',
            response: { data: { statuses: [{ resting: { oid: 456 } }] } },
          }),
      });

      const result = await provider.placeOrder(orderParams);

      expect(result).toStrictEqual({
        success: false,
        error: PERPS_ERROR_CODES.ORDER_SIZE_MIN,
        errorCode: PERPS_ERROR_CODES.ORDER_SIZE_MIN,
        errorDetails: {
          code: PERPS_ERROR_CODES.ORDER_SIZE_MIN,
          provider: 'hyperliquid',
        },
      });
      expect(getProviderErrorCause(result)?.cause).toBe(venueError);
      expect(mockClientService.getExchangeClient().order).toHaveBeenCalledTimes(
        1,
      );
    });

    it('returns ORDER_SIZE_MIN instead of resubmitting a larger exact-size order rejected for the venue minimum', async () => {
      // Create provider with PUMP in the asset mapping
      provider = createTestProvider({
        initialAssetMapping: [
          ['BTC', 0],
          ['ETH', 1],
          ['PUMP', 2],
        ],
      });

      const pumpUniverse = [
        { name: 'BTC', szDecimals: 3, maxLeverage: 50 },
        { name: 'ETH', szDecimals: 4, maxLeverage: 50 },
        { name: 'PUMP', szDecimals: 2, maxLeverage: 20 },
      ];
      mockClientService.getInfoClient = vi.fn().mockReturnValue(
        createMockInfoClient({
          meta: vi.fn().mockResolvedValue({ universe: pumpUniverse }),
          metaAndAssetCtxs: vi.fn().mockResolvedValue([
            { universe: pumpUniverse },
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
              {
                funding: '0.0001',
                openInterest: '100',
                prevDayPx: '0.003',
                dayNtlVlm: '10000',
                markPx: '0.003918',
                midPx: '0.003918',
                oraclePx: '0.003918',
              },
            ],
          ]),
          allMids: vi
            .fn()
            .mockResolvedValue({ BTC: '50000', ETH: '3000', PUMP: '0.003918' }),
        }),
      );

      const orderParams: OrderParams = {
        symbol: 'PUMP',
        isBuy: true,
        size: '2553',
        orderType: 'market',
        currentPrice: 0.003918,
        maxSlippageBps: 300,
      };

      mockClientService.getExchangeClient = vi.fn().mockReturnValue({
        ...createMockExchangeClient(),
        order: vi
          .fn()
          .mockRejectedValueOnce(
            new Error('Order 0: Order must have minimum value'),
          )
          .mockResolvedValueOnce({
            status: 'ok',
            response: { data: { statuses: [{ resting: { oid: 789 } }] } },
          }),
      });

      const result = await provider.placeOrder(orderParams);

      expect(result).toMatchObject({
        success: false,
        errorCode: PERPS_ERROR_CODES.ORDER_SIZE_MIN,
      });
      const orderMock = mockClientService.getExchangeClient().order as Mock;
      expect(orderMock).toHaveBeenCalledTimes(1);
      expect(orderMock.mock.calls[0][0].orders[0].s).toBe('2553');
    });

    it('closes a position successfully', async () => {
      const exchangeClient = mockClientService.getExchangeClient();
      const closeParams: ClosePositionParams = {
        symbol: 'BTC',
        orderType: 'market',
      };

      const result = await provider.closePosition(closeParams);

      expect(result.success).toBe(true);
      expect(exchangeClient.order.mock.calls[0][0].builder).toStrictEqual({
        b: BUILDER_FEE_CONFIG.MainnetBuilder,
        f: BUILDER_FEE_CONFIG.MaxFeeTenthsBps,
      });
    });

    it('repairs missing HIP-3 asset IDs during closePosition after degraded discovery', async () => {
      const hip3Provider = createTestProvider({
        hip3Enabled: true,
        allowlistMarkets: ['xyz:*'],
        useUnifiedAccount: true,
      });
      const mockOrder = vi.fn().mockResolvedValue({
        status: 'ok',
        response: { data: { statuses: [{ resting: { oid: 123 } }] } },
      });
      const mockInfoClient = createMockInfoClient({
        clearinghouseState: vi
          .fn()
          .mockImplementation((params?: { dex?: string }) =>
            Promise.resolve({
              marginSummary: {
                totalMarginUsed: '100',
                accountValue: '10100',
              },
              withdrawable: '10000',
              assetPositions:
                params?.dex === 'xyz'
                  ? [
                      {
                        position: {
                          coin: 'xyz:STOCK1',
                          szi: '10',
                          entryPx: '95',
                          positionValue: '1000',
                          unrealizedPnl: '50',
                          marginUsed: '100',
                          leverage: { type: 'isolated', value: 5 },
                          liquidationPx: '70',
                          maxLeverage: 20,
                          returnOnEquity: '10',
                          cumFunding: {
                            allTime: '0',
                            sinceOpen: '0',
                            sinceChange: '0',
                          },
                        },
                        type: 'oneWay',
                      },
                    ]
                  : [],
              crossMarginSummary: {
                accountValue: '10100',
                totalMarginUsed: '100',
              },
            }),
          ),
        perpDexs: vi
          .fn()
          .mockResolvedValue([null, { name: 'xyz', url: 'https://xyz.com' }]),
        metaAndAssetCtxs: vi
          .fn()
          .mockImplementation((params?: { dex?: string }) => {
            if (params?.dex === 'xyz') {
              return Promise.reject(
                new Error('Transient xyz discovery failure'),
              );
            }

            return Promise.resolve([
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
            ]);
          }),
        meta: vi.fn().mockImplementation((params?: { dex?: string }) => {
          if (params?.dex === 'xyz') {
            return Promise.resolve({
              universe: [
                { name: 'xyz:STOCK1', szDecimals: 2, maxLeverage: 20 },
              ],
              // USDC collateral (matches default spotMeta USDC at index 0
              // below) so this asset-ID-repair test isn't gated by the
              // (fail-closed) USDC collateral check.
              collateralToken: 0,
            });
          }

          return Promise.resolve({
            universe: [{ name: 'BTC', szDecimals: 3, maxLeverage: 50 }],
          });
        }),
        allMids: vi.fn().mockImplementation((params?: { dex?: string }) => {
          if (params?.dex === 'xyz') {
            return Promise.resolve({ 'xyz:STOCK1': '100' });
          }

          return Promise.resolve({ BTC: '50000' });
        }),
      });

      mockClientService.getInfoClient = vi.fn().mockReturnValue(mockInfoClient);
      mockClientService.getExchangeClient = vi
        .fn()
        .mockReturnValue(createMockExchangeClient({ order: mockOrder }));

      const result = await hip3Provider.closePosition({
        symbol: 'xyz:STOCK1',
        orderType: 'market',
        position: {
          symbol: 'xyz:STOCK1',
          size: '10',
          entryPrice: '95',
          positionValue: '1000',
          unrealizedPnl: '50',
          marginUsed: '100',
          leverage: { type: 'isolated', value: 5 },
          liquidationPrice: '70',
          maxLeverage: 20,
          returnOnEquity: '10',
          cumulativeFunding: {
            allTime: '0',
            sinceOpen: '0',
            sinceChange: '0',
          },
          takeProfitCount: 0,
          stopLossCount: 0,
        },
      });

      expect(result.success).toBe(true);
      expect(mockOrder).toHaveBeenCalledWith(
        expect.objectContaining({
          orders: [expect.objectContaining({ a: 110000, r: true })],
        }),
      );
    });

    it('rejects placeOrder for a HIP-3 DEX whose collateral token is not USDC (TAT-3304)', async () => {
      const hip3Provider = createTestProvider({
        hip3Enabled: true,
        allowlistMarkets: ['xyz:*'],
        useUnifiedAccount: true,
      });
      const mockOrder = vi.fn().mockResolvedValue({
        status: 'ok',
        response: { data: { statuses: [{ resting: { oid: 123 } }] } },
      });
      const xyzMeta = {
        universe: [{ name: 'xyz:STOCK1', szDecimals: 2, maxLeverage: 20 }],
        collateralToken: 5,
      };
      const xyzAssetCtxs = [
        {
          funding: '0.0001',
          openInterest: '1000',
          prevDayPx: '95',
          dayNtlVlm: '100000',
          markPx: '100',
          midPx: '100',
          oraclePx: '100',
        },
      ];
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
          .mockImplementation((params?: { dex?: string }) => {
            if (params?.dex === 'xyz') {
              return Promise.resolve([xyzMeta, xyzAssetCtxs]);
            }

            return Promise.resolve([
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
            ]);
          }),
        spotMeta: vi.fn().mockResolvedValue({
          tokens: [
            { name: 'USDC', tokenId: '0xdef456', index: 0 },
            { name: 'USDH', tokenId: '0xabc123', index: 5 },
          ],
          universe: [],
        }),
        allMids: vi.fn().mockImplementation((params?: { dex?: string }) => {
          if (params?.dex === 'xyz') {
            return Promise.resolve({ 'xyz:STOCK1': '100' });
          }

          return Promise.resolve({ BTC: '50000' });
        }),
      });

      mockClientService.getInfoClient = vi.fn().mockReturnValue(mockInfoClient);
      mockClientService.getExchangeClient = vi
        .fn()
        .mockReturnValue(createMockExchangeClient({ order: mockOrder }));

      const result = await hip3Provider.placeOrder({
        symbol: 'xyz:STOCK1',
        isBuy: true,
        size: '10',
        orderType: 'market',
        currentPrice: 100,
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe(PERPS_ERROR_CODES.UNSUPPORTED_COLLATERAL);
      expect(mockOrder).not.toHaveBeenCalled();
    });

    it('rejects placeOrder for a HIP-3 DEX whose collateral token index cannot be resolved against spot metadata', async () => {
      const hip3Provider = createTestProvider({
        hip3Enabled: true,
        allowlistMarkets: ['xyz:*'],
        useUnifiedAccount: true,
      });
      const mockOrder = vi.fn().mockResolvedValue({
        status: 'ok',
        response: { data: { statuses: [{ resting: { oid: 123 } }] } },
      });
      // collateralToken index 7 has no corresponding entry in spotMeta.tokens
      // below (missing/stale spot metadata) — the order must be rejected
      // rather than treated as USDC-collateralized.
      const xyzMeta = {
        universe: [{ name: 'xyz:STOCK1', szDecimals: 2, maxLeverage: 20 }],
        collateralToken: 7,
      };
      const xyzAssetCtxs = [
        {
          funding: '0.0001',
          openInterest: '1000',
          prevDayPx: '95',
          dayNtlVlm: '100000',
          markPx: '100',
          midPx: '100',
          oraclePx: '100',
        },
      ];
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
          .mockImplementation((params?: { dex?: string }) => {
            if (params?.dex === 'xyz') {
              return Promise.resolve([xyzMeta, xyzAssetCtxs]);
            }

            return Promise.resolve([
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
            ]);
          }),
        spotMeta: vi.fn().mockResolvedValue({
          tokens: [{ name: 'USDC', tokenId: '0xdef456', index: 0 }],
          universe: [],
        }),
        allMids: vi.fn().mockImplementation((params?: { dex?: string }) => {
          if (params?.dex === 'xyz') {
            return Promise.resolve({ 'xyz:STOCK1': '100' });
          }

          return Promise.resolve({ BTC: '50000' });
        }),
      });

      mockClientService.getInfoClient = vi.fn().mockReturnValue(mockInfoClient);
      mockClientService.getExchangeClient = vi
        .fn()
        .mockReturnValue(createMockExchangeClient({ order: mockOrder }));

      const result = await hip3Provider.placeOrder({
        symbol: 'xyz:STOCK1',
        isBuy: true,
        size: '10',
        orderType: 'market',
        currentPrice: 100,
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe(PERPS_ERROR_CODES.UNSUPPORTED_COLLATERAL);
      expect(mockOrder).not.toHaveBeenCalled();
    });
  });

  describe('closePosition with TP/SL handling', () => {
    beforeEach(() => {
      // Clear debugLogger mock to capture logs for this test suite
      (mockPlatformDependencies.debugLogger.log as Mock).mockClear();
    });

    it('closes position without TP/SL successfully', async () => {
      // Position without TP/SL - using factory for standard BTC position
      mockClientService.getInfoClient = vi
        .fn()
        .mockReturnValue(createMockInfoClient());

      const closeParams: ClosePositionParams = {
        symbol: 'BTC',
        orderType: 'market',
      };

      const result = await provider.closePosition(closeParams);

      expect(result.success).toBe(true);
      // No TP/SL logging expected since we removed this functionality
    });

    it('handles position with TP/SL successfully', async () => {
      // Mock position with TP/SL
      mockClientService.getInfoClient = vi.fn().mockReturnValue({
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
                cumFunding: {
                  allTime: '10',
                  sinceOpen: '5',
                  sinceChange: '2',
                },
              },
              type: 'oneWay',
            },
          ],
        }),
        frontendOpenOrders: vi
          .fn()
          .mockResolvedValueOnce([
            // First call for getPositions
            {
              coin: 'BTC',
              oid: 1001,
              reduceOnly: true,
              isTrigger: true,
              orderType: 'Take Profit Market',
              triggerPx: '55000',
              isPositionTpsl: true,
            },
            {
              coin: 'BTC',
              oid: 1002,
              reduceOnly: true,
              isTrigger: true,
              orderType: 'Stop Market',
              triggerPx: '45000',
              isPositionTpsl: true,
            },
          ])
          .mockResolvedValueOnce([
            // Second call for closePosition TP/SL check
            {
              coin: 'BTC',
              oid: 1001,
              reduceOnly: true,
              isTrigger: true,
              orderType: 'Take Profit Market',
              triggerPx: '55000',
              isPositionTpsl: true,
              side: 'A',
            },
            {
              coin: 'BTC',
              oid: 1002,
              reduceOnly: true,
              isTrigger: true,
              orderType: 'Stop Market',
              triggerPx: '45000',
              isPositionTpsl: true,
              side: 'B',
            },
          ]),
        meta: vi.fn().mockResolvedValue({
          universe: [{ name: 'BTC', szDecimals: 3, maxLeverage: 50 }],
        }),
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
        perpDexs: vi.fn().mockResolvedValue([null]),
        allMids: vi.fn().mockResolvedValue({ BTC: '50000' }),
        referral: vi.fn().mockResolvedValue({
          referrerState: {
            stage: 'ready',
            data: { code: 'MMCSI' },
          },
        }),
        maxBuilderFee: vi.fn().mockResolvedValue(1),
      });

      const closeParams: ClosePositionParams = {
        symbol: 'BTC',
        orderType: 'market',
      };

      const result = await provider.closePosition(closeParams);

      expect(result.success).toBe(true);

      // TP/SL orders are automatically handled by Hyperliquid
      // No additional logging needed
    });

    it('handles partial position close with TP/SL', async () => {
      // Mock position with TP/SL
      mockClientService.getInfoClient = vi.fn().mockReturnValue({
        clearinghouseState: vi.fn().mockResolvedValue({
          marginSummary: {
            totalMarginUsed: '500',
            accountValue: '10500',
          },
          withdrawable: '9500',
          assetPositions: [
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
                cumFunding: {
                  allTime: '5',
                  sinceOpen: '2',
                  sinceChange: '1',
                },
              },
              type: 'oneWay',
            },
          ],
        }),
        frontendOpenOrders: vi
          .fn()
          .mockResolvedValueOnce([
            // First call for getPositions
            {
              coin: 'ETH',
              oid: 2001,
              reduceOnly: true,
              isTrigger: true,
              orderType: 'Take Profit Limit',
              triggerPx: '3500',
              limitPx: '3490',
              isPositionTpsl: true,
            },
          ])
          .mockResolvedValueOnce([
            // Second call for closePosition TP/SL check
            {
              coin: 'ETH',
              oid: 2001,
              reduceOnly: true,
              isTrigger: true,
              orderType: 'Take Profit Limit',
              triggerPx: '3500',
              limitPx: '3490',
              isPositionTpsl: true,
              side: 'A',
            },
          ]),
        meta: vi.fn().mockResolvedValue({
          universe: [{ name: 'ETH', szDecimals: 4, maxLeverage: 50 }],
        }),
        metaAndAssetCtxs: vi.fn().mockResolvedValue([
          { universe: [{ name: 'ETH', szDecimals: 4, maxLeverage: 50 }] },
          [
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
        allMids: vi.fn().mockResolvedValue({ ETH: '3000' }),
        referral: vi.fn().mockResolvedValue({
          referrerState: {
            stage: 'ready',
            data: { code: 'MMCSI' },
          },
        }),
        maxBuilderFee: vi.fn().mockResolvedValue(1),
      });

      const closeParams: ClosePositionParams = {
        symbol: 'ETH',
        size: '0.5', // Partial close
        orderType: 'limit',
        price: '3100',
      };

      const result = await provider.closePosition(closeParams);

      expect(result.success).toBe(true);

      // Verify partial close size is used (with HyperLiquid's short property names)
      expect(mockClientService.getExchangeClient().order).toHaveBeenCalledWith(
        expect.objectContaining({
          orders: [
            expect.objectContaining({
              s: '0.5', // 's' is the short form for 'sz' (size)
              r: true, // 'r' is the short form for 'reduceOnly'
            }),
          ],
        }),
      );

      // TP/SL orders are automatically handled by Hyperliquid for partial closes too
    });

    it('handles position without open TP/SL orders', async () => {
      // Position exists but no open TP/SL orders
      mockClientService.getInfoClient = vi
        .fn()
        .mockReturnValue(createMockInfoClient());

      const closeParams: ClosePositionParams = {
        symbol: 'BTC',
        orderType: 'market',
      };

      const result = await provider.closePosition(closeParams);

      expect(result.success).toBe(true);

      // Should not log TP/SL related messages
      expect(mockPlatformDependencies.debugLogger.log).not.toHaveBeenCalledWith(
        expect.stringContaining('Found open TP/SL orders'),
        expect.any(Object),
      );
    });

    it('handles close position when position not found', async () => {
      // Override to have NO positions (empty array)
      mockClientService.getInfoClient = vi.fn().mockReturnValue(
        createMockInfoClient({
          clearinghouseState: vi.fn().mockResolvedValue({
            marginSummary: { totalMarginUsed: '0', accountValue: '10000' },
            withdrawable: '10000',
            assetPositions: [], // No positions
            crossMarginSummary: { accountValue: '10000', totalMarginUsed: '0' },
          }),
        }),
      );

      const closeParams: ClosePositionParams = {
        symbol: 'BTC',
        orderType: 'market',
      };

      const result = await provider.closePosition(closeParams);

      expect(result.success).toBe(false);
      expect(result.error).toBe(PERPS_ERROR_CODES.POSITION_NOT_FOUND);
    });

    it('retains an unknown setup failure as the reporting cause without exposing it', async () => {
      const setupError = new Error('unexpected setup detail 0xdeadbeef');
      mockClientService.ensureInitialized = vi.fn(() => {
        throw setupError;
      });

      const result = await provider.closePosition({
        symbol: 'BTC',
        orderType: 'market',
      });

      expect(result).toStrictEqual({
        success: false,
        error: PERPS_ERROR_CODES.UNKNOWN_ERROR,
        errorCode: PERPS_ERROR_CODES.UNKNOWN_ERROR,
        errorDetails: {
          code: PERPS_ERROR_CODES.UNKNOWN_ERROR,
          provider: 'hyperliquid',
        },
      });
      expect(JSON.stringify(result)).not.toContain('0xdeadbeef');
      const reportedError = getProviderErrorCause(result);
      expect(reportedError?.message).toBe(PERPS_ERROR_CODES.UNKNOWN_ERROR);
      expect(reportedError?.cause).toBe(setupError);
    });

    it('handles short position close with TP/SL', async () => {
      // Mock short position with TP/SL
      mockClientService.getInfoClient = vi.fn().mockReturnValue({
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
                szi: '-0.1', // Short position
                entryPx: '50000',
                positionValue: '5000',
                unrealizedPnl: '-100',
                marginUsed: '500',
                leverage: { type: 'cross', value: 10 },
                liquidationPx: '55000',
                maxLeverage: 50,
                returnOnEquity: '-20',
                cumFunding: {
                  allTime: '10',
                  sinceOpen: '5',
                  sinceChange: '2',
                },
              },
              type: 'oneWay',
            },
          ],
        }),
        frontendOpenOrders: vi
          .fn()
          .mockResolvedValueOnce([
            // First call for getPositions - short position TP/SL
            {
              coin: 'BTC',
              oid: 3001,
              reduceOnly: true,
              isTrigger: true,
              orderType: 'Take Profit Market',
              triggerPx: '45000', // TP below entry for short
              isPositionTpsl: true,
            },
            {
              coin: 'BTC',
              oid: 3002,
              reduceOnly: true,
              isTrigger: true,
              orderType: 'Stop Market',
              triggerPx: '55000', // SL above entry for short
              isPositionTpsl: true,
            },
          ])
          .mockResolvedValueOnce([
            // Second call for closePosition TP/SL check
            {
              coin: 'BTC',
              oid: 3001,
              reduceOnly: true,
              isTrigger: true,
              orderType: 'Take Profit Market',
              triggerPx: '45000',
              isPositionTpsl: true,
              side: 'B',
            },
            {
              coin: 'BTC',
              oid: 3002,
              reduceOnly: true,
              isTrigger: true,
              orderType: 'Stop Market',
              triggerPx: '55000',
              isPositionTpsl: true,
              side: 'A',
            },
          ]),
        meta: vi.fn().mockResolvedValue({
          universe: [{ name: 'BTC', szDecimals: 3, maxLeverage: 50 }],
        }),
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
        perpDexs: vi.fn().mockResolvedValue([null]),
        allMids: vi.fn().mockResolvedValue({ BTC: '50000' }),
        referral: vi.fn().mockResolvedValue({
          referrerState: {
            stage: 'ready',
            data: { code: 'MMCSI' },
          },
        }),
        maxBuilderFee: vi.fn().mockResolvedValue(1),
      });

      const closeParams: ClosePositionParams = {
        symbol: 'BTC',
        orderType: 'market',
      };

      const result = await provider.closePosition(closeParams);

      expect(result.success).toBe(true);

      // Verify buy order is placed to close short (with HyperLiquid's short property names)
      expect(mockClientService.getExchangeClient().order).toHaveBeenCalledWith(
        expect.objectContaining({
          orders: [
            expect.objectContaining({
              b: true, // 'b' is the short form for 'isBuy' (Buy to close short)
              s: '0.1', // 's' is the short form for 'sz' (size)
              r: true, // 'r' is the short form for 'reduceOnly'
            }),
          ],
        }),
      );

      // TP/SL orders are automatically handled by Hyperliquid for short positions too
    });

    it('handles position close even if TP/SL info is unavailable', async () => {
      // Mock position exists with TP/SL in positions call
      mockClientService.getInfoClient = vi.fn().mockReturnValue({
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
                cumFunding: {
                  allTime: '10',
                  sinceOpen: '5',
                  sinceChange: '2',
                },
              },
              type: 'oneWay',
            },
          ],
        }),
        frontendOpenOrders: vi.fn().mockResolvedValueOnce([
          // First call for getPositions with TP/SL
          {
            coin: 'BTC',
            oid: 1001,
            reduceOnly: true,
            isTrigger: true,
            orderType: 'Take Profit Market',
            triggerPx: '55000',
            isPositionTpsl: true,
          },
        ]),
        meta: vi.fn().mockResolvedValue({
          universe: [{ name: 'BTC', szDecimals: 3, maxLeverage: 50 }],
        }),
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
        perpDexs: vi.fn().mockResolvedValue([null]),
        allMids: vi.fn().mockResolvedValue({ BTC: '50000' }),
        referral: vi.fn().mockResolvedValue({
          referrerState: {
            stage: 'ready',
            data: { code: 'MMCSI' },
          },
        }),
        maxBuilderFee: vi.fn().mockResolvedValue(1),
      });

      const closeParams: ClosePositionParams = {
        symbol: 'BTC',
        orderType: 'market',
      };

      const result = await provider.closePosition(closeParams);

      // Should succeed - TP/SL handling is automatic by Hyperliquid
      expect(result.success).toBe(true);
    });
  });

  // Regression coverage for TAT-3252: HyperLiquid rejects a reduce-only order
  // with "Reduce only order would increase position" whenever the submitted
  // size/side does not match the live position.
  describe('closePosition reduce-only safety', () => {
    /**
     * Build a position snapshot of the shape clients pass to closePosition.
     * @param overrides - Fields to override on the default BTC long.
     * @returns A position snapshot.
     */
    const createPositionSnapshot = (overrides: Partial<Position> = {}) => ({
      symbol: 'BTC',
      size: '0.1',
      entryPrice: '50000',
      positionValue: '5000',
      unrealizedPnl: '100',
      marginUsed: '500',
      leverage: { type: 'cross' as const, value: 10 },
      liquidationPrice: '45000',
      maxLeverage: 50,
      returnOnEquity: '20',
      cumulativeFunding: { allTime: '10', sinceOpen: '5', sinceChange: '2' },
      takeProfitCount: 0,
      stopLossCount: 0,
      ...overrides,
    });

    /**
     * Make the WebSocket position cache serve the given positions.
     * @param positions - Positions the cache should report as live.
     * @param coveredDexs - DEX identifiers the cache covers ('' is the main DEX).
     */
    const primePositionsCache = (
      positions: Position[],
      coveredDexs: string[] = [''],
    ) => {
      mockSubscriptionService.isPositionsCacheInitialized = vi
        .fn()
        .mockReturnValue(true);
      mockSubscriptionService.getCachedPositions = vi
        .fn()
        .mockReturnValue(positions);
      // Per-DEX slices are the store closePosition reads: a covered DEX returns
      // its own positions, an uncovered one returns null
      mockSubscriptionService.getCachedPositionsForDex = vi
        .fn()
        .mockImplementation((dexName: string) =>
          coveredDexs.includes(dexName)
            ? positions.filter(
                (pos) =>
                  (pos.symbol.split(':')[1] ? pos.symbol.split(':')[0] : '') ===
                  dexName,
              )
            : null,
        );
    };

    /**
     * Read the main order submitted to the exchange.
     * @returns The submitted SDK order.
     */
    const getSubmittedOrder = () =>
      (mockClientService.getExchangeClient().order as Mock).mock.calls[0][0]
        .orders[0];

    it('uses the live position size when the provided snapshot is stale', async () => {
      // Snapshot says 0.1 BTC, but a concurrent TP/SL fill left only 0.04
      primePositionsCache([createPositionSnapshot({ size: '0.04' })]);

      const result = await provider.closePosition({
        symbol: 'BTC',
        orderType: 'market',
        position: createPositionSnapshot(),
      });

      expect(result.success).toBe(true);
      expect(getSubmittedOrder()).toMatchObject({
        b: false, // sell to close a long
        s: '0.04',
        r: true,
      });
    });

    it('uses the live position side when the snapshot direction is stale', async () => {
      // Snapshot says long, but the position has since flipped short
      primePositionsCache([createPositionSnapshot({ size: '-0.05' })]);

      const result = await provider.closePosition({
        symbol: 'BTC',
        orderType: 'market',
        position: createPositionSnapshot({ size: '0.1' }),
      });

      expect(result.success).toBe(true);
      expect(getSubmittedOrder()).toMatchObject({
        b: true, // buy to close a short
        s: '0.05',
        r: true,
      });
    });

    it('revalidates against the per-DEX slice, not a frozen aggregate, after a reconnect', async () => {
      // After a WebSocket reconnect the initialized-DEX set is reset without
      // clearing the caches, so the aggregate stays at its pre-reconnect contents
      // until every expected DEX republishes while the per-DEX slices keep
      // updating. Reading the aggregate here reused a stale size.
      mockSubscriptionService.isPositionsCacheInitialized = vi
        .fn()
        .mockReturnValue(true);
      // Frozen aggregate: pre-reconnect 0.1 BTC
      mockSubscriptionService.getCachedPositions = vi
        .fn()
        .mockReturnValue([createPositionSnapshot({ size: '0.1' })]);
      // Fresh per-DEX slice: a TP/SL fill left 0.03 BTC
      mockSubscriptionService.getCachedPositionsForDex = vi
        .fn()
        .mockImplementation((dexName: string) =>
          dexName === '' ? [createPositionSnapshot({ size: '0.03' })] : null,
        );

      const result = await provider.closePosition({
        symbol: 'BTC',
        orderType: 'market',
        position: createPositionSnapshot({ size: '0.1' }),
      });

      expect(result.success).toBe(true);
      expect(getSubmittedOrder()).toMatchObject({ s: '0.03', r: true });
    });

    it('does not fail a close for a position missing only from a frozen aggregate', async () => {
      // Same reconnect window, opposite direction: the position is absent from
      // the stale aggregate but present in its DEX's fresh slice. Deciding
      // coverage from the per-DEX map while reading the aggregate threw
      // "No position found" for a position that is open.
      mockSubscriptionService.isPositionsCacheInitialized = vi
        .fn()
        .mockReturnValue(true);
      mockSubscriptionService.getCachedPositions = vi.fn().mockReturnValue([]);
      mockSubscriptionService.getCachedPositionsForDex = vi
        .fn()
        .mockImplementation((dexName: string) =>
          dexName === '' ? [createPositionSnapshot({ size: '0.05' })] : null,
        );

      const result = await provider.closePosition({
        symbol: 'BTC',
        orderType: 'market',
        position: createPositionSnapshot({ size: '0.1' }),
      });

      expect(result.success).toBe(true);
      expect(getSubmittedOrder()).toMatchObject({ s: '0.05', r: true });
    });

    it('fails fast without submitting an order or a REST lookup when the position is already closed', async () => {
      // Cache is initialized and no longer holds BTC: the position is gone
      // (e.g. a double-tapped close), so the reduce-only order must not be sent
      primePositionsCache([createPositionSnapshot({ symbol: 'ETH' })]);
      const getPositionsSpy = vi.spyOn(provider, 'getPositions');

      const result = await provider.closePosition({
        symbol: 'BTC',
        orderType: 'market',
        position: createPositionSnapshot(),
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe(PERPS_ERROR_CODES.POSITION_NOT_FOUND);
      expect(
        mockClientService.getExchangeClient().order,
      ).not.toHaveBeenCalled();
      // No REST fallback: the cache is the freshest source, and a request here
      // is exactly the 429 pressure the snapshot shortcut exists to avoid
      expect(getPositionsSpy).not.toHaveBeenCalled();
    });

    it('clamps a requested close size to the live position size', async () => {
      primePositionsCache([createPositionSnapshot({ size: '0.1' })]);

      const result = await provider.closePosition({
        symbol: 'BTC',
        orderType: 'market',
        size: '0.2', // larger than the position
        currentPrice: 50000,
        position: createPositionSnapshot({ size: '0.1' }),
      });

      expect(result.success).toBe(true);
      expect(getSubmittedOrder()).toMatchObject({ s: '0.1', r: true });
    });

    it('rejects a non-positive close size instead of closing the whole position', async () => {
      primePositionsCache([createPositionSnapshot({ size: '0.1' })]);

      const result = await provider.closePosition({
        symbol: 'BTC',
        orderType: 'market',
        size: '0', // a caller-side formatting slip must not liquidate 0.1 BTC
        usdAmount: '2500',
        currentPrice: 50000,
        position: createPositionSnapshot({ size: '0.1' }),
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe(PERPS_ERROR_CODES.ORDER_SIZE_POSITIVE);
      expect(
        mockClientService.getExchangeClient().order,
      ).not.toHaveBeenCalled();
    });

    it('rejects a non-numeric close size', async () => {
      primePositionsCache([createPositionSnapshot({ size: '0.1' })]);

      const result = await provider.closePosition({
        symbol: 'BTC',
        orderType: 'market',
        size: 'abc',
        currentPrice: 50000,
        position: createPositionSnapshot({ size: '0.1' }),
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe(PERPS_ERROR_CODES.ORDER_SIZE_POSITIVE);
      expect(
        mockClientService.getExchangeClient().order,
      ).not.toHaveBeenCalled();
    });

    it('treats an empty close size as a full close', async () => {
      // Mobile sends `size: sizeToClose || ''` for 100% closes
      primePositionsCache([createPositionSnapshot({ size: '0.1' })]);

      const result = await provider.closePosition({
        symbol: 'BTC',
        orderType: 'market',
        size: '',
        position: createPositionSnapshot({ size: '0.1' }),
      });

      expect(result.success).toBe(true);
      expect(getSubmittedOrder()).toMatchObject({ s: '0.1', r: true });
    });

    it('submits a full close when the local price snapshot is stale', async () => {
      // A full close submits the exact live size rather than a USD-derived one.
      // The venue-side slippage-capped price remains the execution protection,
      // so the redundant local snapshot guard is skipped.
      primePositionsCache([createPositionSnapshot({ size: '0.1' })]);

      const result = await provider.closePosition({
        symbol: 'BTC',
        orderType: 'market',
        priceAtCalculation: 50000,
        maxSlippageBps: 300,
        currentPrice: 40000,
        position: createPositionSnapshot({ size: '0.1' }),
      });

      expect(result.success).toBe(true);
      expect(getSubmittedOrder()).toMatchObject({
        p: '38800',
        s: '0.1',
        r: true,
      });
    });

    it('submits the exact live size for a full close inside maxSlippageBps', async () => {
      // 100 bps of drift against a 300 bps cap: the guard passes and the close
      // still submits exactly the live position size
      primePositionsCache([createPositionSnapshot({ size: '0.1' })]);

      const result = await provider.closePosition({
        symbol: 'BTC',
        orderType: 'market',
        priceAtCalculation: 50000,
        maxSlippageBps: 300,
        currentPrice: 49500,
        position: createPositionSnapshot({ size: '0.1' }),
      });

      expect(result.success).toBe(true);
      expect(getSubmittedOrder()).toMatchObject({ s: '0.1', r: true });
    });

    it('caps a partial close at the clamped size when usdAmount implies more', async () => {
      // 98% close priced at 50000, submitted after a 2.5% adverse move: the USD
      // amount implies 0.1005 BTC, above both the request and the position
      primePositionsCache([createPositionSnapshot({ size: '0.1' })]);

      const result = await provider.closePosition({
        symbol: 'BTC',
        orderType: 'market',
        size: '0.098',
        usdAmount: '4900',
        priceAtCalculation: 50000,
        currentPrice: 48750,
        position: createPositionSnapshot({ size: '0.1' }),
      });

      expect(result.success).toBe(true);
      expect(getSubmittedOrder()).toMatchObject({ s: '0.098', r: true });
    });

    it('revalidates against a live slice while the aggregate flag is still false', async () => {
      // isPositionsCacheInitialized() only flips once EVERY expected DEX has
      // published, so during a staggered start or reconnect it reads false while
      // this symbol's own slice is already live. Gating revalidation on it
      // suppressed the fresher answer and submitted the stale snapshot size.
      mockSubscriptionService.isPositionsCacheInitialized = vi
        .fn()
        .mockReturnValue(false);
      mockSubscriptionService.getCachedPositionsForDex = vi
        .fn()
        .mockImplementation((dexName: string) =>
          dexName === '' ? [createPositionSnapshot({ size: '0.03' })] : null,
        );

      const result = await provider.closePosition({
        symbol: 'BTC',
        orderType: 'market',
        position: createPositionSnapshot({ size: '0.1' }),
      });

      expect(result.success).toBe(true);
      expect(getSubmittedOrder()).toMatchObject({ s: '0.03', r: true });
    });

    it('uses the target-DEX REST position when the WebSocket slice is unavailable', async () => {
      mockClientService.getInfoClient = vi.fn().mockReturnValue(
        createMockInfoClient({
          clearinghouseState: vi.fn().mockResolvedValue({
            marginSummary: { totalMarginUsed: '200', accountValue: '10200' },
            withdrawable: '10000',
            assetPositions: [
              {
                position: {
                  coin: 'BTC',
                  szi: '0.04',
                  entryPx: '50000',
                  positionValue: '2000',
                  unrealizedPnl: '20',
                  marginUsed: '200',
                  leverage: { type: 'cross', value: 10 },
                  liquidationPx: '45000',
                },
                type: 'oneWay',
              },
            ],
          }),
        }),
      );

      const result = await provider.closePosition({
        symbol: 'BTC',
        orderType: 'market',
        position: createPositionSnapshot({ size: '0.07' }),
      });

      expect(result.success).toBe(true);
      expect(getSubmittedOrder()).toMatchObject({ s: '0.04', r: true });
      expect(mockClientService.getInfoClient).toHaveBeenCalledWith({
        useHttp: true,
      });
    });

    it('fetches live positions for a symbol whose DEX the cache does not cover', async () => {
      // HIP-3 DEXs are only in the cache while their subscriptions are active, so
      // a missing entry there proves nothing: fetch fresh data instead of
      // blocking the close or trusting the snapshot. The REST position is 8, not
      // the snapshot's 10.
      const hip3Provider = createTestProvider({
        hip3Enabled: true,
        allowlistMarkets: ['xyz:*'],
        useUnifiedAccount: true,
      });
      // Cache is initialized and covers the main DEX only
      primePositionsCache([createPositionSnapshot({ size: '0.1' })], ['']);
      const mockOrder = vi.fn().mockResolvedValue({
        status: 'ok',
        response: { data: { statuses: [{ resting: { oid: 123 } }] } },
      });
      mockClientService.getInfoClient = vi.fn().mockReturnValue(
        createMockInfoClient({
          clearinghouseState: vi
            .fn()
            .mockImplementation((params?: { user?: string; dex?: string }) =>
              Promise.resolve({
                marginSummary: {
                  totalMarginUsed: '100',
                  accountValue: '1000',
                },
                withdrawable: '900',
                assetPositions:
                  params?.dex === 'xyz'
                    ? [
                        {
                          position: {
                            coin: 'xyz:STOCK1',
                            szi: '8',
                            entryPx: '95',
                            positionValue: '800',
                            unrealizedPnl: '40',
                            marginUsed: '80',
                            leverage: { type: 'isolated', value: 5 },
                            liquidationPx: '70',
                            maxLeverage: 20,
                            returnOnEquity: '10',
                            cumFunding: {
                              allTime: '0',
                              sinceOpen: '0',
                              sinceChange: '0',
                            },
                          },
                          type: 'oneWay',
                        },
                      ]
                    : [],
                crossMarginSummary: {
                  accountValue: '1000',
                  totalMarginUsed: '100',
                },
              }),
            ),
          perpDexs: vi
            .fn()
            .mockResolvedValue([null, { name: 'xyz', url: 'https://xyz.com' }]),
          meta: vi.fn().mockImplementation((params?: { dex?: string }) =>
            params?.dex === 'xyz'
              ? Promise.resolve({
                  universe: [
                    { name: 'xyz:STOCK1', szDecimals: 2, maxLeverage: 20 },
                  ],
                  collateralToken: 0, // USDC, so the collateral gate passes
                })
              : Promise.resolve({
                  universe: [{ name: 'BTC', szDecimals: 3, maxLeverage: 50 }],
                }),
          ),
          metaAndAssetCtxs: vi
            .fn()
            .mockImplementation((params?: { dex?: string }) =>
              params?.dex === 'xyz'
                ? Promise.resolve([
                    {
                      universe: [
                        { name: 'xyz:STOCK1', szDecimals: 2, maxLeverage: 20 },
                      ],
                      collateralToken: 0,
                    },
                    [
                      {
                        funding: '0.0001',
                        openInterest: '100',
                        prevDayPx: '95',
                        dayNtlVlm: '10000',
                        markPx: '100',
                        midPx: '100',
                        oraclePx: '100',
                      },
                    ],
                  ])
                : Promise.resolve([
                    {
                      universe: [
                        { name: 'BTC', szDecimals: 3, maxLeverage: 50 },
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
                    ],
                  ]),
            ),
          allMids: vi
            .fn()
            .mockImplementation((params?: { dex?: string }) =>
              params?.dex === 'xyz'
                ? Promise.resolve({ 'xyz:STOCK1': '100' })
                : Promise.resolve({ BTC: '50000' }),
            ),
        }),
      );
      mockClientService.getExchangeClient = vi
        .fn()
        .mockReturnValue(createMockExchangeClient({ order: mockOrder }));

      const result = await hip3Provider.closePosition({
        symbol: 'xyz:STOCK1',
        orderType: 'market',
        position: createPositionSnapshot({
          symbol: 'xyz:STOCK1',
          size: '10',
          marginUsed: '100',
        }),
      });

      expect(result.success).toBe(true);
      expect(mockOrder).toHaveBeenCalledWith(
        expect.objectContaining({
          orders: [expect.objectContaining({ s: '8', r: true })],
        }),
      );
    });

    it('uses the live position when the target DEX answers the uncovered-DEX lookup', async () => {
      // A dropped main-DEX re-subscription still leaves the aggregate marked as
      // initialized, so a cache miss there must not fail a closable position: the
      // DEX is queried directly and its live 0.1 BTC wins over the 0.07 snapshot
      primePositionsCache([], []);

      const result = await provider.closePosition({
        symbol: 'BTC',
        orderType: 'market',
        position: createPositionSnapshot({ size: '0.07' }),
      });

      expect(result.success).toBe(true);
      expect(getSubmittedOrder()).toMatchObject({ s: '0.1', r: true });
    });

    it('fails when the target DEX answers with zero positions', async () => {
      // A successful clearinghouseState response holding no positions at all
      // proves the position is closed. Reusing the snapshot here would submit
      // exactly the stale reduce-only order this ticket exists to prevent.
      primePositionsCache([], []);
      mockClientService.getInfoClient = vi.fn().mockReturnValue(
        createMockInfoClient({
          clearinghouseState: vi.fn().mockResolvedValue({
            marginSummary: { totalMarginUsed: '0', accountValue: '10000' },
            withdrawable: '10000',
            assetPositions: [],
            crossMarginSummary: { accountValue: '10000', totalMarginUsed: '0' },
          }),
        }),
      );

      const result = await provider.closePosition({
        symbol: 'BTC',
        orderType: 'market',
        position: createPositionSnapshot({ size: '0.07' }),
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe(PERPS_ERROR_CODES.POSITION_NOT_FOUND);
      expect(
        mockClientService.getExchangeClient().order,
      ).not.toHaveBeenCalled();
    });

    it('fails when the target DEX answers without the position but holds others', async () => {
      // ETH came back from the same (main) DEX, which proves that DEX's query ran
      // and BTC really is closed
      primePositionsCache([], []);
      mockClientService.getInfoClient = vi.fn().mockReturnValue(
        createMockInfoClient({
          clearinghouseState: vi.fn().mockResolvedValue({
            marginSummary: { totalMarginUsed: '450', accountValue: '10450' },
            withdrawable: '10000',
            assetPositions: [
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
                },
                type: 'oneWay',
              },
            ],
            crossMarginSummary: {
              accountValue: '10450',
              totalMarginUsed: '450',
            },
          }),
        }),
      );

      const result = await provider.closePosition({
        symbol: 'BTC',
        orderType: 'market',
        position: createPositionSnapshot({ size: '0.07' }),
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe(PERPS_ERROR_CODES.POSITION_NOT_FOUND);
      expect(
        mockClientService.getExchangeClient().order,
      ).not.toHaveBeenCalled();
    });

    it('reports provider unavailable when the target DEX query fails', async () => {
      primePositionsCache([], []);
      mockClientService.getInfoClient = vi.fn().mockReturnValue(
        createMockInfoClient({
          clearinghouseState: vi
            .fn()
            .mockRejectedValue(new Error('429 Too Many Requests')),
        }),
      );

      const result = await provider.closePosition({
        symbol: 'BTC',
        orderType: 'market',
        currentPrice: 50000,
        position: createPositionSnapshot({ size: '0.07' }),
      });

      expect(result).toStrictEqual({
        success: false,
        error: PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE,
        errorCode: PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE,
        errorDetails: {
          code: PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE,
          provider: 'hyperliquid',
        },
      });
      expect(
        mockClientService.getExchangeClient().order,
      ).not.toHaveBeenCalled();
    });

    it('reports provider unavailable when the HIP-3 target DEX query fails', async () => {
      primePositionsCache([], []);
      const hip3Provider = createTestProvider({
        hip3Enabled: true,
        allowlistMarkets: ['xyz:*'],
        useUnifiedAccount: true,
      });
      vi.spyOn(hip3Provider, 'getPositions').mockResolvedValue([
        createPositionSnapshot({ symbol: 'BTC' }),
      ]);
      const mockOrder = vi.fn().mockResolvedValue({
        status: 'ok',
        response: { data: { statuses: [{ resting: { oid: 321 } }] } },
      });
      mockClientService.getInfoClient = vi.fn().mockReturnValue(
        createMockInfoClient({
          // The xyz DEX query fails; the main DEX would answer, but that says
          // nothing about xyz
          clearinghouseState: vi.fn().mockImplementation(function (params?: {
            dex?: string;
          }) {
            return params?.dex === 'xyz'
              ? Promise.reject(new Error('429 Too Many Requests'))
              : Promise.resolve({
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
          perpDexs: vi
            .fn()
            .mockResolvedValue([null, { name: 'xyz', url: 'https://xyz.com' }]),
          meta: vi.fn().mockImplementation((params?: { dex?: string }) =>
            params?.dex === 'xyz'
              ? Promise.resolve({
                  universe: [
                    { name: 'xyz:STOCK1', szDecimals: 2, maxLeverage: 20 },
                  ],
                  collateralToken: 0,
                })
              : Promise.resolve({
                  universe: [{ name: 'BTC', szDecimals: 3, maxLeverage: 50 }],
                }),
          ),
          metaAndAssetCtxs: vi
            .fn()
            .mockImplementation((params?: { dex?: string }) =>
              params?.dex === 'xyz'
                ? Promise.resolve([
                    {
                      universe: [
                        { name: 'xyz:STOCK1', szDecimals: 2, maxLeverage: 20 },
                      ],
                      collateralToken: 0,
                    },
                    [
                      {
                        funding: '0.0001',
                        openInterest: '100',
                        prevDayPx: '95',
                        dayNtlVlm: '10000',
                        markPx: '100',
                        midPx: '100',
                        oraclePx: '100',
                      },
                    ],
                  ])
                : Promise.resolve([
                    {
                      universe: [
                        { name: 'BTC', szDecimals: 3, maxLeverage: 50 },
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
                    ],
                  ]),
            ),
          allMids: vi
            .fn()
            .mockImplementation((params?: { dex?: string }) =>
              params?.dex === 'xyz'
                ? Promise.resolve({ 'xyz:STOCK1': '100' })
                : Promise.resolve({ BTC: '50000' }),
            ),
        }),
      );
      mockClientService.getExchangeClient = vi
        .fn()
        .mockReturnValue(createMockExchangeClient({ order: mockOrder }));

      const result = await hip3Provider.closePosition({
        symbol: 'xyz:STOCK1',
        orderType: 'market',
        position: createPositionSnapshot({
          symbol: 'xyz:STOCK1',
          size: '10',
          marginUsed: '100',
        }),
      });

      expect(result).toStrictEqual({
        success: false,
        error: PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE,
        errorCode: PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE,
        errorDetails: {
          code: PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE,
          provider: 'hyperliquid',
        },
      });
      expect(mockOrder).not.toHaveBeenCalled();
    });

    it('keeps the clamp when a partial close also carries usdAmount', async () => {
      // The ticket's scenario for the flow clients actually use: a 50% market
      // close sends size *and* usdAmount alongside a snapshot that a TP/SL fill
      // has already invalidated. usdAmount is the source of truth in
      // placeOrder, so it must not resurrect the pre-clamp size (0.05 > 0.04).
      primePositionsCache([createPositionSnapshot({ size: '0.04' })]);

      const result = await provider.closePosition({
        symbol: 'BTC',
        orderType: 'market',
        size: '0.05',
        usdAmount: '2500',
        currentPrice: 50000,
        position: createPositionSnapshot({ size: '0.1' }),
      });

      expect(result.success).toBe(true);
      expect(getSubmittedOrder()).toMatchObject({ s: '0.04', r: true });
    });

    it('clamps a close of the entire position requested by explicit size', async () => {
      // size === position size is a 100% close, so usdAmount must not be able to
      // recompute it upward either
      primePositionsCache([createPositionSnapshot({ size: '0.1' })]);

      const result = await provider.closePosition({
        symbol: 'BTC',
        orderType: 'market',
        size: '0.1',
        usdAmount: '5000.5', // would recompute to 0.10001
        currentPrice: 50000,
        position: createPositionSnapshot({ size: '0.1' }),
      });

      expect(result.success).toBe(true);
      expect(getSubmittedOrder()).toMatchObject({ s: '0.1', r: true });
    });

    it('submits the exact position size for a full close instead of a USD-derived size', async () => {
      // usdAmount / currentPrice rounds to 0.1 but leaves the notional below
      // the requested USD, which previously added a whole size increment and
      // submitted 0.101 for a 0.1 position.
      primePositionsCache([createPositionSnapshot({ size: '0.1' })]);

      const result = await provider.closePosition({
        symbol: 'BTC',
        orderType: 'market',
        usdAmount: '5000.5',
        priceAtCalculation: 50000,
        currentPrice: 50000,
        position: createPositionSnapshot({ size: '0.1' }),
      });

      expect(result.success).toBe(true);
      expect(getSubmittedOrder()).toMatchObject({ s: '0.1', r: true });
    });

    it('never rounds a partial close size up to meet the requested USD', async () => {
      primePositionsCache([createPositionSnapshot({ size: '0.1' })]);

      const result = await provider.closePosition({
        symbol: 'BTC',
        orderType: 'market',
        size: '0.05',
        usdAmount: '2500.4', // implies 0.050008 BTC at 50000
        currentPrice: 50000,
        position: createPositionSnapshot({ size: '0.1' }),
      });

      expect(result.success).toBe(true);
      expect(getSubmittedOrder()).toMatchObject({ s: '0.05', r: true });
    });

    it('does not retry a close rejected for the $10 minimum with a larger size', async () => {
      // A close keeps the venue's minimum-value error: it is neither
      // resubmitted nor retyped.
      primePositionsCache([createPositionSnapshot({ size: '0.1' })]);
      mockClientService.getExchangeClient = vi.fn().mockReturnValue({
        ...createMockExchangeClient(),
        order: vi
          .fn()
          .mockRejectedValue(new Error('Order must have minimum value of $10')),
      });

      const result = await provider.closePosition({
        symbol: 'BTC',
        orderType: 'market',
        position: createPositionSnapshot({ size: '0.1' }),
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe(PERPS_ERROR_CODES.ORDER_SIZE_MIN);
      expect(result.errorCode).toBe(PERPS_ERROR_CODES.ORDER_SIZE_MIN);
      expect(mockClientService.getExchangeClient().order).toHaveBeenCalledTimes(
        1,
      );
    });

    it('does not retry a partial close rejected for the $10 minimum either', async () => {
      // A partial close is capped at the size the caller asked to close, so it
      // surfaces the venue's minimum-value error rather than resubmitting.
      primePositionsCache([
        createPositionSnapshot({ symbol: 'ETH', size: '1.5' }),
      ]);
      mockClientService.getExchangeClient = vi.fn().mockReturnValue({
        ...createMockExchangeClient(),
        order: vi
          .fn()
          .mockRejectedValue(new Error('Order must have minimum value of $10')),
      });

      const result = await provider.closePosition({
        symbol: 'ETH',
        orderType: 'market',
        size: '0.0034', // ~$10 of a $4500 position
        usdAmount: '10.20',
        currentPrice: 3000,
        position: createPositionSnapshot({ symbol: 'ETH', size: '1.5' }),
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe(PERPS_ERROR_CODES.ORDER_SIZE_MIN);
      expect(result.errorCode).toBe(PERPS_ERROR_CODES.ORDER_SIZE_MIN);
      expect(mockClientService.getExchangeClient().order).toHaveBeenCalledTimes(
        1,
      );
    });

    it('rejects a reduce-only close whose size floors to zero', async () => {
      // One BTC size increment (0.001) is worth $50, so a $10 partial close
      // cannot be expressed; surface a size error rather than submitting "0"
      primePositionsCache([createPositionSnapshot({ size: '0.1' })]);

      const result = await provider.closePosition({
        symbol: 'BTC',
        orderType: 'market',
        size: '0.0002',
        usdAmount: '10.00',
        currentPrice: 50000,
        position: createPositionSnapshot({ size: '0.1' }),
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe(PERPS_ERROR_CODES.ORDER_SIZE_POSITIVE);
      expect(
        mockClientService.getExchangeClient().order,
      ).not.toHaveBeenCalled();
    });

    // Regression coverage for TAT-3873 ("No position found on close and TP/SL"),
    // close half. A snapshot-less lookup used the aggregate cache, so a position
    // opened after reconnect could be reported missing while its own DEX slice
    // already held the live position.
    it('closes a position the frozen aggregate omits when no snapshot is supplied', async () => {
      const infoClient = mockClientService.getInfoClient();
      mockSubscriptionService.isPositionsCacheInitialized = vi
        .fn()
        .mockReturnValue(true);
      // Frozen aggregate: never saw the position opened after the reconnect
      mockSubscriptionService.getCachedPositions = vi.fn().mockReturnValue([]);
      // Fresh per-DEX slice holds it
      mockSubscriptionService.getCachedPositionsForDex = vi
        .fn()
        .mockImplementation((dexName: string) =>
          dexName === '' ? [createPositionSnapshot({ size: '0.06' })] : null,
        );

      const result = await provider.closePosition({
        symbol: 'BTC',
        orderType: 'market',
      });

      expect(result.success).toBe(true);
      expect(getSubmittedOrder()).toMatchObject({ s: '0.06', r: true });
      expect(infoClient.clearinghouseState).not.toHaveBeenCalled();
    });

    it('uses target-DEX REST when no current slice exists', async () => {
      const infoClient = mockClientService.getInfoClient();
      mockSubscriptionService.getCachedPositionsForDex = vi
        .fn()
        .mockReturnValue(null);
      mockSubscriptionService.getCachedPositions = vi
        .fn()
        .mockReturnValue([createPositionSnapshot({ size: '-0.08' })]);

      const result = await provider.closePosition({
        symbol: 'BTC',
        orderType: 'market',
      });

      expect(result.success).toBe(true);
      expect(getSubmittedOrder()).toMatchObject({
        b: false,
        s: '0.1',
        r: true,
      });
      expect(mockClientService.getInfoClient).toHaveBeenCalledWith({
        useHttp: true,
      });
      expect(infoClient.clearinghouseState).toHaveBeenCalled();
    });

    it('does not report a position closed when its target-DEX REST query fails', async () => {
      mockSubscriptionService.getCachedPositionsForDex = vi
        .fn()
        .mockReturnValue(null);
      mockClientService.getInfoClient = vi.fn().mockReturnValue(
        createMockInfoClient({
          clearinghouseState: vi
            .fn()
            .mockRejectedValue(new Error('REST unavailable')),
        }),
      );

      const result = await provider.closePosition({
        symbol: 'BTC',
        orderType: 'market',
      });

      expect(result).toStrictEqual({
        success: false,
        error: PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE,
        errorCode: PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE,
        errorDetails: {
          code: PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE,
          provider: 'hyperliquid',
        },
      });
      expect(
        mockClientService.getExchangeClient().order,
      ).not.toHaveBeenCalled();
    });

    it('still reports no position when both the aggregate and the fresh slice agree it is gone', async () => {
      // The guard must keep failing closed: a genuinely closed position must
      // not be turned into an order by the refresh above.
      mockSubscriptionService.isPositionsCacheInitialized = vi
        .fn()
        .mockReturnValue(true);
      mockSubscriptionService.getCachedPositions = vi.fn().mockReturnValue([]);
      mockSubscriptionService.getCachedPositionsForDex = vi
        .fn()
        .mockImplementation((dexName: string) => (dexName === '' ? [] : null));

      const result = await provider.closePosition({
        symbol: 'BTC',
        orderType: 'market',
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe(PERPS_ERROR_CODES.POSITION_NOT_FOUND);
      expect(
        mockClientService.getExchangeClient().order,
      ).not.toHaveBeenCalled();
    });

    it('closes a HIP-3 position the frozen aggregate has never seen', async () => {
      // The aggregate has never seen this DEX at all, so a sweep derived from
      // the aggregate's own symbols would not consult the xyz slice and the
      // close would fail with POSITION_NOT_FOUND for an open position.
      const hip3Provider = createTestProvider({
        hip3Enabled: true,
        allowlistMarkets: ['xyz:*'],
        useUnifiedAccount: true,
        initialAssetMapping: [
          ['BTC', 0],
          ['xyz:STOCK1', 110000],
        ],
      });
      mockSubscriptionService.isPositionsCacheInitialized = vi
        .fn()
        .mockReturnValue(true);
      mockSubscriptionService.getCachedPositions = vi.fn().mockReturnValue([]);
      mockSubscriptionService.getCachedPositionsForDex = vi
        .fn()
        .mockImplementation((dexName: string) =>
          dexName === 'xyz'
            ? [
                createPositionSnapshot({
                  symbol: 'xyz:STOCK1',
                  size: '8',
                  marginUsed: '100',
                }),
              ]
            : [],
        );
      const mockOrder = vi.fn().mockResolvedValue({
        status: 'ok',
        response: { data: { statuses: [{ filled: {} }] } },
      });
      mockClientService.getInfoClient = vi.fn().mockReturnValue(
        createMockInfoClient({
          perpDexs: vi
            .fn()
            .mockResolvedValue([null, { name: 'xyz', url: 'https://xyz.com' }]),
          meta: vi.fn().mockImplementation((params?: { dex?: string }) =>
            params?.dex === 'xyz'
              ? Promise.resolve({
                  universe: [
                    { name: 'xyz:STOCK1', szDecimals: 2, maxLeverage: 20 },
                  ],
                  collateralToken: 0,
                })
              : Promise.resolve({
                  universe: [{ name: 'BTC', szDecimals: 3, maxLeverage: 50 }],
                }),
          ),
          // buildAssetMapping populates the meta cache from here, and that
          // cache wins over meta() on the close path.
          metaAndAssetCtxs: vi
            .fn()
            .mockImplementation((params?: { dex?: string }) =>
              params?.dex === 'xyz'
                ? Promise.resolve([
                    {
                      universe: [
                        { name: 'xyz:STOCK1', szDecimals: 2, maxLeverage: 20 },
                      ],
                      collateralToken: 0,
                    },
                    [
                      {
                        funding: '0.0001',
                        openInterest: '100',
                        prevDayPx: '95',
                        dayNtlVlm: '10000',
                        markPx: '100',
                        midPx: '100',
                        oraclePx: '100',
                      },
                    ],
                  ])
                : Promise.resolve([
                    {
                      universe: [
                        { name: 'BTC', szDecimals: 3, maxLeverage: 50 },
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
                    ],
                  ]),
            ),
          allMids: vi
            .fn()
            .mockImplementation((params?: { dex?: string }) =>
              params?.dex === 'xyz'
                ? Promise.resolve({ 'xyz:STOCK1': '100' })
                : Promise.resolve({ BTC: '50000' }),
            ),
        }),
      );
      mockClientService.getExchangeClient = vi
        .fn()
        .mockReturnValue(createMockExchangeClient({ order: mockOrder }));

      const result = await hip3Provider.closePosition({
        symbol: 'xyz:STOCK1',
        orderType: 'market',
      });

      expect(result.success).toBe(true);
      expect(mockOrder.mock.calls[0][0].orders[0]).toMatchObject({
        s: '8',
        r: true,
      });
    });

    it('keeps a grid-aligned close size intact despite floating point error', async () => {
      // 0.123 * 1000 === 122.99999999999999, so a naive truncation would drop a
      // whole increment and leave dust behind.
      primePositionsCache([createPositionSnapshot({ size: '0.123' })]);

      const result = await provider.closePosition({
        symbol: 'BTC',
        orderType: 'market',
        position: createPositionSnapshot({ size: '0.123' }),
      });

      expect(result.success).toBe(true);
      expect(getSubmittedOrder()).toMatchObject({ s: '0.123', r: true });
    });
  });

  // Regression coverage for the batch half of TAT-3252. closePosition moved to
  // the per-DEX slices, but closePositions kept reading the aggregate through
  // getPositions(), so the same reconnect window that produced a stale size or
  // a spurious "already closed" on a single close still reached the batch path.
  describe('closePositions reduce-only safety', () => {
    /**
     * Build a position of the shape the WebSocket caches hold.
     * @param overrides - Fields to override on the default BTC long.
     * @returns A cached position.
     */
    const createCachedPosition = (overrides: Partial<Position> = {}) => ({
      symbol: 'BTC',
      size: '0.1',
      entryPrice: '50000',
      positionValue: '5000',
      unrealizedPnl: '100',
      marginUsed: '500',
      leverage: { type: 'cross' as const, value: 10 },
      liquidationPrice: '45000',
      maxLeverage: 50,
      returnOnEquity: '20',
      cumulativeFunding: { allTime: '10', sinceOpen: '5', sinceChange: '2' },
      takeProfitCount: 0,
      stopLossCount: 0,
      ...overrides,
    });

    /**
     * Reproduce the post-reconnect window: the aggregate is frozen at its
     * pre-reconnect contents while the per-DEX slices keep updating.
     * @param aggregate - Positions the frozen aggregate still reports.
     * @param perDex - Positions the fresh main-DEX slice reports.
     */
    const primeFrozenAggregate = (
      aggregate: Position[] | null,
      perDex: Position[],
    ) => {
      mockSubscriptionService.isPositionsCacheInitialized = vi
        .fn()
        .mockReturnValue(true);
      mockSubscriptionService.getCachedPositions = vi
        .fn()
        .mockReturnValue(aggregate);
      mockSubscriptionService.getFreshPositionsForAllDexs = vi
        .fn()
        .mockReturnValue(perDex);
      mockSubscriptionService.getCachedPositionsForDex = vi
        .fn()
        .mockImplementation((dexName: string) =>
          dexName === '' ? perDex : null,
        );
    };

    /**
     * Read the orders submitted by the batch close.
     * @returns The submitted SDK orders.
     */
    const getSubmittedOrders = () =>
      (mockClientService.getExchangeClient().order as Mock).mock.calls[0][0]
        .orders;

    beforeEach(() => {
      mockClientService.getInfoClient = vi.fn().mockReturnValue(
        createMockInfoClient({
          meta: vi.fn().mockResolvedValue({
            universe: [{ name: 'BTC', szDecimals: 3, maxLeverage: 50 }],
          }),
          allMids: vi.fn().mockResolvedValue({ BTC: '50000' }),
        }),
      );
      mockClientService.getExchangeClient = vi.fn().mockReturnValue(
        createMockExchangeClient({
          order: vi.fn().mockResolvedValue({
            status: 'ok',
            response: { data: { statuses: [{ filled: {} }] } },
          }),
        }),
      );
    });

    it('closes only the tagged symbol instead of every cached position', async () => {
      primeFrozenAggregate(null, [
        createCachedPosition({ size: '0.1', symbol: 'BTC' }),
        createCachedPosition({ size: '2', symbol: 'ETH' }),
      ]);

      const result = await provider.closePositions({
        targets: [{ symbol: 'BTC', providerId: 'hyperliquid' }],
      });

      expect(result.success).toBe(true);
      expect(result.successCount).toBe(1);
      expect(getSubmittedOrders()).toEqual([
        expect.objectContaining({ s: '0.1', r: true }),
      ]);
    });

    it('does not submit a close when every target names another venue', async () => {
      primeFrozenAggregate(null, [createCachedPosition({ size: '0.1' })]);

      const result = await provider.closePositions({
        targets: [{ symbol: 'BTC', providerId: 'lighter' }],
      });

      expect(result.success).toBe(false);
      expect(result.successCount).toBe(0);
      expect(
        mockClientService.getExchangeClient().order as Mock,
      ).not.toHaveBeenCalled();
    });

    it('does not submit a close for an empty target list', async () => {
      primeFrozenAggregate(null, [createCachedPosition({ size: '0.1' })]);

      const result = await provider.closePositions({
        targets: [],
        closeAll: true,
      });

      expect(result).toEqual({
        success: false,
        successCount: 0,
        failureCount: 0,
        results: [],
      });
      expect(
        mockClientService.getExchangeClient().order as Mock,
      ).not.toHaveBeenCalled();
    });

    it('closes the live per-DEX size, not the frozen aggregate size', async () => {
      // Aggregate still says 0.1 BTC; the fresh slice says a TP/SL fill left
      // 0.03. Submitting 0.1 reduce-only is rejected as increasing the position.
      primeFrozenAggregate(
        [createCachedPosition({ size: '0.1' })],
        [createCachedPosition({ size: '0.03' })],
      );

      const result = await provider.closePositions({ closeAll: true });

      expect(result.success).toBe(true);
      expect(getSubmittedOrders()).toMatchObject([{ s: '0.03', r: true }]);
    });

    it('closes on the live per-DEX side when the aggregate side is stale', async () => {
      // Aggregate says long, the fresh slice says the position flipped short.
      // Selling to close a short increases it.
      primeFrozenAggregate(
        [createCachedPosition({ size: '0.1' })],
        [createCachedPosition({ size: '-0.05' })],
      );

      const result = await provider.closePositions({ closeAll: true });

      expect(result.success).toBe(true);
      expect(getSubmittedOrders()).toMatchObject([
        { b: true, s: '0.05', r: true },
      ]);
    });

    it('closes a position present only in the fresh per-DEX slice', async () => {
      // Opposite direction: the position opened after the reconnect, so the
      // frozen aggregate has never seen it and the batch silently skipped it.
      primeFrozenAggregate([], [createCachedPosition({ size: '0.05' })]);

      const result = await provider.closePositions({ closeAll: true });

      expect(result.success).toBe(true);
      expect(result.successCount).toBe(1);
      expect(getSubmittedOrders()).toMatchObject([{ s: '0.05', r: true }]);
    });

    it('does not submit an order for a position the fresh slice reports closed', async () => {
      // The aggregate still lists BTC, but its own DEX has republished without
      // it, so the position is gone and the reduce-only order must not be sent.
      primeFrozenAggregate([createCachedPosition({ size: '0.1' })], []);

      const result = await provider.closePositions({ closeAll: true });

      expect(
        mockClientService.getExchangeClient().order,
      ).not.toHaveBeenCalled();
      expect(result.successCount).toBe(0);
    });

    it('closes a HIP-3 position the frozen aggregate has never seen', async () => {
      // A position opened on a HIP-3 DEX after the reconnect: the aggregate has
      // never seen that DEX, so a sweep derived from the aggregate's own symbols
      // would skip it entirely and the batch would silently leave it open.
      const hip3Provider = createTestProvider({
        hip3Enabled: true,
        allowlistMarkets: ['xyz:*'],
        useUnifiedAccount: true,
        initialAssetMapping: [
          ['BTC', 0],
          ['xyz:STOCK1', 110000],
        ],
      });
      mockSubscriptionService.isPositionsCacheInitialized = vi
        .fn()
        .mockReturnValue(true);
      mockSubscriptionService.getCachedPositions = vi.fn().mockReturnValue([]);
      const freshHip3Positions = [
        createCachedPosition({
          symbol: 'xyz:STOCK1',
          size: '8',
          marginUsed: '100',
        }),
      ];
      mockSubscriptionService.getFreshPositionsForAllDexs = vi
        .fn()
        .mockReturnValue(freshHip3Positions);
      mockSubscriptionService.getCachedPositionsForDex = vi
        .fn()
        .mockImplementation((dexName: string) =>
          dexName === 'xyz' ? freshHip3Positions : [],
        );
      const mockOrder = vi.fn().mockResolvedValue({
        status: 'ok',
        response: { data: { statuses: [{ filled: {} }] } },
      });
      mockClientService.getInfoClient = vi.fn().mockReturnValue(
        createMockInfoClient({
          perpDexs: vi
            .fn()
            .mockResolvedValue([null, { name: 'xyz', url: 'https://xyz.com' }]),
          meta: vi.fn().mockImplementation((params?: { dex?: string }) =>
            params?.dex === 'xyz'
              ? Promise.resolve({
                  universe: [
                    { name: 'xyz:STOCK1', szDecimals: 2, maxLeverage: 20 },
                  ],
                  collateralToken: 0,
                })
              : Promise.resolve({
                  universe: [{ name: 'BTC', szDecimals: 3, maxLeverage: 50 }],
                }),
          ),
          // buildAssetMapping populates the meta cache from here, and that
          // cache wins over meta() on the close path.
          metaAndAssetCtxs: vi
            .fn()
            .mockImplementation((params?: { dex?: string }) =>
              params?.dex === 'xyz'
                ? Promise.resolve([
                    {
                      universe: [
                        { name: 'xyz:STOCK1', szDecimals: 2, maxLeverage: 20 },
                      ],
                      collateralToken: 0,
                    },
                    [
                      {
                        funding: '0.0001',
                        openInterest: '100',
                        prevDayPx: '95',
                        dayNtlVlm: '10000',
                        markPx: '100',
                        midPx: '100',
                        oraclePx: '100',
                      },
                    ],
                  ])
                : Promise.resolve([
                    {
                      universe: [
                        { name: 'BTC', szDecimals: 3, maxLeverage: 50 },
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
                    ],
                  ]),
            ),
          allMids: vi
            .fn()
            .mockImplementation((params?: { dex?: string }) =>
              params?.dex === 'xyz'
                ? Promise.resolve({ 'xyz:STOCK1': '100' })
                : Promise.resolve({ BTC: '50000' }),
            ),
        }),
      );
      mockClientService.getExchangeClient = vi
        .fn()
        .mockReturnValue(createMockExchangeClient({ order: mockOrder }));

      const result = await hip3Provider.closePositions({ closeAll: true });

      expect(result.success).toBe(true);
      expect(result.successCount).toBe(1);
      expect(mockOrder.mock.calls[0][0].orders[0]).toMatchObject({
        s: '8',
        r: true,
      });
    });

    it('uses REST while another expected DEX has not initialized', async () => {
      // A partial set of current slices cannot safely merge with the frozen
      // aggregate. Fetch the complete list over REST instead.
      mockSubscriptionService.isPositionsCacheInitialized = vi
        .fn()
        .mockReturnValue(false);
      // The aggregate still carries a pre-reconnect size
      mockSubscriptionService.getCachedPositions = vi
        .fn()
        .mockReturnValue([createCachedPosition({ size: '0.1' })]);
      // The main DEX has published: its slice is live even though the
      // aggregate has not been rebuilt yet
      mockSubscriptionService.getFreshPositionsForAllDexs = vi
        .fn()
        .mockReturnValue(null);
      mockSubscriptionService.getCachedPositionsForDex = vi
        .fn()
        .mockImplementation((dexName: string) =>
          dexName === '' ? [createCachedPosition({ size: '0.03' })] : null,
        );

      const result = await provider.closePositions({ closeAll: true });

      expect(result.success).toBe(true);
      expect(getSubmittedOrders()).toMatchObject([
        { s: '0.1', r: true },
        { s: '1.5', r: true },
      ]);
    });

    it('does not replace a fresh REST result with an older WebSocket slice', async () => {
      // closeAll cannot treat a single live DEX slice as a complete snapshot.
      // REST is the only remaining complete source, even if one DEX has already
      // published a current-epoch slice.
      primeFrozenAggregate(null, [createCachedPosition({ size: '0.03' })]);
      mockSubscriptionService.isPositionsCacheInitialized = vi
        .fn()
        .mockReturnValue(false);
      mockSubscriptionService.getFreshPositionsForAllDexs = vi
        .fn()
        .mockReturnValue(null);
      const infoClient = mockClientService.getInfoClient();

      const result = await provider.closePositions({ closeAll: true });

      expect(result.success).toBe(true);
      expect(getSubmittedOrders()).toMatchObject([
        { s: '0.1', r: true },
        { s: '1.5', r: true },
      ]);
      expect(infoClient.clearinghouseState).toHaveBeenCalled();
    });

    it('uses REST when the expected DEX slices are incomplete', async () => {
      // A DEX that has not published this session makes the aggregate's
      // completeness unknown, so the whole batch must come from REST.
      mockSubscriptionService.isPositionsCacheInitialized = vi
        .fn()
        .mockReturnValue(true);
      mockSubscriptionService.getCachedPositions = vi
        .fn()
        .mockReturnValue([createCachedPosition({ size: '0.08' })]);
      mockSubscriptionService.getCachedPositionsForDex = vi
        .fn()
        .mockReturnValue(null);
      mockSubscriptionService.getFreshPositionsForAllDexs = vi
        .fn()
        .mockReturnValue(null);
      const infoClient = mockClientService.getInfoClient();

      const result = await provider.closePositions({ closeAll: true });

      expect(result.success).toBe(true);
      expect(getSubmittedOrders()).toMatchObject([
        { s: '0.1', r: true },
        { s: '1.5', r: true },
      ]);
      expect(infoClient.clearinghouseState).toHaveBeenCalled();
    });

    it('falls back to REST for closePositions({ closeAll: true }) when a fill is reported while clearinghouseState is still held', async () => {
      const {
        HyperLiquidSubscriptionService: RealHyperLiquidSubscriptionService,
      } = await vi.importActual<
        typeof import('../../../src/services/HyperLiquidSubscriptionService.js')
      >('../../../src/services/HyperLiquidSubscriptionService.js');

      const userAddress = '0x1234567890123456789012345678901234567890' as Hex;
      let clearinghouseListener: ((data: any) => void) | undefined;
      let openOrdersListener: ((data: any) => void) | undefined;
      let orderUpdatesListener: ((data: any) => void) | undefined;

      const makeSub = () => ({
        unsubscribe: vi.fn().mockResolvedValue(undefined),
      });
      const subscriptionClient = {
        webData3: vi.fn().mockResolvedValue(makeSub()),
        clearinghouseState: vi.fn().mockImplementation((_params, listener) => {
          clearinghouseListener = listener;
          return Promise.resolve(makeSub());
        }),
        openOrders: vi.fn().mockImplementation((_params, listener) => {
          openOrdersListener = listener;
          return Promise.resolve(makeSub());
        }),
        orderUpdates: vi.fn().mockImplementation((_params, listener) => {
          orderUpdatesListener = listener;
          return Promise.resolve(makeSub());
        }),
      };

      mockClientService.getSubscriptionClient = vi
        .fn()
        .mockReturnValue(subscriptionClient);
      (mockClientService as any).ensureTransportReady = vi
        .fn()
        .mockResolvedValue(undefined);
      (mockClientService as any).getConnectionEpoch = vi
        .fn()
        .mockReturnValue(1);
      (mockClientService as any).subscribeToConnectionEpoch = vi
        .fn()
        .mockReturnValue(vi.fn());
      (mockClientService as any).isConnectionTerminated = vi
        .fn()
        .mockReturnValue(false);
      (mockWalletService as any).getAccountStreamAddress = vi
        .fn()
        .mockReturnValue(userAddress);

      const realSubscriptionService = new RealHyperLiquidSubscriptionService(
        mockClientService,
        mockWalletService,
        mockPlatformDependencies,
        false,
        [],
      );
      vi.spyOn(realSubscriptionService, 'getCachedPrice').mockImplementation(
        (symbol: string) => ({ BTC: '50000', ETH: '3000' })[symbol],
      );

      MockedHyperLiquidSubscriptionService.mockImplementationOnce(function () {
        return realSubscriptionService;
      });
      const liveProvider = createTestProvider();

      const unsubPositions = realSubscriptionService.subscribeToPositions({
        callback: vi.fn(),
      });
      const unsubOrders = realSubscriptionService.subscribeToOrders({
        callback: vi.fn(),
      });
      await new Promise((resolve) => setImmediate(resolve));

      // Pre-fill clearinghouseState only has ETH; BTC is still flat.
      const summary = {
        accountValue: '10000',
        totalNtlPos: '4500',
        totalRawUsd: '10000',
        totalMarginUsed: '450',
      };
      clearinghouseListener?.({
        dex: '',
        user: userAddress,
        clearinghouseState: {
          marginSummary: summary,
          crossMarginSummary: summary,
          crossMaintenanceMarginUsed: '200',
          withdrawable: '9550',
          assetPositions: [
            {
              type: 'oneWay',
              position: {
                coin: 'ETH',
                szi: '-1.5',
                leverage: { type: 'cross', value: 10 },
                entryPx: '3000',
                positionValue: '4500',
                unrealizedPnl: '0',
                returnOnEquity: '0',
                liquidationPx: '3500',
                marginUsed: '450',
                maxLeverage: 50,
                cumFunding: { allTime: '0', sinceOpen: '0', sinceChange: '0' },
              },
            },
          ],
          time: 1000,
        },
      });
      openOrdersListener?.({
        dex: '',
        user: userAddress,
        orders: [
          {
            coin: 'BTC',
            side: 'B',
            limitPx: '50000',
            sz: '0.1',
            oid: 50,
            timestamp: 1000,
            origSz: '0.1',
            triggerCondition: 'N/A',
            isTrigger: false,
            triggerPx: '',
            children: [],
            isPositionTpsl: false,
            reduceOnly: false,
            orderType: 'Limit',
            tif: 'Gtc',
            cloid: null,
          },
        ],
      });

      // Before the fill, the cached slice only shows ETH.
      expect(
        realSubscriptionService
          .getFreshPositionsForAllDexs(false, userAddress)
          ?.map(({ symbol }) => symbol),
      ).toStrictEqual(['ETH']);

      // BTC limit order fills at venue time 2000 while clearinghouseState is held.
      orderUpdatesListener?.([
        {
          order: {
            coin: 'BTC',
            side: 'B',
            limitPx: '50000',
            sz: '0.1',
            oid: 50,
            timestamp: 1000,
            origSz: '0.1',
          },
          status: 'filled',
          statusTimestamp: 2000,
        },
      ]);

      expect(
        realSubscriptionService.getFreshPositionsForAllDexs(false, userAddress),
      ).toBeNull();

      const infoClient = mockClientService.getInfoClient();
      const result = await liveProvider.closePositions({ closeAll: true });

      expect(result.success).toBe(true);
      expect(infoClient.clearinghouseState).toHaveBeenCalled();
      expect(getSubmittedOrders()).toMatchObject([
        { s: '0.1', r: true },
        { s: '1.5', r: true },
      ]);

      unsubOrders();
      unsubPositions();
    });

    it('rejects a partial all-DEX REST snapshot', async () => {
      const hip3Provider = createTestProvider({
        hip3Enabled: true,
        allowlistMarkets: ['xyz:*'],
      });
      mockSubscriptionService.getFreshPositionsForAllDexs = vi
        .fn()
        .mockReturnValue(null);
      const clearinghouseState = vi
        .fn()
        .mockImplementation((params?: { dex?: string }) =>
          params?.dex === 'xyz'
            ? Promise.reject(new Error('xyz unavailable'))
            : Promise.resolve({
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
                      cumFunding: {
                        allTime: '10',
                        sinceOpen: '5',
                        sinceChange: '2',
                      },
                    },
                    type: 'oneWay',
                  },
                ],
                marginSummary: {
                  totalMarginUsed: '500',
                  accountValue: '10500',
                },
                withdrawable: '9500',
              }),
        );
      mockClientService.getInfoClient = vi.fn().mockReturnValue(
        createMockInfoClient({
          perpDexs: vi
            .fn()
            .mockResolvedValue([null, { name: 'xyz', url: 'https://xyz.com' }]),
          clearinghouseState,
        }),
      );

      const result = await hip3Provider.closePositions({ closeAll: true });

      expect(result).toMatchObject({
        success: false,
        successCount: 0,
        failureCount: 0,
        error: PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE,
      });
      expect(mockClientService.getInfoClient).toHaveBeenCalledWith({
        useHttp: true,
      });
      expect(clearinghouseState).toHaveBeenCalledTimes(2);
      expect(
        mockClientService.getExchangeClient().order,
      ).not.toHaveBeenCalled();
    });

    it('closes a selected BTC position when loading xyz positions fails', async () => {
      const hip3Provider = createTestProvider({
        hip3Enabled: true,
        allowlistMarkets: ['xyz:*'],
      });
      mockSubscriptionService.getFreshPositionsForAllDexs = vi
        .fn()
        .mockReturnValue(null);
      mockSubscriptionService.getCachedPositionsForDex = vi
        .fn()
        .mockReturnValue(null);
      const clearinghouseState = vi
        .fn()
        .mockImplementation((params?: { dex?: string }) =>
          params?.dex === 'xyz'
            ? Promise.reject(new Error('xyz unavailable'))
            : Promise.resolve({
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
                      cumFunding: {
                        allTime: '10',
                        sinceOpen: '5',
                        sinceChange: '2',
                      },
                    },
                    type: 'oneWay',
                  },
                ],
                marginSummary: {
                  totalMarginUsed: '500',
                  accountValue: '10500',
                },
                withdrawable: '9500',
              }),
        );
      mockClientService.getInfoClient = vi.fn().mockReturnValue(
        createMockInfoClient({
          perpDexs: vi
            .fn()
            .mockResolvedValue([null, { name: 'xyz', url: 'https://xyz.com' }]),
          clearinghouseState,
          meta: vi.fn().mockResolvedValue({
            universe: [{ name: 'BTC', szDecimals: 3, maxLeverage: 50 }],
          }),
          allMids: vi.fn().mockResolvedValue({ BTC: '50000' }),
        }),
      );

      const result = await hip3Provider.closePositions({ symbols: ['BTC'] });

      expect(result.success).toBe(true);
      expect(result.successCount).toBe(1);
      expect(getSubmittedOrders()).toMatchObject([{ s: '0.1', r: true }]);
      expect(clearinghouseState).toHaveBeenCalledTimes(1);
      expect(clearinghouseState).toHaveBeenCalledWith(
        expect.objectContaining({
          user: '0x1234567890123456789012345678901234567890',
        }),
      );
      expect(clearinghouseState).not.toHaveBeenCalledWith(
        expect.objectContaining({ dex: 'xyz' }),
      );
    });

    it('closes selected BTC when a requested xyz DEX load fails', async () => {
      const hip3Provider = createTestProvider({
        hip3Enabled: true,
        allowlistMarkets: ['xyz:*'],
      });
      mockSubscriptionService.getFreshPositionsForAllDexs = vi
        .fn()
        .mockReturnValue(null);
      mockSubscriptionService.getCachedPositionsForDex = vi
        .fn()
        .mockReturnValue(null);
      const clearinghouseState = vi
        .fn()
        .mockImplementation((params?: { dex?: string }) =>
          params?.dex === 'xyz'
            ? Promise.reject(new Error('xyz unavailable'))
            : Promise.resolve({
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
                      cumFunding: {
                        allTime: '10',
                        sinceOpen: '5',
                        sinceChange: '2',
                      },
                    },
                    type: 'oneWay',
                  },
                ],
                marginSummary: {
                  totalMarginUsed: '500',
                  accountValue: '10500',
                },
                withdrawable: '9500',
              }),
        );
      mockClientService.getInfoClient = vi.fn().mockReturnValue(
        createMockInfoClient({
          perpDexs: vi
            .fn()
            .mockResolvedValue([null, { name: 'xyz', url: 'https://xyz.com' }]),
          clearinghouseState,
          meta: vi.fn().mockResolvedValue({
            universe: [{ name: 'BTC', szDecimals: 3, maxLeverage: 50 }],
          }),
          allMids: vi.fn().mockResolvedValue({ BTC: '50000' }),
        }),
      );

      const result = await hip3Provider.closePositions({
        symbols: ['BTC', 'xyz:STOCK1'],
      });

      expect(result.success).toBe(true);
      expect(result.successCount).toBe(1);
      expect(result.failureCount).toBe(1);
      expect(result.results).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ symbol: 'BTC', success: true }),
          expect.objectContaining({
            symbol: 'xyz:STOCK1',
            success: false,
            error: PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE,
          }),
        ]),
      );
      expect(getSubmittedOrders()).toMatchObject([{ s: '0.1', r: true }]);
      expect(clearinghouseState).toHaveBeenCalledWith(
        expect.objectContaining({ dex: 'xyz' }),
      );
    });

    it('preserves unavailable symbols when batch submission fails', async () => {
      const hip3Provider = createTestProvider({
        hip3Enabled: true,
        allowlistMarkets: ['xyz:*'],
      });
      mockSubscriptionService.getCachedPositionsForDex = vi
        .fn()
        .mockImplementation((dexName: string) =>
          dexName === '' ? [createCachedPosition()] : null,
        );
      mockClientService.getInfoClient = vi.fn().mockReturnValue(
        createMockInfoClient({
          clearinghouseState: vi
            .fn()
            .mockRejectedValue(new Error('xyz unavailable')),
        }),
      );
      mockClientService.getExchangeClient = vi.fn().mockReturnValue(
        createMockExchangeClient({
          order: vi.fn().mockRejectedValue(new Error('batch failed')),
        }),
      );

      const result = await hip3Provider.closePositions({
        symbols: ['BTC', 'xyz:STOCK1'],
      });

      expect(result).toStrictEqual({
        success: false,
        successCount: 0,
        failureCount: 2,
        error: PERPS_ERROR_CODES.UNKNOWN_ERROR,
        errorCode: PERPS_ERROR_CODES.UNKNOWN_ERROR,
        errorDetails: {
          code: PERPS_ERROR_CODES.UNKNOWN_ERROR,
          provider: 'hyperliquid',
        },
        results: [
          {
            symbol: 'BTC',
            success: false,
            error: PERPS_ERROR_CODES.UNKNOWN_ERROR,
            errorCode: PERPS_ERROR_CODES.UNKNOWN_ERROR,
            errorDetails: {
              code: PERPS_ERROR_CODES.UNKNOWN_ERROR,
              provider: 'hyperliquid',
            },
          },
          {
            symbol: 'xyz:STOCK1',
            success: false,
            error: PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE,
          },
        ],
      });
      expect(JSON.stringify(result)).not.toContain('batch failed');
    });

    it('rejects a main-only REST snapshot when HIP-3 DEX discovery fails', async () => {
      const hip3Provider = createTestProvider({
        hip3Enabled: true,
        allowlistMarkets: ['xyz:*'],
      });
      mockSubscriptionService.getFreshPositionsForAllDexs = vi
        .fn()
        .mockReturnValue(null);
      const clearinghouseState = vi.fn().mockResolvedValue({
        assetPositions: [],
        marginSummary: { totalMarginUsed: '0', accountValue: '10000' },
        withdrawable: '10000',
      });
      mockClientService.getInfoClient = vi.fn().mockReturnValue(
        createMockInfoClient({
          perpDexs: vi.fn().mockRejectedValue(new Error('DEX unavailable')),
          clearinghouseState,
        }),
      );

      const result = await hip3Provider.closePositions({ closeAll: true });

      expect(result).toStrictEqual({
        success: false,
        successCount: 0,
        failureCount: 0,
        results: [],
        error: PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE,
        errorCode: PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE,
        errorDetails: {
          code: PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE,
          provider: 'hyperliquid',
        },
      });
      expect(mockSubscriptionService.updateFeatureFlags).toHaveBeenCalledWith(
        true,
        [],
        ['xyz:*'],
        [],
        false,
      );
      expect(clearinghouseState).not.toHaveBeenCalled();
      expect(
        mockClientService.getExchangeClient().order,
      ).not.toHaveBeenCalled();
    });

    it('rejects a malformed all-DEX REST position response', async () => {
      const hip3Provider = createTestProvider({
        hip3Enabled: true,
        allowlistMarkets: ['xyz:*'],
      });
      mockSubscriptionService.getFreshPositionsForAllDexs = vi
        .fn()
        .mockReturnValue(null);
      mockClientService.getInfoClient = vi.fn().mockReturnValue(
        createMockInfoClient({
          perpDexs: vi
            .fn()
            .mockResolvedValue([null, { name: 'xyz', url: 'https://xyz.com' }]),
          clearinghouseState: vi
            .fn()
            .mockImplementation((params?: { dex?: string }) =>
              params?.dex === 'xyz'
                ? Promise.resolve({})
                : Promise.resolve({ assetPositions: [] }),
            ),
        }),
      );

      const result = await hip3Provider.closePositions({ closeAll: true });

      expect(result).toMatchObject({
        success: false,
        error: PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE,
      });
      expect(
        mockClientService.getExchangeClient().order,
      ).not.toHaveBeenCalled();
    });
  });

  describe('updateMargin position freshness', () => {
    const createCachedPosition = (
      overrides: Partial<Position> = {},
    ): Position =>
      ({
        symbol: 'BTC',
        size: '0.1',
        entryPrice: '50000',
        positionValue: '5000',
        unrealizedPnl: '100',
        marginUsed: '500',
        leverage: { type: 'isolated', value: 10, rawUsd: '500' },
        liquidationPrice: '45000',
        maxLeverage: 50,
        returnOnEquity: '20',
        cumulativeFunding: { allTime: '10', sinceOpen: '5', sinceChange: '2' },
        takeProfitCount: 0,
        stopLossCount: 0,
        ...overrides,
      }) as Position;

    const primeFrozenAggregate = (
      aggregate: Position[],
      perDex: Position[] | null,
      dexName = '',
    ) => {
      mockSubscriptionService.isPositionsCacheInitialized = vi
        .fn()
        .mockReturnValue(true);
      mockSubscriptionService.getCachedPositions = vi
        .fn()
        .mockReturnValue(aggregate);
      mockSubscriptionService.getCachedPositionsForDex = vi
        .fn()
        .mockImplementation((requestedDex: string) =>
          requestedDex === dexName ? perDex : null,
        );
    };

    let updateIsolatedMargin: Mock;

    beforeEach(() => {
      updateIsolatedMargin = vi.fn().mockResolvedValue({ status: 'ok' });
      mockClientService.getExchangeClient = vi
        .fn()
        .mockReturnValue(createMockExchangeClient({ updateIsolatedMargin }));
    });

    it('uses the live per-DEX side instead of the frozen aggregate side', async () => {
      const infoClient = mockClientService.getInfoClient();
      primeFrozenAggregate(
        [createCachedPosition({ size: '0.1' })],
        [createCachedPosition({ size: '-0.05' })],
      );

      const result = await provider.updateMargin({
        symbol: 'BTC',
        amount: '-1',
      });

      expect(result).toStrictEqual({ success: true });
      expect(updateIsolatedMargin).toHaveBeenCalledWith({
        asset: 0,
        isBuy: false,
        ntli: -1_000_000,
      });
      expect(infoClient.clearinghouseState).not.toHaveBeenCalled();
    });

    it('finds a position present only in the live per-DEX slice', async () => {
      primeFrozenAggregate([], [createCachedPosition({ size: '-0.05' })]);

      const result = await provider.updateMargin({
        symbol: 'BTC',
        amount: '-1',
      });

      expect(result).toStrictEqual({ success: true });
      expect(updateIsolatedMargin).toHaveBeenCalledWith(
        expect.objectContaining({ isBuy: false }),
      );
    });

    it('tags margin update errors for the position-management dashboard', async () => {
      primeFrozenAggregate([], [createCachedPosition()]);
      updateIsolatedMargin.mockRejectedValue(new Error('API error'));

      const result = await provider.updateMargin({
        symbol: 'BTC',
        amount: '-1',
      });

      expect(result).toStrictEqual({
        success: false,
        error: PERPS_ERROR_CODES.UNKNOWN_ERROR,
        errorCode: PERPS_ERROR_CODES.UNKNOWN_ERROR,
        errorDetails: {
          code: PERPS_ERROR_CODES.UNKNOWN_ERROR,
          provider: 'hyperliquid',
        },
      });
      expect(result.error).not.toContain('API error');
      expect(mockPlatformDependencies.logger.error).toHaveBeenCalledWith(
        expect.objectContaining({
          message: PERPS_ERROR_CODES.UNKNOWN_ERROR,
          cause: expect.objectContaining({ message: 'API error' }),
        }),
        expect.objectContaining({
          tags: expect.objectContaining({
            operation: 'position_management',
            action: 'update_margin',
          }),
        }),
      );
    });

    it('does not update a position the live per-DEX slice reports closed', async () => {
      primeFrozenAggregate([createCachedPosition()], []);

      const result = await provider.updateMargin({
        symbol: 'BTC',
        amount: '-1',
      });

      expect(result).toStrictEqual({
        success: false,
        error: PERPS_ERROR_CODES.POSITION_NOT_FOUND,
        errorCode: PERPS_ERROR_CODES.POSITION_NOT_FOUND,
        errorDetails: {
          code: PERPS_ERROR_CODES.POSITION_NOT_FOUND,
          provider: 'hyperliquid',
        },
      });
      expect(updateIsolatedMargin).not.toHaveBeenCalled();
    });

    it('uses REST when the target DEX has not republished', async () => {
      // The REST position is isolated, the only kind margin can move on.
      const infoClient = createMockInfoClient({
        clearinghouseState: vi.fn().mockResolvedValue({
          marginSummary: { totalMarginUsed: '500', accountValue: '10500' },
          crossMarginSummary: { accountValue: '10000', totalMarginUsed: '0' },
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
                leverage: { type: 'isolated', value: 10, rawUsd: '500' },
                liquidationPx: '45000',
                maxLeverage: 50,
                returnOnEquity: '20',
                cumFunding: { allTime: '10', sinceOpen: '5', sinceChange: '2' },
              },
              type: 'oneWay',
            },
          ],
        }),
      });
      mockClientService.getInfoClient = vi.fn().mockReturnValue(infoClient);
      primeFrozenAggregate([createCachedPosition({ size: '-0.05' })], null);

      const result = await provider.updateMargin({
        symbol: 'BTC',
        amount: '-1',
      });

      expect(result).toStrictEqual({ success: true });
      expect(updateIsolatedMargin).toHaveBeenCalledWith(
        expect.objectContaining({ isBuy: true }),
      );
      expect(mockClientService.getInfoClient).toHaveBeenCalledWith({
        useHttp: true,
      });
      expect(infoClient.clearinghouseState).toHaveBeenCalled();
    });

    it('reports provider unavailable when the target-DEX REST query fails', async () => {
      primeFrozenAggregate([], null);
      mockClientService.getInfoClient = vi.fn().mockReturnValue(
        createMockInfoClient({
          clearinghouseState: vi
            .fn()
            .mockRejectedValue(new Error('REST unavailable')),
        }),
      );

      const result = await provider.updateMargin({
        symbol: 'BTC',
        amount: '-1',
      });

      expect(result).toStrictEqual({
        success: false,
        error: PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE,
        errorCode: PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE,
        errorDetails: {
          code: PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE,
          provider: 'hyperliquid',
        },
      });
      expect(updateIsolatedMargin).not.toHaveBeenCalled();
    });

    describe('refuses an edit the venue would reject, before dispatch', () => {
      const refused = (code: PerpsErrorCode): Record<string, unknown> => ({
        success: false,
        error: code,
        errorCode: code,
        errorDetails: { code, provider: 'hyperliquid' },
      });

      // Standard account: maxAdd is the DEX withdrawable (5.123456).
      const useStandardVenue = (btcMarket: Record<string, unknown> = {}) => {
        mockClientService.getInfoClient = vi.fn().mockReturnValue(
          createMockInfoClient({
            userAbstraction: vi.fn().mockResolvedValue('default'),
            clearinghouseState: vi.fn().mockResolvedValue({
              marginSummary: { accountValue: '505', totalMarginUsed: '500' },
              crossMarginSummary: { accountValue: '5', totalMarginUsed: '0' },
              withdrawable: '5.1234569',
              assetPositions: [
                {
                  position: {
                    coin: 'BTC',
                    szi: '0.1',
                    entryPx: '50000',
                    positionValue: '5000',
                    unrealizedPnl: '0',
                    returnOnEquity: '0',
                    liquidationPx: '45000',
                    marginUsed: '500',
                    leverage: { type: 'isolated', value: 10, rawUsd: '500' },
                    maxLeverage: 50,
                    cumFunding: {
                      allTime: '0',
                      sinceOpen: '0',
                      sinceChange: '0',
                    },
                  },
                  type: 'oneWay',
                },
              ],
            }),
            meta: vi.fn().mockResolvedValue({
              universe: [
                { name: 'BTC', szDecimals: 5, maxLeverage: 50, ...btcMarket },
              ],
              marginTables: [],
            }),
            metaAndAssetCtxs: vi.fn().mockResolvedValue([
              {
                universe: [
                  { name: 'BTC', szDecimals: 5, maxLeverage: 50, ...btcMarket },
                ],
                marginTables: [],
              },
              [],
            ]),
          }),
        );
      };

      it('refuses a Cross position with MARGIN_NOT_ISOLATED', async () => {
        primeFrozenAggregate(
          [],
          [createCachedPosition({ leverage: { type: 'cross', value: 10 } })],
        );

        const result = await provider.updateMargin({
          symbol: 'BTC',
          amount: '1',
        });

        expect(result).toStrictEqual(
          refused(PERPS_ERROR_CODES.MARGIN_NOT_ISOLATED),
        );
        expect(updateIsolatedMargin).not.toHaveBeenCalled();
      });

      it('refuses an add above the offered maximum with MARGIN_ADD_EXCEEDS_AVAILABLE', async () => {
        useStandardVenue();
        primeFrozenAggregate([], [createCachedPosition()]);

        const result = await provider.updateMargin({
          symbol: 'BTC',
          amount: '5.123457',
        });

        expect(result).toStrictEqual(
          refused(PERPS_ERROR_CODES.MARGIN_ADD_EXCEEDS_AVAILABLE),
        );
        expect(updateIsolatedMargin).not.toHaveBeenCalled();
      });

      it('dispatches an add of exactly the offered maximum', async () => {
        useStandardVenue();
        primeFrozenAggregate([], [createCachedPosition()]);
        const limits = await provider.getMarginAdjustmentLimits({
          symbol: 'BTC',
        });
        expect(limits).toMatchObject({ maxAdd: '5.123456' });

        const result = await provider.updateMargin({
          symbol: 'BTC',
          amount: limits.status === 'available' ? limits.maxAdd : '',
        });

        expect(result).toStrictEqual({ success: true });
        expect(updateIsolatedMargin).toHaveBeenCalledWith({
          asset: 0,
          isBuy: true,
          ntli: 5_123_456,
        });
      });

      it('refuses a removal on a strict isolated market with MARGIN_REMOVE_REQUIRES_REDUCE', async () => {
        useStandardVenue({ marginMode: 'strictIsolated' });
        primeFrozenAggregate([], [createCachedPosition()]);
        const result = await provider.updateMargin({
          symbol: 'BTC',
          amount: '-1',
        });

        expect(result).toStrictEqual(
          refused(PERPS_ERROR_CODES.MARGIN_REMOVE_REQUIRES_REDUCE),
        );
        expect(updateIsolatedMargin).not.toHaveBeenCalled();
      });

      it('leaves an add to the venue when the limits cannot be read', async () => {
        mockClientService.getInfoClient = vi.fn().mockReturnValue(
          createMockInfoClient({
            userAbstraction: vi.fn().mockResolvedValue('dexAbstraction'),
          }),
        );
        primeFrozenAggregate([], [createCachedPosition()]);

        const result = await provider.updateMargin({
          symbol: 'BTC',
          amount: '1',
        });

        expect(result).toStrictEqual({ success: true });
        expect(updateIsolatedMargin).toHaveBeenCalled();
      });

      it('leaves an add to the venue when the limits read rejects', async () => {
        useStandardVenue();
        const info = mockClientService.getInfoClient();
        info.clearinghouseState = vi
          .fn()
          .mockRejectedValue(new Error('request timed out'));
        mockClientService.getInfoClient = vi.fn().mockReturnValue(info);
        primeFrozenAggregate([], [createCachedPosition()]);

        const result = await provider.updateMargin({
          symbol: 'BTC',
          amount: '1',
        });

        expect(result).toStrictEqual({ success: true });
        expect(updateIsolatedMargin).toHaveBeenCalledWith({
          asset: 0,
          isBuy: true,
          ntli: 1_000_000,
        });
      });

      it('dispatches the checked micro-USDC amount without float loss', async () => {
        useStandardVenue();
        primeFrozenAggregate([], [createCachedPosition()]);

        const result = await provider.updateMargin({
          symbol: 'BTC',
          amount: '1.001',
        });

        expect(result).toStrictEqual({ success: true });
        expect(updateIsolatedMargin).toHaveBeenCalledWith({
          asset: 0,
          isBuy: true,
          ntli: 1_001_000,
        });
      });

      it('truncates a removal toward zero, as the preflight checks it', async () => {
        useStandardVenue();
        primeFrozenAggregate([], [createCachedPosition()]);

        const result = await provider.updateMargin({
          symbol: 'BTC',
          amount: '-0.5000009',
        });

        expect(result).toStrictEqual({ success: true });
        expect(updateIsolatedMargin).toHaveBeenCalledWith({
          asset: 0,
          isBuy: true,
          ntli: -500_000,
        });
      });

      it('refuses a removal smaller than one micro-USDC instead of sending -1', async () => {
        useStandardVenue({ marginMode: 'strictIsolated' });
        primeFrozenAggregate([], [createCachedPosition()]);

        const result = await provider.updateMargin({
          symbol: 'BTC',
          amount: '-0.0000001',
        });

        expect(result).toMatchObject({ success: false });
        expect(updateIsolatedMargin).not.toHaveBeenCalled();
      });
    });

    it('uses the current HIP-3 slice without a REST lookup', async () => {
      const hip3Provider = createTestProvider({
        hip3Enabled: true,
        allowlistMarkets: ['xyz:*'],
        initialAssetMapping: [['xyz:STOCK1', 110000]],
      });
      mockClientService.getInfoClient = vi.fn().mockReturnValue(
        createMockInfoClient({
          perpDexs: vi
            .fn()
            .mockResolvedValue([null, { name: 'xyz', url: 'https://xyz.com' }]),
          meta: vi.fn().mockImplementation((params?: { dex?: string }) =>
            params?.dex === 'xyz'
              ? Promise.resolve({
                  universe: [
                    { name: 'xyz:STOCK1', szDecimals: 2, maxLeverage: 20 },
                  ],
                  collateralToken: 0,
                })
              : Promise.resolve({
                  universe: [{ name: 'BTC', szDecimals: 3, maxLeverage: 50 }],
                }),
          ),
          metaAndAssetCtxs: vi
            .fn()
            .mockImplementation((params?: { dex?: string }) =>
              params?.dex === 'xyz'
                ? Promise.resolve([
                    {
                      universe: [
                        {
                          name: 'xyz:STOCK1',
                          szDecimals: 2,
                          maxLeverage: 20,
                        },
                      ],
                      collateralToken: 0,
                    },
                    [],
                  ])
                : Promise.resolve([
                    {
                      universe: [
                        { name: 'BTC', szDecimals: 3, maxLeverage: 50 },
                      ],
                    },
                    [],
                  ]),
            ),
        }),
      );
      const infoClient = mockClientService.getInfoClient();
      primeFrozenAggregate(
        [],
        [
          createCachedPosition({
            symbol: 'xyz:STOCK1',
            size: '-8',
          }),
        ],
        'xyz',
      );

      const result = await hip3Provider.updateMargin({
        symbol: 'xyz:STOCK1',
        amount: '-1',
      });

      expect(result).toStrictEqual({ success: true });
      expect(updateIsolatedMargin).toHaveBeenCalledWith({
        asset: 110000,
        isBuy: false,
        ntli: -1_000_000,
      });
      expect(infoClient.clearinghouseState).not.toHaveBeenCalled();
    });
  });

  describe('Batch Operations', () => {
    describe('cancelOrders', () => {
      it('returns failure when no orders provided', async () => {
        const result = await provider.cancelOrders([]);

        expect(result.success).toBe(false);
        expect(result.successCount).toBe(0);
        expect(result.failureCount).toBe(0);
        expect(result.results).toEqual([]);
      });

      it('cancels multiple orders successfully', async () => {
        mockClientService.getExchangeClient = vi.fn().mockReturnValue(
          createMockExchangeClient({
            cancel: vi.fn().mockResolvedValue({
              status: 'ok',
              response: {
                data: {
                  statuses: ['success', 'success'],
                },
              },
            }),
          }),
        );

        const params = [
          { orderId: '123', symbol: 'BTC' },
          { orderId: '456', symbol: 'ETH' },
        ];

        const result = await provider.cancelOrders(params);

        expect(result.success).toBe(true);
        expect(result.successCount).toBe(2);
        expect(result.failureCount).toBe(0);
        expect(result.results).toHaveLength(2);
        expect(result.results[0].success).toBe(true);
      });

      it('handles batch cancel errors', async () => {
        mockClientService.getExchangeClient = vi.fn().mockReturnValue(
          createMockExchangeClient({
            cancel: vi.fn().mockRejectedValue(new Error('API error')),
          }),
        );

        const params = [{ orderId: '123', symbol: 'BTC' }];

        const result = await provider.cancelOrders(params);

        expect(result.success).toBe(false);
        expect(result.successCount).toBe(0);
        expect(result.failureCount).toBe(1);
        expect(result.results[0].success).toBe(false);
        expect(result.results[0].error).toBe(PERPS_ERROR_CODES.UNKNOWN_ERROR);
        expect(mockPlatformDependencies.logger.error).toHaveBeenCalledWith(
          expect.any(Error),
          expect.objectContaining({
            tags: expect.objectContaining({
              operation: 'order_management',
              action: 'cancel_order',
            }),
          }),
        );
      });

      it('maps recognized per-status batch cancel rejections to a standardized code', async () => {
        mockClientService.getExchangeClient = vi.fn().mockReturnValue(
          createMockExchangeClient({
            cancel: vi.fn().mockResolvedValue({
              status: 'ok',
              response: {
                data: {
                  statuses: ['success', { error: 'multi-sig required' }],
                },
              },
            }),
          }),
        );

        const result = await provider.cancelOrders([
          { orderId: '123', symbol: 'BTC' },
          { orderId: '456', symbol: 'ETH' },
        ]);

        expect(result.successCount).toBe(1);
        expect(result.failureCount).toBe(1);
        expect(result.results[0].error).toBeUndefined();
        expect(result.results[1].error).toBe(
          PERPS_ERROR_CODES.EXCHANGE_MULTI_SIG_REQUIRED,
        );
      });

      it('keeps the orders the venue cancelled when the SDK throws for a failed entry', async () => {
        const statuses = ['success', { error: 'multi-sig required' }];
        const sdkError = Object.assign(
          new HyperliquidError('cancel 1: multi-sig required'),
          {
            name: 'ApiRequestError',
            response: {
              status: 'ok',
              response: { type: 'cancel', data: { statuses } },
            },
          },
        );
        mockClientService.getExchangeClient = vi.fn().mockReturnValue(
          createMockExchangeClient({
            cancel: vi.fn().mockRejectedValue(sdkError),
          }),
        );

        const result = await provider.cancelOrders([
          { orderId: '123', symbol: 'BTC' },
          { orderId: '456', symbol: 'ETH' },
        ]);

        expect(result).toStrictEqual({
          success: true,
          successCount: 1,
          failureCount: 1,
          results: [
            { orderId: '123', symbol: 'BTC', success: true },
            {
              orderId: '456',
              symbol: 'ETH',
              success: false,
              error: PERPS_ERROR_CODES.EXCHANGE_MULTI_SIG_REQUIRED,
            },
          ],
        });
      });

      it('rejects a non-ok batch response even when its statuses say success', async () => {
        mockClientService.getExchangeClient = vi.fn().mockReturnValue(
          createMockExchangeClient({
            cancel: vi.fn().mockResolvedValue({
              status: 'err',
              response: { data: { statuses: ['success'] } },
            }),
          }),
        );

        const result = await provider.cancelOrders([
          { orderId: '123', symbol: 'BTC' },
        ]);

        expect(result).toStrictEqual({
          success: false,
          successCount: 0,
          failureCount: 1,
          results: [
            {
              orderId: '123',
              symbol: 'BTC',
              success: false,
              error: PERPS_ERROR_CODES.BATCH_CANCEL_FAILED,
            },
          ],
        });
      });

      it('maps recognized batch cancel rejections to a standardized code', async () => {
        mockClientService.getExchangeClient = vi.fn().mockReturnValue(
          createMockExchangeClient({
            cancel: vi.fn().mockRejectedValue(new Error('multi-sig required')),
          }),
        );

        const result = await provider.cancelOrders([
          { orderId: '123', symbol: 'BTC' },
        ]);

        expect(result.success).toBe(false);
        expect(result.results[0].error).toBe(
          PERPS_ERROR_CODES.EXCHANGE_MULTI_SIG_REQUIRED,
        );
      });
    });

    describe('closePositions', () => {
      it('returns failure when no positions to close', async () => {
        mockClientService.getInfoClient = vi.fn().mockReturnValue(
          createMockInfoClient({
            clearinghouseState: vi.fn().mockResolvedValue({
              marginSummary: { totalMarginUsed: '0', accountValue: '10000' },
              withdrawable: '10000',
              assetPositions: [],
              crossMarginSummary: {
                accountValue: '10000',
                totalMarginUsed: '0',
              },
            }),
          }),
        );

        const result = await provider.closePositions({ closeAll: true });

        expect(result.success).toBe(false);
        expect(result.successCount).toBe(0);
        expect(result.failureCount).toBe(0);
        expect(result.results).toEqual([]);
      });

      it('closes multiple positions successfully', async () => {
        mockClientService.getInfoClient = vi.fn().mockReturnValue(
          createMockInfoClient({
            clearinghouseState: vi.fn().mockResolvedValue({
              marginSummary: { totalMarginUsed: '1500', accountValue: '11500' },
              withdrawable: '10000',
              assetPositions: [
                {
                  position: {
                    coin: 'BTC',
                    szi: '1.5',
                    entryPx: '50000',
                    positionValue: '75000',
                    unrealizedPnl: '100',
                    marginUsed: '1000',
                    leverage: { type: 'cross', value: 10 },
                    liquidationPx: '45000',
                  },
                  type: 'oneWay',
                },
                {
                  position: {
                    coin: 'ETH',
                    szi: '-2.0',
                    entryPx: '3000',
                    positionValue: '6000',
                    unrealizedPnl: '50',
                    marginUsed: '500',
                    leverage: { type: 'cross', value: 10 },
                    liquidationPx: '3300',
                  },
                  type: 'oneWay',
                },
              ],
              crossMarginSummary: {
                accountValue: '11500',
                totalMarginUsed: '1500',
              },
            }),
            meta: vi.fn().mockResolvedValue({
              universe: [
                { name: 'BTC', szDecimals: 3, maxLeverage: 50 },
                { name: 'ETH', szDecimals: 4, maxLeverage: 50 },
              ],
            }),
            allMids: vi.fn().mockResolvedValue({
              BTC: '50000',
              ETH: '3000',
            }),
          }),
        );

        const exchangeClient = createMockExchangeClient({
          order: vi.fn().mockResolvedValue({
            response: {
              data: {
                statuses: [{ filled: {} }, { filled: {} }],
              },
            },
          }),
        });
        mockClientService.getExchangeClient = vi
          .fn()
          .mockReturnValue(exchangeClient);

        const result = await provider.closePositions({ closeAll: true });

        expect(result.success).toBe(true);
        expect(result.successCount).toBe(2);
        expect(result.failureCount).toBe(0);
        expect(result.results).toHaveLength(2);
        expect(result.results[0].symbol).toBe('BTC');
        expect(result.results[1].symbol).toBe('ETH');
        expect(exchangeClient.order.mock.calls[0][0].builder).toStrictEqual({
          b: BUILDER_FEE_CONFIG.MainnetBuilder,
          f: BUILDER_FEE_CONFIG.MaxFeeTenthsBps,
        });
      });

      it('rounds each reduce-only close size down to the size grid', async () => {
        // 0.1005 would toFixed(3) up to 0.101 — above the position, which
        // HyperLiquid rejects with "Reduce only order would increase position"
        const mockOrder = vi.fn().mockResolvedValue({
          response: { data: { statuses: [{ filled: {} }] } },
        });
        mockClientService.getInfoClient = vi.fn().mockReturnValue(
          createMockInfoClient({
            clearinghouseState: vi.fn().mockResolvedValue({
              marginSummary: { totalMarginUsed: '500', accountValue: '10500' },
              withdrawable: '10000',
              assetPositions: [
                {
                  position: {
                    coin: 'BTC',
                    szi: '0.1005',
                    entryPx: '50000',
                    positionValue: '5025',
                    unrealizedPnl: '100',
                    marginUsed: '500',
                    leverage: { type: 'cross', value: 10 },
                    liquidationPx: '45000',
                  },
                  type: 'oneWay',
                },
              ],
              crossMarginSummary: {
                accountValue: '10500',
                totalMarginUsed: '500',
              },
            }),
            meta: vi.fn().mockResolvedValue({
              universe: [{ name: 'BTC', szDecimals: 3, maxLeverage: 50 }],
            }),
            allMids: vi.fn().mockResolvedValue({ BTC: '50000' }),
          }),
        );
        mockClientService.getExchangeClient = vi
          .fn()
          .mockReturnValue(createMockExchangeClient({ order: mockOrder }));

        const result = await provider.closePositions({ closeAll: true });

        expect(result.success).toBe(true);
        expect(mockOrder).toHaveBeenCalledWith(
          expect.objectContaining({
            orders: [expect.objectContaining({ s: '0.1', r: true })],
          }),
        );
      });

      it('reports a position smaller than one size increment as failed and still closes the rest', async () => {
        // 0.0004 BTC floors to 0 at szDecimals 3; submitting "0" would be
        // rejected. The remaining position must still close with its own status
        // mapped to the right symbol, and the skipped one must surface as a
        // failure so a caller cannot read "closed everything" from the result
        const mockOrder = vi.fn().mockResolvedValue({
          response: { data: { statuses: [{ filled: {} }] } },
        });
        mockClientService.getInfoClient = vi.fn().mockReturnValue(
          createMockInfoClient({
            clearinghouseState: vi.fn().mockResolvedValue({
              marginSummary: { totalMarginUsed: '500', accountValue: '10500' },
              withdrawable: '10000',
              assetPositions: [
                {
                  position: {
                    coin: 'BTC',
                    szi: '0.0004', // dust
                    entryPx: '50000',
                    positionValue: '20',
                    unrealizedPnl: '1',
                    marginUsed: '2',
                    leverage: { type: 'cross', value: 10 },
                    liquidationPx: '45000',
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
                  },
                  type: 'oneWay',
                },
              ],
              crossMarginSummary: {
                accountValue: '10500',
                totalMarginUsed: '500',
              },
            }),
          }),
        );
        mockClientService.getExchangeClient = vi
          .fn()
          .mockReturnValue(createMockExchangeClient({ order: mockOrder }));

        const result = await provider.closePositions({ closeAll: true });

        expect(mockOrder).toHaveBeenCalledWith(
          expect.objectContaining({
            orders: [expect.objectContaining({ s: '1.5', r: true })],
          }),
        );
        expect(result).toMatchObject({
          success: true,
          successCount: 1,
          failureCount: 1,
        });
        // results keeps the requested order (BTC dust first, then ETH), so a
        // consumer correlating results to positions by index stays correct
        expect(result.results).toStrictEqual([
          {
            symbol: 'BTC',
            success: false,
            error: PERPS_ERROR_CODES.ORDER_SIZE_POSITIVE,
          },
          { symbol: 'ETH', success: true, error: undefined },
        ]);
      });

      it('credits a HIP-3 margin transfer only to its own order in a mixed batch', async () => {
        // [BTC (main), xyz:STOCK1 (HIP-3)] where BTC fills and the HIP-3 close
        // fails. A transfer list compacted to HIP-3 positions only would be read
        // with BTC's status index and move xyz margin for a close that failed.
        const hip3Provider = createTestProvider({
          hip3Enabled: true,
          allowlistMarkets: ['xyz:*'],
          // Manual transfer-back only runs outside unified accounts, which is
          // the mode this alignment matters in
          useUnifiedAccount: false,
          initialAssetMapping: [
            ['BTC', 0],
            ['xyz:STOCK1', 110000],
          ],
        });
        const mockOrder = vi.fn().mockResolvedValue({
          response: {
            data: {
              statuses: [
                { filled: {} },
                { error: 'Reduce only order rejected' },
              ],
            },
          },
        });
        mockClientService.getInfoClient = vi.fn().mockReturnValue(
          createMockInfoClient({
            clearinghouseState: vi
              .fn()
              .mockImplementation((params?: { dex?: string }) =>
                Promise.resolve({
                  marginSummary: {
                    totalMarginUsed: '600',
                    accountValue: '10600',
                  },
                  withdrawable: '10000',
                  assetPositions:
                    params?.dex === 'xyz'
                      ? [
                          {
                            position: {
                              coin: 'xyz:STOCK1',
                              szi: '10',
                              entryPx: '95',
                              positionValue: '1000',
                              unrealizedPnl: '50',
                              marginUsed: '100',
                              leverage: { type: 'isolated', value: 5 },
                              liquidationPx: '70',
                            },
                            type: 'oneWay',
                          },
                        ]
                      : [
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
                            },
                            type: 'oneWay',
                          },
                        ],
                  crossMarginSummary: {
                    accountValue: '10600',
                    totalMarginUsed: '600',
                  },
                }),
              ),
            perpDexs: vi
              .fn()
              .mockResolvedValue([
                null,
                { name: 'xyz', url: 'https://xyz.com' },
              ]),
            meta: vi.fn().mockImplementation((params?: { dex?: string }) =>
              params?.dex === 'xyz'
                ? Promise.resolve({
                    universe: [
                      { name: 'xyz:STOCK1', szDecimals: 2, maxLeverage: 20 },
                    ],
                    collateralToken: 0,
                  })
                : Promise.resolve({
                    universe: [{ name: 'BTC', szDecimals: 3, maxLeverage: 50 }],
                  }),
            ),
            metaAndAssetCtxs: vi
              .fn()
              .mockImplementation((params?: { dex?: string }) =>
                params?.dex === 'xyz'
                  ? Promise.resolve([
                      {
                        universe: [
                          {
                            name: 'xyz:STOCK1',
                            szDecimals: 2,
                            maxLeverage: 20,
                          },
                        ],
                        collateralToken: 0,
                      },
                      [
                        {
                          funding: '0.0001',
                          openInterest: '100',
                          prevDayPx: '95',
                          dayNtlVlm: '10000',
                          markPx: '100',
                          midPx: '100',
                          oraclePx: '100',
                        },
                      ],
                    ])
                  : Promise.resolve([
                      {
                        universe: [
                          { name: 'BTC', szDecimals: 3, maxLeverage: 50 },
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
                      ],
                    ]),
              ),
            allMids: vi
              .fn()
              .mockImplementation((params?: { dex?: string }) =>
                params?.dex === 'xyz'
                  ? Promise.resolve({ 'xyz:STOCK1': '100' })
                  : Promise.resolve({ BTC: '50000' }),
              ),
          }),
        );
        mockClientService.getExchangeClient = vi
          .fn()
          .mockReturnValue(createMockExchangeClient({ order: mockOrder }));
        (mockPlatformDependencies.debugLogger.log as Mock).mockClear();

        const result = await hip3Provider.closePositions({ closeAll: true });

        expect(result.successCount).toBe(1);
        expect(result.failureCount).toBe(1);
        const failed = result.results.find((entry) => !entry.success);
        expect(failed).toMatchObject({
          symbol: 'xyz:STOCK1',
          error: PERPS_ERROR_CODES.REDUCE_ONLY_VIOLATION,
          errorCode: PERPS_ERROR_CODES.REDUCE_ONLY_VIOLATION,
        });
        expect(JSON.stringify(failed)).not.toContain('Reduce only');
        const attached = failed ? getProviderErrorCause(failed) : undefined;
        expect(attached?.message).toBe(PERPS_ERROR_CODES.REDUCE_ONLY_VIOLATION);
        expect(attached?.cause).toMatchObject({
          message: 'Reduce only order rejected',
        });
        // The HIP-3 close failed, so no freed-margin transfer may be initiated —
        // the successful BTC order carries no transfer of its own
        expect(
          mockPlatformDependencies.debugLogger.log,
        ).not.toHaveBeenCalledWith(
          'Position closed successfully, initiating manual auto-transfer back',
          expect.anything(),
        );
      });

      it('reports every position as failed when all of them are dust', async () => {
        // An empty result here would be indistinguishable from "no positions
        // matched", so each skipped position carries its own failure
        const mockOrder = vi.fn();
        mockClientService.getInfoClient = vi.fn().mockReturnValue(
          createMockInfoClient({
            clearinghouseState: vi.fn().mockResolvedValue({
              marginSummary: { totalMarginUsed: '5', accountValue: '10005' },
              withdrawable: '10000',
              assetPositions: [
                {
                  position: {
                    coin: 'BTC',
                    szi: '0.0004',
                    entryPx: '50000',
                    positionValue: '20',
                    unrealizedPnl: '1',
                    marginUsed: '2',
                    leverage: { type: 'cross', value: 10 },
                    liquidationPx: '45000',
                  },
                  type: 'oneWay',
                },
              ],
              crossMarginSummary: {
                accountValue: '10005',
                totalMarginUsed: '5',
              },
            }),
          }),
        );
        mockClientService.getExchangeClient = vi
          .fn()
          .mockReturnValue(createMockExchangeClient({ order: mockOrder }));

        const result = await provider.closePositions({ closeAll: true });

        expect(mockOrder).not.toHaveBeenCalled();
        expect(result).toMatchObject({
          success: false,
          successCount: 0,
          failureCount: 1,
        });
        expect(result.results).toStrictEqual([
          {
            symbol: 'BTC',
            success: false,
            error: PERPS_ERROR_CODES.ORDER_SIZE_POSITIVE,
          },
        ]);
      });

      it('handles batch close errors', async () => {
        mockClientService.getInfoClient = vi.fn().mockReturnValue(
          createMockInfoClient({
            clearinghouseState: vi.fn().mockResolvedValue({
              marginSummary: { totalMarginUsed: '1000', accountValue: '11000' },
              withdrawable: '10000',
              assetPositions: [
                {
                  position: {
                    coin: 'BTC',
                    szi: '1.0',
                    entryPx: '50000',
                    positionValue: '50000',
                    unrealizedPnl: '100',
                    marginUsed: '1000',
                    leverage: { type: 'cross', value: 10 },
                    liquidationPx: '45000',
                  },
                  type: 'oneWay',
                },
              ],
              crossMarginSummary: {
                accountValue: '11000',
                totalMarginUsed: '1000',
              },
            }),
          }),
        );

        mockClientService.getExchangeClient = vi.fn().mockReturnValue(
          createMockExchangeClient({
            order: vi.fn().mockRejectedValue(new Error('Order failed')),
          }),
        );

        const result = await provider.closePositions({ closeAll: true });

        expect(result.success).toBe(false);
        expect(result.successCount).toBe(0);
        expect(result.failureCount).toBe(1);
        expect(result.results[0].success).toBe(false);
        expect(result.results[0].error).toBe(PERPS_ERROR_CODES.UNKNOWN_ERROR);
        expect(result.results[0].error).not.toContain('Order failed');
      });
    });
  });

  describe('updatePositionTPSL', () => {
    it('updates position TP/SL successfully', async () => {
      const updateParams = {
        symbol: 'ETH',
        takeProfitPrice: '3500',
        stopLossPrice: '2500',
      };

      const result = await provider.updatePositionTPSL(updateParams);

      expect(result.success).toBe(true);
      expect(result.orderId).toBeDefined();
    });

    it('handles update with only take profit price', async () => {
      const updateParams = {
        symbol: 'ETH',
        takeProfitPrice: '3500',
      };

      const result = await provider.updatePositionTPSL(updateParams);

      expect(result.success).toBe(true);
    });

    it('handles update with only stop loss price', async () => {
      const updateParams = {
        symbol: 'ETH',
        stopLossPrice: '2500',
      };

      const result = await provider.updatePositionTPSL(updateParams);

      expect(result.success).toBe(true);
    });
  });

  describe('ADR 0064 subscription cloid marking on replace and batch paths', () => {
    const subscriptionResolution = {
      feeBips: 0,
      discountBips: 10000,
      source: 'subscription' as const,
      subscription: { eligible: true, reason: 'eligible' as const },
      subscriptionWaiverKind: 'full' as const,
    };

    const rewardsResolution = {
      feeBips: 6.5,
      discountBips: 3500,
      source: 'rewards' as const,
      subscription: { eligible: false, reason: 'not-entitled' as const },
    };

    const editParams = {
      orderId: '123',
      newOrder: {
        symbol: 'BTC',
        isBuy: true,
        size: '0.2',
        price: '52000',
        orderType: 'limit',
      } as OrderParams,
    };

    it('leaves the replacement cloid unmarked because modify charges no builder fee', () => {
      // `modify` carries no builder field, so no MetaMask fee is charged on the
      // action. Marking it would report a reduction on an order that paid
      // nothing; the replacement inherits the resting order's attribution.
      return (async () => {
        provider.setUserFeeResolution(subscriptionResolution);

        const result = await provider.editOrder(editParams);

        expect(result.success).toBe(true);
        const modifyCalls = (
          mockClientService.getExchangeClient().modify as Mock
        ).mock.calls;
        expect(modifyCalls.length).toBeGreaterThan(0);
        modifyCalls.forEach(([payload]) => {
          const cloid = (payload as { order: { c?: string } }).order.c;
          expect(hasFeeReductionAppliedFlag(cloid)).toBe(false);
          expect(isSubscriptionProgramCloid(cloid)).toBe(false);
        });
      })();
    });

    it('marks the cloid on the batch close path', async () => {
      mockClientService.getInfoClient = vi.fn().mockReturnValue(
        createMockInfoClient({
          clearinghouseState: vi.fn().mockResolvedValue({
            marginSummary: { totalMarginUsed: '1500', accountValue: '11500' },
            withdrawable: '10000',
            assetPositions: [
              {
                position: {
                  coin: 'BTC',
                  szi: '1.5',
                  entryPx: '50000',
                  positionValue: '75000',
                  unrealizedPnl: '100',
                  marginUsed: '1000',
                  leverage: { type: 'cross', value: 10 },
                  liquidationPx: '45000',
                },
                type: 'oneWay',
              },
              {
                position: {
                  coin: 'ETH',
                  szi: '-2.0',
                  entryPx: '3000',
                  positionValue: '6000',
                  unrealizedPnl: '50',
                  marginUsed: '500',
                  leverage: { type: 'cross', value: 10 },
                  liquidationPx: '3300',
                },
                type: 'oneWay',
              },
            ],
            crossMarginSummary: {
              accountValue: '11500',
              totalMarginUsed: '1500',
            },
          }),
          meta: vi.fn().mockResolvedValue({
            universe: [
              { name: 'BTC', szDecimals: 3, maxLeverage: 50 },
              { name: 'ETH', szDecimals: 4, maxLeverage: 50 },
            ],
          }),
          allMids: vi.fn().mockResolvedValue({ BTC: '50000', ETH: '3000' }),
          frontendOpenOrders: vi.fn().mockResolvedValue([]),
        }),
      );
      provider.setUserFeeResolution(subscriptionResolution);

      await provider.closePositions({ closeAll: true });

      const batchOrders = (
        mockClientService.getExchangeClient().order as Mock
      ).mock.calls.flatMap(
        (call) => (call[0] as { orders: { c?: string }[] }).orders,
      );
      expect(batchOrders.length).toBeGreaterThan(0);
      batchOrders.forEach((order) => {
        expect(hasFeeReductionAppliedFlag(order.c)).toBe(true);
      });
      // Every order in the batch still needs its own id.
      expect(new Set(batchOrders.map((order) => order.c)).size).toBe(
        batchOrders.length,
      );
    });

    it('leaves the cloid unmarked when any other fee source wins', async () => {
      provider.setUserFeeResolution(rewardsResolution);

      const result = await provider.editOrder(editParams);

      expect(result.success).toBe(true);
      const modifyCalls = (mockClientService.getExchangeClient().modify as Mock)
        .mock.calls;
      expect(modifyCalls.length).toBeGreaterThan(0);
      modifyCalls.forEach(([payload]) => {
        expect(
          hasFeeReductionAppliedFlag(
            (payload as { order: { c?: string } }).order.c,
          ),
        ).toBe(false);
      });
    });
  });
});
