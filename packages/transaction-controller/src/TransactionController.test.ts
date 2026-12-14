/* eslint-disable vitest/unbound-method */
/* eslint-disable @typescript-eslint/naming-convention */
/* eslint-disable camelcase */
/* eslint-disable vitest/expect-expect */

import type {
  ApprovalControllerAddRequestAction,
  AddResult,
} from '@metamask/approval-controller';
import { deriveStateFromMetadata } from '@metamask/base-controller';
import {
  ChainId,
  NetworkType,
  toHex,
  ORIGIN_METAMASK,
  InfuraNetworkType,
} from '@metamask/controller-utils';
import { MockPollingBlockTracker } from '@metamask/eth-block-tracker';
import type { InternalProvider } from '@metamask/eth-json-rpc-provider';
import { MockInternalProvider } from '@metamask/eth-json-rpc-provider';
import HttpProvider from '@metamask/ethjs-provider-http';
import { Messenger, MOCK_ANY_NAMESPACE } from '@metamask/messenger';
import type {
  MockAnyNamespace,
  MessengerActions,
  MessengerEvents,
} from '@metamask/messenger';
import type {
  BlockTracker,
  NetworkClientConfiguration,
  NetworkClientId,
  NetworkState,
  Provider,
} from '@metamask/network-controller';
import {
  NetworkClientType,
  NetworkStatus,
  getDefaultNetworkControllerState,
} from '@metamask/network-controller';
import { errorCodes, providerErrors } from '@metamask/rpc-errors';
import type { Hex } from '@metamask/utils';
import { createDeferredPromise } from '@metamask/utils';
import assert from 'assert';
import { v1 as uuidV1 } from 'uuid';
import type { Mock, Mocked, MockedClass, MockedFunction } from 'vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { flushPromises } from '../../../tests/vitest/helpers.js';
import {
  buildCustomNetworkClientConfiguration,
  buildMockFindNetworkClientIdByChainId,
  buildMockGetNetworkClientById,
} from '../../network-controller/tests/helpers.js';
import { CHAIN_IDS } from './constants.js';
import { DefaultGasFeeFlow } from './gas-flows/DefaultGasFeeFlow.js';
import { LineaGasFeeFlow } from './gas-flows/LineaGasFeeFlow.js';
import { RandomisedEstimationsGasFeeFlow } from './gas-flows/RandomisedEstimationsGasFeeFlow.js';
import { TestGasFeeFlow } from './gas-flows/TestGasFeeFlow.js';
import {
  updateTransactionGasEstimates,
  GasFeePoller,
} from './helpers/GasFeePoller.js';
import { MethodDataHelper } from './helpers/MethodDataHelper.js';
import { MultichainTrackingHelper } from './helpers/MultichainTrackingHelper.js';
import { PendingTransactionTracker } from './helpers/PendingTransactionTracker.js';
import {
  RESIMULATE_INTERVAL_MS,
  shouldResimulate,
} from './helpers/ResimulateHelper.js';
import { ExtraTransactionsPublishHook } from './hooks/ExtraTransactionsPublishHook.js';
import type {
  MethodData,
  TransactionControllerMessenger,
  TransactionControllerOptions,
} from './TransactionController.js';
import { TransactionController } from './TransactionController.js';
import type {
  TransactionMeta,
  DappSuggestedGasFees,
  TransactionParams,
  TransactionError,
  GasFeeFlow,
  GasFeeFlowResponse,
  SubmitHistoryEntry,
  InternalAccount,
  PublishHook,
  GasFeeToken,
  GasFeeEstimates,
  SimulationData,
  GetSimulationConfig,
} from './types.js';
import {
  GasFeeEstimateLevel,
  GasFeeEstimateType,
  SimulationErrorCode,
  SimulationTokenStandard,
  TransactionContainerType,
  TransactionEnvelopeType,
  TransactionStatus,
  TransactionType,
  UserFeeLevel,
  WalletDevice,
} from './types.js';
import { getBalanceChanges } from './utils/balance-changes.js';
import { addTransactionBatch } from './utils/batch.js';
import { getDelegationAddress } from './utils/eip7702.js';
import {
  getGasEstimateBuffer,
  getSubmitHistoryLimit,
  getTransactionHistoryLimit,
} from './utils/feature-flags.js';
import { updateFirstTimeInteraction } from './utils/first-time-interaction.js';
import { getGasFeeTokens } from './utils/gas-fee-tokens.js';
import { updateGasFees } from './utils/gas-fees.js';
import { getGasFeeFlow } from './utils/gas-flow.js';
import {
  addGasBuffer,
  estimateGas,
  estimateGasBatch,
  updateGas,
} from './utils/gas.js';
import {
  getTransactionLayer1GasFee,
  updateTransactionLayer1GasFee,
} from './utils/layer1-gas-fee-flow.js';
import { rpcRequest } from './utils/provider.js';
import {
  updatePostTransactionBalance,
  updateSwapsTransaction,
} from './utils/swaps.js';
import * as transactionTypeUtils from './utils/transaction-type.js';
import { ErrorCode } from './utils/validation.js';

type AllTransactionControllerActions =
  MessengerActions<TransactionControllerMessenger>;

type AllTransactionControllerEvents =
  MessengerEvents<TransactionControllerMessenger>;

type RootMessenger = Messenger<
  MockAnyNamespace,
  AllTransactionControllerActions,
  AllTransactionControllerEvents
>;

const MOCK_V1_UUID = '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d';
const TRANSACTION_HASH_MOCK = '0x123456';
const DATA_MOCK = '0x12345678';
const VALUE_MOCK = '0xabcd';
const ORIGIN_MOCK = 'test.com';
const GAS_FEE_TOKEN_ADDRESS_MOCK = '0x20c0000000000000000000000000000000000000';
const { projectLoggerMock } = vi.hoisted(() => ({
  projectLoggerMock: Object.assign(vi.fn(), { extend: vi.fn(() => vi.fn()) }),
}));

vi.mock('./api/accounts-api');
vi.mock('./gas-flows/DefaultGasFeeFlow');
vi.mock('./gas-flows/RandomisedEstimationsGasFeeFlow');
vi.mock('./gas-flows/LineaGasFeeFlow');
vi.mock('./gas-flows/TestGasFeeFlow');
vi.mock('./helpers/GasFeePoller');
vi.mock('./helpers/MethodDataHelper');
vi.mock('./helpers/MultichainTrackingHelper');
vi.mock('./helpers/PendingTransactionTracker');
vi.mock('./hooks/ExtraTransactionsPublishHook');
vi.mock('./logger.js', () => ({
  createModuleLogger: vi.fn(() => vi.fn()),
  incomingTransactionsLogger: vi.fn(),
  lifecycleLogger: vi.fn(),
  projectLogger: projectLoggerMock,
}));
vi.mock('./utils/batch');
vi.mock('./utils/feature-flags');
vi.mock('./utils/first-time-interaction');
vi.mock('./utils/gas');
vi.mock('./utils/gas-fee-tokens');
vi.mock('./utils/gas-fees');
vi.mock('./utils/gas-flow');
vi.mock('./utils/layer1-gas-fee-flow');
vi.mock(import('./utils/provider.js'), async (importOriginal) => ({
  ...(await importOriginal()),
  getProvider: vi.fn(),
  rpcRequest: vi.fn(),
}));
vi.mock('./utils/balance-changes');
vi.mock('./utils/swaps');
vi.mock('uuid');

vi.mock(import('./helpers/ResimulateHelper.js'), async (importOriginal) => ({
  ...(await importOriginal()),
  shouldResimulate: vi.fn(),
}));

vi.mock(import('./utils/eip7702.js'), async (importOriginal) => ({
  ...(await importOriginal()),
  getDelegationAddress: vi.fn(),
  doesChainSupportEIP7702: vi.fn(),
}));

/**
 * Builds a mock block tracker with a canned block number that can be used in
 * tests.
 *
 * @param latestBlockNumber - The block number that the block tracker should
 * always return.
 * @param provider - json rpc provider
 * @returns The mocked block tracker.
 */
function buildMockBlockTracker(
  latestBlockNumber: string,
  provider: InternalProvider,
): BlockTracker {
  return new MockPollingBlockTracker({ provider, latestBlockNumber });
}

/**
 * Builds a mock gas fee flow.
 *
 * @returns The mocked gas fee flow.
 */
function buildMockGasFeeFlow(): Mocked<GasFeeFlow> {
  return {
    matchesTransaction: vi.fn(),
    getGasFees: vi.fn(),
  };
}

/**
 * Wait for the controller to emit a transaction finished event.
 *
 * @param messenger - The messenger to monitor.
 * @param options - Options to customize the wait.
 * @param options.confirmed - Whether to wait for the transaction to be confirmed or just finished.
 * @returns A promise that resolves with the transaction meta when the transaction is finished.
 */
function waitForTransactionFinished(
  messenger: TransactionControllerMessenger | RootMessenger,
  { confirmed = false } = {},
): Promise<TransactionMeta> {
  const eventName = confirmed
    ? 'TransactionController:transactionConfirmed'
    : 'TransactionController:transactionFinished';
  return new Promise((resolve) => {
    const subscriber = (transactionMeta: TransactionMeta): void => {
      resolve(transactionMeta);
      messenger.unsubscribe(eventName, subscriber);
    };
    messenger.subscribe(eventName, subscriber);
  });
}

const INFURA_PROJECT_ID = 'testinfuraid';
const HTTP_PROVIDERS = {
  sepolia: new HttpProvider('https://sepolia.infura.io/v3/sepolia-pid'),
  // TODO: Investigate and address why tests break when mainnet has a different INFURA_PROJECT_ID
  mainnet: new HttpProvider(
    `https://mainnet.infura.io/v3/${INFURA_PROJECT_ID}`,
  ),
  linea: new HttpProvider('https://linea.infura.io/v3/linea-pid'),
  lineaSepolia: new HttpProvider(
    'https://linea-sepolia.infura.io/v3/linea-sepolia-pid',
  ),
  custom: new HttpProvider(`http://127.0.0.123:456/ethrpc?apiKey=foobar`),
  palm: new HttpProvider('https://palm-mainnet.infura.io/v3/palm-pid'),
};

type MockNetwork = {
  chainId: Hex;
  provider: Provider;
  blockTracker: BlockTracker;
  state: NetworkState;
  subscribe: (listener: (state: NetworkState) => void) => void;
};

const MOCK_NETWORK: MockNetwork = {
  chainId: ChainId.sepolia,
  provider: HTTP_PROVIDERS.sepolia,
  blockTracker: buildMockBlockTracker('0x102833C', HTTP_PROVIDERS.sepolia),
  state: {
    selectedNetworkClientId: NetworkType.sepolia,
    networksMetadata: {
      [NetworkType.sepolia]: {
        EIPS: { 1559: false },
        status: NetworkStatus.Available,
      },
    },
    networkConfigurationsByChainId: {},
  },
  subscribe: () => undefined,
};

const MOCK_LINEA_MAINNET_NETWORK: MockNetwork = {
  chainId: ChainId['linea-mainnet'],
  provider: HTTP_PROVIDERS.linea,
  blockTracker: buildMockBlockTracker('0xA6EDFC', HTTP_PROVIDERS.linea),
  state: {
    selectedNetworkClientId: NetworkType['linea-mainnet'],
    networksMetadata: {
      [NetworkType['linea-mainnet']]: {
        EIPS: { 1559: false },
        status: NetworkStatus.Available,
      },
    },
    networkConfigurationsByChainId: {},
  },
  subscribe: () => undefined,
};

const MOCK_LINEA_SEPOLIA_NETWORK: MockNetwork = {
  chainId: ChainId['linea-sepolia'],
  provider: HTTP_PROVIDERS.lineaSepolia,
  blockTracker: buildMockBlockTracker('0xA6EDFC', HTTP_PROVIDERS.lineaSepolia),
  state: {
    selectedNetworkClientId: NetworkType['linea-sepolia'],
    networksMetadata: {
      [NetworkType['linea-sepolia']]: {
        EIPS: { 1559: false },
        status: NetworkStatus.Available,
      },
    },
    networkConfigurationsByChainId: {},
  },
  subscribe: () => undefined,
};

const ACCOUNT_MOCK = '0x6bf137f335ea1b8f193b8f6ea92561a60d23a207';

const INTERNAL_ACCOUNT_MOCK: InternalAccount = {
  id: '58def058-d35f-49a1-a7ab-e2580565f6f5',
  address: ACCOUNT_MOCK,
  type: 'eip155:eoa',
  scopes: ['eip155:0'],
  options: {},
  methods: [],
  metadata: {
    name: 'Account 1',
    keyring: { type: 'HD Key Tree' },
    importTime: 1631619180000,
    lastSelected: 1631619180000,
  },
};

const ACCOUNT_2_MOCK = '0x08f137f335ea1b8f193b8f6ea92561a60d23a211';
const NONCE_MOCK = 12;
const ACTION_ID_MOCK = '123456';
const CHAIN_ID_MOCK = MOCK_NETWORK.chainId;
const NETWORK_CLIENT_ID_MOCK = 'networkClientIdMock';
const BATCH_ID_MOCK = '0xabcd12';
const ERROR_MESSAGE_MOCK = 'Test Error';

const TRANSACTION_META_MOCK = {
  chainId: ChainId.sepolia,
  hash: '0x1',
  id: '1',
  networkClientId: InfuraNetworkType.sepolia,
  status: TransactionStatus.confirmed as const,
  time: 123456789,
  txParams: {
    from: ACCOUNT_MOCK,
    to: ACCOUNT_2_MOCK,
    value: '0x42',
  },
} as unknown as TransactionMeta;

const TRANSACTION_META_2_MOCK = {
  chainId: ChainId.sepolia,
  hash: '0x2',
  id: '2',
  networkClientId: InfuraNetworkType.sepolia,
  status: TransactionStatus.confirmed as const,
  time: 987654321,
  txParams: {
    from: '0x3',
  },
} as unknown as TransactionMeta;

const SIMULATION_DATA_RESULT_MOCK: SimulationData = {
  nativeBalanceChange: {
    previousBalance: '0x0',
    newBalance: '0x1',
    difference: '0x1',
    isDecrease: false,
  },
  tokenBalanceChanges: [
    {
      address: '0x123',
      standard: SimulationTokenStandard.erc721,
      id: '0x456',
      previousBalance: '0x1',
      newBalance: '0x3',
      difference: '0x2',
      isDecrease: false,
    },
  ],
};

const GAS_FEE_TOKEN_MOCK: GasFeeToken = {
  amount: '0x1',
  balance: '0x2',
  decimals: 18,
  gas: '0x3',
  gasTransfer: '0x4',
  maxFeePerGas: '0x4',
  maxPriorityFeePerGas: '0x5',
  rateWei: '0x6',
  recipient: '0x7',
  symbol: 'ETH',
  tokenAddress: '0x8',
};

const GAS_FEE_ESTIMATES_MOCK: GasFeeFlowResponse = {
  estimates: {
    type: GasFeeEstimateType.GasPrice,
    gasPrice: '0x1',
  },
};

const METHOD_DATA_MOCK: MethodData = {
  registryMethod: 'testMethod(uint256,uint256)',
  parsedRegistryMethod: {
    name: 'testMethod',
    args: [{ type: 'uint256' }, { type: 'uint256' }],
  },
};

