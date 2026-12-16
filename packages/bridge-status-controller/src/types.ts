import type {
  AccountsControllerGetAccountByAddressAction,
  AccountsControllerState,
} from '@metamask/accounts-controller';
import type {
  ApprovalControllerAcceptRequestAction,
  ApprovalControllerRejectRequestAction,
} from '@metamask/approval-controller';
import type {
  AssetsControllerAddCustomAssetAction,
  AssetsControllerGetAssetsAction,
} from '@metamask/assets-controller';
import type {
  ControllerGetStateAction,
  ControllerStateChangeEvent,
} from '@metamask/base-controller';
import type {
  ChainId,
  FeatureId,
  QuoteMetadata,
  QuoteResponseV1,
  MetaMetricsSwapsEventSource,
  SimulatedGasFeeLimits,
  TxData,
  TxFeeGasLimits,
  BridgeControllerTrackUnifiedSwapBridgeEventAction,
  BridgeControllerStopPollingForQuotesAction,
  BatchSellTradesResponse,
  BridgeControllerGetStateAction,
  InputPrimaryDenomination,
  Trade,
  BridgeControllerFetchQuotesAction,
} from '@metamask/bridge-controller';
import { MoneyAccountAction } from '@metamask/bridge-controller';
import type { KeyringControllerSignTypedMessageAction } from '@metamask/keyring-controller';
import type { Messenger } from '@metamask/messenger';
import type { MoneyAccountControllerGetMoneyAccountAction } from '@metamask/money-account-controller';
import type {
  MultichainTransactionsControllerTransactionConfirmedEvent,
  MultichainTransactionsControllerTransactionFailedEvent,
} from '@metamask/multichain-transactions-controller';
import type {
  NetworkControllerFindNetworkClientIdByChainIdAction,
  NetworkControllerGetNetworkClientByIdAction,
  NetworkControllerGetStateAction,
} from '@metamask/network-controller';
import type { AuthenticationControllerGetBearerTokenAction } from '@metamask/profile-sync-controller/auth';
import type { RemoteFeatureFlagControllerGetStateAction } from '@metamask/remote-feature-flag-controller';
import type { SnapControllerHandleRequestAction } from '@metamask/snaps-controllers';
import type { Infer } from '@metamask/superstruct';
import type {
  TransactionControllerAddTransactionAction,
  TransactionControllerEstimateGasFeeAction,
  TransactionControllerGetStateAction,
  TransactionControllerIsAtomicBatchSupportedAction,
  TransactionControllerTransactionStatusUpdatedEvent,
  TransactionControllerTransactionSubmittedEvent,
  TransactionControllerUnapprovedTransactionAddedEvent,
  TransactionControllerUpdateTransactionAction,
  TransactionMeta,
  TransactionType,
} from '@metamask/transaction-controller';
import type {
  TransactionPayControllerSetTransactionConfigAction,
  TransactionPayControllerStateChangeEvent,
  TransactionPayControllerUpdatePaymentTokenAction,
} from '@metamask/transaction-pay-controller';
import type { CaipAssetType } from '@metamask/utils';

import type { BridgeStatusControllerMethodActions } from './bridge-status-controller-method-action-types.js';
import type { BRIDGE_STATUS_CONTROLLER_NAME } from './constants.js';
import type { QuoteStatusState } from './quote-status-manager/constants.js';
import type { StatusResponseSchema } from './utils/validators.js';

// All fields need to be types not interfaces, same with their children fields
// o/w you get a type error

export enum BridgeClientId {
  EXTENSION = 'extension',
  MOBILE = 'mobile',
}

export type FetchFunction = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<unknown>;

/**
 * These fields are specific to Solana transactions and can likely be infered from TransactionMeta
 *
 * @deprecated these should be removed eventually
 */
export type SolanaTransactionMeta = {
  isSolana: boolean;
  isBridgeTx: boolean;
};

