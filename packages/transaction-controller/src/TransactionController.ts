/* eslint-disable no-restricted-syntax */
import type {
  AccountsControllerGetSelectedAccountAction,
  AccountsControllerGetStateAction,
  AccountsControllerSelectedAccountChangeEvent,
} from '@metamask/accounts-controller';
import type { ApprovalControllerAddRequestAction } from '@metamask/approval-controller';
import type {
  ControllerGetStateAction,
  ControllerStateChangeEvent,
  StateMetadata,
} from '@metamask/base-controller';
import { BaseController } from '@metamask/base-controller';
import type { TraceCallback, TraceContext } from '@metamask/controller-utils';
import type {
  AccountActivityServiceStatusChangedEvent,
  AccountActivityServiceTransactionUpdatedEvent,
  BackendWebSocketServiceConnectionStateChangedEvent,
} from '@metamask/core-backend';
import type {
  FetchGasFeeEstimateOptions,
  GasFeeControllerFetchGasFeeEstimatesAction,
  GasFeeState,
} from '@metamask/gas-fee-controller';
import type {
  KeyringControllerGetSigningPublicKeyAction,
  KeyringControllerGetStateAction,
  KeyringControllerSignEip7702AuthorizationAction,
  KeyringControllerSignMessageAction,
  KeyringControllerSignHashAction,
  KeyringControllerSignTransactionAction,
} from '@metamask/keyring-controller';
import type { Messenger } from '@metamask/messenger';
import type {
  BlockTracker,
  NetworkClient,
  NetworkClientId,
  NetworkController,
  NetworkControllerFindNetworkClientIdByChainIdAction,
  NetworkControllerGetEIP1559CompatibilityAction,
  NetworkControllerGetNetworkClientByIdAction,
  NetworkControllerGetNetworkClientRegistryAction,
  NetworkControllerGetStateAction,
  NetworkControllerStateChangeEvent,
  Provider,
} from '@metamask/network-controller';
import { NetworkClientType } from '@metamask/network-controller';
import type {
  NonceLock,
  Transaction as NonceTrackerTransaction,
} from '@metamask/nonce-tracker';
import { NonceTracker } from '@metamask/nonce-tracker';
import type { RemoteFeatureFlagControllerGetStateAction } from '@metamask/remote-feature-flag-controller';
import type { SentinelApiServiceSimulateTransactionsAction } from '@metamask/sentinel-api-service';
import type { Hex } from '@metamask/utils';
import { add0x } from '@metamask/utils';
// This package purposefully relies on Node's EventEmitter module.
// eslint-disable-next-line import-x/no-nodejs-modules
import { EventEmitter } from 'events';
import { cloneDeep, mapValues, merge, noop, pickBy, sortBy } from 'lodash-es';
import { v1 as random } from 'uuid';

import { addTransaction } from './actions/addTransaction.js';
import { DefaultGasFeeFlow } from './gas-flows/DefaultGasFeeFlow.js';
import { LineaGasFeeFlow } from './gas-flows/LineaGasFeeFlow.js';
import { MantleLayer1GasFeeFlow } from './gas-flows/MantleLayer1GasFeeFlow.js';
import { OptimismLayer1GasFeeFlow } from './gas-flows/OptimismLayer1GasFeeFlow.js';
import { RandomisedEstimationsGasFeeFlow } from './gas-flows/RandomisedEstimationsGasFeeFlow.js';
import { ScrollLayer1GasFeeFlow } from './gas-flows/ScrollLayer1GasFeeFlow.js';
import { TestGasFeeFlow } from './gas-flows/TestGasFeeFlow.js';
import {
  GasFeePoller,
  updateTransactionGasEstimates,
  updateTransactionGasProperties,
} from './helpers/GasFeePoller.js';
import { MethodDataHelper } from './helpers/MethodDataHelper.js';
import { MultichainTrackingHelper } from './helpers/MultichainTrackingHelper.js';
import { PendingTransactionTracker } from './helpers/PendingTransactionTracker.js';
import type { ResimulateResponse } from './helpers/ResimulateHelper.js';
import {
  hasSimulationDataChanged,
  ResimulateHelper,
  shouldResimulate,
} from './helpers/ResimulateHelper.js';
import { addTransactionToState } from './lifecycle/add.js';
import {
  abortTransactionSigning,
  signTransactionMeta,
  updateTransactionMetaRSV,
} from './lifecycle/sign.js';
import {
  isTransactionApproving,
  startTransactionApproval,
} from './lifecycle/state.js';
import { markTransactionSubmitted } from './lifecycle/submit.js';
import type {
  TransactionConstructorOptions,
  TransactionStageDependencies,
} from './lifecycle/types.js';
import { projectLogger as log } from './logger.js';
import {
  getPQAccountAddress,
  getPQAccountDeployParams,
  getPQKeyringTypes,
  getPQRegistrationParams,
  getPQTypedMessageSigningRequest,
  isPQKeyManagementTypedData,
} from './sca/index.js';
import type { PQTypedMessageSigningRequest } from './sca/index.js';
import type { TransactionControllerMethodActions } from './TransactionController-method-action-types.js';
import type {
  AddTransactionOptions,
  AfterAddHook,
  BatchTransactionParams,
  BeforeSignHook,
  FeeMarketEIP1559Values,
  GasFeeEstimateLevel as GasFeeEstimateLevelType,
  GasFeeEstimates,
  GasFeeFlow,
  GasFeeFlowResponse,
  GasFeeToken,
  GasPriceValue,
  GetGasFeeTokensRequest,
  GetSimulationConfig,
  IsAtomicBatchSupportedRequest,
  IsAtomicBatchSupportedResult,
  Layer1GasFeeFlow,
  PublishBatchHook,
  Revert,
  SavedGasFees,
  SecurityAlertResponse,
  SendFlowHistoryEntry,
  SimulationData,
  SubmitHistoryEntry,
  TransactionBatchMeta,
  TransactionBatchRequest,
  TransactionBatchResult,
  TransactionMeta,
  GetSignerRequest,
  TransactionSigner,
  TransactionParams,
  TransactionReceipt,
  UpdateCustodialTransactionRequest,
} from './types.js';
import {
  GasFeeEstimateLevel,
  SimulationErrorCode,
  TransactionContainerType,
  TransactionEnvelopeType,
  TransactionStatus,
  TransactionType,
} from './types.js';
import { getBalanceChanges } from './utils/balance-changes.js';
import { addTransactionBatch, isAtomicBatchSupported } from './utils/batch.js';
import {
  getDelegationAddress,
  updateEIP7702BatchData,
} from './utils/eip7702.js';
import { validateConfirmedExternalTransaction } from './utils/external-transactions.js';
import {
  getGasEstimateBuffer as getGasEstimateBufferFromFlags,
  getSubmitHistoryLimit,
} from './utils/feature-flags.js';
import { getGasFeeTokens } from './utils/gas-fee-tokens.js';
import { getGasFeeFlow } from './utils/gas-flow.js';
import type { EstimateGasBatchResult } from './utils/gas.js';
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
import { getAndFormatTransactionsForNonceTracker } from './utils/nonce.js';
import { PQTransactionType, getPQTransactionType } from './utils/pq-chain.js';
import { prepareTransaction, serializeTransaction } from './utils/prepare.js';
import {
  getChainId,
  getNetworkClientId,
  rpcRequest,
} from './utils/provider.js';
import { getTransactionParamsWithIncreasedGasFee } from './utils/retry.js';
import {
  getTransaction,
  getTransactionOrThrow,
  isFinalState,
  trimTransactionsForState,
} from './utils/state.js';
import { updatePostTransactionBalance } from './utils/swaps.js';
import { getTransactionSigner } from './utils/transaction-signer.js';
import { determineTransactionType } from './utils/transaction-type.js';
import {
  isEIP1559Transaction,
  normalizeGasFeeValues,
  normalizeTransactionParams,
  normalizeTxError,
  validateGasValues,
  validateIfTransactionUnapproved,
  validateIfTransactionUnapprovedOrSubmitted,
} from './utils/utils.js';
import { validateTxParams } from './utils/validation.js';

/**
 * Metadata for the TransactionController state, describing how to "anonymize"
 * the state and which parts should be persisted.
 */
