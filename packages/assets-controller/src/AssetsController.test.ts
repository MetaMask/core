import { getDefaultAccountTreeControllerState } from '@metamask/account-tree-controller';
import type { UserAssetsBlob } from '@metamask/authenticated-user-storage';
import { deriveStateFromMetadata } from '@metamask/base-controller';
import type { TraceCallback, TraceRequest } from '@metamask/controller-utils';
import type { ApiPlatformClient } from '@metamask/core-backend';
import type { Transaction as KeyringTransaction } from '@metamask/keyring-api';
import type { InternalAccount } from '@metamask/keyring-internal-api';
import { RpcEndpointType } from '@metamask/network-controller';
import type {
  AutoManagedNetworkClient,
  CustomNetworkClientConfiguration,
  NetworkConfiguration,
  NetworkState,
} from '@metamask/network-controller';
import type { NetworkEnablementControllerState } from '@metamask/network-enablement-controller';
import type { FeatureFlags } from '@metamask/remote-feature-flag-controller';
import type { TransactionMeta } from '@metamask/transaction-controller';
import { describe, expect, it, vi } from 'vitest';
import type { Mock, MockInstance, MockedFunction } from 'vitest';

import {
  createMockAutoManagedNetworkClient,
  createMockMessengers,
  registerAssetsControllerActions,
  registerKeyringUnlockMock,
  registerWalletLifecycleMocks,
} from './__fixtures__/MockAssetControllerMessenger.js';
import type { MockRootMessenger } from './__fixtures__/MockAssetControllerMessenger.js';
import { waitFor, waitUntilStable } from './__fixtures__/test-utils.js';
import {
  AssetsController,
  getDefaultAssetsControllerState,
} from './AssetsController.js';
import type { AssetsControllerState } from './AssetsController.js';
import { AccountActivityDataSource } from './data-sources/AccountActivityDataSource.js';
import type { AccountsApiDataSourceConfig } from './data-sources/AccountsApiDataSource.js';
import type { PriceDataSourceConfig } from './data-sources/PriceDataSource.js';
import { PriceDataSource } from './data-sources/PriceDataSource.js';
import { RpcDataSource } from './data-sources/RpcDataSource.js';
import { TokenDataSource } from './data-sources/TokenDataSource.js';
import {
  buildDefaultAssetsInfo,
  getDefaultTrackedAssetsForChain,
} from './defaults.js';
import type { Assets3346MigrationState } from './migrations/healAssetsInfoMetadata.js';
import type {
  Caip19AssetId,
  AccountId,
  ChainId,
  DataRequest,
  DataResponse,
  FungibleAssetMetadata,
  FungibleAssetPrice,
  Middleware,
} from './types.js';
import {
  formatExchangeRatesForBridge,
  normalizeAssetId,
} from './utils/index.js';

vi.mock(import('./utils/index.js'), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    formatExchangeRatesForBridge: vi.fn(actual.formatExchangeRatesForBridge),
  };
});

const formatExchangeRatesForBridgeMock = vi.mocked(
  formatExchangeRatesForBridge,
);

function createMockQueryApiClient(): ApiPlatformClient {
  const cache = new Map<string, unknown>();
  return {
    fetch: vi.fn(),
    getCachedData: vi.fn((key: string[]) => cache.get(JSON.stringify(key))),
    setCachedData: vi.fn((key: string[], data: unknown) =>
      cache.set(JSON.stringify(key), data),
    ),
    queryClient: {
      fetchQuery: vi.fn(
        async (opts: {
          queryKey: string[];
          queryFn: () => Promise<unknown>;
        }) => {
          const data = await opts.queryFn();
          cache.set(JSON.stringify(opts.queryKey), data);
          return data;
        },
      ),
    },
  } as unknown as ApiPlatformClient;
}

/**
 * Fake accounts API client whose calls can be frozen and released one at a
 * time, so tests can hold specific fetches in flight while the rest of the
 * pipeline keeps running. `arm()` installs a fresh gate that the next gated
 * call waits on; `release()` resolves the oldest pending gate and lets calls
 * made after the release pass through.
 *
 * @returns The gated client plus `arm()`/`release()` controls and a count of
 * calls made while a gate was armed.
 */
function createGatedQueryApiClient(): {
  client: ApiPlatformClient;
  arm: () => void;
  release: () => void;
  getGatedCallCount: () => number;
} {
  let armed = false;
  let gatedCallCount = 0;
  const pendingGates: (() => void)[] = [];
  let currentGate = new Promise<void>(() => undefined);

  const gatedCall =
    <Result>(value: () => Result): (() => Promise<Result>) =>
    () => {
      if (!armed) {
        return Promise.resolve(value());
      }
      gatedCallCount += 1;
      return currentGate.then(value);
    };

  const client = {
    ...createMockQueryApiClient(),
    accounts: {
      fetchV2SupportedNetworks: gatedCall(() => ({
        fullSupport: ['eip155:1'],
        partialSupport: [],
      })),
      fetchV5MultiAccountBalances: gatedCall(() => ({
        balances: [],
        unprocessedNetworks: [],
      })),
      fetchV6MultiAccountBalances: gatedCall(() => ({
        balances: [],
        unprocessedNetworks: [],
        unprocessedIncludeAssetIds: [],
      })),
    },
  } as unknown as ApiPlatformClient;

  return {
    client,
    arm: (): void => {
      armed = true;
      currentGate = new Promise<void>((resolve) => {
        pendingGates.push(resolve);
      });
    },
    release: (): void => {
      const resolveGate = pendingGates.shift();
      if (resolveGate) {
        resolveGate();
        // Calls made after this release pass through, while calls that
        // already captured a pending gate stay frozen until it is released.
        currentGate = Promise.resolve();
      } else {
        armed = false;
      }
    },
    getGatedCallCount: (): number => gatedCallCount,
  };
}

/**
 * Fake accounts API client whose balance endpoints always fail, to test how
 * the loading status settles when a fetch errors out.
 *
 * @returns The failing client.
 */
function createFailingQueryApiClient(): ApiPlatformClient {
  return {
    ...createMockQueryApiClient(),
    accounts: {
      fetchV2SupportedNetworks: vi.fn().mockResolvedValue({
        fullSupport: ['eip155:1'],
        partialSupport: [],
      }),
      fetchV5MultiAccountBalances: vi
        .fn()
        .mockRejectedValue(new Error('fetch failed')),
      fetchV6MultiAccountBalances: vi
        .fn()
        .mockRejectedValue(new Error('fetch failed')),
    },
  } as unknown as ApiPlatformClient;
}

const MOCK_ACCOUNT_ID = 'mock-account-id-1';
const MOCK_ASSET_ID =
  'eip155:1/erc20:0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48' as Caip19AssetId;
const MOCK_ASSET_ID_LOWERCASE =
  'eip155:1/erc20:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48' as Caip19AssetId;
const MOCK_NATIVE_ASSET_ID = 'eip155:1/slip44:60' as Caip19AssetId;
const MOCK_EVM_TX = {
  chainId: '0xa4b1',
  txParams: { from: '0x1234567890123456789012345678901234567890' },
} as unknown as TransactionMeta;
/** mUSD on mainnet — a controller-managed default tracked asset. */
const [MOCK_DEFAULT_TRACKED_ASSET_ID] =
  getDefaultTrackedAssetsForChain('eip155:1');
// DAI — a second checksummed address so filtered blob assertions are exact.
const OTHER_ASSET_ID =
  'eip155:1/erc20:0x6B175474E89094C44Da98b954EedeAC495271d0F' as Caip19AssetId;

function fungiblePrice(price: number, lastUpdated: number): FungibleAssetPrice {
  return {
    assetPriceType: 'fungible',
    price,
    usdPrice: price,
    lastUpdated,
  };
}

/**
 * Activate asset tracking by marking the UI open, the keyring unlocked, and
 * the account tree initialized, then waiting until controller state settles
 * so the controller is in its running state.
 *
 * @param messenger - The root messenger used to publish lifecycle events.
 */
async function activateTracking(messenger: MockRootMessenger): Promise<void> {
  messenger.publish('ClientController:stateChange', { isUiOpen: true }, []);
  messenger.publish('KeyringController:unlock');
  messenger.publish(
    'AccountTreeController:initialized',
    getDefaultAccountTreeControllerState(),
  );
  await waitUntilStable(() => messenger.call('AssetsController:getState'));
}

function createMockInternalAccount(
  overrides?: Partial<InternalAccount>,
): InternalAccount {
  return {
    id: MOCK_ACCOUNT_ID,
    address: '0x1234567890123456789012345678901234567890',
    options: {},
    methods: [],
    type: 'eip155:eoa',
    scopes: ['eip155:1'],
    metadata: {
      name: 'Test Account',
      keyring: { type: 'HD Key Tree' },
      importTime: Date.now(),
      lastSelected: Date.now(),
    },
    ...overrides,
  };
}

function createMockKeyringTransaction(
  overrides?: Partial<KeyringTransaction>,
): KeyringTransaction {
  return {
    id: 'mock-tx-id',
    chain: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
    account: MOCK_ACCOUNT_ID,
    status: 'confirmed',
    type: 'send',
    timestamp: null,
    from: [],
    to: [],
    fees: [],
    events: [],
    ...overrides,
  };
}

type AusUserAssetsActionMocks = {
  importTokens: Mock;
  hideTokens: Mock;
  getUserAssets: Mock;
  setUserAssets: Mock;
};

/**
 * Register mock handlers for the four AuthenticatedUserStorageService
 * user-assets actions that the controller's fire-and-forget AUS sync calls.
 *
 * @param messenger - The root messenger to register the handlers on.
 * @param options - Options controlling the mocks' behavior.
 * @param options.blob - The user-assets blob `getUserAssets` serves.
 * @param options.rejectWith - An error every AUS action rejects with.
 * @returns The mock handlers, for call assertions.
 */
function registerAusUserAssetsActionMocks(
  messenger: MockRootMessenger,
  options: {
    blob?: UserAssetsBlob | null;
    rejectWith?: Error;
  } = {},
): AusUserAssetsActionMocks {
  const { blob = null, rejectWith } = options;
  const emptyBlob: UserAssetsBlob = {
    version: 1,
    importedAssets: [],
    hiddenAssets: [],
  };
  const makeHandler = <ReturnValue>(
    resolveValue: () => ReturnValue,
  ): Mock<() => Promise<ReturnValue>> =>
    rejectWith
      ? vi.fn(() => Promise.reject(rejectWith))
      : vi.fn(async () => resolveValue());

  const importTokens = makeHandler((): UserAssetsBlob => emptyBlob);
  const hideTokens = makeHandler((): UserAssetsBlob => emptyBlob);
  const getUserAssets = makeHandler((): UserAssetsBlob | null => blob);
  const setUserAssets = makeHandler((): void => undefined);

  messenger.registerActionHandler(
    'AuthenticatedUserStorageService:importTokens',
    importTokens,
  );
  messenger.registerActionHandler(
    'AuthenticatedUserStorageService:hideTokens',
    hideTokens,
  );
  messenger.registerActionHandler(
    'AuthenticatedUserStorageService:getUserAssets',
    getUserAssets,
  );
  messenger.registerActionHandler(
    'AuthenticatedUserStorageService:setUserAssets',
    setUserAssets,
  );

  return { importTokens, hideTokens, getUserAssets, setUserAssets };
}

type WithControllerOptions = {
  state?: Partial<AssetsControllerState>;
  isBasicFunctionality?: () => boolean;
  queryApiClient?: ApiPlatformClient;
  /**
   * When set, registers ClientController:getState so the controller sees this UI state.
   * Required for tests that rely on asset tracking running (e.g. trace on unlock).
   */
  clientControllerState?: { isUiOpen: boolean };
  /**
   * When set, registers RemoteFeatureFlagController:getState so the controller can
   * read feature flags (for example the unlock spam-cleanup flag).
   */
  remoteFeatureFlags?: FeatureFlags;
  /** Extra options passed to AssetsController constructor (e.g. trace). */
  controllerOptions?: Partial<{
    trace: TraceCallback;
    priceDataSourceConfig: PriceDataSourceConfig;
    accountsApiDataSourceConfig: AccountsApiDataSourceConfig;
    isEnabled: () => boolean;
    captureException: (error: Error) => void;
    tempMigrateAssetsInfoMetadataAssets3346: () => Assets3346MigrationState;
  }>;
};

type WithControllerCallback<ReturnValue> = ({
  controller,
  messenger,
  getSelectedAccountsMock,
}: {
  controller: AssetsController;
  messenger: MockRootMessenger;
  getSelectedAccountsMock: Mock<(...args: []) => InternalAccount[]>;
}) => Promise<ReturnValue> | ReturnValue;

async function withController<ReturnValue>(
  options: WithControllerOptions,
  fn: WithControllerCallback<ReturnValue>,
): Promise<ReturnValue>;
async function withController<ReturnValue>(
  fn: WithControllerCallback<ReturnValue>,
): Promise<ReturnValue>;
async function withController<ReturnValue>(
  ...args:
    | [WithControllerOptions, WithControllerCallback<ReturnValue>]
    | [WithControllerCallback<ReturnValue>]
): Promise<ReturnValue> {
  const [
    {
      state = {},
      isBasicFunctionality = (): boolean => true,
      clientControllerState: initialClientControllerState,
      remoteFeatureFlags = {},
      queryApiClient = createMockQueryApiClient(),
      controllerOptions = {},
    },
    fn,
  ]: [WithControllerOptions, WithControllerCallback<ReturnValue>] =
    args.length === 2 ? args : [{}, args[0]];

  const {
    priceDataSourceConfig: incomingPriceDataSourceConfig,
    ...restControllerOptions
  } = controllerOptions;

  const getSelectedAccountsMock = vi.fn(() => [createMockInternalAccount()]);
  const { rootMessenger: messenger, assetsControllerMessenger } =
    createMockMessengers({
      registerCustomRootActions: (rootMessenger) => {
        registerWalletLifecycleMocks(rootMessenger, {
          clientControllerState: initialClientControllerState,
          remoteFeatureFlags,
        });
        rootMessenger.registerActionHandler(
          'AccountsController:getSelectedAccount',
          () => createMockInternalAccount(),
        );
        rootMessenger.registerActionHandler(
          'AccountTreeController:getAccountsFromSelectedAccountGroup',
          getSelectedAccountsMock,
        );
        rootMessenger.registerActionHandler(
          'NetworkEnablementController:getState',
          () => ({
            enabledNetworkMap: {
              eip155: { '1': true },
            } as NetworkEnablementControllerState['enabledNetworkMap'],
            nativeAssetIdentifiers: { 'eip155:1': 'eip155:1/slip44:60' },
          }),
        );
        rootMessenger.registerActionHandler(
          'NetworkController:getState',
          () => ({
            selectedNetworkClientId: 'mainnet',
            networkConfigurationsByChainId: {},
            networksMetadata: {},
          }),
        );
      },
    });

  const controller = new AssetsController({
    messenger: assetsControllerMessenger,
    state,
    queryApiClient,
    isBasicFunctionality,
    subscribeToBasicFunctionalityChange: (): void => {
      /* no-op for tests */
    },
    ...restControllerOptions,
    priceDataSourceConfig: {
      ...incomingPriceDataSourceConfig,
    },
  });

  try {
    return await fn({ controller, messenger, getSelectedAccountsMock });
  } finally {
    controller.destroy();
  }
}