export type StatusRequest = {
  bridgeId: string; // lifi, socket, squid
  srcTxHash?: string; // lifi, socket, squid, might be undefined for STX
  bridge: string; // lifi, socket, squid
  srcChainId: ChainId; // lifi, socket, squid
  destChainId: ChainId; // lifi, socket, squid
  quote?: QuoteResponseV1['quote']; // squid
  refuel?: boolean; // lifi
};

export type StatusRequestDto = Omit<
  StatusRequest,
  'quote' | 'srcChainId' | 'destChainId' | 'refuel'
> & {
  srcChainId: string; // lifi, socket, squid
  destChainId: string; // lifi, socket, squid
  requestId?: string;
  refuel?: string; // lifi
};

export type StatusRequestWithSrcTxHash = StatusRequest & {
  srcTxHash: string;
};

export enum BridgeId {
  HOP = 'hop',
  CELER = 'celer',
  CELERCIRCLE = 'celercircle',
  CONNEXT = 'connext',
  POLYGON = 'polygon',
  AVALANCHE = 'avalanche',
  MULTICHAIN = 'multichain',
  AXELAR = 'axelar',
  ACROSS = 'across',
  STARGATE = 'stargate',
  RELAY = 'relay',
  MAYAN = 'mayan',
}

export type StatusResponse = Infer<typeof StatusResponseSchema>;

export type RefuelStatusResponse = object & StatusResponse;

// oxlint-disable-next-line no-redeclare
export const Operation = {
  DEPOSIT: MoneyAccountAction.Deposit,
  WITHDRAW: MoneyAccountAction.Withdraw,
  SWAP: 'swap',
} as const;
export type Operation = (typeof Operation)[keyof typeof Operation];

export type NextAction = {
  // Subset of operations that can be performed after a tx
  operation: 'swap' | 'deposit'; //Exclude<Operation, typeof Operation.WITHDRAW>;
  partialQuote: Omit<QuoteResponseV1<Trade, Trade>, 'quote'>;
};

/**
 * This type ties together the quote, its tx params and the submitted txMeta.
 * Each trade/approval will have its own QuoteAndTxMetadata object.
 */
export type QuoteAndTxMetadata = {
  type: TransactionType;
  quoteResponse: QuoteResponseV1 & QuoteMetadata;
  /**
   * The approval or trade object from the quote response
   */
  tx: Omit<TxData, 'gasLimit'> & {
    gasLimit: number | null;
  };
  assetsFiatValues?: { sending?: string; receiving?: string };
  /**
   * The simulated gas fee limits for the transaction provided by the bridge-api
   */
  txFee?: SimulatedGasFeeLimits | TxFeeGasLimits;
  /**
   * Transaction metadata from the TransactionController after submission
   */
  txMeta?: TransactionMeta;
};

export type SubmitStrategyParamsJson<
  TradeType extends Trade = TxData,
  BatchSellTradesResponseType extends BatchSellTradesResponse | null =
    BatchSellTradesResponse | null,
> = {
  /**
   * The response from obtainGaslessBatch API containing submittable transactions and their fees
   */
  batchSellTrades: BatchSellTradesResponseType;
  isBridgeTx: boolean;
  isDelegatedAccount: boolean;
  /**
   * Whether the STX is enabled in the wallet. Does not necessarily mean that
   * STX will be used to submit the transaction.
   */
  isStxEnabled: boolean;
  quoteResponses: (QuoteResponseV1<TradeType, TradeType> & QuoteMetadata)[];
  /**
   * Set to true so hardware wallets get prompted for approval on mobile
   */
  requireApproval: boolean;
  selectedAccount: AccountsControllerState['internalAccounts']['accounts'][string];
  clientId: BridgeClientId;
  bridgeApiBaseUrl: string;
  /**
   * The batch ID of the transaction batch passed to the addTransactionBatchFn
   */
  batchId?: `0x${string}`;
  /**
   * The hash of the initial EVM transaction's final leg (swap, bridge, intent or withdrawal).
   * Populated by the afterTx helper so the strategy executing the next action can read details about
   * the previous transaction.
   */
  previousTxHash?: string;
  /**
   * The current withdraw/deposit/swap operation
   */
  operation?: Operation;
  /**
   * Sequenced list of next actions to perform
   */
  next?: NextAction[];
  /**
   * The key of the history item to use for the current action, if a prior action was executed
   */
  historyKey?: string;
};

