import { defaultAbiCoder } from '@ethersproject/abi';
import * as ProviderModule from '@ethersproject/providers';
import type { AccountTreeControllerStateChangeEvent } from '@metamask/account-tree-controller';
import type { ControllerStateChangedEvent } from '@metamask/base-controller';
import { clientControllerSelectors } from '@metamask/client-controller';
import type { KeyringControllerMessenger } from '@metamask/keyring-controller';
import type { InternalAccount } from '@metamask/keyring-internal-api';
import {
  MOCK_ANY_NAMESPACE,
  Messenger,
  MessengerActions,
  MessengerEvents,
  MockAnyNamespace,
} from '@metamask/messenger';
import { NetworkStatus, RpcEndpointType } from '@metamask/network-controller';
import type {
  AutoManagedNetworkClient,
  CustomNetworkClientConfiguration,
  NetworkState,
} from '@metamask/network-controller';
import type { FeatureFlags } from '@metamask/remote-feature-flag-controller';
import type { Hex } from '@metamask/utils';
import { vi } from 'vitest';
import type { MockInstance } from 'vitest';

import {
  AssetsControllerMessenger,
  AssetsControllerState,
  getDefaultAssetsControllerState,
} from '../AssetsController.js';
import { STAKING_INTERFACE } from '../data-sources/evm-rpc-services/services/StakedBalanceFetcher.js';

// Test escape hatch for mocking areas that do not need explicit types
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type TestMockType = any;

type GlobalActions = MessengerActions<
  AssetsControllerMessenger | KeyringControllerMessenger
>;
type AssetsControllerStateChangedEvent = ControllerStateChangedEvent<
  'AssetsController',
  AssetsControllerState
>;
type GlobalEvents =
  | MessengerEvents<AssetsControllerMessenger | KeyringControllerMessenger>
  | AssetsControllerStateChangedEvent
  | AccountTreeControllerStateChangeEvent;

export type MockRootMessenger = Messenger<
  MockAnyNamespace,
  GlobalActions,
  GlobalEvents
>;

const MAINNET_CHAIN_ID_HEX = '0x1';
const MOCK_CHAIN_ID_CAIP = 'eip155:1';

/**
 * Register a mock `KeyringController:isUnlocked` handler backed by the
 * `:unlock` / `:lock` events.
 *
 * @param messenger - The root messenger to register handlers on.
 * @param initialUnlocked - Initial unlock state.
 */
export function registerKeyringUnlockMock(
  messenger: MockRootMessenger,
  initialUnlocked = false,
): void {
  let isKeyringUnlocked = initialUnlocked;
  messenger.registerActionHandler(
    'KeyringController:isUnlocked',
    () => isKeyringUnlocked,
  );

  messenger.subscribe('KeyringController:unlock', () => {
    isKeyringUnlocked = true;
  });
  messenger.subscribe('KeyringController:lock', () => {
    isKeyringUnlocked = false;
  });
}

export function createMockRootMessenger(options?: {
  captureException?: (error: Error) => void;
}): MockRootMessenger {
  return new Messenger({
    namespace: MOCK_ANY_NAMESPACE,
    captureException: options?.captureException,
  });
}

