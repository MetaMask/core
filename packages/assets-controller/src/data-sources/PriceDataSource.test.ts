import type {
  MarketStatsServicePricesUpdatedEvent,
  SupportedCurrency,
} from '@metamask/core-backend';
import type { InternalAccount } from '@metamask/keyring-internal-api';
import { Messenger, MOCK_ANY_NAMESPACE } from '@metamask/messenger';
import type {
  MessengerActions,
  MessengerEvents,
  MockAnyNamespace,
} from '@metamask/messenger';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';

import { getDefaultAssetsControllerState } from '../AssetsController.js';
import type {
  ChainId,
  DataRequest,
  DataResponse,
  Context,
  Caip19AssetId,
  AssetsControllerState,
} from '../types.js';
import { normalizeAssetId } from '../utils/index.js';
import type { MarketStatsPriceStreamMessenger } from './MarketStatsPriceStream.js';
import { MARKET_STATS_PRICE_STREAM_CALLER } from './MarketStatsPriceStream.js';
import type { PriceDataSourceOptions } from './PriceDataSource.js';
import { PriceDataSource } from './PriceDataSource.js';

const CHAIN_MAINNET = 'eip155:1' as ChainId;
const CHAIN_POLYGON = 'eip155:137' as ChainId;
const MOCK_ADDRESS = '0x1234567890123456789012345678901234567890';
const MOCK_TOKEN_ASSET =
  'eip155:1/erc20:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48' as Caip19AssetId;
const MOCK_NATIVE_ASSET = 'eip155:1/slip44:60' as Caip19AssetId;
const METADATA_ONLY_ASSET =
  'eip155:1/erc20:0x1111111111111111111111111111111111111111' as Caip19AssetId;
const CUSTOM_ONLY_ASSET =
  'eip155:1/erc20:0x2222222222222222222222222222222222222222' as Caip19AssetId;

type MockApiClient = {
  prices: {
    fetchV3SpotPrices: Mock;
    fetchPriceV2SupportedNetworks: Mock;
  };
};

type SetupResult = {
  controller: PriceDataSource;
  apiClient: MockApiClient;
  getAssetsState: () => AssetsControllerState;
  assetsUpdateHandler: Mock;
};

function createMockAccount(
  overrides?: Partial<InternalAccount>,
): InternalAccount {
  return {
    id: 'mock-account-id',
    address: MOCK_ADDRESS,
    options: {},
    methods: [],
    type: 'eip155:eoa',
    scopes: ['eip155:0'],
    metadata: {
      name: 'Test Account',
      keyring: { type: 'HD Key Tree' },
      importTime: Date.now(),
      lastSelected: Date.now(),
    },
    ...overrides,
  };
}

function createDataRequest(
  overrides?: Partial<DataRequest> & { accounts?: InternalAccount[] },
): DataRequest {
  const chainIds = overrides?.chainIds ?? [CHAIN_MAINNET];
  const accounts = overrides?.accounts ?? [createMockAccount()];
  const { accounts: _a, ...rest } = overrides ?? {};
  return {
    chainIds,
    accountsWithSupportedChains: accounts.map((a) => ({
      account: a,
      supportedChains: chainIds,
    })),
    dataTypes: ['price'],
    ...rest,
  };
}

function createMiddlewareContext(overrides?: Partial<Context>): Context {
  return {
    request: createDataRequest(),
    response: {},
    ...overrides,
  };
}

function createMockApiClient(
  priceResponse: Record<string, unknown> = {},
  supportedNetworks: string[] = ['eip155:1'],
  partialSupportNetworks: string[] = [],
): MockApiClient {
  return {
    prices: {
      fetchV3SpotPrices: vi.fn().mockResolvedValue(priceResponse),
      fetchPriceV2SupportedNetworks: vi.fn().mockResolvedValue({
        fullSupport: supportedNetworks,
        partialSupport: {
          spotPricesV2: [],
          spotPricesV3: partialSupportNetworks,
        },
      }),
    },
  };
}

type MockPriceData = {
  price: number;
  pricePercentChange1d: number;
  marketCap: number;
  totalVolume: number;
};

/**
 * Build controller state from the default fixture.
 *
 * Seeded default-token metadata is cleared unless the case supplies its own
 * `assetsInfo`, so price requests stay limited to the balances under test.
 *
 * @param overrides - State fields this case sets.
 * @returns A complete assets controller state.
 */
function createTestAssetsState(
  overrides: Partial<AssetsControllerState> = {},
): AssetsControllerState {
  return {
    ...getDefaultAssetsControllerState(),
    assetsInfo: {},
    ...overrides,
  };
}

function createMockPriceData(price: number = 100): MockPriceData {
  return {
    price,
    pricePercentChange1d: 2.5,
    marketCap: 1000000000,
    totalVolume: 50000000,
  };
}

function createUnavailableMarketStatsMessenger(): MarketStatsPriceStreamMessenger {
  const root: MarketStatsRootMessenger = new Messenger({
    namespace: MOCK_ANY_NAMESPACE,
  });
  return new Messenger<
    'AssetsController',
    MarketStatsActions,
    MarketStatsEvents,
    MarketStatsRootMessenger
  >({
    namespace: 'AssetsController',
    parent: root,
  });
}

function setupController(
  options: {
    priceResponse?: Record<string, unknown>;
    balanceState?: Record<string, Record<string, unknown>>;
    getSelectedCurrency?: () => SupportedCurrency;
    pollInterval?: number;
    supportedNetworks?: string[];
    partialSupportNetworks?: string[];
    getAssetsState?: () => AssetsControllerState;
    messenger?: MarketStatsPriceStreamMessenger;
    priceFreshnessTtlMs?: number;
    serviceProfile?: string;
  } = {},
): SetupResult {
  const {
    priceResponse = {},
    balanceState = {},
    getSelectedCurrency = (): SupportedCurrency => 'usd',
    pollInterval,
    supportedNetworks = ['eip155:1'],
    partialSupportNetworks = [],
    getAssetsState: getAssetsStateOverride,
    messenger = createUnavailableMarketStatsMessenger(),
    priceFreshnessTtlMs,
    serviceProfile,
  } = options;

  const apiClient = createMockApiClient(
    priceResponse,
    supportedNetworks,
    partialSupportNetworks,
  );

  const assetsState = {
    assetsBalance: balanceState,
    assetsPrice: {},
  } as AssetsControllerState;

  const getAssetsState =
    getAssetsStateOverride ?? ((): AssetsControllerState => assetsState);

  const controllerOptions: PriceDataSourceOptions = {
    queryApiClient:
      apiClient as unknown as PriceDataSourceOptions['queryApiClient'],
    getSelectedCurrency,
    getAssetsState,
    messenger,
    serviceProfile,
  };

  if (priceFreshnessTtlMs !== undefined) {
    controllerOptions.priceFreshnessTtlMs = priceFreshnessTtlMs;
  }

  if (pollInterval) {
    controllerOptions.pollInterval = pollInterval;
  }

  const controller = new PriceDataSource(controllerOptions);

  const assetsUpdateHandler = vi.fn(async (response: DataResponse) => {
    if (getAssetsStateOverride || !response.assetsPrice) {
      return;
    }
    const next = { ...assetsState.assetsPrice };
    for (const [assetId, price] of Object.entries(response.assetsPrice)) {
      if (price) {
        next[normalizeAssetId(assetId as Caip19AssetId)] = price;
      }
    }
    assetsState.assetsPrice = next;
  });

  return {
    controller,
    apiClient,
    getAssetsState,
    assetsUpdateHandler,
  };
}