export type BridgeHistoryItem = {
  txMetaId?: string; // Optional: not available pre-submission or on sync failure
  actionId?: string; // Only for non-batch EVM transactions
  /**
   * Intent order uid returned by submitOrder. Used to fetch order status when
   * the history key is a prior withdraw/swap id rather than the order uid.
   */
  orderId?: string;
  /**
   * @deprecated the txMeta or orderUid should be used instead
   */
  originalTransactionId?: string; // Keep original transaction ID for intent transactions
  batchId?: `0x${string}`;
  /**
   * This is defined when the history item is for a batch sell transaction
   */
  batchSellData?: BatchSellTradesResponse;
  /**
   * This is defined when the history item corresponds to the 7702 batch's delegation tx.
   * It contains the list of quoteIds for the BatchSell quotes that are part of the 7702 batch.
   * Each quote can be retrieved from txHistory as `txHistory[quoteId]`.
   *
   * On single swaps/bridges this value is an empty array, or absent on history items
   * persisted before this field was introduced.
   */
  quoteIds?: string[];
  quote: QuoteResponseV1['quote'];
  /**
   * This is the the quote id used on single swaps/bridges. On batch sell, it is set
   * as the first item of `quoteIds`.
   *
   * This value is absent on history items persisted before this field was introduced.
   */
  quoteId?: string;
  reportedSubmittedTxHash?: string;
  status: StatusResponse;
  startTime: number; // timestamp in ms
  estimatedProcessingTimeInSeconds: number;
  slippagePercentage: number;
  /**
   * Whether the user explicitly overrode the default slippage setting.
   * Optional for history items created before this field was persisted.
   */
  customSlippage?: boolean;
  completionTime?: number; // timestamp in ms
  pricingData?: {
    /**
     * The actual amount sent by user in non-atomic decimal form
     */
    amountSent: string;
    amountSentInUsd?: string;
    quotedGasInUsd?: string;
    quotedGasAmount?: string;
    quotedReturnInUsd?: string;
    quotedRefuelSrcAmountInUsd?: string;
    quotedRefuelDestAmountInUsd?: string;
  };
  initialDestAssetBalance?: string;
  targetContractAddress?: string;
  account: string;
  hasApprovalTx: boolean;
  approvalTxId?: string;
  featureId?: FeatureId;
  isStxEnabled?: boolean;
  /**
   * The location/entry point from which the user initiated the swap or bridge.
   * Used to attribute swaps to specific flows (e.g. Trending Explore).
   */
  location?: MetaMetricsSwapsEventSource;
  /**
   * Legacy A/B test metrics context (`ab_tests`) kept for backward compatibility.
   * Keys are test names, values are variant names (e.g. { token_details_layout: 'treatment' }).
   */
  abTests?: Record<string, string>;
  /**
   * New A/B test metrics context (`active_ab_tests`) that replaces `ab_tests`.
   * Kept separate so migration can run both payloads in parallel.
   * This field is an array of test objects.
   */
  activeAbTests?: { key: string; value: string }[];
  /**
   * Attempts tracking for exponential backoff on failed fetches.
   * We track the number of attempts and the last attempt time for each txMetaId that has failed at least once
   */
  attempts?: {
    counter: number;
    lastAttemptTime: number; // timestamp in ms
  };
  /**
   * Client-supplied security classification for the destination token at the
   * time the swap/bridge was submitted. Persisted so post-submit analytics
   * events (Completed, Failed, StatusValidationFailed) can include
   * `token_security_type_destination`. `null` when no security data was
   * available for the destination token.
   */
  tokenSecurityTypeDestination?: string | null;
  /**
   * The denomination shown as the primary source amount input when the
   * swap/bridge was submitted.
   */
  inputPrimaryDenomination?: InputPrimaryDenomination;
  /**
   * The batchId, hash and id for the money account deposit transactions.
   */
  depositTxMeta?: Partial<Pick<TransactionMeta, 'id' | 'batchId' | 'hash'>>;
  /**
   * The sequenced list of next actions to perform after the current operation is completed.
   */
  next?: NextAction[];
  /**
   * The batchId, hash and id for the money account withdraw transactions.
   */
  withdrawTxMeta?: Partial<Pick<TransactionMeta, 'id' | 'batchId' | 'hash'>>;
};

