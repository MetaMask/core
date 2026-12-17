/* eslint-disable */
vi.mock('@nktkas/hyperliquid', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@nktkas/hyperliquid')>();
  return {
    ...actual,
    HyperliquidError: class MockHyperliquidError extends Error {},
  };
});

import { ExchangeClient, HyperliquidError } from '@nktkas/hyperliquid';
import type { InfoClient, MetaResponse } from '@nktkas/hyperliquid';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock, Mocked, MockedClass, MockedFunction } from 'vitest';

import { HYPERLIQUID_ACCOUNT_SUPPORT_RECHECK_MS } from '../../../src/constants/hyperLiquidConfig.js';
import { ORDER_SLIPPAGE_CONFIG } from '../../../src/constants/perpsConfig.js';
import { createInternalGuardedHyperLiquidClient } from '../../../src/internal/guardedHyperLiquidClient.js';
import { PERPS_ERROR_CODES } from '../../../src/perpsErrorCodes.js';
import { HyperLiquidProvider } from '../../../src/providers/HyperLiquidProvider.js';
import { HyperLiquidClientService } from '../../../src/services/HyperLiquidClientService.js';
import { HyperLiquidSubscriptionService } from '../../../src/services/HyperLiquidSubscriptionService.js';
import { HyperLiquidWalletService } from '../../../src/services/HyperLiquidWalletService.js';
import { TradingReadinessCache } from '../../../src/services/TradingReadinessCache.js';
import type {
  PerpsPlatformDependencies,
  Order,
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
import { createMockPosition } from '../../helpers/providerMocks.js';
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
  twapHistory: vi.fn().mockResolvedValue([]),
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

const createMockReferralResponse = (): Awaited<
  ReturnType<InfoClient['referral']>
> => ({
  referredBy: {
    referrer: '0x0000000000000000000000000000000000000001',
    code: 'MMCSI',
  },
  cumVlm: '0',
  unclaimedRewards: '0',
  claimedRewards: '0',
  builderRewards: '0',
  referrerState: {
    stage: 'ready',
    data: {
      code: 'MMCSI',
      nReferrals: 0,
      referralStates: [],
    },
  },
  rewardHistory: [],
  tokenToState: [],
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

// Tests that need the real validation rules share one copy loaded while the
// file is collected. A vi.importActual inside a test waits on the module
// loader, which on a busy machine with coverage can outlast the 5 s timeout.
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
      ensureTransportReady: vi.fn().mockResolvedValue(undefined),
      getConnectionEpoch: vi.fn().mockReturnValue(1),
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
      getAccountStreamAddress: vi
        .fn()
        .mockReturnValue('0x1234567890123456789012345678901234567890'),
      isMainAccountSignerReady: vi.fn().mockReturnValue(true),
      requiresSignatureConfirmation: vi.fn().mockReturnValue(false),
      getSelectedKeyringType: vi.fn().mockReturnValue('HD Key Tree'),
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
      hasPostSettlementActiveAssetLeverageConflict: vi
        .fn()
        .mockReturnValue(false),
      beginActiveAssetLeverageWrite: vi.fn(() => {
        mockSubscriptionService.getLiveActiveAssetLeverage.mockReturnValue(
          null,
        );
        return vi.fn();
      }),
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

  describe('leverage already set on the venue', () => {
    const user = '0x1234567890123456789012345678901234567890' as const;
    const order: OrderParams = {
      symbol: 'BTC',
      isBuy: true,
      size: '0.1',
      orderType: 'market',
      currentPrice: 50000,
      leverage: 5,
      marginMode: 'cross',
    };

    it('sends only the order when the live stream reports the requested setting', async () => {
      mockSubscriptionService.getLiveActiveAssetLeverage.mockReturnValue({
        type: 'cross',
        value: 5,
      });

      const result = await provider.placeOrder(order);

      expect(result).toMatchObject({ success: true });
      expect(
        mockSubscriptionService.getLiveActiveAssetLeverage,
      ).toHaveBeenCalledWith('BTC', user);
      expect(
        mockClientService.getExchangeClient().updateLeverage,
      ).not.toHaveBeenCalled();
      expect(mockClientService.getExchangeClient().order).toHaveBeenCalledTimes(
        1,
      );
    });

    it('skips the update for the open position mode when the stream reports it', async () => {
      // The default venue mock holds a cross BTC position.
      mockSubscriptionService.getLiveActiveAssetLeverage.mockReturnValue({
        type: 'cross',
        value: 5,
      });

      const result = await provider.placeOrder({
        ...order,
        marginMode: undefined,
      });

      expect(result).toMatchObject({ success: true });
      expect(
        mockClientService.getExchangeClient().updateLeverage,
      ).not.toHaveBeenCalled();
    });

    it.each([
      ['leverage value', { type: 'cross', value: 3 }],
      ['margin mode', { type: 'isolated', value: 5, rawUsd: '0.0' }],
    ] as const)(
      'updates leverage when the live %s differs',
      async (_difference, liveLeverage) => {
        mockSubscriptionService.getLiveActiveAssetLeverage.mockReturnValue(
          liveLeverage,
        );

        await provider.placeOrder(order);

        expect(
          mockClientService.getExchangeClient().updateLeverage,
        ).toHaveBeenCalledWith({ asset: 0, isCross: true, leverage: 5 });
      },
    );

    it('updates leverage when no live stream has a frame on this connection', async () => {
      mockSubscriptionService.getLiveActiveAssetLeverage.mockReturnValue(null);

      await provider.placeOrder(order);

      expect(
        mockClientService.getExchangeClient().updateLeverage,
      ).toHaveBeenCalledWith({ asset: 0, isCross: true, leverage: 5 });
    });

    it('updates leverage again after another client changes it', async () => {
      mockSubscriptionService.getLiveActiveAssetLeverage.mockReturnValue({
        type: 'cross',
        value: 5,
      });
      await provider.placeOrder(order);
      // The venue pushed a frame with the other client's setting.
      mockSubscriptionService.getLiveActiveAssetLeverage.mockReturnValue({
        type: 'cross',
        value: 10,
      });

      await provider.placeOrder(order);

      expect(
        mockClientService.getExchangeClient().updateLeverage,
      ).toHaveBeenCalledTimes(1);
      expect(mockClientService.getExchangeClient().order).toHaveBeenCalledTimes(
        2,
      );
    });

    it('updates leverage when the live frame belongs to another account', async () => {
      mockSubscriptionService.getLiveActiveAssetLeverage.mockImplementation(
        (_symbol, userAddress) =>
          userAddress === user ? null : { type: 'cross', value: 5 },
      );

      await provider.placeOrder(order);

      expect(
        mockClientService.getExchangeClient().updateLeverage,
      ).toHaveBeenCalledTimes(1);
    });

    it('updates leverage without reading the stream when the network changed', async () => {
      mockSubscriptionService.getLiveActiveAssetLeverage.mockReturnValue({
        type: 'cross',
        value: 5,
      });
      // The order's account context is mainnet; the client is now on testnet.
      mockClientService.getNetwork.mockReturnValue('testnet');

      await provider.placeOrder(order);

      expect(
        mockSubscriptionService.getLiveActiveAssetLeverage,
      ).not.toHaveBeenCalledWith('BTC', user);
      expect(
        mockClientService.getExchangeClient().updateLeverage,
      ).toHaveBeenCalledTimes(1);
    });

    it('registers the write before sending the update and reports it applied', async () => {
      // The stream still reports 5x when this order asks for 10x.
      mockSubscriptionService.getLiveActiveAssetLeverage.mockReturnValue({
        type: 'cross',
        value: 5,
      });
      const finish = vi.fn();
      const { beginActiveAssetLeverageWrite } = mockSubscriptionService;
      beginActiveAssetLeverageWrite.mockImplementation(() => {
        mockSubscriptionService.getLiveActiveAssetLeverage.mockReturnValue(
          null,
        );
        return finish;
      });
      const { updateLeverage } = vi.mocked(
        mockClientService.getExchangeClient(),
      );

      await provider.placeOrder({ ...order, leverage: 10 });

      expect(beginActiveAssetLeverageWrite).toHaveBeenCalledWith('BTC', user, {
        type: 'cross',
        value: 10,
      });
      expect(
        beginActiveAssetLeverageWrite.mock.invocationCallOrder[0],
      ).toBeLessThan(updateLeverage.mock.invocationCallOrder[0]);
      expect(finish).toHaveBeenCalledWith('applied');
      expect(finish.mock.invocationCallOrder[0]).toBeGreaterThan(
        updateLeverage.mock.invocationCallOrder[0],
      );
    });

    it.each([
      [
        'rejected after a venue refusal',
        Object.assign(new HyperliquidError('bad leverage'), {
          name: 'ApiRequestError',
        }),
        'rejected',
      ],
      [
        'unknown after a transport failure',
        new Error('socket closed'),
        'unknown',
      ],
    ] as const)('reports the write %s', async (_failure, error, outcome) => {
      const finish = vi.fn();
      mockSubscriptionService.beginActiveAssetLeverageWrite.mockReturnValue(
        finish,
      );
      vi.mocked(
        mockClientService.getExchangeClient().updateLeverage,
      ).mockRejectedValueOnce(error);

      const result = await provider.placeOrder(order);

      expect(result).toMatchObject({ success: false });
      expect(finish).toHaveBeenCalledTimes(1);
      expect(finish).toHaveBeenCalledWith(outcome);
    });

    it('reports the write rejected and skips order dispatch when updateLeverage resolves with a non-ok status', async () => {
      const finish = vi.fn();
      mockSubscriptionService.beginActiveAssetLeverageWrite.mockReturnValue(
        finish,
      );
      const exchangeClient = mockClientService.getExchangeClient();
      exchangeClient.updateLeverage = vi.fn().mockResolvedValueOnce({
        status: 'err',
        response: 'Invalid leverage',
      });

      const result = await provider.placeOrder(order);

      expect(result).toMatchObject({ success: false });
      expect(finish).toHaveBeenCalledTimes(1);
      expect(finish).toHaveBeenCalledWith('rejected');
      expect(exchangeClient.order).not.toHaveBeenCalled();
    });

    it('still sends updateLeverage after a timed-out write and reconnect snapshot until a confirmed write settles', async () => {
      const { HyperLiquidSubscriptionService: RealSubscriptionService } =
        await vi.importActual<
          typeof import('../../../src/services/HyperLiquidSubscriptionService.js')
        >('../../../src/services/HyperLiquidSubscriptionService.js');

      type LiveSubscriptionClient = NonNullable<
        ReturnType<HyperLiquidClientService['getSubscriptionClient']>
      >;
      type ActiveAssetDataFn = LiveSubscriptionClient['activeAssetData'];
      type ActiveAssetDataListener = Parameters<ActiveAssetDataFn>[1];
      let epoch = 1;
      const listeners: ActiveAssetDataListener[] = [];
      const activeAssetData = vi.fn<ActiveAssetDataFn>(
        async (_params, callback) => {
          listeners.push(callback);
          return {
            failureSignal: new AbortController().signal,
            unsubscribe: vi.fn().mockResolvedValue(undefined),
          };
        },
      );
      const subscriptionClient: Partial<LiveSubscriptionClient> = {
        activeAssetData,
      };
      mockClientService.ensureTransportReady.mockResolvedValue(undefined);
      mockClientService.getConnectionEpoch.mockImplementation(() => epoch);
      mockClientService.getSubscriptionClient.mockReturnValue(
        subscriptionClient as LiveSubscriptionClient,
      );

      const realSubscriptionService = new RealSubscriptionService(
        mockClientService,
        mockWalletService,
        createMockInfrastructure(),
      );
      mockSubscriptionService.getLiveActiveAssetLeverage.mockImplementation(
        (symbol, userAddress) =>
          realSubscriptionService.getLiveActiveAssetLeverage(
            symbol,
            userAddress,
          ),
      );
      mockSubscriptionService.hasPostSettlementActiveAssetLeverageConflict.mockImplementation(
        (symbol, userAddress, expected) =>
          realSubscriptionService.hasPostSettlementActiveAssetLeverageConflict(
            symbol,
            userAddress,
            expected,
          ),
      );
      mockSubscriptionService.beginActiveAssetLeverageWrite.mockImplementation(
        (symbol, userAddress, setting) =>
          realSubscriptionService.beginActiveAssetLeverageWrite(
            symbol,
            userAddress,
            setting,
          ),
      );

      const cleanup = realSubscriptionService.subscribeToActiveAssetData({
        symbol: 'BTC',
        callback: vi.fn(),
      });
      await vi.waitFor(() => {
        expect(listeners).toHaveLength(1);
      });

      const frame5x = {
        user,
        coin: 'BTC',
        leverage: { type: 'cross' as const, value: 5 },
        maxTradeSzs: ['10', '10'] as [string, string],
        availableToTrade: ['1000', '1000'] as [string, string],
        markPx: '50000',
      };
      listeners[0](frame5x);

      const { updateLeverage } = vi.mocked(
        mockClientService.getExchangeClient(),
      );
      // 5x -> 10x write times out locally before the venue answers.
      updateLeverage.mockRejectedValueOnce(new Error('Request timeout'));
      const timedOutOrder = await provider.placeOrder({
        ...order,
        leverage: 10,
      });
      expect(timedOutOrder).toMatchObject({ success: false });
      expect(updateLeverage).toHaveBeenCalledTimes(1);
      expect(updateLeverage).toHaveBeenLastCalledWith({
        asset: 0,
        isCross: true,
        leverage: 10,
      });

      // Reconnect opens a replacement socket that snapshots 5x before the
      // venue processes the earlier 10x write and pushes 10x.
      epoch = 2;
      await realSubscriptionService.restoreSubscriptions();
      await vi.waitFor(() => {
        expect(listeners).toHaveLength(2);
      });
      listeners[1](frame5x);

      // The next 5x order must not trust the snapshot and must send updateLeverage.
      const recoveryOrder = await provider.placeOrder({
        ...order,
        leverage: 5,
      });
      expect(recoveryOrder).toMatchObject({ success: true });
      expect(updateLeverage).toHaveBeenCalledTimes(2);
      expect(updateLeverage).toHaveBeenLastCalledWith({
        asset: 0,
        isCross: true,
        leverage: 5,
      });

      // Once a fresh post-settlement frame confirms 5x, the following matching
      // order resumes skipping updateLeverage.
      listeners[1](frame5x);
      const skippedOrder = await provider.placeOrder({ ...order, leverage: 5 });
      expect(skippedOrder).toMatchObject({ success: true });
      expect(updateLeverage).toHaveBeenCalledTimes(2);

      cleanup();
    });

    it('falls back to updateLeverage when a concurrent order writes leverage while a skipped order waits in the guarded dispatch path', async () => {
      mockSubscriptionService.getLiveActiveAssetLeverage.mockReturnValue({
        type: 'cross',
        value: 5,
      });

      const baseExchange = createMockExchangeClient();
      const firstOrderHeld = createDeferred<void>();
      const releaseFirstOrder = createDeferred<void>();
      let heldFirstOrder = false;

      mockClientService.getExchangeClient.mockImplementation(
        (beforeDispatch, hooks) => {
          const guardedExchange: Partial<ExchangeClient> = {
            ...baseExchange,
            order: vi.fn(async (params) => {
              await hooks?.beforeSign?.();
              if (!heldFirstOrder) {
                heldFirstOrder = true;
                firstOrderHeld.resolve();
                await releaseFirstOrder.promise;
              }
              await beforeDispatch?.();
              return await baseExchange.order(params);
            }),
          };
          return guardedExchange as ExchangeClient;
        },
      );

      // First order matches live 5x in #prepareAssetForTrading and skips
      // updateLeverage, then waits inside the guarded order path.
      const firstOrderPromise = provider.placeOrder({ ...order, leverage: 5 });
      await firstOrderHeld.promise;
      expect(baseExchange.updateLeverage).not.toHaveBeenCalled();

      // Second concurrent order for the same wallet and market applies 10x.
      const secondResult = await provider.placeOrder({
        ...order,
        leverage: 10,
      });
      expect(secondResult).toMatchObject({ success: true });
      expect(baseExchange.updateLeverage).toHaveBeenCalledTimes(1);
      expect(baseExchange.updateLeverage).toHaveBeenNthCalledWith(1, {
        asset: 0,
        isCross: true,
        leverage: 10,
      });

      // Release the first order: its skipped 5x decision must be invalidated
      // and it must send updateLeverage(5x) before dispatching its order.
      releaseFirstOrder.resolve();
      const firstResult = await firstOrderPromise;

      expect(firstResult).toMatchObject({ success: true });
      expect(baseExchange.updateLeverage).toHaveBeenCalledTimes(2);
      expect(baseExchange.updateLeverage).toHaveBeenNthCalledWith(2, {
        asset: 0,
        isCross: true,
        leverage: 5,
      });
      expect(baseExchange.order).toHaveBeenCalledTimes(2);
      expect(
        vi.mocked(baseExchange.updateLeverage).mock.invocationCallOrder[1],
      ).toBeLessThan(vi.mocked(baseExchange.order).mock.invocationCallOrder[1]);
    });

    it('falls back to updateLeverage when a concurrent order writes leverage while a skipped HIP-3 order waits in pre-order margin handling', async () => {
      const hip3Symbol = 'xyz:XYZ100';
      const hip3AssetId = 110000;
      const hip3Provider = createTestProvider({
        hip3Enabled: true,
        allowlistMarkets: ['xyz:*'],
        useUnifiedAccount: false,
        initialAssetMapping: [[hip3Symbol, hip3AssetId]],
      });

      const firstOrderHeld = createDeferred<void>();
      const releaseFirstOrder = createDeferred<void>();
      let preparedFirstOrder = false;
      let heldFirstOrder = false;

      mockSubscriptionService.getLiveActiveAssetLeverage.mockImplementation(
        () => {
          preparedFirstOrder = true;
          return {
            type: 'isolated',
            value: 5,
            rawUsd: '0',
          };
        },
      );

      const info = vi.mocked(mockClientService.getInfoClient());
      info.allMids.mockResolvedValue({ [hip3Symbol]: '50000' });
      info.meta.mockResolvedValue({
        universe: [
          {
            name: hip3Symbol,
            szDecimals: 3,
            maxLeverage: 20,
            marginTableId: 1,
          },
        ],
        marginTables: [],
        collateralToken: 0,
      });
      info.perpDexs.mockResolvedValue([
        null,
        {
          name: 'xyz',
          fullName: 'XYZ',
          deployer: user,
          oracleUpdater: null,
          feeRecipient: null,
          assetToStreamingOiCap: [],
          subDeployers: [],
          deployerFeeScale: '1',
          lastDeployerFeeScaleChangeTime: '0',
          assetToFundingMultiplier: [],
          assetToFundingInterestRate: [],
        },
      ]);
      info.clearinghouseState.mockImplementation(async () => {
        if (preparedFirstOrder && !heldFirstOrder) {
          heldFirstOrder = true;
          firstOrderHeld.resolve();
          await releaseFirstOrder.promise;
        }
        return {
          assetPositions: [],
          marginSummary: {
            accountValue: '10000',
            totalMarginUsed: '0',
            totalNtlPos: '0',
            totalRawUsd: '10000',
          },
          crossMarginSummary: {
            accountValue: '10000',
            totalMarginUsed: '0',
            totalNtlPos: '0',
            totalRawUsd: '10000',
          },
          crossMaintenanceMarginUsed: '0',
          withdrawable: '10000',
          time: Date.now(),
        };
      });

      const exchange = vi.mocked(mockClientService.getExchangeClient());
      const hip3Order: OrderParams = {
        ...order,
        symbol: hip3Symbol,
        marginMode: 'isolated',
        leverage: 5,
      };

      // First order skips updateLeverage in #prepareAssetForTrading, then waits
      // inside #handleHip3PreOrder (HIP-3 margin calculation).
      const firstOrderPromise = hip3Provider.placeOrder(hip3Order);
      await Promise.race([
        firstOrderHeld.promise,
        firstOrderPromise.then((result) => {
          throw new Error(
            `First order returned before holding: ${JSON.stringify(result)}`,
          );
        }),
      ]);
      expect(exchange.updateLeverage).not.toHaveBeenCalled();

      // Second concurrent order applies 10x for the same wallet and HIP-3 market.
      const secondResult = await hip3Provider.placeOrder({
        ...hip3Order,
        leverage: 10,
      });
      expect(secondResult).toMatchObject({ success: true });
      expect(exchange.updateLeverage).toHaveBeenCalledTimes(1);
      expect(exchange.updateLeverage).toHaveBeenNthCalledWith(1, {
        asset: hip3AssetId,
        isCross: false,
        leverage: 10,
      });

      // Release the first order: it must re-verify and send updateLeverage(5x)
      // before dispatching its order.
      releaseFirstOrder.resolve();
      const firstResult = await firstOrderPromise;

      expect(firstResult).toMatchObject({ success: true });
      expect(exchange.updateLeverage).toHaveBeenCalledTimes(2);
      expect(exchange.updateLeverage).toHaveBeenNthCalledWith(2, {
        asset: hip3AssetId,
        isCross: false,
        leverage: 5,
      });
      expect(exchange.order).toHaveBeenCalledTimes(2);
      expect(exchange.updateLeverage.mock.invocationCallOrder[1]).toBeLessThan(
        exchange.order.mock.invocationCallOrder[1],
      );
    });

    it('blocks order dispatch when the active account switches while a beforeDispatch leverage fallback is pending', async () => {
      mockSubscriptionService.getLiveActiveAssetLeverage.mockReturnValue({
        type: 'cross',
        value: 5,
      });

      const baseExchange = createMockExchangeClient();
      const orderPausedBeforeDispatch = createDeferred<void>();
      const releaseOrderIntoDispatch = createDeferred<void>();
      const fallbackUpdateHeld = createDeferred<void>();
      const releaseFallbackUpdate = createDeferred<{
        status: 'ok';
        response: { type: 'default' };
      }>();

      vi.mocked(baseExchange.updateLeverage).mockImplementation(async () => {
        fallbackUpdateHeld.resolve();
        return await releaseFallbackUpdate.promise;
      });

      mockClientService.getExchangeClient.mockImplementation(
        (beforeDispatch, hooks) => {
          const guardedExchange: Partial<ExchangeClient> = {
            ...baseExchange,
            order: vi.fn(async (params) => {
              await hooks?.beforeSign?.();
              orderPausedBeforeDispatch.resolve();
              await releaseOrderIntoDispatch.promise;
              await beforeDispatch?.();
              return await baseExchange.order(params);
            }),
          };
          return guardedExchange as ExchangeClient;
        },
      );

      // Order matches live 5x during preparation and signing, then pauses right
      // before beforeDispatch runs.
      const orderPromise = provider.placeOrder({ ...order, leverage: 5 });
      await orderPausedBeforeDispatch.promise;
      expect(baseExchange.updateLeverage).not.toHaveBeenCalled();

      // Drop the live leverage confirmation so beforeDispatch must fall back to
      // updateLeverage, then release the order into beforeDispatch.
      mockSubscriptionService.getLiveActiveAssetLeverage.mockReturnValue(null);
      releaseOrderIntoDispatch.resolve();
      await fallbackUpdateHeld.promise;

      expect(baseExchange.updateLeverage).toHaveBeenCalledTimes(1);
      expect(baseExchange.updateLeverage).toHaveBeenCalledWith({
        asset: 0,
        isCross: true,
        leverage: 5,
      });
      expect(baseExchange.order).not.toHaveBeenCalled();

      // Switch the active account while the fallback updateLeverage response is
      // still pending, then let updateLeverage resolve.
      mockWalletService.getUserAddressWithDefault.mockResolvedValue(
        '0x9999999999999999999999999999999999999999',
      );
      releaseFallbackUpdate.resolve({
        status: 'ok',
        response: { type: 'default' },
      });

      const result = await orderPromise;
      expect(result).toMatchObject({
        success: false,
        error: PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE,
      });
      expect(baseExchange.order).not.toHaveBeenCalled();
    });

    it('re-applies leverage before dispatch when a competing write runs during signing after a pre-sign fallback', async () => {
      // Live frame matches 5x during #prepareAssetForTrading, then drops so
      // pre-sign verification falls back to updateLeverage(5x) before signing.
      mockSubscriptionService.getLiveActiveAssetLeverage
        .mockReturnValueOnce({
          type: 'cross',
          value: 5,
        })
        .mockReturnValue(null);

      const baseExchange = createMockExchangeClient();
      const firstOrderSigningHeld = createDeferred<void>();
      const releaseFirstOrderSigning = createDeferred<void>();
      let heldFirstOrder = false;

      mockClientService.getExchangeClient.mockImplementation(
        (beforeDispatch, hooks) => {
          const guardedExchange: Partial<ExchangeClient> = {
            ...baseExchange,
            order: vi.fn(async (params) => {
              await hooks?.beforeSign?.();
              if (!heldFirstOrder) {
                heldFirstOrder = true;
                firstOrderSigningHeld.resolve();
                await releaseFirstOrderSigning.promise;
              }
              await beforeDispatch?.();
              return await baseExchange.order(params);
            }),
          };
          return guardedExchange as ExchangeClient;
        },
      );

      // First 5x order skips leverage in #prepareAssetForTrading, falls back to
      // updateLeverage(5x) before exchangeClient.order, then pauses during signing.
      const firstOrderPromise = provider.placeOrder({ ...order, leverage: 5 });
      await firstOrderSigningHeld.promise;

      expect(baseExchange.updateLeverage).toHaveBeenCalledTimes(1);
      expect(baseExchange.updateLeverage).toHaveBeenNthCalledWith(1, {
        asset: 0,
        isCross: true,
        leverage: 5,
      });
      expect(baseExchange.order).not.toHaveBeenCalled();

      // Competing 10x order runs while the 5x order is paused during signing.
      const secondResult = await provider.placeOrder({
        ...order,
        leverage: 10,
      });
      expect(secondResult).toMatchObject({ success: true });
      expect(baseExchange.updateLeverage).toHaveBeenCalledTimes(2);
      expect(baseExchange.updateLeverage).toHaveBeenNthCalledWith(2, {
        asset: 0,
        isCross: true,
        leverage: 10,
      });
      expect(baseExchange.order).toHaveBeenCalledTimes(1);

      // Resume the 5x order into beforeDispatch: it must detect the newer write
      // generation and re-apply 5x before dispatching its order.
      releaseFirstOrderSigning.resolve();
      const firstResult = await firstOrderPromise;

      expect(firstResult).toMatchObject({ success: true });
      expect(baseExchange.updateLeverage).toHaveBeenCalledTimes(3);
      expect(baseExchange.updateLeverage).toHaveBeenNthCalledWith(3, {
        asset: 0,
        isCross: true,
        leverage: 5,
      });
      expect(baseExchange.order).toHaveBeenCalledTimes(2);
      expect(
        vi.mocked(baseExchange.updateLeverage).mock.invocationCallOrder[2],
      ).toBeLessThan(vi.mocked(baseExchange.order).mock.invocationCallOrder[1]);
    });

    it('re-applies leverage and re-runs account check when a competing write applies while the post-fallback account check is held', async () => {
      const defaultUser = '0x1234567890123456789012345678901234567890';
      mockSubscriptionService.getLiveActiveAssetLeverage.mockReturnValue({
        type: 'cross',
        value: 5,
      });

      const baseExchange = createMockExchangeClient();
      const orderPausedBeforeDispatch = createDeferred<void>();
      const releaseOrderIntoDispatch = createDeferred<void>();
      const secondAccountCheckHeld = createDeferred<void>();
      const releaseSecondAccountCheck = createDeferred<void>();
      const events: string[] = [];
      let heldFirstOrder = false;
      let holdNextWalletLookup = false;
      let trackPostReleaseEvents = false;

      mockWalletService.getUserAddressWithDefault.mockImplementation(
        async () => {
          if (holdNextWalletLookup) {
            holdNextWalletLookup = false;
            secondAccountCheckHeld.resolve();
            await releaseSecondAccountCheck.promise;
            return defaultUser;
          }
          if (trackPostReleaseEvents) {
            events.push('walletLookup');
          }
          return defaultUser;
        },
      );

      let leverageCallCount = 0;
      vi.mocked(baseExchange.updateLeverage).mockImplementation(
        async (params) => {
          leverageCallCount += 1;
          if (trackPostReleaseEvents) {
            events.push(`updateLeverage:${params.leverage}`);
          }
          // Right after the 5x fallback updateLeverage resolves inside
          // beforeDispatch, hold the subsequent assertWritable() wallet lookup.
          if (leverageCallCount === 1) {
            holdNextWalletLookup = true;
          }
          return {
            status: 'ok',
            response: { type: 'default' },
          };
        },
      );

      const originalOrder = vi.mocked(baseExchange.order);
      vi.mocked(baseExchange.order).mockImplementation(async (params) => {
        if (trackPostReleaseEvents) {
          events.push(`order:${params.orders[0].s}`);
        }
        return {
          status: 'ok',
          response: {
            type: 'order',
            data: {
              statuses: [
                { filled: { totalSz: '0.1', avgPx: '50000', oid: 1 } },
              ],
            },
          },
        };
      });

      mockClientService.getExchangeClient.mockImplementation(
        (beforeDispatch, hooks) => {
          const guardedExchange: Partial<ExchangeClient> = {
            ...baseExchange,
            order: vi.fn(async (params) => {
              await hooks?.beforeSign?.();
              if (!heldFirstOrder) {
                heldFirstOrder = true;
                orderPausedBeforeDispatch.resolve();
                await releaseOrderIntoDispatch.promise;
              }
              await beforeDispatch?.();
              return await originalOrder(params);
            }),
          };
          return guardedExchange as ExchangeClient;
        },
      );

      // 5x order skips leverage in preparation, signs, and pauses right before
      // beforeDispatch runs.
      const firstOrderPromise = provider.placeOrder({
        ...order,
        size: '0.1',
        leverage: 5,
      });
      await orderPausedBeforeDispatch.promise;
      expect(baseExchange.updateLeverage).not.toHaveBeenCalled();

      // Drop live confirmation so beforeDispatch executes fallback updateLeverage(5x)
      // and then blocks inside the second assertWritable() wallet lookup.
      mockSubscriptionService.getLiveActiveAssetLeverage.mockReturnValue(null);
      releaseOrderIntoDispatch.resolve();
      await secondAccountCheckHeld.promise;

      expect(baseExchange.updateLeverage).toHaveBeenCalledTimes(1);
      expect(baseExchange.updateLeverage).toHaveBeenNthCalledWith(1, {
        asset: 0,
        isCross: true,
        leverage: 5,
      });
      expect(baseExchange.order).not.toHaveBeenCalled();

      // Competing 10x order applies while the 5x order is held in its second
      // assertWritable() check.
      const competingResult = await provider.placeOrder({
        ...order,
        size: '0.2',
        leverage: 10,
      });
      expect(competingResult).toMatchObject({ success: true });
      expect(baseExchange.updateLeverage).toHaveBeenCalledTimes(2);
      expect(baseExchange.updateLeverage).toHaveBeenNthCalledWith(2, {
        asset: 0,
        isCross: true,
        leverage: 10,
      });
      expect(baseExchange.order).toHaveBeenCalledTimes(1);

      // Release the held second assertWritable(): beforeDispatch must detect
      // the competing write synchronously, re-apply updateLeverage(5x), and
      // re-run assertWritable() before dispatching the 5x order.
      trackPostReleaseEvents = true;
      releaseSecondAccountCheck.resolve();
      const firstResult = await firstOrderPromise;

      expect(firstResult).toMatchObject({ success: true });
      expect(baseExchange.updateLeverage).toHaveBeenCalledTimes(3);
      expect(baseExchange.updateLeverage).toHaveBeenNthCalledWith(3, {
        asset: 0,
        isCross: true,
        leverage: 5,
      });
      expect(baseExchange.order).toHaveBeenCalledTimes(2);

      const reapplyIdx = events.indexOf('updateLeverage:5');
      const recheckAfterReapplyIdx = events.indexOf(
        'walletLookup',
        reapplyIdx + 1,
      );
      const orderDispatchIdx = events.indexOf('order:0.1');
      expect(reapplyIdx).toBeGreaterThanOrEqual(0);
      expect(recheckAfterReapplyIdx).toBeGreaterThan(reapplyIdx);
      expect(orderDispatchIdx).toBeGreaterThan(recheckAfterReapplyIdx);
    });

    it('waits for an earlier-started competing leverage write to settle before sending fallback updateLeverage and dispatching', async () => {
      mockSubscriptionService.getLiveActiveAssetLeverage.mockReturnValue({
        type: 'cross',
        value: 5,
      });

      const baseExchange = createMockExchangeClient();
      const firstOrderPausedBeforeDispatch = createDeferred<void>();
      const releaseFirstOrderIntoDispatch = createDeferred<void>();
      const competingWriteStarted = createDeferred<void>();
      const releaseCompetingWrite = createDeferred<{
        status: 'ok';
        response: { type: 'default' };
      }>();
      const events: string[] = [];
      let heldFirstOrder = false;

      vi.mocked(baseExchange.updateLeverage).mockImplementation(
        async (params) => {
          events.push(`updateLeverage:${params.leverage}:start`);
          if (params.leverage === 10) {
            competingWriteStarted.resolve();
            const result = await releaseCompetingWrite.promise;
            events.push('updateLeverage:10:end');
            return result;
          }
          events.push(`updateLeverage:${params.leverage}:end`);
          return {
            status: 'ok',
            response: { type: 'default' },
          };
        },
      );

      const originalOrder = vi.mocked(baseExchange.order);
      vi.mocked(baseExchange.order).mockImplementation(async (params) => {
        events.push(`order:${params.orders[0].s}`);
        return {
          status: 'ok',
          response: {
            type: 'order',
            data: {
              statuses: [
                { filled: { totalSz: '0.1', avgPx: '50000', oid: 1 } },
              ],
            },
          },
        };
      });

      mockClientService.getExchangeClient.mockImplementation(
        (beforeDispatch, hooks) => {
          const guardedExchange: Partial<ExchangeClient> = {
            ...baseExchange,
            order: vi.fn(async (params) => {
              await hooks?.beforeSign?.();
              if (!heldFirstOrder) {
                heldFirstOrder = true;
                firstOrderPausedBeforeDispatch.resolve();
                await releaseFirstOrderIntoDispatch.promise;
              }
              await beforeDispatch?.();
              return await originalOrder(params);
            }),
          };
          return guardedExchange as ExchangeClient;
        },
      );

      // First 5x order skips leverage in preparation, signs, and pauses right
      // before beforeDispatch runs.
      const fiveXOrderPromise = provider.placeOrder({
        ...order,
        size: '0.1',
        leverage: 5,
      });
      await firstOrderPausedBeforeDispatch.promise;
      expect(baseExchange.updateLeverage).not.toHaveBeenCalled();

      // Start an earlier competing 10x leverage write and hold it in flight.
      mockSubscriptionService.getLiveActiveAssetLeverage.mockReturnValue(null);
      const tenXOrderPromise = provider.placeOrder({
        ...order,
        size: '0.2',
        leverage: 10,
      });
      await competingWriteStarted.promise;

      expect(baseExchange.updateLeverage).toHaveBeenCalledTimes(1);
      expect(baseExchange.updateLeverage).toHaveBeenNthCalledWith(1, {
        asset: 0,
        isCross: true,
        leverage: 10,
      });

      // Release the skipped 5x order into beforeDispatch while 10x is still
      // pending: the 5x fallback must wait for the 10x write to settle rather
      // than sending updateLeverage(5x) and dispatching ahead of 10x settling.
      releaseFirstOrderIntoDispatch.resolve();
      for (let tick = 0; tick < 10; tick += 1) {
        await Promise.resolve();
      }
      expect(baseExchange.updateLeverage).toHaveBeenCalledTimes(1);
      expect(baseExchange.order).not.toHaveBeenCalled();

      // Settle the competing 10x write: the 5x fallback now sends
      // updateLeverage(5x) and dispatches only after 10x settled and 5x
      // completed; if 5x overwrote 10x before the 10x order dispatched, the
      // 10x order's preparation guard also re-applies 10x before its dispatch.
      releaseCompetingWrite.resolve({
        status: 'ok',
        response: { type: 'default' },
      });

      const [tenXResult, fiveXResult] = await Promise.all([
        tenXOrderPromise,
        fiveXOrderPromise,
      ]);
      expect(tenXResult).toMatchObject({ success: true });
      expect(fiveXResult).toMatchObject({ success: true });
      expect(baseExchange.updateLeverage).toHaveBeenCalledTimes(3);
      expect(baseExchange.updateLeverage).toHaveBeenNthCalledWith(2, {
        asset: 0,
        isCross: true,
        leverage: 5,
      });
      expect(baseExchange.updateLeverage).toHaveBeenNthCalledWith(3, {
        asset: 0,
        isCross: true,
        leverage: 10,
      });
      expect(baseExchange.order).toHaveBeenCalledTimes(2);

      expect(events.indexOf('updateLeverage:10:end')).toBeLessThan(
        events.indexOf('updateLeverage:5:start'),
      );
      expect(events.indexOf('updateLeverage:5:end')).toBeLessThan(
        events.indexOf('order:0.1'),
      );
      expect(events.indexOf('order:0.1')).toBeLessThan(
        events.lastIndexOf('updateLeverage:10:start'),
      );
      expect(events.lastIndexOf('updateLeverage:10:end')).toBeLessThan(
        events.indexOf('order:0.2'),
      );
    });

    it('invalidates and re-applies fallback leverage when a competing write starts after the idle check and settles last', async () => {
      mockSubscriptionService.getLiveActiveAssetLeverage.mockReturnValue({
        type: 'cross',
        value: 5,
      });

      const baseExchange = createMockExchangeClient();
      const firstOrderPausedBeforeDispatch = createDeferred<void>();
      const releaseFirstOrderIntoDispatch = createDeferred<void>();
      const firstFallbackStarted = createDeferred<void>();
      const releaseFirstFallback = createDeferred<{
        status: 'ok';
        response: { type: 'default' };
      }>();
      const competingWriteStarted = createDeferred<void>();
      const releaseCompetingWrite = createDeferred<{
        status: 'ok';
        response: { type: 'default' };
      }>();
      const events: string[] = [];
      let heldFirstOrder = false;
      let fiveXFallbackCalls = 0;

      vi.mocked(baseExchange.updateLeverage).mockImplementation(
        async (params) => {
          if (params.leverage === 5) {
            fiveXFallbackCalls += 1;
            const callNum = fiveXFallbackCalls;
            events.push(`updateLeverage:5:${callNum}:start`);
            if (callNum === 1) {
              firstFallbackStarted.resolve();
              const result = await releaseFirstFallback.promise;
              events.push('updateLeverage:5:1:end');
              return result;
            }
            events.push(`updateLeverage:5:${callNum}:end`);
            return {
              status: 'ok',
              response: { type: 'default' },
            };
          }

          events.push(`updateLeverage:${params.leverage}:start`);
          competingWriteStarted.resolve();
          const result = await releaseCompetingWrite.promise;
          events.push(`updateLeverage:${params.leverage}:end`);
          return result;
        },
      );

      const originalOrder = vi.mocked(baseExchange.order);
      vi.mocked(baseExchange.order).mockImplementation(async (params) => {
        events.push(`order:${params.orders[0].s}`);
        return {
          status: 'ok',
          response: {
            type: 'order',
            data: {
              statuses: [
                { filled: { totalSz: '0.1', avgPx: '50000', oid: 1 } },
              ],
            },
          },
        };
      });

      mockClientService.getExchangeClient.mockImplementation(
        (beforeDispatch, hooks) => {
          const guardedExchange: Partial<ExchangeClient> = {
            ...baseExchange,
            order: vi.fn(async (params) => {
              await hooks?.beforeSign?.();
              if (!heldFirstOrder) {
                heldFirstOrder = true;
                firstOrderPausedBeforeDispatch.resolve();
                await releaseFirstOrderIntoDispatch.promise;
              }
              await beforeDispatch?.();
              hooks?.beforeRequestSync?.();
              return await originalOrder(params);
            }),
          };
          return guardedExchange as ExchangeClient;
        },
      );

      // First 5x order skips leverage in preparation, signs, and pauses right
      // before beforeDispatch runs.
      const fiveXOrderPromise = provider.placeOrder({
        ...order,
        size: '0.1',
        leverage: 5,
      });
      await firstOrderPausedBeforeDispatch.promise;
      expect(baseExchange.updateLeverage).not.toHaveBeenCalled();

      // Drop live confirmation and release the 5x order: it sees idle state
      // synchronously and registers its first 5x fallback write.
      mockSubscriptionService.getLiveActiveAssetLeverage.mockReturnValue(null);
      releaseFirstOrderIntoDispatch.resolve();
      await firstFallbackStarted.promise;

      expect(baseExchange.updateLeverage).toHaveBeenCalledTimes(1);
      expect(baseExchange.updateLeverage).toHaveBeenNthCalledWith(1, {
        asset: 0,
        isCross: true,
        leverage: 5,
      });

      // Start a competing 10x write after the 5x fallback passed the idle check
      // (overlapping the 5x fallback), and hold it in flight.
      const tenXOrderPromise = provider.placeOrder({
        ...order,
        size: '0.2',
        leverage: 10,
      });
      await competingWriteStarted.promise;

      expect(baseExchange.updateLeverage).toHaveBeenCalledTimes(2);
      expect(baseExchange.updateLeverage).toHaveBeenNthCalledWith(2, {
        asset: 0,
        isCross: true,
        leverage: 10,
      });

      // Settle the 5x fallback FIRST while 10x is still pending: 5x must detect
      // the overlap, invalidate the fallback guard, and wait for 10x to finish
      // rather than accepting null live leverage or reapplying immediately.
      releaseFirstFallback.resolve({
        status: 'ok',
        response: { type: 'default' },
      });
      for (let tick = 0; tick < 10; tick += 1) {
        await Promise.resolve();
      }
      expect(baseExchange.updateLeverage).toHaveBeenCalledTimes(2);
      expect(baseExchange.order).not.toHaveBeenCalled();

      // Now settle the competing 10x write LAST: 5x must drain 10x, re-apply
      // updateLeverage(5x) cleanly, and dispatch at 5x; because 10x overlapped
      // 5x during preparation, its guard also re-applies 10x before dispatching.
      releaseCompetingWrite.resolve({
        status: 'ok',
        response: { type: 'default' },
      });

      const [tenXResult, fiveXResult] = await Promise.all([
        tenXOrderPromise,
        fiveXOrderPromise,
      ]);
      expect(tenXResult).toMatchObject({ success: true });
      expect(fiveXResult).toMatchObject({ success: true });
      expect(baseExchange.updateLeverage).toHaveBeenCalledTimes(4);
      expect(baseExchange.updateLeverage).toHaveBeenNthCalledWith(3, {
        asset: 0,
        isCross: true,
        leverage: 5,
      });
      expect(baseExchange.updateLeverage).toHaveBeenNthCalledWith(4, {
        asset: 0,
        isCross: true,
        leverage: 10,
      });
      expect(baseExchange.order).toHaveBeenCalledTimes(2);

      expect(events.indexOf('updateLeverage:5:1:end')).toBeLessThan(
        events.indexOf('updateLeverage:10:end'),
      );
      expect(events.indexOf('updateLeverage:10:end')).toBeLessThan(
        events.indexOf('updateLeverage:5:2:start'),
      );
      expect(events.indexOf('updateLeverage:5:2:end')).toBeLessThan(
        events.indexOf('order:0.1'),
      );
      expect(events.indexOf('order:0.1')).toBeLessThan(
        events.lastIndexOf('updateLeverage:10:start'),
      );
      expect(events.lastIndexOf('updateLeverage:10:end')).toBeLessThan(
        events.indexOf('order:0.2'),
      );
    });

    it('catches microtask leverage invalidation synchronously at the transport dispatch boundary and re-applies leverage before sending the order', async () => {
      let liveLeverage: { type: 'cross'; value: number } | null = {
        type: 'cross',
        value: 5,
      };
      const events: string[] = [];
      let liveCheckCalls = 0;
      let queuedInvalidation = false;

      mockSubscriptionService.getLiveActiveAssetLeverage.mockImplementation(
        () => {
          liveCheckCalls += 1;
          // Call 1: #prepareAssetForTrading skip check
          // Call 2: #executeWithOrderLeverageRetry fast-path guard check
          // Call 3: beforeDispatch() inside createInternalGuardedHyperLiquidClient
          //         right before beforeDispatch resolves and yields to the final
          //         synchronous beforeRequestSync() check before transport.request.
          if (liveCheckCalls === 3 && !queuedInvalidation) {
            queuedInvalidation = true;
            queueMicrotask(() => {
              events.push('microtask:stream-invalidated-to-10x');
              liveLeverage = { type: 'cross', value: 10 };
            });
          }
          return liveLeverage;
        },
      );

      mockSubscriptionService.beginActiveAssetLeverageWrite.mockImplementation(
        () => {
          liveLeverage = null;
          return vi.fn();
        },
      );

      const transportRequest = vi
        .fn()
        .mockImplementation(
          async (_endpoint: 'info' | 'exchange', payload: unknown) => {
            const action = (
              payload as {
                action?: { type?: string; leverage?: number };
              }
            )?.action;
            if (action?.type === 'updateLeverage') {
              events.push(`transport:updateLeverage:${action.leverage}`);
              return { status: 'ok', response: { type: 'default' } };
            }
            if (action?.type === 'order') {
              events.push('transport:order');
              return {
                status: 'ok',
                response: {
                  type: 'order',
                  data: {
                    statuses: [
                      { filled: { totalSz: '0.1', avgPx: '50000', oid: 1 } },
                    ],
                  },
                },
              };
            }
            return { status: 'ok', response: { type: 'default' } };
          },
        );

      const realExchangeClient = new ExchangeClient({
        wallet: {
          address: '0x1234567890123456789012345678901234567890',
          signTypedData: vi.fn(
            async (_params: unknown) => `0x${'11'.repeat(64)}1b` as const,
          ),
        },
        transport: {
          isTestnet: false,
          request: transportRequest,
        },
      });

      const onDispatchRefused = vi.fn((payload: unknown) => {
        const actionType = (payload as { action?: { type?: string } })?.action
          ?.type;
        events.push(`refused:${actionType}`);
      });

      mockClientService.getExchangeClient.mockImplementation(
        (beforeDispatch, hooks) =>
          beforeDispatch
            ? createInternalGuardedHyperLiquidClient(
                realExchangeClient,
                beforeDispatch,
                onDispatchRefused,
                hooks,
              )
            : realExchangeClient,
      );

      const result = await provider.placeOrder({
        ...order,
        size: '0.1',
        leverage: 5,
      });

      expect(result).toMatchObject({ success: true });
      expect(events).toStrictEqual([
        'microtask:stream-invalidated-to-10x',
        'refused:order',
        'transport:updateLeverage:5',
        'transport:order',
      ]);
      expect(onDispatchRefused).toHaveBeenCalledTimes(1);
      const orderAndLeverageActions = transportRequest.mock.calls
        .map(
          ([, payload]) =>
            (payload as { action?: { type?: string } })?.action?.type,
        )
        .filter((type) => type === 'updateLeverage' || type === 'order');
      expect(orderAndLeverageActions).toStrictEqual([
        'updateLeverage',
        'order',
      ]);
    });

    it('protects an order that applied leverage during preparation when a competing order writes leverage before dispatch', async () => {
      const hip3Symbol = 'xyz:XYZ100';
      const hip3AssetId = 110000;
      const hip3Provider = createTestProvider({
        hip3Enabled: true,
        allowlistMarkets: ['xyz:*'],
        useUnifiedAccount: false,
        initialAssetMapping: [[hip3Symbol, hip3AssetId]],
      });

      const fiveXOrderHeld = createDeferred<void>();
      const releaseFiveXOrder = createDeferred<void>();
      const tenXOrderHeld = createDeferred<void>();
      const releaseTenXOrder = createDeferred<void>();
      let fiveXPrepared = false;
      let heldFiveXOrder = false;
      let tenXPrepared = false;
      let heldTenXOrder = false;

      // Venue starts at isolated 5x on the live stream.
      let venueLeverage: number | null = 5;
      const dispatchedOrders: {
        size: string;
        venueLeverage: number | null;
      }[] = [];

      mockSubscriptionService.getLiveActiveAssetLeverage.mockImplementation(
        () => {
          fiveXPrepared = true;
          return {
            type: 'isolated',
            value: 5,
            rawUsd: '0',
          };
        },
      );

      const info = vi.mocked(mockClientService.getInfoClient());
      info.allMids.mockResolvedValue({ [hip3Symbol]: '50000' });
      info.meta.mockResolvedValue({
        universe: [
          {
            name: hip3Symbol,
            szDecimals: 3,
            maxLeverage: 20,
            marginTableId: 1,
          },
        ],
        marginTables: [],
        collateralToken: 0,
      });
      info.perpDexs.mockResolvedValue([
        null,
        {
          name: 'xyz',
          fullName: 'XYZ',
          deployer: user,
          oracleUpdater: null,
          feeRecipient: null,
          assetToStreamingOiCap: [],
          subDeployers: [],
          deployerFeeScale: '1',
          lastDeployerFeeScaleChangeTime: '0',
          assetToFundingMultiplier: [],
          assetToFundingInterestRate: [],
        },
      ]);
      const emptyClearinghouseState = {
        assetPositions: [],
        marginSummary: {
          accountValue: '10000',
          totalMarginUsed: '0',
          totalNtlPos: '0',
          totalRawUsd: '10000',
        },
        crossMarginSummary: {
          accountValue: '10000',
          totalMarginUsed: '0',
          totalNtlPos: '0',
          totalRawUsd: '10000',
        },
        crossMaintenanceMarginUsed: '0',
        withdrawable: '10000',
        time: Date.now(),
      };
      info.clearinghouseState.mockImplementation(async () => {
        if (fiveXPrepared && !heldFiveXOrder) {
          heldFiveXOrder = true;
          fiveXOrderHeld.resolve();
          await releaseFiveXOrder.promise;
        } else if (tenXPrepared && !heldTenXOrder) {
          heldTenXOrder = true;
          tenXOrderHeld.resolve();
          await releaseTenXOrder.promise;
        }
        return emptyClearinghouseState;
      });

      const exchange = vi.mocked(mockClientService.getExchangeClient());
      exchange.updateLeverage.mockImplementation(async (params) => {
        venueLeverage = Number(params.leverage);
        if (venueLeverage === 10) {
          tenXPrepared = true;
        }
        return { status: 'ok', response: { type: 'default' } };
      });
      exchange.order.mockImplementation(async (params) => {
        dispatchedOrders.push({
          size: String(params.orders[0].s),
          venueLeverage,
        });
        return {
          status: 'ok',
          response: {
            type: 'order',
            data: {
              statuses: [{ resting: { oid: dispatchedOrders.length } }],
            },
          },
        };
      });

      const hip3Order: OrderParams = {
        ...order,
        symbol: hip3Symbol,
        marginMode: 'isolated',
      };

      // 1. First order (5x) skips updateLeverage in #prepareAssetForTrading,
      // then pauses inside HIP-3 pre-order margin handling.
      const fiveXOrderPromise = hip3Provider.placeOrder({
        ...hip3Order,
        size: '0.1',
        leverage: 5,
      });
      await fiveXOrderHeld.promise;
      expect(exchange.updateLeverage).not.toHaveBeenCalled();

      // 2. Second order (10x) writes updateLeverage(10x) in preparation, then
      // pauses in its own HIP-3 pre-order work BEFORE dispatching its order.
      const tenXOrderPromise = hip3Provider.placeOrder({
        ...hip3Order,
        size: '0.2',
        leverage: 10,
      });
      await tenXOrderHeld.promise;
      expect(exchange.updateLeverage).toHaveBeenCalledTimes(1);
      expect(exchange.updateLeverage).toHaveBeenNthCalledWith(1, {
        asset: hip3AssetId,
        isCross: false,
        leverage: 10,
      });
      expect(venueLeverage).toBe(10);
      expect(exchange.order).not.toHaveBeenCalled();

      // 3. Release the 5x order: its guard detects the 10x write, falls back
      // to updateLeverage(5x), and dispatches with the venue at 5x.
      releaseFiveXOrder.resolve();
      const fiveXResult = await fiveXOrderPromise;
      expect(fiveXResult).toMatchObject({ success: true });
      expect(exchange.updateLeverage).toHaveBeenCalledTimes(2);
      expect(exchange.updateLeverage).toHaveBeenNthCalledWith(2, {
        asset: hip3AssetId,
        isCross: false,
        leverage: 5,
      });
      expect(dispatchedOrders).toStrictEqual([
        { size: '0.1', venueLeverage: 5 },
      ]);

      // 4. Release the 10x order: its preparation guard detects the 5x write,
      // re-applies updateLeverage(10x), and dispatches with the venue at 10x.
      releaseTenXOrder.resolve();
      const tenXResult = await tenXOrderPromise;
      expect(tenXResult).toMatchObject({ success: true });
      expect(exchange.updateLeverage).toHaveBeenCalledTimes(3);
      expect(exchange.updateLeverage).toHaveBeenNthCalledWith(3, {
        asset: hip3AssetId,
        isCross: false,
        leverage: 10,
      });
      expect(dispatchedOrders).toStrictEqual([
        { size: '0.1', venueLeverage: 5 },
        { size: '0.2', venueLeverage: 10 },
      ]);
    });

    it('classifies pre-transport leverage refusals as rejected so matching frames still authorize skips while preserving earlier transport uncertainty', async () => {
      const { HyperLiquidSubscriptionService: RealSubscriptionService } =
        await vi.importActual<
          typeof import('../../../src/services/HyperLiquidSubscriptionService.js')
        >('../../../src/services/HyperLiquidSubscriptionService.js');

      type LiveSubscriptionClient = NonNullable<
        ReturnType<HyperLiquidClientService['getSubscriptionClient']>
      >;
      type ActiveAssetDataFn = LiveSubscriptionClient['activeAssetData'];
      type ActiveAssetDataListener = Parameters<ActiveAssetDataFn>[1];
      let epoch = 1;
      const listeners: ActiveAssetDataListener[] = [];
      const activeAssetData = vi.fn<ActiveAssetDataFn>(
        async (_params, callback) => {
          listeners.push(callback);
          return {
            failureSignal: new AbortController().signal,
            unsubscribe: vi.fn().mockResolvedValue(undefined),
          };
        },
      );
      const subscriptionClient: Partial<LiveSubscriptionClient> = {
        activeAssetData,
      };
      mockClientService.ensureTransportReady.mockResolvedValue(undefined);
      mockClientService.getConnectionEpoch.mockImplementation(() => epoch);
      mockClientService.getSubscriptionClient.mockReturnValue(
        subscriptionClient as LiveSubscriptionClient,
      );

      const realSubscriptionService = new RealSubscriptionService(
        mockClientService,
        mockWalletService,
        createMockInfrastructure(),
      );
      mockSubscriptionService.getLiveActiveAssetLeverage.mockImplementation(
        (symbol, userAddress) =>
          realSubscriptionService.getLiveActiveAssetLeverage(
            symbol,
            userAddress,
          ),
      );
      mockSubscriptionService.hasPostSettlementActiveAssetLeverageConflict.mockImplementation(
        (symbol, userAddress, expected) =>
          realSubscriptionService.hasPostSettlementActiveAssetLeverageConflict(
            symbol,
            userAddress,
            expected,
          ),
      );
      let leverageWriteInFlight = false;
      mockSubscriptionService.beginActiveAssetLeverageWrite.mockImplementation(
        (symbol, userAddress, setting) => {
          leverageWriteInFlight = true;
          const finish = realSubscriptionService.beginActiveAssetLeverageWrite(
            symbol,
            userAddress,
            setting,
          );
          return (outcome) => {
            leverageWriteInFlight = false;
            finish(outcome);
          };
        },
      );

      const cleanup = realSubscriptionService.subscribeToActiveAssetData({
        symbol: 'BTC',
        callback: vi.fn(),
      });
      await vi.waitFor(() => {
        expect(listeners).toHaveLength(1);
      });

      const frame5x = {
        user,
        coin: 'BTC',
        leverage: { type: 'cross' as const, value: 5 },
        maxTradeSzs: ['10', '10'] as [string, string],
        availableToTrade: ['1000', '1000'] as [string, string],
        markPx: '50000',
      };
      listeners[0](frame5x);

      let signFailureMode: 'none' | 'reject-sign' | 'switch-account' = 'none';
      let timeoutNextLeverageTransport = false;
      const transportActions: string[] = [];

      const signTypedData = vi.fn(async (_params: unknown) => {
        if (leverageWriteInFlight && signFailureMode === 'reject-sign') {
          signFailureMode = 'none';
          throw new Error('User rejected signature');
        }
        if (leverageWriteInFlight && signFailureMode === 'switch-account') {
          signFailureMode = 'none';
          // Switch active account after signing so beforeDispatch refuses
          // before the request ever reaches transport.
          mockWalletService.getUserAddressWithDefault.mockResolvedValue(
            '0x9999999999999999999999999999999999999999',
          );
          mockWalletService.getAccountStreamAddress.mockReturnValue(
            '0x9999999999999999999999999999999999999999',
          );
        }
        return `0x${'11'.repeat(64)}1b` as const;
      });

      const transportRequest = vi
        .fn()
        .mockImplementation(
          async (_endpoint: 'info' | 'exchange', payload: unknown) => {
            const action = (
              payload as {
                action?: { type?: string; leverage?: number };
              }
            )?.action;
            if (action?.type === 'updateLeverage') {
              transportActions.push(`updateLeverage:${action.leverage}`);
              if (timeoutNextLeverageTransport) {
                timeoutNextLeverageTransport = false;
                throw new Error('Request timeout');
              }
              return { status: 'ok', response: { type: 'default' } };
            }
            if (action?.type === 'order') {
              transportActions.push('order');
              return {
                status: 'ok',
                response: {
                  type: 'order',
                  data: {
                    statuses: [
                      { filled: { totalSz: '0.1', avgPx: '50000', oid: 1 } },
                    ],
                  },
                },
              };
            }
            return { status: 'ok', response: { type: 'default' } };
          },
        );

      const realExchangeClient = new ExchangeClient({
        wallet: {
          address: user,
          signTypedData,
        },
        transport: {
          isTestnet: false,
          request: transportRequest,
        },
      });

      mockClientService.getExchangeClient.mockImplementation(
        (beforeDispatch, hooks) =>
          beforeDispatch
            ? createInternalGuardedHyperLiquidClient(
                realExchangeClient,
                beforeDispatch,
                undefined,
                hooks,
              )
            : realExchangeClient,
      );

      // 1. Local signer rejection before transport: must settle as rejected so
      // the next matching frame still authorizes skipping updateLeverage.
      signFailureMode = 'reject-sign';
      const signFailedResult = await provider.placeOrder({
        ...order,
        leverage: 10,
      });
      expect(signFailedResult).toMatchObject({ success: false });
      expect(transportActions).toStrictEqual([]);

      listeners[0](frame5x);
      const skippedAfterSignFailure = await provider.placeOrder({
        ...order,
        leverage: 5,
      });
      expect(skippedAfterSignFailure).toMatchObject({ success: true });
      expect(transportActions).toStrictEqual(['order']);

      // 2. Account-fence refusal in beforeDispatch before transport: must also
      // settle as rejected so the next matching frame still authorizes a skip.
      signFailureMode = 'switch-account';
      const fenceRefusedResult = await provider.placeOrder({
        ...order,
        leverage: 10,
      });
      expect(fenceRefusedResult).toMatchObject({ success: false });
      expect(transportActions).toStrictEqual(['order']);

      mockWalletService.getUserAddressWithDefault.mockResolvedValue(user);
      mockWalletService.getAccountStreamAddress.mockReturnValue(user);
      listeners[0](frame5x);
      const skippedAfterFenceRefusal = await provider.placeOrder({
        ...order,
        leverage: 5,
      });
      expect(skippedAfterFenceRefusal).toMatchObject({ success: true });
      expect(transportActions).toStrictEqual(['order', 'order']);

      // 3. Earlier transport timeout followed by a local pre-transport refusal:
      // the local refusal must preserve the earlier transport uncertainty even
      // across a reconnect snapshot.
      timeoutNextLeverageTransport = true;
      const timedOutResult = await provider.placeOrder({
        ...order,
        leverage: 10,
      });
      expect(timedOutResult).toMatchObject({ success: false });
      expect(transportActions).toStrictEqual([
        'order',
        'order',
        'updateLeverage:10',
      ]);

      signFailureMode = 'reject-sign';
      const localRefusalAfterTimeout = await provider.placeOrder({
        ...order,
        leverage: 10,
      });
      expect(localRefusalAfterTimeout).toMatchObject({ success: false });
      expect(transportActions).toStrictEqual([
        'order',
        'order',
        'updateLeverage:10',
      ]);

      epoch = 2;
      await realSubscriptionService.restoreSubscriptions();
      await vi.waitFor(() => {
        expect(listeners).toHaveLength(2);
      });
      listeners[1](frame5x);

      const orderAfterReconnect = await provider.placeOrder({
        ...order,
        leverage: 5,
      });
      expect(orderAfterReconnect).toMatchObject({ success: true });
      expect(transportActions).toStrictEqual([
        'order',
        'order',
        'updateLeverage:10',
        'updateLeverage:5',
        'order',
      ]);

      cleanup();
    });

    it('stops an order with applied preparation leverage and a guarded leverage update when disconnect or wallet switch happens after the async fence before transport', async () => {
      mockSubscriptionService.getLiveActiveAssetLeverage.mockReturnValue(null);

      // Part 1: Order applied leverage during preparation (appliedLocally=true),
      // then disconnect advances lifecycle and clears streams in the microtask
      // right after the order's async beforeDispatch resolves.
      const orderTransportActions: string[] = [];
      const orderRefusedActions: string[] = [];
      let orderDisconnectPromise: Promise<unknown> | undefined;
      let shouldDisconnectAfterOrderAsyncFence = true;

      const orderTransportRequest = vi
        .fn()
        .mockImplementation(
          async (_endpoint: 'info' | 'exchange', payload: unknown) => {
            const actionType =
              (payload as { action?: { type?: string } })?.action?.type ??
              'unknown';
            if (actionType === 'updateLeverage' || actionType === 'order') {
              orderTransportActions.push(actionType);
            }
            return { status: 'ok', response: { type: 'default' } };
          },
        );

      const orderExchangeClient = new ExchangeClient({
        wallet: {
          address: user,
          signTypedData: vi.fn(
            async (_params: unknown) => `0x${'11'.repeat(64)}1b` as const,
          ),
        },
        transport: {
          isTestnet: false,
          request: orderTransportRequest,
        },
      });

      mockClientService.getExchangeClient.mockImplementation(
        (beforeDispatch, hooks) => {
          if (!beforeDispatch) {
            return orderExchangeClient;
          }
          // Preparation leverage updates pass onBeforeTransportDispatch; order
          // dispatch runs after preparation updateLeverage has already landed.
          const isLeverageUpdateClient = Boolean(
            hooks?.onBeforeTransportDispatch,
          );
          const wrappedBeforeDispatch = async (): Promise<void> => {
            await beforeDispatch();
            if (
              !isLeverageUpdateClient &&
              orderTransportActions.includes('updateLeverage') &&
              shouldDisconnectAfterOrderAsyncFence
            ) {
              shouldDisconnectAfterOrderAsyncFence = false;
              queueMicrotask(() => {
                orderDisconnectPromise = provider.disconnect();
              });
            }
          };
          return createInternalGuardedHyperLiquidClient(
            orderExchangeClient,
            wrappedBeforeDispatch,
            (payload) => {
              const actionType =
                (payload as { action?: { type?: string } })?.action?.type ??
                'unknown';
              orderRefusedActions.push(actionType);
            },
            hooks,
          );
        },
      );

      const orderResult = await provider.placeOrder({
        ...order,
        leverage: 5,
      });
      await orderDisconnectPromise;

      expect(orderResult).toMatchObject({
        success: false,
        error: PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE,
      });
      expect(orderTransportActions).toStrictEqual(['updateLeverage']);
      expect(orderRefusedActions).toStrictEqual(['order']);

      // Part 2: Guarded updateLeverage write sees disconnect in the microtask
      // right after its async beforeDispatch resolves: zero leverage/order
      // transport calls.
      const freshProvider = createTestProvider();
      const leverageTransportActions: string[] = [];
      const leverageRefusedActions: string[] = [];
      let leverageDisconnectPromise: Promise<unknown> | undefined;
      let shouldDisconnectAfterLeverageAsyncFence = true;

      const leverageTransportRequest = vi
        .fn()
        .mockImplementation(
          async (_endpoint: 'info' | 'exchange', payload: unknown) => {
            const actionType =
              (payload as { action?: { type?: string } })?.action?.type ??
              'unknown';
            if (actionType === 'updateLeverage' || actionType === 'order') {
              leverageTransportActions.push(actionType);
            }
            return { status: 'ok', response: { type: 'default' } };
          },
        );

      const leverageExchangeClient = new ExchangeClient({
        wallet: {
          address: user,
          signTypedData: vi.fn(
            async (_params: unknown) => `0x${'11'.repeat(64)}1b` as const,
          ),
        },
        transport: {
          isTestnet: false,
          request: leverageTransportRequest,
        },
      });

      mockClientService.getExchangeClient.mockImplementation(
        (beforeDispatch, hooks) => {
          if (!beforeDispatch) {
            return leverageExchangeClient;
          }
          const isLeverageUpdateClient = Boolean(
            hooks?.onBeforeTransportDispatch,
          );
          const wrappedBeforeDispatch = async (): Promise<void> => {
            await beforeDispatch();
            if (
              isLeverageUpdateClient &&
              shouldDisconnectAfterLeverageAsyncFence
            ) {
              shouldDisconnectAfterLeverageAsyncFence = false;
              queueMicrotask(() => {
                leverageDisconnectPromise = freshProvider.disconnect();
              });
            }
          };
          return createInternalGuardedHyperLiquidClient(
            leverageExchangeClient,
            wrappedBeforeDispatch,
            (payload) => {
              const actionType =
                (payload as { action?: { type?: string } })?.action?.type ??
                'unknown';
              leverageRefusedActions.push(actionType);
            },
            hooks,
          );
        },
      );

      const leverageResult = await freshProvider.placeOrder({
        ...order,
        leverage: 5,
      });
      await leverageDisconnectPromise;

      expect(leverageResult).toMatchObject({
        success: false,
        error: PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE,
      });
      expect(leverageTransportActions).toStrictEqual([]);
      expect(leverageRefusedActions).toStrictEqual(['updateLeverage']);

      // Part 3: Wallet-only switch (without advancing provider lifecycle) in
      // the microtask right after an order's async beforeDispatch resolves:
      // preparation updateLeverage landed, but order never reaches transport.
      const otherUser = '0x9999999999999999999999999999999999999999' as const;
      let selectedAddress: typeof user | typeof otherUser = user;
      mockWalletService.getUserAddressWithDefault.mockImplementation(
        async () => selectedAddress,
      );
      mockWalletService.getAccountStreamAddress.mockImplementation(
        () => selectedAddress,
      );

      const walletOrderProvider = createTestProvider();
      const walletOrderTransportActions: string[] = [];
      const walletOrderRefusedActions: string[] = [];
      let shouldSwitchWalletAfterOrderAsyncFence = true;

      const walletOrderTransportRequest = vi
        .fn()
        .mockImplementation(
          async (_endpoint: 'info' | 'exchange', payload: unknown) => {
            const actionType =
              (payload as { action?: { type?: string } })?.action?.type ??
              'unknown';
            if (actionType === 'updateLeverage' || actionType === 'order') {
              walletOrderTransportActions.push(actionType);
            }
            return { status: 'ok', response: { type: 'default' } };
          },
        );

      const walletOrderExchangeClient = new ExchangeClient({
        wallet: {
          address: user,
          signTypedData: vi.fn(
            async (_params: unknown) => `0x${'11'.repeat(64)}1b` as const,
          ),
        },
        transport: {
          isTestnet: false,
          request: walletOrderTransportRequest,
        },
      });

      mockClientService.getExchangeClient.mockImplementation(
        (beforeDispatch, hooks) => {
          if (!beforeDispatch) {
            return walletOrderExchangeClient;
          }
          const isLeverageUpdateClient = Boolean(
            hooks?.onBeforeTransportDispatch,
          );
          const wrappedBeforeDispatch = async (): Promise<void> => {
            await beforeDispatch();
            if (
              !isLeverageUpdateClient &&
              walletOrderTransportActions.includes('updateLeverage') &&
              shouldSwitchWalletAfterOrderAsyncFence
            ) {
              shouldSwitchWalletAfterOrderAsyncFence = false;
              queueMicrotask(() => {
                selectedAddress = otherUser;
              });
            }
          };
          return createInternalGuardedHyperLiquidClient(
            walletOrderExchangeClient,
            wrappedBeforeDispatch,
            (payload) => {
              const actionType =
                (payload as { action?: { type?: string } })?.action?.type ??
                'unknown';
              walletOrderRefusedActions.push(actionType);
            },
            hooks,
          );
        },
      );

      const walletOrderResult = await walletOrderProvider.placeOrder({
        ...order,
        leverage: 5,
      });

      expect(walletOrderResult).toMatchObject({
        success: false,
        error: PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE,
      });
      expect(walletOrderTransportActions).toStrictEqual(['updateLeverage']);
      expect(walletOrderRefusedActions).toStrictEqual(['order']);

      // Part 4: Wallet-only switch (without advancing provider lifecycle) in
      // the microtask right after a guarded updateLeverage async beforeDispatch
      // resolves: neither updateLeverage nor order reaches transport.
      selectedAddress = user;
      const walletLeverageProvider = createTestProvider();
      const walletLeverageTransportActions: string[] = [];
      const walletLeverageRefusedActions: string[] = [];
      const finishWalletLeverageWrite = vi.fn();
      mockSubscriptionService.beginActiveAssetLeverageWrite.mockReturnValue(
        finishWalletLeverageWrite,
      );
      let shouldSwitchWalletAfterLeverageAsyncFence = true;

      const walletLeverageTransportRequest = vi
        .fn()
        .mockImplementation(
          async (_endpoint: 'info' | 'exchange', payload: unknown) => {
            const actionType =
              (payload as { action?: { type?: string } })?.action?.type ??
              'unknown';
            if (actionType === 'updateLeverage' || actionType === 'order') {
              walletLeverageTransportActions.push(actionType);
            }
            return { status: 'ok', response: { type: 'default' } };
          },
        );

      const walletLeverageExchangeClient = new ExchangeClient({
        wallet: {
          address: user,
          signTypedData: vi.fn(
            async (_params: unknown) => `0x${'11'.repeat(64)}1b` as const,
          ),
        },
        transport: {
          isTestnet: false,
          request: walletLeverageTransportRequest,
        },
      });

      mockClientService.getExchangeClient.mockImplementation(
        (beforeDispatch, hooks) => {
          if (!beforeDispatch) {
            return walletLeverageExchangeClient;
          }
          const isLeverageUpdateClient = Boolean(
            hooks?.onBeforeTransportDispatch,
          );
          const wrappedBeforeDispatch = async (): Promise<void> => {
            await beforeDispatch();
            if (
              isLeverageUpdateClient &&
              shouldSwitchWalletAfterLeverageAsyncFence
            ) {
              shouldSwitchWalletAfterLeverageAsyncFence = false;
              queueMicrotask(() => {
                selectedAddress = otherUser;
              });
            }
          };
          return createInternalGuardedHyperLiquidClient(
            walletLeverageExchangeClient,
            wrappedBeforeDispatch,
            (payload) => {
              const actionType =
                (payload as { action?: { type?: string } })?.action?.type ??
                'unknown';
              walletLeverageRefusedActions.push(actionType);
            },
            hooks,
          );
        },
      );

      const walletLeverageResult = await walletLeverageProvider.placeOrder({
        ...order,
        leverage: 5,
      });

      expect(walletLeverageResult).toMatchObject({
        success: false,
        error: PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE,
      });
      expect(walletLeverageTransportActions).toStrictEqual([]);
      expect(walletLeverageRefusedActions).toStrictEqual(['updateLeverage']);
      expect(finishWalletLeverageWrite).toHaveBeenCalledTimes(1);
      expect(finishWalletLeverageWrite).toHaveBeenCalledWith('rejected');
    });

    it('re-probes missing account support on late leverage fallback and blocks both updateLeverage and order when multi-sig is detected', async () => {
      const unifiedProvider = createTestProvider({ useUnifiedAccount: true });
      const infoClient = mockClientService.getInfoClient();
      vi.mocked(infoClient.userAbstraction).mockResolvedValue('unifiedAccount');
      vi.mocked(infoClient.referral).mockResolvedValue(
        createMockReferralResponse(),
      );
      // Initial support probe is inconclusive and clears the optimistic entry;
      // the recovered info endpoint then reports a native multi-sig account.
      const userToMultiSigSigners = vi
        .fn<InfoClient['userToMultiSigSigners']>()
        .mockRejectedValueOnce(new Error('info timeout'))
        .mockResolvedValue({
          authorizedUsers: [user, '0x9999999999999999999999999999999999999999'],
          threshold: 2,
        });
      infoClient.userToMultiSigSigners = userToMultiSigSigners;

      // Live leverage initially matches during #prepareAssetForTrading, then
      // the stream drops before dispatch so the late leverage fallback runs.
      let liveCheckCalls = 0;
      mockSubscriptionService.getLiveActiveAssetLeverage.mockImplementation(
        () => {
          liveCheckCalls += 1;
          return liveCheckCalls === 1 ? { type: 'cross', value: 5 } : null;
        },
      );

      const transportActions: string[] = [];
      const transportRequest = vi
        .fn()
        .mockImplementation(
          async (_endpoint: 'info' | 'exchange', payload: unknown) => {
            const actionType =
              (payload as { action?: { type?: string } })?.action?.type ??
              'unknown';
            transportActions.push(actionType);
            return { status: 'ok', response: { type: 'default' } };
          },
        );

      const realExchangeClient = new ExchangeClient({
        wallet: {
          address: user,
          signTypedData: vi.fn(
            async (_params: unknown) => `0x${'11'.repeat(64)}1b` as const,
          ),
        },
        transport: {
          isTestnet: false,
          request: transportRequest,
        },
      });

      mockClientService.getExchangeClient.mockImplementation(
        (beforeDispatch, hooks) =>
          beforeDispatch
            ? createInternalGuardedHyperLiquidClient(
                realExchangeClient,
                beforeDispatch,
                undefined,
                hooks,
              )
            : realExchangeClient,
      );

      const result = await unifiedProvider.placeOrder({
        ...order,
        leverage: 5,
      });

      expect(result).toMatchObject({
        success: false,
        error: PERPS_ERROR_CODES.EXCHANGE_MULTI_SIG_REQUIRED,
      });
      expect(userToMultiSigSigners.mock.calls.length).toBeGreaterThanOrEqual(2);
      expect(transportRequest).not.toHaveBeenCalled();
      expect(transportActions).toStrictEqual([]);
    });

    it('sends one leverage update per order instead of four when two concurrent no-stream orders request the same leverage setting', async () => {
      mockSubscriptionService.getLiveActiveAssetLeverage.mockReturnValue(null);

      const baseExchange = createMockExchangeClient();
      const firstWriteStarted = createDeferred<void>();
      const secondWriteStarted = createDeferred<void>();
      const releaseFirstWrite = createDeferred<{
        status: 'ok';
        response: { type: 'default' };
      }>();
      const releaseSecondWrite = createDeferred<{
        status: 'ok';
        response: { type: 'default' };
      }>();
      let updateCallCount = 0;

      vi.mocked(baseExchange.updateLeverage).mockImplementation(async () => {
        updateCallCount += 1;
        if (updateCallCount === 1) {
          firstWriteStarted.resolve();
          return await releaseFirstWrite.promise;
        }
        if (updateCallCount === 2) {
          secondWriteStarted.resolve();
          return await releaseSecondWrite.promise;
        }
        return { status: 'ok', response: { type: 'default' } };
      });

      const originalOrder = vi.mocked(baseExchange.order);
      vi.mocked(baseExchange.order).mockResolvedValue({
        status: 'ok',
        response: {
          type: 'order',
          data: {
            statuses: [{ filled: { totalSz: '0.1', avgPx: '50000', oid: 1 } }],
          },
        },
      });

      mockClientService.getExchangeClient.mockImplementation(
        (beforeDispatch, hooks) => {
          const guardedExchange: Partial<ExchangeClient> = {
            ...baseExchange,
            updateLeverage: vi.fn(async (params) => {
              await hooks?.beforeSign?.();
              await beforeDispatch?.();
              hooks?.beforeRequestSync?.();
              hooks?.onBeforeTransportDispatch?.();
              return await baseExchange.updateLeverage(params);
            }),
            order: vi.fn(async (params) => {
              await hooks?.beforeSign?.();
              await beforeDispatch?.();
              hooks?.beforeRequestSync?.();
              hooks?.onBeforeTransportDispatch?.();
              return await originalOrder(params);
            }),
          };
          return guardedExchange as ExchangeClient;
        },
      );

      // Start two concurrent orders with the same wallet, market, margin mode,
      // and leverage while no live stream is active.
      const firstOrderPromise = provider.placeOrder({
        ...order,
        size: '0.1',
        leverage: 5,
      });
      await firstWriteStarted.promise;

      const secondOrderPromise = provider.placeOrder({
        ...order,
        size: '0.2',
        leverage: 5,
      });
      await secondWriteStarted.promise;

      // Both preparation leverage writes overlapped in flight before either
      // completed. Release both and verify neither triggers a fallback rewrite.
      releaseFirstWrite.resolve({
        status: 'ok',
        response: { type: 'default' },
      });
      releaseSecondWrite.resolve({
        status: 'ok',
        response: { type: 'default' },
      });

      const [firstResult, secondResult] = await Promise.all([
        firstOrderPromise,
        secondOrderPromise,
      ]);

      expect(firstResult).toMatchObject({ success: true });
      expect(secondResult).toMatchObject({ success: true });
      expect(baseExchange.updateLeverage).toHaveBeenCalledTimes(2);
      expect(baseExchange.updateLeverage).toHaveBeenNthCalledWith(1, {
        asset: 0,
        isCross: true,
        leverage: 5,
      });
      expect(baseExchange.updateLeverage).toHaveBeenNthCalledWith(2, {
        asset: 0,
        isCross: true,
        leverage: 5,
      });
      expect(baseExchange.order).toHaveBeenCalledTimes(2);
    });

    it('refuses the signed order before transport and reapplies leverage when a post-settlement activeAssetData frame reports a conflicting leverage after fallback ACK', async () => {
      const { HyperLiquidSubscriptionService: RealSubscriptionService } =
        await vi.importActual<
          typeof import('../../../src/services/HyperLiquidSubscriptionService.js')
        >('../../../src/services/HyperLiquidSubscriptionService.js');

      const infoClient = mockClientService.getInfoClient();
      vi.mocked(infoClient.referral).mockResolvedValue(
        createMockReferralResponse(),
      );

      type LiveSubscriptionClient = NonNullable<
        ReturnType<HyperLiquidClientService['getSubscriptionClient']>
      >;
      type ActiveAssetDataFn = LiveSubscriptionClient['activeAssetData'];
      type ActiveAssetDataListener = Parameters<ActiveAssetDataFn>[1];
      const listeners: ActiveAssetDataListener[] = [];
      const activeAssetData = vi.fn<ActiveAssetDataFn>(
        async (_params, callback) => {
          listeners.push(callback);
          return {
            failureSignal: new AbortController().signal,
            unsubscribe: vi.fn().mockResolvedValue(undefined),
          };
        },
      );
      const subscriptionClient: Partial<LiveSubscriptionClient> = {
        activeAssetData,
      };
      mockClientService.ensureTransportReady.mockResolvedValue(undefined);
      mockClientService.getConnectionEpoch.mockReturnValue(1);
      mockClientService.getSubscriptionClient.mockReturnValue(
        subscriptionClient as LiveSubscriptionClient,
      );

      const realSubscriptionService = new RealSubscriptionService(
        mockClientService,
        mockWalletService,
        createMockInfrastructure(),
      );
      mockSubscriptionService.getLiveActiveAssetLeverage.mockImplementation(
        (symbol, userAddress) =>
          realSubscriptionService.getLiveActiveAssetLeverage(
            symbol,
            userAddress,
          ),
      );
      mockSubscriptionService.hasPostSettlementActiveAssetLeverageConflict.mockImplementation(
        (symbol, userAddress, expected) =>
          realSubscriptionService.hasPostSettlementActiveAssetLeverageConflict(
            symbol,
            userAddress,
            expected,
          ),
      );
      let leverageWriteInFlight = false;
      mockSubscriptionService.beginActiveAssetLeverageWrite.mockImplementation(
        (symbol, userAddress, setting) => {
          leverageWriteInFlight = true;
          const finish = realSubscriptionService.beginActiveAssetLeverageWrite(
            symbol,
            userAddress,
            setting,
          );
          return (outcome) => {
            leverageWriteInFlight = false;
            finish(outcome);
          };
        },
      );

      const cleanup = realSubscriptionService.subscribeToActiveAssetData({
        symbol: 'BTC',
        callback: vi.fn(),
      });
      await vi.waitFor(() => {
        expect(listeners).toHaveLength(1);
      });

      const makeFrame = (value: number) => ({
        user,
        coin: 'BTC',
        leverage: { type: 'cross' as const, value },
        maxTradeSzs: ['10', '10'] as [string, string],
        availableToTrade: ['1000', '1000'] as [string, string],
        markPx: '50000',
      });

      // Start with a matching 5x frame so #prepareAssetForTrading skips
      // updateLeverage and relies on the dispatch guard.
      listeners[0](makeFrame(5));

      const transportActions: string[] = [];
      const dispatchedOrderNonces: number[] = [];
      const refusedOrderNonces: number[] = [];
      let orderSignAttempts = 0;

      const signTypedData = vi.fn(async (_params: unknown) => {
        if (!leverageWriteInFlight) {
          orderSignAttempts += 1;
          if (orderSignAttempts === 1) {
            // Invalidate the skipped order during signing so the retry loop
            // runs the fallback updateLeverage(5x).
            listeners[0](makeFrame(10));
          } else if (orderSignAttempts === 2) {
            // After fallback updateLeverage(5x) has been acknowledged, a live
            // 10x frame arrives while the fallback order is signing.
            listeners[0](makeFrame(10));
            expect(
              realSubscriptionService.getLiveActiveAssetLeverage('BTC', user),
            ).toBeNull();
            expect(
              realSubscriptionService.hasPostSettlementActiveAssetLeverageConflict(
                'BTC',
                user,
                { type: 'cross', value: 5 },
              ),
            ).toBe(true);
          }
        }
        return `0x${'11'.repeat(64)}1b` as const;
      });

      const transportRequest = vi
        .fn()
        .mockImplementation(
          async (_endpoint: 'info' | 'exchange', payload: unknown) => {
            const { action, nonce } = payload as {
              action?: { type?: string; leverage?: number };
              nonce?: number;
            };
            if (action?.type === 'updateLeverage') {
              transportActions.push(`updateLeverage:${action.leverage}`);
              return { status: 'ok', response: { type: 'default' } };
            }
            if (action?.type === 'order') {
              transportActions.push('order');
              if (typeof nonce === 'number') {
                dispatchedOrderNonces.push(nonce);
              }
              return {
                status: 'ok',
                response: {
                  type: 'order',
                  data: {
                    statuses: [
                      { filled: { totalSz: '0.1', avgPx: '50000', oid: 1 } },
                    ],
                  },
                },
              };
            }
            transportActions.push(action?.type ?? 'unknown');
            return { status: 'ok', response: { type: 'default' } };
          },
        );

      const realExchangeClient = new ExchangeClient({
        wallet: {
          address: user,
          signTypedData,
        },
        transport: {
          isTestnet: false,
          request: transportRequest,
        },
      });

      mockClientService.getExchangeClient.mockImplementation(
        (beforeDispatch, hooks) =>
          beforeDispatch
            ? createInternalGuardedHyperLiquidClient(
                realExchangeClient,
                beforeDispatch,
                (payload) => {
                  const { action, nonce } = payload as {
                    action?: { type?: string };
                    nonce?: number;
                  };
                  if (action?.type === 'order' && typeof nonce === 'number') {
                    refusedOrderNonces.push(nonce);
                  }
                },
                hooks,
              )
            : realExchangeClient,
      );

      try {
        const result = await provider.placeOrder({
          ...order,
          leverage: 5,
        });

        expect(result).toMatchObject({ success: true });
        expect(orderSignAttempts).toBe(3);
        expect(refusedOrderNonces).toHaveLength(2);
        expect(dispatchedOrderNonces).toHaveLength(1);
        expect(refusedOrderNonces).not.toContain(dispatchedOrderNonces[0]);
        expect(transportActions).toStrictEqual([
          'updateLeverage:5',
          'updateLeverage:5',
          'order',
        ]);
      } finally {
        cleanup();
      }
    });
  });

  describe('explicit margin mode', () => {
    const order: OrderParams = {
      symbol: 'BTC',
      isBuy: true,
      size: '0.1',
      orderType: 'market',
      currentPrice: 50000,
      leverage: 5,
    };

    it.each(['cross', 'isolated', undefined] as const)(
      'submits %s through updateLeverage',
      async (marginMode) => {
        const info = createMockInfoClient({
          clearinghouseState: vi.fn().mockResolvedValue({ assetPositions: [] }),
          frontendOpenOrders: vi.fn().mockResolvedValue([]),
        });
        mockClientService.getInfoClient.mockReturnValue(
          info as unknown as ReturnType<
            HyperLiquidClientService['getInfoClient']
          >,
        );

        const result = await provider.placeOrder({ ...order, marginMode });

        expect(result).toMatchObject({ success: true });
        expect(
          mockClientService.getExchangeClient().updateLeverage,
        ).toHaveBeenCalledWith({
          asset: 0,
          isCross: marginMode === 'cross',
          leverage: 5,
        });
      },
    );

    it('rejects an invalid runtime mode before signing', async () => {
      const result = await provider.placeOrder({
        ...order,
        marginMode: 'invalid' as OrderParams['marginMode'],
      });

      expect(result.error).toBe(PERPS_ERROR_CODES.ORDER_MARGIN_MODE_INVALID);
      expect(
        mockClientService.getExchangeClient().updateLeverage,
      ).not.toHaveBeenCalled();
      expect(
        mockClientService.getExchangeClient().order,
      ).not.toHaveBeenCalled();
    });

    it.each([undefined, 0, 1.5])(
      'rejects explicit mode with leverage %s',
      async (leverage) => {
        const result = await provider.validateOrder({
          ...order,
          marginMode: 'cross',
          leverage,
        });

        expect(result).toEqual({
          isValid: false,
          error: PERPS_ERROR_CODES.ORDER_LEVERAGE_INVALID,
        });
      },
    );

    it.each([
      { onlyIsolated: true },
      { marginMode: 'strictIsolated' },
      { marginMode: 'noCross' },
    ] satisfies Partial<MetaResponse['universe'][number]>[])(
      'rejects unsupported Cross capability %j',
      async (capability) => {
        const info = createMockInfoClient({
          meta: vi.fn().mockResolvedValue({
            universe: [
              {
                name: 'BTC',
                szDecimals: 3,
                maxLeverage: 50,
                marginTableId: 1,
                ...capability,
              } satisfies MetaResponse['universe'][number],
            ],
          }),
        });
        mockClientService.getInfoClient.mockReturnValue(
          info as unknown as ReturnType<
            HyperLiquidClientService['getInfoClient']
          >,
        );

        const result = await provider.placeOrder({
          ...order,
          marginMode: 'cross',
        });

        expect(result.error).toBe(
          PERPS_ERROR_CODES.ORDER_MARGIN_MODE_UNSUPPORTED,
        );
        expect(
          mockClientService.getExchangeClient().updateLeverage,
        ).not.toHaveBeenCalled();
      },
    );

    it('validates Cross on a main-DEX market with explicit normal margin mode', async () => {
      const info = createMockInfoClient({
        meta: vi.fn().mockResolvedValue({
          universe: [
            {
              name: 'BTC',
              szDecimals: 3,
              maxLeverage: 50,
              marginTableId: 1,
              marginMode: 'normal',
            },
          ],
        }),
      });
      mockClientService.getInfoClient.mockReturnValue(info as never);

      const result = await provider.validateOrder({
        ...order,
        marginMode: 'cross',
      });

      expect(result).toEqual({ isValid: true });
    });

    it.each([
      ['normal', { marginMode: 'normal' }, { isValid: true }],
      ['unrestricted', {}, { isValid: true }],
      [
        'noCross',
        { marginMode: 'noCross' },
        {
          isValid: false,
          error: PERPS_ERROR_CODES.ORDER_MARGIN_MODE_UNSUPPORTED,
        },
      ],
      [
        'strictIsolated',
        { marginMode: 'strictIsolated' },
        {
          isValid: false,
          error: PERPS_ERROR_CODES.ORDER_MARGIN_MODE_UNSUPPORTED,
        },
      ],
    ])(
      'validates Cross on a %s HIP-3 market from its venue margin mode',
      async (_, capability, expected) => {
        const info = createMockInfoClient({
          meta: vi.fn().mockResolvedValue({
            universe: [
              {
                name: 'xyz:XYZ100',
                szDecimals: 3,
                maxLeverage: 20,
                marginTableId: 1,
                ...capability,
              },
            ],
          }),
        });
        mockClientService.getInfoClient.mockReturnValue(info as never);

        const result = await provider.validateOrder({
          ...order,
          symbol: 'xyz:XYZ100',
          marginMode: 'cross',
        });

        expect(result).toEqual(expected);
        expect(
          mockClientService.getExchangeClient().updateLeverage,
        ).not.toHaveBeenCalled();
      },
    );

    it('rejects a mode change with an open position', async () => {
      const result = await provider.placeOrder({
        ...order,
        marginMode: 'isolated',
      });

      expect(result.error).toBe(
        PERPS_ERROR_CODES.ORDER_MARGIN_MODE_POSITION_OPEN,
      );
      expect(
        mockClientService.getExchangeClient().updateLeverage,
      ).not.toHaveBeenCalled();
    });

    it('allows an order in the existing position mode', async () => {
      const result = await provider.placeOrder({
        ...order,
        marginMode: 'cross',
      });

      expect(result.success).toBe(true);
      expect(
        mockClientService.getExchangeClient().updateLeverage,
      ).toHaveBeenCalledWith({ asset: 0, isCross: true, leverage: 5 });
    });

    it('fails closed when fresh positions cannot be read', async () => {
      const info = createMockInfoClient({
        clearinghouseState: vi.fn().mockRejectedValue(new Error('offline')),
      });
      mockClientService.getInfoClient.mockReturnValue(
        info as unknown as ReturnType<
          HyperLiquidClientService['getInfoClient']
        >,
      );

      const result = await provider.placeOrder({
        ...order,
        marginMode: 'cross',
      });

      expect(result.error).toBe(PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE);
      expect(
        mockClientService.getExchangeClient().updateLeverage,
      ).not.toHaveBeenCalled();
    });

    it.each(['cross', 'isolated'])(
      'checks %s mode for a resting order',
      async (existingMode) => {
        const activeAssetData = vi
          .fn()
          .mockResolvedValue({ leverage: { type: existingMode, value: 5 } });
        const info = createMockInfoClient({
          clearinghouseState: vi.fn().mockResolvedValue({ assetPositions: [] }),
          frontendOpenOrders: vi.fn().mockResolvedValue([{ coin: 'BTC' }]),
          activeAssetData,
        });
        mockClientService.getInfoClient.mockReturnValue(
          info as unknown as ReturnType<
            HyperLiquidClientService['getInfoClient']
          >,
        );

        const result = await provider.validateOrder({
          ...order,
          marginMode: 'cross',
        });

        expect(result.isValid).toBe(existingMode === 'cross');
        if (existingMode === 'isolated')
          expect(result.error).toBe(
            PERPS_ERROR_CODES.ORDER_MARGIN_MODE_ORDER_OPEN,
          );
        expect(activeAssetData).toHaveBeenCalled();
      },
    );

    it('fails closed when the resting-order asset mode cannot be read', async () => {
      const activeAssetData = vi
        .fn()
        .mockRejectedValue(new Error('asset mode offline'));
      const info = createMockInfoClient({
        clearinghouseState: vi.fn().mockResolvedValue({ assetPositions: [] }),
        frontendOpenOrders: vi.fn().mockResolvedValue([{ coin: 'BTC' }]),
        activeAssetData,
      });
      mockClientService.getInfoClient.mockReturnValue(
        info as unknown as ReturnType<
          HyperLiquidClientService['getInfoClient']
        >,
      );

      const result = await provider.placeOrder({
        ...order,
        marginMode: 'cross',
      });

      expect(result.success).toBe(false);
      expect(activeAssetData).toHaveBeenCalled();
      expect(
        mockClientService.getExchangeClient().updateLeverage,
      ).not.toHaveBeenCalled();
      expect(
        mockClientService.getExchangeClient().order,
      ).not.toHaveBeenCalled();
    });

    it('rechecks the venue book at placement after a successful preview', async () => {
      const clearinghouseState = vi
        .fn()
        .mockResolvedValue({ assetPositions: [] });
      const info = createMockInfoClient({
        clearinghouseState,
        frontendOpenOrders: vi.fn().mockResolvedValue([]),
      });
      mockClientService.getInfoClient.mockReturnValue(
        info as unknown as ReturnType<
          HyperLiquidClientService['getInfoClient']
        >,
      );
      const preview = await provider.validateOrder({
        ...order,
        marginMode: 'isolated',
      });
      expect(preview.isValid).toBe(true);
      clearinghouseState.mockResolvedValue(
        await createMockInfoClient().clearinghouseState(),
      );

      const placed = await provider.placeOrder({
        ...order,
        marginMode: 'isolated',
      });

      expect(placed.error).toBe(
        PERPS_ERROR_CODES.ORDER_MARGIN_MODE_POSITION_OPEN,
      );
      expect(
        mockClientService.getExchangeClient().updateLeverage,
      ).not.toHaveBeenCalled();
      expect(
        mockClientService.getExchangeClient().order,
      ).not.toHaveBeenCalled();
    });

    it('fails closed when fresh orders cannot be read', async () => {
      const info = createMockInfoClient({
        clearinghouseState: vi.fn().mockResolvedValue({ assetPositions: [] }),
        frontendOpenOrders: vi
          .fn()
          .mockRejectedValue(new Error('orders offline')),
      });
      mockClientService.getInfoClient.mockReturnValue(
        info as unknown as ReturnType<
          HyperLiquidClientService['getInfoClient']
        >,
      );

      const result = await provider.placeOrder({
        ...order,
        marginMode: 'cross',
      });

      expect(result.success).toBe(false);
      expect(
        mockClientService.getExchangeClient().updateLeverage,
      ).not.toHaveBeenCalled();
    });
  });

  describe('omitted margin mode', () => {
    // Mirrors TradingService.flipPosition, which sends leverage without a mode.
    const order: OrderParams = {
      symbol: 'BTC',
      isBuy: false,
      size: '0.2',
      orderType: 'market',
      currentPrice: 50000,
      leverage: 10,
    };

    const mockInfoClient = (overrides: Record<string, unknown>): void => {
      mockClientService.getInfoClient.mockReturnValue(
        createMockInfoClient(overrides) as unknown as ReturnType<
          HyperLiquidClientService['getInfoClient']
        >,
      );
    };

    it.each(['cross', 'isolated'] as const)(
      'keeps the open %s position mode when updating leverage',
      async (positionMode) => {
        mockInfoClient({
          clearinghouseState: vi.fn().mockResolvedValue({
            assetPositions: [
              {
                position: {
                  coin: 'BTC',
                  szi: '0.1',
                  entryPx: '50000',
                  positionValue: '5000',
                  unrealizedPnl: '0',
                  marginUsed: '500',
                  leverage: { type: positionMode, value: 10 },
                  liquidationPx: '45000',
                  maxLeverage: 50,
                  returnOnEquity: '0',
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
        });

        const result = await provider.placeOrder(order);

        expect(result.success).toBe(true);
        expect(
          mockClientService.getExchangeClient().updateLeverage,
        ).toHaveBeenCalledWith({
          asset: 0,
          isCross: positionMode === 'cross',
          leverage: 10,
        });
      },
    );

    it('reads the open position mode from fresh cached positions', async () => {
      mockInfoClient({
        clearinghouseState: vi.fn().mockResolvedValue({ assetPositions: [] }),
      });
      mockSubscriptionService.getCachedPositionsForDex.mockReturnValue([
        createMockPosition({ leverage: { type: 'cross', value: 10 } }),
      ]);

      const result = await provider.placeOrder(order);

      expect(result.success).toBe(true);
      expect(
        mockSubscriptionService.getCachedPositionsForDex,
      ).toHaveBeenCalledWith(
        '',
        await mockWalletService.getUserAddressWithDefault(),
      );
      expect(
        mockClientService.getExchangeClient().updateLeverage,
      ).toHaveBeenCalledWith({ asset: 0, isCross: true, leverage: 10 });
    });

    it('defaults to isolated without an open position in the market', async () => {
      mockSubscriptionService.getCachedPositionsForDex.mockReturnValue([
        createMockPosition({ symbol: 'ETH' }),
      ]);
      mockInfoClient({
        clearinghouseState: vi.fn().mockResolvedValue({ assetPositions: [] }),
      });

      const result = await provider.placeOrder(order);

      expect(result.success).toBe(true);
      expect(
        mockClientService.getExchangeClient().updateLeverage,
      ).toHaveBeenCalledWith({ asset: 0, isCross: false, leverage: 10 });
    });

    it('defaults to isolated when positions cannot be read', async () => {
      mockInfoClient({
        clearinghouseState: vi.fn().mockRejectedValue(new Error('offline')),
      });

      await provider.placeOrder(order);

      expect(
        mockClientService.getExchangeClient().updateLeverage,
      ).toHaveBeenCalledWith({ asset: 0, isCross: false, leverage: 10 });
    });
  });

  describe('getMarginModeLock', () => {
    const mockInfoClient = (overrides: Record<string, unknown>): void => {
      mockClientService.getInfoClient.mockReturnValue(
        createMockInfoClient(overrides) as unknown as ReturnType<
          HyperLiquidClientService['getInfoClient']
        >,
      );
    };

    it('reports the mode of an open position', async () => {
      const activeAssetData = vi.fn();
      mockInfoClient({ activeAssetData });

      const lock = await provider.getMarginModeLock({ symbol: 'BTC' });

      expect(lock).toStrictEqual({
        status: 'locked',
        providerId: 'hyperliquid',
        marginMode: 'cross',
        reason: 'position',
      });
      expect(activeAssetData).not.toHaveBeenCalled();
    });

    it('reports the asset mode of a resting order', async () => {
      const activeAssetData = vi
        .fn()
        .mockResolvedValue({ leverage: { type: 'cross', value: 5 } });
      mockInfoClient({
        clearinghouseState: vi.fn().mockResolvedValue({ assetPositions: [] }),
        frontendOpenOrders: vi.fn().mockResolvedValue([{ coin: 'BTC' }]),
        activeAssetData,
      });

      const lock = await provider.getMarginModeLock({ symbol: 'BTC' });

      expect(lock).toStrictEqual({
        status: 'locked',
        providerId: 'hyperliquid',
        marginMode: 'cross',
        reason: 'open_order',
      });
      expect(activeAssetData).toHaveBeenCalledWith(
        expect.objectContaining({ coin: 'BTC' }),
      );
    });

    it('reports the asset mode of an active TWAP with no resting order', async () => {
      mockInfoClient({
        clearinghouseState: vi.fn().mockResolvedValue({ assetPositions: [] }),
        frontendOpenOrders: vi.fn().mockResolvedValue([]),
        twapHistory: vi.fn().mockResolvedValue([
          {
            time: 1_700_000_030,
            twapId: 987,
            state: {
              coin: 'BTC',
              sz: '0.01',
              executedSz: '0',
              executedNtl: '0',
              timestamp: 1_700_000_000_000,
              minutes: 30,
            },
            status: { status: 'activated' },
          },
        ]),
        activeAssetData: vi
          .fn()
          .mockResolvedValue({ leverage: { type: 'isolated', value: 5 } }),
      });

      const lock = await provider.getMarginModeLock({ symbol: 'BTC' });

      expect(lock).toStrictEqual({
        status: 'locked',
        providerId: 'hyperliquid',
        marginMode: 'isolated',
        reason: 'open_order',
      });
    });

    it('reports unlocked when nothing is open for the asset', async () => {
      const activeAssetData = vi.fn();
      mockInfoClient({
        clearinghouseState: vi.fn().mockResolvedValue({ assetPositions: [] }),
        frontendOpenOrders: vi.fn().mockResolvedValue([{ coin: 'ETH' }]),
        activeAssetData,
      });

      const lock = await provider.getMarginModeLock({ symbol: 'BTC' });

      expect(lock).toStrictEqual({
        status: 'unlocked',
        providerId: 'hyperliquid',
      });
      expect(activeAssetData).not.toHaveBeenCalled();
    });

    it('reports unavailable when the selected account changes mid-read', async () => {
      mockWalletService.getUserAddressWithDefault
        .mockResolvedValueOnce('0x1234567890123456789012345678901234567890')
        .mockResolvedValueOnce('0x1234567890123456789012345678901234567890')
        .mockResolvedValue('0xabcdefabcdefabcdefabcdefabcdefabcdefabcd');
      const activeAssetData = vi.fn();
      mockInfoClient({
        clearinghouseState: vi.fn().mockResolvedValue({ assetPositions: [] }),
        frontendOpenOrders: vi.fn().mockResolvedValue([{ coin: 'BTC' }]),
        activeAssetData,
      });

      const lock = await provider.getMarginModeLock({ symbol: 'BTC' });

      expect(lock).toStrictEqual({
        status: 'unavailable',
        providerId: 'hyperliquid',
        reason: 'provider_unavailable',
      });
      expect(activeAssetData).not.toHaveBeenCalled();
    });

    it('reports unavailable when the selected account changes while the asset mode is read', async () => {
      let resolveAssetData: (value: unknown) => void = () => undefined;
      const activeAssetData = vi.fn().mockReturnValue(
        new Promise((resolve) => {
          resolveAssetData = resolve;
        }),
      );
      mockInfoClient({
        clearinghouseState: vi.fn().mockResolvedValue({ assetPositions: [] }),
        frontendOpenOrders: vi.fn().mockResolvedValue([{ coin: 'BTC' }]),
        activeAssetData,
      });

      const pendingLock = provider.getMarginModeLock({ symbol: 'BTC' });
      await new Promise(process.nextTick);
      await new Promise(process.nextTick);
      mockWalletService.getUserAddressWithDefault.mockResolvedValue(
        '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd',
      );
      resolveAssetData({ leverage: { type: 'cross', value: 5 } });
      const lock = await pendingLock;

      expect(activeAssetData).toHaveBeenCalled();
      expect(lock).toStrictEqual({
        status: 'unavailable',
        providerId: 'hyperliquid',
        reason: 'provider_unavailable',
      });
    });

    it('reports unavailable when positions cannot be read', async () => {
      mockInfoClient({
        clearinghouseState: vi.fn().mockRejectedValue(new Error('offline')),
      });

      const lock = await provider.getMarginModeLock({ symbol: 'BTC' });

      expect(lock).toStrictEqual({
        status: 'unavailable',
        providerId: 'hyperliquid',
        reason: 'provider_unavailable',
      });
    });
  });

  describe('Advanced order placement', () => {
    const TPSL_SLIPPAGE = ORDER_SLIPPAGE_CONFIG.DefaultTpslSlippageBps / 10000;

    /**
     * Reads the orders payload submitted to the exchange client.
     *
     * @returns The submitted `order` request.
     */
    const getSubmittedOrderRequest = () =>
      (mockClientService.getExchangeClient().order as Mock).mock.calls[0][0];

    it('rejects an attached TP/SL size that rounds to zero before changing leverage', async () => {
      // The leverage change is on-chain and not undone by a later rejection, so
      // a size that disappears at szDecimals: 3 has to be caught before it.
      mockValidateOrderParams.mockImplementation(
        actualValidation.validateOrderParams,
      );

      const result = await provider.placeOrder({
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        orderType: 'market',
        currentPrice: 50000,
        leverage: 5,
        takeProfitPrice: '60000',
        takeProfitSize: '0.0004',
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe(PERPS_ERROR_CODES.ORDER_TPSL_SIZE_INVALID);
      expect(
        mockClientService.getExchangeClient().updateLeverage,
      ).not.toHaveBeenCalled();
      expect(
        mockClientService.getExchangeClient().order,
      ).not.toHaveBeenCalled();
    });

    it('rejects a trigger price that rounds to zero before changing leverage', async () => {
      // The SDK would reject triggerPx: '0' anyway, but only after the leverage
      // change has already been written on-chain.
      mockValidateOrderParams.mockImplementation(
        actualValidation.validateOrderParams,
      );

      const result = await provider.placeOrder({
        symbol: 'BTC',
        isBuy: false,
        size: '0.1',
        orderType: 'stop_market',
        triggerPrice: '0.0004',
        currentPrice: 50000,
        leverage: 5,
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe(PERPS_ERROR_CODES.ORDER_TRIGGER_PRICE_POSITIVE);
      expect(
        mockClientService.getExchangeClient().updateLeverage,
      ).not.toHaveBeenCalled();
      expect(
        mockClientService.getExchangeClient().order,
      ).not.toHaveBeenCalled();
    });

    it('places a stop market order as a market-on-trigger stop', async () => {
      const orderParams: OrderParams = {
        symbol: 'BTC',
        isBuy: false,
        size: '0.1',
        orderType: 'stop_market',
        triggerPrice: '45000',
        currentPrice: 50000,
      };

      const result = await provider.placeOrder(orderParams);

      expect(result.success).toBe(true);
      const request = getSubmittedOrderRequest();
      expect(request.grouping).toBe('na');
      expect(request.orders).toHaveLength(1);
      expect(request.orders[0].t).toStrictEqual({
        trigger: { isMarket: true, triggerPx: '45000', tpsl: 'sl' },
      });
      // Market-on-trigger sells accept up to the TP/SL slippage below the trigger
      expect(parseFloat(request.orders[0].p)).toBeCloseTo(
        45000 * (1 - TPSL_SLIPPAGE),
        0,
      );
    });

    it('places a stop limit order at the requested limit price', async () => {
      const result = await provider.placeOrder({
        symbol: 'BTC',
        isBuy: false,
        size: '0.1',
        orderType: 'stop_limit',
        price: '44500',
        triggerPrice: '45000',
        currentPrice: 50000,
      });

      expect(result.success).toBe(true);
      const request = getSubmittedOrderRequest();
      expect(request.orders[0].t).toStrictEqual({
        trigger: { isMarket: false, triggerPx: '45000', tpsl: 'sl' },
      });
      expect(request.orders[0].p).toBe('44500');
    });

    it.each([
      ['GTC', 'Gtc'],
      ['IOC', 'Ioc'],
      ['ALO', 'Alo'],
    ] as const)(
      'submits %s time in force to the exchange for a limit order',
      async (timeInForce, tif) => {
        const result = await provider.placeOrder({
          symbol: 'BTC',
          isBuy: true,
          size: '0.1',
          orderType: 'limit',
          price: '49000',
          timeInForce,
          currentPrice: 50000,
        });

        expect(result.success).toBe(true);
        expect(getSubmittedOrderRequest().orders[0].t).toStrictEqual({
          limit: { tif },
        });
      },
    );

    it.each([
      [
        'market',
        {
          symbol: 'BTC',
          isBuy: true,
          size: '0.1',
          orderType: 'market' as const,
        },
      ],
      [
        'stop_limit',
        {
          symbol: 'BTC',
          isBuy: false,
          size: '0.1',
          orderType: 'stop_limit' as const,
          price: '44500',
          triggerPrice: '45000',
        },
      ],
    ])(
      'rejects time in force on a %s order before any on-chain side effect',
      async (_label, orderParams) => {
        // Real validation, so the rejection happens at step 1 of placeOrder
        // rather than while the exchange payload is being built.
        mockValidateOrderParams.mockImplementation(
          actualValidation.validateOrderParams,
        );

        const result = await provider.placeOrder({
          ...orderParams,
          // Leverage is what makes the ordering matter: #prepareAssetForTrading
          // sends updateLeverage on-chain, and there is no rollback for it.
          leverage: 10,
          timeInForce: 'IOC',
          currentPrice: 50000,
        });

        expect(result.success).toBe(false);
        expect(result.error).toBe(
          PERPS_ERROR_CODES.ORDER_TIME_IN_FORCE_NOT_SUPPORTED,
        );
        expect(
          mockClientService.getExchangeClient().updateLeverage,
        ).not.toHaveBeenCalled();
        expect(
          mockClientService.getExchangeClient().order,
        ).not.toHaveBeenCalled();
      },
    );

    it('rejects time in force on a trigger order', async () => {
      const result = await provider.placeOrder({
        symbol: 'BTC',
        isBuy: false,
        size: '0.1',
        orderType: 'stop_limit',
        price: '44500',
        triggerPrice: '45000',
        timeInForce: 'ALO',
        currentPrice: 50000,
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe(
        PERPS_ERROR_CODES.ORDER_TIME_IN_FORCE_NOT_SUPPORTED,
      );
      expect(
        mockClientService.getExchangeClient().order,
      ).not.toHaveBeenCalled();
    });

    it('places a take profit market order as a market-on-trigger take profit', async () => {
      const result = await provider.placeOrder({
        symbol: 'BTC',
        isBuy: false,
        size: '0.1',
        orderType: 'take_profit_market',
        triggerPrice: '60000',
        currentPrice: 50000,
      });

      expect(result.success).toBe(true);
      const request = getSubmittedOrderRequest();
      expect(request.orders[0].t).toStrictEqual({
        trigger: { isMarket: true, triggerPx: '60000', tpsl: 'tp' },
      });
    });

    it('places a take profit limit order at the requested limit price', async () => {
      const result = await provider.placeOrder({
        symbol: 'BTC',
        isBuy: false,
        size: '0.1',
        orderType: 'take_profit_limit',
        price: '60000',
        triggerPrice: '59500',
        currentPrice: 50000,
      });

      expect(result.success).toBe(true);
      const request = getSubmittedOrderRequest();
      expect(request.orders[0].t).toStrictEqual({
        trigger: { isMarket: false, triggerPx: '59500', tpsl: 'tp' },
      });
      expect(request.orders[0].p).toBe('60000');
    });

    it('submits reduce-only as a first-class placement flag', async () => {
      const result = await provider.placeOrder({
        symbol: 'BTC',
        isBuy: false,
        size: '0.1',
        orderType: 'stop_market',
        triggerPrice: '45000',
        reduceOnly: true,
        currentPrice: 50000,
      });

      expect(result.success).toBe(true);
      expect(getSubmittedOrderRequest().orders[0].r).toBe(true);
    });

    it('defaults reduce-only to false when not requested', async () => {
      await provider.placeOrder({
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        orderType: 'stop_market',
        triggerPrice: '55000',
        currentPrice: 50000,
      });

      expect(getSubmittedOrderRequest().orders[0].r).toBe(false);
    });

    it('scopes attached TP/SL children to their partial sizes', async () => {
      const result = await provider.placeOrder({
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        orderType: 'market',
        currentPrice: 50000,
        takeProfitPrice: '60000',
        takeProfitSize: '0.04',
        stopLossPrice: '45000',
        stopLossSize: '0.06',
      });

      expect(result.success).toBe(true);
      const request = getSubmittedOrderRequest();
      expect(request.grouping).toBe('normalTpsl');
      expect(request.orders).toHaveLength(3);
      // Main order keeps the full size; children carry the partial sizes
      expect(request.orders[0].s).toBe('0.1');
      expect(request.orders[1].s).toBe('0.04');
      expect(request.orders[1].t.trigger.tpsl).toBe('tp');
      expect(request.orders[2].s).toBe('0.06');
      expect(request.orders[2].t.trigger.tpsl).toBe('sl');
      // Partial TP/SL children always reduce the position
      expect(request.orders[1].r).toBe(true);
      expect(request.orders[2].r).toBe(true);
    });

    it('maps the provider-agnostic TP/SL linkage onto the exchange grouping', async () => {
      await provider.placeOrder({
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        orderType: 'market',
        currentPrice: 50000,
        takeProfitPrice: '60000',
        tpslLinkage: 'position',
      });

      expect(getSubmittedOrderRequest().grouping).toBe('positionTpsl');
    });

    it('lets the linkage win over the deprecated grouping spelling', async () => {
      await provider.placeOrder({
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        orderType: 'market',
        currentPrice: 50000,
        takeProfitPrice: '60000',
        tpslLinkage: 'position',
        // Deprecated spelling of the same option; validation rejects a genuine
        // disagreement, so this only proves which field the mapping reads.
        grouping: 'positionTpsl',
      });

      expect(getSubmittedOrderRequest().grouping).toBe('positionTpsl');
    });

    it('still honours the deprecated grouping when no linkage is given', async () => {
      await provider.placeOrder({
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        orderType: 'market',
        currentPrice: 50000,
        takeProfitPrice: '60000',
        grouping: 'positionTpsl',
      });

      expect(getSubmittedOrderRequest().grouping).toBe('positionTpsl');
    });

    it('returns a typed error when a trigger placement has no trigger price', async () => {
      const result = await provider.placeOrder({
        symbol: 'BTC',
        isBuy: false,
        size: '0.1',
        orderType: 'stop_market',
        currentPrice: 50000,
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe(PERPS_ERROR_CODES.ORDER_TRIGGER_PRICE_REQUIRED);
      expect(
        mockClientService.getExchangeClient().order,
      ).not.toHaveBeenCalled();
    });

    it('returns a typed error when a trigger placement fails validation', async () => {
      mockValidateOrderParams.mockReturnValue({
        isValid: false,
        error: PERPS_ERROR_CODES.ORDER_TRIGGER_PRICE_NOT_SUPPORTED,
      });

      const result = await provider.placeOrder({
        symbol: 'BTC',
        isBuy: true,
        size: '0.1',
        orderType: 'market',
        triggerPrice: '45000',
        currentPrice: 50000,
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe(
        PERPS_ERROR_CODES.ORDER_TRIGGER_PRICE_NOT_SUPPORTED,
      );
    });

    it('forwards the new placement fields to validation', async () => {
      await provider.placeOrder({
        symbol: 'BTC',
        isBuy: false,
        size: '0.1',
        orderType: 'stop_limit',
        price: '44500',
        triggerPrice: '45000',
        currentPrice: 50000,
      });

      expect(mockValidateOrderParams).toHaveBeenCalledWith(
        expect.objectContaining({
          orderType: 'stop_limit',
          triggerPrice: '45000',
          price: '44500',
        }),
      );
    });

    it('cancels a placed trigger order', async () => {
      const placed = await provider.placeOrder({
        symbol: 'BTC',
        isBuy: false,
        size: '0.1',
        orderType: 'stop_market',
        triggerPrice: '45000',
        currentPrice: 50000,
      });

      const cancelled = await provider.cancelOrder({
        orderId: placed.orderId as string,
        symbol: 'BTC',
      });

      expect(cancelled.success).toBe(true);
      expect(mockClientService.getExchangeClient().cancel).toHaveBeenCalledWith(
        {
          cancels: [{ a: 0, o: 123 }],
        },
      );
    });

    it.each([
      ['GTC', 'Gtc'],
      ['IOC', 'Ioc'],
      ['ALO', 'Alo'],
    ] as const)(
      'honours %s time in force when editing a limit order',
      async (timeInForce, tif) => {
        const result = await provider.editOrder({
          orderId: '123',
          newOrder: {
            symbol: 'BTC',
            isBuy: true,
            size: '0.1',
            orderType: 'limit',
            price: '49000',
            timeInForce,
          },
        });

        expect(result.success).toBe(true);
        const modifyCall = (
          mockClientService.getExchangeClient().modify as Mock
        ).mock.calls[0][0];
        expect(modifyCall.order.t).toStrictEqual({ limit: { tif } });
      },
    );

    // A venue `modify` REPLACES the resting order: the old oid is cancelled and
    // the replacement rests under a new one, which the SDK modify response does
    // not carry. Reporting the old oid back as OrderResult.orderId therefore
    // names an order that no longer exists. These pin the contract: resolve the
    // replacement from authoritative post-modify data when it is unambiguous,
    // and otherwise omit the id rather than fabricate identity.
    describe('replacement order id', () => {
      const restingOrder = (overrides: Record<string, unknown> = {}) => ({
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
        ...overrides,
      });

      /**
       * Point frontendOpenOrders at a pre-modify then post-modify snapshot.
       *
       * @param before - Orders resting before the edit.
       * @param after - Orders resting after the edit.
       * @returns The frontendOpenOrders mock.
       */
      const withSnapshots = (before: unknown[], after: unknown[]) => {
        const frontendOpenOrders = vi
          .fn()
          .mockResolvedValueOnce(before)
          .mockResolvedValue(after);
        mockClientService.getInfoClient.mockReturnValue(
          createMockInfoClient({ frontendOpenOrders }) as never,
        );
        return frontendOpenOrders;
      };

      const edit = async () =>
        provider.editOrder({
          orderId: '123',
          newOrder: {
            symbol: 'BTC',
            isBuy: true,
            size: '0.1',
            orderType: 'limit',
            price: '49000',
          },
        });

      it('reports the replacement order id, never the one that was replaced', async () => {
        withSnapshots(
          [restingOrder()],
          [restingOrder({ oid: 456, limitPx: '49000' })],
        );

        const result = await edit();

        expect(result.success).toBe(true);
        expect(result.orderId).toBe('456');
        expect(result.orderId).not.toBe('123');
      });

      it('omits the order id when the edit filled instead of resting', async () => {
        // A market edit leaves nothing to resolve. Success is still true — the
        // modify was accepted — but there is no resting order to name.
        withSnapshots([restingOrder()], []);

        const result = await edit();

        expect(result.success).toBe(true);
        expect(result.orderId).toBeUndefined();
      });

      it('omits the order id when the replacement is not yet visible', async () => {
        // Eventual consistency: the post-modify read still shows the old order.
        // Guessing here would report an id the venue has already cancelled.
        withSnapshots([restingOrder()], [restingOrder()]);

        const result = await edit();

        expect(result.success).toBe(true);
        expect(result.orderId).toBeUndefined();
      });

      it('omits the order id when more than one new order could be the replacement', async () => {
        withSnapshots(
          [restingOrder()],
          [
            restingOrder({ oid: 456, limitPx: '49000' }),
            restingOrder({ oid: 457, limitPx: '49000' }),
          ],
        );

        const result = await edit();

        expect(result.success).toBe(true);
        expect(result.orderId).toBeUndefined();
      });

      it('does not mistake an order that was already resting for the replacement', async () => {
        // The lookalike shares coin, side and size, so attributes alone would
        // match it. It existed before the edit, so it cannot be the replacement.
        withSnapshots(
          [restingOrder(), restingOrder({ oid: 789 })],
          [restingOrder({ oid: 789 })],
        );

        const result = await edit();

        expect(result.success).toBe(true);
        expect(result.orderId).toBeUndefined();
      });

      it('does not mistake a different market or side for the replacement', async () => {
        withSnapshots(
          [restingOrder()],
          [
            restingOrder({ oid: 456, coin: 'ETH' }),
            restingOrder({ oid: 457, side: 'A' }),
          ],
        );

        const result = await edit();

        expect(result.success).toBe(true);
        expect(result.orderId).toBeUndefined();
      });

      it('keeps the edit successful when the pre-edit baseline read fails', async () => {
        // The cache already confirmed the order is safe to edit, so the baseline
        // is wanted only to judge novelty afterwards. Losing it must not sink a
        // modify that would otherwise succeed — the same soft failure the
        // post-modify lookup already has.
        mockSubscriptionService.getOrdersCacheIfInitialized.mockReturnValue([
          {
            orderId: '123',
            symbol: 'BTC',
            side: 'buy',
            orderType: 'limit',
            size: '0.1',
            originalSize: '0.1',
            price: '50000',
            filledSize: '0',
            remainingSize: '0.1',
            status: 'open',
            timestamp: 1_700_000_000_000,
            isTrigger: false,
            reduceOnly: false,
          },
        ] as never);
        mockClientService.getInfoClient.mockReturnValue(
          createMockInfoClient({
            frontendOpenOrders: vi
              .fn()
              .mockRejectedValue(new Error('network down')),
          }) as never,
        );

        const result = await edit();

        expect(result.success).toBe(true);
        expect(result.orderId).toBeUndefined();
        expect(mockClientService.getExchangeClient().modify).toHaveBeenCalled();
      });

      it('keeps the edit successful when the post-modify read fails', async () => {
        // The modify was accepted; only the identity lookup failed. Turning that
        // into a failed edit would misreport an order that really was changed.
        const frontendOpenOrders = vi
          .fn()
          .mockResolvedValueOnce([restingOrder()])
          .mockRejectedValue(new Error('network down'));
        mockClientService.getInfoClient.mockReturnValue(
          createMockInfoClient({ frontendOpenOrders }) as never,
        );

        const result = await edit();

        expect(result.success).toBe(true);
        expect(result.orderId).toBeUndefined();
      });
    });

    it('refuses an unverifiable edit before any trading setup runs', async () => {
      // The cold-cache path fails closed, but the refusal is only free if it
      // happens BEFORE ensureReadyForTrading: that prompts for signatures and
      // writes builder-fee and referral approvals. Rejecting afterwards makes
      // the caller pay for an edit that was never going to happen — the same
      // ordering placeOrder and updatePositionTPSL already observe.
      mockClientService.getInfoClient.mockReturnValue(
        createMockInfoClient({
          frontendOpenOrders: vi.fn().mockResolvedValue([]),
        }) as never,
      );

      const result = await provider.editOrder({
        orderId: '123',
        newOrder: {
          symbol: 'BTC',
          isBuy: true,
          size: '0.1',
          orderType: 'limit',
          price: '49000',
        },
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe(
        PERPS_ERROR_CODES.ORDER_EDIT_ORDER_UNVERIFIABLE,
      );
      expect(
        mockClientService.getExchangeClient().approveBuilderFee,
      ).not.toHaveBeenCalled();
      expect(
        mockClientService.getExchangeClient().setReferrer,
      ).not.toHaveBeenCalled();
      expect(
        mockClientService.getExchangeClient().modify,
      ).not.toHaveBeenCalled();
    });

    it('rejects editing a resting trigger order into a plain one', async () => {
      // The dangerous direction: `modify` would rebuild the protective stop as
      // an immediately-resting limit order and report success.
      mockSubscriptionService.getOrdersCacheIfInitialized.mockReturnValue([
        {
          orderId: '123',
          symbol: 'BTC',
          side: 'sell',
          orderType: 'market',
          size: '0.1',
          originalSize: '0.1',
          price: '40500',
          filledSize: '0',
          remainingSize: '0.1',
          status: 'open',
          timestamp: 1_700_000_000_000,
          isTrigger: true,
          triggerOrderType: 'stop_market',
          triggerPrice: '44000',
          reduceOnly: true,
        },
      ] as never);

      const result = await provider.editOrder({
        orderId: '123',
        newOrder: {
          symbol: 'BTC',
          isBuy: false,
          size: '0.1',
          orderType: 'limit',
          price: '45000',
        },
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe(
        PERPS_ERROR_CODES.ORDER_EDIT_TRIGGER_UNSUPPORTED,
      );
      expect(
        mockClientService.getExchangeClient().modify,
      ).not.toHaveBeenCalled();
    });

    it('rejects editing a resting trigger order the cold cache cannot see', async () => {
      // Cache is cold, so the placement type comes from REST instead. Without
      // that lookup the edit would rebuild the protective stop as a plain order.
      mockClientService.getInfoClient.mockReturnValue(
        createMockInfoClient({
          frontendOpenOrders: vi.fn().mockResolvedValue([
            {
              coin: 'BTC',
              side: 'A',
              limitPx: '40500',
              sz: '0.1',
              origSz: '0.1',
              oid: 123,
              timestamp: 1_700_000_000_000,
              isTrigger: true,
              triggerCondition: 'Price below 44000',
              triggerPx: '44000',
              children: [],
              isPositionTpsl: false,
              reduceOnly: true,
              orderType: 'Stop Market',
            },
          ]),
        }) as unknown as ReturnType<typeof mockClientService.getInfoClient>,
      );

      const result = await provider.editOrder({
        orderId: '123',
        newOrder: {
          symbol: 'BTC',
          isBuy: false,
          size: '0.1',
          orderType: 'limit',
          price: '45000',
        },
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe(
        PERPS_ERROR_CODES.ORDER_EDIT_TRIGGER_UNSUPPORTED,
      );
      expect(
        mockClientService.getExchangeClient().modify,
      ).not.toHaveBeenCalled();
    });

    it('rejects an edit when the resting order cannot be verified at all', async () => {
      mockClientService.getInfoClient.mockReturnValue(
        createMockInfoClient({
          frontendOpenOrders: vi.fn().mockResolvedValue([]),
        }) as unknown as ReturnType<typeof mockClientService.getInfoClient>,
      );

      const result = await provider.editOrder({
        orderId: '123',
        newOrder: {
          symbol: 'BTC',
          isBuy: false,
          size: '0.1',
          orderType: 'limit',
          price: '45000',
        },
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe(
        PERPS_ERROR_CODES.ORDER_EDIT_ORDER_UNVERIFIABLE,
      );
      expect(
        mockClientService.getExchangeClient().modify,
      ).not.toHaveBeenCalled();
    });

    it('rejects editing a resting order into a trigger placement', async () => {
      const result = await provider.editOrder({
        orderId: '123',
        newOrder: {
          symbol: 'BTC',
          isBuy: false,
          size: '0.1',
          orderType: 'stop_limit',
          price: '44500',
          triggerPrice: '45000',
        },
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe(
        PERPS_ERROR_CODES.ORDER_EDIT_TRIGGER_UNSUPPORTED,
      );
      expect(
        mockClientService.getExchangeClient().modify,
      ).not.toHaveBeenCalled();
    });

    // Regression coverage for the editOrder half of TAT-3252. The submitted
    // size is formatted with formatHyperLiquidSize, which rounds half-up, so a
    // reduce-only edit could be sent above the size the caller asked to keep —
    // the same "Reduce only order would increase position" rejection the close
    // and TP/SL paths were hardened against.
    describe('reduce-only size formatting', () => {
      /**
       * Read the size submitted to the venue's modify action.
       * @returns The formatted size string.
       */
      const getModifiedSize = () =>
        (mockClientService.getExchangeClient().modify as Mock).mock.calls[0][0]
          .order.s;

      it('rounds a reduce-only edit size down to the size grid', async () => {
        // BTC is szDecimals 3 here, so 0.1155 rounds half-up to '0.116' —
        // one increment above the position the edit is meant to reduce.
        const result = await provider.editOrder({
          orderId: '123',
          newOrder: {
            symbol: 'BTC',
            isBuy: false,
            size: '0.1155',
            orderType: 'limit',
            price: '51000',
            reduceOnly: true,
          },
        });

        expect(result.success).toBe(true);
        expect(getModifiedSize()).toBe('0.115');
      });

      it('leaves a non-reduce-only edit size on its existing rounding', async () => {
        // An opening order has no position ceiling to breach, so rounding it
        // down would shrink an order the caller asked for.
        const result = await provider.editOrder({
          orderId: '123',
          newOrder: {
            symbol: 'BTC',
            isBuy: true,
            size: '0.1155',
            orderType: 'limit',
            price: '49000',
          },
        });

        expect(result.success).toBe(true);
        expect(getModifiedSize()).toBe('0.116');
      });

      it('refuses a reduce-only edit smaller than one size increment', async () => {
        // Flooring 0.0004 at szDecimals 3 yields 0, and a zero-size modify is
        // rejected by the venue rather than being a no-op.
        const result = await provider.editOrder({
          orderId: '123',
          newOrder: {
            symbol: 'BTC',
            isBuy: false,
            size: '0.0004',
            orderType: 'limit',
            price: '51000',
            reduceOnly: true,
          },
        });

        expect(result.success).toBe(false);
        expect(result.error).toBe(PERPS_ERROR_CODES.ORDER_SIZE_POSITIVE);
        expect(
          mockClientService.getExchangeClient().modify,
        ).not.toHaveBeenCalled();
      });

      it('refuses a non-numeric edit size', async () => {
        const result = await provider.editOrder({
          orderId: '123',
          newOrder: {
            symbol: 'BTC',
            isBuy: true,
            size: 'abc',
            orderType: 'limit',
            price: '51000',
          },
        });

        expect(result.success).toBe(false);
        expect(result.error).toBe(PERPS_ERROR_CODES.ORDER_SIZE_POSITIVE);
        expect(
          mockClientService.getExchangeClient().modify,
        ).not.toHaveBeenCalled();
      });

      it('keeps a grid-aligned reduce-only edit size intact', async () => {
        // 0.123 * 1000 === 122.99999999999999, so a naive truncation would
        // drop a whole increment.
        const result = await provider.editOrder({
          orderId: '123',
          newOrder: {
            symbol: 'BTC',
            isBuy: false,
            size: '0.123',
            orderType: 'limit',
            price: '51000',
            reduceOnly: true,
          },
        });

        expect(result.success).toBe(true);
        expect(getModifiedSize()).toBe('0.123');
      });
    });
  });

  describe('Advanced orders in open-orders state', () => {
    it('exposes trigger data for open stop and take profit orders', async () => {
      mockClientService.getInfoClient.mockReturnValue(
        createMockInfoClient({
          clearinghouseState: vi.fn().mockResolvedValue({
            marginSummary: { totalMarginUsed: '500', accountValue: '10500' },
            crossMarginSummary: {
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
          frontendOpenOrders: vi.fn().mockResolvedValue([
            {
              coin: 'BTC',
              side: 'A',
              limitPx: '40500',
              sz: '0.04',
              origSz: '0.04',
              oid: 501,
              timestamp: 1_700_000_000_000,
              triggerCondition: 'Price below 45000',
              isTrigger: true,
              triggerPx: '45000',
              children: [],
              isPositionTpsl: false,
              reduceOnly: true,
              orderType: 'Stop Market',
            },
            {
              coin: 'BTC',
              side: 'A',
              limitPx: '60000',
              sz: '0.06',
              origSz: '0.06',
              oid: 502,
              timestamp: 1_700_000_000_000,
              triggerCondition: 'Price above 60000',
              isTrigger: true,
              triggerPx: '60000',
              children: [],
              isPositionTpsl: false,
              reduceOnly: true,
              orderType: 'Take Profit Limit',
            },
          ]),
        }) as unknown as ReturnType<typeof mockClientService.getInfoClient>,
      );

      const orders = await provider.getOpenOrders({ skipCache: true });

      const stopOrder = orders.find((order) => order.orderId === '501');
      expect(stopOrder).toMatchObject({
        symbol: 'BTC',
        side: 'sell',
        triggerOrderType: 'stop_market',
        triggerPrice: '45000',
        reduceOnly: true,
        isTrigger: true,
        size: '0.04',
      });

      const takeProfitOrder = orders.find((order) => order.orderId === '502');
      expect(takeProfitOrder).toMatchObject({
        triggerOrderType: 'take_profit_limit',
        triggerPrice: '60000',
        reduceOnly: true,
        size: '0.06',
      });
    });

    it('reports partial and full trigger orders on the position', async () => {
      mockClientService.getInfoClient.mockReturnValue(
        createMockInfoClient({
          clearinghouseState: vi.fn().mockResolvedValue({
            marginSummary: { totalMarginUsed: '500', accountValue: '10500' },
            crossMarginSummary: {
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
          frontendOpenOrders: vi.fn().mockResolvedValue([
            {
              coin: 'BTC',
              side: 'A',
              limitPx: '60000',
              sz: '0.04',
              origSz: '0.04',
              oid: 601,
              timestamp: 1_700_000_000_000,
              triggerCondition: 'Price above 60000',
              isTrigger: true,
              triggerPx: '60000',
              children: [],
              isPositionTpsl: true,
              reduceOnly: true,
              orderType: 'Take Profit Limit',
            },
            {
              coin: 'BTC',
              side: 'A',
              limitPx: '40500',
              sz: '0',
              origSz: '0',
              oid: 602,
              timestamp: 1_700_000_000_000,
              triggerCondition: 'Price below 45000',
              isTrigger: true,
              triggerPx: '45000',
              children: [],
              isPositionTpsl: true,
              reduceOnly: true,
              orderType: 'Stop Market',
            },
          ]),
        }) as unknown as ReturnType<typeof mockClientService.getInfoClient>,
      );

      const positions = await provider.getPositions({ skipCache: true });
      const position = positions.find((pos) => pos.symbol === 'BTC');

      expect(position?.takeProfitOrders).toStrictEqual([
        {
          orderId: '601',
          direction: 'take_profit',
          orderType: 'take_profit_limit',
          triggerPrice: '60000',
          size: '0.04',
          isPartial: true,
          reduceOnly: true,
        },
      ]);
      expect(position?.stopLossOrders).toStrictEqual([
        {
          orderId: '602',
          direction: 'stop',
          orderType: 'stop_market',
          triggerPrice: '45000',
          // Position-bound stop (size 0) resolves to the whole position
          size: '0.1',
          isPartial: false,
          reduceOnly: true,
        },
      ]);
      expect(position?.takeProfitCount).toBe(1);
      expect(position?.stopLossCount).toBe(1);
    });

    it('excludes a pending order TP/SL child and never double-counts it', async () => {
      // HyperLiquid lists a normalTpsl child both nested under its parent and as
      // a top-level entry. It protects the pending order, not the position.
      const takeProfitChild = {
        coin: 'BTC',
        side: 'A',
        limitPx: '60000',
        sz: '0.05',
        origSz: '0.05',
        oid: 802,
        timestamp: 1_700_000_000_000,
        triggerCondition: 'Price above 60000',
        isTrigger: true,
        triggerPx: '60000',
        children: [],
        isPositionTpsl: false,
        reduceOnly: true,
        orderType: 'Take Profit Limit',
      };

      mockClientService.getInfoClient.mockReturnValue(
        createMockInfoClient({
          clearinghouseState: vi.fn().mockResolvedValue({
            marginSummary: { totalMarginUsed: '500', accountValue: '10500' },
            crossMarginSummary: {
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
          frontendOpenOrders: vi.fn().mockResolvedValue([
            {
              // Pending entry order carrying the TP child
              coin: 'BTC',
              side: 'B',
              limitPx: '40000',
              sz: '0.05',
              origSz: '0.05',
              oid: 801,
              timestamp: 1_700_000_000_000,
              triggerCondition: 'N/A',
              isTrigger: false,
              triggerPx: '',
              children: [takeProfitChild],
              isPositionTpsl: false,
              reduceOnly: false,
              orderType: 'Limit',
            },
            takeProfitChild,
          ]),
        }) as unknown as ReturnType<typeof mockClientService.getInfoClient>,
      );

      const positions = await provider.getPositions({ skipCache: true });
      const position = positions.find((pos) => pos.symbol === 'BTC');

      expect(position?.takeProfitOrders).toStrictEqual([]);
      expect(position?.stopLossOrders).toStrictEqual([]);
      expect(position?.takeProfitCount).toBe(0);
      expect(position?.stopLossCount).toBe(0);
    });

    it('includes standalone partial triggers that are not position-bound', async () => {
      mockClientService.getInfoClient.mockReturnValue(
        createMockInfoClient({
          clearinghouseState: vi.fn().mockResolvedValue({
            marginSummary: { totalMarginUsed: '500', accountValue: '10500' },
            crossMarginSummary: {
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
          frontendOpenOrders: vi.fn().mockResolvedValue([
            {
              coin: 'BTC',
              side: 'A',
              limitPx: '60000',
              sz: '0.04',
              origSz: '0.04',
              oid: 701,
              timestamp: 1_700_000_000_000,
              triggerCondition: 'Price above 60000',
              isTrigger: true,
              triggerPx: '60000',
              children: [],
              // Partial TP/SL is placed with 'na' grouping, so it is a
              // standalone reduce-only trigger rather than position-bound.
              isPositionTpsl: false,
              reduceOnly: true,
              orderType: 'Take Profit Limit',
            },
          ]),
        }) as unknown as ReturnType<typeof mockClientService.getInfoClient>,
      );

      const positions = await provider.getPositions({ skipCache: true });
      const position = positions.find((pos) => pos.symbol === 'BTC');

      expect(position?.takeProfitOrders).toStrictEqual([
        {
          orderId: '701',
          direction: 'take_profit',
          orderType: 'take_profit_limit',
          triggerPrice: '60000',
          size: '0.04',
          isPartial: true,
          reduceOnly: true,
        },
      ]);
      // A lone trigger is the position's take profit whether or not it is
      // position-bound, so the scalar summary field reports its price.
      expect(position?.takeProfitPrice).toBe('60000');
      expect(position?.takeProfitCount).toBe(1);
    });

    it('leaves the summary price unset when two partial take profits share the position', async () => {
      const partialTakeProfit = (oid: number, triggerPx: string) => ({
        coin: 'BTC',
        side: 'A',
        limitPx: triggerPx,
        sz: '0.04',
        origSz: '0.04',
        oid,
        timestamp: 1_700_000_000_000,
        triggerCondition: `Price above ${triggerPx}`,
        isTrigger: true,
        triggerPx,
        children: [],
        isPositionTpsl: false,
        reduceOnly: true,
        orderType: 'Take Profit Limit',
      });

      mockClientService.getInfoClient.mockReturnValue(
        createMockInfoClient({
          clearinghouseState: vi.fn().mockResolvedValue({
            marginSummary: { totalMarginUsed: '500', accountValue: '10500' },
            crossMarginSummary: {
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
            .mockResolvedValue([
              partialTakeProfit(701, '60000'),
              partialTakeProfit(702, '62000'),
            ]),
        }) as unknown as ReturnType<typeof mockClientService.getInfoClient>,
      );

      const positions = await provider.getPositions({ skipCache: true });
      const position = positions.find((pos) => pos.symbol === 'BTC');

      // No single price describes two triggers; the count is what a client shows.
      expect(position?.takeProfitCount).toBe(2);
      expect(position?.takeProfitPrice).toBeUndefined();
    });
  });

  describe('replacePositionTPSLLeg', () => {
    type Leg = 'tp' | 'sl';
    const TP_OID = 701;
    const SL_OID = 702;
    const oidFor = (leg: Leg): number => (leg === 'tp' ? TP_OID : SL_OID);
    const siblingOf = (leg: Leg): Leg => (leg === 'tp' ? 'sl' : 'tp');
    const triggerFor = (leg: Leg): string => (leg === 'tp' ? '60000' : '45000');
    const limitFor = (leg: Leg): string => (leg === 'tp' ? '59900' : '44900');

    // Position-bound trigger as the exchange lists it (whole position, size 0)
    const rawPositionTrigger = (leg: Leg) => ({
      coin: 'BTC',
      side: 'A',
      limitPx: triggerFor(leg),
      sz: '0.0',
      origSz: '0.0',
      oid: oidFor(leg),
      timestamp: 1_700_000_000_000,
      triggerCondition: `Price ${leg === 'tp' ? 'above' : 'below'} ${triggerFor(leg)}`,
      isTrigger: true,
      triggerPx: triggerFor(leg),
      children: [],
      isPositionTpsl: true,
      reduceOnly: true,
      orderType: leg === 'tp' ? 'Take Profit Market' : 'Stop Market',
    });

    const setOpenOrders = (orders: unknown[]): void => {
      (
        mockClientService.getInfoClient().frontendOpenOrders as Mock
      ).mockResolvedValue(orders);
    };
    beforeEach(() => {
      // Answer every cancel in a batch, so multi-order cancels complete.
      (mockClientService.getExchangeClient().cancel as Mock).mockImplementation(
        (request: { cancels: unknown[] }) =>
          Promise.resolve({
            status: 'ok',
            response: {
              data: { statuses: request.cancels.map(() => 'success') },
            },
          }),
      );
    });

    const cancelledOrderIds = (): number[] =>
      vi
        .mocked(mockClientService.getExchangeClient().cancel)
        .mock.calls.flatMap(([request]) =>
          request.cancels.map((cancel) => Number(cancel.o)),
        );

    const presences = [
      'both legs',
      'only this leg',
      'only the sibling',
    ] as const;
    const cases = (['tp', 'sl'] as const).flatMap((leg) =>
      presences.flatMap((presence) =>
        (['market', 'limit'] as const).map(
          (execution) => [leg, presence, execution] as const,
        ),
      ),
    );

    it.each(cases)(
      'replaces the %s leg with %s present as a position-bound %s trigger',
      async (leg, presence, execution) => {
        const sibling = siblingOf(leg);
        setOpenOrders([
          ...(presence === 'only the sibling' ? [] : [rawPositionTrigger(leg)]),
          ...(presence === 'only this leg'
            ? []
            : [rawPositionTrigger(sibling)]),
        ]);

        const result = await provider.replacePositionTPSLLeg({
          symbol: 'BTC',
          leg,
          triggerPrice: leg === 'tp' ? '61000' : '44000',
          ...(execution === 'limit' && { limitPrice: limitFor(leg) }),
        });

        expect(result.success).toBe(true);
        // Only this leg's own order is cancelled; the sibling is never touched.
        expect(cancelledOrderIds()).toStrictEqual(
          presence === 'only the sibling' ? [] : [oidFor(leg)],
        );
        expect(cancelledOrderIds()).not.toContain(oidFor(sibling));

        const placements = (mockClientService.getExchangeClient().order as Mock)
          .mock.calls;
        expect(placements).toHaveLength(1);
        const [request] = placements[0];
        expect(request.grouping).toBe('positionTpsl');
        expect(request.orders).toHaveLength(1);
        const [placed] = request.orders;
        const trigger = leg === 'tp' ? '61000' : '44000';
        expect(placed).toMatchObject({
          a: 0,
          b: false,
          s: '0',
          r: true,
          // A market leg is capped 10% below its trigger: the long closes by selling.
          p:
            execution === 'limit'
              ? limitFor(leg)
              : { tp: '54900', sl: '39600' }[leg],
          t: {
            trigger: {
              isMarket: execution === 'market',
              triggerPx: trigger,
              tpsl: leg,
            },
          },
        });
      },
    );

    it.each([
      ['long', '0.1', 'sl', '44000', undefined, '39600'],
      ['long', '0.1', 'tp', '61000', 300, '59170'],
      ['short', '-0.1', 'sl', '61000', 300, '62830'],
      ['short', '-0.1', 'tp', '44000', undefined, '48400'],
    ] as const)(
      'caps a %s %s-size market %s leg at its trigger %s with slippage %s',
      async (_side, szi, leg, triggerPrice, maxSlippageBps, cappedPrice) => {
        const info = mockClientService.getInfoClient();
        const { assetPositions } =
          await createMockInfoClient().clearinghouseState();
        (info.clearinghouseState as Mock).mockResolvedValue({
          ...(await createMockInfoClient().clearinghouseState()),
          assetPositions: assetPositions.map(
            (entry: { position: { coin: string } }) =>
              entry.position.coin === 'BTC'
                ? { ...entry, position: { ...entry.position, szi } }
                : entry,
          ),
        });
        setOpenOrders([rawPositionTrigger(leg)]);

        const result = await provider.replacePositionTPSLLeg({
          symbol: 'BTC',
          leg,
          triggerPrice,
          ...(maxSlippageBps !== undefined && { maxSlippageBps }),
        });

        expect(result.success).toBe(true);
        const [request] = (mockClientService.getExchangeClient().order as Mock)
          .mock.calls[0];
        expect(request.orders[0]).toMatchObject({
          b: szi.startsWith('-'),
          p: cappedPrice,
          t: {
            trigger: { isMarket: true, triggerPx: triggerPrice, tpsl: leg },
          },
        });
      },
    );

    it.each([
      [undefined, '39600'],
      [300, '42680'],
    ] as const)(
      'caps a whole-position market stop loss below its trigger with slippage %s',
      async (maxSlippageBps, cappedPrice) => {
        setOpenOrders([]);

        const result = await provider.updatePositionTPSL({
          symbol: 'BTC',
          takeProfitPrice: '61000',
          stopLossPrice: '44000',
          ...(maxSlippageBps !== undefined && { maxSlippageBps }),
        });

        expect(result.success).toBe(true);
        const [request] = (mockClientService.getExchangeClient().order as Mock)
          .mock.calls[0];
        const stopLoss = request.orders.find(
          (order: { t: { trigger: { tpsl: string } } }) =>
            order.t.trigger.tpsl === 'sl',
        );
        // The long closes by selling, so the cap sits below the trigger.
        expect(stopLoss).toMatchObject({
          p: cappedPrice,
          t: { trigger: { isMarket: true, triggerPx: '44000', tpsl: 'sl' } },
        });
      },
    );

    it.each([
      ['long', '0.1', '1.2345', 3, '1.2342', 1.23412965],
      ['short', '-0.1', '1.2345', 3, '1.2348', 1.23487035],
      [
        'short at a power of ten',
        '-0.1',
        '9.9999',
        0.1000010000099,
        '9.9999',
        10,
      ],
    ] as const)(
      'keeps a %s whole-position market stop on the permitted side of its cap',
      async (_side, szi, triggerPrice, maxSlippageBps, price, cap) => {
        const info = mockClientService.getInfoClient();
        const normalInfo = createMockInfoClient();
        const withPriceGrid = ({
          universe,
        }: {
          universe: {
            name: string;
            szDecimals: number;
            maxLeverage: number;
          }[];
        }) => ({
          universe: universe.map((asset) =>
            asset.name === 'BTC' ? { ...asset, szDecimals: 2 } : asset,
          ),
        });
        (info.meta as Mock).mockResolvedValue(
          withPriceGrid(await normalInfo.meta()),
        );
        const [metadata, assetContexts] = await normalInfo.metaAndAssetCtxs();
        (info.metaAndAssetCtxs as Mock).mockResolvedValue([
          withPriceGrid(metadata),
          assetContexts,
        ]);
        const state = await normalInfo.clearinghouseState();
        (info.clearinghouseState as Mock).mockResolvedValue({
          ...state,
          assetPositions: state.assetPositions.map(
            (entry: { position: { coin: string } }) =>
              entry.position.coin === 'BTC'
                ? { ...entry, position: { ...entry.position, szi } }
                : entry,
          ),
        });
        setOpenOrders([]);

        const result = await provider.updatePositionTPSL({
          symbol: 'BTC',
          stopLossPrice: triggerPrice,
          maxSlippageBps,
        });

        expect(result.success).toBe(true);
        const [request] = (mockClientService.getExchangeClient().order as Mock)
          .mock.calls[0];
        const [stopLoss] = request.orders;
        expect(stopLoss).toMatchObject({
          p: price,
          b: szi.startsWith('-'),
          t: {
            trigger: { isMarket: true, triggerPx: triggerPrice, tpsl: 'sl' },
          },
        });
        if (stopLoss.b) {
          expect(Number(stopLoss.p)).toBeLessThanOrEqual(cap);
        } else {
          expect(Number(stopLoss.p)).toBeGreaterThanOrEqual(cap);
        }
      },
    );

    it('replaces only this side from the warm order cache', async () => {
      const cachedTrigger = (leg: Leg): Order => ({
        orderId: String(oidFor(leg)),
        symbol: 'BTC',
        side: 'sell',
        orderType: 'market',
        size: '0',
        originalSize: '0',
        price: triggerFor(leg),
        filledSize: '0',
        remainingSize: '0',
        status: 'open',
        timestamp: 1_700_000_000_000,
        detailedOrderType: leg === 'tp' ? 'Take Profit Market' : 'Stop Market',
        isTrigger: true,
        reduceOnly: true,
        isPositionTpsl: true,
        triggerPrice: triggerFor(leg),
        triggerOrderType: leg === 'tp' ? 'take_profit_market' : 'stop_market',
      });
      mockSubscriptionService.getOrdersCacheIfInitialized.mockReturnValue([
        cachedTrigger('tp'),
        cachedTrigger('sl'),
      ]);

      const result = await provider.replacePositionTPSLLeg({
        symbol: 'BTC',
        leg: 'sl',
        triggerPrice: '44000',
      });

      expect(result.success).toBe(true);
      expect(
        mockClientService.getInfoClient().frontendOpenOrders,
      ).not.toHaveBeenCalled();
      expect(cancelledOrderIds()).toStrictEqual([SL_OID]);
    });

    it('also cancels a standalone trigger on the same side, but no other order child', async () => {
      const standaloneTakeProfit = {
        ...rawPositionTrigger('tp'),
        oid: 801,
        sz: '0.04',
        origSz: '0.04',
        isPositionTpsl: false,
      };
      const pendingOrderChild = {
        ...rawPositionTrigger('tp'),
        oid: 902,
        sz: '0.05',
        origSz: '0.05',
        isPositionTpsl: false,
      };
      setOpenOrders([
        rawPositionTrigger('tp'),
        rawPositionTrigger('sl'),
        standaloneTakeProfit,
        {
          coin: 'BTC',
          side: 'B',
          limitPx: '40000',
          sz: '0.05',
          origSz: '0.05',
          oid: 903,
          timestamp: 1_700_000_000_000,
          triggerCondition: 'N/A',
          isTrigger: false,
          triggerPx: '',
          children: [pendingOrderChild],
          isPositionTpsl: false,
          reduceOnly: false,
          orderType: 'Limit',
        },
        pendingOrderChild,
      ]);

      const result = await provider.replacePositionTPSLLeg({
        symbol: 'BTC',
        leg: 'tp',
        triggerPrice: '61000',
      });

      expect(result.success).toBe(true);
      expect(cancelledOrderIds()).toStrictEqual([TP_OID, 801]);
    });

    it.each([
      ['cancel', 'multi-sig', []],
      ['replacement', 'multi-sig', ['cancel']],
      ['restoration', 'multi-sig', ['cancel', 'replacement']],
      ['cancel', 'unavailable', []],
      ['cancel', 'denied during the position read', []],
      ['replacement', 'denied during the position read', ['cancel']],
    ] as const)(
      'does not sign or dispatch a TP/SL %s when support is %s',
      async (blockedWrite, support, allowed) => {
        vi.useFakeTimers({ toFake: ['Date'] });
        try {
          setOpenOrders([rawPositionTrigger('tp')]);
          const info = mockClientService.getInfoClient();
          const readSupport = vi.fn().mockResolvedValue(null);
          info.userToMultiSigSigners = readSupport;
          const holdPositionRead =
            support === 'denied during the position read';
          const readingPosition = createDeferred<void>();
          const releasePosition = createDeferred<void>();
          const positionState =
            await createMockInfoClient().clearinghouseState();
          const exchange = mockClientService.getExchangeClient();
          const sign = vi.fn();
          const dispatch = vi.fn();

          const denySupport = (): void => {
            vi.advanceTimersByTime(HYPERLIQUID_ACCOUNT_SUPPORT_RECHECK_MS);
            readSupport.mockResolvedValue({
              authorizedUsers: ['0x1234567890123456789012345678901234567890'],
              threshold: 2,
            });
          };

          mockClientService.getExchangeClient.mockImplementation(
            (beforeDispatch, hooks) => {
              const write = async (stage: string): Promise<void> => {
                if (stage === blockedWrite) {
                  if (holdPositionRead) {
                    vi.mocked(info.clearinghouseState).mockImplementationOnce(
                      async () => {
                        readingPosition.resolve();
                        await releasePosition.promise;
                        return positionState;
                      },
                    );
                  } else if (support === 'unavailable') {
                    vi.advanceTimersByTime(
                      HYPERLIQUID_ACCOUNT_SUPPORT_RECHECK_MS,
                    );
                    readSupport.mockRejectedValue(
                      new Error('Support read unavailable'),
                    );
                  } else {
                    denySupport();
                  }
                }
                await hooks?.beforeSign?.();
                sign(stage);
                await beforeDispatch?.();
                dispatch(stage);
              };
              const overrides = {
                cancel: async () => {
                  await write('cancel');
                  return {
                    status: 'ok',
                    response: {
                      type: 'cancel',
                      data: { statuses: ['success'] },
                    },
                  };
                },
                order: async ({ orders }) => {
                  const orderType = orders[0].t;
                  if (!('trigger' in orderType)) {
                    throw new Error('Expected a position trigger order');
                  }
                  const stage =
                    orderType.trigger.triggerPx === '61000'
                      ? 'replacement'
                      : 'restoration';
                  await write(stage);
                  if (stage === 'replacement') {
                    throw Object.assign(new Error('Rejected take profit'), {
                      response: {
                        status: 'ok',
                        response: {
                          type: 'order',
                          data: {
                            statuses: [{ error: 'Rejected take profit' }],
                          },
                        },
                      },
                    });
                  }
                  return {
                    status: 'ok',
                    response: {
                      type: 'order',
                      data: { statuses: [{ resting: { oid: 703 } }] },
                    },
                  };
                },
              } satisfies Pick<typeof exchange, 'cancel' | 'order'>;
              return Object.assign({}, exchange, overrides);
            },
          );

          const operation = provider.replacePositionTPSLLeg({
            symbol: 'BTC',
            leg: 'tp',
            triggerPrice: '61000',
            ...(holdPositionRead && {
              expectedPosition: { size: '0.1', entryPrice: '50000' },
            }),
          });

          if (holdPositionRead) {
            try {
              const reachedRead = await Promise.race([
                readingPosition.promise.then(() => true),
                operation.then(() => false),
              ]);
              expect(reachedRead).toBe(true);
              denySupport();
              expect(await provider.getAccountSupport()).toStrictEqual({
                isSupported: false,
                reason: 'multi_sig_account',
              });
            } finally {
              releasePosition.resolve();
              await operation;
            }
          }
          const result = await operation;
          expect(result.success).toBe(false);
          expect(dispatch.mock.calls.flat()).toStrictEqual(allowed);
          expect(sign.mock.calls.flat()).toStrictEqual(allowed);
        } finally {
          vi.useRealTimers();
        }
      },
    );

    it.each([
      ['restore signer probe recovers', 'sign', 'recovers', false],
      ['restore transport probe recovers', 'dispatch', 'recovers', false],
      ['restore probe stays unavailable', 'sign', 'unavailable', false],
      ['venue denial arrives during restore probe', 'sign', 'denied', false],
      ['wallet changes during restore probe', 'sign', 'wallet', false],
      ['network changes during restore probe', 'sign', 'network', false],
      ['venue denial wins over positive retry', 'sign', 'denied', true],
      ['wallet changes during positive retry', 'sign', 'wallet', true],
      ['network changes during positive retry', 'sign', 'network', true],
    ] as const)(
      'guards restore after TP/SL cancellation when %s',
      async (_label, heldRestorePhase, outcome, holdOnRetry) => {
        setOpenOrders([rawPositionTrigger('tp')]);
        const exchange = mockClientService.getExchangeClient();
        const info = mockClientService.getInfoClient();
        const replacementRead = createDeferred<void>();
        const releaseReplacementRead = createDeferred<void>();
        const restorationRead = createDeferred<void>();
        const releaseRestorationRead = createDeferred<void>();
        const attempted: string[] = [];
        const signed: string[] = [];
        const dispatched: string[] = [];
        const requestedCancels: (string | number)[] = [];
        const requestedRestores: {
          reduceOnly: boolean;
          trigger: string | number;
        }[] = [];
        let stage = 'setup';
        let phase = 'setup';
        let restoreReads = 0;
        let cancelAcknowledged = false;
        let recordDenial: (() => void) | undefined;

        info.userToMultiSigSigners = vi.fn(async () => {
          if (stage === 'replacement') {
            if (!cancelAcknowledged || phase !== 'dispatch') {
              throw new Error('Unexpected replacement support read');
            }
            replacementRead.resolve();
            await releaseReplacementRead.promise;
            throw new Error('replacement support temporarily unavailable');
          }
          if (stage === 'restoration') {
            restoreReads += 1;
            const firstProbe = heldRestorePhase === 'sign' ? 1 : 2;
            if (holdOnRetry && restoreReads === firstProbe) {
              throw new Error('restoration support temporarily unavailable');
            }
            if (restoreReads === firstProbe + Number(holdOnRetry)) {
              expect(phase).toBe(heldRestorePhase);
              restorationRead.resolve();
              await releaseRestorationRead.promise;
              if (holdOnRetry) {
                return null;
              }
              throw new Error('restoration support temporarily unavailable');
            }
            if (outcome === 'unavailable') {
              throw new Error('restoration support remains unavailable');
            }
          }
          return null;
        });

        mockClientService.getExchangeClient.mockImplementation(
          (beforeDispatch, hooks) => {
            const write = async (kind: string): Promise<void> => {
              stage = kind;
              attempted.push(stage);
              phase = 'sign';
              await hooks?.beforeSign?.();
              signed.push(stage);
              phase = 'dispatch';
              await beforeDispatch?.();
              dispatched.push(stage);
            };
            const overrides = {
              cancel: async ({ cancels }) => {
                requestedCancels.push(...cancels.map(({ o }) => o));
                await write('cancel');
                recordDenial = () =>
                  hooks?.onExchangeResult?.({
                    error: new Error('ApiRequestError: Multi-sig required'),
                  });
                cancelAcknowledged = true;
                setOpenOrders([]);
                return {
                  status: 'ok',
                  response: {
                    type: 'cancel',
                    data: { statuses: ['success'] },
                  },
                };
              },
              order: async ({ orders }) => {
                const order = orders[0];
                if (!('trigger' in order.t)) {
                  throw new Error('Expected a TP/SL trigger');
                }
                const trigger = order.t.trigger.triggerPx;
                if (trigger === '61000') {
                  await write('replacement');
                  throw new Error('Replacement must never reach transport');
                }
                requestedRestores.push({ reduceOnly: order.r, trigger });
                await write('restoration');
                return {
                  status: 'ok',
                  response: {
                    type: 'order',
                    data: { statuses: [{ resting: { oid: 703 } }] },
                  },
                };
              },
            } satisfies Pick<typeof exchange, 'cancel' | 'order'>;
            return Object.assign({}, exchange, overrides);
          },
        );

        const operation = provider.replacePositionTPSLLeg({
          symbol: 'BTC',
          leg: 'tp',
          triggerPrice: '61000',
          expectedPosition: { size: '0.1', entryPrice: '50000' },
        });
        try {
          expect(
            await Promise.race([
              replacementRead.promise.then(() => 'replacement-read'),
              operation.then(() => 'finished'),
            ]),
          ).toBe('replacement-read');
          expect(cancelAcknowledged).toBe(true);
          expect(signed).toStrictEqual(['cancel', 'replacement']);
          expect(dispatched).toStrictEqual(['cancel']);

          releaseReplacementRead.resolve();
          expect(
            await Promise.race([
              restorationRead.promise.then(() => 'restore-read'),
              operation.then(() => 'finished'),
            ]),
          ).toBe('restore-read');
          if (outcome === 'denied') {
            recordDenial?.();
            expect(await provider.getAccountSupport()).toStrictEqual({
              isSupported: false,
              reason: 'multi_sig_account',
            });
          } else if (outcome === 'wallet') {
            mockWalletService.getUserAddressWithDefault.mockResolvedValue(
              '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd',
            );
          } else if (outcome === 'network') {
            mockClientService.isTestnetMode.mockReturnValue(true);
          }
        } finally {
          releaseReplacementRead.resolve();
          releaseRestorationRead.resolve();
        }

        const result = await operation;
        expect(requestedCancels).toStrictEqual([TP_OID]);
        expect(requestedRestores).toStrictEqual([
          { reduceOnly: true, trigger: '60000' },
        ]);
        expect(attempted).toStrictEqual([
          'cancel',
          'replacement',
          'restoration',
        ]);
        expect(result.success).toBe(false);
        if (outcome === 'recovers') {
          expect(restoreReads).toBe(3);
          expect(dispatched).toStrictEqual(['cancel', 'restoration']);
          expect(signed).toStrictEqual([
            'cancel',
            'replacement',
            'restoration',
          ]);
          expect(result.childOrderIds).toStrictEqual(['703']);
          expect(result.error).toBe(PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE);
        } else {
          expect(restoreReads).toBe(
            holdOnRetry || outcome === 'unavailable' ? 2 : 1,
          );
          expect(dispatched).toStrictEqual(['cancel']);
          expect(signed).toStrictEqual(['cancel', 'replacement']);
          if (outcome === 'unavailable' || outcome === 'denied') {
            expect(result.error).toBe(PERPS_ERROR_CODES.TPSL_PROTECTION_LOST);
          } else {
            expect(result.error).toBe(
              PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE,
            );
          }
        }
      },
    );

    it('restores only its own leg when the new leg is rejected', async () => {
      setOpenOrders([rawPositionTrigger('tp'), rawPositionTrigger('sl')]);
      const order = mockClientService.getExchangeClient().order as Mock;
      order
        .mockResolvedValueOnce({
          status: 'ok',
          response: {
            type: 'order',
            data: { statuses: [{ error: 'Rejected take profit' }] },
          },
        })
        .mockResolvedValueOnce({
          status: 'ok',
          response: {
            type: 'order',
            data: { statuses: [{ resting: { oid: 703 } }] },
          },
        });

      const result = await provider.replacePositionTPSLLeg({
        symbol: 'BTC',
        leg: 'tp',
        triggerPrice: '61000',
      });

      expect(result.success).toBe(false);
      expect(cancelledOrderIds()).toStrictEqual([TP_OID]);
      expect(order).toHaveBeenCalledTimes(2);
      const [restoreRequest] = order.mock.calls[1];
      expect(restoreRequest).toMatchObject({
        grouping: 'positionTpsl',
        orders: [{ t: { trigger: { triggerPx: '60000', tpsl: 'tp' } } }],
      });
      expect(restoreRequest.orders).toHaveLength(1);
    });

    it.each([
      ['an empty trigger price', { triggerPrice: '' }],
      ['a zero trigger price', { triggerPrice: '0' }],
    ])(
      'refuses %s instead of clearing the leg',
      async (_label, { triggerPrice }) => {
        setOpenOrders([rawPositionTrigger('tp'), rawPositionTrigger('sl')]);

        const result = await provider.replacePositionTPSLLeg({
          symbol: 'BTC',
          leg: 'tp',
          triggerPrice,
        });

        expect(result).toStrictEqual({
          success: false,
          error: PERPS_ERROR_CODES.ORDER_TRIGGER_PRICE_POSITIVE,
        });
        expect(
          mockClientService.getExchangeClient().cancel,
        ).not.toHaveBeenCalled();
        expect(
          mockClientService.getExchangeClient().order,
        ).not.toHaveBeenCalled();
      },
    );

    it('refuses a non-positive limit price before touching the venue', async () => {
      const result = await provider.replacePositionTPSLLeg({
        symbol: 'BTC',
        leg: 'sl',
        triggerPrice: '44000',
        limitPrice: '-1',
      });

      expect(result).toStrictEqual({
        success: false,
        error: PERPS_ERROR_CODES.ORDER_PRICE_POSITIVE,
      });
      expect(
        mockClientService.getExchangeClient().cancel,
      ).not.toHaveBeenCalled();
    });

    it('refuses a limit price below the price tick before the cancel', async () => {
      setOpenOrders([rawPositionTrigger('tp'), rawPositionTrigger('sl')]);

      const result = await provider.replacePositionTPSLLeg({
        symbol: 'BTC',
        leg: 'sl',
        triggerPrice: '44000',
        limitPrice: '0.0000001',
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe(PERPS_ERROR_CODES.ORDER_PRICE_POSITIVE);
      expect(
        mockClientService.getExchangeClient().cancel,
      ).not.toHaveBeenCalled();
    });

    it('refuses an unknown leg', async () => {
      const result = await provider.replacePositionTPSLLeg({
        symbol: 'BTC',
        // @ts-expect-error: runtime callers can send a leg outside the type
        leg: 'both',
        triggerPrice: '61000',
      });

      expect(result.success).toBe(false);
      expect(
        mockClientService.getExchangeClient().cancel,
      ).not.toHaveBeenCalled();
    });

    it.each([NaN, Infinity, -Infinity, -1, 10_000])(
      'keeps existing protection when the whole-position slippage cap is %s',
      async (maxSlippageBps) => {
        setOpenOrders([rawPositionTrigger('tp'), rawPositionTrigger('sl')]);

        await expect(
          provider.updatePositionTPSL({
            symbol: 'BTC',
            stopLossPrice: '44000',
            maxSlippageBps,
          }),
        ).resolves.toMatchObject({ success: false });

        expect(
          mockClientService.getExchangeClient().cancel,
        ).not.toHaveBeenCalled();
        expect(
          mockClientService.getExchangeClient().order,
        ).not.toHaveBeenCalled();
      },
    );

    it('ignores an unused slippage cap on a limit leg replacement', async () => {
      setOpenOrders([rawPositionTrigger('tp'), rawPositionTrigger('sl')]);

      const result = await provider.replacePositionTPSLLeg({
        symbol: 'BTC',
        leg: 'sl',
        triggerPrice: '44000',
        limitPrice: '43000',
        maxSlippageBps: NaN,
      });

      expect(result.success).toBe(true);
      expect(cancelledOrderIds()).toStrictEqual([SL_OID]);
      expect(mockClientService.getExchangeClient().order).toHaveBeenCalledWith(
        expect.objectContaining({
          orders: [
            expect.objectContaining({
              p: '43000',
              t: {
                trigger: { isMarket: false, triggerPx: '44000', tpsl: 'sl' },
              },
            }),
          ],
        }),
      );
    });

    it('removes both legs when the unused slippage cap is invalid', async () => {
      setOpenOrders([rawPositionTrigger('tp'), rawPositionTrigger('sl')]);

      const result = await provider.updatePositionTPSL({
        symbol: 'BTC',
        maxSlippageBps: -1,
      });

      expect(result.success).toBe(true);
      expect(cancelledOrderIds()).toStrictEqual([TP_OID, SL_OID]);
      expect(
        mockClientService.getExchangeClient().order,
      ).not.toHaveBeenCalled();
    });

    it('keeps updatePositionTPSL sweeping both legs', async () => {
      setOpenOrders([rawPositionTrigger('tp'), rawPositionTrigger('sl')]);

      const result = await provider.updatePositionTPSL({
        symbol: 'BTC',
        takeProfitPrice: '61000',
      });

      expect(result.success).toBe(true);
      expect(cancelledOrderIds()).toStrictEqual([TP_OID, SL_OID]);
      const [request] = (mockClientService.getExchangeClient().order as Mock)
        .mock.calls[0];
      expect(request.orders).toHaveLength(1);
      expect(request.orders[0].t.trigger.isMarket).toBe(false);
    });

    it('attributes a thrown leg-replace failure to replacePositionTPSLLeg in the error log', async () => {
      setOpenOrders([rawPositionTrigger('tp'), rawPositionTrigger('sl')]);
      (
        mockClientService.getInfoClient().frontendOpenOrders as Mock
      ).mockRejectedValue(new Error('orders offline'));

      const result = await provider.replacePositionTPSLLeg({
        symbol: 'BTC',
        leg: 'tp',
        triggerPrice: '61000',
      });

      expect(result.success).toBe(false);
      expect(mockPlatformDependencies.logger.error).toHaveBeenCalledWith(
        expect.objectContaining({
          cause: expect.objectContaining({ message: 'orders offline' }),
        }),
        expect.objectContaining({
          context: expect.objectContaining({
            data: expect.objectContaining({ method: 'replacePositionTPSLLeg' }),
          }),
        }),
      );
    });

    it('attributes a thrown whole-position failure to updatePositionTPSL in the error log', async () => {
      setOpenOrders([rawPositionTrigger('tp'), rawPositionTrigger('sl')]);
      (
        mockClientService.getInfoClient().frontendOpenOrders as Mock
      ).mockRejectedValue(new Error('orders offline'));

      const result = await provider.updatePositionTPSL({
        symbol: 'BTC',
        takeProfitPrice: '61000',
      });

      expect(result.success).toBe(false);
      expect(mockPlatformDependencies.logger.error).toHaveBeenCalledWith(
        expect.objectContaining({
          cause: expect.objectContaining({ message: 'orders offline' }),
        }),
        expect.objectContaining({
          context: expect.objectContaining({
            data: expect.objectContaining({ method: 'updatePositionTPSL' }),
          }),
        }),
      );
    });
  });

  describe('updatePositionTPSL with partial sizes', () => {
    const position = {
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
    };

    it.each([undefined, 'independent'] as const)(
      'places partial TP/SL as standalone reduce-only triggers linkage=%s',
      async (partialPairLinkage) => {
        const result = await provider.updatePositionTPSL({
          symbol: 'BTC',
          partialPairLinkage,
          takeProfitPrice: '60000',
          takeProfitSize: '0.04',
          stopLossPrice: '45000',
          stopLossSize: '0.06',
          position,
        });

        expect(result.success).toBe(true);
        const request = (mockClientService.getExchangeClient().order as Mock)
          .mock.calls[0][0];
        // A quantity cannot be expressed under positionTpsl grouping
        expect(request.grouping).toBe('na');
        expect(request.orders).toHaveLength(2);
        expect(request.orders[0].s).toBe('0.04');
        expect(request.orders[0].r).toBe(true);
        expect(request.orders[1].s).toBe('0.06');
        expect(request.orders[1].p).toBe(request.orders[1].t.trigger.triggerPx);
        expect(request.orders[1].r).toBe(true);
      },
    );

    it('rejects an explicit native OCO linkage before trading setup', async () => {
      const result = await provider.updatePositionTPSL({
        symbol: 'BTC',
        takeProfitPrice: '60000',
        stopLossPrice: '45000',
        takeProfitSize: '0.04',
        stopLossSize: '0.04',
        partialPairLinkage: 'equal-quantity-oco',
      });
      expect(result.success).toBe(false);
      expect(
        mockClientService.getExchangeClient().order,
      ).not.toHaveBeenCalled();
    });

    it('keeps whole-position TP/SL on positionTpsl grouping with size 0', async () => {
      const result = await provider.updatePositionTPSL({
        symbol: 'BTC',
        takeProfitPrice: '60000',
        stopLossPrice: '45000',
        position,
      });

      expect(result.success).toBe(true);
      const request = (mockClientService.getExchangeClient().order as Mock).mock
        .calls[0][0];
      expect(request.grouping).toBe('positionTpsl');
      expect(request.orders[0].s).toBe('0');
      expect(request.orders[1].s).toBe('0');
    });

    it('mixes a partial take profit with a whole-position stop loss', async () => {
      await provider.updatePositionTPSL({
        symbol: 'BTC',
        takeProfitPrice: '60000',
        takeProfitSize: '0.04',
        stopLossPrice: '45000',
        position,
      });

      const request = (mockClientService.getExchangeClient().order as Mock).mock
        .calls[0][0];
      expect(request.grouping).toBe('na');
      expect(request.orders[0].s).toBe('0.04');
      // The stop loss without an explicit size covers the full position size
      expect(request.orders[1].s).toBe('0.1');
    });

    // TAT-3252: a partial TP/SL is a reduce-only trigger, so its size may never
    // exceed the position it protects, and the position it is measured against
    // must be the live one rather than the caller's throttled snapshot.
    // Otherwise HyperLiquid rejects the order with "Order 0: Reduce only order
    // would increase position".
    describe('reduce-only safety', () => {
      it('floors a partial size onto the size grid instead of rounding it up', async () => {
        // BTC is szDecimals 3 here, so 0.1155 rounds half-up to '0.116' —
        // more than the 0.1155 the caller asked to cover.
        mockSubscriptionService.getCachedPositionsForDex.mockReturnValue([
          { ...position, size: '0.1155' },
        ]);
        await provider.updatePositionTPSL({
          symbol: 'BTC',
          takeProfitPrice: '60000',
          takeProfitSize: '0.1155',
          position: { ...position, size: '0.1155' },
        });

        const request = (mockClientService.getExchangeClient().order as Mock)
          .mock.calls[0][0];
        expect(request.orders[0].r).toBe(true);
        expect(parseFloat(request.orders[0].s)).toBeLessThanOrEqual(0.1155);
        expect(request.orders[0].s).toBe('0.115');
      });

      it('floors a whole-position TP/SL size onto the size grid', async () => {
        // Position-bound TP/SL sends size '0', so the formatted whole-position
        // size is only reachable alongside a partial trigger.
        mockSubscriptionService.getCachedPositionsForDex.mockReturnValue([
          { ...position, size: '0.1155' },
        ]);
        await provider.updatePositionTPSL({
          symbol: 'BTC',
          takeProfitPrice: '60000',
          takeProfitSize: '0.01',
          stopLossPrice: '45000',
          position: { ...position, size: '0.1155' },
        });

        const request = (mockClientService.getExchangeClient().order as Mock)
          .mock.calls[0][0];
        // The stop loss carries no size of its own, so it covers the position.
        expect(parseFloat(request.orders[1].s)).toBeLessThanOrEqual(0.1155);
        expect(request.orders[1].s).toBe('0.115');
      });

      it('re-reads the live position when the caller snapshot is stale', async () => {
        // The snapshot says 0.1 but a concurrent fill left only 0.04 open. A
        // whole-position stop loss must cover the live size, not the snapshot.
        mockSubscriptionService.isPositionsCacheInitialized.mockReturnValue(
          true,
        );
        mockSubscriptionService.getCachedPositionsForDex = vi
          .fn()
          .mockReturnValue([{ ...position, size: '0.04' }]);
        const infoClient = mockClientService.getInfoClient();
        const clearinghouseState = infoClient.clearinghouseState as Mock;
        clearinghouseState.mockClear();

        await provider.updatePositionTPSL({
          symbol: 'BTC',
          takeProfitPrice: '60000',
          takeProfitSize: '0.04',
          stopLossPrice: '45000',
          position,
        });

        const request = (mockClientService.getExchangeClient().order as Mock)
          .mock.calls[0][0];
        // The stop loss carries no explicit size, so it covers the position —
        // the live 0.04, not the snapshot's 0.1.
        expect(request.orders[1].s).toBe('0.04');
        expect(clearinghouseState).not.toHaveBeenCalled();
      });

      it('re-reads the live position while the aggregate flag is still false', async () => {
        // isPositionsCacheInitialized() only flips once EVERY expected DEX has
        // published, so during a staggered start or reconnect it reads false
        // while this symbol's own slice is already live. Gating revalidation on
        // it suppressed the fresher answer and built the trigger from the stale
        // snapshot — the reduce-only rejection this revalidation exists to stop.
        mockSubscriptionService.isPositionsCacheInitialized.mockReturnValue(
          false,
        );
        mockSubscriptionService.getCachedPositionsForDex = vi
          .fn()
          .mockReturnValue([{ ...position, size: '0.04' }]);

        await provider.updatePositionTPSL({
          symbol: 'BTC',
          takeProfitPrice: '60000',
          takeProfitSize: '0.04',
          stopLossPrice: '45000',
          position,
        });

        const request = (mockClientService.getExchangeClient().order as Mock)
          .mock.calls[0][0];
        expect(request.orders[1].s).toBe('0.04');
      });

      it('takes the trigger side from the live position when the snapshot flipped', async () => {
        // The snapshot is long but the position is now short. A trigger built
        // from the stale side would sit on the wrong side of the position and
        // increase it rather than reduce it.
        mockSubscriptionService.isPositionsCacheInitialized.mockReturnValue(
          true,
        );
        mockSubscriptionService.getCachedPositionsForDex = vi
          .fn()
          .mockReturnValue([{ ...position, size: '-0.1' }]);

        await provider.updatePositionTPSL({
          symbol: 'BTC',
          takeProfitPrice: '40000',
          takeProfitSize: '0.04',
          position,
        });

        const request = (mockClientService.getExchangeClient().order as Mock)
          .mock.calls[0][0];
        // Closing a short buys, so the reduce-only trigger is a buy.
        expect(request.orders[0].b).toBe(true);
      });

      it('uses the target-DEX REST position when the WebSocket slice is unavailable', async () => {
        mockSubscriptionService.getCachedPositionsForDex.mockReturnValue(null);
        mockClientService.getInfoClient.mockReturnValue(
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

        await provider.updatePositionTPSL({
          symbol: 'BTC',
          takeProfitPrice: '60000',
          takeProfitSize: '0.04',
          stopLossPrice: '45000',
          position,
        });

        const request = (mockClientService.getExchangeClient().order as Mock)
          .mock.calls[0][0];
        expect(request.orders[1].s).toBe('0.04');
        expect(mockClientService.getInfoClient).toHaveBeenCalledWith({
          useHttp: true,
        });
      });

      it('revalidates a current empty DEX slice before reporting no position', async () => {
        mockSubscriptionService.getCachedPositionsForDex = vi
          .fn()
          .mockReturnValue([]);
        mockClientService.getInfoClient.mockReturnValue(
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

        const result = await provider.updatePositionTPSL({
          symbol: 'BTC',
          takeProfitPrice: '60000',
          takeProfitSize: '0.04',
          stopLossPrice: '45000',
          position,
        });

        expect(result.success).toBe(true);
        expect(mockClientService.getInfoClient).toHaveBeenCalledWith({
          useHttp: true,
        });
        const request = (mockClientService.getExchangeClient().order as Mock)
          .mock.calls[0][0];
        expect(request.orders[1].s).toBe('0.04');
      });

      it('revalidates when the current DEX slice contains only another market', async () => {
        mockSubscriptionService.getCachedPositionsForDex = vi
          .fn()
          .mockReturnValue([{ ...position, symbol: 'ETH' }]);
        mockClientService.getInfoClient.mockReturnValue(
          createMockInfoClient({
            clearinghouseState: vi.fn().mockResolvedValue({
              marginSummary: { totalMarginUsed: '200', accountValue: '10200' },
              withdrawable: '10000',
              assetPositions: [
                {
                  position: {
                    coin: 'BTC',
                    szi: '-0.04',
                    entryPx: '50000',
                    positionValue: '2000',
                    unrealizedPnl: '20',
                    marginUsed: '200',
                    leverage: { type: 'cross', value: 10 },
                    liquidationPx: '55000',
                  },
                  type: 'oneWay',
                },
              ],
            }),
          }),
        );

        const result = await provider.updatePositionTPSL({
          symbol: 'BTC',
          takeProfitPrice: '40000',
          takeProfitSize: '0.04',
          position,
        });

        expect(result.success).toBe(true);
        const request = (mockClientService.getExchangeClient().order as Mock)
          .mock.calls[0][0];
        expect(request.orders[0].b).toBe(true);
      });

      it('reports no position when target-DEX REST confirms the cache miss', async () => {
        mockSubscriptionService.getCachedPositionsForDex = vi
          .fn()
          .mockReturnValue([]);
        mockClientService.getInfoClient.mockReturnValue(
          createMockInfoClient({
            clearinghouseState: vi.fn().mockResolvedValue({
              marginSummary: { totalMarginUsed: '0', accountValue: '10000' },
              withdrawable: '10000',
              assetPositions: [],
            }),
          }),
        );

        const result = await provider.updatePositionTPSL({
          symbol: 'BTC',
          takeProfitPrice: '60000',
          position,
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
        expect(mockClientService.getInfoClient).toHaveBeenCalledWith({
          useHttp: true,
        });
        expect(
          mockClientService.getExchangeClient().order,
        ).not.toHaveBeenCalled();
      });

      it('stops revalidating once the slice publishes the filled position', async () => {
        // The post-fill window is transient: the first update runs before the
        // subscription publishes the new position and pays for one HTTP read,
        // and the next one must be served from the slice alone. Asserting the
        // second call makes no request is what keeps this fix from becoming
        // steady REST traffic on a hot path.
        mockSubscriptionService.getCachedPositionsForDex = vi
          .fn()
          .mockReturnValueOnce([])
          .mockReturnValue([{ ...position, size: '0.04' }]);
        const clearinghouseState = vi.fn().mockResolvedValue({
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
        });
        mockClientService.getInfoClient.mockReturnValue(
          createMockInfoClient({ clearinghouseState }),
        );

        const duringWindow = await provider.updatePositionTPSL({
          symbol: 'BTC',
          takeProfitPrice: '60000',
          position,
        });
        const revalidationCalls = clearinghouseState.mock.calls.length;

        const afterWindow = await provider.updatePositionTPSL({
          symbol: 'BTC',
          takeProfitPrice: '60000',
          position,
        });

        expect(duringWindow.success).toBe(true);
        expect(revalidationCalls).toBe(1);
        expect(afterWindow.success).toBe(true);
        expect(clearinghouseState).toHaveBeenCalledTimes(1);
      });

      it('reports provider unavailable instead of trusting a snapshot when REST fails', async () => {
        mockSubscriptionService.getCachedPositionsForDex.mockReturnValue([]);
        mockClientService.getInfoClient.mockReturnValue(
          createMockInfoClient({
            clearinghouseState: vi
              .fn()
              .mockRejectedValue(new Error('REST unavailable')),
          }),
        );

        const result = await provider.updatePositionTPSL({
          symbol: 'BTC',
          takeProfitPrice: '60000',
          takeProfitSize: '0.04',
          position,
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
    });

    it('cancels standalone partial triggers but never another order TP/SL child', async () => {
      const takeProfitChild = {
        coin: 'BTC',
        side: 'A',
        limitPx: '65000',
        sz: '0.05',
        origSz: '0.05',
        oid: 902,
        timestamp: 1_700_000_000_000,
        triggerCondition: 'Price above 65000',
        isTrigger: true,
        triggerPx: '65000',
        children: [],
        isPositionTpsl: false,
        reduceOnly: true,
        orderType: 'Take Profit Limit',
      };

      mockClientService.getInfoClient.mockReturnValue(
        createMockInfoClient({
          frontendOpenOrders: vi.fn().mockResolvedValue([
            {
              // Standalone partial TP previously placed for this position
              coin: 'BTC',
              side: 'A',
              limitPx: '60000',
              sz: '0.04',
              origSz: '0.04',
              oid: 901,
              timestamp: 1_700_000_000_000,
              triggerCondition: 'Price above 60000',
              isTrigger: true,
              triggerPx: '60000',
              children: [],
              isPositionTpsl: false,
              reduceOnly: true,
              orderType: 'Take Profit Limit',
            },
            {
              // Unrelated pending entry order with its own TP child
              coin: 'BTC',
              side: 'B',
              limitPx: '40000',
              sz: '0.05',
              origSz: '0.05',
              oid: 903,
              timestamp: 1_700_000_000_000,
              triggerCondition: 'N/A',
              isTrigger: false,
              triggerPx: '',
              children: [takeProfitChild],
              isPositionTpsl: false,
              reduceOnly: false,
              orderType: 'Limit',
            },
            takeProfitChild,
          ]),
        }) as unknown as ReturnType<typeof mockClientService.getInfoClient>,
      );

      await provider.updatePositionTPSL({
        symbol: 'BTC',
        takeProfitPrice: '61000',
        takeProfitSize: '0.04',
        position,
      });

      expect(mockClientService.getExchangeClient().cancel).toHaveBeenCalledWith(
        {
          cancels: [{ a: 0, o: 901 }],
        },
      );
    });

    it('uses the REST order payload for partial updates even with a warm cache', async () => {
      mockSubscriptionService.getOrdersCacheIfInitialized.mockReturnValue([]);
      const infoClient = createMockInfoClient();
      mockClientService.getInfoClient.mockReturnValue(
        infoClient as unknown as ReturnType<
          typeof mockClientService.getInfoClient
        >,
      );

      await provider.updatePositionTPSL({
        symbol: 'BTC',
        takeProfitPrice: '60000',
        takeProfitSize: '0.04',
        position,
      });

      // The cache cannot express the parent/child relationship a partial update
      // needs, so the REST payload is fetched even though the cache is warm.
      expect(infoClient.frontendOpenOrders).toHaveBeenCalled();
    });

    it('cancels standalone partial leftovers on a later whole-position update', async () => {
      // Warm cache showing a standalone (not position-bound) reduce-only
      // trigger left over from an earlier partial update.
      mockSubscriptionService.getOrdersCacheIfInitialized.mockReturnValue([
        {
          orderId: '901',
          symbol: 'BTC',
          side: 'sell',
          orderType: 'limit',
          size: '0.04',
          originalSize: '0.04',
          price: '60000',
          filledSize: '0',
          remainingSize: '0.04',
          status: 'open',
          timestamp: 1_700_000_000_000,
          detailedOrderType: 'Take Profit Limit',
          isTrigger: true,
          reduceOnly: true,
          isPositionTpsl: false,
          triggerPrice: '60000',
        },
      ]);
      const infoClient = createMockInfoClient({
        frontendOpenOrders: vi.fn().mockResolvedValue([
          {
            coin: 'BTC',
            side: 'A',
            limitPx: '60000',
            sz: '0.04',
            origSz: '0.04',
            oid: 901,
            timestamp: 1_700_000_000_000,
            triggerCondition: 'Price above 60000',
            isTrigger: true,
            triggerPx: '60000',
            children: [],
            isPositionTpsl: false,
            reduceOnly: true,
            orderType: 'Take Profit Limit',
          },
        ]),
      });
      mockClientService.getInfoClient.mockReturnValue(
        infoClient as unknown as ReturnType<
          typeof mockClientService.getInfoClient
        >,
      );

      const result = await provider.updatePositionTPSL({
        symbol: 'BTC',
        takeProfitPrice: '61000',
        stopLossPrice: '45000',
        position,
      });

      expect(result.success).toBe(true);
      // The leftover standalone trigger must not survive beside the new
      // whole-position TP/SL orders — it would fire independently.
      expect(mockClientService.getExchangeClient().cancel).toHaveBeenCalledWith(
        {
          cancels: [{ a: 0, o: 901 }],
        },
      );
    });

    it('returns a typed error when a partial size exceeds the position', async () => {
      mockValidateOrderParams.mockImplementation(
        actualValidation.validateOrderParams,
      );

      const result = await provider.updatePositionTPSL({
        symbol: 'BTC',
        takeProfitPrice: '60000',
        takeProfitSize: '0.5',
        position,
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe(PERPS_ERROR_CODES.ORDER_TPSL_SIZE_INVALID);
      expect(
        mockClientService.getExchangeClient().order,
      ).not.toHaveBeenCalled();
    });

    it('returns a typed error when a partial size rounds to zero', async () => {
      // 0.0004 is positive and below the position, so validation passes, but it
      // formats to '0' at szDecimals: 3 — which HyperLiquid reads as a
      // whole-position trigger, silently closing the entire position.
      mockValidateOrderParams.mockImplementation(
        actualValidation.validateOrderParams,
      );

      const result = await provider.updatePositionTPSL({
        symbol: 'BTC',
        takeProfitPrice: '60000',
        takeProfitSize: '0.0004',
        position,
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe(PERPS_ERROR_CODES.ORDER_TPSL_SIZE_INVALID);
      expect(
        mockClientService.getExchangeClient().order,
      ).not.toHaveBeenCalled();
    });

    it.each([
      ['a size larger than the position', '0.5'],
      ['a size that rounds to zero', '0.0004'],
      // The pre-side-effect check formatted half-up while the size that is
      // actually submitted is floored, so a size in [0.5, 1) increments passed
      // validation and was only refused after trading setup and the pre-cancel
      // sweep had already run. 0.0007 at szDecimals 3 rounds up to '0.001' but
      // floors to 0.
      ['a size below one full increment', '0.0007'],
      ['a size on exactly half an increment', '0.0005'],
      ['a non-positive size', '0'],
    ])(
      'rejects %s without running trading setup',
      async (_label, takeProfitSize) => {
        // Trading setup can prompt a hardware wallet and write the referral /
        // builder-fee approvals on-chain. None of that should happen for an
        // update that is rejected outright.
        mockValidateOrderParams.mockImplementation(
          actualValidation.validateOrderParams,
        );

        const result = await provider.updatePositionTPSL({
          symbol: 'BTC',
          takeProfitPrice: '60000',
          takeProfitSize,
          position,
        });

        expect(result.success).toBe(false);
        expect(result.error).toBe(PERPS_ERROR_CODES.ORDER_TPSL_SIZE_INVALID);
        expect(
          mockClientService.getExchangeClient().setReferrer,
        ).not.toHaveBeenCalled();
        expect(
          mockClientService.getExchangeClient().approveBuilderFee,
        ).not.toHaveBeenCalled();
        // The pre-cancel sweep is the costly one: it clears the position's
        // existing triggers, so a refusal after it runs leaves the position
        // unprotected with nothing put back.
        expect(
          mockClientService.getExchangeClient().cancel,
        ).not.toHaveBeenCalled();
      },
    );

    it('rejects a TP/SL price that rounds to zero before the pre-cancel sweep', async () => {
      mockValidateOrderParams.mockImplementation(
        actualValidation.validateOrderParams,
      );

      const result = await provider.updatePositionTPSL({
        symbol: 'BTC',
        takeProfitPrice: '0.0004',
        position,
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe(PERPS_ERROR_CODES.ORDER_PRICE_POSITIVE);
      expect(
        mockClientService.getExchangeClient().cancel,
      ).not.toHaveBeenCalled();
      expect(
        mockClientService.getExchangeClient().setReferrer,
      ).not.toHaveBeenCalled();
    });

    it('leaves the position protected when a partial size rounds to zero', async () => {
      // The position already has a whole-position TP/SL the sweep would cancel.
      // Rejecting the update after that sweep would strip the protection and
      // put nothing back, so the rejection has to come first.
      mockValidateOrderParams.mockImplementation(
        actualValidation.validateOrderParams,
      );
      // A partial update always reads the REST payload for parent/child links,
      // so that is where the sweep finds the trigger it would cancel.
      mockClientService.getInfoClient.mockReturnValue(
        createMockInfoClient({
          frontendOpenOrders: vi.fn().mockResolvedValue([
            {
              coin: 'BTC',
              side: 'A',
              limitPx: '58000',
              sz: '0',
              origSz: '0',
              oid: 777,
              timestamp: 1_700_000_000_000,
              isTrigger: true,
              triggerCondition: 'Price above 58000',
              triggerPx: '58000',
              children: [],
              isPositionTpsl: true,
              reduceOnly: true,
              orderType: 'Take Profit Limit',
            },
          ]),
        }) as unknown as ReturnType<typeof mockClientService.getInfoClient>,
      );

      const result = await provider.updatePositionTPSL({
        symbol: 'BTC',
        takeProfitPrice: '60000',
        takeProfitSize: '0.0004',
        position,
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe(PERPS_ERROR_CODES.ORDER_TPSL_SIZE_INVALID);
      expect(
        mockClientService.getExchangeClient().cancel,
      ).not.toHaveBeenCalled();
      expect(
        mockClientService.getExchangeClient().order,
      ).not.toHaveBeenCalled();
    });
  });
});