export function createMockAssetsControllerMessenger(
  rootMessenger: MockRootMessenger,
): AssetsControllerMessenger {
  const assetsControllerMessenger: AssetsControllerMessenger = new Messenger({
    namespace: 'AssetsController',
    parent: rootMessenger,
  });

  rootMessenger.delegate({
    messenger: assetsControllerMessenger,
    actions: [
      // AssetsController
      'AccountsController:getSelectedAccount',
      'AccountTreeController:getAccountsFromSelectedAccountGroup',
      'AccountTreeController:isInitialized',
      'ClientController:getState',
      'KeyringController:isUnlocked',
      // RpcDataSource
      'ConfigRegistryController:getNetworkConfigByCaip2ChainId',
      'NetworkController:getState',
      'NetworkController:getNetworkClientById',
      // RpcDataSource, StakedBalanceDataSource
      'NetworkEnablementController:getState',
      // SnapDataSource
      'SnapController:getRunnableSnaps',
      'SnapController:handleRequest',
      'PermissionController:getPermissions',
      // PhishingController
      'PhishingController:bulkScanTokens',
      // AccountsApiDataSource
      'RemoteFeatureFlagController:getState',
      // AuthenticatedUserStorageService (fire-and-forget user-assets sync)
      'AuthenticatedUserStorageService:getUserAssets',
      'AuthenticatedUserStorageService:setUserAssets',
      'AuthenticatedUserStorageService:importTokens',
      'AuthenticatedUserStorageService:hideTokens',
      // PriceDataSource market-stats stream
      'MarketStatsService:subscribe',
      'MarketStatsService:unsubscribe',
      'MarketStatsService:getSubscriptions',
      'MarketStatsService:getChainStatuses',
    ],

    events: [
      // AssetsController
      'AccountTreeController:selectedAccountGroupChange',
      'AccountTreeController:initialized',
      'AccountTreeController:uninitialized',
      'ClientController:stateChange',
      'KeyringController:lock',
      'KeyringController:unlock',
      'PreferencesController:stateChange',
      'TransactionController:unapprovedTransactionAdded',
      'MultichainTransactionsController:transactionConfirmed',
      // RpcDataSource, StakedBalanceDataSource
      'NetworkController:stateChange',
      'TransactionController:transactionConfirmed',
      'NetworkController:networkAdded',
      'NetworkController:networkDidChange',
      'NetworkController:networkRemoved',
      // StakedBalanceDataSource
      'NetworkEnablementController:stateChange',
      // SnapDataSource
      'AccountsController:accountBalancesUpdated',
      // Mid-session account membership (same-group recreate, etc.)
      'AccountsController:accountsAdded',
      'AccountsController:accountsRemoved',
      'PermissionController:stateChange',
      'SnapController:snapInstalled',
      // AccountActivityService (real-time balances + chain status)
      'AccountActivityService:balanceUpdated',
      'AccountActivityService:statusChanged',
      // AccountsApiDataSource
      'RemoteFeatureFlagController:stateChange',
    ],
  });

  return assetsControllerMessenger;
}

export function createMockMessengers(options?: {
  registerCustomRootActions?: (rootMessenger: MockRootMessenger) => void;
  captureException?: (error: Error) => void;
}): {
  rootMessenger: MockRootMessenger;
  assetsControllerMessenger: AssetsControllerMessenger;
} {
  const { registerCustomRootActions, captureException } = options ?? {};

  const rootMessenger = createMockRootMessenger({ captureException });

  registerCustomRootActions?.(rootMessenger);

  const assetsControllerMessenger =
    createMockAssetsControllerMessenger(rootMessenger);

  return { rootMessenger, assetsControllerMessenger };
}

/**
 * Register a mock `AssetsController:getState` handler.
 *
 * The action belongs to the `AssetsController` namespace, so it is registered
 * on the controller's own messenger rather than delegated from the root. Only
 * use this in tests that exercise a data source in isolation; a real
 * `AssetsController` registers this handler itself.
 *
 * @param assetsControllerMessenger - The scoped AssetsController messenger.
 * @param getState - Returns the state to serve. Defaults to the default state.
 */
export function registerAssetsControllerStateMock(
  assetsControllerMessenger: AssetsControllerMessenger,
  getState: () => AssetsControllerState = getDefaultAssetsControllerState,
): void {
  assetsControllerMessenger.registerActionHandler(
    'AssetsController:getState',
    getState,
  );
}

export function registerStakedMessengerActions(
  rootMessenger: MockRootMessenger,
  opts = {
    enabledNetworkMap: { eip155: { [MAINNET_CHAIN_ID_HEX]: true } } as Record<
      string,
      Record<string, boolean>
    >,
    mockProvider: createMockWeb3Provider({
      sharesWei: '1000000000000000000',
      assetsWei: '1500000000000000000',
    }),
  },
): void {
  rootMessenger.registerActionHandler(
    'NetworkEnablementController:getState',
    () => ({
      enabledNetworkMap: opts.enabledNetworkMap,
      nativeAssetIdentifiers: {},
    }),
  );

  rootMessenger.registerActionHandler(
    'NetworkController:getNetworkClientById',
    () =>
      ({
        provider: opts.mockProvider,
        configuration: { chainId: MAINNET_CHAIN_ID_HEX },
      }) as TestMockType,
  );

  rootMessenger.registerActionHandler('NetworkController:getState', () => ({
    networkConfigurationsByChainId: {
      [MAINNET_CHAIN_ID_HEX]: {
        chainId: MAINNET_CHAIN_ID_HEX,
        rpcEndpoints: [{ networkClientId: 'mainnet' }] as TestMockType,
        defaultRpcEndpointIndex: 0,
        blockExplorerUrls: [],
        name: 'Mainnet',
        nativeCurrency: 'ETH',
      },
    },
    networksMetadata: {},
    selectedNetworkClientId: 'mainnet',
  }));
}