/**
 * @deprecated Use the separate action types instead (e.g.
 * `BridgeStatusControllerStartPollingForBridgeTxStatusAction`).
 */
export enum BridgeStatusAction {
  StartPollingForBridgeTxStatus = 'StartPollingForBridgeTxStatus',
  WipeBridgeStatus = 'WipeBridgeStatus',
  GetState = 'GetState',
  ResetState = 'ResetState',
  SubmitTx = 'SubmitTx',
  SubmitIntent = 'SubmitIntent',
  RestartPollingForFailedAttempts = 'RestartPollingForFailedAttempts',
  GetBridgeHistoryItemByTxMetaId = 'GetBridgeHistoryItemByTxMetaId',
}

export type TokenAmountValuesSerialized = {
  amount: string;
  valueInCurrency: string | null;
  usd: string | null;
};

export type QuoteMetadataSerialized = {
  gasFee: TokenAmountValuesSerialized;
  /**
   * The total network fee for the bridge transaction
   * estimatedGasFees + relayerFees
   */
  totalNetworkFee: TokenAmountValuesSerialized;
  /**
   * The total max network fee for the bridge transaction
   * maxGasFees + relayerFees
   */
  totalMaxNetworkFee: TokenAmountValuesSerialized;
  toTokenAmount: TokenAmountValuesSerialized;
  /**
   * The adjusted return for the bridge transaction
   * destTokenAmount - totalNetworkFee
   */
  adjustedReturn: Omit<TokenAmountValuesSerialized, 'amount'>;
  /**
   * The actual amount sent by user in non-atomic decimal form
   * srcTokenAmount + metabridgeFee
   */
  sentAmount: TokenAmountValuesSerialized;
  swapRate: string; // destTokenAmount / sentAmount
  /**
   * The cost of the bridge transaction
   * sentAmount - adjustedReturn
   */
  cost: Omit<TokenAmountValuesSerialized, 'amount'>;
};

export type StartPollingForBridgeTxStatusArgs = {
  bridgeTxMeta?: Partial<
    Pick<TransactionMeta, 'id' | 'hash' | 'batchId' | 'status' | 'actionId'>
  >;
  withdrawTxMeta?: Partial<Pick<TransactionMeta, 'id' | 'hash' | 'batchId'>>;
  next?: BridgeHistoryItem['next'];
  batchSellData?: BridgeHistoryItem['batchSellData'];
  /**
   * @deprecated the txMeta or orderUid should be used instead
   */
  originalTransactionId?: string;
  orderId?: BridgeHistoryItem['orderId'];
  quoteResponse: QuoteResponseV1 & QuoteMetadata;
  startTime: BridgeHistoryItem['startTime'];
  slippagePercentage: BridgeHistoryItem['slippagePercentage'];
  customSlippage?: BridgeHistoryItem['customSlippage'];
  initialDestAssetBalance?: BridgeHistoryItem['initialDestAssetBalance'];
  targetContractAddress?: BridgeHistoryItem['targetContractAddress'];
  approvalTxId?: BridgeHistoryItem['approvalTxId'];
  isStxEnabled?: BridgeHistoryItem['isStxEnabled'];
  location: MetaMetricsSwapsEventSource;
  // Legacy field for `ab_tests` metrics payload.
  abTests?: BridgeHistoryItem['abTests'];
  // New field for `active_ab_tests` metrics payload.
  activeAbTests?: BridgeHistoryItem['activeAbTests'];
  accountAddress: string;
  // Client-supplied destination token security classification, persisted on
  // the history item for post-submit analytics events.
  tokenSecurityTypeDestination?: BridgeHistoryItem['tokenSecurityTypeDestination'];
  // Primary denomination at submission time, persisted for post-submit analytics.
  inputPrimaryDenomination?: BridgeHistoryItem['inputPrimaryDenomination'];
};