describe('PriceDataSource', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('initializes with correct name', () => {
    const { controller } = setupController();
    expect(controller.getName()).toBe('PriceDataSource');
    controller.destroy();
  });

  it('exposes assetsMiddleware on instance', () => {
    const { controller } = setupController();

    const middleware = controller.assetsMiddleware;
    expect(middleware).toBeDefined();
    expect(typeof middleware).toBe('function');

    controller.destroy();
  });

  it('sends the service profile on every spot-price request when one is configured', async () => {
    const serviceProfile = 'assets--assets-controller';
    const { controller, apiClient } = setupController({
      balanceState: {
        'mock-account-id': {
          [MOCK_NATIVE_ASSET]: { amount: '1.5' },
        },
      },
      priceResponse: {
        [MOCK_NATIVE_ASSET]: createMockPriceData(2500),
      },
      getSelectedCurrency: (): SupportedCurrency => 'eur',
      serviceProfile,
    });

    await controller.fetch(createDataRequest());

    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledTimes(2);
    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledWith(
      [MOCK_NATIVE_ASSET],
      expect.objectContaining({ currency: 'eur' }),
      { serviceProfile },
    );
    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledWith(
      [MOCK_NATIVE_ASSET],
      expect.objectContaining({ currency: 'usd' }),
      { serviceProfile },
    );

    controller.destroy();
  });

  it('does not send a service profile when none is configured', async () => {
    const { controller, apiClient } = setupController({
      balanceState: {
        'mock-account-id': {
          [MOCK_NATIVE_ASSET]: { amount: '1.5' },
        },
      },
      priceResponse: {
        [MOCK_NATIVE_ASSET]: createMockPriceData(2500),
      },
    });

    await controller.fetch(createDataRequest());

    expect(
      apiClient.prices.fetchV3SpotPrices.mock.calls[0]?.[2],
    ).toBeUndefined();

    controller.destroy();
  });

  it('fetch returns empty response when no assets in balance state', async () => {
    const { controller } = setupController({
      balanceState: {},
    });

    const response = await controller.fetch(createDataRequest());

    expect(response).toStrictEqual({});

    controller.destroy();
  });

  it('fetch retrieves prices for assets in balance state', async () => {
    const { controller, apiClient } = setupController({
      balanceState: {
        'mock-account-id': {
          [MOCK_NATIVE_ASSET]: { amount: '1.5' },
        },
      },
      priceResponse: {
        [MOCK_NATIVE_ASSET]: createMockPriceData(2500),
      },
    });

    const response = await controller.fetch(createDataRequest());

    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledWith(
      [MOCK_NATIVE_ASSET],
      {
        currency: 'usd',
        includeMarketData: true,
        includeWssSupportField: true,
      },
      undefined,
    );
    expect(response.assetsPrice?.[MOCK_NATIVE_ASSET]).toStrictEqual({
      assetPriceType: 'fungible',
      price: 2500,
      usdPrice: 2500,
      pricePercentChange1d: 2.5,
      lastUpdated: expect.any(Number),
      marketCap: 1000000000,
      totalVolume: 50000000,
    });

    controller.destroy();
  });

  it('keeps 5-minute and 4-hour percent changes from the spot-prices payload', async () => {
    const { controller } = setupController({
      balanceState: {
        'mock-account-id': {
          [MOCK_NATIVE_ASSET]: { amount: '1.5' },
        },
      },
      priceResponse: {
        [MOCK_NATIVE_ASSET]: {
          ...createMockPriceData(2500),
          pricePercentChange5m: 1.25,
          pricePercentChange4h: -4.5,
        },
      },
    });

    const response = await controller.fetch(createDataRequest());

    expect(response.assetsPrice?.[MOCK_NATIVE_ASSET]).toStrictEqual(
      expect.objectContaining({
        pricePercentChange5m: 1.25,
        pricePercentChange4h: -4.5,
      }),
    );

    controller.destroy();
  });

  it('middleware prices response balances and leaves state-only balances to the poll', async () => {
    const { controller, apiClient } = setupController({
      balanceState: {
        'mock-account-id': {
          [MOCK_NATIVE_ASSET]: { amount: '1.5' },
        },
      },
      priceResponse: {
        [MOCK_TOKEN_ASSET]: createMockPriceData(1),
      },
    });
    const context = createMiddlewareContext({
      response: {
        assetsBalance: {
          'mock-account-id': {
            [MOCK_TOKEN_ASSET]: { amount: '10' },
          },
        },
      },
    });

    await controller.assetsMiddleware(context, vi.fn());

    const assetsCalled = apiClient.prices.fetchV3SpotPrices.mock.calls[0][0];
    expect(assetsCalled).toStrictEqual([normalizeAssetId(MOCK_TOKEN_ASSET)]);

    controller.destroy();
  });

  it('middleware excludes hidden assets on the response', async () => {
    const getAssetsState = (): AssetsControllerState =>
      createTestAssetsState({
        assetsBalance: {
          'mock-account-id': {
            [MOCK_NATIVE_ASSET]: { amount: '1.5' },
          },
        },
        assetPreferences: {
          [MOCK_TOKEN_ASSET]: { hidden: true },
        },
      });
    const { controller, apiClient } = setupController({
      getAssetsState,
      priceResponse: {
        [MOCK_NATIVE_ASSET]: createMockPriceData(2500),
      },
    });
    const context = createMiddlewareContext({
      response: {
        assetsBalance: {
          'mock-account-id': {
            [MOCK_NATIVE_ASSET]: { amount: '1.5' },
            [MOCK_TOKEN_ASSET]: { amount: '10' },
          },
        },
      },
    });

    await controller.assetsMiddleware(context, vi.fn());

    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledWith(
      [MOCK_NATIVE_ASSET],
      expect.anything(),
      undefined,
    );

    controller.destroy();
  });

  it.each([
    {
      source: 'balance',
      assetId: MOCK_NATIVE_ASSET,
      state: {
        assetsBalance: {
          'mock-account-id': { [MOCK_NATIVE_ASSET]: { amount: '1' } },
        },
      },
    },
    {
      source: 'metadata',
      assetId: METADATA_ONLY_ASSET,
      state: {
        assetsInfo: {
          [METADATA_ONLY_ASSET]: {
            type: 'erc20' as const,
            symbol: 'TOK',
            name: 'Token',
            decimals: 18,
          },
        },
      },
    },
    {
      source: 'custom',
      assetId: CUSTOM_ONLY_ASSET,
      state: {
        customAssets: { 'mock-account-id': [CUSTOM_ONLY_ASSET] },
      },
    },
  ])(
    'middleware does not price a state-only $source asset',
    async ({ assetId, state }) => {
      const { controller, apiClient } = setupController({
        getAssetsState: () => createTestAssetsState(state),
        priceResponse: {
          [assetId]: createMockPriceData(1),
        },
      });

      await controller.assetsMiddleware(
        createMiddlewareContext({ response: {} }),
        vi.fn(),
      );

      expect(apiClient.prices.fetchV3SpotPrices).not.toHaveBeenCalled();

      controller.destroy();
    },
  );

  it('fetch skips malformed asset IDs in balance state and still fetches prices for valid assets', async () => {
    const { controller, apiClient } = setupController({
      balanceState: {
        'mock-account-id': {
          'not-a-valid-caip19': { amount: '999' },
          [MOCK_NATIVE_ASSET]: { amount: '1.5' },
        },
      },
      priceResponse: {
        [MOCK_NATIVE_ASSET]: createMockPriceData(2500),
      },
    });

    const response = await controller.fetch(createDataRequest());

    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledWith(
      [MOCK_NATIVE_ASSET],
      {
        currency: 'usd',
        includeMarketData: true,
        includeWssSupportField: true,
      },
      undefined,
    );
    expect(response.assetsPrice?.[MOCK_NATIVE_ASSET]).toStrictEqual({
      assetPriceType: 'fungible',
      price: 2500,
      usdPrice: 2500,
      pricePercentChange1d: 2.5,
      lastUpdated: expect.any(Number),
      marketCap: 1000000000,
      totalVolume: 50000000,
    });

    controller.destroy();
  });

  it('fetch splits large asset lists into batches of 50', async () => {
    // Generate 120 distinct mock asset IDs to exceed the 50-item batch limit.
    const assetIds = Array.from(
      { length: 120 },
      (_, i) => `eip155:1/erc20:0x${String(i).padStart(40, '0')}`,
    );
    const priceResponse = Object.fromEntries(
      assetIds.map((id) => [id, createMockPriceData(100)]),
    );
    const balanceState = Object.fromEntries(
      assetIds.map((id) => [id, { amount: '1' }]),
    );

    const { controller, apiClient } = setupController({
      balanceState: { 'mock-account-id': balanceState },
      priceResponse,
    });

    const response = await controller.fetch(
      createDataRequest({ chainIds: [] }),
    );

    // With 120 assets and a batch size of 50, the API should be called three times.
    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledTimes(3);
    expect(apiClient.prices.fetchV3SpotPrices.mock.calls[0][0]).toHaveLength(
      50,
    );
    expect(apiClient.prices.fetchV3SpotPrices.mock.calls[1][0]).toHaveLength(
      50,
    );
    expect(apiClient.prices.fetchV3SpotPrices.mock.calls[2][0]).toHaveLength(
      20,
    );
    // All 120 prices should be merged into the response.
    const { assetsPrice } = response;
    expect(Object.keys({ ...assetsPrice })).toHaveLength(120);

    controller.destroy();
  });

  it('fetch uses custom currency', async () => {
    const { controller, apiClient } = setupController({
      getSelectedCurrency: () => 'eur',
      balanceState: {
        'mock-account-id': {
          [MOCK_NATIVE_ASSET]: { amount: '1.5' },
        },
      },
      priceResponse: {
        [MOCK_NATIVE_ASSET]: createMockPriceData(2300),
      },
    });

    await controller.fetch(createDataRequest());

    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ currency: 'eur' }),
      undefined,
    );

    controller.destroy();
  });

  it('fetch filters by account ID', async () => {
    const { controller, apiClient } = setupController({
      balanceState: {
        'mock-account-id': {
          [MOCK_NATIVE_ASSET]: { amount: '1.5' },
        },
        'other-account-id': {
          [MOCK_TOKEN_ASSET]: { amount: '1000' },
        },
      },
      priceResponse: {
        [MOCK_NATIVE_ASSET]: createMockPriceData(2500),
      },
    });

    await controller.fetch(createDataRequest());

    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledWith(
      [MOCK_NATIVE_ASSET],
      expect.anything(),
      undefined,
    );

    controller.destroy();
  });

  it('fetch filters by chain ID', async () => {
    const polygonAsset =
      'eip155:137/erc20:0x0000000000000000000000000000000000001010' as Caip19AssetId;
    const { controller, apiClient } = setupController({
      balanceState: {
        'mock-account-id': {
          [MOCK_NATIVE_ASSET]: { amount: '1.5' },
          [polygonAsset]: { amount: '250' },
        },
      },
      priceResponse: {
        [polygonAsset]: createMockPriceData(0.5),
      },
      supportedNetworks: ['eip155:1', 'eip155:137'],
    });

    await controller.fetch(createDataRequest({ chainIds: [CHAIN_POLYGON] }));

    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledWith(
      [polygonAsset],
      expect.anything(),
      undefined,
    );

    controller.destroy();
  });

  it('fetch includes assets on partialSupport.spotPricesV3 networks', async () => {
    const polygonAsset =
      'eip155:137/erc20:0x0000000000000000000000000000000000001010' as Caip19AssetId;
    const { controller, apiClient } = setupController({
      balanceState: {
        'mock-account-id': {
          [MOCK_NATIVE_ASSET]: { amount: '1.5' },
          [polygonAsset]: { amount: '250' },
        },
      },
      priceResponse: {
        [MOCK_NATIVE_ASSET]: createMockPriceData(2500),
        [polygonAsset]: createMockPriceData(0.5),
      },
      supportedNetworks: ['eip155:1'],
      partialSupportNetworks: ['eip155:137'],
    });

    await controller.fetch(
      createDataRequest({ chainIds: [CHAIN_MAINNET, CHAIN_POLYGON] }),
    );

    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledWith(
      expect.arrayContaining([MOCK_NATIVE_ASSET, polygonAsset]),
      expect.anything(),
      undefined,
    );

    controller.destroy();
  });

  it('fetch excludes assets only listed under partialSupport.spotPricesV2', async () => {
    const polygonAsset =
      'eip155:137/erc20:0x0000000000000000000000000000000000001010' as Caip19AssetId;
    const { controller, apiClient } = setupController({
      balanceState: {
        'mock-account-id': {
          [MOCK_NATIVE_ASSET]: { amount: '1.5' },
          [polygonAsset]: { amount: '250' },
        },
      },
      priceResponse: {
        [MOCK_NATIVE_ASSET]: createMockPriceData(2500),
      },
    });
    apiClient.prices.fetchPriceV2SupportedNetworks.mockResolvedValue({
      fullSupport: ['eip155:1'],
      partialSupport: {
        spotPricesV2: ['eip155:137'],
        spotPricesV3: [],
      },
    });

    await controller.fetch(
      createDataRequest({ chainIds: [CHAIN_MAINNET, CHAIN_POLYGON] }),
    );

    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledWith(
      [MOCK_NATIVE_ASSET],
      expect.anything(),
      undefined,
    );

    controller.destroy();
  });

  it('fetch tolerates a legacy array-shaped partialSupport', async () => {
    const polygonAsset =
      'eip155:137/erc20:0x0000000000000000000000000000000000001010' as Caip19AssetId;
    const { controller, apiClient } = setupController({
      balanceState: {
        'mock-account-id': {
          [polygonAsset]: { amount: '250' },
        },
      },
      priceResponse: {
        [polygonAsset]: createMockPriceData(0.5),
      },
    });
    apiClient.prices.fetchPriceV2SupportedNetworks.mockResolvedValue({
      fullSupport: ['eip155:1'],
      partialSupport: ['eip155:137'],
    });

    await controller.fetch(createDataRequest({ chainIds: [CHAIN_POLYGON] }));

    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledWith(
      [polygonAsset],
      expect.anything(),
      undefined,
    );

    controller.destroy();
  });

  it('fetch filters out non-priceable assets', async () => {
    const tronBandwidthAsset =
      'tron:0x2b6653dc/slip44:bandwidth' as Caip19AssetId;
    const tronEnergyAsset = 'tron:0x2b6653dc/slip44:energy' as Caip19AssetId;
    const tronStakedAsset =
      'tron:0x2b6653dc/slip44:195-staked-for-bandwidth' as Caip19AssetId;

    const { controller, apiClient } = setupController({
      balanceState: {
        'mock-account-id': {
          [MOCK_NATIVE_ASSET]: { amount: '1.5' },
          [tronBandwidthAsset]: { amount: '1000' },
          [tronEnergyAsset]: { amount: '5000' },
          [tronStakedAsset]: { amount: '10000' },
        },
      },
      priceResponse: {
        [MOCK_NATIVE_ASSET]: createMockPriceData(2500),
      },
    });

    await controller.fetch(createDataRequest({ chainIds: [] }));

    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledWith(
      [MOCK_NATIVE_ASSET],
      expect.anything(),
      undefined,
    );

    controller.destroy();
  });

  it('fetch skips assets with invalid market data', async () => {
    const { controller } = setupController({
      balanceState: {
        'mock-account-id': {
          [MOCK_NATIVE_ASSET]: { amount: '1.5' },
          [MOCK_TOKEN_ASSET]: { amount: '1000' },
        },
      },
      priceResponse: {
        [MOCK_NATIVE_ASSET]: createMockPriceData(2500),
        [MOCK_TOKEN_ASSET]: { invalidData: true },
      },
    });

    const response = await controller.fetch(
      createDataRequest({ chainIds: [] }),
    );

    expect(response.assetsPrice?.[MOCK_NATIVE_ASSET]).toBeDefined();
    expect(response.assetsPrice?.[MOCK_TOKEN_ASSET]).toBeUndefined();

    controller.destroy();
  });

  it('fetch handles API errors gracefully', async () => {
    const { controller, apiClient } = setupController({
      balanceState: {
        'mock-account-id': {
          [MOCK_NATIVE_ASSET]: { amount: '1.5' },
        },
      },
    });

    apiClient.prices.fetchV3SpotPrices.mockRejectedValueOnce(
      new Error('API Error'),
    );

    const response = await controller.fetch(createDataRequest());

    expect(response).toStrictEqual({});

    controller.destroy();
  });

  it('fetch handles getState error gracefully', async () => {
    const { controller } = setupController({
      getAssetsState: (): never => {
        throw new Error('State Error');
      },
    });

    const response = await controller.fetch(createDataRequest());

    expect(response).toStrictEqual({});

    controller.destroy();
  });

  it('subscribe performs initial fetch', async () => {
    const { controller, assetsUpdateHandler } = setupController({
      balanceState: {
        'mock-account-id': {
          [MOCK_NATIVE_ASSET]: { amount: '1.5' },
        },
      },
      priceResponse: {
        [MOCK_NATIVE_ASSET]: createMockPriceData(2500),
      },
    });

    await controller.subscribe({
      subscriptionId: 'sub-1',
      request: createDataRequest(),
      isUpdate: false,
      onAssetsUpdate: assetsUpdateHandler,
    });

    expect(assetsUpdateHandler).toHaveBeenCalledTimes(1);
    expect(assetsUpdateHandler).toHaveBeenCalledWith(
      expect.objectContaining({
        assetsPrice: expect.objectContaining({
          [MOCK_NATIVE_ASSET]: expect.any(Object),
        }),
      }),
    );

    controller.destroy();
  });

  it('subscribe polls at specified interval', async () => {
    vi.useFakeTimers();
    const { controller, apiClient } = setupController({
      pollInterval: 5000,
      balanceState: {
        'mock-account-id': {
          [MOCK_NATIVE_ASSET]: { amount: '1.5' },
        },
      },
      priceResponse: {
        [MOCK_NATIVE_ASSET]: createMockPriceData(2500),
      },
    });

    await controller.subscribe({
      subscriptionId: 'sub-1',
      request: createDataRequest(),
      isUpdate: false,
      onAssetsUpdate: vi.fn(),
    });

    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(5000);
    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledTimes(2);

    controller.destroy();
  });

  it('subscribe uses request updateInterval when provided', async () => {
    vi.useFakeTimers();
    const { controller, apiClient } = setupController({
      pollInterval: 60000,
      balanceState: {
        'mock-account-id': {
          [MOCK_NATIVE_ASSET]: { amount: '1.5' },
        },
      },
      priceResponse: {
        [MOCK_NATIVE_ASSET]: createMockPriceData(2500),
      },
    });

    await controller.subscribe({
      subscriptionId: 'sub-1',
      request: createDataRequest({ updateInterval: 10000 }),
      isUpdate: false,
      onAssetsUpdate: vi.fn(),
    });

    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledTimes(1);

    // Advance one tick at a time, flushing microtasks between each so the
    // async pollFn completes and inflight promises settle before the next tick.
    for (let i = 2; i <= 7; i++) {
      await vi.advanceTimersByTimeAsync(10000);
      expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledTimes(i);
    }

    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledTimes(7);

    controller.destroy();
  });

  it('subscribe update refreshes request and fetches missing prices', async () => {
    const { controller, apiClient } = setupController({
      balanceState: {
        'mock-account-id': {
          [MOCK_NATIVE_ASSET]: { amount: '1.5' },
        },
      },
      priceResponse: {
        [MOCK_NATIVE_ASSET]: createMockPriceData(2500),
      },
    });

    await controller.subscribe({
      subscriptionId: 'sub-1',
      request: createDataRequest(),
      isUpdate: false,
      onAssetsUpdate: vi.fn(),
    });

    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledTimes(1);

    // Freshness TTL skips re-fetch for the same recently priced asset.
    await controller.subscribe({
      subscriptionId: 'sub-1',
      request: createDataRequest({ chainIds: [CHAIN_POLYGON] }),
      isUpdate: true,
      onAssetsUpdate: vi.fn(),
    });

    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledTimes(1);

    controller.destroy();
  });

  it('subscribe update fetches newly held assets that have no price yet', async () => {
    let balanceState: Record<string, Record<string, { amount: string }>> = {};
    const getAssetsState = vi.fn(() => ({
      assetsBalance: balanceState,
      assetsPrice: {},
      assetsInfo: {},
      customAssets: {},
      assetPreferences: {},
      selectedCurrency: 'usd' as const,
    }));
    const { controller, apiClient, assetsUpdateHandler } = setupController({
      getAssetsState,
      priceResponse: {
        [MOCK_NATIVE_ASSET]: createMockPriceData(2500),
        [MOCK_TOKEN_ASSET]: createMockPriceData(1),
      },
    });

    await controller.subscribe({
      subscriptionId: 'sub-1',
      request: createDataRequest(),
      isUpdate: false,
      onAssetsUpdate: assetsUpdateHandler,
    });

    // Initial subscribe had no balances, so no price API call.
    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledTimes(0);
    expect(assetsUpdateHandler).not.toHaveBeenCalled();

    // Simulate natives/defaults being seeded after the first subscribe.
    balanceState = {
      'mock-account-id': {
        [MOCK_NATIVE_ASSET]: { amount: '0' },
        [MOCK_TOKEN_ASSET]: { amount: '0' },
      },
    };

    await controller.subscribe({
      subscriptionId: 'sub-1',
      request: createDataRequest(),
      isUpdate: true,
      onAssetsUpdate: assetsUpdateHandler,
    });

    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalled();
    expect(assetsUpdateHandler).toHaveBeenCalledWith(
      expect.objectContaining({
        assetsPrice: expect.objectContaining({
          [MOCK_NATIVE_ASSET]: expect.any(Object),
        }),
        updateMode: 'merge',
      }),
    );

    controller.destroy();
  });

  it('subscribe update swallows onAssetsUpdate errors without throwing', async () => {
    let balanceState: Record<string, Record<string, { amount: string }>> = {};
    const getAssetsState = vi.fn(() => ({
      assetsBalance: balanceState,
      assetsPrice: {},
      assetsInfo: {},
      customAssets: {},
      assetPreferences: {},
      selectedCurrency: 'usd' as const,
    }));
    const { controller } = setupController({
      getAssetsState,
      priceResponse: {
        [MOCK_NATIVE_ASSET]: createMockPriceData(2500),
      },
    });

    await controller.subscribe({
      subscriptionId: 'sub-1',
      request: createDataRequest(),
      isUpdate: false,
      onAssetsUpdate: vi.fn(),
    });

    balanceState = {
      'mock-account-id': {
        [MOCK_NATIVE_ASSET]: { amount: '0' },
      },
    };

    expect(
      await controller.subscribe({
        subscriptionId: 'sub-1',
        request: createDataRequest(),
        isUpdate: true,
        onAssetsUpdate: vi.fn().mockRejectedValue(new Error('handler failed')),
      }),
    ).toBeUndefined();

    controller.destroy();
  });

  it('subscribe does not report when no prices fetched', async () => {
    const { controller, assetsUpdateHandler } = setupController({
      balanceState: {},
      priceResponse: {},
    });

    await controller.subscribe({
      subscriptionId: 'sub-1',
      request: createDataRequest(),
      isUpdate: false,
      onAssetsUpdate: assetsUpdateHandler,
    });

    expect(assetsUpdateHandler).not.toHaveBeenCalled();

    controller.destroy();
  });

  it('unsubscribe stops polling', async () => {
    vi.useFakeTimers();
    const { controller, apiClient } = setupController({
      pollInterval: 5000,
      balanceState: {
        'mock-account-id': {
          [MOCK_NATIVE_ASSET]: { amount: '1.5' },
        },
      },
      priceResponse: {
        [MOCK_NATIVE_ASSET]: createMockPriceData(2500),
      },
    });

    await controller.subscribe({
      subscriptionId: 'sub-1',
      request: createDataRequest(),
      isUpdate: false,
      onAssetsUpdate: vi.fn(),
    });

    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledTimes(1);

    await controller.unsubscribe('sub-1');

    await vi.advanceTimersByTimeAsync(10000);

    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledTimes(1);

    controller.destroy();
  });

  it('middleware passes to next when the response has no balances', async () => {
    const { controller } = setupController();

    const next = vi.fn().mockResolvedValue(undefined);
    const context = createMiddlewareContext({
      response: {},
    });

    await controller.assetsMiddleware(context, next);

    expect(next).toHaveBeenCalledWith(context);

    controller.destroy();
  });

  it('fetchAssetPrices requests spot prices for the given assets', async () => {
    const { controller, apiClient } = setupController({
      priceResponse: {
        [MOCK_TOKEN_ASSET]: createMockPriceData(1.0),
      },
    });

    const prices = await controller.fetchAssetPrices([MOCK_TOKEN_ASSET]);

    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledWith(
      [MOCK_TOKEN_ASSET],
      {
        currency: 'usd',
        includeMarketData: true,
        includeWssSupportField: true,
      },
      undefined,
    );
    expect(prices[MOCK_TOKEN_ASSET]).toMatchObject({
      assetPriceType: 'fungible',
      price: 1,
    });

    controller.destroy();
  });

  it('middleware fetches prices for assets in the balance response', async () => {
    const { controller, apiClient } = setupController({
      priceResponse: {
        [MOCK_TOKEN_ASSET]: createMockPriceData(1.0),
      },
    });

    const next = vi.fn().mockResolvedValue(undefined);
    const context = createMiddlewareContext({
      response: {
        assetsBalance: {
          'mock-account-id': {
            [MOCK_TOKEN_ASSET]: { amount: '1' },
          },
        },
      },
    });

    await controller.assetsMiddleware(context, next);

    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledWith(
      [normalizeAssetId(MOCK_TOKEN_ASSET)],
      {
        currency: 'usd',
        includeMarketData: true,
        includeWssSupportField: true,
      },
      undefined,
    );
    expect(context.response.assetsPrice?.[MOCK_TOKEN_ASSET]).toStrictEqual({
      assetPriceType: 'fungible',
      price: 1.0,
      usdPrice: 1.0,
      pricePercentChange1d: 2.5,
      lastUpdated: expect.any(Number),
      marketCap: 1000000000,
      totalVolume: 50000000,
    });
    expect(next).toHaveBeenCalledWith(context);

    controller.destroy();
  });

  it('middleware does not fetch a token that already has a price', async () => {
    const { controller, apiClient } = setupController({
      getAssetsState: () =>
        createTestAssetsState({
          assetsBalance: {
            'mock-account-id': {
              [MOCK_TOKEN_ASSET]: { amount: '1' },
              [MOCK_NATIVE_ASSET]: { amount: '2' },
            },
          },
          assetsPrice: {
            [normalizeAssetId(MOCK_TOKEN_ASSET)]: {
              assetPriceType: 'fungible',
              price: 1,
              usdPrice: 1,
              lastUpdated: 1,
            },
          },
        }),
      priceResponse: {
        [MOCK_NATIVE_ASSET]: createMockPriceData(2500),
      },
    });

    const next = vi.fn().mockResolvedValue(undefined);
    const context = createMiddlewareContext({
      response: {
        assetsBalance: {
          'mock-account-id': {
            [MOCK_TOKEN_ASSET]: { amount: '1' },
            [MOCK_NATIVE_ASSET]: { amount: '2' },
          },
        },
      },
    });

    await controller.assetsMiddleware(context, next);

    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledTimes(1);
    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledWith(
      [MOCK_NATIVE_ASSET],
      {
        currency: 'usd',
        includeMarketData: true,
        includeWssSupportField: true,
      },
      undefined,
    );

    controller.destroy();
  });

  it('fetch still requests a token that already has a price', async () => {
    const { controller, apiClient } = setupController({
      getAssetsState: () =>
        createTestAssetsState({
          assetsBalance: {
            'mock-account-id': {
              [MOCK_TOKEN_ASSET]: { amount: '1' },
            },
          },
          assetsPrice: {
            [MOCK_TOKEN_ASSET]: {
              assetPriceType: 'fungible',
              price: 1,
              usdPrice: 1,
              lastUpdated: 1,
            },
          },
        }),
      priceResponse: {
        [MOCK_TOKEN_ASSET]: createMockPriceData(1.0),
      },
    });

    await controller.fetch(createDataRequest());

    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledWith(
      [normalizeAssetId(MOCK_TOKEN_ASSET)],
      {
        currency: 'usd',
        includeMarketData: true,
        includeWssSupportField: true,
      },
      undefined,
    );

    controller.destroy();
  });

  it('middleware filters out non-priceable balance assets', async () => {
    const tronBandwidthAsset =
      'tron:0x2b6653dc/slip44:bandwidth' as Caip19AssetId;

    const { controller, apiClient } = setupController({
      priceResponse: {},
    });

    const next = vi.fn().mockResolvedValue(undefined);
    const context = createMiddlewareContext({
      response: {
        assetsBalance: {
          'mock-account-id': {
            [tronBandwidthAsset]: { amount: '1' },
          },
        },
      },
    });

    await controller.assetsMiddleware(context, next);

    expect(apiClient.prices.fetchV3SpotPrices).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(context);

    controller.destroy();
  });

  it('middleware handles API error gracefully', async () => {
    const { controller, apiClient } = setupController();

    apiClient.prices.fetchV3SpotPrices.mockRejectedValueOnce(
      new Error('API Error'),
    );

    const next = vi.fn().mockResolvedValue(undefined);
    const context = createMiddlewareContext({
      response: {
        assetsBalance: {
          'mock-account-id': {
            [MOCK_TOKEN_ASSET]: { amount: '1' },
          },
        },
      },
    });

    await controller.assetsMiddleware(context, next);

    expect(next).toHaveBeenCalledWith(context);

    controller.destroy();
  });

  it('middleware merges prices into existing response', async () => {
    const anotherAsset =
      'eip155:1/erc20:0x6b175474e89094c44da98b954eedeac495271d0f' as Caip19AssetId;

    const { controller } = setupController({
      priceResponse: {
        [MOCK_TOKEN_ASSET]: createMockPriceData(1.0),
      },
    });

    const next = vi.fn().mockResolvedValue(undefined);
    const context = createMiddlewareContext({
      response: {
        assetsPrice: {
          [anotherAsset]: {
            assetPriceType: 'fungible',
            price: 1.0,
            usdPrice: 1.0,
            lastUpdated: Date.now(),
          },
        },
        assetsBalance: {
          'mock-account-id': {
            [MOCK_TOKEN_ASSET]: { amount: '1' },
          },
        },
      },
    });

    await controller.assetsMiddleware(context, next);

    expect(context.response.assetsPrice?.[anotherAsset]).toBeDefined();
    expect(context.response.assetsPrice?.[MOCK_TOKEN_ASSET]).toBeDefined();

    controller.destroy();
  });

  it('skips fetching prices for assets fetched within the freshness TTL', async () => {
    const { controller, apiClient } = setupController({
      balanceState: {
        'mock-account-id': {
          [MOCK_NATIVE_ASSET]: { amount: '1.5' },
        },
      },
      priceResponse: {
        [MOCK_NATIVE_ASSET]: createMockPriceData(2500),
      },
    });

    // First fetch — asset is stale, API is called
    await controller.fetch(createDataRequest());
    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledTimes(1);

    // Second fetch immediately after — asset is fresh, API is NOT called again
    await controller.fetch(createDataRequest());
    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledTimes(1);

    controller.destroy();
  });

  it('re-fetches prices after the freshness TTL expires', async () => {
    vi.useFakeTimers();
    const { controller, apiClient } = setupController({
      pollInterval: 10_000,
      balanceState: {
        'mock-account-id': {
          [MOCK_NATIVE_ASSET]: { amount: '1.5' },
        },
      },
      priceResponse: {
        [MOCK_NATIVE_ASSET]: createMockPriceData(2500),
      },
    });

    await controller.fetch(createDataRequest());
    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledTimes(1);

    // Advance past the TTL (pollInterval = 10s is used as freshness TTL)
    await vi.advanceTimersByTimeAsync(11_000);

    await controller.fetch(createDataRequest());
    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledTimes(2);

    controller.destroy();
  });

  it('caps the freshness TTL below the poll interval so fetch latency does not skip every other poll', async () => {
    const pollInterval = 10_000;
    // `fetchedAt` is stamped when a fetch completes, i.e. slightly after the
    // tick that triggered it. Simulate that latency so the timestamp lands
    // inside the (tick - tick + pollInterval) window. With a TTL equal to the
    // poll interval the asset would still read as "fresh" on the next tick and
    // be skipped, making the subscription re-fetch only every other poll.
    const fetchLatencyMs = 500;

    vi.useFakeTimers();
    vi.setSystemTime(fetchLatencyMs);

    const { controller, apiClient } = setupController({
      pollInterval,
      balanceState: {
        'mock-account-id': {
          [MOCK_NATIVE_ASSET]: { amount: '1.5' },
        },
      },
      priceResponse: {
        [MOCK_NATIVE_ASSET]: createMockPriceData(2500),
      },
    });

    // Initial poll: completes at t = fetchLatencyMs, stamping that as the
    // fetched-at time. The cap (0.9 * pollInterval = 9000ms) is applied here.
    await controller.subscribe({
      subscriptionId: 'sub-1',
      request: createDataRequest(),
      isUpdate: false,
      onAssetsUpdate: vi.fn(),
    });
    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledTimes(1);

    // Next tick fires one full interval after the logical tick (t = 0), so
    // now - fetchedAt = pollInterval - fetchLatencyMs = 9500ms. That is below
    // the poll interval but above the capped TTL (9000ms), so the asset is
    // stale and must be re-fetched rather than skipped.
    vi.setSystemTime(pollInterval);
    await controller.fetch(createDataRequest());
    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledTimes(2);

    controller.destroy();
  });

  it('invalidatePriceCache allows re-fetching assets that were fresh', async () => {
    const { controller, apiClient } = setupController({
      priceResponse: {
        [MOCK_TOKEN_ASSET]: createMockPriceData(1.0),
      },
    });

    const next = vi.fn().mockResolvedValue(undefined);
    const balanceResponse = {
      assetsBalance: {
        'mock-account-id': {
          [MOCK_TOKEN_ASSET]: { amount: '1' },
        },
      },
    };

    // First call — populates freshness cache
    const context1 = createMiddlewareContext({
      response: balanceResponse,
    });
    await controller.assetsMiddleware(context1, next);
    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledTimes(1);

    // Second call — skipped (fresh)
    const context2 = createMiddlewareContext({
      response: balanceResponse,
    });
    await controller.assetsMiddleware(context2, next);
    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledTimes(1);

    // Invalidate cache, then fetch again — API is called
    controller.invalidatePriceCache();
    const context3 = createMiddlewareContext({
      response: balanceResponse,
    });
    await controller.assetsMiddleware(context3, next);
    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledTimes(2);

    controller.destroy();
  });

  it('coalesces parallel fetches for the same asset into a single API call', async () => {
    vi.useFakeTimers();
    let resolveApi!: (value: Record<string, unknown>) => void;
    const apiPromise = new Promise<Record<string, unknown>>((resolve) => {
      resolveApi = resolve;
    });

    const { controller, apiClient } = setupController({
      priceResponse: {
        [MOCK_TOKEN_ASSET]: createMockPriceData(1.0),
      },
    });

    // Make the API call hang until we resolve manually
    apiClient.prices.fetchV3SpotPrices.mockReturnValue(apiPromise);

    const next = vi.fn().mockResolvedValue(undefined);
    const balanceResponse = {
      assetsBalance: {
        'mock-account-id': {
          [MOCK_TOKEN_ASSET]: { amount: '1' },
        },
      },
    };

    // Fire two parallel middleware calls for the same asset
    const context1 = createMiddlewareContext({
      response: balanceResponse,
    });
    const context2 = createMiddlewareContext({
      response: balanceResponse,
    });

    const promise1 = controller.assetsMiddleware(context1, next);
    const promise2 = controller.assetsMiddleware(context2, next);

    // Only ONE API call should have been made (second call joins inflight)
    await vi.advanceTimersByTimeAsync(10000);
    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledTimes(1);

    resolveApi({ [MOCK_TOKEN_ASSET]: createMockPriceData(1.0) });
    await Promise.all([promise1, promise2]);

    // Still only one API call total
    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledTimes(1);

    // Both contexts received the price
    expect(context1.response.assetsPrice?.[MOCK_TOKEN_ASSET]).toBeDefined();
    expect(context2.response.assetsPrice?.[MOCK_TOKEN_ASSET]).toBeDefined();

    controller.destroy();
  });

  it('freshness is per-asset — stale assets are fetched while fresh ones are skipped', async () => {
    const { controller, apiClient } = setupController({
      balanceState: {
        'mock-account-id': {
          [MOCK_NATIVE_ASSET]: { amount: '1.5' },
        },
      },
      priceResponse: {
        [MOCK_NATIVE_ASSET]: createMockPriceData(2500),
        [MOCK_TOKEN_ASSET]: createMockPriceData(1.0),
      },
    });

    // Fetch only MOCK_NATIVE_ASSET via balance state
    await controller.fetch(createDataRequest());
    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledTimes(1);
    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledWith(
      [MOCK_NATIVE_ASSET],
      expect.anything(),
      undefined,
    );

    // The response adds MOCK_TOKEN_ASSET while state still contains the fresh native.
    const next = vi.fn().mockResolvedValue(undefined);
    const context = createMiddlewareContext({
      response: {
        assetsBalance: {
          'mock-account-id': {
            [MOCK_TOKEN_ASSET]: { amount: '1' },
          },
        },
      },
    });
    await controller.assetsMiddleware(context, next);

    // Only MOCK_TOKEN_ASSET should be sent to the API (MOCK_NATIVE_ASSET is fresh)
    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledTimes(2);
    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenLastCalledWith(
      [normalizeAssetId(MOCK_TOKEN_ASSET)],
      expect.anything(),
      undefined,
    );

    controller.destroy();
  });

  it('destroy clears the freshness cache', async () => {
    const { controller, apiClient } = setupController({
      balanceState: {
        'mock-account-id': {
          [MOCK_NATIVE_ASSET]: { amount: '1.5' },
        },
      },
      priceResponse: {
        [MOCK_NATIVE_ASSET]: createMockPriceData(2500),
      },
    });

    await controller.fetch(createDataRequest());
    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledTimes(1);

    controller.destroy();

    // Re-create a new controller instance to verify state is gone
    // (destroy clears the priceFetchedAt map — for the same instance it won't poll after destroy)
    const controller2 = new PriceDataSource({
      queryApiClient:
        apiClient as unknown as PriceDataSourceOptions['queryApiClient'],
      messenger: createUnavailableMarketStatsMessenger(),
      getSelectedCurrency: (): SupportedCurrency => 'usd',
      getAssetsState: (): AssetsControllerState =>
        createTestAssetsState({
          assetsBalance: {
            'mock-account-id': {
              [MOCK_NATIVE_ASSET]: { amount: '1.5' },
            },
          },
        }),
    });

    await controller2.fetch(createDataRequest());
    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledTimes(2);

    controller2.destroy();
  });

  it('destroy stops the price poll', async () => {
    vi.useFakeTimers();
    const polygonAsset =
      'eip155:137/erc20:0x0000000000000000000000000000000000001010' as Caip19AssetId;

    const { controller, apiClient } = setupController({
      pollInterval: 5000,
      balanceState: {
        'mock-account-id': {
          [MOCK_NATIVE_ASSET]: { amount: '1.5' },
          [polygonAsset]: { amount: '250' },
        },
      },
      priceResponse: {
        [MOCK_NATIVE_ASSET]: createMockPriceData(2500),
        [polygonAsset]: createMockPriceData(0.5),
      },
      supportedNetworks: ['eip155:1', 'eip155:137'],
    });

    await controller.subscribe({
      subscriptionId: 'sub-1',
      request: createDataRequest(),
      isUpdate: false,
      onAssetsUpdate: vi.fn(),
    });

    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledTimes(1);

    controller.destroy();

    await vi.advanceTimersByTimeAsync(10000);

    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledTimes(1);
  });

  it.each([
    { pattern: '/slip44:bandwidth', asset: 'tron:0x2b6653dc/slip44:bandwidth' },
    { pattern: '/slip44:energy', asset: 'tron:0x2b6653dc/slip44:energy' },
    {
      pattern: '/slip44:maximum-bandwidth',
      asset: 'tron:0x2b6653dc/slip44:maximum-bandwidth',
    },
    {
      pattern: '/slip44:maximum-energy',
      asset: 'tron:0x2b6653dc/slip44:maximum-energy',
    },
    {
      pattern: 'slip44:NUMBER-staked-for-',
      asset: 'tron:728126428/slip44:195-staked-for-bandwidth',
    },
    {
      pattern: 'slip44:NUMBER-ready-for-withdrawal',
      asset: 'tron:728126428/slip44:195-ready-for-withdrawal',
    },
    {
      pattern: 'slip44:NUMBER-in-lock-period',
      asset: 'tron:728126428/slip44:195-in-lock-period',
    },
    {
      pattern: 'slip44:NUMBER-staking-rewards',
      asset: 'tron:728126428/slip44:195-staking-rewards',
    },
  ])(
    'filters out non-priceable asset with pattern: $pattern',
    async ({ asset }) => {
      const { controller, apiClient } = setupController({
        balanceState: {
          'mock-account-id': {
            [asset]: { amount: '1000' },
          },
        },
      });

      await controller.fetch(createDataRequest({ chainIds: [] }));

      expect(apiClient.prices.fetchV3SpotPrices).not.toHaveBeenCalled();

      controller.destroy();
    },
  );

  describe('supported networks filtering', () => {
    const SUPPORTED_SOLANA_CHAIN = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
    const SUPPORTED_SOLANA_ASSET = `${SUPPORTED_SOLANA_CHAIN}/slip44:501`;
    const UNSUPPORTED_SOLANA_CHAIN = 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1';
    const UNSUPPORTED_SOLANA_ASSET = `${UNSUPPORTED_SOLANA_CHAIN}/slip44:501`;
    const MALFORMED_ASSET_ID = 'not-a-valid-caip19' as Caip19AssetId;

    const arrangeMiddleware = ({
      assets = [],
      supportedNetworks = ['eip155:1'],
    }: {
      assets?: Caip19AssetId[];
      supportedNetworks?: string[];
    }): {
      controller: PriceDataSource;
      apiClient: MockApiClient;
      act: () => Promise<unknown>;
      context: Context;
    } => {
      const result = setupController({
        priceResponse: {
          [SUPPORTED_SOLANA_ASSET]: createMockPriceData(150),
        },
        supportedNetworks,
      });

      const context = createMiddlewareContext({
        request: createDataRequest({
          chainIds: [SUPPORTED_SOLANA_CHAIN, UNSUPPORTED_SOLANA_CHAIN],
        }),
        response: {
          assetsBalance: {
            'mock-account-id': Object.fromEntries(
              assets.map((assetId) => [assetId, { amount: '1' }]),
            ),
          },
        },
      });

      return {
        controller: result.controller,
        apiClient: result.apiClient,
        act: () => result.controller.assetsMiddleware(context, vi.fn()),
        context,
      };
    };

    const testCases = [
      {
        name: 'filters unsupported assets but fetches supported ones',
        assets: [SUPPORTED_SOLANA_ASSET, UNSUPPORTED_SOLANA_ASSET],
        expectAPI: ({
          apiClient,
        }: ReturnType<typeof arrangeMiddleware>): void => {
          expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledWith(
            [SUPPORTED_SOLANA_ASSET],
            expect.anything(),
            undefined,
          );
        },
      },
      {
        name: 'filters out balance assets from unsupported networks',
        assets: [UNSUPPORTED_SOLANA_ASSET],
        expectAPI: ({
          apiClient,
        }: ReturnType<typeof arrangeMiddleware>): void => {
          expect(apiClient.prices.fetchV3SpotPrices).not.toHaveBeenCalled();
        },
      },
      {
        name: 'filters out malformed asset IDs when checking supported networks',
        assets: [MALFORMED_ASSET_ID],
        expectAPI: ({
          apiClient,
        }: ReturnType<typeof arrangeMiddleware>): void => {
          expect(apiClient.prices.fetchV3SpotPrices).not.toHaveBeenCalled();
        },
      },
    ];

    it.each(testCases)(
      'balance price updates: $name',
      async ({ assets, expectAPI }) => {
        expect.hasAssertions();
        const setup = arrangeMiddleware({
          assets: assets as Caip19AssetId[],
          supportedNetworks: [SUPPORTED_SOLANA_CHAIN],
        });

        await setup.act();
        expectAPI(setup);
        setup.controller.destroy();
      },
    );
  });
});

