import type { V3AssetResponse } from '@metamask/core-backend';
import type {
  BulkTokenScanResponse,
  PhishingControllerBulkScanTokensAction,
} from '@metamask/phishing-controller';
import { TokenScanResultType } from '@metamask/phishing-controller';
import { describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';

import { createMockMessengers } from '../__fixtures__/MockAssetControllerMessenger.js';
import type { AssetsControllerMessenger } from '../AssetsController.js';
import type {
  AssetsControllerState,
  Context,
  DataRequest,
  Caip19AssetId,
  ChainId,
} from '../types.js';
import type { TokenDataSourceOptions } from './TokenDataSource.js';
import { TokenDataSource } from './TokenDataSource.js';

const CHAIN_MAINNET = 'eip155:1' as ChainId;
const MOCK_ADDRESS = '0x1234567890123456789012345678901234567890';
const MOCK_TOKEN_ASSET =
  'eip155:1/erc20:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48' as Caip19AssetId;
// Same token as MOCK_TOKEN_ASSET, in the checksummed form state stores.
const MOCK_TOKEN_ASSET_CHECKSUMMED =
  'eip155:1/erc20:0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48' as Caip19AssetId;
const MOCK_NATIVE_ASSET = 'eip155:1/slip44:60' as Caip19AssetId;
const MOCK_BTC_ASSET =
  'bip122:000000000019d6689c085ae165831e93/slip44:0' as Caip19AssetId;
const MOCK_SOL_NATIVE_ASSET =
  'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/slip44:501' as Caip19AssetId;
const MOCK_TRX_ASSET = 'tron:728126428/slip44:195' as Caip19AssetId;
const MOCK_SPL_ASSET =
  'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/token:EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' as Caip19AssetId;

type MockApiClient = {
  tokens: {
    fetchTokenV2SupportedNetworks: Mock;
    fetchV3Assets: Mock;
  };
  token: {
    fetchV1SuggestedOccurrenceFloors: Mock;
    fetchV2Assets: Mock;
  };
};

type SetupResult = {
  controller: TokenDataSource;
  messenger: AssetsControllerMessenger;
  apiClient: MockApiClient;
};

function createTestMessenger(
  bulkScanTokens: PhishingControllerBulkScanTokensAction['handler'] = async (): Promise<BulkTokenScanResponse> => ({}),
): AssetsControllerMessenger {
  const { assetsControllerMessenger } = createMockMessengers({
    registerCustomRootActions: (rootMessenger): void => {
      rootMessenger.registerActionHandler(
        'PhishingController:bulkScanTokens',
        bulkScanTokens,
      );
    },
  });

  return assetsControllerMessenger;
}

function createMockApiClient(
  supportedNetworks: string[] = ['eip155:1'],
  assetsResponse: V3AssetResponse[] = [],
  suggestedOccurrenceFloors: Record<string, number> = { '1': 3 },
): MockApiClient {
  return {
    tokens: {
      fetchTokenV2SupportedNetworks: vi.fn().mockResolvedValue({
        fullSupport: supportedNetworks,
        partialSupport: [],
      }),
      fetchV3Assets: vi.fn().mockResolvedValue(assetsResponse),
    },
    token: {
      fetchV1SuggestedOccurrenceFloors: vi
        .fn()
        .mockResolvedValue(suggestedOccurrenceFloors),
      fetchV2Assets: vi.fn().mockResolvedValue([]),
    },
  };
}

function createMockAssetResponse(
  assetId: string,
  overrides?: Partial<V3AssetResponse>,
): V3AssetResponse {
  return {
    assetId,
    name: 'Test Token',
    symbol: 'TEST',
    decimals: 18,
    iconUrl: 'https://example.com/icon.png',
    coingeckoId: 'test-token',
    occurrences: 5,
    aggregators: ['metamask'],
    labels: ['defi'],
    erc20Permit: true,
    fees: { avgFee: 0, maxFee: 0, minFee: 0 },
    honeypotStatus: { honeypotIs: false },
    storage: { balance: 1, approval: 2 },
    isContractVerified: true,
    ...overrides,
  };
}

const mockAccount = {
  id: 'mock-account-id',
  address: MOCK_ADDRESS,
};
function createDataRequest(
  overrides?: Partial<DataRequest> & {
    accounts?: { id: string; address: string }[];
  },
): DataRequest {
  const chainIds = overrides?.chainIds ?? [CHAIN_MAINNET];
  const accounts = overrides?.accounts ?? [mockAccount];
  const { accounts: _a, ...rest } = overrides ?? {};
  return {
    chainIds,
    accountsWithSupportedChains: accounts.map((a) => ({
      account: a,
      supportedChains: chainIds,
    })),
    dataTypes: ['metadata'],
    ...rest,
  } as DataRequest;
}

function createMiddlewareContext(overrides?: Partial<Context>): Context {
  return {
    request: createDataRequest(),
    ...overrides,
    response: overrides?.response ?? {},
  };
}

function setupController(options: {
  messenger: AssetsControllerMessenger;
  supportedNetworks?: string[];
  assetsResponse?: V3AssetResponse[];
  nativeAssetIds?: string[];
  suggestedOccurrenceFloors?: Record<string, number>;
  getAssetsState?: () => Partial<AssetsControllerState>;
  serviceProfile?: string;
}): SetupResult {
  const {
    messenger,
    supportedNetworks = ['eip155:1'],
    assetsResponse = [],
    nativeAssetIds = [],
    suggestedOccurrenceFloors = { '1': 3 },
    getAssetsState = (): Partial<AssetsControllerState> => ({
      assetsInfo: {},
    }),
    serviceProfile,
  } = options;

  const apiClient = createMockApiClient(
    supportedNetworks,
    assetsResponse,
    suggestedOccurrenceFloors,
  );

  const controller = new TokenDataSource(messenger, {
    queryApiClient:
      apiClient as unknown as TokenDataSourceOptions['queryApiClient'],
    getNativeAssetIds: (): string[] => nativeAssetIds,
    getAssetType: (assetId: Caip19AssetId): 'native' | 'erc20' | 'spl' => {
      const lower = assetId.toLowerCase();
      if (
        lower.includes('/slip44:') ||
        nativeAssetIds.some((id) => id.toLowerCase() === lower)
      ) {
        return 'native';
      }
      if (lower.startsWith('solana:') && lower.includes('/token:')) {
        return 'spl';
      }
      return 'erc20';
    },
    getAssetsState: getAssetsState as () => AssetsControllerState,
    serviceProfile,
  });

  return {
    controller,
    messenger,
    apiClient,
  };
}

describe('TokenDataSource', () => {
  it('initializes with correct name', () => {
    const { controller } = setupController({
      messenger: createTestMessenger(),
    });
    expect(controller.name).toBe('TokenDataSource');
  });

  it('exposes assetsMiddleware on instance', () => {
    const { controller } = setupController({
      messenger: createTestMessenger(),
    });

    const middleware = controller.assetsMiddleware;
    expect(middleware).toBeDefined();
    expect(typeof middleware).toBe('function');
  });

  it('middleware passes to next when the response has no balances', async () => {
    const { controller } = setupController({
      messenger: createTestMessenger(),
    });

    const next = vi.fn().mockResolvedValue(undefined);
    const context = createMiddlewareContext({
      response: {},
    });

    await controller.assetsMiddleware(context, next);

    expect(next).toHaveBeenCalledWith(context);
  });

  it('middleware fetches metadata for response balances', async () => {
    const { controller, apiClient } = setupController({
      messenger: createTestMessenger(),
      supportedNetworks: ['eip155:1'],
      assetsResponse: [createMockAssetResponse(MOCK_TOKEN_ASSET)],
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

    expect(apiClient.tokens.fetchV3Assets).toHaveBeenCalledWith(
      [MOCK_TOKEN_ASSET],
      {
        includeIconUrl: true,
        includeLabels: true,
        includeMarketData: true,
        includeMetadata: true,
        includeRwaData: true,
        includeAggregators: true,
        includeOccurrences: true,
      },
      undefined,
    );
    expect(context.response.assetsInfo?.[MOCK_TOKEN_ASSET]).toStrictEqual({
      type: 'erc20',
      name: 'Test Token',
      symbol: 'TEST',
      decimals: 18,
      image: 'https://example.com/icon.png',
      coingeckoId: 'test-token',
      occurrences: 5,
      aggregators: ['metamask'],
      labels: ['defi'],
      erc20Permit: true,
      fees: { avgFee: 0, maxFee: 0, minFee: 0 },
      honeypotStatus: { honeypotIs: false },
      storage: { balance: 1, approval: 2 },
      isContractVerified: true,
      description: undefined,
    });
    expect(next).toHaveBeenCalledWith(context);
  });

  it('middleware heals metadata for balances missing assetsInfo even when not detected', async () => {
    const { controller, apiClient } = setupController({
      messenger: createTestMessenger(),
      supportedNetworks: ['eip155:1'],
      assetsResponse: [createMockAssetResponse(MOCK_TOKEN_ASSET)],
    });

    const next = vi.fn().mockResolvedValue(undefined);
    const context = createMiddlewareContext({
      response: {
        assetsBalance: {
          'mock-account-id': {
            [MOCK_TOKEN_ASSET]: { amount: '1.5' },
          },
        },
      },
    });

    await controller.assetsMiddleware(context, next);

    expect(apiClient.tokens.fetchV3Assets).toHaveBeenCalledWith(
      [MOCK_TOKEN_ASSET],
      expect.objectContaining({ includeIconUrl: true }),
      undefined,
    );
    expect(context.response.assetsInfo?.[MOCK_TOKEN_ASSET]).toBeDefined();
    expect(next).toHaveBeenCalledWith(context);
  });

  it('middleware heals low-occurrence balance-only assets without spam-filtering them out', async () => {
    // Balances already tracked in state, but missing metadata, are enriched
    // without spam filtering.
    const lowOccurrenceAsset =
      'eip155:1/erc20:0x1111111111111111111111111111111111111111' as Caip19AssetId;

    const { controller } = setupController({
      messenger: createTestMessenger(),
      supportedNetworks: ['eip155:1'],
      assetsResponse: [
        createMockAssetResponse(lowOccurrenceAsset, { occurrences: 1 }),
      ],
      suggestedOccurrenceFloors: { '1': 3 },
      getAssetsState: (): Partial<AssetsControllerState> => ({
        assetsInfo: {},
        assetsBalance: {
          'mock-account-id': {
            [lowOccurrenceAsset]: { amount: '50' },
          },
        },
      }),
    });

    const next = vi.fn().mockResolvedValue(undefined);
    const context = createMiddlewareContext({
      response: {
        assetsBalance: {
          'mock-account-id': {
            [lowOccurrenceAsset]: { amount: '50' },
          },
        },
      },
    });

    await controller.assetsMiddleware(context, next);

    expect(context.response.assetsInfo?.[lowOccurrenceAsset]).toBeDefined();
    expect(
      (
        context.response.assetsBalance?.['mock-account-id'] as
          | Record<string, unknown>
          | undefined
      )?.[lowOccurrenceAsset],
    ).toBeDefined();
    expect(next).toHaveBeenCalledWith(context);
  });

  it('middleware spam-filters new low-occurrence balances', async () => {
    const spamAsset =
      'eip155:1/erc20:0x2222222222222222222222222222222222222222' as Caip19AssetId;

    const { controller } = setupController({
      messenger: createTestMessenger(),
      supportedNetworks: ['eip155:1'],
      assetsResponse: [createMockAssetResponse(spamAsset, { occurrences: 1 })],
      suggestedOccurrenceFloors: { '1': 3 },
    });

    const next = vi.fn().mockResolvedValue(undefined);
    const context = createMiddlewareContext({
      response: {
        assetsBalance: {
          'mock-account-id': {
            [spamAsset]: { amount: '50' },
          },
        },
      },
    });

    await controller.assetsMiddleware(context, next);

    expect(context.response.assetsInfo?.[spamAsset]).toBeUndefined();
    expect(
      (
        context.response.assetsBalance?.['mock-account-id'] as
          | Record<string, unknown>
          | undefined
      )?.[spamAsset],
    ).toBeUndefined();
  });

  describe('launchpad tokens', () => {
    const launchpadAsset =
      'eip155:1/erc20:0x3333333333333333333333333333333333333333' as Caip19AssetId;

    function setupLaunchpad(
      v2Assets: unknown[] | Error,
    ): ReturnType<typeof setupController> {
      const setup = setupController({
        messenger: createTestMessenger(),
        supportedNetworks: ['eip155:1'],
        assetsResponse: [
          createMockAssetResponse(launchpadAsset, { occurrences: 0 }),
        ],
        suggestedOccurrenceFloors: { '1': 3 },
      });
      if (v2Assets instanceof Error) {
        setup.apiClient.token.fetchV2Assets.mockRejectedValue(v2Assets);
      } else {
        setup.apiClient.token.fetchV2Assets.mockResolvedValue(v2Assets);
      }
      return setup;
    }

    async function run(
      controller: TokenDataSource,
    ): Promise<ReturnType<typeof createMiddlewareContext>> {
      const context = createMiddlewareContext({
        response: {
          assetsBalance: {
            'mock-account-id': { [launchpadAsset]: { amount: '50' } },
          },
        },
      });
      await controller.assetsMiddleware(
        context,
        vi.fn().mockResolvedValue(undefined),
      );
      return context;
    }

    it('keeps low-occurrence launchpad tokens', async () => {
      const { controller, apiClient } = setupLaunchpad([
        {
          assetId: launchpadAsset,
          launchpad: 'flap',
          securityData: { resultType: null },
        },
      ]);

      const context = await run(controller);

      expect(context.response.assetsInfo?.[launchpadAsset]).toBeDefined();
      expect(apiClient.token.fetchV2Assets).toHaveBeenCalledWith(
        [launchpadAsset],
        { includeLaunchpadData: true, includeTokenSecurityData: true },
        undefined,
      );
    });

    it('matches launchpad and occurrence data regardless of asset ID casing', async () => {
      const checksummedId =
        'eip155:1/erc20:0xAbCdEf0123456789aBcDeF0123456789AbCdEf01' as Caip19AssetId;
      const { controller, apiClient } = setupController({
        messenger: createTestMessenger(),
        supportedNetworks: ['eip155:1'],
        assetsResponse: [
          createMockAssetResponse(checksummedId.toLowerCase(), {
            occurrences: 0,
          }),
        ],
        suggestedOccurrenceFloors: { '1': 3 },
      });
      apiClient.token.fetchV2Assets.mockResolvedValue([
        { assetId: checksummedId.toLowerCase(), launchpad: 'flap' },
      ]);

      const context = createMiddlewareContext({
        response: {
          assetsBalance: {
            'mock-account-id': { [checksummedId]: { amount: '50' } },
          },
        },
      });
      await controller.assetsMiddleware(
        context,
        vi.fn().mockResolvedValue(undefined),
      );

      expect(
        context.response.assetsInfo?.[
          checksummedId.toLowerCase() as Caip19AssetId
        ],
      ).toBeDefined();
    });

    it('filters launchpad tokens classified as malicious', async () => {
      const { controller } = setupLaunchpad([
        {
          assetId: launchpadAsset,
          launchpad: 'flap',
          securityData: { resultType: 'Malicious' },
        },
      ]);

      const context = await run(controller);

      expect(context.response.assetsInfo?.[launchpadAsset]).toBeUndefined();
    });

    it('filters low-occurrence tokens that are not launchpad tokens', async () => {
      const { controller } = setupLaunchpad([{ assetId: launchpadAsset }]);

      const context = await run(controller);

      expect(context.response.assetsInfo?.[launchpadAsset]).toBeUndefined();
    });

    it('filters low-occurrence tokens when the launchpad lookup fails', async () => {
      const { controller } = setupLaunchpad(new Error('boom'));

      const context = await run(controller);

      expect(context.response.assetsInfo?.[launchpadAsset]).toBeUndefined();
    });
  });

  it('middleware skips a response token whose metadata is already complete', async () => {
    const { controller, apiClient } = setupController({
      messenger: createTestMessenger(),
      supportedNetworks: ['eip155:1'],
    });

    const next = vi.fn().mockResolvedValue(undefined);
    const context = createMiddlewareContext({
      response: {
        assetsBalance: {
          'mock-account-id': {
            [MOCK_TOKEN_ASSET]: { amount: '1' },
          },
        },
        assetsInfo: {
          [MOCK_TOKEN_ASSET]: {
            type: 'erc20',
            name: 'Existing',
            symbol: 'EXT',
            decimals: 18,
            image: 'https://existing.com/icon.png',
            aggregators: ['metamask'],
            occurrences: 5,
          },
        },
      },
    });

    await controller.assetsMiddleware(context, next);

    expect(apiClient.tokens.fetchV3Assets).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(context);
  });

  it('middleware skips a state token whose metadata is already complete', async () => {
    const { controller, apiClient } = setupController({
      messenger: createTestMessenger(),
      supportedNetworks: ['eip155:1'],
      getAssetsState: (): Partial<AssetsControllerState> => ({
        assetsInfo: {
          [MOCK_TOKEN_ASSET]: {
            type: 'erc20',
            name: 'State Token',
            symbol: 'STT',
            decimals: 18,
            image: 'https://state.com/icon.png',
            aggregators: ['metamask'],
            occurrences: 5,
          },
        },
      }),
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

    expect(apiClient.tokens.fetchV3Assets).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(context);
  });

  it('middleware fetches metadata for assets without image in existing metadata', async () => {
    const { controller, apiClient } = setupController({
      messenger: createTestMessenger(),
      supportedNetworks: ['eip155:1'],
      assetsResponse: [createMockAssetResponse(MOCK_TOKEN_ASSET)],
    });

    const next = vi.fn().mockResolvedValue(undefined);
    const context = createMiddlewareContext({
      response: {
        assetsBalance: {
          'mock-account-id': {
            [MOCK_TOKEN_ASSET]: { amount: '1' },
          },
        },
        assetsInfo: {
          [MOCK_TOKEN_ASSET]: {
            type: 'erc20',
            name: 'Existing',
            symbol: 'EXT',
            decimals: 18,
          },
        },
      },
    });

    await controller.assetsMiddleware(context, next);

    expect(apiClient.tokens.fetchV3Assets).toHaveBeenCalledWith(
      [MOCK_TOKEN_ASSET],
      {
        includeIconUrl: true,
        includeLabels: true,
        includeMarketData: true,
        includeMetadata: true,
        includeRwaData: true,
        includeAggregators: true,
        includeOccurrences: true,
      },
      undefined,
    );
  });

  it('middleware filters assets by supported networks', async () => {
    const unsupportedAsset =
      'eip155:137/erc20:0x0000000000000000000000000000000000001010' as Caip19AssetId;

    const { controller, apiClient } = setupController({
      messenger: createTestMessenger(),
      supportedNetworks: ['eip155:1'],
      assetsResponse: [createMockAssetResponse(MOCK_TOKEN_ASSET)],
    });

    const next = vi.fn().mockResolvedValue(undefined);
    const context = createMiddlewareContext({
      response: {
        assetsBalance: {
          'mock-account-id': {
            [MOCK_TOKEN_ASSET]: { amount: '1' },
            [unsupportedAsset]: { amount: '1' },
          },
        },
      },
    });

    await controller.assetsMiddleware(context, next);

    expect(apiClient.tokens.fetchV3Assets).toHaveBeenCalledWith(
      [MOCK_TOKEN_ASSET],
      {
        includeIconUrl: true,
        includeLabels: true,
        includeMarketData: true,
        includeMetadata: true,
        includeRwaData: true,
        includeAggregators: true,
        includeOccurrences: true,
      },
      undefined,
    );
  });

  it('middleware passes to next when no assets from supported networks', async () => {
    const unsupportedAsset =
      'eip155:137/erc20:0x0000000000000000000000000000000000001010' as Caip19AssetId;

    const { controller, apiClient } = setupController({
      messenger: createTestMessenger(),
      supportedNetworks: ['eip155:1'],
    });

    const next = vi.fn().mockResolvedValue(undefined);
    const context = createMiddlewareContext({
      response: {
        assetsBalance: {
          'mock-account-id': {
            [unsupportedAsset]: { amount: '1' },
          },
        },
      },
    });

    await controller.assetsMiddleware(context, next);

    expect(apiClient.tokens.fetchV3Assets).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(context);
  });

  it('middleware handles getSupportedNetworks error gracefully', async () => {
    const { controller, apiClient } = setupController({
      messenger: createTestMessenger(),
    });

    apiClient.tokens.fetchTokenV2SupportedNetworks.mockRejectedValueOnce(
      new Error('Network Error'),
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

    expect(apiClient.tokens.fetchV3Assets).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(context);
  });

  it('middleware handles fetchV3Assets error gracefully', async () => {
    const { controller, apiClient } = setupController({
      messenger: createTestMessenger(),
      supportedNetworks: ['eip155:1'],
    });

    apiClient.tokens.fetchV3Assets.mockRejectedValueOnce(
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
  });

  it('middleware transforms native asset type correctly', async () => {
    const { controller } = setupController({
      messenger: createTestMessenger(),
      supportedNetworks: ['eip155:1'],
      nativeAssetIds: [MOCK_NATIVE_ASSET],
      assetsResponse: [
        createMockAssetResponse(MOCK_NATIVE_ASSET, {
          name: 'Ethereum',
          symbol: 'ETH',
        }),
      ],
    });

    const next = vi.fn().mockResolvedValue(undefined);
    const context = createMiddlewareContext({
      response: {
        assetsBalance: {
          'mock-account-id': {
            [MOCK_NATIVE_ASSET]: { amount: '1' },
          },
        },
      },
    });

    await controller.assetsMiddleware(context, next);

    expect(context.response.assetsInfo?.[MOCK_NATIVE_ASSET]?.type).toBe(
      'native',
    );
  });

  it('middleware transforms SPL token type correctly', async () => {
    const { controller } = setupController({
      messenger: createTestMessenger(),
      supportedNetworks: ['solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp'],
      assetsResponse: [
        createMockAssetResponse(MOCK_SPL_ASSET, {
          name: 'USD Coin',
          symbol: 'USDC',
          decimals: 6,
        }),
      ],
    });

    const next = vi.fn().mockResolvedValue(undefined);
    const context = createMiddlewareContext({
      response: {
        assetsBalance: {
          'mock-account-id': {
            [MOCK_SPL_ASSET]: { amount: '1' },
          },
        },
      },
    });

    await controller.assetsMiddleware(context, next);

    expect(context.response.assetsInfo?.[MOCK_SPL_ASSET]?.type).toBe('spl');
  });

  it.each([
    {
      label: 'Bitcoin (bip122/slip44)',
      assetId: MOCK_BTC_ASSET,
      chainId: 'bip122:000000000019d6689c085ae165831e93',
      name: 'Bitcoin',
      symbol: 'BTC',
      decimals: 8,
    },
    {
      label: 'SOL native (solana/slip44)',
      assetId: MOCK_SOL_NATIVE_ASSET,
      chainId: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
      name: 'Solana',
      symbol: 'SOL',
      decimals: 9,
    },
    {
      label: 'TRX native (tron/slip44)',
      assetId: MOCK_TRX_ASSET,
      chainId: 'tron:728126428',
      name: 'TRON',
      symbol: 'TRX',
      decimals: 6,
    },
  ])(
    'middleware types non-EVM slip44 asset as native: $label',
    async ({ assetId, chainId, name, symbol, decimals }) => {
      const { controller } = setupController({
        messenger: createTestMessenger(),
        supportedNetworks: [chainId],
        assetsResponse: [
          createMockAssetResponse(assetId, { name, symbol, decimals }),
        ],
      });

      const next = vi.fn().mockResolvedValue(undefined);
      const context = createMiddlewareContext({
        response: {
          assetsBalance: {
            'mock-account-id': {
              [assetId]: { amount: '1' },
            },
          },
        },
      });

      await controller.assetsMiddleware(context, next);

      expect(context.response.assetsInfo?.[assetId]?.type).toBe('native');
    },
  );

  it('middleware merges metadata into existing response', async () => {
    const anotherAsset =
      'eip155:1/erc20:0x6b175474e89094c44da98b954eedeac495271d0f' as Caip19AssetId;

    const { controller } = setupController({
      messenger: createTestMessenger(),
      supportedNetworks: ['eip155:1'],
      assetsResponse: [createMockAssetResponse(MOCK_TOKEN_ASSET)],
    });

    const next = vi.fn().mockResolvedValue(undefined);
    const context = createMiddlewareContext({
      response: {
        assetsInfo: {
          [anotherAsset]: {
            type: 'erc20',
            name: 'DAI',
            symbol: 'DAI',
            decimals: 18,
            image: 'https://dai.com/icon.png',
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

    expect(context.response.assetsInfo?.[anotherAsset]).toBeDefined();
    expect(context.response.assetsInfo?.[MOCK_TOKEN_ASSET]).toBeDefined();
  });

  it('middleware fetches metadata for balances from multiple accounts', async () => {
    const secondAsset =
      'eip155:1/erc20:0x6b175474e89094c44da98b954eedeac495271d0f' as Caip19AssetId;

    const { controller, apiClient } = setupController({
      messenger: createTestMessenger(),
      supportedNetworks: ['eip155:1'],
      assetsResponse: [
        createMockAssetResponse(MOCK_TOKEN_ASSET),
        createMockAssetResponse(secondAsset, {
          name: 'DAI',
          symbol: 'DAI',
        }),
      ],
    });

    const next = vi.fn().mockResolvedValue(undefined);
    const context = createMiddlewareContext({
      response: {
        assetsBalance: {
          'account-1': {
            [MOCK_TOKEN_ASSET]: { amount: '1' },
          },
          'account-2': {
            [secondAsset]: { amount: '1' },
          },
        },
      },
    });

    await controller.assetsMiddleware(context, next);

    expect(apiClient.tokens.fetchV3Assets).toHaveBeenCalledWith(
      expect.arrayContaining([MOCK_TOKEN_ASSET, secondAsset]),
      {
        includeIconUrl: true,
        includeLabels: true,
        includeMarketData: true,
        includeMetadata: true,
        includeRwaData: true,
        includeAggregators: true,
        includeOccurrences: true,
      },
      undefined,
    );
    expect(context.response.assetsInfo?.[MOCK_TOKEN_ASSET]).toBeDefined();
    expect(context.response.assetsInfo?.[secondAsset]).toBeDefined();
  });

  it('middleware deduplicates assets across accounts', async () => {
    const { controller, apiClient } = setupController({
      messenger: createTestMessenger(),
      supportedNetworks: ['eip155:1'],
      assetsResponse: [createMockAssetResponse(MOCK_TOKEN_ASSET)],
    });

    const next = vi.fn().mockResolvedValue(undefined);
    const context = createMiddlewareContext({
      response: {
        assetsBalance: {
          'account-1': {
            [MOCK_TOKEN_ASSET]: { amount: '1' },
          },
          'account-2': {
            [MOCK_TOKEN_ASSET]: { amount: '1' },
          },
        },
      },
    });

    await controller.assetsMiddleware(context, next);

    expect(apiClient.tokens.fetchV3Assets).toHaveBeenCalledWith(
      [MOCK_TOKEN_ASSET],
      {
        includeIconUrl: true,
        includeLabels: true,
        includeMarketData: true,
        includeMetadata: true,
        includeRwaData: true,
        includeAggregators: true,
        includeOccurrences: true,
      },
      undefined,
    );
  });

  it('middleware splits large asset lists into batches of 50', async () => {
    // Generate 120 distinct ERC-20 asset IDs to exceed the 50-item batch limit.
    const assetIds = Array.from(
      { length: 120 },
      (_, i) => `eip155:1/erc20:0x${String(i).padStart(40, '0')}`,
    );
    const assetsResponse = assetIds.map((id) => createMockAssetResponse(id));

    const { controller, apiClient } = setupController({
      messenger: createTestMessenger(),
      supportedNetworks: ['eip155:1'],
      assetsResponse,
    });

    const next = vi.fn().mockResolvedValue(undefined);
    const context = createMiddlewareContext({
      response: {
        assetsBalance: {
          'mock-account-id': Object.fromEntries(
            assetIds.map((assetId) => [assetId, { amount: '1' }]),
          ),
        },
      },
    });

    await controller.assetsMiddleware(context, next);

    // With 120 assets and a batch size of 50, the API should be called three times.
    expect(apiClient.tokens.fetchV3Assets).toHaveBeenCalledTimes(3);
    expect(apiClient.tokens.fetchV3Assets.mock.calls[0][0]).toHaveLength(50);
    expect(apiClient.tokens.fetchV3Assets.mock.calls[1][0]).toHaveLength(50);
    expect(apiClient.tokens.fetchV3Assets.mock.calls[2][0]).toHaveLength(20);
  });

  it('middleware includes partial support networks', async () => {
    const { controller, apiClient } = setupController({
      messenger: createTestMessenger(),
    });

    apiClient.tokens.fetchTokenV2SupportedNetworks.mockResolvedValueOnce({
      fullSupport: [],
      partialSupport: ['eip155:1'],
    });
    apiClient.tokens.fetchV3Assets.mockResolvedValueOnce([
      createMockAssetResponse(MOCK_TOKEN_ASSET),
    ]);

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

    expect(apiClient.tokens.fetchV3Assets).toHaveBeenCalledWith(
      [MOCK_TOKEN_ASSET],
      {
        includeIconUrl: true,
        includeLabels: true,
        includeMarketData: true,
        includeMetadata: true,
        includeRwaData: true,
        includeAggregators: true,
        includeOccurrences: true,
      },
      undefined,
    );
  });

  it('middleware filters out invalid CAIP asset IDs', async () => {
    const { controller, apiClient } = setupController({
      messenger: createTestMessenger(),
      supportedNetworks: ['eip155:1'],
      assetsResponse: [createMockAssetResponse(MOCK_TOKEN_ASSET)],
    });

    const next = vi.fn().mockResolvedValue(undefined);
    const context = createMiddlewareContext({
      response: {
        assetsBalance: {
          'mock-account-id': {
            [MOCK_TOKEN_ASSET]: { amount: '1' },
            ['invalid-asset-id' as Caip19AssetId]: { amount: '1' },
          },
        },
      },
    });

    await controller.assetsMiddleware(context, next);

    expect(apiClient.tokens.fetchV3Assets).toHaveBeenCalledWith(
      [MOCK_TOKEN_ASSET],
      {
        includeIconUrl: true,
        includeLabels: true,
        includeMarketData: true,
        includeMetadata: true,
        includeRwaData: true,
        includeAggregators: true,
        includeOccurrences: true,
      },
      undefined,
    );
  });

  it('middleware filters out erc20 assets with insufficient occurrences', async () => {
    const spamAsset =
      'eip155:1/erc20:0x1111111111111111111111111111111111111111' as Caip19AssetId;

    const { controller, apiClient } = setupController({
      messenger: createTestMessenger(),
      supportedNetworks: ['eip155:1'],
      assetsResponse: [
        createMockAssetResponse(MOCK_TOKEN_ASSET, { occurrences: 5 }),
        createMockAssetResponse(spamAsset, { occurrences: 1 }),
      ],
      suggestedOccurrenceFloors: { '1': 3 },
    });

    const next = vi.fn().mockResolvedValue(undefined);
    const context = createMiddlewareContext({
      response: {
        assetsBalance: {
          'mock-account-id': {
            [MOCK_TOKEN_ASSET]: { amount: '100' },
            [spamAsset]: { amount: '50' },
          },
        },
      },
    });

    await controller.assetsMiddleware(context, next);

    expect(apiClient.token.fetchV1SuggestedOccurrenceFloors).toHaveBeenCalled();
    expect(context.response.assetsInfo?.[MOCK_TOKEN_ASSET]).toBeDefined();
    expect(context.response.assetsInfo?.[spamAsset]).toBeUndefined();

    const accountBalances = context.response.assetsBalance?.[
      'mock-account-id'
    ] as Record<string, unknown> | undefined;
    expect(accountBalances?.[MOCK_TOKEN_ASSET]).toBeDefined();
    expect(accountBalances?.[spamAsset]).toBeUndefined();
  });

  it('middleware strips stub metadata of filtered-out assets so it does not persist', async () => {
    const spamAsset =
      'eip155:1/erc20:0x1111111111111111111111111111111111111111' as Caip19AssetId;

    const { controller } = setupController({
      messenger: createTestMessenger(),
      supportedNetworks: ['eip155:1'],
      assetsResponse: [createMockAssetResponse(spamAsset, { occurrences: 1 })],
      suggestedOccurrenceFloors: { '1': 3 },
    });

    const next = vi.fn().mockResolvedValue(undefined);
    // Websocket-shaped update: detected asset with a seeded metadata stub
    // (name/symbol, no image). If the stub survived filtering it would
    // persist to state and mask re-detection of the spam token.
    const context = createMiddlewareContext({
      response: {
        assetsBalance: {
          'mock-account-id': {
            [spamAsset]: { amount: '50' },
          },
        },
        assetsInfo: {
          [spamAsset]: {
            type: 'erc20',
            name: 'Spam Token',
            symbol: 'SPAM',
            decimals: 18,
          },
        },
      },
    });

    await controller.assetsMiddleware(context, next);

    expect(
      (
        context.response.assetsBalance?.['mock-account-id'] as Record<
          string,
          unknown
        >
      )?.[spamAsset],
    ).toBeUndefined();
    expect(context.response.assetsInfo?.[spamAsset]).toBeUndefined();
  });

  it('occurrenceFilterMiddleware drops new low-occurrence tokens before detection', async () => {
    const spamAsset =
      'eip155:1/erc20:0x1111111111111111111111111111111111111111' as Caip19AssetId;

    const { controller, apiClient } = setupController({
      messenger: createTestMessenger(),
      supportedNetworks: ['eip155:1'],
      assetsResponse: [
        createMockAssetResponse(MOCK_TOKEN_ASSET, { occurrences: 5 }),
        createMockAssetResponse(spamAsset, { occurrences: 1 }),
      ],
      suggestedOccurrenceFloors: { '1': 3 },
      getAssetsState: (): Partial<AssetsControllerState> => ({
        assetsBalance: {},
        assetsInfo: {},
      }),
    });

    const next = vi.fn().mockResolvedValue(undefined);
    // Websocket-shaped update: brand-new tokens (absent from state) with
    // seeded metadata stubs.
    const context = createMiddlewareContext({
      request: createDataRequest({ dataTypes: ['balance'] }),
      response: {
        assetsBalance: {
          'mock-account-id': {
            [MOCK_TOKEN_ASSET]: { amount: '100' },
            [spamAsset]: { amount: '50' },
          },
        },
        assetsInfo: {
          [spamAsset]: {
            type: 'erc20',
            name: 'Spam Token',
            symbol: 'SPAM',
            decimals: 18,
          },
        },
      },
    });

    await controller.occurrenceFilterMiddleware(context, next);

    expect(apiClient.tokens.fetchV3Assets).toHaveBeenCalledWith(
      expect.arrayContaining([MOCK_TOKEN_ASSET, spamAsset]),
      { includeOccurrences: true },
    );

    const accountBalances = context.response.assetsBalance?.[
      'mock-account-id'
    ] as Record<string, unknown>;
    expect(accountBalances[MOCK_TOKEN_ASSET]).toBeDefined();
    expect(accountBalances[spamAsset]).toBeUndefined();
    expect(context.response.assetsInfo?.[spamAsset]).toBeUndefined();
    expect(next).toHaveBeenCalled();
  });

  describe('service profile', () => {
    const serviceProfile = 'assets--assets-controller';

    it('sends the service profile on the metadata request', async () => {
      const { controller, apiClient } = setupController({
        messenger: createTestMessenger(),
        supportedNetworks: ['eip155:1'],
        assetsResponse: [createMockAssetResponse(MOCK_TOKEN_ASSET)],
        serviceProfile,
      });

      await controller.assetsMiddleware(
        createMiddlewareContext({
          response: {
            assetsBalance: {
              'mock-account-id': { [MOCK_TOKEN_ASSET]: { amount: '1' } },
            },
          },
        }),
        vi.fn().mockResolvedValue(undefined),
      );

      expect(apiClient.tokens.fetchV3Assets).toHaveBeenCalledWith(
        [MOCK_TOKEN_ASSET],
        expect.objectContaining({ includeMetadata: true }),
        { serviceProfile },
      );
    });

    it('sends the service profile on the launchpad request', async () => {
      const launchpadAsset =
        'eip155:1/erc20:0x5555555555555555555555555555555555555555' as Caip19AssetId;
      const { controller, apiClient } = setupController({
        messenger: createTestMessenger(),
        supportedNetworks: ['eip155:1'],
        assetsResponse: [
          createMockAssetResponse(launchpadAsset, { occurrences: 0 }),
        ],
        suggestedOccurrenceFloors: { '1': 3 },
        serviceProfile,
      });
      apiClient.token.fetchV2Assets.mockResolvedValue([]);

      await controller.assetsMiddleware(
        createMiddlewareContext({
          response: {
            assetsBalance: {
              'mock-account-id': { [launchpadAsset]: { amount: '50' } },
            },
          },
        }),
        vi.fn().mockResolvedValue(undefined),
      );

      expect(apiClient.token.fetchV2Assets).toHaveBeenCalledWith(
        [launchpadAsset],
        { includeLaunchpadData: true, includeTokenSecurityData: true },
        { serviceProfile },
      );
    });

    it('does not send the service profile on the occurrence-only request', async () => {
      const { controller, apiClient } = setupController({
        messenger: createTestMessenger(),
        supportedNetworks: ['eip155:1'],
        assetsResponse: [
          createMockAssetResponse(MOCK_TOKEN_ASSET, { occurrences: 5 }),
        ],
        suggestedOccurrenceFloors: { '1': 3 },
        getAssetsState: (): Partial<AssetsControllerState> => ({
          assetsBalance: {},
          assetsInfo: {},
        }),
        serviceProfile,
      });

      await controller.occurrenceFilterMiddleware(
        createMiddlewareContext({
          request: createDataRequest({ dataTypes: ['balance'] }),
          response: {
            assetsBalance: {
              'mock-account-id': { [MOCK_TOKEN_ASSET]: { amount: '100' } },
            },
          },
        }),
        vi.fn().mockResolvedValue(undefined),
      );

      expect(apiClient.tokens.fetchV3Assets).toHaveBeenCalledTimes(1);
      expect(apiClient.tokens.fetchV3Assets.mock.calls[0]).toStrictEqual([
        [MOCK_TOKEN_ASSET],
        { includeOccurrences: true },
      ]);
    });
  });

  it('occurrenceFilterMiddleware keeps new low-occurrence launchpad tokens', async () => {
    const launchpadAsset =
      'eip155:1/erc20:0x4444444444444444444444444444444444444444' as Caip19AssetId;

    const { controller, apiClient } = setupController({
      messenger: createTestMessenger(),
      supportedNetworks: ['eip155:1'],
      assetsResponse: [
        createMockAssetResponse(launchpadAsset, { occurrences: 0 }),
      ],
      suggestedOccurrenceFloors: { '1': 3 },
      getAssetsState: (): Partial<AssetsControllerState> => ({
        assetsBalance: {},
        assetsInfo: {},
      }),
    });
    apiClient.token.fetchV2Assets.mockResolvedValue([
      { assetId: launchpadAsset, launchpad: 'flap' },
    ]);

    const context = createMiddlewareContext({
      request: createDataRequest({ dataTypes: ['balance'] }),
      response: {
        assetsBalance: {
          'mock-account-id': { [launchpadAsset]: { amount: '50' } },
        },
      },
    });

    await controller.occurrenceFilterMiddleware(
      context,
      vi.fn().mockResolvedValue(undefined),
    );

    const accountBalances = context.response.assetsBalance?.[
      'mock-account-id'
    ] as Record<string, unknown>;
    expect(accountBalances[launchpadAsset]).toBeDefined();
  });

  it('occurrenceFilterMiddleware keeps holdings already in state balances when the response uses a different address case', async () => {
    const { controller, apiClient } = setupController({
      messenger: createTestMessenger(),
      supportedNetworks: ['eip155:1'],
      assetsResponse: [
        createMockAssetResponse(MOCK_TOKEN_ASSET, { occurrences: 1 }),
      ],
      suggestedOccurrenceFloors: { '1': 3 },
      getAssetsState: (): Partial<AssetsControllerState> => ({
        assetsBalance: {
          'mock-account-id': {
            [MOCK_TOKEN_ASSET_CHECKSUMMED]: { amount: '42' },
          },
        },
        assetsInfo: {},
      }),
    });

    const next = vi.fn().mockResolvedValue(undefined);
    // AccountActivity (websocket) delivers lower-case ERC-20 IDs, while state
    // stores them checksummed — the same holding, different case.
    const context = createMiddlewareContext({
      request: createDataRequest({ dataTypes: ['balance'] }),
      response: {
        assetsBalance: {
          'mock-account-id': {
            [MOCK_TOKEN_ASSET]: { amount: '100' },
          },
        },
      },
    });

    await controller.occurrenceFilterMiddleware(context, next);

    expect(apiClient.tokens.fetchV3Assets).not.toHaveBeenCalled();
    expect(
      (
        context.response.assetsBalance?.['mock-account-id'] as Record<
          string,
          unknown
        >
      )[MOCK_TOKEN_ASSET],
    ).toStrictEqual({ amount: '100' });
  });

  it('occurrenceFilterMiddleware keeps holdings known only through state metadata when the response uses a different address case', async () => {
    const { controller } = setupController({
      messenger: createTestMessenger(),
      supportedNetworks: ['eip155:1'],
      assetsResponse: [
        createMockAssetResponse(MOCK_TOKEN_ASSET, { occurrences: 1 }),
      ],
      suggestedOccurrenceFloors: { '1': 3 },
      getAssetsState: (): Partial<AssetsControllerState> => ({
        assetsBalance: {},
        assetsInfo: {
          [MOCK_TOKEN_ASSET_CHECKSUMMED]: {
            type: 'erc20',
            name: 'USD Coin',
            symbol: 'USDC',
            decimals: 6,
          },
        },
      }),
    });

    const next = vi.fn().mockResolvedValue(undefined);
    const context = createMiddlewareContext({
      request: createDataRequest({ dataTypes: ['balance'] }),
      response: {
        assetsBalance: {
          'mock-account-id': {
            [MOCK_TOKEN_ASSET]: { amount: '100' },
          },
        },
      },
    });

    await controller.occurrenceFilterMiddleware(context, next);

    expect(
      (
        context.response.assetsBalance?.['mock-account-id'] as Record<
          string,
          unknown
        >
      )[MOCK_TOKEN_ASSET],
    ).toStrictEqual({ amount: '100' });
  });

  it('occurrenceFilterMiddleware keeps a known asset when customAssets is empty', async () => {
    const { controller } = setupController({
      messenger: createTestMessenger(),
      supportedNetworks: ['eip155:1'],
      assetsResponse: [
        createMockAssetResponse(MOCK_TOKEN_ASSET, { occurrences: 1 }),
      ],
      suggestedOccurrenceFloors: { '1': 3 },
      getAssetsState: (): Partial<AssetsControllerState> => ({
        assetsBalance: {
          'mock-account-id': {
            [MOCK_TOKEN_ASSET_CHECKSUMMED]: { amount: '0' },
          },
        },
        assetsInfo: {},
        customAssets: { 'mock-account-id': [] },
      }),
    });

    const next = vi.fn().mockResolvedValue(undefined);
    // `customAssets` is empty, so the exemption is gone; the zero balance
    // seeded by `addCustomAsset` (checksummed) is what marks the asset as known.
    const context = createMiddlewareContext({
      request: createDataRequest({ dataTypes: ['balance'] }),
      response: {
        assetsBalance: {
          'mock-account-id': {
            [MOCK_TOKEN_ASSET]: { amount: '100' },
          },
        },
      },
    });

    await controller.occurrenceFilterMiddleware(context, next);

    expect(
      (
        context.response.assetsBalance?.['mock-account-id'] as Record<
          string,
          unknown
        >
      )[MOCK_TOKEN_ASSET],
    ).toStrictEqual({ amount: '100' });
  });

  it('occurrenceFilterMiddleware exempts custom assets recorded in a different address case', async () => {
    const { controller } = setupController({
      messenger: createTestMessenger(),
      supportedNetworks: ['eip155:1'],
      assetsResponse: [
        createMockAssetResponse(MOCK_TOKEN_ASSET, { occurrences: 1 }),
      ],
      suggestedOccurrenceFloors: { '1': 3 },
      getAssetsState: (): Partial<AssetsControllerState> => ({
        assetsBalance: {},
        assetsInfo: {},
        customAssets: { 'mock-account-id': [MOCK_TOKEN_ASSET_CHECKSUMMED] },
      }),
    });

    const next = vi.fn().mockResolvedValue(undefined);
    const context = createMiddlewareContext({
      request: createDataRequest({ dataTypes: ['balance'] }),
      response: {
        assetsBalance: {
          'mock-account-id': {
            [MOCK_TOKEN_ASSET]: { amount: '100' },
          },
        },
      },
    });

    await controller.occurrenceFilterMiddleware(context, next);

    expect(
      (
        context.response.assetsBalance?.['mock-account-id'] as Record<
          string,
          unknown
        >
      )[MOCK_TOKEN_ASSET],
    ).toStrictEqual({ amount: '100' });
  });

  it('middleware uses per-chain suggested occurrence floors from Token API', async () => {
    // Monad (143) suggests floor 1 — a token with occurrences=1 should pass.
    const monadToken =
      'eip155:143/erc20:0x1111111111111111111111111111111111111111' as Caip19AssetId;

    const { controller, apiClient } = setupController({
      messenger: createTestMessenger(),
      supportedNetworks: ['eip155:143'],
      assetsResponse: [createMockAssetResponse(monadToken, { occurrences: 1 })],
      suggestedOccurrenceFloors: { '1': 3, '143': 1 },
    });

    const next = vi.fn().mockResolvedValue(undefined);
    const context = createMiddlewareContext({
      request: createDataRequest({ chainIds: ['eip155:143'] }),
      response: {
        assetsBalance: {
          'mock-account-id': {
            [monadToken]: { amount: '1' },
          },
        },
      },
    });

    await controller.assetsMiddleware(context, next);

    expect(apiClient.token.fetchV1SuggestedOccurrenceFloors).toHaveBeenCalled();
    expect(context.response.assetsInfo?.[monadToken]).toBeDefined();
  });

  it('middleware falls back to occurrence floor 3 when chain is missing from suggested floors', async () => {
    const polygonToken =
      'eip155:137/erc20:0x1111111111111111111111111111111111111111' as Caip19AssetId;

    const { controller } = setupController({
      messenger: createTestMessenger(),
      supportedNetworks: ['eip155:137'],
      assetsResponse: [
        createMockAssetResponse(polygonToken, { occurrences: 1 }),
      ],
      // No entry for 137 — should use default floor 3.
      suggestedOccurrenceFloors: { '1': 3 },
    });

    const next = vi.fn().mockResolvedValue(undefined);
    const context = createMiddlewareContext({
      request: createDataRequest({ chainIds: ['eip155:137'] }),
      response: {
        assetsBalance: {
          'mock-account-id': {
            [polygonToken]: { amount: '1' },
          },
        },
      },
    });

    await controller.assetsMiddleware(context, next);

    expect(context.response.assetsInfo?.[polygonToken]).toBeUndefined();
  });

  it('middleware falls back to occurrence floor 3 when suggested floors fetch fails', async () => {
    const spamAsset =
      'eip155:1/erc20:0x1111111111111111111111111111111111111111' as Caip19AssetId;

    const { controller, apiClient } = setupController({
      messenger: createTestMessenger(),
      supportedNetworks: ['eip155:1'],
      assetsResponse: [createMockAssetResponse(spamAsset, { occurrences: 1 })],
    });

    apiClient.token.fetchV1SuggestedOccurrenceFloors.mockRejectedValueOnce(
      new Error('floors unavailable'),
    );

    const next = vi.fn().mockResolvedValue(undefined);
    const context = createMiddlewareContext({
      response: {
        assetsBalance: {
          'mock-account-id': {
            [spamAsset]: { amount: '1' },
          },
        },
      },
    });

    await controller.assetsMiddleware(context, next);

    expect(context.response.assetsInfo?.[spamAsset]).toBeUndefined();
    expect(next).toHaveBeenCalledWith(context);
  });

  it('middleware bypasses occurrence filter for custom assets when state-stored ID is checksummed and API returns lower-case', async () => {
    // State stores customs in normalized (checksummed) form; the V3 Tokens
    // API can echo the same asset ID lower-cased. Without a case-insensitive
    // bypass, the user's imported asset would fall through to the
    // occurrence filter and be stripped from `response.assetsInfo`.
    const checksummedCustomAsset =
      'eip155:1/erc20:0xA0b86991c6218b36c1D19D4a2e9Eb0cE3606eB48' as Caip19AssetId;
    const lowercaseCustomAsset =
      'eip155:1/erc20:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48' as Caip19AssetId;

    const { controller } = setupController({
      messenger: createTestMessenger(),
      supportedNetworks: ['eip155:1'],
      assetsResponse: [
        createMockAssetResponse(lowercaseCustomAsset, { occurrences: 1 }),
      ],
      getAssetsState: (): Partial<AssetsControllerState> => ({
        assetsInfo: {},
        customAssets: {
          'mock-account-id': [checksummedCustomAsset],
        },
      }),
    });

    const next = vi.fn().mockResolvedValue(undefined);
    const context = createMiddlewareContext({
      request: createDataRequest(),
      response: {
        assetsBalance: {
          'mock-account-id': {
            [checksummedCustomAsset]: { amount: '1' },
          },
        },
      },
    });

    await controller.assetsMiddleware(context, next);

    // Custom asset is preserved despite occurrences=1 because the
    // user-imported bypass is case-insensitive.
    expect(context.response.assetsInfo?.[lowercaseCustomAsset]).toBeDefined();
  });

  it.each([
    { occurrences: 1, label: 'low occurrences' },
    { occurrences: undefined, label: 'no occurrences' },
  ])('middleware keeps MUSD token despite $label', async ({ occurrences }) => {
    const musdAsset =
      'eip155:1/erc20:0xaca92e438df0b2401ff60da7e4337b687a2435da' as Caip19AssetId;

    const { controller } = setupController({
      messenger: createTestMessenger(),
      supportedNetworks: ['eip155:1'],
      assetsResponse: [
        createMockAssetResponse(musdAsset, {
          name: 'mUSD',
          symbol: 'MUSD',
          occurrences,
        }),
      ],
    });

    const next = vi.fn().mockResolvedValue(undefined);
    const context = createMiddlewareContext({
      response: {
        assetsBalance: {
          'mock-account-id': {
            [musdAsset]: { amount: '1' },
          },
        },
      },
    });

    await controller.assetsMiddleware(context, next);

    expect(context.response.assetsInfo?.[musdAsset]).toBeDefined();
  });

  it('middleware filters out erc20 assets with missing occurrences', async () => {
    const noOccurrenceAsset =
      'eip155:1/erc20:0x2222222222222222222222222222222222222222' as Caip19AssetId;

    const { controller } = setupController({
      messenger: createTestMessenger(),
      supportedNetworks: ['eip155:1'],
      assetsResponse: [
        createMockAssetResponse(noOccurrenceAsset, { occurrences: undefined }),
      ],
    });

    const next = vi.fn().mockResolvedValue(undefined);
    const context = createMiddlewareContext({
      response: {
        assetsBalance: {
          'mock-account-id': {
            [noOccurrenceAsset]: { amount: '1' },
          },
        },
      },
    });

    await controller.assetsMiddleware(context, next);

    // EVM tokens without occurrence data (treated as 0) are filtered out.
    expect(context.response.assetsInfo?.[noOccurrenceAsset]).toBeUndefined();
  });

  it('middleware filters out non-evm token assets flagged malicious by Blockaid', async () => {
    const maliciousSolanaToken =
      'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/token:EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' as Caip19AssetId;
    const benignSolanaToken =
      'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/token:So11111111111111111111111111111111111111112' as Caip19AssetId;

    const { controller } = setupController({
      messenger: createTestMessenger(async ({ tokens }) => {
        const out: BulkTokenScanResponse = {};
        for (const addr of tokens) {
          out[addr] =
            addr === 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
              ? {
                  result_type: TokenScanResultType.Malicious,
                  chain: 'solana',
                  address: addr,
                }
              : {
                  result_type: TokenScanResultType.Benign,
                  chain: 'solana',
                  address: addr,
                };
        }
        return out;
      }),
      supportedNetworks: ['solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp'],
      assetsResponse: [
        createMockAssetResponse(maliciousSolanaToken),
        createMockAssetResponse(benignSolanaToken),
      ],
    });

    const next = vi.fn().mockResolvedValue(undefined);
    const context = createMiddlewareContext({
      response: {
        assetsBalance: {
          'mock-account-id': {
            [maliciousSolanaToken]: { amount: '1' },
            [benignSolanaToken]: { amount: '1' },
          },
        },
      },
    });

    await controller.assetsMiddleware(context, next);

    expect(context.response.assetsInfo?.[benignSolanaToken]).toBeDefined();
    expect(context.response.assetsInfo?.[maliciousSolanaToken]).toBeUndefined();
  });

  it('middleware keeps native assets regardless of occurrences', async () => {
    const { controller } = setupController({
      messenger: createTestMessenger(),
      supportedNetworks: ['eip155:1'],
      nativeAssetIds: [MOCK_NATIVE_ASSET],
      assetsResponse: [
        createMockAssetResponse(MOCK_NATIVE_ASSET, {
          name: 'Ethereum',
          symbol: 'ETH',
          occurrences: 0,
        }),
      ],
    });

    const next = vi.fn().mockResolvedValue(undefined);
    const context = createMiddlewareContext({
      response: {
        assetsBalance: {
          'mock-account-id': {
            [MOCK_NATIVE_ASSET]: { amount: '0' },
          },
        },
      },
    });

    await controller.assetsMiddleware(context, next);

    expect(context.response.assetsInfo?.[MOCK_NATIVE_ASSET]).toBeDefined();
    expect(context.response.assetsInfo?.[MOCK_NATIVE_ASSET]?.type).toBe(
      'native',
    );
  });

  it('middleware does not fetch a native that is not a balance', async () => {
    const { controller, apiClient } = setupController({
      messenger: createTestMessenger(),
      supportedNetworks: ['eip155:1'],
      nativeAssetIds: [MOCK_NATIVE_ASSET],
      assetsResponse: [createMockAssetResponse(MOCK_TOKEN_ASSET)],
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

    expect(apiClient.tokens.fetchV3Assets).toHaveBeenCalledWith(
      [MOCK_TOKEN_ASSET],
      expect.objectContaining({ includeIconUrl: true }),
      undefined,
    );
  });

  it('middleware skips a native balance whose metadata is already complete', async () => {
    const { controller, apiClient } = setupController({
      messenger: createTestMessenger(),
      supportedNetworks: ['eip155:1'],
      nativeAssetIds: [MOCK_NATIVE_ASSET],
      getAssetsState: () => ({
        assetsInfo: {
          [MOCK_NATIVE_ASSET]: {
            type: 'native',
            symbol: 'ETH',
            name: 'Ethereum',
            decimals: 18,
            image: 'https://example.com/eth.png',
            aggregators: [],
            occurrences: 1,
          },
        },
        assetsBalance: {
          'mock-account-id': {
            [MOCK_NATIVE_ASSET]: { amount: '0' },
          },
        },
      }),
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

    expect(apiClient.tokens.fetchV3Assets).toHaveBeenCalledWith(
      [MOCK_TOKEN_ASSET],
      expect.objectContaining({ includeIconUrl: true }),
      undefined,
    );
  });

  it('middleware deduplicates native asset IDs with response balances', async () => {
    const { controller, apiClient } = setupController({
      messenger: createTestMessenger(),
      supportedNetworks: ['eip155:1'],
      nativeAssetIds: [MOCK_NATIVE_ASSET],
      assetsResponse: [
        createMockAssetResponse(MOCK_NATIVE_ASSET, {
          name: 'Ethereum',
          symbol: 'ETH',
        }),
      ],
    });

    const next = vi.fn().mockResolvedValue(undefined);
    const context = createMiddlewareContext({
      response: {
        assetsBalance: {
          'mock-account-id': {
            [MOCK_NATIVE_ASSET]: { amount: '1' },
          },
        },
      },
    });

    await controller.assetsMiddleware(context, next);

    expect(apiClient.tokens.fetchV3Assets).toHaveBeenCalledWith(
      [MOCK_NATIVE_ASSET],
      expect.objectContaining({ includeIconUrl: true }),
      undefined,
    );
    expect(context.response.assetsInfo?.[MOCK_NATIVE_ASSET]).toBeDefined();
  });
});
