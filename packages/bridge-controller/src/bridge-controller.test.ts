/* eslint-disable vitest/no-restricted-matchers */
import { deriveStateFromMetadata } from '@metamask/base-controller';
import { handleFetch } from '@metamask/controller-utils';
import {
  BtcScope,
  EthAccountType,
  EthScope,
  SolAccountType,
  SolScope,
} from '@metamask/keyring-api';
import { Messenger, MOCK_ANY_NAMESPACE } from '@metamask/messenger';
import type {
  MessengerActions,
  MessengerEvents,
  MockAnyNamespace,
} from '@metamask/messenger';
import type { CaipAssetType } from '@metamask/utils';
import nock from 'nock';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import { flushPromises } from '../../../tests/vitest/helpers.js';
import { mockBridgeQuotesErc20NativeV1 } from '../tests/mock-quotes-erc20-native.js';
import {
  mockBridgeQuotesNativeErc20EthV1,
  getMockBridgeQuotesNativeErc20EthV2,
} from '../tests/mock-quotes-native-erc20-eth.js';
import { mockBridgeQuotesNativeErc20V1 } from '../tests/mock-quotes-native-erc20.js';
import {
  getMockBridgeQuotesSolErc20V2,
  mockBridgeQuotesSolErc20V1,
} from '../tests/mock-quotes-sol-erc20.js';
import { advanceToNthTimerThenFlush } from '../tests/mock-sse.js';
import { BridgeController } from './bridge-controller.js';
import {
  BridgeClientId,
  BRIDGE_PROD_API_BASE_URL,
  DEFAULT_BRIDGE_CONTROLLER_STATE,
  ETH_USDT_ADDRESS,
} from './constants/bridge.js';
import { SWAPS_API_V2_BASE_URL } from './constants/swaps.js';
import * as selectors from './selectors.js';
import { ChainId, RequestStatus, SortOrder, StatusTypes } from './types.js';
import type {
  BridgeControllerMessenger,
  GenericQuoteRequest,
} from './types.js';
import * as balanceUtils from './utils/balance.js';
import { getNativeAssetForChainId, isSolanaChainId } from './utils/bridge.js';
import {
  formatAddressToAssetId,
  formatChainIdToCaip,
} from './utils/caip-formatters.js';
import * as featureFlagUtils from './utils/feature-flags.js';
import * as fetchUtils from './utils/fetch.js';
import {
  AdvancedOrderMetricsEventName,
  BatchSellMetricsEventName,
  BatchSellMetricsLocation,
  FailurePhase,
  InputAmountPreset,
  MetaMetricsSwapsEventSource,
  MetricsActionType,
  MetricsSwapType,
  SwapBridgeErrorCode,
  UnifiedSwapBridgeEventName,
} from './utils/metrics/constants.js';
import { FeatureId } from './validators/feature-flags.js';
import type { QuoteResponseV1 } from './validators/quote-response-v1.js';

const EMPTY_INIT_STATE = DEFAULT_BRIDGE_CONTROLLER_STATE;

vi.mock('uuid', () => ({
  v4: (): string => 'test-uuid-1234',
}));

vi.mock('@ethersproject/contracts', async (importOriginal) => {
  return {
    ...(await importOriginal<typeof import('@ethersproject/contracts')>()),
    Contract: vi.fn(),
  };
});

const getLayer1GasFeeMock = vi.fn();
const mockFetchFn = handleFetch;
const trackMetaMetricsFn = vi.fn();
let fetchAssetPricesSpy: MockInstance;

const bridgeConfig = {
  minimumVersion: '0.0.0',
  maxRefreshCount: 3,
  refreshRate: 3,
  support: true,
  chainRanking: [],
  chains: {
    '10': { isActiveSrc: true, isActiveDest: false },
    '534352': { isActiveSrc: true, isActiveDest: false },
    '137': { isActiveSrc: false, isActiveDest: true },
    '42161': { isActiveSrc: false, isActiveDest: true },
    [ChainId.SOLANA]: {
      isActiveSrc: true,
      isActiveDest: true,
    },
  },
  sse: {
    enabled: true,
    minimumVersion: '13.8.0',
  },
};

const metricsContext = {
  feature_id: FeatureId.UNIFIED_SWAP_BRIDGE,
  token_symbol_source: 'ETH',
  token_symbol_destination: 'USDC',
  usd_amount_source: 100,
  stx_enabled: true,
  security_warnings: [],
  warnings: [],
  token_security_type_destination: null,
};

type RootMessenger = Messenger<
  MockAnyNamespace,
  MessengerActions<BridgeControllerMessenger>,
  MessengerEvents<BridgeControllerMessenger>
>;

const BRIDGE_CONTROLLER_ALLOWED_EXTERNAL_ACTIONS = [
  'AccountsController:getAccountByAddress',
  'AuthenticationController:getBearerToken',
  'CurrencyRateController:getState',
  'TokenRatesController:getState',
  'MultichainAssetsRatesController:getState',
  'SnapController:handleRequest',
  'NetworkController:findNetworkClientIdByChainId',
  'NetworkController:getNetworkClientById',
  'RemoteFeatureFlagController:getState',
  'AssetsController:getExchangeRatesForBridge',
  'AssetsController:getState',
] as const;

const messengerCallMock = vi.fn();

type WithControllerCallback<ReturnValue> = (payload: {
  controller: BridgeController;
  rootMessenger: RootMessenger;
}) => Promise<ReturnValue> | ReturnValue;

type WithControllerOptions = {
  options?: Partial<ConstructorParameters<typeof BridgeController>[0]>;
};

async function withController<ReturnValue>(
  ...args:
    | [WithControllerCallback<ReturnValue>]
    | [WithControllerOptions, WithControllerCallback<ReturnValue>]
): Promise<ReturnValue> {
  const [{ options = {} }, testFunction] =
    args.length === 2 ? args : [{}, args[0]];
  const newRootMessenger: RootMessenger = new Messenger({
    namespace: MOCK_ANY_NAMESPACE,
  });
  const messenger: BridgeControllerMessenger = new Messenger({
    namespace: 'BridgeController',
    parent: newRootMessenger,
  });
  newRootMessenger.delegate({
    messenger,
    actions: [...BRIDGE_CONTROLLER_ALLOWED_EXTERNAL_ACTIONS],
  });
  for (const action of BRIDGE_CONTROLLER_ALLOWED_EXTERNAL_ACTIONS) {
    newRootMessenger.registerActionHandler(action, (...actionArgs) =>
      messengerCallMock(action, ...actionArgs),
    );
  }
  const controller = new BridgeController({
    messenger,
    getLayer1GasFee: getLayer1GasFeeMock,
    clientId: BridgeClientId.EXTENSION,
    clientVersion: '13.7.0',
    fetchFn: mockFetchFn,
    trackMetaMetricsFn,
    ...options,
  });
  if (!options.state) {
    newRootMessenger.call('BridgeController:resetState');
  }
  return await testFunction({ controller, rootMessenger: newRootMessenger });
}