type MarketStatsActions = MessengerActions<MarketStatsPriceStreamMessenger>;
type MarketStatsEvents = MessengerEvents<MarketStatsPriceStreamMessenger>;
type MarketStatsRootMessenger = Messenger<
  MockAnyNamespace,
  MarketStatsActions,
  MarketStatsEvents | MarketStatsServicePricesUpdatedEvent
>;

function createMarketStatsMessenger(): {
  root: MarketStatsRootMessenger;
  messenger: MarketStatsPriceStreamMessenger;
  subscribe: Mock;
  unsubscribe: Mock;
  open: Map<string, { assetId: string; currency: string }>;
} {
  const root: MarketStatsRootMessenger = new Messenger({
    namespace: MOCK_ANY_NAMESPACE,
  });
  const messenger = new Messenger<
    'AssetsController',
    MarketStatsActions,
    MarketStatsEvents,
    MarketStatsRootMessenger
  >({
    namespace: 'AssetsController',
    parent: root,
  });
  root.delegate({
    messenger,
    actions: [
      'MarketStatsService:subscribe',
      'MarketStatsService:unsubscribe',
      'MarketStatsService:getSubscriptions',
      'MarketStatsService:getChainStatuses',
    ],
    events: [],
  });

  const open = new Map<string, { assetId: string; currency: string }>();
  const keyOf = (entry: { assetId: string; currency: string }): string =>
    `${entry.assetId}::${entry.currency.toLowerCase()}`;
  const asList = (
    requested:
      | { assetId: string; currency: string }
      | readonly { assetId: string; currency: string }[],
  ): readonly { assetId: string; currency: string }[] =>
    'assetId' in requested ? [requested] : requested;

  const subscribe = vi.fn(
    async (
      requested:
        | { assetId: string; currency: string }
        | readonly { assetId: string; currency: string }[],
    ) => {
      for (const entry of asList(requested)) {
        open.set(keyOf(entry), entry);
      }
    },
  );
  const unsubscribe = vi.fn(
    async (
      requested:
        | { assetId: string; currency: string }
        | readonly { assetId: string; currency: string }[],
    ) => {
      for (const entry of asList(requested)) {
        open.delete(keyOf(entry));
      }
    },
  );
  root.registerActionHandler('MarketStatsService:subscribe', subscribe);
  root.registerActionHandler('MarketStatsService:unsubscribe', unsubscribe);
  root.registerActionHandler('MarketStatsService:getSubscriptions', () => [
    ...open.values(),
  ]);

  root.registerActionHandler('MarketStatsService:getChainStatuses', () => []);

  return { root, messenger, subscribe, unsubscribe, open };
}