export type SourceChainTxMetaId = string;

export type QuoteStatusPersistEntry = {
  quoteId: string;
  srcTxHash: string;
  status: QuoteStatusState;
  createdAt: number;
  lastAttemptAt: number;
  txMetaId?: string;
};

export type BridgeStatusControllerState = {
  txHistory: Record<SourceChainTxMetaId, BridgeHistoryItem>;
  quoteUpdateStatusStore: Record<string, QuoteStatusPersistEntry>;
};

// Actions
export type BridgeStatusControllerGetStateAction = ControllerGetStateAction<
  typeof BRIDGE_STATUS_CONTROLLER_NAME,
  BridgeStatusControllerState
>;

export type BridgeStatusControllerActions =
  | BridgeStatusControllerGetStateAction
  | BridgeStatusControllerMethodActions;

// Events
export type BridgeStatusControllerStateChangeEvent = ControllerStateChangeEvent<
  typeof BRIDGE_STATUS_CONTROLLER_NAME,
  BridgeStatusControllerState
>;
/**
 * This event is published when the destination bridge transaction is completed
 * The payload is the asset received on the destination chain
 */
export type BridgeStatusControllerDestinationTransactionCompletedEvent = {
  type: 'BridgeStatusController:destinationTransactionCompleted';
  payload: [CaipAssetType];
};

export type BridgeStatusControllerEvents =
  | BridgeStatusControllerStateChangeEvent
  | BridgeStatusControllerDestinationTransactionCompletedEvent;

/**
 * The external actions available to the BridgeStatusController.
 */
type AllowedActions =
  | ApprovalControllerAcceptRequestAction
  | ApprovalControllerRejectRequestAction
  | NetworkControllerFindNetworkClientIdByChainIdAction
  | NetworkControllerGetStateAction
  | NetworkControllerGetNetworkClientByIdAction
  | RemoteFeatureFlagControllerGetStateAction
  | SnapControllerHandleRequestAction
  | TransactionControllerGetStateAction
  | TransactionControllerUpdateTransactionAction
  | TransactionControllerAddTransactionAction
  | TransactionControllerEstimateGasFeeAction
  | TransactionControllerIsAtomicBatchSupportedAction
  | TransactionPayControllerSetTransactionConfigAction
  | TransactionPayControllerUpdatePaymentTokenAction
  | BridgeControllerTrackUnifiedSwapBridgeEventAction
  | BridgeControllerStopPollingForQuotesAction
  | BridgeControllerGetStateAction
  | BridgeControllerFetchQuotesAction
  | AccountsControllerGetAccountByAddressAction
  | AssetsControllerAddCustomAssetAction
  | AssetsControllerGetAssetsAction
  | AuthenticationControllerGetBearerTokenAction
  | KeyringControllerSignTypedMessageAction
  | MoneyAccountControllerGetMoneyAccountAction;

/**
 * The external events available to the BridgeStatusController.
 */
type AllowedEvents =
  | MultichainTransactionsControllerTransactionConfirmedEvent
  | MultichainTransactionsControllerTransactionFailedEvent
  | TransactionControllerTransactionStatusUpdatedEvent
  | TransactionControllerTransactionSubmittedEvent
  | TransactionControllerUnapprovedTransactionAddedEvent
  | TransactionPayControllerStateChangeEvent;

/**
 * The messenger for the BridgeStatusController.
 */
export type BridgeStatusControllerMessenger = Messenger<
  typeof BRIDGE_STATUS_CONTROLLER_NAME,
  BridgeStatusControllerActions | AllowedActions,
  BridgeStatusControllerEvents | AllowedEvents
>;