describe('TransactionController', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  // `v1` is overloaded; naming the signature used here avoids resolving to the
  // last overload, which returns a `Uint8Array`.
  const uuidV1Mock = vi.mocked<() => string>(uuidV1);
  const rpcRequestMock = vi.mocked(rpcRequest);
  const updateGasMock = vi.mocked(updateGas);
  const updateGasFeesMock = vi.mocked(updateGasFees);
  const estimateGasMock = vi.mocked(estimateGas);
  const estimateGasBatchMock = vi.mocked(estimateGasBatch);
  const addGasBufferMock = vi.mocked(addGasBuffer);
  const updateSwapsTransactionMock = vi.mocked(updateSwapsTransaction);
  const updatePostTransactionBalanceMock = vi.mocked(
    updatePostTransactionBalance,
  );
  const defaultGasFeeFlowClassMock = vi.mocked(DefaultGasFeeFlow);
  const lineaGasFeeFlowClassMock = vi.mocked(LineaGasFeeFlow);
  const randomisedEstimationsGasFeeFlowClassMock = vi.mocked(
    RandomisedEstimationsGasFeeFlow,
  );
  const testGasFeeFlowClassMock = vi.mocked(TestGasFeeFlow);
  const gasFeePollerClassMock = vi.mocked(GasFeePoller);
  const updateTransactionGasEstimatesMock = vi.mocked(
    updateTransactionGasEstimates,
  );
  const getBalanceChangesMock = vi.mocked(getBalanceChanges);
  const getGasFeeTokensMock = vi.mocked(getGasFeeTokens);
  const getTransactionLayer1GasFeeMock = vi.mocked(getTransactionLayer1GasFee);
  const getGasFeeFlowMock = vi.mocked(getGasFeeFlow);
  const shouldResimulateMock = vi.mocked(shouldResimulate);
  const addTransactionBatchMock = vi.mocked(addTransactionBatch);
  const methodDataHelperClassMock = vi.mocked(MethodDataHelper);
  const getDelegationAddressMock = vi.mocked(getDelegationAddress);
  const updateFirstTimeInteractionMock = vi.mocked(updateFirstTimeInteraction);
  const getSubmitHistoryLimitMock = vi.mocked(getSubmitHistoryLimit);
  const getTransactionHistoryLimitMock = vi.mocked(getTransactionHistoryLimit);

  let getNonceLockSpy: Mock;
  let pendingTransactionTrackerMock: Mocked<PendingTransactionTracker>;
  let multichainTrackingHelperMock: Mocked<MultichainTrackingHelper>;
  let defaultGasFeeFlowMock: Mocked<DefaultGasFeeFlow>;
  let lineaGasFeeFlowMock: Mocked<LineaGasFeeFlow>;
  let randomisedEstimationsGasFeeFlowMock: Mocked<RandomisedEstimationsGasFeeFlow>;
  let testGasFeeFlowMock: Mocked<TestGasFeeFlow>;
  let gasFeePollerMock: Mocked<GasFeePoller>;
  let methodDataHelperMock: Mocked<MethodDataHelper>;
  let timeCounter = 0;
  let signMock: Mock;
  let isEIP7702GasFeeTokensEnabledMock: Mock;

  const pendingTransactionTrackerClassMock =
    PendingTransactionTracker as MockedClass<typeof PendingTransactionTracker>;

  const multichainTrackingHelperClassMock =
    MultichainTrackingHelper as MockedClass<typeof MultichainTrackingHelper>;

  /**
   * Constructs an instance of the TransactionController and supporting data for
   * use in tests.
   *
   * @param args - The arguments to this function.
   * @param args.options - TransactionController options.
   * @param args.network - The mock network to use with the controller.
   * @param args.network.blockTracker - The desired block tracker associated
   * with the network.
   * @param args.network.provider - The desired provider associated with the
   * provider.
   * @param args.network.state - The desired NetworkController state.
   * @param args.network.onNetworkStateChange - The function to subscribe to
   * changes in the NetworkController state.
   * @param args.messengerOptions - Options to build the mock unrestricted
   * messenger.
   * @param args.messengerOptions.addTransactionApprovalRequest - Options to
   * mock the `ApprovalController:addRequest` action call for transactions.
   * @param args.selectedAccount - The selected account to use with the controller.
   * @param args.mockNetworkClientConfigurationsByNetworkClientId - Network
   * client configurations by network client ID.
   * @param args.updateToInitialState - Whether to apply the controller state after instantiation via the `update` method.
   * This is required if unapproved transactions are included since they are cleared during instantiation.
   * @returns The new TransactionController instance.
   */
  function setupController({
    options: givenOptions = {},
    network = {},
    messengerOptions = {},
    selectedAccount = INTERNAL_ACCOUNT_MOCK,
    mockNetworkClientConfigurationsByNetworkClientId = {
      [NETWORK_CLIENT_ID_MOCK]: buildCustomNetworkClientConfiguration({
        chainId: CHAIN_ID_MOCK,
      }),
    },
    updateToInitialState = false,
  }: {
    options?: Partial<ConstructorParameters<typeof TransactionController>[0]>;
    network?: {
      blockTracker?: BlockTracker;
      provider?: Provider;
      state?: Partial<NetworkState>;
      onNetworkStateChange?: (
        listener: (networkState: NetworkState) => void,
      ) => void;
    };
    messengerOptions?: {
      addTransactionApprovalRequest?: Parameters<
        typeof mockAddTransactionApprovalRequest
      >[1];
    };
    selectedAccount?: InternalAccount;
    mockNetworkClientConfigurationsByNetworkClientId?: Record<
      NetworkClientId,
      NetworkClientConfiguration
    >;
    updateToInitialState?: boolean;
  } = {}): {
    controller: TransactionController;
    messenger: RootMessenger;
    rootMessenger: RootMessenger;
    mockTransactionApprovalRequest: {
      promise: Promise<AddResult>;
      approve: (approvalResult?: Partial<AddResult>) => void;
      reject: (rejectionError: unknown) => void;
      actionHandlerMock: Mock;
    };
    mockGetSelectedAccount: Mock;
    changeNetwork: (params: {
      selectedNetworkClientId: NetworkClientId;
    }) => void;
  } {
    let networkState = {
      ...getDefaultNetworkControllerState(),
      selectedNetworkClientId: MOCK_NETWORK.state.selectedNetworkClientId,
      ...network.state,
    };
    const onNetworkDidChangeListeners: ((state: NetworkState) => void)[] = [];
    const changeNetwork = ({
      selectedNetworkClientId,
    }: {
      selectedNetworkClientId: NetworkClientId;
    }): void => {
      networkState = {
        ...networkState,
        selectedNetworkClientId,
      };
      onNetworkDidChangeListeners.forEach((listener) => {
        listener(networkState);
      });
    };
    const rootMessenger: RootMessenger = new Messenger({
      namespace: MOCK_ANY_NAMESPACE,
    });
    const getNetworkClientById = buildMockGetNetworkClientById(
      mockNetworkClientConfigurationsByNetworkClientId,
    );
    rootMessenger.registerActionHandler(
      'NetworkController:getNetworkClientById',
      getNetworkClientById,
    );

    const findNetworkClientIdByChainId =
      buildMockFindNetworkClientIdByChainId();
    rootMessenger.registerActionHandler(
      'NetworkController:findNetworkClientIdByChainId',
      findNetworkClientIdByChainId,
    );

    const { addTransactionApprovalRequest = { state: 'pending' } } =
      messengerOptions;
    const mockTransactionApprovalRequest = mockAddTransactionApprovalRequest(
      rootMessenger,
      addTransactionApprovalRequest,
    );

    const {
      messenger: givenRestrictedMessenger,
      ...otherOptions
    }: Partial<TransactionControllerOptions> = {
      disableSwaps: false,
      getPermittedAccounts: async () => [ACCOUNT_MOCK],
      hooks: {},
      isEIP7702GasFeeTokensEnabled: isEIP7702GasFeeTokensEnabledMock,
      publicKeyEIP7702: '0x1234',
      ...givenOptions,
    };

    const transactionControllerMessenger: TransactionControllerMessenger =
      givenRestrictedMessenger ??
      new Messenger({
        namespace: 'TransactionController',
        parent: rootMessenger,
      });
    rootMessenger.delegate({
      messenger: transactionControllerMessenger,
      actions: [
        'AccountsController:getSelectedAccount',
        'AccountsController:getState',
        'ApprovalController:addRequest',
        'GasFeeController:fetchGasFeeEstimates',
        'KeyringController:signTransaction',
        'NetworkController:findNetworkClientIdByChainId',
        'NetworkController:getEIP1559Compatibility',
        'NetworkController:getNetworkClientById',
        'NetworkController:getNetworkClientRegistry',
        'NetworkController:getState',
        'RemoteFeatureFlagController:getState',
        'SentinelApiService:simulateTransactions',
      ],
    });

    const mockGetSelectedAccount = vi.fn().mockReturnValue(selectedAccount);
    rootMessenger.registerActionHandler(
      'AccountsController:getSelectedAccount',
      mockGetSelectedAccount,
    );

    rootMessenger.registerActionHandler(
      'AccountsController:getState',
      () => ({}) as never,
    );

    const remoteFeatureFlagControllerGetStateMock = vi.fn().mockReturnValue({
      featureFlags: {},
    });

    rootMessenger.registerActionHandler(
      'RemoteFeatureFlagController:getState',
      remoteFeatureFlagControllerGetStateMock,
    );

    rootMessenger.registerActionHandler(
      'NetworkController:getEIP1559Compatibility',
      async () => false,
    );

    rootMessenger.registerActionHandler('NetworkController:getState', () => ({
      ...getDefaultNetworkControllerState(),
      selectedNetworkClientId: MOCK_NETWORK.state.selectedNetworkClientId,
      ...network.state,
    }));

    rootMessenger.registerActionHandler(
      'NetworkController:getNetworkClientRegistry',
      () => ({}),
    );

    rootMessenger.registerActionHandler(
      'GasFeeController:fetchGasFeeEstimates',
      async () => ({}) as never,
    );

    rootMessenger.registerActionHandler(
      'KeyringController:signTransaction',
      signMock,
    );

    const controller = new TransactionController({
      ...otherOptions,
      messenger: transactionControllerMessenger,
    } as TransactionControllerOptions);

    const state = givenOptions?.state;

    if (updateToInitialState && state) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (controller as any).update(() => state);
    }

    multichainTrackingHelperClassMock.mock.calls[0][0].createPendingTransactionTracker(
      {
        blockTracker: network.blockTracker ?? MOCK_NETWORK.blockTracker,
        networkClientId: networkState.selectedNetworkClientId,
      },
    );

    getDelegationAddressMock.mockResolvedValue(undefined);

    remoteFeatureFlagControllerGetStateMock.mockReturnValue({
      remoteFeatureFlags: {},
    });

    return {
      controller,
      messenger: transactionControllerMessenger,
      rootMessenger,
      mockTransactionApprovalRequest,
      mockGetSelectedAccount,
      changeNetwork,
    };
  }

  /**
   * Mocks the `ApprovalController:addRequest` action that the
   * TransactionController calls as it creates transactions.
   *
   * This helper allows the `addRequest` action to be in one of three states:
   * approved, rejected, or pending. In the approved state, the promise which
   * the action returns is resolved ahead of time, and in the rejected state,
   * the promise is rejected ahead of time. Otherwise, in the pending state, the
   * promise is unresolved and it is assumed that the test will resolve or
   * reject the promise.
   *
   * @param messenger - The unrestricted messenger.
   * @param options - An options bag which will be used to create an action
   * handler that places the approval request in a certain state. The `state`
   * option controls the state of the promise as outlined above: if the `state`
   * is approved, then its `result` may be specified; if the `state` is
   * rejected, then its `error` may be specified.
   * @returns An object which contains the aforementioned promise, functions to
   * manually approve or reject the approval (and therefore the promise), and
   * finally the mocked version of the action handler itself.
   */
  function mockAddTransactionApprovalRequest(
    messenger: RootMessenger,
    options:
      | {
          state: 'approved';
          result?: Partial<AddResult>;
        }
      | {
          state: 'rejected';
          error?: unknown;
        }
      | {
          state: 'pending';
        },
  ): {
    promise: Promise<AddResult>;
    approve: (approvalResult?: Partial<AddResult>) => void;
    reject: (rejectionError: unknown) => void;
    actionHandlerMock: Mock<ApprovalControllerAddRequestAction['handler']>;
  } {
    const { promise, resolve, reject } = createDeferredPromise<AddResult>();

    const approveTransaction = (approvalResult?: Partial<AddResult>): void => {
      resolve({
        resultCallbacks: {
          success() {
            // do nothing
          },
          error() {
            // do nothing
          },
        },
        ...approvalResult,
      });
    };

    const rejectTransaction = (
      rejectionError: unknown = {
        code: errorCodes.provider.userRejectedRequest,
      },
    ): void => {
      reject(rejectionError);
    };

    const actionHandlerMock: Mock<
      ApprovalControllerAddRequestAction['handler']
    > = vi.fn().mockImplementation(() => {
      if (options.state === 'approved') {
        approveTransaction(options.result);
      } else if (options.state === 'rejected') {
        rejectTransaction(options.error);
      }

      return promise;
    });

    messenger.registerActionHandler(
      'ApprovalController:addRequest',
      actionHandlerMock,
    );

    return {
      promise,
      approve: approveTransaction,
      reject: rejectTransaction,
      actionHandlerMock,
    };
  }

  beforeEach(() => {
    vi.resetAllMocks();

    vi.spyOn(Date, 'now').mockImplementation(() => {
      timeCounter += 1;
      return timeCounter;
    });

    uuidV1Mock.mockReturnValue(MOCK_V1_UUID);

    rpcRequestMock.mockImplementation(async ({ method }) => {
      if (method === 'eth_sendRawTransaction') {
        return TRANSACTION_HASH_MOCK;
      }

      if (method === 'eth_getBalance') {
        return '0x0';
      }

      return;
    });

    getNonceLockSpy = vi.fn().mockResolvedValue({
      nextNonce: NONCE_MOCK,
      releaseLock: () => Promise.resolve(),
    });

    pendingTransactionTrackerMock = {
      start: vi.fn(),
      stop: vi.fn(),
      startIfPendingTransactions: vi.fn(),
      hub: {
        on: vi.fn(),
        removeAllListeners: vi.fn(),
      },
      onStateChange: vi.fn(),
      forceCheckTransaction: vi.fn(),
    } as unknown as Mocked<PendingTransactionTracker>;

    pendingTransactionTrackerClassMock.mockImplementation(function () {
      return pendingTransactionTrackerMock;
    });

    multichainTrackingHelperClassMock.mockImplementation(function () {
      multichainTrackingHelperMock = {
        getNetworkClient: vi.fn().mockImplementation(() => {
          return {
            configuration: {
              chainId: CHAIN_ID_MOCK,
            },
            id: NETWORK_CLIENT_ID_MOCK,
            provider: new MockInternalProvider(),
          };
        }),
        checkForPendingTransactionAndStartPolling: vi.fn(),
        getNonceLock: getNonceLockSpy,
        initialize: vi.fn(),
        has: vi.fn().mockReturnValue(true),
      } as unknown as Mocked<MultichainTrackingHelper>;
      return multichainTrackingHelperMock;
    });

    defaultGasFeeFlowClassMock.mockImplementation(function () {
      defaultGasFeeFlowMock = {
        matchesTransaction: () => false,
      } as unknown as Mocked<DefaultGasFeeFlow>;
      return defaultGasFeeFlowMock;
    });

    lineaGasFeeFlowClassMock.mockImplementation(function () {
      lineaGasFeeFlowMock = {
        matchesTransaction: () => false,
      } as unknown as Mocked<LineaGasFeeFlow>;
      return lineaGasFeeFlowMock;
    });

    randomisedEstimationsGasFeeFlowClassMock.mockImplementation(function () {
      randomisedEstimationsGasFeeFlowMock = {
        matchesTransaction: () => false,
      } as unknown as Mocked<RandomisedEstimationsGasFeeFlow>;
      return randomisedEstimationsGasFeeFlowMock;
    });

    testGasFeeFlowClassMock.mockImplementation(function () {
      testGasFeeFlowMock = {
        matchesTransaction: () => false,
      } as unknown as Mocked<TestGasFeeFlow>;
      return testGasFeeFlowMock;
    });

    gasFeePollerClassMock.mockImplementation(function () {
      gasFeePollerMock = {
        hub: {
          on: vi.fn(),
        },
      } as unknown as Mocked<GasFeePoller>;
      return gasFeePollerMock;
    });

    methodDataHelperClassMock.mockImplementation(function () {
      methodDataHelperMock = {
        lookup: vi.fn(),
        hub: {
          on: vi.fn(),
        },
      } as unknown as Mocked<MethodDataHelper>;
      return methodDataHelperMock;
    });

    updateSwapsTransactionMock.mockImplementation(
      (transactionMeta) => transactionMeta,
    );

    signMock = vi
      .fn()
      .mockImplementation(async (transaction) => transaction.toJSON());
    isEIP7702GasFeeTokensEnabledMock = vi.fn().mockResolvedValue(false);
    getBalanceChangesMock.mockResolvedValue({
      simulationData: SIMULATION_DATA_RESULT_MOCK,
    });

    updateFirstTimeInteractionMock.mockResolvedValue(undefined);

    getSubmitHistoryLimitMock.mockReturnValue(100);
    getTransactionHistoryLimitMock.mockReturnValue(40);
  });

  describe('constructor', () => {
    it('sets default state', () => {
      const { controller } = setupController();
      expect(controller.state).toStrictEqual({
        batchTransactionCounts: {},
        methodData: {},
        transactions: [],
        transactionBatches: [],
        lastFetchedBlockNumbers: {},
        submitHistory: [],
      });
    });

    it('provides gas fee flows to GasFeePoller in correct order', () => {
      setupController();

      expect(gasFeePollerClassMock).toHaveBeenCalledTimes(1);
      expect(gasFeePollerClassMock).toHaveBeenCalledWith(
        expect.objectContaining({
          gasFeeFlows: [
            randomisedEstimationsGasFeeFlowMock,
            lineaGasFeeFlowMock,
            defaultGasFeeFlowMock,
          ],
        }),
      );
    });

    it('provides only test flow if option set', () => {
      setupController({
        options: {
          testGasFeeFlows: true,
        },
      });

      expect(gasFeePollerClassMock).toHaveBeenCalledTimes(1);
      expect(gasFeePollerClassMock).toHaveBeenCalledWith(
        expect.objectContaining({
          gasFeeFlows: [testGasFeeFlowMock],
        }),
      );
    });

    it('fails approved and signed transactions for all chains', async () => {
      const mockTransactionMeta = {
        from: ACCOUNT_MOCK,
        txParams: {
          from: ACCOUNT_MOCK,
          to: ACCOUNT_2_MOCK,
        },
      };
      const mockedTransactions = [
        {
          id: '123',
          chainId: toHex(5),
          status: TransactionStatus.approved,
          ...mockTransactionMeta,
        },
        {
          id: '456',
          chainId: toHex(1),
          status: TransactionStatus.approved,
          ...mockTransactionMeta,
        },
        {
          id: '789',
          chainId: toHex(16),
          status: TransactionStatus.approved,
          ...mockTransactionMeta,
        },
        {
          id: '111',
          chainId: toHex(5),
          status: TransactionStatus.signed,
          ...mockTransactionMeta,
        },
        {
          id: '222',
          chainId: toHex(1),
          status: TransactionStatus.signed,
          ...mockTransactionMeta,
        },
        {
          id: '333',
          chainId: toHex(16),
          status: TransactionStatus.signed,
          ...mockTransactionMeta,
        },
      ];

      const mockedControllerState = {
        transactions: mockedTransactions,
        methodData: {},
        lastFetchedBlockNumbers: {},
      };

      const { controller } = setupController({
        options: {
          // TODO: Replace `any` with type
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          state: mockedControllerState as any,
        },
      });

      await flushPromises();

      const { transactions } = controller.state;

      expect(transactions[0].status).toBe(TransactionStatus.failed);
      expect(transactions[1].status).toBe(TransactionStatus.failed);
      expect(transactions[2].status).toBe(TransactionStatus.failed);
      expect(transactions[3].status).toBe(TransactionStatus.failed);
      expect(transactions[4].status).toBe(TransactionStatus.failed);
      expect(transactions[5].status).toBe(TransactionStatus.failed);
    });

    it('fails required transactions of approved and signed transactions', async () => {
      const mockTransactionMeta = {
        from: ACCOUNT_MOCK,
        txParams: {
          from: ACCOUNT_MOCK,
          to: ACCOUNT_2_MOCK,
        },
      };
      const mockedTransactions = [
        {
          id: '123',
          chainId: toHex(5),
          status: TransactionStatus.approved,
          requiredTransactionIds: ['222', '333'],
          ...mockTransactionMeta,
        },
        {
          id: '111',
          chainId: toHex(5),
          status: TransactionStatus.signed,
          ...mockTransactionMeta,
        },
        {
          id: '222',
          chainId: toHex(1),
          status: TransactionStatus.confirmed,
          ...mockTransactionMeta,
        },
        {
          id: '333',
          chainId: toHex(16),
          status: TransactionStatus.submitted,
          ...mockTransactionMeta,
        },
      ];

      const mockedControllerState = {
        transactions: mockedTransactions,
        methodData: {},
        lastFetchedBlockNumbers: {},
      };

      const { controller } = setupController({
        options: {
          // TODO: Replace `any` with type
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          state: mockedControllerState as any,
        },
      });

      await flushPromises();

      const { transactions } = controller.state;

      expect(
        transactions.map((transaction) => [transaction.id, transaction.status]),
      ).toStrictEqual([
        ['333', TransactionStatus.failed],
        ['222', TransactionStatus.confirmed],
        ['111', TransactionStatus.failed],
        ['123', TransactionStatus.failed],
      ]);
    });

    it('uses alternate error message when all required transactions are confirmed', async () => {
      const mockTransactionMeta = {
        from: ACCOUNT_MOCK,
        txParams: {
          from: ACCOUNT_MOCK,
          to: ACCOUNT_2_MOCK,
        },
      };

      const mockedTransactions = [
        {
          id: '123',
          chainId: toHex(5),
          status: TransactionStatus.approved,
          requiredTransactionIds: ['222', '333'],
          ...mockTransactionMeta,
        },
        {
          id: '222',
          chainId: toHex(1),
          status: TransactionStatus.confirmed,
          ...mockTransactionMeta,
        },
        {
          id: '333',
          chainId: toHex(16),
          status: TransactionStatus.confirmed,
          ...mockTransactionMeta,
        },
      ];

      const mockedControllerState = {
        transactions: mockedTransactions,
        methodData: {},
        lastFetchedBlockNumbers: {},
      };

      const { controller } = setupController({
        options: {
          // TODO: Replace `any` with type
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          state: mockedControllerState as any,
        },
      });

      await flushPromises();

      const { transactions } = controller.state;

      const incompleteTransaction = transactions.find((tx) => tx.id === '123');

      expect(incompleteTransaction?.status).toBe(TransactionStatus.failed);
      expect(incompleteTransaction?.error?.message).toBe(
        'Transaction incomplete at startup with all required transactions confirmed',
      );
    });

    it('uses default error message when not all required transactions are confirmed', async () => {
      const mockTransactionMeta = {
        from: ACCOUNT_MOCK,
        txParams: {
          from: ACCOUNT_MOCK,
          to: ACCOUNT_2_MOCK,
        },
      };

      const mockedTransactions = [
        {
          id: '123',
          chainId: toHex(5),
          status: TransactionStatus.approved,
          requiredTransactionIds: ['222', '333'],
          ...mockTransactionMeta,
        },
        {
          id: '222',
          chainId: toHex(1),
          status: TransactionStatus.confirmed,
          ...mockTransactionMeta,
        },
        {
          id: '333',
          chainId: toHex(16),
          status: TransactionStatus.submitted,
          ...mockTransactionMeta,
        },
      ];

      const mockedControllerState = {
        transactions: mockedTransactions,
        methodData: {},
        lastFetchedBlockNumbers: {},
      };

      const { controller } = setupController({
        options: {
          // TODO: Replace `any` with type
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          state: mockedControllerState as any,
        },
      });

      await flushPromises();

      const { transactions } = controller.state;

      const incompleteTransaction = transactions.find((tx) => tx.id === '123');

      expect(incompleteTransaction?.status).toBe(TransactionStatus.failed);
      expect(incompleteTransaction?.error?.message).toBe(
        'Transaction incomplete at startup',
      );
    });

    it('uses default error message when transaction has no required transaction IDs', async () => {
      const mockTransactionMeta = {
        from: ACCOUNT_MOCK,
        txParams: {
          from: ACCOUNT_MOCK,
          to: ACCOUNT_2_MOCK,
        },
      };

      const mockedTransactions = [
        {
          id: '123',
          chainId: toHex(5),
          status: TransactionStatus.approved,
          ...mockTransactionMeta,
        },
      ];

      const mockedControllerState = {
        transactions: mockedTransactions,
        methodData: {},
        lastFetchedBlockNumbers: {},
      };

      const { controller } = setupController({
        options: {
          // TODO: Replace `any` with type
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          state: mockedControllerState as any,
        },
      });

      await flushPromises();

      const { transactions } = controller.state;

      const incompleteTransaction = transactions.find((tx) => tx.id === '123');

      expect(incompleteTransaction?.status).toBe(TransactionStatus.failed);
      expect(incompleteTransaction?.error?.message).toBe(
        'Transaction incomplete at startup',
      );
    });

    it('fails approved and signed transactions when isResumable is not provided', async () => {
      const mockTransactionMeta = {
        from: ACCOUNT_MOCK,
        txParams: {
          from: ACCOUNT_MOCK,
          to: ACCOUNT_2_MOCK,
        },
      };
      const mockedTransactions = [
        {
          id: '123',
          chainId: toHex(5),
          status: TransactionStatus.approved,
          ...mockTransactionMeta,
        },
        {
          id: '456',
          chainId: toHex(5),
          status: TransactionStatus.signed,
          ...mockTransactionMeta,
        },
      ];

      const { controller } = setupController({
        options: {
          // TODO: Replace `any` with type
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          state: { transactions: mockedTransactions } as any,
        },
      });

      await flushPromises();

      expect(
        controller.state.transactions.map((transaction) => [
          transaction.id,
          transaction.status,
          transaction.error?.message,
        ]),
      ).toStrictEqual(
        expect.arrayContaining([
          [
            '123',
            TransactionStatus.failed,
            'Transaction incomplete at startup',
          ],
          [
            '456',
            TransactionStatus.failed,
            'Transaction incomplete at startup',
          ],
        ]),
      );
    });

    it('does not fail resumable transactions or their required transactions', async () => {
      const mockTransactionMeta = {
        from: ACCOUNT_MOCK,
        txParams: {
          from: ACCOUNT_MOCK,
          to: ACCOUNT_2_MOCK,
        },
      };
      const mockedTransactions = [
        {
          id: '123',
          chainId: toHex(5),
          status: TransactionStatus.approved,
          requiredTransactionIds: ['222'],
          ...mockTransactionMeta,
        },
        {
          id: '222',
          chainId: toHex(5),
          status: TransactionStatus.submitted,
          ...mockTransactionMeta,
        },
      ];
      const isResumable = vi.fn().mockReturnValue(true);

      const { controller } = setupController({
        options: {
          isResumable,
          // TODO: Replace `any` with type
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          state: { transactions: mockedTransactions } as any,
        },
      });

      await flushPromises();

      expect(isResumable).toHaveBeenCalledTimes(1);
      expect(isResumable).toHaveBeenCalledWith(
        expect.objectContaining({ id: '123' }),
      );
      expect(
        controller.state.transactions.map((transaction) => [
          transaction.id,
          transaction.status,
        ]),
      ).toStrictEqual([
        ['222', TransactionStatus.submitted],
        ['123', TransactionStatus.approved],
      ]);
    });

    it('does not fail incomplete required transactions of resumable transactions', async () => {
      const mockTransactionMeta = {
        from: ACCOUNT_MOCK,
        txParams: {
          from: ACCOUNT_MOCK,
          to: ACCOUNT_2_MOCK,
        },
      };
      const mockedTransactions = [
        {
          id: '222',
          chainId: toHex(5),
          status: TransactionStatus.approved,
          ...mockTransactionMeta,
        },
        {
          id: '123',
          chainId: toHex(5),
          status: TransactionStatus.approved,
          requiredTransactionIds: ['222'],
          ...mockTransactionMeta,
        },
      ];

      const { controller } = setupController({
        options: {
          isResumable: (transactionMeta: TransactionMeta) =>
            transactionMeta.id === '123',
          // TODO: Replace `any` with type
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          state: { transactions: mockedTransactions } as any,
        },
      });

      await flushPromises();

      expect(
        controller.state.transactions.map((transaction) => [
          transaction.id,
          transaction.status,
        ]),
      ).toStrictEqual(
        expect.arrayContaining([
          ['222', TransactionStatus.approved],
          ['123', TransactionStatus.approved],
        ]),
      );
    });

    it('does not fail required transactions shared with a resumable transaction', async () => {
      const mockTransactionMeta = {
        from: ACCOUNT_MOCK,
        txParams: {
          from: ACCOUNT_MOCK,
          to: ACCOUNT_2_MOCK,
        },
      };
      const mockedTransactions = [
        {
          id: '333',
          chainId: toHex(5),
          status: TransactionStatus.submitted,
          ...mockTransactionMeta,
        },
        {
          id: '123',
          chainId: toHex(5),
          status: TransactionStatus.approved,
          requiredTransactionIds: ['333'],
          ...mockTransactionMeta,
        },
        {
          id: '456',
          chainId: toHex(5),
          status: TransactionStatus.approved,
          requiredTransactionIds: ['333'],
          ...mockTransactionMeta,
        },
      ];

      const { controller } = setupController({
        options: {
          isResumable: (transactionMeta: TransactionMeta) =>
            transactionMeta.id === '123',
          // TODO: Replace `any` with type
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          state: { transactions: mockedTransactions } as any,
        },
      });

      await flushPromises();

      expect(
        controller.state.transactions.map((transaction) => [
          transaction.id,
          transaction.status,
        ]),
      ).toStrictEqual(
        expect.arrayContaining([
          ['333', TransactionStatus.submitted],
          ['123', TransactionStatus.approved],
          ['456', TransactionStatus.failed],
        ]),
      );
    });

    it('fails incomplete transactions when isResumable throws', async () => {
      const mockTransactionMeta = {
        from: ACCOUNT_MOCK,
        txParams: {
          from: ACCOUNT_MOCK,
          to: ACCOUNT_2_MOCK,
        },
      };
      const mockedTransactions = [
        {
          id: '123',
          chainId: toHex(5),
          status: TransactionStatus.approved,
          ...mockTransactionMeta,
        },
      ];

      const { controller } = setupController({
        options: {
          isResumable: () => {
            throw new Error('Cannot resume');
          },
          // TODO: Replace `any` with type
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          state: { transactions: mockedTransactions } as any,
        },
      });

      await flushPromises();

      expect(controller.state.transactions[0].status).toBe(
        TransactionStatus.failed,
      );
      expect(controller.state.transactions[0].error?.message).toBe(
        'Transaction incomplete at startup',
      );
      expect(projectLoggerMock).toHaveBeenCalledWith(
        'isResumable error',
        expect.any(Error),
      );
    });

    it('fails signed transactions even when isSimulationEnabled throws', async () => {
      const mockTransactionMeta = {
        from: ACCOUNT_MOCK,
        txParams: {
          from: ACCOUNT_MOCK,
          to: ACCOUNT_2_MOCK,
        },
      };

      const mockedTransactions = [
        {
          id: '111',
          chainId: toHex(5),
          status: TransactionStatus.signed,
          ...mockTransactionMeta,
        },
        {
          id: '222',
          chainId: toHex(1),
          status: TransactionStatus.approved,
          ...mockTransactionMeta,
        },
      ];

      const mockedControllerState = {
        transactions: mockedTransactions,
        methodData: {},
        lastFetchedBlockNumbers: {},
      };

      const { controller } = setupController({
        options: {
          isSimulationEnabled: () => {
            throw new Error('Handler not registered');
          },
          // TODO: Replace `any` with type
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          state: mockedControllerState as any,
        },
      });

      await flushPromises();

      const { transactions } = controller.state;

      expect(transactions[0].status).toBe(TransactionStatus.failed);
      expect(transactions[1].status).toBe(TransactionStatus.failed);
    });

    it('removes unapproved transactions', async () => {
      const mockTransactionMeta = {
        from: ACCOUNT_MOCK,
        txParams: {
          from: ACCOUNT_MOCK,
          to: ACCOUNT_2_MOCK,
        },
      };

      const mockedTransactions = [
        {
          id: '123',
          chainId: toHex(5),
          status: TransactionStatus.unapproved,
          ...mockTransactionMeta,
        },
        {
          id: '456',
          chainId: toHex(1),
          status: TransactionStatus.unapproved,
          ...mockTransactionMeta,
        },
        {
          id: '789',
          chainId: toHex(16),
          status: TransactionStatus.unapproved,
          ...mockTransactionMeta,
        },
      ];

      const mockedControllerState = {
        transactions: mockedTransactions,
        methodData: {},
        lastFetchedBlockNumbers: {},
      };

      const { controller } = setupController({
        options: {
          // TODO: Replace `any` with type
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          state: mockedControllerState as any,
        },
      });

      await flushPromises();

      const { transactions } = controller.state;

      expect(transactions).toHaveLength(0);
    });

    it('updates state when helper emits update event', async () => {
      const { controller } = setupController();

      vi.mocked(methodDataHelperMock.hub.on).mock.calls[0][1]({
        fourBytePrefix: '0x12345678',
        methodData: METHOD_DATA_MOCK,
      });

      expect(controller.state.methodData).toStrictEqual({
        '0x12345678': METHOD_DATA_MOCK,
      });
    });
  });

  describe('estimateGas', () => {
    it('returns estimatedGas and simulation fails', async () => {
      const gasMock = '0x123';

      const simulationFailsMock = {
        errorKey: 'testKey',
      };

      const { controller } = setupController();

      estimateGasMock.mockResolvedValue({
        estimatedGas: gasMock,
        simulationFails: simulationFailsMock,
        // TODO: Replace `any` with type
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } as any);

      const { gas, simulationFails } = await controller.estimateGas(
        {
          from: ACCOUNT_MOCK,
          to: ACCOUNT_MOCK,
        },
        NETWORK_CLIENT_ID_MOCK,
      );

      expect(gas).toBe(gasMock);
      expect(simulationFails).toBe(simulationFailsMock);
    });
  });

  describe('estimateGasBuffered', () => {
    const getGasEstimateBufferMock = vi.mocked(getGasEstimateBuffer);

    const gasMock = '0x123';
    const blockGasLimitMock = '0x1234';
    const expectedEstimatedGas = '0x12345';
    const bufferMultiplierMock = 1.5;
    const multiplierMock = 1;

    const transactionMock: TransactionParams = {
      chainId: '0x1',
      from: ACCOUNT_MOCK,
      to: ACCOUNT_2_MOCK,
    };

    /**
     * Sets up a controller whose network client has the given configuration.
     *
     * @param options - The network client options.
     * @param options.chainId - The chain id returned by the network client.
     * @param options.networkClientType - The type of the network client.
     * @returns The controller and its messenger.
     */
    function setupWithNetworkClient({
      chainId = CHAIN_ID_MOCK,
      networkClientType = NetworkClientType.Infura,
    }: {
      chainId?: Hex;
      networkClientType?: NetworkClientType;
    } = {}): {
      controller: TransactionController;
      messenger: ReturnType<typeof setupController>['messenger'];
    } {
      const { controller, messenger } = setupController();

      multichainTrackingHelperMock.getNetworkClient.mockReturnValue({
        configuration: { chainId, type: networkClientType },
        id: NETWORK_CLIENT_ID_MOCK,
      } as unknown as ReturnType<MultichainTrackingHelper['getNetworkClient']>);

      getGasEstimateBufferMock.mockReturnValue(bufferMultiplierMock);

      estimateGasMock.mockResolvedValue({
        estimatedGas: gasMock,
        blockGasLimit: blockGasLimitMock,
        simulationFails: undefined,
        isUpgradeWithData: false,
      });

      addGasBufferMock.mockReturnValue(expectedEstimatedGas);

      return { controller, messenger };
    }

    it('returns estimated gas and simulation fails', async () => {
      const simulationFailsMock = {
        errorKey: 'testKey',
        reason: 'testReason',
        debug: {
          blockNumber: '123',
          blockGasLimit: '1234',
        },
      };

      const { controller } = setupWithNetworkClient();

      estimateGasMock.mockResolvedValue({
        estimatedGas: gasMock,
        blockGasLimit: blockGasLimitMock,
        simulationFails: simulationFailsMock,
        isUpgradeWithData: false,
      });

      const { gas, simulationFails } = await controller.estimateGasBuffered(
        transactionMock,
        multiplierMock,
        NETWORK_CLIENT_ID_MOCK,
      );

      expect(estimateGasMock).toHaveBeenCalledTimes(1);
      expect(estimateGasMock).toHaveBeenCalledWith({
        isSimulationEnabled: true,
        getSimulationConfig: expect.any(Function),
        messenger: expect.anything(),
        networkClientId: NETWORK_CLIENT_ID_MOCK,
        txParams: transactionMock,
      });

      expect(addGasBufferMock).toHaveBeenCalledTimes(1);
      expect(addGasBufferMock).toHaveBeenCalledWith(
        gasMock,
        blockGasLimitMock,
        multiplierMock,
      );

      expect(getGasEstimateBufferMock).not.toHaveBeenCalled();
      expect(gas).toBe(expectedEstimatedGas);
      expect(simulationFails).toBe(simulationFailsMock);
    });

    it('uses the controller gas estimate buffer when multiplier is omitted', async () => {
      const { controller } = setupWithNetworkClient({ chainId: '0x89' });

      const { gas } = await controller.estimateGasBuffered(
        transactionMock,
        undefined,
        NETWORK_CLIENT_ID_MOCK,
      );

      expect(getGasEstimateBufferMock).toHaveBeenCalledWith({
        chainId: '0x89',
        isCustomRPC: false,
        isUpgradeWithData: false,
        messenger: expect.anything(),
      });

      expect(addGasBufferMock).toHaveBeenCalledWith(
        gasMock,
        blockGasLimitMock,
        bufferMultiplierMock,
      );

      expect(gas).toBe(expectedEstimatedGas);
    });

    it('passes a custom network client as isCustomRPC', async () => {
      const { controller } = setupWithNetworkClient({
        networkClientType: NetworkClientType.Custom,
      });

      await controller.estimateGasBuffered(
        transactionMock,
        undefined,
        NETWORK_CLIENT_ID_MOCK,
      );

      expect(getGasEstimateBufferMock).toHaveBeenCalledWith(
        expect.objectContaining({
          isCustomRPC: true,
          isUpgradeWithData: false,
        }),
      );
    });

    it('passes isUpgradeWithData from the estimate', async () => {
      const { controller } = setupWithNetworkClient();

      estimateGasMock.mockResolvedValue({
        estimatedGas: gasMock,
        blockGasLimit: blockGasLimitMock,
        simulationFails: undefined,
        isUpgradeWithData: true,
      });

      await controller.estimateGasBuffered(
        transactionMock,
        undefined,
        NETWORK_CLIENT_ID_MOCK,
      );

      expect(getGasEstimateBufferMock).toHaveBeenCalledWith(
        expect.objectContaining({
          isCustomRPC: false,
          isUpgradeWithData: true,
        }),
      );
    });

    it('applies the controller gas estimate buffer when simulation fails', async () => {
      const simulationFailsMock = {
        errorKey: 'testKey',
        debug: {},
      };

      const { controller } = setupWithNetworkClient();

      estimateGasMock.mockResolvedValue({
        estimatedGas: gasMock,
        blockGasLimit: blockGasLimitMock,
        simulationFails: simulationFailsMock,
        isUpgradeWithData: false,
      });

      const { gas, simulationFails } = await controller.estimateGasBuffered(
        transactionMock,
        undefined,
        NETWORK_CLIENT_ID_MOCK,
      );

      expect(addGasBufferMock).toHaveBeenCalledWith(
        gasMock,
        blockGasLimitMock,
        bufferMultiplierMock,
      );

      expect(gas).toBe(expectedEstimatedGas);
      expect(simulationFails).toBe(simulationFailsMock);
    });
  });

  describe('addTransaction', () => {
    it('adds unapproved transaction to state', async () => {
      const { controller } = setupController();

      const mockDeviceConfirmedOn = WalletDevice.OTHER;
      const mockOrigin = 'origin';
      const mockSecurityAlertResponse = {
        result_type: 'Malicious',
        reason: 'blur_farming',
        description:
          'A SetApprovalForAll request was made on {contract}. We found the operator {operator} to be malicious',
        args: {
          contract: '0xa7206d878c5c3871826dfdb42191c49b1d11f466',
          operator: '0x92a3b9773b1763efa556f55ccbeb20441962d9b2',
        },
      };
      await controller.addTransaction(
        {
          from: ACCOUNT_MOCK,
          to: ACCOUNT_MOCK,
        },
        {
          assetsFiatValues: {
            sending: '100',
            receiving: '50',
          },
          deviceConfirmedOn: mockDeviceConfirmedOn,
          origin: mockOrigin,
          securityAlertResponse: mockSecurityAlertResponse,
          networkClientId: NETWORK_CLIENT_ID_MOCK,
        },
      );

      await flushPromises();

      const transactionMeta = controller.state.transactions[0];

      expect(updateSwapsTransactionMock).toHaveBeenCalledTimes(1);
      expect(transactionMeta.txParams.from).toBe(ACCOUNT_MOCK);
      expect(transactionMeta.assetsFiatValues).toStrictEqual({
        sending: '100',
        receiving: '50',
      });
      expect(transactionMeta.chainId).toBe(MOCK_NETWORK.chainId);
      expect(transactionMeta.deviceConfirmedOn).toBe(mockDeviceConfirmedOn);
      expect(transactionMeta.origin).toBe(mockOrigin);
      expect(transactionMeta.status).toBe(TransactionStatus.unapproved);
      expect(transactionMeta.securityAlertResponse).toStrictEqual(
        mockSecurityAlertResponse,
      );
      expect(updateFirstTimeInteractionMock).toHaveBeenCalledTimes(1);
    });

    it('adds unapproved transaction to state with gas fee token', async () => {
      const { controller } = setupController();

      const mockDeviceConfirmedOn = WalletDevice.OTHER;
      const mockOrigin = 'origin';
      const mockSecurityAlertResponse = {
        result_type: 'Malicious',
        reason: 'blur_farming',
        description:
          'A SetApprovalForAll request was made on {contract}. We found the operator {operator} to be malicious',
        args: {
          contract: '0xa7206d878c5c3871826dfdb42191c49b1d11f466',
          operator: '0x92a3b9773b1763efa556f55ccbeb20441962d9b2',
        },
      };
      await controller.addTransaction(
        {
          from: ACCOUNT_MOCK,
          to: ACCOUNT_MOCK,
        },
        {
          assetsFiatValues: {
            sending: '100',
            receiving: '50',
          },
          deviceConfirmedOn: mockDeviceConfirmedOn,
          origin: mockOrigin,
          securityAlertResponse: mockSecurityAlertResponse,
          networkClientId: NETWORK_CLIENT_ID_MOCK,
          gasFeeToken: GAS_FEE_TOKEN_ADDRESS_MOCK,
        },
      );

      await flushPromises();

      const transactionMeta = controller.state.transactions[0];

      expect(updateSwapsTransactionMock).toHaveBeenCalledTimes(1);
      expect(transactionMeta.txParams.from).toBe(ACCOUNT_MOCK);
      expect(transactionMeta.assetsFiatValues).toStrictEqual({
        sending: '100',
        receiving: '50',
      });
      expect(transactionMeta.chainId).toBe(MOCK_NETWORK.chainId);
      expect(transactionMeta.deviceConfirmedOn).toBe(mockDeviceConfirmedOn);
      expect(transactionMeta.origin).toBe(mockOrigin);
      expect(transactionMeta.status).toBe(TransactionStatus.unapproved);
      expect(transactionMeta.securityAlertResponse).toStrictEqual(
        mockSecurityAlertResponse,
      );
      // Because gasFeeToken has been passed
      expect(transactionMeta.isGasFeeTokenIgnoredIfBalance).toBe(true);
      expect(transactionMeta.selectedGasFeeToken).toBe(
        GAS_FEE_TOKEN_ADDRESS_MOCK,
      );
      expect(transactionMeta).not.toHaveProperty('excludeNativeTokenForFee');
      expect(updateFirstTimeInteractionMock).toHaveBeenCalledTimes(1);
    });

    it('adds unapproved transaction to state with gas fee token and excludeNativeTokenForFee', async () => {
      const { controller } = setupController();

      const mockDeviceConfirmedOn = WalletDevice.OTHER;
      const mockOrigin = 'origin';
      const mockSecurityAlertResponse = {
        result_type: 'Malicious',
        reason: 'blur_farming',
        description:
          'A SetApprovalForAll request was made on {contract}. We found the operator {operator} to be malicious',
        args: {
          contract: '0xa7206d878c5c3871826dfdb42191c49b1d11f466',
          operator: '0x92a3b9773b1763efa556f55ccbeb20441962d9b2',
        },
      };
      await controller.addTransaction(
        {
          from: ACCOUNT_MOCK,
          to: ACCOUNT_MOCK,
        },
        {
          assetsFiatValues: {
            sending: '100',
            receiving: '50',
          },
          deviceConfirmedOn: mockDeviceConfirmedOn,
          origin: mockOrigin,
          securityAlertResponse: mockSecurityAlertResponse,
          networkClientId: NETWORK_CLIENT_ID_MOCK,
          gasFeeToken: GAS_FEE_TOKEN_ADDRESS_MOCK,
          excludeNativeTokenForFee: true,
        },
      );

      await flushPromises();

      const transactionMeta = controller.state.transactions[0];

      expect(updateSwapsTransactionMock).toHaveBeenCalledTimes(1);
      expect(transactionMeta.txParams.from).toBe(ACCOUNT_MOCK);
      expect(transactionMeta.assetsFiatValues).toStrictEqual({
        sending: '100',
        receiving: '50',
      });
      expect(transactionMeta.chainId).toBe(MOCK_NETWORK.chainId);
      expect(transactionMeta.deviceConfirmedOn).toBe(mockDeviceConfirmedOn);
      expect(transactionMeta.origin).toBe(mockOrigin);
      expect(transactionMeta.status).toBe(TransactionStatus.unapproved);
      expect(transactionMeta.securityAlertResponse).toStrictEqual(
        mockSecurityAlertResponse,
      );
      // Because gasFeeToken has been passed AND excludeNativeTokenForFee is true
      expect(transactionMeta.isGasFeeTokenIgnoredIfBalance).toBe(false);
      expect(transactionMeta.selectedGasFeeToken).toBe(
        GAS_FEE_TOKEN_ADDRESS_MOCK,
      );
      expect(transactionMeta.excludeNativeTokenForFee).toBe(true);
      expect(updateFirstTimeInteractionMock).toHaveBeenCalledTimes(1);
    });

    it('persists requiredAssets on transaction meta', async () => {
      const { controller } = setupController();

      const requiredAssets = [
        {
          address: '0x1234567890123456789012345678901234567890' as Hex,
          amount: '0x1' as Hex,
          standard: 'erc20',
        },
      ];

      await controller.addTransaction(
        {
          from: ACCOUNT_MOCK,
          to: ACCOUNT_MOCK,
        },
        {
          networkClientId: NETWORK_CLIENT_ID_MOCK,
          requiredAssets,
        },
      );

      await flushPromises();

      const transactionMeta = controller.state.transactions[0];

      expect(transactionMeta.requiredAssets).toStrictEqual(requiredAssets);
    });

    it.each([
      [TransactionEnvelopeType.legacy],
      [TransactionEnvelopeType.accessList, { accessList: [] }],
      [TransactionEnvelopeType.setCode, { authorizationList: [] }],
    ])(
      'sets txParams.type to %s if not defined in given txParams',
      async (
        type: TransactionEnvelopeType,
        extraTxParamsToSet: Partial<TransactionParams> = {},
      ) => {
        const { controller } = setupController();

        await controller.addTransaction(
          { from: ACCOUNT_MOCK, to: ACCOUNT_MOCK, ...extraTxParamsToSet },
          { isInternal: true, networkClientId: NETWORK_CLIENT_ID_MOCK },
        );

        expect(controller.state.transactions[0].txParams.type).toBe(type);
      },
    );

    it('sets txParams.type to 0x2 if not defined in given txParams', async () => {
      const { controller, rootMessenger } = setupController();

      rootMessenger.unregisterActionHandler(
        'NetworkController:getEIP1559Compatibility',
      );
      rootMessenger.registerActionHandler(
        'NetworkController:getEIP1559Compatibility',
        async () => true,
      );

      await controller.addTransaction(
        {
          from: ACCOUNT_MOCK,
          to: ACCOUNT_MOCK,
          maxFeePerGas: '0x1',
          maxPriorityFeePerGas: '0x1',
        },
        { isInternal: true, networkClientId: NETWORK_CLIENT_ID_MOCK },
      );

      expect(controller.state.transactions[0].txParams.type).toBe(
        TransactionEnvelopeType.feeMarket,
      );
    });

    describe('networkClientId exists in the MultichainTrackingHelper', () => {
      it('adds unapproved transaction to state when using networkClientId', async () => {
        const { controller } = setupController();
        const sepoliaTxParams: TransactionParams = {
          chainId: ChainId.sepolia,
          from: ACCOUNT_MOCK,
          to: ACCOUNT_2_MOCK,
        };

        multichainTrackingHelperMock.has.mockReturnValue(true);

        await controller.addTransaction(sepoliaTxParams, {
          origin: 'metamask',
          actionId: ACTION_ID_MOCK,
          networkClientId: InfuraNetworkType.sepolia,
        });

        const transactionMeta = controller.state.transactions[0];

        expect(transactionMeta.txParams.from).toStrictEqual(
          sepoliaTxParams.from,
        );
        expect(transactionMeta.chainId).toStrictEqual(CHAIN_ID_MOCK);
        expect(transactionMeta.networkClientId).toBe('sepolia');
        expect(transactionMeta.origin).toBe('metamask');
      });

      it('adds unapproved transaction with networkClientId and can be updated to submitted', async () => {
        const { controller, messenger } = setupController({
          messengerOptions: {
            addTransactionApprovalRequest: {
              state: 'approved',
            },
          },
        });
        multichainTrackingHelperMock.has.mockReturnValue(true);

        const submittedEventListener = vi.fn();
        messenger.subscribe(
          'TransactionController:transactionSubmitted',
          submittedEventListener,
        );

        const sepoliaTxParams: TransactionParams = {
          chainId: ChainId.sepolia,
          from: ACCOUNT_MOCK,
          to: ACCOUNT_MOCK,
        };

        const { result } = await controller.addTransaction(sepoliaTxParams, {
          origin: 'metamask',
          actionId: ACTION_ID_MOCK,
          networkClientId: InfuraNetworkType.sepolia,
        });

        await result;

        const { txParams, status, networkClientId, chainId } =
          controller.state.transactions[0];
        expect(submittedEventListener).toHaveBeenCalledTimes(1);
        expect(txParams.from).toBe(ACCOUNT_MOCK);
        expect(networkClientId).toBe('sepolia');
        expect(chainId).toBe(CHAIN_ID_MOCK);
        expect(status).toBe(TransactionStatus.submitted);
      });
    });

    describe('adds dappSuggestedGasFees to transaction', () => {
      it.each([
        ['origin is MM', ORIGIN_METAMASK],
        ['origin is not defined', undefined],
        ['no fee information is given', 'MockDappOrigin'],
      ])('as undefined if %s', async (_testName, origin) => {
        const { controller } = setupController();
        await controller.addTransaction(
          {
            from: ACCOUNT_MOCK,
            to: ACCOUNT_MOCK,
          },
          {
            origin,
            networkClientId: NETWORK_CLIENT_ID_MOCK,
          },
        );
        expect(
          controller.state.transactions[0]?.dappSuggestedGasFees,
        ).toBeUndefined();
      });

      it.each<[keyof DappSuggestedGasFees, TransactionEnvelopeType]>([
        ['gasPrice', TransactionEnvelopeType.legacy],
        ['maxFeePerGas', TransactionEnvelopeType.feeMarket],
        ['maxPriorityFeePerGas', TransactionEnvelopeType.feeMarket],
        ['gas', TransactionEnvelopeType.feeMarket],
      ])(
        'if %s is defined',
        async (
          gasPropName: keyof DappSuggestedGasFees,
          type: TransactionEnvelopeType,
        ) => {
          const { controller } = setupController();
          const mockDappOrigin = 'MockDappOrigin';
          const mockGasValue = '0x1';
          await controller.addTransaction(
            {
              from: ACCOUNT_MOCK,
              to: ACCOUNT_MOCK,
              type,
              [gasPropName]: mockGasValue,
            },
            {
              origin: mockDappOrigin,
              networkClientId: NETWORK_CLIENT_ID_MOCK,
            },
          );
          expect(
            controller.state.transactions[0]?.dappSuggestedGasFees?.[
              gasPropName
            ],
          ).toBe(mockGasValue);
        },
      );
    });

    it('adds unapproved transaction to state after switching to Infura network', async () => {
      const { controller, changeNetwork } = setupController({
        network: {
          state: {
            selectedNetworkClientId: InfuraNetworkType.sepolia,
          },
        },
      });
      changeNetwork({ selectedNetworkClientId: InfuraNetworkType.mainnet });

      await controller.addTransaction(
        {
          from: ACCOUNT_MOCK,
          to: ACCOUNT_MOCK,
        },
        {
          networkClientId: NETWORK_CLIENT_ID_MOCK,
        },
      );

      expect(controller.state.transactions[0].txParams.from).toBe(ACCOUNT_MOCK);
      expect(controller.state.transactions[0].chainId).toBe(CHAIN_ID_MOCK);
      expect(controller.state.transactions[0].status).toBe(
        TransactionStatus.unapproved,
      );
    });

    it('adds unapproved transaction to state after switching to custom network', async () => {
      const { controller, changeNetwork } = setupController({
        network: {
          state: {
            selectedNetworkClientId: InfuraNetworkType.sepolia,
          },
        },
        mockNetworkClientConfigurationsByNetworkClientId: {
          'AAAA-BBBB-CCCC-DDDD': buildCustomNetworkClientConfiguration({
            chainId: '0x1337',
          }),
        },
      });
      changeNetwork({ selectedNetworkClientId: 'AAAA-BBBB-CCCC-DDDD' });

      await controller.addTransaction(
        {
          from: ACCOUNT_MOCK,
          to: ACCOUNT_MOCK,
        },
        {
          networkClientId: 'AAAA-BBBB-CCCC-DDDD',
        },
      );

      expect(controller.state.transactions[0].txParams.from).toBe(ACCOUNT_MOCK);
      expect(controller.state.transactions[0].chainId).toBe('0x1337');
      expect(controller.state.transactions[0].status).toBe(
        TransactionStatus.unapproved,
      );
    });

    it('throws if address invalid', async () => {
      const { controller } = setupController();
      await expect(
        controller.addTransaction(
          { from: 'foo' },
          { networkClientId: NETWORK_CLIENT_ID_MOCK },
        ),
      ).rejects.toThrow('Invalid "from" address');
    });

    it('increments nonce when adding a new non-cancel non-speedup transaction', async () => {
      uuidV1Mock
        .mockImplementationOnce(() => 'aaaab1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d')
        .mockImplementationOnce(() => 'bbbb1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d');

      const { controller } = setupController({
        messengerOptions: {
          addTransactionApprovalRequest: {
            state: 'approved',
          },
        },
      });

      const { result: firstResult } = await controller.addTransaction(
        {
          from: ACCOUNT_MOCK,
          gas: '0x0',
          gasPrice: '0x50fd51da',
          to: ACCOUNT_MOCK,
          value: '0x0',
        },
        {
          networkClientId: NETWORK_CLIENT_ID_MOCK,
        },
      );

      await firstResult.catch(() => undefined);

      const firstTransaction = controller.state.transactions[0];

      // eslint-disable-next-line vitest/prefer-spy-on
      multichainTrackingHelperMock.getNonceLock = vi.fn().mockResolvedValue({
        nextNonce: NONCE_MOCK + 1,
        releaseLock: () => Promise.resolve(),
      });

      const { result: secondResult } = await controller.addTransaction(
        {
          from: ACCOUNT_MOCK,
          gas: '0x2',
          gasPrice: '0x50fd51da',
          to: ACCOUNT_MOCK,
          value: '0x1290',
        },
        {
          networkClientId: NETWORK_CLIENT_ID_MOCK,
        },
      );

      await secondResult.catch(() => undefined);

      expect(controller.state.transactions).toHaveLength(2);
      const secondTransaction = controller.state.transactions[1];

      expect(firstTransaction.txParams.nonce).toBe(
        `0x${NONCE_MOCK.toString(16)}`,
      );

      expect(secondTransaction.txParams.nonce).toBe(
        `0x${(NONCE_MOCK + 1).toString(16)}`,
      );
    });

    it('requests approval using the approval controller', async () => {
      const { controller, messenger } = setupController();
      const messengerCallSpy = vi.spyOn(messenger, 'call');

      await controller.addTransaction(
        {
          from: ACCOUNT_MOCK,
          to: ACCOUNT_MOCK,
        },
        {
          networkClientId: NETWORK_CLIENT_ID_MOCK,
        },
      );

      expect(
        messengerCallSpy.mock.calls.filter(
          (args) => args[0] === 'ApprovalController:addRequest',
        ),
      ).toHaveLength(1);
      expect(messengerCallSpy).toHaveBeenCalledWith(
        'ApprovalController:addRequest',
        {
          id: expect.any(String),
          origin: 'metamask',
          type: 'transaction',
          requestData: { txId: expect.any(String) },
          expectsResult: true,
        },
        true,
      );
    });

    it('skips approval if option explicitly false', async () => {
      const { controller, messenger } = setupController();
      vi.spyOn(messenger, 'call');

      await controller.addTransaction(
        {
          from: ACCOUNT_MOCK,
          to: ACCOUNT_MOCK,
        },
        {
          requireApproval: false,
          networkClientId: NETWORK_CLIENT_ID_MOCK,
        },
      );

      expect(messenger.call).not.toHaveBeenCalledWith(
        'ApprovalController:addRequest',
      );
    });

    it('updates gas properties', async () => {
      const { controller } = setupController();

      await controller.addTransaction(
        {
          from: ACCOUNT_MOCK,
          to: ACCOUNT_MOCK,
        },
        {
          networkClientId: NETWORK_CLIENT_ID_MOCK,
        },
      );

      expect(updateGasMock).toHaveBeenCalledTimes(1);
      expect(updateGasMock).toHaveBeenCalledWith({
        isCustomNetwork: false,
        isSimulationEnabled: true,
        getSimulationConfig: expect.any(Function),
        messenger: expect.any(Object),
        txMeta: expect.any(Object),
      });
    });

    it('passes requireApproval false to updateGas when requireApproval is false', async () => {
      const { controller } = setupController();

      await controller.addTransaction(
        {
          from: ACCOUNT_MOCK,
          gas: '0x5208',
          to: ACCOUNT_MOCK,
        },
        {
          networkClientId: NETWORK_CLIENT_ID_MOCK,
          origin: 'https://dapp.example',
          requireApproval: false,
        },
      );

      expect(updateGasMock).toHaveBeenCalledWith({
        isCustomNetwork: false,
        isSimulationEnabled: true,
        getSimulationConfig: expect.any(Function),
        messenger: expect.any(Object),
        requireApproval: false,
        txMeta: expect.any(Object),
      });
    });

    it('updates gas fee properties', async () => {
      const { controller, rootMessenger } = setupController();

      rootMessenger.unregisterActionHandler(
        'NetworkController:getEIP1559Compatibility',
      );
      rootMessenger.registerActionHandler(
        'NetworkController:getEIP1559Compatibility',
        async () => true,
      );

      await controller.addTransaction(
        {
          from: ACCOUNT_MOCK,
          to: ACCOUNT_MOCK,
        },
        {
          networkClientId: NETWORK_CLIENT_ID_MOCK,
        },
      );

      expect(updateGasFeesMock).toHaveBeenCalledTimes(1);
      expect(updateGasFeesMock).toHaveBeenCalledWith({
        eip1559: true,
        gasFeeFlows: [
          randomisedEstimationsGasFeeFlowMock,
          lineaGasFeeFlowMock,
          defaultGasFeeFlowMock,
        ],
        getGasFeeEstimates: expect.any(Function),
        getSavedGasFees: expect.any(Function),
        messenger: expect.any(Object),
        txMeta: expect.any(Object),
      });
    });

    it('adds delegration address to metadata', async () => {
      const { controller } = setupController();

      getDelegationAddressMock.mockResolvedValueOnce(ACCOUNT_MOCK);

      await controller.addTransaction(
        {
          from: ACCOUNT_MOCK,
          to: ACCOUNT_MOCK,
        },
        {
          networkClientId: NETWORK_CLIENT_ID_MOCK,
        },
      );

      expect(controller.state.transactions[0].delegationAddress).toBe(
        ACCOUNT_MOCK,
      );
    });

    describe('with afterAdd hook', () => {
      it('calls afterAdd hook', async () => {
        const afterAddHook = vi.fn().mockResolvedValueOnce({});

        const { controller } = setupController({
          options: {
            hooks: {
              afterAdd: afterAddHook,
            },
          },
        });

        await controller.addTransaction(
          {
            from: ACCOUNT_MOCK,
            to: ACCOUNT_MOCK,
          },
          {
            networkClientId: NETWORK_CLIENT_ID_MOCK,
          },
        );

        expect(afterAddHook).toHaveBeenCalledTimes(1);
      });

      it('updates transaction if update callback returned', async () => {
        const updateTransactionMock = vi.fn();

        const afterAddHook = vi
          .fn()
          .mockResolvedValueOnce({ updateTransaction: updateTransactionMock });

        const { controller } = setupController({
          options: {
            hooks: {
              afterAdd: afterAddHook,
            },
          },
        });

        await controller.addTransaction(
          {
            from: ACCOUNT_MOCK,
            to: ACCOUNT_MOCK,
          },
          {
            networkClientId: NETWORK_CLIENT_ID_MOCK,
          },
        );

        expect(updateTransactionMock).toHaveBeenCalledTimes(1);
        expect(updateTransactionMock).toHaveBeenCalledWith(
          expect.objectContaining({
            id: expect.any(String),
          }),
        );
      });

      it('saves original transaction params if update callback returned', async () => {
        const updateTransactionMock = vi.fn();

        const afterAddHook = vi
          .fn()
          .mockResolvedValueOnce({ updateTransaction: updateTransactionMock });

        const { controller } = setupController({
          options: {
            hooks: {
              afterAdd: afterAddHook,
            },
          },
        });

        await controller.addTransaction(
          {
            from: ACCOUNT_MOCK,
            to: ACCOUNT_MOCK,
          },
          {
            networkClientId: NETWORK_CLIENT_ID_MOCK,
          },
        );

        expect(controller.state.transactions[0].txParamsOriginal).toStrictEqual(
          expect.objectContaining({
            from: ACCOUNT_MOCK,
            to: ACCOUNT_MOCK,
          }),
        );
      });
    });

    describe('with enforced simulations', () => {
      const wrappedParams = {
        data: '0xabcdef',
        to: ACCOUNT_2_MOCK,
        value: '0x123',
      };
      const refreshedGasFeeToken = {
        ...GAS_FEE_TOKEN_MOCK,
        amount: '0x10',
      };

      it('skips balance changes but refreshes gas fee tokens using the wrapped transaction', async () => {
        getGasFeeTokensMock.mockResolvedValueOnce({
          gasFeeTokens: [refreshedGasFeeToken],
          isGasFeeSponsored: false,
        });
        shouldResimulateMock.mockReturnValueOnce({
          blockTime: 123,
          resimulate: true,
        });
        const originalGasUsed = '0x5208';
        const transactionMeta = {
          ...TRANSACTION_META_MOCK,
          gasFeeTokens: [GAS_FEE_TOKEN_MOCK],
          gasUsed: originalGasUsed,
          isGasFeeSponsored: true,
          selectedGasFeeToken: GAS_FEE_TOKEN_MOCK.tokenAddress,
          simulationData: SIMULATION_DATA_RESULT_MOCK,
          status: TransactionStatus.unapproved as const,
        };
        const { controller } = setupController({
          options: {
            state: { transactions: [transactionMeta] },
          },
          updateToInitialState: true,
        });

        await controller.updateEditableParams(transactionMeta.id, {
          ...wrappedParams,
          containerTypes: [TransactionContainerType.EnforcedSimulations],
        });
        await flushPromises();

        expect(getBalanceChangesMock).not.toHaveBeenCalled();
        expect(getGasFeeTokensMock).toHaveBeenCalledTimes(1);
        expect(getGasFeeTokensMock).toHaveBeenCalledWith(
          expect.objectContaining({
            transactionMeta: expect.objectContaining({
              containerTypes: [TransactionContainerType.EnforcedSimulations],
              txParams: expect.objectContaining(wrappedParams),
            }),
          }),
        );
        expect(controller.state.transactions[0]).toMatchObject({
          gasFeeTokens: [refreshedGasFeeToken],
          gasUsed: originalGasUsed,
          isExternalSign: true,
          isGasFeeSponsored: true,
          selectedGasFeeToken: GAS_FEE_TOKEN_MOCK.tokenAddress,
          simulationData: SIMULATION_DATA_RESULT_MOCK,
        });
      });

      it('keeps the selected token during periodic simulation updates', async () => {
        vi.useFakeTimers();
        getGasFeeTokensMock.mockResolvedValue({
          gasFeeTokens: [refreshedGasFeeToken],
          isGasFeeSponsored: false,
        });
        const transactionMeta = {
          ...TRANSACTION_META_MOCK,
          containerTypes: [TransactionContainerType.EnforcedSimulations],
          gasFeeTokens: [GAS_FEE_TOKEN_MOCK],
          isActive: true,
          selectedGasFeeToken: GAS_FEE_TOKEN_MOCK.tokenAddress,
          status: TransactionStatus.unapproved as const,
          txParams: {
            ...TRANSACTION_META_MOCK.txParams,
            ...wrappedParams,
          },
        };
        const { controller } = setupController({
          options: {
            state: { transactions: [transactionMeta] },
          },
          updateToInitialState: true,
        });

        await vi.advanceTimersByTimeAsync(RESIMULATE_INTERVAL_MS);

        expect(getBalanceChangesMock).not.toHaveBeenCalled();
        expect(getGasFeeTokensMock).toHaveBeenCalledTimes(1);
        expect(controller.state.transactions[0]).toMatchObject({
          gasFeeTokens: [refreshedGasFeeToken],
          selectedGasFeeToken: GAS_FEE_TOKEN_MOCK.tokenAddress,
        });

        vi.useRealTimers();
      });

      it('replaces existing tokens with an empty response without clearing the selection', async () => {
        getGasFeeTokensMock.mockResolvedValueOnce({
          gasFeeTokens: [],
          isGasFeeSponsored: false,
        });
        shouldResimulateMock.mockReturnValueOnce({
          blockTime: 123,
          resimulate: true,
        });
        const transactionMeta = {
          ...TRANSACTION_META_MOCK,
          containerTypes: [TransactionContainerType.EnforcedSimulations],
          gasFeeTokens: [GAS_FEE_TOKEN_MOCK],
          gasUsed: '0x5208',
          selectedGasFeeToken: GAS_FEE_TOKEN_MOCK.tokenAddress,
          status: TransactionStatus.unapproved as const,
        };
        const { controller } = setupController({
          options: {
            state: { transactions: [transactionMeta] },
          },
          updateToInitialState: true,
        });

        await controller.updateEditableParams(transactionMeta.id, {
          data: wrappedParams.data,
        });
        await flushPromises();

        expect(getGasFeeTokensMock).toHaveBeenCalledTimes(1);
        expect(controller.state.transactions[0]).toMatchObject({
          gasFeeTokens: [],
          gasUsed: transactionMeta.gasUsed,
          selectedGasFeeToken: GAS_FEE_TOKEN_MOCK.tokenAddress,
        });
      });

      it('does not apply an older in-flight simulation response after wrapping', async () => {
        const staleBalanceChanges =
          createDeferredPromise<
            Awaited<ReturnType<typeof getBalanceChanges>>
          >();
        const staleGasFeeToken = {
          ...GAS_FEE_TOKEN_MOCK,
          amount: '0x20',
        };
        getBalanceChangesMock.mockReturnValueOnce(staleBalanceChanges.promise);
        getGasFeeTokensMock.mockImplementation(async ({ transactionMeta }) => {
          const isWrapped = transactionMeta.containerTypes?.includes(
            TransactionContainerType.EnforcedSimulations,
          );

          return {
            gasFeeTokens: [isWrapped ? refreshedGasFeeToken : staleGasFeeToken],
            isGasFeeSponsored: false,
          };
        });
        shouldResimulateMock.mockReturnValue({
          blockTime: 123,
          resimulate: true,
        });
        const transactionMeta = {
          ...TRANSACTION_META_MOCK,
          gasFeeTokens: [GAS_FEE_TOKEN_MOCK],
          gasUsed: '0x100',
          status: TransactionStatus.unapproved as const,
        };
        const { controller } = setupController({
          options: {
            state: { transactions: [transactionMeta] },
          },
          updateToInitialState: true,
        });

        await controller.updateEditableParams(transactionMeta.id, {
          data: '0x1111',
        });
        await controller.updateEditableParams(transactionMeta.id, {
          ...wrappedParams,
          containerTypes: [TransactionContainerType.EnforcedSimulations],
        });
        await flushPromises();

        expect(controller.state.transactions[0].gasFeeTokens).toStrictEqual([
          refreshedGasFeeToken,
        ]);

        staleBalanceChanges.resolve({
          gasUsed: '0x200',
          simulationData: {
            ...SIMULATION_DATA_RESULT_MOCK,
            tokenBalanceChanges: [],
          },
        });
        await flushPromises();

        expect(getGasFeeTokensMock).toHaveBeenCalledTimes(2);
        expect(controller.state.transactions[0]).toMatchObject({
          containerTypes: [TransactionContainerType.EnforcedSimulations],
          gasFeeTokens: [refreshedGasFeeToken],
          gasUsed: transactionMeta.gasUsed,
          txParams: expect.objectContaining(wrappedParams),
        });
      });
    });

    describe('with beforeSign hook', () => {
      it('calls beforeSign hook', async () => {
        const beforeSignHook = vi.fn().mockResolvedValueOnce({});

        const { controller } = setupController({
          messengerOptions: {
            addTransactionApprovalRequest: {
              state: 'approved',
            },
          },
          options: {
            hooks: {
              beforeSign: beforeSignHook,
            },
          },
        });

        await controller.addTransaction(
          {
            from: ACCOUNT_MOCK,
            to: ACCOUNT_MOCK,
          },
          {
            networkClientId: NETWORK_CLIENT_ID_MOCK,
          },
        );

        await flushPromises();

        expect(beforeSignHook).toHaveBeenCalledTimes(1);
      });

      it('updates transaction if update callback returned', async () => {
        const updateTransactionMock = vi.fn();

        const beforeSignHook = vi
          .fn()
          .mockResolvedValueOnce({ updateTransaction: updateTransactionMock });

        const { controller } = setupController({
          messengerOptions: {
            addTransactionApprovalRequest: {
              state: 'approved',
            },
          },
          options: {
            hooks: {
              beforeSign: beforeSignHook,
            },
          },
        });

        await controller.addTransaction(
          {
            from: ACCOUNT_MOCK,
            to: ACCOUNT_MOCK,
          },
          {
            networkClientId: NETWORK_CLIENT_ID_MOCK,
          },
        );

        await flushPromises();

        expect(updateTransactionMock).toHaveBeenCalledTimes(1);
      });
    });

    describe('updates simulation data', () => {
      it('by default', async () => {
        getBalanceChangesMock.mockImplementationOnce(async (request) => {
          await request.getSimulationConfig?.('https://testurl.com');
          return {
            simulationData: SIMULATION_DATA_RESULT_MOCK,
          };
        });

        const { controller } = setupController();

        await controller.addTransaction(
          {
            from: ACCOUNT_MOCK,
            to: ACCOUNT_MOCK,
          },
          {
            networkClientId: NETWORK_CLIENT_ID_MOCK,
          },
        );

        await flushPromises();

        expect(getBalanceChangesMock).toHaveBeenCalledTimes(1);
        expect(getBalanceChangesMock).toHaveBeenCalledWith({
          blockTime: undefined,
          chainId: MOCK_NETWORK.chainId,
          getSimulationConfig: expect.any(Function),
          messenger: expect.any(Object),
          nestedTransactions: undefined,
          networkClientId: NETWORK_CLIENT_ID_MOCK,
          txParams: {
            data: undefined,
            from: ACCOUNT_MOCK,
            to: ACCOUNT_MOCK,
            type: TransactionEnvelopeType.legacy,
            value: '0x0',
          },
        });

        expect(controller.state.transactions[0].simulationData).toStrictEqual(
          SIMULATION_DATA_RESULT_MOCK,
        );
      });

      it('sets gasUsed on transaction meta from simulation response', async () => {
        const testGasUsed = toHex(21123);
        getBalanceChangesMock.mockResolvedValueOnce({
          simulationData: SIMULATION_DATA_RESULT_MOCK,
          gasUsed: testGasUsed,
        });

        const { controller } = setupController();

        await controller.addTransaction(
          {
            from: ACCOUNT_MOCK,
            to: ACCOUNT_MOCK,
          },
          {
            networkClientId: NETWORK_CLIENT_ID_MOCK,
          },
        );

        await flushPromises();

        expect(controller.state.transactions[0].gasUsed).toBe(testGasUsed);
      });

      it('does not apply an older in-flight result after a newer simulation', async () => {
        const staleBalanceChanges =
          createDeferredPromise<
            Awaited<ReturnType<typeof getBalanceChanges>>
          >();
        const freshBalanceChanges =
          createDeferredPromise<
            Awaited<ReturnType<typeof getBalanceChanges>>
          >();
        const staleGasFeeToken = {
          ...GAS_FEE_TOKEN_MOCK,
          amount: '0x20',
        };
        const freshGasFeeToken = {
          ...GAS_FEE_TOKEN_MOCK,
          amount: '0x30',
        };
        const freshSimulationData = {
          ...SIMULATION_DATA_RESULT_MOCK,
          tokenBalanceChanges: [],
        };
        const freshSimulationRevert = { message: 'Fresh revert' };
        getBalanceChangesMock
          .mockReturnValueOnce(staleBalanceChanges.promise)
          .mockReturnValueOnce(freshBalanceChanges.promise);
        getGasFeeTokensMock.mockImplementation(async ({ transactionMeta }) => {
          const isFresh = transactionMeta.txParams.data === '0x2222';

          return {
            gasFeeTokens: [isFresh ? freshGasFeeToken : staleGasFeeToken],
            isGasFeeSponsored: isFresh,
          };
        });
        shouldResimulateMock.mockReturnValue({
          blockTime: 123,
          resimulate: true,
        });
        const transactionMeta = {
          ...TRANSACTION_META_MOCK,
          status: TransactionStatus.unapproved as const,
        };
        const { controller } = setupController({
          options: {
            state: { transactions: [transactionMeta] },
          },
          updateToInitialState: true,
        });

        await controller.updateEditableParams(transactionMeta.id, {
          data: '0x1111',
        });
        await controller.updateEditableParams(transactionMeta.id, {
          data: '0x2222',
        });

        freshBalanceChanges.resolve({
          gasUsed: '0x300',
          simulationData: freshSimulationData,
          simulationRevert: freshSimulationRevert,
        });
        await flushPromises();

        staleBalanceChanges.resolve({
          gasUsed: '0x200',
          simulationData: SIMULATION_DATA_RESULT_MOCK,
          simulationRevert: { message: 'Stale revert' },
        });
        await flushPromises();

        expect(controller.state.transactions[0]).toMatchObject({
          gasFeeTokens: [freshGasFeeToken],
          gasUsed: '0x300',
          isExternalSign: true,
          isGasFeeSponsored: true,
          revert: { simulation: freshSimulationRevert },
          simulationData: freshSimulationData,
          txParams: expect.objectContaining({ data: '0x2222' }),
        });
      });

      it('with getSimulationConfig', async () => {
        getBalanceChangesMock.mockImplementationOnce(async (request) => {
          await request.getSimulationConfig?.('https://testurl.com');
          return {
            simulationData: SIMULATION_DATA_RESULT_MOCK,
          };
        });

        const getSimulationConfigMock: GetSimulationConfig = vi
          .fn()
          .mockResolvedValue({});

        const { controller } = setupController({
          options: {
            getSimulationConfig: getSimulationConfigMock,
          },
        });

        await controller.addTransaction(
          {
            from: ACCOUNT_MOCK,
            to: ACCOUNT_MOCK,
          },
          {
            networkClientId: NETWORK_CLIENT_ID_MOCK,
          },
        );

        await flushPromises();

        expect(getBalanceChangesMock).toHaveBeenCalledTimes(1);
        expect(getBalanceChangesMock).toHaveBeenCalledWith(
          expect.objectContaining({
            getSimulationConfig: expect.any(Function),
          }),
        );

        expect(getSimulationConfigMock).toHaveBeenCalledTimes(1);
        expect(getSimulationConfigMock).toHaveBeenCalledWith(
          'https://testurl.com',
          {
            txMeta: expect.objectContaining({
              txParams: expect.objectContaining({
                from: ACCOUNT_MOCK,
                to: ACCOUNT_MOCK,
              }),
            }),
          },
        );

        expect(controller.state.transactions[0].simulationData).toStrictEqual(
          SIMULATION_DATA_RESULT_MOCK,
        );
      });

      it('with error if simulation disabled', async () => {
        getBalanceChangesMock.mockResolvedValueOnce({
          simulationData: SIMULATION_DATA_RESULT_MOCK,
        });

        const { controller } = setupController({
          options: { isSimulationEnabled: () => false },
        });

        await controller.addTransaction(
          {
            from: ACCOUNT_MOCK,
            to: ACCOUNT_MOCK,
          },
          {
            networkClientId: NETWORK_CLIENT_ID_MOCK,
          },
        );

        expect(getBalanceChangesMock).toHaveBeenCalledTimes(0);
        expect(controller.state.transactions[0].simulationData).toStrictEqual({
          error: {
            code: SimulationErrorCode.Disabled,
            message: 'Simulation disabled',
          },
          tokenBalanceChanges: [],
        });
      });

      it('passes the transaction meta to the isSimulationEnabled callback', async () => {
        const isSimulationEnabled = vi.fn().mockReturnValue(true);

        const { controller } = setupController({
          options: { isSimulationEnabled },
        });

        const { transactionMeta } = await controller.addTransaction(
          {
            from: ACCOUNT_MOCK,
            to: ACCOUNT_MOCK,
          },
          {
            networkClientId: NETWORK_CLIENT_ID_MOCK,
          },
        );

        await flushPromises();

        expect(isSimulationEnabled).toHaveBeenCalledWith(
          expect.objectContaining({ id: transactionMeta.id }),
        );
      });

      it('unless approval not required', async () => {
        getBalanceChangesMock.mockResolvedValueOnce({
          simulationData: SIMULATION_DATA_RESULT_MOCK,
        });

        const { controller } = setupController();

        await controller.addTransaction(
          {
            from: ACCOUNT_MOCK,
            to: ACCOUNT_MOCK,
          },
          { requireApproval: false, networkClientId: NETWORK_CLIENT_ID_MOCK },
        );

        expect(getBalanceChangesMock).toHaveBeenCalledTimes(0);
        expect(controller.state.transactions[0].simulationData).toBeUndefined();
      });
    });

    describe('updates gas fee tokens', () => {
      it('by default', async () => {
        getGasFeeTokensMock.mockResolvedValueOnce({
          gasFeeTokens: [GAS_FEE_TOKEN_MOCK],
          isGasFeeSponsored: false,
        });

        const { controller } = setupController();

        await controller.addTransaction(
          {
            from: ACCOUNT_MOCK,
            to: ACCOUNT_MOCK,
          },
          {
            networkClientId: NETWORK_CLIENT_ID_MOCK,
          },
        );

        await flushPromises();

        expect(controller.state.transactions[0].gasFeeTokens).toStrictEqual([
          GAS_FEE_TOKEN_MOCK,
        ]);
      });

      it('with sponsor', async () => {
        getGasFeeTokensMock.mockResolvedValueOnce({
          gasFeeTokens: [{ ...GAS_FEE_TOKEN_MOCK, sponsor: 'Uniswap' }],
          isGasFeeSponsored: true,
        });

        const { controller } = setupController();

        await controller.addTransaction(
          {
            from: ACCOUNT_MOCK,
            to: ACCOUNT_MOCK,
          },
          {
            networkClientId: NETWORK_CLIENT_ID_MOCK,
          },
        );

        await flushPromises();

        expect(controller.state.transactions[0].gasFeeTokens).toStrictEqual([
          { ...GAS_FEE_TOKEN_MOCK, sponsor: 'Uniswap' },
        ]);
        expect(controller.state.transactions[0].isGasFeeSponsored).toBe(true);
      });

      it('with getSimulationConfig', async () => {
        getGasFeeTokensMock.mockResolvedValueOnce({
          gasFeeTokens: [GAS_FEE_TOKEN_MOCK],
          isGasFeeSponsored: false,
        });

        const getSimulationConfigMock: GetSimulationConfig = vi
          .fn()
          .mockResolvedValue({});

        const { controller } = setupController({
          options: {
            getSimulationConfig: getSimulationConfigMock,
          },
        });

        await controller.addTransaction(
          {
            from: ACCOUNT_MOCK,
            to: ACCOUNT_MOCK,
          },
          {
            networkClientId: NETWORK_CLIENT_ID_MOCK,
          },
        );

        await flushPromises();

        expect(getGasFeeTokensMock).toHaveBeenCalledTimes(1);
        expect(getGasFeeTokensMock).toHaveBeenCalledWith(
          expect.objectContaining({
            getSimulationConfig: getSimulationConfigMock,
          }),
        );

        expect(controller.state.transactions[0].gasFeeTokens).toStrictEqual([
          GAS_FEE_TOKEN_MOCK,
        ]);
      });

      it('unless approval not required', async () => {
        getGasFeeTokensMock.mockResolvedValueOnce({
          gasFeeTokens: [GAS_FEE_TOKEN_MOCK],
          isGasFeeSponsored: false,
        });

        const { controller } = setupController();

        await controller.addTransaction(
          {
            from: ACCOUNT_MOCK,
            to: ACCOUNT_MOCK,
          },
          { requireApproval: false, networkClientId: NETWORK_CLIENT_ID_MOCK },
        );

        expect(getBalanceChangesMock).toHaveBeenCalledTimes(0);
        expect(controller.state.transactions[0].gasFeeTokens).toBeUndefined();
      });
    });

    describe('updates isGasFeeSponsored', () => {
      it('sets isGasFeeSponsored to true when transaction is sponsored', async () => {
        getGasFeeTokensMock.mockResolvedValueOnce({
          gasFeeTokens: [GAS_FEE_TOKEN_MOCK],
          isGasFeeSponsored: true,
        });

        const { controller } = setupController();

        await controller.addTransaction(
          {
            from: ACCOUNT_MOCK,
            to: ACCOUNT_MOCK,
          },
          {
            networkClientId: NETWORK_CLIENT_ID_MOCK,
          },
        );

        await flushPromises();

        expect(controller.state.transactions[0].isGasFeeSponsored).toBe(true);
      });

      it('sets isGasFeeSponsored to false when transaction is not sponsored', async () => {
        getGasFeeTokensMock.mockResolvedValueOnce({
          gasFeeTokens: [GAS_FEE_TOKEN_MOCK],
          isGasFeeSponsored: false,
        });

        const { controller } = setupController();

        await controller.addTransaction(
          {
            from: ACCOUNT_MOCK,
            to: ACCOUNT_MOCK,
          },
          {
            networkClientId: NETWORK_CLIENT_ID_MOCK,
          },
        );

        await flushPromises();

        expect(controller.state.transactions[0].isGasFeeSponsored).toBe(false);
      });

      it('defaults isGasFeeSponsored to false when gas fee tokens are disabled', async () => {
        const { controller } = setupController({
          options: {
            isEIP7702GasFeeTokensEnabled: () => Promise.resolve(false),
          },
        });

        await controller.addTransaction(
          {
            from: ACCOUNT_MOCK,
            to: ACCOUNT_MOCK,
          },
          {
            networkClientId: NETWORK_CLIENT_ID_MOCK,
          },
        );

        await flushPromises();

        expect(controller.state.transactions[0].isGasFeeSponsored).toBe(false);
      });

      it('sets isExternalSign to true when transaction is sponsored', async () => {
        getGasFeeTokensMock.mockResolvedValueOnce({
          gasFeeTokens: [GAS_FEE_TOKEN_MOCK],
          isGasFeeSponsored: true,
        });

        const { controller } = setupController();

        await controller.addTransaction(
          {
            from: ACCOUNT_MOCK,
            to: ACCOUNT_MOCK,
          },
          {
            networkClientId: NETWORK_CLIENT_ID_MOCK,
          },
        );

        await flushPromises();

        expect(controller.state.transactions[0].isExternalSign).toBe(true);
      });

      it('does not set isExternalSign when transaction is not sponsored', async () => {
        getGasFeeTokensMock.mockResolvedValueOnce({
          gasFeeTokens: [GAS_FEE_TOKEN_MOCK],
          isGasFeeSponsored: false,
        });

        const { controller } = setupController();

        await controller.addTransaction(
          {
            from: ACCOUNT_MOCK,
            to: ACCOUNT_MOCK,
          },
          {
            networkClientId: NETWORK_CLIENT_ID_MOCK,
          },
        );

        await flushPromises();

        expect(controller.state.transactions[0].isExternalSign).toBeUndefined();
      });

      it('sets isExternalSign to true immediately when isGasFeeSponsored is passed in options', async () => {
        const { controller } = setupController();

        await controller.addTransaction(
          {
            from: ACCOUNT_MOCK,
            to: ACCOUNT_MOCK,
          },
          {
            networkClientId: NETWORK_CLIENT_ID_MOCK,
            isGasFeeSponsored: true,
          },
        );

        expect(controller.state.transactions[0].isExternalSign).toBe(true);
      });

      it('preserves isGasFeeSponsored and isExternalSign when passed in options even if simulation returns not sponsored', async () => {
        getGasFeeTokensMock.mockResolvedValueOnce({
          gasFeeTokens: [],
          isGasFeeSponsored: false,
        });

        const { controller } = setupController();

        await controller.addTransaction(
          {
            from: ACCOUNT_MOCK,
            to: ACCOUNT_MOCK,
          },
          {
            networkClientId: NETWORK_CLIENT_ID_MOCK,
            isGasFeeSponsored: true,
          },
        );

        await flushPromises();

        expect(controller.state.transactions[0].isGasFeeSponsored).toBe(true);
        expect(controller.state.transactions[0].isExternalSign).toBe(true);
      });
    });

    describe('updates gasFeeSponsor', () => {
      it('sets gasFeeSponsor when simulation reports sponsored without gas fee tokens', async () => {
        getGasFeeTokensMock.mockResolvedValueOnce({
          gasFeeTokens: [],
          gasFeeSponsor: 'Uniswap',
          isGasFeeSponsored: true,
        });

        const { controller } = setupController();

        await controller.addTransaction(
          {
            from: ACCOUNT_MOCK,
            to: ACCOUNT_MOCK,
          },
          {
            networkClientId: NETWORK_CLIENT_ID_MOCK,
          },
        );

        await flushPromises();

        expect(controller.state.transactions[0].gasFeeSponsor).toBe('Uniswap');
        expect(controller.state.transactions[0].isGasFeeSponsored).toBe(true);
      });

      it('does not set gasFeeSponsor when simulation reports not sponsored', async () => {
        getGasFeeTokensMock.mockResolvedValueOnce({
          gasFeeTokens: [GAS_FEE_TOKEN_MOCK],
          isGasFeeSponsored: false,
        });

        const { controller } = setupController();

        await controller.addTransaction(
          {
            from: ACCOUNT_MOCK,
            to: ACCOUNT_MOCK,
          },
          {
            networkClientId: NETWORK_CLIENT_ID_MOCK,
          },
        );

        await flushPromises();

        expect(controller.state.transactions[0].gasFeeSponsor).toBeUndefined();
      });

      it('does not set gasFeeSponsor when isGasFeeSponsored is false in options', async () => {
        getGasFeeTokensMock.mockResolvedValueOnce({
          gasFeeTokens: [],
          gasFeeSponsor: 'Uniswap',
          isGasFeeSponsored: true,
        });

        const { controller } = setupController();

        await controller.addTransaction(
          {
            from: ACCOUNT_MOCK,
            to: ACCOUNT_MOCK,
          },
          {
            isGasFeeSponsored: false,
            networkClientId: NETWORK_CLIENT_ID_MOCK,
          },
        );

        await flushPromises();

        expect(controller.state.transactions[0].isGasFeeSponsored).toBe(false);
        expect(controller.state.transactions[0].gasFeeSponsor).toBeUndefined();
      });

      it('clears gasFeeSponsor when simulation no longer reports sponsored', async () => {
        getGasFeeTokensMock.mockResolvedValueOnce({
          gasFeeTokens: [],
          isGasFeeSponsored: false,
        });
        shouldResimulateMock.mockReturnValueOnce({
          blockTime: 123,
          resimulate: true,
        });
        const transactionMeta = {
          ...TRANSACTION_META_MOCK,
          gasFeeSponsor: 'Uniswap',
          isGasFeeSponsored: true,
          status: TransactionStatus.unapproved as const,
        };
        const { controller } = setupController({
          options: {
            state: { transactions: [transactionMeta] },
          },
          updateToInitialState: true,
        });

        await controller.updateEditableParams(transactionMeta.id, {
          data: '0xabcdef',
        });
        await flushPromises();

        expect(getGasFeeTokensMock).toHaveBeenCalledTimes(1);
        expect(controller.state.transactions[0].gasFeeSponsor).toBeUndefined();
      });
    });

    describe('with isStateOnly', () => {
      it('sets isStateOnly on transaction metadata', async () => {
        const { controller } = setupController();

        await controller.addTransaction(
          {
            from: ACCOUNT_MOCK,
            to: ACCOUNT_MOCK,
          },
          {
            isStateOnly: true,
            networkClientId: NETWORK_CLIENT_ID_MOCK,
          },
        );

        expect(controller.state.transactions[0].isStateOnly).toBe(true);
      });

      it('does not update simulation data', async () => {
        getBalanceChangesMock.mockResolvedValueOnce({
          simulationData: SIMULATION_DATA_RESULT_MOCK,
        });

        const { controller } = setupController();

        await controller.addTransaction(
          {
            from: ACCOUNT_MOCK,
            to: ACCOUNT_MOCK,
          },
          {
            isStateOnly: true,
            networkClientId: NETWORK_CLIENT_ID_MOCK,
          },
        );

        await flushPromises();

        expect(getBalanceChangesMock).toHaveBeenCalledTimes(0);
        expect(controller.state.transactions[0].simulationData).toBeUndefined();
      });

      it('marks transaction as submitted', async () => {
        const { controller } = setupController({
          messengerOptions: {
            addTransactionApprovalRequest: {
              state: 'approved',
            },
          },
        });

        const { result } = await controller.addTransaction(
          {
            from: ACCOUNT_MOCK,
            gas: '0x0',
            gasPrice: '0x0',
            to: ACCOUNT_MOCK,
            value: '0x0',
          },
          {
            isStateOnly: true,
            networkClientId: NETWORK_CLIENT_ID_MOCK,
          },
        );

        await result;

        expect(signMock).not.toHaveBeenCalled();
        expect(controller.state.transactions).toMatchObject([
          expect.objectContaining({
            isStateOnly: true,
            status: TransactionStatus.submitted,
            submittedTime: expect.any(Number),
          }),
        ]);
      });

      it('returns empty string as result hash', async () => {
        const { controller } = setupController({
          messengerOptions: {
            addTransactionApprovalRequest: {
              state: 'approved',
            },
          },
        });

        const { result } = await controller.addTransaction(
          {
            from: ACCOUNT_MOCK,
            gas: '0x0',
            gasPrice: '0x0',
            to: ACCOUNT_MOCK,
            value: '0x0',
          },
          {
            isStateOnly: true,
            networkClientId: NETWORK_CLIENT_ID_MOCK,
          },
        );

        const hash = await result;

        expect(hash).toBe('');
      });
    });

    describe('on approve', () => {
      it('submits transaction', async () => {
        const { controller, messenger } = setupController({
          messengerOptions: {
            addTransactionApprovalRequest: {
              state: 'approved',
            },
          },
        });
        const submittedEventListener = vi.fn();
        messenger.subscribe(
          'TransactionController:transactionSubmitted',
          submittedEventListener,
        );

        const { result } = await controller.addTransaction(
          {
            from: ACCOUNT_MOCK,
            gas: '0x0',
            gasPrice: '0x0',
            to: ACCOUNT_MOCK,
            value: '0x0',
          },
          {
            networkClientId: NETWORK_CLIENT_ID_MOCK,
          },
        );

        await result;

        expect(controller.state.transactions).toMatchObject([
          expect.objectContaining({
            txParams: expect.objectContaining({
              from: ACCOUNT_MOCK,
              nonce: toHex(NONCE_MOCK),
            }),
            status: TransactionStatus.submitted,
            submittedTime: expect.any(Number),
          }),
        ]);

        expect(submittedEventListener).toHaveBeenCalledTimes(1);
        expect(submittedEventListener).toHaveBeenCalledWith({
          transactionMeta: expect.objectContaining({
            txParams: expect.objectContaining({
              from: ACCOUNT_MOCK,
              nonce: toHex(NONCE_MOCK),
            }),
            status: TransactionStatus.submitted,
            submittedTime: expect.any(Number),
          }),
        });
      });

      it('preserves submittedTime if already set by publish hook', async () => {
        const presetSubmittedTime = 1000000;

        const { controller } = setupController({
          options: {
            hooks: {
              publish: async (txMeta) => {
                const existing = controller.state.transactions.find(
                  (transaction) => transaction.id === txMeta.id,
                );

                if (existing) {
                  controller.updateTransaction(
                    { ...existing, submittedTime: presetSubmittedTime },
                    'Set submittedTime in publish hook',
                  );
                }
                return { transactionHash: '0x123' };
              },
            },
          },
          messengerOptions: {
            addTransactionApprovalRequest: {
              state: 'approved',
            },
          },
        });

        const { result } = await controller.addTransaction(
          {
            from: ACCOUNT_MOCK,
            to: ACCOUNT_MOCK,
          },
          {
            networkClientId: NETWORK_CLIENT_ID_MOCK,
          },
        );

        await result;

        expect(controller.state.transactions[0].submittedTime).toBe(
          presetSubmittedTime,
        );
      });

      it('throws with contextual rpcRequest message if publish fails', async () => {
        const rpcErrorMessage = `RPC 0x5 Custom eth_sendRawTransaction: ${ERROR_MESSAGE_MOCK}`;
        const { controller } = setupController({
          messengerOptions: {
            addTransactionApprovalRequest: {
              state: 'approved',
            },
          },
        });

        rpcRequestMock.mockImplementation(async ({ method }) => {
          if (method === 'eth_sendRawTransaction') {
            throw new Error(rpcErrorMessage);
          }

          if (method === 'eth_getBalance') {
            return '0x0';
          }

          return;
        });

        const { result } = await controller.addTransaction(
          {
            from: ACCOUNT_MOCK,
            gas: '0x0',
            gasPrice: '0x0',
            to: ACCOUNT_MOCK,
            value: '0x0',
          },
          {
            networkClientId: NETWORK_CLIENT_ID_MOCK,
          },
        );

        await expect(result).rejects.toThrow(rpcErrorMessage);
      });

      it('throws with standard message if publish fails', async () => {
        const { controller } = setupController({
          messengerOptions: {
            addTransactionApprovalRequest: {
              state: 'approved',
            },
          },
        });

        rpcRequestMock.mockImplementation(async ({ method }) => {
          if (method === 'eth_sendRawTransaction') {
            throw new Error(ERROR_MESSAGE_MOCK);
          }

          if (method === 'eth_getBalance') {
            return '0x0';
          }

          return;
        });

        const { result } = await controller.addTransaction(
          {
            from: ACCOUNT_MOCK,
            gas: '0x0',
            gasPrice: '0x0',
            to: ACCOUNT_MOCK,
            value: '0x0',
          },
          {
            networkClientId: NETWORK_CLIENT_ID_MOCK,
          },
        );

        await expect(result).rejects.toThrow(ERROR_MESSAGE_MOCK);
      });

      it('reports success to approval acceptor', async () => {
        const successCallback = vi.fn();
        const { controller } = setupController({
          messengerOptions: {
            addTransactionApprovalRequest: {
              state: 'approved',
              result: {
                resultCallbacks: {
                  success: successCallback,
                  error: () => {
                    // do nothing
                  },
                },
              },
            },
          },
        });

        const { result } = await controller.addTransaction(
          {
            from: ACCOUNT_MOCK,
            to: ACCOUNT_MOCK,
          },
          {
            networkClientId: NETWORK_CLIENT_ID_MOCK,
          },
        );

        await result;

        expect(successCallback).toHaveBeenCalledTimes(1);
      });

      it('reports error to approval acceptor on error', async () => {
        const errorCallback = vi.fn();
        const { controller, rootMessenger } = setupController({
          messengerOptions: {
            addTransactionApprovalRequest: {
              state: 'approved',
              result: {
                resultCallbacks: {
                  success: () => {
                    // do nothing
                  },
                  error: errorCallback,
                },
              },
            },
          },
        });

        rootMessenger.unregisterActionHandler(
          'KeyringController:signTransaction',
        );

        const { result } = await controller.addTransaction(
          {
            from: ACCOUNT_MOCK,
            to: ACCOUNT_MOCK,
          },
          {
            networkClientId: NETWORK_CLIENT_ID_MOCK,
          },
        );

        try {
          await result;
        } catch {
          // Expected error
        }

        expect(errorCallback).toHaveBeenCalledTimes(1);
      });

      it('updates transaction if approval result includes updated metadata', async () => {
        const { controller, mockTransactionApprovalRequest } =
          setupController();

        const { result } = await controller.addTransaction(
          {
            from: ACCOUNT_MOCK,
            to: ACCOUNT_MOCK,
          },
          {
            networkClientId: NETWORK_CLIENT_ID_MOCK,
          },
        );

        const transaction = controller.state.transactions[0];

        mockTransactionApprovalRequest.approve({
          value: {
            txMeta: { ...transaction, customNonceValue: '123' },
          },
        });

        await result;

        expect(controller.state.transactions).toStrictEqual([
          expect.objectContaining({
            customNonceValue: '123',
          }),
        ]);
      });

      it('uses extra transactions publish hook if batch transactions in metadata', async () => {
        const { controller } = setupController({
          messengerOptions: {
            addTransactionApprovalRequest: {
              state: 'approved',
            },
          },
        });

        const publishHook: MockedFunction<PublishHook> = vi.fn();

        publishHook.mockResolvedValueOnce({
          transactionHash: TRANSACTION_HASH_MOCK,
        });

        const extraTransactionsPublishHook = vi.mocked(
          ExtraTransactionsPublishHook,
        );

        extraTransactionsPublishHook.mockImplementation(function () {
          return {
            getHook: () => publishHook,
          } as unknown as ExtraTransactionsPublishHook;
        });

        const { result, transactionMeta } = await controller.addTransaction(
          {
            from: ACCOUNT_MOCK,
            to: ACCOUNT_MOCK,
          },
          {
            networkClientId: NETWORK_CLIENT_ID_MOCK,
          },
        );

        controller.updateBatchTransactions({
          transactionId: transactionMeta.id,
          batchTransactions: [
            { data: DATA_MOCK, to: ACCOUNT_2_MOCK, value: VALUE_MOCK },
          ],
        });

        result.catch(() => {
          // Intentionally empty
        });

        await flushPromises();

        expect(ExtraTransactionsPublishHook).toHaveBeenCalledTimes(1);
        expect(publishHook).toHaveBeenCalledTimes(1);
      });

      it('skips signing if isExternalSign is true', async () => {
        const { controller, mockTransactionApprovalRequest } =
          setupController();

        const { result, transactionMeta } = await controller.addTransaction(
          {
            from: ACCOUNT_MOCK,
            gas: '0x0',
            gasPrice: '0x0',
            to: ACCOUNT_MOCK,
            value: '0x0',
          },
          {
            networkClientId: NETWORK_CLIENT_ID_MOCK,
          },
        );

        mockTransactionApprovalRequest.approve({
          value: {
            txMeta: {
              ...transactionMeta,
              isExternalSign: true,
            },
          },
        });

        await result;

        expect(signMock).not.toHaveBeenCalled();

        expect(controller.state.transactions).toMatchObject([
          expect.objectContaining({
            status: TransactionStatus.submitted,
          }),
        ]);
      });

      describe('fails', () => {
        /**
         * Test template to assert adding and submitting a transaction fails.
         *
         * @param controller - The controller instance.
         * @param expectedError - The expected error message.
         */
        async function expectTransactionToFail(
          controller: TransactionController,
          expectedError: string,
        ): Promise<void> {
          const { result } = await controller.addTransaction(
            {
              from: ACCOUNT_MOCK,
              to: ACCOUNT_MOCK,
            },
            {
              networkClientId: NETWORK_CLIENT_ID_MOCK,
            },
          );

          await expect(result).rejects.toThrow(expectedError);

          const { txParams, status } = controller.state.transactions[0];
          expect(txParams.from).toBe(ACCOUNT_MOCK);
          expect(txParams.to).toBe(ACCOUNT_MOCK);
          expect(status).toBe(TransactionStatus.failed);
        }

        it('if signing error', async () => {
          const { controller, rootMessenger } = setupController({
            messengerOptions: {
              addTransactionApprovalRequest: {
                state: 'approved',
              },
            },
          });

          rootMessenger.unregisterActionHandler(
            'KeyringController:signTransaction',
          );
          rootMessenger.registerActionHandler(
            'KeyringController:signTransaction',
            () => {
              throw new Error('foo');
            },
          );

          await expectTransactionToFail(controller, 'foo');
        });

        it('if no sign method defined', async () => {
          const { controller, rootMessenger } = setupController({
            messengerOptions: {
              addTransactionApprovalRequest: {
                state: 'approved',
              },
            },
          });

          rootMessenger.unregisterActionHandler(
            'KeyringController:signTransaction',
          );

          await expectTransactionToFail(
            controller,
            'A handler for KeyringController:signTransaction has not been registered',
          );
        });

        it('if unexpected status', async () => {
          const { controller } = setupController({
            messengerOptions: {
              addTransactionApprovalRequest: {
                state: TransactionStatus.rejected,
                error: new Error('Unknown problem'),
              },
            },
          });

          const { result } = await controller.addTransaction(
            {
              from: ACCOUNT_MOCK,
              gas: '0x0',
              gasPrice: '0x0',
              to: ACCOUNT_MOCK,
              value: '0x0',
            },
            {
              networkClientId: NETWORK_CLIENT_ID_MOCK,
            },
          );

          await expect(result).rejects.toThrow('Unknown problem');
        });

        it('if unrecognised error', async () => {
          const { controller } = setupController({
            messengerOptions: {
              addTransactionApprovalRequest: {
                state: TransactionStatus.rejected,
                error: new Error('TestError'),
              },
            },
          });

          const { result } = await controller.addTransaction(
            {
              from: ACCOUNT_MOCK,
              gas: '0x0',
              gasPrice: '0x0',
              to: ACCOUNT_MOCK,
              value: '0x0',
            },
            {
              networkClientId: NETWORK_CLIENT_ID_MOCK,
            },
          );

          await expect(result).rejects.toThrow('TestError');
        });

        it('if transaction removed', async () => {
          const { controller, mockTransactionApprovalRequest } =
            setupController();

          const { result } = await controller.addTransaction(
            {
              from: ACCOUNT_MOCK,
              gas: '0x0',
              gasPrice: '0x0',
              to: ACCOUNT_MOCK,
              value: '0x0',
            },
            {
              networkClientId: NETWORK_CLIENT_ID_MOCK,
            },
          );

          controller.clearUnapprovedTransactions();
          mockTransactionApprovalRequest.reject(new Error('Unknown problem'));

          await expect(result).rejects.toThrow('Unknown problem');
        });
      });
    });

    describe('on reject', () => {
      it('cancels transaction', async () => {
        const { controller, messenger } = setupController({
          messengerOptions: {
            addTransactionApprovalRequest: {
              state: 'rejected',
            },
          },
        });

        const { result } = await controller.addTransaction(
          {
            from: ACCOUNT_MOCK,
            to: ACCOUNT_MOCK,
          },
          {
            networkClientId: NETWORK_CLIENT_ID_MOCK,
          },
        );

        const finishedPromise = waitForTransactionFinished(messenger);

        await expect(result).rejects.toThrow(
          'MetaMask Tx Signature: User denied transaction signature.',
        );

        const { txParams, status } = await finishedPromise;
        expect(txParams.from).toBe(ACCOUNT_MOCK);
        expect(status).toBe(TransactionStatus.rejected);
      });

      it('publishes TransactionController:transactionRejected and TransactionController:transactionFinished', async () => {
        const { controller, messenger } = setupController({
          messengerOptions: {
            addTransactionApprovalRequest: {
              state: 'rejected',
            },
          },
        });
        const rejectedEventListener = vi.fn();

        messenger.subscribe(
          'TransactionController:transactionRejected',
          rejectedEventListener,
        );

        const mockActionId = 'mockActionId';

        const { result } = await controller.addTransaction(
          {
            from: ACCOUNT_MOCK,
            to: ACCOUNT_MOCK,
          },
          {
            actionId: mockActionId,
            networkClientId: NETWORK_CLIENT_ID_MOCK,
          },
        );

        const finishedPromise = waitForTransactionFinished(messenger);

        try {
          await result;
        } catch {
          // Ignore user rejected error as it is expected
        }
        await finishedPromise;

        expect(rejectedEventListener).toHaveBeenCalledTimes(1);
        expect(rejectedEventListener).toHaveBeenCalledWith(
          expect.objectContaining({
            transactionMeta: expect.objectContaining({
              status: 'rejected',
            }),
            actionId: mockActionId,
          }),
        );
      });

      it('publishes TransactionController:transactionRejected if error is rejected upgrade', async () => {
        const error = {
          code: ErrorCode.RejectedUpgrade,
        };

        const { controller, messenger } = setupController({
          messengerOptions: {
            addTransactionApprovalRequest: {
              state: 'rejected',
              error,
            },
          },
        });

        const rejectedEventListener = vi.fn();

        messenger.subscribe(
          'TransactionController:transactionRejected',
          rejectedEventListener,
        );

        const { result } = await controller.addTransaction(
          {
            from: ACCOUNT_MOCK,
            to: ACCOUNT_MOCK,
          },
          {
            networkClientId: NETWORK_CLIENT_ID_MOCK,
          },
        );

        const finishedPromise = waitForTransactionFinished(messenger);

        try {
          await result;
        } catch {
          // Ignore user rejected error as it is expected
        }
        await finishedPromise;

        expect(rejectedEventListener).toHaveBeenCalledTimes(1);
        expect(rejectedEventListener).toHaveBeenCalledWith(
          expect.objectContaining({
            transactionMeta: expect.objectContaining({
              error,
              status: 'rejected',
            }),
          }),
        );
      });

      it('throws with correct error code if approval request is rejected due to upgrade', async () => {
        const error = {
          code: ErrorCode.RejectedUpgrade,
        };

        const { controller } = setupController({
          messengerOptions: {
            addTransactionApprovalRequest: {
              state: 'rejected',
              error,
            },
          },
        });

        const { result } = await controller.addTransaction(
          {
            from: ACCOUNT_MOCK,
            to: ACCOUNT_MOCK,
          },
          {
            networkClientId: NETWORK_CLIENT_ID_MOCK,
          },
        );

        await expect(result).rejects.toHaveProperty(
          'code',
          ErrorCode.RejectedUpgrade,
        );
      });
    });

    describe('checks from address origin', () => {
      it('throws if the origin does not have permissions to initiate transactions from the specified address', async () => {
        const { controller } = setupController();
        const expectedOrigin = 'originMocked';
        await expect(
          controller.addTransaction(
            { from: ACCOUNT_2_MOCK, to: ACCOUNT_MOCK },
            { origin: expectedOrigin, networkClientId: NETWORK_CLIENT_ID_MOCK },
          ),
        ).rejects.toThrow(
          providerErrors.unauthorized({ data: { origin: expectedOrigin } }),
        );
      });
    });

    describe('updates submit history', () => {
      it('adds entry to start of array', async () => {
        const { controller } = setupController({
          messengerOptions: {
            addTransactionApprovalRequest: {
              state: 'approved',
            },
          },
          options: {
            state: {
              submitHistory: [
                {
                  chainId: CHAIN_IDS.LINEA_MAINNET,
                } as unknown as SubmitHistoryEntry,
              ],
            },
          },
        });

        const { result } = await controller.addTransaction(
          {
            from: ACCOUNT_MOCK,
            to: ACCOUNT_MOCK,
          },
          { origin: ORIGIN_METAMASK, networkClientId: NETWORK_CLIENT_ID_MOCK },
        );

        await result;

        expect(controller.state.submitHistory).toStrictEqual([
          {
            chainId: MOCK_NETWORK.chainId,
            hash: TRANSACTION_HASH_MOCK,
            networkType: NETWORK_CLIENT_ID_MOCK,
            networkUrl: undefined,
            origin: ORIGIN_METAMASK,
            rawTransaction: expect.stringContaining('0x'),
            time: expect.any(Number),
            transaction: {
              from: ACCOUNT_MOCK,
              nonce: '0xc',
              to: ACCOUNT_MOCK,
              type: TransactionEnvelopeType.legacy,
              value: '0x0',
            },
          },
          {
            chainId: CHAIN_IDS.LINEA_MAINNET,
          },
        ]);
      });

      it('removes last entry if reached maximum size', async () => {
        const existingSubmitHistory = Array(100);

        existingSubmitHistory[99] = {
          chainId: CHAIN_IDS.LINEA_MAINNET,
        };

        const { controller } = setupController({
          messengerOptions: {
            addTransactionApprovalRequest: {
              state: 'approved',
            },
          },
          options: {
            state: {
              submitHistory: existingSubmitHistory,
            },
          },
        });

        const { result } = await controller.addTransaction(
          {
            from: ACCOUNT_MOCK,
            to: ACCOUNT_MOCK,
          },
          {
            origin: ORIGIN_METAMASK,
            networkClientId: NETWORK_CLIENT_ID_MOCK,
          },
        );

        await result;

        expect(controller.state.submitHistory).toHaveLength(100);
        expect(controller.state.submitHistory[0]).toStrictEqual(
          expect.objectContaining({
            chainId: MOCK_NETWORK.chainId,
            origin: ORIGIN_METAMASK,
          }),
        );
        expect(controller.state.submitHistory[99]).toBeUndefined();
      });
    });

    describe('with batch ID', () => {
      it('throws if duplicate and external origin', async () => {
        const { controller } = setupController({
          options: {
            state: {
              transactions: [
                {
                  batchId: BATCH_ID_MOCK,
                } as unknown as TransactionMeta,
              ],
            },
          },
          updateToInitialState: true,
        });

        const txParams = {
          from: ACCOUNT_MOCK,
          to: ACCOUNT_MOCK,
        };

        await expect(
          controller.addTransaction(txParams, {
            batchId: BATCH_ID_MOCK,
            networkClientId: NETWORK_CLIENT_ID_MOCK,
            origin: ORIGIN_MOCK,
          }),
        ).rejects.toThrow('Batch ID already exists');
      });

      it('throws if duplicate with different case and external origin', async () => {
        const { controller } = setupController({
          options: {
            state: {
              transactions: [
                {
                  batchId: BATCH_ID_MOCK.toLowerCase(),
                } as unknown as TransactionMeta,
              ],
            },
          },
          updateToInitialState: true,
        });

        const txParams = {
          from: ACCOUNT_MOCK,
          to: ACCOUNT_MOCK,
        };

        await expect(
          controller.addTransaction(txParams, {
            batchId: BATCH_ID_MOCK.toUpperCase() as Hex,
            networkClientId: NETWORK_CLIENT_ID_MOCK,
            origin: ORIGIN_MOCK,
          }),
        ).rejects.toThrow('Batch ID already exists');
      });

      it('does not throw if duplicate but isInternal', async () => {
        const { controller } = setupController({
          options: {
            state: {
              transactions: [
                {
                  batchId: BATCH_ID_MOCK,
                } as unknown as TransactionMeta,
              ],
            },
          },
          updateToInitialState: true,
        });

        const txParams = {
          from: ACCOUNT_MOCK,
          to: ACCOUNT_MOCK,
        };

        await controller.addTransaction(txParams, {
          batchId: BATCH_ID_MOCK,
          isInternal: true,
          networkClientId: NETWORK_CLIENT_ID_MOCK,
        });
      });

      it('does not throw if duplicate and isInternal is true', async () => {
        const { controller } = setupController({
          options: {
            state: {
              transactions: [
                {
                  batchId: BATCH_ID_MOCK,
                } as unknown as TransactionMeta,
              ],
            },
          },
          updateToInitialState: true,
        });

        const txParams = {
          from: ACCOUNT_MOCK,
          to: ACCOUNT_MOCK,
        };

        const { result } = await controller.addTransaction(txParams, {
          batchId: BATCH_ID_MOCK,
          isInternal: true,
          networkClientId: NETWORK_CLIENT_ID_MOCK,
          origin: ORIGIN_MOCK,
          requireApproval: false,
        });

        await result.catch(() => undefined);
      });
    });
  });

  describe('wipeTransactions', () => {
    it('removes all transactions on current network', async () => {
      const { controller } = setupController();

      controller.wipeTransactions();

      await controller.addTransaction(
        {
          from: ACCOUNT_MOCK,
          to: ACCOUNT_MOCK,
        },
        {
          networkClientId: NETWORK_CLIENT_ID_MOCK,
        },
      );

      controller.wipeTransactions();

      expect(controller.state.transactions).toHaveLength(0);
    });

    it('removes only txs with given address', async () => {
      const mockFromAccount1 = '0x1bf137f335ea1b8f193b8f6ea92561a60d23a207';
      const mockFromAccount2 = '0x2bf137f335ea1b8f193b8f6ea92561a60d23a207';
      const mockCurrentChainId = toHex(5);
      const { controller } = setupController({
        options: {
          state: {
            transactions: [
              {
                id: '1',
                chainId: mockCurrentChainId,
                networkClientId: NETWORK_CLIENT_ID_MOCK,
                status: TransactionStatus.confirmed as const,
                time: 123456789,
                txParams: {
                  from: mockFromAccount1,
                },
              },
              {
                id: '2',
                chainId: mockCurrentChainId,
                networkClientId: NETWORK_CLIENT_ID_MOCK,
                status: TransactionStatus.confirmed as const,
                time: 987654321,
                txParams: {
                  from: mockFromAccount2,
                },
              },
            ],
          },
        },
      });

      controller.wipeTransactions({ address: mockFromAccount2 });

      expect(controller.state.transactions).toHaveLength(1);
      expect(controller.state.transactions[0].id).toBe('1');
    });

    it('removes only txs with given address only on current network', async () => {
      const mockFromAccount1 = '0x1bf137f335ea1b8f193b8f6ea92561a60d23a207';
      const mockDifferentChainId = toHex(1);
      const mockCurrentChainId = toHex(5);
      const { controller } = setupController({
        options: {
          state: {
            transactions: [
              {
                id: '1',
                chainId: mockCurrentChainId,
                networkClientId: NETWORK_CLIENT_ID_MOCK,
                txParams: {
                  from: mockFromAccount1,
                },
                status: TransactionStatus.confirmed as const,
                time: 123456789,
              },
              {
                id: '4',
                chainId: mockDifferentChainId,
                networkClientId: NETWORK_CLIENT_ID_MOCK,
                txParams: {
                  from: mockFromAccount1,
                },
                status: TransactionStatus.confirmed as const,
                time: 987654321,
              },
            ],
          },
        },
      });

      controller.wipeTransactions({
        chainId: mockCurrentChainId,
        address: mockFromAccount1,
      });

      expect(controller.state.transactions).toHaveLength(1);
      expect(controller.state.transactions[0].id).toBe('4');
    });

    it('removes incoming transactions to specified account', async () => {
      const { controller } = setupController({
        options: {
          state: {
            transactions: [
              { ...TRANSACTION_META_MOCK, type: TransactionType.incoming },
            ],
          },
        },
        updateToInitialState: true,
      });

      expect(controller.state.transactions).toHaveLength(1);

      controller.wipeTransactions({ address: ACCOUNT_2_MOCK });

      expect(controller.state.transactions).toHaveLength(0);
    });
  });

  describe('stopTransaction', () => {
    it('should throw error if transaction already confirmed', async () => {
      const { controller } = setupController({
        options: {
          state: {
            transactions: [
              {
                id: '2',
                chainId: toHex(5),
                networkClientId: NETWORK_CLIENT_ID_MOCK,
                status: TransactionStatus.submitted,
                type: TransactionType.cancel,
                time: 123456789,
                txParams: {
                  from: ACCOUNT_MOCK,
                  gasPrice: '0x1',
                },
              },
            ],
          },
        },
      });

      rpcRequestMock.mockRejectedValueOnce(new Error('nonce too low'));

      await expect(controller.stopTransaction('2')).rejects.toThrow(
        'Previous transaction is already confirmed',
      );

      const sendRawTransactionCalls = rpcRequestMock.mock.calls.filter(
        ([request]) => request.method === 'eth_sendRawTransaction',
      );
      expect(sendRawTransactionCalls).toHaveLength(1);
      expect(controller.state.transactions).toHaveLength(1);
    });

    it('should throw error if publish transaction fails', async () => {
      const error = new Error('Another reason');
      const { controller } = setupController({
        options: {
          state: {
            transactions: [
              {
                id: '2',
                chainId: toHex(5),
                networkClientId: NETWORK_CLIENT_ID_MOCK,
                status: TransactionStatus.submitted,
                type: TransactionType.cancel,
                time: 123456789,
                txParams: {
                  from: ACCOUNT_MOCK,
                  gasPrice: '0x1',
                },
              },
            ],
          },
        },
      });

      rpcRequestMock.mockRejectedValueOnce(error);

      await expect(controller.stopTransaction('2')).rejects.toThrow(
        'Another reason',
      );

      const sendRawTransactionCalls = rpcRequestMock.mock.calls.filter(
        ([request]) => request.method === 'eth_sendRawTransaction',
      );
      expect(sendRawTransactionCalls).toHaveLength(1);
      expect(controller.state.transactions).toHaveLength(1);
    });

    it('submits a cancel transaction', async () => {
      const simpleSendTransactionId =
        'simpleeb1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d';
      const cancelTransactionId = 'cancel1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d';
      const mockNonce = '0x9';
      uuidV1Mock.mockImplementationOnce(() => cancelTransactionId);
      rpcRequestMock.mockResolvedValueOnce('transaction-hash');

      const { controller } = setupController({
        options: {
          state: {
            transactions: [
              // Assume we have a submitted transaction in the state
              {
                id: simpleSendTransactionId,
                chainId: toHex(5),
                networkClientId: NETWORK_CLIENT_ID_MOCK,
                status: TransactionStatus.submitted,
                type: TransactionType.simpleSend,
                time: 123456789,
                txParams: {
                  from: ACCOUNT_MOCK,
                  nonce: mockNonce,
                  gasPrice: '0x1',
                },
              },
            ],
          },
        },
      });

      await controller.stopTransaction(simpleSendTransactionId, undefined, {
        estimatedBaseFee: '0x123',
      });

      const { transactions } = controller.state;

      const cancelTransaction = transactions.find(
        ({ id }) => id === cancelTransactionId,
      );

      const sendRawTransactionCalls = rpcRequestMock.mock.calls.filter(
        ([request]) => request.method === 'eth_sendRawTransaction',
      );
      expect(sendRawTransactionCalls).toHaveLength(1);
      expect(cancelTransaction?.hash).toBe('transaction-hash');
    });

    it('adds cancel transaction to state', async () => {
      const simpleSendTransactionId =
        'simpleeb1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d';
      const cancelTransactionId = 'cancel1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d';
      const mockNonce = '0x9';
      uuidV1Mock.mockImplementationOnce(() => cancelTransactionId);

      const { controller } = setupController({
        options: {
          state: {
            transactions: [
              // Assume we have a submitted transaction in the state
              {
                id: simpleSendTransactionId,
                chainId: toHex(5),
                networkClientId: NETWORK_CLIENT_ID_MOCK,
                status: TransactionStatus.submitted,
                type: TransactionType.simpleSend,
                time: 123456789,
                txParams: {
                  from: ACCOUNT_MOCK,
                  nonce: mockNonce,
                  gasPrice: '0x1',
                },
              },
            ],
          },
        },
      });

      await controller.stopTransaction(simpleSendTransactionId, undefined, {
        estimatedBaseFee: '0x123',
      });

      const { transactions } = controller.state;

      const simpleSendTransaction = transactions.find(
        ({ id }) => id === simpleSendTransactionId,
      );
      const cancelTransaction = transactions.find(
        ({ id }) => id === cancelTransactionId,
      );

      expect(transactions).toHaveLength(2);
      expect(simpleSendTransaction?.type).toBe(TransactionType.simpleSend);
      expect(simpleSendTransaction?.status).toBe(TransactionStatus.submitted);

      // This nonce provided while adding first transaction
      expect(cancelTransaction?.txParams.nonce).toBe(mockNonce);

      expect(cancelTransaction?.type).toBe(TransactionType.cancel);
      expect(cancelTransaction?.status).toBe(TransactionStatus.submitted);
    });

    it('rejects unknown transaction', async () => {
      const { controller } = setupController();

      await controller.stopTransaction('transactionIdMock', {
        gasPrice: '0x1',
      });

      expect(signMock).toHaveBeenCalledTimes(0);
    });

    it('throws if no sign method', async () => {
      const { controller, rootMessenger } = setupController();

      rootMessenger.unregisterActionHandler(
        'KeyringController:signTransaction',
      );

      await controller.addTransaction(
        {
          from: ACCOUNT_MOCK,
          to: ACCOUNT_MOCK,
          gasPrice: '0x1',
          gas: '0x5208',
        },
        { networkClientId: NETWORK_CLIENT_ID_MOCK },
      );

      await expect(
        controller.stopTransaction(controller.state.transactions[0].id),
      ).rejects.toThrow(
        'A handler for KeyringController:signTransaction has not been registered',
      );
    });

    it('publishes transaction events', async () => {
      const { controller, messenger, mockTransactionApprovalRequest } =
        setupController({ network: MOCK_LINEA_SEPOLIA_NETWORK });

      const approvedEventListener = vi.fn();
      const submittedEventListener = vi.fn();
      const finishedEventListener = vi.fn();

      const mockActionId = 'mockActionId';

      messenger.subscribe(
        'TransactionController:transactionApproved',
        approvedEventListener,
      );
      messenger.subscribe(
        'TransactionController:transactionSubmitted',
        submittedEventListener,
      );

      const { transactionMeta } = await controller.addTransaction(
        {
          from: ACCOUNT_MOCK,
          gas: '0x0',
          gasPrice: '0x1',
          to: ACCOUNT_MOCK,
          value: '0x0',
        },
        {
          networkClientId: NETWORK_CLIENT_ID_MOCK,
        },
      );

      messenger.subscribe(
        'TransactionController:transactionFinished',
        finishedEventListener,
      );

      mockTransactionApprovalRequest.approve();

      // Release for add transaction submission
      await flushPromises();

      await controller.stopTransaction(transactionMeta.id, undefined, {
        estimatedBaseFee: '0x123',
        actionId: mockActionId,
      });

      // Release for cancel transaction submission
      await flushPromises();

      const cancelTransaction = controller.state.transactions.find(
        ({ type }) => type === TransactionType.cancel,
      );

      // All expected events should be emitted twice (add and cancel transaction)
      expect(approvedEventListener).toHaveBeenCalledTimes(2);
      expect(approvedEventListener.mock.calls[1][0]).toStrictEqual({
        actionId: mockActionId,
        transactionMeta: cancelTransaction,
      });

      expect(submittedEventListener).toHaveBeenCalledTimes(2);
      expect(submittedEventListener).toHaveBeenCalledWith({
        actionId: mockActionId,
        transactionMeta: cancelTransaction,
      });

      expect(finishedEventListener).toHaveBeenCalledTimes(2);
      expect(finishedEventListener).toHaveBeenCalledWith(cancelTransaction);
    });

    it('updates submit history', async () => {
      const { controller } = setupController({
        messengerOptions: {
          addTransactionApprovalRequest: {
            state: 'approved',
          },
        },
      });

      const { result } = await controller.addTransaction(
        {
          from: ACCOUNT_MOCK,
          gas: '0xFF',
          gasPrice: '0xEE',
          to: ACCOUNT_MOCK,
          value: '0x0',
        },
        {
          origin: ORIGIN_METAMASK,
          networkClientId: NETWORK_CLIENT_ID_MOCK,
        },
      );

      await result;

      await controller.stopTransaction(controller.state.transactions[0].id);

      const { submitHistory } = controller.state;

      expect(submitHistory).toStrictEqual([
        {
          chainId: MOCK_NETWORK.chainId,
          hash: TRANSACTION_HASH_MOCK,
          networkType: NETWORK_CLIENT_ID_MOCK,
          networkUrl: undefined,
          origin: 'cancel',
          rawTransaction: expect.stringContaining('0x'),
          time: expect.any(Number),
          transaction: {
            from: ACCOUNT_MOCK,
            gas: '0xFF',
            gasLimit: '0xFF',
            gasPrice: '0x105',
            nonce: '0xc',
            to: ACCOUNT_MOCK,
            type: TransactionEnvelopeType.legacy,
            value: '0x0',
          },
        },
        expect.objectContaining({
          origin: ORIGIN_METAMASK,
        }),
      ]);
    });
  });

  describe('speedUpTransaction', () => {
    it('creates additional transaction', async () => {
      const { controller } = setupController({
        network: MOCK_LINEA_MAINNET_NETWORK,
      });

      const { transactionMeta } = await controller.addTransaction(
        {
          from: ACCOUNT_MOCK,
          gas: '0x0',
          gasPrice: '0x50fd51da',
          to: ACCOUNT_MOCK,
          value: '0x0',
        },
        {
          networkClientId: NETWORK_CLIENT_ID_MOCK,
        },
      );

      await controller.speedUpTransaction(transactionMeta.id);

      const { transactions } = controller.state;
      expect(transactions).toHaveLength(2);
      const speedUpTransaction = transactions[1];
      expect(speedUpTransaction.originalType).toBe(transactionMeta.type);
      expect(speedUpTransaction.type).toBe(TransactionType.retry);
    });

    it('clears isDappGasLimitTooLow on speed-up retry transaction', async () => {
      const { controller } = setupController({
        network: MOCK_LINEA_MAINNET_NETWORK,
        options: {
          state: {
            transactions: [
              {
                id: 'tx-speedup',
                chainId: toHex(59144),
                dappSuggestedGasFees: { gas: '0x5208' },
                isDappGasLimitTooLow: true,
                networkClientId: NETWORK_CLIENT_ID_MOCK,
                status: TransactionStatus.submitted,
                time: 123456789,
                type: TransactionType.simpleSend,
                txParams: {
                  from: ACCOUNT_MOCK,
                  gas: '0x5208',
                  gasPrice: '0x50fd51da',
                  nonce: '0x1',
                  to: ACCOUNT_2_MOCK,
                  value: '0x1',
                },
              },
            ],
          },
        },
      });

      await controller.speedUpTransaction('tx-speedup');

      const retryTransaction = controller.state.transactions.find(
        ({ type }) => type === TransactionType.retry,
      );
      expect(retryTransaction).toBeDefined();
      expect(retryTransaction?.isDappGasLimitTooLow).toBeUndefined();
    });

    it('clears isDappGasLimitTooLow on cancel retry transaction', async () => {
      const { controller } = setupController({
        network: MOCK_LINEA_MAINNET_NETWORK,
        options: {
          state: {
            transactions: [
              {
                id: 'tx-cancel',
                chainId: toHex(59144),
                dappSuggestedGasFees: { gas: '0x5208' },
                isDappGasLimitTooLow: true,
                networkClientId: NETWORK_CLIENT_ID_MOCK,
                status: TransactionStatus.submitted,
                time: 123456789,
                type: TransactionType.simpleSend,
                txParams: {
                  from: ACCOUNT_MOCK,
                  gas: '0x5208',
                  gasPrice: '0x50fd51da',
                  nonce: '0x1',
                  to: ACCOUNT_2_MOCK,
                  value: '0x1',
                },
              },
            ],
          },
        },
      });

      await controller.stopTransaction('tx-cancel');

      const cancelTransaction = controller.state.transactions.find(
        ({ type }) => type === TransactionType.cancel,
      );
      expect(cancelTransaction).toBeDefined();
      expect(cancelTransaction?.isDappGasLimitTooLow).toBeUndefined();
    });

    it('should throw error if transaction already confirmed', async () => {
      const { controller } = setupController({
        options: {
          state: {
            transactions: [
              {
                id: '2',
                chainId: toHex(5),
                networkClientId: NETWORK_CLIENT_ID_MOCK,
                status: TransactionStatus.submitted,
                type: TransactionType.retry,
                time: 123456789,
                txParams: {
                  from: ACCOUNT_MOCK,
                  gasPrice: '0x1',
                },
              },
            ],
          },
        },
      });

      rpcRequestMock.mockRejectedValueOnce(new Error('nonce too low'));

      await expect(controller.speedUpTransaction('2')).rejects.toThrow(
        'Previous transaction is already confirmed',
      );

      const sendRawTransactionCalls = rpcRequestMock.mock.calls.filter(
        ([request]) => request.method === 'eth_sendRawTransaction',
      );
      expect(sendRawTransactionCalls).toHaveLength(1);
      expect(controller.state.transactions).toHaveLength(1);
    });

    it('should throw error if publish transaction fails', async () => {
      const error = new Error('Another reason');
      const { controller } = setupController({
        options: {
          state: {
            transactions: [
              {
                id: '2',
                chainId: toHex(5),
                networkClientId: NETWORK_CLIENT_ID_MOCK,
                status: TransactionStatus.submitted,
                type: TransactionType.retry,
                time: 123456789,
                txParams: {
                  from: ACCOUNT_MOCK,
                  gasPrice: '0x1',
                },
              },
            ],
          },
        },
      });

      rpcRequestMock.mockRejectedValueOnce(error);

      await expect(controller.speedUpTransaction('2')).rejects.toThrow(
        'Another reason',
      );

      const sendRawTransactionCalls = rpcRequestMock.mock.calls.filter(
        ([request]) => request.method === 'eth_sendRawTransaction',
      );
      expect(sendRawTransactionCalls).toHaveLength(1);
      expect(controller.state.transactions).toHaveLength(1);
    });

    it('propagates contextual rpcRequest errors without masking the message', async () => {
      const error = new Error(
        'RPC 0x5 Custom eth_sendRawTransaction: Nested rpc error message',
      );
      const { controller } = setupController({
        options: {
          state: {
            transactions: [
              {
                id: '2',
                chainId: toHex(5),
                networkClientId: NETWORK_CLIENT_ID_MOCK,
                status: TransactionStatus.submitted,
                type: TransactionType.retry,
                time: 123456789,
                txParams: {
                  from: ACCOUNT_MOCK,
                  gasPrice: '0x1',
                },
              },
            ],
          },
        },
      });

      rpcRequestMock.mockRejectedValueOnce(error);

      await expect(controller.speedUpTransaction('2')).rejects.toBe(error);
    });

    it('creates additional transaction with increased gas', async () => {
      const { controller } = setupController({
        network: MOCK_LINEA_MAINNET_NETWORK,
      });

      const { transactionMeta } = await controller.addTransaction(
        {
          from: ACCOUNT_MOCK,
          gas: '0x0',
          gasPrice: '0x50fd51da',
          to: ACCOUNT_MOCK,
          value: '0x0',
        },
        {
          networkClientId: NETWORK_CLIENT_ID_MOCK,
        },
      );

      await controller.speedUpTransaction(transactionMeta.id);

      const { transactions } = controller.state;
      expect(transactions).toHaveLength(2);
      expect(transactions[1].txParams.gasPrice).toBe('0x5916a6d6');
    });

    it('verifies s,r and v values are correctly populated', async () => {
      const { controller, rootMessenger } = setupController({
        network: MOCK_LINEA_MAINNET_NETWORK,
      });

      rootMessenger.unregisterActionHandler(
        'KeyringController:signTransaction',
      );
      rootMessenger.registerActionHandler(
        'KeyringController:signTransaction',
        async (transaction) => ({
          ...transaction.toJSON(),
          r: 128n,
          s: 256n,
          v: 22310257n, // valid EIP-155 V for Sepolia (chainId 11155111): 2 * 11155111 + 35
        }),
      );

      const { transactionMeta } = await controller.addTransaction(
        {
          from: ACCOUNT_MOCK,
          gas: '0x0',
          gasPrice: '0x50fd51da',
          to: ACCOUNT_MOCK,
          value: '0x0',
        },
        {
          networkClientId: NETWORK_CLIENT_ID_MOCK,
        },
      );

      await controller.speedUpTransaction(transactionMeta.id);

      const { transactions } = controller.state;
      expect(transactions).toHaveLength(2);
      const speedUpTransaction = transactions[1];
      expect(speedUpTransaction).toMatchObject({
        r: '0x80',
        s: '0x100',
        v: '0x1546d71',
      });
    });

    it('verifies s,r and v values are correctly populated if values are zero', async () => {
      const { controller, rootMessenger } = setupController({
        network: MOCK_LINEA_MAINNET_NETWORK,
      });

      rootMessenger.unregisterActionHandler(
        'KeyringController:signTransaction',
      );
      rootMessenger.registerActionHandler(
        'KeyringController:signTransaction',
        async (transaction) => ({
          ...transaction.toJSON(),
          r: 0n,
          s: 0n,
          v: 27n,
        }),
      );

      const { transactionMeta } = await controller.addTransaction(
        {
          from: ACCOUNT_MOCK,
          gas: '0x0',
          gasPrice: '0x50fd51da',
          to: ACCOUNT_MOCK,
          value: '0x0',
        },
        {
          networkClientId: NETWORK_CLIENT_ID_MOCK,
        },
      );

      await controller.speedUpTransaction(transactionMeta.id);

      const { transactions } = controller.state;
      expect(transactions).toHaveLength(2);
      const speedUpTransaction = transactions[1];
      expect(speedUpTransaction.r).toBe('0x0');
      expect(speedUpTransaction.s).toBe('0x0');
      expect(speedUpTransaction.v).toBe('0x1b');
    });

    it('creates additional transaction specifying the gasPrice', async () => {
      const { controller } = setupController({
        network: MOCK_LINEA_MAINNET_NETWORK,
      });

      const { transactionMeta } = await controller.addTransaction(
        {
          from: ACCOUNT_MOCK,
          gas: '0x0',
          gasPrice: '0x50fd51da',
          to: ACCOUNT_MOCK,
          value: '0x0',
        },
        {
          networkClientId: NETWORK_CLIENT_ID_MOCK,
        },
      );

      await controller.speedUpTransaction(transactionMeta.id, {
        gasPrice: '0x62DEF4DA',
      });

      const { transactions } = controller.state;
      expect(transactions).toHaveLength(2);
      expect(transactions[1].txParams.gasPrice).toBe('0x62DEF4DA');
    });

    it('uses the same nonce', async () => {
      const { controller } = setupController({
        messengerOptions: {
          addTransactionApprovalRequest: {
            state: 'approved',
          },
        },
      });

      const { transactionMeta, result } = await controller.addTransaction(
        {
          from: ACCOUNT_MOCK,
          gas: '0x1',
          gasPrice: '0x50fd51da',
          to: ACCOUNT_MOCK,
          value: '0x0',
        },
        {
          networkClientId: NETWORK_CLIENT_ID_MOCK,
        },
      );

      await result;
      await controller.speedUpTransaction(transactionMeta.id, undefined, {
        estimatedBaseFee: '0x123',
      });

      const { transactions } = controller.state;
      expect(getNonceLockSpy).toHaveBeenCalledTimes(1);
      expect(transactions).toHaveLength(2);
      expect(transactions[0].txParams.nonce).toBeDefined();
      expect(transactions[0].txParams.nonce).toStrictEqual(
        transactions[1].txParams.nonce,
      );
      expect(transactions[1].estimatedBaseFee).toBe('0x123');
      expect(transactions[1].originalGasEstimate).toBe('0x1');
    });

    it('publishes transaction events', async () => {
      const { controller, messenger } = setupController({
        network: MOCK_LINEA_MAINNET_NETWORK,
      });

      const approvedEventListener = vi.fn();
      const submittedEventListener = vi.fn();
      const speedupEventListener = vi.fn();

      const mockActionId = 'mockActionId';

      messenger.subscribe(
        'TransactionController:transactionApproved',
        approvedEventListener,
      );
      messenger.subscribe(
        'TransactionController:transactionSubmitted',
        submittedEventListener,
      );

      const { transactionMeta: firstTransactionMeta } =
        await controller.addTransaction(
          {
            from: ACCOUNT_MOCK,
            gas: '0x0',
            gasPrice: '0x1',
            to: ACCOUNT_MOCK,
            value: '0x0',
          },
          {
            networkClientId: NETWORK_CLIENT_ID_MOCK,
          },
        );

      messenger.subscribe(
        'TransactionController:speedupTransactionAdded',
        speedupEventListener,
      );

      await controller.speedUpTransaction(firstTransactionMeta.id, undefined, {
        actionId: mockActionId,
      });

      const { transactions } = controller.state;
      const speedUpTransaction = transactions[1];

      expect(approvedEventListener).toHaveBeenCalledTimes(1);
      expect(approvedEventListener).toHaveBeenCalledWith({
        actionId: mockActionId,
        transactionMeta: speedUpTransaction,
      });

      expect(submittedEventListener).toHaveBeenCalledTimes(1);
      expect(submittedEventListener).toHaveBeenCalledWith({
        actionId: mockActionId,
        transactionMeta: speedUpTransaction,
      });

      expect(speedupEventListener).toHaveBeenCalledTimes(1);
      expect(speedupEventListener).toHaveBeenCalledWith(speedUpTransaction);
    });

    it('updates submit history', async () => {
      const { controller } = setupController({
        messengerOptions: {
          addTransactionApprovalRequest: {
            state: 'approved',
          },
        },
      });

      const { result } = await controller.addTransaction(
        {
          from: ACCOUNT_MOCK,
          gas: '0xFF',
          gasPrice: '0xEE',
          to: ACCOUNT_MOCK,
          value: '0x0',
        },
        {
          origin: ORIGIN_METAMASK,
          networkClientId: NETWORK_CLIENT_ID_MOCK,
        },
      );

      await result;

      await controller.speedUpTransaction(controller.state.transactions[0].id);

      const { submitHistory } = controller.state;

      expect(submitHistory).toStrictEqual([
        {
          chainId: MOCK_NETWORK.chainId,
          hash: TRANSACTION_HASH_MOCK,
          networkType: NETWORK_CLIENT_ID_MOCK,
          networkUrl: undefined,
          origin: 'speed up',
          rawTransaction: expect.stringContaining('0x'),
          time: expect.any(Number),
          transaction: {
            from: ACCOUNT_MOCK,
            gas: '0xFF',
            gasLimit: '0xFF',
            gasPrice: '0x105',
            nonce: '0xc',
            to: ACCOUNT_MOCK,
            type: TransactionEnvelopeType.legacy,
            value: '0x0',
          },
        },
        expect.objectContaining({
          origin: ORIGIN_METAMASK,
        }),
      ]);
    });
  });

  describe('confirmExternalTransaction', () => {
    it('adds external transaction to the state as confirmed', async () => {
      const { controller } = setupController();

      const externalTransactionToConfirm = {
        id: '1',
        chainId: toHex(1),
        networkClientId: NETWORK_CLIENT_ID_MOCK,
        time: 123456789,
        status: TransactionStatus.confirmed as const,
        txParams: {
          gasUsed: undefined,
          from: ACCOUNT_MOCK,
          to: ACCOUNT_2_MOCK,
        },
      };
      const externalTransactionReceipt = {
        gasUsed: '0x5208',
      };
      const externalBaseFeePerGas = '0x14';

      await controller.confirmExternalTransaction(
        externalTransactionToConfirm,
        externalTransactionReceipt,
        externalBaseFeePerGas,
      );

      expect(controller.state.transactions[0].status).toBe(
        TransactionStatus.confirmed,
      );
      expect(controller.state.transactions[0].baseFeePerGas).toBe(
        externalBaseFeePerGas,
      );
      expect(controller.state.transactions[0]?.txReceipt?.gasUsed).toBe(
        externalTransactionReceipt.gasUsed,
      );
    });

    it('marks local transactions with the same nonce and chainId as status dropped and defines replacedBy properties', async () => {
      const externalTransactionId = '1';
      const externalTransactionHash = '0x1';
      const externalTransactionToConfirm = {
        from: ACCOUNT_MOCK,
        to: ACCOUNT_2_MOCK,
        hash: externalTransactionHash,
        id: externalTransactionId,
        chainId: toHex(5),
        networkClientId: NETWORK_CLIENT_ID_MOCK,
        status: TransactionStatus.confirmed as const,
        time: 123456789,
        txParams: {
          from: ACCOUNT_MOCK,
          to: ACCOUNT_2_MOCK,
          nonce: toHex(NONCE_MOCK),
          value: '0x42',
        },
      };
      const externalTransactionReceipt = {
        gasUsed: '0x5208',
      };
      const externalBaseFeePerGas = '0x14';

      const localTransactionIdWithSameNonce = '9';

      const droppedEventListener = vi.fn();
      const statusUpdatedEventListener = vi.fn();

      const { controller, messenger } = setupController({
        options: {
          state: {
            transactions: [
              // Local unapproved transaction with the same chainId and nonce
              {
                id: localTransactionIdWithSameNonce,
                chainId: toHex(5),
                networkClientId: NETWORK_CLIENT_ID_MOCK,
                status: TransactionStatus.unapproved as const,
                time: 123456789,
                txParams: {
                  from: ACCOUNT_MOCK,
                  to: ACCOUNT_2_MOCK,
                  nonce: toHex(NONCE_MOCK),
                  value: '0x42',
                },
              },
            ],
          },
        },
        updateToInitialState: true,
      });
      messenger.subscribe(
        'TransactionController:transactionDropped',
        droppedEventListener,
      );
      messenger.subscribe(
        'TransactionController:transactionStatusUpdated',
        statusUpdatedEventListener,
      );

      await controller.confirmExternalTransaction(
        externalTransactionToConfirm,
        externalTransactionReceipt,
        externalBaseFeePerGas,
      );

      const droppedTx = controller.state.transactions.find(
        (transaction) => transaction.id === localTransactionIdWithSameNonce,
      );
      assert(droppedTx, 'Could not find dropped transaction');
      const externalTx = controller.state.transactions.find(
        (transaction) => transaction.id === externalTransactionId,
      );

      expect(droppedTx.status).toBe(TransactionStatus.dropped);
      expect(droppedTx.replacedById).toBe(externalTransactionId);
      expect(droppedTx.replacedBy).toBe(externalTransactionHash);

      expect(droppedEventListener).toHaveBeenCalledTimes(1);
      expect(droppedEventListener).toHaveBeenCalledWith({
        transactionMeta: droppedTx,
      });

      expect(statusUpdatedEventListener).toHaveBeenCalledTimes(2);
      expect(statusUpdatedEventListener.mock.calls[0][0]).toStrictEqual({
        transactionMeta: droppedTx,
      });
      expect(statusUpdatedEventListener.mock.calls[1][0]).toStrictEqual({
        transactionMeta: externalTx,
      });
    });

    it('doesnt mark transaction as dropped if local transaction with same nonce and chainId has status of failed', async () => {
      const externalTransactionId = '1';
      const externalTransactionHash = '0x1';
      const externalTransactionToConfirm = {
        from: ACCOUNT_MOCK,
        to: ACCOUNT_2_MOCK,
        hash: externalTransactionHash,
        id: externalTransactionId,
        networkClientId: NETWORK_CLIENT_ID_MOCK,
        chainId: toHex(5),
        status: TransactionStatus.confirmed as const,
        time: 123456789,
        txParams: {
          from: ACCOUNT_MOCK,
          to: ACCOUNT_2_MOCK,
          nonce: toHex(NONCE_MOCK),
        },
      };
      const externalTransactionReceipt = {
        gasUsed: '0x5208',
      };
      const externalBaseFeePerGas = '0x14';

      const localTransactionIdWithSameNonce = '9';
      const { controller } = setupController({
        options: {
          state: {
            transactions: [
              {
                // Off-chain failed local transaction with the same chainId and nonce
                id: localTransactionIdWithSameNonce,
                chainId: toHex(5),
                networkClientId: NETWORK_CLIENT_ID_MOCK,
                status: TransactionStatus.failed as const,
                error: new Error('mock error'),
                time: 123456789,
                txParams: {
                  from: ACCOUNT_MOCK,
                  to: ACCOUNT_2_MOCK,
                  nonce: toHex(NONCE_MOCK),
                },
              },
            ],
          },
        },
      });

      await controller.confirmExternalTransaction(
        externalTransactionToConfirm,
        externalTransactionReceipt,
        externalBaseFeePerGas,
      );

      const failedTx = controller.state.transactions.find(
        (transaction) => transaction.id === localTransactionIdWithSameNonce,
      );

      expect(failedTx?.status).toBe(TransactionStatus.failed);

      expect(failedTx?.replacedById).toBe(externalTransactionId);

      expect(failedTx?.replacedBy).toBe(externalTransactionHash);
    });

    it('updates post transaction balance if type is swap', async () => {
      const mockPostTxBalance = '7a00';
      const mockApprovalTransactionMeta = {
        id: '2',
      };
      updatePostTransactionBalanceMock.mockImplementationOnce(
        // TODO: Replace `any` with type
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        async (transactionMeta: TransactionMeta, _request: any) => {
          return Promise.resolve({
            updatedTransactionMeta: {
              ...transactionMeta,
              postTxBalance: mockPostTxBalance,
            },
            approvalTransactionMeta:
              mockApprovalTransactionMeta as TransactionMeta,
          });
        },
      );
      const postTransactionBalanceUpdatedListener = vi.fn();
      const { controller, messenger } = setupController();
      messenger.subscribe(
        'TransactionController:postTransactionBalanceUpdated',
        postTransactionBalanceUpdatedListener,
      );

      const externalTransactionToConfirm = {
        from: ACCOUNT_MOCK,
        to: ACCOUNT_2_MOCK,
        id: '1',
        chainId: '0x1',
        status: TransactionStatus.confirmed,
        type: TransactionType.swap,
        txParams: {
          gasUsed: undefined,
          from: ACCOUNT_MOCK,
          to: ACCOUNT_2_MOCK,
        },
        preTxBalance: '8b11',
        // Default token address
        destinationTokenAddress: '0x0000000000000000000000000000000000000000',
        // TODO: Replace `any` with type
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } as any;

      const externalTransactionReceipt = {
        gasUsed: '0x5208',
      };
      const externalBaseFeePerGas = '0x14';

      await controller.confirmExternalTransaction(
        externalTransactionToConfirm,
        externalTransactionReceipt,
        externalBaseFeePerGas,
      );

      await flushPromises();

      expect(postTransactionBalanceUpdatedListener).toHaveBeenCalledTimes(1);
      expect(postTransactionBalanceUpdatedListener).toHaveBeenCalledWith(
        expect.objectContaining({
          transactionMeta: expect.objectContaining({
            postTxBalance: mockPostTxBalance,
          }),
          approvalTransactionMeta: expect.objectContaining(
            mockApprovalTransactionMeta,
          ),
        }),
      );
    });

    it('publishes TransactionController:transactionConfirmed', async () => {
      const { controller, messenger } = setupController();

      const confirmedEventListener = vi.fn();

      messenger.subscribe(
        'TransactionController:transactionConfirmed',
        confirmedEventListener,
      );

      const externalTransactionToConfirm = {
        from: ACCOUNT_MOCK,
        to: ACCOUNT_2_MOCK,
        id: '1',
        chainId: toHex(5),
        status: TransactionStatus.confirmed,
        txParams: {
          gasUsed: undefined,
          from: ACCOUNT_MOCK,
          to: ACCOUNT_2_MOCK,
        },
        // TODO: Replace `any` with type
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } as any;
      const externalTransactionReceipt = {
        gasUsed: '0x5208',
      };
      const externalBaseFeePerGas = '0x14';

      await controller.confirmExternalTransaction(
        externalTransactionToConfirm,
        externalTransactionReceipt,
        externalBaseFeePerGas,
      );

      expect(confirmedEventListener).toHaveBeenCalledTimes(1);
      expect(confirmedEventListener).toHaveBeenCalledWith(
        expect.objectContaining(externalTransactionToConfirm),
      );
    });
  });

  describe('clearUnapprovedTransactions', () => {
    it('clears unapproved transactions', async () => {
      const firstUnapprovedTxId = '1';
      const secondUnapprovedTxId = '2';
      const firstConfirmedTxId = '3';
      const secondConfirmedTxId = '4';

      const transactionMeta = {
        chainId: toHex(5),
        networkClientId: NETWORK_CLIENT_ID_MOCK,
        status: TransactionStatus.unapproved as const,
        time: 123456789,
        txParams: {
          from: '0x1bf137f335ea1b8f193b8f6ea92561a60d23a207',
        },
      };

      const confirmedTxMeta = {
        ...transactionMeta,
        status: TransactionStatus.confirmed as const,
      };

      const unapprovedTxMeta = {
        ...transactionMeta,
        status: TransactionStatus.unapproved as const,
      };

      const { controller } = setupController({
        options: {
          state: {
            transactions: [
              {
                ...unapprovedTxMeta,
                id: firstUnapprovedTxId,
              },
              {
                ...unapprovedTxMeta,
                id: secondUnapprovedTxId,
              },
              {
                ...confirmedTxMeta,
                id: firstConfirmedTxId,
              },
              {
                ...confirmedTxMeta,
                id: secondConfirmedTxId,
              },
            ],
          },
        },
      });

      controller.clearUnapprovedTransactions();

      const { transactions } = controller.state;
      expect(transactions).toHaveLength(2);
      expect(
        transactions.find(({ id }) => id === firstConfirmedTxId)?.status,
      ).toBe(TransactionStatus.confirmed);
      expect(
        transactions.find(({ id }) => id === secondConfirmedTxId)?.status,
      ).toBe(TransactionStatus.confirmed);
    });
  });

  describe('updateTransactionMetadata', () => {
    it('updates multiple properties using a callback and returns the updated transaction', () => {
      const { controller } = setupController({
        options: {
          state: {
            transactions: [TRANSACTION_META_MOCK],
          },
        },
      });

      const result = controller.updateTransactionMetadata({
        transactionId: TRANSACTION_META_MOCK.id,
        callback: (transactionMeta) => {
          transactionMeta.requiredAssets = [
            {
              address: ACCOUNT_2_MOCK,
              amount: '0x1',
              standard: 'erc20',
            },
          ];
          transactionMeta.txParams.value = '0x2';
        },
      });

      expect(result).toStrictEqual(controller.state.transactions[0]);
      expect(result.requiredAssets).toStrictEqual([
        {
          address: ACCOUNT_2_MOCK,
          amount: '0x1',
          standard: 'erc20',
        },
      ]);
      expect(result.txParams.value).toBe('0x2');
    });

    it('does not check whether the update should trigger re-simulation', () => {
      const { controller } = setupController({
        options: {
          state: {
            transactions: [TRANSACTION_META_MOCK],
          },
        },
      });

      controller.updateTransactionMetadata({
        transactionId: TRANSACTION_META_MOCK.id,
        callback: (transactionMeta) => {
          transactionMeta.txParams.data = '0x1234';
        },
        skipResimulate: true,
      });

      expect(shouldResimulateMock).not.toHaveBeenCalled();
    });

    it('ignores a transaction returned by the callback', () => {
      const { controller } = setupController({
        options: {
          state: {
            transactions: [TRANSACTION_META_MOCK],
          },
        },
      });
      const updatedTransaction = {
        ...TRANSACTION_META_MOCK,
        txParams: { ...TRANSACTION_META_MOCK.txParams, value: '0x3' },
      };

      const result = controller.updateTransactionMetadata({
        transactionId: TRANSACTION_META_MOCK.id,
        callback: () => updatedTransaction,
      });

      expect(result).toStrictEqual(TRANSACTION_META_MOCK);
    });

    it('throws if the transaction does not exist', () => {
      const { controller } = setupController();

      expect(() =>
        controller.updateTransactionMetadata({
          transactionId: 'missing-id',
          callback: () => undefined,
        }),
      ).toThrow('Cannot update transaction as ID not found - missing-id');
    });
  });

  describe('updateTransactionGasFees', () => {
    it('throws if transaction does not exist', async () => {
      const { controller } = setupController();
      expect(() =>
        controller.updateTransactionGasFees('123', {
          gasPrice: '0x1',
        }),
      ).toThrow('Cannot update transaction as no transaction metadata found');
    });

    it('throws if transaction not unapproved or submitted status', async () => {
      const transactionId = '123';
      const fnName = 'updateTransactionGasFees';
      const status = TransactionStatus.failed;
      const { controller } = setupController({
        options: {
          state: {
            transactions: [
              {
                id: transactionId,
                status,
                error: new Error('mock error'),
                chainId: '0x1',
                networkClientId: NETWORK_CLIENT_ID_MOCK,
                time: 123456789,
                txParams: {} as TransactionParams,
              },
            ],
          },
        },
      });
      expect(() =>
        controller.updateTransactionGasFees(transactionId, {
          gasPrice: '0x1',
        }),
      ).toThrow(
        `TransactionsController: Can only call ${fnName} on an unapproved or submitted transaction.\n      Current tx status: ${status}`,
      );
    });

    it('allows update when transaction status is submitted', async () => {
      const transactionId = '123';
      const { controller } = setupController({
        options: {
          state: {
            transactions: [
              {
                id: transactionId,
                chainId: '0x1',
                networkClientId: NETWORK_CLIENT_ID_MOCK,
                time: 123456789,
                status: TransactionStatus.submitted as const,
                txParams: {
                  from: ACCOUNT_MOCK,
                  to: ACCOUNT_2_MOCK,
                },
              },
            ],
          },
        },
        updateToInitialState: true,
      });

      const gasPrice = '0x12';
      expect(() =>
        controller.updateTransactionGasFees(transactionId, {
          gasPrice,
        }),
      ).not.toThrow();

      const transaction = controller.state.transactions.find(
        ({ id }) => id === transactionId,
      );
      expect(transaction?.txParams?.gasPrice).toBe(gasPrice);
    });

    it('updates provided legacy gas values', async () => {
      const transactionId = '123';
      const { controller } = setupController({
        options: {
          state: {
            transactions: [
              {
                id: transactionId,
                chainId: '0x1',
                networkClientId: NETWORK_CLIENT_ID_MOCK,
                time: 123456789,
                status: TransactionStatus.unapproved as const,
                txParams: {
                  from: ACCOUNT_MOCK,
                  to: ACCOUNT_2_MOCK,
                },
              },
            ],
          },
        },
        updateToInitialState: true,
      });

      const gas = '0x1';
      const gasLimit = '0x2';
      const gasPrice = '0x12';
      const estimateUsed = '0x3';
      const estimateSuggested = '0x123';
      const defaultGasEstimates = '0x124';
      const originalGasEstimate = '0x134';
      const userEditedGasLimit = true;
      const userFeeLevel = '0xuserFeeLevel';

      controller.updateTransactionGasFees(transactionId, {
        gas,
        gasLimit,
        gasPrice,
        estimateUsed,
        estimateSuggested,
        defaultGasEstimates,
        originalGasEstimate,
        userEditedGasLimit,
        userFeeLevel,
      });

      const transaction = controller.state.transactions.find(
        ({ id }) => id === transactionId,
      );

      expect(transaction?.txParams?.gas).toBe(gas);
      expect(transaction?.txParams?.gasLimit).toBe(gasLimit);
      expect(transaction?.txParams?.gasPrice).toBe(gasPrice);
      expect(transaction?.estimateUsed).toBe(estimateUsed);
      expect(transaction?.estimateSuggested).toBe(estimateSuggested);
      expect(transaction?.defaultGasEstimates).toBe(defaultGasEstimates);
      expect(transaction?.originalGasEstimate).toBe(originalGasEstimate);
      expect(transaction?.userEditedGasLimit).toBe(userEditedGasLimit);
      expect(transaction?.userFeeLevel).toBe(userFeeLevel);
    });

    it('updates provided 1559 gas values', async () => {
      const maxPriorityFeePerGas = '0x01';
      const maxFeePerGas = '0x01';
      const transactionId = '123';

      const { controller } = setupController({
        options: {
          state: {
            transactions: [
              {
                id: transactionId,
                chainId: '0x1',
                networkClientId: NETWORK_CLIENT_ID_MOCK,
                time: 123456789,
                status: TransactionStatus.unapproved as const,
                txParams: {
                  from: ACCOUNT_MOCK,
                  to: ACCOUNT_2_MOCK,
                },
              },
            ],
          },
        },
        updateToInitialState: true,
      });

      controller.updateTransactionGasFees(transactionId, {
        maxPriorityFeePerGas,
        maxFeePerGas,
      });

      const txToBeUpdatedWithoutGasPrice = controller.state.transactions.find(
        ({ id }) => id === transactionId,
      );

      expect(txToBeUpdatedWithoutGasPrice?.txParams?.maxPriorityFeePerGas).toBe(
        maxPriorityFeePerGas,
      );
      expect(txToBeUpdatedWithoutGasPrice?.txParams?.maxFeePerGas).toBe(
        maxFeePerGas,
      );
    });

    it('clears isDappGasLimitTooLow when gas changes', () => {
      const transactionId = '123';

      const { controller } = setupController({
        options: {
          state: {
            transactions: [
              {
                id: transactionId,
                chainId: '0x1',
                isDappGasLimitTooLow: true,
                networkClientId: NETWORK_CLIENT_ID_MOCK,
                time: 123456789,
                status: TransactionStatus.unapproved as const,
                txParams: {
                  from: ACCOUNT_MOCK,
                  gas: '0x5208',
                  to: ACCOUNT_2_MOCK,
                },
              },
            ],
          },
        },
        updateToInitialState: true,
      });

      controller.updateTransactionGasFees(transactionId, {
        gas: '0x4be6f',
        userEditedGasLimit: true,
        userFeeLevel: UserFeeLevel.CUSTOM,
      });

      const transaction = controller.state.transactions.find(
        ({ id }) => id === transactionId,
      );

      expect(transaction?.isDappGasLimitTooLow).toBeUndefined();
    });

    it('preserves isDappGasLimitTooLow when gas is unchanged', () => {
      const transactionId = '123';

      const { controller } = setupController({
        options: {
          state: {
            transactions: [
              {
                id: transactionId,
                chainId: '0x1',
                isDappGasLimitTooLow: true,
                networkClientId: NETWORK_CLIENT_ID_MOCK,
                time: 123456789,
                status: TransactionStatus.unapproved as const,
                txParams: {
                  from: ACCOUNT_MOCK,
                  gas: '0x5208',
                  to: ACCOUNT_2_MOCK,
                },
              },
            ],
          },
        },
        updateToInitialState: true,
      });

      controller.updateTransactionGasFees(transactionId, {
        gas: '0x5208',
        maxFeePerGas: '0x2',
        userFeeLevel: UserFeeLevel.CUSTOM,
      });

      const transaction = controller.state.transactions.find(
        ({ id }) => id === transactionId,
      );

      expect(transaction?.isDappGasLimitTooLow).toBe(true);
    });

    it('clears isDappGasLimitTooLow when gasLimit changes or userEditedGasLimit is true', () => {
      const transactionId = '123';

      const { controller } = setupController({
        options: {
          state: {
            transactions: [
              {
                id: transactionId,
                chainId: '0x1',
                isDappGasLimitTooLow: true,
                networkClientId: NETWORK_CLIENT_ID_MOCK,
                time: 123456789,
                status: TransactionStatus.unapproved as const,
                txParams: {
                  from: ACCOUNT_MOCK,
                  gas: '0x5208',
                  to: ACCOUNT_2_MOCK,
                },
              },
            ],
          },
        },
        updateToInitialState: true,
      });

      controller.updateTransactionGasFees(transactionId, {
        gasLimit: '0x4be6f',
      });

      expect(
        controller.state.transactions.find(({ id }) => id === transactionId)
          ?.isDappGasLimitTooLow,
      ).toBeUndefined();
    });

    it('clears isDappGasLimitTooLow when userEditedGasLimit is true', () => {
      const transactionId = '123';

      const { controller } = setupController({
        options: {
          state: {
            transactions: [
              {
                id: transactionId,
                chainId: '0x1',
                isDappGasLimitTooLow: true,
                networkClientId: NETWORK_CLIENT_ID_MOCK,
                time: 123456789,
                status: TransactionStatus.unapproved as const,
                txParams: {
                  from: ACCOUNT_MOCK,
                  gas: '0x5208',
                  to: ACCOUNT_2_MOCK,
                },
              },
            ],
          },
        },
        updateToInitialState: true,
      });

      controller.updateTransactionGasFees(transactionId, {
        gas: '0x5208',
        userEditedGasLimit: true,
      });

      expect(
        controller.state.transactions.find(({ id }) => id === transactionId)
          ?.isDappGasLimitTooLow,
      ).toBeUndefined();
    });

    it('preserves isDappGasLimitTooLow when only userFeeLevel changes without gas edits', () => {
      const transactionId = '123';

      const { controller } = setupController({
        options: {
          state: {
            transactions: [
              {
                id: transactionId,
                chainId: '0x1',
                isDappGasLimitTooLow: true,
                networkClientId: NETWORK_CLIENT_ID_MOCK,
                time: 123456789,
                status: TransactionStatus.unapproved as const,
                txParams: {
                  from: ACCOUNT_MOCK,
                  gas: '0x5208',
                  to: ACCOUNT_2_MOCK,
                },
              },
            ],
          },
        },
        updateToInitialState: true,
      });

      controller.updateTransactionGasFees(transactionId, {
        userFeeLevel: UserFeeLevel.MEDIUM,
      });

      expect(
        controller.state.transactions.find(({ id }) => id === transactionId)
          ?.isDappGasLimitTooLow,
      ).toBe(true);
    });

    it('preserves isDappGasLimitTooLow when gasLimit equals existing txParams.gas and txParams.gasLimit was undefined', () => {
      const transactionId = '123';

      const { controller } = setupController({
        options: {
          state: {
            transactions: [
              {
                id: transactionId,
                chainId: '0x1',
                dappSuggestedGasFees: { gas: '0x5208' },
                isDappGasLimitTooLow: true,
                networkClientId: NETWORK_CLIENT_ID_MOCK,
                time: 123456789,
                status: TransactionStatus.unapproved as const,
                txParams: {
                  from: ACCOUNT_MOCK,
                  gas: '0x5208',
                  to: ACCOUNT_2_MOCK,
                },
              },
            ],
          },
        },
        updateToInitialState: true,
      });

      controller.updateTransactionGasFees(transactionId, {
        gas: '0x5208',
        gasLimit: '0x5208',
        maxFeePerGas: '0x2',
        userFeeLevel: UserFeeLevel.MEDIUM,
      });

      expect(
        controller.state.transactions.find(({ id }) => id === transactionId)
          ?.isDappGasLimitTooLow,
      ).toBe(true);
    });

    it('preserves isDappGasLimitTooLow when gas has equivalent hex value with different formatting', () => {
      const transactionId = '123';

      const { controller } = setupController({
        options: {
          state: {
            transactions: [
              {
                id: transactionId,
                chainId: '0x1',
                dappSuggestedGasFees: { gas: '0x05208' },
                isDappGasLimitTooLow: true,
                networkClientId: NETWORK_CLIENT_ID_MOCK,
                time: 123456789,
                status: TransactionStatus.unapproved as const,
                txParams: {
                  from: ACCOUNT_MOCK,
                  gas: '0x05208',
                  to: ACCOUNT_2_MOCK,
                },
              },
            ],
          },
        },
        updateToInitialState: true,
      });

      controller.updateTransactionGasFees(transactionId, {
        gas: '0x5208',
        maxFeePerGas: '0x2',
        userFeeLevel: UserFeeLevel.CUSTOM,
      });

      expect(
        controller.state.transactions.find(({ id }) => id === transactionId)
          ?.isDappGasLimitTooLow,
      ).toBe(true);
    });

    it('sets isDappGasLimitTooLow to false on override and restores true when gas returns to dappSuggestedGasFees.gas', () => {
      const transactionId = '123';

      const { controller } = setupController({
        options: {
          state: {
            transactions: [
              {
                id: transactionId,
                chainId: '0x1',
                dappSuggestedGasFees: { gas: '0x5208' },
                isDappGasLimitTooLow: true,
                networkClientId: NETWORK_CLIENT_ID_MOCK,
                time: 123456789,
                status: TransactionStatus.unapproved as const,
                txParams: {
                  from: ACCOUNT_MOCK,
                  gas: '0x5208',
                  to: ACCOUNT_2_MOCK,
                },
              },
            ],
          },
        },
        updateToInitialState: true,
      });

      controller.updateTransactionGasFees(transactionId, {
        gas: '0x4be6f',
        userEditedGasLimit: true,
        userFeeLevel: UserFeeLevel.CUSTOM,
      });

      expect(
        controller.state.transactions.find(({ id }) => id === transactionId)
          ?.isDappGasLimitTooLow,
      ).toBe(false);

      controller.updateTransactionGasFees(transactionId, {
        gas: '0x5208',
        userFeeLevel: UserFeeLevel.DAPP_SUGGESTED,
      });

      expect(
        controller.state.transactions.find(({ id }) => id === transactionId)
          ?.isDappGasLimitTooLow,
      ).toBe(true);
    });

    it('does not restore isDappGasLimitTooLow on a submitted transaction', () => {
      const transactionId = '123';

      const { controller } = setupController({
        options: {
          state: {
            transactions: [
              {
                id: transactionId,
                chainId: '0x1',
                dappSuggestedGasFees: { gas: '0x5208' },
                isDappGasLimitTooLow: false,
                networkClientId: NETWORK_CLIENT_ID_MOCK,
                time: 123456789,
                status: TransactionStatus.submitted as const,
                txParams: {
                  from: ACCOUNT_MOCK,
                  gas: '0x4be6f',
                  to: ACCOUNT_2_MOCK,
                },
              },
            ],
          },
        },
        updateToInitialState: true,
      });

      controller.updateTransactionGasFees(transactionId, {
        gas: '0x5208',
        userFeeLevel: UserFeeLevel.DAPP_SUGGESTED,
      });

      expect(
        controller.state.transactions.find(({ id }) => id === transactionId)
          ?.isDappGasLimitTooLow,
      ).toBe(false);
    });

    describe('when called with userFeeLevel', () => {
      it('does not call updateTransactionGasEstimates when gasFeeEstimates is undefined', async () => {
        const transactionId = '123';
        const { controller } = setupController({
          options: {
            state: {
              transactions: [
                {
                  id: transactionId,
                  chainId: '0x1',
                  networkClientId: NETWORK_CLIENT_ID_MOCK,
                  time: 123456789,
                  status: TransactionStatus.unapproved as const,
                  gasFeeEstimates: undefined,
                  txParams: {
                    from: ACCOUNT_MOCK,
                    to: ACCOUNT_2_MOCK,
                  },
                },
              ],
            },
          },
          updateToInitialState: true,
        });

        controller.updateTransactionGasFees(transactionId, {
          userFeeLevel: GasFeeEstimateLevel.Medium,
        });

        expect(updateTransactionGasEstimatesMock).not.toHaveBeenCalled();
      });

      it('calls updateTransactionGasEstimates with correct parameters when gasFeeEstimates exists', async () => {
        const transactionId = '123';
        const gasFeeEstimates = {
          type: GasFeeEstimateType.FeeMarket,
          low: { maxFeePerGas: '0x1', maxPriorityFeePerGas: '0x2' },
          medium: { maxFeePerGas: '0x3', maxPriorityFeePerGas: '0x4' },
          high: { maxFeePerGas: '0x5', maxPriorityFeePerGas: '0x6' },
        } as GasFeeEstimates;

        const { controller } = setupController({
          options: {
            isAutomaticGasFeeUpdateEnabled: () => true,
            state: {
              transactions: [
                {
                  id: transactionId,
                  chainId: '0x1',
                  networkClientId: NETWORK_CLIENT_ID_MOCK,
                  time: 123456789,
                  status: TransactionStatus.unapproved as const,
                  gasFeeEstimates,
                  txParams: {
                    from: ACCOUNT_MOCK,
                    to: ACCOUNT_2_MOCK,
                  },
                },
              ],
            },
          },
          updateToInitialState: true,
        });

        controller.updateTransactionGasFees(transactionId, {
          userFeeLevel: GasFeeEstimateLevel.Medium,
        });

        expect(updateTransactionGasEstimatesMock).toHaveBeenCalledWith({
          txMeta: expect.objectContaining({
            id: transactionId,
            gasFeeEstimates,
          }),
          userFeeLevel: GasFeeEstimateLevel.Medium,
        });
      });

      it('preserves existing gas values when gasFeeEstimates type is unknown', async () => {
        const transactionId = '123';
        const unknownGasFeeEstimates = {
          type: 'unknown' as unknown as GasFeeEstimateType,
          low: '0x123',
          medium: '0x1234',
          high: '0x12345',
        } as GasFeeEstimates;

        const existingGasPrice = '0x777777';

        const { controller } = setupController({
          options: {
            isAutomaticGasFeeUpdateEnabled: () => true,
            state: {
              transactions: [
                {
                  id: transactionId,
                  chainId: '0x1',
                  networkClientId: NETWORK_CLIENT_ID_MOCK,
                  time: 123456789,
                  status: TransactionStatus.unapproved as const,
                  gasFeeEstimates: unknownGasFeeEstimates,
                  txParams: {
                    from: ACCOUNT_MOCK,
                    to: ACCOUNT_2_MOCK,
                    gasPrice: existingGasPrice,
                  },
                },
              ],
            },
          },
          updateToInitialState: true,
        });

        updateTransactionGasEstimatesMock.mockImplementation(({ txMeta }) => {
          expect(txMeta.txParams.gasPrice).toBe(existingGasPrice);
        });

        controller.updateTransactionGasFees(transactionId, {
          userFeeLevel: GasFeeEstimateLevel.Medium,
        });

        expect(updateTransactionGasEstimatesMock).toHaveBeenCalled();

        const updatedTransaction = controller.state.transactions.find(
          ({ id }) => id === transactionId,
        );

        // Gas price should remain unchanged
        expect(updatedTransaction?.txParams.gasPrice).toBe(existingGasPrice);
      });

      it('preserves existing EIP-1559 gas values when gasFeeEstimates is undefined', async () => {
        const transactionId = '123';
        const existingMaxFeePerGas = '0x999999';
        const existingMaxPriorityFeePerGas = '0x888888';

        const { controller } = setupController({
          options: {
            state: {
              transactions: [
                {
                  id: transactionId,
                  chainId: '0x1',
                  networkClientId: NETWORK_CLIENT_ID_MOCK,
                  time: 123456789,
                  status: TransactionStatus.unapproved as const,
                  gasFeeEstimates: undefined,
                  txParams: {
                    type: TransactionEnvelopeType.feeMarket,
                    from: ACCOUNT_MOCK,
                    to: ACCOUNT_2_MOCK,
                    maxFeePerGas: existingMaxFeePerGas,
                    maxPriorityFeePerGas: existingMaxPriorityFeePerGas,
                  },
                },
              ],
            },
          },
          updateToInitialState: true,
        });

        controller.updateTransactionGasFees(transactionId, {
          userFeeLevel: GasFeeEstimateLevel.Medium,
        });

        expect(updateTransactionGasEstimatesMock).not.toHaveBeenCalled();

        const updatedTransaction = controller.state.transactions.find(
          ({ id }) => id === transactionId,
        );

        // Values should remain unchanged
        expect(updatedTransaction?.txParams.maxFeePerGas).toBe(
          existingMaxFeePerGas,
        );
        expect(updatedTransaction?.txParams.maxPriorityFeePerGas).toBe(
          existingMaxPriorityFeePerGas,
        );
      });

      it('does not update transaction gas estimates when userFeeLevel is custom', () => {
        const transactionId = '1';

        const { controller } = setupController({
          options: {
            isAutomaticGasFeeUpdateEnabled: () => true,
            state: {
              transactions: [
                {
                  id: transactionId,
                  chainId: '0x1',
                  networkClientId: NETWORK_CLIENT_ID_MOCK,
                  time: 123456789,
                  status: TransactionStatus.unapproved as const,
                  gasFeeEstimates: {
                    type: GasFeeEstimateType.Legacy,
                    low: '0x1',
                    medium: '0x2',
                    high: '0x3',
                  },
                  txParams: {
                    type: TransactionEnvelopeType.legacy,
                    from: ACCOUNT_MOCK,
                    to: ACCOUNT_2_MOCK,
                    gasPrice: '0x1234',
                  },
                },
              ],
            },
          },
          updateToInitialState: true,
        });

        // Update with custom userFeeLevel and new gasPrice
        controller.updateTransactionGasFees(transactionId, {
          userFeeLevel: 'custom',
          gasPrice: '0x5678',
        });

        const updatedTransaction = controller.state.transactions.find(
          ({ id }) => id === transactionId,
        );
        expect(updatedTransaction?.txParams.gasPrice).toBe('0x5678');
        expect(updatedTransaction?.userFeeLevel).toBe('custom');
      });

      it('does not update transaction gas estimates when isAutomaticGasFeeUpdateEnabled returns false', () => {
        const transactionId = '1';

        const { controller } = setupController({
          options: {
            isAutomaticGasFeeUpdateEnabled: () => false,
            state: {
              transactions: [
                {
                  id: transactionId,
                  chainId: '0x1',
                  networkClientId: NETWORK_CLIENT_ID_MOCK,
                  time: 123456789,
                  status: TransactionStatus.unapproved as const,
                  gasFeeEstimates: {
                    type: GasFeeEstimateType.Legacy,
                    low: '0x1',
                    medium: '0x2',
                    high: '0x3',
                  },
                  txParams: {
                    type: TransactionEnvelopeType.legacy,
                    from: ACCOUNT_MOCK,
                    to: ACCOUNT_2_MOCK,
                    gasPrice: '0x1234',
                  },
                },
              ],
            },
          },
          updateToInitialState: true,
        });

        controller.updateTransactionGasFees(transactionId, {
          userFeeLevel: GasFeeEstimateLevel.Medium,
          gasPrice: '0x5678',
        });

        expect(updateTransactionGasEstimatesMock).not.toHaveBeenCalled();

        const updatedTransaction = controller.state.transactions.find(
          ({ id }) => id === transactionId,
        );
        expect(updatedTransaction?.txParams.gasPrice).toBe('0x5678');
        expect(updatedTransaction?.userFeeLevel).toBe(
          GasFeeEstimateLevel.Medium,
        );
      });
    });
  });

  describe('updatePreviousGasParams', () => {
    it('throws if transaction does not exist', async () => {
      const { controller } = setupController();
      expect(() =>
        controller.updatePreviousGasParams('123', {
          maxFeePerGas: '0x1',
        }),
      ).toThrow('Cannot update transaction as no transaction metadata found');
    });

    it('throws if transaction not unapproved status', async () => {
      const transactionId = '123';
      const fnName = 'updatePreviousGasParams';
      const status = TransactionStatus.failed;
      const { controller } = setupController({
        options: {
          state: {
            transactions: [
              // TODO: Replace `any` with type
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              { id: transactionId, status } as any,
            ],
          },
        },
        updateToInitialState: true,
      });
      expect(() =>
        controller.updatePreviousGasParams(transactionId, {
          maxFeePerGas: '0x1',
        }),
      )
        .toThrow(`TransactionsController: Can only call ${fnName} on an unapproved or submitted transaction.
      Current tx status: ${status}`);
    });

    it('updates previous gas values', async () => {
      const transactionId = '123';
      const { controller } = setupController({
        options: {
          state: {
            transactions: [
              {
                id: transactionId,
                status: TransactionStatus.unapproved,
                txParams: {
                  from: ACCOUNT_MOCK,
                  to: ACCOUNT_2_MOCK,
                },
                // TODO: Replace `any` with type
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
              } as any,
            ],
          },
        },
        updateToInitialState: true,
      });

      const gasLimit = '0xgasLimit';
      const maxFeePerGas = '0xmaxFeePerGas';
      const maxPriorityFeePerGas = '0xmaxPriorityFeePerGas';

      controller.updatePreviousGasParams(transactionId, {
        gasLimit,
        maxFeePerGas,
        maxPriorityFeePerGas,
      });

      const transaction = controller.state.transactions[0];

      expect(transaction?.previousGas?.gasLimit).toBe(gasLimit);
      expect(transaction?.previousGas?.maxFeePerGas).toBe(maxFeePerGas);
      expect(transaction?.previousGas?.maxPriorityFeePerGas).toBe(
        maxPriorityFeePerGas,
      );
    });
  });

  describe('on pending transactions tracker event', () => {
    /**
     * Simulate an event from the pending transaction tracker.
     *
     * @param eventName - The name of the event to fire.
     * @param args - The arguments to pass to the event handler.
     */
    function firePendingTransactionTrackerEvent(
      eventName: string,
      // TODO: Replace `any` with type
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ...args: any
    ): void {
      (
        (pendingTransactionTrackerMock.hub.on as Mock).mock.calls.find(
          (call) => call[0] === eventName,
        ) as [string, (...handlerArgs: unknown[]) => void]
      )[1](...args);
    }

    describe('on transaction-confirmed event', () => {
      it('bubbles event', async () => {
        const listener = vi.fn();
        const statusUpdateListener = vi.fn();
        const { messenger } = setupController();

        messenger.subscribe(
          'TransactionController:transactionConfirmed',
          listener,
        );
        messenger.subscribe(
          'TransactionController:transactionStatusUpdated',
          statusUpdateListener,
        );

        firePendingTransactionTrackerEvent(
          'transaction-confirmed',
          TRANSACTION_META_MOCK,
        );

        expect(listener).toHaveBeenCalledTimes(1);
        expect(listener).toHaveBeenCalledWith(TRANSACTION_META_MOCK);

        expect(statusUpdateListener).toHaveBeenCalledTimes(1);
        expect(statusUpdateListener).toHaveBeenCalledWith({
          transactionMeta: TRANSACTION_META_MOCK,
        });
      });

      it('marks duplicate nonce transactions as dropped', async () => {
        const confirmed = {
          ...TRANSACTION_META_MOCK,
          id: 'testId1',
          chainId: MOCK_NETWORK.chainId,
          hash: '0x3',
          status: TransactionStatus.confirmed,
          txParams: { ...TRANSACTION_META_MOCK.txParams, nonce: '0x1' },
        };

        const duplicate_1 = {
          ...confirmed,
          id: 'testId2',
          status: TransactionStatus.submitted,
        };

        const duplicate_2 = {
          ...duplicate_1,
          id: 'testId3',
          status: TransactionStatus.approved,
        };

        const duplicate_3 = {
          ...duplicate_1,
          id: 'testId4',
          status: TransactionStatus.failed,
        };

        const wrongChain = {
          ...duplicate_1,
          id: 'testId5',
          chainId: '0x2',
          txParams: { ...duplicate_1.txParams },
        };

        const wrongNonce = {
          ...duplicate_1,
          id: 'testId6',
          txParams: { ...duplicate_1.txParams, nonce: '0x2' },
        };

        const wrongFrom = {
          ...duplicate_1,
          id: 'testId7',
          txParams: { ...duplicate_1.txParams, from: '0x2' },
        };

        const wrongType = {
          ...duplicate_1,
          id: 'testId8',
          status: TransactionStatus.confirmed,
          type: TransactionType.incoming,
        };

        const isTransferTransaction = {
          ...duplicate_1,
          id: 'testId9',
          isTransfer: true,
        };

        const { controller } = setupController({
          options: {
            state: {
              transactions: [
                confirmed,
                wrongChain,
                wrongNonce,
                wrongFrom,
                wrongType,
                isTransferTransaction,
                duplicate_1,
                duplicate_2,
                duplicate_3,
              ] as TransactionMeta[],
            },
          },
          updateToInitialState: true,
        });

        firePendingTransactionTrackerEvent('transaction-confirmed', confirmed);

        expect(
          controller.state.transactions.map((tx) => tx.status),
        ).toStrictEqual([
          TransactionStatus.confirmed,
          TransactionStatus.submitted,
          TransactionStatus.submitted,
          TransactionStatus.submitted,
          TransactionStatus.confirmed,
          TransactionStatus.submitted,
          TransactionStatus.dropped,
          TransactionStatus.dropped,
          TransactionStatus.failed,
        ]);

        expect(
          controller.state.transactions.map((tx) => tx.replacedBy),
        ).toStrictEqual([
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          confirmed.hash,
          confirmed.hash,
          confirmed.hash,
        ]);

        expect(
          controller.state.transactions.map((tx) => tx.replacedById),
        ).toStrictEqual([
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          confirmed.id,
          confirmed.id,
          confirmed.id,
        ]);
      });
    });

    it('sets status to dropped on transaction-dropped event', async () => {
      const { controller } = setupController({
        options: {
          state: {
            transactions: [{ ...TRANSACTION_META_MOCK }],
          },
        },
      });

      firePendingTransactionTrackerEvent(
        'transaction-dropped',
        TRANSACTION_META_MOCK,
      );

      expect(controller.state.transactions).toStrictEqual([
        { ...TRANSACTION_META_MOCK, status: TransactionStatus.dropped },
      ]);
    });

    it('sets status to failed on transaction-failed event', async () => {
      const statusUpdatedEventListener = vi.fn();
      const { controller, messenger } = setupController({
        options: {
          state: {
            transactions: [{ ...TRANSACTION_META_MOCK }],
          },
        },
      });
      messenger.subscribe(
        'TransactionController:transactionStatusUpdated',
        statusUpdatedEventListener,
      );

      const errorMock = new Error('TestError');
      const expectedTransactionError: TransactionError = {
        message: errorMock.message,
        name: errorMock.name,
        stack: errorMock.stack,
        code: undefined,
        rpc: undefined,
      };

      firePendingTransactionTrackerEvent(
        'transaction-failed',
        TRANSACTION_META_MOCK,
        errorMock,
      );

      const failedTx = {
        ...TRANSACTION_META_MOCK,
        status: TransactionStatus.failed,
        error: expectedTransactionError,
      };

      expect(controller.state.transactions[0]).toStrictEqual(failedTx);

      expect(statusUpdatedEventListener).toHaveBeenCalledTimes(1);
      expect(statusUpdatedEventListener).toHaveBeenCalledWith({
        transactionMeta: failedTx,
      });
    });

    it('updates transaction on transaction-updated event', async () => {
      const { controller } = setupController({
        options: {
          state: {
            transactions: [TRANSACTION_META_MOCK],
          },
        },
      });

      firePendingTransactionTrackerEvent(
        'transaction-updated',
        { ...TRANSACTION_META_MOCK, retryCount: 123 },
        'TestNote',
      );

      expect(controller.state.transactions).toStrictEqual([
        {
          ...TRANSACTION_META_MOCK,
          retryCount: 123,
        },
      ]);
    });
  });

  describe('approveTransactionsWithSameNonce', () => {
    it('throws error if no sign method', async () => {
      const { controller, rootMessenger } = setupController();

      rootMessenger.unregisterActionHandler(
        'KeyringController:signTransaction',
      );

      const mockTransactionParam2 = {
        from: ACCOUNT_MOCK,
        nonce: '0x1',
        gas: '0x222',
        to: ACCOUNT_2_MOCK,
        value: '0x1',
        chainId: MOCK_NETWORK.chainId,
      };

      await expect(
        controller.approveTransactionsWithSameNonce([mockTransactionParam2]),
      ).rejects.toThrow(
        'A handler for KeyringController:signTransaction has not been registered',
      );
    });

    it('returns empty string if no transactions are provided', async () => {
      const { controller } = setupController();
      const result = await controller.approveTransactionsWithSameNonce([]);
      expect(result).toBe('');
    });

    it('return empty string if transaction is already being signed', async () => {
      const { controller, rootMessenger } = setupController();

      // We never resolve this promise, so the transaction is always in the process of being signed
      rootMessenger.unregisterActionHandler(
        'KeyringController:signTransaction',
      );
      rootMessenger.registerActionHandler(
        'KeyringController:signTransaction',
        async () =>
          new Promise(() => {
            /* noop */
          }),
      );
      const mockTransactionParam = {
        from: ACCOUNT_MOCK,
        nonce: '0x1',
        gas: '0x5208',
        to: ACCOUNT_2_MOCK,
        value: '0x0',
        chainId: MOCK_NETWORK.chainId,
      };

      // Send the transaction to put it in the process of being signed
      // eslint-disable-next-line @typescript-eslint/no-floating-promises
      controller.approveTransactionsWithSameNonce([mockTransactionParam]);

      // Now send it one more time to test that it doesn't get signed again
      const result = await controller.approveTransactionsWithSameNonce([
        mockTransactionParam,
      ]);

      expect(result).toBe('');
    });

    it('signs transactions and return raw transactions', async () => {
      signMock.mockImplementation(async (transaction) =>
        Promise.resolve(transaction.toJSON()),
      );

      const { controller } = setupController();

      const mockTransactionParam = {
        from: ACCOUNT_MOCK,
        nonce: '0x1',
        gas: '0x111',
        to: ACCOUNT_2_MOCK,
        value: '0x0',
        chainId: MOCK_NETWORK.chainId,
      };
      const mockTransactionParam2 = {
        from: ACCOUNT_MOCK,
        nonce: '0x1',
        gas: '0x222',
        to: ACCOUNT_2_MOCK,
        value: '0x1',
        chainId: MOCK_NETWORK.chainId,
      };

      const result = await controller.approveTransactionsWithSameNonce([
        mockTransactionParam,
        mockTransactionParam2,
      ]);

      expect(result).toHaveLength(2);
      expect(result).toStrictEqual([expect.any(String), expect.any(String)]);
    });

    it('throws if error while signing transaction', async () => {
      const mockSignError = 'Error while signing transaction';

      signMock.mockImplementation(async () =>
        Promise.reject(new Error(mockSignError)),
      );

      const { controller } = setupController();
      const mockTransactionParam = {
        from: ACCOUNT_MOCK,
        nonce: '0x1',
        gas: '0x111',
        to: ACCOUNT_2_MOCK,
        value: '0x0',
        chainId: MOCK_NETWORK.chainId,
      };
      const mockTransactionParam2 = {
        from: ACCOUNT_MOCK,
        nonce: '0x1',
        gas: '0x222',
        to: ACCOUNT_2_MOCK,
        value: '0x1',
        chainId: MOCK_NETWORK.chainId,
      };

      await expect(
        controller.approveTransactionsWithSameNonce([
          mockTransactionParam,
          mockTransactionParam2,
        ]),
      ).rejects.toThrow(mockSignError);
    });

    it('does not create nonce lock if hasNonce set', async () => {
      const { controller } = setupController();

      const mockTransactionParam = {
        from: ACCOUNT_MOCK,
        nonce: '0x1',
        gas: '0x111',
        to: ACCOUNT_2_MOCK,
        value: '0x0',
        chainId: MOCK_NETWORK.chainId,
      };

      const mockTransactionParam2 = {
        from: ACCOUNT_MOCK,
        nonce: '0x1',
        gas: '0x222',
        to: ACCOUNT_2_MOCK,
        value: '0x1',
        chainId: MOCK_NETWORK.chainId,
      };

      await controller.approveTransactionsWithSameNonce(
        [mockTransactionParam, mockTransactionParam2],
        { hasNonce: true },
      );

      expect(getNonceLockSpy).not.toHaveBeenCalled();
    });

    it('uses the nonceTracker for the networkClientId matching the chainId', async () => {
      const { controller, rootMessenger } = setupController();
      rootMessenger.unregisterActionHandler(
        'NetworkController:findNetworkClientIdByChainId',
      );
      rootMessenger.registerActionHandler(
        'NetworkController:findNetworkClientIdByChainId',
        () => 'sepolia',
      );

      const mockTransactionParam = {
        from: ACCOUNT_MOCK,
        nonce: '0x1',
        gas: '0x111',
        to: ACCOUNT_2_MOCK,
        value: '0x0',
        chainId: MOCK_NETWORK.chainId,
      };

      const mockTransactionParam2 = {
        from: ACCOUNT_MOCK,
        nonce: '0x1',
        gas: '0x222',
        to: ACCOUNT_2_MOCK,
        value: '0x1',
        chainId: MOCK_NETWORK.chainId,
      };

      await controller.approveTransactionsWithSameNonce([
        mockTransactionParam,
        mockTransactionParam2,
      ]);

      expect(getNonceLockSpy).toHaveBeenCalledWith(ACCOUNT_MOCK, 'sepolia');
    });
  });

  describe('with hooks', () => {
    const paramsMock: TransactionParams = {
      from: ACCOUNT_MOCK,
      to: ACCOUNT_MOCK,
    };

    it('gets transaction hash from publish hook and does not submit to provider', async () => {
      const { controller } = setupController({
        options: {
          hooks: {
            publish: async () => ({
              transactionHash: '0x123',
            }),
          },
        },
        messengerOptions: {
          addTransactionApprovalRequest: {
            state: 'approved',
          },
        },
      });
      const { result } = await controller.addTransaction(paramsMock, {
        networkClientId: NETWORK_CLIENT_ID_MOCK,
      });

      await result;

      expect(controller.state.transactions[0].hash).toBe('0x123');
      const sendRawTransactionCalls = rpcRequestMock.mock.calls.filter(
        ([request]) => request.method === 'eth_sendRawTransaction',
      );
      expect(sendRawTransactionCalls).toHaveLength(0);
    });

    it('submits to provider if publish hook returns no transaction hash', async () => {
      rpcRequestMock.mockImplementation(async ({ method }) => {
        if (method === 'eth_sendRawTransaction') {
          return 'some-transaction-hash';
        }

        if (method === 'eth_getBalance') {
          return '0x0';
        }

        return;
      });
      const { controller } = setupController({
        options: {
          hooks: {
            // @ts-expect-error We are intentionally having this hook return no
            // transaction hash
            publish: async () => ({}),
          },
        },
        messengerOptions: {
          addTransactionApprovalRequest: {
            state: 'approved',
          },
        },
      });

      const { result } = await controller.addTransaction(paramsMock, {
        networkClientId: NETWORK_CLIENT_ID_MOCK,
      });

      await result;

      expect(controller.state.transactions[0].hash).toBe(
        'some-transaction-hash',
      );

      const sendRawTransactionCalls = rpcRequestMock.mock.calls.filter(
        ([request]) => request.method === 'eth_sendRawTransaction',
      );
      expect(sendRawTransactionCalls).toHaveLength(1);
    });

    it('submits to publish hook with final transaction meta', async () => {
      const publishHook = vi
        .fn()
        .mockResolvedValue({ transactionHash: TRANSACTION_META_MOCK.hash });

      const { controller } = setupController({
        options: {
          hooks: {
            publish: publishHook,
          },
        },
        messengerOptions: {
          addTransactionApprovalRequest: {
            state: 'approved',
          },
        },
      });

      const { result } = await controller.addTransaction(paramsMock, {
        networkClientId: NETWORK_CLIENT_ID_MOCK,
      });

      await result;

      expect(publishHook).toHaveBeenCalledTimes(1);
      expect(publishHook).toHaveBeenCalledWith(
        expect.objectContaining({
          txParams: expect.objectContaining({ nonce: toHex(NONCE_MOCK) }),
        }),
        expect.any(String),
      );
    });

    it('supports publish hook override per call', async () => {
      const publishHookController = vi.fn();

      const publishHookCall = vi.fn().mockResolvedValueOnce({
        transactionHash: TRANSACTION_HASH_MOCK,
      });

      const { controller } = setupController({
        options: {
          hooks: {
            publish: publishHookController,
          },
        },
        messengerOptions: {
          addTransactionApprovalRequest: {
            state: 'approved',
          },
        },
      });

      const { result } = await controller.addTransaction(paramsMock, {
        networkClientId: NETWORK_CLIENT_ID_MOCK,
        publishHook: publishHookCall,
      });

      await result;

      expect(controller.state.transactions[0].hash).toBe(TRANSACTION_HASH_MOCK);

      expect(publishHookCall).toHaveBeenCalledTimes(1);
      expect(publishHookController).not.toHaveBeenCalled();
      const sendRawTransactionCalls = rpcRequestMock.mock.calls.filter(
        ([request]) => request.method === 'eth_sendRawTransaction',
      );
      expect(sendRawTransactionCalls).toHaveLength(0);
    });
  });

  describe('failTransaction', () => {
    const submittedTransactionMock = {
      ...TRANSACTION_META_MOCK,
      status: TransactionStatus.submitted as const,
    } as unknown as TransactionMeta;

    it('marks the transaction as failed with the provided error', () => {
      const { controller } = setupController({
        options: {
          state: {
            transactions: [submittedTransactionMock],
          },
        },
      });

      controller.failTransaction(
        submittedTransactionMock.id,
        new Error('Test failure'),
      );

      expect(controller.state.transactions[0].status).toBe(
        TransactionStatus.failed,
      );
      expect(controller.state.transactions[0].error?.message).toBe(
        'Test failure',
      );
    });

    it('publishes the failure lifecycle events', () => {
      const failedListener = vi.fn();
      const statusUpdatedListener = vi.fn();
      const finishedListener = vi.fn();
      const { controller, messenger } = setupController({
        options: {
          state: {
            transactions: [submittedTransactionMock],
          },
        },
      });
      messenger.subscribe(
        'TransactionController:transactionFailed',
        failedListener,
      );
      messenger.subscribe(
        'TransactionController:transactionStatusUpdated',
        statusUpdatedListener,
      );
      messenger.subscribe(
        'TransactionController:transactionFinished',
        finishedListener,
      );

      controller.failTransaction(
        submittedTransactionMock.id,
        new Error('Test failure'),
      );

      expect(failedListener).toHaveBeenCalledTimes(1);
      expect(statusUpdatedListener).toHaveBeenCalledTimes(1);
      expect(finishedListener).toHaveBeenCalledTimes(1);
    });

    it('throws if the transaction does not exist', () => {
      const { controller } = setupController();

      expect(() =>
        controller.failTransaction('missing-id', new Error('Test failure')),
      ).toThrow('No transaction found with id missing-id');
    });
  });

  describe('finalizeResumedTransaction', () => {
    const approvedTransactionMock = {
      ...TRANSACTION_META_MOCK,
      hash: undefined,
      status: TransactionStatus.approved as const,
    } as unknown as TransactionMeta;

    it('marks an approved transaction as submitted with the provided hash', () => {
      const submittedListener = vi.fn();
      const finishedListener = vi.fn();
      const { controller, messenger } = setupController({
        options: {
          isResumable: () => true,
          state: {
            transactions: [approvedTransactionMock],
          },
        },
      });
      messenger.subscribe(
        'TransactionController:transactionSubmitted',
        submittedListener,
      );
      messenger.subscribe(
        'TransactionController:transactionFinished',
        finishedListener,
      );

      controller.finalizeResumedTransaction(approvedTransactionMock.id, '0x1');

      expect(controller.state.transactions[0]).toMatchObject({
        hash: '0x1',
        status: TransactionStatus.submitted,
        submittedTime: expect.any(Number),
      });
      expect(submittedListener).toHaveBeenCalledTimes(1);
      expect(submittedListener).toHaveBeenCalledWith({
        transactionMeta: expect.objectContaining({
          hash: '0x1',
          status: TransactionStatus.submitted,
        }),
      });
      expect(finishedListener).toHaveBeenCalledTimes(1);
      expect(finishedListener).toHaveBeenCalledWith(
        expect.objectContaining({
          hash: '0x1',
          status: TransactionStatus.submitted,
        }),
      );
    });

    it('marks a signed transaction as submitted with the provided hash', () => {
      const signedTransactionMock = {
        ...TRANSACTION_META_MOCK,
        hash: undefined,
        status: TransactionStatus.signed as const,
      } as unknown as TransactionMeta;
      const { controller } = setupController({
        options: {
          isResumable: () => true,
          state: {
            transactions: [signedTransactionMock],
          },
        },
      });

      controller.finalizeResumedTransaction(signedTransactionMock.id, '0x1');

      expect(controller.state.transactions[0]).toMatchObject({
        hash: '0x1',
        status: TransactionStatus.submitted,
      });
    });

    it.each([TransactionStatus.submitted, TransactionStatus.confirmed])(
      'throws without changing state when transaction status is %s',
      (status) => {
        const transactionMock = {
          ...TRANSACTION_META_MOCK,
          hash: '0x2',
          status,
        } as unknown as TransactionMeta;
        const { controller } = setupController({
          options: {
            state: {
              transactions: [transactionMock],
            },
          },
        });

        expect(() =>
          controller.finalizeResumedTransaction(transactionMock.id, '0x1'),
        ).toThrow(
          `Cannot finalize resumed transaction ${transactionMock.id}: status is ${status}`,
        );
        expect(controller.state.transactions[0]).toStrictEqual(transactionMock);
      },
    );

    it('throws if the transaction does not exist', () => {
      const { controller } = setupController();

      expect(() =>
        controller.finalizeResumedTransaction('missing-id', '0x1'),
      ).toThrow('No transaction found with id missing-id');
      expect(controller.state.transactions).toStrictEqual([]);
    });
  });

  describe('updateSecurityAlertResponse', () => {
    it('add securityAlertResponse to transaction meta', async () => {
      const transactionMeta = TRANSACTION_META_MOCK;
      const { controller } = setupController({
        options: {
          state: {
            transactions: [transactionMeta],
          },
        },
      });

      controller.updateSecurityAlertResponse(transactionMeta.id, {
        reason: 'NA',
        result_type: 'Benign',
      });

      expect(
        controller.state.transactions[0].securityAlertResponse,
      ).toBeDefined();
    });

    it('should throw error if transactionMetaId is not defined', async () => {
      const { controller } = setupController({
        options: {
          state: {
            transactions: [TRANSACTION_META_MOCK],
          },
        },
      });

      expect(() =>
        // @ts-expect-error Intentionally passing invalid input
        controller.updateSecurityAlertResponse(undefined, {
          reason: 'NA',
          result_type: 'Benign',
        }),
      ).toThrow(
        'Cannot update security alert response as no transaction metadata found',
      );
    });

    it('should throw error if securityAlertResponse is not defined', async () => {
      const transactionMetaId = '123';
      const status = TransactionStatus.submitted;
      const { controller } = setupController({
        options: {
          state: {
            transactions: [
              {
                id: transactionMetaId,
                status,
                // TODO: Replace `any` with type
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
              } as any,
            ],
          },
        },
        updateToInitialState: true,
      });
      expect(controller.state.transactions[0]).toBeDefined();

      expect(() =>
        controller.updateSecurityAlertResponse(
          transactionMetaId,
          // TODO: Replace `any` with type
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          undefined as any,
        ),
      ).toThrow(
        'updateSecurityAlertResponse: securityAlertResponse should not be null',
      );
    });

    it('should throw error if transaction with given id does not exist', async () => {
      const transactionMetaId = '123';
      const status = TransactionStatus.submitted;
      const { controller } = setupController({
        options: {
          state: {
            transactions: [
              {
                id: transactionMetaId,
                status,
                txParams: {
                  from: ACCOUNT_MOCK,
                  to: ACCOUNT_2_MOCK,
                },
              } as unknown as TransactionMeta,
            ],
          },
        },
      });
      expect(controller.state.transactions[0]).toBeDefined();

      expect(() =>
        controller.updateSecurityAlertResponse('456', {
          reason: 'NA',
          result_type: 'Benign',
        }),
      ).toThrow(
        'Cannot update security alert response as no transaction metadata found',
      );
    });
  });

  describe('updateCustodialTransaction', () => {
    let transactionId: string;
    let statusMock: TransactionStatus;
    let baseTransaction: TransactionMeta;
    let transactionMeta: TransactionMeta;

    beforeEach(() => {
      transactionId = '1';
      statusMock = TransactionStatus.unapproved as const;
      baseTransaction = {
        id: transactionId,
        chainId: toHex(5),
        networkClientId: NETWORK_CLIENT_ID_MOCK,
        status: statusMock,
        time: 123456789,
        txParams: {
          from: ACCOUNT_MOCK,
          to: ACCOUNT_2_MOCK,
        },
      };
      transactionMeta = {
        ...baseTransaction,
      };
    });

    it.each([
      {
        newStatus: TransactionStatus.signed,
      },
      {
        newStatus: TransactionStatus.submitted,
      },
      {
        newStatus: TransactionStatus.failed,
        errorMessage: 'Error mock',
      },
    ])(
      'updates transaction status to $newStatus',
      async ({ newStatus, errorMessage }) => {
        const { controller } = setupController({
          options: {
            state: {
              transactions: [transactionMeta],
            },
          },
          updateToInitialState: true,
        });

        controller.updateCustodialTransaction({
          transactionId,
          status: newStatus,
          errorMessage,
        });

        const updatedTransaction = controller.state.transactions[0];

        expect(updatedTransaction?.status).toStrictEqual(newStatus);
      },
    );

    it.each([
      {
        newStatus: TransactionStatus.submitted,
      },
      {
        newStatus: TransactionStatus.failed,
        errorMessage: 'Error mock',
      },
    ])(
      'publishes TransactionController:transactionFinished when update transaction status to $newStatus',
      async ({ newStatus, errorMessage }) => {
        const finishedEventListener = vi.fn();
        const { controller, messenger } = setupController({
          options: {
            state: {
              transactions: [transactionMeta],
            },
          },
          updateToInitialState: true,
        });
        messenger.subscribe(
          'TransactionController:transactionFinished',
          finishedEventListener,
        );

        controller.updateCustodialTransaction({
          transactionId,
          status: newStatus,
          errorMessage,
        });

        const updatedTransaction = controller.state.transactions[0];

        expect(finishedEventListener).toHaveBeenCalledTimes(1);
        expect(finishedEventListener).toHaveBeenCalledWith(
          expect.objectContaining({
            ...transactionMeta,
            status: newStatus,
          }),
        );
        expect(updatedTransaction.status).toStrictEqual(newStatus);
      },
    );

    it('updates transaction hash', async () => {
      const newHash = '0x1234';
      const { controller } = setupController({
        options: {
          state: {
            transactions: [transactionMeta],
          },
        },
        updateToInitialState: true,
      });

      controller.updateCustodialTransaction({
        transactionId,
        hash: newHash,
      });

      const updatedTransaction = controller.state.transactions[0];

      expect(updatedTransaction.hash).toStrictEqual(newHash);
    });

    it('updates gasLimit', async () => {
      const newGasLimit = '0x1234';
      const { controller } = setupController({
        options: {
          state: { transactions: [transactionMeta] },
        },
        updateToInitialState: true,
      });

      controller.updateCustodialTransaction({
        transactionId,
        gasLimit: newGasLimit,
      });

      const updatedTransaction = controller.state.transactions[0];

      expect(updatedTransaction.txParams.gasLimit).toStrictEqual(newGasLimit);
    });

    it('updates gasPrice', async () => {
      const newGasPrice = '0x1234';
      const { controller } = setupController({
        options: {
          state: { transactions: [transactionMeta] },
        },
        updateToInitialState: true,
      });

      controller.updateCustodialTransaction({
        transactionId,
        gasPrice: newGasPrice,
      });

      const updatedTransaction = controller.state.transactions[0];

      expect(updatedTransaction.txParams.gasPrice).toStrictEqual(newGasPrice);
    });

    it('updates maxFeePerGas', async () => {
      const newMaxFeePerGas = '0x1234';
      const { controller } = setupController({
        options: {
          state: { transactions: [transactionMeta] },
        },
        updateToInitialState: true,
      });

      controller.updateCustodialTransaction({
        transactionId,
        maxFeePerGas: newMaxFeePerGas,
      });

      const updatedTransaction = controller.state.transactions[0];

      expect(updatedTransaction.txParams.maxFeePerGas).toStrictEqual(
        newMaxFeePerGas,
      );
    });

    it('updates maxPriorityFeePerGas', async () => {
      const newMaxPriorityFeePerGas = '0x1234';
      const { controller } = setupController({
        options: {
          state: { transactions: [transactionMeta] },
        },
        updateToInitialState: true,
      });

      controller.updateCustodialTransaction({
        transactionId,
        maxPriorityFeePerGas: newMaxPriorityFeePerGas,
      });

      const updatedTransaction = controller.state.transactions[0];

      expect(updatedTransaction.txParams.maxPriorityFeePerGas).toStrictEqual(
        newMaxPriorityFeePerGas,
      );
    });

    it('updates nonce', async () => {
      const newNonce = '0x1234';
      const { controller } = setupController({
        options: {
          state: { transactions: [transactionMeta] },
        },
        updateToInitialState: true,
      });

      controller.updateCustodialTransaction({
        transactionId,
        nonce: newNonce,
      });

      const updatedTransaction = controller.state.transactions[0];

      expect(updatedTransaction.txParams.nonce).toStrictEqual(newNonce);
    });

    it('updates type from legacy to feeMarket', async () => {
      const newType = TransactionEnvelopeType.feeMarket;
      const { controller } = setupController({
        options: { state: { transactions: [transactionMeta] } },
        updateToInitialState: true,
      });

      controller.updateCustodialTransaction({
        transactionId,
        type: newType,
      });

      const updatedTransaction = controller.state.transactions[0];

      expect(updatedTransaction.txParams.type).toStrictEqual(newType);
    });

    it('updates type from feeMarket to legacy', async () => {
      const newType = TransactionEnvelopeType.legacy;
      const { controller } = setupController({
        options: {
          state: {
            transactions: [
              {
                ...transactionMeta,
                txParams: {
                  ...transactionMeta.txParams,
                  maxFeePerGas: '0x1234',
                  maxPriorityFeePerGas: '0x1234',
                },
              },
            ],
          },
        },
        updateToInitialState: true,
      });

      controller.updateCustodialTransaction({
        transactionId,
        type: newType,
      });

      const updatedTransaction = controller.state.transactions[0];

      expect(updatedTransaction.txParams.maxFeePerGas).toBeUndefined();
      expect(updatedTransaction.txParams.maxPriorityFeePerGas).toBeUndefined();
    });

    it('throws if custodial transaction does not exists', async () => {
      const nonExistentId = 'nonExistentId';
      const newStatus = TransactionStatus.approved as const;
      const { controller } = setupController();

      expect(() =>
        controller.updateCustodialTransaction({
          transactionId: nonExistentId,
          status: newStatus,
        }),
      ).toThrow(
        'Cannot update custodial transaction as no transaction metadata found',
      );
    });

    it('throws if status is invalid', async () => {
      const newStatus = TransactionStatus.approved as const;
      const { controller } = setupController({
        options: {
          state: {
            transactions: [transactionMeta],
          },
        },
        updateToInitialState: true,
      });

      expect(() =>
        controller.updateCustodialTransaction({
          transactionId: transactionMeta.id,
          status: newStatus,
        }),
      ).toThrow(
        `Cannot update custodial transaction with status: ${newStatus}`,
      );
    });

    it('no property was updated', async () => {
      const { controller } = setupController({
        options: {
          state: {
            transactions: [transactionMeta],
          },
        },
        updateToInitialState: true,
      });

      controller.updateCustodialTransaction({
        transactionId,
        ...{},
      });

      const updatedTransaction = controller.state.transactions[0];

      expect(updatedTransaction.status).toStrictEqual(transactionMeta.status);
      expect(updatedTransaction.hash).toStrictEqual(transactionMeta.hash);
    });

    it.each([
      {
        paramName: 'hash',
        newValue: '0x1234',
        expectedPath: 'hash',
      },
      {
        paramName: 'gasLimit',
        newValue: '0x1234',
        expectedPath: 'txParams.gasLimit',
      },
      {
        paramName: 'gasPrice',
        newValue: '0x1234',
        expectedPath: 'txParams.gasPrice',
      },
      {
        paramName: 'maxFeePerGas',
        newValue: '0x1234',
        expectedPath: 'txParams.maxFeePerGas',
      },
      {
        paramName: 'maxPriorityFeePerGas',
        newValue: '0x1234',
        expectedPath: 'txParams.maxPriorityFeePerGas',
      },
      {
        paramName: 'nonce',
        newValue: '0x1234',
        expectedPath: 'txParams.nonce',
      },
    ])('updates $paramName', async ({ paramName, newValue, expectedPath }) => {
      const { controller } = setupController({
        options: {
          state: { transactions: [transactionMeta] },
        },
        updateToInitialState: true,
      });

      controller.updateCustodialTransaction({
        transactionId,
        [paramName]: newValue,
      });

      const updatedTransaction = controller.state.transactions[0];
      const pathParts = expectedPath.split('.');
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let actualValue: any = updatedTransaction;

      for (const key of pathParts) {
        // Type assertion needed since we're accessing dynamic properties
        actualValue = actualValue[key as keyof typeof actualValue];
      }

      expect(actualValue).toStrictEqual(newValue);
    });

    describe('type updates', () => {
      it('updates from legacy to feeMarket', async () => {
        const newType = TransactionEnvelopeType.feeMarket;
        const { controller } = setupController({
          options: { state: { transactions: [transactionMeta] } },
          updateToInitialState: true,
        });

        controller.updateCustodialTransaction({
          transactionId,
          type: newType,
        });

        const updatedTransaction = controller.state.transactions[0];
        expect(updatedTransaction.txParams.type).toStrictEqual(newType);
      });

      it('updates from feeMarket to legacy', async () => {
        const newType = TransactionEnvelopeType.legacy;
        const { controller } = setupController({
          options: {
            state: {
              transactions: [
                {
                  ...transactionMeta,
                  txParams: {
                    ...transactionMeta.txParams,
                    maxFeePerGas: '0x1234',
                    maxPriorityFeePerGas: '0x1234',
                  },
                },
              ],
            },
          },
          updateToInitialState: true,
        });

        controller.updateCustodialTransaction({
          transactionId,
          type: newType,
        });

        const updatedTransaction = controller.state.transactions[0];
        expect(updatedTransaction.txParams.maxFeePerGas).toBeUndefined();
        expect(
          updatedTransaction.txParams.maxPriorityFeePerGas,
        ).toBeUndefined();
      });
    });
  });

  describe('getTransactions', () => {
    it('returns transactions matching values in search criteria', () => {
      const transactions: TransactionMeta[] = [
        {
          chainId: '0x1',
          id: 'testId1',
          networkClientId: NETWORK_CLIENT_ID_MOCK,
          status: TransactionStatus.confirmed,
          time: 1,
          txParams: { from: '0x1' },
        },
        {
          chainId: '0x1',
          id: 'testId2',
          networkClientId: NETWORK_CLIENT_ID_MOCK,
          status: TransactionStatus.unapproved,
          time: 2,
          txParams: { from: '0x2' },
        },
        {
          chainId: '0x1',
          id: 'testId3',
          networkClientId: NETWORK_CLIENT_ID_MOCK,
          status: TransactionStatus.submitted,
          time: 1,
          txParams: { from: '0x3' },
        },
      ];

      const { controller } = setupController({
        options: {
          state: { transactions },
        },
        updateToInitialState: true,
      });

      expect(
        controller.getTransactions({
          searchCriteria: { time: 1 },
        }),
      ).toStrictEqual([transactions[0], transactions[2]]);
    });

    it('returns transactions matching param values in search criteria', () => {
      const transactions: TransactionMeta[] = [
        {
          chainId: '0x1',
          id: 'testId1',
          networkClientId: NETWORK_CLIENT_ID_MOCK,
          status: TransactionStatus.confirmed,
          time: 1,
          txParams: { from: '0x1' },
        },
        {
          chainId: '0x1',
          id: 'testId2',
          networkClientId: NETWORK_CLIENT_ID_MOCK,
          status: TransactionStatus.unapproved,
          time: 2,
          txParams: { from: '0x2' },
        },
        {
          chainId: '0x1',
          id: 'testId3',
          networkClientId: NETWORK_CLIENT_ID_MOCK,
          status: TransactionStatus.submitted,
          time: 3,
          txParams: { from: '0x1' },
        },
      ];

      const { controller } = setupController({
        options: {
          state: { transactions },
        },
        updateToInitialState: true,
      });

      expect(
        controller.getTransactions({
          searchCriteria: { from: '0x1' },
        }),
      ).toStrictEqual([transactions[0], transactions[2]]);
    });

    it('returns transactions matching multiple values in search criteria', () => {
      const transactions: TransactionMeta[] = [
        {
          chainId: '0x1',
          id: 'testId1',
          networkClientId: NETWORK_CLIENT_ID_MOCK,
          status: TransactionStatus.confirmed,
          time: 1,
          txParams: { from: '0x1' },
        },
        {
          chainId: '0x1',
          id: 'testId2',
          networkClientId: NETWORK_CLIENT_ID_MOCK,
          status: TransactionStatus.unapproved,
          time: 2,
          txParams: { from: '0x2' },
        },
        {
          chainId: '0x1',
          id: 'testId3',
          networkClientId: NETWORK_CLIENT_ID_MOCK,
          status: TransactionStatus.submitted,
          time: 1,
          txParams: { from: '0x1' },
        },
      ];

      const { controller } = setupController({
        options: {
          state: { transactions },
        },
        updateToInitialState: true,
      });

      expect(
        controller.getTransactions({
          searchCriteria: { from: '0x1', time: 1 },
        }),
      ).toStrictEqual([transactions[0], transactions[2]]);
    });

    it('returns transactions matching function in search criteria', () => {
      const transactions: TransactionMeta[] = [
        {
          chainId: '0x1',
          id: 'testId1',
          networkClientId: NETWORK_CLIENT_ID_MOCK,
          status: TransactionStatus.confirmed,
          time: 1,
          txParams: { from: '0x1' },
        },
        {
          chainId: '0x1',
          id: 'testId2',
          networkClientId: NETWORK_CLIENT_ID_MOCK,
          status: TransactionStatus.unapproved,
          time: 2,
          txParams: { from: '0x2' },
        },
        {
          chainId: '0x1',
          id: 'testId3',
          networkClientId: NETWORK_CLIENT_ID_MOCK,
          status: TransactionStatus.submitted,
          time: 1,
          txParams: { from: '0x3' },
        },
      ];

      const { controller } = setupController({
        options: {
          state: { transactions },
        },
        updateToInitialState: true,
      });

      expect(
        controller.getTransactions({
          // TODO: Replace `any` with type
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          searchCriteria: { time: (value: any) => value === 1 },
        }),
      ).toStrictEqual([transactions[0], transactions[2]]);
    });

    it('returns transactions matching specified chain', () => {
      const transactions: TransactionMeta[] = [
        {
          chainId: MOCK_NETWORK.chainId,
          id: 'testId1',
          networkClientId: NETWORK_CLIENT_ID_MOCK,
          status: TransactionStatus.confirmed,
          time: 1,
          txParams: { from: '0x1' },
        },
        {
          chainId: '0x2',
          id: 'testId2',
          networkClientId: NETWORK_CLIENT_ID_MOCK,
          status: TransactionStatus.unapproved,
          time: 2,
          txParams: { from: '0x2' },
        },
        {
          chainId: MOCK_NETWORK.chainId,
          id: 'testId3',
          networkClientId: NETWORK_CLIENT_ID_MOCK,
          status: TransactionStatus.submitted,
          time: 1,
          txParams: { from: '0x3' },
        },
      ];

      const { controller } = setupController({
        options: {
          state: { transactions },
        },
        updateToInitialState: true,
      });

      expect(
        controller.getTransactions({
          searchCriteria: { chainId: MOCK_NETWORK.chainId },
        }),
      ).toStrictEqual([transactions[0], transactions[2]]);
    });

    it('returns transactions from specified list', () => {
      const { controller } = setupController();

      const transactions: TransactionMeta[] = [
        {
          chainId: '0x1',
          id: 'testId1',
          networkClientId: NETWORK_CLIENT_ID_MOCK,
          status: TransactionStatus.confirmed,
          time: 1,
          txParams: { from: '0x1' },
        },
        {
          chainId: '0x1',
          id: 'testId2',
          networkClientId: NETWORK_CLIENT_ID_MOCK,
          status: TransactionStatus.unapproved,
          time: 2,
          txParams: { from: '0x2' },
        },
        {
          chainId: '0x1',
          id: 'testId3',
          networkClientId: NETWORK_CLIENT_ID_MOCK,
          status: TransactionStatus.submitted,
          time: 1,
          txParams: { from: '0x3' },
        },
      ];

      expect(
        controller.getTransactions({
          searchCriteria: { time: 1 },
          initialList: transactions,
        }),
      ).toStrictEqual([transactions[0], transactions[2]]);
    });

    it('returns limited number of transactions sorted by ascending time', () => {
      const transactions: TransactionMeta[] = [
        {
          chainId: '0x1',
          id: 'testId1',
          networkClientId: NETWORK_CLIENT_ID_MOCK,
          status: TransactionStatus.confirmed,
          time: 1,
          txParams: { from: '0x1', nonce: '0x1' },
        },
        {
          chainId: '0x1',
          id: 'testId2',
          networkClientId: NETWORK_CLIENT_ID_MOCK,
          status: TransactionStatus.confirmed,
          time: 2,
          txParams: { from: '0x1', nonce: '0x2' },
        },
        {
          chainId: '0x1',
          id: 'testId3',
          networkClientId: NETWORK_CLIENT_ID_MOCK,
          status: TransactionStatus.unapproved,
          time: 3,
          txParams: { from: '0x2', nonce: '0x3' },
        },
        {
          chainId: '0x1',
          id: 'testId4',
          networkClientId: NETWORK_CLIENT_ID_MOCK,
          status: TransactionStatus.submitted,
          time: 4,
          txParams: { from: '0x1', nonce: '0x4' },
        },
      ];

      const { controller } = setupController({
        options: {
          state: { transactions },
        },
        updateToInitialState: true,
      });

      expect(
        controller.getTransactions({
          searchCriteria: { from: '0x1' },
          limit: 2,
        }),
      ).toStrictEqual([transactions[1], transactions[3]]);
    });

    it('returns limited number of transactions except for duplicate nonces', () => {
      const transactions: TransactionMeta[] = [
        {
          chainId: '0x1',
          id: 'testId1',
          networkClientId: NETWORK_CLIENT_ID_MOCK,
          status: TransactionStatus.confirmed,
          time: 1,
          txParams: { from: '0x1', nonce: '0x1' },
        },
        {
          chainId: '0x1',
          id: 'testId2',
          networkClientId: NETWORK_CLIENT_ID_MOCK,
          status: TransactionStatus.unapproved,
          time: 2,
          txParams: { from: '0x2', nonce: '0x2' },
        },
        {
          chainId: '0x1',
          id: 'testId3',
          networkClientId: NETWORK_CLIENT_ID_MOCK,
          status: TransactionStatus.submitted,
          time: 3,
          txParams: { from: '0x1', nonce: '0x1' },
        },
        {
          chainId: '0x1',
          id: 'testId4',
          networkClientId: NETWORK_CLIENT_ID_MOCK,
          status: TransactionStatus.submitted,
          time: 4,
          txParams: { from: '0x1', nonce: '0x3' },
        },
      ];

      const { controller } = setupController({
        options: {
          state: { transactions },
        },
        updateToInitialState: true,
      });

      expect(
        controller.getTransactions({
          searchCriteria: { from: '0x1' },
          limit: 2,
        }),
      ).toStrictEqual([transactions[0], transactions[2], transactions[3]]);
    });
  });

  describe('updateEditableParams', () => {
    const transactionId = '1';
    const params = {
      data: '0x12',
      from: ACCOUNT_2_MOCK,
      gas: '0x0',
      gasPrice: '0x50fd51da',
      to: ACCOUNT_MOCK,
      value: '0x0',
    };

    const baseTransaction = {
      id: transactionId,
      chainId: toHex(5),
      networkClientId: NETWORK_CLIENT_ID_MOCK,
      status: TransactionStatus.unapproved as const,
      time: 123456789,
      type: TransactionType.contractInteraction,
      txParams: {
        data: 'originalData',
        gas: '50000',
        gasPrice: '1000000000',
        from: ACCOUNT_MOCK,
        to: ACCOUNT_2_MOCK,
        value: '5000000000000000000',
      },
    };
    const transactionMeta: TransactionMeta = {
      ...baseTransaction,
    };

    it('updates editable params and returns updated transaction metadata', async () => {
      const { controller } = setupController({
        options: {
          state: {
            transactions: [transactionMeta],
          },
        },
        updateToInitialState: true,
      });

      const updatedTransaction = await controller.updateEditableParams(
        transactionId,
        params,
      );

      expect(updatedTransaction?.txParams).toStrictEqual(params);
    });

    it('updates EIP-1559 properties and returns updated transaction metadata', async () => {
      const transactionMeta1559 = {
        ...transactionMeta,
        txParams: {
          ...transactionMeta.txParams,
          gasPrice: undefined,
          maxFeePerGas: '0xdef',
          maxPriorityFeePerGas: '0xabc',
        },
      };

      const params1559: Partial<TransactionParams> = {
        ...params,
        maxFeePerGas: '0x456',
        maxPriorityFeePerGas: '0x123',
      };

      delete params1559.gasPrice;

      const { controller } = setupController({
        options: {
          state: {
            transactions: [transactionMeta1559],
          },
        },
        updateToInitialState: true,
      });

      const updatedTransaction = await controller.updateEditableParams(
        transactionId,
        params1559,
      );

      expect(updatedTransaction?.txParams).toStrictEqual(params1559);
    });

    it('updates transaction layer 1 gas fee updater', async () => {
      const { controller } = setupController({
        options: {
          state: {
            transactions: [transactionMeta],
          },
        },
        updateToInitialState: true,
      });

      const updatedTransaction = await controller.updateEditableParams(
        transactionId,
        params,
      );

      expect(updateTransactionLayer1GasFee).toHaveBeenCalledTimes(1);
      expect(updateTransactionLayer1GasFee).toHaveBeenCalledWith(
        expect.objectContaining({
          transactionMeta: {
            ...updatedTransaction,
          },
        }),
      );
    });

    it('updates container types', async () => {
      const { controller } = setupController({
        options: {
          state: {
            transactions: [transactionMeta],
          },
        },
        updateToInitialState: true,
      });

      const updatedTransaction = await controller.updateEditableParams(
        transactionId,
        {
          ...params,
          containerTypes: [TransactionContainerType.EnforcedSimulations],
        },
      );

      expect(updatedTransaction?.containerTypes).toStrictEqual([
        TransactionContainerType.EnforcedSimulations,
      ]);
    });

    it('snapshots txParamsOriginal when container types are newly applied', async () => {
      const { controller } = setupController({
        options: {
          state: {
            transactions: [transactionMeta],
          },
        },
        updateToInitialState: true,
      });

      const updatedTransaction = await controller.updateEditableParams(
        transactionId,
        {
          ...params,
          containerTypes: [TransactionContainerType.EnforcedSimulations],
        },
      );

      expect(updatedTransaction?.txParamsOriginal).toStrictEqual(
        transactionMeta.txParams,
      );
    });

    it('does not snapshot txParamsOriginal when container types are not applied', async () => {
      const { controller } = setupController({
        options: {
          state: {
            transactions: [transactionMeta],
          },
        },
        updateToInitialState: true,
      });

      const updatedTransaction = await controller.updateEditableParams(
        transactionId,
        params,
      );

      expect(updatedTransaction?.txParamsOriginal).toBeUndefined();
    });

    it('does not snapshot txParamsOriginal when container types are already set', async () => {
      const alreadyWrappedMeta: TransactionMeta = {
        ...transactionMeta,
        containerTypes: [TransactionContainerType.EnforcedSimulations],
      };

      const { controller } = setupController({
        options: {
          state: {
            transactions: [alreadyWrappedMeta],
          },
        },
        updateToInitialState: true,
      });

      const updatedTransaction = await controller.updateEditableParams(
        transactionId,
        {
          ...params,
          containerTypes: [TransactionContainerType.EnforcedSimulations],
        },
      );

      expect(updatedTransaction?.txParamsOriginal).toBeUndefined();
    });

    it('does not overwrite an existing txParamsOriginal', async () => {
      const existingOriginal = {
        data: '0xexistingdata',
        from: ACCOUNT_MOCK,
        to: ACCOUNT_2_MOCK,
        value: '0x1',
      };
      const metaWithOriginal: TransactionMeta = {
        ...transactionMeta,
        txParamsOriginal: existingOriginal,
      };

      const { controller } = setupController({
        options: {
          state: {
            transactions: [metaWithOriginal],
          },
        },
        updateToInitialState: true,
      });

      const updatedTransaction = await controller.updateEditableParams(
        transactionId,
        {
          ...params,
          containerTypes: [TransactionContainerType.EnforcedSimulations],
        },
      );

      expect(updatedTransaction?.txParamsOriginal).toStrictEqual(
        existingOriginal,
      );
    });

    it('updates transaction type', async () => {
      const { controller } = setupController({
        options: {
          state: {
            transactions: [transactionMeta],
          },
        },
        updateToInitialState: true,
      });

      vi.spyOn(
        transactionTypeUtils,
        'determineTransactionType',
      ).mockResolvedValue({ type: TransactionType.tokenMethodTransfer });

      const updatedTransaction = await controller.updateEditableParams(
        transactionId,
        params,
      );

      expect(updatedTransaction?.type).toStrictEqual(
        TransactionType.tokenMethodTransfer,
      );
    });

    it('does not update transaction type if disabled', async () => {
      const { controller } = setupController({
        options: {
          state: {
            transactions: [transactionMeta],
          },
        },
        updateToInitialState: true,
      });

      vi.spyOn(
        transactionTypeUtils,
        'determineTransactionType',
      ).mockResolvedValue({ type: TransactionType.tokenMethodTransfer });

      const updatedTransaction = await controller.updateEditableParams(
        transactionId,
        { ...params, updateType: false },
      );

      expect(updatedTransaction?.type).toStrictEqual(
        TransactionType.contractInteraction,
      );
    });

    it('clears isDappGasLimitTooLow when gas changes', async () => {
      const { controller } = setupController({
        options: {
          state: {
            transactions: [
              {
                ...transactionMeta,
                isDappGasLimitTooLow: true,
              },
            ],
          },
        },
        updateToInitialState: true,
      });

      const updatedTransaction = await controller.updateEditableParams(
        transactionId,
        { gas: '0x4be6f' },
      );

      expect(updatedTransaction?.isDappGasLimitTooLow).toBeUndefined();
    });

    it('preserves isDappGasLimitTooLow when only fee price params are updated', async () => {
      const { controller } = setupController({
        options: {
          state: {
            transactions: [
              {
                ...transactionMeta,
                isDappGasLimitTooLow: true,
              },
            ],
          },
        },
        updateToInitialState: true,
      });

      const updatedTransaction = await controller.updateEditableParams(
        transactionId,
        { gasPrice: '0x2' },
      );

      expect(updatedTransaction?.isDappGasLimitTooLow).toBe(true);
    });

    it.each([
      ['value', { value: '0x1' }],
      ['to', { to: ACCOUNT_MOCK }],
      ['data', { data: '0x1234' }],
      ['from', { from: ACCOUNT_2_MOCK }],
    ])(
      'clears isDappGasLimitTooLow when %s changes',
      async (_label, editableParams) => {
        const { controller } = setupController({
          options: {
            state: {
              transactions: [
                {
                  ...transactionMeta,
                  dappSuggestedGasFees: { gas: transactionMeta.txParams.gas },
                  isDappGasLimitTooLow: true,
                },
              ],
            },
          },
          updateToInitialState: true,
        });

        const updatedTransaction = await controller.updateEditableParams(
          transactionId,
          editableParams,
        );

        expect(updatedTransaction?.isDappGasLimitTooLow).toBeUndefined();
      },
    );

    it('restores isDappGasLimitTooLow when gas is restored to dappSuggestedGasFees.gas', async () => {
      const dappGas = '0x5208';
      const { controller } = setupController({
        options: {
          state: {
            transactions: [
              {
                ...transactionMeta,
                dappSuggestedGasFees: { gas: dappGas },
                isDappGasLimitTooLow: false,
                txParams: {
                  ...transactionMeta.txParams,
                  gas: '0x4be6f',
                },
              },
            ],
          },
        },
        updateToInitialState: true,
      });

      const updatedTransaction = await controller.updateEditableParams(
        transactionId,
        { gas: dappGas },
      );

      expect(updatedTransaction?.isDappGasLimitTooLow).toBe(true);
    });

    it('throws an error if no transaction metadata is found', async () => {
      const { controller } = setupController();
      await expect(
        controller.updateEditableParams(transactionId, params),
      ).rejects.toThrow(
        'Cannot update editable params as no transaction metadata found',
      );
    });

    it('throws an error if the transaction is not unapproved', async () => {
      const { controller } = setupController({
        options: {
          state: {
            transactions: [
              {
                ...transactionMeta,
                status: TransactionStatus.submitted as const,
              },
            ],
          },
        },
      });
      await expect(controller.updateEditableParams(transactionId, params))
        .rejects
        .toThrow(`TransactionsController: Can only call updateEditableParams on an unapproved transaction.
      Current tx status: ${TransactionStatus.submitted}`);
    });
  });

  describe('abortTransactionSigning', () => {
    it('throws if transaction does not exist', () => {
      const { controller } = setupController();

      expect(() =>
        controller.abortTransactionSigning(TRANSACTION_META_MOCK.id),
      ).toThrow('Cannot abort signing as no transaction metadata found');
    });

    it('throws if transaction not being signed', () => {
      const { controller } = setupController({
        options: {
          state: {
            transactions: [TRANSACTION_META_MOCK],
          },
        },
      });

      expect(() =>
        controller.abortTransactionSigning(TRANSACTION_META_MOCK.id),
      ).toThrow(
        'Cannot abort signing as transaction is not waiting for signing',
      );
    });

    it('sets status to failed if transaction being signed', async () => {
      const { controller, rootMessenger } = setupController({
        messengerOptions: {
          addTransactionApprovalRequest: {
            state: 'approved',
          },
        },
      });

      rootMessenger.unregisterActionHandler(
        'KeyringController:signTransaction',
      );
      rootMessenger.registerActionHandler(
        'KeyringController:signTransaction',
        () => createDeferredPromise<never>().promise,
      );

      const { transactionMeta, result } = await controller.addTransaction(
        {
          from: ACCOUNT_MOCK,
          to: ACCOUNT_MOCK,
        },
        {
          networkClientId: NETWORK_CLIENT_ID_MOCK,
        },
      );

      result.catch(() => {
        // Ignore error
      });

      await flushPromises();

      controller.abortTransactionSigning(transactionMeta.id);

      await flushPromises();

      expect(controller.state.transactions[0].status).toBe(
        TransactionStatus.failed,
      );
      expect(controller.state.transactions[0].error?.message).toBe(
        'Signing aborted by user',
      );
    });
  });

  describe('getLayer1GasFee', () => {
    it('calls getTransactionLayer1GasFee with the correct parameters', async () => {
      const chainIdMock = '0x1';
      const networkClientIdMock = 'mainnet';
      const layer1GasFeeMock = '0x12356';

      getTransactionLayer1GasFeeMock.mockResolvedValueOnce(layer1GasFeeMock);

      const { controller } = setupController();

      const result = await controller.getLayer1GasFee({
        transactionParams: TRANSACTION_META_MOCK.txParams,
        chainId: chainIdMock,
        networkClientId: networkClientIdMock,
      });

      expect(result).toBe(layer1GasFeeMock);
      expect(getTransactionLayer1GasFee).toHaveBeenCalledTimes(1);
    });
  });

  describe('estimateGasFee', () => {
    it('returns estimates from gas fee flow', async () => {
      const gasFeeFlowMock = buildMockGasFeeFlow();

      gasFeeFlowMock.getGasFees.mockResolvedValueOnce(GAS_FEE_ESTIMATES_MOCK);
      getGasFeeFlowMock.mockReturnValueOnce(gasFeeFlowMock);

      const { controller } = setupController();

      const result = await controller.estimateGasFee({
        transactionParams: TRANSACTION_META_MOCK.txParams,
        networkClientId: NETWORK_CLIENT_ID_MOCK,
      });

      expect(result).toStrictEqual(GAS_FEE_ESTIMATES_MOCK);
    });

    it('calls flow with transaction metadata matching args', async () => {
      const gasFeeFlowMock = buildMockGasFeeFlow();

      gasFeeFlowMock.getGasFees.mockResolvedValueOnce(GAS_FEE_ESTIMATES_MOCK);
      getGasFeeFlowMock.mockReturnValueOnce(gasFeeFlowMock);

      const { controller } = setupController();

      await controller.estimateGasFee({
        transactionParams: TRANSACTION_META_MOCK.txParams,
        chainId: CHAIN_ID_MOCK,
        networkClientId: NETWORK_CLIENT_ID_MOCK,
      });

      expect(gasFeeFlowMock.getGasFees).toHaveBeenCalledTimes(1);
      expect(gasFeeFlowMock.getGasFees).toHaveBeenCalledWith(
        expect.objectContaining({
          transactionMeta: {
            txParams: TRANSACTION_META_MOCK.txParams,
            chainId: CHAIN_ID_MOCK,
            networkClientId: NETWORK_CLIENT_ID_MOCK,
          },
        }),
      );
    });
  });

  describe('resimulate', () => {
    it('checks whether the transaction is trusted', async () => {
      const isTransactionTrusted = vi.fn().mockReturnValue(true);
      const transactionMeta = {
        ...TRANSACTION_META_MOCK,
        status: TransactionStatus.unapproved,
      };
      const { controller } = setupController({
        options: {
          isTransactionTrusted,
          state: {
            transactions: [transactionMeta],
          },
        },
        updateToInitialState: true,
      });

      await controller.updateEditableParams(TRANSACTION_META_MOCK.id, {});

      const updatedTransactionMeta = {
        ...transactionMeta,
        type: TransactionType.simpleSend,
      };

      expect(isTransactionTrusted).toHaveBeenCalledWith(updatedTransactionMeta);
      expect(shouldResimulateMock).toHaveBeenCalledWith(
        transactionMeta,
        updatedTransactionMeta,
        true,
      );
    });

    it('triggers simulation if re-simulation detected on state update', async () => {
      const { controller } = setupController({
        options: {
          state: {
            transactions: [
              {
                ...TRANSACTION_META_MOCK,
                status: TransactionStatus.unapproved,
              },
            ],
          },
        },
        updateToInitialState: true,
      });

      expect(getBalanceChangesMock).toHaveBeenCalledTimes(0);

      shouldResimulateMock.mockReturnValueOnce({
        blockTime: 123,
        resimulate: true,
      });

      await controller.updateEditableParams(TRANSACTION_META_MOCK.id, {});

      await flushPromises();

      expect(getBalanceChangesMock).toHaveBeenCalledTimes(1);
      expect(getBalanceChangesMock).toHaveBeenCalledWith({
        blockTime: 123,
        chainId: ChainId.sepolia,
        getSimulationConfig: expect.any(Function),
        messenger: expect.any(Object),
        nestedTransactions: undefined,
        networkClientId: InfuraNetworkType.sepolia,
        txParams: {
          from: ACCOUNT_MOCK,
          to: ACCOUNT_2_MOCK,
          value: TRANSACTION_META_MOCK.txParams.value,
        },
      });
    });

    it('does not trigger simulation loop', async () => {
      const { controller } = setupController({
        options: {
          state: {
            transactions: [
              {
                ...TRANSACTION_META_MOCK,
                status: TransactionStatus.unapproved,
              },
            ],
          },
        },
        updateToInitialState: true,
      });

      expect(getBalanceChangesMock).toHaveBeenCalledTimes(0);

      shouldResimulateMock.mockReturnValue({
        blockTime: 123,
        resimulate: true,
      });

      await controller.updateEditableParams(TRANSACTION_META_MOCK.id, {});

      await flushPromises();

      expect(getBalanceChangesMock).toHaveBeenCalledTimes(1);
      expect(getBalanceChangesMock).toHaveBeenCalledWith({
        blockTime: 123,
        chainId: ChainId.sepolia,
        getSimulationConfig: expect.any(Function),
        messenger: expect.any(Object),
        nestedTransactions: undefined,
        networkClientId: InfuraNetworkType.sepolia,
        txParams: {
          from: ACCOUNT_MOCK,
          to: ACCOUNT_2_MOCK,
          value: TRANSACTION_META_MOCK.txParams.value,
        },
      });
    });
  });

  describe('setTransactionActive', () => {
    it('throws if transaction does not exist', async () => {
      const { controller } = setupController();
      expect(() => controller.setTransactionActive('123', true)).toThrow(
        'Transaction with id 123 not found',
      );
    });

    it('updates the isActive state of a transaction', async () => {
      const transactionId = '123';
      const { controller } = setupController({
        options: {
          state: {
            transactions: [
              {
                id: transactionId,
                status: TransactionStatus.unapproved,
                txParams: {
                  from: ACCOUNT_MOCK,
                  to: ACCOUNT_2_MOCK,
                },
              } as unknown as TransactionMeta,
            ],
          },
        },
        updateToInitialState: true,
      });

      controller.setTransactionActive(transactionId, true);

      const transaction = controller.state.transactions[0];

      expect(transaction?.isActive).toBe(true);
    });
  });

  describe('addTransactionBatch', () => {
    it('invokes util', async () => {
      const { controller } = setupController();

      await controller.addTransactionBatch({
        from: ACCOUNT_MOCK,
        networkClientId: NETWORK_CLIENT_ID_MOCK,
        transactions: [
          {
            params: {
              to: ACCOUNT_2_MOCK,
              data: '0x123456',
              value: '0x123',
            },
          },
        ],
      });

      expect(addTransactionBatchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('updateAtomicBatchData', () => {
    /**
     * Template for updateAtomicBatchData test.
     *
     * @returns The controller instance and function result;
     */
    async function updateAtomicBatchDataTemplate(): Promise<{
      controller: TransactionController;
      result: Hex;
    }> {
      const { controller } = setupController({
        options: {
          state: {
            transactions: [
              {
                ...TRANSACTION_META_MOCK,
                nestedTransactions: [
                  {
                    to: ACCOUNT_2_MOCK,
                    data: '0x1234',
                  },
                  {
                    to: ACCOUNT_2_MOCK,
                    data: '0x4567',
                  },
                ],
              },
            ],
          },
        },
      });

      const result = await controller.updateAtomicBatchData({
        transactionId: TRANSACTION_META_MOCK.id,
        transactionIndex: 1,
        transactionData: '0x89AB',
      });

      return { controller, result };
    }

    it('updates transaction params', async () => {
      const { controller } = await updateAtomicBatchDataTemplate();

      expect(controller.state.transactions[0]?.txParams.data).toContain('89ab');
      expect(controller.state.transactions[0]?.txParams.data).not.toContain(
        '4567',
      );
    });

    it('updates nested transaction', async () => {
      const { controller } = await updateAtomicBatchDataTemplate();

      expect(
        controller.state.transactions[0]?.nestedTransactions?.[1]?.data,
      ).toBe('0x89AB');
    });

    it('returns updated batch transaction data', async () => {
      const { result } = await updateAtomicBatchDataTemplate();

      expect(result).toContain('89ab');
      expect(result).not.toContain('4567');
    });

    it('clears stale preparation metadata before gas estimation completes', async () => {
      const gasPreparation = createDeferredPromise<void>();
      const receiptRevert = { message: 'Receipt reverted' };
      const simulationRevert = { message: 'Simulation reverted' };
      updateGasMock.mockImplementationOnce(async ({ txMeta }) => {
        await gasPreparation.promise;
        txMeta.txParams.gas = '0x222';
        txMeta.gasLimitNoBuffer = '0x200';
      });
      const { controller } = setupController({
        options: {
          state: {
            transactions: [
              {
                ...TRANSACTION_META_MOCK,
                gasLimitNoBuffer: '0x100',
                gasUsed: '0x101',
                isDappGasLimitTooLow: true,
                nestedTransactions: [{ to: ACCOUNT_2_MOCK, data: '0x1234' }],
                revert: {
                  gas: { message: 'Gas reverted' },
                  receipt: receiptRevert,
                  simulation: simulationRevert,
                },
                securityAlertResponse: {
                  reason: 'Previous revision warning',
                  result_type: 'Warning',
                },
                simulationData: SIMULATION_DATA_RESULT_MOCK,
                simulationFails: {
                  debug: {},
                  reason: 'Previous gas estimate failed',
                },
                txParams: {
                  ...TRANSACTION_META_MOCK.txParams,
                  gas: '0x102',
                },
              },
            ],
          },
        },
      });

      const updatePromise = controller.updateAtomicBatchData({
        transactionId: TRANSACTION_META_MOCK.id,
        transactionIndex: 0,
        transactionData: '0x89AB',
      });
      const transaction = controller.state.transactions[0];

      expect(transaction.nestedTransactions?.[0].data).toBe('0x89AB');
      expect(transaction.txParams.data).toContain('89ab');
      expect(transaction.txParams.gas).toBeUndefined();
      expect(transaction.gasLimitNoBuffer).toBeUndefined();
      expect(transaction.gasUsed).toBeUndefined();
      expect(transaction.isDappGasLimitTooLow).toBeUndefined();
      expect(transaction.securityAlertResponse).toBeUndefined();
      expect(transaction.simulationData).toBeUndefined();
      expect(transaction.simulationFails).toBeUndefined();
      expect(transaction.revert).toStrictEqual({
        receipt: receiptRevert,
        simulation: simulationRevert,
      });

      gasPreparation.resolve();
      await updatePromise;

      expect(controller.state.transactions[0].txParams.gas).toBe('0x222');
      expect(controller.state.transactions[0].gasLimitNoBuffer).toBe('0x200');
    });

    it('clears stale revert metadata and applies a new gas revert', async () => {
      updateGasMock.mockImplementationOnce(async ({ txMeta }) => {
        txMeta.revert = { gas: { message: 'New gas revert' } };
      });
      const { controller } = setupController({
        options: {
          state: {
            transactions: [
              {
                ...TRANSACTION_META_MOCK,
                nestedTransactions: [{ to: ACCOUNT_2_MOCK, data: '0x1234' }],
                revert: { gas: { message: 'Old gas revert' } },
              },
            ],
          },
        },
      });

      await controller.updateAtomicBatchData({
        transactionId: TRANSACTION_META_MOCK.id,
        transactionIndex: 0,
        transactionData: '0x89AB',
      });

      expect(controller.state.transactions[0].revert).toStrictEqual({
        gas: { message: 'New gas revert' },
      });
    });

    it('updates gas', async () => {
      const gasMock = '0x1234';
      const gasLimitNoBufferMock = '0x123';
      const simulationFailsMock = { reason: 'testReason', debug: {} };

      updateGasMock.mockImplementationOnce(async (request) => {
        request.txMeta.txParams.gas = gasMock;
        request.txMeta.simulationFails = simulationFailsMock;
        request.txMeta.gasLimitNoBuffer = gasLimitNoBufferMock;
      });

      const { controller } = await updateAtomicBatchDataTemplate();

      const stateTransaction = controller.state.transactions[0];

      expect(stateTransaction.txParams.gas).toBe(gasMock);
      expect(stateTransaction.simulationFails).toStrictEqual(
        simulationFailsMock,
      );
      expect(stateTransaction.gasLimitNoBuffer).toBe(gasLimitNoBufferMock);
    });

    it('throws if nested transaction does not exist', async () => {
      const { controller } = setupController({
        options: {
          state: {
            transactions: [TRANSACTION_META_MOCK],
          },
        },
      });

      await expect(
        controller.updateAtomicBatchData({
          transactionId: TRANSACTION_META_MOCK.id,
          transactionIndex: 0,
          transactionData: '0x89AB',
        }),
      ).rejects.toThrow('Nested transaction not found');
    });

    it('throws if the transaction has no nested transactions', async () => {
      const { controller } = setupController({
        options: {
          state: {
            transactions: [
              { ...TRANSACTION_META_MOCK, nestedTransactions: undefined },
            ],
          },
        },
      });

      await expect(
        controller.updateAtomicBatchData({
          transactionId: TRANSACTION_META_MOCK.id,
          transactionIndex: 0,
          transactionData: '0x89AB',
        }),
      ).rejects.toThrow('Nested transaction not found');
    });

    it('throws if batch transaction does not exist', async () => {
      const { controller } = setupController({
        options: {
          state: {
            transactions: [TRANSACTION_META_MOCK],
          },
        },
      });

      await expect(
        controller.updateAtomicBatchData({
          transactionId: 'invalidId',
          transactionIndex: 0,
          transactionData: '0x89AB',
        }),
      ).rejects.toThrow(
        'Cannot update transaction as ID not found - invalidId',
      );
    });
  });

  describe('updateRequiredTransactionIds', () => {
    it('updates required transaction IDs in state', () => {
      const { controller } = setupController({
        options: {
          state: {
            transactions: [TRANSACTION_META_MOCK],
          },
        },
      });

      controller.updateRequiredTransactionIds({
        transactionId: TRANSACTION_META_MOCK.id,
        requiredTransactionIds: ['123-456', '234-567'],
      });

      expect(
        controller.state.transactions[0].requiredTransactionIds,
      ).toStrictEqual(['123-456', '234-567']);
    });

    it('appends to existing values by default', () => {
      const { controller } = setupController({
        options: {
          state: {
            transactions: [
              { ...TRANSACTION_META_MOCK, requiredTransactionIds: ['123-456'] },
            ],
          },
        },
      });

      controller.updateRequiredTransactionIds({
        transactionId: TRANSACTION_META_MOCK.id,
        requiredTransactionIds: ['234-567'],
      });

      expect(
        controller.state.transactions[0].requiredTransactionIds,
      ).toStrictEqual(['123-456', '234-567']);
    });

    it('replaces existing values if append is false', () => {
      const { controller } = setupController({
        options: {
          state: {
            transactions: [
              { ...TRANSACTION_META_MOCK, requiredTransactionIds: ['123-456'] },
            ],
          },
        },
      });

      controller.updateRequiredTransactionIds({
        transactionId: TRANSACTION_META_MOCK.id,
        requiredTransactionIds: ['234-567'],
        append: false,
      });

      expect(
        controller.state.transactions[0].requiredTransactionIds,
      ).toStrictEqual(['234-567']);
    });
  });

  describe('updateSelectedGasFeeToken', () => {
    it('updates selected gas fee token in state', () => {
      const { controller } = setupController({
        options: {
          state: {
            transactions: [
              {
                ...TRANSACTION_META_MOCK,
                gasFeeTokens: [GAS_FEE_TOKEN_MOCK],
              },
            ],
          },
        },
      });

      controller.updateSelectedGasFeeToken(
        TRANSACTION_META_MOCK.id,
        GAS_FEE_TOKEN_MOCK.tokenAddress,
      );

      expect(controller.state.transactions[0].selectedGasFeeToken).toBe(
        GAS_FEE_TOKEN_MOCK.tokenAddress,
      );
    });

    it('throws if transaction does not exist', () => {
      const { controller } = setupController();

      expect(() =>
        controller.updateSelectedGasFeeToken(
          TRANSACTION_META_MOCK.id,
          GAS_FEE_TOKEN_MOCK.tokenAddress,
        ),
      ).toThrow(
        `Cannot update transaction as ID not found - ${TRANSACTION_META_MOCK.id}`,
      );
    });

    it('throws if no matching gas fee token', () => {
      const { controller } = setupController({
        options: {
          state: {
            transactions: [
              { ...TRANSACTION_META_MOCK, gasFeeTokens: [GAS_FEE_TOKEN_MOCK] },
            ],
          },
        },
      });

      expect(() =>
        controller.updateSelectedGasFeeToken(TRANSACTION_META_MOCK.id, '0x123'),
      ).toThrow('No matching gas fee token found');
    });
  });

  describe('emulateNewTransaction', () => {
    it('publishes swap event when transaction is a swap', () => {
      const swapTransactionMeta = {
        id: 'tx1',
        chainId: CHAIN_ID_MOCK,
        networkClientId: NETWORK_CLIENT_ID_MOCK,
        status: TransactionStatus.approved,
        type: TransactionType.swap,
        txParams: {
          from: ACCOUNT_MOCK,
          to: ACCOUNT_2_MOCK,
        },
      } as TransactionMeta;

      const { controller, messenger } = setupController({
        options: {
          state: {
            transactions: [swapTransactionMeta],
          },
        },
      });

      expect(controller.state.transactions).toHaveLength(1);
      expect(controller.state.transactions[0]).toMatchObject({
        id: swapTransactionMeta.id,
        type: TransactionType.swap,
      });

      const swapListener = vi.fn();
      messenger.subscribe(
        'TransactionController:transactionNewSwap',
        swapListener,
      );

      controller.emulateNewTransaction(swapTransactionMeta.id);

      expect(swapListener).toHaveBeenCalledTimes(1);
      expect(swapListener).toHaveBeenCalledWith({
        transactionMeta: expect.objectContaining({
          id: swapTransactionMeta.id,
          type: TransactionType.swap,
        }),
      });
    });

    it('publishes swap approval event when transaction is a swap approval', () => {
      const swapApprovalTransactionMeta = {
        id: 'tx2',
        chainId: CHAIN_ID_MOCK,
        networkClientId: NETWORK_CLIENT_ID_MOCK,
        status: TransactionStatus.approved,
        type: TransactionType.swapApproval,
        txParams: {
          from: ACCOUNT_MOCK,
          to: ACCOUNT_2_MOCK,
        },
      } as TransactionMeta;

      const { controller, messenger } = setupController({
        options: {
          state: {
            transactions: [swapApprovalTransactionMeta],
          },
        },
      });

      expect(controller.state.transactions).toHaveLength(1);
      expect(controller.state.transactions[0]).toMatchObject({
        id: swapApprovalTransactionMeta.id,
        type: TransactionType.swapApproval,
      });

      const swapApprovalListener = vi.fn();
      messenger.subscribe(
        'TransactionController:transactionNewSwapApproval',
        swapApprovalListener,
      );

      controller.emulateNewTransaction(swapApprovalTransactionMeta.id);

      expect(swapApprovalListener).toHaveBeenCalledTimes(1);
      expect(swapApprovalListener).toHaveBeenCalledWith({
        transactionMeta: expect.objectContaining({
          id: swapApprovalTransactionMeta.id,
          type: TransactionType.swapApproval,
        }),
      });
    });

    it('does not publish events when transaction is not a swap or swap approval', () => {
      const { controller, messenger } = setupController({
        options: {
          state: {
            transactions: [TRANSACTION_META_MOCK],
          },
        },
      });

      const swapListener = vi.fn();
      const swapApprovalListener = vi.fn();
      messenger.subscribe(
        'TransactionController:transactionNewSwap',
        swapListener,
      );
      messenger.subscribe(
        'TransactionController:transactionNewSwapApproval',
        swapApprovalListener,
      );

      controller.emulateNewTransaction(TRANSACTION_META_MOCK.id);

      expect(swapListener).not.toHaveBeenCalled();
      expect(swapApprovalListener).not.toHaveBeenCalled();
    });

    it('does not publish events when transaction does not exist', () => {
      const { controller, messenger } = setupController();

      const swapListener = vi.fn();
      const swapApprovalListener = vi.fn();
      messenger.subscribe(
        'TransactionController:transactionNewSwap',
        swapListener,
      );
      messenger.subscribe(
        'TransactionController:transactionNewSwapApproval',
        swapApprovalListener,
      );

      controller.emulateNewTransaction('missing-transaction-id');

      expect(swapListener).not.toHaveBeenCalled();
      expect(swapApprovalListener).not.toHaveBeenCalled();
    });
  });

  describe('emulateTransactionUpdate', () => {
    it('adds transaction to state and publishes update when it does not exist', () => {
      const selectedAccount = {
        ...INTERNAL_ACCOUNT_MOCK,
        address: ACCOUNT_2_MOCK,
      };
      const { controller, messenger, mockGetSelectedAccount } = setupController(
        { selectedAccount },
      );

      const transactionMeta = {
        id: 'tx3',
        chainId: CHAIN_ID_MOCK,
        networkClientId: NETWORK_CLIENT_ID_MOCK,
        status: TransactionStatus.unapproved,
        txParams: {
          from: ACCOUNT_MOCK,
          to: ACCOUNT_2_MOCK,
        },
      } as TransactionMeta;

      const statusUpdatedListener = vi.fn();
      messenger.subscribe(
        'TransactionController:transactionStatusUpdated',
        statusUpdatedListener,
      );

      controller.emulateTransactionUpdate(transactionMeta);

      const transactionMetaWithUpdatedSender = {
        ...transactionMeta,
        txParams: {
          ...transactionMeta.txParams,
          from: ACCOUNT_2_MOCK,
        },
      };
      const transactionMetaWithUpdatedSenderAndNormalized = {
        ...transactionMetaWithUpdatedSender,
        txParams: {
          ...transactionMetaWithUpdatedSender.txParams,
          value: '0x0',
        },
      };
      expect(controller.state.transactions).toHaveLength(1);
      // State updated after updating sender and normalizing
      expect(controller.state.transactions[0]).toStrictEqual(
        transactionMetaWithUpdatedSenderAndNormalized,
      );
      expect(mockGetSelectedAccount).toHaveBeenCalledTimes(1);
      expect(statusUpdatedListener).toHaveBeenCalledTimes(1);
      // Status published after updating sender, but before normalization
      expect(statusUpdatedListener).toHaveBeenCalledWith({
        transactionMeta: transactionMetaWithUpdatedSender,
      });
    });

    it('updates transaction when it already exists', () => {
      const selectedAccount = {
        ...INTERNAL_ACCOUNT_MOCK,
        address: ACCOUNT_2_MOCK,
      };
      const existingTransactionMeta = {
        id: 'tx4',
        chainId: CHAIN_ID_MOCK,
        networkClientId: NETWORK_CLIENT_ID_MOCK,
        status: TransactionStatus.unapproved,
        txParams: {
          from: ACCOUNT_MOCK,
          to: ACCOUNT_2_MOCK,
        },
      } as TransactionMeta;
      const newTransactionMeta = {
        ...existingTransactionMeta,
        status: TransactionStatus.approved,
      };

      const { controller, messenger } = setupController({
        options: {
          state: {
            transactions: [existingTransactionMeta],
          },
        },
        selectedAccount,
      });

      const statusUpdatedListener = vi.fn();
      messenger.subscribe(
        'TransactionController:transactionStatusUpdated',
        statusUpdatedListener,
      );

      controller.emulateTransactionUpdate(newTransactionMeta);

      const transactionMetaWithUpdatedSender = {
        ...newTransactionMeta,
        txParams: {
          ...newTransactionMeta.txParams,
          from: ACCOUNT_2_MOCK,
        },
      };
      const transactionMetaWithUpdatedSenderAndNormalized = {
        ...transactionMetaWithUpdatedSender,
        txParams: {
          ...transactionMetaWithUpdatedSender.txParams,
          value: '0x0',
        },
      };
      expect(controller.state.transactions).toHaveLength(1);
      // State updated after updating sender and normalizing
      expect(controller.state.transactions[0]).toStrictEqual(
        transactionMetaWithUpdatedSenderAndNormalized,
      );
      expect(statusUpdatedListener).toHaveBeenCalledTimes(1);
      // Status published after updating sender, but before normalization
      expect(statusUpdatedListener).toHaveBeenCalledWith({
        transactionMeta: transactionMetaWithUpdatedSender,
      });
    });
  });

  describe('metadata', () => {
    it('includes expected state in debug snapshots', () => {
      const { controller } = setupController();

      expect(
        deriveStateFromMetadata(
          controller.state,
          controller.metadata,
          'includeInDebugSnapshot',
        ),
      ).toMatchInlineSnapshot(`{}`);
    });

    it('includes expected state in state logs', () => {
      const { controller } = setupController();

      expect(
        deriveStateFromMetadata(
          controller.state,
          controller.metadata,
          'includeInStateLogs',
        ),
      ).toMatchInlineSnapshot(`
        {
          "batchTransactionCounts": {},
          "lastFetchedBlockNumbers": {},
          "methodData": {},
          "submitHistory": [],
          "transactionBatches": [],
          "transactions": [],
        }
      `);
    });

    it('persists expected state', () => {
      const { controller } = setupController();

      expect(
        deriveStateFromMetadata(
          controller.state,
          controller.metadata,
          'persist',
        ),
      ).toMatchInlineSnapshot(`
        {
          "lastFetchedBlockNumbers": {},
          "methodData": {},
          "submitHistory": [],
          "transactionBatches": [],
          "transactions": [],
        }
      `);
    });

    it('exposes expected state to UI', () => {
      const { controller } = setupController();

      expect(
        deriveStateFromMetadata(
          controller.state,
          controller.metadata,
          'usedInUi',
        ),
      ).toMatchInlineSnapshot(`
        {
          "batchTransactionCounts": {},
          "methodData": {},
          "transactionBatches": [],
          "transactions": [],
        }
      `);
    });

    it('accepts ignored incoming transaction compatibility options', () => {
      expect(() =>
        setupController({
          options: {
            incomingTransactions: {
              client: 'extension-test',
              includeTokenTransfers: false,
              isEnabled: () => false,
              updateTransactions: true,
            },
          },
        }),
      ).not.toThrow();
    });

    it('keeps incoming transaction polling compatibility methods as no-ops', () => {
      const { controller } = setupController();

      expect(() => controller.startIncomingTransactionPolling()).not.toThrow();
      expect(() => controller.stopIncomingTransactionPolling()).not.toThrow();
    });
  });

  describe('messenger actions', () => {
    describe('TransactionController:confirmExternalTransaction', () => {
      it('calls confirmExternalTransaction method via messenger', async () => {
        const { controller, messenger } = setupController();
        const externalTransactionToConfirm = {
          id: '1',
          chainId: toHex(1),
          networkClientId: NETWORK_CLIENT_ID_MOCK,
          time: 123456789,
          status: TransactionStatus.confirmed as const,
          txParams: {
            gasUsed: undefined,
            from: ACCOUNT_MOCK,
            to: ACCOUNT_2_MOCK,
          },
        };
        const externalTransactionReceipt = {
          gasUsed: '0x5208',
        };
        const externalBaseFeePerGas = '0x14';

        await messenger.call(
          'TransactionController:confirmExternalTransaction',
          externalTransactionToConfirm,
          externalTransactionReceipt,
          externalBaseFeePerGas,
        );

        expect(controller.state.transactions).toHaveLength(1);
        expect(controller.state.transactions[0]).toMatchObject({
          id: '1',
          status: TransactionStatus.confirmed,
          txParams: {
            from: ACCOUNT_MOCK,
            to: ACCOUNT_2_MOCK,
          },
        });
      });
    });

    describe('TransactionController:getNonceLock', () => {
      it('calls getNonceLock method via messenger', async () => {
        const { messenger } = setupController();

        const result = await messenger.call(
          'TransactionController:getNonceLock',
          ACCOUNT_MOCK,
          NETWORK_CLIENT_ID_MOCK,
        );

        expect(result).toMatchObject({
          nextNonce: NONCE_MOCK,
          releaseLock: expect.any(Function),
        });
        expect(getNonceLockSpy).toHaveBeenCalledWith(
          ACCOUNT_MOCK,
          NETWORK_CLIENT_ID_MOCK,
        );
      });
    });

    describe('TransactionController:getTransactions', () => {
      it('calls getTransactions method via messenger with no parameters', async () => {
        const { messenger } = setupController({
          options: {
            state: {
              transactions: [
                {
                  ...TRANSACTION_META_MOCK,
                  txParams: {
                    from: ACCOUNT_MOCK,
                    to: ACCOUNT_2_MOCK,
                  },
                },
              ],
            },
          },
        });

        const result = messenger.call('TransactionController:getTransactions');

        expect(result).toHaveLength(1);
        expect(result[0]).toMatchObject({
          txParams: {
            from: ACCOUNT_MOCK,
            to: ACCOUNT_2_MOCK,
          },
        });
      });

      it('calls getTransactions method via messenger with search criteria', async () => {
        const { messenger } = setupController({
          options: {
            state: {
              transactions: [
                {
                  ...TRANSACTION_META_MOCK,
                  id: '1',
                  txParams: {
                    from: ACCOUNT_MOCK,
                    to: ACCOUNT_2_MOCK,
                  },
                },
                {
                  ...TRANSACTION_META_2_MOCK,
                  id: '2',
                  txParams: {
                    from: ACCOUNT_2_MOCK,
                    to: ACCOUNT_MOCK,
                  },
                },
              ],
            },
          },
        });

        const result = messenger.call('TransactionController:getTransactions', {
          searchCriteria: {
            from: ACCOUNT_MOCK,
          },
        });

        expect(result).toHaveLength(1);
        expect(result[0].txParams.from).toBe(ACCOUNT_MOCK);
      });
    });

    describe('TransactionController:updateTransaction', () => {
      it('calls updateTransaction method via messenger', async () => {
        const transaction = {
          ...TRANSACTION_META_MOCK,
          txParams: {
            from: ACCOUNT_MOCK,
            to: ACCOUNT_2_MOCK,
          },
        };
        const { controller, messenger } = setupController({
          options: {
            state: {
              transactions: [transaction],
            },
          },
        });
        const updatedTransaction = {
          ...transaction,
          txParams: {
            ...transaction.txParams,
            value: '0x1',
          },
        };

        messenger.call(
          'TransactionController:updateTransaction',
          updatedTransaction,
          'Test update note',
        );

        expect(controller.state.transactions[0].txParams.value).toBe('0x1');
      });

      it('reconciles isDappGasLimitTooLow on gas, dapp gas, payload, and nonce updates', () => {
        const transaction: TransactionMeta = {
          ...TRANSACTION_META_MOCK,
          dappSuggestedGasFees: { gas: '0x5208' },
          isDappGasLimitTooLow: true,
          status: TransactionStatus.unapproved,
          txParams: {
            from: ACCOUNT_MOCK,
            gas: '0x5208',
            to: ACCOUNT_2_MOCK,
            value: '0x1',
          },
        };
        const { controller } = setupController({
          options: {
            state: {
              transactions: [transaction],
            },
          },
          updateToInitialState: true,
        });

        controller.updateTransaction(
          {
            ...controller.state.transactions[0],
            customNonceValue: '5',
            txParams: {
              ...controller.state.transactions[0].txParams,
              nonce: '0x5',
            },
          },
          'Update nonce only',
        );
        expect(controller.state.transactions[0].isDappGasLimitTooLow).toBe(
          true,
        );

        controller.updateTransaction(
          {
            ...controller.state.transactions[0],
            txParams: {
              ...controller.state.transactions[0].txParams,
              gas: '0x4be6f',
            },
          },
          'Override gas',
        );
        expect(controller.state.transactions[0].isDappGasLimitTooLow).toBe(
          false,
        );

        controller.updateTransaction(
          {
            ...controller.state.transactions[0],
            txParams: {
              ...controller.state.transactions[0].txParams,
              gas: '0x5208',
            },
          },
          'Restore dapp gas',
        );
        expect(controller.state.transactions[0].isDappGasLimitTooLow).toBe(
          true,
        );

        controller.updateTransaction(
          {
            ...controller.state.transactions[0],
            dappSuggestedGasFees: { gas: '0x6000' },
          },
          'Update dappSuggestedGasFees.gas',
        );
        expect(
          controller.state.transactions[0].isDappGasLimitTooLow,
        ).toBeUndefined();
      });
    });

    describe('TransactionController:updateTransactionMetadata', () => {
      it('calls updateTransactionMetadata via messenger', () => {
        const { controller, messenger } = setupController({
          options: {
            state: {
              transactions: [TRANSACTION_META_MOCK],
            },
          },
        });

        const result = messenger.call(
          'TransactionController:updateTransactionMetadata',
          {
            transactionId: TRANSACTION_META_MOCK.id,
            callback: (transactionMeta) => {
              transactionMeta.txParams.value = '0x1';
            },
          },
        );

        expect(result).toStrictEqual(controller.state.transactions[0]);
        expect(result.txParams.value).toBe('0x1');
      });
    });

    describe('TransactionController:getGasFeeTokens', () => {
      it('returns gas fee tokens', async () => {
        const { messenger } = setupController();

        getGasFeeTokensMock.mockResolvedValueOnce({
          gasFeeTokens: [GAS_FEE_TOKEN_MOCK],
          isGasFeeSponsored: false,
        });

        const result = await messenger.call(
          'TransactionController:getGasFeeTokens',
          {
            chainId: CHAIN_ID_MOCK,
            data: DATA_MOCK,
            from: ACCOUNT_MOCK,
            to: ACCOUNT_2_MOCK,
            value: VALUE_MOCK,
          },
        );

        expect(result).toStrictEqual([GAS_FEE_TOKEN_MOCK]);
      });

      it('includes delegation address and isExternalSign in request', async () => {
        const { messenger } = setupController();

        getGasFeeTokensMock.mockResolvedValueOnce({
          gasFeeTokens: [GAS_FEE_TOKEN_MOCK],
          isGasFeeSponsored: false,
        });

        getDelegationAddressMock.mockResolvedValue(ACCOUNT_2_MOCK);

        await messenger.call('TransactionController:getGasFeeTokens', {
          chainId: CHAIN_ID_MOCK,
          data: DATA_MOCK,
          from: ACCOUNT_MOCK,
          to: ACCOUNT_MOCK,
          value: VALUE_MOCK,
        });

        expect(getGasFeeTokensMock).toHaveBeenCalledWith(
          expect.objectContaining({
            transactionMeta: expect.objectContaining({
              delegationAddress: ACCOUNT_2_MOCK,
              isExternalSign: true,
            }),
          }),
        );
      });
    });

    describe('TransactionController:transactionApproved event', () => {
      it('does not publish transactionApproved event when keyring throws during signing', async () => {
        const signingError = new Error('Keyring signing failed');

        const {
          controller,
          messenger,
          rootMessenger,
          mockTransactionApprovalRequest,
        } = setupController();

        rootMessenger.unregisterActionHandler(
          'KeyringController:signTransaction',
        );
        rootMessenger.registerActionHandler(
          'KeyringController:signTransaction',
          vi.fn().mockRejectedValue(signingError),
        );

        const approvedEventListener = vi.fn();
        const mockActionId = 'test-action-id-456';

        messenger.subscribe(
          'TransactionController:transactionApproved',
          approvedEventListener,
        );

        const { result } = await controller.addTransaction(
          {
            from: ACCOUNT_MOCK,
            gas: '0x21000',
            gasPrice: '0x1',
            to: ACCOUNT_MOCK,
            value: '0x0',
          },
          {
            networkClientId: NETWORK_CLIENT_ID_MOCK,
            actionId: mockActionId,
          },
        );

        mockTransactionApprovalRequest.approve();

        await expect(result).rejects.toThrow('Keyring signing failed');

        const transaction = controller.state.transactions[0];
        expect(transaction.status).toBe(TransactionStatus.failed);

        expect(approvedEventListener).not.toHaveBeenCalled();
      });
    });

    describe('TransactionController:estimateGasBatch', () => {
      it('calls estimateGasBatch method via messenger and returns gas estimates', async () => {
        const { messenger } = setupController();

        const totalGasLimitMock = 100000;
        const gasLimitsMock = [50000, 50000];

        estimateGasBatchMock.mockResolvedValueOnce({
          totalGasLimit: totalGasLimitMock,
          gasLimits: gasLimitsMock,
          mode: 'separate',
        });

        const result = await messenger.call(
          'TransactionController:estimateGasBatch',
          {
            chainId: CHAIN_ID_MOCK,
            from: ACCOUNT_MOCK,
            transactions: [
              {
                to: ACCOUNT_2_MOCK,
                value: VALUE_MOCK,
                data: DATA_MOCK,
              },
              {
                to: ACCOUNT_2_MOCK,
                value: VALUE_MOCK,
                data: DATA_MOCK,
              },
            ],
          },
        );

        expect(result).toStrictEqual({
          totalGasLimit: totalGasLimitMock,
          gasLimits: gasLimitsMock,
          mode: 'separate',
        });

        expect(estimateGasBatchMock).toHaveBeenCalledTimes(1);
        expect(estimateGasBatchMock).toHaveBeenCalledWith({
          from: ACCOUNT_MOCK,
          getSimulationConfig: expect.any(Function),
          isAtomicBatchSupported: expect.any(Function),
          messenger: expect.anything(),
          networkClientId: InfuraNetworkType.sepolia,
          transactions: [
            {
              to: ACCOUNT_2_MOCK,
              value: VALUE_MOCK,
              data: DATA_MOCK,
            },
            {
              to: ACCOUNT_2_MOCK,
              value: VALUE_MOCK,
              data: DATA_MOCK,
            },
          ],
        });
      });
    });
  });
});