describe('AssetsController', () => {
  describe('getDefaultAssetsControllerState', () => {
    it('returns default state with empty balance/price maps and pre-seeded assetsInfo', () => {
      const defaultState = getDefaultAssetsControllerState();

      expect(defaultState).toStrictEqual({
        assetsInfo: buildDefaultAssetsInfo(),
        assetsBalance: {},
        assetsPrice: {},
        customAssets: {},
        assetPreferences: {},
        selectedCurrency: 'usd',
      });
    });

    it('pre-seeds assetsInfo with EIP-55 checksummed CAIP-19 keys', () => {
      // Regression: MUSD_ADDRESS was previously all-lowercase, so
      // buildDefaultAssetsInfo() produced lowercase CAIP-19 keys while data
      // sources (which call normalizeAssetId) wrote checksummed keys.
      // After the first balance poll both keys existed in assetsInfo.
      const defaultState = getDefaultAssetsControllerState();
      const assetIds = Object.keys(defaultState.assetsInfo);
      expect(assetIds.length).toBeGreaterThan(0);
      const erc20Ids = assetIds.filter((id) => id.includes('/erc20:'));
      expect(erc20Ids.length).toBeGreaterThan(0);
      for (const id of erc20Ids) {
        expect(id).toBe(normalizeAssetId(id as Caip19AssetId));
      }
    });
  });

  describe('metadata', () => {
    it('includes expected state in state logs', async () => {
      await withController(({ controller }) => {
        expect(
          deriveStateFromMetadata(
            controller.state,
            controller.metadata,
            'includeInStateLogs',
          ),
        ).toStrictEqual({
          assetsInfo: buildDefaultAssetsInfo(),
          assetsBalance: {},
          assetsPrice: {},
          customAssets: {},
          assetPreferences: {},
          selectedCurrency: 'usd',
        });
      });
    });
  });

  describe('constructor', () => {
    it('initializes with default state', async () => {
      await withController(({ controller }) => {
        expect(controller.state).toStrictEqual({
          assetsInfo: buildDefaultAssetsInfo(),
          assetsBalance: {},
          assetsPrice: {},
          customAssets: {},
          assetPreferences: {},
          selectedCurrency: 'usd',
        });
      });
    });

    it('initializes with provided state', async () => {
      const initialState: Partial<AssetsControllerState> = {
        assetsInfo: {
          [MOCK_ASSET_ID]: {
            type: 'erc20',
            symbol: 'USDC',
            name: 'USD Coin',
            decimals: 6,
          },
        },
        assetsBalance: {},
        customAssets: {},
        selectedCurrency: 'eur',
      };

      await withController({ state: initialState }, ({ controller }) => {
        expect(controller.state.assetsInfo[MOCK_ASSET_ID]).toStrictEqual({
          type: 'erc20',
          symbol: 'USDC',
          name: 'USD Coin',
          decimals: 6,
        });
        expect(controller.state.selectedCurrency).toBe('eur');
      });
    });

    describe('temporary assetsInfo metadata healing (tempMigrateAssetsInfoMetadataAssets3346)', () => {
      const HEALED_ASSET_ID =
        'eip155:14/erc20:0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48' as Caip19AssetId;
      const LEGACY_ACCOUNT_ADDRESS =
        '0x1234567890123456789012345678901234567890';
      const legacyState: Assets3346MigrationState = {
        TokensController: {
          allTokens: {
            // Flare (0xe / 14) is not covered by the Accounts API.
            '0xe': {
              [LEGACY_ACCOUNT_ADDRESS]: [
                {
                  address: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
                  symbol: 'TST',
                  name: 'Test Token',
                  decimals: 18,
                },
              ],
            },
          },
        },
        AccountsController: {
          internalAccounts: {
            accounts: {
              [MOCK_ACCOUNT_ID]: { address: LEGACY_ACCOUNT_ADDRESS },
            },
          },
        },
      };

      it('heals wiped niche-chain token metadata from legacy state on construction', async () => {
        await withController(
          {
            controllerOptions: {
              tempMigrateAssetsInfoMetadataAssets3346: () => legacyState,
            },
          },
          ({ controller }) => {
            expect(controller.state.assetsInfo[HEALED_ASSET_ID]).toStrictEqual({
              type: 'erc20',
              symbol: 'TST',
              name: 'Test Token',
              decimals: 18,
            });
            expect(
              controller.state.customAssets[MOCK_ACCOUNT_ID],
            ).toStrictEqual([HEALED_ASSET_ID]);
          },
        );
      });

      it('does not overwrite existing assetsInfo metadata', async () => {
        const existingMetadata: FungibleAssetMetadata = {
          type: 'erc20',
          symbol: 'EXISTING',
          name: 'Existing Token',
          decimals: 6,
        };

        await withController(
          {
            state: {
              assetsInfo: { [HEALED_ASSET_ID]: existingMetadata },
            },
            controllerOptions: {
              tempMigrateAssetsInfoMetadataAssets3346: () => legacyState,
            },
          },
          ({ controller }) => {
            expect(controller.state.assetsInfo[HEALED_ASSET_ID]).toStrictEqual(
              existingMetadata,
            );
          },
        );
      });

      it('leaves state untouched when the legacy state has nothing restorable', async () => {
        await withController(
          {
            controllerOptions: {
              tempMigrateAssetsInfoMetadataAssets3346: () => ({}),
            },
          },
          ({ controller }) => {
            expect(controller.state).toStrictEqual(
              getDefaultAssetsControllerState(),
            );
          },
        );
      });

      it('reports getter errors via captureException without breaking construction', async () => {
        const captureException = vi.fn();

        await withController(
          {
            controllerOptions: {
              captureException,
              tempMigrateAssetsInfoMetadataAssets3346: () => {
                throw new Error('legacy state unavailable');
              },
            },
          },
          ({ controller }) => {
            expect(controller.state).toStrictEqual(
              getDefaultAssetsControllerState(),
            );
            expect(captureException).toHaveBeenCalledWith(
              expect.objectContaining({
                message: expect.stringContaining('legacy state unavailable'),
              }),
            );
          },
        );
      });
    });

    it('initializes normally when isEnabled returns true', async () => {
      await withController(({ controller, messenger }) => {
        // Controller should have default state
        expect(controller.state).toStrictEqual({
          assetPreferences: {},
          assetsInfo: buildDefaultAssetsInfo(),
          assetsBalance: {},
          assetsPrice: {},
          customAssets: {},
          selectedCurrency: 'usd',
        });

        // Action handlers should be registered
        expect(() => {
          messenger.call('AssetsController:getCustomAssets', MOCK_ACCOUNT_ID);
        }).not.toThrow();
      });
    });

    it('accepts accountsApiDataSourceConfig option', () => {
      const { assetsControllerMessenger } = createMockMessengers({
        registerCustomRootActions: (rootMessenger): void => {
          registerAssetsControllerActions(rootMessenger);
        },
      });

      expect(() => {
        const controller = new AssetsController({
          messenger: assetsControllerMessenger,
          queryApiClient: createMockQueryApiClient(),
          subscribeToBasicFunctionalityChange: (): void => {
            /* no-op */
          },
          accountsApiDataSourceConfig: {
            pollInterval: 15_000,
          },
        });
        controller.destroy();
      }).not.toThrow();
    });

    it('accepts priceDataSourceConfig option', () => {
      const { assetsControllerMessenger } = createMockMessengers({
        registerCustomRootActions: (rootMessenger): void => {
          registerAssetsControllerActions(rootMessenger);
        },
      });

      expect(() => {
        const controller = new AssetsController({
          messenger: assetsControllerMessenger,
          queryApiClient: createMockQueryApiClient(),
          subscribeToBasicFunctionalityChange: (): void => {
            /* no-op */
          },
          priceDataSourceConfig: {
            pollInterval: 120_000,
          },
        });
        controller.destroy();
      }).not.toThrow();
    });

    it('accepts isBasicFunctionality option and exposes handleBasicFunctionalityChange', async () => {
      await withController(async ({ controller }) => {
        expect(controller.handleBasicFunctionalityChange).toBeDefined();
        expect(() =>
          controller.handleBasicFunctionalityChange(true),
        ).not.toThrow();
      });
    });

    it('works with isBasicFunctionality false (RPC-only mode)', async () => {
      await withController(
        { state: {}, isBasicFunctionality: () => false },
        async ({ controller }) => {
          const accounts = [createMockInternalAccount()];
          const assets = await controller.getAssets(accounts, {
            forceUpdate: true,
          });
          expect(assets).toBeDefined();
          expect(assets[MOCK_ACCOUNT_ID]).toBeDefined();
          expect(() =>
            controller.handleBasicFunctionalityChange(false),
          ).not.toThrow();
        },
      );
    });
  });

  describe('addCustomAsset', () => {
    it('adds a custom asset to an account', async () => {
      await withController(async ({ controller }) => {
        await controller.addCustomAsset(MOCK_ACCOUNT_ID, MOCK_ASSET_ID);

        expect(controller.state.customAssets[MOCK_ACCOUNT_ID]).toContain(
          MOCK_ASSET_ID,
        );
      });
    });

    it('normalizes asset IDs by checksumming addresses', async () => {
      await withController(async ({ controller }) => {
        await controller.addCustomAsset(
          MOCK_ACCOUNT_ID,
          MOCK_ASSET_ID_LOWERCASE,
        );

        // The stored asset ID should be checksummed
        expect(controller.state.customAssets[MOCK_ACCOUNT_ID]).toContain(
          MOCK_ASSET_ID,
        );
      });
    });

    it('does not add duplicate custom assets', async () => {
      await withController(async ({ controller }) => {
        await controller.addCustomAsset(MOCK_ACCOUNT_ID, MOCK_ASSET_ID);
        await controller.addCustomAsset(MOCK_ACCOUNT_ID, MOCK_ASSET_ID);

        expect(controller.state.customAssets[MOCK_ACCOUNT_ID]).toHaveLength(1);
      });
    });

    it('adds multiple custom assets to the same account', async () => {
      // Use a valid checksummed address (DAI token address)
      const secondAssetId =
        'eip155:1/erc20:0x6B175474E89094C44Da98b954EedeAC495271d0F' as Caip19AssetId;

      await withController(async ({ controller }) => {
        await controller.addCustomAsset(MOCK_ACCOUNT_ID, MOCK_ASSET_ID);
        await controller.addCustomAsset(MOCK_ACCOUNT_ID, secondAssetId);

        expect(controller.state.customAssets[MOCK_ACCOUNT_ID]).toHaveLength(2);
      });
    });

    it('seeds assetsBalance with a zero amount for a newly added custom asset', async () => {
      await withController(async ({ controller }) => {
        await controller.addCustomAsset(MOCK_ACCOUNT_ID, MOCK_ASSET_ID);

        expect(
          controller.state.assetsBalance[MOCK_ACCOUNT_ID]?.[MOCK_ASSET_ID],
        ).toStrictEqual({ amount: '0' });
      });
    });

    it('seeds a Stellar custom asset with empty trustline metadata', async () => {
      const stellarAssetId =
        'stellar:pubnet/asset:USDC-GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN' as Caip19AssetId;

      await withController(async ({ controller }) => {
        await controller.addCustomAsset(MOCK_ACCOUNT_ID, stellarAssetId);

        expect(
          controller.state.assetsBalance[MOCK_ACCOUNT_ID]?.[stellarAssetId],
        ).toStrictEqual({
          amount: '0',
          metadata: {
            authorized: false,
            limit: '0',
            sponsored: false,
          },
        });
      });
    });

    it('force-fetches the asset chain with every pinned token as includeAssetIds', async () => {
      // Use a valid checksummed address (DAI token address)
      const secondAssetId =
        'eip155:1/erc20:0x6B175474E89094C44Da98b954EedeAC495271d0F' as Caip19AssetId;

      const fetchV2SupportedNetworks = vi.fn().mockResolvedValue({
        fullSupport: [1],
        partialSupport: [],
      });
      const fetchV6MultiAccountBalances = vi.fn().mockResolvedValue({
        accounts: [],
        unprocessedNetworks: [],
        unprocessedIncludeAssetIds: [],
      });
      const queryApiClient = {
        ...createMockQueryApiClient(),
        accounts: {
          fetchV2SupportedNetworks,
          fetchV6MultiAccountBalances,
          fetchV5MultiAccountBalances: vi.fn().mockResolvedValue({
            balances: [],
            unprocessedNetworks: [],
          }),
        },
      } as unknown as ApiPlatformClient;

      await withController(
        {
          queryApiClient,
          remoteFeatureFlags: { assetsAccountsApiV6: true },
        },
        async ({ controller }) => {
          await waitUntilStable(() => [
            fetchV2SupportedNetworks.mock.calls.length,
          ]);

          await controller.addCustomAsset(MOCK_ACCOUNT_ID, MOCK_ASSET_ID);
          fetchV6MultiAccountBalances.mockClear();
          await controller.addCustomAsset(MOCK_ACCOUNT_ID, secondAssetId);
        },
      );

      // The v6 snapshot is applied as `updateMode: 'full'`, so every pin on
      // the chain must be requested — otherwise other custom tokens drop.
      expect(fetchV6MultiAccountBalances).toHaveBeenCalled();
      for (const [, params] of fetchV6MultiAccountBalances.mock.calls) {
        expect(params?.includeAssetIds ?? []).toStrictEqual(
          expect.arrayContaining([MOCK_ASSET_ID, secondAssetId]),
        );
      }
    });

    describe('bypassServerCache', () => {
      const setupV6QueryApiClient = (): {
        queryApiClient: ApiPlatformClient;
        fetchV2SupportedNetworks: ReturnType<typeof vi.fn>;
        fetchV6MultiAccountBalances: ReturnType<typeof vi.fn>;
      } => {
        const fetchV2SupportedNetworks = vi.fn().mockResolvedValue({
          fullSupport: [1],
          partialSupport: [],
        });
        const fetchV6MultiAccountBalances = vi.fn().mockResolvedValue({
          accounts: [],
          unprocessedNetworks: [],
          unprocessedIncludeAssetIds: [],
        });
        const queryApiClient = {
          ...createMockQueryApiClient(),
          accounts: {
            fetchV2SupportedNetworks,
            fetchV6MultiAccountBalances,
            fetchV5MultiAccountBalances: vi.fn().mockResolvedValue({
              balances: [],
              unprocessedNetworks: [],
            }),
          },
        } as unknown as ApiPlatformClient;
        return {
          queryApiClient,
          fetchV2SupportedNetworks,
          fetchV6MultiAccountBalances,
        };
      };

      it('bypasses the Accounts API server cache when bypassServerCache is true', async () => {
        const {
          queryApiClient,
          fetchV2SupportedNetworks,
          fetchV6MultiAccountBalances,
        } = setupV6QueryApiClient();

        await withController(
          {
            queryApiClient,
            remoteFeatureFlags: { assetsAccountsApiV6: true },
          },
          async ({ controller }) => {
            await waitUntilStable(() => [
              fetchV2SupportedNetworks.mock.calls.length,
            ]);
            fetchV6MultiAccountBalances.mockClear();

            await controller.addCustomAsset(
              MOCK_ACCOUNT_ID,
              MOCK_ASSET_ID,
              undefined,
              true,
            );
          },
        );

        expect(fetchV6MultiAccountBalances).toHaveBeenCalledWith(
          expect.any(Array),
          expect.objectContaining({
            includeAssetIds: expect.arrayContaining([MOCK_ASSET_ID]),
          }),
          expect.objectContaining({ bypassServerCache: true }),
        );
      });

      it('does not bypass the Accounts API server cache when bypassServerCache is omitted', async () => {
        const {
          queryApiClient,
          fetchV2SupportedNetworks,
          fetchV6MultiAccountBalances,
        } = setupV6QueryApiClient();

        await withController(
          {
            queryApiClient,
            remoteFeatureFlags: { assetsAccountsApiV6: true },
          },
          async ({ controller }) => {
            await waitUntilStable(() => [
              fetchV2SupportedNetworks.mock.calls.length,
            ]);
            fetchV6MultiAccountBalances.mockClear();

            await controller.addCustomAsset(MOCK_ACCOUNT_ID, MOCK_ASSET_ID);
          },
        );

        expect(fetchV6MultiAccountBalances).toHaveBeenCalled();
        for (const [, , fetchOptions] of fetchV6MultiAccountBalances.mock
          .calls) {
          expect(fetchOptions).not.toHaveProperty('bypassServerCache');
        }
      });
    });

    it('does not overwrite an existing balance when re-adding a custom asset', async () => {
      await withController(
        {
          state: {
            assetsBalance: {
              [MOCK_ACCOUNT_ID]: {
                [MOCK_ASSET_ID]: { amount: '1000000' },
              },
            },
          },
        },
        async ({ controller }) => {
          await controller.addCustomAsset(MOCK_ACCOUNT_ID, MOCK_ASSET_ID);

          expect(
            controller.state.assetsBalance[MOCK_ACCOUNT_ID]?.[MOCK_ASSET_ID],
          ).toStrictEqual({ amount: '1000000' });
        },
      );
    });

    it('mirrors the added custom asset to AUS user assets', async () => {
      await withController(async ({ controller, messenger }) => {
        const { importTokens } = registerAusUserAssetsActionMocks(messenger);

        await controller.addCustomAsset(
          MOCK_ACCOUNT_ID,
          MOCK_ASSET_ID_LOWERCASE,
        );
        await waitFor(() => {
          // Single high-level import call, with the checksummed id.
          expect(importTokens).toHaveBeenCalledTimes(1);
          expect(importTokens).toHaveBeenCalledWith([MOCK_ASSET_ID]);
        });
      });
    });

    it('still adds the custom asset locally when the AUS sync rejects', async () => {
      await withController(async ({ controller, messenger }) => {
        registerAusUserAssetsActionMocks(messenger, {
          rejectWith: new Error('AUS unavailable'),
        });

        expect(
          await controller.addCustomAsset(MOCK_ACCOUNT_ID, MOCK_ASSET_ID),
        ).toBeUndefined();
        await waitUntilStable(
          () => controller.state.customAssets[MOCK_ACCOUNT_ID],
        );

        // Fire-and-forget: the local state change stands despite the AUS failure.
        expect(controller.state.customAssets[MOCK_ACCOUNT_ID]).toContain(
          MOCK_ASSET_ID,
        );
      });
    });
  });

  describe('removeCustomAsset', () => {
    it('removes a custom asset from an account', async () => {
      await withController(async ({ controller }) => {
        await controller.addCustomAsset(MOCK_ACCOUNT_ID, MOCK_ASSET_ID);
        controller.removeCustomAsset(MOCK_ACCOUNT_ID, MOCK_ASSET_ID);

        expect(controller.state.customAssets[MOCK_ACCOUNT_ID]).toBeUndefined();
      });
    });

    it('handles removing non-existent asset gracefully', async () => {
      await withController(({ controller }) => {
        // Should not throw
        controller.removeCustomAsset(MOCK_ACCOUNT_ID, MOCK_ASSET_ID);

        expect(controller.state.customAssets[MOCK_ACCOUNT_ID]).toBeUndefined();
      });
    });

    it('removes only the specified asset', async () => {
      // Use a valid checksummed address (DAI token address)
      const secondAssetId =
        'eip155:1/erc20:0x6B175474E89094C44Da98b954EedeAC495271d0F' as Caip19AssetId;

      await withController(async ({ controller }) => {
        await controller.addCustomAsset(MOCK_ACCOUNT_ID, MOCK_ASSET_ID);
        await controller.addCustomAsset(MOCK_ACCOUNT_ID, secondAssetId);
        controller.removeCustomAsset(MOCK_ACCOUNT_ID, MOCK_ASSET_ID);

        expect(controller.state.customAssets[MOCK_ACCOUNT_ID]).toHaveLength(1);
        // The stored asset should be checksummed - DAI token address
        expect(controller.state.customAssets[MOCK_ACCOUNT_ID][0]).toContain(
          '0x6B175474E89094C44Da98b954EedeAC495271d0F',
        );
      });
    });

    it('strips the removed custom asset from the AUS imported list', async () => {
      await withController(
        {
          state: {
            customAssets: { [MOCK_ACCOUNT_ID]: [MOCK_ASSET_ID] },
          },
        },
        async ({ controller, messenger }) => {
          const { getUserAssets, setUserAssets } =
            registerAusUserAssetsActionMocks(messenger, {
              blob: {
                version: 1,
                importedAssets: [MOCK_ASSET_ID, OTHER_ASSET_ID],
                hiddenAssets: [OTHER_ASSET_ID],
              },
            });

          controller.removeCustomAsset(MOCK_ACCOUNT_ID, MOCK_ASSET_ID);
          await waitFor(() => {
            // Strip-only read-modify-write: the imported list loses the id and
            // every other entry (including the hidden list) is untouched.
            expect(getUserAssets).toHaveBeenCalledTimes(1);
            expect(setUserAssets).toHaveBeenCalledTimes(1);
            expect(setUserAssets).toHaveBeenCalledWith({
              version: 1,
              importedAssets: [OTHER_ASSET_ID],
              hiddenAssets: [OTHER_ASSET_ID],
            });
          });
        },
      );
    });
  });

  describe('hideAsset', () => {
    it('marks the asset hidden in assetPreferences', async () => {
      await withController(async ({ controller }) => {
        controller.hideAsset(MOCK_ASSET_ID);

        expect(controller.state.assetPreferences[MOCK_ASSET_ID]).toStrictEqual({
          hidden: true,
        });
      });
    });

    it('mirrors the hidden asset to AUS user assets', async () => {
      await withController(async ({ controller, messenger }) => {
        const { hideTokens } = registerAusUserAssetsActionMocks(messenger);

        controller.hideAsset(MOCK_ASSET_ID_LOWERCASE);
        await waitFor(() => {
          // Single high-level hide call, with the checksummed id.
          expect(hideTokens).toHaveBeenCalledTimes(1);
          expect(hideTokens).toHaveBeenCalledWith([MOCK_ASSET_ID]);
        });
      });
    });
  });

  describe('custom asset pins', () => {
    const SOLANA_ASSET_ID =
      'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/token:EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' as Caip19AssetId;

    it('keeps an EVM custom asset when AccountsApiDataSource reports a balance for it', async () => {
      await withController(async ({ controller }) => {
        await controller.addCustomAsset(MOCK_ACCOUNT_ID, MOCK_ASSET_ID);
        expect(controller.state.customAssets[MOCK_ACCOUNT_ID]).toContain(
          MOCK_ASSET_ID,
        );

        await controller.handleAssetsUpdate(
          {
            assetsBalance: {
              [MOCK_ACCOUNT_ID]: {
                [MOCK_ASSET_ID]: { amount: '1000000' },
              },
            },
          },
          'AccountsApiDataSource',
        );

        expect(controller.state.customAssets[MOCK_ACCOUNT_ID]).toContain(
          MOCK_ASSET_ID,
        );
      });
    });

    it('keeps an EVM custom asset when AccountActivityDataSource reports a balance for it', async () => {
      await withController(async ({ controller }) => {
        await controller.addCustomAsset(MOCK_ACCOUNT_ID, MOCK_ASSET_ID);

        await controller.handleAssetsUpdate(
          {
            assetsBalance: {
              [MOCK_ACCOUNT_ID]: {
                [MOCK_ASSET_ID]: { amount: '1000000' },
              },
            },
          },
          'AccountActivityDataSource',
        );

        expect(controller.state.customAssets[MOCK_ACCOUNT_ID]).toContain(
          MOCK_ASSET_ID,
        );
      });
    });

    it('keeps an EVM custom asset when RpcDataSource reports a balance for it', async () => {
      await withController(async ({ controller }) => {
        await controller.addCustomAsset(MOCK_ACCOUNT_ID, MOCK_ASSET_ID);

        await controller.handleAssetsUpdate(
          {
            assetsBalance: {
              [MOCK_ACCOUNT_ID]: {
                [MOCK_ASSET_ID]: { amount: '1000000' },
              },
            },
          },
          'RpcDataSource',
        );

        expect(controller.state.customAssets[MOCK_ACCOUNT_ID]).toContain(
          MOCK_ASSET_ID,
        );
      });
    });

    it('keeps a non-EVM (Solana) custom asset when a balance is reported for it', async () => {
      await withController(
        {
          state: {
            customAssets: { [MOCK_ACCOUNT_ID]: [SOLANA_ASSET_ID] },
          },
        },
        async ({ controller }) => {
          await controller.handleAssetsUpdate(
            {
              assetsBalance: {
                [MOCK_ACCOUNT_ID]: {
                  [SOLANA_ASSET_ID]: { amount: '1000000' },
                },
              },
            },
            'AccountsApiDataSource',
          );

          expect(controller.state.customAssets[MOCK_ACCOUNT_ID]).toContain(
            SOLANA_ASSET_ID,
          );
        },
      );
    });

    it('does not sync to AUS when Accounts API reports a balance for a custom asset', async () => {
      await withController(
        {
          state: {
            customAssets: { [MOCK_ACCOUNT_ID]: [MOCK_ASSET_ID] },
          },
        },
        async ({ controller, messenger }) => {
          const ausMocks = registerAusUserAssetsActionMocks(messenger);

          await controller.handleAssetsUpdate(
            {
              assetsBalance: {
                [MOCK_ACCOUNT_ID]: {
                  [MOCK_ASSET_ID]: { amount: '1000000' },
                },
              },
            },
            'AccountsApiDataSource',
          );

          expect(controller.state.customAssets[MOCK_ACCOUNT_ID]).toContain(
            MOCK_ASSET_ID,
          );
          await waitUntilStable(() => [
            ausMocks.importTokens.mock.calls.length,
            ausMocks.hideTokens.mock.calls.length,
            ausMocks.getUserAssets.mock.calls.length,
            ausMocks.setUserAssets.mock.calls.length,
          ]);

          // A balance report is not a user import or hide, so it must not
          // write the AUS user-assets blob.
          expect(ausMocks.importTokens).not.toHaveBeenCalled();
          expect(ausMocks.hideTokens).not.toHaveBeenCalled();
          expect(ausMocks.getUserAssets).not.toHaveBeenCalled();
          expect(ausMocks.setUserAssets).not.toHaveBeenCalled();
        },
      );
    });
  });

  describe('getCustomAssets', () => {
    it('returns empty array for account with no custom assets', async () => {
      await withController(({ controller }) => {
        const customAssets = controller.getCustomAssets(MOCK_ACCOUNT_ID);

        expect(customAssets).toStrictEqual([]);
      });
    });

    it('returns custom assets for an account', async () => {
      await withController(async ({ controller }) => {
        await controller.addCustomAsset(MOCK_ACCOUNT_ID, MOCK_ASSET_ID);

        const customAssets = controller.getCustomAssets(MOCK_ACCOUNT_ID);

        expect(customAssets).toStrictEqual([MOCK_ASSET_ID]);
      });
    });

    it('returns custom assets for specific account only', async () => {
      const secondAccountId = 'mock-account-id-2' as AccountId;

      await withController(async ({ controller }) => {
        await controller.addCustomAsset(MOCK_ACCOUNT_ID, MOCK_ASSET_ID);

        const customAssetsFirstAccount =
          controller.getCustomAssets(MOCK_ACCOUNT_ID);
        const customAssetsSecondAccount =
          controller.getCustomAssets(secondAccountId);

        expect(customAssetsFirstAccount).toStrictEqual([MOCK_ASSET_ID]);
        expect(customAssetsSecondAccount).toStrictEqual([]);
      });
    });
  });

  describe('unhideAsset', () => {
    it('force-fetches the unhidden token as an includeAssetId on v6', async () => {
      const fetchV2SupportedNetworks = vi.fn().mockResolvedValue({
        fullSupport: [1],
        partialSupport: [],
      });
      const fetchV6MultiAccountBalances = vi.fn().mockResolvedValue({
        accounts: [],
        unprocessedNetworks: [],
        unprocessedIncludeAssetIds: [],
      });
      const queryApiClient = {
        ...createMockQueryApiClient(),
        accounts: {
          fetchV2SupportedNetworks,
          fetchV6MultiAccountBalances,
          fetchV5MultiAccountBalances: vi.fn().mockResolvedValue({
            balances: [],
            unprocessedNetworks: [],
          }),
        },
      } as unknown as ApiPlatformClient;

      await withController(
        {
          queryApiClient,
          remoteFeatureFlags: { assetsAccountsApiV6: true },
          state: {
            customAssets: {
              [MOCK_ACCOUNT_ID]: [MOCK_ASSET_ID],
            },
            assetPreferences: {
              [MOCK_ASSET_ID]: { hidden: true },
            },
          },
        },
        async ({ controller }) => {
          await waitUntilStable(() => [
            fetchV2SupportedNetworks.mock.calls.length,
          ]);
          fetchV6MultiAccountBalances.mockClear();

          await controller.unhideAsset(MOCK_ASSET_ID);

          expect(
            controller.state.assetPreferences[MOCK_ASSET_ID]?.hidden,
          ).toBeUndefined();
          expect(fetchV6MultiAccountBalances).toHaveBeenCalled();
          for (const [, params] of fetchV6MultiAccountBalances.mock.calls) {
            expect(params?.includeAssetIds ?? []).toContain(MOCK_ASSET_ID);
            expect(params?.excludeAssetIds ?? []).not.toContain(MOCK_ASSET_ID);
          }
        },
      );
    });

    it('removes the hidden flag from assetPreferences', async () => {
      await withController(
        {
          state: {
            assetPreferences: { [MOCK_ASSET_ID]: { hidden: true } },
          },
        },
        async ({ controller }) => {
          await controller.unhideAsset(MOCK_ASSET_ID);

          expect(
            controller.state.assetPreferences[MOCK_ASSET_ID],
          ).toBeUndefined();
        },
      );
    });

    it('strips the unhidden asset from the AUS hidden list', async () => {
      await withController(
        {
          state: {
            assetPreferences: { [MOCK_ASSET_ID]: { hidden: true } },
          },
        },
        async ({ controller, messenger }) => {
          const { getUserAssets, setUserAssets } =
            registerAusUserAssetsActionMocks(messenger, {
              blob: {
                version: 1,
                importedAssets: [OTHER_ASSET_ID],
                hiddenAssets: [MOCK_ASSET_ID, OTHER_ASSET_ID],
              },
            });

          await controller.unhideAsset(MOCK_ASSET_ID);
          await waitFor(() => {
            // Strip-only: the hidden list loses the id; the imported list is
            // untouched (unhiding does not re-import the asset).
            expect(getUserAssets).toHaveBeenCalledTimes(1);
            expect(setUserAssets).toHaveBeenCalledTimes(1);
            expect(setUserAssets).toHaveBeenCalledWith({
              version: 1,
              importedAssets: [OTHER_ASSET_ID],
              hiddenAssets: [OTHER_ASSET_ID],
            });
          });
        },
      );
    });
  });

  describe('getAssetMetadata', () => {
    it('returns metadata for existing asset', async () => {
      const initialState: Partial<AssetsControllerState> = {
        assetsInfo: {
          [MOCK_ASSET_ID]: {
            type: 'erc20',
            symbol: 'USDC',
            name: 'USD Coin',
            decimals: 6,
          },
        },
      };

      await withController({ state: initialState }, ({ controller }) => {
        const metadata = controller.getAssetMetadata(MOCK_ASSET_ID);

        expect(metadata).toStrictEqual({
          type: 'erc20',
          symbol: 'USDC',
          name: 'USD Coin',
          decimals: 6,
        });
      });
    });

    it('returns undefined for non-existent asset', async () => {
      await withController(({ controller }) => {
        const metadata = controller.getAssetMetadata(MOCK_ASSET_ID);

        expect(metadata).toBeUndefined();
      });
    });
  });

  describe('getAccountAssetByID', () => {
    const metadata = {
      type: 'erc20' as const,
      symbol: 'USDC',
      name: 'USD Coin',
      decimals: 6,
    };

    it('returns the combined asset with computed fiatValue', async () => {
      const initialState: Partial<AssetsControllerState> = {
        assetsInfo: { [MOCK_ASSET_ID]: metadata },
        assetsBalance: {
          [MOCK_ACCOUNT_ID]: { [MOCK_ASSET_ID]: { amount: '100' } },
        },
        assetsPrice: { [MOCK_ASSET_ID]: fungiblePrice(2, 123) },
      };

      await withController({ state: initialState }, ({ controller }) => {
        const asset = controller.getAccountAssetByID(
          MOCK_ACCOUNT_ID,
          MOCK_ASSET_ID,
        );

        expect(asset).toStrictEqual({
          id: MOCK_ASSET_ID,
          chainId: 'eip155:1',
          balance: { amount: '100' },
          metadata,
          price: fungiblePrice(2, 123),
          fiatValue: 200,
        });
      });
    });

    it('normalizes a lowercase EVM asset ID before lookup', async () => {
      const initialState: Partial<AssetsControllerState> = {
        assetsInfo: { [MOCK_ASSET_ID]: metadata },
        assetsBalance: {
          [MOCK_ACCOUNT_ID]: { [MOCK_ASSET_ID]: { amount: '1' } },
        },
        assetsPrice: { [MOCK_ASSET_ID]: fungiblePrice(1, 1) },
      };

      await withController({ state: initialState }, ({ controller }) => {
        const asset = controller.getAccountAssetByID(
          MOCK_ACCOUNT_ID,
          MOCK_ASSET_ID_LOWERCASE,
        );

        expect(asset?.id).toBe(MOCK_ASSET_ID);
      });
    });

    it('returns undefined when the balance is missing', async () => {
      const initialState: Partial<AssetsControllerState> = {
        assetsInfo: { [MOCK_ASSET_ID]: metadata },
      };

      await withController({ state: initialState }, ({ controller }) => {
        expect(
          controller.getAccountAssetByID(MOCK_ACCOUNT_ID, MOCK_ASSET_ID),
        ).toBeUndefined();
      });
    });

    it('returns undefined when the metadata is missing', async () => {
      const initialState: Partial<AssetsControllerState> = {
        assetsBalance: {
          [MOCK_ACCOUNT_ID]: { [MOCK_ASSET_ID]: { amount: '100' } },
        },
      };

      await withController({ state: initialState }, ({ controller }) => {
        expect(
          controller.getAccountAssetByID(MOCK_ACCOUNT_ID, MOCK_ASSET_ID),
        ).toBeUndefined();
      });
    });

    it('falls back to a zero price and fiatValue when the price is missing', async () => {
      const initialState: Partial<AssetsControllerState> = {
        assetsInfo: { [MOCK_ASSET_ID]: metadata },
        assetsBalance: {
          [MOCK_ACCOUNT_ID]: { [MOCK_ASSET_ID]: { amount: '100' } },
        },
      };

      await withController({ state: initialState }, ({ controller }) => {
        const asset = controller.getAccountAssetByID(
          MOCK_ACCOUNT_ID,
          MOCK_ASSET_ID,
        );

        expect(asset?.price).toStrictEqual(fungiblePrice(0, 0));
        expect(asset?.fiatValue).toBe(0);
      });
    });

    it('returns undefined for a hidden asset', async () => {
      const initialState: Partial<AssetsControllerState> = {
        assetsInfo: { [MOCK_ASSET_ID]: metadata },
        assetsBalance: {
          [MOCK_ACCOUNT_ID]: { [MOCK_ASSET_ID]: { amount: '100' } },
        },
        assetPreferences: { [MOCK_ASSET_ID]: { hidden: true } },
      };

      await withController({ state: initialState }, ({ controller }) => {
        expect(
          controller.getAccountAssetByID(MOCK_ACCOUNT_ID, MOCK_ASSET_ID),
        ).toBeUndefined();
      });
    });

    it('throws when accountId is empty', async () => {
      await withController(({ controller }) => {
        expect(() => controller.getAccountAssetByID('', MOCK_ASSET_ID)).toThrow(
          'accountId must be a non-empty string',
        );
      });
    });

    it('throws when assetId is not a valid CAIP-19 asset ID', async () => {
      await withController(({ controller }) => {
        expect(() =>
          controller.getAccountAssetByID(
            MOCK_ACCOUNT_ID,
            'not-a-caip-19' as Caip19AssetId,
          ),
        ).toThrow('invalid CAIP-19 assetId');
      });
    });

    it('is exposed as the AssetsController:getAccountAssetByID messenger action', async () => {
      const initialState: Partial<AssetsControllerState> = {
        assetsInfo: { [MOCK_ASSET_ID]: metadata },
        assetsBalance: {
          [MOCK_ACCOUNT_ID]: { [MOCK_ASSET_ID]: { amount: '100' } },
        },
        assetsPrice: { [MOCK_ASSET_ID]: fungiblePrice(2, 123) },
      };

      await withController({ state: initialState }, ({ messenger }) => {
        const asset = messenger.call(
          'AssetsController:getAccountAssetByID',
          MOCK_ACCOUNT_ID,
          MOCK_ASSET_ID,
        );

        expect(asset?.fiatValue).toBe(200);
      });
    });
  });

  describe('getAccountAssetsByIDs', () => {
    const metadata = {
      type: 'erc20' as const,
      symbol: 'USDC',
      name: 'USD Coin',
      decimals: 6,
    };
    const nativeMetadata = {
      type: 'native' as const,
      symbol: 'ETH',
      name: 'Ether',
      decimals: 18,
    };

    it('returns the combined assets keyed by asset ID', async () => {
      const initialState: Partial<AssetsControllerState> = {
        assetsInfo: {
          [MOCK_ASSET_ID]: metadata,
          [MOCK_NATIVE_ASSET_ID]: nativeMetadata,
        },
        assetsBalance: {
          [MOCK_ACCOUNT_ID]: {
            [MOCK_ASSET_ID]: { amount: '100' },
            [MOCK_NATIVE_ASSET_ID]: { amount: '2' },
          },
        },
        assetsPrice: {
          [MOCK_ASSET_ID]: fungiblePrice(2, 123),
          [MOCK_NATIVE_ASSET_ID]: fungiblePrice(3000, 123),
        },
      };

      await withController({ state: initialState }, ({ controller }) => {
        const assets = controller.getAccountAssetsByIDs(MOCK_ACCOUNT_ID, [
          MOCK_ASSET_ID,
          MOCK_NATIVE_ASSET_ID,
        ]);

        expect(Object.keys(assets)).toStrictEqual([
          MOCK_ASSET_ID,
          MOCK_NATIVE_ASSET_ID,
        ]);
        expect(assets[MOCK_ASSET_ID]).toStrictEqual({
          id: MOCK_ASSET_ID,
          chainId: 'eip155:1',
          balance: { amount: '100' },
          metadata,
          price: fungiblePrice(2, 123),
          fiatValue: 200,
        });
        expect(assets[MOCK_NATIVE_ASSET_ID]?.fiatValue).toBe(6000);
      });
    });

    it('omits assets that cannot be composed from state', async () => {
      const initialState: Partial<AssetsControllerState> = {
        assetsInfo: { [MOCK_ASSET_ID]: metadata },
        assetsBalance: {
          [MOCK_ACCOUNT_ID]: { [MOCK_ASSET_ID]: { amount: '100' } },
        },
      };

      await withController({ state: initialState }, ({ controller }) => {
        const assets = controller.getAccountAssetsByIDs(MOCK_ACCOUNT_ID, [
          MOCK_ASSET_ID,
          MOCK_NATIVE_ASSET_ID,
        ]);

        expect(Object.keys(assets)).toStrictEqual([MOCK_ASSET_ID]);
      });
    });

    it('normalizes lowercase EVM asset IDs before lookup', async () => {
      const initialState: Partial<AssetsControllerState> = {
        assetsInfo: { [MOCK_ASSET_ID]: metadata },
        assetsBalance: {
          [MOCK_ACCOUNT_ID]: { [MOCK_ASSET_ID]: { amount: '1' } },
        },
      };

      await withController({ state: initialState }, ({ controller }) => {
        const assets = controller.getAccountAssetsByIDs(MOCK_ACCOUNT_ID, [
          MOCK_ASSET_ID_LOWERCASE,
        ]);

        expect(Object.keys(assets)).toStrictEqual([MOCK_ASSET_ID]);
        expect(assets[MOCK_ASSET_ID]?.id).toBe(MOCK_ASSET_ID);
      });
    });

    it('returns an empty record when no asset IDs are provided', async () => {
      await withController(({ controller }) => {
        const assets = controller.getAccountAssetsByIDs(MOCK_ACCOUNT_ID, []);

        expect(Object.keys(assets)).toStrictEqual([]);
      });
    });

    it('throws when accountId is empty', async () => {
      await withController(({ controller }) => {
        expect(() =>
          controller.getAccountAssetsByIDs('', [MOCK_ASSET_ID]),
        ).toThrow('accountId must be a non-empty string');
      });
    });

    it('throws when any assetId is not a valid CAIP-19 asset ID', async () => {
      await withController(({ controller }) => {
        expect(() =>
          controller.getAccountAssetsByIDs(MOCK_ACCOUNT_ID, [
            MOCK_ASSET_ID,
            'not-a-caip-19' as Caip19AssetId,
          ]),
        ).toThrow('invalid CAIP-19 assetId');
      });
    });

    it('is exposed as the AssetsController:getAccountAssetsByIDs messenger action', async () => {
      const initialState: Partial<AssetsControllerState> = {
        assetsInfo: { [MOCK_ASSET_ID]: metadata },
        assetsBalance: {
          [MOCK_ACCOUNT_ID]: { [MOCK_ASSET_ID]: { amount: '100' } },
        },
        assetsPrice: { [MOCK_ASSET_ID]: fungiblePrice(2, 123) },
      };

      await withController({ state: initialState }, ({ messenger }) => {
        const assets = messenger.call(
          'AssetsController:getAccountAssetsByIDs',
          MOCK_ACCOUNT_ID,
          [MOCK_ASSET_ID],
        );

        expect(assets[MOCK_ASSET_ID]?.fiatValue).toBe(200);
      });
    });
  });

  describe('getAccountAssetsByScope', () => {
    const metadata = {
      type: 'erc20' as const,
      symbol: 'USDC',
      name: 'USD Coin',
      decimals: 6,
    };
    const polygonNativeAssetId = 'eip155:137/slip44:966' as Caip19AssetId;
    const polygonNativeMetadata = {
      type: 'native' as const,
      symbol: 'POL',
      name: 'Polygon',
      decimals: 18,
    };

    it('returns only the assets on the given scope', async () => {
      const initialState: Partial<AssetsControllerState> = {
        assetsInfo: {
          [MOCK_ASSET_ID]: metadata,
          [polygonNativeAssetId]: polygonNativeMetadata,
        },
        assetsBalance: {
          [MOCK_ACCOUNT_ID]: {
            [MOCK_ASSET_ID]: { amount: '100' },
            [polygonNativeAssetId]: { amount: '5' },
          },
        },
        assetsPrice: {
          [MOCK_ASSET_ID]: fungiblePrice(2, 123),
          [polygonNativeAssetId]: fungiblePrice(0.5, 123),
        },
      };

      await withController({ state: initialState }, ({ controller }) => {
        const assets = controller.getAccountAssetsByScope(
          MOCK_ACCOUNT_ID,
          'eip155:1',
        );

        expect(Object.keys(assets)).toStrictEqual([MOCK_ASSET_ID]);
        expect(assets[MOCK_ASSET_ID]).toStrictEqual({
          id: MOCK_ASSET_ID,
          chainId: 'eip155:1',
          balance: { amount: '100' },
          metadata,
          price: fungiblePrice(2, 123),
          fiatValue: 200,
        });
      });
    });

    it('returns an empty record when the account has no assets on the scope', async () => {
      const initialState: Partial<AssetsControllerState> = {
        assetsInfo: { [MOCK_ASSET_ID]: metadata },
        assetsBalance: {
          [MOCK_ACCOUNT_ID]: { [MOCK_ASSET_ID]: { amount: '100' } },
        },
      };

      await withController({ state: initialState }, ({ controller }) => {
        const assets = controller.getAccountAssetsByScope(
          MOCK_ACCOUNT_ID,
          'eip155:137',
        );

        expect(Object.keys(assets)).toStrictEqual([]);
      });
    });

    it('excludes hidden assets', async () => {
      const initialState: Partial<AssetsControllerState> = {
        assetsInfo: { [MOCK_ASSET_ID]: metadata },
        assetsBalance: {
          [MOCK_ACCOUNT_ID]: { [MOCK_ASSET_ID]: { amount: '100' } },
        },
        assetPreferences: { [MOCK_ASSET_ID]: { hidden: true } },
      };

      await withController({ state: initialState }, ({ controller }) => {
        const assets = controller.getAccountAssetsByScope(
          MOCK_ACCOUNT_ID,
          'eip155:1',
        );

        expect(Object.keys(assets)).toStrictEqual([]);
      });
    });

    it('throws when accountId is empty', async () => {
      await withController(({ controller }) => {
        expect(() =>
          controller.getAccountAssetsByScope('', 'eip155:1'),
        ).toThrow('accountId must be a non-empty string');
      });
    });

    it('throws when scope is not a valid CAIP-2 chain ID', async () => {
      await withController(({ controller }) => {
        expect(() =>
          controller.getAccountAssetsByScope(
            MOCK_ACCOUNT_ID,
            'not-a-caip-2' as ChainId,
          ),
        ).toThrow('invalid CAIP-2 scope');
      });
    });

    it('is exposed as the AssetsController:getAccountAssetsByScope messenger action', async () => {
      const initialState: Partial<AssetsControllerState> = {
        assetsInfo: { [MOCK_ASSET_ID]: metadata },
        assetsBalance: {
          [MOCK_ACCOUNT_ID]: { [MOCK_ASSET_ID]: { amount: '100' } },
        },
        assetsPrice: { [MOCK_ASSET_ID]: fungiblePrice(2, 123) },
      };

      await withController({ state: initialState }, ({ messenger }) => {
        const assets = messenger.call(
          'AssetsController:getAccountAssetsByScope',
          MOCK_ACCOUNT_ID,
          'eip155:1',
        );

        expect(assets[MOCK_ASSET_ID]?.fiatValue).toBe(200);
      });
    });
  });

  describe('getAssets', () => {
    it('returns empty object when no balances exist', async () => {
      await withController(async ({ controller }) => {
        const accounts = [createMockInternalAccount()];
        const assets = await controller.getAssets(accounts);

        // `#getAssetsFromState` returns null-prototype objects (prototype-pollution
        // hardening), so assert emptiness via keys to avoid a prototype mismatch.
        expect(Object.keys(assets[MOCK_ACCOUNT_ID])).toStrictEqual([]);
      });
    });

    it('runs fetch pipeline with forceUpdate option', async () => {
      await withController(async ({ controller }) => {
        const accounts = [createMockInternalAccount()];
        const assets = await controller.getAssets(accounts, {
          forceUpdate: true,
        });

        expect(assets).toBeDefined();
        // When queryApiClient is not provided, no data sources run; result is from state
      });
    });

    it('does not fail forceUpdate when parent trace rejects after work completes', async () => {
      const traceMock = vi
        .fn()
        .mockImplementation(
          async (
            _request: TraceRequest,
            fn?: (context?: unknown) => unknown,
          ) => {
            if (fn) {
              await fn({ id: 'parent' });
              // Simulate Sentry/adapter failure after the span callback finishes.
              throw new Error('telemetry failed');
            }
            return;
          },
        );
      const trace = traceMock as unknown as TraceCallback;

      await withController(
        { controllerOptions: { trace } },
        async ({ controller }) => {
          expect(
            await controller.getAssets([createMockInternalAccount()], {
              forceUpdate: true,
            }),
          ).toBeDefined();
        },
      );
    });

    it('still runs forceUpdate when parent trace rejects before invoking work', async () => {
      const traceMock = vi
        .fn()
        .mockRejectedValue(new Error('telemetry failed'));
      const trace = traceMock as unknown as TraceCallback;

      await withController(
        { controllerOptions: { trace } },
        async ({ controller }) => {
          expect(
            await controller.getAssets([createMockInternalAccount()], {
              forceUpdate: true,
            }),
          ).toBeDefined();
        },
      );
    });

    it('routes balance fetches to the Accounts API v6 endpoint', async () => {
      const fetchV6MultiAccountBalances = vi.fn().mockResolvedValue({
        accounts: [],
        unprocessedNetworks: [],
        unprocessedIncludeAssetIds: [],
      });
      const fetchV5MultiAccountBalances = vi.fn().mockResolvedValue({
        balances: [],
        unprocessedNetworks: [],
      });

      const fetchV2SupportedNetworks = vi.fn().mockResolvedValue({
        fullSupport: [1],
        partialSupport: [],
      });
      const queryApiClient = {
        ...createMockQueryApiClient(),
        accounts: {
          fetchV2SupportedNetworks,
          fetchV6MultiAccountBalances,
          fetchV5MultiAccountBalances,
        },
      } as unknown as ApiPlatformClient;

      await withController(
        {
          queryApiClient,
        },
        async ({ controller }) => {
          await waitUntilStable(() => [
            fetchV2SupportedNetworks.mock.calls.length,
          ]);

          await controller.getAssets([createMockInternalAccount()], {
            chainIds: ['eip155:1'],
            forceUpdate: true,
          });

          expect(fetchV6MultiAccountBalances).toHaveBeenCalled();
          expect(fetchV5MultiAccountBalances).not.toHaveBeenCalled();
        },
      );
    });

    it('forwards user-pinned custom assets to the Accounts API v6 endpoint as includeAssetIds', async () => {
      const fetchV6MultiAccountBalances = vi.fn().mockResolvedValue({
        accounts: [],
        unprocessedNetworks: [],
        unprocessedIncludeAssetIds: [],
      });
      const fetchV2SupportedNetworks = vi.fn().mockResolvedValue({
        fullSupport: [1],
        partialSupport: [],
      });

      const queryApiClient = {
        ...createMockQueryApiClient(),
        accounts: {
          fetchV2SupportedNetworks,
          fetchV6MultiAccountBalances,
          fetchV5MultiAccountBalances: vi.fn().mockResolvedValue({
            balances: [],
            unprocessedNetworks: [],
          }),
        },
      } as unknown as ApiPlatformClient;

      const customToken =
        'eip155:1/erc20:0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48' as Caip19AssetId;

      await withController(
        {
          queryApiClient,
          remoteFeatureFlags: { assetsAccountsApiV6: true },
        },
        async ({ controller }) => {
          await waitUntilStable(() => [
            fetchV2SupportedNetworks.mock.calls.length,
          ]);

          await controller.addCustomAsset(MOCK_ACCOUNT_ID, customToken);

          await controller.getAssets([createMockInternalAccount()], {
            chainIds: ['eip155:1'],
            forceUpdate: true,
          });

          expect(fetchV6MultiAccountBalances).toHaveBeenCalledWith(
            expect.any(Array),
            expect.objectContaining({
              includeAssetIds: expect.arrayContaining([customToken]),
            }),
            expect.anything(),
          );
        },
      );
    });

    it('stops forwarding a pinned custom asset as includeAssetIds once it is hidden', async () => {
      const fetchV6MultiAccountBalances = vi.fn().mockResolvedValue({
        accounts: [],
        unprocessedNetworks: [],
        unprocessedIncludeAssetIds: [],
      });
      const fetchV2SupportedNetworks = vi.fn().mockResolvedValue({
        fullSupport: [1],
        partialSupport: [],
      });

      const queryApiClient = {
        ...createMockQueryApiClient(),
        accounts: {
          fetchV2SupportedNetworks,
          fetchV6MultiAccountBalances,
          fetchV5MultiAccountBalances: vi.fn().mockResolvedValue({
            balances: [],
            unprocessedNetworks: [],
          }),
        },
      } as unknown as ApiPlatformClient;

      const customToken =
        'eip155:1/erc20:0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48' as Caip19AssetId;

      await withController(
        {
          queryApiClient,
          remoteFeatureFlags: { assetsAccountsApiV6: true },
        },
        async ({ controller }) => {
          await waitUntilStable(() => [
            fetchV2SupportedNetworks.mock.calls.length,
          ]);

          await controller.addCustomAsset(MOCK_ACCOUNT_ID, customToken);
          controller.hideAsset(customToken);

          // The pin is preserved so the import is remembered.
          expect(controller.getCustomAssets(MOCK_ACCOUNT_ID)).toContain(
            customToken,
          );

          fetchV6MultiAccountBalances.mockClear();
          await controller.getAssets([createMockInternalAccount()], {
            chainIds: ['eip155:1'],
            forceUpdate: true,
          });

          expect(fetchV6MultiAccountBalances).toHaveBeenCalledWith(
            expect.any(Array),
            expect.objectContaining({
              excludeAssetIds: expect.arrayContaining([customToken]),
            }),
            expect.anything(),
          );
          for (const [, params] of fetchV6MultiAccountBalances.mock.calls) {
            expect(params?.includeAssetIds ?? []).not.toContain(customToken);
          }
        },
      );
    });

    it('includes only pins on the requested chains as includeAssetIds', async () => {
      const mainnetToken =
        'eip155:1/erc20:0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48' as Caip19AssetId;
      const polygonToken =
        'eip155:137/erc20:0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174' as Caip19AssetId;

      const fetchV6MultiAccountBalances = vi.fn().mockResolvedValue({
        accounts: [],
        unprocessedNetworks: [],
        unprocessedIncludeAssetIds: [],
      });
      const fetchV2SupportedNetworks = vi.fn().mockResolvedValue({
        fullSupport: [1, 137],
        partialSupport: [],
      });
      const queryApiClient = {
        ...createMockQueryApiClient(),
        accounts: {
          fetchV2SupportedNetworks,
          fetchV6MultiAccountBalances,
          fetchV5MultiAccountBalances: vi.fn().mockResolvedValue({
            balances: [],
            unprocessedNetworks: [],
          }),
        },
      } as unknown as ApiPlatformClient;

      await withController(
        {
          queryApiClient,
          remoteFeatureFlags: { assetsAccountsApiV6: true },
        },
        async ({ controller }) => {
          await waitUntilStable(() => [
            fetchV2SupportedNetworks.mock.calls.length,
          ]);

          await controller.addCustomAsset(MOCK_ACCOUNT_ID, mainnetToken);
          await controller.addCustomAsset(MOCK_ACCOUNT_ID, polygonToken);

          fetchV6MultiAccountBalances.mockClear();
          await controller.getAssets([createMockInternalAccount()], {
            chainIds: ['eip155:1'],
            forceUpdate: true,
          });
        },
      );

      expect(fetchV6MultiAccountBalances).toHaveBeenCalled();
      for (const [, params] of fetchV6MultiAccountBalances.mock.calls) {
        expect(params?.includeAssetIds ?? []).toContain(mainnetToken);
        expect(params?.includeAssetIds ?? []).not.toContain(polygonToken);
      }
    });

    it('forwards user-hidden assets to the Accounts API v6 endpoint as excludeAssetIds', async () => {
      const fetchV6MultiAccountBalances = vi.fn().mockResolvedValue({
        accounts: [],
        unprocessedNetworks: [],
        unprocessedIncludeAssetIds: [],
      });
      const fetchV2SupportedNetworks = vi.fn().mockResolvedValue({
        fullSupport: [1],
        partialSupport: [],
      });

      const queryApiClient = {
        ...createMockQueryApiClient(),
        accounts: {
          fetchV2SupportedNetworks,
          fetchV6MultiAccountBalances,
          fetchV5MultiAccountBalances: vi.fn().mockResolvedValue({
            balances: [],
            unprocessedNetworks: [],
          }),
        },
      } as unknown as ApiPlatformClient;

      const hiddenToken =
        'eip155:1/erc20:0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48' as Caip19AssetId;

      await withController(
        {
          queryApiClient,
          remoteFeatureFlags: { assetsAccountsApiV6: true },
        },
        async ({ controller }) => {
          await waitUntilStable(() => [
            fetchV2SupportedNetworks.mock.calls.length,
          ]);

          controller.hideAsset(hiddenToken);

          await controller.getAssets([createMockInternalAccount()], {
            chainIds: ['eip155:1'],
            forceUpdate: true,
          });

          expect(fetchV6MultiAccountBalances).toHaveBeenCalledWith(
            expect.any(Array),
            expect.objectContaining({
              excludeAssetIds: expect.arrayContaining([hiddenToken]),
            }),
            expect.anything(),
          );
        },
      );
    });

    it('forwards bypassServerCache on Accounts API v6 force updates', async () => {
      const fetchV6MultiAccountBalances = vi.fn().mockResolvedValue({
        accounts: [],
        unprocessedNetworks: [],
        unprocessedIncludeAssetIds: [],
      });
      const fetchV2SupportedNetworks = vi.fn().mockResolvedValue({
        fullSupport: [1],
        partialSupport: [],
      });

      const queryApiClient = {
        ...createMockQueryApiClient(),
        accounts: {
          fetchV2SupportedNetworks,
          fetchV6MultiAccountBalances,
          fetchV5MultiAccountBalances: vi.fn().mockResolvedValue({
            balances: [],
            unprocessedNetworks: [],
          }),
        },
      } as unknown as ApiPlatformClient;

      await withController(
        {
          queryApiClient,
          remoteFeatureFlags: { assetsAccountsApiV6: true },
        },
        async ({ controller }) => {
          await waitUntilStable(() => [
            fetchV2SupportedNetworks.mock.calls.length,
          ]);

          await controller.getAssets([createMockInternalAccount()], {
            chainIds: ['eip155:1'],
            forceUpdate: true,
            bypassServerCache: true,
          });

          expect(fetchV6MultiAccountBalances).toHaveBeenCalledWith(
            expect.any(Array),
            expect.objectContaining({
              includeAssetIds: expect.arrayContaining([
                MOCK_DEFAULT_TRACKED_ASSET_ID,
              ]),
            }),
            expect.objectContaining({ bypassServerCache: true }),
          );
        },
      );
    });

    describe('pipeline splitting', () => {
      it('returns from getAssets before background pipelines complete', async () => {
        // Spy on handleAssetsUpdate to count how many times state is written.
        // Fast pipeline commits once; background pipelines each commit once more.
        await withController(async ({ controller }) => {
          const updateSpy = vi.spyOn(controller, 'handleAssetsUpdate');

          await controller.getAssets([createMockInternalAccount()], {
            forceUpdate: true,
          });

          // getAssets has returned — fast pipeline committed to state.
          // Background pipelines are still in flight (fire-and-forget).
          expect(updateSpy).not.toHaveBeenCalled(); // internal #updateState, not handleAssetsUpdate

          await waitFor(() =>
            expect(
              controller.state.assetsBackgroundLoadingStatus?.[MOCK_ACCOUNT_ID],
            ).toBe('loaded'),
          );

          updateSpy.mockRestore();
        });
      });

      it('getAssets resolves without error in basic functionality mode', async () => {
        await withController(async ({ controller }) => {
          const assets = await controller.getAssets(
            [createMockInternalAccount()],
            { forceUpdate: true },
          );
          expect(assets).toBeDefined();
        });
      });

      it('background pipelines merge state without overwriting fast-pipeline results', async () => {
        const initialState: Partial<AssetsControllerState> = {
          assetsBalance: {
            [MOCK_ACCOUNT_ID]: {
              [MOCK_NATIVE_ASSET_ID]: { amount: '1' },
            },
          },
        };

        await withController(
          { state: initialState },
          async ({ controller }) => {
            await controller.getAssets([createMockInternalAccount()], {
              forceUpdate: true,
            });

            await waitFor(() =>
              expect(
                controller.state.assetsBackgroundLoadingStatus?.[
                  MOCK_ACCOUNT_ID
                ],
              ).toBe('loaded'),
            );

            // Background pipelines overlay balances without wiping fast-pipeline results.
            expect(
              controller.state.assetsBalance[MOCK_ACCOUNT_ID]?.[
                MOCK_NATIVE_ASSET_ID
              ],
            ).toBeDefined();
          },
        );
      });

      it('getAssets resolves without error when isBasicFunctionality is false', async () => {
        await withController(
          { isBasicFunctionality: () => false },
          async ({ controller }) => {
            const assets = await controller.getAssets(
              [createMockInternalAccount()],
              { forceUpdate: true },
            );
            expect(assets).toBeDefined();
          },
        );
      });

      it('falls back to RPC on the force-update fast path for unprocessed include asset ids', async () => {
        const customToken =
          'eip155:1/erc20:0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48' as Caip19AssetId;

        const fetchV6MultiAccountBalances = vi.fn().mockResolvedValue({
          balances: [],
          unprocessedNetworks: [],
          unprocessedIncludeAssetIds: [customToken],
        });

        const queryApiClient = {
          ...createMockQueryApiClient(),
          accounts: {
            fetchV2SupportedNetworks: vi.fn().mockResolvedValue({
              fullSupport: [1],
              partialSupport: [],
            }),
            fetchV6MultiAccountBalances,
            fetchV5MultiAccountBalances: vi.fn().mockResolvedValue({
              balances: [],
              unprocessedNetworks: [],
            }),
          },
        } as unknown as ApiPlatformClient;

        const rpcRequests: {
          chainIds: ChainId[];
          customAssets: Caip19AssetId[] | undefined;
        }[] = [];
        const rpcMiddleware: MockedFunction<Middleware> = vi.fn(
          async (ctx, next) => {
            rpcRequests.push({
              chainIds: ctx.request.chainIds,
              customAssets: ctx.request.customAssets,
            });
            return next(ctx);
          },
        );
        const rpcMiddlewareGetter = vi
          .spyOn(
            RpcDataSource.prototype,
            // @ts-expect-error -- Vitest supports `get` for accessor spies; `Spyable` typings omit prototype getters.
            'assetsMiddleware',
            'get',
          )
          .mockReturnValue(rpcMiddleware as never) as unknown as MockInstance;

        await withController(
          {
            queryApiClient,
            remoteFeatureFlags: { assetsAccountsApiV6: true },
          },
          async ({ controller }) => {
            await controller.addCustomAsset(MOCK_ACCOUNT_ID, customToken);

            rpcMiddleware.mockClear();
            await controller.getAssets([createMockInternalAccount()], {
              chainIds: ['eip155:1'],
              forceUpdate: true,
            });
          },
        );

        // RpcFallbackMiddleware retries the pin's chain; RPC reads native,
        // balances, and pins from state rather than a scoped customAssets list.
        expect(rpcMiddleware).toHaveBeenCalled();
        expect(
          rpcRequests.some(({ chainIds }) => chainIds.includes('eip155:1')),
        ).toBe(true);
        expect(
          rpcRequests.every(({ customAssets }) => customAssets === undefined),
        ).toBe(true);

        rpcMiddlewareGetter.mockRestore();
      });

      it('does not run token or price middleware in getAssets pipelines when isBasicFunctionality is false', async () => {
        const tokenMiddlewareGetter = vi.spyOn(
          TokenDataSource.prototype,
          // @ts-expect-error -- Vitest supports `get` for accessor spies; `Spyable` typings omit prototype getters.
          'assetsMiddleware',
          'get',
        ) as unknown as MockInstance;
        const priceMiddlewareGetter = vi.spyOn(
          PriceDataSource.prototype,
          // @ts-expect-error -- Vitest supports `get` for accessor spies; `Spyable` typings omit prototype getters.
          'assetsMiddleware',
          'get',
        ) as unknown as MockInstance;

        await withController(
          { isBasicFunctionality: () => false },
          async ({ controller }) => {
            tokenMiddlewareGetter.mockClear();
            priceMiddlewareGetter.mockClear();

            await controller.getAssets([createMockInternalAccount()], {
              forceUpdate: true,
            });
            await waitUntilStable(() => [
              tokenMiddlewareGetter.mock.calls.length,
              priceMiddlewareGetter.mock.calls.length,
            ]);
          },
        );

        expect(tokenMiddlewareGetter).not.toHaveBeenCalled();
        expect(priceMiddlewareGetter).not.toHaveBeenCalled();

        tokenMiddlewareGetter.mockRestore();
        priceMiddlewareGetter.mockRestore();
      });

      it('does not call Accounts API v6 on force update when isBasicFunctionality is false', async () => {
        const fetchV6MultiAccountBalances = vi.fn().mockResolvedValue({
          balances: [],
          unprocessedNetworks: [],
          unprocessedIncludeAssetIds: [],
        });
        const tokenMiddlewareGetter = vi.spyOn(
          TokenDataSource.prototype,
          // @ts-expect-error -- Vitest supports `get` for accessor spies; `Spyable` typings omit prototype getters.
          'assetsMiddleware',
          'get',
        ) as unknown as MockInstance;
        const priceMiddlewareGetter = vi.spyOn(
          PriceDataSource.prototype,
          // @ts-expect-error -- Vitest supports `get` for accessor spies; `Spyable` typings omit prototype getters.
          'assetsMiddleware',
          'get',
        ) as unknown as MockInstance;

        const queryApiClient = {
          ...createMockQueryApiClient(),
          accounts: {
            fetchV2SupportedNetworks: vi.fn().mockResolvedValue({
              fullSupport: [1],
              partialSupport: [],
            }),
            fetchV6MultiAccountBalances,
            fetchV5MultiAccountBalances: vi.fn().mockResolvedValue({
              balances: [],
              unprocessedNetworks: [],
            }),
          },
        } as unknown as ApiPlatformClient;

        await withController(
          {
            isBasicFunctionality: () => false,
            queryApiClient,
            remoteFeatureFlags: { assetsAccountsApiV6: true },
          },
          async ({ controller }) => {
            tokenMiddlewareGetter.mockClear();
            priceMiddlewareGetter.mockClear();
            fetchV6MultiAccountBalances.mockClear();

            await controller.getAssets([createMockInternalAccount()], {
              chainIds: ['eip155:1'],
              forceUpdate: true,
            });
            await waitUntilStable(() => [
              fetchV6MultiAccountBalances.mock.calls.length,
              tokenMiddlewareGetter.mock.calls.length,
              priceMiddlewareGetter.mock.calls.length,
            ]);
          },
        );

        expect(fetchV6MultiAccountBalances).not.toHaveBeenCalled();
        expect(tokenMiddlewareGetter).not.toHaveBeenCalled();
        expect(priceMiddlewareGetter).not.toHaveBeenCalled();

        tokenMiddlewareGetter.mockRestore();
        priceMiddlewareGetter.mockRestore();
      });
    });

    it('filters by chainIds option', async () => {
      await withController(async ({ controller }) => {
        const accounts = [createMockInternalAccount()];
        const assets = await controller.getAssets(accounts, {
          chainIds: ['eip155:1'],
          forceUpdate: true,
        });

        expect(assets).toBeDefined();
      });
    });

    it('hides native tokens on Tempo testnet (eip155:42431)', async () => {
      await withController(
        {
          state: {
            assetsInfo: {
              'eip155:42431/slip44:60': {
                type: 'native',
                symbol: 'ETH',
                name: 'Ethereum',
                decimals: 18,
              },
              'eip155:42431/erc20:0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48': {
                type: 'erc20',
                symbol: 'USDC',
                name: 'USD Coin',
                decimals: 6,
              },
            },
            assetsBalance: {
              [MOCK_ACCOUNT_ID]: {
                'eip155:42431/slip44:60': {
                  amount: '1',
                  unit: 'ETH',
                },
                'eip155:42431/erc20:0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48':
                  {
                    amount: '100',
                    unit: 'USDC',
                  },
              },
            },
            assetsPrice: {},
            customAssets: {},
            assetPreferences: {},
          },
        },
        async ({ controller }) => {
          const accounts = [createMockInternalAccount()];
          const assets = await controller.getAssets(accounts, {
            chainIds: ['eip155:42431'],
          });

          // Native token should be hidden
          expect(
            assets[MOCK_ACCOUNT_ID]['eip155:42431/slip44:60'],
          ).toBeUndefined();

          // ERC20 token should still be visible
          expect(
            assets[MOCK_ACCOUNT_ID][
              'eip155:42431/erc20:0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
            ],
          ).toBeDefined();
        },
      );
    });

    it('hides native tokens on Tempo mainnet (eip155:4217)', async () => {
      await withController(
        {
          state: {
            assetsInfo: {
              'eip155:4217/slip44:60': {
                type: 'native',
                symbol: 'ETH',
                name: 'Ethereum',
                decimals: 18,
              },
            },
            assetsBalance: {
              [MOCK_ACCOUNT_ID]: {
                'eip155:4217/slip44:60': {
                  amount: '1',
                  unit: 'ETH',
                },
              },
            },
            assetsPrice: {},
            customAssets: {},
            assetPreferences: {},
          },
        },
        async ({ controller }) => {
          const accounts = [createMockInternalAccount()];
          const assets = await controller.getAssets(accounts, {
            chainIds: ['eip155:4217'],
          });

          // Native token should be hidden
          expect(
            assets[MOCK_ACCOUNT_ID]['eip155:4217/slip44:60'],
          ).toBeUndefined();
        },
      );
    });

    it('does not hide native tokens on non-Tempo networks', async () => {
      await withController(
        {
          state: {
            assetsInfo: {
              'eip155:1/slip44:60': {
                type: 'native',
                symbol: 'ETH',
                name: 'Ethereum',
                decimals: 18,
              },
            },
            assetsBalance: {
              [MOCK_ACCOUNT_ID]: {
                'eip155:1/slip44:60': {
                  amount: '1',
                  unit: 'ETH',
                },
              },
            },
            assetsPrice: {},
            customAssets: {},
            assetPreferences: {},
          },
        },
        async ({ controller }) => {
          const accounts = [createMockInternalAccount()];
          const assets = await controller.getAssets(accounts, {
            chainIds: ['eip155:1'],
          });

          // Native token should still be visible on Ethereum
          expect(assets[MOCK_ACCOUNT_ID]['eip155:1/slip44:60']).toBeDefined();
          expect(
            assets[MOCK_ACCOUNT_ID]['eip155:1/slip44:60'].metadata.symbol,
          ).toBe('ETH');
        },
      );
    });

    it('hides native tokens identified by metadata type', async () => {
      await withController(
        {
          state: {
            assetsInfo: {
              'eip155:42431/some:other': {
                type: 'native',
                symbol: 'ETH',
                name: 'Ethereum',
                decimals: 18,
              },
            },
            assetsBalance: {
              [MOCK_ACCOUNT_ID]: {
                'eip155:42431/some:other': {
                  amount: '1',
                  unit: 'ETH',
                },
              },
            },
            assetsPrice: {},
            customAssets: {},
            assetPreferences: {},
          },
        },
        async ({ controller }) => {
          const accounts = [createMockInternalAccount()];
          const assets = await controller.getAssets(accounts, {
            chainIds: ['eip155:42431'],
          });

          // Native token should be hidden even if assetId doesn't have slip44
          expect(
            assets[MOCK_ACCOUNT_ID]['eip155:42431/some:other'],
          ).toBeUndefined();
        },
      );
    });
  });

  describe('handleAssetsUpdate', () => {
    it('does not fail when parent trace rejects after enrichment completes', async () => {
      const traceMock = vi
        .fn()
        .mockImplementation(
          async (
            _request: TraceRequest,
            fn?: (context?: unknown) => unknown,
          ) => {
            if (fn) {
              await fn({ id: 'parent' });
              throw new Error('telemetry failed');
            }
            return;
          },
        );
      const trace = traceMock as unknown as TraceCallback;

      await withController(
        { controllerOptions: { trace } },
        async ({ controller }) => {
          expect(
            await controller.handleAssetsUpdate(
              {
                updateMode: 'merge',
                assetsBalance: {
                  [MOCK_ACCOUNT_ID]: {
                    [MOCK_ASSET_ID]: { amount: '1' },
                  },
                },
              },
              'test-source',
            ),
          ).toBeUndefined();
          expect(
            controller.state.assetsBalance[MOCK_ACCOUNT_ID]?.[MOCK_ASSET_ID],
          ).toStrictEqual({ amount: '1' });
        },
      );
    });

    it('preserves existing rich metadata when the API response has empty symbol and name', async () => {
      const richMetadata: FungibleAssetMetadata = {
        type: 'erc20',
        symbol: 'TST',
        name: 'Test Token',
        decimals: 4,
        image: 'https://example.com/tst.png',
      };

      await withController(
        {
          state: {
            assetsInfo: {
              [MOCK_ASSET_ID]: richMetadata,
            },
          },
        },
        async ({ controller }) => {
          const emptyApiResponse: DataResponse = {
            updateMode: 'merge',
            assetsInfo: {
              [MOCK_ASSET_ID]: {
                type: 'erc20',
                symbol: '',
                name: '',
                decimals: 18,
              } as FungibleAssetMetadata,
            },
          };

          await controller.handleAssetsUpdate(emptyApiResponse, 'test-source');

          const stored = controller.state.assetsInfo[
            MOCK_ASSET_ID
          ] as FungibleAssetMetadata;
          expect(stored.symbol).toBe('TST');
          expect(stored.name).toBe('Test Token');
          expect(stored.decimals).toBe(4);
          expect(stored.image).toBe('https://example.com/tst.png');
        },
      );
    });

    it('uses API metadata when symbol or name is non-empty', async () => {
      const initialMetadata: FungibleAssetMetadata = {
        type: 'erc20',
        symbol: 'OLD',
        name: 'Old Token',
        decimals: 6,
      };

      await withController(
        {
          state: {
            assetsInfo: {
              [MOCK_ASSET_ID]: initialMetadata,
            },
          },
        },
        async ({ controller }) => {
          const apiResponse: DataResponse = {
            updateMode: 'merge',
            assetsInfo: {
              [MOCK_ASSET_ID]: {
                type: 'erc20',
                symbol: 'NEW',
                name: 'New Token',
                decimals: 8,
              } as FungibleAssetMetadata,
            },
          };

          await controller.handleAssetsUpdate(apiResponse, 'test-source');

          const stored = controller.state.assetsInfo[
            MOCK_ASSET_ID
          ] as FungibleAssetMetadata;
          expect(stored.symbol).toBe('NEW');
          expect(stored.name).toBe('New Token');
          expect(stored.decimals).toBe(8);
        },
      );
    });

    it('uses API metadata when there is no pre-existing state for the asset', async () => {
      await withController(async ({ controller }) => {
        const apiResponse: DataResponse = {
          assetsInfo: {
            [MOCK_ASSET_ID]: {
              type: 'erc20',
              symbol: '',
              name: '',
              decimals: 18,
            } as FungibleAssetMetadata,
          },
        };

        await controller.handleAssetsUpdate(apiResponse, 'test-source');

        const stored = controller.state.assetsInfo[
          MOCK_ASSET_ID
        ] as FungibleAssetMetadata;
        expect(stored.decimals).toBe(18);
        expect(stored.symbol).toBe('');
        expect(stored.name).toBe('');
      });
    });

    it('does not run token or price middleware when isBasicFunctionality is false', async () => {
      const tokenMiddlewareGetter = vi.spyOn(
        TokenDataSource.prototype,
        // @ts-expect-error -- Vitest supports `get` for accessor spies; `Spyable` typings omit prototype getters.
        'assetsMiddleware',
        'get',
      ) as unknown as MockInstance;
      const priceMiddlewareGetter = vi.spyOn(
        PriceDataSource.prototype,
        // @ts-expect-error -- Vitest supports `get` for accessor spies; `Spyable` typings omit prototype getters.
        'assetsMiddleware',
        'get',
      ) as unknown as MockInstance;

      const request: DataRequest = {
        accountsWithSupportedChains: [],
        chainIds: ['eip155:1'],
        dataTypes: ['balance', 'metadata', 'price'],
      };

      await withController(
        { isBasicFunctionality: () => false },
        async ({ controller }) => {
          tokenMiddlewareGetter.mockClear();
          priceMiddlewareGetter.mockClear();

          await controller.handleAssetsUpdate(
            {
              assetsBalance: {
                [MOCK_ACCOUNT_ID]: {
                  [MOCK_NATIVE_ASSET_ID]: { amount: '1' },
                },
              },
            },
            'RpcDataSource',
            request,
          );
        },
      );

      expect(tokenMiddlewareGetter).not.toHaveBeenCalled();
      expect(priceMiddlewareGetter).not.toHaveBeenCalled();

      tokenMiddlewareGetter.mockRestore();
      priceMiddlewareGetter.mockRestore();
    });

    it('falls back to RPC for chains a subscription update flagged as errored (e.g. unprocessedNetworks)', async () => {
      const rpcMiddlewareGetter = vi.spyOn(
        RpcDataSource.prototype,
        // @ts-expect-error -- Vitest supports `get` for accessor spies; `Spyable` typings omit prototype getters.
        'assetsMiddleware',
        'get',
      ) as unknown as MockInstance;

      const request: DataRequest = {
        accountsWithSupportedChains: [],
        chainIds: ['eip155:1'],
        dataTypes: ['balance'],
      };

      await withController(
        { remoteFeatureFlags: { assetsAccountsApiV6: true } },
        async ({ controller }) => {
          rpcMiddlewareGetter.mockClear();

          await controller.handleAssetsUpdate(
            {
              assetsBalance: {},
              errors: { 'eip155:1': 'Unprocessed networks' },
            },
            'AccountsApiDataSource',
            request,
          );
        },
      );

      // The RpcFallbackMiddleware pulls the RPC data source middleware only when
      // there are errored chains to recover.
      expect(rpcMiddlewareGetter).toHaveBeenCalled();

      rpcMiddlewareGetter.mockRestore();
    });

    it('does not run the RPC fallback when a subscription update has no errored chains', async () => {
      const rpcMiddlewareGetter = vi.spyOn(
        RpcDataSource.prototype,
        // @ts-expect-error -- Vitest supports `get` for accessor spies; `Spyable` typings omit prototype getters.
        'assetsMiddleware',
        'get',
      ) as unknown as MockInstance;

      const request: DataRequest = {
        accountsWithSupportedChains: [],
        chainIds: ['eip155:1'],
        dataTypes: ['balance'],
      };

      await withController(async ({ controller }) => {
        rpcMiddlewareGetter.mockClear();

        await controller.handleAssetsUpdate(
          {
            assetsBalance: {
              [MOCK_ACCOUNT_ID]: {
                [MOCK_NATIVE_ASSET_ID]: { amount: '1' },
              },
            },
          },
          'AccountsApiDataSource',
          request,
        );
      });

      expect(rpcMiddlewareGetter).not.toHaveBeenCalled();

      rpcMiddlewareGetter.mockRestore();
    });
  });

  describe('getAssetsBalance', () => {
    it('returns balance data for accounts', async () => {
      await withController(async ({ controller }) => {
        const accounts = [createMockInternalAccount()];
        const balances = await controller.getAssetsBalance(accounts);

        expect(Object.keys(balances[MOCK_ACCOUNT_ID])).toStrictEqual([]);
      });
    });
  });

  describe('getAssetsPrice', () => {
    it('returns price data for assets', async () => {
      await withController(async ({ controller }) => {
        const accounts = [createMockInternalAccount()];
        const prices = await controller.getAssetsPrice(accounts);

        expect(prices).toStrictEqual({});
      });
    });
  });

  describe('getExchangeRatesForBridge', () => {
    it('calls formatExchangeRatesForBridge with state and network data', async () => {
      const initialState: Partial<AssetsControllerState> = {
        assetsPrice: {
          [MOCK_NATIVE_ASSET_ID]: {
            assetPriceType: 'fungible',
            price: 2000,
            usdPrice: 2000,
            lastUpdated: 1_700_000_000_000,
          },
        },
        assetsInfo: {},
        selectedCurrency: 'eur',
      };

      await withController({ state: initialState }, ({ controller }) => {
        formatExchangeRatesForBridgeMock.mockClear();

        controller.getExchangeRatesForBridge();

        expect(formatExchangeRatesForBridgeMock).toHaveBeenCalledTimes(1);
        expect(formatExchangeRatesForBridgeMock).toHaveBeenCalledWith({
          assetsInfo: initialState.assetsInfo,
          assetsPrice: initialState.assetsPrice,
          selectedCurrency: 'eur',
          nativeAssetIdentifiers: expect.objectContaining({
            'eip155:1': 'eip155:1/slip44:60',
          }),
          networkConfigurationsByChainId: {},
        });
      });
    });
  });

  describe('handleActiveChainsUpdate', () => {
    it('re-subscribes assets when chains are added', async () => {
      await withController(async ({ controller, messenger }) => {
        await activateTracking(messenger);
        const subscribeSpy = vi.spyOn(controller, 'subscribeAssetsPrice');

        const onActiveChainsUpdated = controller.getOnActiveChainsUpdated();
        onActiveChainsUpdated('TestDataSource', ['eip155:1'], []);

        expect(subscribeSpy).toHaveBeenCalledTimes(1);
      });
    });

    it('does not fetch balances directly when chains are added', async () => {
      await withController(async ({ controller }) => {
        const getAssetsSpy = vi.spyOn(controller, 'getAssets');

        const onActiveChainsUpdated = controller.getOnActiveChainsUpdated();
        onActiveChainsUpdated('TestDataSource', ['eip155:1'], []);

        expect(getAssetsSpy).not.toHaveBeenCalled();
      });
    });

    it('does not re-subscribe when no chains change', async () => {
      await withController(async ({ controller }) => {
        const subscribeSpy = vi.spyOn(controller, 'subscribeAssetsPrice');

        const onActiveChainsUpdated = controller.getOnActiveChainsUpdated();
        onActiveChainsUpdated('TestDataSource', [], []);
        onActiveChainsUpdated('TestDataSource', ['eip155:1'], ['eip155:1']);

        expect(subscribeSpy).not.toHaveBeenCalled();
      });
    });

    it('re-subscribes assets when chains are removed', async () => {
      await withController(async ({ controller, messenger }) => {
        await activateTracking(messenger);
        const subscribeSpy = vi.spyOn(controller, 'subscribeAssetsPrice');

        const onActiveChainsUpdated = controller.getOnActiveChainsUpdated();
        onActiveChainsUpdated('TestDataSource', [], ['eip155:1']);

        expect(subscribeSpy).toHaveBeenCalledTimes(1);
      });
    });

    it('does not re-subscribe when a disabled chain is removed', async () => {
      await withController(async ({ controller, messenger }) => {
        await activateTracking(messenger);
        const subscribeSpy = vi.spyOn(controller, 'subscribeAssetsPrice');

        // eip155:137 is not enabled in the default fixture.
        const onActiveChainsUpdated = controller.getOnActiveChainsUpdated();
        onActiveChainsUpdated('TestDataSource', [], ['eip155:137']);

        expect(subscribeSpy).not.toHaveBeenCalled();
      });
    });

    it('does not re-subscribe when a disabled chain is added', async () => {
      await withController(async ({ controller, messenger }) => {
        await activateTracking(messenger);
        const subscribeSpy = vi.spyOn(controller, 'subscribeAssetsPrice');

        // eip155:137 is not enabled in the default fixture.
        const onActiveChainsUpdated = controller.getOnActiveChainsUpdated();
        onActiveChainsUpdated('TestDataSource', ['eip155:137'], []);

        expect(subscribeSpy).not.toHaveBeenCalled();
      });
    });

    it('does not re-subscribe after tracking has stopped', async () => {
      await withController(async ({ controller, messenger }) => {
        await activateTracking(messenger);

        // Lock the keyring so the controller stops and clears subscriptions.
        messenger.publish('KeyringController:lock');

        const subscribeSpy = vi.spyOn(controller, 'subscribeAssetsPrice');

        // Simulate the WebSocket flushing all chains as "down" after stop.
        const onActiveChainsUpdated = controller.getOnActiveChainsUpdated();
        onActiveChainsUpdated('TestDataSource', [], ['eip155:1']);

        await waitUntilStable(() => [subscribeSpy.mock.calls.length]);
        expect(subscribeSpy).not.toHaveBeenCalled();
      });
    });

    it('does nothing when controller is disabled', async () => {
      await withController(
        {
          controllerOptions: { isEnabled: (): boolean => false },
        },
        async ({ controller }) => {
          const subscribeSpy = vi.spyOn(controller, 'subscribeAssetsPrice');
          const onActiveChainsUpdated = controller.getOnActiveChainsUpdated();

          onActiveChainsUpdated('TestDataSource', ['eip155:1'], []);

          expect(subscribeSpy).not.toHaveBeenCalled();
        },
      );
    });

    it('re-evaluates isEnabled when active chains change', async () => {
      let enabled = true;

      await withController(
        {
          controllerOptions: { isEnabled: (): boolean => enabled },
        },
        async ({ controller }) => {
          const subscribeSpy = vi.spyOn(controller, 'subscribeAssetsPrice');
          enabled = false;

          const onActiveChainsUpdated = controller.getOnActiveChainsUpdated();
          onActiveChainsUpdated('TestDataSource', ['eip155:1'], []);

          expect(subscribeSpy).not.toHaveBeenCalled();
        },
      );
    });
  });

  describe('two-axis subscription handoff (chains + custom assets)', () => {
    it('does not attach pinned assets to the account-activity subscription', async () => {
      // Account activity owns eip155:1. Pins stay in controller state; the
      // websocket does not take include/exclude lists.
      vi.spyOn(
        AccountActivityDataSource.prototype,
        'getActiveChainsSync',
      ).mockReturnValue(['eip155:1']);
      const wsSubscribeSpy = vi
        .spyOn(AccountActivityDataSource.prototype, 'subscribe')
        .mockResolvedValue(undefined);
      const rpcSubscribeSpy = vi
        .spyOn(RpcDataSource.prototype, 'subscribe')
        .mockResolvedValue(undefined);

      await withController(
        { remoteFeatureFlags: { assetsAccountsApiV6: true } },
        async ({ controller }) => {
          await controller.addCustomAsset(MOCK_ACCOUNT_ID, MOCK_ASSET_ID);

          const wsRequest = wsSubscribeSpy.mock.calls.at(-1)?.[0]?.request;
          expect(wsRequest?.chainIds).toStrictEqual(['eip155:1']);
          expect(wsRequest?.customAssets).toBeUndefined();

          expect(rpcSubscribeSpy).not.toHaveBeenCalled();
        },
      );
    });

    it('does not create an RPC subscription for pinned assets on unassigned chains', async () => {
      // Account activity is not active on the pin's chain...
      vi.spyOn(
        AccountActivityDataSource.prototype,
        'getActiveChainsSync',
      ).mockReturnValue([]);
      vi.spyOn(
        AccountActivityDataSource.prototype,
        'subscribe',
      ).mockResolvedValue(undefined);
      const rpcSubscribeSpy = vi
        .spyOn(RpcDataSource.prototype, 'subscribe')
        .mockResolvedValue(undefined);

      await withController(async ({ controller }) => {
        // ...and RPC has no provider for the chain (no networks configured in
        // the mocked NetworkController), so it is assigned no chains.
        await controller.addCustomAsset(MOCK_ACCOUNT_ID, MOCK_ASSET_ID);

        expect(rpcSubscribeSpy).not.toHaveBeenCalled();
      });
    });
  });

  describe('handleAssetsUpdate - state updates', () => {
    it('updates state with balance data', async () => {
      await withController(async ({ controller }) => {
        await controller.handleAssetsUpdate(
          {
            assetsBalance: {
              [MOCK_ACCOUNT_ID]: {
                [MOCK_ASSET_ID]: { amount: '1000000' },
              },
            },
          },
          'TestSource',
        );

        expect(
          controller.state.assetsBalance[MOCK_ACCOUNT_ID]?.[MOCK_ASSET_ID],
        ).toStrictEqual({ amount: '1000000' });
      });
    });

    it('reconciles a stale native type stored as erc20 when assetsInfo includes the asset', async () => {
      // Native (zero-address ERC-20) mis-stored as erc20 by an older version.
      const imxAssetId =
        'eip155:13371/erc20:0x0000000000000000000000000000000000000000' as Caip19AssetId;
      const initialState: Partial<AssetsControllerState> = {
        assetsInfo: {
          [imxAssetId]: {
            type: 'erc20',
            symbol: 'IMX',
            name: 'Immutable X',
            decimals: 18,
            image: 'https://example.com/imx.png',
          },
        },
      };

      await withController(
        { state: initialState, isBasicFunctionality: () => false },
        async ({ controller }) => {
          // Reconciliation occurs when assetsInfo includes the asset.
          await controller.handleAssetsUpdate(
            {
              assetsInfo: {
                [imxAssetId]: {
                  type: 'erc20',
                  symbol: 'IMX',
                  name: 'Immutable X',
                  decimals: 18,
                  image: 'https://example.com/imx.png',
                },
              },
            },
            'TestSource',
          );

          expect(controller.state.assetsInfo[imxAssetId]).toStrictEqual({
            type: 'native',
            symbol: 'IMX',
            name: 'Immutable X',
            decimals: 18,
            image: 'https://example.com/imx.png',
          });
        },
      );
    });

    it('reconciles a stale native type stored as erc20 when assetsBalance includes the asset', async () => {
      const imxAssetId =
        'eip155:13371/erc20:0x0000000000000000000000000000000000000000' as Caip19AssetId;
      const initialState: Partial<AssetsControllerState> = {
        assetsInfo: {
          [imxAssetId]: {
            type: 'erc20',
            symbol: 'IMX',
            name: 'Immutable X',
            decimals: 18,
            image: 'https://example.com/imx.png',
          },
        },
      };

      await withController(
        { state: initialState, isBasicFunctionality: () => false },
        async ({ controller }) => {
          await controller.handleAssetsUpdate(
            {
              assetsBalance: {
                [MOCK_ACCOUNT_ID]: {
                  [imxAssetId]: { amount: '1000000000000000000' },
                },
              },
            },
            'TestSource',
          );

          expect(controller.state.assetsInfo[imxAssetId]).toStrictEqual({
            type: 'native',
            symbol: 'IMX',
            name: 'Immutable X',
            decimals: 18,
            image: 'https://example.com/imx.png',
          });
        },
      );
    });

    it('leaves a genuine erc20 type untouched when assetsInfo includes it', async () => {
      const initialState: Partial<AssetsControllerState> = {
        assetsInfo: {
          [MOCK_ASSET_ID]: {
            type: 'erc20',
            symbol: 'USDC',
            name: 'USD Coin',
            decimals: 6,
          },
        },
      };

      await withController(
        { state: initialState, isBasicFunctionality: () => false },
        async ({ controller }) => {
          await controller.handleAssetsUpdate(
            {
              assetsInfo: {
                [MOCK_ASSET_ID]: {
                  type: 'erc20',
                  symbol: 'USDC',
                  name: 'USD Coin',
                  decimals: 6,
                },
              },
            },
            'TestSource',
          );

          expect(controller.state.assetsInfo[MOCK_ASSET_ID]?.type).toBe(
            'erc20',
          );
        },
      );
    });

    it('reconciles type when assetsInfo response uses a non-checksummed asset ID', async () => {
      const initialState: Partial<AssetsControllerState> = {
        assetsInfo: {
          [MOCK_ASSET_ID]: {
            type: 'native',
            symbol: 'USDC',
            name: 'USD Coin',
            decimals: 6,
          },
        },
      };

      await withController(
        { state: initialState, isBasicFunctionality: () => false },
        async ({ controller }) => {
          await controller.handleAssetsUpdate(
            {
              assetsInfo: {
                [MOCK_ASSET_ID_LOWERCASE]: {
                  type: 'native',
                  symbol: 'USDC',
                  name: 'USD Coin',
                  decimals: 6,
                },
              },
            },
            'TestSource',
          );

          expect(controller.state.assetsInfo[MOCK_ASSET_ID]?.type).toBe(
            'erc20',
          );
          expect(
            controller.state.assetsInfo[MOCK_ASSET_ID_LOWERCASE],
          ).toBeUndefined();
        },
      );
    });

    it('updates state with metadata', async () => {
      await withController(async ({ controller }) => {
        await controller.handleAssetsUpdate(
          {
            assetsInfo: {
              [MOCK_ASSET_ID]: {
                type: 'erc20',
                symbol: 'USDC',
                name: 'USD Coin',
                decimals: 6,
              },
            },
          },
          'TestSource',
        );

        expect(controller.state.assetsInfo[MOCK_ASSET_ID]).toStrictEqual({
          type: 'erc20',
          symbol: 'USDC',
          name: 'USD Coin',
          decimals: 6,
        });
      });
    });

    it('normalizes asset IDs in response', async () => {
      await withController(async ({ controller }) => {
        await controller.handleAssetsUpdate(
          {
            assetsBalance: {
              [MOCK_ACCOUNT_ID]: {
                [MOCK_ASSET_ID_LOWERCASE]: { amount: '1000000' },
              },
            },
          },
          'TestSource',
        );

        // Should be stored with checksummed address
        expect(
          controller.state.assetsBalance[MOCK_ACCOUNT_ID]?.[MOCK_ASSET_ID],
        ).toStrictEqual({ amount: '1000000' });
      });
    });

    it('coerces scientific-notation balance amounts using the asset decimals', async () => {
      // Prevents downstream BigInt() consumers (e.g. extension's
      // parseBalanceWithDecimals) from crashing on "1e-18"-style amounts that
      // arrive from snaps or APIs that stringified a JS Number. Decimals come
      // from the same-batch assetsInfo (18 here = 18 fractional digits).
      await withController(async ({ controller }) => {
        await controller.handleAssetsUpdate(
          {
            assetsInfo: {
              [MOCK_ASSET_ID]: {
                type: 'erc20',
                symbol: 'TEST',
                name: 'Test',
                decimals: 18,
              },
            },
            assetsBalance: {
              [MOCK_ACCOUNT_ID]: {
                [MOCK_ASSET_ID]: { amount: '1e-18' },
              },
            },
          },
          'TestSource',
        );

        expect(
          controller.state.assetsBalance[MOCK_ACCOUNT_ID]?.[MOCK_ASSET_ID],
        ).toStrictEqual({ amount: '0.000000000000000001' });
      });
    });

    it('still converts scientific notation to plain decimal when metadata is unknown', async () => {
      // No assetsInfo entry for this assetId, in state or in the response —
      // normalization keeps the amount at its natural precision (just defeats
      // exponent form). Truncating to integer here would silently drop
      // fractional balances that arrived before their metadata.
      await withController(async ({ controller }) => {
        await controller.handleAssetsUpdate(
          {
            assetsBalance: {
              [MOCK_ACCOUNT_ID]: {
                [MOCK_ASSET_ID]: { amount: '1e-18' },
              },
            },
          },
          'TestSource',
        );

        expect(
          controller.state.assetsBalance[MOCK_ACCOUNT_ID]?.[MOCK_ASSET_ID],
        ).toStrictEqual({ amount: '0.000000000000000001' });
      });
    });

    it('handles empty response', async () => {
      await withController(async ({ controller }) => {
        await controller.handleAssetsUpdate({}, 'TestSource');

        expect(controller.state.assetsBalance).toStrictEqual({});
      });
    });

    it('does not invent a native balance when the response omits it', async () => {
      await withController(async ({ controller }) => {
        await controller.handleAssetsUpdate(
          {
            assetsBalance: {
              [MOCK_ACCOUNT_ID]: {
                [MOCK_ASSET_ID]: { amount: '1000000' },
              },
            },
          },
          'TestSource',
        );

        expect(
          controller.state.assetsBalance[MOCK_ACCOUNT_ID]?.[MOCK_ASSET_ID],
        ).toStrictEqual({ amount: '1000000' });
        expect(
          controller.state.assetsBalance[MOCK_ACCOUNT_ID]?.[
            MOCK_NATIVE_ASSET_ID
          ],
        ).toBeUndefined();
      });
    });

    it('does not add default native balance for chains without a registered identifier', async () => {
      await withController(async ({ controller }) => {
        await controller.handleAssetsUpdate(
          {
            assetsBalance: {
              [MOCK_ACCOUNT_ID]: {
                [MOCK_ASSET_ID]: { amount: '1' },
              },
            },
          },
          'TestSource',
        );

        const accountBalances =
          controller.state.assetsBalance[MOCK_ACCOUNT_ID] ?? {};
        const nativeIds = Object.keys(accountBalances).filter((id) =>
          id.includes('/slip44:'),
        );
        expect(nativeIds).toStrictEqual([]);
      });
    });

    it('preserves existing balances when merge update adds new chain data', async () => {
      const polygonNative = 'eip155:137/slip44:966' as Caip19AssetId;
      const initialState: Partial<AssetsControllerState> = {
        assetsBalance: {
          [MOCK_ACCOUNT_ID]: {
            [MOCK_ASSET_ID]: { amount: '1' },
            [MOCK_NATIVE_ASSET_ID]: { amount: '0.5' },
          },
        },
      };

      await withController({ state: initialState }, async ({ controller }) => {
        await controller.handleAssetsUpdate(
          {
            updateMode: 'merge',
            assetsBalance: {
              [MOCK_ACCOUNT_ID]: {
                [polygonNative]: { amount: '10' },
              },
            },
          },
          'TestSource',
        );

        expect(
          controller.state.assetsBalance[MOCK_ACCOUNT_ID]?.[MOCK_ASSET_ID],
        ).toStrictEqual({ amount: '1' });
        expect(
          controller.state.assetsBalance[MOCK_ACCOUNT_ID]?.[
            MOCK_NATIVE_ASSET_ID
          ],
        ).toStrictEqual({ amount: '0.5' });
        expect(
          controller.state.assetsBalance[MOCK_ACCOUNT_ID]?.[polygonNative],
        ).toStrictEqual({ amount: '10' });
      });
    });

    it('keeps pins a full update omits, since an omission means the source could not report them', async () => {
      const initialState: Partial<AssetsControllerState> = {
        assetsBalance: {
          [MOCK_ACCOUNT_ID]: {
            [MOCK_ASSET_ID]: { amount: '1' },
            [MOCK_NATIVE_ASSET_ID]: { amount: '0.5' },
          },
        },
        customAssets: {
          [MOCK_ACCOUNT_ID]: [MOCK_ASSET_ID],
        },
      };

      await withController(
        {
          state: initialState,
          remoteFeatureFlags: { assetsAccountsApiV6: true },
        },
        async ({ controller }) => {
          await controller.handleAssetsUpdate(
            {
              updateMode: 'full',
              assetsBalance: {
                [MOCK_ACCOUNT_ID]: {
                  [MOCK_NATIVE_ASSET_ID]: { amount: '2' },
                },
              },
            },
            'TestSource',
          );

          expect(
            controller.state.assetsBalance[MOCK_ACCOUNT_ID]?.[MOCK_ASSET_ID],
          ).toStrictEqual({ amount: '1' });
          expect(
            controller.state.assetsBalance[MOCK_ACCOUNT_ID]?.[
              MOCK_NATIVE_ASSET_ID
            ],
          ).toStrictEqual({ amount: '2' });
        },
      );
    });

    it('drops a detected token a full update omits', async () => {
      const detectedAssetId =
        'eip155:1/erc20:0x6B175474E89094C44Da98b954EedeAC495271d0F' as Caip19AssetId;
      const initialState: Partial<AssetsControllerState> = {
        assetsBalance: {
          [MOCK_ACCOUNT_ID]: {
            [detectedAssetId]: { amount: '1' },
            [MOCK_NATIVE_ASSET_ID]: { amount: '0.5' },
          },
        },
      };

      await withController(
        {
          state: initialState,
          remoteFeatureFlags: { assetsAccountsApiV6: true },
        },
        async ({ controller }) => {
          await controller.handleAssetsUpdate(
            {
              updateMode: 'full',
              assetsBalance: {
                [MOCK_ACCOUNT_ID]: {
                  [MOCK_NATIVE_ASSET_ID]: { amount: '2' },
                },
              },
            },
            'TestSource',
          );

          expect(
            controller.state.assetsBalance[MOCK_ACCOUNT_ID]?.[detectedAssetId],
          ).toBeUndefined();
        },
      );
    });

    it('drops an unknown-native fallback row a full update omits', async () => {
      // A chain absent from the native asset map resolves its native to the
      // zero-address ERC-20 fallback. That fabricated ID must never be
      // undeletable: a full snapshot covering the chain that omits it drops
      // the row instead of shielding it forever.
      const unknownChainNativeId =
        'eip155:999999/erc20:0x0000000000000000000000000000000000000000' as Caip19AssetId;
      const unknownChainTokenId =
        'eip155:999999/erc20:0x6B175474E89094C44Da98b954EedeAC495271d0F' as Caip19AssetId;
      const initialState: Partial<AssetsControllerState> = {
        assetsBalance: {
          [MOCK_ACCOUNT_ID]: {
            [unknownChainNativeId]: { amount: '5' },
          },
        },
      };

      await withController(
        {
          state: initialState,
          remoteFeatureFlags: { assetsAccountsApiV6: true },
        },
        async ({ controller }) => {
          await controller.handleAssetsUpdate(
            {
              updateMode: 'full',
              assetsBalance: {
                [MOCK_ACCOUNT_ID]: {
                  [unknownChainTokenId]: { amount: '1' },
                },
              },
            },
            'TestSource',
          );

          expect(
            controller.state.assetsBalance[MOCK_ACCOUNT_ID]?.[
              unknownChainNativeId
            ],
          ).toBeUndefined();
          expect(
            controller.state.assetsBalance[MOCK_ACCOUNT_ID]?.[
              unknownChainTokenId
            ],
          ).toStrictEqual({ amount: '1' });
        },
      );
    });

    it('keeps a known native balance a full update omits', async () => {
      const initialState: Partial<AssetsControllerState> = {
        assetsBalance: {
          [MOCK_ACCOUNT_ID]: {
            [MOCK_ASSET_ID]: { amount: '1' },
            [MOCK_NATIVE_ASSET_ID]: { amount: '0.5' },
          },
        },
      };

      await withController(
        {
          state: initialState,
          remoteFeatureFlags: { assetsAccountsApiV6: true },
        },
        async ({ controller }) => {
          await controller.handleAssetsUpdate(
            {
              updateMode: 'full',
              assetsBalance: {
                [MOCK_ACCOUNT_ID]: {
                  [MOCK_ASSET_ID]: { amount: '3' },
                },
              },
            },
            'TestSource',
          );

          expect(
            controller.state.assetsBalance[MOCK_ACCOUNT_ID]?.[
              MOCK_NATIVE_ASSET_ID
            ],
          ).toStrictEqual({ amount: '0.5' });
        },
      );
    });

    it('drops a hidden balance a full update omits, since unhide fetches a new snapshot', async () => {
      const initialState: Partial<AssetsControllerState> = {
        assetsInfo: {
          [MOCK_ASSET_ID]: {
            type: 'erc20',
            symbol: 'TEST',
            name: 'Hidden Test Token',
            decimals: 18,
          },
        },
        assetsBalance: {
          [MOCK_ACCOUNT_ID]: {
            [MOCK_ASSET_ID]: { amount: '1' },
            [MOCK_NATIVE_ASSET_ID]: { amount: '0.5' },
          },
        },
        customAssets: {
          [MOCK_ACCOUNT_ID]: [MOCK_ASSET_ID],
        },
        assetPreferences: {
          [MOCK_ASSET_ID]: { hidden: true },
        },
      };

      await withController(
        {
          state: initialState,
          remoteFeatureFlags: { assetsAccountsApiV6: true },
        },
        async ({ controller }) => {
          await controller.handleAssetsUpdate(
            {
              updateMode: 'full',
              assetsBalance: {
                [MOCK_ACCOUNT_ID]: {
                  [MOCK_NATIVE_ASSET_ID]: { amount: '2' },
                },
              },
            },
            'TestSource',
          );

          expect(
            controller.state.assetsBalance[MOCK_ACCOUNT_ID]?.[MOCK_ASSET_ID],
          ).toBeUndefined();
          expect(
            controller.getAccountAssetByID(MOCK_ACCOUNT_ID, MOCK_ASSET_ID),
          ).toBeUndefined();
        },
      );
    });

    it('keeps default tracked assets a full update returns at zero', async () => {
      // A force refresh (e.g. "Refresh list") replaces the chain slice, so
      // mUSD only survives for accounts holding none because v6 requests it
      // as an includeAssetId and the response carries it back at zero.
      const initialState: Partial<AssetsControllerState> = {
        assetsBalance: {
          [MOCK_ACCOUNT_ID]: {
            [MOCK_DEFAULT_TRACKED_ASSET_ID]: { amount: '0' },
            [MOCK_NATIVE_ASSET_ID]: { amount: '0.5' },
          },
        },
      };

      await withController(
        {
          state: initialState,
          remoteFeatureFlags: { assetsAccountsApiV6: true },
        },
        async ({ controller }) => {
          await controller.handleAssetsUpdate(
            {
              updateMode: 'full',
              assetsBalance: {
                [MOCK_ACCOUNT_ID]: {
                  [MOCK_NATIVE_ASSET_ID]: { amount: '2' },
                  [MOCK_DEFAULT_TRACKED_ASSET_ID]: { amount: '0' },
                },
              },
            },
            'TestSource',
          );

          expect(
            controller.state.assetsBalance[MOCK_ACCOUNT_ID]?.[
              MOCK_DEFAULT_TRACKED_ASSET_ID
            ],
          ).toStrictEqual({ amount: '0' });
        },
      );
    });

    it('does not overwrite a default tracked asset balance returned by a full update', async () => {
      const initialState: Partial<AssetsControllerState> = {
        assetsBalance: {
          [MOCK_ACCOUNT_ID]: {
            [MOCK_DEFAULT_TRACKED_ASSET_ID]: { amount: '5' },
          },
        },
      };

      await withController(
        {
          state: initialState,
          remoteFeatureFlags: { assetsAccountsApiV6: true },
        },
        async ({ controller }) => {
          await controller.handleAssetsUpdate(
            {
              updateMode: 'full',
              assetsBalance: {
                [MOCK_ACCOUNT_ID]: {
                  [MOCK_DEFAULT_TRACKED_ASSET_ID]: { amount: '7' },
                },
              },
            },
            'TestSource',
          );

          expect(
            controller.state.assetsBalance[MOCK_ACCOUNT_ID]?.[
              MOCK_DEFAULT_TRACKED_ASSET_ID
            ],
          ).toStrictEqual({ amount: '7' });
        },
      );
    });

    it('preserves existing staked balances when a full update omits them', async () => {
      const stakingAssetId =
        'eip155:1/erc20:0x4FEF9D741011476750A243aC70b9789a63dd47Df' as Caip19AssetId;
      const initialState: Partial<AssetsControllerState> = {
        assetsBalance: {
          [MOCK_ACCOUNT_ID]: {
            [MOCK_ASSET_ID]: { amount: '1' },
            [MOCK_NATIVE_ASSET_ID]: { amount: '0.5' },
            [stakingAssetId]: { amount: '1.5' },
          },
        },
      };

      await withController(
        {
          state: initialState,
          remoteFeatureFlags: { assetsAccountsApiV6: true },
        },
        async ({ controller }) => {
          await controller.handleAssetsUpdate(
            {
              updateMode: 'full',
              assetsBalance: {
                [MOCK_ACCOUNT_ID]: {
                  [MOCK_NATIVE_ASSET_ID]: { amount: '2' },
                },
              },
            },
            'AccountsApiDataSource',
          );

          expect(
            controller.state.assetsBalance[MOCK_ACCOUNT_ID]?.[MOCK_ASSET_ID],
          ).toBeUndefined();
          expect(
            controller.state.assetsBalance[MOCK_ACCOUNT_ID]?.[
              MOCK_NATIVE_ASSET_ID
            ],
          ).toStrictEqual({ amount: '2' });
          expect(
            controller.state.assetsBalance[MOCK_ACCOUNT_ID]?.[stakingAssetId],
          ).toStrictEqual({ amount: '1.5' });
        },
      );
    });

    it('replaces state when full update has authoritative data', async () => {
      const initialState: Partial<AssetsControllerState> = {
        assetsBalance: {
          [MOCK_ACCOUNT_ID]: {
            [MOCK_ASSET_ID]: { amount: '1' },
            [MOCK_NATIVE_ASSET_ID]: { amount: '0.5' },
          },
        },
      };

      await withController({ state: initialState }, async ({ controller }) => {
        await controller.handleAssetsUpdate(
          {
            updateMode: 'full',
            assetsBalance: {
              [MOCK_ACCOUNT_ID]: {
                [MOCK_NATIVE_ASSET_ID]: { amount: '2' },
              },
            },
          },
          'TestSource',
        );

        // Full update is authoritative — the ERC20 that wasn't in the response is removed
        expect(
          controller.state.assetsBalance[MOCK_ACCOUNT_ID]?.[MOCK_ASSET_ID],
        ).toBeUndefined();
        expect(
          controller.state.assetsBalance[MOCK_ACCOUNT_ID]?.[
            MOCK_NATIVE_ASSET_ID
          ],
        ).toStrictEqual({ amount: '2' });
      });
    });

    it('overlays balances without removing tokens when merge mode is used', async () => {
      const initialState: Partial<AssetsControllerState> = {
        assetsBalance: {
          [MOCK_ACCOUNT_ID]: {
            [MOCK_ASSET_ID]: { amount: '6.185173' },
            [MOCK_NATIVE_ASSET_ID]: { amount: '0.000390285791392' },
          },
        },
      };

      await withController({ state: initialState }, async ({ controller }) => {
        await controller.handleAssetsUpdate(
          {
            updateMode: 'merge',
            assetsBalance: {
              [MOCK_ACCOUNT_ID]: {
                [MOCK_NATIVE_ASSET_ID]: { amount: '0.000389261286724' },
              },
            },
          },
          'TestSource',
        );

        expect(
          controller.state.assetsBalance[MOCK_ACCOUNT_ID]?.[MOCK_ASSET_ID],
        ).toStrictEqual({ amount: '6.185173' });
        expect(
          controller.state.assetsBalance[MOCK_ACCOUNT_ID]?.[
            MOCK_NATIVE_ASSET_ID
          ],
        ).toStrictEqual({ amount: '0.000389261286724' });
      });
    });

    it('overlays balances without removing tokens when v6 merge mode is used', async () => {
      const initialState: Partial<AssetsControllerState> = {
        assetsBalance: {
          [MOCK_ACCOUNT_ID]: {
            [MOCK_ASSET_ID]: { amount: '6.185173' },
            [MOCK_NATIVE_ASSET_ID]: { amount: '0.000390285791392' },
          },
        },
      };

      await withController(
        {
          state: initialState,
          remoteFeatureFlags: { assetsAccountsApiV6: true },
        },
        async ({ controller }) => {
          await controller.handleAssetsUpdate(
            {
              updateMode: 'merge',
              assetsBalance: {
                [MOCK_ACCOUNT_ID]: {
                  [MOCK_NATIVE_ASSET_ID]: { amount: '0.000389261286724' },
                },
              },
            },
            'TestSource',
          );

          expect(
            controller.state.assetsBalance[MOCK_ACCOUNT_ID]?.[MOCK_ASSET_ID],
          ).toStrictEqual({ amount: '6.185173' });
          expect(
            controller.state.assetsBalance[MOCK_ACCOUNT_ID]?.[
              MOCK_NATIVE_ASSET_ID
            ],
          ).toStrictEqual({ amount: '0.000389261286724' });
        },
      );
    });

    it('seeds missing metadata in merge mode for RPC-only chains', async () => {
      const avaxNative = 'eip155:43114/slip44:9005' as Caip19AssetId;

      await withController({ state: {} }, async ({ controller }) => {
        await controller.handleAssetsUpdate(
          {
            updateMode: 'merge',
            assetsBalance: {
              [MOCK_ACCOUNT_ID]: {
                [avaxNative]: { amount: '1.5' },
              },
            },
            assetsInfo: {
              [avaxNative]: {
                type: 'native',
                symbol: 'AVAX',
                name: 'Avalanche',
                decimals: 18,
              },
            },
          },
          'RpcDataSource',
        );

        expect(controller.state.assetsInfo[avaxNative]?.symbol).toBe('AVAX');
        expect(
          controller.state.assetsBalance[MOCK_ACCOUNT_ID]?.[avaxNative],
        ).toStrictEqual({ amount: '1.5' });
      });
    });

    it('updates balance amounts present in merge mode response', async () => {
      const initialState: Partial<AssetsControllerState> = {
        assetsBalance: {
          [MOCK_ACCOUNT_ID]: {
            [MOCK_ASSET_ID]: { amount: '1' },
          },
        },
      };

      await withController({ state: initialState }, async ({ controller }) => {
        await controller.handleAssetsUpdate(
          {
            updateMode: 'merge',
            assetsBalance: {
              [MOCK_ACCOUNT_ID]: {
                [MOCK_ASSET_ID]: { amount: '2' },
              },
            },
          },
          'TestSource',
        );

        expect(
          controller.state.assetsBalance[MOCK_ACCOUNT_ID]?.[MOCK_ASSET_ID],
        ).toStrictEqual({ amount: '2' });
      });
    });

    it('keeps existing metadata when a merge update omits it', async () => {
      const stellarMetadata = {
        spendableBalance: '8944804518',
        minimumReserveBalance: '200000000',
        decimal: 7,
      };
      const initialState: Partial<AssetsControllerState> = {
        assetsBalance: {
          [MOCK_ACCOUNT_ID]: {
            [MOCK_ASSET_ID]: { amount: '1', metadata: stellarMetadata },
          },
        },
      };

      await withController({ state: initialState }, async ({ controller }) => {
        await controller.handleAssetsUpdate(
          {
            updateMode: 'merge',
            assetsBalance: {
              [MOCK_ACCOUNT_ID]: {
                [MOCK_ASSET_ID]: { amount: '2' },
              },
            },
          },
          'TestSource',
        );

        expect(
          controller.state.assetsBalance[MOCK_ACCOUNT_ID]?.[MOCK_ASSET_ID],
        ).toStrictEqual({ amount: '2', metadata: stellarMetadata });
      });
    });

    it('replaces existing metadata when a merge update includes it', async () => {
      const initialState: Partial<AssetsControllerState> = {
        assetsBalance: {
          [MOCK_ACCOUNT_ID]: {
            [MOCK_ASSET_ID]: {
              amount: '1',
              metadata: { spendableBalance: '1', minimumReserveBalance: '1' },
            },
          },
        },
      };
      const nextMetadata = {
        spendableBalance: '2',
        minimumReserveBalance: '3',
      };

      await withController({ state: initialState }, async ({ controller }) => {
        await controller.handleAssetsUpdate(
          {
            updateMode: 'merge',
            assetsBalance: {
              [MOCK_ACCOUNT_ID]: {
                [MOCK_ASSET_ID]: { amount: '2', metadata: nextMetadata },
              },
            },
          },
          'TestSource',
        );

        expect(
          controller.state.assetsBalance[MOCK_ACCOUNT_ID]?.[MOCK_ASSET_ID],
        ).toStrictEqual({ amount: '2', metadata: nextMetadata });
      });
    });

    it('updates state from AccountActivityService:balanceUpdated', async () => {
      const arbNative = 'eip155:42161/slip44:60' as Caip19AssetId;
      const initialState: Partial<AssetsControllerState> = {
        assetsBalance: {
          [MOCK_ACCOUNT_ID]: {
            [arbNative]: { amount: '1' },
          },
        },
      };

      await withController(
        { state: initialState, clientControllerState: { isUiOpen: true } },
        async ({ controller, messenger }) => {
          // UI must be open and keyring unlocked so AccountActivityDataSource is
          // subscribed and can route balanceUpdated events to the account.
          messenger.publish(
            'ClientController:stateChange',
            { isUiOpen: true },
            [],
          );
          messenger.publish('KeyringController:unlock');
          messenger.publish(
            'AccountTreeController:initialized',
            getDefaultAccountTreeControllerState(),
          );

          messenger.publish('AccountActivityService:balanceUpdated', {
            address: '0x1234567890123456789012345678901234567890',
            chain: 'eip155:42161',
            updates: [
              {
                asset: {
                  fungible: true,
                  type: arbNative,
                  unit: 'ETH',
                  decimals: 18,
                },
                postBalance: { amount: '0x10aa6d94e80' },
                transfers: [],
              },
            ],
          });

          await waitFor(() => {
            expect(
              controller.state.assetsBalance[MOCK_ACCOUNT_ID]?.[arbNative],
            ).toStrictEqual({ amount: '0.00000114526056' });
          });
        },
      );
    });

    it('updates state with price data', async () => {
      await withController(async ({ controller }) => {
        await controller.handleAssetsUpdate(
          {
            assetsPrice: {
              [MOCK_ASSET_ID]: {
                assetPriceType: 'fungible',
                price: 1.0,
                usdPrice: 1.0,
                pricePercentChange1d: 0.5,
                lastUpdated: Date.now(),
              },
            },
          },
          'TestSource',
        );

        expect(controller.state.assetsPrice[MOCK_ASSET_ID]).toBeDefined();
        expect(
          (controller.state.assetsPrice[MOCK_ASSET_ID] as { price: number })
            .price,
        ).toBe(1.0);
      });
    });

    it('reconciles market stats after a state update', async () => {
      const reconcile = vi
        .spyOn(PriceDataSource.prototype, 'reconcileMarketStreams')
        .mockResolvedValue(undefined);

      try {
        await withController(async ({ controller }) => {
          reconcile.mockClear();

          await controller.handleAssetsUpdate(
            {
              assetsBalance: {
                [MOCK_ACCOUNT_ID]: {
                  [MOCK_ASSET_ID]: { amount: '1' },
                },
              },
              assetsPrice: {
                [MOCK_ASSET_ID]: {
                  assetPriceType: 'fungible',
                  price: 1,
                  usdPrice: 1,
                  lastUpdated: 1,
                  wssSupport: true,
                },
              },
            },
            'TestSource',
          );

          expect(reconcile).toHaveBeenCalledTimes(1);
        });
      } finally {
        reconcile.mockRestore();
      }
    });

    it('reconciles market stats after a price-only update', async () => {
      const reconcile = vi
        .spyOn(PriceDataSource.prototype, 'reconcileMarketStreams')
        .mockResolvedValue(undefined);

      try {
        await withController(async ({ controller }) => {
          reconcile.mockClear();

          await controller.handleAssetsUpdate(
            {
              assetsPrice: {
                [MOCK_ASSET_ID]: {
                  assetPriceType: 'fungible',
                  price: 1,
                  usdPrice: 1,
                  lastUpdated: 1,
                  wssSupport: true,
                },
              },
            },
            'PriceDataSource',
          );

          expect(reconcile).toHaveBeenCalledTimes(1);
        });
      } finally {
        reconcile.mockRestore();
      }
    });

    it('does not wait for market stats to reconcile before the update resolves', async () => {
      const reconcile = vi
        .spyOn(PriceDataSource.prototype, 'reconcileMarketStreams')
        .mockReturnValue(new Promise<void>(() => undefined));

      try {
        await withController(async ({ controller }) => {
          await controller.handleAssetsUpdate(
            {
              assetsBalance: {
                [MOCK_ACCOUNT_ID]: {
                  [MOCK_ASSET_ID]: { amount: '1' },
                },
              },
            },
            'TestSource',
          );

          expect(reconcile).toHaveBeenCalled();
        });
      } finally {
        reconcile.mockRestore();
      }
    });

    it('keeps the update when market stats fail to reconcile', async () => {
      const reconcile = vi
        .spyOn(PriceDataSource.prototype, 'reconcileMarketStreams')
        .mockRejectedValue(new Error('socket down'));

      try {
        await withController(async ({ controller }) => {
          await controller.handleAssetsUpdate(
            {
              assetsBalance: {
                [MOCK_ACCOUNT_ID]: {
                  [MOCK_ASSET_ID]: { amount: '1' },
                },
              },
            },
            'TestSource',
          );

          expect(
            controller.state.assetsBalance[MOCK_ACCOUNT_ID]?.[MOCK_ASSET_ID],
          ).toStrictEqual({ amount: '1' });
        });
      } finally {
        reconcile.mockRestore();
      }
    });
  });

  describe('syncAssetsPrices', () => {
    it('is exposed as the AssetsController:syncAssetsPrices messenger action', async () => {
      const fetchedPrice = {
        assetPriceType: 'fungible' as const,
        price: 1.25,
        usdPrice: 1.25,
        lastUpdated: 123,
      };
      const fetchSpy = vi
        .spyOn(PriceDataSource.prototype, 'fetchAssetPrices')
        .mockResolvedValue({
          [MOCK_ASSET_ID]: fetchedPrice,
        });

      await withController(async ({ controller, messenger }) => {
        await messenger.call('AssetsController:syncAssetsPrices', [
          MOCK_ASSET_ID,
        ]);

        expect(fetchSpy).toHaveBeenCalledWith([MOCK_ASSET_ID]);
        expect(controller.state.assetsPrice[MOCK_ASSET_ID]).toStrictEqual(
          fetchedPrice,
        );
      });

      fetchSpy.mockRestore();
    });

    it('returns without fetching prices when basic functionality is off', async () => {
      const fetchSpy = vi
        .spyOn(PriceDataSource.prototype, 'fetchAssetPrices')
        .mockResolvedValue({
          [MOCK_ASSET_ID]: {
            assetPriceType: 'fungible',
            price: 1.25,
            usdPrice: 1.25,
            lastUpdated: 123,
          },
        });

      await withController(
        { isBasicFunctionality: () => false },
        async ({ controller, messenger }) => {
          await messenger.call('AssetsController:syncAssetsPrices', [
            MOCK_ASSET_ID,
          ]);

          expect(fetchSpy).not.toHaveBeenCalled();
          expect(controller.state.assetsPrice[MOCK_ASSET_ID]).toBeUndefined();
        },
      );

      fetchSpy.mockRestore();
    });
  });

  describe('setSelectedCurrency', () => {
    it('updates selectedCurrency in state', async () => {
      await withController(({ controller }) => {
        expect(controller.state.selectedCurrency).toBe('usd');

        controller.setSelectedCurrency('eur');
        expect(controller.state.selectedCurrency).toBe('eur');

        controller.setSelectedCurrency('gbp');
        expect(controller.state.selectedCurrency).toBe('gbp');
      });
    });

    it('returns early when new currency is same as current', async () => {
      await withController(({ controller }) => {
        expect(controller.state.selectedCurrency).toBe('usd');

        const refreshSpy = vi.spyOn(controller, 'syncAssetsPrices');

        controller.setSelectedCurrency('usd');

        expect(controller.state.selectedCurrency).toBe('usd');
        expect(refreshSpy).not.toHaveBeenCalled();

        refreshSpy.mockRestore();
      });
    });

    it('refreshes prices for held assets when the currency changes', async () => {
      const mockAssetId2 =
        'eip155:1/erc20:0x6B175474E89094C44Da98b954EedeAC495271d0F' as Caip19AssetId;
      const initialState: Partial<AssetsControllerState> = {
        assetsBalance: {
          [MOCK_ACCOUNT_ID]: {
            [MOCK_ASSET_ID]: { amount: '1000000' },
            [mockAssetId2]: { amount: '2000000' },
          },
        },
      };

      await withController({ state: initialState }, ({ controller }) => {
        const refreshSpy = vi
          .spyOn(controller, 'syncAssetsPrices')
          .mockResolvedValue(undefined);

        controller.setSelectedCurrency('eur');

        expect(refreshSpy).toHaveBeenCalledWith([MOCK_ASSET_ID, mockAssetId2]);

        refreshSpy.mockRestore();
      });
    });

    it('reopens market-stats channels after the new prices are stored', async () => {
      let resolveSync: () => void = () => undefined;
      const sync = new Promise<void>((resolve) => {
        resolveSync = resolve;
      });
      const resubscribe = vi
        .spyOn(PriceDataSource.prototype, 'resubscribeForCurrencyChange')
        .mockResolvedValue(undefined);
      const initialState: Partial<AssetsControllerState> = {
        assetsBalance: {
          [MOCK_ACCOUNT_ID]: {
            [MOCK_ASSET_ID]: { amount: '1' },
          },
        },
      };

      try {
        await withController(
          { state: initialState },
          async ({ controller }) => {
            vi.spyOn(controller, 'syncAssetsPrices').mockReturnValue(sync);

            controller.setSelectedCurrency('eur');

            expect(resubscribe).not.toHaveBeenCalled();

            resolveSync();
            await waitFor(() => {
              expect(resubscribe).toHaveBeenCalledTimes(1);
            });
          },
        );
      } finally {
        resubscribe.mockRestore();
      }
    });

    it('skips reopening channels when the currency changes again before prices return', async () => {
      let resolveEur: () => void = () => undefined;
      let resolveGbp: () => void = () => undefined;
      const eurSync = new Promise<void>((resolve) => {
        resolveEur = resolve;
      });
      const gbpSync = new Promise<void>((resolve) => {
        resolveGbp = resolve;
      });
      const resubscribe = vi
        .spyOn(PriceDataSource.prototype, 'resubscribeForCurrencyChange')
        .mockResolvedValue(undefined);
      const initialState: Partial<AssetsControllerState> = {
        assetsBalance: {
          [MOCK_ACCOUNT_ID]: {
            [MOCK_ASSET_ID]: { amount: '1' },
          },
        },
      };

      try {
        await withController(
          { state: initialState },
          async ({ controller }) => {
            vi.spyOn(controller, 'syncAssetsPrices')
              .mockReturnValueOnce(eurSync)
              .mockReturnValueOnce(gbpSync);

            controller.setSelectedCurrency('eur');
            controller.setSelectedCurrency('gbp');

            resolveEur();
            await waitUntilStable(() => resubscribe.mock.calls.length);

            expect(resubscribe).not.toHaveBeenCalled();

            resolveGbp();
            await waitFor(() => {
              expect(resubscribe).toHaveBeenCalledTimes(1);
            });
          },
        );
      } finally {
        resubscribe.mockRestore();
      }
    });

    it('does not call getAssets when isBasicFunctionality is false', async () => {
      const initialState: Partial<AssetsControllerState> = {
        assetsBalance: {
          [MOCK_ACCOUNT_ID]: {
            [MOCK_ASSET_ID]: { amount: '1' },
          },
        },
      };

      await withController(
        { state: initialState, isBasicFunctionality: () => false },
        ({ controller }) => {
          const refreshSpy = vi.spyOn(controller, 'syncAssetsPrices');

          controller.setSelectedCurrency('eur');

          expect(controller.state.selectedCurrency).toBe('eur');
          expect(refreshSpy).not.toHaveBeenCalled();

          refreshSpy.mockRestore();
        },
      );
    });
  });

  describe('events', () => {
    it('force refreshes assets when transaction is confirmed', async () => {
      await withController(async ({ controller, messenger }) => {
        const getAssetsSpy = vi
          .spyOn(controller, 'getAssets')
          .mockResolvedValue({});

        messenger.publish(
          'TransactionController:transactionConfirmed',
          MOCK_EVM_TX,
        );

        await waitFor(() => {
          expect(getAssetsSpy).toHaveBeenCalledWith(
            [expect.objectContaining({ id: MOCK_ACCOUNT_ID })],
            {
              chainIds: ['eip155:42161'],
              forceUpdate: true,
              bypassServerCache: true,
            },
          );
        });

        getAssetsSpy.mockRestore();
      });
    });

    it('force refreshes assets when unapproved transaction is added', async () => {
      await withController(async ({ controller, messenger }) => {
        const getAssetsSpy = vi
          .spyOn(controller, 'getAssets')
          .mockResolvedValue({});

        messenger.publish(
          'TransactionController:unapprovedTransactionAdded',
          MOCK_EVM_TX,
        );

        await waitFor(() => {
          expect(getAssetsSpy).toHaveBeenCalledWith(
            [expect.objectContaining({ id: MOCK_ACCOUNT_ID })],
            {
              chainIds: ['eip155:42161'],
              forceUpdate: true,
              bypassServerCache: true,
            },
          );
        });

        getAssetsSpy.mockRestore();
      });
    });

    it('force refreshes assets with server cache bypass when a non-EVM transaction is confirmed', async () => {
      await withController(async ({ controller, messenger }) => {
        const getAssetsSpy = vi
          .spyOn(controller, 'getAssets')
          .mockResolvedValue({});

        messenger.publish(
          'MultichainTransactionsController:transactionConfirmed',
          createMockKeyringTransaction({
            chain: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
            account: MOCK_ACCOUNT_ID,
          }),
        );

        await waitFor(() => {
          expect(getAssetsSpy).toHaveBeenCalledWith(
            [expect.objectContaining({ id: MOCK_ACCOUNT_ID })],
            {
              chainIds: ['solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp'],
              forceUpdate: true,
              bypassServerCache: true,
            },
          );
        });
      });
    });

    it('does not force refresh assets for a non-EVM transaction from a non-selected account', async () => {
      await withController(async ({ controller, messenger }) => {
        const getAssetsSpy = vi
          .spyOn(controller, 'getAssets')
          .mockResolvedValue({});

        messenger.publish(
          'MultichainTransactionsController:transactionConfirmed',
          createMockKeyringTransaction({
            chain: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
            account: 'some-other-account-id',
          }),
        );

        // The subscriber decides synchronously whether to call getAssets, so
        // no waiting is needed before asserting it was skipped.
        expect(getAssetsSpy).not.toHaveBeenCalled();
      });
    });

    it('does not force refresh assets for a non-EVM transaction on an AccountActivity-active chain', async () => {
      await withController(async ({ controller, messenger }) => {
        const getAssetsSpy = vi
          .spyOn(controller, 'getAssets')
          .mockResolvedValue({});

        messenger.publish('AccountActivityService:statusChanged', {
          chainIds: ['solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp'],
          status: 'up',
        });

        messenger.publish(
          'MultichainTransactionsController:transactionConfirmed',
          createMockKeyringTransaction({
            chain: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
            account: MOCK_ACCOUNT_ID,
          }),
        );

        expect(getAssetsSpy).not.toHaveBeenCalled();
      });
    });

    it('force refreshes assets for a non-EVM transaction once the AccountActivity chain goes down', async () => {
      await withController(async ({ controller, messenger }) => {
        const getAssetsSpy = vi
          .spyOn(controller, 'getAssets')
          .mockResolvedValue({});

        messenger.publish('AccountActivityService:statusChanged', {
          chainIds: ['solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp'],
          status: 'up',
        });

        messenger.publish('AccountActivityService:statusChanged', {
          chainIds: ['solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp'],
          status: 'down',
        });

        messenger.publish(
          'MultichainTransactionsController:transactionConfirmed',
          createMockKeyringTransaction({
            chain: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
            account: MOCK_ACCOUNT_ID,
          }),
        );

        await waitFor(() => {
          expect(getAssetsSpy).toHaveBeenCalledWith(
            [expect.objectContaining({ id: MOCK_ACCOUNT_ID })],
            {
              chainIds: ['solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp'],
              forceUpdate: true,
              bypassServerCache: true,
            },
          );
        });
      });
    });

    it('does not force refresh assets for a non-EVM transaction with an invalid chain', async () => {
      await withController(async ({ controller, messenger }) => {
        const getAssetsSpy = vi
          .spyOn(controller, 'getAssets')
          .mockResolvedValue({});

        messenger.publish(
          'MultichainTransactionsController:transactionConfirmed',
          createMockKeyringTransaction({
            chain: 'not-a-caip-chain' as KeyringTransaction['chain'],
            account: MOCK_ACCOUNT_ID,
          }),
        );

        expect(getAssetsSpy).not.toHaveBeenCalled();
      });
    });

    it('does not force refresh assets on transaction events for AccountActivity-active chains', async () => {
      await withController(async ({ controller, messenger }) => {
        const getAssetsSpy = vi
          .spyOn(controller, 'getAssets')
          .mockResolvedValue({});

        messenger.publish('AccountActivityService:statusChanged', {
          chainIds: ['eip155:42161'],
          status: 'up',
        });

        messenger.publish(
          'TransactionController:unapprovedTransactionAdded',
          MOCK_EVM_TX,
        );
        messenger.publish(
          'TransactionController:transactionConfirmed',
          MOCK_EVM_TX,
        );

        await waitUntilStable(() => [getAssetsSpy.mock.calls.length]);

        expect(getAssetsSpy).not.toHaveBeenCalled();

        getAssetsSpy.mockRestore();
      });
    });

    it('publishes balanceChanged event when balance updates', async () => {
      await withController(async ({ controller, messenger }) => {
        const balanceChangedHandler = vi.fn();
        messenger.subscribe(
          'AssetsController:balanceChanged',
          balanceChangedHandler,
        );

        await controller.handleAssetsUpdate(
          {
            assetsBalance: {
              [MOCK_ACCOUNT_ID]: {
                [MOCK_ASSET_ID]: { amount: '1000000' },
              },
            },
          },
          'TestSource',
        );

        expect(balanceChangedHandler).toHaveBeenCalledWith({
          accountId: MOCK_ACCOUNT_ID,
          assetId: MOCK_ASSET_ID,
          previousAmount: '0',
          newAmount: '1000000',
        });
      });
    });

    it('does not publish balanceChanged when balance unchanged', async () => {
      const initialState: Partial<AssetsControllerState> = {
        assetsBalance: {
          [MOCK_ACCOUNT_ID]: {
            [MOCK_ASSET_ID]: { amount: '1000000' },
          },
        },
      };

      await withController(
        { state: initialState },
        async ({ controller, messenger }) => {
          const balanceChangedHandler = vi.fn();
          messenger.subscribe(
            'AssetsController:balanceChanged',
            balanceChangedHandler,
          );

          await controller.handleAssetsUpdate(
            {
              assetsBalance: {
                [MOCK_ACCOUNT_ID]: {
                  [MOCK_ASSET_ID]: { amount: '1000000' },
                },
              },
            },
            'TestSource',
          );

          expect(balanceChangedHandler).not.toHaveBeenCalled();
        },
      );
    });

    it('does not emit stateChange when a data source re-reports the same balance', async () => {
      // Seed the native and default tracked assets too: the controller
      // backfills zero-balance entries for any account missing them, and that
      // first backfill is itself a real (one-time) state change. Seeding them
      // here isolates what this test actually checks — a repeated,
      // otherwise-identical response.
      const initialState: Partial<AssetsControllerState> = {
        assetsBalance: {
          [MOCK_ACCOUNT_ID]: {
            [MOCK_ASSET_ID]: { amount: '1000000' },
            [MOCK_NATIVE_ASSET_ID]: { amount: '0' },
            [MOCK_DEFAULT_TRACKED_ASSET_ID]: { amount: '0' },
          },
        },
      };

      await withController(
        { state: initialState },
        async ({ controller, messenger }) => {
          const stateChangeHandler = vi.fn();
          messenger.subscribe(
            'AssetsController:stateChange',
            stateChangeHandler,
          );

          await controller.handleAssetsUpdate(
            {
              assetsBalance: {
                [MOCK_ACCOUNT_ID]: {
                  [MOCK_ASSET_ID]: { amount: '1000000' },
                },
              },
            },
            'TestSource',
          );

          expect(stateChangeHandler).not.toHaveBeenCalled();
        },
      );
    });

    it('emits stateChange when a balance genuinely changes', async () => {
      const initialState: Partial<AssetsControllerState> = {
        assetsBalance: {
          [MOCK_ACCOUNT_ID]: {
            [MOCK_ASSET_ID]: { amount: '1000000' },
          },
        },
      };

      await withController(
        { state: initialState },
        async ({ controller, messenger }) => {
          const stateChangeHandler = vi.fn();
          messenger.subscribe(
            'AssetsController:stateChange',
            stateChangeHandler,
          );

          await controller.handleAssetsUpdate(
            {
              assetsBalance: {
                [MOCK_ACCOUNT_ID]: {
                  [MOCK_ASSET_ID]: { amount: '2000000' },
                },
              },
            },
            'TestSource',
          );

          expect(stateChangeHandler).toHaveBeenCalled();
        },
      );
    });

    it('does not emit stateChange when a data source re-reports the same metadata', async () => {
      const initialState: Partial<AssetsControllerState> = {
        assetsInfo: {
          [MOCK_ASSET_ID]: {
            type: 'erc20',
            symbol: 'USDC',
            name: 'USD Coin',
            decimals: 6,
          },
        },
      };

      await withController(
        { state: initialState, isBasicFunctionality: () => false },
        async ({ controller, messenger }) => {
          const stateChangeHandler = vi.fn();
          messenger.subscribe(
            'AssetsController:stateChange',
            stateChangeHandler,
          );

          await controller.handleAssetsUpdate(
            {
              assetsInfo: {
                [MOCK_ASSET_ID]: {
                  type: 'erc20',
                  symbol: 'USDC',
                  name: 'USD Coin',
                  decimals: 6,
                },
              },
            },
            'TestSource',
          );

          expect(stateChangeHandler).not.toHaveBeenCalled();
        },
      );
    });

    it('emits stateChange when metadata genuinely changes', async () => {
      const initialState: Partial<AssetsControllerState> = {
        assetsInfo: {
          [MOCK_ASSET_ID]: {
            type: 'erc20',
            symbol: 'USDC',
            name: 'USD Coin',
            decimals: 6,
          },
        },
      };

      await withController(
        { state: initialState, isBasicFunctionality: () => false },
        async ({ controller, messenger }) => {
          const stateChangeHandler = vi.fn();
          messenger.subscribe(
            'AssetsController:stateChange',
            stateChangeHandler,
          );

          await controller.handleAssetsUpdate(
            {
              assetsInfo: {
                [MOCK_ASSET_ID]: {
                  type: 'erc20',
                  symbol: 'USDC',
                  name: 'USD Coin',
                  decimals: 6,
                  image: 'https://example.com/usdc.png',
                },
              },
            },
            'TestSource',
          );

          expect(stateChangeHandler).toHaveBeenCalled();
        },
      );
    });

    it('does not emit stateChange when a data source re-reports the same price', async () => {
      const initialState: Partial<AssetsControllerState> = {
        assetsPrice: {
          [MOCK_ASSET_ID]: fungiblePrice(2, 123),
        },
      };

      await withController(
        { state: initialState },
        async ({ controller, messenger }) => {
          const stateChangeHandler = vi.fn();
          messenger.subscribe(
            'AssetsController:stateChange',
            stateChangeHandler,
          );

          await controller.handleAssetsUpdate(
            {
              assetsPrice: {
                [MOCK_ASSET_ID]: fungiblePrice(2, 123),
              },
            },
            'TestSource',
          );

          expect(stateChangeHandler).not.toHaveBeenCalled();
        },
      );
    });

    it('emits stateChange when a price genuinely changes', async () => {
      const initialState: Partial<AssetsControllerState> = {
        assetsPrice: {
          [MOCK_ASSET_ID]: fungiblePrice(2, 123),
        },
      };

      await withController(
        { state: initialState },
        async ({ controller, messenger }) => {
          const stateChangeHandler = vi.fn();
          messenger.subscribe(
            'AssetsController:stateChange',
            stateChangeHandler,
          );

          await controller.handleAssetsUpdate(
            {
              assetsPrice: {
                [MOCK_ASSET_ID]: fungiblePrice(3, 456),
              },
            },
            'TestSource',
          );

          expect(stateChangeHandler).toHaveBeenCalled();
        },
      );
    });
  });

  describe('keyring lifecycle', () => {
    it('does not start tracking on unlock until the account tree is initialized', async () => {
      await withController(async ({ controller, messenger }) => {
        const getAssetsSpy = vi.spyOn(controller, 'getAssets');

        messenger.publish('KeyringController:unlock');
        await waitUntilStable(() => [getAssetsSpy.mock.calls.length]);

        expect(getAssetsSpy).not.toHaveBeenCalled();
        getAssetsSpy.mockRestore();
      });
    });

    it('stops tracking on keyring lock', async () => {
      await withController(async ({ messenger }) => {
        await activateTracking(messenger);

        messenger.publish('KeyringController:lock');

        expect(true).toBe(true);
      });
    });

    it('invokes trace with first init fetch trace request on unlock', async () => {
      const parentSpan = { id: 'assets-full-fetch' };
      const traceMock = vi
        .fn()
        .mockImplementation(
          async (
            request: TraceRequest,
            fn?: (context?: unknown) => unknown,
          ) => {
            if (fn) {
              // Parent spans (with callback work) provide context for nesting.
              return fn(
                request.parentContext === undefined ? parentSpan : undefined,
              );
            }
            return;
          },
        );
      const trace = traceMock as unknown as TraceCallback;

      await withController(
        {
          clientControllerState: { isUiOpen: true },
          controllerOptions: { trace },
        },
        async ({ messenger }) => {
          // UI must be open and keyring unlocked for asset tracking to run
          messenger.publish(
            'ClientController:stateChange',
            { isUiOpen: true },
            [],
          );
          messenger.publish('KeyringController:unlock');
          messenger.publish(
            'AccountTreeController:initialized',
            getDefaultAccountTreeControllerState(),
          );

          await waitFor(() => {
            const firstInitFetchCalls = traceMock.mock.calls.filter(
              (call) =>
                (call[0] as TraceRequest).name ===
                'AssetsControllerFirstInitFetch',
            );
            expect(firstInitFetchCalls).toHaveLength(1);
            const [request] = firstInitFetchCalls[0];
            expect(request).toMatchObject({
              name: 'AssetsControllerFirstInitFetch',
              data: expect.objectContaining({
                duration_ms: expect.any(Number),
                chain_ids: expect.any(String),
              }),
              tags: expect.objectContaining({
                controller: 'AssetsController',
                duration_ms: expect.any(Number),
              }),
              startTime: expect.any(Number),
              parentContext: parentSpan,
            });
            const {
              duration_ms: durationMs,
              chain_ids: chainIds,
              ...durationByDataSource
            } = request.data ?? {};
            expect(durationMs).toBeGreaterThanOrEqual(0);
            expect(typeof chainIds).toBe('string');
            expect(typeof durationByDataSource).toBe('object');

            const fullFetchCalls = traceMock.mock.calls.filter(
              (call) => (call[0] as TraceRequest).name === 'AssetsFullFetch',
            );
            expect(fullFetchCalls.length).toBeGreaterThan(0);
            expect(fullFetchCalls[0][0]).toMatchObject({
              data: expect.objectContaining({
                duration_ms: expect.any(Number),
              }),
              tags: expect.objectContaining({
                duration_ms: expect.any(Number),
              }),
              startTime: expect.any(Number),
              parentContext: parentSpan,
            });

            const timingCalls = traceMock.mock.calls.filter(
              (call) =>
                (call[0] as TraceRequest).name === 'AssetsDataSourceTiming',
            );
            expect(timingCalls.length).toBeGreaterThan(0);
            for (const [timingRequest] of timingCalls) {
              expect(timingRequest).toMatchObject({
                parentContext: parentSpan,
              });
            }
          });
        },
      );
    });

    it('replaces pre-lock balances on unlock with a full Accounts API v6 snapshot', async () => {
      const fetchV6MultiAccountBalances = vi.fn().mockResolvedValue({
        balances: [
          {
            accountId: 'eip155:1:0x1234567890123456789012345678901234567890',
            object: 'token',
            type: 'native',
            assetId: MOCK_NATIVE_ASSET_ID,
            balance: '2',
          },
        ],
        unprocessedNetworks: [],
        unprocessedIncludeAssetIds: [],
      });

      const queryApiClient = {
        ...createMockQueryApiClient(),
        accounts: {
          fetchV2SupportedNetworks: vi.fn().mockResolvedValue({
            fullSupport: [1],
            partialSupport: [],
          }),
          fetchV6MultiAccountBalances,
          fetchV5MultiAccountBalances: vi.fn().mockResolvedValue({
            balances: [],
            unprocessedNetworks: [],
          }),
        },
      } as unknown as ApiPlatformClient;

      await withController(
        {
          clientControllerState: { isUiOpen: true },
          queryApiClient,
          remoteFeatureFlags: { assetsAccountsApiV6: true },
          state: {
            assetsBalance: {
              [MOCK_ACCOUNT_ID]: {
                [MOCK_ASSET_ID]: { amount: '100' },
                [MOCK_NATIVE_ASSET_ID]: { amount: '0.5' },
              },
            },
          },
        },
        async ({ controller, messenger }) => {
          messenger.publish(
            'ClientController:stateChange',
            { isUiOpen: true },
            [],
          );
          messenger.publish('KeyringController:unlock');
          messenger.publish(
            'AccountTreeController:initialized',
            getDefaultAccountTreeControllerState(),
          );

          await waitFor(() => {
            expect(
              controller.state.assetsBalance[MOCK_ACCOUNT_ID]?.[MOCK_ASSET_ID],
            ).toBeUndefined();
            expect(
              controller.state.assetsBalance[MOCK_ACCOUNT_ID]?.[
                MOCK_NATIVE_ASSET_ID
              ],
            ).toStrictEqual({ amount: '2' });
          });
        },
      );
    });

    it('invokes first-init fetch trace only once per session until lock', async () => {
      const traceMock = vi
        .fn()
        .mockImplementation(
          async (_request: TraceRequest, fn?: (context?: unknown) => unknown) =>
            fn?.(),
        );
      const trace = traceMock as unknown as TraceCallback;

      await withController(
        {
          clientControllerState: { isUiOpen: true },
          controllerOptions: { trace },
        },
        async ({ controller, messenger }) => {
          // UI must be open, keyring unlocked, and account tree ready
          messenger.publish(
            'ClientController:stateChange',
            { isUiOpen: true },
            [],
          );
          messenger.publish('KeyringController:unlock');
          messenger.publish(
            'AccountTreeController:initialized',
            getDefaultAccountTreeControllerState(),
          );
          await waitFor(() => {
            const firstInitFetchCalls = traceMock.mock.calls.filter(
              (call) =>
                (call[0] as TraceRequest).name ===
                'AssetsControllerFirstInitFetch',
            );
            expect(firstInitFetchCalls).toHaveLength(1);
          });

          messenger.publish('KeyringController:unlock');
          await waitUntilStable(() => [
            traceMock.mock.calls.filter(
              (call) =>
                (call[0] as TraceRequest).name ===
                'AssetsControllerFirstInitFetch',
            ).length,
            traceMock.mock.calls.filter(
              (call) => (call[0] as TraceRequest).name === 'AssetsFullFetch',
            ).length,
            traceMock.mock.calls.filter(
              (call) =>
                (call[0] as TraceRequest).name === 'AssetsDataSourceTiming',
            ).length,
          ]);

          const firstInitFetchCalls = traceMock.mock.calls.filter(
            (call) =>
              (call[0] as TraceRequest).name ===
              'AssetsControllerFirstInitFetch',
          );
          expect(firstInitFetchCalls).toHaveLength(1);

          const fullFetchCallsBefore = traceMock.mock.calls.filter(
            (call) => (call[0] as TraceRequest).name === 'AssetsFullFetch',
          ).length;
          const timingCallsBefore = traceMock.mock.calls.filter(
            (call) =>
              (call[0] as TraceRequest).name === 'AssetsDataSourceTiming',
          ).length;

          // Later force updates must not emit pipeline spans (unlock-only tracing).
          await controller.getAssets([createMockInternalAccount()], {
            forceUpdate: true,
          });

          const fullFetchCallsAfter = traceMock.mock.calls.filter(
            (call) => (call[0] as TraceRequest).name === 'AssetsFullFetch',
          ).length;
          const timingCallsAfter = traceMock.mock.calls.filter(
            (call) =>
              (call[0] as TraceRequest).name === 'AssetsDataSourceTiming',
          ).length;

          expect(fullFetchCallsAfter).toBe(fullFetchCallsBefore);
          expect(timingCallsAfter).toBe(timingCallsBefore);
        },
      );
    });

    it('does not run the startup refresh twice if a second start trigger fires before the first getAssets resolves', async () => {
      await withController(
        { clientControllerState: { isUiOpen: true } },
        async ({ controller, messenger }) => {
          let resolveGetAssets: (() => void) | undefined;
          const getAssetsSpy = vi
            .spyOn(controller, 'getAssets')
            .mockImplementation(
              () =>
                new Promise((resolve) => {
                  resolveGetAssets = (): void => resolve({});
                }),
            );
          // First trigger: unlock + account tree ready. #start() kicks off
          // #runStartupRefresh(), whose forced getAssets() call is still
          // pending (it never resolves until we call resolveGetAssets below).
          messenger.publish('KeyringController:unlock');
          messenger.publish(
            'AccountTreeController:initialized',
            getDefaultAccountTreeControllerState(),
          );
          await waitFor(() => {
            expect(getAssetsSpy).toHaveBeenCalledTimes(1);
          });

          // Second, independent trigger fires while the first getAssets()
          // call is still in flight — #activeSubscriptions is still empty at
          // this point, so only the in-flight guard can prevent a duplicate
          // #runStartupRefresh() (and its own forced getAssets() call).
          messenger.publish(
            'ClientController:stateChange',
            { isUiOpen: true },
            [],
          );
          await waitUntilStable(() => [getAssetsSpy.mock.calls.length]);

          expect(getAssetsSpy).toHaveBeenCalledTimes(1);

          resolveGetAssets?.();
          await waitUntilStable(() => [getAssetsSpy.mock.calls.length]);

          // The startup refresh remains a single getAssets call. Prices are
          // fetched inside that pipeline pass.
          expect(getAssetsSpy).toHaveBeenCalledTimes(1);
          expect(getAssetsSpy).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ forceUpdate: true }),
          );
          getAssetsSpy.mockRestore();
        },
      );
    });
  });

  describe('subscribeAssetsPrice', () => {
    it('completes without error when data sources are not initialized', async () => {
      await withController(async ({ controller }) => {
        const accounts = [createMockInternalAccount()];
        expect(() => {
          controller.subscribeAssetsPrice(accounts, ['eip155:1']);
        }).not.toThrow();
      });
    });
  });

  describe('unsubscribeAssetsPrice', () => {
    it('completes without error when no subscription exists', async () => {
      await withController(async ({ controller }) => {
        controller.subscribeAssetsPrice(
          [createMockInternalAccount()],
          ['eip155:1'],
        );
        expect(() => controller.unsubscribeAssetsPrice()).not.toThrow();
      });
    });

    it('does nothing when no subscription exists', async () => {
      await withController(async ({ controller }) => {
        // Should not throw when no subscription exists
        controller.unsubscribeAssetsPrice();

        expect(controller.state).toBeDefined();
      });
    });
  });

  describe('destroy', () => {
    it('cleans up resources', async () => {
      await withController(async ({ controller }) => {
        controller.destroy();

        // Should not throw - just verify it completes
        expect(true).toBe(true);
      });
    });

    it('unregisters action handlers', async () => {
      await withController(async ({ controller, messenger }) => {
        controller.destroy();

        // Action handlers should be unregistered
        expect(() => {
          // The handler is unregistered, so calling it should throw
          messenger
            .call('AssetsController:getAssets', [createMockInternalAccount()])
            .catch(() => undefined);
        }).toThrow(
          'A handler for AssetsController:getAssets has not been registered',
        );
      });
    });
  });

  describe('network changes', () => {
    it('handles enabled networks change', async () => {
      await withController(async ({ messenger }) => {
        messenger.publish(
          'NetworkEnablementController:stateChange',
          {
            enabledNetworkMap: {
              eip155: {
                '0x1': true,
                '0x89': true,
              },
            },
            nativeAssetIdentifiers: {
              'eip155:1': 'eip155:1/slip44:60',
              'eip155:137': 'eip155:137/slip44:966',
            },
          },
          [],
        );

        expect(true).toBe(true);
      });
    });

    it('prices a default tracked asset seeded when a chain is enabled', async () => {
      const [lineaMusd] = getDefaultTrackedAssetsForChain('eip155:59144');

      await withController(async ({ controller, messenger }) => {
        await activateTracking(messenger);

        messenger.publish(
          'NetworkEnablementController:stateChange',
          {
            enabledNetworkMap: {
              eip155: { '0x1': true },
            },
            nativeAssetIdentifiers: {
              'eip155:1': 'eip155:1/slip44:60',
            },
          },
          [],
        );

        let musdPresentAtPriceFetch: boolean | undefined;
        const fetchSpy = vi
          .spyOn(PriceDataSource.prototype, 'fetch')
          .mockImplementation(async () => {
            musdPresentAtPriceFetch ??= Boolean(
              controller.state.assetsBalance[MOCK_ACCOUNT_ID]?.[lineaMusd],
            );
            return {};
          });

        try {
          messenger.publish(
            'NetworkEnablementController:stateChange',
            {
              enabledNetworkMap: {
                eip155: { '0x1': true, '0xe708': true },
              },
              nativeAssetIdentifiers: {
                'eip155:1': 'eip155:1/slip44:60',
              },
            },
            [],
          );

          // The price poll snapshots state synchronously on an existing
          // subscription, before this handler yields.
          expect(fetchSpy).toHaveBeenCalled();
          expect(musdPresentAtPriceFetch).toBe(true);
          expect(
            controller.state.assetsBalance[MOCK_ACCOUNT_ID]?.[lineaMusd],
          ).toStrictEqual({ amount: '0' });
        } finally {
          fetchSpy.mockRestore();
        }
      });
    });

    it('seeds a zero native balance for a Solana account with no assets', async () => {
      // The Accounts API returns nothing at all for an account that holds no
      // assets — not even a zero native balance — so the controller has to
      // supply SOL itself, the same way it supplies ETH on EVM.
      const solanaChainId = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
      const solanaNativeAssetId =
        `${solanaChainId}/slip44:501` as Caip19AssetId;
      const solanaAccountId = 'mock-solana-account-id';

      await withController(
        async ({ controller, messenger, getSelectedAccountsMock }) => {
          getSelectedAccountsMock.mockReturnValue([
            createMockInternalAccount({
              id: solanaAccountId,
              address: 'FhRuTg4d2vbVbY1AhPWFGaJgMxNWUxUJUcNhjT5rFQZg',
              type: 'solana:data-account',
              scopes: [solanaChainId],
            }),
          ]);

          messenger.publish(
            'NetworkEnablementController:stateChange',
            {
              enabledNetworkMap: {
                eip155: { '0x1': true },
                solana: { [solanaChainId]: true },
              },
              nativeAssetIdentifiers: {},
            },
            [],
          );

          await waitFor(() => {
            expect(
              controller.state.assetsBalance[solanaAccountId]?.[
                solanaNativeAssetId
              ],
            ).toStrictEqual({ amount: '0' });
          });
        },
      );
    });

    it('seeds a Stellar native with zero spendable and reserve metadata when the account has no assets', async () => {
      const stellarChainId = 'stellar:pubnet';
      const stellarNativeAssetId =
        `${stellarChainId}/slip44:148` as Caip19AssetId;
      const stellarAccountId = 'mock-stellar-account-id';

      await withController(
        async ({ controller, messenger, getSelectedAccountsMock }) => {
          getSelectedAccountsMock.mockReturnValue([
            createMockInternalAccount({
              id: stellarAccountId,
              address:
                'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
              type: 'stellar:account',
              scopes: [stellarChainId],
            }),
          ]);

          messenger.publish(
            'NetworkEnablementController:stateChange',
            {
              enabledNetworkMap: {
                eip155: { '0x1': true },
                stellar: { [stellarChainId]: true },
              },
              nativeAssetIdentifiers: {},
            },
            [],
          );

          await waitFor(() => {
            expect(
              controller.state.assetsBalance[stellarAccountId]?.[
                stellarNativeAssetId
              ],
            ).toStrictEqual({
              amount: '0',
              metadata: {
                minimumReserveBalance: '0',
                spendableBalance: '0',
              },
            });
          });
        },
      );
    });

    it('handles network being disabled', async () => {
      await withController(async ({ messenger }) => {
        messenger.publish(
          'NetworkEnablementController:stateChange',
          {
            enabledNetworkMap: {
              eip155: {
                '0x1': true,
                '0x89': true,
              },
            },
            nativeAssetIdentifiers: {
              'eip155:1': 'eip155:1/slip44:60',
              'eip155:137': 'eip155:137/slip44:966',
            },
          },
          [],
        );

        messenger.publish(
          'NetworkEnablementController:stateChange',
          {
            enabledNetworkMap: {
              eip155: {
                '0x1': true,
                '0x89': false,
              },
            },
            nativeAssetIdentifiers: {
              'eip155:1': 'eip155:1/slip44:60',
            },
          },
          [],
        );

        expect(true).toBe(true);
      });
    });

    it('refreshes assets when a network is added or removed', async () => {
      const polygonNetwork: NetworkConfiguration = {
        blockExplorerUrls: [],
        chainId: '0x89',
        defaultRpcEndpointIndex: 0,
        name: 'Polygon',
        nativeCurrency: 'POL',
        rpcEndpoints: [
          {
            networkClientId: 'polygon',
            type: RpcEndpointType.Custom,
            url: 'https://polygon-rpc.com',
          },
        ],
      };

      await withController(async ({ messenger }) => {
        messenger.publish('NetworkController:networkAdded', polygonNetwork);
        messenger.publish('NetworkController:networkRemoved', polygonNetwork);

        expect(true).toBe(true);
      });
    });

    it('subscribes and fetches assets when the selected EVM network switches', async () => {
      const sepoliaHex = '0xaa36a7';
      const mainnetHex = '0x1';
      let selectedNetworkClientId = 'sepolia';

      const getNetworkState = (): NetworkState => ({
        networkConfigurationsByChainId: {
          [sepoliaHex]: { chainId: sepoliaHex },
          [mainnetHex]: { chainId: mainnetHex },
        } as NetworkState['networkConfigurationsByChainId'],
        networksMetadata: {},
        selectedNetworkClientId,
      });

      const { rootMessenger: messenger, assetsControllerMessenger } =
        createMockMessengers({
          registerCustomRootActions: (rootMessenger): void => {
            registerKeyringUnlockMock(rootMessenger);

            rootMessenger.registerActionHandler(
              'AccountTreeController:getAccountsFromSelectedAccountGroup',
              () => [createMockInternalAccount()],
            );
            let isAccountTreeInitialized = false;
            rootMessenger.registerActionHandler(
              'AccountTreeController:isInitialized',
              () => isAccountTreeInitialized,
            );
            rootMessenger.subscribe('AccountTreeController:initialized', () => {
              isAccountTreeInitialized = true;
            });
            rootMessenger.subscribe(
              'AccountTreeController:uninitialized',
              () => {
                isAccountTreeInitialized = false;
              },
            );
            rootMessenger.registerActionHandler(
              'NetworkEnablementController:getState',
              () => ({
                enabledNetworkMap: {
                  eip155: { '0x1': true, '0xaa36a7': true },
                },
                nativeAssetIdentifiers: {
                  'eip155:1': 'eip155:1/slip44:60',
                  'eip155:11155111': 'eip155:11155111/slip44:60',
                },
              }),
            );
            rootMessenger.registerActionHandler(
              'NetworkController:getState',
              getNetworkState,
            );
            rootMessenger.registerActionHandler(
              'NetworkController:getNetworkClientById',
              (networkClientId) =>
                createMockAutoManagedNetworkClient(
                  networkClientId === 'mainnet' ? mainnetHex : sepoliaHex,
                ),
            );
            rootMessenger.registerActionHandler(
              'ClientController:getState',
              () => ({
                isUiOpen: true,
              }),
            );
          },
        });

      const fetchV2SupportedNetworks = vi.fn().mockResolvedValue({
        fullSupport: [1, 11155111],
        partialSupport: [],
      });

      const queryApiClient = {
        ...createMockQueryApiClient(),
        accounts: {
          fetchV2SupportedNetworks,
          fetchV5MultiAccountBalances: vi.fn().mockResolvedValue({
            balances: [],
            unprocessedNetworks: [],
          }),
        },
      } as unknown as ApiPlatformClient;

      const controller = new AssetsController({
        messenger: assetsControllerMessenger,
        queryApiClient,
        subscribeToBasicFunctionalityChange: (): void => {
          /* no-op */
        },
      });

      const getAssetsSpy = vi.spyOn(controller, 'getAssets');

      try {
        messenger.publish(
          'ClientController:stateChange',
          { isUiOpen: true },
          [],
        );
        messenger.publish('KeyringController:unlock');
        messenger.publish(
          'AccountTreeController:initialized',
          getDefaultAccountTreeControllerState(),
        );
        await waitFor(() => {
          expect(fetchV2SupportedNetworks).toHaveBeenCalled();
          expect(getAssetsSpy).toHaveBeenCalled();
        });
        await waitUntilStable(() => [
          fetchV2SupportedNetworks.mock.calls.length,
          getAssetsSpy.mock.calls.length,
        ]);

        getAssetsSpy.mockClear();
        fetchV2SupportedNetworks.mockClear();

        selectedNetworkClientId = 'mainnet';
        messenger.publish(
          'NetworkController:networkDidChange',
          getNetworkState(),
        );

        await waitFor(() => {
          expect(fetchV2SupportedNetworks).toHaveBeenCalled();
          expect(getAssetsSpy).toHaveBeenCalledWith(
            [expect.objectContaining({ id: MOCK_ACCOUNT_ID })],
            expect.objectContaining({
              chainIds: ['eip155:1'],
              forceUpdate: true,
              dataTypes: ['balance', 'metadata', 'price'],
            }),
          );
        });
      } finally {
        getAssetsSpy.mockRestore();
        controller.destroy();
      }
    });

    it('prices a native seeded when the selected EVM network switches', async () => {
      const sepoliaHex = '0xaa36a7';
      const mainnetHex = '0x1';
      let selectedNetworkClientId = 'sepolia';
      const switchedAccountId = 'switched-account-id';
      let selectedAccounts = [createMockInternalAccount()];

      const getNetworkState = (): NetworkState => ({
        networkConfigurationsByChainId: {},
        networksMetadata: {},
        selectedNetworkClientId,
      });

      const { rootMessenger: messenger, assetsControllerMessenger } =
        createMockMessengers({
          registerCustomRootActions: (rootMessenger): void => {
            registerKeyringUnlockMock(rootMessenger);

            rootMessenger.registerActionHandler(
              'AccountTreeController:getAccountsFromSelectedAccountGroup',
              () => selectedAccounts,
            );
            let isAccountTreeInitialized = false;
            rootMessenger.registerActionHandler(
              'AccountTreeController:isInitialized',
              () => isAccountTreeInitialized,
            );
            rootMessenger.subscribe('AccountTreeController:initialized', () => {
              isAccountTreeInitialized = true;
            });
            rootMessenger.subscribe(
              'AccountTreeController:uninitialized',
              () => {
                isAccountTreeInitialized = false;
              },
            );
            rootMessenger.registerActionHandler(
              'NetworkEnablementController:getState',
              () => ({
                enabledNetworkMap: {
                  eip155: { '0x1': true, '0xaa36a7': true },
                },
                nativeAssetIdentifiers: {
                  'eip155:1': 'eip155:1/slip44:60',
                  'eip155:11155111': 'eip155:11155111/slip44:60',
                },
              }),
            );
            rootMessenger.registerActionHandler(
              'NetworkController:getState',
              getNetworkState,
            );
            rootMessenger.registerActionHandler(
              'NetworkController:getNetworkClientById',
              (networkClientId) =>
                createMockAutoManagedNetworkClient(
                  networkClientId === 'mainnet' ? mainnetHex : sepoliaHex,
                ),
            );
            rootMessenger.registerActionHandler(
              'ClientController:getState',
              () => ({
                isUiOpen: true,
              }),
            );
          },
        });

      const queryApiClient = {
        ...createMockQueryApiClient(),
        accounts: {
          fetchV2SupportedNetworks: vi.fn().mockResolvedValue({
            fullSupport: [1, 11155111],
            partialSupport: [],
          }),
          fetchV5MultiAccountBalances: vi.fn().mockResolvedValue({
            balances: [],
            unprocessedNetworks: [],
          }),
        },
      } as unknown as ApiPlatformClient;

      const controller = new AssetsController({
        messenger: assetsControllerMessenger,
        queryApiClient,
        subscribeToBasicFunctionalityChange: (): void => {
          /* no-op */
        },
      });

      let nativePresentAtPriceFetch: boolean | undefined;
      const subscribeSpy = vi.spyOn(PriceDataSource.prototype, 'subscribe');
      const fetchSpy = vi
        .spyOn(PriceDataSource.prototype, 'fetch')
        .mockImplementation(async () => {
          nativePresentAtPriceFetch ??= Boolean(
            controller.state.assetsBalance[switchedAccountId]?.[
              MOCK_NATIVE_ASSET_ID
            ],
          );
          return {};
        });

      try {
        messenger.publish(
          'ClientController:stateChange',
          { isUiOpen: true },
          [],
        );
        messenger.publish('KeyringController:unlock');
        messenger.publish(
          'AccountTreeController:initialized',
          getDefaultAccountTreeControllerState(),
        );
        // The first poll prices through the private poll, not `fetch`.
        // Wait for that subscription to finish so the switch is an update,
        // which still snapshots state in `fetch`.
        await waitFor(() => {
          expect(subscribeSpy).toHaveBeenCalled();
        });
        await waitUntilStable(() => [
          subscribeSpy.mock.calls.length,
          controller.state,
        ]);

        // A new account has no native row yet. The switch must seed it
        // before the price subscription snapshots state.
        fetchSpy.mockClear();
        nativePresentAtPriceFetch = undefined;
        selectedAccounts = [
          createMockInternalAccount({ id: switchedAccountId }),
        ];
        selectedNetworkClientId = 'mainnet';
        messenger.publish(
          'NetworkController:networkDidChange',
          getNetworkState(),
        );

        await waitFor(() => {
          expect(fetchSpy).toHaveBeenCalled();
          expect(nativePresentAtPriceFetch).toBe(true);
          expect(
            controller.state.assetsBalance[switchedAccountId]?.[
              MOCK_NATIVE_ASSET_ID
            ],
          ).toStrictEqual({ amount: '0' });
        });
      } finally {
        subscribeSpy.mockRestore();
        fetchSpy.mockRestore();
        controller.destroy();
      }
    });
  });

  describe('account group changes', () => {
    it('refreshes assets when the selected group changes while tracking', async () => {
      await withController(async ({ controller, messenger }) => {
        const getAssetsSpy = vi
          .spyOn(controller, 'getAssets')
          .mockResolvedValue({});

        await activateTracking(messenger);

        getAssetsSpy.mockClear();

        messenger.publish(
          'AccountTreeController:selectedAccountGroupChange',
          'entropy:mock-keyring-id-1/1',
          'entropy:mock-keyring-id-1/0',
        );

        await waitFor(() => {
          expect(getAssetsSpy).toHaveBeenCalled();
        });
        getAssetsSpy.mockRestore();
      });
    });

    it('skips asset refresh when group ID is empty (onboarding or wallet reset)', async () => {
      await withController(async ({ controller, messenger }) => {
        const getAssetsSpy = vi.spyOn(controller, 'getAssets');

        messenger.publish(
          'AccountTreeController:selectedAccountGroupChange',
          '',
          'entropy:mock-keyring-id-1/0',
        );

        await waitUntilStable(() => [getAssetsSpy.mock.calls.length]);

        expect(getAssetsSpy).not.toHaveBeenCalled();
        getAssetsSpy.mockRestore();
      });
    });

    it('skips init-time selectedAccountGroupChange so :initialized owns first start', async () => {
      await withController(async ({ controller, messenger }) => {
        const getAssetsSpy = vi.spyOn(controller, 'getAssets');

        messenger.publish(
          'ClientController:stateChange',
          { isUiOpen: true },
          [],
        );
        messenger.publish('KeyringController:unlock');
        await waitUntilStable(() => [getAssetsSpy.mock.calls.length]);

        messenger.publish(
          'AccountTreeController:selectedAccountGroupChange',
          'entropy:mock-keyring-id-1/0',
          '',
        );
        await waitUntilStable(() => [getAssetsSpy.mock.calls.length]);

        expect(getAssetsSpy).not.toHaveBeenCalled();

        messenger.publish(
          'AccountTreeController:initialized',
          getDefaultAccountTreeControllerState(),
        );
        await waitFor(() => {
          expect(getAssetsSpy).toHaveBeenCalled();
        });
        getAssetsSpy.mockRestore();
      });
    });

    it('skips selectedAccountGroupChange when group id did not change', async () => {
      await withController(async ({ controller, messenger }) => {
        const getAssetsSpy = vi
          .spyOn(controller, 'getAssets')
          .mockResolvedValue({});

        await activateTracking(messenger);

        getAssetsSpy.mockClear();

        messenger.publish(
          'AccountTreeController:selectedAccountGroupChange',
          'entropy:mock-keyring-id-1/0',
          'entropy:mock-keyring-id-1/0',
        );
        await waitUntilStable(() => [getAssetsSpy.mock.calls.length]);

        expect(getAssetsSpy).not.toHaveBeenCalled();
        getAssetsSpy.mockRestore();
      });
    });
  });

  describe('accountsAdded / accountsRemoved', () => {
    it('refreshes assets for newly added accounts while tracking', async () => {
      await withController(async ({ controller, messenger }) => {
        const getAssetsSpy = vi
          .spyOn(controller, 'getAssets')
          .mockResolvedValue({});

        await activateTracking(messenger);
        getAssetsSpy.mockClear();

        const newAccount = createMockInternalAccount({
          id: 'mock-account-id-added',
          address: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        });

        messenger.publish('AccountsController:accountsAdded', [newAccount]);

        await waitFor(() => {
          expect(getAssetsSpy).toHaveBeenCalledWith(
            [newAccount],
            expect.objectContaining({ forceUpdate: true }),
          );
        });
        getAssetsSpy.mockRestore();
      });
    });

    it('skips accountsAdded refresh when not tracking', async () => {
      await withController(async ({ controller, messenger }) => {
        const getAssetsSpy = vi.spyOn(controller, 'getAssets');

        messenger.publish('AccountsController:accountsAdded', [
          createMockInternalAccount({ id: 'mock-account-id-added' }),
        ]);
        await waitUntilStable(() => [getAssetsSpy.mock.calls.length]);

        expect(getAssetsSpy).not.toHaveBeenCalled();
        getAssetsSpy.mockRestore();
      });
    });

    it('clears per-account asset bags on accountsRemoved', async () => {
      const accountId = MOCK_ACCOUNT_ID;
      await withController(
        {
          state: {
            assetsBalance: {
              [accountId]: {
                'eip155:1/slip44:60': { amount: '1' },
              },
            },
            customAssets: {
              [accountId]: ['eip155:1/erc20:0xabc'],
            },
            assetsLoadingStatus: { [accountId]: 'loaded' },
            assetsBackgroundLoadingStatus: { [accountId]: 'loaded' },
          },
        },
        async ({ controller, messenger }) => {
          messenger.publish('AccountsController:accountsRemoved', [accountId]);

          expect(controller.state.assetsBalance[accountId]).toBeUndefined();
          expect(controller.state.customAssets[accountId]).toBeUndefined();
          expect(
            controller.state.assetsLoadingStatus?.[accountId],
          ).toBeUndefined();
          expect(
            controller.state.assetsBackgroundLoadingStatus?.[accountId],
          ).toBeUndefined();
        },
      );
    });
  });

  describe('assets loading status', () => {
    /**
     * Publishes an account group switch on the mock messenger.
     *
     * @param messenger - The root messenger to publish on.
     * @param fromEntropy - The newly selected account group id.
     * @param toEntropy - The previously selected account group id.
     */
    const switchSelectedAccountGroup = (
      messenger: MockRootMessenger,
      fromEntropy: `entropy:${string}/${string}`,
      toEntropy: `entropy:${string}/${string}`,
    ): void => {
      messenger.publish(
        'AccountTreeController:selectedAccountGroupChange',
        fromEntropy,
        toEntropy,
      );
    };

    /**
     * Waits until the given account reaches the given loading status.
     *
     * @param controller - The controller under test.
     * @param accountId - The account whose loading status to check.
     * @param status - The loading status to wait for.
     * @returns - A promise that resolves once the account shows the status.
     */
    const waitForAccountLoadingStatus = (
      controller: AssetsController,
      accountId: string,
      status: 'loading' | 'loaded',
    ): Promise<void> =>
      waitFor(() =>
        expect(controller.state.assetsLoadingStatus?.[accountId]).toBe(status),
      );

    it('marks a newly selected account as loading on account switch, then loaded once the fetch settles', async () => {
      // arrange: a client whose first fetch is frozen mid-flight, and a
      // never-fetched account to switch to.
      const { client, arm, release } = createGatedQueryApiClient();

      await withController(
        { queryApiClient: client },
        async ({ controller, messenger, getSelectedAccountsMock }) => {
          await activateTracking(messenger);

          const accountB = createMockInternalAccount({
            id: 'mock-account-id-2',
          });
          getSelectedAccountsMock.mockReturnValue([accountB]);

          // act: switch the selected account group, freezing the switch
          // fetch mid-flight.
          arm();
          switchSelectedAccountGroup(
            messenger,
            'entropy:mock-keyring-id-1/1',
            'entropy:mock-keyring-id-1/0',
          );

          // assert: the newly selected account is marked loading while the
          // fetch is in flight, then loaded once it settles; the account the
          // startup fetch already settled is never re-marked.
          await waitForAccountLoadingStatus(controller, accountB.id, 'loading');
          expect(controller.state.assetsLoadingStatus?.[MOCK_ACCOUNT_ID]).toBe(
            'loaded',
          );

          release();
          await waitFor(() =>
            expect(controller.state.assetsLoadingStatus?.[accountB.id]).toBe(
              'loaded',
            ),
          );
        },
      );
    });

    it('runs a queued account switch after the previous refresh finishes, marking its accounts loading then loaded', async () => {
      // arrange: a client whose first fetch is frozen mid-flight.
      const { client, arm, release } = createGatedQueryApiClient();

      await withController(
        { queryApiClient: client },
        async ({ controller, messenger, getSelectedAccountsMock }) => {
          await activateTracking(messenger);

          // act: freeze the first account switch mid-flight; it holds the
          // refresh mutex.
          const accountB = createMockInternalAccount({
            id: 'mock-account-id-2',
          });
          getSelectedAccountsMock.mockReturnValue([accountB]);
          arm();
          switchSelectedAccountGroup(
            messenger,
            'entropy:mock-keyring-id-1/1',
            'entropy:mock-keyring-id-1/0',
          );

          await waitForAccountLoadingStatus(controller, accountB.id, 'loading');

          // act: queue a second account switch to a different account while
          // the first is still held.
          const accountC = createMockInternalAccount({
            id: 'mock-account-id-3',
          });
          getSelectedAccountsMock.mockReturnValue([accountC]);
          switchSelectedAccountGroup(
            messenger,
            'entropy:mock-keyring-id-1/2',
            'entropy:mock-keyring-id-1/1',
          );

          // assert: the queued switch has not fetched yet, so its accounts
          // are not marked while the previous refresh still holds the mutex.
          expect(
            controller.state.assetsLoadingStatus?.[accountC.id],
          ).toBeUndefined();

          // act: let the first fetch finish so the queued switch runs.
          release();

          // assert: the queued switch ran, marked its own accounts, and
          // settled them; the startup-settled account was never re-marked.
          await waitFor(() =>
            expect(controller.state.assetsLoadingStatus).toStrictEqual({
              [MOCK_ACCOUNT_ID]: 'loaded',
              [accountB.id]: 'loaded',
              [accountC.id]: 'loaded',
            }),
          );
        },
      );
    });

    it('does not re-mark a settled account when a later forced fetch refreshes it', async () => {
      // arrange: a client whose fetches can be frozen and released one at a
      // time, and an account outside the default selected group.
      const { client, arm, release, getGatedCallCount } =
        createGatedQueryApiClient();

      await withController(
        { queryApiClient: client },
        async ({ controller, messenger }) => {
          await activateTracking(messenger);

          const account = createMockInternalAccount({
            id: 'mock-account-id-refresh',
          });

          // act: complete the account's first fetch so it settles to loaded.
          const firstFetch = controller.getAssets([account], {
            forceUpdate: true,
          });

          // assert: the account is marked loading while the first fetch is
          // in flight, then loaded once it settles.
          expect(controller.state.assetsLoadingStatus?.[account.id]).toBe(
            'loading',
          );

          await firstFetch;

          expect(controller.state.assetsLoadingStatus?.[account.id]).toBe(
            'loaded',
          );

          // act: refresh the same account, freezing the fetch mid-flight.
          arm();
          const refreshFetch = controller.getAssets([account], {
            forceUpdate: true,
          });
          await waitFor(() => expect(getGatedCallCount()).toBeGreaterThan(0));

          // assert: the settled account stays loaded — a later refresh never
          // re-marks it, mid-flight or settled.
          expect(controller.state.assetsLoadingStatus?.[account.id]).toBe(
            'loaded',
          );

          release();
          await refreshFetch;

          expect(controller.state.assetsLoadingStatus?.[account.id]).toBe(
            'loaded',
          );
        },
      );
    });

    it('does not re-mark a settled account when unlock refreshes it', async () => {
      // arrange: a client whose next fetch is frozen mid-flight, and a
      // locked UI-open client state.
      const { client, arm, release, getGatedCallCount } =
        createGatedQueryApiClient();

      await withController(
        {
          queryApiClient: client,
          clientControllerState: { isUiOpen: true },
        },
        async ({ controller, messenger }) => {
          // act: complete the startup fetch so the account settles to
          // loaded, then lock and unlock.
          await activateTracking(messenger);

          expect(controller.state.assetsLoadingStatus?.[MOCK_ACCOUNT_ID]).toBe(
            'loaded',
          );

          messenger.publish('KeyringController:lock');
          arm();
          messenger.publish('KeyringController:unlock');

          // assert: the unlock refresh is in flight, but the settled
          // account is not re-marked.
          await waitFor(() => expect(getGatedCallCount()).toBeGreaterThan(0));

          expect(controller.state.assetsLoadingStatus?.[MOCK_ACCOUNT_ID]).toBe(
            'loaded',
          );

          release();
          await waitUntilStable(
            () => controller.state.assetsLoadingStatus?.[MOCK_ACCOUNT_ID],
          );

          expect(controller.state.assetsLoadingStatus?.[MOCK_ACCOUNT_ID]).toBe(
            'loaded',
          );
        },
      );
    });

    it('marks accounts as loaded even when the startup fetch fails', async () => {
      // arrange: a client whose fetches reject.
      await withController(
        { queryApiClient: createFailingQueryApiClient() },
        async ({ controller, messenger }) => {
          // act: activate tracking, kicking off the failing startup fetch.
          await activateTracking(messenger);

          // assert: the account is still settled to loaded.
          expect(controller.state.assetsLoadingStatus?.[MOCK_ACCOUNT_ID]).toBe(
            'loaded',
          );
        },
      );
    });

    it('marks the loading status for direct getAssets calls as well', async () => {
      // arrange: a client whose first fetch is frozen mid-flight.
      const { client, arm, release } = createGatedQueryApiClient();

      await withController(
        { queryApiClient: client },
        async ({ controller, messenger }) => {
          await activateTracking(messenger);

          const account = createMockInternalAccount({
            id: 'mock-account-id-direct',
          });

          // act: call getAssets directly, freezing the fetch mid-flight.
          arm();
          const fetchPromise = controller.getAssets([account], {
            forceUpdate: true,
          });

          // assert: the account is marked loading while the fetch is in
          // flight, then loaded once it settles.
          await waitForAccountLoadingStatus(controller, account.id, 'loading');

          release();
          await fetchPromise;

          expect(controller.state.assetsLoadingStatus?.[account.id]).toBe(
            'loaded',
          );
        },
      );
    });

    it('does not mark anything when getAssets is called with no accounts', async () => {
      await withController(async ({ controller }) => {
        // act: call getAssets with no accounts, forcing an update.
        await controller.getAssets([], { forceUpdate: true });

        // assert: no loading status record is created.
        expect(controller.state.assetsLoadingStatus).toBeUndefined();
      });
    });

    describe('background loading status', () => {
      it('keeps the background status loading after getAssets resolves until the slow pipeline settles', async () => {
        // arrange: an RPC middleware that holds the slow pipeline in flight.
        let releaseRpc: () => void = () => undefined;
        const rpcGate = new Promise<void>((resolve) => {
          releaseRpc = resolve;
        });
        const rpcMiddleware: Middleware = async (ctx, next) => {
          await rpcGate;
          return next(ctx);
        };
        const rpcMiddlewareGetter = vi
          .spyOn(
            RpcDataSource.prototype,
            // @ts-expect-error -- Vitest supports `get` for accessor spies; `Spyable` typings omit prototype getters.
            'assetsMiddleware',
            'get',
          )
          .mockReturnValue(rpcMiddleware as never) as unknown as MockInstance;

        await withController(async ({ controller }) => {
          const account = createMockInternalAccount({
            id: 'mock-account-id-background',
          });

          // act: force-fetch a chain the Accounts API does not cover, so it
          // goes through the background pipeline.
          await controller.getAssets([account], {
            chainIds: ['eip155:1'],
            forceUpdate: true,
          });

          // assert: the initial load has settled, but the background fetch
          // is still in flight.
          expect(controller.state.assetsLoadingStatus?.[account.id]).toBe(
            'loaded',
          );
          expect(
            controller.state.assetsBackgroundLoadingStatus?.[account.id],
          ).toBe('loading');

          // act: let the slow pipeline finish.
          releaseRpc();

          // assert: the background status settles too.
          await waitFor(() =>
            expect(
              controller.state.assetsBackgroundLoadingStatus?.[account.id],
            ).toBe('loaded'),
          );
        });

        rpcMiddlewareGetter.mockRestore();
      });

      it('settles the background status when the slow pipeline fails', async () => {
        // arrange: an RPC middleware that rejects.
        const rpcMiddleware: Middleware = async () => {
          throw new Error('rpc failed');
        };
        const rpcMiddlewareGetter = vi
          .spyOn(
            RpcDataSource.prototype,
            // @ts-expect-error -- Vitest supports `get` for accessor spies; `Spyable` typings omit prototype getters.
            'assetsMiddleware',
            'get',
          )
          .mockReturnValue(rpcMiddleware as never) as unknown as MockInstance;

        await withController(async ({ controller }) => {
          const account = createMockInternalAccount({
            id: 'mock-account-id-background-failure',
          });

          // act: force-fetch a chain that goes through the background pipeline.
          await controller.getAssets([account], {
            chainIds: ['eip155:1'],
            forceUpdate: true,
          });

          // assert: the background status settles despite the failure.
          await waitFor(() =>
            expect(
              controller.state.assetsBackgroundLoadingStatus?.[account.id],
            ).toBe('loaded'),
          );
        });

        rpcMiddlewareGetter.mockRestore();
      });

      it('does not write a background status when the fast fetch covers every chain', async () => {
        // arrange: an Accounts API that fully supports the requested chain.
        const { client } = createGatedQueryApiClient();

        await withController(
          { queryApiClient: client },
          async ({ controller, messenger }) => {
            await activateTracking(messenger);

            const account = createMockInternalAccount({
              id: 'mock-account-id-fast-only',
            });

            // act: force-fetch only the chain the Accounts API covers.
            await controller.getAssets([account], {
              chainIds: ['eip155:1'],
              forceUpdate: true,
            });

            // assert: the initial load settled, and no background fetch ran.
            await waitFor(() => {
              expect(controller.state.assetsLoadingStatus?.[account.id]).toBe(
                'loaded',
              );
              expect(
                controller.state.assetsBackgroundLoadingStatus?.[account.id],
              ).toBeUndefined();
            });
          },
        );
      });
    });
  });
  describe('account tree initialized', () => {
    it('triggers start when the tree initializes after unlock with empty accounts', async () => {
      const getAccountsMock: Mock<() => InternalAccount[]> = vi.fn(() => []);

      const { rootMessenger, assetsControllerMessenger } = createMockMessengers(
        {
          registerCustomRootActions: (messenger) => {
            registerKeyringUnlockMock(messenger);
            messenger.registerActionHandler(
              'AccountTreeController:getAccountsFromSelectedAccountGroup',
              getAccountsMock,
            );
            let isAccountTreeInitialized = false;
            messenger.registerActionHandler(
              'AccountTreeController:isInitialized',
              () => isAccountTreeInitialized,
            );
            messenger.subscribe('AccountTreeController:initialized', () => {
              isAccountTreeInitialized = true;
            });
            messenger.subscribe('AccountTreeController:uninitialized', () => {
              isAccountTreeInitialized = false;
            });
            messenger.registerActionHandler(
              'AccountsController:getSelectedAccount',
              () => undefined as unknown as InternalAccount,
            );
            messenger.registerActionHandler(
              'NetworkEnablementController:getState',
              () => ({
                enabledNetworkMap: {
                  eip155: { '1': true },
                } as NetworkEnablementControllerState['enabledNetworkMap'],
                nativeAssetIdentifiers: {
                  'eip155:1': 'eip155:1/slip44:60',
                },
              }),
            );
            messenger.registerActionHandler(
              'NetworkController:getState',
              () =>
                ({
                  networkConfigurationsByChainId: {},
                  networksMetadata: {},
                }) as NetworkState,
            );
            messenger.registerActionHandler(
              'NetworkController:getNetworkClientById',
              () =>
                ({
                  provider: {},
                }) as unknown as AutoManagedNetworkClient<CustomNetworkClientConfiguration>,
            );
            messenger.registerActionHandler(
              'ClientController:getState',
              () => ({
                isUiOpen: true,
              }),
            );
          },
        },
      );

      const controller = new AssetsController({
        messenger: assetsControllerMessenger,
        queryApiClient: createMockQueryApiClient(),
        subscribeToBasicFunctionalityChange: (): void => {
          /* no-op */
        },
      });

      const getAssetsSpy = vi.spyOn(controller, 'getAssets');

      // Step 1: UI open + unlock — accounts empty, #start() is a no-op
      rootMessenger.publish(
        'ClientController:stateChange',
        { isUiOpen: true },
        [],
      );
      rootMessenger.publish('KeyringController:unlock');
      await waitUntilStable(() => [getAssetsSpy.mock.calls.length]);

      expect(getAssetsSpy).not.toHaveBeenCalled();

      // Intermediate tree mutations during init must not start tracking.
      getAccountsMock.mockReturnValue([createMockInternalAccount()]);
      rootMessenger.publish(
        'AccountTreeController:stateChange',
        getDefaultAccountTreeControllerState(),
        [],
      );
      await waitUntilStable(() => [getAssetsSpy.mock.calls.length]);

      expect(getAssetsSpy).not.toHaveBeenCalled();

      // Step 2: AccountTreeController.init() completes — tree is ready
      rootMessenger.publish(
        'AccountTreeController:initialized',
        getDefaultAccountTreeControllerState(),
      );
      await waitFor(() => {
        expect(getAssetsSpy).toHaveBeenCalledTimes(1);
        expect(getAssetsSpy).toHaveBeenCalledWith(
          [expect.objectContaining({ id: MOCK_ACCOUNT_ID })],
          expect.objectContaining({ forceUpdate: true }),
        );
      });

      controller.destroy();
    });
  });
});