export function registerRpcDataSourceActions(
  rootMessenger: MockRootMessenger,
  opts?: {
    networkState?: NetworkState;
  },
): void {
  rootMessenger.registerActionHandler(
    'NetworkController:getState',
    () => opts?.networkState ?? createMockNetworkState(),
  );

  rootMessenger.registerActionHandler(
    'NetworkController:getNetworkClientById',
    () =>
      ({
        provider: { request: vi.fn().mockResolvedValue('0x0') },
        configuration: { chainId: MAINNET_CHAIN_ID_HEX },
      }) as TestMockType,
  );

  rootMessenger.registerActionHandler(
    'NetworkEnablementController:getState',
    () => ({
      enabledNetworkMap: {},
      nativeAssetIdentifiers: {
        [MOCK_CHAIN_ID_CAIP]: `${MOCK_CHAIN_ID_CAIP}/slip44:60`,
      },
    }),
  );

  rootMessenger.registerActionHandler(
    'ConfigRegistryController:getNetworkConfigByCaip2ChainId',
    () => undefined,
  );
}

export function createMockAutoManagedNetworkClient(
  chainId: Hex,
): AutoManagedNetworkClient<CustomNetworkClientConfiguration> {
  return {
    provider: {},
    configuration: { chainId },
  } as unknown as AutoManagedNetworkClient<CustomNetworkClientConfiguration>;
}

export function createMockWeb3Provider(
  options = {
    sharesWei: '1000000000000000000',
    assetsWei: '1500000000000000000',
  },
): MockInstance<typeof ProviderModule.Web3Provider> {
  const mockProvider = vi.spyOn(ProviderModule, 'Web3Provider');

  const mockCalls = vi.fn().mockImplementation((callData) => {
    // Will decode and return mock shares or throw
    try {
      STAKING_INTERFACE.decodeFunctionData('getShares', callData.data);
      return defaultAbiCoder.encode(['uint256'], [options.sharesWei]);
    } catch {
      // do nothing
    }

    // Will decode and return mock assets or throw
    try {
      STAKING_INTERFACE.decodeFunctionData('convertToAssets', callData.data);
      return defaultAbiCoder.encode(['uint256'], [options.assetsWei]);
    } catch {
      // do nothing
    }

    throw new Error('MOCK FAILURE: Invalid function data');
  });

  mockProvider.mockImplementation(function () {
    return { call: mockCalls } as unknown as ProviderModule.Web3Provider;
  });

  return mockProvider;
}

export function createMockNetworkState(
  chainStatus: NetworkStatus = NetworkStatus.Available,
): NetworkState {
  return {
    selectedNetworkClientId: 'mainnet',
    networkConfigurationsByChainId: {
      [MAINNET_CHAIN_ID_HEX]: {
        chainId: MAINNET_CHAIN_ID_HEX,
        name: 'Mainnet',
        nativeCurrency: 'ETH',
        defaultRpcEndpointIndex: 0,
        rpcEndpoints: [
          {
            networkClientId: 'mainnet',
            url: 'https://mainnet.infura.io',
            type: RpcEndpointType.Custom,
          },
        ],
        blockExplorerUrls: [],
      },
    },
    networksMetadata: {
      mainnet: {
        status: chainStatus,
        EIPS: {},
      },
    },
  } as unknown as NetworkState;
}

export type RegisterWalletLifecycleMocksOptions = {
  isKeyringUnlocked?: boolean;
  isAccountTreeInitialized?: boolean;
  clientControllerState?: { isUiOpen: boolean };
  remoteFeatureFlags?: FeatureFlags;
};

export type RegisterAccountMocksOptions = {
  accounts?: InternalAccount[];
  selectedAccount?: InternalAccount;
};

export type RegisterAssetsControllerActionsOptions =
  RegisterWalletLifecycleMocksOptions &
    RegisterAccountMocksOptions & {
      enabledNetworkMap?: Record<string, Record<string, boolean>>;
      nativeAssetIdentifiers?: Record<string, string>;
      networkState?: NetworkState;
    };

/**
 * Build a mock internal account with sensible defaults.
 *
 * @param overrides - Partial account to override defaults.
 * @returns The internal account.
 */