describe('BridgeController', function () {
  beforeEach(function () {
    vi.clearAllMocks();
    vi.clearAllTimers();

    nock(BRIDGE_PROD_API_BASE_URL)
      .get('/getTokens?chainId=10')
      .reply(200, [
        {
          address: '0x1f9840a85d5af5bf1d1762f925bdaddc4201f984',
          symbol: 'ABC',
          decimals: 16,
          aggregators: ['lifl', 'socket'],
        },
        {
          address: '0x1291478912',
          symbol: 'DEF',
          decimals: 16,
        },
      ]);
    nock(SWAPS_API_V2_BASE_URL)
      .get('/networks/10/topAssets')
      .reply(200, [
        {
          address: '0x1f9840a85d5af5bf1d1762f925bdaddc4201f984',
          symbol: 'ABC',
        },
      ]);

    fetchAssetPricesSpy = vi
      .spyOn(fetchUtils, 'fetchAssetPrices')
      .mockResolvedValue({
        'eip155:10/erc20:0x1f9840a85d5af5bf1d1762f925bdaddc4201f984': {
          usd: '100',
        },
      });
  });

  it('constructor should setup correctly', async function () {
    await withController(async ({ controller: bridgeController }) => {
      expect(bridgeController.state).toStrictEqual(EMPTY_INIT_STATE);
    });
  });

  it('setBridgeFeatureFlags should fetch and set the bridge feature flags', async function () {
    await withController(
      async ({ controller: bridgeController, rootMessenger }) => {
        const remoteFeatureFlagControllerState = {
          cacheTimestamp: 1745515389440,
          remoteFeatureFlags: {
            bridgeConfig,
            assetsNotificationsEnabled: false,
            confirmation_redesign: {
              contract_interaction: false,
              signatures: false,
              staking_confirmations: false,
            },
            confirmations_eip_7702: {},
            earnFeatureFlagTemplate: {
              enabled: false,
              minimumVersion: '0.0.0',
            },
            earnPooledStakingEnabled: {
              enabled: false,
              minimumVersion: '0.0.0',
            },
            earnPooledStakingServiceInterruptionBannerEnabled: {
              enabled: false,
              minimumVersion: '0.0.0',
            },
            earnStablecoinLendingEnabled: {
              enabled: false,
              minimumVersion: '0.0.0',
            },
            earnStablecoinLendingServiceInterruptionBannerEnabled: {
              enabled: false,
              minimumVersion: '0.0.0',
            },
            mobileMinimumVersions: {
              androidMinimumAPIVersion: 0,
              appMinimumBuild: 0,
              appleMinimumOS: 0,
            },
            productSafetyDappScanning: false,
            testFlagForThreshold: {},
            tokenSearchDiscoveryEnabled: false,
            transactionsPrivacyPolicyUpdate: 'no_update',
            transactionsTxHashInAnalytics: false,
            walletFrameworkRpcFailoverEnabled: false,
          },
        };

        expect(bridgeController.state).toStrictEqual(EMPTY_INIT_STATE);

        const setIntervalLengthSpy = vi.spyOn(
          bridgeController,
          'setIntervalLength',
        );
        messengerCallMock.mockImplementation(() => {
          return remoteFeatureFlagControllerState;
        });

        rootMessenger.call('BridgeController:setChainIntervalLength');

        expect(setIntervalLengthSpy).toHaveBeenCalledTimes(1);
        expect(setIntervalLengthSpy).toHaveBeenCalledWith(3);
      },
    );
  });

  it('updateBridgeQuoteRequestParams should update the quoteRequest state', async function () {
    await withController(
      async ({ controller: bridgeController, rootMessenger }) => {
        messengerCallMock.mockReturnValue({
          currentCurrency: 'usd',
        });

        await rootMessenger.call(
          'BridgeController:updateBridgeQuoteRequestParams',
          {
            srcChainId: 1,
            walletAddress: '0x123',
            srcTokenAddress: '0x0000000000000000000000000000000000000000',
          },
          metricsContext,
        );
        expect(bridgeController.state.quoteRequest).toStrictEqual([
          {
            walletAddress: '0x123',
            srcChainId: 1,
            srcTokenAddress: '0x0000000000000000000000000000000000000000',
          },
        ]);
        expect(trackMetaMetricsFn).toHaveBeenCalledTimes(1);

        await rootMessenger.call(
          'BridgeController:updateBridgeQuoteRequestParams',
          {
            destChainId: 10,
            walletAddress: '0x123',
            srcTokenAddress: '0x0000000000000000000000000000000000000000',
          },
          metricsContext,
        );
        expect(bridgeController.state.quoteRequest).toStrictEqual([
          {
            walletAddress: '0x123',
            destChainId: 10,
            srcTokenAddress: '0x0000000000000000000000000000000000000000',
          },
        ]);

        await rootMessenger.call(
          'BridgeController:updateBridgeQuoteRequestParams',
          {
            destChainId: undefined,
            walletAddress: '0x123abc',
          },
          metricsContext,
        );
        expect(bridgeController.state.quoteRequest[0]).toStrictEqual({
          ...DEFAULT_BRIDGE_CONTROLLER_STATE.quoteRequest[0],
          walletAddress: '0x123abc',
          destChainId: undefined,
        });

        await rootMessenger.call(
          'BridgeController:updateBridgeQuoteRequestParams',
          {
            srcTokenAddress: undefined,
            walletAddress: '0x123',
          },
          metricsContext,
        );
        expect(bridgeController.state.quoteRequest[0]).toStrictEqual({
          walletAddress: '0x123',
          srcTokenAddress: undefined,
        });

        await rootMessenger.call(
          'BridgeController:updateBridgeQuoteRequestParams',
          {
            srcTokenAmount: '100000',
            destTokenAddress: '0x123',
            slippage: 0.5,
            srcTokenAddress: '0x0000000000000000000000000000000000000000',
            walletAddress: '0x123',
          },
          metricsContext,
        );
        expect(bridgeController.state.quoteRequest[0]).toStrictEqual({
          walletAddress: '0x123',
          srcTokenAmount: '100000',
          destTokenAddress: '0x123',
          slippage: 0.5,
          srcTokenAddress: '0x0000000000000000000000000000000000000000',
        });

        await rootMessenger.call(
          'BridgeController:updateBridgeQuoteRequestParams',
          {
            srcTokenAddress: '0x2ABC',
            walletAddress: '0x123',
          },
          metricsContext,
        );
        expect(bridgeController.state.quoteRequest[0]).toStrictEqual({
          walletAddress: '0x123',
          srcTokenAddress: '0x2ABC',
        });

        rootMessenger.call('BridgeController:resetState');
        expect(bridgeController.state.quoteRequest[0]).toStrictEqual({
          srcTokenAddress: '0x0000000000000000000000000000000000000000',
        });

        expect(trackMetaMetricsFn).toHaveBeenCalledTimes(3);

        expect(trackMetaMetricsFn.mock.calls).toMatchSnapshot();
      },
    );
  });

  it('stores tokenSecurityTypeDestination from the metrics context and resets it', async function () {
    await withController(
      async ({ controller: bridgeController, rootMessenger }) => {
        messengerCallMock.mockReturnValue({
          currentCurrency: 'usd',
        });

        expect(bridgeController.state.tokenSecurityTypeDestination).toBeNull();

        await rootMessenger.call(
          'BridgeController:updateBridgeQuoteRequestParams',
          { srcChainId: 1, walletAddress: '0x123' },
          { ...metricsContext, token_security_type_destination: 'Malicious' },
        );
        expect(bridgeController.state.tokenSecurityTypeDestination).toBe(
          'Malicious',
        );

        await rootMessenger.call(
          'BridgeController:updateBridgeQuoteRequestParams',
          { srcChainId: 1, walletAddress: '0x123' },
          metricsContext,
        );
        expect(bridgeController.state.tokenSecurityTypeDestination).toBeNull();

        await rootMessenger.call(
          'BridgeController:updateBridgeQuoteRequestParams',
          { srcChainId: 1, walletAddress: '0x123' },
          { ...metricsContext, token_security_type_destination: 'Warning' },
        );
        expect(bridgeController.state.tokenSecurityTypeDestination).toBe(
          'Warning',
        );

        rootMessenger.call('BridgeController:resetState');
        expect(bridgeController.state.tokenSecurityTypeDestination).toBeNull();
      },
    );
  });

  it('updateBridgeQuoteRequestParams should not call fetchBridgeQuotes if SSE is enabled', async function () {
    vi.useFakeTimers();
    await withController(
      async ({ controller: bridgeController, rootMessenger }) => {
        const stopAllPollingSpy = vi.spyOn(bridgeController, 'stopAllPolling');
        const startPollingSpy = vi.spyOn(bridgeController, 'startPolling');
        const hasSufficientBalanceSpy = vi
          .spyOn(balanceUtils, 'hasSufficientBalance')
          .mockResolvedValue(true);

        messengerCallMock.mockReturnValue({
          address: '0x123',
          provider: vi.fn(),
          currencyRates: {},
          marketData: {},
          conversionRates: {},
          remoteFeatureFlags: {
            bridgeConfig: {
              ...bridgeConfig,
              sse: { enabled: true, minimumVersion: '13.1.0' },
            },
          },
        });

        const fetchQuotesStreamSpy = vi
          .spyOn(fetchUtils, 'fetchBridgeQuoteStream')
          .mockImplementationOnce(async () => {
            return await new Promise((resolve) => {
              return setTimeout(() => {
                resolve();
              }, 1000);
            });
          });
        const fetchBridgeQuotesSpy = vi.spyOn(fetchUtils, 'fetchBridgeQuotes');

        const quoteParams = {
          srcChainId: '0x1',
          destChainId: SolScope.Mainnet,
          srcTokenAddress: '0x0000000000000000000000000000000000000000',
          destTokenAddress: '123d1',
          srcTokenAmount: '1000000000000000000',
          slippage: 0.5,
          walletAddress: '0x123',
          destWalletAddress: 'SolanaWalletAddres1234',
        };
        const quoteRequest = {
          ...quoteParams,
        };
        await rootMessenger.call(
          'BridgeController:updateBridgeQuoteRequestParams',
          quoteParams,
          metricsContext,
        );

        expect(stopAllPollingSpy).toHaveBeenCalledTimes(1);
        expect(startPollingSpy).toHaveBeenCalledTimes(1);
        expect(hasSufficientBalanceSpy).toHaveBeenCalledTimes(1);
        expect(startPollingSpy).toHaveBeenCalledWith({
          quoteRequests: [
            {
              ...quoteRequest,
              insufficientBal: false,
              resetApproval: false,
            },
          ],
          context: metricsContext,
        });
        expect(fetchAssetPricesSpy).toHaveBeenCalledTimes(0);

        expect(bridgeController.state).toStrictEqual(
          expect.objectContaining({
            quoteRequest: [
              expect.objectContaining({
                ...quoteRequest,
                walletAddress: '0x123',
              }),
            ],
            quotes: DEFAULT_BRIDGE_CONTROLLER_STATE.quotes,
            quotesLastFetched:
              DEFAULT_BRIDGE_CONTROLLER_STATE.quotesLastFetched,
            quotesLoadingStatus: RequestStatus.LOADING,
          }),
        );

        vi.advanceTimersToNextTimer();
        await flushPromises();
        expect(fetchBridgeQuotesSpy).not.toHaveBeenCalled();
        expect(fetchQuotesStreamSpy).toHaveBeenCalledTimes(1);
        expect(fetchAssetPricesSpy).toHaveBeenCalledTimes(1);
      },
    );
  });

  it.each([
    {
      useAssetsControllerForRates: true,
      readSelectedCurrencyDirectly: true,
      expectedCurrency: 'eur',
    },
    {
      useAssetsControllerForRates: true,
      readSelectedCurrencyDirectly: false,
      expectedCurrency: 'jpy',
    },
    {
      useAssetsControllerForRates: false,
      readSelectedCurrencyDirectly: true,
      expectedCurrency: 'gbp',
    },
  ])(
    'fetches asset exchange rates in $expectedCurrency when useAssetsControllerForRates is $useAssetsControllerForRates and readSelectedCurrencyDirectly is $readSelectedCurrencyDirectly',
    async function ({
      useAssetsControllerForRates,
      readSelectedCurrencyDirectly,
      expectedCurrency,
    }) {
      vi.useFakeTimers();
      await withController(
        {
          options: {
            getUseAssetsControllerForRates: () => useAssetsControllerForRates,
            getShouldReadSelectedCurrencyDirectly: () =>
              readSelectedCurrencyDirectly,
          },
        },
        async ({ rootMessenger }) => {
          vi.spyOn(balanceUtils, 'hasSufficientBalance').mockResolvedValue(
            true,
          );
          vi.spyOn(fetchUtils, 'fetchBridgeQuotes').mockResolvedValue({
            quotes: [],
            validationFailures: [],
          });
          const currencyByAction: Record<string, object> = {
            'AssetsController:getState': { selectedCurrency: 'eur' },
            'AssetsController:getExchangeRatesForBridge': {
              currentCurrency: 'jpy',
            },
            'CurrencyRateController:getState': { currentCurrency: 'gbp' },
          };
          messengerCallMock.mockImplementation((action: string) => ({
            address: '0x123',
            provider: vi.fn(),
            remoteFeatureFlags: { bridgeConfig },
            ...currencyByAction[action],
          }));

          await rootMessenger.call(
            'BridgeController:updateBridgeQuoteRequestParams',
            {
              srcChainId: '0x1',
              destChainId: '0xa',
              srcTokenAddress: '0x0000000000000000000000000000000000000000',
              destTokenAddress: '0x1f9840a85d5af5bf1d1762f925bdaddc4201f984',
              srcTokenAmount: '1000000000000000000',
              slippage: 0.5,
              walletAddress: '0x123',
            },
            metricsContext,
          );
          vi.advanceTimersToNextTimer();
          await flushPromises();

          expect(fetchAssetPricesSpy).toHaveBeenCalledTimes(1);
          expect(fetchAssetPricesSpy).toHaveBeenCalledWith(
            expect.objectContaining({
              currencies: new Set([expectedCurrency, 'usd']),
            }),
          );
        },
      );
    },
  );

  it('updateBridgeQuoteRequestParams should trigger quote polling if request is valid', async function () {
    vi.useFakeTimers();
    await withController(
      async ({ controller: bridgeController, rootMessenger }) => {
        const stopAllPollingSpy = vi.spyOn(bridgeController, 'stopAllPolling');
        const startPollingSpy = vi.spyOn(bridgeController, 'startPolling');
        const hasSufficientBalanceSpy = vi
          .spyOn(balanceUtils, 'hasSufficientBalance')
          .mockResolvedValue(true);
        messengerCallMock.mockImplementation(
          (...args: Parameters<BridgeControllerMessenger['call']>) => {
            switch (args[0]) {
              case 'AuthenticationController:getBearerToken':
                return 'AUTH_TOKEN';
              default:
                return {
                  address: '0x123',
                  provider: vi.fn(),
                  currencyRates: {},
                  marketData: {},
                  conversionRates: {},
                  remoteFeatureFlags: {
                    bridgeConfig: {
                      ...bridgeConfig,
                      sse: { enabled: true, minimumVersion: '13.9.0' },
                    },
                  },
                } as never;
            }
          },
        );

        const fetchBridgeQuotesSpy = vi
          .spyOn(fetchUtils, 'fetchBridgeQuotes')
          .mockImplementationOnce(async () => {
            return await new Promise((resolve) => {
              return setTimeout(() => {
                resolve({
                  quotes: mockBridgeQuotesNativeErc20EthV1,
                  validationFailures: [],
                });
              }, 5000);
            });
          });

        fetchBridgeQuotesSpy.mockImplementationOnce(async () => {
          return await new Promise((resolve) => {
            return setTimeout(() => {
              resolve({
                quotes: [
                  ...mockBridgeQuotesNativeErc20EthV1,
                  ...mockBridgeQuotesNativeErc20EthV1,
                ],
                validationFailures: [],
              });
            }, 10000);
          });
        });

        fetchBridgeQuotesSpy.mockImplementationOnce(async () => {
          return await new Promise((_resolve, reject) => {
            return setTimeout(() => {
              reject(new Error('Network error'));
            }, 10000);
          });
        });

        fetchBridgeQuotesSpy.mockImplementationOnce(async () => {
          return await new Promise((resolve) => {
            return setTimeout(() => {
              resolve({
                quotes: [
                  ...mockBridgeQuotesNativeErc20EthV1,
                  ...mockBridgeQuotesNativeErc20EthV1,
                ],
                validationFailures: [],
              });
            }, 10000);
          });
        });

        const consoleLogSpy = vi
          .spyOn(console, 'log')
          .mockImplementationOnce(vi.fn());

        const quoteParams = {
          srcChainId: '0x1',
          destChainId: SolScope.Mainnet,
          srcTokenAddress: '0x0000000000000000000000000000000000000000',
          destTokenAddress: '123d1',
          srcTokenAmount: '1000000000000000000',
          slippage: 0.5,
          walletAddress: '0x123',
          destWalletAddress: 'SolanaWalletAddres1234',
        };
        const quoteRequest = {
          ...quoteParams,
        };
        await rootMessenger.call(
          'BridgeController:updateBridgeQuoteRequestParams',
          quoteParams,
          metricsContext,
        );

        expect(stopAllPollingSpy).toHaveBeenCalledTimes(1);
        expect(startPollingSpy).toHaveBeenCalledTimes(1);
        expect(hasSufficientBalanceSpy).toHaveBeenCalledTimes(1);
        expect(startPollingSpy).toHaveBeenCalledWith({
          quoteRequests: [
            {
              ...quoteRequest,
              insufficientBal: false,
              resetApproval: false,
            },
          ],
          context: metricsContext,
        });
        expect(fetchAssetPricesSpy).toHaveBeenCalledTimes(0);

        expect(bridgeController.state).toStrictEqual(
          expect.objectContaining({
            quoteRequest: [
              expect.objectContaining({
                ...quoteRequest,
                walletAddress: '0x123',
              }),
            ],
            quotes: DEFAULT_BRIDGE_CONTROLLER_STATE.quotes,
            quotesLastFetched:
              DEFAULT_BRIDGE_CONTROLLER_STATE.quotesLastFetched,
            quotesLoadingStatus: RequestStatus.LOADING,
          }),
        );

        // Loading state
        vi.advanceTimersByTime(1000);
        await flushPromises();
        expect(fetchBridgeQuotesSpy).toHaveBeenCalledTimes(1);
        expect(fetchAssetPricesSpy).toHaveBeenCalledTimes(1);
        expect(fetchBridgeQuotesSpy).toHaveBeenCalledWith(
          {
            ...quoteRequest,
            insufficientBal: false,
            resetApproval: false,
          },
          expect.any(AbortSignal),
          BridgeClientId.EXTENSION,
          'AUTH_TOKEN',
          mockFetchFn,
          BRIDGE_PROD_API_BASE_URL,
          FeatureId.UNIFIED_SWAP_BRIDGE,
          '13.7.0',
        );
        expect(bridgeController.state.quotesLastFetched).toBeCloseTo(
          Date.now() - 1000,
        );

        expect(bridgeController.state).toStrictEqual(
          expect.objectContaining({
            quoteRequest: [
              {
                ...quoteRequest,
                insufficientBal: false,
                resetApproval: false,
              },
            ],
            quotes: [],
            quotesLoadingStatus: 0,
          }),
        );

        // After first fetch
        vi.advanceTimersToNextTimer();
        await flushPromises();
        expect(bridgeController.state).toStrictEqual(
          expect.objectContaining({
            quoteRequest: [
              {
                ...quoteRequest,
                insufficientBal: false,
                resetApproval: false,
              },
            ],
            quotes: getMockBridgeQuotesNativeErc20EthV2(),
            quotesLoadingStatus: 1,
          }),
        );
        const firstFetchTime = bridgeController.state.quotesLastFetched;
        expect(firstFetchTime).toBeGreaterThan(0);

        expect(fetchBridgeQuotesSpy).toHaveBeenCalledTimes(1);
        // After 2nd fetch
        vi.advanceTimersToNextTimer();
        await flushPromises();
        vi.advanceTimersToNextTimer();
        await flushPromises();
        expect(bridgeController.state).toStrictEqual(
          expect.objectContaining({
            quoteRequest: [
              {
                ...quoteRequest,
                insufficientBal: false,
                resetApproval: false,
              },
            ],
            quotes: [
              ...getMockBridgeQuotesNativeErc20EthV2(),
              ...getMockBridgeQuotesNativeErc20EthV2(),
            ],
            quotesLoadingStatus: 1,
            quoteFetchError: null,
            quotesRefreshCount: 2,
          }),
        );
        expect(fetchBridgeQuotesSpy).toHaveBeenCalledTimes(2);
        const secondFetchTime = bridgeController.state.quotesLastFetched;
        // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
        expect(secondFetchTime).toBeGreaterThan(firstFetchTime!);

        // After 3nd fetch throws an error
        vi.advanceTimersToNextTimer();
        await flushPromises();
        vi.advanceTimersToNextTimer();
        await flushPromises();
        expect(fetchBridgeQuotesSpy).toHaveBeenCalledTimes(3);
        expect(bridgeController.state).toStrictEqual(
          expect.objectContaining({
            quoteRequest: [
              {
                ...quoteRequest,
                insufficientBal: false,
                resetApproval: false,
              },
            ],
            quotes: [],
            quotesLoadingStatus: 2,
            quoteFetchError: 'Network error',
            quotesRefreshCount: 3,
          }),
        );
        expect(
          bridgeController.state.quotesLastFetched,
          // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
        ).toBeGreaterThan(secondFetchTime!);
        const thirdFetchTime = bridgeController.state.quotesLastFetched;

        // Incoming request update aborts current polling
        vi.advanceTimersToNextTimer();
        await flushPromises();
        await rootMessenger.call(
          'BridgeController:updateBridgeQuoteRequestParams',
          { ...quoteRequest, srcTokenAmount: '10', insufficientBal: false },
          {
            stx_enabled: true,
            token_symbol_source: 'ETH',
            token_symbol_destination: 'USDC',
            security_warnings: [],
            usd_amount_source: 100,
            token_security_type_destination: null,
            feature_id: FeatureId.UNIFIED_SWAP_BRIDGE,
          },
        );
        await flushPromises();
        expect(fetchBridgeQuotesSpy).toHaveBeenCalledTimes(3);

        expect(bridgeController.state).toMatchSnapshot();
        expect(consoleLogSpy).toHaveBeenCalledTimes(1);
        expect(consoleLogSpy).toHaveBeenCalledWith(
          'Failed to fetch bridge quotes',
          new Error('Network error'),
        );

        // Next fetch succeeds
        vi.advanceTimersToNextTimer();
        await flushPromises();
        vi.advanceTimersToNextTimer();
        await flushPromises();
        expect(fetchBridgeQuotesSpy).toHaveBeenCalledTimes(4);
        const { quotesLastFetched, quotes, ...stateWithoutTimestamp } =
          bridgeController.state;

        expect(stateWithoutTimestamp).toMatchSnapshot();
        expect(quotes).toStrictEqual([
          ...getMockBridgeQuotesNativeErc20EthV2(),
          ...getMockBridgeQuotesNativeErc20EthV2(),
        ]);
        expect(
          quotesLastFetched,
          // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
        ).toBeGreaterThan(thirdFetchTime!);

        expect(hasSufficientBalanceSpy).toHaveBeenCalledTimes(1);
        expect(getLayer1GasFeeMock).not.toHaveBeenCalled();

        expect(trackMetaMetricsFn).toHaveBeenCalledTimes(9);

        expect(trackMetaMetricsFn.mock.calls).toMatchSnapshot();
      },
    );
  });

  it('updateBridgeQuoteRequestParams should reset minimumBalanceForRentExemptionInLamports if getMinimumBalanceForRentExemption call fails', async function () {
    vi.useFakeTimers();
    vi.clearAllMocks();
    await withController(
      async ({ controller: bridgeController, rootMessenger }) => {
        vi.spyOn(balanceUtils, 'hasSufficientBalance').mockResolvedValue(false);
        const consoleErrorSpy = vi
          .spyOn(console, 'error')
          .mockImplementation(vi.fn());
        const consoleWarnSpy = vi
          .spyOn(console, 'warn')
          .mockImplementation(vi.fn());

        const setupMessengerMock = (shouldMinBalanceFail = false): void => {
          messengerCallMock.mockImplementation(
            (
              ...args: Parameters<BridgeControllerMessenger['call']>
            ): ReturnType<BridgeControllerMessenger['call']> => {
              const [actionType, params] = args;

              if (actionType === 'CurrencyRateController:getState') {
                throw new Error('Currency rate error');
              }

              if (actionType === 'AccountsController:getAccountByAddress') {
                return {
                  type: SolAccountType.DataAccount,
                  id: 'account1',
                  scopes: [SolScope.Mainnet],
                  methods: [],
                  address: '0x123',
                  metadata: {
                    name: 'Account 1',
                    importTime: 1717334400,
                    keyring: {
                      type: 'Keyring',
                    },
                    snap: {
                      id: 'npm:@metamask/solana-snap',
                    },
                  },
                  options: {
                    scope: SolScope.Mainnet,
                  },
                };
              }

              if (actionType === 'SnapController:handleRequest') {
                return new Promise((resolve, reject) => {
                  if (
                    (params as { handler: string })?.handler ===
                    'onProtocolRequest'
                  ) {
                    if (shouldMinBalanceFail) {
                      return setTimeout(() => {
                        reject(new Error('Min balance error'));
                      }, 200);
                    }
                    return setTimeout(() => {
                      resolve('5000');
                    }, 200);
                  }
                  if (
                    (params as { handler: string })?.handler ===
                      'onClientRequest' &&
                    (params as { request?: { method: string } })?.request
                      ?.method === 'computeFee'
                  ) {
                    return setTimeout(() => {
                      resolve([
                        {
                          type: 'base',
                          asset: {
                            unit: 'SOL',
                            type: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/token:11111111111111111111111111111111',
                            amount: '0.000000014', // 14 lamports in SOL
                            fungible: true,
                          },
                        },
                      ]);
                    }, 100);
                  }
                  return setTimeout(() => {
                    resolve({ value: '14' });
                  }, 100);
                });
              }
              return {
                provider: vi.fn() as never,
              } as never;
            },
          );
        };
        vi.spyOn(selectors, 'selectIsAssetExchangeRateInState').mockReturnValue(
          true,
        );

        setupMessengerMock();
        const fetchBridgeQuotesSpy = vi
          .spyOn(fetchUtils, 'fetchBridgeQuotes')
          .mockImplementation(async () => {
            return await new Promise((resolve) => {
              return setTimeout(() => {
                resolve({
                  quotes: mockBridgeQuotesSolErc20V1,
                  validationFailures: [],
                });
              }, 2000);
            });
          });

        const quoteParams = {
          srcChainId: SolScope.Mainnet,
          destChainId: SolScope.Mainnet,
          srcTokenAddress: '0x0000000000000000000000000000000000000000',
          destTokenAddress: '0x123',
          srcTokenAmount: '1000000000000000000',
          walletAddress: '0x123',
          slippage: 0.5,
        };

        /*
    Set quote request with Solana srcChainId
    */
        await rootMessenger.call(
          'BridgeController:updateBridgeQuoteRequestParams',
          quoteParams,
          metricsContext,
        );

        // Initial state check
        expect(bridgeController.state).toStrictEqual(
          expect.objectContaining({
            quoteRequest: [expect.objectContaining(quoteParams)],
            minimumBalanceForRentExemptionInLamports: '0',
            quotesLoadingStatus:
              DEFAULT_BRIDGE_CONTROLLER_STATE.quotesLoadingStatus,
          }),
        );

        // Advance timers and check loading state
        vi.advanceTimersToNextTimer();
        await flushPromises();
        vi.advanceTimersToNextTimer();
        await flushPromises();
        expect(fetchBridgeQuotesSpy).toHaveBeenCalledTimes(1);
        expect(bridgeController.state).toStrictEqual(
          expect.objectContaining({
            minimumBalanceForRentExemptionInLamports: '5000',
            quotes: [],
            quotesLoadingStatus: RequestStatus.LOADING,
          }),
        );

        // Advance timers and check final state
        vi.advanceTimersToNextTimer();
        await flushPromises();
        vi.advanceTimersToNextTimer();
        await flushPromises();
        expect(bridgeController.state).toStrictEqual(
          expect.objectContaining({
            minimumBalanceForRentExemptionInLamports: '5000',
            quotes: getMockBridgeQuotesSolErc20V2().map((quote) => ({
              ...quote,
              nonEvmFeesInNative: '0.000000014',
            })),
            quotesLoadingStatus: RequestStatus.FETCHED,
            quoteRequest: [
              {
                ...quoteParams,
                resetApproval: false,
                insufficientBal: undefined,
              },
            ],
            quoteFetchError: null,
            assetExchangeRates: {},
            quotesRefreshCount: 1,
            quotesInitialLoadTime: 2100,
            quotesLastFetched: expect.any(Number),
          }),
        );
        expect(consoleErrorSpy).not.toHaveBeenCalled();
        expect(
          messengerCallMock.mock.calls.filter(([action]) =>
            action.includes('SnapController'),
          ),
        ).toHaveLength(3);

        /*
    Update quote request params to EVM and back to Solana
    */
        await rootMessenger.call(
          'BridgeController:updateBridgeQuoteRequestParams',
          { ...quoteParams, srcChainId: '0x1' },
          metricsContext,
        );
        vi.advanceTimersByTime(2000);
        expect(bridgeController.state).toStrictEqual(
          expect.objectContaining({
            minimumBalanceForRentExemptionInLamports: '0',
            quotes: [],
            quotesLoadingStatus: null,
          }),
        );

        /*
    Add destWalletAddress
    */
        await rootMessenger.call(
          'BridgeController:updateBridgeQuoteRequestParams',
          { ...quoteParams, destWalletAddress: 'SolanaWalletAddres1234' },
          metricsContext,
        );
        vi.advanceTimersByTime(2000);
        expect(bridgeController.state).toStrictEqual(
          expect.objectContaining({
            minimumBalanceForRentExemptionInLamports: '0',
            quotes: [],
            quotesLoadingStatus: RequestStatus.LOADING,
          }),
        );

        await rootMessenger.call(
          'BridgeController:updateBridgeQuoteRequestParams',
          quoteParams,
          metricsContext,
        );
        vi.advanceTimersToNextTimer();
        await flushPromises();
        vi.advanceTimersToNextTimer();
        await flushPromises();
        vi.advanceTimersToNextTimer();
        await flushPromises();
        vi.advanceTimersToNextTimer();
        await flushPromises();
        expect(fetchBridgeQuotesSpy).toHaveBeenCalledTimes(3);
        expect(bridgeController.state).toStrictEqual(
          expect.objectContaining({
            minimumBalanceForRentExemptionInLamports: '5000',
            quotes: getMockBridgeQuotesSolErc20V2().map((quote) => ({
              ...quote,
              nonEvmFeesInNative: '0.000000014',
            })),
            quotesLoadingStatus: RequestStatus.FETCHED,
            quoteRequest: [
              {
                ...quoteParams,
                resetApproval: false,
                insufficientBal: undefined,
              },
            ],
            quoteFetchError: null,
            assetExchangeRates: {},
            quotesRefreshCount: expect.any(Number),
            quotesInitialLoadTime: expect.any(Number),
            quotesLastFetched: expect.any(Number),
          }),
        );
        expect(consoleErrorSpy).not.toHaveBeenCalled();
        expect(
          messengerCallMock.mock.calls.filter(([action]) =>
            action.includes('SnapController'),
          ),
        ).toHaveLength(9);

        /*
    Test min balance fetch failure
    */
        setupMessengerMock(true);
        await rootMessenger.call(
          'BridgeController:updateBridgeQuoteRequestParams',
          { ...quoteParams, srcTokenAmount: '11111' },
          metricsContext,
        );

        // Check states during failure scenario
        vi.advanceTimersToNextTimer();
        await flushPromises();
        vi.advanceTimersToNextTimer();
        await flushPromises();
        vi.advanceTimersToNextTimer();
        await flushPromises();
        vi.advanceTimersToNextTimer();
        await flushPromises();
        expect(fetchBridgeQuotesSpy).toHaveBeenCalledTimes(4);
        expect(bridgeController.state).toStrictEqual(
          expect.objectContaining({
            minimumBalanceForRentExemptionInLamports: '0',
            quotes: getMockBridgeQuotesSolErc20V2().map((quote) => ({
              ...quote,
              nonEvmFeesInNative: '0.000000014',
            })),
            quotesLoadingStatus: RequestStatus.FETCHED,
            quoteRequest: [
              {
                ...quoteParams,
                srcTokenAmount: '11111',
                insufficientBal: undefined,
                resetApproval: false,
              },
            ],
            quoteFetchError: null,
            assetExchangeRates: {},
            quotesRefreshCount: 1,
            quotesInitialLoadTime: 2100,
            quotesLastFetched: expect.any(Number),
          }),
        );

        // Verify error handling
        expect(consoleErrorSpy.mock.calls).toMatchSnapshot();
        expect(
          messengerCallMock.mock.calls.filter(([action]) =>
            action.includes('SnapController'),
          ),
        ).toHaveLength(12);
        expect(
          messengerCallMock.mock.calls.filter(([action]) =>
            action.includes('SnapController'),
          ),
        ).toMatchSnapshot();
        expect(consoleWarnSpy).toHaveBeenCalledTimes(4);
        expect(consoleWarnSpy).toHaveBeenCalledWith(
          'Failed to fetch asset exchange rates',
          new Error('Currency rate error'),
        );
      },
    );
  });

  it('updateBridgeQuoteRequestParams should only poll once if insufficientBal=true', async function () {
    vi.useFakeTimers();
    await withController(
      async ({ controller: bridgeController, rootMessenger }) => {
        const stopAllPollingSpy = vi.spyOn(bridgeController, 'stopAllPolling');
        const startPollingSpy = vi.spyOn(bridgeController, 'startPolling');
        const hasSufficientBalanceSpy = vi
          .spyOn(balanceUtils, 'hasSufficientBalance')
          .mockResolvedValue(false);
        messengerCallMock.mockImplementation(
          (...args: Parameters<BridgeControllerMessenger['call']>) => {
            switch (args[0]) {
              case 'AuthenticationController:getBearerToken':
                return 'AUTH_TOKEN';
              default:
                return {
                  address: '0x123',
                  provider: vi.fn(),
                  currentCurrency: 'usd',
                  currencyRates: {},
                  marketData: {},
                  conversionRates: {},
                } as never;
            }
          },
        );
        vi.spyOn(selectors, 'selectIsAssetExchangeRateInState').mockReturnValue(
          true,
        );

        const fetchBridgeQuotesSpy = vi
          .spyOn(fetchUtils, 'fetchBridgeQuotes')
          .mockImplementationOnce(async () => {
            return await new Promise((resolve) => {
              return setTimeout(() => {
                resolve({
                  quotes: mockBridgeQuotesNativeErc20EthV1,
                  validationFailures: [],
                });
              }, 5000);
            });
          });

        fetchBridgeQuotesSpy.mockImplementationOnce(async () => {
          return await new Promise((resolve) => {
            return setTimeout(() => {
              resolve({
                quotes: [
                  ...mockBridgeQuotesNativeErc20EthV1,
                  ...mockBridgeQuotesNativeErc20EthV1,
                ],
                validationFailures: [],
              });
            }, 10000);
          });
        });

        const quoteParams = {
          srcChainId: '0x1',
          destChainId: '0xa',
          srcTokenAddress: '0x0000000000000000000000000000000000000000',
          destTokenAddress: '0x123',
          srcTokenAmount: '1000000000000000000',
          walletAddress: '0x123',
          slippage: 0.5,
        };
        const quoteRequest = {
          ...quoteParams,
        };
        await rootMessenger.call(
          'BridgeController:updateBridgeQuoteRequestParams',
          quoteParams,
          metricsContext,
        );

        expect(stopAllPollingSpy).toHaveBeenCalledTimes(1);
        expect(startPollingSpy).toHaveBeenCalledTimes(1);
        expect(hasSufficientBalanceSpy).toHaveBeenCalledTimes(1);
        expect(startPollingSpy).toHaveBeenCalledWith({
          quoteRequests: [
            {
              ...quoteRequest,
              insufficientBal: true,
              resetApproval: false,
            },
          ],
          context: metricsContext,
        });
        expect(fetchAssetPricesSpy).not.toHaveBeenCalled();

        expect(bridgeController.state).toStrictEqual(
          expect.objectContaining({
            quoteRequest: [expect.objectContaining(quoteRequest)],
            quotes: DEFAULT_BRIDGE_CONTROLLER_STATE.quotes,
            quotesLastFetched:
              DEFAULT_BRIDGE_CONTROLLER_STATE.quotesLastFetched,
            quotesInitialLoadTime: null,
            quotesLoadingStatus: RequestStatus.LOADING,
          }),
        );

        // Loading state
        vi.advanceTimersByTime(1000);
        await flushPromises();
        expect(fetchBridgeQuotesSpy).toHaveBeenCalledTimes(1);
        expect(fetchBridgeQuotesSpy).toHaveBeenCalledWith(
          {
            ...quoteRequest,
            insufficientBal: true,
            resetApproval: false,
          },
          expect.any(AbortSignal),
          BridgeClientId.EXTENSION,
          'AUTH_TOKEN',
          mockFetchFn,
          BRIDGE_PROD_API_BASE_URL,
          FeatureId.UNIFIED_SWAP_BRIDGE,
          '13.7.0',
        );
        expect(bridgeController.state.quotesLastFetched).toBeCloseTo(
          Date.now() - 1000,
        );
        const t1 = bridgeController.state.quotesLastFetched;

        expect(bridgeController.state).toStrictEqual(
          expect.objectContaining({
            quoteRequest: [
              {
                ...quoteRequest,
                insufficientBal: true,
                resetApproval: false,
              },
            ],
            quotes: [],
            quotesLoadingStatus: 0,
            quotesLastFetched: t1,
          }),
        );

        // After first fetch
        vi.advanceTimersByTime(10000);
        await flushPromises();
        expect(bridgeController.state).toStrictEqual(
          expect.objectContaining({
            quoteRequest: [
              {
                ...quoteRequest,
                insufficientBal: true,
                resetApproval: false,
              },
            ],
            quotes: getMockBridgeQuotesNativeErc20EthV2(),
            quotesLoadingStatus: 1,
            quotesRefreshCount: 1,
            quotesInitialLoadTime: 11000,
          }),
        );
        const firstFetchTime = bridgeController.state.quotesLastFetched;
        expect(firstFetchTime).toBeGreaterThan(0);
        rootMessenger.call(
          'BridgeController:trackUnifiedSwapBridgeEvent',
          UnifiedSwapBridgeEventName.QuotesReceived,
          {
            warnings: ['low_return'],
            usd_quoted_gas: 0,
            gas_included: false,
            gas_included_7702: false,
            quoted_time_minutes: 10,
            usd_quoted_return: 100,
            price_impact: 0,
            provider: 'provider_bridge',
            best_quote_provider: 'provider_bridge2',
            can_submit: true,
            usd_balance_source: 0,
            feature_id: FeatureId.DAPP_SWAP,
          },
        );

        expect(trackMetaMetricsFn.mock.calls).toMatchSnapshot();

        // After 2nd fetch
        vi.advanceTimersByTime(50000);
        await flushPromises();
        expect(fetchBridgeQuotesSpy).toHaveBeenCalledTimes(1);
        expect(bridgeController.state).toStrictEqual(
          expect.objectContaining({
            quoteRequest: [
              {
                ...quoteRequest,
                insufficientBal: true,
                resetApproval: false,
              },
            ],
            quotes: getMockBridgeQuotesNativeErc20EthV2(),
            quotesLoadingStatus: 1,
            quotesRefreshCount: 1,
            quotesInitialLoadTime: 11000,
          }),
        );
        const secondFetchTime = bridgeController.state.quotesLastFetched;
        expect(secondFetchTime).toStrictEqual(t1);
        expect(secondFetchTime).toStrictEqual(firstFetchTime);
        expect(getLayer1GasFeeMock).not.toHaveBeenCalled();
      },
    );
  });

  it('updateBridgeQuoteRequestParams should set insufficientBal=true if RPC provider is tenderly', async function () {
    vi.useFakeTimers();
    await withController(
      async ({ controller: bridgeController, rootMessenger }) => {
        const stopAllPollingSpy = vi.spyOn(bridgeController, 'stopAllPolling');
        const startPollingSpy = vi.spyOn(bridgeController, 'startPolling');
        const hasSufficientBalanceSpy = vi
          .spyOn(balanceUtils, 'hasSufficientBalance')
          .mockResolvedValue(false);

        messengerCallMock.mockImplementation(
          (
            ...args: Parameters<BridgeControllerMessenger['call']>
          ): ReturnType<BridgeControllerMessenger['call']> => {
            const actionType = args[0];

            if (actionType === 'AccountsController:getAccountByAddress') {
              return {
                type: SolAccountType.DataAccount,
                id: 'account1',
                scopes: [SolScope.Mainnet],
                methods: [],
                address: '0x123',
                metadata: {
                  snap: {
                    id: 'npm:@metamask/solana-snap',
                  },
                  name: 'Account 1',
                  importTime: 1717334400,
                  keyring: {
                    type: 'Keyring',
                  },
                },
                options: {
                  scope: 'mainnet',
                },
              };
            }

            if (actionType === 'NetworkController:getNetworkClientById') {
              return {
                configuration: { rpcUrl: 'https://rpc.tenderly.co' },
              } as never;
            }
            return {
              provider: vi.fn() as never,
            } as never;
          },
        );

        const fetchBridgeQuotesSpy = vi
          .spyOn(fetchUtils, 'fetchBridgeQuotes')
          .mockImplementationOnce(async () => {
            return await new Promise((resolve) => {
              return setTimeout(() => {
                resolve({
                  quotes: mockBridgeQuotesNativeErc20EthV1,
                  validationFailures: [],
                });
              }, 5000);
            });
          });

        fetchBridgeQuotesSpy.mockImplementationOnce(async () => {
          return await new Promise((resolve) => {
            return setTimeout(() => {
              resolve({
                quotes: [
                  ...mockBridgeQuotesNativeErc20EthV1,
                  ...mockBridgeQuotesNativeErc20EthV1,
                ],
                validationFailures: [],
              });
            }, 10000);
          });
        });

        const quoteParams = {
          srcChainId: '0x1',
          destChainId: '0xa',
          srcTokenAddress: '0x0000000000000000000000000000000000000000',
          destTokenAddress: '0x123',
          srcTokenAmount: '1000000000000000000',
          walletAddress: '0x123',
          slippage: 0.5,
        };
        const quoteRequest = {
          ...quoteParams,
        };
        await rootMessenger.call(
          'BridgeController:updateBridgeQuoteRequestParams',
          quoteParams,
          metricsContext,
        );

        expect(stopAllPollingSpy).toHaveBeenCalledTimes(1);
        expect(startPollingSpy).toHaveBeenCalledTimes(1);
        expect(hasSufficientBalanceSpy).not.toHaveBeenCalled();
        expect(startPollingSpy).toHaveBeenCalledWith({
          quoteRequests: [
            {
              ...quoteRequest,
              insufficientBal: true,
              resetApproval: false,
            },
          ],
          context: metricsContext,
        });

        // Loading state
        vi.advanceTimersByTime(1000);
        await flushPromises();

        // After first fetch
        vi.advanceTimersByTime(10000);
        await flushPromises();
        expect(bridgeController.state).toStrictEqual(
          expect.objectContaining({
            quoteRequest: [
              {
                ...quoteRequest,
                insufficientBal: true,
                resetApproval: false,
              },
            ],
            quotes: getMockBridgeQuotesNativeErc20EthV2(),
            quotesLoadingStatus: 1,
            quotesRefreshCount: 1,
            quotesInitialLoadTime: 11000,
          }),
        );
        const firstFetchTime = bridgeController.state.quotesLastFetched;
        expect(firstFetchTime).toBeGreaterThan(0);
      },
    );
  });

  it('updateBridgeQuoteRequestParams should not trigger quote polling if request is invalid', async function () {
    await withController(
      async ({ controller: bridgeController, rootMessenger }) => {
        const stopAllPollingSpy = vi.spyOn(bridgeController, 'stopAllPolling');
        const startPollingSpy = vi.spyOn(bridgeController, 'startPolling');
        messengerCallMock.mockReturnValue({
          address: '0x123WalletAddress',
          provider: vi.fn(),
        });

        await rootMessenger.call(
          'BridgeController:updateBridgeQuoteRequestParams',
          {
            walletAddress: '0x123WalletAddress',
            srcChainId: 1,
            destChainId: 10,
            srcTokenAddress: '0x0000000000000000000000000000000000000000',
            destTokenAddress: '0x123',
            slippage: 0.5,
          },
          metricsContext,
        );

        expect(stopAllPollingSpy).toHaveBeenCalledTimes(1);
        expect(startPollingSpy).not.toHaveBeenCalled();

        expect(bridgeController.state).toStrictEqual(
          expect.objectContaining({
            quoteRequest: [
              {
                srcChainId: 1,
                slippage: 0.5,
                srcTokenAddress: '0x0000000000000000000000000000000000000000',
                walletAddress: '0x123WalletAddress',
                destChainId: 10,
                destTokenAddress: '0x123',
              },
            ],
            quotes: DEFAULT_BRIDGE_CONTROLLER_STATE.quotes,
            quotesLastFetched:
              DEFAULT_BRIDGE_CONTROLLER_STATE.quotesLastFetched,
            quotesLoadingStatus:
              DEFAULT_BRIDGE_CONTROLLER_STATE.quotesLoadingStatus,
          }),
        );
      },
    );
  });

  it('updateBridgeQuoteRequestParams should not trigger quote polling if bridging to or from solana and destWalletAddress is undefined', async function () {
    await withController(
      async ({ controller: bridgeController, rootMessenger }) => {
        const stopAllPollingSpy = vi.spyOn(bridgeController, 'stopAllPolling');
        const startPollingSpy = vi.spyOn(bridgeController, 'startPolling');
        messengerCallMock.mockReturnValue({
          address: '0xabcWalletAddress',
          provider: vi.fn(),
        });

        await rootMessenger.call(
          'BridgeController:updateBridgeQuoteRequestParams',
          {
            walletAddress: '0xabcWalletAddress',
            srcChainId: 1,
            destChainId: ChainId.SOLANA,
            srcTokenAddress: '0x0000000000000000000000000000000000000000',
            destTokenAddress: '0x123',
            slippage: 0.5,
          },
          metricsContext,
        );

        expect(stopAllPollingSpy).toHaveBeenCalledTimes(1);
        expect(startPollingSpy).not.toHaveBeenCalled();

        expect(bridgeController.state).toStrictEqual(
          expect.objectContaining({
            quoteRequest: [
              {
                srcChainId: 1,
                slippage: 0.5,
                srcTokenAddress: '0x0000000000000000000000000000000000000000',
                walletAddress: '0xabcWalletAddress',
                destChainId: ChainId.SOLANA,
                destTokenAddress: '0x123',
              },
            ],
            quotes: DEFAULT_BRIDGE_CONTROLLER_STATE.quotes,
            quotesLastFetched:
              DEFAULT_BRIDGE_CONTROLLER_STATE.quotesLastFetched,
            quotesLoadingStatus:
              DEFAULT_BRIDGE_CONTROLLER_STATE.quotesLoadingStatus,
          }),
        );
      },
    );
  });

  it('updateBridgeQuoteRequestParams should include undefined Authentication header if getBearerToken throws an error', async function () {
    const consoleErrorSpy = vi
      .spyOn(console, 'error')
      .mockImplementationOnce(vi.fn())
      .mockImplementationOnce(vi.fn());
    vi.spyOn(balanceUtils, 'hasSufficientBalance').mockResolvedValue(true);
    vi.useFakeTimers();
    await withController(
      async ({ controller: bridgeController, rootMessenger }) => {
        const startPollingSpy = vi.spyOn(bridgeController, 'startPolling');
        messengerCallMock.mockImplementation(
          (...args: Parameters<BridgeControllerMessenger['call']>) => {
            switch (args[0]) {
              case 'AuthenticationController:getBearerToken':
                throw new Error(
                  'AuthenticationController:getBearerToken not implemented',
                );
              default:
                return {
                  address: '0x141d32a89a1e0a5Ef360034a2f60a4B917c18838',
                  provider: vi.fn(),
                  currentCurrency: 'usd',
                  currencyRates: {},
                  marketData: {},
                  conversionRates: {},
                } as never;
            }
          },
        );
        vi.spyOn(selectors, 'selectIsAssetExchangeRateInState').mockReturnValue(
          true,
        );

        const fetchBridgeQuotesSpy = vi
          .spyOn(fetchUtils, 'fetchBridgeQuotes')
          .mockImplementationOnce(async () => {
            return await new Promise((resolve) => {
              return setTimeout(() => {
                resolve({
                  quotes: mockBridgeQuotesNativeErc20EthV1,
                  validationFailures: [],
                });
              }, 5000);
            });
          });

        const quoteParams = {
          srcChainId: '0x1',
          destChainId: '0xa',
          srcTokenAddress: '0x0000000000000000000000000000000000000000',
          destTokenAddress: '0x141d32a89a1e0a5Ef360034a2f60a4B917c18838',
          srcTokenAmount: '1000000000000000000',
          walletAddress: '0x141d32a89a1e0a5Ef360034a2f60a4B917c18838',
          slippage: 0.5,
        };

        await rootMessenger.call(
          'BridgeController:updateBridgeQuoteRequestParams',
          quoteParams,
          metricsContext,
        );

        await advanceToNthTimerThenFlush();

        expect(startPollingSpy).toHaveBeenCalledTimes(1);
        expect(fetchBridgeQuotesSpy).toHaveBeenCalledTimes(1);
        expect(fetchBridgeQuotesSpy.mock.calls[0][3]).toBeUndefined();
        expect(consoleErrorSpy.mock.calls).toMatchInlineSnapshot(`
          [
            [
              "Error getting JWT token for bridge-api request",
              [Error: AuthenticationController:getBearerToken not implemented],
            ],
            [
              "Error getting JWT token for bridge-api request",
              [Error: AuthenticationController:getBearerToken not implemented],
            ],
          ]
        `);
      },
    );
  });

  it('updateBridgeQuoteRequestParams should include auth token as Authentication header', async function () {
    vi.spyOn(balanceUtils, 'hasSufficientBalance').mockResolvedValue(true);
    vi.useFakeTimers();
    await withController(
      async ({ controller: bridgeController, rootMessenger }) => {
        const startPollingSpy = vi.spyOn(bridgeController, 'startPolling');
        messengerCallMock.mockImplementation(
          (...args: Parameters<BridgeControllerMessenger['call']>) => {
            switch (args[0]) {
              case 'AuthenticationController:getBearerToken':
                return 'AUTH_TOKEN';
              default:
                return {
                  address: '0x141d32a89a1e0a5Ef360034a2f60a4B917c18838',
                  provider: vi.fn(),
                  currentCurrency: 'usd',
                  currencyRates: {},
                  marketData: {},
                  conversionRates: {},
                } as never;
            }
          },
        );
        vi.spyOn(selectors, 'selectIsAssetExchangeRateInState').mockReturnValue(
          true,
        );

        vi.spyOn(balanceUtils, 'hasSufficientBalance').mockResolvedValue(true);
        const fetchBridgeQuotesSpy = vi
          .spyOn(fetchUtils, 'fetchBridgeQuotes')
          .mockImplementationOnce(async () => {
            return await new Promise((resolve) => {
              return setTimeout(() => {
                resolve({
                  quotes: mockBridgeQuotesNativeErc20EthV1,
                  validationFailures: [],
                });
              }, 5000);
            });
          });

        const quoteParams = {
          srcChainId: '0x1',
          destChainId: '0xa',
          srcTokenAddress: '0x0000000000000000000000000000000000000000',
          destTokenAddress: '0x141d32a89a1e0a5Ef360034a2f60a4B917c18838',
          srcTokenAmount: '1000000000000000000',
          walletAddress: '0x141d32a89a1e0a5Ef360034a2f60a4B917c18838',
          slippage: 0.5,
        };

        await rootMessenger.call(
          'BridgeController:updateBridgeQuoteRequestParams',
          quoteParams,
          metricsContext,
        );

        await advanceToNthTimerThenFlush();

        expect(startPollingSpy).toHaveBeenCalledTimes(1);
        expect(fetchBridgeQuotesSpy).toHaveBeenCalledTimes(1);
        expect(fetchBridgeQuotesSpy.mock.calls[0][3]).toBe('AUTH_TOKEN');
      },
    );
  });

  it.each([
    [
      'should append l1GasFees if srcChain is 10 and srcToken is erc20',
      mockBridgeQuotesErc20NativeV1,
      ['0x2', '0x1'],
      [6, 12],
    ],
    [
      'should append l1GasFees if srcChain is 10 and srcToken is native',
      mockBridgeQuotesNativeErc20V1,
      ['0x1', '0x1'],
      [2, 2],
    ],
    [
      'should not append l1GasFees if srcChain is not 10',
      mockBridgeQuotesNativeErc20EthV1,
      [],
      [2, 0],
    ],
    [
      'should filter out quote if getL1Fees returns undefined',
      mockBridgeQuotesErc20NativeV1,
      ['0x2', undefined],
      [5, 12],
    ],
    [
      'should filter out quote if L1 fee calculation fails',
      mockBridgeQuotesErc20NativeV1,
      ['0x2', '0x1', 'L1 gas fee calculation failed'],
      [5, 11],
    ],
  ])(
    'updateBridgeQuoteRequestParams: %s',
    async (
      _testTitle: string,
      quoteResponse: QuoteResponseV1[],
      [totalL1GasFeesInHexWei, tradeL1GasFeesInHexWei, tradeL1GasFeeError]: (
        | string
        | undefined
      )[],
      [expectedQuotesLength, expectedGetLayer1GasFeeMockCallCount]: number[],
    ) => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(vi.fn());
      vi.useFakeTimers();
      await withController(
        async ({ controller: bridgeController, rootMessenger }) => {
          const stopAllPollingSpy = vi.spyOn(
            bridgeController,
            'stopAllPolling',
          );
          const startPollingSpy = vi.spyOn(bridgeController, 'startPolling');
          const hasSufficientBalanceSpy = vi
            .spyOn(balanceUtils, 'hasSufficientBalance')
            .mockResolvedValue(false);
          messengerCallMock.mockImplementation(
            (...args: Parameters<BridgeControllerMessenger['call']>) => {
              switch (args[0]) {
                case 'AuthenticationController:getBearerToken':
                  return 'AUTH_TOKEN';
                default:
                  return {
                    address: '0x123',
                    provider: vi.fn(),
                  } as never;
              }
            },
          );

          for (const [index, quote] of quoteResponse.entries()) {
            if (tradeL1GasFeeError && index === 0) {
              getLayer1GasFeeMock.mockRejectedValueOnce(
                new Error(tradeL1GasFeeError),
              );
              continue;
            }

            if (quote.approval) {
              getLayer1GasFeeMock.mockResolvedValueOnce('0x1');
            }

            if (tradeL1GasFeesInHexWei === undefined && index === 0) {
              getLayer1GasFeeMock.mockResolvedValueOnce(undefined);
              continue;
            }
            getLayer1GasFeeMock.mockResolvedValueOnce(
              tradeL1GasFeesInHexWei ?? '0x1',
            );
          }

          const fetchBridgeQuotesSpy = vi
            .spyOn(fetchUtils, 'fetchBridgeQuotes')
            .mockImplementationOnce(async () => {
              return await new Promise((resolve) => {
                return setTimeout(() => {
                  resolve({
                    quotes: quoteResponse,
                    validationFailures: [],
                  });
                }, 1000);
              });
            });

          const quoteParams = {
            srcChainId: '0xa',
            destChainId: '0x1',
            srcTokenAddress: '0x4200000000000000000000000000000000000006',
            destTokenAddress: '0x0000000000000000000000000000000000000000',
            srcTokenAmount: '991250000000000000',
            walletAddress: 'eip:id/id:id/0x123',
            slippage: 0.5,
          };
          const quoteRequest = {
            ...quoteParams,
          };
          await rootMessenger.call(
            'BridgeController:updateBridgeQuoteRequestParams',
            quoteParams,
            metricsContext,
          );

          expect(stopAllPollingSpy).toHaveBeenCalledTimes(1);
          expect(startPollingSpy).toHaveBeenCalledTimes(1);
          expect(hasSufficientBalanceSpy).toHaveBeenCalledTimes(1);
          expect(startPollingSpy).toHaveBeenCalledWith({
            quoteRequests: [
              {
                ...quoteRequest,
                insufficientBal: true,
                resetApproval: false,
              },
            ],
            context: metricsContext,
          });

          expect(bridgeController.state).toStrictEqual(
            expect.objectContaining({
              quoteRequest: [expect.objectContaining(quoteRequest)],
              quotes: DEFAULT_BRIDGE_CONTROLLER_STATE.quotes,
              quotesLastFetched:
                DEFAULT_BRIDGE_CONTROLLER_STATE.quotesLastFetched,
              quotesLoadingStatus: RequestStatus.LOADING,
            }),
          );

          // Loading state
          vi.advanceTimersByTime(500);
          await flushPromises();
          expect(fetchBridgeQuotesSpy).toHaveBeenCalledTimes(1);
          expect(fetchBridgeQuotesSpy).toHaveBeenCalledWith(
            {
              ...quoteRequest,
              insufficientBal: true,
              resetApproval: false,
            },
            expect.any(AbortSignal),
            BridgeClientId.EXTENSION,
            'AUTH_TOKEN',
            mockFetchFn,
            BRIDGE_PROD_API_BASE_URL,
            FeatureId.UNIFIED_SWAP_BRIDGE,
            '13.7.0',
          );
          expect(bridgeController.state.quotesLastFetched).toBeCloseTo(
            Date.now() - 500,
          );

          expect(bridgeController.state).toStrictEqual(
            expect.objectContaining({
              quoteRequest: [
                {
                  ...quoteRequest,
                  insufficientBal: true,
                  resetApproval: false,
                },
              ],
              quotes: [],
              quotesLoadingStatus: 0,
            }),
          );

          // After first fetch
          vi.advanceTimersByTime(1500);
          await flushPromises();
          const { quotes } = bridgeController.state;
          expect(quotes).toHaveLength(expectedQuotesLength);
          expect(bridgeController.state).toStrictEqual(
            expect.objectContaining({
              quoteRequest: [
                {
                  ...quoteRequest,
                  insufficientBal: true,
                  resetApproval: false,
                },
              ],
              quotesLoadingStatus: 1,
              quotesRefreshCount: 1,
            }),
          );
          quotes.forEach((quote) => {
            const expectedQuote = {
              ...quote,
              l1GasFeesInHexWei: totalL1GasFeesInHexWei,
            };
            // eslint-disable-next-line vitest/prefer-strict-equal
            expect(quote).toEqual(expectedQuote);
          });

          const firstFetchTime = bridgeController.state.quotesLastFetched;
          expect(firstFetchTime).toBeGreaterThan(0);

          expect(getLayer1GasFeeMock).toHaveBeenCalledTimes(
            expectedGetLayer1GasFeeMockCallCount,
          );

          expect(errorSpy).toHaveBeenCalledTimes(tradeL1GasFeeError ? 1 : 0);
        },
      );
    },
  );

  it('should handle errors from fetchBridgeQuotes', async () => {
    vi.useFakeTimers();
    await withController(
      async ({ controller: bridgeController, rootMessenger }) => {
        const fetchBridgeQuotesSpy = vi.spyOn(fetchUtils, 'fetchBridgeQuotes');
        messengerCallMock.mockReturnValue({
          address: '0x123',
          provider: vi.fn(),
        });

        vi.spyOn(balanceUtils, 'hasSufficientBalance').mockResolvedValue(true);

        const consoleLogSpy = vi
          .spyOn(console, 'log')
          .mockImplementationOnce(vi.fn());

        // Fetch throws unknown Error
        fetchBridgeQuotesSpy.mockImplementationOnce(async () => {
          return await new Promise((_resolve, reject) => {
            return setTimeout(() => {
              reject(new Error('Other error'));
            }, 1000);
          });
        });

        // Fetch succeeds
        fetchBridgeQuotesSpy.mockImplementationOnce(async () => {
          return await new Promise((resolve) => {
            return setTimeout(() => {
              resolve({
                quotes: mockBridgeQuotesNativeErc20EthV1,
                validationFailures: [],
              });
            }, 1000);
          });
        });

        // Fetch throws string error
        fetchBridgeQuotesSpy.mockImplementationOnce(async () => {
          return await new Promise((_resolve, reject) => {
            return setTimeout(() => {
              // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
              reject('Test error');
            }, 1000);
          });
        });

        const quoteParams = {
          srcChainId: '0xa',
          destChainId: '0x1',
          srcTokenAddress: '0x4200000000000000000000000000000000000006',
          destTokenAddress: '0x0000000000000000000000000000000000000000',
          srcTokenAmount: '991250000000000000',
          walletAddress: 'eip:id/id:id/0x123',
        };

        await rootMessenger.call(
          'BridgeController:updateBridgeQuoteRequestParams',
          quoteParams,
          metricsContext,
        );

        // Advance timers to trigger fetch
        vi.advanceTimersToNextTimer();
        await flushPromises();
        vi.advanceTimersToNextTimer();
        await flushPromises();
        // Verify state wasn't updated due to abort
        expect(bridgeController.state.quoteFetchError).toBe('Other error');
        expect(bridgeController.state.quotesLoadingStatus).toBe(
          RequestStatus.ERROR,
        );
        expect(bridgeController.state.quotes).toStrictEqual([]);

        // Verify state is reset
        rootMessenger.call('BridgeController:resetState');
        expect(bridgeController.state.quoteFetchError).toBeNull();
        expect(bridgeController.state.quotesLoadingStatus).toBeNull();
        expect(bridgeController.state.quotes).toStrictEqual([]);

        // Verify quotes are fetched
        await rootMessenger.call(
          'BridgeController:updateBridgeQuoteRequestParams',
          quoteParams,
          metricsContext,
        );

        vi.advanceTimersToNextTimer();
        await flushPromises();
        vi.advanceTimersByTime(10000);
        await flushPromises();
        const { quotes, quotesLastFetched, ...stateWithoutQuotes } =
          bridgeController.state;

        expect(stateWithoutQuotes).toMatchSnapshot();
        expect(quotes).toStrictEqual(getMockBridgeQuotesNativeErc20EthV2());
        expect(quotesLastFetched).toBeCloseTo(Date.now() - 10000);

        vi.advanceTimersByTime(10000);
        await flushPromises();
        const {
          quotes: quotes2,
          quotesLastFetched: quotesLastFetched2,
          ...stateWithoutQuotes2
        } = bridgeController.state;

        expect(stateWithoutQuotes2).toMatchSnapshot();
        expect(quotes2).toStrictEqual(getMockBridgeQuotesNativeErc20EthV2());

        expect(quotesLastFetched2).toBe(quotesLastFetched);
        expect(consoleLogSpy).toHaveBeenCalledTimes(1);
        expect(consoleLogSpy).toHaveBeenCalledWith(
          'Failed to fetch bridge quotes',
          new Error('Other error'),
        );
      },
    );
  });

  it('returns early on AbortError without updating post-fetch state', async () => {
    vi.useFakeTimers();
    await withController(
      async ({ controller: bridgeController, rootMessenger }) => {
        const abortError = new Error('Aborted');
        // Make it look like an AbortError to hit the early return
        // eslint-disable-next-line @typescript-eslint/ban-ts-comment
        // @ts-ignore
        abortError.name = 'AbortError';

        const fetchBridgeQuotesSpy = vi
          .spyOn(fetchUtils, 'fetchBridgeQuotes')
          .mockImplementationOnce(
            async () =>
              await new Promise((_resolve, reject) => {
                setTimeout(() => reject(abortError), 1000);
              }),
          );

        // Minimal messenger/env setup to allow polling to start
        messengerCallMock.mockReturnValue({
          address: '0x123',
          provider: vi.fn(),
          currencyRates: {},
          marketData: {},
          conversionRates: {},
        });

        vi.spyOn(balanceUtils, 'hasSufficientBalance').mockResolvedValue(true);

        const quoteParams = {
          srcChainId: '0x1',
          destChainId: '0xa',
          srcTokenAddress: '0x0000000000000000000000000000000000000000',
          destTokenAddress: '0x123',
          srcTokenAmount: '1000000000000000000',
          walletAddress: '0x123',
          slippage: 0.5,
        };

        await rootMessenger.call(
          'BridgeController:updateBridgeQuoteRequestParams',
          quoteParams,
          metricsContext,
        );

        // Trigger the fetch + abort rejection
        await vi.advanceTimersByTimeAsync(1000);

        // Early return path: no post-fetch updates
        expect(fetchBridgeQuotesSpy).toHaveBeenCalledTimes(1);
        expect(bridgeController.state.quoteFetchError).toBeNull();
        expect(bridgeController.state.quotesLoadingStatus).toBe(
          RequestStatus.LOADING,
        );
        expect(bridgeController.state.quotesLastFetched).toBeCloseTo(
          Date.now() - 1000,
        );
        expect(bridgeController.state.quotesRefreshCount).toBe(0);
        expect(bridgeController.state.quotes).toStrictEqual([]);
      },
    );
  });

  it.each([
    [
      'should append solanaFees for Solana quotes',
      mockBridgeQuotesSolErc20V1,
      [],
      2,
      '0.000005000', // SOL amount (5000 lamports)
      '300',
    ],
    [
      'should not append solanaFees if selected account is not a snap',
      mockBridgeQuotesSolErc20V1,
      [],
      2,
      undefined,
      '0',
      true,
    ],
    [
      'should handle mixed Solana and non-Solana quotes by not appending fees',
      [...mockBridgeQuotesSolErc20V1, ...mockBridgeQuotesErc20NativeV1],
      [],
      8,
      undefined,
      '1',
    ],
    [
      'should handle malformed quotes',
      [...mockBridgeQuotesSolErc20V1, ...mockBridgeQuotesErc20NativeV1],
      [
        'socket|quote.srcAsset.decimals',
        'socket|quote.destAsset.address',
        'lifi|quote.srcAsset.decimals',
      ],
      8,
      undefined,
      '1',
    ],
  ])(
    'updateBridgeQuoteRequestParams: %s',
    async (
      _testTitle: string,
      quoteResponse: QuoteResponseV1[],
      validationFailures: string[],
      expectedQuotesLength: number,
      expectedFees: string | undefined,
      expectedMinBalance: string | undefined,
      isEvmAccount = false,
    ) => {
      vi.useFakeTimers();
      await withController(
        async ({ controller: bridgeController, rootMessenger }) => {
          const stopAllPollingSpy = vi.spyOn(
            bridgeController,
            'stopAllPolling',
          );
          const startPollingSpy = vi.spyOn(bridgeController, 'startPolling');
          const hasSufficientBalanceSpy = vi
            .spyOn(balanceUtils, 'hasSufficientBalance')
            .mockResolvedValue(false);

          messengerCallMock.mockImplementation(
            (
              ...args: Parameters<BridgeControllerMessenger['call']>
            ): ReturnType<BridgeControllerMessenger['call']> => {
              const [actionType, params] = args;

              if (actionType === 'AuthenticationController:getBearerToken') {
                return 'AUTH_TOKEN';
              }

              if (actionType === 'AccountsController:getAccountByAddress') {
                if (isEvmAccount) {
                  return {
                    type: EthAccountType.Eoa,
                    id: 'account1',
                    scopes: [EthScope.Eoa],
                    methods: [],
                    address: '0x123',
                    metadata: {
                      name: 'Account 1',
                      importTime: 1717334400,
                      keyring: {
                        type: 'Keyring',
                      },
                    },
                    options: {
                      scope: 'mainnet',
                    },
                  };
                }
                return {
                  type: SolAccountType.DataAccount,
                  id: 'account1',
                  scopes: [SolScope.Mainnet],
                  methods: [],
                  address: '0x123',
                  metadata: {
                    name: 'Account 1',
                    importTime: 1717334400,
                    keyring: {
                      type: 'Keyring',
                    },
                    snap: {
                      id: 'npm:@metamask/solana-snap',
                    },
                  },
                  options: {
                    scope: SolScope.Mainnet,
                  },
                };
              }

              if (actionType === 'SnapController:handleRequest') {
                return new Promise((resolve) => {
                  if (
                    (params as { handler: string })?.handler ===
                    'onProtocolRequest'
                  ) {
                    return setTimeout(() => {
                      resolve(expectedMinBalance);
                    }, 200);
                  }
                  if (
                    (params as { handler: string })?.handler ===
                      'onClientRequest' &&
                    (params as { request?: { method: string } })?.request
                      ?.method === 'computeFee'
                  ) {
                    return setTimeout(() => {
                      resolve([
                        {
                          type: 'base',
                          asset: {
                            unit: 'SOL',
                            type: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/token:11111111111111111111111111111111',
                            amount: expectedFees ?? '0',
                            fungible: true,
                          },
                        },
                      ]);
                    }, 100);
                  }
                  return setTimeout(() => {
                    resolve({ value: expectedFees });
                  }, 100);
                });
              }
              return {
                provider: vi.fn() as never,
              } as never;
            },
          );

          const fetchBridgeQuotesSpy = vi
            .spyOn(fetchUtils, 'fetchBridgeQuotes')
            .mockImplementation(async () => {
              return await new Promise((resolve) => {
                return setTimeout(() => {
                  resolve({
                    quotes: quoteResponse,
                    validationFailures,
                  });
                }, 1000);
              });
            });

          const quoteParams = {
            srcChainId: SolScope.Mainnet,
            destChainId: '1',
            srcTokenAddress: 'NATIVE',
            destTokenAddress: '0x0000000000000000000000000000000000000000',
            srcTokenAmount: '1000000',
            walletAddress: '0x123',
            destWalletAddress: '0x5342',
            slippage: 0.5,
          };

          await rootMessenger.call(
            'BridgeController:updateBridgeQuoteRequestParams',
            quoteParams,
            metricsContext,
          );

          expect(stopAllPollingSpy).toHaveBeenCalledTimes(1);
          expect(startPollingSpy).toHaveBeenCalledTimes(1);
          expect(hasSufficientBalanceSpy).not.toHaveBeenCalled();

          // Loading state
          vi.advanceTimersByTime(201);
          await flushPromises();

          // Wait for JWT token retrieval
          if (!isEvmAccount) {
            vi.advanceTimersToNextTimer();
            await flushPromises();
          }

          expect(bridgeController.state).toStrictEqual(
            expect.objectContaining({
              quotesLoadingStatus: RequestStatus.LOADING,
              quotes: [],
              minimumBalanceForRentExemptionInLamports: expectedMinBalance,
            }),
          );
          vi.advanceTimersByTime(295);
          await flushPromises();
          expect(fetchBridgeQuotesSpy).toHaveBeenCalledTimes(1);

          // After fetch completes
          vi.advanceTimersByTime(2601);
          await flushPromises();

          vi.advanceTimersByTime(100);
          await flushPromises();
          const { quotes } = bridgeController.state;
          expect(quotes).toHaveLength(expectedQuotesLength);
          expect(bridgeController.state).toStrictEqual(
            expect.objectContaining({
              quotesLoadingStatus: RequestStatus.FETCHED,
              quotesRefreshCount: 1,
            }),
          );

          // Verify non-EVM fees
          quotes.forEach((quote) => {
            expect(quote.nonEvmFeesInNative).toBe(
              isSolanaChainId(quote.chainId) ? expectedFees : undefined,
            );
          });

          // Verify snap interaction
          const snapCalls = messengerCallMock.mock.calls.filter(
            ([methodName]) => methodName === 'SnapController:handleRequest',
          );

          expect(snapCalls).toMatchSnapshot();

          // Verify validation failure tracking
          expect(trackMetaMetricsFn).toHaveBeenCalledTimes(
            6 + (validationFailures.length ? 1 : 0),
          );
          expect(
            trackMetaMetricsFn.mock.calls.filter(
              ([eventName]) =>
                eventName === UnifiedSwapBridgeEventName.QuotesValidationFailed,
            ),
          ).toMatchSnapshot();
        },
      );
    },
  );

  it('should handle BTC chain fees correctly', async () => {
    vi.useFakeTimers();
    await withController(
      async ({ controller: bridgeController, rootMessenger }) => {
        // Use the actual Solana mock which already has string trade type
        const btcQuoteResponse = mockBridgeQuotesSolErc20V1.map((quote) => ({
          ...quote,
          quote: {
            ...quote.quote,
            srcChainId: ChainId.BTC,
          },
        }));

        messengerCallMock.mockImplementation(
          (
            ...args: Parameters<BridgeControllerMessenger['call']>
          ): ReturnType<BridgeControllerMessenger['call']> => {
            const [actionType, params] = args;

            if (actionType === 'AccountsController:getAccountByAddress') {
              return {
                type: 'btc:p2wpkh',
                id: 'btc-account-1',
                scopes: [BtcScope.Mainnet],
                methods: [],
                address: 'bc1q...',
                metadata: {
                  name: 'BTC Account 1',
                  importTime: 1717334400,
                  keyring: {
                    type: 'Snap Keyring',
                  },
                  snap: {
                    id: 'btc-snap-id',
                    name: 'BTC Snap',
                  },
                },
              } as never;
            }

            if (actionType === 'SnapController:handleRequest') {
              return new Promise((resolve) => {
                if (
                  (params as { handler: string })?.handler ===
                    'onClientRequest' &&
                  (params as { request?: { method: string } })?.request
                    ?.method === 'computeFee'
                ) {
                  return setTimeout(() => {
                    resolve([
                      {
                        type: 'priority',
                        asset: {
                          unit: 'BTC',
                          type: 'bip122:000000000019d6689c085ae165831e93/slip44:0',
                          amount: '0.00005', // BTC fee
                          fungible: true,
                        },
                      },
                    ]);
                  }, 100);
                }
                return setTimeout(() => {
                  resolve('5000');
                }, 200);
              });
            }

            return {
              provider: vi.fn() as never,
            } as never;
          },
        );

        vi.spyOn(fetchUtils, 'fetchBridgeQuotes').mockResolvedValue({
          quotes: btcQuoteResponse,
          validationFailures: [],
        });

        const quoteParams = {
          srcChainId: ChainId.BTC.toString(),
          destChainId: '1',
          srcTokenAddress: 'NATIVE',
          destTokenAddress: '0x0000000000000000000000000000000000000000',
          srcTokenAmount: '100000', // satoshis
          walletAddress: 'bc1q...',
          destWalletAddress: '0x5342',
          slippage: 0.5,
        };

        await rootMessenger.call(
          'BridgeController:updateBridgeQuoteRequestParams',
          quoteParams,
          metricsContext,
        );

        // Wait for polling to start
        vi.advanceTimersByTime(201);
        await flushPromises();

        // Wait for fetch to trigger
        vi.advanceTimersByTime(295);
        await flushPromises();

        // Wait for fetch to complete
        vi.advanceTimersByTime(2601);
        await flushPromises();

        // Final wait for fee calculation
        vi.advanceTimersByTime(100);
        await flushPromises();

        const { quotes } = bridgeController.state;
        expect(quotes).toHaveLength(2); // mockBridgeQuotesSolErc20V1 has 2 quotes
        expect(quotes[0].nonEvmFeesInNative).toBe('0.00005'); // BTC fee as-is
        expect(quotes[1].nonEvmFeesInNative).toBe('0.00005'); // BTC fee as-is
      },
    );
  });

  it('should catch BTC chain fees errors and return undefined fees', async () => {
    vi.useFakeTimers();
    await withController(
      async ({ controller: bridgeController, rootMessenger }) => {
        // Use the actual Solana mock which already has string trade type
        const btcQuoteResponse = mockBridgeQuotesSolErc20V1.map((quote) => ({
          ...quote,
          quoteId: quote.quote.requestId,
          quote: {
            ...quote.quote,
            srcChainId: ChainId.BTC,
          },
        }));

        const consoleErrorSpy = vi
          .spyOn(console, 'error')
          .mockImplementation(vi.fn());

        messengerCallMock.mockImplementation(
          (
            ...args: Parameters<BridgeControllerMessenger['call']>
          ): ReturnType<BridgeControllerMessenger['call']> => {
            const [actionType] = args;

            if (actionType === 'AccountsController:getAccountByAddress') {
              return {
                type: 'btc:p2wpkh',
                id: 'btc-account-1',
                scopes: [BtcScope.Mainnet],
                methods: [],
                address: 'bc1q...',
                metadata: {
                  name: 'BTC Account 1',
                  importTime: 1717334400,
                  keyring: {
                    type: 'Snap Keyring',
                  },
                  snap: {
                    id: 'btc-snap-id',
                    name: 'BTC Snap',
                  },
                },
              } as never;
            }

            if (actionType === 'SnapController:handleRequest') {
              return new Promise((_resolve, reject) => {
                reject(new Error('Failed to compute fees'));
              });
            }

            return {
              provider: vi.fn() as never,
            } as never;
          },
        );

        vi.spyOn(fetchUtils, 'fetchBridgeQuotes').mockResolvedValue({
          quotes: btcQuoteResponse,
          validationFailures: [],
        });

        const quoteParams = {
          srcChainId: ChainId.BTC.toString(),
          destChainId: '1',
          srcTokenAddress: 'NATIVE',
          destTokenAddress: '0x0000000000000000000000000000000000000000',
          srcTokenAmount: '100000', // satoshis
          walletAddress: 'bc1q...',
          destWalletAddress: '0x5342',
          slippage: 0.5,
        };

        await rootMessenger.call(
          'BridgeController:updateBridgeQuoteRequestParams',
          quoteParams,
          metricsContext,
        );

        // Wait for polling to start
        vi.advanceTimersByTime(201);
        await flushPromises();

        // Wait for fetch to trigger
        vi.advanceTimersByTime(295);
        await flushPromises();

        // Wait for fetch to complete
        vi.advanceTimersByTime(2601);
        await flushPromises();

        // Final wait for fee calculation
        vi.advanceTimersByTime(100);
        await flushPromises();

        const { quotes } = bridgeController.state;
        expect(quotes).toHaveLength(2); // mockBridgeQuotesSolErc20V1 has 2 quotes
        expect(quotes[0].nonEvmFeesInNative).toBeUndefined();
        expect(quotes[1].nonEvmFeesInNative).toBeUndefined();
        expect(consoleErrorSpy).toHaveBeenCalledTimes(2);
        expect(consoleErrorSpy).toHaveBeenCalledWith(
          'Failed to compute non-EVM fees for quote 5cb5a527-d4e4-4b5e-b753-136afc3986d3',
          new Error('Failed to compute fees'),
        );
        expect(consoleErrorSpy).toHaveBeenCalledWith(
          'Failed to compute non-EVM fees for quote 12c94d29-4b5c-4aee-92de-76eee4172d3d',
          new Error('Failed to compute fees'),
        );
      },
    );
  });

  describe('getLocation and setLocation', () => {
    it('returns Unknown by default and updates after setLocation', async () => {
      await withController(async ({ rootMessenger }) => {
        expect(rootMessenger.call('BridgeController:getLocation')).toBe(
          MetaMetricsSwapsEventSource.Unknown,
        );

        rootMessenger.call(
          'BridgeController:setLocation',
          MetaMetricsSwapsEventSource.TokenView,
        );

        expect(rootMessenger.call('BridgeController:getLocation')).toBe(
          MetaMetricsSwapsEventSource.TokenView,
        );

        rootMessenger.call(
          'BridgeController:setLocation',
          BatchSellMetricsLocation.AssetPicker,
        );

        expect(rootMessenger.call('BridgeController:getLocation')).toBe(
          BatchSellMetricsLocation.AssetPicker,
        );
      });
    });
  });

  describe('trackUnifiedSwapBridgeEvent client-side calls', () => {
    beforeEach(() => {
      vi.clearAllMocks();
      messengerCallMock.mockImplementationOnce(
        (): ReturnType<BridgeControllerMessenger['call']> => {
          return {
            provider: vi.fn() as never,
            rpcUrl: 'https://mainnet.infura.io/v3/123',
            configuration: {
              chainId: 'eip155:1',
            },
          } as never;
        },
      );
      messengerCallMock.mockImplementationOnce(
        (): ReturnType<BridgeControllerMessenger['call']> => {
          return {
            provider: vi.fn() as never,
            rpcUrl: 'https://mainnet.infura.io/v3/123',
            configuration: {
              chainId: 'eip155:1',
            },
          } as never;
        },
      );
      messengerCallMock.mockImplementationOnce(
        (): ReturnType<BridgeControllerMessenger['call']> => {
          return {
            type: EthAccountType.Eoa,
            id: 'account1',
            scopes: [EthScope.Eoa],
            methods: [],
            address: '0x123',
            metadata: {
              name: 'Account 1',
              importTime: 1717334400,
              keyring: {
                type: 'Keyring',
              },
            },
            options: {
              scope: 'mainnet',
            },
          };
        },
      );
    });

    it.each([
      {
        featureId: FeatureId.LIMIT_ORDER,
        expectedQuotesRequestedEvent: 'Advanced Order Quotes Requested',
      },
      {
        featureId: FeatureId.RECURRING_ORDER,
        expectedQuotesRequestedEvent: 'Advanced Order Quotes Requested',
      },
      {
        featureId: FeatureId.UNIFIED_SWAP_BRIDGE,
        expectedQuotesRequestedEvent: 'Unified SwapBridge Quotes Requested',
      },
    ])(
      'publishes QuotesRequested for $featureId using the expected event category',
      async ({ featureId, expectedQuotesRequestedEvent }) => {
        await withController(async ({ controller }) => {
          vi.spyOn(controller, 'fetchQuotes').mockResolvedValue([]);
          await controller._executePoll({
            quoteRequests: [
              {
                srcChainId: 1,
                destChainId: 1,
                srcTokenAddress: '0x0000000000000000000000000000000000000000',
                destTokenAddress: '0x0000000000000000000000000000000000000000',
                srcTokenAmount: '1',
                walletAddress: '0x123',
                gasIncluded: false,
                gasIncluded7702: false,
              },
            ],
            context: {
              ...metricsContext,
              feature_id: featureId,
            },
          });

          expect(trackMetaMetricsFn).toHaveBeenCalledWith(
            expectedQuotesRequestedEvent,
            expect.objectContaining({
              action_type: MetricsActionType.SWAPBRIDGE_V1,
              feature_id: featureId,
            }),
          );
        });
      },
    );

    it('publishes the caller-provided Advanced QuotesReceived name with the Unified payload', async () => {
      await withController(async ({ rootMessenger }) => {
        rootMessenger.call(
          'BridgeController:trackUnifiedSwapBridgeEvent',
          AdvancedOrderMetricsEventName.QuotesReceived,
          {
            warnings: [],
            usd_quoted_gas: 0,
            gas_included: false,
            gas_included_7702: false,
            quoted_time_minutes: 10,
            usd_quoted_return: 100,
            price_impact: 0,
            provider: 'provider_bridge',
            best_quote_provider: 'provider_bridge2',
            can_submit: true,
            usd_amount_source: 100,
            feature_id: FeatureId.RECURRING_ORDER,
          },
        );

        expect(trackMetaMetricsFn).toHaveBeenCalledWith(
          AdvancedOrderMetricsEventName.QuotesReceived,
          expect.objectContaining({
            action_type: MetricsActionType.SWAPBRIDGE_V1,
            feature_id: FeatureId.RECURRING_ORDER,
            quotes_count: 0,
            refresh_count: 0,
          }),
        );
      });
    });

    it('preserves a caller-provided Unified QuotesReceived name for recurring orders', async () => {
      await withController(async ({ rootMessenger }) => {
        rootMessenger.call(
          'BridgeController:trackUnifiedSwapBridgeEvent',
          UnifiedSwapBridgeEventName.QuotesReceived,
          {
            warnings: [],
            usd_quoted_gas: 0,
            gas_included: false,
            gas_included_7702: false,
            quoted_time_minutes: 10,
            usd_quoted_return: 100,
            price_impact: 0,
            provider: 'provider_bridge',
            best_quote_provider: 'provider_bridge2',
            can_submit: true,
            usd_amount_source: 100,
            feature_id: FeatureId.RECURRING_ORDER,
          },
        );

        expect(trackMetaMetricsFn).toHaveBeenCalledWith(
          UnifiedSwapBridgeEventName.QuotesReceived,
          expect.objectContaining({
            feature_id: FeatureId.RECURRING_ORDER,
          }),
        );
      });
    });

    it.each([
      {
        featureId: FeatureId.LIMIT_ORDER,
        expectedEventName: AdvancedOrderMetricsEventName.QuotesReceived,
      },
      {
        featureId: FeatureId.RECURRING_ORDER,
        expectedEventName: AdvancedOrderMetricsEventName.QuotesReceived,
      },
      {
        featureId: FeatureId.UNIFIED_SWAP_BRIDGE,
        expectedEventName: UnifiedSwapBridgeEventName.QuotesReceived,
      },
    ])(
      'publishes interrupted QuotesReceived for $featureId using the expected event category',
      async ({ featureId, expectedEventName }) => {
        await withController(
          {
            options: {
              state: {
                ...DEFAULT_BRIDGE_CONTROLLER_STATE,
                quotesLoadingStatus: RequestStatus.LOADING,
              },
            },
          },
          ({ controller }) => {
            controller.stopPollingForQuotes(undefined, {
              warnings: [],
              usd_quoted_gas: 0,
              gas_included: false,
              gas_included_7702: false,
              quoted_time_minutes: 10,
              usd_quoted_return: 100,
              price_impact: 0,
              provider: 'provider_bridge',
              best_quote_provider: 'provider_bridge2',
              can_submit: true,
              usd_amount_source: 100,
              token_symbol_source: 'ETH',
              token_symbol_destination: 'USDC',
              feature_id: featureId,
            });

            expect(trackMetaMetricsFn).toHaveBeenCalledWith(
              expectedEventName,
              expect.objectContaining({
                action_type: MetricsActionType.SWAPBRIDGE_V1,
                feature_id: featureId,
              }),
            );
          },
        );
      },
    );

    it.each([
      {
        state: {
          ...DEFAULT_BRIDGE_CONTROLLER_STATE,
          quotesLoadingStatus: RequestStatus.LOADING,
        },
        context: undefined,
      },
      {
        state: {
          ...DEFAULT_BRIDGE_CONTROLLER_STATE,
          quotesLoadingStatus: RequestStatus.FETCHED,
        },
        context: {
          warnings: [],
          usd_quoted_gas: 0,
          gas_included: false,
          gas_included_7702: false,
          quoted_time_minutes: 10,
          usd_quoted_return: 100,
          price_impact: 0,
          provider: 'provider_bridge' as const,
          best_quote_provider: 'provider_bridge2' as const,
          can_submit: true,
          usd_amount_source: 100,
          token_symbol_source: 'ETH',
          token_symbol_destination: 'USDC',
          feature_id: FeatureId.RECURRING_ORDER,
        },
      },
    ])(
      'does not publish interrupted QuotesReceived without loading context',
      async ({ state, context }) => {
        await withController({ options: { state } }, ({ controller }) => {
          controller.stopPollingForQuotes(undefined, context);

          expect(trackMetaMetricsFn).not.toHaveBeenCalled();
        });
      },
    );

    it('should track the ButtonClicked event', async () => {
      await withController(async ({ rootMessenger }) => {
        // Ignore console.warn for this test bc there will be expected asset rate fetching warnings
        vi.spyOn(console, 'warn').mockImplementationOnce(vi.fn());
        // Add walletAddress to the quoteRequest because it's required for some events
        await rootMessenger.call(
          'BridgeController:updateBridgeQuoteRequestParams',
          {
            walletAddress: '0x123',
          },
          {
            stx_enabled: false,
            security_warnings: [],
            token_symbol_source: 'ETH',
            token_symbol_destination: 'USDC',
            usd_amount_source: 100,
            token_security_type_destination: null,
            feature_id: FeatureId.QUICK_BUY_FOLLOW_TRADING,
          },
        );
        vi.clearAllMocks();
        rootMessenger.call(
          'BridgeController:trackUnifiedSwapBridgeEvent',
          UnifiedSwapBridgeEventName.ButtonClicked,
          {
            location: MetaMetricsSwapsEventSource.MainView,
            token_symbol_source: 'ETH',
            token_symbol_destination: null,
            feature_id: FeatureId.QUICK_BUY_FOLLOW_TRADING,
          },
        );
        expect(trackMetaMetricsFn).toHaveBeenCalledTimes(1);

        expect(trackMetaMetricsFn.mock.calls).toMatchSnapshot();
      });
    });

    it('should track the PageViewed event', async () => {
      await withController(async ({ rootMessenger }) => {
        // Ignore console.warn for this test bc there will be expected asset rate fetching warnings
        vi.spyOn(console, 'warn').mockImplementationOnce(vi.fn());
        // Add walletAddress to the quoteRequest because it's required for some events
        await rootMessenger.call(
          'BridgeController:updateBridgeQuoteRequestParams',
          {
            walletAddress: '0x123',
          },
          {
            stx_enabled: false,
            security_warnings: [],
            token_symbol_source: 'ETH',
            token_symbol_destination: 'USDC',
            usd_amount_source: 100,
            token_security_type_destination: null,
            feature_id: FeatureId.QUICK_BUY_FOLLOW_TRADING,
          },
        );
        vi.clearAllMocks();
        rootMessenger.call(
          'BridgeController:trackUnifiedSwapBridgeEvent',
          UnifiedSwapBridgeEventName.PageViewed,
          { feature_id: FeatureId.QUICK_BUY_TOKEN_DETAILS },
        );
        expect(trackMetaMetricsFn).toHaveBeenCalledTimes(1);

        expect(trackMetaMetricsFn.mock.calls).toMatchSnapshot();
      });
    });

    it('should track Batch Sell token page events with client chain ids', async () => {
      await withController(async ({ rootMessenger }) => {
        const chainIdSource = formatChainIdToCaip(ChainId.POLYGON);
        const chainIdDestination = formatChainIdToCaip(ChainId.BASE);
        const sourceTokenAddresses = [
          'eip155:137/erc20:0x1111111111111111111111111111111111111111',
          'eip155:137/erc20:0x2222222222222222222222222222222222222222',
        ] satisfies CaipAssetType[];
        const sourceTokenSymbols = ['LINK', 'UNI'];

        rootMessenger.call(
          'BridgeController:trackUnifiedSwapBridgeEvent',
          BatchSellMetricsEventName.BatchSellTokenPageViewed,
          {
            chain_id_source: chainIdSource,
            chain_id_destination: chainIdDestination,
            location: BatchSellMetricsLocation.TradeMenu,
          },
        );
        rootMessenger.call(
          'BridgeController:trackUnifiedSwapBridgeEvent',
          BatchSellMetricsEventName.BatchSellTokenPageContinueClicked,
          {
            chain_id_source: chainIdSource,
            chain_id_destination: chainIdDestination,
            location: BatchSellMetricsLocation.AssetPicker,
            source_token_symbols: sourceTokenSymbols,
            source_token_addresses: sourceTokenAddresses,
          },
        );

        expect(trackMetaMetricsFn).toHaveBeenNthCalledWith(
          1,
          BatchSellMetricsEventName.BatchSellTokenPageViewed,
          {
            chain_id_source: chainIdSource,
            chain_id_destination: chainIdDestination,
            location: BatchSellMetricsLocation.TradeMenu,
          },
        );
        expect(trackMetaMetricsFn).toHaveBeenNthCalledWith(
          2,
          BatchSellMetricsEventName.BatchSellTokenPageContinueClicked,
          {
            chain_id_source: chainIdSource,
            chain_id_destination: chainIdDestination,
            location: BatchSellMetricsLocation.AssetPicker,
            source_token_count: sourceTokenAddresses.length,
            source_token_symbols: sourceTokenSymbols,
            source_token_addresses: sourceTokenAddresses,
          },
        );
      });
    });

    it('should track Batch Sell quote page events with selected token metadata', async () => {
      await withController(async ({ rootMessenger }) => {
        await rootMessenger.call(
          'BridgeController:updateBridgeQuoteRequestParams',
          {
            walletAddress: '0x123',
            srcChainId: ChainId.OPTIMISM,
            destChainId: ChainId.OPTIMISM,
          },
          {
            stx_enabled: false,
            security_warnings: [],
            token_symbol_source: 'ETH',
            token_symbol_destination: 'USDC',
            usd_amount_source: 100,
            token_security_type_destination: null,
            feature_id: FeatureId.BATCH_SELL,
          },
        );
        vi.clearAllMocks();

        const chainIdSource = formatChainIdToCaip(ChainId.POLYGON);
        const chainIdDestination = formatChainIdToCaip(ChainId.BASE);
        const sourceTokenAddresses = [
          'eip155:137/erc20:0x1111111111111111111111111111111111111111',
          'eip155:137/erc20:0x2222222222222222222222222222222222222222',
        ] satisfies CaipAssetType[];
        const destinationTokenAddress =
          'eip155:8453/erc20:0x3333333333333333333333333333333333333333' satisfies CaipAssetType;
        const sharedProperties = {
          location: BatchSellMetricsLocation.Deeplink,
          source_token_symbols: ['WETH', 'OP'],
          source_token_addresses: sourceTokenAddresses,
          destination_token_symbol: 'USDC',
          destination_token_address: destinationTokenAddress,
          usd_amount_source_tokens: [10, 20],
          usd_amount_source_total: 30,
          source_token_slippages: [0.5, 1],
        };
        const properties = {
          chain_id_source: chainIdSource,
          chain_id_destination: chainIdDestination,
          ...sharedProperties,
        };
        const expectedProperties = {
          source_token_count: sourceTokenAddresses.length,
          ...properties,
        };

        rootMessenger.call(
          'BridgeController:trackUnifiedSwapBridgeEvent',
          BatchSellMetricsEventName.BatchSellQuotePageViewed,
          properties,
        );
        rootMessenger.call(
          'BridgeController:trackUnifiedSwapBridgeEvent',
          BatchSellMetricsEventName.BatchSellQuotePageReviewClicked,
          properties,
        );
        rootMessenger.call(
          'BridgeController:trackUnifiedSwapBridgeEvent',
          BatchSellMetricsEventName.BatchSellReviewModalSubmitted,
          {
            ...properties,
            usd_quoted_gas: 1,
            usd_quoted_return: 29,
          },
        );

        expect(trackMetaMetricsFn).toHaveBeenNthCalledWith(
          1,
          BatchSellMetricsEventName.BatchSellQuotePageViewed,
          expectedProperties,
        );
        expect(trackMetaMetricsFn).toHaveBeenNthCalledWith(
          2,
          BatchSellMetricsEventName.BatchSellQuotePageReviewClicked,
          expectedProperties,
        );
        expect(trackMetaMetricsFn).toHaveBeenNthCalledWith(
          3,
          BatchSellMetricsEventName.BatchSellReviewModalSubmitted,
          {
            ...expectedProperties,
            usd_quoted_gas: 1,
            usd_quoted_return: 29,
          },
        );
      });
    });

    it('should track the FiatCryptoToggleClicked event', async () => {
      await withController(async ({ rootMessenger, controller }) => {
        vi.spyOn(console, 'warn').mockImplementationOnce(vi.fn());
        await rootMessenger.call(
          'BridgeController:updateBridgeQuoteRequestParams',
          {
            walletAddress: '0x123',
          },
          {
            stx_enabled: false,
            security_warnings: [],
            token_symbol_source: 'ETH',
            token_symbol_destination: 'USDC',
            usd_amount_source: 100,
            token_security_type_destination: null,
            feature_id: FeatureId.QUICK_BUY_FOLLOW_TRADING,
          },
        );
        rootMessenger.call(
          'BridgeController:setInputPrimaryDenomination',
          'fiat_value',
        );
        expect(controller.state.inputPrimaryDenomination).toBe('fiat_value');
        vi.clearAllMocks();
        rootMessenger.call(
          'BridgeController:trackUnifiedSwapBridgeEvent',
          UnifiedSwapBridgeEventName.FiatCryptoToggleClicked,
          {
            location: MetaMetricsSwapsEventSource.MainView,
            previous_primary_denomination: 'token_amount',
            new_primary_denomination: 'fiat_value',
            token_symbol_source: 'ETH',
            token_symbol_destination: 'USDC',
            chain_id_source: formatChainIdToCaip(ChainId.ETH),
            chain_id_destination: formatChainIdToCaip(ChainId.ETH),
            token_address_source: formatAddressToAssetId('', ChainId.ETH),
            token_address_destination: formatAddressToAssetId(
              ETH_USDT_ADDRESS,
              ChainId.ETH,
            ),
            token_security_type_destination: null,
            swap_type: MetricsSwapType.SINGLE,
            feature_id: FeatureId.QUICK_BUY_FOLLOW_TRADING,
          },
        );
        expect(trackMetaMetricsFn).toHaveBeenCalledTimes(1);
        expect(trackMetaMetricsFn.mock.calls).toMatchSnapshot();
      });
    });

    it('should track InputChanged with an enum quick amount preset label', async () => {
      await withController(async ({ rootMessenger }) => {
        // Ignore console.warn for this test bc there will be expected asset rate fetching warnings
        vi.spyOn(console, 'warn').mockImplementationOnce(vi.fn());
        // Add walletAddress to the quoteRequest because it's required for some events
        await rootMessenger.call(
          'BridgeController:updateBridgeQuoteRequestParams',
          {
            walletAddress: '0x123',
          },
          {
            stx_enabled: false,
            security_warnings: [],
            token_symbol_source: 'ETH',
            token_symbol_destination: 'USDC',
            usd_amount_source: 100,
            token_security_type_destination: null,
            feature_id: FeatureId.QUICK_BUY_FOLLOW_TRADING,
          },
        );
        vi.clearAllMocks();
        rootMessenger.call(
          'BridgeController:trackUnifiedSwapBridgeEvent',
          UnifiedSwapBridgeEventName.InputChanged,
          {
            input: 'token_amount_source',
            input_value: '1',
            input_amount_preset: InputAmountPreset.PERCENT_90,
            feature_id: FeatureId.QUICK_BUY_FOLLOW_TRADING,
          },
        );

        expect(trackMetaMetricsFn).toHaveBeenCalledTimes(1);
        expect(trackMetaMetricsFn).toHaveBeenNthCalledWith(
          1,
          UnifiedSwapBridgeEventName.InputChanged,
          expect.objectContaining({
            input: 'token_amount_source',
            input_value: '1',
            input_amount_preset: InputAmountPreset.PERCENT_90,
            feature_id: FeatureId.QUICK_BUY_FOLLOW_TRADING,
          }),
        );
      });
    });

    it('should track InputChanged with arbitrary quick amount preset labels', async () => {
      await withController(async ({ rootMessenger }) => {
        // Ignore console.warn for this test bc there will be expected asset rate fetching warnings
        vi.spyOn(console, 'warn').mockImplementationOnce(vi.fn());
        // Add walletAddress to the quoteRequest because it's required for some events
        await rootMessenger.call(
          'BridgeController:updateBridgeQuoteRequestParams',
          {
            walletAddress: '0x123',
          },
          {
            stx_enabled: false,
            security_warnings: [],
            token_symbol_source: 'ETH',
            token_symbol_destination: 'USDC',
            usd_amount_source: 100,
            token_security_type_destination: null,
            feature_id: FeatureId.QUICK_BUY_FOLLOW_TRADING,
          },
        );
        vi.clearAllMocks();
        rootMessenger.call(
          'BridgeController:trackUnifiedSwapBridgeEvent',
          UnifiedSwapBridgeEventName.InputChanged,
          {
            input: 'token_amount_source',
            input_value: '1',
            input_amount_preset: '85%',
            feature_id: FeatureId.QUICK_BUY_FOLLOW_TRADING,
          },
        );
        rootMessenger.call(
          'BridgeController:trackUnifiedSwapBridgeEvent',
          UnifiedSwapBridgeEventName.InputChanged,
          {
            input: 'token_amount_source',
            input_value: '1',
            input_amount_preset: '95%',
            feature_id: FeatureId.UNIFIED_SWAP_BRIDGE,
          },
        );

        expect(trackMetaMetricsFn).toHaveBeenCalledTimes(2);
        expect(trackMetaMetricsFn).toHaveBeenNthCalledWith(
          1,
          UnifiedSwapBridgeEventName.InputChanged,
          expect.objectContaining({
            input_amount_preset: '85%',
          }),
        );
        expect(trackMetaMetricsFn).toHaveBeenNthCalledWith(
          2,
          UnifiedSwapBridgeEventName.InputChanged,
          expect.objectContaining({
            input_amount_preset: '95%',
          }),
        );
      });
    });

    it('should track the InputSourceDestinationFlipped event', async () => {
      await withController(async ({ rootMessenger }) => {
        // Ignore console.warn for this test bc there will be expected asset rate fetching warnings
        vi.spyOn(console, 'warn').mockImplementationOnce(vi.fn());
        // Add walletAddress to the quoteRequest because it's required for some events
        await rootMessenger.call(
          'BridgeController:updateBridgeQuoteRequestParams',
          {
            walletAddress: '0x123',
          },
          {
            stx_enabled: false,
            security_warnings: [],
            token_symbol_source: 'ETH',
            token_symbol_destination: 'USDC',
            usd_amount_source: 100,
            token_security_type_destination: null,
            feature_id: FeatureId.UNIFIED_SWAP_BRIDGE,
          },
        );
        vi.clearAllMocks();
        rootMessenger.call(
          'BridgeController:trackUnifiedSwapBridgeEvent',
          UnifiedSwapBridgeEventName.InputSourceDestinationSwitched,
          {
            token_symbol_destination: 'USDC',
            token_symbol_source: 'ETH',
            security_warnings: ['warning1'],
            chain_id_source: formatChainIdToCaip(1),
            token_address_source: getNativeAssetForChainId(1).assetId,
            chain_id_destination: formatChainIdToCaip(10),
            token_address_destination: getNativeAssetForChainId(10).assetId,
            feature_id: FeatureId.UNIFIED_SWAP_BRIDGE,
          },
        );
        expect(trackMetaMetricsFn).toHaveBeenCalledTimes(1);

        expect(trackMetaMetricsFn.mock.calls).toMatchSnapshot();
      });
    });

    it('should track the AllQuotesOpened event', async () => {
      await withController(async ({ rootMessenger }) => {
        // Ignore console.warn for this test bc there will be expected asset rate fetching warnings
        vi.spyOn(console, 'warn').mockImplementationOnce(vi.fn());
        // Add walletAddress to the quoteRequest because it's required for some events
        await rootMessenger.call(
          'BridgeController:updateBridgeQuoteRequestParams',
          {
            walletAddress: '0x123',
          },
          {
            stx_enabled: false,
            security_warnings: [],
            token_symbol_source: 'ETH',
            token_symbol_destination: 'USDC',
            usd_amount_source: 100,
            token_security_type_destination: null,
            feature_id: FeatureId.UNIFIED_SWAP_BRIDGE,
          },
        );
        vi.clearAllMocks();
        rootMessenger.call(
          'BridgeController:trackUnifiedSwapBridgeEvent',
          UnifiedSwapBridgeEventName.AllQuotesOpened,
          {
            price_impact: 6,
            token_symbol_source: 'ETH',
            token_symbol_destination: 'USDC',
            gas_included: false,
            stx_enabled: false,
            can_submit: true,
            feature_id: FeatureId.UNIFIED_SWAP_BRIDGE,
          },
        );
        expect(trackMetaMetricsFn).toHaveBeenCalledTimes(1);

        expect(trackMetaMetricsFn.mock.calls).toMatchSnapshot();
      });
    });

    it('should track the AllQuotesSorted event', async () => {
      await withController(async ({ rootMessenger }) => {
        // Ignore console.warn for this test bc there will be expected asset rate fetching warnings
        vi.spyOn(console, 'warn').mockImplementationOnce(vi.fn());
        // Add walletAddress to the quoteRequest because it's required for some events
        await rootMessenger.call(
          'BridgeController:updateBridgeQuoteRequestParams',
          {
            walletAddress: '0x123',
          },
          {
            stx_enabled: false,
            security_warnings: [],
            token_symbol_source: 'ETH',
            token_symbol_destination: 'USDC',
            usd_amount_source: 100,
            token_security_type_destination: null,
            feature_id: FeatureId.UNIFIED_SWAP_BRIDGE,
          },
        );
        vi.clearAllMocks();
        rootMessenger.call(
          'BridgeController:trackUnifiedSwapBridgeEvent',
          UnifiedSwapBridgeEventName.AllQuotesSorted,
          {
            sort_order: SortOrder.COST_ASC,
            price_impact: 6,
            gas_included: false,
            stx_enabled: false,
            token_symbol_source: 'ETH',
            best_quote_provider: 'provider_bridge2',
            token_symbol_destination: 'USDC',
            can_submit: true,
            feature_id: FeatureId.UNIFIED_SWAP_BRIDGE,
          },
        );
        expect(trackMetaMetricsFn).toHaveBeenCalledTimes(1);

        expect(trackMetaMetricsFn.mock.calls).toMatchSnapshot();
      });
    });

    it('should track the QuoteSelected event', async () => {
      await withController(async ({ rootMessenger }) => {
        // Ignore console.warn for this test bc there will be expected asset rate fetching warnings
        vi.spyOn(console, 'warn').mockImplementationOnce(vi.fn());
        // Add walletAddress to the quoteRequest because it's required for some events
        await rootMessenger.call(
          'BridgeController:updateBridgeQuoteRequestParams',
          {
            walletAddress: '0x123',
          },
          {
            stx_enabled: false,
            security_warnings: [],
            token_symbol_source: 'ETH',
            token_symbol_destination: 'USDC',
            usd_amount_source: 100,
            token_security_type_destination: null,
            feature_id: FeatureId.UNIFIED_SWAP_BRIDGE,
          },
        );
        vi.clearAllMocks();
        rootMessenger.call(
          'BridgeController:trackUnifiedSwapBridgeEvent',
          UnifiedSwapBridgeEventName.QuoteSelected,
          {
            is_best_quote: true,
            usd_quoted_gas: 0,
            gas_included: false,
            gas_included_7702: false,
            quoted_time_minutes: 10,
            usd_quoted_return: 100,
            price_impact: 0,
            provider: 'provider_bridge',
            best_quote_provider: 'provider_bridge2',
            can_submit: false,
            feature_id: FeatureId.UNIFIED_SWAP_BRIDGE,
          },
        );
        expect(trackMetaMetricsFn).toHaveBeenCalledTimes(1);

        expect(trackMetaMetricsFn.mock.calls).toMatchSnapshot();
      });
    });

    it('should track the QuotesReceived event', async () => {
      await withController(async ({ rootMessenger }) => {
        // Ignore console.warn for this test bc there will be expected asset rate fetching warnings
        vi.spyOn(console, 'warn').mockImplementationOnce(vi.fn());
        // Add walletAddress to the quoteRequest because it's required for some events
        await rootMessenger.call(
          'BridgeController:updateBridgeQuoteRequestParams',
          {
            walletAddress: '0x123',
          },
          {
            stx_enabled: false,
            security_warnings: [],
            token_symbol_source: 'ETH',
            token_symbol_destination: 'USDC',
            usd_amount_source: 100,
            token_security_type_destination: null,
            feature_id: FeatureId.UNIFIED_SWAP_BRIDGE,
          },
        );
        vi.clearAllMocks();
        rootMessenger.call(
          'BridgeController:trackUnifiedSwapBridgeEvent',
          UnifiedSwapBridgeEventName.QuotesReceived,
          {
            warnings: ['insufficient_balance'],
            usd_quoted_gas: 0,
            gas_included: false,
            gas_included_7702: false,
            quoted_time_minutes: 10,
            usd_quoted_return: 100,
            price_impact: 0,
            provider: 'provider_bridge',
            best_quote_provider: 'provider_bridge2',
            can_submit: true,
            usd_balance_source: 0,
            feature_id: FeatureId.UNIFIED_SWAP_BRIDGE,
          },
        );
        expect(messengerCallMock.mock.calls).toMatchSnapshot();
        expect(trackMetaMetricsFn).toHaveBeenCalledTimes(1);

        expect(trackMetaMetricsFn.mock.calls).toMatchSnapshot();
      });
    });

    it('includes tokenSecurityTypeDestination on the tracked event payload when set', async () => {
      await withController(async ({ rootMessenger }) => {
        vi.spyOn(console, 'warn').mockImplementationOnce(vi.fn());
        await rootMessenger.call(
          'BridgeController:updateBridgeQuoteRequestParams',
          { walletAddress: '0x123' },
          {
            stx_enabled: false,
            security_warnings: [],
            token_symbol_source: 'ETH',
            token_symbol_destination: 'USDC',
            usd_amount_source: 100,
            token_security_type_destination: 'Malicious',
            feature_id: FeatureId.UNIFIED_SWAP_BRIDGE,
          },
        );
        vi.clearAllMocks();
        rootMessenger.call(
          'BridgeController:trackUnifiedSwapBridgeEvent',
          UnifiedSwapBridgeEventName.QuotesReceived,
          {
            warnings: [],
            usd_quoted_gas: 0,
            gas_included: false,
            gas_included_7702: false,
            quoted_time_minutes: 10,
            usd_quoted_return: 100,
            price_impact: 0,
            provider: 'provider_bridge',
            best_quote_provider: 'provider_bridge2',
            can_submit: true,
            usd_balance_source: 0,
            feature_id: FeatureId.UNIFIED_SWAP_BRIDGE,
          },
        );
        expect(trackMetaMetricsFn).toHaveBeenCalledTimes(1);
        expect(trackMetaMetricsFn.mock.calls[0][1]).toStrictEqual(
          expect.objectContaining({
            token_security_type_destination: 'Malicious',
          }),
        );
      });
    });

    it('should track the AssetDetailTooltipClicked event', async () => {
      await withController(async ({ rootMessenger }) => {
        // Ignore console.warn for this test bc there will be expected asset rate fetching warnings
        vi.spyOn(console, 'warn').mockImplementationOnce(vi.fn());
        // Add walletAddress to the quoteRequest because it's required for some events
        await rootMessenger.call(
          'BridgeController:updateBridgeQuoteRequestParams',
          {
            walletAddress: '0x123',
          },
          {
            stx_enabled: false,
            security_warnings: [],
            token_symbol_source: 'ETH',
            token_symbol_destination: 'USDC',
            usd_amount_source: 100,
            token_security_type_destination: null,
            feature_id: FeatureId.UNIFIED_SWAP_BRIDGE,
          },
        );
        vi.clearAllMocks();
        rootMessenger.call(
          'BridgeController:trackUnifiedSwapBridgeEvent',
          UnifiedSwapBridgeEventName.AssetDetailTooltipClicked,
          {
            token_name: 'ETH',
            token_symbol: 'ETH',
            token_contract: '0x123',
            chain_name: 'Ethereum',
            chain_id: '1',
            feature_id: FeatureId.UNIFIED_SWAP_BRIDGE,
          },
        );
        expect(trackMetaMetricsFn).toHaveBeenCalledTimes(1);

        expect(trackMetaMetricsFn.mock.calls).toMatchSnapshot();
      });
    });
  });

  describe('trackUnifiedSwapBridgeEvent bridge-status-controller calls', () => {
    beforeEach(() => {
      vi.clearAllMocks();

      vi.restoreAllMocks();
      messengerCallMock.mockImplementation(() => {
        return {
          provider: vi.fn() as never,
          rpcUrl: 'https://mainnet.infura.io/v3/123',
          configuration: {
            chainId: 'eip155:1',
          },
        } as never;
      });
    });

    it('should track the Submitted event', async () => {
      await withController(
        { options: { clientVersion: '1.0.0', state: { ...EMPTY_INIT_STATE } } },
        async ({ rootMessenger: localRootMessenger }) => {
          localRootMessenger.call(
            'BridgeController:trackUnifiedSwapBridgeEvent',
            UnifiedSwapBridgeEventName.Submitted,
            {
              action_type: MetricsActionType.SWAPBRIDGE_V1,
              swap_type: MetricsSwapType.CROSSCHAIN,
              chain_id_source: formatChainIdToCaip(ChainId.SOLANA),
              chain_id_destination: formatChainIdToCaip(1),
              custom_slippage: false,
              is_hardware_wallet: false,
              account_hardware_type: null,
              slippage_limit: 0.5,
              usd_quoted_gas: 1,
              gas_included: false,
              gas_included_7702: false,
              quoted_time_minutes: 2,
              usd_quoted_return: 113,
              provider: 'provider_bridge',
              price_impact: 12,
              token_symbol_source: 'ETH',
              token_symbol_destination: 'USDC',
              stx_enabled: false,
              usd_amount_source: 100,
              feature_id: FeatureId.UNIFIED_SWAP_BRIDGE,
            },
          );
          expect(trackMetaMetricsFn).toHaveBeenCalledTimes(1);

          expect(trackMetaMetricsFn.mock.calls).toMatchSnapshot();
        },
      );
    });

    it('should track the Completed event', async () => {
      await withController(async ({ rootMessenger }) => {
        rootMessenger.call(
          'BridgeController:trackUnifiedSwapBridgeEvent',
          UnifiedSwapBridgeEventName.Completed,
          {
            action_type: MetricsActionType.SWAPBRIDGE_V1,
            approval_transaction: StatusTypes.PENDING,
            source_transaction: StatusTypes.PENDING,
            destination_transaction: StatusTypes.PENDING,
            actual_time_minutes: 10,
            usd_actual_return: 100,
            usd_actual_gas: 10,
            quote_vs_execution_ratio: 1,
            quoted_vs_used_gas_ratio: 1,
            transaction_internal_id: 'transaction-id',
            chain_id_source: formatChainIdToCaip(1),
            token_symbol_source: 'ETH',
            token_address_source: getNativeAssetForChainId(1).assetId,
            custom_slippage: true,
            usd_amount_source: 100,
            stx_enabled: false,
            is_hardware_wallet: false,
            account_hardware_type: null,
            swap_type: MetricsSwapType.CROSSCHAIN,
            provider: 'provider_bridge',
            price_impact: 6,
            gas_included: false,
            gas_included_7702: false,
            usd_quoted_gas: 0,
            quoted_time_minutes: 0,
            usd_quoted_return: 0,
            chain_id_destination: formatChainIdToCaip(10),
            token_symbol_destination: 'USDC',
            token_address_destination: getNativeAssetForChainId(10).assetId,
            feature_id: FeatureId.UNIFIED_SWAP_BRIDGE,
          },
        );
        expect(trackMetaMetricsFn).toHaveBeenCalledTimes(1);

        expect(trackMetaMetricsFn.mock.calls).toMatchSnapshot();
      });
    });

    it('should track the Failed event', async () => {
      await withController(async ({ rootMessenger }) => {
        rootMessenger.call(
          'BridgeController:trackUnifiedSwapBridgeEvent',
          UnifiedSwapBridgeEventName.Failed,
          {
            allowance_reset_transaction: StatusTypes.PENDING,
            approval_transaction: StatusTypes.PENDING,
            source_transaction: StatusTypes.PENDING,
            destination_transaction: StatusTypes.PENDING,
            usd_quoted_gas: 0,
            gas_included: false,
            gas_included_7702: false,
            quoted_time_minutes: 0,
            usd_quoted_return: 0,
            price_impact: 0,
            provider: 'provider_bridge',
            actual_time_minutes: 10,
            error_message: 'error_message',
            chain_id_source: formatChainIdToCaip(1),
            token_symbol_source: 'ETH',
            token_address_source: getNativeAssetForChainId(1).assetId,
            custom_slippage: true,
            usd_amount_source: 100,
            stx_enabled: false,
            is_hardware_wallet: false,
            account_hardware_type: null,
            swap_type: MetricsSwapType.CROSSCHAIN,
            chain_id_destination: formatChainIdToCaip(ChainId.SOLANA),
            token_symbol_destination: 'USDC',
            token_address_destination: getNativeAssetForChainId(ChainId.SOLANA)
              .assetId,
            security_warnings: [],
            feature_id: FeatureId.UNIFIED_SWAP_BRIDGE,
            failure_phase: FailurePhase.SourceExecution,
            error_code: SwapBridgeErrorCode.StatusFailedWithoutReason,
            source_hash_present: true,
            destination_hash_present: false,
          },
        );
        expect(messengerCallMock).toHaveBeenCalledTimes(0);
        expect(trackMetaMetricsFn).toHaveBeenCalledTimes(1);

        expect(trackMetaMetricsFn.mock.calls).toMatchSnapshot();
      });
    });

    it('should track the Failed event before tx is submitted', async () => {
      await withController(
        {
          options: {
            clientVersion: '1.0.0',
            state: {
              quoteRequest: [
                {
                  srcChainId: SolScope.Mainnet,
                  destChainId: '1',
                  srcTokenAddress: 'NATIVE',
                  destTokenAddress: '0x1234',
                  srcTokenAmount: '1000000',
                  walletAddress: '0x123',
                  slippage: 0.5,
                },
              ],
              quotes: getMockBridgeQuotesSolErc20V2(),
            },
          },
        },
        async ({ rootMessenger: localRootMessenger }) => {
          localRootMessenger.call(
            'BridgeController:trackUnifiedSwapBridgeEvent',
            UnifiedSwapBridgeEventName.Failed,
            {
              error_message: 'Failed to submit tx',
              is_hardware_wallet: false,
              usd_quoted_gas: 1,
              gas_included: false,
              gas_included_7702: false,
              quoted_time_minutes: 2,
              usd_quoted_return: 113,
              provider: 'provider_bridge',
              price_impact: 12,
              token_symbol_source: 'ETH',
              token_symbol_destination: 'USDC',
              stx_enabled: false,
              usd_amount_source: 100,
              feature_id: FeatureId.UNIFIED_SWAP_BRIDGE,
              failure_phase: FailurePhase.Broadcast,
              error_code: SwapBridgeErrorCode.Unknown,
              source_hash_present: false,
              destination_hash_present: false,
            },
          );
          expect(trackMetaMetricsFn).toHaveBeenCalledTimes(1);

          expect(trackMetaMetricsFn.mock.calls).toMatchSnapshot();
        },
      );
    });

    it('should track the StatusValidationFailed event', async () => {
      await withController(
        {
          options: {
            clientVersion: '1.0.0',
            state: {
              quoteRequest: [
                {
                  srcChainId: SolScope.Mainnet,
                  destChainId: '1',
                  srcTokenAddress: 'NATIVE',
                  destTokenAddress: '0x1234',
                  srcTokenAmount: '1000000',
                  walletAddress: '0x123',
                  slippage: 0.5,
                },
              ],
              quotes: getMockBridgeQuotesSolErc20V2(),
            },
          },
        },
        async ({ rootMessenger: localRootMessenger }) => {
          localRootMessenger.call(
            'BridgeController:trackUnifiedSwapBridgeEvent',
            UnifiedSwapBridgeEventName.StatusValidationFailed,
            {
              failures: ['Failed to submit tx'],
              refresh_count: 0,
              feature_id: FeatureId.PERPS,
            },
          );
          expect(trackMetaMetricsFn).toHaveBeenCalledTimes(1);

          expect(trackMetaMetricsFn.mock.calls).toMatchSnapshot();
        },
      );
    });
  });

  describe('trackUnifiedSwapBridgeEvent client-side call exceptions', () => {
    beforeEach(() => {
      vi.clearAllMocks();
      messengerCallMock.mockImplementation(
        (
          ...args: Parameters<BridgeControllerMessenger['call']>
        ): ReturnType<BridgeControllerMessenger['call']> => {
          const actionType = args[0];
          if (actionType === 'AccountsController:getAccountByAddress') {
            return {
              type: SolAccountType.DataAccount,
              id: 'account1',
              scopes: [SolScope.Mainnet],
              methods: [],
              address: '0x123',
              metadata: {
                snap: {
                  id: 'npm:@metamask/solana-snap',
                  name: 'Solana Snap',
                  enabled: true,
                },
                name: 'Account 1',
                importTime: 1717334400,
              } as never,
              options: {
                scope: 'mainnet',
              },
            };
          }
          return {
            provider: vi.fn() as never,
            rpcUrl: 'https://mainnet.infura.io/v3/123',
            configuration: {
              chainId: 'eip155:1',
            },
          } as never;
        },
      );
    });

    it('should not track the event if the account keyring type is not set', async () => {
      await withController(async ({ rootMessenger }) => {
        rootMessenger.call(
          'BridgeController:setLocation',
          MetaMetricsSwapsEventSource.TrendingExplore,
        );
        const errorSpy = vi
          .spyOn(console, 'error')
          .mockImplementationOnce(vi.fn());
        await rootMessenger.call(
          'BridgeController:updateBridgeQuoteRequestParams',
          {
            walletAddress: '0x123',
          },
          {
            stx_enabled: false,
            security_warnings: [],
            token_symbol_source: 'ETH',
            usd_amount_source: 100,
            token_symbol_destination: 'USDC',
            token_security_type_destination: null,
            feature_id: FeatureId.UNIFIED_SWAP_BRIDGE,
          },
        );
        rootMessenger.call(
          'BridgeController:trackUnifiedSwapBridgeEvent',
          UnifiedSwapBridgeEventName.QuotesReceived,
          {
            warnings: ['low_return'],
            usd_quoted_gas: 0,
            gas_included: false,
            gas_included_7702: false,
            quoted_time_minutes: 10,
            usd_quoted_return: 100,
            price_impact: 0,
            provider: 'provider_bridge',
            best_quote_provider: 'provider_bridge2',
            can_submit: true,
            usd_balance_source: 0,
            feature_id: FeatureId.UNIFIED_SWAP_BRIDGE,
          },
        );
        expect(trackMetaMetricsFn).toHaveBeenCalledTimes(0);
        expect(errorSpy).toHaveBeenCalledTimes(1);
        expect(errorSpy).toHaveBeenCalledWith(
          'Error tracking cross-chain swaps MetaMetrics event Unified SwapBridge Quotes Received',
          new TypeError("Cannot read properties of undefined (reading 'type')"),
        );
      });
    });
  });

  describe('fetchQuotes', () => {
    const defaultFlags = {
      minimumVersion: '0.0.0',
      maxRefreshCount: 3,
      refreshRate: 3,
      support: true,
      chains: {
        '10': { isActiveSrc: true, isActiveDest: false },
        '534352': { isActiveSrc: true, isActiveDest: false },
        '137': { isActiveSrc: false, isActiveDest: true },
        '42161': { isActiveSrc: false, isActiveDest: true },
        [ChainId.SOLANA]: {
          isActiveSrc: true,
          isActiveDest: true,
        },
      },
      sse: {
        enabled: true,
        minimumVersion: '13.8.0',
      },
      chainRanking: [{ chainId: 'eip155:1' as const, name: 'Ethereum' }],
    };

    const quotesByDecreasingProcessingTime = [...mockBridgeQuotesSolErc20V1];
    quotesByDecreasingProcessingTime.reverse();

    const makeQuoteRequest = (
      overrides: Partial<GenericQuoteRequest> = {},
    ): GenericQuoteRequest => ({
      walletAddress: '0x123',
      srcChainId: 1,
      destChainId: 10,
      srcTokenAddress: '0x0000000000000000000000000000000000000000',
      destTokenAddress: '0x0000000000000000000000000000000000000000',
      srcTokenAmount: '1000',
      slippage: 0.5,
      gasIncluded: false,
      gasIncluded7702: false,
      ...overrides,
    });

    beforeEach(() => {
      vi.clearAllMocks();
      vi.spyOn(featureFlagUtils, 'getBridgeFeatureFlags').mockReturnValueOnce({
        ...defaultFlags,
        quoteRequestOverrides: {
          [FeatureId.PERPS]: {
            aggIds: ['debridge', 'socket'],
            bridgeIds: ['bridge1', 'bridge2'],
            fee: 0,
          },
          [FeatureId.QUICK_BUY_FOLLOW_TRADING]: undefined,
          [FeatureId.QUICK_BUY_TOKEN_DETAILS]: undefined,
          [FeatureId.BATCH_SELL]: undefined,
          [FeatureId.UNIFIED_SWAP_BRIDGE]: undefined,
          [FeatureId.DAPP_SWAP]: undefined,
        },
      });
      messengerCallMock.mockResolvedValueOnce('AUTH_TOKEN');
      messengerCallMock.mockResolvedValueOnce('AUTH_TOKEN');
      messengerCallMock.mockReturnValueOnce(() => ({
        address: '0x123',
      }));
    });

    it('should override aggIds and fee in perps request', async () => {
      await withController(
        async ({ controller: bridgeController, rootMessenger }) => {
          const fetchBridgeQuotesSpy = vi
            .spyOn(fetchUtils, 'fetchBridgeQuotes')
            .mockResolvedValueOnce({
              quotes: quotesByDecreasingProcessingTime,
              validationFailures: [],
            });
          const expectedControllerState = bridgeController.state;

          const quotes = await rootMessenger.call(
            'BridgeController:fetchQuotes',
            {
              srcChainId: SolScope.Mainnet,
              destChainId: '1',
              srcTokenAddress: 'NATIVE',
              destTokenAddress: '0x1234',
              srcTokenAmount: '1000000',
              walletAddress: '0x123',
              slippage: 0.5,
              aggIds: ['other'],
              bridgeIds: ['other', 'debridge'],
              gasIncluded: false,
              gasIncluded7702: false,
              fee: 0,
            },
            FeatureId.PERPS,
            null,
          );

          expect(fetchBridgeQuotesSpy).toHaveBeenCalledTimes(1);
          expect(fetchBridgeQuotesSpy.mock.calls).toMatchInlineSnapshot(`
                    [
                      [
                        {
                          "aggIds": [
                            "debridge",
                            "socket",
                          ],
                          "bridgeIds": [
                            "bridge1",
                            "bridge2",
                          ],
                          "destChainId": "1",
                          "destTokenAddress": "0x1234",
                          "fee": 0,
                          "gasIncluded": false,
                          "gasIncluded7702": false,
                          "resetApproval": false,
                          "slippage": 0.5,
                          "srcChainId": "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
                          "srcTokenAddress": "NATIVE",
                          "srcTokenAmount": "1000000",
                          "walletAddress": "0x123",
                        },
                        null,
                        "extension",
                        "AUTH_TOKEN",
                        [Function],
                        "https://bridge.api.cx.metamask.io",
                        "perps",
                        "13.7.0",
                      ],
                    ]
                `);
          expect(quotes).toStrictEqual(mockBridgeQuotesSolErc20V1);
          expect(bridgeController.state).toStrictEqual(expectedControllerState);
        },
      );
    });

    it('should throw error if account is not found', async () => {
      await withController(
        async ({ controller: bridgeController, rootMessenger }) => {
          const fetchBridgeQuotesSpy = vi
            .spyOn(fetchUtils, 'fetchBridgeQuotes')
            .mockResolvedValueOnce({
              quotes: quotesByDecreasingProcessingTime,
              validationFailures: [],
            });
          const expectedControllerState = bridgeController.state;

          await expect(
            rootMessenger.call(
              'BridgeController:fetchQuotes',
              {
                srcChainId: SolScope.Mainnet,
                destChainId: '1',
                srcTokenAddress: 'NATIVE',
                destTokenAddress: '0x1234',
                srcTokenAmount: '1000000',
                slippage: 0.5,
                aggIds: ['other'],
                bridgeIds: ['other', 'debridge'],
                gasIncluded: false,
                gasIncluded7702: false,
                walletAddress: undefined as never,
              },
              FeatureId.PERPS,
              null,
            ),
          ).rejects.toThrow('Account address is required');

          expect(fetchBridgeQuotesSpy).toHaveBeenCalledTimes(1);
          expect(bridgeController.state).toStrictEqual(expectedControllerState);
        },
      );
    });

    it('should add aggIds and fee to perps request', async () => {
      await withController(
        async ({ controller: bridgeController, rootMessenger }) => {
          const fetchBridgeQuotesSpy = vi
            .spyOn(fetchUtils, 'fetchBridgeQuotes')
            .mockResolvedValueOnce({
              quotes: quotesByDecreasingProcessingTime,
              validationFailures: [],
            });
          const expectedControllerState = bridgeController.state;

          const quotes = await rootMessenger.call(
            'BridgeController:fetchQuotes',
            {
              srcChainId: SolScope.Mainnet,
              destChainId: '1',
              srcTokenAddress: 'NATIVE',
              destTokenAddress: '0x1234',
              srcTokenAmount: '1000000',
              walletAddress: '0x123',
              slippage: 0.5,
              gasIncluded: false,
              gasIncluded7702: false,
            },
            FeatureId.PERPS,
            null,
          );

          expect(fetchBridgeQuotesSpy).toHaveBeenCalledTimes(1);
          expect(fetchBridgeQuotesSpy.mock.calls).toMatchInlineSnapshot(`
                    [
                      [
                        {
                          "aggIds": [
                            "debridge",
                            "socket",
                          ],
                          "bridgeIds": [
                            "bridge1",
                            "bridge2",
                          ],
                          "destChainId": "1",
                          "destTokenAddress": "0x1234",
                          "fee": 0,
                          "gasIncluded": false,
                          "gasIncluded7702": false,
                          "resetApproval": false,
                          "slippage": 0.5,
                          "srcChainId": "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
                          "srcTokenAddress": "NATIVE",
                          "srcTokenAmount": "1000000",
                          "walletAddress": "0x123",
                        },
                        null,
                        "extension",
                        "AUTH_TOKEN",
                        [Function],
                        "https://bridge.api.cx.metamask.io",
                        "perps",
                        "13.7.0",
                      ],
                    ]
                `);
          expect(quotes).toStrictEqual(mockBridgeQuotesSolErc20V1);
          expect(bridgeController.state).toStrictEqual(expectedControllerState);
        },
      );
    });

    it('should not add aggIds and fee if featureId is not specified', async () => {
      await withController(
        async ({ controller: bridgeController, rootMessenger }) => {
          const fetchBridgeQuotesSpy = vi
            .spyOn(fetchUtils, 'fetchBridgeQuotes')
            .mockResolvedValueOnce({
              quotes: mockBridgeQuotesSolErc20V1,
              validationFailures: [],
            });
          const expectedControllerState = bridgeController.state;

          const quotes = await rootMessenger.call(
            'BridgeController:fetchQuotes',
            {
              srcChainId: SolScope.Mainnet,
              destChainId: '1',
              srcTokenAddress: 'NATIVE',
              destTokenAddress: '0x1234',
              srcTokenAmount: '1000000',
              walletAddress: '0x123',
              slippage: 0.5,
              gasIncluded: false,
              gasIncluded7702: false,
            },
            FeatureId.UNIFIED_SWAP_BRIDGE,
            null,
          );

          expect(fetchBridgeQuotesSpy).toHaveBeenCalledTimes(1);
          expect(fetchBridgeQuotesSpy.mock.calls).toMatchInlineSnapshot(`
                    [
                      [
                        {
                          "destChainId": "1",
                          "destTokenAddress": "0x1234",
                          "gasIncluded": false,
                          "gasIncluded7702": false,
                          "resetApproval": false,
                          "slippage": 0.5,
                          "srcChainId": "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
                          "srcTokenAddress": "NATIVE",
                          "srcTokenAmount": "1000000",
                          "walletAddress": "0x123",
                        },
                        null,
                        "extension",
                        "AUTH_TOKEN",
                        [Function],
                        "https://bridge.api.cx.metamask.io",
                        "unified_swap_bridge",
                        "13.7.0",
                      ],
                    ]
                `);
          expect(quotes).toStrictEqual(mockBridgeQuotesSolErc20V1);
          expect(bridgeController.state).toStrictEqual(expectedControllerState);
        },
      );
    });

    it('should not add aggIds and fee if quoteRequestOverrides is not set', async () => {
      await withController(
        async ({ controller: bridgeController, rootMessenger }) => {
          const getBridgeFeatureFlagsSpy = vi.spyOn(
            featureFlagUtils,
            'getBridgeFeatureFlags',
          );
          getBridgeFeatureFlagsSpy.mockRestore();
          getBridgeFeatureFlagsSpy.mockReturnValueOnce({
            ...defaultFlags,
            quoteRequestOverrides: undefined,
          });

          const fetchBridgeQuotesSpy = vi
            .spyOn(fetchUtils, 'fetchBridgeQuotes')
            .mockResolvedValueOnce({
              quotes: mockBridgeQuotesSolErc20V1,
              validationFailures: [],
            });
          const expectedControllerState = bridgeController.state;

          const quotes = await rootMessenger.call(
            'BridgeController:fetchQuotes',
            {
              srcChainId: SolScope.Mainnet,
              destChainId: '1',
              srcTokenAddress: 'NATIVE',
              destTokenAddress: '0x1234',
              srcTokenAmount: '1000000',
              walletAddress: '0x123',
              slippage: 0.5,
              gasIncluded: false,
              gasIncluded7702: false,
            },
            FeatureId.PERPS,
            null,
          );

          expect(fetchBridgeQuotesSpy).toHaveBeenCalledTimes(1);
          expect(fetchBridgeQuotesSpy.mock.calls).toMatchInlineSnapshot(`
            [
              [
                {
                  "destChainId": "1",
                  "destTokenAddress": "0x1234",
                  "gasIncluded": false,
                  "gasIncluded7702": false,
                  "resetApproval": false,
                  "slippage": 0.5,
                  "srcChainId": "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
                  "srcTokenAddress": "NATIVE",
                  "srcTokenAmount": "1000000",
                  "walletAddress": "0x123",
                },
                null,
                "extension",
                "AUTH_TOKEN",
                [Function],
                "https://bridge.api.cx.metamask.io",
                "perps",
                "13.7.0",
              ],
            ]
          `);
          expect(quotes).toStrictEqual(mockBridgeQuotesSolErc20V1);
          expect(bridgeController.state).toStrictEqual(expectedControllerState);
        },
      );
    });

    it('should preserve gasSponsored flag on quotes', async () => {
      await withController(async ({ rootMessenger }) => {
        const firstQuoteWithFlag: QuoteResponseV1 = {
          ...mockBridgeQuotesNativeErc20EthV1[0],
          quote: {
            ...mockBridgeQuotesNativeErc20EthV1[0].quote,
            gasSponsored: true,
          },
        };
        const secondQuote: QuoteResponseV1 =
          mockBridgeQuotesNativeErc20EthV1[1];
        const quotesWithFlag: QuoteResponseV1[] = [
          firstQuoteWithFlag,
          secondQuote,
        ];

        const fetchBridgeQuotesSpy = vi
          .spyOn(fetchUtils, 'fetchBridgeQuotes')
          .mockResolvedValueOnce({
            quotes: quotesWithFlag,
            validationFailures: [],
          });

        const quotes = await rootMessenger.call(
          'BridgeController:fetchQuotes',
          makeQuoteRequest(),
          FeatureId.UNIFIED_SWAP_BRIDGE,
        );

        expect(fetchBridgeQuotesSpy).toHaveBeenCalledTimes(1);
        expect(quotes).toHaveLength(2);
        expect(quotes[0].quote.gasSponsored).toBe(true);
        expect(quotes[1].quote.gasSponsored).toBeUndefined();
      });
    });
  });

  describe('updateBatchSellTrades', () => {
    const mockBatchSellTradesResponse = {
      transactions: [
        {
          chainId: 1,
          to: '0xabc' as `0x${string}`,
          from: '0x123' as `0x${string}`,
          value: '0x0' as `0x${string}`,
          data: '0x' as `0x${string}`,
          gasLimit: null,
          maxFeePerGas: '0x1' as `0x${string}`,
          maxPriorityFeePerGas: '0x1' as `0x${string}`,
          type: 'trade' as const,
        },
      ],
    };

    const mockQuote = getMockBridgeQuotesNativeErc20EthV2()[0];

    beforeEach(() => {
      vi.clearAllMocks();
      messengerCallMock.mockImplementation((actionType: string) => {
        if (actionType === 'AuthenticationController:getBearerToken') {
          return Promise.resolve('AUTH_TOKEN');
        }
        return;
      });
    });

    it('sets loading status, fetches trades, and updates state on success', async () => {
      await withController(async ({ rootMessenger, controller }) => {
        const fetchBatchSellTradesSpy = vi
          .spyOn(fetchUtils, 'fetchBatchSellTrades')
          .mockResolvedValueOnce(mockBatchSellTradesResponse as never);

        await rootMessenger.call(
          'BridgeController:updateBatchSellTrades',
          [mockQuote],
          true,
        );

        expect(fetchBatchSellTradesSpy).toHaveBeenCalledTimes(1);
        expect(fetchBatchSellTradesSpy).toHaveBeenCalledWith(
          [mockQuote],
          true,
          expect.any(AbortSignal),
          BridgeClientId.EXTENSION,
          'AUTH_TOKEN',
          mockFetchFn,
          BRIDGE_PROD_API_BASE_URL,
          '13.7.0',
        );
        expect(controller.state.batchSellTrades).toStrictEqual(
          mockBatchSellTradesResponse,
        );
        expect(controller.state.batchSellTradesLoadingStatus).toBe(
          RequestStatus.FETCHED,
        );
      });
    });

    it('filters out null quotes before sending the request', async () => {
      await withController(async ({ rootMessenger }) => {
        const fetchBatchSellTradesSpy = vi
          .spyOn(fetchUtils, 'fetchBatchSellTrades')
          .mockResolvedValueOnce(mockBatchSellTradesResponse as never);

        await rootMessenger.call(
          'BridgeController:updateBatchSellTrades',
          [null, mockQuote, null],
          false,
        );

        expect(fetchBatchSellTradesSpy).toHaveBeenCalledWith(
          [null, mockQuote, null],
          false,
          expect.any(AbortSignal),
          BridgeClientId.EXTENSION,
          'AUTH_TOKEN',
          mockFetchFn,
          BRIDGE_PROD_API_BASE_URL,
          '13.7.0',
        );
      });
    });

    it('sets ERROR status and resets batchSellTrades on non-abort error', async () => {
      await withController(async ({ rootMessenger, controller }) => {
        const fetchError = new Error('Network failure');
        vi.spyOn(fetchUtils, 'fetchBatchSellTrades').mockRejectedValueOnce(
          fetchError,
        );

        await rootMessenger.call(
          'BridgeController:updateBatchSellTrades',
          [mockQuote],
          false,
        );

        expect(controller.state.batchSellTrades).toBeNull();
        expect(controller.state.batchSellTradesLoadingStatus).toBe(
          RequestStatus.ERROR,
        );
      });
    });

    it('ignores AbortError and leaves state unchanged', async () => {
      await withController(async ({ rootMessenger, controller }) => {
        const abortError = new Error('AbortError: The operation was aborted');
        abortError.name = 'AbortError';
        vi.spyOn(fetchUtils, 'fetchBatchSellTrades').mockRejectedValueOnce(
          abortError,
        );

        await rootMessenger.call(
          'BridgeController:updateBatchSellTrades',
          [mockQuote],
          false,
        );

        // State should remain in its initial form — no ERROR status written
        expect(controller.state.batchSellTrades).toBeNull();
        expect(controller.state.batchSellTradesLoadingStatus).toBe(
          RequestStatus.LOADING,
        );
      });
    });

    it('aborts the previous call when called again before it resolves', async () => {
      await withController(async ({ rootMessenger, controller }) => {
        let resolveFirst!: (value: unknown) => void;
        const firstCallPromise = new Promise((resolve) => {
          resolveFirst = resolve;
        });

        const fetchBatchSellTradesSpy = vi
          .spyOn(fetchUtils, 'fetchBatchSellTrades')
          // First call hangs until we resolve manually
          .mockImplementationOnce(() => firstCallPromise as never)
          // Second call resolves immediately
          .mockResolvedValueOnce(mockBatchSellTradesResponse as never);

        // Start first call (do not await yet)
        const firstCall = rootMessenger.call(
          'BridgeController:updateBatchSellTrades',
          [mockQuote],
          false,
        );

        // Start second call while first is still pending — this should abort the first
        const secondCall = rootMessenger.call(
          'BridgeController:updateBatchSellTrades',
          [mockQuote],
          true,
        );

        // Let the first call resolve (the abort has already been fired)
        resolveFirst(mockBatchSellTradesResponse);

        await Promise.all([firstCall, secondCall]);

        expect(fetchBatchSellTradesSpy).toHaveBeenCalledTimes(2);
        // Final state reflects the second (successful) call
        expect(controller.state.batchSellTrades).toStrictEqual(
          mockBatchSellTradesResponse,
        );
        expect(controller.state.batchSellTradesLoadingStatus).toBe(
          RequestStatus.FETCHED,
        );
      });
    });
  });

  describe('metadata', () => {
    it('includes expected state in debug snapshots', async () => {
      await withController(async ({ controller: bridgeController }) => {
        expect(
          deriveStateFromMetadata(
            bridgeController.state,
            bridgeController.metadata,
            'includeInDebugSnapshot',
          ),
        ).toMatchInlineSnapshot(`{}`);
      });
    });

    it('includes expected state in state logs', async () => {
      await withController(async ({ controller: bridgeController }) => {
        expect(
          deriveStateFromMetadata(
            bridgeController.state,
            bridgeController.metadata,
            'includeInStateLogs',
          ),
        ).toMatchInlineSnapshot(`
          {
            "assetExchangeRates": {},
            "batchSellTrades": null,
            "batchSellTradesLoadingStatus": null,
            "inputPrimaryDenomination": "token_amount",
            "minimumBalanceForRentExemptionInLamports": "0",
            "quoteFetchError": null,
            "quoteRequest": [
              {
                "srcTokenAddress": "0x0000000000000000000000000000000000000000",
              },
            ],
            "quoteStreamComplete": null,
            "quotes": [],
            "quotesInitialLoadTime": null,
            "quotesLastFetched": null,
            "quotesLoadingStatus": null,
            "quotesRefreshCount": 0,
            "tokenSecurityTypeDestination": null,
            "tokenWarnings": [],
          }
        `);
      });
    });

    it('persists expected state', async () => {
      await withController(async ({ controller: bridgeController }) => {
        expect(
          deriveStateFromMetadata(
            bridgeController.state,
            bridgeController.metadata,
            'persist',
          ),
        ).toMatchInlineSnapshot(`
          {
            "inputPrimaryDenomination": "token_amount",
          }
        `);
      });
    });

    it('exposes expected state to UI', async () => {
      await withController(async ({ controller: bridgeController }) => {
        expect(
          deriveStateFromMetadata(
            bridgeController.state,
            bridgeController.metadata,
            'usedInUi',
          ),
        ).toMatchInlineSnapshot(`
          {
            "assetExchangeRates": {},
            "batchSellTrades": null,
            "batchSellTradesLoadingStatus": null,
            "inputPrimaryDenomination": "token_amount",
            "minimumBalanceForRentExemptionInLamports": "0",
            "quoteFetchError": null,
            "quoteRequest": [
              {
                "srcTokenAddress": "0x0000000000000000000000000000000000000000",
              },
            ],
            "quoteStreamComplete": null,
            "quotes": [],
            "quotesInitialLoadTime": null,
            "quotesLastFetched": null,
            "quotesLoadingStatus": null,
            "quotesRefreshCount": 0,
            "tokenSecurityTypeDestination": null,
            "tokenWarnings": [],
          }
        `);
      });
    });
  });
});