const metadata: StateMetadata<TransactionControllerState> = {
  batchTransactionCounts: {
    includeInStateLogs: true,
    persist: false,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  transactions: {
    includeInStateLogs: true,
    persist: true,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  transactionBatches: {
    includeInStateLogs: true,
    persist: true,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  methodData: {
    includeInStateLogs: true,
    persist: true,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  lastFetchedBlockNumbers: {
    includeInStateLogs: true,
    persist: true,
    includeInDebugSnapshot: false,
    usedInUi: false,
  },
  submitHistory: {
    includeInStateLogs: true,
    persist: true,
    includeInDebugSnapshot: false,
    usedInUi: false,
  },
};

/**
 * Object with new transaction's meta and a promise resolving to the
 * transaction hash if successful.
 */
// This interface was created before this ESLint rule was added.
// Convert to a `type` in a future major version.
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions
export interface Result {
  /** Promise resolving to a new transaction hash. */
  result: Promise<string>;

  /** Meta information about this new transaction. */
  transactionMeta: TransactionMeta;
}

/**
 * Method data registry object
 */
export type MethodData = {
  /** Registry method raw string. */
  registryMethod: string;

  /** Registry method object, containing name and method arguments. */
  parsedRegistryMethod:
    | {
        name: string;
        args: { type: string }[];
      }
    | {
        // We're using `any` instead of `undefined` for compatibility with `Json`
        // TODO: Correct this type
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        name?: any;
        // We're using `any` instead of `undefined` for compatibility with `Json`
        // TODO: Correct this type
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        args?: any;
      };
};

/**
 * Transaction controller state
 */
export type TransactionControllerState = {
  /** Number of transactions to sign for each active batch. */
  batchTransactionCounts: Record<string, number>;

  /** A list of TransactionMeta objects. */
  transactions: TransactionMeta[];

  /** A list of TransactionBatchMeta objects. */
  transactionBatches: TransactionBatchMeta[];

  /** Object containing all known method data information. */
  methodData: Record<string, MethodData>;

  /** Cache to optimise incoming transaction queries. */
  lastFetchedBlockNumbers: { [key: string]: number | string };

  /** History of all transactions submitted from the wallet. */
  submitHistory: SubmitHistoryEntry[];
};

/**
 * Multiplier used to determine a transaction's increased gas fee during cancellation
 */
export const CANCEL_RATE = 1.1;

/**
 * Multiplier used to determine a transaction's increased gas fee during speed up
 */
export const SPEED_UP_RATE = 1.1;

// Default for the `getSimulationConfig` option.
const DEFAULT_GET_SIMULATION_CONFIG: GetSimulationConfig = () =>
  Promise.resolve({});

// Default for the `isAutomaticGasFeeUpdateEnabled` option.
const DEFAULT_IS_AUTOMATIC_GAS_FEE_UPDATE_ENABLED = (): boolean => false;

// Default for the `isEIP7702GasFeeTokensEnabled` option.
const DEFAULT_IS_EIP7702_GAS_FEE_TOKENS_ENABLED = (): Promise<boolean> =>
  Promise.resolve(false);

// Default for the `isResumable` option.
const DEFAULT_IS_RESUMABLE = (): boolean => false;

// Default for the `isTransactionTrusted` option.
const DEFAULT_IS_TRANSACTION_TRUSTED = (): boolean => false;

// Default for the `isTimeoutEnabled` option.
const DEFAULT_IS_TIMEOUT_ENABLED = (): boolean => true;

// Default for the `isSimulationEnabled` option.
const DEFAULT_IS_SIMULATION_ENABLED = (): boolean => true;

// Default for the `trace` option.
const DEFAULT_TRACE = ((_request, fn) => fn?.()) as TraceCallback;

/**
 * Represents the `TransactionController:getState` action.
 */
export type TransactionControllerGetStateAction = ControllerGetStateAction<
  typeof controllerName,
  TransactionControllerState
>;

/**
 * The internal actions available to the TransactionController.
 */
export type TransactionControllerActions =
  | TransactionControllerGetStateAction
  | TransactionControllerMethodActions;

/**
 * @deprecated Incoming transaction support has been removed. These options are ignored.
 */
export type IncomingTransactionCompatibilityOptions = {
  client?: string;
  includeTokenTransfers?: boolean;
  isEnabled?: () => boolean;
  updateTransactions?: boolean;
  /** @deprecated Ignored as incoming transaction support has been removed. */
  etherscanApiKeysByChainId?: Record<Hex, string>;
};

/** TransactionController constructor options. */
export type TransactionControllerOptions = {
  /** Whether to disable additional processing on swaps transactions. */
  disableSwaps: boolean;

  /** Get accounts that a given origin has permissions for. */
  getPermittedAccounts?: (origin?: string) => Promise<string[]>;

  /** Gets the saved gas fee config. */
  getSavedGasFees?: (
    transactionMeta: TransactionMeta,
  ) => SavedGasFees | undefined;

  /**
   * Gets the transaction simulation configuration, allowing the simulation
   * request URL to be rewritten (for example to route through the MetaMask
   * Shield proxy).
   */
  getSimulationConfig?: GetSimulationConfig;

  /**
   * @deprecated Incoming transaction support has been removed. This option is ignored.
   */
  incomingTransactions?: IncomingTransactionCompatibilityOptions;

  /**
   * Callback to determine whether gas fee updates should be enabled for a given transaction.
   * Returns true to enable updates, false to disable them.
   */
  isAutomaticGasFeeUpdateEnabled?: (
    transactionMeta: TransactionMeta,
  ) => boolean;

  /** Whether simulation should return EIP-7702 gas fee tokens. */
  isEIP7702GasFeeTokensEnabled?: (
    transactionMeta: TransactionMeta,
  ) => Promise<boolean>;

  /** Whether the first time interaction check is enabled. */
  isFirstTimeInteractionEnabled?: () => boolean;

  /**
   * Whether an incomplete (approved or signed) transaction found in state at
   * startup should be left pending so another controller can resume it.
   * Called synchronously during construction. Defaults to false, which fails
   * the transaction.
   */
  isResumable?: (transactionMeta: TransactionMeta) => boolean;

  /** Whether new transactions will be automatically simulated. */
  isSimulationEnabled?: (transactionMeta?: TransactionMeta) => boolean;

  /** Whether a transaction only interacts with trusted contracts. */
  isTransactionTrusted?: (transactionMeta: TransactionMeta) => boolean;

  /** Whether timeout checking is enabled for a transaction. */
  isTimeoutEnabled?: (transactionMeta: TransactionMeta) => boolean;

  /** The controller messenger. */
  messenger: TransactionControllerMessenger;

  /** Public key used to validate EIP-7702 contract signatures in feature flags. */
  publicKeyEIP7702?: Hex;

  /** Initial state to set on this controller. */
  state?: Partial<TransactionControllerState>;

  testGasFeeFlows?: boolean;
  trace?: TraceCallback;

  /** The controller hooks. */
  hooks: {
    /** Additional logic to execute after adding a transaction. */
    afterAdd?: AfterAddHook;

    /**
     * Additional logic to execute before checking pending transactions.
     * Return false to prevent the broadcast of the transaction.
     */
    beforeCheckPendingTransaction?: (
      transactionMeta: TransactionMeta,
    ) => Promise<boolean>;

    /**
     * Additional logic to execute before publishing a transaction.
     * Return false to prevent the broadcast of the transaction.
     */
    beforePublish?: (transactionMeta: TransactionMeta) => Promise<boolean>;

    /**
     * Additional logic to execute before signing a transaction.
     */
    beforeSign?: BeforeSignHook;

    /** Alternate logic to publish a transaction. */
    publish?: (
      transactionMeta: TransactionMeta,
    ) => Promise<{ transactionHash: string }>;
    publishBatch?: PublishBatchHook;
  };
};

/**
 * The name of the {@link TransactionController}.
 */
const controllerName = 'TransactionController';

/**
 * The external actions available to the {@link TransactionController}.
 */
export type AllowedActions =
  | AccountsControllerGetSelectedAccountAction
  | AccountsControllerGetStateAction
  | ApprovalControllerAddRequestAction
  | GasFeeControllerFetchGasFeeEstimatesAction
  | KeyringControllerGetStateAction
  | KeyringControllerSignEip7702AuthorizationAction
  | KeyringControllerGetSigningPublicKeyAction
  | KeyringControllerSignMessageAction
  | KeyringControllerSignHashAction
  | KeyringControllerSignTransactionAction
  | NetworkControllerFindNetworkClientIdByChainIdAction
  | NetworkControllerGetEIP1559CompatibilityAction
  | NetworkControllerGetNetworkClientByIdAction
  | NetworkControllerGetNetworkClientRegistryAction
  | NetworkControllerGetStateAction
  | RemoteFeatureFlagControllerGetStateAction
  | SentinelApiServiceSimulateTransactionsAction;

/**
 * The external events available to the {@link TransactionController}.
 */
export type AllowedEvents =
  | AccountActivityServiceStatusChangedEvent
  | AccountActivityServiceTransactionUpdatedEvent
  | AccountsControllerSelectedAccountChangeEvent
  | BackendWebSocketServiceConnectionStateChangedEvent
  | NetworkControllerStateChangeEvent;

/**
 * Represents the `TransactionController:stateChange` event.
 */
export type TransactionControllerStateChangeEvent = ControllerStateChangeEvent<
  typeof controllerName,
  TransactionControllerState
>;

/**
 * Represents the `TransactionController:postTransactionBalanceUpdated` event.
 */
export type TransactionControllerPostTransactionBalanceUpdatedEvent = {
  type: `${typeof controllerName}:postTransactionBalanceUpdated`;
  payload: [
    {
      transactionMeta: TransactionMeta;
      approvalTransactionMeta?: TransactionMeta;
    },
  ];
};

/**
 * Represents the `TransactionController:speedUpTransactionAdded` event.
 */
export type TransactionControllerSpeedupTransactionAddedEvent = {
  type: `${typeof controllerName}:speedupTransactionAdded`;
  payload: [transactionMeta: TransactionMeta];
};

/**
 * Represents the `TransactionController:transactionApproved` event.
 */
export type TransactionControllerTransactionApprovedEvent = {
  type: `${typeof controllerName}:transactionApproved`;
  payload: [
    {
      transactionMeta: TransactionMeta;
      actionId?: string;
    },
  ];
};

/**
 * Represents the `TransactionController:transactionConfirmed` event.
 */
export type TransactionControllerTransactionConfirmedEvent = {
  type: `${typeof controllerName}:transactionConfirmed`;
  payload: [transactionMeta: TransactionMeta];
};

/**
 * Represents the `TransactionController:transactionDropped` event.
 */
export type TransactionControllerTransactionDroppedEvent = {
  type: `${typeof controllerName}:transactionDropped`;
  payload: [{ transactionMeta: TransactionMeta }];
};

/**
 * Represents the `TransactionController:transactionFailed` event.
 */
export type TransactionControllerTransactionFailedEvent = {
  type: `${typeof controllerName}:transactionFailed`;
  payload: [
    {
      actionId?: string;
      error: string;
      transactionMeta: TransactionMeta;
    },
  ];
};

/**
 * Represents the `TransactionController:transactionFinished` event.
 */
export type TransactionControllerTransactionFinishedEvent = {
  type: `${typeof controllerName}:transactionFinished`;
  payload: [transactionMeta: TransactionMeta];
};

/**
 * Represents the `TransactionController:transactionNewSwapApproval` event.
 */
export type TransactionControllerTransactionNewSwapApprovalEvent = {
  type: `${typeof controllerName}:transactionNewSwapApproval`;
  payload: [{ transactionMeta: TransactionMeta }];
};

/**
 * Represents the `TransactionController:transactionNewSwap` event.
 */
export type TransactionControllerTransactionNewSwapEvent = {
  type: `${typeof controllerName}:transactionNewSwap`;
  payload: [{ transactionMeta: TransactionMeta }];
};

/**
 * Represents the `TransactionController:transactionNewSwapApproval` event.
 */
export type TransactionControllerTransactionNewSwapAndSendEvent = {
  type: `${typeof controllerName}:transactionNewSwapAndSend`;
  payload: [{ transactionMeta: TransactionMeta }];
};

/**
 * Represents the `TransactionController:transactionPublishingSkipped` event.
 */
export type TransactionControllerTransactionPublishingSkipped = {
  type: `${typeof controllerName}:transactionPublishingSkipped`;
  payload: [transactionMeta: TransactionMeta];
};

/**
 * Represents the `TransactionController:transactionRejected` event.
 */
export type TransactionControllerTransactionRejectedEvent = {
  type: `${typeof controllerName}:transactionRejected`;
  payload: [
    {
      transactionMeta: TransactionMeta;
      actionId?: string;
    },
  ];
};

/**
 * Represents the `TransactionController:transactionStatusUpdated` event.
 */
export type TransactionControllerTransactionStatusUpdatedEvent = {
  type: `${typeof controllerName}:transactionStatusUpdated`;
  payload: [
    {
      transactionMeta: TransactionMeta;
    },
  ];
};

/**
 * Represents the `TransactionController:transactionSubmitted` event.
 */
export type TransactionControllerTransactionSubmittedEvent = {
  type: `${typeof controllerName}:transactionSubmitted`;
  payload: [
    {
      transactionMeta: TransactionMeta;
      actionId?: string;
    },
  ];
};

/**
 * Represents the `TransactionController:unapprovedTransactionAdded` event.
 */
export type TransactionControllerUnapprovedTransactionAddedEvent = {
  type: `${typeof controllerName}:unapprovedTransactionAdded`;
  payload: [transactionMeta: TransactionMeta];
};

/**
 * The internal events available to the {@link TransactionController}.
 */
export type TransactionControllerEvents =
  | TransactionControllerPostTransactionBalanceUpdatedEvent
  | TransactionControllerSpeedupTransactionAddedEvent
  | TransactionControllerStateChangeEvent
  | TransactionControllerTransactionApprovedEvent
  | TransactionControllerTransactionConfirmedEvent
  | TransactionControllerTransactionDroppedEvent
  | TransactionControllerTransactionFailedEvent
  | TransactionControllerTransactionFinishedEvent
  | TransactionControllerTransactionNewSwapApprovalEvent
  | TransactionControllerTransactionNewSwapEvent
  | TransactionControllerTransactionNewSwapAndSendEvent
  | TransactionControllerTransactionPublishingSkipped
  | TransactionControllerTransactionRejectedEvent
  | TransactionControllerTransactionStatusUpdatedEvent
  | TransactionControllerTransactionSubmittedEvent
  | TransactionControllerUnapprovedTransactionAddedEvent;

/**
 * The messenger of the {@link TransactionController}.
 */
export type TransactionControllerMessenger = Messenger<
  typeof controllerName,
  TransactionControllerActions | AllowedActions,
  TransactionControllerEvents | AllowedEvents
>;

/**
 * Possible states of the approve transaction step.
 */
export enum ApprovalState {
  Approved = 'approved',
  NotApproved = 'not-approved',
  SkippedViaBeforePublishHook = 'skipped-via-before-publish-hook',
}

/**
 * Get the default TransactionsController state.
 *
 * @returns The default TransactionsController state.
 */
function getDefaultTransactionControllerState(): TransactionControllerState {
  return {
    batchTransactionCounts: {},
    methodData: {},
    transactions: [],
    transactionBatches: [],
    lastFetchedBlockNumbers: {},
    submitHistory: [],
  };
}

// === MESSENGER ===

const MESSENGER_EXPOSED_METHODS = [
  'abortTransactionSigning',
  'addTransaction',
  'addTransactionBatch',
  'approveTransactionsWithSameNonce',
  'clearUnapprovedTransactions',
  'confirmExternalTransaction',
  'emulateNewTransaction',
  'emulateTransactionUpdate',
  'estimateGas',
  'estimateGasBatch',
  'estimateGasBuffered',
  'estimateGasFee',
  'failTransaction',
  'finalizeResumedTransaction',
  'getGasFeeTokens',
  'getLayer1GasFee',
  'getNonceLock',
  'getPQAccountAddress',
  'getPQAccountDeployParams',
  'getPQKeyringTypes',
  'getPQTypedMessageSigningRequest',
  'getSigner',
  'getTransactions',
  'handleMethodData',
  'isAtomicBatchSupported',
  'isKeyManagementTypedMessage',
  'setECDSAForced',
  'setPQRegistration',
  'setTransactionActive',
  'speedUpTransaction',
  'stopTransaction',
  'updateAtomicBatchData',
  'updateBatchTransactions',
  'updateCustodialTransaction',
  'updateEditableParams',
  'updatePreviousGasParams',
  'updateRequiredTransactionIds',
  'updateSecurityAlertResponse',
  'updateSelectedGasFeeToken',
  'updateTransaction',
  'updateTransactionMetadata',
  'updateTransactionGasFees',
  'wipeTransactions',
] as const;

/**
 * Controller responsible for submitting and managing transactions.
 */
export class TransactionController extends BaseController<
  typeof controllerName,
  TransactionControllerState,
  TransactionControllerMessenger
> {
  readonly #gasFeeFlows: GasFeeFlow[];

  readonly #internalEvents = new EventEmitter();

  readonly #layer1GasFeeFlows: Layer1GasFeeFlow[];

  readonly #methodDataHelper: MethodDataHelper;

  readonly #multichainTrackingHelper: MultichainTrackingHelper;

  readonly #options: Omit<TransactionControllerOptions, 'messenger' | 'state'>;

  readonly #pqKeyringTypesCache = new Map<string, string[]>();

  readonly #skipSimulationTransactionIds: Set<string> = new Set();

  readonly #simulationRequestTokens: Map<string, symbol> = new Map();

  #dependencies?: TransactionStageDependencies;

  /**
   * Constructs a TransactionController.
   *
   * @param options - The controller options.
   */
  constructor(options: TransactionControllerOptions) {
    const { hooks, messenger, state, ...remainingOptions } = options;

    super({
      name: controllerName,
      metadata,
      messenger,
      state: {
        ...getDefaultTransactionControllerState(),
        ...state,
      },
    });

    this.messenger = messenger;

    this.#options = {
      ...remainingOptions,
      getSavedGasFees: remainingOptions.getSavedGasFees?.bind(this),
      hooks: { ...hooks, beforeSign: hooks?.beforeSign?.bind(this) },
    };

    const findNetworkClientIdByChainId = (chainId: Hex): string => {
      return this.messenger.call(
        `NetworkController:findNetworkClientIdByChainId`,
        chainId,
      );
    };

    this.#multichainTrackingHelper = new MultichainTrackingHelper({
      findNetworkClientIdByChainId,
      getNetworkClientById: ((networkClientId: NetworkClientId) => {
        return this.messenger.call(
          `NetworkController:getNetworkClientById`,
          networkClientId,
        );
      }) as NetworkController['getNetworkClientById'],
      getNetworkClientRegistry: () =>
        this.messenger.call('NetworkController:getNetworkClientRegistry'),
      removePendingTransactionTrackerListeners:
        this.#removePendingTransactionTrackerListeners.bind(this),
      createNonceTracker: this.#createNonceTracker.bind(this),
      createPendingTransactionTracker:
        this.#createPendingTransactionTracker.bind(this),
      onNetworkStateChange: (listener): void => {
        this.messenger.subscribe('NetworkController:stateChange', listener);
      },
      onInitialized: (): void => {
        this.#checkForPendingTransactionAndStartPolling();
      },
    });

    this.#gasFeeFlows = this.#getGasFeeFlows();
    this.#layer1GasFeeFlows = this.#getLayer1GasFeeFlows();

    const gasFeePoller = new GasFeePoller({
      gasFeeFlows: this.#gasFeeFlows,
      getGasFeeControllerEstimates: (
        gasFeeOpts: FetchGasFeeEstimateOptions,
      ): Promise<GasFeeState> =>
        this.messenger.call(
          'GasFeeController:fetchGasFeeEstimates',
          gasFeeOpts,
        ),
      getTransactions: (): TransactionMeta[] => this.state.transactions,
      getTransactionBatches: (): TransactionBatchMeta[] =>
        this.state.transactionBatches,
      layer1GasFeeFlows: this.#layer1GasFeeFlows,
      messenger: this.messenger,
      onStateChange: (listener): void => {
        this.messenger.subscribe('TransactionController:stateChange', listener);
      },
    });

    gasFeePoller.hub.on(
      'transaction-updated',
      this.#onGasFeePollerTransactionUpdate.bind(this),
    );

    gasFeePoller.hub.on(
      'transaction-batch-updated',
      this.#onGasFeePollerTransactionBatchUpdate.bind(this),
    );

    this.#methodDataHelper = new MethodDataHelper({
      messenger: this.messenger,
      getState: (): Record<string, MethodData> => this.state.methodData,
    });

    this.#methodDataHelper.hub.on(
      'update',
      ({ fourBytePrefix, methodData }) => {
        this.update((_state) => {
          _state.methodData[fourBytePrefix] = methodData;
        });
      },
    );

    // when transactionsController state changes
    // check for pending transactions and start polling if there are any
    this.messenger.subscribe(
      'TransactionController:stateChange',
      this.#checkForPendingTransactionAndStartPolling,
    );

    // eslint-disable-next-line no-new
    new ResimulateHelper({
      simulateTransaction: this.#updateSimulationData.bind(this),
      onTransactionsUpdate: (listener): void => {
        this.messenger.subscribe(
          'TransactionController:stateChange',
          listener,
          (controllerState) => controllerState.transactions,
        );
      },
      getTransactions: (): TransactionMeta[] => this.state.transactions,
    });

    this.#onBootCleanup();
    this.#checkForPendingTransactionAndStartPolling();
    this.#registerActionHandlers();
  }

  /**
   * Stops polling and removes listeners to prepare the controller for garbage collection.
   */
  destroy(): void {
    this.#stopAllTracking();
  }

  /**
   * @deprecated Incoming transaction support has been removed. This method is retained as a no-op for backwards compatibility.
   */
  startIncomingTransactionPolling(): void {
    noop();
  }

  /**
   * @deprecated Incoming transaction support has been removed. This method is retained as a no-op for backwards compatibility.
   */
  stopIncomingTransactionPolling(): void {
    noop();
  }

  /**
   * Handle new method data request.
   *
   * @param fourBytePrefix - The method prefix.
   * @param networkClientId - The ID of the network client used to fetch the method data.
   * @returns The method data object corresponding to the given signature prefix.
   */
  async handleMethodData(
    fourBytePrefix: string,
    networkClientId: NetworkClientId,
  ): Promise<MethodData> {
    return this.#methodDataHelper.lookup(fourBytePrefix, networkClientId);
  }

  /**
   * Add a batch of transactions to be submitted after approval.
   *
   * @param request - Request object containing the transactions to add.
   * @returns Result object containing the generated batch ID.
   */
  async addTransactionBatch(
    request: TransactionBatchRequest,
  ): Promise<TransactionBatchResult> {
    const { blockTracker } = this.messenger.call(
      `NetworkController:getNetworkClientById`,
      request.networkClientId,
    );

    const {
      getSimulationConfig = DEFAULT_GET_SIMULATION_CONFIG,
      hooks,
      isSimulationEnabled = DEFAULT_IS_SIMULATION_ENABLED,
      publicKeyEIP7702,
    } = this.#options;

    return await addTransactionBatch({
      addTransaction: this.addTransaction.bind(this),
      estimateGas: this.estimateGas.bind(this),
      getGasFeeEstimates: (options) =>
        this.messenger.call('GasFeeController:fetchGasFeeEstimates', options),
      getInternalAccounts: this.#getInternalAccounts.bind(this),
      getSimulationConfig,
      getPendingTransactionTracker: (networkClientId: NetworkClientId) =>
        this.#createPendingTransactionTracker({
          blockTracker,
          networkClientId,
        }),
      getTransaction: (transactionId) =>
        this.#getTransactionOrThrow(transactionId),
      isSimulationEnabled,
      messenger: this.messenger,
      publishBatchHook: hooks?.publishBatch,
      publicKeyEIP7702,
      publishTransaction: (transactionMeta: TransactionMeta) =>
        this.#publishTransaction(transactionMeta) as Promise<Hex>,
      request,
      signTransaction: (transactionMeta) =>
        signTransactionMeta(
          this.#getConstructorOptions(),
          this.#getDependencies(),
          transactionMeta,
        ),
      update: this.update.bind(this),
      updateTransaction: this.#updateTransactionInternal.bind(this),
    });
  }

  /**
   * Determine which chains support atomic batch transactions with the given account address.
   *
   * @param request - Request object containing the account address and other parameters.
   * @returns  Result object containing the supported chains and related information.
   */
  async isAtomicBatchSupported(
    request: IsAtomicBatchSupportedRequest,
  ): Promise<IsAtomicBatchSupportedResult> {
    return isAtomicBatchSupported({
      ...request,
      messenger: this.messenger,
      publicKeyEIP7702: this.#options.publicKeyEIP7702,
    });
  }

  /**
   * Get the key signing for an account on a network, such as the
   * post-quantum key that is the EIP-8130 Keystore actor of an EOA.
   *
   * @param request - Request.
   * @returns Signer.
   */
  async getSigner(request: GetSignerRequest): Promise<TransactionSigner> {
    const { chainId } = this.messenger.call(
      'NetworkController:getNetworkClientById',
      request.networkClientId,
    ).configuration;

    return await getTransactionSigner({
      messenger: this.messenger,
      transactionMeta: {
        chainId,
        networkClientId: request.networkClientId,
        txParams: { from: request.from },
      } as TransactionMeta,
    });
  }

  /**
   * EXPERIMENTAL. Get the address of the post-quantum account of a key, which
   * keyrings use as the address of their accounts.
   *
   * @param request - Request.
   * @param request.keyringType - Type of the keyring holding the key.
   * @param request.publicKey - Public key.
   * @returns Account address.
   */
  getPQAccountAddress(request: { keyringType: string; publicKey: Hex }): Hex {
    return getPQAccountAddress(request);
  }

  /**
   * EXPERIMENTAL. Get the parameters of a transaction deploying the
   * post-quantum account of a key, sent by another account, such as one
   * funding the deployment on chains whose mempool validation gas caps are
   * too low for the account to deploy itself in its first transaction.
   *
   * @param request - Request.
   * @param request.keyringType - Type of the keyring holding the key.
   * @param request.publicKey - Public key.
   * @returns Recipient and data of the deploy transaction.
   */
  getPQAccountDeployParams(request: { keyringType: string; publicKey: Hex }): {
    data: Hex;
    to: Hex;
  } {
    return getPQAccountDeployParams(request);
  }

  /**
   * EXPERIMENTAL. Get the types of the post-quantum keyrings whose keys a
   * chain supports.
   *
   * @param request - Request.
   * @param request.chainId - Chain ID.
   * @param request.isAccount - Whether to get the keyrings of post-quantum
   * accounts, rather than of keys registered by EIP-7702 upgrades.
   * @returns Supported keyring types.
   */
  async getPQKeyringTypes({
    chainId,
    isAccount = false,
  }: {
    chainId: Hex;
    isAccount?: boolean;
  }): Promise<string[]> {
    const cacheKey = `${chainId}:${isAccount}`;
    const cached = this.#pqKeyringTypesCache.get(cacheKey);

    if (cached) {
      return cached;
    }

    const keyringTypes = await getPQKeyringTypes({
      chainId,
      getCode: async (address) =>
        (await rpcRequest({
          chainId,
          messenger: this.messenger,
          method: 'eth_getCode',
          params: [address, 'latest'],
        })) as Hex,
      isAccount,
    });

    // Not caching unsupported chains, in case the RPC request was flaky.
    if (keyringTypes.length) {
      this.#pqKeyringTypesCache.set(cacheKey, keyringTypes);
    }

    return keyringTypes;
  }

  /**
   * EXPERIMENTAL. Whether EIP-712 typed data requested by a dApp would manage
   * the keys of the signing account, such as replacing its signers, so must
   * be rejected.
   *
   * @param request - Request.
   * @param request.data - Typed data.
   * @param request.from - Signing account.
   * @returns True if the typed data manages the account's keys.
   */
  isKeyManagementTypedMessage({
    data,
    from,
  }: {
    data: unknown;
    from: string;
  }): boolean {
    return isPQKeyManagementTypedData({ account: from, data });
  }

  /**
   * EXPERIMENTAL. Set whether an unapproved EIP-7702 upgrade transaction also
   * registers a post-quantum key of the account as its only signer, so that
   * later transactions are sent as post-quantum transactions.
   *
   * The keyring of the key must exist.
   *
   * @param request - Request.
   * @param request.disableECDSA - Whether to also permanently disable the
   * account's ECDSA authority. Ignored unless a key is registered.
   * @param request.keyringType - Type of the keyring holding the key, or
   * undefined to not register a key.
   * @param request.transactionId - ID of the upgrade transaction.
   */
  async setPQRegistration({
    disableECDSA = false,
    keyringType,
    transactionId,
  }: {
    disableECDSA?: boolean;
    keyringType?: string;
    transactionId: string;
  }): Promise<void> {
    const transactionMeta = this.#getTransactionOrThrow(transactionId);
    const { networkClientId } = transactionMeta;
    const from = transactionMeta.txParams.from as Hex;

    const txParams = await getPQRegistrationParams({
      disableECDSA,
      estimateGas: async (params) =>
        (await this.estimateGasBuffered(params, undefined, networkClientId))
          .gas as Hex,
      getCode: async (address) =>
        (await rpcRequest({
          messenger: this.messenger,
          method: 'eth_getCode',
          networkClientId,
          params: [address, 'latest'],
        })) as Hex,
      getPublicKey: async (type) =>
        await this.messenger.call('KeyringController:getSigningPublicKey', {
          from,
          keyringType: type,
        }),
      keyringType,
      signHash: async (hash, type) =>
        await this.messenger.call('KeyringController:signHash', {
          from,
          hash,
          keyringType: type,
        }),
      transactionMeta: transactionMeta as TransactionMeta,
    });

    if (!txParams) {
      return;
    }

    const latestTransactionMeta = this.#getTransactionOrThrow(transactionId);

    this.updateTransaction(
      {
        ...latestTransactionMeta,
        txParams: {
          ...latestTransactionMeta.txParams,
          authorizationList: txParams.authorizationList,
          data: txParams.data,
          gas: txParams.gas,
          to: txParams.to,
        },
      },
      'TransactionController#setPQRegistration',
    );
  }

  /**
   * EXPERIMENTAL. Get what the post-quantum key of an EOA signs for the
   * EIP-712 hash of typed data, if the account's signer is the key and it
   * disabled its ECDSA authority, on frame chains. The signature is the
   * prefix returned followed by the key's signature of the hash returned.
   *
   * @param request - Request.
   * @param request.from - Signing account.
   * @param request.hash - EIP-712 hash of the typed data.
   * @param request.networkClientId - ID of the network client of the chain.
   * @returns The hash for the key to sign, the type of the keyring holding
   * the key and the signature prefix, or undefined if the account does not
   * sign with a post-quantum key.
   */
  async getPQTypedMessageSigningRequest({
    from,
    hash,
    networkClientId,
  }: {
    from: Hex;
    hash: Hex;
    networkClientId: NetworkClientId;
  }): Promise<PQTypedMessageSigningRequest | undefined> {
    const { chainId } = this.messenger.call(
      'NetworkController:getNetworkClientById',
      networkClientId,
    ).configuration;

    if (getPQTransactionType(chainId) !== PQTransactionType.EIP8141) {
      return undefined;
    }

    return getPQTypedMessageSigningRequest({
      account: from,
      chainId,
      hash,
      signer: await this.getSigner({ from, networkClientId }),
    });
  }

  /**
   * EXPERIMENTAL. Set whether an unapproved transaction is signed with the
   * account's ECDSA key as a standard transaction, even if the account would
   * otherwise send a post-quantum transaction.
   *
   * @param request - Request.
   * @param request.enabled - Whether to force ECDSA signing.
   * @param request.transactionId - ID of the transaction.
   */
  setECDSAForced({
    enabled,
    transactionId,
  }: {
    enabled: boolean;
    transactionId: string;
  }): void {
    this.#updateTransactionInternal({ transactionId }, (transactionMeta) => {
      transactionMeta.isECDSAForced = enabled;
    });
  }

  /**
   * Add a new unapproved transaction to state. Parameters will be validated, a
   * unique transaction ID will be generated, and `gas` and `gasPrice` will be calculated
   * if not provided. A `<tx.id>:unapproved` hub event will be emitted once added.
   *
   * @param txParams - Standard parameters for an Ethereum transaction.
   * @param options - Additional options to control how the transaction is added.
   * @returns Object containing a promise resolving to the transaction hash if approved.
   */
  async addTransaction(
    txParams: TransactionParams,
    options: AddTransactionOptions,
  ): Promise<Result> {
    return await addTransaction({
      addTransactionRequest: { options, txParams },
      constructorOptions: this.#getConstructorOptions(),
      dependencies: this.#getDependencies(),
    });
  }

  /**
   * Attempts to cancel a transaction based on its ID by setting its status to "rejected"
   * and emitting a `<tx.id>:finished` hub event.
   *
   * @param transactionId - The ID of the transaction to cancel.
   * @param gasValues - The gas values to use for the cancellation transaction.
   * @param options - The options for the cancellation transaction.
   * @param options.actionId - Unique ID persisted on transaction metadata.
   * @param options.estimatedBaseFee - The estimated base fee of the transaction.
   */
  async stopTransaction(
    transactionId: string,
    gasValues?: GasPriceValue | FeeMarketEIP1559Values,
    {
      estimatedBaseFee,
      actionId,
    }: { estimatedBaseFee?: string; actionId?: string } = {},
  ): Promise<void> {
    await this.#retryTransaction({
      actionId,
      estimatedBaseFee,
      gasValues,
      label: 'cancel',
      rate: CANCEL_RATE,
      transactionId,
      transactionType: TransactionType.cancel,
      prepareTransactionParams: (txParams) => {
        delete txParams.data;
        txParams.to = txParams.from;
        txParams.value = '0x0';
      },
      afterSubmit: (newTransactionMeta) => {
        this.messenger.publish(
          `${controllerName}:transactionFinished`,
          newTransactionMeta,
        );

        this.#internalEvents.emit(
          `${newTransactionMeta.id}:finished`,
          newTransactionMeta,
        );
      },
    });
  }

  /**
   * Attempts to speed up a transaction increasing transaction gasPrice by ten percent.
   *
   * @param transactionId - The ID of the transaction to speed up.
   * @param gasValues - The gas values to use for the speed up transaction.
   * @param options - The options for the speed up transaction.
   * @param options.actionId - Unique ID persisted on transaction metadata.
   * @param options.estimatedBaseFee - The estimated base fee of the transaction.
   */
  async speedUpTransaction(
    transactionId: string,
    gasValues?: GasPriceValue | FeeMarketEIP1559Values,
    {
      actionId,
      estimatedBaseFee,
    }: { actionId?: string; estimatedBaseFee?: string } = {},
  ): Promise<void> {
    await this.#retryTransaction({
      actionId,
      estimatedBaseFee,
      gasValues,
      label: 'speed up',
      rate: SPEED_UP_RATE,
      transactionId,
      transactionType: TransactionType.retry,
      afterSubmit: (newTransactionMeta) => {
        this.messenger.publish(
          `${controllerName}:speedupTransactionAdded`,
          newTransactionMeta,
        );
      },
    });
  }

  async #retryTransaction({
    actionId,
    afterSubmit,
    estimatedBaseFee,
    gasValues,
    label,
    prepareTransactionParams,
    rate,
    transactionId,
    transactionType,
  }: {
    actionId?: string;
    afterSubmit?: (transactionMeta: TransactionMeta) => void;
    estimatedBaseFee?: string;
    gasValues?: GasPriceValue | FeeMarketEIP1559Values;
    label: string;
    prepareTransactionParams?: (txParams: TransactionParams) => void;
    rate: number;
    transactionId: string;
    transactionType: TransactionType;
  }): Promise<void> {
    if (gasValues) {
      // Not good practice to reassign a parameter but temporarily avoiding a larger refactor.
      // eslint-disable-next-line no-param-reassign
      gasValues = normalizeGasFeeValues(gasValues);
      validateGasValues(gasValues);
    }

    log(`Creating ${label} transaction`, transactionId, gasValues);

    const transactionMeta = this.#getTransaction(transactionId);
    /* istanbul ignore next */
    if (!transactionMeta) {
      return;
    }

    const newTxParams: TransactionParams =
      getTransactionParamsWithIncreasedGasFee(
        transactionMeta.txParams,
        rate,
        gasValues,
      );

    prepareTransactionParams?.(newTxParams);

    const unsignedEthTx = prepareTransaction(
      transactionMeta.chainId,
      newTxParams,
    );

    const signedTxData = await this.messenger.call(
      'KeyringController:signTransaction',
      unsignedEthTx,
      transactionMeta.txParams.from,
    );

    const transactionMetaWithRsv = updateTransactionMetaRSV(
      transactionMeta,
      signedTxData,
    );

    const rawTx = serializeTransaction(transactionMeta.chainId, signedTxData);
    const newFee = newTxParams.maxFeePerGas ?? newTxParams.gasPrice;

    const oldFee = newTxParams.maxFeePerGas
      ? transactionMetaWithRsv.txParams.maxFeePerGas
      : transactionMetaWithRsv.txParams.gasPrice;

    log(`Submitting ${label} transaction`, {
      oldFee,
      newFee,
      txParams: newTxParams,
    });

    const newTransactionMeta = {
      ...transactionMetaWithRsv,
      actionId,
      estimatedBaseFee,
      id: random(),
      originalGasEstimate: transactionMeta.txParams.gas,
      originalType: transactionMeta.type,
      rawTx,
      time: Date.now(),
      txParams: newTxParams,
      type: transactionType,
    };

    const hash = await this.#publishTransactionForRetry({
      ...newTransactionMeta,
      origin: label,
    });

    newTransactionMeta.hash = hash;

    this.#addMetadata(newTransactionMeta);

    // speedUpTransaction has no approval request, so we assume the user has already approved the transaction
    this.messenger.publish(`${controllerName}:transactionApproved`, {
      transactionMeta: newTransactionMeta,
      actionId,
    });

    this.messenger.publish(`${controllerName}:transactionSubmitted`, {
      transactionMeta: newTransactionMeta,
      actionId,
    });

    afterSubmit?.(newTransactionMeta);
  }

  /**
   * Estimates required gas for a given transaction.
   *
   * @param transaction - The transaction to estimate gas for.
   * @param networkClientId - The network client id to use for the estimate.
   * @param options - Additional options for the estimate.
   * @param options.ignoreDelegationSignatures - Ignore signature errors if submitting delegations to the DelegationManager.
   * @returns The gas and gas price.
   */
  async estimateGas(
    transaction: TransactionParams,
    networkClientId: NetworkClientId,
    {
      ignoreDelegationSignatures,
    }: {
      ignoreDelegationSignatures?: boolean;
    } = {},
  ): Promise<{
    gas: string;
    simulationFails: TransactionMeta['simulationFails'];
  }> {
    const {
      getSimulationConfig = DEFAULT_GET_SIMULATION_CONFIG,
      isSimulationEnabled = DEFAULT_IS_SIMULATION_ENABLED,
    } = this.#options;

    const { estimatedGas, simulationFails } = await estimateGas({
      ignoreDelegationSignatures,
      isSimulationEnabled: isSimulationEnabled(),
      getSimulationConfig,
      messenger: this.messenger,
      networkClientId,
      txParams: transaction,
    });

    return { gas: estimatedGas, simulationFails };
  }

  /**
   * Estimates required gas for a batch of transactions.
   *
   * @param request - Request object.
   * @param request.chainId - Chain ID of the transactions.
   * @param request.from - Address of the sender.
   * @param request.transactions - Array of transactions within a batch request.
   * @returns Object containing the gas limit.
   */
  async estimateGasBatch({
    chainId,
    from,
    transactions,
  }: {
    chainId: Hex;
    from: Hex;
    transactions: BatchTransactionParams[];
  }): Promise<EstimateGasBatchResult> {
    const { getSimulationConfig = DEFAULT_GET_SIMULATION_CONFIG } =
      this.#options;

    return estimateGasBatch({
      from,
      getSimulationConfig,
      isAtomicBatchSupported: this.isAtomicBatchSupported.bind(this),
      messenger: this.messenger,
      networkClientId: getNetworkClientId({
        messenger: this.messenger,
        chainId,
      }),
      transactions,
    });
  }

  /**
   * Estimates gas for a transaction and applies a buffer.
   *
   * If `multiplier` is `undefined`, the buffer is resolved from the
   * `confirmations_gas_buffer` feature flags for the network and transaction
   * shape, as in the controller's own gas estimation.
   *
   * `simulationFails` does not disable the buffer, unlike the controller's own
   * gas estimation. When estimation fails, `estimatedGas` is the fallback (a
   * fixed value or a percentage of the block gas limit, capped by the chain's
   * `maxGasLimit`); buffering it keeps callers that size amounts from the
   * estimate conservative.
   *
   * @param transaction - The transaction parameters to estimate.
   * @param multiplier - The buffer multiplier, or `undefined` to resolve it
   * from feature flags.
   * @param networkClientId - The network client to estimate on.
   * @returns The gas estimate after buffering, and the simulation failure if
   * the estimate failed.
   */
  async estimateGasBuffered(
    transaction: TransactionParams,
    multiplier: number | undefined,
    networkClientId: NetworkClientId,
  ): Promise<{
    gas: string;
    simulationFails: TransactionMeta['simulationFails'];
  }> {
    const {
      getSimulationConfig = DEFAULT_GET_SIMULATION_CONFIG,
      isSimulationEnabled = DEFAULT_IS_SIMULATION_ENABLED,
    } = this.#options;

    const { blockGasLimit, estimatedGas, isUpgradeWithData, simulationFails } =
      await estimateGas({
        isSimulationEnabled: isSimulationEnabled(),
        getSimulationConfig,
        messenger: this.messenger,
        networkClientId,
        txParams: transaction,
      });

    const gas = addGasBuffer(
      estimatedGas,
      blockGasLimit,
      multiplier ??
        this.#getGasEstimateBuffer(isUpgradeWithData, networkClientId),
    );

    return {
      gas,
      simulationFails,
    };
  }

  /**
   * Resolves the `confirmations_gas_buffer` value from the network client's
   * chain ID and type, and whether the transaction is an upgrade with data,
   * using the same flags as the controller's own gas estimation.
   *
   * @param isUpgradeWithData - Whether the transaction is an EIP-7702 upgrade
   * with data, as returned by `estimateGas`.
   * @param networkClientId - The network client to resolve the buffer for.
   * @returns The gas estimate buffer.
   */
  #getGasEstimateBuffer(
    isUpgradeWithData: boolean,
    networkClientId: NetworkClientId,
  ): number {
    const networkClient = this.#multichainTrackingHelper.getNetworkClient({
      networkClientId,
    });

    return getGasEstimateBufferFromFlags({
      chainId: networkClient.configuration.chainId,
      isCustomRPC: this.#isCustomNetwork(networkClient),
      isUpgradeWithData,
      messenger: this.messenger,
    });
  }

  /**
   * Updates an existing transaction in state.
   *
   * @param transactionMeta - The new transaction to store in state.
   * @param note - A note or update reason to be logged.
   */
  updateTransaction(transactionMeta: TransactionMeta, note: string): void {
    const { id: transactionId } = transactionMeta;

    this.#updateTransactionInternal({ transactionId }, () => ({
      ...transactionMeta,
    }));

    log('Transaction updated', { transactionId, note });
  }

  /**
   * Updates transaction metadata.
   *
   * @param options - Update options.
   * @param options.transactionId - ID of the transaction to update.
   * @param options.callback - Function that mutates the transaction metadata.
   * @param options.skipResimulate - Whether to skip automatic re-simulation.
   * @returns The updated transaction metadata.
   */
  updateTransactionMetadata({
    transactionId,
    callback,
    skipResimulate = false,
  }: {
    transactionId: string;
    callback: (transactionMeta: TransactionMeta) => void;
    skipResimulate?: boolean;
  }): Readonly<TransactionMeta> {
    return this.#updateTransactionInternal(
      { transactionId, skipResimulateCheck: skipResimulate },
      (transactionMeta) => {
        callback(transactionMeta);
      },
    );
  }

  /**
   * Mark a transaction as failed, transitioning it through the standard failure
   * path.
   *
   * Unlike `updateTransaction`, this emits the transaction lifecycle events
   * (`transactionFailed`, `transactionStatusUpdated`, `transactionFinished`), so
   * downstream subscribers such as the bridge status controller and metrics are
   * notified. Intended for callers that finalize a transaction out-of-band, for
   * example the smart transactions controller when the relay cancels a smart
   * transaction that never landed on chain.
   *
   * @param transactionId - The ID of the transaction to mark as failed.
   * @param error - The error describing why the transaction failed.
   */
  failTransaction(transactionId: string, error: Error): void {
    const transactionMeta = this.#getTransactionOrThrow(transactionId);
    this.#failTransaction(transactionMeta, error);
  }

  /**
   * Marks a pending resumed transaction as submitted, using the same
   * event path as a normal publish. Only valid when the transaction is
   * in `approved` or `signed` status; throws otherwise.
   *
   * @param transactionId - ID of the transaction to finalise.
   * @param transactionHash - On-chain hash returned by the resuming controller.
   */
  finalizeResumedTransaction(
    transactionId: string,
    transactionHash: string,
  ): void {
    const transactionMeta = this.#getTransactionOrThrow(transactionId);

    if (
      transactionMeta.status !== TransactionStatus.approved &&
      transactionMeta.status !== TransactionStatus.signed
    ) {
      throw new Error(
        `Cannot finalize resumed transaction ${transactionId}: status is ${transactionMeta.status}`,
      );
    }

    markTransactionSubmitted(this.#getDependencies(), {
      hash: transactionHash,
      transactionId,
    });
  }

  /**
   * Update the security alert response for a transaction.
   *
   * @param transactionId - ID of the transaction.
   * @param securityAlertResponse - The new security alert response for the transaction.
   */
  updateSecurityAlertResponse(
    transactionId: string,
    securityAlertResponse: SecurityAlertResponse,
  ): void {
    if (!securityAlertResponse) {
      throw new Error(
        'updateSecurityAlertResponse: securityAlertResponse should not be null',
      );
    }
    const transactionMeta = this.#getTransaction(transactionId);
    if (!transactionMeta) {
      throw new Error(
        `Cannot update security alert response as no transaction metadata found`,
      );
    }
    const updatedTransactionMeta = {
      ...transactionMeta,
      securityAlertResponse,
    };
    this.updateTransaction(
      updatedTransactionMeta,
      `${controllerName}:updatesecurityAlertResponse - securityAlertResponse updated`,
    );
  }

  /**
   * Remove transactions from state.
   *
   * @param options - The options bag.
   * @param options.address - Remove transactions from this account only. Defaults to all accounts.
   * @param options.chainId - Remove transactions for the specified chain only. Defaults to all chains.
   */
  wipeTransactions({
    address,
    chainId,
  }: {
    address?: string;
    chainId?: string;
  } = {}): void {
    if (!chainId && !address) {
      this.update((state) => {
        state.transactions = [];
      });

      return;
    }

    const newTransactions = this.state.transactions.filter(
      ({ chainId: txChainId, txParams, type }) => {
        const isMatchingNetwork = !chainId || chainId === txChainId;

        if (!isMatchingNetwork) {
          return true;
        }

        const isMatchingAddress =
          !address ||
          txParams.from?.toLowerCase() === address.toLowerCase() ||
          (type === TransactionType.incoming &&
            txParams.to?.toLowerCase() === address.toLowerCase());

        return !isMatchingAddress;
      },
    );

    this.update((state) => {
      state.transactions = this.#trimTransactionsForState(newTransactions);
    });
  }

  /**
   * @deprecated No longer used. Kept only to avoid breaking changes. It now performs no operations.
   * @param transactionID - The ID of the transaction to update.
   * @param _currentSendFlowHistoryLength - The length of the current sendFlowHistory array.
   * @param _sendFlowHistoryToAdd - The sendFlowHistory entries to add.
   * @returns The transactionMeta.
   */
  updateTransactionSendFlowHistory(
    transactionID: string,
    _currentSendFlowHistoryLength: number,
    _sendFlowHistoryToAdd: SendFlowHistoryEntry[],
  ): TransactionMeta {
    // Return the transaction unchanged
    return this.#getTransactionOrThrow(transactionID);
  }

  /**
   * Adds external provided transaction to state as confirmed transaction.
   *
   * @param transactionMeta - TransactionMeta to add transactions.
   * @param transactionReceipt - TransactionReceipt of the external transaction.
   * @param baseFeePerGas - Base fee per gas of the external transaction.
   */
  async confirmExternalTransaction(
    transactionMeta: TransactionMeta,
    transactionReceipt: TransactionReceipt,
    baseFeePerGas: Hex,
  ): Promise<void> {
    // Run validation and add external transaction to state.
    const newTransactionMeta = this.#addExternalTransaction(transactionMeta);

    try {
      const transactionId = newTransactionMeta.id;

      // Make sure status is confirmed and define gasUsed as in receipt.
      const updatedTransactionMeta = {
        ...newTransactionMeta,
        status: TransactionStatus.confirmed as const,
        txReceipt: transactionReceipt,
      };
      if (baseFeePerGas) {
        updatedTransactionMeta.baseFeePerGas = baseFeePerGas;
      }

      // Update same nonce local transactions as dropped and define replacedBy properties.
      this.#markNonceDuplicatesDropped(transactionId);

      // Update external provided transaction with updated gas values and confirmed status.
      this.updateTransaction(
        updatedTransactionMeta,
        `${controllerName}:confirmExternalTransaction - Add external transaction`,
      );
      this.#onTransactionStatusChange(updatedTransactionMeta);

      // Intentional given potential duration of process.
      this.#updatePostBalance(updatedTransactionMeta).catch((error) => {
        /* istanbul ignore next */
        log('Error while updating post balance', error);
        throw error;
      });

      this.messenger.publish(
        `${controllerName}:transactionConfirmed`,
        updatedTransactionMeta,
      );
    } catch (error) {
      console.error('Failed to confirm external transaction', error);
    }
  }

  /**
   * Update the gas values of a transaction.
   *
   * @param transactionId - The ID of the transaction to update.
   * @param gasValues - Gas values to update.
   * @param gasValues.gas - Same as transaction.gasLimit.
   * @param gasValues.gasLimit - Maxmimum number of units of gas to use for this transaction.
   * @param gasValues.gasPrice - Price per gas for legacy transactions.
   * @param gasValues.maxPriorityFeePerGas - Maximum amount per gas to give to validator as incentive.
   * @param gasValues.maxFeePerGas - Maximum amount per gas to pay for the transaction, including the priority fee.
   * @param gasValues.estimateUsed - Which estimate level was used.
   * @param gasValues.estimateSuggested - Which estimate level that the API suggested.
   * @param gasValues.defaultGasEstimates - The default estimate for gas.
   * @param gasValues.originalGasEstimate - Original estimate for gas.
   * @param gasValues.userEditedGasLimit - The gas limit supplied by user.
   * @param gasValues.userFeeLevel - Estimate level user selected.
   * @returns The updated transactionMeta.
   */
  updateTransactionGasFees(
    transactionId: string,
    {
      defaultGasEstimates,
      estimateUsed,
      estimateSuggested,
      gas,
      gasLimit,
      gasPrice,
      maxPriorityFeePerGas,
      maxFeePerGas,
      originalGasEstimate,
      userEditedGasLimit,
      userFeeLevel: userFeeLevelParam,
    }: {
      defaultGasEstimates?: string;
      estimateUsed?: string;
      estimateSuggested?: string;
      gas?: string;
      gasLimit?: string;
      gasPrice?: string;
      maxPriorityFeePerGas?: string;
      maxFeePerGas?: string;
      originalGasEstimate?: string;
      userEditedGasLimit?: boolean;
      userFeeLevel?: string;
    },
  ): TransactionMeta {
    const transactionMeta = this.#getTransaction(transactionId);

    if (!transactionMeta) {
      throw new Error(
        `Cannot update transaction as no transaction metadata found`,
      );
    }

    validateIfTransactionUnapprovedOrSubmitted(
      transactionMeta,
      'updateTransactionGasFees',
    );

    const {
      isAutomaticGasFeeUpdateEnabled:
        getIsAutomaticGasFeeUpdateEnabled = DEFAULT_IS_AUTOMATIC_GAS_FEE_UPDATE_ENABLED,
    } = this.#options;

    const clonedTransactionMeta = cloneDeep(transactionMeta);
    const isTransactionGasFeeEstimatesExists = transactionMeta.gasFeeEstimates;
    const isAutomaticGasFeeUpdateEnabled =
      getIsAutomaticGasFeeUpdateEnabled(transactionMeta);
    const userFeeLevel = userFeeLevelParam as GasFeeEstimateLevelType;
    const isOneOfFeeLevelSelected =
      Object.values(GasFeeEstimateLevel).includes(userFeeLevel);
    const shouldUpdateTxParamsGasFees =
      isTransactionGasFeeEstimatesExists &&
      isAutomaticGasFeeUpdateEnabled &&
      isOneOfFeeLevelSelected;

    if (shouldUpdateTxParamsGasFees) {
      updateTransactionGasEstimates({
        txMeta: clonedTransactionMeta,
        userFeeLevel,
      });
    }

    const txParamsUpdate = {
      gas,
      gasLimit,
    };

    if (shouldUpdateTxParamsGasFees) {
      // Get updated values from clonedTransactionMeta if we're using automated fee updates
      Object.assign(txParamsUpdate, {
        gasPrice: clonedTransactionMeta.txParams.gasPrice,
        maxPriorityFeePerGas:
          clonedTransactionMeta.txParams.maxPriorityFeePerGas,
        maxFeePerGas: clonedTransactionMeta.txParams.maxFeePerGas,
      });
    } else {
      Object.assign(txParamsUpdate, {
        gasPrice,
        maxPriorityFeePerGas,
        maxFeePerGas,
      });
    }

    const transactionGasFees = {
      txParams: pickBy(txParamsUpdate),
      defaultGasEstimates,
      estimateUsed,
      estimateSuggested,
      originalGasEstimate,
      userEditedGasLimit,
      userFeeLevel,
    };

    const filteredTransactionGasFees = pickBy(transactionGasFees);

    this.#updateTransactionInternal(
      {
        transactionId,
        skipResimulateCheck: true,
      },
      (draftTxMeta) => {
        const { txParams, ...otherProps } = filteredTransactionGasFees;
        Object.assign(draftTxMeta, otherProps);
        if (txParams) {
          Object.assign(draftTxMeta.txParams, txParams);
        }
      },
    );

    return this.#getTransaction(transactionId) as TransactionMeta;
  }

  /**
   * Update the previous gas values of a transaction.
   *
   * @param transactionId - The ID of the transaction to update.
   * @param previousGas - Previous gas values to update.
   * @param previousGas.gasLimit - Maximum number of units of gas to use for this transaction.
   * @param previousGas.maxFeePerGas - Maximum amount per gas to pay for the transaction, including the priority fee.
   * @param previousGas.maxPriorityFeePerGas - Maximum amount per gas to give to validator as incentive.
   * @returns The updated transactionMeta.
   */
  updatePreviousGasParams(
    transactionId: string,
    {
      gasLimit,
      maxFeePerGas,
      maxPriorityFeePerGas,
    }: {
      gasLimit?: string;
      maxFeePerGas?: string;
      maxPriorityFeePerGas?: string;
    },
  ): TransactionMeta {
    const transactionMeta = this.#getTransaction(transactionId);

    if (!transactionMeta) {
      throw new Error(
        `Cannot update transaction as no transaction metadata found`,
      );
    }

    validateIfTransactionUnapprovedOrSubmitted(
      transactionMeta,
      'updatePreviousGasParams',
    );

    const transactionPreviousGas = {
      previousGas: {
        gasLimit,
        maxFeePerGas,
        maxPriorityFeePerGas,
      },
      // TODO: Replace `any` with type
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any;

    // only update what is defined
    transactionPreviousGas.previousGas = pickBy(
      transactionPreviousGas.previousGas,
    );

    // merge updated previous gas values with existing transaction meta
    const updatedMeta = merge({}, transactionMeta, transactionPreviousGas);

    this.updateTransaction(
      updatedMeta,
      `${controllerName}:updatePreviousGasParams - Previous gas values updated`,
    );

    return this.#getTransaction(transactionId) as TransactionMeta;
  }

  /**
   * Acquires a nonce lock for the given address on the specified network,
   * ensuring that nonces are assigned sequentially without conflicts.
   *
   * @param address - The account address for which to acquire the nonce lock.
   * @param networkClientId - The ID of the network client to use.
   * @returns A promise that resolves to a nonce lock containing the next nonce and a release function.
   */
  async getNonceLock(
    address: string,
    networkClientId: NetworkClientId,
  ): Promise<NonceLock> {
    return this.#multichainTrackingHelper.getNonceLock(
      address,
      networkClientId,
    );
  }

  /**
   * Updates the editable parameters of a transaction.
   *
   * @param txId - The ID of the transaction to update.
   * @param params - The editable parameters to update.
   * @param params.containerTypes - Container types applied to the parameters.
   * @param params.data - Data to pass with the transaction.
   * @param params.from - Address to send the transaction from.
   * @param params.gas - Maximum number of units of gas to use for the transaction.
   * @param params.gasPrice - Price per gas for legacy transactions.
   * @param params.maxFeePerGas - Maximum amount per gas to pay for the transaction, including the priority fee.
   * @param params.maxPriorityFeePerGas - Maximum amount per gas to give to validator as incentive.
   * @param params.updateType - Whether to update the transaction type. Defaults to `true`.
   * @param params.to - Address to send the transaction to.
   * @param params.value - Value associated with the transaction.
   * @returns The updated transaction metadata.
   */
  async updateEditableParams(
    txId: string,
    {
      containerTypes,
      data,
      from,
      gas,
      gasPrice,
      maxFeePerGas,
      maxPriorityFeePerGas,
      to,
      updateType,
      value,
    }: {
      containerTypes?: TransactionContainerType[];
      data?: string;
      from?: string;
      gas?: string;
      gasPrice?: string;
      maxFeePerGas?: string;
      maxPriorityFeePerGas?: string;
      to?: string;
      updateType?: boolean;
      value?: string;
    },
  ): Promise<Readonly<TransactionMeta> | undefined> {
    const transactionMeta = this.#getTransaction(txId);

    if (!transactionMeta) {
      throw new Error(
        `Cannot update editable params as no transaction metadata found`,
      );
    }

    validateIfTransactionUnapproved(transactionMeta, 'updateEditableParams');

    const editableParams = {
      txParams: {
        data,
        from,
        to,
        value,
        gas,
        gasPrice,
        maxFeePerGas,
        maxPriorityFeePerGas,
      },
    } as Partial<TransactionMeta>;

    editableParams.txParams = pickBy(
      editableParams.txParams,
    ) as TransactionParams;

    const updatedTransaction = merge({}, transactionMeta, editableParams);

    const { networkClientId } = transactionMeta;

    if (updateType !== false) {
      const { type } = await determineTransactionType(
        updatedTransaction.txParams,
        {
          messenger: this.messenger,
          networkClientId,
        },
      );

      updatedTransaction.type = type;
    }

    if (containerTypes) {
      updatedTransaction.containerTypes = containerTypes;

      const isNewlyWrapped =
        containerTypes.length && !transactionMeta.containerTypes?.length;

      if (isNewlyWrapped && !transactionMeta.txParamsOriginal) {
        updatedTransaction.txParamsOriginal = cloneDeep(
          transactionMeta.txParams,
        );
      }
    }

    await updateTransactionLayer1GasFee({
      layer1GasFeeFlows: this.#layer1GasFeeFlows,
      messenger: this.messenger,
      transactionMeta: updatedTransaction,
    });

    this.updateTransaction(
      updatedTransaction,
      `Update Editable Params for ${txId}`,
    );

    return this.#getTransaction(txId);
  }

  /**
   * Update the isActive state of a transaction.
   *
   * @param transactionId - The ID of the transaction to update.
   * @param isActive - The active state.
   */
  setTransactionActive(transactionId: string, isActive: boolean): void {
    const transactionMeta = this.#getTransaction(transactionId);

    if (!transactionMeta) {
      throw new Error(`Transaction with id ${transactionId} not found`);
    }

    this.#updateTransactionInternal(
      {
        transactionId,
        skipValidation: true,
        skipResimulateCheck: true,
      },
      (updatedTransactionMeta) => {
        updatedTransactionMeta.isActive = isActive;
      },
    );
  }

  /**
   * Signs and returns the raw transaction data for provided transaction params list.
   *
   * @param listOfTxParams - The list of transaction params to approve.
   * @param opts - Options bag.
   * @param opts.hasNonce - Whether the transactions already have a nonce.
   * @returns The raw transactions.
   */
  async approveTransactionsWithSameNonce(
    listOfTxParams: (TransactionParams & { chainId: Hex })[] = [],
    { hasNonce }: { hasNonce?: boolean } = {},
  ): Promise<string | string[]> {
    log('Approving transactions with same nonce', {
      transactions: listOfTxParams,
    });

    if (listOfTxParams.length === 0) {
      return '';
    }

    const initialTx = listOfTxParams[0];
    const { chainId } = initialTx;
    const networkClientId = getNetworkClientId({
      messenger: this.messenger,
      chainId,
    });
    const initialTxAsEthTx = prepareTransaction(chainId, initialTx);
    const initialTxAsSerializedHex = serializeTransaction(
      chainId,
      initialTxAsEthTx,
    );

    if (
      isTransactionApproving(this.#getDependencies(), initialTxAsSerializedHex)
    ) {
      return '';
    }

    const releaseApproval = startTransactionApproval(
      this.#getDependencies(),
      initialTxAsSerializedHex,
    );

    let rawTransactions, nonceLock;

    try {
      // TODO: we should add a check to verify that all transactions have the same from address
      const fromAddress = initialTx.from;
      const requiresNonce = hasNonce !== true;

      nonceLock = requiresNonce
        ? await this.getNonceLock(fromAddress, networkClientId)
        : undefined;

      const nonce = nonceLock
        ? add0x(nonceLock.nextNonce.toString(16))
        : initialTx.nonce;

      if (nonceLock) {
        log('Using nonce from nonce tracker', nonce, nonceLock.nonceDetails);
      }

      rawTransactions = await Promise.all(
        listOfTxParams.map((txParams) => {
          txParams.nonce = nonce;
          return this.#signExternalTransaction(txParams.chainId, txParams);
        }),
      );
    } catch (error) {
      log('Error while signing transactions with same nonce', error);
      // Must set transaction to submitted/failed before releasing lock
      // continue with error chain
      throw error;
    } finally {
      nonceLock?.releaseLock();
      releaseApproval();
    }

    return rawTransactions;
  }

  /**
   * Update a custodial transaction.
   *
   * @param request - The custodial transaction update request.
   *
   * @returns The updated transaction metadata.
   */
  updateCustodialTransaction(
    request: UpdateCustodialTransactionRequest,
  ): TransactionMeta {
    const {
      transactionId,
      errorMessage,
      hash,
      status,
      gasLimit,
      gasPrice,
      maxFeePerGas,
      maxPriorityFeePerGas,
      nonce,
      type,
    } = request;

    const transactionMeta = this.#getTransaction(transactionId);

    if (!transactionMeta) {
      throw new Error(
        `Cannot update custodial transaction as no transaction metadata found`,
      );
    }

    if (
      status &&
      ![
        TransactionStatus.submitted,
        TransactionStatus.signed,
        TransactionStatus.failed,
      ].includes(status)
    ) {
      throw new Error(
        `Cannot update custodial transaction with status: ${status}`,
      );
    }
    const updatedTransactionMeta = merge(
      {},
      transactionMeta,
      pickBy({ hash, status }),
    ) as TransactionMeta;

    if (updatedTransactionMeta.status === TransactionStatus.submitted) {
      updatedTransactionMeta.submittedTime = new Date().getTime();
    }

    if (updatedTransactionMeta.status === TransactionStatus.failed) {
      updatedTransactionMeta.error = normalizeTxError(new Error(errorMessage));
    }

    // Update txParams properties with a single pickBy operation
    updatedTransactionMeta.txParams = merge(
      {},
      updatedTransactionMeta.txParams,
      pickBy({
        gasLimit,
        gasPrice,
        maxFeePerGas,
        maxPriorityFeePerGas,
        nonce,
        type,
      }),
    );

    // Special case for type change to legacy
    if (type === TransactionEnvelopeType.legacy) {
      delete updatedTransactionMeta.txParams.maxFeePerGas;
      delete updatedTransactionMeta.txParams.maxPriorityFeePerGas;
    }

    this.updateTransaction(
      updatedTransactionMeta,
      `${controllerName}:updateCustodialTransaction - Custodial transaction updated`,
    );

    if (
      status &&
      [TransactionStatus.submitted, TransactionStatus.failed].includes(status)
    ) {
      this.messenger.publish(
        `${controllerName}:transactionFinished`,
        updatedTransactionMeta,
      );
      this.#internalEvents.emit(
        `${updatedTransactionMeta.id}:finished`,
        updatedTransactionMeta,
      );
    }

    return updatedTransactionMeta;
  }

  /**
   * Search transaction metadata for matching entries.
   *
   * @param opts - Options bag.
   * @param opts.initialList - The transactions to search. Defaults to the current state.
   * @param opts.limit - The maximum number of transactions to return. No limit by default.
   * @param opts.searchCriteria - An object containing values or functions for transaction properties to filter transactions with.
   * @returns An array of transactions matching the provided options.
   */
  getTransactions({
    initialList,
    limit,
    searchCriteria = {},
  }: {
    initialList?: TransactionMeta[];
    limit?: number;
    // TODO: Replace `any` with type
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    searchCriteria?: any;
  } = {}): TransactionMeta[] {
    // searchCriteria is an object that might have values that aren't predicate
    // methods. When providing any other value type (string, number, etc), we
    // consider this shorthand for "check the value at key for strict equality
    // with the provided value". To conform this object to be only methods, we
    // mapValues (lodash) such that every value on the object is a method that
    // returns a boolean.
    const predicateMethods = mapValues(searchCriteria, (predicate) => {
      return typeof predicate === 'function'
        ? predicate
        : // TODO: Replace `any` with type
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (value: any): boolean => value === predicate;
    });

    const transactionsToFilter = initialList ?? this.state.transactions;

    // Combine sortBy and pickBy to transform our state object into an array of
    // matching transactions that are sorted by time.
    const filteredTransactions = sortBy(
      pickBy(transactionsToFilter, (transaction) => {
        // iterate over the predicateMethods keys to check if the transaction
        // matches the searchCriteria
        for (const [key, predicate] of Object.entries(predicateMethods)) {
          // We return false early as soon as we know that one of the specified
          // search criteria do not match the transaction. This prevents
          // needlessly checking all criteria when we already know the criteria
          // are not fully satisfied. We check both txParams and the base
          // object as predicate keys can be either.
          if (key in transaction.txParams) {
            // TODO: Replace `any` with type
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            if (predicate((transaction.txParams as any)[key]) === false) {
              return false;
            }
            // TODO: Replace `any` with type
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
          } else if (predicate((transaction as any)[key]) === false) {
            return false;
          }
        }

        return true;
      }),
      'time',
    );
    if (limit !== undefined) {
      // We need to have all transactions of a given nonce in order to display
      // necessary details in the UI. We use the size of this set to determine
      // whether we have reached the limit provided, thus ensuring that all
      // transactions of nonces we include will be sent to the UI.
      const nonces = new Set();
      const txs = [];
      // By default, the transaction list we filter from is sorted by time ASC.
      // To ensure that filtered results prefers the newest transactions we
      // iterate from right to left, inserting transactions into front of a new
      // array. The original order is preserved, but we ensure that newest txs
      // are preferred.
      for (let i = filteredTransactions.length - 1; i > -1; i--) {
        const txMeta = filteredTransactions[i];
        const { nonce } = txMeta.txParams;
        if (!nonces.has(nonce)) {
          if (nonces.size < limit) {
            nonces.add(nonce);
          } else {
            continue;
          }
        }
        // Push transaction into the beginning of our array to ensure the
        // original order is preserved.
        txs.unshift(txMeta);
      }
      return txs;
    }
    return filteredTransactions;
  }

  /**
   * Estimates the gas fees for a transaction.
   *
   * @param args - The arguments for estimating gas fees.
   * @param args.transactionParams - The transaction parameters to estimate fees for.
   * @param args.chainId - The chain ID to use. If not provided, the network client ID is used to determine the chain.
   * @param args.networkClientId - The network client ID to use for the estimation.
   * @returns A promise that resolves to the estimated gas fee response.
   */
  async estimateGasFee({
    transactionParams,
    chainId,
    networkClientId: requestNetworkClientId,
  }: {
    transactionParams: TransactionParams;
    chainId?: Hex;
    networkClientId?: NetworkClientId;
  }): Promise<GasFeeFlowResponse> {
    const { id: networkClientId } =
      this.#multichainTrackingHelper.getNetworkClient({
        chainId,
        networkClientId: requestNetworkClientId,
      });

    const transactionMeta = {
      txParams: transactionParams,
      chainId,
      networkClientId,
    } as TransactionMeta;

    // Guaranteed as the default gas fee flow matches all transactions.
    const gasFeeFlow = getGasFeeFlow(
      transactionMeta,
      this.#gasFeeFlows,
      this.messenger,
    ) as GasFeeFlow;

    const gasFeeControllerData = await this.messenger.call(
      'GasFeeController:fetchGasFeeEstimates',
      { networkClientId },
    );

    return gasFeeFlow.getGasFees({
      gasFeeControllerData,
      messenger: this.messenger,
      transactionMeta,
    });
  }

  /**
   * Determine the layer 1 gas fee for the given transaction parameters.
   *
   * @param request - The request object.
   * @param request.transactionParams - The transaction parameters to estimate the layer 1 gas fee for.
   * @param request.chainId - The ID of the chain where the transaction will be executed.
   * @param request.networkClientId - The ID of a specific network client to process the transaction.
   * @returns The layer 1 gas fee.
   */
  async getLayer1GasFee({
    transactionParams,
    chainId,
    networkClientId,
  }: {
    transactionParams: TransactionParams;
    chainId?: Hex;
    networkClientId?: NetworkClientId;
  }): Promise<Hex | undefined> {
    const resolvedNetworkClientId = getNetworkClientId({
      messenger: this.messenger,
      chainId,
      networkClientId,
    });

    return await getTransactionLayer1GasFee({
      layer1GasFeeFlows: this.#layer1GasFeeFlows,
      messenger: this.messenger,
      transactionMeta: {
        txParams: transactionParams,
        chainId,
        networkClientId: resolvedNetworkClientId,
      } as TransactionMeta,
    });
  }

  async #signExternalTransaction(
    chainId: Hex,
    transactionParams: TransactionParams,
  ): Promise<string> {
    const normalizedTransactionParams =
      normalizeTransactionParams(transactionParams);
    const type = isEIP1559Transaction(normalizedTransactionParams)
      ? TransactionEnvelopeType.feeMarket
      : TransactionEnvelopeType.legacy;
    const updatedTransactionParams = {
      ...normalizedTransactionParams,
      type,
      gasLimit: normalizedTransactionParams.gas,
      chainId,
    };

    const { from } = updatedTransactionParams;

    const unsignedTransaction = prepareTransaction(
      chainId,
      updatedTransactionParams,
    );

    const signedTxData = await this.messenger.call(
      'KeyringController:signTransaction',
      unsignedTransaction,
      from,
    );
    const rawTransaction = serializeTransaction(chainId, signedTxData);

    return rawTransaction;
  }

  /**
   * Removes unapproved transactions from state.
   */
  clearUnapprovedTransactions(): void {
    const transactions = this.state.transactions.filter(
      ({ status }) => status !== TransactionStatus.unapproved,
    );
    this.update((state) => {
      state.transactions = this.#trimTransactionsForState(transactions);
    });
  }

  /**
   * Stop the signing process for a specific transaction.
   * Throws an error causing the transaction status to be set to failed.
   *
   * @param transactionId - The ID of the transaction to stop signing.
   */
  abortTransactionSigning(transactionId: string): void {
    abortTransactionSigning(this.#getDependencies(), transactionId);
  }

  /**
   * Update the transaction data of a single nested transaction within an atomic batch transaction.
   *
   * @param options - The options bag.
   * @param options.transactionId - ID of the atomic batch transaction.
   * @param options.transactionIndex - Index of the nested transaction within the atomic batch transaction.
   * @param options.transactionData - New data to set for the nested transaction.
   * @returns The updated data for the atomic batch transaction.
   */
  async updateAtomicBatchData({
    transactionId,
    transactionIndex,
    transactionData,
  }: {
    transactionId: string;
    transactionIndex: number;
    transactionData: Hex;
  }): Promise<Hex> {
    log('Updating atomic batch data', {
      transactionId,
      transactionIndex,
      transactionData,
    });

    const currentTransaction = this.#getTransaction(transactionId);

    if (!currentTransaction) {
      throw new Error(
        `Cannot update transaction as ID not found - ${transactionId}`,
      );
    }

    const { nestedTransactions, transactionData: updatedTransactionData } =
      updateEIP7702BatchData({
        from: currentTransaction.txParams.from as Hex,
        transactions: currentTransaction.nestedTransactions ?? [],
        updates: [{ transactionIndex, transactionData }],
      });
    const updatedTransactionMeta = this.#updateTransactionInternal(
      { transactionId },
      (transactionMeta) => {
        transactionMeta.nestedTransactions = nestedTransactions;
        transactionMeta.txParams.data = updatedTransactionData;
        transactionMeta.txParams.gas = undefined;
        transactionMeta.gasLimitNoBuffer = undefined;
        transactionMeta.gasUsed = undefined;
        transactionMeta.securityAlertResponse = undefined;
        transactionMeta.simulationData = undefined;
        transactionMeta.simulationFails = undefined;

        if (transactionMeta.revert) {
          delete transactionMeta.revert.gas;

          if (
            !transactionMeta.revert.simulation &&
            !transactionMeta.revert.receipt
          ) {
            transactionMeta.revert = undefined;
          }
        }
      },
    );
    const draftTransaction = cloneDeep({
      ...updatedTransactionMeta,
      txParams: {
        ...updatedTransactionMeta.txParams,
        // Clear existing gas to force estimation.
        gas: undefined,
      },
    });

    await this.#updateGasEstimate(draftTransaction);

    this.#updateTransactionInternal({ transactionId }, (transactionMeta) => {
      transactionMeta.txParams.gas = draftTransaction.txParams.gas;
      transactionMeta.simulationFails = draftTransaction.simulationFails;
      transactionMeta.gasLimitNoBuffer = draftTransaction.gasLimitNoBuffer;

      const draftGasRevert = draftTransaction.revert?.gas;
      if (draftGasRevert) {
        transactionMeta.revert = {
          ...transactionMeta.revert,
          gas: draftGasRevert,
        };
      }
    });

    return updatedTransactionData;
  }

  /**
   * Update the batch transactions associated with a transaction.
   * These transactions will be submitted with the main transaction as a batch.
   *
   * @param request - The request object.
   * @param request.transactionId - The ID of the transaction to update.
   * @param request.batchTransactions - The new batch transactions.
   */
  updateBatchTransactions({
    transactionId,
    batchTransactions,
  }: {
    transactionId: string;
    batchTransactions: BatchTransactionParams[];
  }): void {
    log('Updating batch transactions', { transactionId, batchTransactions });

    this.#updateTransactionInternal(
      {
        transactionId,
      },
      (transactionMeta) => {
        transactionMeta.batchTransactions = batchTransactions;
      },
    );
  }

  /**
   * Update the selected gas fee token for a transaction.
   *
   * @param transactionId - The ID of the transaction to update.
   * @param contractAddress - The contract address of the selected gas fee token.
   */
  updateSelectedGasFeeToken(
    transactionId: string,
    contractAddress: Hex | undefined,
  ): void {
    this.#updateTransactionInternal({ transactionId }, (transactionMeta) => {
      const hasMatchingGasFeeToken = transactionMeta.gasFeeTokens?.some(
        (token) =>
          token.tokenAddress.toLowerCase() === contractAddress?.toLowerCase(),
      );

      if (contractAddress && !hasMatchingGasFeeToken) {
        throw new Error(
          `No matching gas fee token found with address - ${contractAddress}`,
        );
      }

      transactionMeta.selectedGasFeeToken = contractAddress;
    });
  }

  /**
   * Update the required transaction IDs for a transaction.
   *
   * @param request - The request object.
   * @param request.transactionId - The ID of the transaction to update.
   * @param request.requiredTransactionIds - The additional required transaction IDs.
   * @param request.append - Whether to append the IDs to any existing values. Defaults to true.
   */
  updateRequiredTransactionIds({
    transactionId,
    requiredTransactionIds,
    append,
  }: {
    transactionId: string;
    requiredTransactionIds: string[];
    append?: boolean;
  }): void {
    this.#updateTransactionInternal({ transactionId }, (transactionMeta) => {
      const { requiredTransactionIds: existing } = transactionMeta;

      transactionMeta.requiredTransactionIds = [
        ...(existing && append !== false ? existing : []),
        ...requiredTransactionIds,
      ];
    });
  }

  /**
   * Emulate a new transaction.
   *
   * @param transactionId - The transaction ID.
   */
  emulateNewTransaction(transactionId: string): void {
    const transactionMeta = this.state.transactions.find(
      (tx) => tx.id === transactionId,
    );

    if (!transactionMeta) {
      return;
    }

    if (transactionMeta.type === TransactionType.swap) {
      this.messenger.publish('TransactionController:transactionNewSwap', {
        transactionMeta,
      });
    } else if (transactionMeta.type === TransactionType.swapApproval) {
      this.messenger.publish(
        'TransactionController:transactionNewSwapApproval',
        { transactionMeta },
      );
    }
  }

  /**
   * Emulate a transaction update.
   *
   * @param transactionMeta - Transaction metadata.
   */
  emulateTransactionUpdate(transactionMeta: TransactionMeta): void {
    const updatedTransactionMeta = {
      ...transactionMeta,
      txParams: {
        ...transactionMeta.txParams,
        from: this.messenger.call('AccountsController:getSelectedAccount')
          .address,
      },
    };

    const transactionExists = this.state.transactions.some(
      (tx) => tx.id === updatedTransactionMeta.id,
    );

    if (!transactionExists) {
      this.update((state) => {
        state.transactions.push(updatedTransactionMeta);
      });
    }

    this.updateTransaction(
      updatedTransactionMeta,
      'Generated from user operation',
    );

    this.messenger.publish('TransactionController:transactionStatusUpdated', {
      transactionMeta: updatedTransactionMeta,
    });
  }

  #addMetadata(transactionMeta: TransactionMeta): void {
    addTransactionToState(this.#getDependencies(), transactionMeta);
  }

  /**
   * Wire the resources required by the addTransaction lifecycle.
   *
   * @returns The dependencies shared by all lifecycle stages.
   */
  #getDependencies(): TransactionStageDependencies {
    this.#dependencies ??= {
      addTransactionBatch: this.addTransactionBatch.bind(this),
      failTransaction: this.#failTransaction.bind(this),
      fetchGasFeeTokens: async (transactionMeta): Promise<GasFeeToken[]> =>
        (await this.#getGasFeeTokens(transactionMeta)).gasFeeTokens,
      gasFeeFlows: this.#gasFeeFlows,
      getNonceLock: (address, networkClientId): Promise<NonceLock> =>
        this.#multichainTrackingHelper.getNonceLock(address, networkClientId),
      getState: (): TransactionControllerState => this.state,
      hasNetworkClient: (networkClientId): boolean =>
        this.#multichainTrackingHelper.has(networkClientId),
      internalEvents: this.#internalEvents,
      layer1GasFeeFlows: this.#layer1GasFeeFlows,
      messenger: this.messenger,
      publishTransaction: this.#publishTransaction.bind(this),
      skipSimulationTransactionIds: this.#skipSimulationTransactionIds,
      updateGasEstimate: this.#updateGasEstimate.bind(this),
      updateSimulationData: this.#updateSimulationData.bind(this),
      updateState: this.update.bind(this),
      updateTransaction: this.updateTransaction.bind(this),
      updateTransactionInternal: this.#updateTransactionInternal.bind(this),
    };

    return this.#dependencies;
  }

  /**
   * Narrow the constructor options to those needed by the addTransaction lifecycle.
   *
   * @returns The constructor options with the tracer resolved.
   */
  #getConstructorOptions(): TransactionConstructorOptions {
    return { ...this.#options, trace: this.#options.trace ?? DEFAULT_TRACE };
  }

  #onBootCleanup(): void {
    this.clearUnapprovedTransactions();
    this.#failIncompleteTransactions();
  }

  #failIncompleteTransactions(): void {
    const incompleteTransactions = this.state.transactions.filter(
      (transaction) =>
        [TransactionStatus.approved, TransactionStatus.signed].includes(
          transaction.status,
        ),
    );

    const { isResumable = DEFAULT_IS_RESUMABLE } = this.#options;

    const resumableTransactions = incompleteTransactions.filter(
      (transactionMeta) => {
        try {
          return isResumable(transactionMeta);
        } catch (error) {
          log('isResumable error', error);
          return false;
        }
      },
    );

    const skippedTransactionIds = new Set(
      resumableTransactions.flatMap((transactionMeta) => [
        transactionMeta.id,
        ...(transactionMeta.requiredTransactionIds ?? []),
      ]),
    );

    for (const transactionMeta of incompleteTransactions) {
      if (skippedTransactionIds.has(transactionMeta.id)) {
        continue;
      }

      const requiredTransactionIds =
        transactionMeta.requiredTransactionIds ?? [];

      const allRequiredConfirmed =
        requiredTransactionIds.length > 0 &&
        requiredTransactionIds.every((id) => {
          const tx = this.#getTransaction(id);
          return tx?.status === TransactionStatus.confirmed;
        });

      const message = allRequiredConfirmed
        ? 'Transaction incomplete at startup with all required transactions confirmed'
        : 'Transaction incomplete at startup';

      this.#failTransaction(transactionMeta, new Error(message));

      for (const requiredTransactionId of requiredTransactionIds) {
        const requiredTransactionMeta = this.#getTransaction(
          requiredTransactionId,
        );

        if (
          !requiredTransactionMeta ||
          skippedTransactionIds.has(requiredTransactionId) ||
          this.#isFinalState(requiredTransactionMeta.status)
        ) {
          continue;
        }

        this.#failTransaction(
          requiredTransactionMeta,
          new Error('Parent transaction incomplete at startup'),
        );
      }
    }
  }

  async #publishTransaction(
    transactionMeta: TransactionMeta,
    { skipSubmitHistory }: { skipSubmitHistory?: boolean } = {},
  ): Promise<string> {
    const { networkClientId, rawTx } = transactionMeta;

    if (!rawTx) {
      throw new Error('Missing raw transaction');
    }

    const transactionHash = (await rpcRequest({
      messenger: this.messenger,
      networkClientId,
      method: 'eth_sendRawTransaction',
      params: [rawTx],
    })) as string;

    if (skipSubmitHistory !== true) {
      this.#updateSubmitHistory(transactionMeta, transactionHash);
    }

    return transactionHash;
  }

  /**
   * Trim the amount of transactions that are set on the state. Checks
   * if the length of the tx history is longer then desired persistence
   * limit and then if it is removes the oldest confirmed or rejected tx.
   * Pending or unapproved transactions will not be removed by this
   * operation. For safety of presenting a fully functional transaction UI
   * representation, this function will not break apart transactions with the
   * same nonce, created on the same day, per network. Not accounting for
   * transactions of the same nonce, same day and network combo can result in
   * confusing or broken experiences in the UI.
   *
   * @param transactions - The transactions to be applied to the state.
   * @returns The trimmed list of transactions.
   */
  #trimTransactionsForState(
    transactions: TransactionMeta[],
  ): TransactionMeta[] {
    return trimTransactionsForState(transactions, this.messenger);
  }

  /**
   * Determines if the transaction is in a final state.
   *
   * @param status - The transaction status.
   * @returns Whether the transaction is in a final state.
   */
  #isFinalState(status: TransactionStatus): boolean {
    return isFinalState(status);
  }

  #getTransaction(
    transactionId: string,
  ): Readonly<TransactionMeta> | undefined {
    return getTransaction(this.state, transactionId);
  }

  #getTransactionOrThrow(
    transactionId: string,
    errorMessagePrefix = 'TransactionController',
  ): Readonly<TransactionMeta> {
    return getTransactionOrThrow(this.state, transactionId, errorMessagePrefix);
  }

  /**
   * Validates and adds external provided transaction to state.
   *
   * @param transactionMeta - Nominated external transaction to be added to state.
   * @returns The new transaction.
   */
  #addExternalTransaction(transactionMeta: TransactionMeta): TransactionMeta {
    const { chainId } = transactionMeta;
    const { transactions } = this.state;
    const fromAddress = transactionMeta?.txParams?.from;
    const sameFromAndNetworkTransactions = transactions.filter(
      (transaction) =>
        transaction.txParams.from === fromAddress &&
        transaction.chainId === chainId,
    );
    const confirmedTxs = sameFromAndNetworkTransactions.filter(
      (transaction) => transaction.status === TransactionStatus.confirmed,
    );
    const pendingTxs = sameFromAndNetworkTransactions.filter(
      (transaction) => transaction.status === TransactionStatus.submitted,
    );

    validateConfirmedExternalTransaction(
      transactionMeta,
      confirmedTxs,
      pendingTxs,
    );

    this.update((state) => {
      state.transactions = this.#trimTransactionsForState([
        ...state.transactions,
        transactionMeta,
      ]);
    });

    return transactionMeta;
  }

  /**
   * Sets other txMeta statuses to dropped if the txMeta that has been confirmed has other transactions
   * in the transactions have the same nonce.
   *
   * @param transactionId - Used to identify original transaction.
   */
  #markNonceDuplicatesDropped(transactionId: string): void {
    const transactionMeta = this.#getTransaction(transactionId);
    if (!transactionMeta) {
      return;
    }
    const nonce = transactionMeta.txParams?.nonce;
    const from = transactionMeta.txParams?.from;
    const { chainId } = transactionMeta;

    const sameNonceTransactions = this.state.transactions.filter(
      (transaction) =>
        transaction.id !== transactionId &&
        transaction.txParams.from === from &&
        nonce &&
        transaction.txParams.nonce === nonce &&
        transaction.chainId === chainId &&
        transaction.type !== TransactionType.incoming &&
        transaction.isTransfer === undefined,
    );
    const sameNonceTransactionIds = sameNonceTransactions.map(
      (transaction) => transaction.id,
    );

    if (sameNonceTransactions.length === 0) {
      return;
    }

    this.update((state) => {
      for (const transaction of state.transactions) {
        if (sameNonceTransactionIds.includes(transaction.id)) {
          transaction.replacedBy = transactionMeta?.hash;
          transaction.replacedById = transactionMeta?.id;
        }
      }
    });

    for (const transaction of this.state.transactions) {
      if (
        sameNonceTransactionIds.includes(transaction.id) &&
        transaction.status !== TransactionStatus.failed
      ) {
        this.#setTransactionStatusDropped(transaction);
      }
    }
  }

  /**
   * Method to set transaction status to dropped.
   *
   * @param transactionMeta - TransactionMeta of transaction to be marked as dropped.
   */
  #setTransactionStatusDropped(transactionMeta: TransactionMeta): void {
    const updatedTransactionMeta = {
      ...transactionMeta,
      status: TransactionStatus.dropped as const,
    };
    this.messenger.publish(`${controllerName}:transactionDropped`, {
      transactionMeta: updatedTransactionMeta,
    });
    this.updateTransaction(
      updatedTransactionMeta,
      'TransactionController#setTransactionStatusDropped - Transaction dropped',
    );
    this.#onTransactionStatusChange(updatedTransactionMeta);
  }

  #onTransactionStatusChange(transactionMeta: TransactionMeta): void {
    this.messenger.publish(`${controllerName}:transactionStatusUpdated`, {
      transactionMeta,
    });
  }

  #getNonceTrackerTransactions(
    statuses: TransactionStatus[],
    address: string,
    chainId: string,
  ): NonceTrackerTransaction[] {
    return getAndFormatTransactionsForNonceTracker(
      chainId,
      address,
      statuses,
      this.state.transactions,
    );
  }

  #onConfirmedTransaction(transactionMeta: TransactionMeta): void {
    log('Processing confirmed transaction', transactionMeta.id);

    this.#markNonceDuplicatesDropped(transactionMeta.id);

    this.messenger.publish(
      `${controllerName}:transactionConfirmed`,
      transactionMeta,
    );

    this.#onTransactionStatusChange(transactionMeta);

    // Intentional given potential duration of process.
    this.#updatePostBalance(transactionMeta).catch((error) => {
      log('Error while updating post balance', error);
      throw error;
    });
  }

  async #updatePostBalance(transactionMeta: TransactionMeta): Promise<void> {
    try {
      const { networkClientId, type } = transactionMeta;

      if (type !== TransactionType.swap) {
        return;
      }

      const { updatedTransactionMeta, approvalTransactionMeta } =
        await updatePostTransactionBalance(transactionMeta, {
          messenger: this.messenger,
          networkClientId,
          getTransaction: this.#getTransaction.bind(this),
          updateTransaction: this.updateTransaction.bind(this),
        });

      this.messenger.publish(
        `${controllerName}:postTransactionBalanceUpdated`,
        {
          transactionMeta: updatedTransactionMeta,
          approvalTransactionMeta,
        },
      );
    } catch (error) {
      /* istanbul ignore next */
      log('Error while updating post transaction balance', error);
    }
  }

  #createNonceTracker({
    provider,
    blockTracker,
    chainId,
  }: {
    provider: Provider;
    blockTracker: BlockTracker;
    chainId: Hex;
  }): NonceTracker {
    return new NonceTracker({
      // TODO: Fix types
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      provider: provider as any,
      // TODO: Fix types
      blockTracker,
      getPendingTransactions: this.#getNonceTrackerPendingTransactions.bind(
        this,
        chainId,
      ),
      getConfirmedTransactions: this.#getNonceTrackerConfirmedTransactions.bind(
        this,
        chainId,
      ),
    });
  }

  #createPendingTransactionTracker({
    blockTracker,
    networkClientId,
  }: {
    blockTracker: BlockTracker;
    networkClientId: NetworkClientId;
  }): PendingTransactionTracker {
    const chainId = getChainId({
      messenger: this.messenger,
      networkClientId,
    });

    const { hooks, isTimeoutEnabled = DEFAULT_IS_TIMEOUT_ENABLED } =
      this.#options;

    const pendingTransactionTracker = new PendingTransactionTracker({
      blockTracker,
      getGlobalLock: (): Promise<() => void> =>
        this.#multichainTrackingHelper.acquireNonceLockForChainIdKey({
          chainId,
        }),
      getTransactions: (): TransactionMeta[] => this.state.transactions,
      hooks: {
        beforeCheckPendingTransaction:
          hooks?.beforeCheckPendingTransaction?.bind(this),
      },
      isTimeoutEnabled,
      messenger: this.messenger,
      networkClientId,
    });

    this.#addPendingTransactionTrackerListeners(pendingTransactionTracker);

    return pendingTransactionTracker;
  }

  readonly #checkForPendingTransactionAndStartPolling = (): void => {
    this.#multichainTrackingHelper.checkForPendingTransactionAndStartPolling();
  };

  #stopAllTracking(): void {
    this.#multichainTrackingHelper.stopAllTracking();
  }

  #removePendingTransactionTrackerListeners(
    pendingTransactionTracker: PendingTransactionTracker,
  ): void {
    pendingTransactionTracker.hub.removeAllListeners('transaction-confirmed');
    pendingTransactionTracker.hub.removeAllListeners('transaction-dropped');
    pendingTransactionTracker.hub.removeAllListeners('transaction-failed');
    pendingTransactionTracker.hub.removeAllListeners('transaction-updated');
  }

  #addPendingTransactionTrackerListeners(
    pendingTransactionTracker: PendingTransactionTracker,
  ): void {
    pendingTransactionTracker.hub.on(
      'transaction-confirmed',
      this.#onConfirmedTransaction.bind(this),
    );

    pendingTransactionTracker.hub.on(
      'transaction-dropped',
      this.#setTransactionStatusDropped.bind(this),
    );

    pendingTransactionTracker.hub.on(
      'transaction-failed',
      this.#failTransaction.bind(this),
    );

    pendingTransactionTracker.hub.on(
      'transaction-updated',
      this.updateTransaction.bind(this),
    );
  }

  #getNonceTrackerConfirmedTransactions(
    chainId: string,
    address: string,
  ): NonceTrackerTransaction[] {
    return this.#getNonceTrackerTransactions(
      [TransactionStatus.confirmed],
      address,
      chainId,
    );
  }

  #getNonceTrackerPendingTransactions(
    chainId: string,
    address: string,
  ): NonceTrackerTransaction[] {
    const standardPendingTransactions = this.#getNonceTrackerTransactions(
      [
        TransactionStatus.approved,
        TransactionStatus.signed,
        TransactionStatus.submitted,
      ],
      address,
      chainId,
    );

    return standardPendingTransactions;
  }

  async #publishTransactionForRetry(
    transactionMeta: TransactionMeta,
  ): Promise<string> {
    try {
      return await this.#publishTransaction(transactionMeta);
    } catch (error: unknown) {
      if (this.#isTransactionAlreadyConfirmedError(error)) {
        throw new Error('Previous transaction is already confirmed');
      }
      throw error;
    }
  }

  /**
   * Ensures that error is a nonce issue
   *
   * @param error - The error to check
   * @returns Whether or not the error is a nonce issue
   */
  // TODO: Replace `any` with type
  // Some networks are returning original error in the data field
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  #isTransactionAlreadyConfirmedError(error: any): boolean {
    return (
      Boolean(error?.message?.includes('nonce too low')) ||
      Boolean(error?.data?.message?.includes('nonce too low'))
    );
  }

  #getGasFeeFlows(): GasFeeFlow[] {
    if (this.#options.testGasFeeFlows) {
      return [new TestGasFeeFlow()];
    }

    return [
      new RandomisedEstimationsGasFeeFlow(),
      new LineaGasFeeFlow(),
      new DefaultGasFeeFlow(),
    ];
  }

  #getLayer1GasFeeFlows(): Layer1GasFeeFlow[] {
    return [
      new MantleLayer1GasFeeFlow(),
      new OptimismLayer1GasFeeFlow(),
      new ScrollLayer1GasFeeFlow(),
    ];
  }

  #updateTransactionInternal(
    {
      transactionId,
      skipValidation,
      skipResimulateCheck,
    }: {
      transactionId: string;
      skipValidation?: boolean;
      skipResimulateCheck?: boolean;
    },
    callback: (transactionMeta: TransactionMeta) => TransactionMeta | void,
  ): Readonly<TransactionMeta> {
    const {
      isSimulationEnabled = DEFAULT_IS_SIMULATION_ENABLED,
      isTransactionTrusted = DEFAULT_IS_TRANSACTION_TRUSTED,
    } = this.#options;

    let resimulateResponse: ResimulateResponse | undefined;

    this.update((state) => {
      const index = state.transactions.findIndex(
        ({ id }) => id === transactionId,
      );

      if (index === -1) {
        throw new Error(
          `Cannot update transaction as ID not found - ${transactionId}`,
        );
      }

      let transactionMeta = state.transactions[index];

      const originalTransactionMeta = cloneDeep(transactionMeta);

      transactionMeta = callback(transactionMeta) ?? transactionMeta;

      if (skipValidation !== true) {
        transactionMeta.txParams = normalizeTransactionParams(
          transactionMeta.txParams,
        );

        validateTxParams(transactionMeta.txParams);
      }

      if (!skipResimulateCheck && isSimulationEnabled(transactionMeta)) {
        resimulateResponse = shouldResimulate(
          originalTransactionMeta,
          transactionMeta,
          isTransactionTrusted(transactionMeta),
        );
      }

      state.transactions[index] = transactionMeta;
    });

    const transactionMeta = this.#getTransaction(
      transactionId,
    ) as TransactionMeta;

    if (resimulateResponse?.resimulate) {
      this.#updateSimulationData(transactionMeta, {
        blockTime: resimulateResponse.blockTime,
      }).catch((error) => {
        log('Error during re-simulation', error);
        throw error;
      });
    }

    return transactionMeta;
  }

  #isBalanceChangesSkipped(transactionMeta: TransactionMeta): boolean {
    return (
      this.#skipSimulationTransactionIds.has(transactionMeta.id) ||
      transactionMeta.containerTypes?.includes(
        TransactionContainerType.EnforcedSimulations,
      ) === true
    );
  }

  async #updateSimulationData(
    transactionMeta: TransactionMeta,
    {
      blockTime,
      traceContext,
    }: {
      blockTime?: number;
      traceContext?: TraceContext;
    } = {},
  ): Promise<void> {
    const {
      chainId,
      id: transactionId,
      nestedTransactions,
      networkClientId,
      simulationData: prevSimulationData,
      txParams,
    } = transactionMeta;

    let simulationData: SimulationData = {
      error: {
        code: SimulationErrorCode.Disabled,
        message: 'Simulation disabled',
      },
      tokenBalanceChanges: [],
    };
    let gasUsed: Hex | undefined;
    let gasFeeSponsor: string | undefined;
    let gasFeeTokens: GasFeeToken[] = [];
    let isGasFeeSponsored = false;
    let simulationRevert: Revert | undefined;

    const simulationRequestToken = Symbol(transactionId);
    this.#simulationRequestTokens.set(transactionId, simulationRequestToken);

    const {
      getSimulationConfig = DEFAULT_GET_SIMULATION_CONFIG,
      isSimulationEnabled:
        getIsSimulationEnabled = DEFAULT_IS_SIMULATION_ENABLED,
      trace = DEFAULT_TRACE,
    } = this.#options;

    try {
      const isSimulationEnabled = getIsSimulationEnabled(transactionMeta);
      const isBalanceChangesSkipped =
        this.#isBalanceChangesSkipped(transactionMeta);

      if (isSimulationEnabled && !isBalanceChangesSkipped) {
        const balanceChangesResult = await trace(
          { name: 'Simulate', parentContext: traceContext },
          () =>
            getBalanceChanges({
              blockTime,
              chainId,
              messenger: this.messenger,
              networkClientId,
              getSimulationConfig: (url, opts) =>
                getSimulationConfig(url, {
                  txMeta: transactionMeta,
                  ...opts,
                }),
              nestedTransactions,
              txParams,
            }),
        );
        simulationData = balanceChangesResult.simulationData;
        gasUsed = balanceChangesResult.gasUsed;
        simulationRevert = balanceChangesResult.simulationRevert;

        if (
          blockTime &&
          prevSimulationData &&
          hasSimulationDataChanged(prevSimulationData, simulationData)
        ) {
          simulationData = {
            ...simulationData,
            isUpdatedAfterSecurityCheck: true,
          };
        }
      }

      if (isSimulationEnabled) {
        const gasFeeTokensResponse =
          await this.#getGasFeeTokens(transactionMeta);

        gasFeeSponsor = gasFeeTokensResponse?.gasFeeSponsor;
        gasFeeTokens = gasFeeTokensResponse?.gasFeeTokens ?? [];
        isGasFeeSponsored = gasFeeTokensResponse?.isGasFeeSponsored ?? false;
      }

      if (
        this.#simulationRequestTokens.get(transactionId) !==
        simulationRequestToken
      ) {
        log('Ignoring stale simulation data', transactionId);
        return;
      }

      const latestTransactionMeta = this.#getTransaction(transactionId);

      /* istanbul ignore if */
      if (!latestTransactionMeta) {
        log(
          'Cannot update simulation data as transaction not found',
          transactionId,
          simulationData,
        );

        return;
      }

      const updatedTransactionMeta = this.#updateTransactionInternal(
        {
          transactionId,
          skipResimulateCheck: Boolean(blockTime),
        },
        (txMeta) => {
          txMeta.gasFeeTokens = gasFeeTokens;
          txMeta.isGasFeeSponsored =
            txMeta.isGasFeeSponsored ?? isGasFeeSponsored;
          txMeta.gasFeeSponsor = txMeta.isGasFeeSponsored
            ? gasFeeSponsor
            : undefined;

          if (txMeta.isGasFeeSponsored) {
            txMeta.isExternalSign = true;
          }

          if (!this.#isBalanceChangesSkipped(txMeta)) {
            txMeta.gasUsed = gasUsed;
            txMeta.simulationData = simulationData;

            if (simulationRevert) {
              txMeta.revert = {
                ...txMeta.revert,
                simulation: simulationRevert,
              };
            }
          }
        },
      );

      log('Updated simulation data', transactionId, updatedTransactionMeta);
    } finally {
      if (
        this.#simulationRequestTokens.get(transactionId) ===
        simulationRequestToken
      ) {
        this.#simulationRequestTokens.delete(transactionId);
      }
    }
  }

  #onGasFeePollerTransactionUpdate({
    transactionId,
    gasFeeEstimates,
    gasFeeEstimatesLoaded,
    layer1GasFee,
  }: {
    transactionId: string;
    gasFeeEstimates?: GasFeeEstimates;
    gasFeeEstimatesLoaded?: boolean;
    layer1GasFee?: Hex;
  }): void {
    const {
      isAutomaticGasFeeUpdateEnabled:
        isTxParamsGasFeeUpdatesEnabled = DEFAULT_IS_AUTOMATIC_GAS_FEE_UPDATE_ENABLED,
    } = this.#options;

    this.#updateTransactionInternal({ transactionId }, (txMeta) => {
      updateTransactionGasProperties({
        txMeta,
        gasFeeEstimates,
        gasFeeEstimatesLoaded,
        isTxParamsGasFeeUpdatesEnabled,
        layer1GasFee,
      });
    });
  }

  #onGasFeePollerTransactionBatchUpdate({
    transactionBatchId,
    gasFeeEstimates,
  }: {
    transactionBatchId: Hex;
    gasFeeEstimates?: GasFeeEstimates;
  }): void {
    this.#updateTransactionBatch(transactionBatchId, (batch) => {
      return { ...batch, gasFeeEstimates };
    });
  }

  #updateTransactionBatch(
    batchId: string,
    callback: (batch: TransactionBatchMeta) => TransactionBatchMeta | void,
  ): void {
    this.update((state) => {
      const index = state.transactionBatches.findIndex((b) => b.id === batchId);

      if (index === -1) {
        throw new Error(`Cannot update batch, ID not found - ${batchId}`);
      }

      const batch = state.transactionBatches[index];
      const updated = callback(batch);

      state.transactionBatches[index] = updated ?? batch;
    });
  }

  #getInternalAccounts(): Hex[] {
    const state = this.messenger.call('AccountsController:getState');

    return Object.values(state.internalAccounts?.accounts ?? {})
      .filter((account) => account.type === 'eip155:eoa')
      .map((account) => account.address as Hex);
  }

  #updateSubmitHistory(transactionMeta: TransactionMeta, hash: string): void {
    const { chainId, networkClientId, origin, rawTx, txParams } =
      transactionMeta;

    const { networkConfigurationsByChainId } = this.messenger.call(
      'NetworkController:getState',
    );
    const networkConfiguration = networkConfigurationsByChainId[chainId];

    const endpoint = networkConfiguration?.rpcEndpoints.find(
      (currentEndpoint) => currentEndpoint.networkClientId === networkClientId,
    );

    const networkUrl = endpoint?.url;
    const networkType = endpoint?.name ?? networkClientId;

    const submitHistoryEntry: SubmitHistoryEntry = {
      chainId,
      hash,
      networkType,
      networkUrl,
      origin,
      rawTransaction: rawTx as string,
      time: Date.now(),
      transaction: txParams,
    };

    log('Updating submit history', submitHistoryEntry);

    const submitHistoryLimit = getSubmitHistoryLimit(this.messenger);

    this.update((state) => {
      const { submitHistory } = state;

      if (submitHistory.length >= submitHistoryLimit) {
        submitHistory.pop();
      }

      submitHistory.unshift(submitHistoryEntry);
    });
  }

  /**
   * Check whether a network client uses a custom RPC endpoint.
   *
   * @param networkClient - The network client.
   * @returns Whether the network client is custom.
   */
  #isCustomNetwork(networkClient: NetworkClient): boolean {
    return networkClient.configuration.type === NetworkClientType.Custom;
  }

  async #updateGasEstimate(transactionMeta: TransactionMeta): Promise<void> {
    const { networkClientId } = transactionMeta;

    const networkClient = this.#multichainTrackingHelper.getNetworkClient({
      networkClientId,
    });
    const isCustomNetwork = this.#isCustomNetwork(networkClient);

    const {
      getSimulationConfig = DEFAULT_GET_SIMULATION_CONFIG,
      isSimulationEnabled = DEFAULT_IS_SIMULATION_ENABLED,
    } = this.#options;

    await updateGas({
      isCustomNetwork,
      isSimulationEnabled: isSimulationEnabled(transactionMeta),
      getSimulationConfig,
      messenger: this.messenger,
      txMeta: transactionMeta,
    });
  }

  #registerActionHandlers(): void {
    this.messenger.registerMethodActionHandlers(
      this,
      MESSENGER_EXPOSED_METHODS,
    );
  }

  #failTransaction(
    transactionMeta: TransactionMeta,
    error: Error,
    actionId?: string,
  ): void {
    let newTransactionMeta: TransactionMeta;
    const { revert: receiptRevert } = error as { revert?: Revert };

    try {
      newTransactionMeta = this.#updateTransactionInternal(
        {
          transactionId: transactionMeta.id,
          skipValidation: true,
          skipResimulateCheck: true,
        },
        (draftTransactionMeta) => {
          draftTransactionMeta.status = TransactionStatus.failed;

          (
            draftTransactionMeta as TransactionMeta & {
              status: TransactionStatus.failed;
            }
          ).error = normalizeTxError(error);

          if (receiptRevert === undefined) {
            return;
          }

          draftTransactionMeta.revert = {
            ...draftTransactionMeta.revert,
            receipt: receiptRevert,
          };
        },
      );
    } catch (caughtError: unknown) {
      log('Failed to mark transaction as failed', caughtError);

      newTransactionMeta = {
        ...transactionMeta,
        status: TransactionStatus.failed,
        error: normalizeTxError(error),
        ...(receiptRevert === undefined
          ? {}
          : {
              revert: {
                ...transactionMeta.revert,
                receipt: receiptRevert,
              },
            }),
      };
    }

    this.messenger.publish(`${controllerName}:transactionFailed`, {
      actionId,
      error: error.message,
      transactionMeta: newTransactionMeta,
    });

    this.#onTransactionStatusChange(newTransactionMeta);

    this.messenger.publish(
      `${controllerName}:transactionFinished`,
      newTransactionMeta,
    );

    this.#internalEvents.emit(
      `${transactionMeta.id}:finished`,
      newTransactionMeta,
    );
  }

  async #getGasFeeTokens(transaction: TransactionMeta): Promise<{
    gasFeeSponsor?: string;
    gasFeeTokens: GasFeeToken[];
    isGasFeeSponsored: boolean;
  }> {
    const { chainId } = transaction;

    const {
      getSimulationConfig = DEFAULT_GET_SIMULATION_CONFIG,
      isEIP7702GasFeeTokensEnabled = DEFAULT_IS_EIP7702_GAS_FEE_TOKENS_ENABLED,
      publicKeyEIP7702,
    } = this.#options;

    return await getGasFeeTokens({
      chainId,
      getSimulationConfig,
      isEIP7702GasFeeTokensEnabled,
      messenger: this.messenger,
      publicKeyEIP7702,
      transactionMeta: transaction,
    });
  }

  /**
   * Retrieve available gas fee tokens for a transaction.
   *
   * @param request - The request object containing transaction details.
   * @returns The list of available gas fee tokens.
   */
  async getGasFeeTokens(
    request: GetGasFeeTokensRequest,
  ): Promise<GasFeeToken[]> {
    const { chainId, data, from, to, value } = request;
    const networkClientId = getNetworkClientId({
      messenger: this.messenger,
      chainId,
    });
    const delegationAddress = await getDelegationAddress(
      from,
      this.messenger,
      networkClientId,
    );

    const transaction = {
      chainId,
      delegationAddress,
      isExternalSign: true,
      txParams: {
        data,
        from,
        to,
        value,
      },
    } as TransactionMeta;

    const result = await this.#getGasFeeTokens(transaction);

    return result.gasFeeTokens;
  }
}