export function createMockInternalAccount(
  overrides?: Partial<InternalAccount>,
): InternalAccount {
  const { metadata, ...rest } = overrides ?? {};
  return {
    id: 'mock-account-id',
    address: '0x1234567890123456789012345678901234567890',
    options: {},
    methods: [],
    type: 'eip155:eoa',
    scopes: ['eip155:1'],
    metadata: {
      name: 'Test Account',
      keyring: { type: 'HD Key Tree' },
      importTime: 1_756_100_000_000,
      lastSelected: 1_756_200_000_000,
      ...metadata,
    },
    ...rest,
  };
}

/**
 * Register the wallet-wide lifecycle mocks: keyring lock state, account-tree
 * readiness, client UI state, and remote feature flags.
 *
 * Each of these mocks maintains its own state from the matching event, so it
 * has to subscribe before the controller messenger is delegated to.
 *
 * @param rootMessenger - The root mock messenger.
 * @param opts - Initial lifecycle state.
 */
export function registerWalletLifecycleMocks(
  rootMessenger: MockRootMessenger,
  opts: RegisterWalletLifecycleMocksOptions = {},
): void {
  registerKeyringUnlockMock(rootMessenger, opts.isKeyringUnlocked ?? false);

  let isAccountTreeInitialized = opts.isAccountTreeInitialized ?? false;
  rootMessenger.registerActionHandler(
    'AccountTreeController:isInitialized',
    () => isAccountTreeInitialized,
  );
  rootMessenger.subscribe('AccountTreeController:initialized', () => {
    isAccountTreeInitialized = true;
  });
  rootMessenger.subscribe('AccountTreeController:uninitialized', () => {
    isAccountTreeInitialized = false;
  });

  let clientControllerState = opts.clientControllerState ?? { isUiOpen: false };
  rootMessenger.registerActionHandler(
    'ClientController:getState',
    () => clientControllerState,
  );
  rootMessenger.subscribe(
    'ClientController:stateChange',
    (isUiOpen: boolean) => {
      clientControllerState = { isUiOpen };
    },
    clientControllerSelectors.selectIsUiOpen,
  );

  rootMessenger.registerActionHandler(
    'RemoteFeatureFlagController:getState',
    () => ({
      remoteFeatureFlags: opts.remoteFeatureFlags ?? {},
      cacheTimestamp: 0,
    }),
  );
}

/**
 * Register the account mocks AssetsController reads through
 * AccountsController and AccountTreeController.
 *
 * @param rootMessenger - The root mock messenger.
 * @param opts - The accounts to serve.
 */
export function registerAccountMocks(
  rootMessenger: MockRootMessenger,
  opts: RegisterAccountMocksOptions = {},
): void {
  const accounts = opts.accounts ?? [
    opts.selectedAccount ?? createMockInternalAccount(),
  ];
  const selectedAccount = opts.selectedAccount ?? accounts[0];

  rootMessenger.registerActionHandler(
    'AccountsController:getSelectedAccount',
    () => selectedAccount,
  );

  rootMessenger.registerActionHandler(
    'AccountTreeController:getAccountsFromSelectedAccountGroup',
    () => accounts,
  );
}

/**
 * Register mock action handlers for external controller actions that
 * AssetsController and its data sources call.
 *
 * @param rootMessenger - The root mock messenger.
 * @param opts - Action handler return value overrides.
 */
export function registerAssetsControllerActions(
  rootMessenger: MockRootMessenger,
  opts: RegisterAssetsControllerActionsOptions = {},
): void {
  registerWalletLifecycleMocks(rootMessenger, opts);
  registerAccountMocks(rootMessenger, opts);

  rootMessenger.registerActionHandler(
    'NetworkEnablementController:getState',
    () =>
      ({
        enabledNetworkMap: opts.enabledNetworkMap ?? {
          eip155: { [MAINNET_CHAIN_ID_HEX]: true },
        },
        nativeAssetIdentifiers: opts.nativeAssetIdentifiers ?? {
          [MOCK_CHAIN_ID_CAIP]: `${MOCK_CHAIN_ID_CAIP}/slip44:60`,
        },
      }) as TestMockType,
  );

  rootMessenger.registerActionHandler(
    'NetworkController:getState',
    () => opts.networkState ?? createMockNetworkState(),
  );

  rootMessenger.registerActionHandler(
    'NetworkController:getNetworkClientById',
    () =>
      ({
        provider: { request: vi.fn().mockResolvedValue('0x0') },
        configuration: { chainId: MAINNET_CHAIN_ID_HEX },
      }) as TestMockType,
  );

  rootMessenger.registerActionHandler(
    'ConfigRegistryController:getNetworkConfigByCaip2ChainId',
    () => undefined,
  );
}