describe('PriceDataSource market-stats', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const balanceState = {
    'mock-account-id': {
      [MOCK_NATIVE_ASSET]: { amount: '1.5' },
      [MOCK_TOKEN_ASSET]: { amount: '10' },
    },
  };

  it('streams assets with wssSupport and keeps polling every tracked asset', async () => {
    const { messenger, subscribe } = createMarketStatsMessenger();
    const { controller, apiClient, assetsUpdateHandler } = setupController({
      pollInterval: 5000,
      messenger,
      balanceState,
      priceResponse: {
        [MOCK_NATIVE_ASSET]: { ...createMockPriceData(2500), wssSupport: true },
        [MOCK_TOKEN_ASSET]: {
          ...createMockPriceData(1),
          wssSupport: false,
          totalVolume: 10,
        },
      },
    });

    await controller.subscribe({
      subscriptionId: 'sub-1',
      request: createDataRequest(),
      isUpdate: false,
      onAssetsUpdate: assetsUpdateHandler,
    });

    expect(subscribe).toHaveBeenCalledWith(
      [
        {
          assetId: MOCK_NATIVE_ASSET,
          currency: 'usd',
        },
      ],
      MARKET_STATS_PRICE_STREAM_CALLER,
    );
    expect(subscribe).toHaveBeenCalledTimes(1);

    const callsAfterSubscribe =
      apiClient.prices.fetchV3SpotPrices.mock.calls.length;
    await vi.advanceTimersByTimeAsync(5000);

    const laterCalls =
      apiClient.prices.fetchV3SpotPrices.mock.calls.slice(callsAfterSubscribe);
    expect(laterCalls[0]?.[0]).toStrictEqual([
      MOCK_NATIVE_ASSET,
      'eip155:1/erc20:0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
    ]);

    controller.destroy();
  });

  it('subscribes a streamable asset added to balances on the next poll', async () => {
    const { messenger, subscribe } = createMarketStatsMessenger();
    const balances = {
      'mock-account-id': {
        [MOCK_NATIVE_ASSET]: { amount: '1.5' },
      },
    };
    const { controller, assetsUpdateHandler } = setupController({
      pollInterval: 180_000,
      messenger,
      balanceState: balances,
      priceResponse: {
        [MOCK_NATIVE_ASSET]: { ...createMockPriceData(2500), wssSupport: true },
        [MOCK_TOKEN_ASSET]: { ...createMockPriceData(1), wssSupport: true },
      },
    });

    await controller.subscribe({
      subscriptionId: 'sub-1',
      request: createDataRequest(),
      isUpdate: false,
      onAssetsUpdate: assetsUpdateHandler,
    });
    expect(subscribe).toHaveBeenCalledTimes(1);

    balances['mock-account-id'][MOCK_TOKEN_ASSET] = { amount: '10' };

    expect(subscribe).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(180_000);

    expect(subscribe).toHaveBeenCalledTimes(2);
    expect(subscribe).toHaveBeenLastCalledWith(
      [
        {
          assetId: MOCK_NATIVE_ASSET,
          currency: 'usd',
        },
        {
          assetId: 'eip155:1/erc20:0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
          currency: 'usd',
        },
      ],
      MARKET_STATS_PRICE_STREAM_CALLER,
    );

    controller.destroy();
  });

  it('keeps polling when MarketStatsService is not registered', async () => {
    const { controller, apiClient, assetsUpdateHandler } = setupController({
      pollInterval: 5000,
      messenger: createUnavailableMarketStatsMessenger(),
      balanceState: {
        'mock-account-id': {
          [MOCK_NATIVE_ASSET]: { amount: '1.5' },
        },
      },
      priceResponse: {
        [MOCK_NATIVE_ASSET]: { ...createMockPriceData(2500), wssSupport: true },
      },
    });

    await controller.subscribe({
      subscriptionId: 'sub-1',
      request: createDataRequest(),
      isUpdate: false,
      onAssetsUpdate: assetsUpdateHandler,
    });

    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(apiClient.prices.fetchV3SpotPrices).toHaveBeenCalledTimes(2);

    controller.destroy();
  });

  it('polls an asset when the market-stats subscribe is rejected', async () => {
    const { messenger, subscribe } = createMarketStatsMessenger();
    subscribe.mockRejectedValue(
      new Error(`Request failed: market-stats.v1.${MOCK_NATIVE_ASSET}.usd`),
    );
    const { controller, apiClient, assetsUpdateHandler } = setupController({
      pollInterval: 5000,
      messenger,
      balanceState: {
        'mock-account-id': {
          [MOCK_NATIVE_ASSET]: { amount: '1.5' },
        },
      },
      priceResponse: {
        [MOCK_NATIVE_ASSET]: { ...createMockPriceData(2500), wssSupport: true },
      },
    });

    await controller.subscribe({
      subscriptionId: 'sub-1',
      request: createDataRequest(),
      isUpdate: false,
      onAssetsUpdate: assetsUpdateHandler,
    });

    expect(subscribe).toHaveBeenCalledTimes(1);
    const callsAfterSubscribe =
      apiClient.prices.fetchV3SpotPrices.mock.calls.length;

    await vi.advanceTimersByTimeAsync(5000);

    expect(subscribe).toHaveBeenCalledTimes(2);
    const laterCalls =
      apiClient.prices.fetchV3SpotPrices.mock.calls.slice(callsAfterSubscribe);
    expect(laterCalls[0]?.[0]).toStrictEqual([MOCK_NATIVE_ASSET]);

    controller.destroy();
  });

  it('retries a rejected subscribe on the next reconcile', async () => {
    const { messenger, subscribe } = createMarketStatsMessenger();
    subscribe.mockRejectedValueOnce(
      new Error(`Request failed: market-stats.v1.${MOCK_NATIVE_ASSET}.usd`),
    );
    const { controller, assetsUpdateHandler } = setupController({
      pollInterval: 5000,
      messenger,
      balanceState: {
        'mock-account-id': {
          [MOCK_NATIVE_ASSET]: { amount: '1.5' },
        },
      },
      priceResponse: {
        [MOCK_NATIVE_ASSET]: { ...createMockPriceData(2500), wssSupport: true },
      },
    });

    await controller.subscribe({
      subscriptionId: 'sub-1',
      request: createDataRequest(),
      isUpdate: false,
      onAssetsUpdate: assetsUpdateHandler,
    });
    expect(subscribe).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(5000);

    expect(subscribe).toHaveBeenCalledTimes(2);

    controller.destroy();
  });

  it('sends the remaining assets when one leaves the price-fetch set', async () => {
    const balances = {
      'mock-account-id': {
        [MOCK_NATIVE_ASSET]: { amount: '1.5' },
        [MOCK_TOKEN_ASSET]: { amount: '10' },
      },
    };
    const { messenger, subscribe } = createMarketStatsMessenger();
    const { controller, assetsUpdateHandler } = setupController({
      pollInterval: 5000,
      messenger,
      balanceState: balances,
      priceResponse: {
        [MOCK_NATIVE_ASSET]: { ...createMockPriceData(2500), wssSupport: true },
        [MOCK_TOKEN_ASSET]: { ...createMockPriceData(1), wssSupport: true },
      },
    });

    await controller.subscribe({
      subscriptionId: 'sub-1',
      request: createDataRequest(),
      isUpdate: false,
      onAssetsUpdate: assetsUpdateHandler,
    });

    expect(subscribe).toHaveBeenCalledWith(
      [
        {
          assetId: MOCK_NATIVE_ASSET,
          currency: 'usd',
        },
        {
          assetId: 'eip155:1/erc20:0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
          currency: 'usd',
        },
      ],
      MARKET_STATS_PRICE_STREAM_CALLER,
    );

    delete balances['mock-account-id'][MOCK_TOKEN_ASSET];
    await controller.reconcileMarketStreams();

    expect(subscribe).toHaveBeenLastCalledWith(
      [
        {
          assetId: MOCK_NATIVE_ASSET,
          currency: 'usd',
        },
      ],
      MARKET_STATS_PRICE_STREAM_CALLER,
    );

    controller.destroy();
  });

  it('shares one run between overlapping reconciles', async () => {
    const balances = {
      'mock-account-id': {
        [MOCK_NATIVE_ASSET]: { amount: '1.5' },
        [MOCK_TOKEN_ASSET]: { amount: '10' },
      },
    };
    const { messenger, subscribe } = createMarketStatsMessenger();
    const { controller, assetsUpdateHandler } = setupController({
      pollInterval: 5000,
      messenger,
      balanceState: balances,
      priceResponse: {
        [MOCK_NATIVE_ASSET]: { ...createMockPriceData(2500), wssSupport: true },
        [MOCK_TOKEN_ASSET]: { ...createMockPriceData(1), wssSupport: true },
      },
    });

    await controller.subscribe({
      subscriptionId: 'sub-1',
      request: createDataRequest(),
      isUpdate: false,
      onAssetsUpdate: assetsUpdateHandler,
    });
    subscribe.mockClear();

    delete balances['mock-account-id'][MOCK_TOKEN_ASSET];
    await Promise.all([
      controller.reconcileMarketStreams(),
      controller.reconcileMarketStreams(),
      controller.reconcileMarketStreams(),
    ]);

    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(subscribe).toHaveBeenLastCalledWith(
      [{ assetId: MOCK_NATIVE_ASSET, currency: 'usd' }],
      MARKET_STATS_PRICE_STREAM_CALLER,
    );

    await controller.reconcileMarketStreams();
    expect(subscribe).toHaveBeenCalledTimes(2);

    controller.destroy();
  });

  it('polls an asset the service rejects for the channel cap', async () => {
    const { messenger, subscribe, open } = createMarketStatsMessenger();
    subscribe.mockImplementation(
      (requested: { assetId: string; currency: string }[]) => {
        const capped = requested.filter((asset) =>
          asset.assetId.toLowerCase().includes('erc20'),
        );
        const accepted = requested.filter((asset) => !capped.includes(asset));
        for (const asset of accepted) {
          open.set(`${asset.assetId}::${asset.currency.toLowerCase()}`, asset);
        }
        return Promise.reject(new Error('channel cap'));
      },
    );
    const { controller, apiClient, assetsUpdateHandler } = setupController({
      pollInterval: 5000,
      messenger,
      balanceState,
      priceResponse: {
        [MOCK_NATIVE_ASSET]: { ...createMockPriceData(2500), wssSupport: true },
        [MOCK_TOKEN_ASSET]: { ...createMockPriceData(1), wssSupport: true },
      },
    });

    await controller.subscribe({
      subscriptionId: 'sub-1',
      request: createDataRequest(),
      isUpdate: false,
      onAssetsUpdate: assetsUpdateHandler,
    });

    expect(subscribe).toHaveBeenCalledTimes(1);
    const callsAfterSubscribe =
      apiClient.prices.fetchV3SpotPrices.mock.calls.length;

    await vi.advanceTimersByTimeAsync(5000);

    expect(subscribe).toHaveBeenCalledTimes(2);
    expect(subscribe).toHaveBeenLastCalledWith(
      [
        {
          assetId: MOCK_NATIVE_ASSET,
          currency: 'usd',
        },
        {
          assetId: 'eip155:1/erc20:0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
          currency: 'usd',
        },
      ],
      MARKET_STATS_PRICE_STREAM_CALLER,
    );
    const laterCalls =
      apiClient.prices.fetchV3SpotPrices.mock.calls.slice(callsAfterSubscribe);
    expect(laterCalls[0]?.[0]).toStrictEqual([
      MOCK_NATIVE_ASSET,
      'eip155:1/erc20:0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
    ]);

    controller.destroy();
  });

  it('does not write controller state for a market-stats batch', async () => {
    const { messenger, root } = createMarketStatsMessenger();
    let currency: SupportedCurrency = 'eur';
    const { controller, assetsUpdateHandler } = setupController({
      messenger,
      getSelectedCurrency: () => currency,
      getAssetsState: () =>
        ({
          assetsBalance: {
            'mock-account-id': {
              [MOCK_NATIVE_ASSET]: { amount: '1.5' },
            },
          },
        }) as unknown as AssetsControllerState,
      priceResponse: {
        [MOCK_NATIVE_ASSET]: { ...createMockPriceData(1800), wssSupport: true },
      },
    });

    await controller.subscribe({
      subscriptionId: 'sub-1',
      request: createDataRequest(),
      isUpdate: false,
      onAssetsUpdate: assetsUpdateHandler,
    });
    assetsUpdateHandler.mockClear();

    root.publish('MarketStatsService:pricesUpdated', {
      updates: [
        {
          assetId: MOCK_NATIVE_ASSET,
          currency: 'eur',
          price: 1810,
          pricePercentChange1d: 1.2,
        },
      ],
      removed: [],
    });
    await vi.advanceTimersByTimeAsync(0);

    expect(assetsUpdateHandler).not.toHaveBeenCalled();

    currency = 'usd';
    controller.destroy();
  });

  it('resubscribes channels when the selected currency changes', async () => {
    const { messenger, subscribe } = createMarketStatsMessenger();
    let currency: SupportedCurrency = 'usd';
    const { controller, assetsUpdateHandler } = setupController({
      messenger,
      getSelectedCurrency: () => currency,
      balanceState: {
        'mock-account-id': {
          [MOCK_NATIVE_ASSET]: { amount: '1.5' },
        },
      },
      priceResponse: {
        [MOCK_NATIVE_ASSET]: { ...createMockPriceData(2500), wssSupport: true },
      },
    });

    await controller.subscribe({
      subscriptionId: 'sub-1',
      request: createDataRequest(),
      isUpdate: false,
      onAssetsUpdate: assetsUpdateHandler,
    });

    currency = 'eur';
    await controller.resubscribeForCurrencyChange();

    expect(subscribe).toHaveBeenNthCalledWith(
      2,
      [],
      MARKET_STATS_PRICE_STREAM_CALLER,
    );
    expect(subscribe).toHaveBeenLastCalledWith(
      [
        {
          assetId: MOCK_NATIVE_ASSET,
          currency: 'eur',
        },
      ],
      MARKET_STATS_PRICE_STREAM_CALLER,
    );

    controller.destroy();
  });

  it('reopens channels in the new currency when it changes during a reconcile', async () => {
    const { messenger, subscribe } = createMarketStatsMessenger();
    let currency: SupportedCurrency = 'usd';
    const { controller, assetsUpdateHandler } = setupController({
      pollInterval: 5000,
      messenger,
      getSelectedCurrency: () => currency,
      balanceState: {
        'mock-account-id': {
          [MOCK_NATIVE_ASSET]: { amount: '1.5' },
        },
      },
      priceResponse: {
        [MOCK_NATIVE_ASSET]: { ...createMockPriceData(2500), wssSupport: true },
      },
    });

    await controller.subscribe({
      subscriptionId: 'sub-1',
      request: createDataRequest(),
      isUpdate: false,
      onAssetsUpdate: assetsUpdateHandler,
    });
    subscribe.mockClear();

    let finishSubscribe: () => void = () => undefined;
    subscribe.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishSubscribe = resolve;
        }),
    );
    const inFlight = controller.reconcileMarketStreams();
    await vi.advanceTimersByTimeAsync(0);
    currency = 'eur';
    const resubscribed = controller.resubscribeForCurrencyChange();
    await vi.advanceTimersByTimeAsync(0);
    finishSubscribe();
    await Promise.all([inFlight, resubscribed]);

    expect(subscribe).toHaveBeenLastCalledWith(
      [{ assetId: MOCK_NATIVE_ASSET, currency: 'eur' }],
      MARKET_STATS_PRICE_STREAM_CALLER,
    );

    controller.destroy();
  });
});
